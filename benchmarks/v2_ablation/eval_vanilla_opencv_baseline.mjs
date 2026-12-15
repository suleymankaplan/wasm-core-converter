import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeNormalizedCornerError,
  computeQuadIoU,
  computeStats,
  decodeImageRgba,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  loadLocalOpenCv,
  writeCsv,
} from '../step1/common.mjs';

const { DEFAULT_MAX_SCAN_EDGE, orderQuadCorners } = await importRepoModule('src/utils/scanGeometry.js');

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/v2_ablation');
const NATIVE_PY = '/tmp/wasmdoc-bench-venv/bin/python';

/**
 * Standart ders kitabı / PyImageSearch tarzı yalın OpenCV belge köşesi tespiti (eğitimsiz taban):
 * 1) Resize (maxEdge=720) -> Grayscale -> GaussianBlur(5x5) -> Canny(75, 200)
 * 2) findContours(RETR_LIST) -> alana göre büyükten küçüğe ilk 5 kontur (alan >= %5)
 * 3) approxPolyDP(0.02 * peri) == 4 ve isContourConvex ise seç; aksi halde tam çerçeve [0..w, 0..h] döndür.
 */
function detectVanillaOpenCvQuad(cv, { rgba, width, height }) {
  const maxEdge = 720;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const detW = Math.max(1, Math.round(width * scale));
  const detH = Math.max(1, Math.round(height * scale));

  const src = new cv.Mat(height, width, cv.CV_8UC4);
  const resized = new cv.Mat();
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const edged = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();

  try {
    src.data.set(rgba);
    if (scale < 1) {
      cv.resize(src, resized, new cv.Size(detW, detH), 0, 0, cv.INTER_AREA);
    } else {
      src.copyTo(resized);
    }
    cv.cvtColor(resized, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edged, 75, 200);
    cv.findContours(edged, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    const imgArea = detW * detH;
    const ranked = [];
    for (let i = 0; i < contours.size(); i += 1) {
      const cnt = contours.get(i);
      const area = cv.contourArea(cnt);
      cnt.delete();
      if (area >= imgArea * 0.05) {
        ranked.push({ index: i, area });
      }
    }
    ranked.sort((a, b) => b.area - a.area);

    const invX = width / detW;
    const invY = height / detH;

    for (const item of ranked.slice(0, 5)) {
      const cnt = contours.get(item.index);
      const approx = new cv.Mat();
      try {
        const peri = cv.arcLength(cnt, true);
        cv.approxPolyDP(cnt, approx, 0.02 * peri, true);
        if (approx.rows === 4 && cv.isContourConvex(approx)) {
          const pts = [];
          for (let k = 0; k < 4; k += 1) {
            pts.push({
              x: Math.max(0, Math.min(width, approx.data32S[k * 2] * invX)),
              y: Math.max(0, Math.min(height, approx.data32S[k * 2 + 1] * invY)),
            });
          }
          return { detected: true, corners: orderQuadCorners(pts) };
        }
      } finally {
        approx.delete();
        cnt.delete();
      }
    }

    return {
      detected: false,
      corners: [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ],
    };
  } finally {
    src.delete();
    resized.delete();
    gray.delete();
    blurred.delete();
    edged.delete();
    contours.delete();
    hierarchy.delete();
  }
}

function computeMidvMaskMetricsBatch(items) {
  const py = `
import sys, json
import numpy as np
from PIL import Image, ImageDraw
out = []
for it in json.loads(sys.stdin.read()):
    gt = np.array(Image.open(it["maskPath"]).convert("L")) > 127
    h, w = gt.shape
    pred_im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(pred_im).polygon([(float(p["x"]), float(p["y"])) for p in it["corners"]], fill=255)
    pred = np.array(pred_im) > 127
    inter = int(np.logical_and(gt, pred).sum())
    union = int(np.logical_or(gt, pred).sum())
    iou = (inter / union) if union > 0 else 0.0
    border_touch = bool(gt[0, :].any() or gt[-1, :].any() or gt[:, 0].any() or gt[:, -1].any())
    out.append({"id": it["id"], "maskIoU": round(iou, 4), "partialBorderTouch": border_touch})
print(json.dumps(out))
`;
  const res = execFileSync(NATIVE_PY, ['-c', py], {
    input: JSON.stringify(items),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(res);
}

function summarizeIoU(vals) {
  return {
    count: vals.length,
    mean: computeStats(vals, 4).mean,
    median: computeStats(vals, 4).median,
    pass80Pct: Number(((vals.filter((v) => v >= 0.8).length / vals.length) * 100).toFixed(1)),
    pass85Pct: Number(((vals.filter((v) => v >= 0.85).length / vals.length) * 100).toFixed(1)),
    pass90Pct: Number(((vals.filter((v) => v >= 0.9).length / vals.length) * 100).toFixed(1)),
  };
}

ensureDir(OUT_DIR);
const cv = await loadLocalOpenCv();

// 1) DocScanner 48
const dsDir = path.join(EXTERNAL_DIR, 'docscanner');
const dsAnn = JSON.parse(fs.readFileSync(path.join(dsDir, 'annotations.json'), 'utf8'));
const dsIous = [];
const dsNces = [];
let dsDetected = 0;
for (const item of dsAnn) {
  const { width, height, rgba } = decodeImageRgba(
    path.join(dsDir, 'images', `${item.id}.jpg`),
    DEFAULT_MAX_SCAN_EDGE
  );
  const det = detectVanillaOpenCvQuad(cv, { rgba, width, height });
  if (det.detected) dsDetected += 1;
  const sx = width / item.width;
  const sy = height / item.height;
  const gt = orderQuadCorners(item.corners.map(([x, y]) => ({ x: x * sx, y: y * sy })));
  dsIous.push(Number(computeQuadIoU(det.corners, gt).toFixed(4)));
  dsNces.push(Number(computeNormalizedCornerError(det.corners, gt, width, height).toFixed(2)));
}

// 2) MIDV-500 60
const midvDir = path.join(EXTERNAL_DIR, 'midv500');
const midvAnn = JSON.parse(fs.readFileSync(path.join(midvDir, 'annotations.json'), 'utf8'));
const midvItems = [];
let midvDetected = 0;
for (const item of midvAnn) {
  const { width, height, rgba } = decodeImageRgba(path.join(midvDir, 'images', `${item.id}.jpg`));
  const det = detectVanillaOpenCvQuad(cv, { rgba, width, height });
  if (det.detected) midvDetected += 1;
  midvItems.push({
    id: item.id,
    maskPath: path.join(midvDir, 'masks', `${item.id}.png`),
    corners: det.corners,
  });
}
const midvMasks = computeMidvMaskMetricsBatch(midvItems);
const midvAllIous = midvMasks.map((m) => m.maskIoU);
const midvFullIous = midvMasks.filter((m) => !m.partialBorderTouch).map((m) => m.maskIoU);

// 3) FUNSD 50
const funsdImgDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/images');
const funsdFiles = fs.readdirSync(funsdImgDir).filter((f) => f.endsWith('.png')).sort();
const funsdIous = [];
let funsdOver85 = 0;
let funsdFalseCropCount = 0;
for (const fname of funsdFiles) {
  const { width, height, rgba } = decodeImageRgba(path.join(funsdImgDir, fname), DEFAULT_MAX_SCAN_EDGE);
  const det = detectVanillaOpenCvQuad(cv, { rgba, width, height });
  if (det.detected) funsdFalseCropCount += 1;
  const gt = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const iou = Number(computeQuadIoU(det.corners, gt).toFixed(4));
  funsdIous.push(iou);
  if (iou < 0.85) funsdOver85 += 1;
}

const vanillaSummary = {
  algorithm: 'Textbook OpenCV (GaussianBlur 5x5 + Canny 75/200 + findContours RETR_LIST + top-5 approxPolyDP 0.02*peri, fallback=full-frame)',
  docscanner48: {
    ...summarizeIoU(dsIous),
    detectedQuadCount: dsDetected,
    nceMeanPct: computeStats(dsNces, 2).mean,
    nceMedianPct: computeStats(dsNces, 2).median,
  },
  midv500_60: {
    detectedQuadCount: midvDetected,
    overall: summarizeIoU(midvAllIous),
    fullInFrame: summarizeIoU(midvFullIous),
  },
  funsd50: {
    falseInternalCropCount: funsdFalseCropCount,
    overCroppedUnder85: funsdOver85,
    meanIoU: computeStats(funsdIous, 4).mean,
    medianIoU: computeStats(funsdIous, 4).median,
  },
};

const v1Geom = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/results/step1/geometry_results.json'), 'utf8'));
const v2Abl = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'v1_vs_v2_ablation.json'), 'utf8'));

