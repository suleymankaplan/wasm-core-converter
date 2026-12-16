import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeBowMetrics,
  computeQuadIoU,
  computeStats,
  decodeImageRgba,
  encodeRgbaToPng,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  loadLocalOpenCv,
} from '../../step1/common.mjs';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { computeOcrProcessingDimensions, normalizeTesseractBlocks } = await importRepoModule(
  'src/engines/ocrEngine.js'
);
const { detectPiiInText } = await importRepoModule('src/engines/piiDetector.js');
const { evaluateOcrAccuracy } = await importRepoModule('src/utils/ocrMetrics.js');
const { evaluatePiiDetection } = await importRepoModule('src/utils/piiMetrics.js');
const { DEFAULT_DETECT_EDGE, DEFAULT_MAX_SCAN_EDGE, DEFAULT_SAFETY_SHRINK, computeSafeDimensions, orderQuadCorners } =
  await importRepoModule('src/utils/scanGeometry.js');

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/presidio_error');
const CACHE_PATH = '/tmp/wasmdoc_presidio_ocr_cache.json';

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
      difficulty: pageMeta.difficulty,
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
    difficulty: page10Meta.difficulty,
    text: decodeHtmlToPlainText(cardsHtml[0] || ''),
    pii: page10Meta.pii.slice(0, 5).map((e) => ({ category: e.type, value: e.value })),
    hardNegatives: page10Meta.hard_negatives || [],
  });
  map.set('P10B', {
    key: 'P10B',
    pageId: 'P10B_kart_yesil',
    difficulty: page10Meta.difficulty,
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

  return {
    tp: matchedGt.size,
    fp: predList.length - matchedPred.size,
    fn: gtList.length - matchedGt.size,
    matchedGtIndices: [...matchedGt],
    missed: gtList.filter((_, idx) => !matchedGt.has(idx)),
    falsePositives: predList.filter((_, idx) => !matchedPred.has(idx)),
  };
}

function diagnoseFlatScanMetrics(cv, { rgba, width, height }) {
  const safeDet = computeSafeDimensions(width, height, DEFAULT_DETECT_EDGE);
  const srcRgba = new cv.Mat(height, width, cv.CV_8UC4);
  srcRgba.data.set(rgba);
  let detRgba = srcRgba;
  if (safeDet.wasDownscaled) {
    detRgba = new cv.Mat();
    cv.resize(srcRgba, detRgba, new cv.Size(safeDet.width, safeDet.height), 0, 0, cv.INTER_AREA);
  }
  const w = detRgba.cols;
  const h = detRgba.rows;
  const data = detRgba.data;
  const stripX = Math.max(2, Math.round(w * 0.035));
  const stripY = Math.max(2, Math.round(h * 0.035));
  const innerSkipX = Math.max(1, Math.round(w * 0.01));
  const innerSkipY = Math.max(1, Math.round(h * 0.01));
  const stepX = Math.max(1, Math.floor(w / 160));
  const stepY = Math.max(1, Math.floor(h / 160));

  const isScannerWhite = (idx) => {
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    return minC >= 220 && maxC - minC <= 18;
  };

  const horizBorderRatio = (yStart, yEnd) => {
    let white = 0;
    let total = 0;
    const yStep = Math.max(1, Math.floor((yEnd - yStart) / 4));
    for (let y = yStart; y < yEnd; y += yStep) {
      for (let x = innerSkipX; x < w - innerSkipX; x += stepX) {
        total += 1;
        if (isScannerWhite((y * w + x) * 4)) white += 1;
      }
    }
    return total > 0 ? white / total : 0;
  };

  const vertBorderRatio = (xStart, xEnd) => {
    let white = 0;
    let total = 0;
    const xStep = Math.max(1, Math.floor((xEnd - xStart) / 4));
    for (let y = innerSkipY; y < h - innerSkipY; y += stepY) {
      for (let x = xStart; x < xEnd; x += xStep) {
        total += 1;
        if (isScannerWhite((y * w + x) * 4)) white += 1;
      }
    }
    return total > 0 ? white / total : 0;
  };

  const topRatio = Math.max(
    horizBorderRatio(0, stripY),
    horizBorderRatio(innerSkipY, Math.min(h, innerSkipY + stripY))
  );
  const botRatio = Math.max(
    horizBorderRatio(h - stripY, h),
    horizBorderRatio(Math.max(0, h - innerSkipY - stripY), h - innerSkipY)
  );
  const leftRatio = Math.max(
    vertBorderRatio(0, stripX),
    vertBorderRatio(innerSkipX, Math.min(w, innerSkipX + stripX))
  );
  const rightRatio = Math.max(
    vertBorderRatio(w - stripX, w),
    vertBorderRatio(Math.max(0, w - innerSkipX - stripX), w - innerSkipX)
  );

  let ink = 0;
  let brightWhite = 0;
  let chromaSum = 0;
  let total = 0;
  const x0 = Math.round(w * 0.08);
  const x1 = Math.round(w * 0.92);
  const y0 = Math.round(h * 0.08);
  const y1 = Math.round(h * 0.92);
  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      chromaSum += maxC - minC;
      total += 1;
      if (lum < 185) ink += 1;
      if (lum >= 215 && maxC - minC <= 14) brightWhite += 1;
    }
  }

  // Also inspect outermost 0..5% dark pixel fraction on each side
  const borderDarkFraction = (xA, xB, yA, yB) => {
    let dark = 0;
    let cnt = 0;
    for (let y = yA; y < yB; y += 1) {
      for (let x = xA; x < xB; x += 1) {
        const idx = (y * w + x) * 4;
        const lum = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
        cnt += 1;
        if (lum < 120) dark += 1;
      }
    }
    return cnt > 0 ? Number((dark / cnt).toFixed(4)) : 0;
  };

  const result = {
    detWidth: w,
    detHeight: h,
    topWhiteRatio: Number(topRatio.toFixed(4)),
    bottomWhiteRatio: Number(botRatio.toFixed(4)),
    leftWhiteRatio: Number(leftRatio.toFixed(4)),
    rightWhiteRatio: Number(rightRatio.toFixed(4)),
    minSideWhiteRatio: Number(Math.min(topRatio, botRatio, leftRatio, rightRatio).toFixed(4)),
    secondMinSideWhiteRatio: Number([topRatio, botRatio, leftRatio, rightRatio].sort((a, b) => a - b)[1].toFixed(4)),
    inkRatio: Number((ink / Math.max(1, total)).toFixed(4)),
    meanChroma: Number((chromaSum / Math.max(1, total)).toFixed(4)),
    brightRatio: Number((brightWhite / Math.max(1, total)).toFixed(4)),
    outerDarkFractions: {
      top5Pct: borderDarkFraction(0, w, 0, Math.max(1, Math.round(h * 0.05))),
      bottom5Pct: borderDarkFraction(0, w, Math.round(h * 0.95), h),
      left5Pct: borderDarkFraction(0, Math.max(1, Math.round(w * 0.05)), 0, h),
      right5Pct: borderDarkFraction(Math.round(w * 0.95), w, 0, h),
    },
  };

  if (detRgba !== srcRgba) detRgba.delete();
  srcRgba.delete();
  return result;
}

