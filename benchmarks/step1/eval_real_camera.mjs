import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  STEP1_RESULTS_DIR,
  computeBowMetrics,
  computeStats,
  decodeImageRgba,
  encodeRgbaToPng,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  loadLocalOpenCv,
  writeCsv,
} from './common.mjs';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { computeOcrProcessingDimensions } = await importRepoModule('src/engines/ocrEngine.js');
const { detectPiiInText } = await importRepoModule('src/engines/piiDetector.js');
const { evaluateOcrAccuracy } = await importRepoModule('src/utils/ocrMetrics.js');
const { evaluatePiiDetection } = await importRepoModule('src/utils/piiMetrics.js');
const { compareMetadataReports, inspectBinaryMetadata } = await importRepoModule(
  'src/utils/metadataInspector.js'
);
const { DEFAULT_MAX_SCAN_EDGE, DEFAULT_SAFETY_SHRINK } = await importRepoModule(
  'src/utils/scanGeometry.js'
);

const CAM_DIR = path.join(EXTERNAL_DIR, 'real_camera');
const ORIGINALS_DIR = path.join(CAM_DIR, 'originals');
const DEBUG_OUT_DIR = path.join(CAM_DIR, '_debug_outputs');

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
  const html = fs.readFileSync(path.join(ORIGINALS_DIR, 'wasmdoc_baski_10_sayfa.html'), 'utf8');
  const gtJson = JSON.parse(
    fs.readFileSync(path.join(ORIGINALS_DIR, 'ground_truth_10_sayfa.json'), 'utf8')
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

  // Sayfa 10 iki ayrı kesilmiş karttır: P10A (Kart A) ve P10B (Kart B)
  const page10Html = sections[9] || '';
  const cardsHtml = [...page10Html.matchAll(/<div class="id-card[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/g)].map(
    (m) => m[0]
  );
  const page10Meta = gtJson.pages[9];
  map.set('P10A', {
    key: 'P10A',
    pageId: 'P10A_kart_lacivert',
    difficulty: 'renkli_kart_lacivert',
    text: decodeHtmlToPlainText(cardsHtml[0] || ''),
    pii: page10Meta.pii.slice(0, 5).map((e) => ({ category: e.type, value: e.value })),
    hardNegatives: page10Meta.hard_negatives || [],
  });
  map.set('P10B', {
    key: 'P10B',
    pageId: 'P10B_kart_yesil',
    difficulty: 'renkli_kart_yesil',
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

/**
 * Aynı sayfada iki kez geçen aynı gerçek varlığı (ör. dilekçe gövdesi + imza satırı)
 * tekilleştirip hem katı tam-dize hem de OCR-toleranslı varlık/redaksiyon düzeyinde değerlendirir.
 */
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
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  return {
    tp,
    fp,
    fn,
    precisionPercent: Number((precision * 100).toFixed(2)),
    recallPercent: Number((recall * 100).toFixed(2)),
    f1Percent: Number((f1 * 100).toFixed(2)),
    missed: gtList.filter((_, idx) => !matchedGt.has(idx)),
    falsePositives: predList.filter((_, idx) => !matchedPred.has(idx)),
  };
}

function saveCornerOverlayDebug(imgPath, width, height, corners, outPath) {
  const py = `
import sys, json
from PIL import Image, ImageOps, ImageDraw
im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGB")
im = im.resize((int(sys.argv[2]), int(sys.argv[3])), Image.Resampling.BILINEAR)
pts = [(p["x"], p["y"]) for p in json.loads(sys.argv[4])]
draw = ImageDraw.Draw(im)
for i in range(4):
    draw.line([pts[i], pts[(i + 1) % 4]], fill=(255, 40, 40), width=10)
    x, y = pts[i]
    draw.ellipse([x - 16, y - 16, x + 16, y + 16], fill=(0, 235, 90), outline=(0, 0, 0), width=3)
im.thumbnail((800, 1066))
im.save(sys.argv[5], quality=82)
`;
  execFileSync(
    'python3',
    ['-c', py, imgPath, String(width), String(height), JSON.stringify(corners), outPath],
    { maxBuffer: 32 * 1024 * 1024 }
  );
}

console.log('OpenCV 4.12 WASM ve yerel Tesseract.wasm (tur.traineddata.gz) yükleniyor...');
const cv = await loadLocalOpenCv();
const worker = await createWorker('tur', 1, {
  langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
  cacheMethod: 'none',
  gzip: true,
});

ensureDir(STEP1_RESULTS_DIR);
ensureDir(DEBUG_OUT_DIR);

const gtMap = loadRealCameraGroundTruth();
const files = fs
  .readdirSync(CAM_DIR)
  .filter((f) => /^P\d+[A-B]?_.*\.(jpg|jpeg|png)$/i.test(f))
  .sort();

const perFile = [];
let totalStrictTp = 0;
let totalStrictFp = 0;
let totalStrictFn = 0;
let totalEntityTp = 0;
let totalEntityFp = 0;
let totalEntityFn = 0;
const entityByCategory = {};

try {
  for (let i = 0; i < files.length; i += 1) {
    const fname = files[i];
    const stem = fname.replace(/\.[^.]+$/, '');
    const match = stem.match(/^(P\d+[A-B]?)_(.+)$/i);
    if (!match) continue;
    const pageKey = match[1].toUpperCase();
    const condition = match[2].toLowerCase();
    const gt = gtMap.get(pageKey);
    if (!gt) {
      console.warn(`Ground truth bulunamadı, atlanıyor: ${fname}`);
      continue;
    }

    const imgPath = path.join(CAM_DIR, fname);
    const rawBytes = new Uint8Array(fs.readFileSync(imgPath));

    // 1) Girdi üst veri denetimi (GPS koordinat değeri JSON'a yazılmaz; yalnızca boolean/risk kodu kaydedilir)
    const inputAudit = inspectBinaryMetadata(rawBytes, {
      fileName: fname,
      mimeType: 'image/jpeg',
      fileSize: rawBytes.byteLength,
    });
    const hasGpsInput = (inputAudit.findings || []).some(
      (f) => /gps/i.test(f.category || '') || /gps/i.test(f.key || '')
    );

    // 2) 12 MP küçültme + EXIF orient düzeltme + OpenCV köşe tespiti + perspektif düzeltme
    const tTotalStart = performance.now();
    const { width, height, rgba } = decodeImageRgba(imgPath, DEFAULT_MAX_SCAN_EDGE);

    const tDet0 = performance.now();
    const det = detectDocumentQuadCv(cv, { rgba, width, height });
    const detectMs = Number((performance.now() - tDet0).toFixed(1));

    const aspectMode = pageKey.startsWith('P10') ? 'id_card' : 'auto';
    const tWarp0 = performance.now();
    const warped = warpAndEnhanceCv(cv, { rgba, width, height }, det.corners, {
      enhanceMode: 'scan_color',
      aspectMode,
      safetyShrink: det.isFlatScan ? 0 : DEFAULT_SAFETY_SHRINK,
    });
    const warpMs = Number((performance.now() - tWarp0).toFixed(1));

    // Çıktı PNG'sini üret ve üst veriden arındığını doğrula
    const ocrDims = computeOcrProcessingDimensions(warped.width, warped.height, DEFAULT_MAX_SCAN_EDGE);
    const cleanPng = encodeRgbaToPng(
      warped.rgba,
      warped.width,
      warped.height,
      ocrDims.width,
      ocrDims.height
    );
    const outputAudit = inspectBinaryMetadata(new Uint8Array(cleanPng), {
      fileName: `${stem}_clean.png`,
      mimeType: 'image/png',
      fileSize: cleanPng.byteLength,
    });
    const metaDiff = compareMetadataReports(inputAudit, outputAudit);

    // Debug görsellerini gitignored klasöre kaydet (gözle doğrulama için)
    saveCornerOverlayDebug(
      imgPath,
      width,
      height,
      det.corners,
      path.join(DEBUG_OUT_DIR, `overlay_${stem}.jpg`)
    );
    fs.writeFileSync(path.join(DEBUG_OUT_DIR, `warped_${stem}.png`), cleanPng);

    // 3) Yerel Tesseract.wasm (tur) OCR
    const tOcr0 = performance.now();
    const { data } = await worker.recognize(cleanPng);
    const ocrMs = Number((performance.now() - tOcr0).toFixed(1));
    const hypText = (data.text || '').trim();
    const ocrAcc = evaluateOcrAccuracy(gt.text, hypText);
    const bow = computeBowMetrics(gt.text, hypText, { unicodeTurkish: true });

    // 4) İstemci taraflı Türkçe PII tespiti (Katman A + B)
    const tPii0 = performance.now();
    const rawPreds = detectPiiInText(hypText, { includeContextual: true }).map((m) => ({
      category: m.category,
      value: m.value,
      method: m.method,
    }));
    const piiMs = Number((performance.now() - tPii0).toFixed(1));
    const totalMs = Number((performance.now() - tTotalStart).toFixed(1));

    const uniquePreds = deduplicatePredictions(rawPreds);
    const strictEval = evaluatePiiDetection(gt.pii, uniquePreds, {
      totalTokenCount: Math.max(1, hypText.split(/\s+/).length),
    });
    const entityEval = evaluateEntityLevelPii(gt.pii, uniquePreds);

    totalStrictTp += strictEval.tp;
    totalStrictFp += strictEval.fp;
    totalStrictFn += strictEval.fn;
    totalEntityTp += entityEval.tp;
    totalEntityFp += entityEval.fp;
    totalEntityFn += entityEval.fn;

    for (const g of gt.pii) {
      if (!entityByCategory[g.category]) entityByCategory[g.category] = { tp: 0, fp: 0, fn: 0 };
      const wasMissed = entityEval.missed.includes(g);
      if (wasMissed) entityByCategory[g.category].fn += 1;
      else entityByCategory[g.category].tp += 1;
    }
    for (const fpItem of entityEval.falsePositives) {
      if (!entityByCategory[fpItem.category]) entityByCategory[fpItem.category] = { tp: 0, fp: 0, fn: 0 };
      entityByCategory[fpItem.category].fp += 1;
    }

    perFile.push({
      id: stem,
      pageKey,
      condition,
      difficulty: gt.difficulty,
      inputBytes: rawBytes.byteLength,
      inputRisk: inputAudit.riskCode,
      inputFindings: (inputAudit.findings || []).length,
      hasGpsInput,
      outputRisk: outputAudit.riskCode,
      verifiedClean: metaDiff.verifiedClean,
      detectMethod: det.method,
      detectConfidence: Number((det.confidence || 0).toFixed(3)),
      areaRatio: Number((det.areaRatio || 0).toFixed(3)),
      cerPct: Number(ocrAcc.cerPercent.toFixed(2)),
      werPct: Number(ocrAcc.werPercent.toFixed(2)),
      bowF1Pct: bow.f1Pct,
      ocrConfidence: Number((data.confidence || 0).toFixed(1)),
      gtPiiCount: gt.pii.length,
      predPiiCount: uniquePreds.length,
      strictTp: strictEval.tp,
      strictFp: strictEval.fp,
      strictFn: strictEval.fn,
      strictF1Pct: strictEval.f1Percent,
      entityTp: entityEval.tp,
      entityFp: entityEval.fp,
      entityFn: entityEval.fn,
      entityPrecisionPct: entityEval.precisionPercent,
      entityRecallPct: entityEval.recallPercent,
      entityF1Pct: entityEval.f1Percent,
      detectMs,
      warpMs,
      ocrMs,
      piiMs,
      totalMs,
      missedPii: entityEval.missed,
      falsePositivePii: entityEval.falsePositives,
    });

    process.stdout.write(
      `\rGerçek Kamera: ${i + 1}/${files.length} | ${stem} CER=%${ocrAcc.cerPercent.toFixed(1)} BoW=%${bow.f1Pct} PII=${entityEval.tp}/${gt.pii.length} FP=${entityEval.fp}`
    );
  }
  console.log('');

  const ratioPct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(2)) : 100);
  const f1FromCounts = (tp, fp, fn) => {
    const p = tp + fp > 0 ? tp / (tp + fp) : 1;
    const r = tp + fn > 0 ? tp / (tp + fn) : 1;
    return p + r > 0 ? Number((((2 * p * r) / (p + r)) * 100).toFixed(2)) : 0;
  };

  for (const cat of Object.keys(entityByCategory)) {
    const c = entityByCategory[cat];
    c.precisionPct = ratioPct(c.tp, c.tp + c.fp);
    c.recallPct = ratioPct(c.tp, c.tp + c.fn);
    c.f1Pct = f1FromCounts(c.tp, c.fp, c.fn);
  }

  const byCondition = {};
  const conditions = [...new Set(perFile.map((r) => r.condition))].sort();
  for (const cond of conditions) {
    const rows = perFile.filter((r) => r.condition === cond);
    const tp = rows.reduce((s, r) => s + r.entityTp, 0);
    const fp = rows.reduce((s, r) => s + r.entityFp, 0);
    const fn = rows.reduce((s, r) => s + r.entityFn, 0);
    byCondition[cond] = {
      count: rows.length,
      cerPct: computeStats(rows.map((r) => r.cerPct), 2),
      werPct: computeStats(rows.map((r) => r.werPct), 2),
      bowF1Pct: computeStats(rows.map((r) => r.bowF1Pct), 2),
      entityPii: {
        tp,
        fp,
        fn,
        precisionPct: ratioPct(tp, tp + fp),
        recallPct: ratioPct(tp, tp + fn),
        f1Pct: f1FromCounts(tp, fp, fn),
      },
      totalMs: computeStats(rows.map((r) => r.totalMs), 1),
    };
  }

  const zeroPiiControls = perFile.filter((r) => r.gtPiiCount === 0);

  const report = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    totalPhotos: perFile.length,
    metadataAudit: {
      inputR3Count: perFile.filter((r) => r.inputRisk === 'R3').length,
      inputGpsDetectedCount: perFile.filter((r) => r.hasGpsInput).length,
      outputR0CleanCount: perFile.filter((r) => r.verifiedClean).length,
    },
    ocrSummary: {
      cerPct: computeStats(perFile.map((r) => r.cerPct), 2),
      werPct: computeStats(perFile.map((r) => r.werPct), 2),
      bowF1Pct: computeStats(perFile.map((r) => r.bowF1Pct), 2),
      confidence: computeStats(perFile.map((r) => r.ocrConfidence), 1),
    },
    piiSummary: {
      strict: {
        tp: totalStrictTp,
        fp: totalStrictFp,
        fn: totalStrictFn,
        precisionPct: ratioPct(totalStrictTp, totalStrictTp + totalStrictFp),
        recallPct: ratioPct(totalStrictTp, totalStrictTp + totalStrictFn),
        f1Pct: f1FromCounts(totalStrictTp, totalStrictFp, totalStrictFn),
      },
      entityLevel: {
        tp: totalEntityTp,
        fp: totalEntityFp,
        fn: totalEntityFn,
        precisionPct: ratioPct(totalEntityTp, totalEntityTp + totalEntityFp),
        recallPct: ratioPct(totalEntityTp, totalEntityTp + totalEntityFn),
        f1Pct: f1FromCounts(totalEntityTp, totalEntityFp, totalEntityFn),
        byCategory: entityByCategory,
      },
      zeroPiiHardNegatives: {
        photos: zeroPiiControls.length,
        totalFalsePositives: zeroPiiControls.reduce((s, r) => s + r.entityFp, 0),
      },
    },
    byCondition,
    timingMs: {
      detectMs: computeStats(perFile.map((r) => r.detectMs), 1),
      warpMs: computeStats(perFile.map((r) => r.warpMs), 1),
      ocrMs: computeStats(perFile.map((r) => r.ocrMs), 1),
      piiMs: computeStats(perFile.map((r) => r.piiMs), 1),
      totalMs: computeStats(perFile.map((r) => r.totalMs), 1),
    },
    perFile,
  };

  const jsonPath = path.join(STEP1_RESULTS_DIR, 'real_camera_results.json');
  const csvPath = path.join(STEP1_RESULTS_DIR, 'real_camera_per_file.csv');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  writeCsv(
    csvPath,
    [
      'id',
      'pageKey',
      'condition',
      'difficulty',
      'inputRisk',
      'hasGpsInput',
      'outputRisk',
      'verifiedClean',
      'detectMethod',
      'detectConfidence',
      'areaRatio',
      'cerPct',
      'werPct',
      'bowF1Pct',
      'ocrConfidence',
      'gtPiiCount',
      'predPiiCount',
      'entityTp',
      'entityFp',
      'entityFn',
      'entityF1Pct',
      'detectMs',
      'warpMs',
      'ocrMs',
      'piiMs',
      'totalMs',
    ],
    perFile
  );

  console.log('\n=== ADIM 1C: GERÇEK IPHONE 13 KAMERA ÖZETİ ===');
  console.log('Commit:', report.gitCommit);
  console.log(
    `Üst Veri / GPS: Girdi R3=${report.metadataAudit.inputR3Count}/${report.totalPhotos}, GPS Tespit=${report.metadataAudit.inputGpsDetectedCount}/${report.totalPhotos}, Çıktı Temiz R0=${report.metadataAudit.outputR0CleanCount}/${report.totalPhotos}`
  );
  console.log(
    `Türkçe OCR (22 foto): Ort. CER=%${report.ocrSummary.cerPct.mean} (medyan %${report.ocrSummary.cerPct.median}), Ort. WER=%${report.ocrSummary.werPct.mean}, Ort. BoW-F1=%${report.ocrSummary.bowF1Pct.mean}`
  );
  console.log(
    `Türkçe PII (Varlık Düzeyi): TP=${totalEntityTp}, FP=${totalEntityFp}, FN=${totalEntityFn} | P=%${report.piiSummary.entityLevel.precisionPct}, R=%${report.piiSummary.entityLevel.recallPct}, F1=%${report.piiSummary.entityLevel.f1Pct}`
  );
  console.log(
    `Sıfır-PII Zor Negatif Kontrol (${report.piiSummary.zeroPiiHardNegatives.photos} foto): Toplam FP=${report.piiSummary.zeroPiiHardNegatives.totalFalsePositives}`
  );
  console.log('\nKaydedildi:', jsonPath);
  console.log('Kaydedildi:', csvPath);
  console.log('Görsel önizlemeler (gitignored):', DEBUG_OUT_DIR);
} finally {
  await worker.terminate();
}
