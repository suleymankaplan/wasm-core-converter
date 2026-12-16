import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  REPO_ROOT,
  computeBowMetrics,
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
} from '../../step1/common.mjs';
import {
  FULL_CORPUS_TMP_PATH,
  IMG_OUT_DIR,
  MANIFEST_PATH,
  RESULTS_DIR,
  SEED,
  generateSynthKvkkCorpus,
} from './generate_synth_kvkk.mjs';

const __filename = fileURLToPath(import.meta.url);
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

const CATEGORIES = ['TCKN', 'VKN', 'IBAN', 'CREDIT_CARD', 'PHONE', 'EMAIL', 'BIRTH_DATE', 'PERSON', 'ADDRESS'];
const DOC_TYPES = ['fatura', 'dilekce', 'sozlesme', 'bordro_basvuru'];
const STRATA = ['S1', 'S2', 'S3', 'S4'];
const OCR_WORKERS = 4;

// --- run_v2_ablation.mjs ile 100% uyumlu varlık düzeyi eşleme ---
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

  const byCategory = {};
  for (const cat of CATEGORIES) {
    byCategory[cat] = { tp: 0, fp: 0, fn: 0 };
  }
  for (let gi = 0; gi < gtList.length; gi += 1) {
    const cat = gtList[gi].category;
    if (!byCategory[cat]) byCategory[cat] = { tp: 0, fp: 0, fn: 0 };
    if (matchedGt.has(gi)) byCategory[cat].tp += 1;
    else byCategory[cat].fn += 1;
  }
  for (let pi = 0; pi < predList.length; pi += 1) {
    if (!matchedPred.has(pi)) {
      const cat = predList[pi].category;
      if (!byCategory[cat]) byCategory[cat] = { tp: 0, fp: 0, fn: 0 };
      byCategory[cat].fp += 1;
    }
  }

  return {
    tp: matchedGt.size,
    fp: predList.length - matchedPred.size,
    fn: gtList.length - matchedGt.size,
    byCategory,
    missed: gtList.filter((_, idx) => !matchedGt.has(idx)),
    falsePositives: predList.filter((_, idx) => !matchedPred.has(idx)),
  };
}

function calcPrf(tp, fp, fn, nonPiiTokens = 0) {
  const p = tp + fp > 0 ? tp / (tp + fp) : fn === 0 ? 1 : 0;
  const r = tp + fn > 0 ? tp / (tp + fn) : fp === 0 ? 1 : 0;
  const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
  const overRed = nonPiiTokens > 0 ? Math.min(1, fp / nonPiiTokens) : 0;
  return {
    gt: tp + fn,
    tp,
    fp,
    fn,
    precisionPct: Number((p * 100).toFixed(2)),
    recallPct: Number((r * 100).toFixed(2)),
    f1Pct: Number((f1 * 100).toFixed(2)),
    overRedactionPct: Number((overRed * 100).toFixed(4)),
  };
}

function countDecoyHits(decoys, falsePositives) {
  let hits = 0;
  const hitDetails = [];
  for (const dec of decoys) {
    const normDec = String(dec.value || '').toLocaleLowerCase('tr-TR').replace(/[^a-z0-9çğıöşü]/g, '');
    if (!normDec || normDec.length < 4) continue;
    const hitPred = falsePositives.find((fp) => {
      const normFp = String(fp.value || '').toLocaleLowerCase('tr-TR').replace(/[^a-z0-9çğıöşü]/g, '');
      return normFp && (normFp.includes(normDec) || normDec.includes(normFp));
    });
    if (hitPred) {
      hits += 1;
      hitDetails.push({ decoyKind: dec.kind, decoyValue: dec.value, predCategory: hitPred.category, predValue: hitPred.value });
    }
  }
  return { hits, hitDetails };
}

