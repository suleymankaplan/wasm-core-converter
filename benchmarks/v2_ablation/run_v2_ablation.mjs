import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeBowMetrics,
  computeNormalizedCornerError,
  computeQuadIoU,
  computeStats,
  decodeImageRgba,
  encodeRgbaToPng,
  ensureDir,
  getGitCommitHash,
  getImageDimensions,
  importRepoModule,
  loadLocalOpenCv,
  resizeImageFileToPng,
  writeCsv,
} from '../step1/common.mjs';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { computeOcrProcessingDimensions, normalizeTesseractBlocks } = await importRepoModule(
  'src/engines/ocrEngine.js'
);
const { detectPiiInText } = await importRepoModule('src/engines/piiDetector.js');
const { evaluateOcrAccuracy } = await importRepoModule('src/utils/ocrMetrics.js');
const { evaluatePiiDetection } = await importRepoModule('src/utils/piiMetrics.js');
const { DEFAULT_MAX_SCAN_EDGE, DEFAULT_SAFETY_SHRINK, orderQuadCorners } = await importRepoModule(
  'src/utils/scanGeometry.js'
);

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/v2_ablation');
const NATIVE_PY = '/tmp/wasmdoc-bench-venv/bin/python';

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

function buildFunsdGroundTruth(annPath) {
  const j = JSON.parse(fs.readFileSync(annPath, 'utf8'));
  const items = [];
  for (const block of j.form || []) {
    const words =
      Array.isArray(block.words) && block.words.length
        ? block.words
        : [{ text: block.text, box: block.box }];
    for (const w of words) {
      const txt = String(w.text || '').trim();
      if (!txt) continue;
      const box = w.box || block.box || [0, 0, 0, 0];
      items.push({
        text: txt,
        x0: box[0],
        y0: box[1],
        h: Math.max(8, (box[3] || box[1] + 10) - box[1]),
      });
    }
  }
  items.sort((a, b) => {
    const tol = Math.min(a.h, b.h) * 0.6;
    if (Math.abs(a.y0 - b.y0) > tol) return a.y0 - b.y0;
    return a.x0 - b.x0;
  });
  return items.map((i) => i.text).join(' ');
}

function buildSroieGroundTruth(entry) {
  const words = entry.words || [];
  const bboxes = entry.bboxes || [];
  const items = words
    .map((text, idx) => {
      const b = bboxes[idx] || [0, idx * 10, 0, idx * 10 + 10];
      return {
        text: String(text || '').trim(),
        x0: b[0],
        y0: b[1],
        h: Math.max(8, (b[3] || b[1] + 10) - b[1]),
      };
    })
    .filter((i) => i.text);
  items.sort((a, b) => {
    const tol = Math.min(a.h, b.h) * 0.6;
    if (Math.abs(a.y0 - b.y0) > tol) return a.y0 - b.y0;
    return a.x0 - b.x0;
  });
  return items.map((i) => i.text).join(' ');
}

