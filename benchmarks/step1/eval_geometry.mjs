import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  EXTERNAL_DIR,
  STEP1_RESULTS_DIR,
  computeNormalizedCornerError,
  computeQuadIoU,
  computeStats,
  decodeImageRgba,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  loadLocalOpenCv,
  writeCsv,
} from './common.mjs';

const { detectDocumentQuadCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { DEFAULT_MAX_SCAN_EDGE, orderQuadCorners } = await importRepoModule('src/utils/scanGeometry.js');

function computeMidvMaskMetricsBatch(items) {
  const py = `
import sys, json
import numpy as np
from PIL import Image, ImageDraw

items = json.loads(sys.stdin.read())
out = []
for it in items:
    gt = np.array(Image.open(it["maskPath"]).convert("L")) > 127
    h, w = gt.shape
    pred_im = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(pred_im)
    poly = [(float(p["x"]), float(p["y"])) for p in it["corners"]]
    draw.polygon(poly, fill=255)
    pred = np.array(pred_im) > 127
    inter = int(np.logical_and(gt, pred).sum())
    union = int(np.logical_or(gt, pred).sum())
    iou = (inter / union) if union > 0 else 0.0
    border_touch = bool(gt[0, :].any() or gt[-1, :].any() or gt[:, 0].any() or gt[:, -1].any())
    gt_area_ratio = float(gt.sum()) / float(w * h)
    out.append({
        "id": it["id"],
        "maskIoU": round(iou, 4),
        "partialBorderTouch": border_touch,
        "gtAreaRatio": round(gt_area_ratio, 4)
    })
print(json.dumps(out))
`;
  const res = execFileSync('python3', ['-c', py], {
    input: JSON.stringify(items),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(res);
}

function summarizeQuadRows(rows, iouKey = 'iou') {
  const ious = rows.map((r) => r[iouKey]);
  const methods = rows.reduce((acc, r) => {
    acc[r.method] = (acc[r.method] || 0) + 1;
    return acc;
  }, {});
  return {
    count: rows.length,
    iou: computeStats(ious, 4),
    pass80Pct: rows.length ? Number(((rows.filter((r) => r[iouKey] >= 0.8).length / rows.length) * 100).toFixed(1)) : 0,
    pass85Pct: rows.length ? Number(((rows.filter((r) => r[iouKey] >= 0.85).length / rows.length) * 100).toFixed(1)) : 0,
    pass90Pct: rows.length ? Number(((rows.filter((r) => r[iouKey] >= 0.9).length / rows.length) * 100).toFixed(1)) : 0,
    methods,
    elapsedMs: computeStats(rows.map((r) => r.elapsedMs), 2),
  };
}

console.log('OpenCV 4.12 WASM yükleniyor...');
const cv = await loadLocalOpenCv();
ensureDir(STEP1_RESULTS_DIR);

// 1) DocScanner (48 resmi test belgesi — kesin 4-köşe Polygon IoU & NCE)
const dsDir = path.join(EXTERNAL_DIR, 'docscanner');
const dsAnn = JSON.parse(fs.readFileSync(path.join(dsDir, 'annotations.json'), 'utf8'));
const docscannerRows = [];

for (let i = 0; i < dsAnn.length; i += 1) {
  const item = dsAnn[i];
  const imgPath = path.join(dsDir, 'images', `${item.id}.jpg`);
  const { width, height, rgba } = decodeImageRgba(imgPath, DEFAULT_MAX_SCAN_EDGE);
  const t0 = performance.now();
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const elapsedMs = Number((performance.now() - t0).toFixed(2));

  const scaleX = width / item.width;
  const scaleY = height / item.height;
  const gtOrdered = orderQuadCorners(item.corners.map(([x, y]) => ({ x: x * scaleX, y: y * scaleY })));
  const predOrdered = orderQuadCorners(det.corners);
  const iou = Number(computeQuadIoU(predOrdered, gtOrdered).toFixed(4));
  const ncePct = Number(computeNormalizedCornerError(predOrdered, gtOrdered, width, height).toFixed(2));

  docscannerRows.push({
    dataset: 'docscanner',
    id: item.id,
    group: item.category,
    level: item.level,
    width,
    height,
    detected: det.detected,
    method: det.method,
    confidence: Number((det.confidence || 0).toFixed(3)),
    areaRatio: Number((det.areaRatio || 0).toFixed(3)),
    iou,
    ncePct,
    elapsedMs,
  });
  process.stdout.write(`\rDocScanner: ${i + 1}/${dsAnn.length}`);
}
console.log('');

// 2) MIDV-500 (60 validation karesi — piksel maske IoU)
const midvDir = path.join(EXTERNAL_DIR, 'midv500');
const midvAnn = JSON.parse(fs.readFileSync(path.join(midvDir, 'annotations.json'), 'utf8'));
const midvRaw = [];

for (let i = 0; i < midvAnn.length; i += 1) {
  const item = midvAnn[i];
  const imgPath = path.join(midvDir, 'images', `${item.id}.jpg`);
  const maskPath = path.join(midvDir, 'masks', `${item.id}.png`);
  const { width, height, rgba } = decodeImageRgba(imgPath);
  const t0 = performance.now();
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const elapsedMs = Number((performance.now() - t0).toFixed(2));

  midvRaw.push({
    id: item.id,
    width,
    height,
    maskPath,
    corners: orderQuadCorners(det.corners),
    detected: det.detected,
    method: det.method,
    confidence: Number((det.confidence || 0).toFixed(3)),
    areaRatio: Number((det.areaRatio || 0).toFixed(3)),
    elapsedMs,
  });
  process.stdout.write(`\rMIDV-500: ${i + 1}/${midvAnn.length}`);
}
console.log('');

const midvMasks = computeMidvMaskMetricsBatch(midvRaw);
const midvRows = midvRaw.map((r, idx) => ({
  dataset: 'midv500',
  id: r.id,
  group: midvMasks[idx].partialBorderTouch ? 'partial_crop' : 'full_in_frame',
  level: midvMasks[idx].partialBorderTouch ? 'partial' : 'full',
  width: r.width,
  height: r.height,
  detected: r.detected,
  method: r.method,
  confidence: r.confidence,
  areaRatio: r.areaRatio,
  iou: midvMasks[idx].maskIoU,
  ncePct: null,
  gtAreaRatio: midvMasks[idx].gtAreaRatio,
  partialBorderTouch: midvMasks[idx].partialBorderTouch,
  elapsedMs: r.elapsedMs,
}));

// 3) FUNSD Düz Taranmış Sayfa Koruması (50 resmi test formunun tamamı)
const funsdImgDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/images');
const funsdFiles = fs.readdirSync(funsdImgDir).filter((f) => f.endsWith('.png')).sort();
const funsdFlatRows = [];

for (let i = 0; i < funsdFiles.length; i += 1) {
  const fname = funsdFiles[i];
  const { width, height, rgba } = decodeImageRgba(path.join(funsdImgDir, fname), DEFAULT_MAX_SCAN_EDGE);
  const t0 = performance.now();
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const elapsedMs = Number((performance.now() - t0).toFixed(2));
  const fullQuad = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const iou = Number(computeQuadIoU(orderQuadCorners(det.corners), fullQuad).toFixed(4));
  funsdFlatRows.push({
    dataset: 'funsd_flat_guard',
    id: fname.replace(/\.png$/i, ''),
    group: 'flat_scan',
    level: 'flat',
    width,
    height,
    detected: det.detected,
    method: det.method,
    confidence: Number((det.confidence || 0).toFixed(3)),
    areaRatio: Number((det.areaRatio || 0).toFixed(3)),
    iou,
    ncePct: null,
    elapsedMs,
  });
  process.stdout.write(`\rFUNSD düz tarama kontrolü: ${i + 1}/${funsdFiles.length}`);
}
console.log('');

// 4) Gerçek iPhone 13 Kamera Seti (22 fotoğraf — 12 MP -> maxEdge + EXIF orient + kenar tespiti)
const camDir = path.join(EXTERNAL_DIR, 'real_camera');
const camFiles = fs.readdirSync(camDir).filter((f) => /^P\d+[A-B]?_.*\.(jpg|jpeg|png)$/i.test(f)).sort();
const camRows = [];

for (let i = 0; i < camFiles.length; i += 1) {
  const fname = camFiles[i];
  const condition = fname.replace(/^P\d+[A-B]?_/i, '').replace(/\.[^.]+$/, '');
  const { width, height, rgba } = decodeImageRgba(path.join(camDir, fname), DEFAULT_MAX_SCAN_EDGE);
  const t0 = performance.now();
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const elapsedMs = Number((performance.now() - t0).toFixed(2));
  camRows.push({
    dataset: 'real_camera',
    id: fname.replace(/\.[^.]+$/, ''),
    group: condition,
    level: condition,
    width,
    height,
    detected: det.detected,
    method: det.method,
    confidence: Number((det.confidence || 0).toFixed(3)),
    areaRatio: Number((det.areaRatio || 0).toFixed(3)),
    iou: null,
    ncePct: null,
    elapsedMs,
  });
  process.stdout.write(`\rGerçek Kamera: ${i + 1}/${camFiles.length}`);
}
console.log('');

const dsByCategory = {};
for (const cat of ['handwritten', 'printed_a4', 'receipts', 'textbook_pages']) {
  const subset = docscannerRows.filter((r) => r.group === cat);
  dsByCategory[cat] = {
    ...summarizeQuadRows(subset),
    ncePct: computeStats(subset.map((r) => r.ncePct), 2),
  };
}
const dsByLevel = {};
for (const lvl of ['S1', 'S2', 'S3', 'S4']) {
  const subset = docscannerRows.filter((r) => r.level === lvl);
  dsByLevel[lvl] = {
    ...summarizeQuadRows(subset),
    ncePct: computeStats(subset.map((r) => r.ncePct), 2),
  };
}

const report = {
  generatedAt: new Date().toISOString(),
  gitCommit: getGitCommitHash(),
  docscanner: {
    overall: {
      ...summarizeQuadRows(docscannerRows),
      ncePct: computeStats(docscannerRows.map((r) => r.ncePct), 2),
    },
    byCategory: dsByCategory,
    byLevel: dsByLevel,
    worst8: [...docscannerRows].sort((a, b) => a.iou - b.iou).slice(0, 8),
  },
  midv500: {
    overall: summarizeQuadRows(midvRows),
    fullInFrame: summarizeQuadRows(midvRows.filter((r) => !r.partialBorderTouch)),
    partialCrop: summarizeQuadRows(midvRows.filter((r) => r.partialBorderTouch)),
    worst8: [...midvRows].sort((a, b) => a.iou - b.iou).slice(0, 8),
  },
  funsdFlatGuard: {
    total: funsdFlatRows.length,
    flatDocumentDetected: funsdFlatRows.filter((r) => r.method === 'flat_document').length,
    overCroppedUnder85: funsdFlatRows.filter((r) => r.iou < 0.85).length,
    iou: computeStats(funsdFlatRows.map((r) => r.iou), 4),
    elapsedMs: computeStats(funsdFlatRows.map((r) => r.elapsedMs), 2),
  },
  realCameraDetection: {
    total: camRows.length,
    detectedCount: camRows.filter((r) => r.detected).length,
    methods: camRows.reduce((acc, r) => {
      acc[r.method] = (acc[r.method] || 0) + 1;
      return acc;
    }, {}),
    confidence: computeStats(camRows.map((r) => r.confidence), 3),
    elapsedMs: computeStats(camRows.map((r) => r.elapsedMs), 2),
  },
};

const jsonPath = path.join(STEP1_RESULTS_DIR, 'geometry_results.json');
const csvPath = path.join(STEP1_RESULTS_DIR, 'geometry_per_file.csv');
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
writeCsv(
  csvPath,
  ['dataset', 'id', 'group', 'level', 'width', 'height', 'detected', 'method', 'confidence', 'areaRatio', 'iou', 'ncePct', 'elapsedMs'],
  [...docscannerRows, ...midvRows, ...funsdFlatRows, ...camRows]
);

console.log('\n=== ADIM 1A: GEOMETRİ ÖZETİ ===');
console.log('Commit:', report.gitCommit);
console.log(
  `DocScanner (48): Ort. IoU=${report.docscanner.overall.iou.mean}, Medyan IoU=${report.docscanner.overall.iou.median}, Medyan NCE=%${report.docscanner.overall.ncePct.median}, IoU>=0.85=%${report.docscanner.overall.pass85Pct}, IoU>=0.90=%${report.docscanner.overall.pass90Pct}`
);
console.log(
  `MIDV-500 (60):   Ort. Mask IoU=${report.midv500.overall.iou.mean}, Medyan=${report.midv500.overall.iou.median} | Tam Kadraj (44): Ort=${report.midv500.fullInFrame.iou.mean}, Medyan=${report.midv500.fullInFrame.iou.median}, IoU>=0.85=%${report.midv500.fullInFrame.pass85Pct}`
);
console.log(
  `FUNSD Düz Tarama (${report.funsdFlatGuard.total}): flat_document=${report.funsdFlatGuard.flatDocumentDetected}/${report.funsdFlatGuard.total}, aşırı kırpma(<0.85)=${report.funsdFlatGuard.overCroppedUnder85}`
);
console.log(
  `Gerçek Kamera (${report.realCameraDetection.total}): tespit=${report.realCameraDetection.detectedCount}/${report.realCameraDetection.total}, yöntemler=${JSON.stringify(report.realCameraDetection.methods)}, ort. süre=${report.realCameraDetection.elapsedMs.mean} ms`
);
console.log('\nKaydedildi:', jsonPath);
console.log('Kaydedildi:', csvPath);