function createAccumulator() {
  const byCategory = {};
  for (const cat of CATEGORIES) {
    byCategory[cat] = { entTp: 0, entFp: 0, entFn: 0, strTp: 0, strFp: 0, strFn: 0 };
  }
  return {
    docs: 0,
    nonPiiTokens: 0,
    entTp: 0,
    entFp: 0,
    entFn: 0,
    strTp: 0,
    strFp: 0,
    strFn: 0,
    decoyTotal: 0,
    decoyFp: 0,
    cers: [],
    wers: [],
    bowF1s: [],
    quadMethods: {},
    s3QuadIous: [],
    byCategory,
  };
}

function addToAccumulator(acc, item) {
  acc.docs += 1;
  acc.nonPiiTokens += item.nonPiiTokens;
  acc.entTp += item.entity.tp;
  acc.entFp += item.entity.fp;
  acc.entFn += item.entity.fn;
  acc.strTp += item.strict.tp;
  acc.strFp += item.strict.fp;
  acc.strFn += item.strict.fn;
  acc.decoyTotal += item.decoyTotal;
  acc.decoyFp += item.decoyFp;
  if (item.ocr) {
    acc.cers.push(item.ocr.cerPct);
    acc.wers.push(item.ocr.werPct);
    acc.bowF1s.push(item.ocr.bowF1Pct);
  }
  if (item.quadMethod) {
    acc.quadMethods[item.quadMethod] = (acc.quadMethods[item.quadMethod] || 0) + 1;
  }
  if (Number.isFinite(item.quadIoU)) {
    acc.s3QuadIous.push(item.quadIoU);
  }
  for (const cat of CATEGORIES) {
    const ec = item.entity.byCategory[cat];
    if (ec) {
      acc.byCategory[cat].entTp += ec.tp;
      acc.byCategory[cat].entFp += ec.fp;
      acc.byCategory[cat].entFn += ec.fn;
    }
    const sc = item.strict.byCategory?.[cat];
    if (sc) {
      acc.byCategory[cat].strTp += sc.tp;
      acc.byCategory[cat].strFp += sc.fp;
      acc.byCategory[cat].strFn += sc.fn;
    }
  }
}

function finalizeAccumulator(acc) {
  const entity = calcPrf(acc.entTp, acc.entFp, acc.entFn, acc.nonPiiTokens);
  const strict = calcPrf(acc.strTp, acc.strFp, acc.strFn, acc.nonPiiTokens);
  const decoyRejectionPct =
    acc.decoyTotal > 0 ? Number((((acc.decoyTotal - acc.decoyFp) / acc.decoyTotal) * 100).toFixed(2)) : 100;
  const res = {
    docs: acc.docs,
    nonPiiTokens: acc.nonPiiTokens,
    entityLevel: entity,
    strictLevel: strict,
    decoys: {
      total: acc.decoyTotal,
      falsePositives: acc.decoyFp,
      rejectionRatePct: decoyRejectionPct,
    },
  };
  if (acc.cers.length > 0) {
    const cerStats = computeStats(acc.cers, 2);
    const werStats = computeStats(acc.wers, 2);
    const bowStats = computeStats(acc.bowF1s, 2);
    res.ocr = {
      cerMeanPct: cerStats.mean,
      cerMedianPct: cerStats.median,
      cerStdPct: cerStats.std,
      werMeanPct: werStats.mean,
      werMedianPct: werStats.median,
      werStdPct: werStats.std,
      bowF1MeanPct: bowStats.mean,
      bowF1MedianPct: bowStats.median,
    };
  }
  if (Object.keys(acc.quadMethods).length > 0) {
    res.quadMethods = acc.quadMethods;
  }
  if (acc.s3QuadIous.length > 0) {
    const qStats = computeStats(acc.s3QuadIous, 4);
    res.s3QuadGeometry = {
      count: acc.s3QuadIous.length,
      meanIoU: qStats.mean,
      medianIoU: qStats.median,
      pass80Pct: Number(((acc.s3QuadIous.filter((v) => v >= 0.8).length / acc.s3QuadIous.length) * 100).toFixed(1)),
      pass85Pct: Number(((acc.s3QuadIous.filter((v) => v >= 0.85).length / acc.s3QuadIous.length) * 100).toFixed(1)),
      pass90Pct: Number(((acc.s3QuadIous.filter((v) => v >= 0.9).length / acc.s3QuadIous.length) * 100).toFixed(1)),
    };
  }
  return res;
}