const rows = [
  { metric: 'DocScanner 48 — Ort. IoU', vanillaOpenCv: vanillaSummary.docscanner48.mean, wasmdocV1: v1Geom.docscanner.overall.iou.mean, wasmdocV2: v2Abl.geometryV2.docscanner48.mean },
  { metric: 'DocScanner 48 — Medyan IoU', vanillaOpenCv: vanillaSummary.docscanner48.median, wasmdocV1: v1Geom.docscanner.overall.iou.median, wasmdocV2: v2Abl.geometryV2.docscanner48.median },
  { metric: 'DocScanner 48 — Pass@80 (%)', vanillaOpenCv: vanillaSummary.docscanner48.pass80Pct, wasmdocV1: v1Geom.docscanner.overall.pass80Pct, wasmdocV2: v2Abl.geometryV2.docscanner48.pass80Pct },
  { metric: 'DocScanner 48 — Pass@85 (%)', vanillaOpenCv: vanillaSummary.docscanner48.pass85Pct, wasmdocV1: v1Geom.docscanner.overall.pass85Pct, wasmdocV2: v2Abl.geometryV2.docscanner48.pass85Pct },
  { metric: 'DocScanner 48 — Medyan NCE (%)', vanillaOpenCv: vanillaSummary.docscanner48.nceMedianPct, wasmdocV1: v1Geom.docscanner.overall.ncePct.median, wasmdocV2: v2Abl.geometryV2.docscanner48.nceMedianPct },
  { metric: 'MIDV-500 60 — Ort. IoU', vanillaOpenCv: vanillaSummary.midv500_60.overall.mean, wasmdocV1: v1Geom.midv500.overall.iou.mean, wasmdocV2: v2Abl.geometryV2.midv500_60.overall.mean },
  { metric: 'MIDV-500 60 — Pass@80 (%)', vanillaOpenCv: vanillaSummary.midv500_60.overall.pass80Pct, wasmdocV1: v1Geom.midv500.overall.pass80Pct, wasmdocV2: v2Abl.geometryV2.midv500_60.overall.pass80Pct },
  { metric: 'MIDV-500 60 — Pass@85 (%)', vanillaOpenCv: vanillaSummary.midv500_60.overall.pass85Pct, wasmdocV1: v1Geom.midv500.overall.pass85Pct, wasmdocV2: v2Abl.geometryV2.midv500_60.overall.pass85Pct },
  { metric: 'MIDV-500 44 Full-in-Frame — Ort. IoU', vanillaOpenCv: vanillaSummary.midv500_60.fullInFrame.mean, wasmdocV1: v1Geom.midv500.fullInFrame.iou.mean, wasmdocV2: v2Abl.geometryV2.midv500_60.fullInFrame.mean },
  { metric: 'FUNSD 50 — Ort. IoU', vanillaOpenCv: vanillaSummary.funsd50.meanIoU, wasmdocV1: v1Geom.funsdFlatGuard.iou.mean, wasmdocV2: v2Abl.geometryV2.funsd50.meanIoU },
  { metric: 'FUNSD 50 — Aşırı Kırpma (<0.85)', vanillaOpenCv: vanillaSummary.funsd50.overCroppedUnder85, wasmdocV1: v1Geom.funsdFlatGuard.overCroppedUnder85, wasmdocV2: v2Abl.geometryV2.funsd50.overCroppedUnder85 },
];

const report = {
  generatedAt: new Date().toISOString(),
  gitCommit: getGitCommitHash(),
  vanillaSummary,
  comparisonTable: rows,
};

const jsonPath = path.join(OUT_DIR, 'vanilla_opencv_baseline.json');
const csvPath = path.join(OUT_DIR, 'vanilla_vs_wasmdoc.csv');
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
writeCsv(csvPath, ['metric', 'vanillaOpenCv', 'wasmdocV1', 'wasmdocV2'], rows);

console.log('=== AYNI SINIF (EĞİTİMSİZ KLASİK) KARŞILAŞTIRMA: YALIN OPENCV vs WASMDOC V1 vs V2 ===');
for (const r of rows) {
  console.log(
    `${r.metric.padEnd(40)} | VanillaCV=${String(r.vanillaOpenCv).padStart(7)} | v1=${String(r.wasmdocV1).padStart(7)} | v2=${String(r.wasmdocV2).padStart(7)}`
  );
}
console.log('Kaydedildi:', jsonPath);
