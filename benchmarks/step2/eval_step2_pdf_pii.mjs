import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeStats,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  writeCsv,
} from '../step1/common.mjs';
import { launchChromeCdp } from '../common/chrome_cdp.mjs';

const { evaluatePiiDetection } = await importRepoModule('src/utils/piiMetrics.js');

const CORPUS_DIR = path.join(EXTERNAL_DIR, 'step2_pdf_corpus');
const STEP2_RESULTS_DIR = path.join(REPO_ROOT, 'benchmarks/results/step2');

function normalizeToken(str) {
  return String(str || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/[\s.,;:()[\]{}<>"'`-]+/g, '')
    .trim();
}

function normalizeDigits(str) {
  return String(str || '').replace(/\D/g, '');
}

function deduplicatePredictions(preds) {
  const seen = new Set();
  const out = [];
  for (const p of preds) {
    const key = `${p.category}::${normalizeToken(p.value)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

function isEntityMatch(gt, pred) {
  if (gt.category !== pred.category) return false;
  if (['TCKN', 'VKN', 'CREDIT_CARD', 'PHONE', 'BIRTH_DATE'].includes(gt.category)) {
    const gd = normalizeDigits(gt.value);
    const pd = normalizeDigits(pred.value);
    if (!gd || !pd) return false;
    return gd === pd || gd.endsWith(pd.slice(-10)) || pd.endsWith(gd.slice(-10));
  }
  if (gt.category === 'IBAN') {
    const ga = gt.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const pa = pred.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return ga === pa;
  }
  if (gt.category === 'EMAIL') {
    const gn = normalizeToken(gt.value).replace(/@/g, '');
    const pn = normalizeToken(pred.value).replace(/(@|©|®|\(d\)|\(o\)|&)/gi, '');
    return gn === pn || (pn.length >= 8 && (gn.includes(pn) || pn.includes(gn)));
  }
  const gn = normalizeToken(gt.value);
  const pn = normalizeToken(pred.value);
  if (gn === pn) return true;
  if (gt.category === 'ADDRESS' || gt.category === 'PERSON') {
    const gw = gt.value
      .toLocaleLowerCase('tr-TR')
      .split(/[\s,./:-]+/)
      .filter((w) => w.length >= 2);
    const pw = new Set(
      pred.value
        .toLocaleLowerCase('tr-TR')
        .split(/[\s,./:-]+/)
        .filter((w) => w.length >= 2)
    );
    const hit = gw.filter((w) => pw.has(w)).length;
    return gw.length > 0 && hit / gw.length >= 0.7;
  }
  return false;
}

function evaluateEntityLevelPii(gtList, predList) {
  const matchedGt = new Set();
  const matchedPred = new Set();
  for (let gi = 0; gi < gtList.length; gi += 1) {
    for (let pi = 0; pi < predList.length; pi += 1) {
      if (matchedPred.has(pi)) continue;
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
    precisionPct: Number((precision * 100).toFixed(2)),
    recallPct: Number((recall * 100).toFixed(2)),
    f1Pct: Number((f1 * 100).toFixed(2)),
    missed: gtList.filter((_, idx) => !matchedGt.has(idx)),
    falsePositives: predList.filter((_, idx) => !matchedPred.has(idx)),
  };
}

async function startViteDevServer(port) {
  const proc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return { url, proc };
    } catch {
      // bekliyor
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill('SIGKILL');
  throw new Error(`Vite sunucusu başlatılamadı (${url}).`);
}

function summarizeBucket(rows) {
  const sTp = rows.reduce((s, r) => s + r.strictTp, 0);
  const sFp = rows.reduce((s, r) => s + r.strictFp, 0);
  const sFn = rows.reduce((s, r) => s + r.strictFn, 0);
  const eTp = rows.reduce((s, r) => s + r.entityTp, 0);
  const eFp = rows.reduce((s, r) => s + r.entityFp, 0);
  const eFn = rows.reduce((s, r) => s + r.entityFn, 0);

  const prf = (tp, fp, fn) => {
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

  return {
    docs: rows.length,
    totalPages: rows.reduce((s, r) => s + r.pageCount, 0),
    gtPiiCount: rows.reduce((s, r) => s + r.gtPiiCount, 0),
    strict: prf(sTp, sFp, sFn),
    entityLevel: prf(eTp, eFp, eFn),
    ocrMs: computeStats(rows.map((r) => r.ocrMs), 1),
    piiMs: computeStats(rows.map((r) => r.piiMs), 2),
    totalMs: computeStats(rows.map((r) => r.totalMs), 1),
  };
}

async function main() {
  ensureDir(STEP2_RESULTS_DIR);
  const gtManifest = JSON.parse(fs.readFileSync(path.join(CORPUS_DIR, 'ground_truth.json'), 'utf8'));

  const vitePort = 4175 + Math.floor(Math.random() * 200);
  console.log(`Vite geliştirme sunucusu başlatılıyor (127.0.0.1:${vitePort})...`);
  const vite = await startViteDevServer(vitePort);
  const chrome = await launchChromeCdp();

  try {
    await chrome.navigate(`${vite.url}/wasm-core-converter/`, 600);

    // WasmDoc modüllerini gerçek Chromium bağlamına yükle
    await chrome.evaluate(`(async () => {
      window.__step2Ocr = await import('/wasm-core-converter/src/engines/ocrEngine.js');
      window.__step2Pii = await import('/wasm-core-converter/src/engines/piiDetector.js');
      return true;
    })()`);

    const perDoc = [];
    const byCategory = {};

    for (let i = 0; i < gtManifest.documents.length; i += 1) {
      const doc = gtManifest.documents[i];
      const pdfPath = path.join(CORPUS_DIR, doc.fileName);
      const b64 = fs.readFileSync(pdfPath).toString('base64');

      const runRes = await chrome.evaluate(`(async () => {
        const binStr = atob(${JSON.stringify(b64)});
        const bytes = new Uint8Array(binStr.length);
        for (let k = 0; k < binStr.length; k++) bytes[k] = binStr.charCodeAt(k);
        const file = new File([bytes], ${JSON.stringify(doc.fileName)}, { type: 'application/pdf' });

        const t0 = performance.now();
        const ocrRes = await window.__step2Ocr.recognizePdfOcr(file, {
          lang: 'tur',
          pdfScale: 2.0,
          forceOcr: false,
          renderFirstPagePreview: false,
        });
        const t1 = performance.now();
        const piiRes = window.__step2Pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const t2 = performance.now();

        return {
          totalPages: ocrRes.totalPages,
          sourceSummary: ocrRes.sourceSummary,
          totalWords: ocrRes.totalWords,
          averageConfidence: ocrRes.averageConfidence,
          ocrMs: Number((t1 - t0).toFixed(1)),
          piiMs: Number((t2 - t1).toFixed(2)),
          totalMs: Number((t2 - t0).toFixed(1)),
          findings: piiRes.findings.map((f) => ({
            pageNumber: f.pageNumber,
            category: f.category,
            value: f.value,
            method: f.method,
            boxCount: (f.boxes || []).length,
          })),
        };
      })()`);

      const uniquePreds = deduplicatePredictions(runRes.findings);
      const strictEval = evaluatePiiDetection(doc.pii, uniquePreds, {
        totalTokenCount: Math.max(1, runRes.totalWords),
      });
      const entityEval = evaluateEntityLevelPii(doc.pii, uniquePreds);

      for (const g of doc.pii) {
        if (!byCategory[g.category]) byCategory[g.category] = { tp: 0, fp: 0, fn: 0 };
        if (entityEval.missed.includes(g)) byCategory[g.category].fn += 1;
        else byCategory[g.category].tp += 1;
      }
      for (const fpItem of entityEval.falsePositives) {
        if (!byCategory[fpItem.category]) byCategory[fpItem.category] = { tp: 0, fp: 0, fn: 0 };
        byCategory[fpItem.category].fp += 1;
      }

      const row = {
        id: doc.id,
        tier: doc.tier,
        isScanned: doc.isScanned,
        pageCount: runRes.totalPages,
        sourceSummary: runRes.sourceSummary,
        totalWords: runRes.totalWords,
        averageConfidence: runRes.averageConfidence,
        gtPiiCount: doc.pii.length,
        rawFindingCount: runRes.findings.length,
        uniquePredCount: uniquePreds.length,
        strictTp: strictEval.tp,
        strictFp: strictEval.fp,
        strictFn: strictEval.fn,
        strictF1Pct: strictEval.f1Percent,
        entityTp: entityEval.tp,
        entityFp: entityEval.fp,
        entityFn: entityEval.fn,
        entityPrecisionPct: entityEval.precisionPct,
        entityRecallPct: entityEval.recallPct,
        entityF1Pct: entityEval.f1Pct,
        ocrMs: runRes.ocrMs,
        piiMs: runRes.piiMs,
        totalMs: runRes.totalMs,
        missedPii: entityEval.missed,
        falsePositivePii: entityEval.falsePositives,
      };
      perDoc.push(row);
      console.log(
        `[${i + 1}/${gtManifest.documents.length}] ${doc.id} (${runRes.sourceSummary}, ${runRes.totalPages}s) -> Entity F1=%${row.entityF1Pct} (TP=${row.entityTp} FP=${row.entityFp} FN=${row.entityFn}), ${row.totalMs} ms`
      );
    }

    const tiers = [
      'T1_dijital_etiketli',
      'T2_dijital_etiketsiz',
      'T3_tarali_pdf_ocr',
      'T4_zor_negatif_sifir_pii',
    ];
    const byTier = {};
    for (const t of tiers) {
      byTier[t] = summarizeBucket(perDoc.filter((r) => r.tier === t));
    }

    const positiveDocs = perDoc.filter((r) => r.gtPiiCount > 0);
    const hardNegDocs = perDoc.filter((r) => r.gtPiiCount === 0);

    const byCategorySummary = {};
    for (const [cat, c] of Object.entries(byCategory)) {
      const p = c.tp + c.fp > 0 ? c.tp / (c.tp + c.fp) : 1;
      const r = c.tp + c.fn > 0 ? c.tp / (c.tp + c.fn) : 1;
      const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
      byCategorySummary[cat] = {
        ...c,
        precisionPct: Number((p * 100).toFixed(2)),
        recallPct: Number((r * 100).toFixed(2)),
        f1Pct: Number((f1 * 100).toFixed(2)),
      };
    }

    const report = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      runtime: 'Google Chrome Headless (CDP) + WasmDoc recognizePdfOcr + detectPiiInOcrResult',
      overallAllDocs: summarizeBucket(perDoc),
      positiveDocsOnly: summarizeBucket(positiveDocs),
      hardNegativeSummary: {
        docs: hardNegDocs.length,
        totalPages: hardNegDocs.reduce((s, r) => s + r.pageCount, 0),
        totalFalsePositives: hardNegDocs.reduce((s, r) => s + r.entityFp, 0),
        perDocFp: hardNegDocs.map((r) => ({
          id: r.id,
          sourceSummary: r.sourceSummary,
          fpCount: r.entityFp,
          falsePositives: r.falsePositivePii,
        })),
      },
      byTier,
      byCategory: byCategorySummary,
      perDoc,
    };

    const jsonPath = path.join(STEP2_RESULTS_DIR, 'step2_pii_pdf_results.json');
    const csvPath = path.join(STEP2_RESULTS_DIR, 'step2_per_doc.csv');
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    writeCsv(
      csvPath,
      [
        'id',
        'tier',
        'isScanned',
        'pageCount',
        'sourceSummary',
        'totalWords',
        'averageConfidence',
        'gtPiiCount',
        'uniquePredCount',
        'strictTp',
        'strictFp',
        'strictFn',
        'strictF1Pct',
        'entityTp',
        'entityFp',
        'entityFn',
        'entityPrecisionPct',
        'entityRecallPct',
        'entityF1Pct',
        'ocrMs',
        'piiMs',
        'totalMs',
      ],
      perDoc
    );

    console.log('\n=== ADIM 2: ÇOK SAYFALI TÜRKÇE PDF PII ÖZETİ ===');
    for (const t of tiers) {
      const b = byTier[t];
      console.log(
        `${t.padEnd(26)} | ${b.docs} belge (${b.totalPages}s) | Entity P=%${b.entityLevel.precisionPct} R=%${b.entityLevel.recallPct} F1=%${b.entityLevel.f1Pct} (FP=${b.entityLevel.fp}, FN=${b.entityLevel.fn}) | Ort=${b.totalMs.mean} ms`
      );
    }
    console.log(
      `GENEL (16 belge, ${report.overallAllDocs.totalPages}s): Entity P=%${report.overallAllDocs.entityLevel.precisionPct} R=%${report.overallAllDocs.entityLevel.recallPct} F1=%${report.overallAllDocs.entityLevel.f1Pct} | Strict F1=%${report.overallAllDocs.strict.f1Pct}`
    );
    console.log(`Zor Negatif (4 belge): Toplam FP=${report.hardNegativeSummary.totalFalsePositives}`);
    console.log('Kaydedildi:', jsonPath);
  } finally {
    await chrome.close();
    try {
      vite.proc.kill('SIGTERM');
    } catch {
      // yoksay
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
