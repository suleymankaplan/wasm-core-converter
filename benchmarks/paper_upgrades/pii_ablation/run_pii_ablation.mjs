import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { REPO_ROOT, ensureDir, getGitCommitHash, importRepoModule, writeCsv } from '../../step1/common.mjs';
import {
  buildRedactionBinaryMask,
  calcPrf,
  computeDocumentPixelOverRedaction,
  computeEntityVisualCoverage,
  deduplicatePredictions,
  evaluateEntityLevelPii,
} from '../redaction_audit/audit_metrics.mjs';
import {
  PII_ABLATION_VARIANTS,
  detectPiiInOcrResultAblated,
  normalizeOcrWithTokenProtectionFlag,
} from './pii_ablation_engine.mjs';

const { detectPiiInOcrResult } = await importRepoModule('src/engines/piiDetector.js');
const { normalizeTesseractBlocks } = await importRepoModule('src/engines/ocrEngine.js');
const { collectPageRedactionBoxes, scaleBoxesToDimensions } = await importRepoModule('src/engines/redactionEngine.js');
const { evaluatePiiDetection } = await importRepoModule('src/utils/piiMetrics.js');

const CACHE_DIR = process.env.WASMDOC_OCR_CACHE_DIR || '/tmp/wasmdoc_raw_ocr_cache';
const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/pii_ablation');
const BOOTSTRAP_B = 5000;
const SEED = 20261217;
const CATEGORIES = ['TCKN', 'VKN', 'IBAN', 'CREDIT_CARD', 'PHONE', 'EMAIL', 'BIRTH_DATE', 'PERSON', 'ADDRESS'];

const DATASETS = [
  { key: 'iphone22', label: 'Gerçek iPhone 13 (22 Foto, 11 Temel Belge)', hasVisual: false, clusterByBaseDoc: true },
  { key: 'regression120', label: 'WasmDoc-Synth-KVKK-Regresyon (120 Belge)', hasVisual: true, clusterByBaseDoc: false },
  { key: 'synth160', label: 'WasmDoc-Synth-KVKK-160 (Geliştirme, 160 Belge)', hasVisual: true, clusterByBaseDoc: false },
  { key: 'pilot48', label: 'WasmDoc-Pilot-48 (Kontrollü Pilot, 48 Belge)', hasVisual: true, clusterByBaseDoc: false },
];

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
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function f1FromCounts(tp, fp, fn) {
  const p = tp + fp > 0 ? tp / (tp + fp) : fn === 0 ? 1 : 0;
  const r = tp + fn > 0 ? tp / (tp + fn) : fp === 0 ? 1 : 0;
  return p + r > 0 ? (2 * p * r) / (p + r) : 0;
}

function groupByCluster(rows, clusterByBaseDoc) {
  if (!clusterByBaseDoc) return rows.map((r) => [r]);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.baseDocId)) map.set(r.baseDocId, []);
    map.get(r.baseDocId).push(r);
  }
  return Array.from(map.values());
}

function pairedBootstrapDeltaCi(rowsVar, rowsFull, metricFn, clusterByBaseDoc) {
  const clustersVar = groupByCluster(rowsVar, clusterByBaseDoc);
  const clustersFull = groupByCluster(rowsFull, clusterByBaseDoc);
  const n = clustersVar.length;
  const rng = createRng(SEED);
  const valsVar = new Float64Array(BOOTSTRAP_B);
  const deltas = new Float64Array(BOOTSTRAP_B);

  for (let b = 0; b < BOOTSTRAP_B; b += 1) {
    const sampleVar = [];
    const sampleFull = [];
    for (let i = 0; i < n; i += 1) {
      const idx = Math.floor(rng() * n);
      for (const r of clustersVar[idx]) sampleVar.push(r);
      for (const r of clustersFull[idx]) sampleFull.push(r);
    }
    const v = metricFn(sampleVar);
    const f = metricFn(sampleFull);
    valsVar[b] = v;
    deltas[b] = v - f;
  }
  valsVar.sort();
  deltas.sort();
  const obsV = metricFn(rowsVar);
  const obsF = metricFn(rowsFull);
  return {
    value: Number(obsV.toFixed(2)),
    ci95: [Number(quantileSorted(valsVar, 0.025).toFixed(2)), Number(quantileSorted(valsVar, 0.975).toFixed(2))],
    deltaVsFull: Number((obsV - obsF).toFixed(2)),
    deltaCi95: [Number(quantileSorted(deltas, 0.025).toFixed(2)), Number(quantileSorted(deltas, 0.975).toFixed(2))],
  };
}

