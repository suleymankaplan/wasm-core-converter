import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, getGitCommitHash, importRepoModule, writeCsv } from '../../step1/common.mjs';
import { buildRedactionBinaryMask, computeEntityVisualCoverage } from '../redaction_audit/audit_metrics.mjs';
import { PII_ABLATION_VARIANTS, detectPiiInOcrResultAblated, normalizeOcrWithTokenProtectionFlag } from './pii_ablation_engine.mjs';

const { collectPageRedactionBoxes, scaleBoxesToDimensions } = await importRepoModule('src/engines/redactionEngine.js');

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/pii_ablation');
const CACHE_DIR = process.env.WASMDOC_OCR_CACHE_DIR || '/tmp/wasmdoc_raw_ocr_cache';
const BOOTSTRAP_B = 5000;
const SEED = 20261217;

function parseCsv(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/);
  const headers = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const vals = line.split(',');
    const o = {};
    headers.forEach((h, i) => { o[h] = vals[i] ?? ''; });
    return o;
  });
}

function logFact(n) {
  let s = 0;
  for (let i = 2; i <= n; i += 1) s += Math.log(i);
  return s;
}

function exactMcNemar(binA, binB) {
  let n00 = 0, n01 = 0, n10 = 0, n11 = 0;
  for (let i = 0; i < binA.length; i += 1) {
    const a = binA[i] ? 1 : 0;
    const b = binB[i] ? 1 : 0;
    if (a === 0 && b === 0) n00 += 1;
    else if (a === 0 && b === 1) n01 += 1;
    else if (a === 1 && b === 0) n10 += 1;
    else n11 += 1;
  }
  const disc = n01 + n10;
  let p = 1.0;
  if (disc > 0) {
    const k = Math.min(n01, n10);
    const lfN = logFact(disc);
    const half = disc * Math.log(0.5);
    let tail = 0;
    for (let j = 0; j <= k; j += 1) tail += Math.exp(lfN - logFact(j) - logFact(disc - j) + half);
    p = Math.min(1.0, 2 * tail);
  }
  return { n: binA.length, n11, n00, improved: n01, worsened: n10, pExact: Number(p.toExponential(3)), pExactNum: p };
}

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantileSorted(sorted, q) {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function main() {
  const rows = parseCsv(path.join(OUT_DIR, 'pii_ablation_per_document.csv'));
  const varNoProp = PII_ABLATION_VARIANTS.find((v) => v.id === 'LOO_no_person_propagation');
  const varFull = PII_ABLATION_VARIANTS.find((v) => v.id === 'A5_full_v2_2');

  const datasets = ['regression120', 'synth160', 'pilot48'];
  const occCsvPath = path.join(OUT_DIR, 'person_occurrence_per_entity.csv');
  const existingOccRows = fs.existsSync(occCsvPath) ? parseCsv(occCsvPath) : null;
  const freshOccRows = [];
  let builtFreshOccFromCache = false;
  const out = { generatedAt: new Date().toISOString(), gitCommit: getGitCommitHash(), datasets: {} };

  for (const ds of datasets) {
    const noPropRows = rows.filter((r) => r.dataset === ds && r.variantId === 'LOO_no_person_propagation' && Number(r.gtCount) > 0);
    const fullRows = rows.filter((r) => r.dataset === ds && r.variantId === 'A5_full_v2_2' && Number(r.gtCount) > 0);
    const fullMap = new Map(fullRows.map((r) => [r.id, r]));

    const binNo = [];
    const binFull = [];
    for (const r of noPropRows) {
      const f = fullMap.get(r.id);
      if (!f) continue;
      binNo.push(Number(r.fullyRedactedEntities) === Number(r.gtCount) ? 1 : 0);
      binFull.push(Number(f.fullyRedactedEntities) === Number(f.gtCount) ? 1 : 0);
    }

    const mc = exactMcNemar(binNo, binFull);
    const rateNo = Number(((binNo.reduce((a, b) => a + b, 0) / Math.max(1, binNo.length)) * 100).toFixed(2));
    const rateFull = Number(((binFull.reduce((a, b) => a + b, 0) / Math.max(1, binFull.length)) * 100).toFixed(2));

    // Paired bootstrap CI for delta document visual >=95%
    const rng = createRng(SEED);
    const deltas = new Float64Array(BOOTSTRAP_B);
    const n = binNo.length;
    for (let b = 0; b < BOOTSTRAP_B; b += 1) {
      let sNo = 0, sFull = 0;
      for (let i = 0; i < n; i += 1) {
        const idx = Math.floor(rng() * n);
        sNo += binNo[idx];
        sFull += binFull[idx];
      }
      deltas[b] = ((sFull - sNo) / Math.max(1, n)) * 100;
    }
    deltas.sort();

    // Tekrar bazli (occurrence-level) PERSON kutusu yakalama orani:
    // Ham OCR onbellegi mevcutsa yeniden hesapla ve CSV'ye yaz; yoksa depodaki person_occurrence_per_entity.csv'den oku (sifir /tmp bagimliligi!)
    let occurrenceStats = null;
    const cachePath = path.join(CACHE_DIR, `${ds}.json`);
    if (fs.existsSync(cachePath)) {
      builtFreshOccFromCache = true;
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      let totalPersonPolys = 0;
      let cov95NoProp = 0;
      let cov95Full = 0;
      let multiOccDocs = 0;

      for (const doc of cached.documents) {
        const personEnts = (doc.evalEntities || []).filter((e) => e.category === 'PERSON');
        if (personEnts.length === 0) continue;
        const norm = normalizeOcrWithTokenProtectionFlag(doc.rawOcrData, doc.ocrW, doc.ocrH, { useTokenProtection: true });
        const ocrObj = { pages: [{ pageNumber: 1, width: doc.ocrW, height: doc.ocrH, text: norm.text, words: norm.words, lines: norm.lines }] };

        const fNo = detectPiiInOcrResultAblated(ocrObj, varNoProp).findings || [];
        const fFull = detectPiiInOcrResultAblated(ocrObj, varFull).findings || [];

        const mNo = buildRedactionBinaryMask(doc.workW, doc.workH, scaleBoxesToDimensions(collectPageRedactionBoxes(fNo, 1), doc.ocrW, doc.ocrH, doc.workW, doc.workH), { paddingPx: 3 }).mask;
        const mFull = buildRedactionBinaryMask(doc.workW, doc.workH, scaleBoxesToDimensions(collectPageRedactionBoxes(fFull, 1), doc.ocrW, doc.ocrH, doc.workW, doc.workH), { paddingPx: 3 }).mask;

        for (let ei = 0; ei < personEnts.length; ei += 1) {
          const ent = personEnts[ei];
          const polys = ent.evalPolys || [];
          if (polys.length > 1) multiOccDocs += 1;
          for (let oi = 0; oi < polys.length; oi += 1) {
            const poly = polys[oi];
            totalPersonPolys += 1;
            const cNo = computeEntityVisualCoverage([poly], doc.workW, doc.workH, mNo);
            const cFull = computeEntityVisualCoverage([poly], doc.workW, doc.workH, mFull);
            const pNo = cNo.coverage >= 0.95 ? 1 : 0;
            const pFull = cFull.coverage >= 0.95 ? 1 : 0;
            if (pNo) cov95NoProp += 1;
            if (pFull) cov95Full += 1;
            freshOccRows.push({
              dataset: ds,
              id: doc.id,
              entityIndex: ei,
              occurrenceIndex: oi,
              entityTotalOccurrences: polys.length,
              covWithoutPct: Number((cNo.coverage * 100).toFixed(2)),
              covWithPct: Number((cFull.coverage * 100).toFixed(2)),
              pass95Without: pNo,
              pass95With: pFull,
            });
          }
        }
      }
      occurrenceStats = {
        source: 'raw_ocr_cache',
        multiOccurrencePersonEntities: multiOccDocs,
        totalPersonOccurrences: totalPersonPolys,
        covered95WithoutPropagation: cov95NoProp,
        covered95WithPropagation: cov95Full,
        occurrenceRecallWithoutPct: Number(((cov95NoProp / Math.max(1, totalPersonPolys)) * 100).toFixed(2)),
        occurrenceRecallWithPct: Number(((cov95Full / Math.max(1, totalPersonPolys)) * 100).toFixed(2)),
        gainedOccurrences: cov95Full - cov95NoProp,
      };
    } else if (existingOccRows) {
      const dsRows = existingOccRows.filter((r) => r.dataset === ds);
      const totalPersonPolys = dsRows.length;
      const cov95NoProp = dsRows.filter((r) => Number(r.pass95Without) === 1).length;
      const cov95Full = dsRows.filter((r) => Number(r.pass95With) === 1).length;
      const multiKeys = new Set(
        dsRows.filter((r) => Number(r.entityTotalOccurrences) > 1).map((r) => `${r.id}::${r.entityIndex}`)
      );
      occurrenceStats = {
        source: 'committed_occurrence_csv',
        multiOccurrencePersonEntities: multiKeys.size,
        totalPersonOccurrences: totalPersonPolys,
        covered95WithoutPropagation: cov95NoProp,
        covered95WithPropagation: cov95Full,
        occurrenceRecallWithoutPct: Number(((cov95NoProp / Math.max(1, totalPersonPolys)) * 100).toFixed(2)),
        occurrenceRecallWithPct: Number(((cov95Full / Math.max(1, totalPersonPolys)) * 100).toFixed(2)),
        gainedOccurrences: cov95Full - cov95NoProp,
      };
    }

    out.datasets[ds] = {
      docCompleteVis95WithoutPct: rateNo,
      docCompleteVis95WithPct: rateFull,
      deltaDocCompleteVis95PctPt: Number((rateFull - rateNo).toFixed(2)),
      deltaDocCompleteVis95Ci95: [Number(quantileSorted(deltas, 0.025).toFixed(2)), Number(quantileSorted(deltas, 0.975).toFixed(2))],
      mcnemar: mc,
      personOccurrenceLevel: occurrenceStats,
    };
  }

  if (builtFreshOccFromCache && freshOccRows.length > 0) {
    writeCsv(occCsvPath, Object.keys(freshOccRows[0]), freshOccRows);
  }
  const outPath = path.join(OUT_DIR, 'person_propagation_stats.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
  console.log('Person propagation stats ->', outPath);
  console.log(JSON.stringify(out.datasets.regression120, null, 2));
}

main();
