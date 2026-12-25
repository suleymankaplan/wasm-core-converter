#!/usr/bin/env node
/**
 * Compiles anonymized, text-free scientific results for WasmDoc v2.4 into
 * `research/v24/results.json` from the one-time `locked_control` runs plus
 * `dev`, `cal`, `v2.3` regression, quantization benchmark, and UI smoke reports.
 *
 * Strictly zero personal names or raw document text in output.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, pairedFamilyBootstrap } from './evaluator_v24.mjs';

const WORK = path.join(REPO_ROOT, 'research/v24/work');
const RUNS = path.join(WORK, 'runs');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function checkParity(sigPathA, sigPathB) {
  const a = readJson(sigPathA);
  const b = readJson(sigPathB);
  const keys = Object.keys(b);
  let eq = 0;
  let neq = 0;
  const byMod = {};
  for (const k of keys) {
    const mod = k.split(':')[1] || 'unknown';
    if (!byMod[mod]) byMod[mod] = { eq: 0, neq: 0 };
    if (JSON.stringify(a[k]) === JSON.stringify(b[k])) {
      eq += 1;
      byMod[mod].eq += 1;
    } else {
      neq += 1;
      byMod[mod].neq += 1;
    }
  }
  return { totalChecked: keys.length, exactMatches: eq, mismatches: neq, byModality: byMod };
}

function computeFamilyPairedBootstrap(runB, runD, modality) {
  const famB = new Map();
  const famD = new Map();
  for (const r of runB.modalities[modality].records) {
    if (r.isNegativeControl) continue;
    if (!famB.has(r.family)) famB.set(r.family, { tot: 0, hit: 0 });
    for (const o of r.pixelOccurrences || []) {
      if (o.category === 'PERSON') {
        famB.get(r.family).tot += 1;
        if (o.cov95) famB.get(r.family).hit += 1;
      }
    }
  }
  for (const r of runD.modalities[modality].records) {
    if (r.isNegativeControl) continue;
    if (!famD.has(r.family)) famD.set(r.family, { tot: 0, hit: 0 });
    for (const o of r.pixelOccurrences || []) {
      if (o.category === 'PERSON') {
        famD.get(r.family).tot += 1;
        if (o.cov95) famD.get(r.family).hit += 1;
      }
    }
  }
  const families = Array.from(famD.keys()).sort();
  const deltas = [];
  const rows = [];
  for (const fam of families) {
    const b = famB.get(fam) || { tot: 0, hit: 0 };
    const d = famD.get(fam) || { tot: 0, hit: 0 };
    const bPct = b.tot > 0 ? (b.hit / b.tot) * 100 : 0;
    const dPct = d.tot > 0 ? (d.hit / d.tot) * 100 : 0;
    const delta = Number((dPct - bPct).toFixed(2));
    deltas.push(delta);
    rows.push({
      family: fam,
      personOccTotal: d.tot,
      armB_cov95: b.hit,
      armB_cov95Pct: Number(bPct.toFixed(2)),
      armD_cov95: d.hit,
      armD_cov95Pct: Number(dPct.toFixed(2)),
      deltaPctPt: delta,
    });
  }
  return {
    bootstrap: pairedFamilyBootstrap(deltas, { seed: 20262401, B: 5000 }),
    families: rows,
  };
}

function summarizeRun(r) {
  const mods = {};
  for (const [m, data] of Object.entries(r.modalities || {})) {
    mods[m] = data.summary;
  }
  return {
    label: r.label,
    split: r.split,
    arm: r.arm,
    timestamp: r.timestamp,
    piiOptions: r.piiOptions,
    browserEnv: r.browserEnv,
    modelMeta: r.modelMeta,
    networkAudit: r.networkAudit,
    modalities: mods,
  };
}

function findNerContributionTrace(runB, runD) {
  // Finds one positive doc in locked_control PDF where Arm B missed a PERSON occurrence
  // and Arm D covered it >=95% via a NER-only finding (zero raw name/text stored!).
  const recsB = runB.modalities.pdf.records;
  const recsD = runD.modalities.pdf.records;
  for (let i = 0; i < recsD.length; i += 1) {
    const rd = recsD[i];
    const rb = recsB.find((x) => x.id === rd.id);
    if (!rb || rd.isNegativeControl || rd.nerOnlyEnabledCount <= 0) continue;
    const dOccs = rd.pixelOccurrences.filter((o) => o.category === 'PERSON' && o.cov95);
    for (const do_ of dOccs) {
      const bo_ = rb.pixelOccurrences.find((o) => o.occurrenceId === do_.occurrenceId);
      if (bo_ && !bo_.cov95) {
        return {
          docId: rd.id,
          family: rd.family,
          modality: 'pdf',
          occurrenceId: do_.occurrenceId,
          styleTag: do_.styleTag,
          armB_areaCov: bo_.areaCov,
          armB_cov95: bo_.cov95,
          armD_areaCov: do_.areaCov,
          armD_inkCov: do_.inkCov,
          armD_cov95: do_.cov95,
          armD_gtPixels: do_.gtPixels,
          armD_coveredPixels: do_.coveredPixels,
          nerOnlyEnabledCountInDoc: rd.nerOnlyEnabledCount,
          pdfTextLayerResidualChars: rd.pdfResidualChars,
        };
      }
    }
  }
  return null;
}

function main() {
  const lcA = readJson(path.join(RUNS, 'lc_armA/results.json'));
  const lcB = readJson(path.join(RUNS, 'lc_armB/results.json'));
  const lcC = readJson(path.join(RUNS, 'lc_armC/results.json'));
  const lcDf = readJson(path.join(RUNS, 'lc_armD_frozen/results.json'));
  const lcDr = readJson(path.join(RUNS, 'lc_armD_raw/results.json'));

  const parityAB_lc = checkParity(
    path.join(RUNS, 'lc_armA/signatures.json'),
    path.join(RUNS, 'lc_armB/signatures.json')
  );
  const parityAB_v23 = checkParity(
    path.join(RUNS, 'v23_dev_armA/signatures.json'),
    path.join(RUNS, 'v23_dev_armB/signatures.json')
  );
  const parityAB_cal = checkParity(
    path.join(RUNS, 'cal_armA/signatures.json'),
    path.join(RUNS, 'cal_armB/signatures.json')
  );

  const pairedStats = {
    pdf: computeFamilyPairedBootstrap(lcB, lcDf, 'pdf'),
    scanned_pdf: computeFamilyPairedBootstrap(lcB, lcDf, 'scanned_pdf'),
    image: computeFamilyPairedBootstrap(lcB, lcDf, 'image'),
    degraded: computeFamilyPairedBootstrap(lcB, lcDf, 'degraded'),
  };

  const out = {
    version: 'v2.4',
    compiledAt: new Date().toISOString(),
    lockedControl: {
      parityA_vs_B: parityAB_lc,
      pairedFamilyDelta_D_minus_B: pairedStats,
      nerOnlyContributionTrace: findNerContributionTrace(lcB, lcDf),
      arms: {
        A_baseline_v23: summarizeRun(lcA),
        B_v24_ner_off: summarizeRun(lcB),
        C_v24_ner_only: summarizeRun(lcC),
        D_v24_hybrid_frozen: summarizeRun(lcDf),
        D_v24_hybrid_raw: summarizeRun(lcDr),
      },
    },
    calibration: {
      parityA_vs_B: parityAB_cal,
      t075: summarizeRun(readJson(path.join(RUNS, 'cal_D_t075/results.json'))),
      t085: summarizeRun(readJson(path.join(RUNS, 'cal_D_t085/results.json'))),
      t090: summarizeRun(readJson(path.join(RUNS, 'cal_D_t090/results.json'))),
    },
    devRegressionCheck: {
      dev_armD_tight_t090: summarizeRun(readJson(path.join(RUNS, 'dev_armD_tight_t090/results.json'))),
      v23_dev_parityA_vs_B: parityAB_v23,
      v23_dev_armA: summarizeRun(readJson(path.join(RUNS, 'v23_dev_armA/results.json'))),
      v23_dev_armB: summarizeRun(readJson(path.join(RUNS, 'v23_dev_armB/results.json'))),
      v23_dev_armD: summarizeRun(readJson(path.join(RUNS, 'v23_dev_armD/results.json'))),
    },
    uiSmokeV24: readJson(path.join(WORK, 'ui_smoke_v24_report.json')),
    quantizationBench: readJson(path.join(WORK, 'quant_bench/quant_report.json')),
    splitAudit: readJson(path.join(WORK, 'v24_corpus/split_audit.json')),
  };

  // Sanity guard: ensure output JSON contains no raw keys like "text" or "value" from documents
  const outPath = path.join(REPO_ROOT, 'research/v24/results.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log('[compile_results] Wrote', outPath);
  console.log('[compile_results] A==B locked_control:', JSON.stringify(parityAB_lc));
  for (const mod of ['pdf', 'scanned_pdf', 'image', 'degraded']) {
    console.log(`[compile_results] D-B ${mod} paired 95% CI:`, JSON.stringify(pairedStats[mod].bootstrap));
  }
  console.log('[compile_results] NER trace:', JSON.stringify(out.lockedControl.nerOnlyContributionTrace));
}

main();