function findingsSignature(findings) {
  return JSON.stringify(
    findings.map((f) => ({
      category: f.category,
      value: f.value,
      boxes: f.boxes,
    }))
  );
}

function evaluateVariantOnDataset(dsSpec, docs, variant, ocrCacheByProtection) {
  const protKey = variant.useTokenProtection ? 'protected' : 'unprotected';
  const perDocRows = [];
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, { gt: 0, tp: 0, fp: 0, fn: 0, covSum: 0, full95: 0 }]));

  let totalMs = 0;
  let parityMismatches = 0;

  for (let i = 0; i < docs.length; i += 1) {
    const doc = docs[i];
    const ocrResult = ocrCacheByProtection[protKey][i];

    const t0 = performance.now();
    const res = detectPiiInOcrResultAblated(ocrResult, variant);
    const dtMs = performance.now() - t0;
    totalMs += dtMs;

    // A5_full_v2_2 icin gercek src/engines/piiDetector.js + ocrEngine.js ile birebir parite denetimi
    if (variant.id === 'A5_full_v2_2') {
      const refNorm = normalizeTesseractBlocks(doc.rawOcrData, doc.ocrW, doc.ocrH, { filterNoise: true });
      const refOcr = {
        pages: [{ pageNumber: 1, width: doc.ocrW, height: doc.ocrH, text: refNorm.text, words: refNorm.words, lines: refNorm.lines }],
      };
      const refRes = detectPiiInOcrResult(refOcr, { includeContextual: true });
      if (findingsSignature(res.findings) !== findingsSignature(refRes.findings)) {
        parityMismatches += 1;
        if (parityMismatches <= 3) {
          console.error(`PARITY MISMATCH on ${dsSpec.key}/${doc.id}`);
        }
      }
    }

    const findings = res.findings || [];
    const dedupPreds = deduplicatePredictions(findings);
    const entityEval = evaluateEntityLevelPii(doc.gtPii, dedupPreds);
    const nonPiiTokens = Math.max(1, (doc.wordCount || 100) - doc.gtPii.length);
    const strictEval = evaluatePiiDetection(doc.gtPii, dedupPreds, { totalNonPiiTokens: nonPiiTokens });

    // Kategori bazli TP/FP/FN
    for (let gi = 0; gi < doc.gtPii.length; gi += 1) {
      const cat = doc.gtPii[gi].category;
      if (!byCategory[cat]) continue;
      byCategory[cat].gt += 1;
      if (entityEval.matchedGtIndices.has(gi)) byCategory[cat].tp += 1;
      else byCategory[cat].fn += 1;
    }
    for (const fp of entityEval.falsePositives) {
      if (byCategory[fp.category]) byCategory[fp.category].fp += 1;
    }

    // Gorsel kapsama ve gereksiz karartma alani (sentetik veri setlerinde)
    let meanVisCovPct = null;
    let fullyRedactedEntities = null;
    let overRedAreaPct = null;

    if (dsSpec.hasVisual && Array.isArray(doc.evalEntities)) {
      const rawBoxes = collectPageRedactionBoxes(findings, 1);
      const scaledBoxes = scaleBoxesToDimensions(rawBoxes, doc.ocrW, doc.ocrH, doc.workW, doc.workH);
      const { mask: redMask } = buildRedactionBinaryMask(doc.workW, doc.workH, scaledBoxes, { paddingPx: 3 });

      let covSum = 0;
      let full95 = 0;
      for (let ei = 0; ei < doc.evalEntities.length; ei += 1) {
        const ent = doc.evalEntities[ei];
        const cov = computeEntityVisualCoverage(ent.evalPolys, doc.workW, doc.workH, redMask);
        covSum += cov.coverage;
        if (cov.status === 'fully_redacted') full95 += 1;
        if (byCategory[ent.category]) {
          byCategory[ent.category].covSum += cov.coverage;
          if (cov.status === 'fully_redacted') byCategory[ent.category].full95 += 1;
        }
      }
      const allGtPolys = doc.evalEntities.flatMap((e) => e.evalPolys);
      const over = computeDocumentPixelOverRedaction(allGtPolys, doc.workW, doc.workH, redMask, 6);
      meanVisCovPct = doc.evalEntities.length > 0 ? Number(((covSum / doc.evalEntities.length) * 100).toFixed(2)) : 100;
      fullyRedactedEntities = full95;
      overRedAreaPct = over.overRedactedAreaPct;
    }

    perDocRows.push({
      dataset: dsSpec.key,
      variantId: variant.id,
      id: doc.id,
      baseDocId: doc.baseDocId,
      docType: doc.docType,
      stratum: doc.stratum,
      gtCount: doc.gtPii.length,
      detectedCount: findings.length,
      entTp: entityEval.tp,
      entFp: entityEval.fp,
      entFn: entityEval.fn,
      strictTp: strictEval.tp,
      strictFp: strictEval.fp,
      strictFn: strictEval.fn,
      meanVisualCoveragePct: meanVisCovPct,
      fullyRedactedEntities,
      overRedactedAreaPct: overRedAreaPct,
      latencyMs: Number(dtMs.toFixed(4)),
    });
  }

  return { perDocRows, byCategory, meanLatencyMs: Number((totalMs / Math.max(1, docs.length)).toFixed(4)), parityMismatches };
}