async function main() {
  ensureDir(RESULTS_DIR);
  const tStart = Date.now();

  if (!fs.existsSync(FULL_CORPUS_TMP_PATH) || !fs.existsSync(MANIFEST_PATH)) {
    console.log('Sentetik gövde bulunamadı, yeniden üretiliyor (seed=20261216)...');
    generateSynthKvkkCorpus({ renderImages: true });
  }

  const corpus = JSON.parse(fs.readFileSync(FULL_CORPUS_TMP_PATH, 'utf8'));
  const docs = corpus.documents;
  console.log(`[Synth-KVKK-160] ${docs.length} belge yüklendi (seed=${corpus.seed}).`);

  // === AŞAMA 1: TEMİZ METİN ÜST SINIR (PURE PII DETECTOR UPPER BOUND) ===
  console.log('1/3) Temiz metin PII detektörü üst sınır değerlendirmesi (160 belge)...');
  const cleanOverall = createAccumulator();
  const cleanByDocType = Object.fromEntries(DOC_TYPES.map((dt) => [dt, createAccumulator()]));
  const cleanByStratum = Object.fromEntries(STRATA.map((s) => [s, createAccumulator()]));
  const cleanPerDoc = new Map();

  for (const d of docs) {
    const nonPiiTokens = Math.max(1, d.wordCount - d.pii.length);
    const rawPreds = detectPiiInText(d.groundTruthText, { includeContextual: true });
    const preds = deduplicatePredictions(rawPreds);
    const entity = evaluateEntityLevelPii(d.pii, preds);
    const strict = evaluatePiiDetection(d.pii, preds, { totalNonPiiTokens: nonPiiTokens });
    const dec = countDecoyHits(d.decoys, entity.falsePositives);

    const record = {
      nonPiiTokens,
      entity,
      strict,
      decoyTotal: d.decoys.length,
      decoyFp: dec.hits,
      decoyHitDetails: dec.hitDetails,
    };
    cleanPerDoc.set(d.id, record);
    addToAccumulator(cleanOverall, record);
    addToAccumulator(cleanByDocType[d.docType], record);
    addToAccumulator(cleanByStratum[d.stratum], record);
  }

  const cleanOverallSummary = finalizeAccumulator(cleanOverall);
  console.log(
    `   Temiz Metin Üst Sınır: Entity F1=${cleanOverallSummary.entityLevel.f1Pct}% ` +
      `(P=${cleanOverallSummary.entityLevel.precisionPct}%, R=${cleanOverallSummary.entityLevel.recallPct}%, ` +
      `TP=${cleanOverallSummary.entityLevel.tp}, FP=${cleanOverallSummary.entityLevel.fp}, FN=${cleanOverallSummary.entityLevel.fn}), ` +
      `Decoy FP=${cleanOverallSummary.decoys.falsePositives}/${cleanOverallSummary.decoys.total}`
  );

  // === AŞAMA 2: GÖRÜNTÜ HAZIRLAMA & S3 İÇİN OPENCV V2 PERSPEKTİF DÜZELTME ===
  console.log('2/3) Görüntü ön işleme (S1/S2/S4 doğrudan v2 OCR boyutu; S3 tam OpenCV.wasm v2 quad + perspektif warp + scan_color)...');
  const cv = await loadLocalOpenCv();
  const prepared = [];
  const tCvStart = Date.now();

  for (let i = 0; i < docs.length; i += 1) {
    const d = docs[i];
    if (d.stratum === 'S3') {
      const { width, height, rgba } = decodeImageRgba(d.imagePath, DEFAULT_MAX_SCAN_EDGE);
      const det = detectDocumentQuadCv(cv, { rgba, width, height });
      const warped = warpAndEnhanceCv(cv, { rgba, width, height }, det.corners, {
        enhanceMode: 'scan_color',
        aspectMode: 'auto',
        safetyShrink: DEFAULT_SAFETY_SHRINK,
      });
      const ocrDims = computeOcrProcessingDimensions(warped.width, warped.height, DEFAULT_MAX_SCAN_EDGE);
      const pngBuf = encodeRgbaToPng(warped.rgba, warped.width, warped.height, ocrDims.width, ocrDims.height);

      let quadIoU = null;
      if (Array.isArray(d.gtCorners) && d.imageWidth && d.imageHeight) {
        const sx = width / d.imageWidth;
        const sy = height / d.imageHeight;
        const gtScaled = orderQuadCorners(d.gtCorners.map((p) => ({ x: p.x * sx, y: p.y * sy })));
        const predOrd = orderQuadCorners(det.corners);
        quadIoU = Number(computeQuadIoU(predOrd, gtScaled).toFixed(4));
      }

      prepared.push({
        doc: d,
        pipelineRoute: 'opencv_v2_quad_warp_scan_color_then_ocr',
        quadMethod: det.method,
        areaRatio: Number(det.areaRatio.toFixed(3)),
        quadIoU,
        ocrWidth: ocrDims.width,
        ocrHeight: ocrDims.height,
        pngBuf,
      });
    } else {
      const { width, height } = getImageDimensions(d.imagePath);
      const ocrDims = computeOcrProcessingDimensions(width, height, DEFAULT_MAX_SCAN_EDGE);
      const imgBuf = ocrDims.wasResized
        ? resizeImageFileToPng(d.imagePath, ocrDims.width, ocrDims.height)
        : fs.readFileSync(d.imagePath);

      prepared.push({
        doc: d,
        pipelineRoute: 'direct_fullframe_v2_ocr',
        quadMethod: 'direct_fullframe',
        areaRatio: 1.0,
        quadIoU: null,
        ocrWidth: ocrDims.width,
        ocrHeight: ocrDims.height,
        pngBuf: imgBuf,
      });
    }

    if ((i + 1) % 40 === 0) {
      console.log(`   Ön işleme: ${i + 1}/${docs.length} tamamlandı (${((Date.now() - tCvStart) / 1000).toFixed(1)}s)`);
    }
  }

  // === AŞAMA 3: TESSERACT.WASM (TUR) + V2 GÜRÜLTÜ FİLTRESİ + PIIDETECTOR (4 PARALEL WORKER) ===
  console.log(`3/3) WasmDoc v2 Tesseract.wasm (tur) + v2 gürültü filtresi + PII tespiti (${OCR_WORKERS} worker)...`);
  const tOcrStart = Date.now();
  const workers = await Promise.all(
    Array.from({ length: OCR_WORKERS }, () =>
      createWorker('tur', 1, {
        langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
        cacheMethod: 'none',
        gzip: true,
      })
    )
  );

  const ocrResults = new Array(prepared.length);
  let nextIdx = 0;
  let completed = 0;

  try {
    await Promise.all(
      workers.map(async (worker) => {
        while (true) {
          const idx = nextIdx;
          nextIdx += 1;
          if (idx >= prepared.length) break;

          const item = prepared[idx];
          const { data } = await worker.recognize(item.pngBuf, {}, { text: true, blocks: true });
          const parsed = normalizeTesseractBlocks(data, item.ocrWidth, item.ocrHeight, { filterNoise: true });
          // Bellek bosalt
          item.pngBuf = null;
          ocrResults[idx] = parsed.text;

          completed += 1;
          if (completed % 20 === 0 || completed === prepared.length) {
            console.log(
              `   Tesseract.wasm (tur): ${completed}/${prepared.length} tamamlandı (${((Date.now() - tOcrStart) / 1000).toFixed(1)}s)`
            );
          }
        }
      })
    );
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }

  // === METRİK TOPLAMA ===
  const e2eOverall = createAccumulator();
  const e2eByDocType = Object.fromEntries(DOC_TYPES.map((dt) => [dt, createAccumulator()]));
  const e2eByStratum = Object.fromEntries(STRATA.map((s) => [s, createAccumulator()]));
  const e2eMatrix = {};
  for (const dt of DOC_TYPES) {
    e2eMatrix[dt] = {};
    for (const st of STRATA) {
      e2eMatrix[dt][st] = createAccumulator();
    }
  }

  const perDocCompact = [];
  const allDecoyHits = [];
  const missedByCategoryExamples = Object.fromEntries(CATEGORIES.map((c) => [c, []]));

  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i];
    const d = item.doc;
    const hypText = ocrResults[i] || '';

    const acc = evaluateOcrAccuracy(d.groundTruthText, hypText);
    const bow = computeBowMetrics(d.groundTruthText, hypText);
    const nonPiiTokens = Math.max(1, d.wordCount - d.pii.length);

    const rawPreds = detectPiiInText(hypText, { includeContextual: true });
    const preds = deduplicatePredictions(rawPreds);
    const entity = evaluateEntityLevelPii(d.pii, preds);
    const strict = evaluatePiiDetection(d.pii, preds, { totalNonPiiTokens: nonPiiTokens });
    const dec = countDecoyHits(d.decoys, entity.falsePositives);

    for (const hit of dec.hitDetails) {
      allDecoyHits.push({ docId: d.id, docType: d.docType, stratum: d.stratum, ...hit });
    }
    for (const m of entity.missed) {
      if (missedByCategoryExamples[m.category] && missedByCategoryExamples[m.category].length < 8) {
        missedByCategoryExamples[m.category].push({ docId: d.id, stratum: d.stratum, value: m.value });
      }
    }

    const record = {
      nonPiiTokens,
      entity,
      strict,
      decoyTotal: d.decoys.length,
      decoyFp: dec.hits,
      ocr: {
        cerPct: Number(acc.cerPercent.toFixed(2)),
        werPct: Number(acc.werPercent.toFixed(2)),
        bowF1Pct: bow.f1Pct,
      },
      quadMethod: item.quadMethod,
      quadIoU: item.quadIoU,
    };

    addToAccumulator(e2eOverall, record);
    addToAccumulator(e2eByDocType[d.docType], record);
    addToAccumulator(e2eByStratum[d.stratum], record);
    addToAccumulator(e2eMatrix[d.docType][d.stratum], record);

    const cleanDoc = cleanPerDoc.get(d.id);
    perDocCompact.push({
      id: d.id,
      docType: d.docType,
      stratum: d.stratum,
      quadMethod: item.quadMethod,
      areaRatio: item.areaRatio,
      quadIoU: item.quadIoU,
      cerPct: record.ocr.cerPct,
      werPct: record.ocr.werPct,
      bowF1Pct: record.ocr.bowF1Pct,
      gtPii: d.pii.length,
      cleanEntTp: cleanDoc.entity.tp,
      cleanEntFp: cleanDoc.entity.fp,
      cleanEntFn: cleanDoc.entity.fn,
      e2eEntTp: entity.tp,
      e2eEntFp: entity.fp,
      e2eEntFn: entity.fn,
      e2eStrictTp: strict.tp,
      e2eStrictFp: strict.fp,
      e2eStrictFn: strict.fn,
      decoyTotal: d.decoys.length,
      decoyFp: dec.hits,
      missedCategories: entity.missed.map((x) => x.category),
      fpCategories: entity.falsePositives.map((x) => x.category),
    });
  }

  const e2eOverallSummary = finalizeAccumulator(e2eOverall);

  // Kategori bazlı karşılaştırma (Temiz metin üst sınırı + Uçtan uca WasmDoc v2)
  const byCategorySummary = {};
  const categoryCsvRows = [];
  for (const cat of CATEGORIES) {
    const cAcc = cleanOverall.byCategory[cat];
    const eAcc = e2eOverall.byCategory[cat];
    const cleanEnt = calcPrf(cAcc.entTp, cAcc.entFp, cAcc.entFn, cleanOverall.nonPiiTokens);
    const e2eEnt = calcPrf(eAcc.entTp, eAcc.entFp, eAcc.entFn, e2eOverall.nonPiiTokens);
    const e2eStrict = calcPrf(eAcc.strTp, eAcc.strFp, eAcc.strFn, e2eOverall.nonPiiTokens);

    byCategorySummary[cat] = {
      gtCount: e2eEnt.gt,
      cleanTextUpperBound: cleanEnt,
      endToEndEntityLevel: e2eEnt,
      endToEndStrictLevel: e2eStrict,
    };

    categoryCsvRows.push({
      category: cat,
      gt_count: e2eEnt.gt,
      clean_tp: cleanEnt.tp,
      clean_fp: cleanEnt.fp,
      clean_fn: cleanEnt.fn,
      clean_precision_pct: cleanEnt.precisionPct,
      clean_recall_pct: cleanEnt.recallPct,
      clean_f1_pct: cleanEnt.f1Pct,
      e2e_tp: e2eEnt.tp,
      e2e_fp: e2eEnt.fp,
      e2e_fn: e2eEnt.fn,
      e2e_precision_pct: e2eEnt.precisionPct,
      e2e_recall_pct: e2eEnt.recallPct,
      e2e_f1_pct: e2eEnt.f1Pct,
      e2e_over_redaction_pct: e2eEnt.overRedactionPct,
      e2e_strict_precision_pct: e2eStrict.precisionPct,
      e2e_strict_recall_pct: e2eStrict.recallPct,
      e2e_strict_f1_pct: e2eStrict.f1Pct,
    });
  }

  // Stratum bazlı özet ve CSV
  const byStratumSummary = {};
  const stratumCsvRows = [];
  for (const st of STRATA) {
    const cleanSum = finalizeAccumulator(cleanByStratum[st]);
    const e2eSum = finalizeAccumulator(e2eByStratum[st]);
    byStratumSummary[st] = {
      cleanTextUpperBound: cleanSum,
      endToEnd: e2eSum,
    };
    stratumCsvRows.push({
      stratum: st,
      docs: e2eSum.docs,
      gt_pii: e2eSum.entityLevel.gt,
      clean_f1_pct: cleanSum.entityLevel.f1Pct,
      e2e_tp: e2eSum.entityLevel.tp,
      e2e_fp: e2eSum.entityLevel.fp,
      e2e_fn: e2eSum.entityLevel.fn,
      e2e_precision_pct: e2eSum.entityLevel.precisionPct,
      e2e_recall_pct: e2eSum.entityLevel.recallPct,
      e2e_f1_pct: e2eSum.entityLevel.f1Pct,
      e2e_over_redaction_pct: e2eSum.entityLevel.overRedactionPct,
      e2e_strict_f1_pct: e2eSum.strictLevel.f1Pct,
      decoy_fp: e2eSum.decoys.falsePositives,
      decoy_total: e2eSum.decoys.total,
      decoy_rejection_pct: e2eSum.decoys.rejectionRatePct,
      cer_mean_pct: e2eSum.ocr.cerMeanPct,
      cer_median_pct: e2eSum.ocr.cerMedianPct,
      wer_mean_pct: e2eSum.ocr.werMeanPct,
      wer_median_pct: e2eSum.ocr.werMedianPct,
      bow_f1_mean_pct: e2eSum.ocr.bowF1MeanPct,
      opencv_warped_count: st === 'S3' ? e2eSum.docs : 0,
      s3_quad_iou_mean: e2eSum.s3QuadGeometry ? e2eSum.s3QuadGeometry.meanIoU : '',
    });
  }

  // Belge türü bazlı özet
  const byDocTypeSummary = {};
  for (const dt of DOC_TYPES) {
    byDocTypeSummary[dt] = {
      cleanTextUpperBound: finalizeAccumulator(cleanByDocType[dt]),
      endToEnd: finalizeAccumulator(e2eByDocType[dt]),
    };
  }

  // 4x4 Matris
  const docTypeByStratumMatrix = {};
  for (const dt of DOC_TYPES) {
    docTypeByStratumMatrix[dt] = {};
    for (const st of STRATA) {
      const s = finalizeAccumulator(e2eMatrix[dt][st]);
      docTypeByStratumMatrix[dt][st] = {
        docs: s.docs,
        gtPii: s.entityLevel.gt,
        tp: s.entityLevel.tp,
        fp: s.entityLevel.fp,
        fn: s.entityLevel.fn,
        precisionPct: s.entityLevel.precisionPct,
        recallPct: s.entityLevel.recallPct,
        f1Pct: s.entityLevel.f1Pct,
        overRedactionPct: s.entityLevel.overRedactionPct,
        cerMeanPct: s.ocr.cerMeanPct,
        werMeanPct: s.ocr.werMeanPct,
        bowF1MeanPct: s.ocr.bowF1MeanPct,
      };
    }
  }

  const totalRuntimeSec = Number(((Date.now() - tStart) / 1000).toFixed(2));
  const report = {
    benchmarkName: 'WasmDoc-Synth-KVKK-160',
    datasetType: 'supplementary_synthetic_realistic_validation',
    separationNotice:
      'BU SONUÇLAR 100% SENTETİK-GERÇEKÇİ EK DOĞRULAMA SETİNE AİTTİR VE 22 GERÇEK iPHONE 13 FOTOĞRAFI (122 PII) SONUÇLARINDAN KESİN BİÇİMDE AYRI RAPORLANIR.',
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    seed: SEED,
    runtimeSeconds: totalRuntimeSec,
    pipelineConfig: {
      s1_s2_s4_route:
        'Tam çerçeve (masa kenarlıksız) belgelerde doğrudan computeOcrProcessingDimensions -> Tesseract.wasm (tur) -> normalizeTesseractBlocks(filterNoise=true) -> detectPiiInText(includeContextual=true)',
      s3_route:
        'Masa kenarlıklı perspektif eğimli (4°-11°) belgelerde OpenCV.wasm v2 detectDocumentQuadCv + warpAndEnhanceCv(enhanceMode=scan_color, aspectMode=auto, safetyShrink=DEFAULT_SAFETY_SHRINK) -> Tesseract.wasm (tur) -> normalizeTesseractBlocks(filterNoise=true) -> detectPiiInText(includeContextual=true)',
      ocrEngine: 'tesseract.js Wasm (tur, public/tesseract/lang-data/tur.traineddata.gz)',
      ocrPostFilter: 'src/engines/ocrEngine.js::normalizeTesseractBlocks(filterNoise=true)',
      piiDetector: 'src/engines/piiDetector.js::detectPiiInText(includeContextual=true) + deduplicatePredictions',
      metricsCompatibility: 'run_v2_ablation.mjs entity-level + src/utils/piiMetrics.js strict + src/utils/ocrMetrics.js CER/WER',
      imageStoragePath: IMG_OUT_DIR,
    },
    overall: {
      cleanTextUpperBound: cleanOverallSummary,
      endToEndWasmDocV2: e2eOverallSummary,
    },
    byCategory: byCategorySummary,
    byStratum: byStratumSummary,
    byDocType: byDocTypeSummary,
    docTypeByStratumMatrix,
    decoyAnalysis: {
      totalDecoys: e2eOverallSummary.decoys.total,
      cleanTextDecoyFp: cleanOverallSummary.decoys.falsePositives,
      endToEndDecoyFp: e2eOverallSummary.decoys.falsePositives,
      endToEndDecoyRejectionPct: e2eOverallSummary.decoys.rejectionRatePct,
      endToEndDecoyHitDetails: allDecoyHits,
    },
    sampleMissedByCategory: missedByCategoryExamples,
    perDocument: perDocCompact,
  };

  const resultsJsonPath = path.join(RESULTS_DIR, 'synth_kvkk_results.json');
  const byCategoryCsvPath = path.join(RESULTS_DIR, 'synth_kvkk_by_category.csv');
  const byStratumCsvPath = path.join(RESULTS_DIR, 'synth_kvkk_by_stratum.csv');

  fs.writeFileSync(resultsJsonPath, JSON.stringify(report, null, 2), 'utf8');
  writeCsv(
    byCategoryCsvPath,
    [
      'category',
      'gt_count',
      'clean_tp',
      'clean_fp',
      'clean_fn',
      'clean_precision_pct',
      'clean_recall_pct',
      'clean_f1_pct',
      'e2e_tp',
      'e2e_fp',
      'e2e_fn',
      'e2e_precision_pct',
      'e2e_recall_pct',
      'e2e_f1_pct',
      'e2e_over_redaction_pct',
      'e2e_strict_precision_pct',
      'e2e_strict_recall_pct',
      'e2e_strict_f1_pct',
    ],
    categoryCsvRows
  );
  writeCsv(
    byStratumCsvPath,
    [
      'stratum',
      'docs',
      'gt_pii',
      'clean_f1_pct',
      'e2e_tp',
      'e2e_fp',
      'e2e_fn',
      'e2e_precision_pct',
      'e2e_recall_pct',
      'e2e_f1_pct',
      'e2e_over_redaction_pct',
      'e2e_strict_f1_pct',
      'decoy_fp',
      'decoy_total',
      'decoy_rejection_pct',
      'cer_mean_pct',
      'cer_median_pct',
      'wer_mean_pct',
      'wer_median_pct',
      'bow_f1_mean_pct',
      'opencv_warped_count',
      's3_quad_iou_mean',
    ],
    stratumCsvRows
  );

  console.log('\n=== WASMDOC-SYNTH-KVKK-160 ÖZET (EK SENTETİK DOĞRULAMA) ===');
  console.log(
    `Temiz Metin Üst Sınır : F1=${cleanOverallSummary.entityLevel.f1Pct}% (P=${cleanOverallSummary.entityLevel.precisionPct}%, R=${cleanOverallSummary.entityLevel.recallPct}%, Over-red=${cleanOverallSummary.entityLevel.overRedactionPct}%)`
  );
  console.log(
    `WasmDoc v2 Uçtan Uca  : Entity F1=${e2eOverallSummary.entityLevel.f1Pct}% (P=${e2eOverallSummary.entityLevel.precisionPct}%, R=${e2eOverallSummary.entityLevel.recallPct}%, TP=${e2eOverallSummary.entityLevel.tp}, FP=${e2eOverallSummary.entityLevel.fp}, FN=${e2eOverallSummary.entityLevel.fn}, Over-red=${e2eOverallSummary.entityLevel.overRedactionPct}%)`
  );
  console.log(
    `Strict PII (piiMetrics): F1=${e2eOverallSummary.strictLevel.f1Pct}% (P=${e2eOverallSummary.strictLevel.precisionPct}%, R=${e2eOverallSummary.strictLevel.recallPct}%)`
  );
  console.log(
    `OCR (160 belge)       : CER ort=${e2eOverallSummary.ocr.cerMeanPct}% (med=${e2eOverallSummary.ocr.cerMedianPct}%), WER ort=${e2eOverallSummary.ocr.werMeanPct}% (med=${e2eOverallSummary.ocr.werMedianPct}%), BoW-F1=${e2eOverallSummary.ocr.bowF1MeanPct}%`
  );
  console.log(
    `Tuzak Reddi (Decoy)   : ${e2eOverallSummary.decoys.total - e2eOverallSummary.decoys.falsePositives}/${e2eOverallSummary.decoys.total} (%${e2eOverallSummary.decoys.rejectionRatePct})`
  );
  console.log(`Toplam süre           : ${totalRuntimeSec}s`);
  console.log('Kaydedildi:', resultsJsonPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
