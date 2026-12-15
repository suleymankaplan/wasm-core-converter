import fs from 'node:fs';
import path from 'node:path';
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
  getImageDimensions,
  importRepoModule,
  loadLocalOpenCv,
  resizeImageFileToPng,
  writeCsv,
} from './common.mjs';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { evaluateOcrAccuracy } = await importRepoModule('src/utils/ocrMetrics.js');
const { computeOcrProcessingDimensions } = await importRepoModule('src/engines/ocrEngine.js');
const { warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { DEFAULT_MAX_SCAN_EDGE } = await importRepoModule('src/utils/scanGeometry.js');

function normalizeSub(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function computeSroieEntityRecall(entities, hypText) {
  const normHyp = normalizeSub(hypText);
  const fields = ['company', 'date', 'address', 'total'];
  let found = 0;
  let total = 0;
  const detail = {};
  for (const k of fields) {
    const v = entities?.[k];
    if (!v) continue;
    total += 1;
    const hit = normHyp.includes(normalizeSub(v));
    detail[k] = hit;
    if (hit) found += 1;
  }
  return {
    found,
    total,
    pct: total ? Number(((found / total) * 100).toFixed(1)) : 100,
    detail,
  };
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

function prepareUpscaledImageBuffer(imgPath) {
  const { width, height } = getImageDimensions(imgPath);
  const dims = computeOcrProcessingDimensions(width, height, DEFAULT_MAX_SCAN_EDGE);
  const buffer = dims.wasResized
    ? resizeImageFileToPng(imgPath, dims.width, dims.height)
    : fs.readFileSync(imgPath);
  return { buffer, dims };
}

function summarizeOcrRows(rows) {
  return {
    count: rows.length,
    cerPct: computeStats(rows.map((r) => r.cerPct), 2),
    werPct: computeStats(rows.map((r) => r.werPct), 2),
    bowPrecisionPct: computeStats(rows.map((r) => r.bowPrecisionPct), 2),
    bowRecallPct: computeStats(rows.map((r) => r.bowRecallPct), 2),
    bowF1Pct: computeStats(rows.map((r) => r.bowF1Pct), 2),
    confidence: computeStats(rows.map((r) => r.confidence), 1),
    elapsedMs: computeStats(rows.map((r) => r.elapsedMs), 1),
  };
}

console.log('OpenCV 4.12 WASM ve yerel Tesseract.wasm (eng.traineddata.gz) yükleniyor...');
const cv = await loadLocalOpenCv();
const worker = await createWorker('eng', 1, {
  langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
  cacheMethod: 'none',
  gzip: true,
});

ensureDir(STEP1_RESULTS_DIR);

try {
  // 1) FUNSD Resmi Test Seti (50/50 — yeni 2× büyütme ile yerel Tesseract.wasm eng)
  const funsdImgDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/images');
  const funsdAnnDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/annotations');
  const funsdFiles = fs.readdirSync(funsdImgDir).filter((f) => f.endsWith('.png')).sort();
  const funsdRows = [];

  for (let i = 0; i < funsdFiles.length; i += 1) {
    const fname = funsdFiles[i];
    const id = fname.replace(/\.png$/i, '');
    const imgPath = path.join(funsdImgDir, fname);
    const gtText = buildFunsdGroundTruth(path.join(funsdAnnDir, `${id}.json`));
    const { buffer, dims } = prepareUpscaledImageBuffer(imgPath);

    const t0 = performance.now();
    const { data } = await worker.recognize(buffer);
    const elapsedMs = Number((performance.now() - t0).toFixed(1));
    const hypText = data.text || '';
    const acc = evaluateOcrAccuracy(gtText, hypText);
    const bow = computeBowMetrics(gtText, hypText);

    funsdRows.push({
      dataset: 'funsd_50',
      mode: 'raw_upscaled',
      id,
      origSize: `${dims.origWidth}x${dims.origHeight}`,
      ocrSize: `${dims.width}x${dims.height}`,
      gtChars: gtText.length,
      hypChars: hypText.length,
      cerPct: Number(acc.cerPercent.toFixed(2)),
      werPct: Number(acc.werPercent.toFixed(2)),
      bowPrecisionPct: bow.precisionPct,
      bowRecallPct: bow.recallPct,
      bowF1Pct: bow.f1Pct,
      entityRecallPct: null,
      confidence: Number((data.confidence || 0).toFixed(1)),
      elapsedMs,
    });
    process.stdout.write(`\rFUNSD: ${i + 1}/${funsdFiles.length} (son CER=%${acc.cerPercent.toFixed(1)}, BoW-F1=%${bow.f1Pct})`);
  }
  console.log('');

  // 2) SROIE Resmi Test İlk 30 Fiş — Raw-2x vs scan_bw-2x ablasyonu
  const sroieAnn = JSON.parse(fs.readFileSync(path.join(EXTERNAL_DIR, 'sroie/annotations.json'), 'utf8'));
  const sroieRawRows = [];
  const sroieBwRows = [];

  for (let i = 0; i < sroieAnn.length; i += 1) {
    const entry = sroieAnn[i];
    const imgPath = path.join(EXTERNAL_DIR, 'sroie/images', `${entry.id}.jpg`);
    const gtText = buildSroieGroundTruth(entry);

    // 2A) Ham + 2x büyütme
    const { buffer: rawBuf, dims: rawDims } = prepareUpscaledImageBuffer(imgPath);
    const t0 = performance.now();
    const resRaw = await worker.recognize(rawBuf);
    const msRaw = Number((performance.now() - t0).toFixed(1));
    const accRaw = evaluateOcrAccuracy(gtText, resRaw.data.text || '');
    const bowRaw = computeBowMetrics(gtText, resRaw.data.text || '');
    const entRaw = computeSroieEntityRecall(entry.entities, resRaw.data.text || '');
    sroieRawRows.push({
      dataset: 'sroie_30',
      mode: 'raw_upscaled',
      id: entry.id,
      origSize: `${rawDims.origWidth}x${rawDims.origHeight}`,
      ocrSize: `${rawDims.width}x${rawDims.height}`,
      gtChars: gtText.length,
      hypChars: (resRaw.data.text || '').length,
      cerPct: Number(accRaw.cerPercent.toFixed(2)),
      werPct: Number(accRaw.werPercent.toFixed(2)),
      bowPrecisionPct: bowRaw.precisionPct,
      bowRecallPct: bowRaw.recallPct,
      bowF1Pct: bowRaw.f1Pct,
      entityRecallPct: entRaw.pct,
      confidence: Number((resRaw.data.confidence || 0).toFixed(1)),
      elapsedMs: msRaw,
    });

    // 2B) Yumuşak scan_bw (tam sayfa) + 2x büyütme
    const { width, height, rgba } = decodeImageRgba(imgPath, DEFAULT_MAX_SCAN_EDGE);
    const fullQuad = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ];
    const bw = warpAndEnhanceCv(cv, { rgba, width, height }, fullQuad, {
      enhanceMode: 'scan_bw',
      aspectMode: 'free',
      safetyShrink: 0,
    });
    const bwDims = computeOcrProcessingDimensions(bw.width, bw.height, DEFAULT_MAX_SCAN_EDGE);
    const bwBuf = encodeRgbaToPng(bw.rgba, bw.width, bw.height, bwDims.width, bwDims.height);
    const t1 = performance.now();
    const resBw = await worker.recognize(bwBuf);
    const msBw = Number((performance.now() - t1).toFixed(1));
    const accBw = evaluateOcrAccuracy(gtText, resBw.data.text || '');
    const bowBw = computeBowMetrics(gtText, resBw.data.text || '');
    const entBw = computeSroieEntityRecall(entry.entities, resBw.data.text || '');
    sroieBwRows.push({
      dataset: 'sroie_30',
      mode: 'scan_bw_upscaled',
      id: entry.id,
      origSize: `${bw.width}x${bw.height}`,
      ocrSize: `${bwDims.width}x${bwDims.height}`,
      gtChars: gtText.length,
      hypChars: (resBw.data.text || '').length,
      cerPct: Number(accBw.cerPercent.toFixed(2)),
      werPct: Number(accBw.werPercent.toFixed(2)),
      bowPrecisionPct: bowBw.precisionPct,
      bowRecallPct: bowBw.recallPct,
      bowF1Pct: bowBw.f1Pct,
      entityRecallPct: entBw.pct,
      confidence: Number((resBw.data.confidence || 0).toFixed(1)),
      elapsedMs: msBw,
    });

    process.stdout.write(
      `\rSROIE: ${i + 1}/${sroieAnn.length} (Raw BoW-F1=%${bowRaw.f1Pct} vs BW BoW-F1=%${bowBw.f1Pct})`
    );
  }
  console.log('');

  const report = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    funsd50: {
      summary: summarizeOcrRows(funsdRows),
      worst8: [...funsdRows].sort((a, b) => b.cerPct - a.cerPct).slice(0, 8),
      best5: [...funsdRows].sort((a, b) => a.cerPct - b.cerPct).slice(0, 5),
    },
    sroie30: {
      rawUpscaled: {
        summary: summarizeOcrRows(sroieRawRows),
        entityRecallPct: computeStats(sroieRawRows.map((r) => r.entityRecallPct), 2),
        worst6: [...sroieRawRows].sort((a, b) => b.cerPct - a.cerPct).slice(0, 6),
      },
      scanBwUpscaled: {
        summary: summarizeOcrRows(sroieBwRows),
        entityRecallPct: computeStats(sroieBwRows.map((r) => r.entityRecallPct), 2),
        worst6: [...sroieBwRows].sort((a, b) => b.cerPct - a.cerPct).slice(0, 6),
      },
      ablation: {
        bwBeatRawCerCount: sroieRawRows.filter((r, i) => sroieBwRows[i].cerPct < r.cerPct).length,
        bwWorseCerCount: sroieRawRows.filter((r, i) => sroieBwRows[i].cerPct > r.cerPct).length,
        bwBeatRawBowF1Count: sroieRawRows.filter((r, i) => sroieBwRows[i].bowF1Pct > r.bowF1Pct).length,
      },
    },
  };

  const jsonPath = path.join(STEP1_RESULTS_DIR, 'ocr_external_results.json');
  const csvPath = path.join(STEP1_RESULTS_DIR, 'ocr_external_per_file.csv');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  writeCsv(
    csvPath,
    [
      'dataset',
      'mode',
      'id',
      'origSize',
      'ocrSize',
      'gtChars',
      'hypChars',
      'cerPct',
      'werPct',
      'bowPrecisionPct',
      'bowRecallPct',
      'bowF1Pct',
      'entityRecallPct',
      'confidence',
      'elapsedMs',
    ],
    [...funsdRows, ...sroieRawRows, ...sroieBwRows]
  );

  console.log('\n=== ADIM 1B: ULUSLARARASI OCR ÖZETİ ===');
  console.log('Commit:', report.gitCommit);
  console.log(
    `FUNSD (50/50): Ort. CER=%${report.funsd50.summary.cerPct.mean} (medyan %${report.funsd50.summary.cerPct.median}), Ort. WER=%${report.funsd50.summary.werPct.mean}, Ort. BoW-F1=%${report.funsd50.summary.bowF1Pct.mean}, Ort. Süre=${report.funsd50.summary.elapsedMs.mean} ms`
  );
  console.log(
    `SROIE (30 Raw-2x):     Ort. CER=%${report.sroie30.rawUpscaled.summary.cerPct.mean}, Ort. BoW-F1=%${report.sroie30.rawUpscaled.summary.bowF1Pct.mean}, Entity Recall=%${report.sroie30.rawUpscaled.entityRecallPct.mean}`
  );
  console.log(
    `SROIE (30 scan_bw-2x): Ort. CER=%${report.sroie30.scanBwUpscaled.summary.cerPct.mean}, Ort. BoW-F1=%${report.sroie30.scanBwUpscaled.summary.bowF1Pct.mean}, Entity Recall=%${report.sroie30.scanBwUpscaled.entityRecallPct.mean}`
  );
  console.log('\nKaydedildi:', jsonPath);
  console.log('Kaydedildi:', csvPath);
} finally {
  await worker.terminate();
}