ensureDir(OUT_DIR);
const cv = await loadLocalOpenCv();

// === PART 1: 22 REAL IPHONE 13 PHOTOS (EXACT V2 PIPELINE) ===
console.log('1/2) Extracting exact WasmDoc v2 OCR texts & PII results on 22 real iPhone 13 photos...');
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

const docs = [];
let entTp = 0;
let entFp = 0;
let entFn = 0;
const wasmdocLatenciesMs = [];

try {
  for (const fname of camFiles) {
    const stem = fname.replace(/\.[^.]+$/, '');
    const m = stem.match(/^(P\d+[A-B]?)_(.+)$/i);
    if (!m) continue;
    const pageKey = m[1].toUpperCase();
    const condition = m[2];
    const gt = gtMap.get(pageKey);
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
    const parsedNoFilter = normalizeTesseractBlocks(data, ocrDims.width, ocrDims.height, { filterNoise: false });

    const acc = evaluateOcrAccuracy(gt.text, parsed.text);
    const bow = computeBowMetrics(gt.text, parsed.text);

    // Measure WasmDoc v2 detectPiiInText latency (average of 10 runs after 1 warmup to avoid JIT noise)
    detectPiiInText(parsed.text, { includeContextual: true });
    const t0 = performance.now();
    const ITER = 10;
    let rawPreds;
    for (let k = 0; k < ITER; k += 1) {
      rawPreds = detectPiiInText(parsed.text, { includeContextual: true });
    }
    const avgLatencyMs = Number(((performance.now() - t0) / ITER).toFixed(4));
    wasmdocLatenciesMs.push(avgLatencyMs);

    const preds = deduplicatePredictions(rawPreds);
    const entity = evaluateEntityLevelPii(gt.pii, preds);
    const strict = evaluatePiiDetection(gt.pii, preds);

    // Also test WasmDoc v2 on CLEAN ground-truth HTML text & unfiltered OCR text for root-cause separation
    const cleanPreds = deduplicatePredictions(detectPiiInText(gt.text, { includeContextual: true }));
    const cleanEval = evaluateEntityLevelPii(gt.pii, cleanPreds);
    const rawOcrPreds = deduplicatePredictions(detectPiiInText(parsedNoFilter.text, { includeContextual: true }));
    const rawOcrEval = evaluateEntityLevelPii(gt.pii, rawOcrPreds);

    entTp += entity.tp;
    entFp += entity.fp;
    entFn += entity.fn;

    docs.push({
      file: fname,
      pageKey,
      pageId: gt.pageId,
      condition,
      difficulty: gt.difficulty,
      geometry: {
        method: det.method,
        areaRatio: Number(det.areaRatio.toFixed(4)),
        confidence: det.confidence,
        warpedWidth: warped.width,
        warpedHeight: warped.height,
      },
      ocrMetrics: {
        cerPct: Number(acc.cerPercent.toFixed(2)),
        werPct: Number(acc.werPercent.toFixed(2)),
        bowF1Pct: bow.f1Pct,
      },
      gtText: gt.text,
      ocrText: parsed.text,
      ocrTextUnfiltered: parsedNoFilter.text,
      rawTesseractText: data.text,
      gtPii: gt.pii,
      hardNegatives: gt.hardNegatives,
      wasmdocV2: {
        latencyMs: avgLatencyMs,
        rawPredCount: rawPreds.length,
        preds: preds.map((p) => ({
          category: p.category,
          value: p.value,
          start: p.start,
          end: p.end,
          method: p.method,
          confidence: p.confidence,
        })),
        entityLevel: {
          tp: entity.tp,
          fp: entity.fp,
          fn: entity.fn,
          missed: entity.missed,
          falsePositives: entity.falsePositives,
        },
        strictLevel: {
          tp: strict.tp,
          fp: strict.fp,
          fn: strict.fn,
        },
        onCleanGtText: {
          tp: cleanEval.tp,
          fp: cleanEval.fp,
          fn: cleanEval.fn,
          missed: cleanEval.missed,
        },
        onUnfilteredOcrText: {
          tp: rawOcrEval.tp,
          fp: rawOcrEval.fp,
          fn: rawOcrEval.fn,
          missed: rawOcrEval.missed,
        },
      },
    });
    console.log(
      `   ${fname.padEnd(20)} | gt=${gt.pii.length} tp=${entity.tp} fp=${entity.fp} fn=${entity.fn} | ${avgLatencyMs} ms | missed=${entity.missed.map((x) => `${x.category}:${x.value}`).join('; ')}`
    );
  }
} finally {
  await turWorker.terminate();
}