function summarizeVariant(dsSpec, rows, fullRows, byCategory, meanLatencyMs) {
  let entTp = 0, entFp = 0, entFn = 0;
  let strTp = 0, strFp = 0, strFn = 0;
  for (const r of rows) {
    entTp += r.entTp; entFp += r.entFp; entFn += r.entFn;
    strTp += r.strictTp; strFp += r.strictFp; strFn += r.strictFn;
  }

  const posRows = rows.filter((r) => r.gtCount > 0);
  const posFull = fullRows.filter((r) => r.gtCount > 0);
  const negRows = rows.filter((r) => r.gtCount === 0);

  // Hem foto/belge duzeyi hem temel belge kumeli tam tespit
  const photoCompleteCount = posRows.filter((r) => r.entFn === 0).length;
  const posClusters = groupByCluster(posRows, dsSpec.clusterByBaseDoc);
  const completeDetCount = posClusters.filter((cl) => cl.every((r) => r.entFn === 0)).length;

  const entF1Fn = (arr) => {
    let tp = 0, fp = 0, fn = 0;
    for (const r of arr) { tp += r.entTp; fp += r.entFp; fn += r.entFn; }
    return f1FromCounts(tp, fp, fn) * 100;
  };
  const strictF1Fn = (arr) => {
    let tp = 0, fp = 0, fn = 0;
    for (const r of arr) { tp += r.strictTp; fp += r.strictFp; fn += r.strictFn; }
    return f1FromCounts(tp, fp, fn) * 100;
  };

  const entF1Boot = pairedBootstrapDeltaCi(rows, fullRows, entF1Fn, dsSpec.clusterByBaseDoc);
  const strictF1Boot = pairedBootstrapDeltaCi(rows, fullRows, strictF1Fn, dsSpec.clusterByBaseDoc);

  let visualStats = null;
  if (dsSpec.hasVisual) {
    const covFn = (arr) => {
      let s = 0, g = 0;
      for (const r of arr) { s += r.meanVisualCoveragePct * r.gtCount; g += r.gtCount; }
      return g > 0 ? s / g : 0;
    };
    const overFn = (arr) => arr.reduce((s, r) => s + (r.overRedactedAreaPct || 0), 0) / Math.max(1, arr.length);
    const covBoot = pairedBootstrapDeltaCi(posRows, posFull, covFn, false);
    const overBoot = pairedBootstrapDeltaCi(rows, fullRows, overFn, false);
    const totalGt = posRows.reduce((s, r) => s + r.gtCount, 0);
    const totalFull95 = posRows.reduce((s, r) => s + r.fullyRedactedEntities, 0);
    const docVis95 = posRows.filter((r) => r.fullyRedactedEntities === r.gtCount).length;
    visualStats = {
      meanCoveragePct: covBoot.value,
      coverageCi95: covBoot.ci95,
      deltaCoverageVsFull: covBoot.deltaVsFull,
      deltaCoverageCi95: covBoot.deltaCi95,
      fullyRedactedEntities: totalFull95,
      fullyRedactedRatePct: Number(((totalFull95 / Math.max(1, totalGt)) * 100).toFixed(2)),
      docCompleteVis95Count: docVis95,
      docCompleteVis95Total: posRows.length,
      docCompleteVis95RatePct: Number(((docVis95 / Math.max(1, posRows.length)) * 100).toFixed(2)),
      meanOverRedactedAreaPct: Number(overBoot.value.toFixed(4)),
    };
  }

  const catSummary = {};
  for (const [cat, c] of Object.entries(byCategory)) {
    if (c.gt === 0 && c.fp === 0) continue;
    const prf = calcPrf(c.tp, c.fp, c.fn);
    catSummary[cat] = {
      ...prf,
      ...(dsSpec.hasVisual && c.gt > 0
        ? {
            meanVisualCoveragePct: Number(((c.covSum / c.gt) * 100).toFixed(2)),
            fullyRedactedRatePct: Number(((c.full95 / c.gt) * 100).toFixed(2)),
          }
        : {}),
    };
  }

  return {
    entityLevel: calcPrf(entTp, entFp, entFn),
    entityF1Boot: entF1Boot,
    strictLevel: calcPrf(strTp, strFp, strFn),
    strictF1Boot: strictF1Boot,
    docCompleteDetection: {
      passed: photoCompleteCount,
      total: posRows.length,
      ratePct: Number(((photoCompleteCount / Math.max(1, posRows.length)) * 100).toFixed(2)),
      clusterPassed: completeDetCount,
      clusterTotal: posClusters.length,
      clusterRatePct: Number(((completeDetCount / Math.max(1, posClusters.length)) * 100).toFixed(2)),
      clusteredByBaseDoc: dsSpec.clusterByBaseDoc,
    },
    negativeControl: {
      docs: negRows.length,
      docsWithFp: negRows.filter((r) => r.detectedCount > 0).length,
      totalFp: negRows.reduce((s, r) => s + r.detectedCount, 0),
    },
    visual: visualStats,
    meanLatencyMs,
    byCategory: catSummary,
  };
}