function normalizeSub(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function computeSroieEntityRecall(entities, hypText) {
  const normHyp = normalizeSub(hypText);
  const fields = ['company', 'date', 'address', 'total'];
  let found = 0;
  let total = 0;
  for (const k of fields) {
    const v = entities?.[k];
    if (!v) continue;
    total += 1;
    if (normHyp.includes(normalizeSub(v))) found += 1;
  }
  return total ? Number(((found / total) * 100).toFixed(1)) : 100;
}

function decodeHtmlToPlainText(fragment) {
  return String(fragment || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|h1|h2|h3|tr|section)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, '  ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function loadRealCameraGroundTruth() {
  const originalsDir = path.join(EXTERNAL_DIR, 'real_camera/originals');
  const html = fs.readFileSync(path.join(originalsDir, 'wasmdoc_baski_10_sayfa.html'), 'utf8');
  const gtJson = JSON.parse(
    fs.readFileSync(path.join(originalsDir, 'ground_truth_10_sayfa.json'), 'utf8')
  );
  const sections = [...html.matchAll(/<section class="page">([\s\S]*?)<\/section>/g)].map((m) => m[1]);
  const map = new Map();
  for (let i = 0; i < 9; i += 1) {
    const key = `P${String(i + 1).padStart(2, '0')}`;
    const pageMeta = gtJson.pages[i];
    map.set(key, {
      key,
      pageId: pageMeta.id,
      text: decodeHtmlToPlainText(sections[i] || ''),
      pii: pageMeta.pii.map((e) => ({ category: e.type, value: e.value })),
      hardNegatives: pageMeta.hard_negatives || [],
    });
  }
  const page10Html = sections[9] || '';
  const cardsHtml = [...page10Html.matchAll(/<div class="id-card[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/g)].map(
    (m) => m[0]
  );
  const page10Meta = gtJson.pages[9];
  map.set('P10A', {
    key: 'P10A',
    pageId: 'P10A_kart_lacivert',
    text: decodeHtmlToPlainText(cardsHtml[0] || ''),
    pii: page10Meta.pii.slice(0, 5).map((e) => ({ category: e.type, value: e.value })),
    hardNegatives: page10Meta.hard_negatives || [],
  });
  map.set('P10B', {
    key: 'P10B',
    pageId: 'P10B_kart_yesil',
    text: decodeHtmlToPlainText(cardsHtml[1] || ''),
    pii: page10Meta.pii.slice(5).map((e) => ({ category: e.type, value: e.value })),
    hardNegatives: page10Meta.hard_negatives || [],
  });
  return map;
}

function normalizeForEntityMatch(category, value) {
  const s = String(value || '').toLocaleLowerCase('tr-TR').trim();
  if (['TCKN', 'VKN', 'CREDIT_CARD', 'IBAN'].includes(category)) {
    return s.replace(/[^a-z0-9]/g, '');
  }
  if (category === 'PHONE') {
    const digits = s.replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : digits;
  }
  if (category === 'EMAIL') {
    return s.replace(/[^a-z0-9.]/g, '');
  }
  return s.replace(/\s+/g, ' ');
}

function deduplicatePredictions(preds) {
  const seen = new Set();
  const unique = [];
  for (const p of preds) {
    const key = `${p.category}::${normalizeForEntityMatch(p.category, p.value)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(p);
    }
  }
  return unique;
}

function evaluateEntityLevelPii(gtList, predList) {
  const matchedGt = new Set();
  const matchedPred = new Set();

  const isEntityMatch = (g, p) => {
    if (g.category !== p.category) return false;
    const ng = normalizeForEntityMatch(g.category, g.value);
    const np = normalizeForEntityMatch(p.category, p.value);
    if (!ng || !np) return false;
    if (ng === np) return true;
    if (g.category === 'EMAIL') {
      const [gLocal, gDom] = String(g.value).toLowerCase().split('@');
      const pLower = String(p.value).toLowerCase();
      return Boolean(gLocal && gDom && pLower.includes(gLocal.slice(0, 5)) && pLower.includes(gDom));
    }
    if (g.category === 'ADDRESS' || g.category === 'PERSON') {
      const gToks = ng.split(' ').filter((t) => t.length >= 2);
      const pToks = np.split(' ').filter((t) => t.length >= 2);
      if (!gToks.length || !pToks.length) return false;
      const hit = gToks.filter((t) => pToks.includes(t)).length;
      return hit / gToks.length >= 0.65;
    }
    if (g.category === 'IBAN' || g.category === 'TCKN') {
      const normOcr = (x) => x.replace(/o/g, '0').replace(/[il|]/g, '1');
      if (normOcr(ng) === normOcr(np)) return true;
    }
    return ng.includes(np) || np.includes(ng);
  };

  for (let pi = 0; pi < predList.length; pi += 1) {
    for (let gi = 0; gi < gtList.length; gi += 1) {
      if (matchedGt.has(gi)) continue;
      if (isEntityMatch(gtList[gi], predList[pi])) {
        matchedGt.add(gi);
        matchedPred.add(pi);
        break;
      }
    }
  }

  const tp = matchedGt.size;
  const fp = predList.length - matchedPred.size;
  const fn = gtList.length - matchedGt.size;
  return {
    tp,
    fp,
    fn,
    missed: gtList.filter((_, idx) => !matchedGt.has(idx)),
    falsePositives: predList.filter((_, idx) => !matchedPred.has(idx)),
  };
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

// === 1. GEOMETRİ V2 ===
console.log('1/5) Geometri v2 (DocScanner 48 + MIDV-500 60 + FUNSD 50)...');
const dsDir = path.join(EXTERNAL_DIR, 'docscanner');
const dsAnn = JSON.parse(fs.readFileSync(path.join(dsDir, 'annotations.json'), 'utf8'));
const dsIous = [];
const dsNces = [];
for (const item of dsAnn) {
  const { width, height, rgba } = decodeImageRgba(path.join(dsDir, 'images', `${item.id}.jpg`), DEFAULT_MAX_SCAN_EDGE);
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const sx = width / item.width;
  const sy = height / item.height;
  const gt = orderQuadCorners(item.corners.map(([x, y]) => ({ x: x * sx, y: y * sy })));
  const pred = orderQuadCorners(det.corners);
  dsIous.push(Number(computeQuadIoU(pred, gt).toFixed(4)));
  dsNces.push(Number(computeNormalizedCornerError(pred, gt, width, height).toFixed(2)));
}

const midvDir = path.join(EXTERNAL_DIR, 'midv500');
const midvAnn = JSON.parse(fs.readFileSync(path.join(midvDir, 'annotations.json'), 'utf8'));
const midvItems = [];
for (const item of midvAnn) {
  const { width, height, rgba } = decodeImageRgba(path.join(midvDir, 'images', `${item.id}.jpg`));
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  midvItems.push({
    id: item.id,
    maskPath: path.join(midvDir, 'masks', `${item.id}.png`),
    corners: orderQuadCorners(det.corners),
  });
}
const midvMasks = computeMidvMaskMetricsBatch(midvItems);
const midvAllIous = midvMasks.map((m) => m.maskIoU);
const midvFullIous = midvMasks.filter((m) => !m.partialBorderTouch).map((m) => m.maskIoU);

const funsdImgDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/images');
const funsdFiles = fs.readdirSync(funsdImgDir).filter((f) => f.endsWith('.png')).sort();
let funsdFlat = 0;
let funsdOver85 = 0;
const funsdIous = [];
for (const fname of funsdFiles) {
  const { width, height, rgba } = decodeImageRgba(path.join(funsdImgDir, fname), DEFAULT_MAX_SCAN_EDGE);
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  if (det.method === 'flat_document') funsdFlat += 1;
  const gt = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const iou = Number(computeQuadIoU(orderQuadCorners(det.corners), gt).toFixed(4));
  funsdIous.push(iou);
  if (iou < 0.85) funsdOver85 += 1;
}

const geometryV2 = {
  docscanner48: { ...summarizeIoU(dsIous), nceMeanPct: computeStats(dsNces, 2).mean, nceMedianPct: computeStats(dsNces, 2).median },
  midv500_60: {
    overall: summarizeIoU(midvAllIous),
    fullInFrame: summarizeIoU(midvFullIous),
  },
  funsd50: {
    flatDocumentDetected: funsdFlat,
    overCroppedUnder85: funsdOver85,
    meanIoU: computeStats(funsdIous, 4).mean,
  },
};
console.log('   Geometri v2:', JSON.stringify(geometryV2));

// === 2. OCR V2 (FUNSD 50 + SROIE 30, gürültü filtresi açık) ===
console.log('2/5) OCR v2 (FUNSD 50 + SROIE 30, normalizeTesseractBlocks gürültü filtresi)...');
const engWorker = await createWorker('eng', 1, {
  langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
  cacheMethod: 'none',
  gzip: true,
});

let ocrV2;
try {
  const funsdAnnDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/annotations');
  const fCers = [];
  const fWers = [];
  const fF1s = [];
  for (let i = 0; i < funsdFiles.length; i += 1) {
    const fname = funsdFiles[i];
    const id = fname.replace(/\.png$/i, '');
    const imgPath = path.join(funsdImgDir, fname);
    const gt = buildFunsdGroundTruth(path.join(funsdAnnDir, `${id}.json`));
    const { width, height } = getImageDimensions(imgPath);
    const dims = computeOcrProcessingDimensions(width, height, DEFAULT_MAX_SCAN_EDGE);
    const buf = dims.wasResized ? resizeImageFileToPng(imgPath, dims.width, dims.height) : fs.readFileSync(imgPath);
    const { data } = await engWorker.recognize(buf, {}, { text: true, blocks: true });
    const parsed = normalizeTesseractBlocks(data, dims.width, dims.height, { filterNoise: true });
    const acc = evaluateOcrAccuracy(gt, parsed.text);
    const bow = computeBowMetrics(gt, parsed.text);
    fCers.push(Number(acc.cerPercent.toFixed(2)));
    fWers.push(Number(acc.werPercent.toFixed(2)));
    fF1s.push(bow.f1Pct);
  }

  const sroieAnn = JSON.parse(fs.readFileSync(path.join(EXTERNAL_DIR, 'sroie/annotations.json'), 'utf8'));
  const sCers = [];
  const sWers = [];
  const sF1s = [];
  const sEnts = [];
  for (const entry of sroieAnn) {
    const imgPath = path.join(EXTERNAL_DIR, 'sroie/images', `${entry.id}.jpg`);
    const gt = buildSroieGroundTruth(entry);
    const { width, height } = getImageDimensions(imgPath);
    const dims = computeOcrProcessingDimensions(width, height, DEFAULT_MAX_SCAN_EDGE);
    const buf = dims.wasResized ? resizeImageFileToPng(imgPath, dims.width, dims.height) : fs.readFileSync(imgPath);
    const { data } = await engWorker.recognize(buf, {}, { text: true, blocks: true });
    const parsed = normalizeTesseractBlocks(data, dims.width, dims.height, { filterNoise: true });
    const acc = evaluateOcrAccuracy(gt, parsed.text);
    const bow = computeBowMetrics(gt, parsed.text);
    sCers.push(Number(acc.cerPercent.toFixed(2)));
    sWers.push(Number(acc.werPercent.toFixed(2)));
    sF1s.push(bow.f1Pct);
    sEnts.push(computeSroieEntityRecall(entry.entities, parsed.text));
  }

  ocrV2 = {
    funsd50: {
      cerMeanPct: computeStats(fCers, 2).mean,
      cerMedianPct: computeStats(fCers, 2).median,
      werMeanPct: computeStats(fWers, 2).mean,
      werMedianPct: computeStats(fWers, 2).median,
      bowF1MeanPct: computeStats(fF1s, 2).mean,
      bowF1MedianPct: computeStats(fF1s, 2).median,
    },
    sroie30RawUpscaled: {
      cerMeanPct: computeStats(sCers, 2).mean,
      werMeanPct: computeStats(sWers, 2).mean,
      bowF1MeanPct: computeStats(sF1s, 2).mean,
      entityRecallMeanPct: computeStats(sEnts, 1).mean,
    },
  };
} finally {
  await engWorker.terminate();
}
console.log('   OCR v2:', JSON.stringify(ocrV2));

// === 3. REAL IPHONE 13 22 FOTO UÇTAN UCA (OpenCV v2 + OCR v2 + PII v2) ===
console.log('3/5) Gerçek iPhone 13 22 fotoğraf uçtan uca (OpenCV v2 + OCR v2 + PII v2)...');
const turWorker = await createWorker('tur', 1, {
  langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
  cacheMethod: 'none',
  gzip: true,
});

const camDir = path.join(EXTERNAL_DIR, 'real_camera');
const gtMap = loadRealCameraGroundTruth();
const camFiles = fs
  .readdirSync(camDir)
  .filter((f) => /^P\d+[A-B]?_.*\.(jpg|jpeg|png)$/i.test(f))
  .sort();

const camCers = [];
const camWers = [];
const camBowF1s = [];
let entTp = 0;
let entFp = 0;
let entFn = 0;
let strictTp = 0;
let strictFp = 0;
let strictFn = 0;
let hardNegFp = 0;
const camPerFile = [];

try {
  for (const fname of camFiles) {
    const stem = fname.replace(/\.[^.]+$/, '');
    const m = stem.match(/^(P\d+[A-B]?)_(.+)$/i);
    if (!m) continue;
    const gt = gtMap.get(m[1].toUpperCase());
    if (!gt) continue;

    const imgPath = path.join(camDir, fname);
    const { width, height, rgba } = decodeImageRgba(imgPath, DEFAULT_MAX_SCAN_EDGE);
    const det = detectDocumentQuadCv(cv, { rgba, width, height });
    const warped = warpAndEnhanceCv(cv, { rgba, width, height }, det.corners, {
      enhanceMode: 'scan_color',
      aspectMode: 'auto',
      safetyShrink: DEFAULT_SAFETY_SHRINK,
    });
    const ocrDims = computeOcrProcessingDimensions(warped.width, warped.height, DEFAULT_MAX_SCAN_EDGE);
    const pngBuf = encodeRgbaToPng(warped.rgba, warped.width, warped.height, ocrDims.width, ocrDims.height);
    const { data } = await turWorker.recognize(pngBuf, {}, { text: true, blocks: true });
    const parsed = normalizeTesseractBlocks(data, ocrDims.width, ocrDims.height, { filterNoise: true });

    const acc = evaluateOcrAccuracy(gt.text, parsed.text);
    const bow = computeBowMetrics(gt.text, parsed.text);
    camCers.push(Number(acc.cerPercent.toFixed(2)));
    camWers.push(Number(acc.werPercent.toFixed(2)));
    camBowF1s.push(bow.f1Pct);

    const rawPreds = detectPiiInText(parsed.text, { includeContextual: true });
    const preds = deduplicatePredictions(rawPreds);
    const strict = evaluatePiiDetection(gt.pii, preds);
    const entity = evaluateEntityLevelPii(gt.pii, preds);

    strictTp += strict.tp;
    strictFp += strict.fp;
    strictFn += strict.fn;
    entTp += entity.tp;
    entFp += entity.fp;
    entFn += entity.fn;

    for (const hn of gt.hardNegatives) {
      const nHn = String(hn).toLowerCase().replace(/\s+/g, '');
      if (preds.some((p) => String(p.value).toLowerCase().replace(/\s+/g, '').includes(nHn))) {
        hardNegFp += 1;
      }
    }

    camPerFile.push({
      file: fname,
      method: det.method,
      areaRatio: Number(det.areaRatio.toFixed(3)),
      cerPct: Number(acc.cerPercent.toFixed(2)),
      werPct: Number(acc.werPercent.toFixed(2)),
      bowF1Pct: bow.f1Pct,
      gtPii: gt.pii.length,
      entTp: entity.tp,
      entFp: entity.fp,
      entFn: entity.fn,
      missed: entity.missed.map((x) => `${x.category}:${x.value}`),
    });
  }
} finally {
  await turWorker.terminate();
}

const calcPrf = (tp, fp, fn) => {
  const p = tp + fp > 0 ? tp / (tp + fp) : 1;
  const r = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
  return {
    tp,
    fp,
    fn,
    precisionPct: Number((p * 100).toFixed(2)),
    recallPct: Number((r * 100).toFixed(2)),
    f1Pct: Number((f1 * 100).toFixed(2)),
  };
};

const realCameraV2 = {
  totalFiles: camPerFile.length,
  ocr: {
    cerMeanPct: computeStats(camCers, 2).mean,
    cerMedianPct: computeStats(camCers, 2).median,
    werMeanPct: computeStats(camWers, 2).mean,
    werMedianPct: computeStats(camWers, 2).median,
    bowF1MeanPct: computeStats(camBowF1s, 2).mean,
    bowF1MedianPct: computeStats(camBowF1s, 2).median,
  },
  piiEntityLevel: calcPrf(entTp, entFp, entFn),
  piiStrictLevel: calcPrf(strictTp, strictFp, strictFn),
  hardNegativeFalsePositives: hardNegFp,
  perFile: camPerFile,
};
console.log('   Real Camera v2:', JSON.stringify({ ocr: realCameraV2.ocr, piiEntityLevel: realCameraV2.piiEntityLevel, hardNegativeFalsePositives: hardNegFp }));

// === 4. ADIM 3 GERÇEK VERİ ADLİ DENETİM V2 (birebir aynı betik, v2 çıktısı ayrı dizinde) ===
console.log('4/5) Adım 3 Gerçek Veri Adli Denetimi v2 çalıştırılıyor...');
execFileSync(
  process.execPath,
  ['--import', './benchmarks/step1/esm_loader.mjs', 'benchmarks/step3_real/eval_step3_real_forensic.mjs'],
  {
    cwd: REPO_ROOT,
    env: { ...process.env, STEP3_OUT_DIR: 'benchmarks/results/v2_ablation/step3_real_v2' },
    stdio: 'inherit',
  }
);
const forensicV2 = JSON.parse(
  fs.readFileSync(path.join(OUT_DIR, 'step3_real_v2/step3_real_forensic_results.json'), 'utf8')
);

// === 5. TAB 127 ZERO-FP REGRESYON KONTROLÜ (piiDetector v2) ===
console.log('5/5) TAB 127 ECHR test seti zero-FP kontrolü...');
const tabCases = JSON.parse(fs.readFileSync(path.join(EXTERNAL_DIR, 'real_datasets/tab/echr_test.json'), 'utf8'));
let tabTotalPreds = 0;
for (const c of tabCases) {
  tabTotalPreds += detectPiiInText(c.text || '', { includeContextual: true }).length;
}

// === V1 BASELINE DOSYALARINI OKU VE V1 vs V2 KARŞILAŞTIRMA TABLOSU ÜRET ===
const v1Geom = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/results/step1/geometry_results.json'), 'utf8'));
const v1Ocr = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/results/step1/ocr_external_results.json'), 'utf8'));
const v1Cam = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/results/step1/real_camera_results.json'), 'utf8'));
const v1Step3 = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/results/step3_real/step3_real_forensic_results.json'), 'utf8')
);

const delta = (a, b, dec = 2) => Number((b - a).toFixed(dec));
const comparisonRows = [
  { metric: 'FUNSD 50 Flat-Scan Tespiti (/50)', v1: v1Geom.funsdFlatGuard.flatDocumentDetected, v2: geometryV2.funsd50.flatDocumentDetected, delta: geometryV2.funsd50.flatDocumentDetected - v1Geom.funsdFlatGuard.flatDocumentDetected },
  { metric: 'FUNSD 50 Aşırı Kırpma (<0.85)', v1: v1Geom.funsdFlatGuard.overCroppedUnder85, v2: geometryV2.funsd50.overCroppedUnder85, delta: geometryV2.funsd50.overCroppedUnder85 - v1Geom.funsdFlatGuard.overCroppedUnder85 },
  { metric: 'FUNSD 50 Ort. IoU', v1: v1Geom.funsdFlatGuard.iou.mean, v2: geometryV2.funsd50.meanIoU, delta: delta(v1Geom.funsdFlatGuard.iou.mean, geometryV2.funsd50.meanIoU, 4) },
  { metric: 'MIDV-500 60 Ort. IoU', v1: v1Geom.midv500.overall.iou.mean, v2: geometryV2.midv500_60.overall.mean, delta: delta(v1Geom.midv500.overall.iou.mean, geometryV2.midv500_60.overall.mean, 4) },
  { metric: 'MIDV-500 60 Pass@80 (%)', v1: v1Geom.midv500.overall.pass80Pct, v2: geometryV2.midv500_60.overall.pass80Pct, delta: delta(v1Geom.midv500.overall.pass80Pct, geometryV2.midv500_60.overall.pass80Pct, 1) },
  { metric: 'MIDV-500 60 Pass@85 (%)', v1: v1Geom.midv500.overall.pass85Pct, v2: geometryV2.midv500_60.overall.pass85Pct, delta: delta(v1Geom.midv500.overall.pass85Pct, geometryV2.midv500_60.overall.pass85Pct, 1) },
  { metric: 'MIDV-500 Full-in-Frame Ort. IoU', v1: v1Geom.midv500.fullInFrame.iou.mean, v2: geometryV2.midv500_60.fullInFrame.mean, delta: delta(v1Geom.midv500.fullInFrame.iou.mean, geometryV2.midv500_60.fullInFrame.mean, 4) },
  { metric: 'DocScanner 48 Medyan IoU', v1: v1Geom.docscanner.overall.iou.median, v2: geometryV2.docscanner48.median, delta: delta(v1Geom.docscanner.overall.iou.median, geometryV2.docscanner48.median, 4) },
  { metric: 'DocScanner 48 Medyan NCE (%)', v1: v1Geom.docscanner.overall.ncePct.median, v2: geometryV2.docscanner48.nceMedianPct, delta: delta(v1Geom.docscanner.overall.ncePct.median, geometryV2.docscanner48.nceMedianPct, 2) },
  { metric: 'FUNSD 50 OCR Ort. CER (%)', v1: v1Ocr.funsd50.summary.cerPct.mean, v2: ocrV2.funsd50.cerMeanPct, delta: delta(v1Ocr.funsd50.summary.cerPct.mean, ocrV2.funsd50.cerMeanPct, 2) },
  { metric: 'FUNSD 50 OCR Ort. WER (%)', v1: v1Ocr.funsd50.summary.werPct.mean, v2: ocrV2.funsd50.werMeanPct, delta: delta(v1Ocr.funsd50.summary.werPct.mean, ocrV2.funsd50.werMeanPct, 2) },
  { metric: 'FUNSD 50 OCR BoW-F1 (%)', v1: v1Ocr.funsd50.summary.bowF1Pct.mean, v2: ocrV2.funsd50.bowF1MeanPct, delta: delta(v1Ocr.funsd50.summary.bowF1Pct.mean, ocrV2.funsd50.bowF1MeanPct, 2) },
  { metric: 'SROIE 30 OCR Ort. WER (%)', v1: v1Ocr.sroie30.rawUpscaled.summary.werPct.mean, v2: ocrV2.sroie30RawUpscaled.werMeanPct, delta: delta(v1Ocr.sroie30.rawUpscaled.summary.werPct.mean, ocrV2.sroie30RawUpscaled.werMeanPct, 2) },
  { metric: 'SROIE 30 OCR BoW-F1 (%)', v1: v1Ocr.sroie30.rawUpscaled.summary.bowF1Pct.mean, v2: ocrV2.sroie30RawUpscaled.bowF1MeanPct, delta: delta(v1Ocr.sroie30.rawUpscaled.summary.bowF1Pct.mean, ocrV2.sroie30RawUpscaled.bowF1MeanPct, 2) },
  { metric: 'iPhone 13 22 Foto OCR Ort. CER (%)', v1: v1Cam.ocrSummary.cerPct.mean, v2: realCameraV2.ocr.cerMeanPct, delta: delta(v1Cam.ocrSummary.cerPct.mean, realCameraV2.ocr.cerMeanPct, 2) },
  { metric: 'iPhone 13 22 Foto OCR Ort. WER (%)', v1: v1Cam.ocrSummary.werPct.mean, v2: realCameraV2.ocr.werMeanPct, delta: delta(v1Cam.ocrSummary.werPct.mean, realCameraV2.ocr.werMeanPct, 2) },
  { metric: 'iPhone 13 22 Foto OCR BoW-F1 (%)', v1: v1Cam.ocrSummary.bowF1Pct.mean, v2: realCameraV2.ocr.bowF1MeanPct, delta: delta(v1Cam.ocrSummary.bowF1Pct.mean, realCameraV2.ocr.bowF1MeanPct, 2) },
  { metric: 'iPhone 13 22 Foto PII Varlık Precision (%)', v1: v1Cam.piiSummary.entityLevel.precisionPct, v2: realCameraV2.piiEntityLevel.precisionPct, delta: delta(v1Cam.piiSummary.entityLevel.precisionPct, realCameraV2.piiEntityLevel.precisionPct, 2) },
  { metric: 'iPhone 13 22 Foto PII Varlık Recall (%)', v1: v1Cam.piiSummary.entityLevel.recallPct, v2: realCameraV2.piiEntityLevel.recallPct, delta: delta(v1Cam.piiSummary.entityLevel.recallPct, realCameraV2.piiEntityLevel.recallPct, 2) },
  { metric: 'iPhone 13 22 Foto PII Varlık F1 (%)', v1: v1Cam.piiSummary.entityLevel.f1Pct, v2: realCameraV2.piiEntityLevel.f1Pct, delta: delta(v1Cam.piiSummary.entityLevel.f1Pct, realCameraV2.piiEntityLevel.f1Pct, 2) },
  { metric: 'Gerçek Veri Adli Denetim Geçiş (%)', v1: v1Step3.summary.passRatePct, v2: forensicV2.summary.passRatePct, delta: delta(v1Step3.summary.passRatePct, forensicV2.summary.passRatePct, 2) },
  { metric: 'Gerçek Veri Adli Denetim Geçen (/43)', v1: v1Step3.summary.passedCases, v2: forensicV2.summary.passedCases, delta: forensicV2.summary.passedCases - v1Step3.summary.passedCases },
];

const report = {
  generatedAt: new Date().toISOString(),
  v1BaselineCommit: '1905266',
  v2Commit: getGitCommitHash(),
  geometryV2,
  ocrV2,
  realCameraV2,
  forensicRealV2Summary: forensicV2.summary,
  tab127ZeroFpCheck: { docs: tabCases.length, totalPredictions: tabTotalPreds },
  v1VsV2Comparison: comparisonRows,
};

const jsonPath = path.join(OUT_DIR, 'v1_vs_v2_ablation.json');
const csvPath = path.join(OUT_DIR, 'v1_vs_v2_comparison.csv');
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
writeCsv(csvPath, ['metric', 'v1', 'v2', 'delta'], comparisonRows);

console.log('\n=== WASMDOC V1 (1905266) vs V2 ABLASYON TABLOSU ===');
for (const r of comparisonRows) {
  console.log(`${r.metric.padEnd(45)} | v1=${String(r.v1).padStart(7)} | v2=${String(r.v2).padStart(7)} | Δ=${r.delta >= 0 ? '+' : ''}${r.delta}`);
}
console.log('Kaydedildi:', jsonPath);