console.log(`   Total WasmDoc v2 Entity-Level: TP=${entTp}, FP=${entFp}, FN=${entFn}`);

// === PART 2: FUNSD 50 GEOMETRY DIAGNOSTICS (FIND 2 OVER-CROPPED DOCS) ===
console.log('2/2) Inspecting all 50 FUNSD test images for over-cropped (<0.85 IoU) diagnostics...');
const funsdImgDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/images');
const funsdFiles = fs.readdirSync(funsdImgDir).filter((f) => f.endsWith('.png')).sort();
const funsdAll = [];
const funsdOverCropped = [];

for (const fname of funsdFiles) {
  const fullPath = path.join(funsdImgDir, fname);
  const { width, height, rgba } = decodeImageRgba(fullPath, DEFAULT_MAX_SCAN_EDGE);
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const gt = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const predCorners = orderQuadCorners(det.corners);
  const iou = Number(computeQuadIoU(predCorners, gt).toFixed(4));
  const row = {
    file: fname,
    width,
    height,
    method: det.method,
    isFlatScan: Boolean(det.isFlatScan),
    iou,
    areaRatio: Number(det.areaRatio.toFixed(4)),
    confidence: det.confidence,
    corners: predCorners.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
  };
  funsdAll.push(row);
  if (iou < 0.85 || det.method !== 'flat_document') {
    row.flatScanDiagnostics = diagnoseFlatScanMetrics(cv, { rgba, width, height });
    // Bounding box percentages of predicted quad
    const xs = predCorners.map((p) => p.x);
    const ys = predCorners.map((p) => p.y);
    row.predictedBboxNormalized = {
      xMinPct: Number(((Math.min(...xs) / width) * 100).toFixed(1)),
      xMaxPct: Number(((Math.max(...xs) / width) * 100).toFixed(1)),
      yMinPct: Number(((Math.min(...ys) / height) * 100).toFixed(1)),
      yMaxPct: Number(((Math.max(...ys) / height) * 100).toFixed(1)),
    };
    if (iou < 0.85) {
      funsdOverCropped.push(row);
    }
    console.log(
      `   [NON-FLAT] ${fname}: method=${det.method}, IoU=${iou}, areaRatio=${row.areaRatio}, bbox=${JSON.stringify(row.predictedBboxNormalized)}, flatDiag=${JSON.stringify(row.flatScanDiagnostics)}`
    );
  }
}

const cachePayload = {
  generatedAt: new Date().toISOString(),
  gitCommit: getGitCommitHash(),
  realCameraSummary: {
    totalFiles: docs.length,
    totalGtPii: docs.reduce((s, d) => s + d.gtPii.length, 0),
    wasmdocV2EntityLevel: { tp: entTp, fp: entFp, fn: entFn },
    wasmdocV2LatencyMs: computeStats(wasmdocLatenciesMs, 4),
  },
  docs,
  funsdSummary: {
    totalFiles: funsdAll.length,
    flatDocumentDetected: funsdAll.filter((r) => r.method === 'flat_document').length,
    overCroppedUnder85Count: funsdOverCropped.length,
    meanIoU: computeStats(funsdAll.map((r) => r.iou), 4).mean,
    nonFlatDocs: funsdAll.filter((r) => r.method !== 'flat_document'),
    overCroppedDocs: funsdOverCropped,
  },
};

fs.writeFileSync(CACHE_PATH, JSON.stringify(cachePayload, null, 2), 'utf8');
console.log(`Saved OCR & error cache to ${CACHE_PATH}`);