async function main() {
  ensureDir(OUT_DIR);
  const allPerDocCsvRows = [];
  const summaryCsvRows = [];
  const datasetReports = {};
  let totalParityMismatches = 0;

  for (const dsSpec of DATASETS) {
    const cachePath = path.join(CACHE_DIR, `${dsSpec.key}.json`);
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const docs = cached.documents;

    // İki OCR normalizasyon yolunu (token korumali vs korumasiz) bir kez hazirla
    const ocrCacheByProtection = { protected: [], unprotected: [] };
    for (const doc of docs) {
      const pNorm = normalizeOcrWithTokenProtectionFlag(doc.rawOcrData, doc.ocrW, doc.ocrH, { useTokenProtection: true });
      const uNorm = normalizeOcrWithTokenProtectionFlag(doc.rawOcrData, doc.ocrW, doc.ocrH, { useTokenProtection: false });
      ocrCacheByProtection.protected.push({
        pages: [{ pageNumber: 1, width: doc.ocrW, height: doc.ocrH, text: pNorm.text, words: pNorm.words, lines: pNorm.lines }],
      });
      ocrCacheByProtection.unprotected.push({
        pages: [{ pageNumber: 1, width: doc.ocrW, height: doc.ocrH, text: uNorm.text, words: uNorm.words, lines: uNorm.lines }],
      });
    }

    const variantRuns = {};
    for (const variant of PII_ABLATION_VARIANTS) {
      const run = evaluateVariantOnDataset(dsSpec, docs, variant, ocrCacheByProtection);
      variantRuns[variant.id] = run;
      totalParityMismatches += run.parityMismatches;
      for (const row of run.perDocRows) allPerDocCsvRows.push(row);
    }

    const fullRows = variantRuns.A5_full_v2_2.perDocRows;
    const summaries = {};
    for (const variant of PII_ABLATION_VARIANTS) {
      const run = variantRuns[variant.id];
      const sum = summarizeVariant(dsSpec, run.perDocRows, fullRows, run.byCategory, run.meanLatencyMs);
      summaries[variant.id] = { label: variant.label, group: variant.group, ...sum };

      summaryCsvRows.push({
        dataset: dsSpec.key,
        variantId: variant.id,
        group: variant.group,
        label: variant.label,
        gt: sum.entityLevel.gt,
        tp: sum.entityLevel.tp,
        fp: sum.entityLevel.fp,
        fn: sum.entityLevel.fn,
        precisionPct: sum.entityLevel.precisionPct,
        recallPct: sum.entityLevel.recallPct,
        entityF1Pct: sum.entityLevel.f1Pct,
        entityF1CiLow: sum.entityF1Boot.ci95[0],
        entityF1CiHigh: sum.entityF1Boot.ci95[1],
        deltaF1VsFull: sum.entityF1Boot.deltaVsFull,
        strictF1Pct: sum.strictLevel.f1Pct,
        meanVisualCoveragePct: sum.visual ? sum.visual.meanCoveragePct : '',
        deltaCovVsFull: sum.visual ? sum.visual.deltaCoverageVsFull : '',
        docCompleteDetRatePct: sum.docCompleteDetection.ratePct,
        docCompleteVis95RatePct: sum.visual ? sum.visual.docCompleteVis95RatePct : '',
        overRedactedAreaPct: sum.visual ? sum.visual.meanOverRedactedAreaPct : '',
        negControlFp: sum.negativeControl.totalFp,
        meanLatencyMs: sum.meanLatencyMs,
      });
    }

    datasetReports[dsSpec.key] = {
      label: dsSpec.label,
      totalDocs: docs.length,
      hasVisual: dsSpec.hasVisual,
      clusterByBaseDoc: dsSpec.clusterByBaseDoc,
      variants: summaries,
    };

    const a0 = summaries.A0_regex_only;
    const a5 = summaries.A5_full_v2_2;
    console.log(
      `[${dsSpec.key}] ParityMismatches=${variantRuns.A5_full_v2_2.parityMismatches} | ` +
        `A0 F1=${a0.entityLevel.f1Pct}% (FP=${a0.entityLevel.fp}) -> A5 F1=${a5.entityLevel.f1Pct}% (FP=${a5.entityLevel.fp})` +
        (a5.visual ? ` | Cov ${a0.visual.meanCoveragePct}% -> ${a5.visual.meanCoveragePct}%` : '')
    );
  }

  if (totalParityMismatches !== 0) {
    throw new Error(`A5_full_v2_2 ile src/engines/piiDetector.js arasinda ${totalParityMismatches} parite farki tespit edildi!`);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    frozenEngineCommit: 'c203c24',
    parityMismatchesVsFrozenSrc: totalParityMismatches,
    bootstrapIterations: BOOTSTRAP_B,
    bootstrapSeed: SEED,
    variants: PII_ABLATION_VARIANTS,
    datasets: datasetReports,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'pii_ablation_results.json'), JSON.stringify(report, null, 2), 'utf8');
  writeCsv(
    path.join(OUT_DIR, 'pii_ablation_per_document.csv'),
    [
      'dataset', 'variantId', 'id', 'baseDocId', 'docType', 'stratum',
      'gtCount', 'detectedCount', 'entTp', 'entFp', 'entFn', 'strictTp', 'strictFp', 'strictFn',
      'meanVisualCoveragePct', 'fullyRedactedEntities', 'overRedactedAreaPct', 'latencyMs',
    ],
    allPerDocCsvRows
  );
  writeCsv(
    path.join(OUT_DIR, 'pii_ablation_summary.csv'),
    [
      'dataset', 'variantId', 'group', 'label', 'gt', 'tp', 'fp', 'fn',
      'precisionPct', 'recallPct', 'entityF1Pct', 'entityF1CiLow', 'entityF1CiHigh', 'deltaF1VsFull',
      'strictF1Pct', 'meanVisualCoveragePct', 'deltaCovVsFull', 'docCompleteDetRatePct',
      'docCompleteVis95RatePct', 'overRedactedAreaPct', 'negControlFp', 'meanLatencyMs',
    ],
    summaryCsvRows
  );

  // Markdown özet raporu (her veri kümesi ayrı tablo!)
  const md = [];
  md.push('# WasmDoc v2.2 (`c203c24`) — 12 Varyantlı PII Bileşen Ablasyon Çalışması');
  md.push('');
  md.push(`- **Dondurulmuş Motor:** \`src/engines/piiDetector.js\` + \`src/engines/ocrEngine.js\` @ \`c203c24\` (**Parite farkı: \`0/350\` belge**)`);
  md.push(`- **İstatistiksel Yöntem:** Belge-kümeli eşleştirilmiş bootstrap (\`B = ${BOOTSTRAP_B}\`, \`seed = ${SEED}\`; iPhone 13 kümesinde 11 temel belge üzerinden kümeleme). Veri dağılımları farklı olduğundan her veri seti ayrı raporlanır.`);
  md.push(`- **Ham Veri:** \`pii_ablation_per_document.csv\` (\`${allPerDocCsvRows.length}\` satır), \`pii_ablation_summary.csv\`, \`pii_ablation_results.json\`.`);
  md.push('');

  for (const dsSpec of DATASETS) {
    const rep = datasetReports[dsSpec.key];
    md.push(`## ${rep.label}`);
    md.push('');
    if (dsSpec.hasVisual) {
      md.push('| Varyant | Grup | TP / FP / FN | Prec (%) | Rec (%) | Esnek F1 (%95 GA) | ΔF1 vs A5 (%95 GA) | Katı F1 (%) | Görsel Kapsam (%95 GA) | ΔKapsam vs A5 | Belge Tam Tespit | Belge Görsel ≥%95 | Gereksiz Alan (%) | Neg. FP | Süre (ms) |');
      md.push('|---|---|---:|---:|---:|---|---|---:|---|---|---:|---:|---:|---:|---:|');
    } else {
      md.push('| Varyant | Grup | TP / FP / FN | Prec (%) | Rec (%) | Esnek F1 (%95 GA) | ΔF1 vs A5 (%95 GA) | Katı F1 (%) | Belge Tam Tespit | Neg. FP | Süre (ms) |');
      md.push('|---|---|---:|---:|---:|---|---|---:|---:|---:|---:|');
    }

    for (const v of PII_ABLATION_VARIANTS) {
      const s = rep.variants[v.id];
      const f1Str = `**${s.entityLevel.f1Pct}** [${s.entityF1Boot.ci95[0]}, ${s.entityF1Boot.ci95[1]}]`;
      const dF1 = v.id === 'A5_full_v2_2' ? 'Ref.' : `${s.entityF1Boot.deltaVsFull > 0 ? '+' : ''}${s.entityF1Boot.deltaVsFull} [${s.entityF1Boot.deltaCi95[0]}, ${s.entityF1Boot.deltaCi95[1]}]`;
      const docDet = dsSpec.clusterByBaseDoc
        ? `${s.docCompleteDetection.passed}/${s.docCompleteDetection.total} (%${s.docCompleteDetection.ratePct}) [${s.docCompleteDetection.clusterPassed}/${s.docCompleteDetection.clusterTotal} temel]`
        : `${s.docCompleteDetection.passed}/${s.docCompleteDetection.total} (%${s.docCompleteDetection.ratePct})`;
      const negStr = s.negativeControl.docs > 0 ? `${s.negativeControl.totalFp} (${s.negativeControl.docsWithFp}/${s.negativeControl.docs})` : '—';
      if (dsSpec.hasVisual) {
        const covStr = `**${s.visual.meanCoveragePct}** [${s.visual.coverageCi95[0]}, ${s.visual.coverageCi95[1]}]`;
        const dCov = v.id === 'A5_full_v2_2' ? 'Ref.' : `${s.visual.deltaCoverageVsFull > 0 ? '+' : ''}${s.visual.deltaCoverageVsFull} [${s.visual.deltaCoverageCi95[0]}, ${s.visual.deltaCoverageCi95[1]}]`;
        const docVis = `${s.visual.docCompleteVis95Count}/${s.visual.docCompleteVis95Total} (%${s.visual.docCompleteVis95RatePct})`;
        md.push(
          `| ${v.label} | ${v.group} | ${s.entityLevel.tp}/${s.entityLevel.fp}/${s.entityLevel.fn} | ${s.entityLevel.precisionPct} | ${s.entityLevel.recallPct} | ${f1Str} | ${dF1} | ${s.strictLevel.f1Pct} | ${covStr} | ${dCov} | ${docDet} | ${docVis} | ${s.visual.meanOverRedactedAreaPct} | ${negStr} | ${s.meanLatencyMs} |`
        );
      } else {
        md.push(
          `| ${v.label} | ${v.group} | ${s.entityLevel.tp}/${s.entityLevel.fp}/${s.entityLevel.fn} | ${s.entityLevel.precisionPct} | ${s.entityLevel.recallPct} | ${f1Str} | ${dF1} | ${s.strictLevel.f1Pct} | ${docDet} | ${negStr} | ${s.meanLatencyMs} |`
        );
      }
    }
    md.push('');
  }

  fs.writeFileSync(path.join(OUT_DIR, 'summary.md'), `${md.join('\n')}\n`, 'utf8');
  console.log(`\nPII 12-variant ablation complete (0 parity mismatches) -> ${OUT_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
