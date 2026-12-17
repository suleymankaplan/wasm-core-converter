import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../../step1/common.mjs';

const AUDIT_ROOT = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/redaction_audit');
const BOOTSTRAP_B = 10000;
const SEED = 20261217;

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function f1FromCounts(tp, fp, fn) {
  const p = tp + fp > 0 ? tp / (tp + fp) : fn === 0 ? 1 : 0;
  const r = tp + fn > 0 ? tp / (tp + fn) : fp === 0 ? 1 : 0;
  return p + r > 0 ? (2 * p * r) / (p + r) : 0;
}

function quantileSorted(sorted, q) {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function pairedBootstrapCi(docsA, docsB, metricFn, B = BOOTSTRAP_B, seed = SEED) {
  // Aynı belgenin iki çekimini birlikte yeniden örnekle.
  const groups = new Map();
  docsA.forEach((d,i)=>{
    const key = d.postFullLeaks !== undefined ? d.id.split('_')[0] : d.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  const clusters = [...groups.values()];
  const n = clusters.length;
  const rng = createRng(seed);
  const valsA = new Float64Array(B);
  const valsB = new Float64Array(B);
  const diffs = new Float64Array(B);

  const sampleA = new Array(n);
  const sampleB = new Array(n);
  for (let b = 0; b < B; b += 1) {
    sampleA.length = sampleB.length = 0;
    for (let i = 0; i < n; i += 1) {
      const idx = Math.floor(rng() * n);
      for (const j of clusters[idx]) { sampleA.push(docsA[j]); sampleB.push(docsB[j]); }
    }
    const a = metricFn(sampleA);
    const bv = metricFn(sampleB);
    valsA[b] = a;
    valsB[b] = bv;
    diffs[b] = bv - a;
  }

  valsA.sort();
  valsB.sort();
  diffs.sort();

  const obsA = metricFn(docsA);
  const obsB = metricFn(docsB);
  const obsDiff = obsB - obsA;

  return {
    v2: Number(obsA.toFixed(2)),
    v2Ci95: [Number(quantileSorted(valsA, 0.025).toFixed(2)), Number(quantileSorted(valsA, 0.975).toFixed(2))],
    v2_1: Number(obsB.toFixed(2)),
    v2_1Ci95: [Number(quantileSorted(valsB, 0.025).toFixed(2)), Number(quantileSorted(valsB, 0.975).toFixed(2))],
    delta: Number(obsDiff.toFixed(2)),
    deltaCi95: [Number(quantileSorted(diffs, 0.025).toFixed(2)), Number(quantileSorted(diffs, 0.975).toFixed(2))],

  };
}

// Log-gamma / binom katsayisi ile kesin iki yonlu McNemar testi
function logFactorial(n) {
  let s = 0;
  for (let i = 2; i <= n; i += 1) s += Math.log(i);
  return s;
}

function exactMcNemar(flagsA, flagsB) {
  let bothPass = 0;
  let aOnly = 0; // v2 pass, v2.1 fail (n10)
  let bOnly = 0; // v2 fail, v2.1 pass (n01)
  let bothFail = 0;
  for (let i = 0; i < flagsA.length; i += 1) {
    const a = Boolean(flagsA[i]);
    const b = Boolean(flagsB[i]);
    if (a && b) bothPass += 1;
    else if (a && !b) aOnly += 1;
    else if (!a && b) bOnly += 1;
    else bothFail += 1;
  }
  const disc = aOnly + bOnly;
  let pExact = 1.0;
  if (disc > 0) {
    const k = Math.min(aOnly, bOnly);
    const lfN = logFactorial(disc);
    let tail = 0;
    for (let i = 0; i <= k; i += 1) {
      tail += Math.exp(lfN - logFactorial(i) - logFactorial(disc - i) - disc * Math.log(2));
    }
    pExact = Math.min(1.0, 2 * tail);
  }
  return {
    n: flagsA.length,
    v2Pass: bothPass + aOnly,
    v2_1Pass: bothPass + bOnly,
    bothPass,
    v2OnlyPass_n10: aOnly,
    v2_1OnlyPass_n01: bOnly,
    bothFail,
    pExact,
  };
}

function applyHolmCorrection(items) {
  const indexed = items.map((item, idx) => ({ idx, p: item.pExact }));
  indexed.sort((a, b) => a.p - b.p);
  const m = indexed.length;
  const adjusted = new Array(m);
  let runningMax = 0;
  for (let rank = 0; rank < m; rank += 1) {
    const val = Math.min(1.0, indexed[rank].p * (m - rank));
    runningMax = Math.max(runningMax, val);
    adjusted[indexed[rank].idx] = runningMax;
  }
  return adjusted;
}

function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(AUDIT_ROOT, rel), 'utf8'));
}

function alignById(arrA, arrB) {
  const mapB = new Map(arrB.map((d) => [d.id, d]));
  const outA = [];
  const outB = [];
  for (const a of arrA) {
    const b = mapB.get(a.id);
    if (b) {
      outA.push(a);
      outB.push(b);
    }
  }
  if (outA.length !== arrA.length || outA.length !== arrB.length ||
      new Set(outA.map(d=>d.id)).size !== arrA.length ||
      outA.some((a,i)=>a.gtCount !== outB[i].gtCount)) throw Error('Eşleştirilemeyen deney kayıtları');
  return [outA, outB];
}

function analyzeDataset(name, docsAAll, docsBAll, { hasVisualCoverage = false, isIphone = false } = {}) {
  const [allA, allB] = alignById(docsAAll, docsBAll);
  const posIndices = allA.map((d, i) => (d.gtCount > 0 ? i : -1)).filter((i) => i >= 0);
  const negIndices = allA.map((d, i) => (d.gtCount === 0 ? i : -1)).filter((i) => i >= 0);

  const posA = posIndices.map((i) => allA[i]);
  const posB = posIndices.map((i) => allB[i]);
  const negA = negIndices.map((i) => allA[i]);
  const negB = negIndices.map((i) => allB[i]);

  const entF1 = (arr) => {
    let tp = 0, fp = 0, fn = 0;
    for (const d of arr) { tp += d.entTp; fp += d.entFp; fn += d.entFn; }
    return f1FromCounts(tp, fp, fn) * 100;
  };
  const strictF1 = (arr) => {
    let tp = 0, fp = 0, fn = 0;
    for (const d of arr) { tp += d.strictTp; fp += d.strictFp; fn += d.strictFn; }
    return f1FromCounts(tp, fp, fn) * 100;
  };
  const leakRate = (arr) => {
    let leaks = 0, gt = 0;
    for (const d of arr) {
      gt += d.gtCount;
      leaks += isIphone
        ? (d.postFullLeaks || 0) + (d.postPartialLeaks || 0)
        : (d.externalOcrFullLeaks || 0) + (d.externalOcrPartialLeaks || 0);
    }
    return gt > 0 ? (leaks / gt) * 100 : 0;
  };
  const fullLeakRate = (arr) => {
    let leaks = 0, gt = 0;
    for (const d of arr) {
      gt += d.gtCount;
      leaks += isIphone ? (d.postFullLeaks || 0) : (d.externalOcrFullLeaks || 0);
    }
    return gt > 0 ? (leaks / gt) * 100 : 0;
  };
  const docCompleteEntRate = (arr) => {
    const ok = arr.filter((d) => d.entFn === 0).length;
    return arr.length > 0 ? (ok / arr.length) * 100 : 0;
  };
  const docZeroFullLeakRate = (arr) => {
    const ok = arr.filter((d) => (isIphone ? d.postFullLeaks : d.externalOcrFullLeaks) === 0).length;
    return arr.length > 0 ? (ok / arr.length) * 100 : 0;
  };

  const metrics = {
    entityF1: pairedBootstrapCi(allA, allB, entF1),
    strictF1: pairedBootstrapCi(allA, allB, strictF1),
    externalOcrAnyLeakRate: pairedBootstrapCi(posA, posB, leakRate),
    externalOcrFullLeakRate: pairedBootstrapCi(posA, posB, fullLeakRate),
    docCompleteDetectionRate: pairedBootstrapCi(posA, posB, docCompleteEntRate),
    docZeroExternalOcrFullLeakRate: pairedBootstrapCi(posA, posB, docZeroFullLeakRate),
  };

  const groupedFlags = (rows, pass) => {
    const groups = new Map();
    for (const d of rows) {
      const key = isIphone ? d.id.split('_')[0] : d.id;
      groups.set(key, (groups.get(key) ?? true) && pass(d));
    }
    return [...groups.values()];
  };
  const compare = pass => exactMcNemar(groupedFlags(posA,pass), groupedFlags(posB,pass));
  const noSignal = d => isIphone ? d.postFullLeaks + d.postPartialLeaks === 0
                                 : d.externalOcrFullLeaks + d.externalOcrPartialLeaks === 0;
  const visual = d => d.fullyRedactedEntities === d.gtCount;
  const combined = d => visual(d) && noSignal(d);
  const rate = pass => rows => 100 * rows.filter(pass).length / rows.length;
  const mcnemar = {
    docCompleteDetectionEntity: compare(d => d.entFn === 0),
    docZeroExternalOcrFullLeak: compare(d => (isIphone ? d.postFullLeaks : d.externalOcrFullLeaks) === 0),
    docZeroAny: compare(noSignal),
  };
  metrics.noSignalRate = pairedBootstrapCi(posA,posB,rate(noSignal));
  if (hasVisualCoverage) {
    const meanCov = (arr) => {
      let sum = 0, gt = 0;
      for (const d of arr) {
        sum += d.meanVisualCoveragePct * d.gtCount;
        gt += d.gtCount;
      }
      return gt > 0 ? sum / gt : 0;
    };
    const fullVisRate = (arr) => {
      let ok = 0, gt = 0;
      for (const d of arr) {
        ok += d.fullyRedactedEntities;
        gt += d.gtCount;
      }
      return gt > 0 ? (ok / gt) * 100 : 0;
    };
    const docVis95Rate = (arr) => {
      const ok = arr.filter((d) => d.fullyRedactedEntities === d.gtCount).length;
      return arr.length > 0 ? (ok / arr.length) * 100 : 0;
    };
    metrics.meanVisualCoveragePct = pairedBootstrapCi(posA, posB, meanCov);
    metrics.fullyRedactedEntityRate95 = pairedBootstrapCi(posA, posB, fullVisRate);
    metrics.docCompleteVisualRedaction95Rate = pairedBootstrapCi(posA, posB, docVis95Rate);
    mcnemar.docCompleteVisualRedaction95 = compare(visual);
    mcnemar.combined = compare(combined);
    metrics.combined = pairedBootstrapCi(posA,posB,rate(combined));
    metrics.overArea = pairedBootstrapCi(allA,allB,rows=>rows.reduce((a,d)=>a+d.overRedactedAreaPct,0)/rows.length);
  }

  return {
    name,
    totalDocs: allA.length,
    positiveDocs: posA.length,
    negativeDocs: negA.length,
    negativeControlFpDocs_v2: negA.filter((d) => d.detectedCount > 0).length,
    negativeControlFpDocs_v2_1: negB.filter((d) => d.detectedCount > 0).length,
    negativeControlTotalFp_v2: negA.reduce((s, d) => s + d.detectedCount, 0),
    negativeControlTotalFp_v2_1: negB.reduce((s, d) => s + d.detectedCount, 0),
    metrics,
    mcnemar,
    signalsDespiteCoverage: hasVisualCoverage ? posB.filter(d => visual(d) && !noSignal(d)).map(d=>d.id) : [],
  };
}

function fmtCi(m) {
  const sign = m.delta > 0 ? '+' : '';
  return `${m.v2} [${m.v2Ci95[0]}, ${m.v2Ci95[1]}] → **${m.v2_1}** [${m.v2_1Ci95[0]}, ${m.v2_1Ci95[1]}] (${sign}${m.delta}, GA [${m.deltaCi95[0]}, ${m.deltaCi95[1]}])`;
}

function fmtP(p) {
  if (p < 0.0001) return '< 0.0001';
  return p.toFixed(4);
}

const v2 = loadJson('v2/independent_redaction_audit.json');
const v2_1 = loadJson('v2_1/independent_redaction_audit.json');
const hoV2 = loadJson('holdout_v2/independent_redaction_audit.json');
const hoV2_1 = loadJson('holdout_v2_1/independent_redaction_audit.json');

const datasets = [
  analyzeDataset('WasmDoc-Synth-KVKK-Holdout (Bağımsız Görülmemiş)', hoV2.suites.synth.perDocument, hoV2_1.suites.synth.perDocument, { hasVisualCoverage: true }),
  analyzeDataset('WasmDoc-Synth-KVKK-160 (Geliştirme/Eski)', v2.suites.synth.perDocument, v2_1.suites.synth.perDocument, { hasVisualCoverage: true }),
  analyzeDataset('Gerçek iPhone 13 (22 Fotoğraf)', v2.suites.iphone.perPhoto, v2_1.suites.iphone.perPhoto, { hasVisualCoverage: false, isIphone: true }),
  analyzeDataset('Türkçe PDF Korpusu (16 PDF)', v2.suites.pdf.perDocument, v2_1.suites.pdf.perDocument, { hasVisualCoverage: false }),
];

// Her sonlanım ayrı bir aile. Görsel sonlanımlar yalnız iki sentetik kümede ölçüldü.
for (const key of Object.keys(datasets[0].mcnemar)) {
  const family = datasets.map(d => d.mcnemar[key]).filter(Boolean);
  const adjusted = applyHolmCorrection(family);
  family.forEach((test,i)=>{ test.pHolm = adjusted[i]; test.familySize = family.length; });
}

const outJson = {
  generatedAt: new Date().toISOString(),
  v2FrozenSrcCommit: '56dfac3',
  v2_1FrozenSrcCommit: '9d7e2bd',
  bootstrapIterations: BOOTSTRAP_B,
  bootstrapSeed: SEED,
  datasets,
};

fs.writeFileSync(
  path.join(AUDIT_ROOT, 'v2_vs_v2_1_comparison.json'),
  JSON.stringify(outJson, null, 2),
  'utf8'
);

const md = [
  '# WasmDoc v2 ve v2.1 | Bağımsız karartma denetimi',
  '',
  'Motorlar `56dfac3` ve `9d7e2bd`. Her hücrede önce v2, sonra v2.1 yer alır. Yüzdeler ve farklar yuvarlanmadan önce hesaplandı.',
  '',
  '## Doğruluk ve görsel kapsam',
  '',
  'Parantez içindeki fark yüzde puanıdır. Köşeli ayraçlar %95 eşleştirilmiş bootstrap aralığını gösterir. 10.000 tekrar, tohum 20261217. Aynı iPhone belgesinin iki çekimi birlikte örneklendi. F1 değerleri havuzlanmış sayımlardan, kapsam ise öğe başına ortalama olarak hesaplandı.',
  '',
  '| Küme | Esnek F1 | Katı F1 | Görsel kapsam | Gereksiz alan (%) | Negatif kontrol FP |',
  '|---|---|---|---|---|---|',
];
for (const d of datasets) {
  const m=d.metrics;
  md.push(`| ${d.name} | ${fmtCi(m.entityF1)} | ${fmtCi(m.strictF1)} | ${m.meanVisualCoveragePct ? fmtCi(m.meanVisualCoveragePct) : '—'} | ${m.overArea ? fmtCi(m.overArea) : '—'} | ${d.negativeDocs ? d.negativeControlTotalFp_v2+' → '+d.negativeControlTotalFp_v2_1+' ('+d.negativeDocs+' belge)' : '—'} |`);
}
md.push('', '## Eşleştirilmiş belge sonuçları', '',
  'Her ölçüt ayrı bir Holm ailesidir. İki yönlü kesin McNemar testi aynı ölçütü iki sürümde karşılaştırır. iPhone için bir temel belgenin iki çekimi de ölçütü sağlamalıdır. Negatif kontroller bu tabloda dışarıda tutuldu.',
  '', '| Ölçüt | Küme | v2 | v2.1 | Yalnız v2 / yalnız v2.1 | p | Holm p | Aile boyutu |','|---|---|---|---|---|---|---|---|');
const labels={docCompleteDetectionEntity:'Eksiksiz esnek tespit',docCompleteVisualRedaction95:'Her öğede ≥%95 kapsam',docZeroExternalOcrFullLeak:'Tam OCR eşleşmesi yok',docZeroAny:'Tam veya kısmi OCR eşleşmesi yok',combined:'≥%95 kapsam ve OCR bulgusu yok'};
for (const [key,label] of Object.entries(labels)) for (const d of datasets) {
  const t=d.mcnemar[key];
  if(!t) continue;
  md.push(`| ${label} | ${d.name} | ${t.v2Pass}/${t.n} | ${t.v2_1Pass}/${t.n} | ${t.v2OnlyPass_n10} / ${t.v2_1OnlyPass_n01} | ${fmtP(t.pExact)} | ${fmtP(t.pHolm)} | ${t.familySize} |`);
}
md.push('', '## Yorum ve sınırlar','',
  'Katı eşleşme temiz referans metniyle uyumu ölçer. Daha geniş kutular ve OCR bozulmaları katı eşleşmeyi azaltabilir. Bu iki etkinin ayrı payları ölçülmedi. Gereksiz alan, referans kutularının altı piksel dışına taşan karartmanın toplam sayfa alanına oranıdır. Negatif kontrollerdeki sonuçlar tüm belgeler için yanlış pozitif garantisi vermez.',
  '', 'Görsel eşik karakterlerin tamamının gizlendiğini garanti etmez. Harici Tesseract bir eşleşmeyi kaçırabilir veya yanlış işaretleyebilir. Birleşik ölçüt her iki koşulu birlikte gerektirir. İnsan incelemesi önerilir.',
  '', 'v2.1’de her öğesi eşiği geçen ancak harici OCR bulgusu olan belgeler', '');
for(const d of datasets) if(d.signalsDespiteCoverage.length) md.push('- '+d.signalsDespiteCoverage.join(', '));
md.push('', 'Holdout, v2.1 dondurulduktan sonra oluşturulan sentetik bir kümedir. Sonraki sürümler için regresyon kümesi olarak kullanılmalıdır. Aynı şablonu kullanan belgeler ilişkili olabileceğinden aralıklar yeni şablonlara koşulsuz genellenemez.');
fs.writeFileSync(path.join(AUDIT_ROOT,'V2_VS_V2_1_REPORT.md'),md.join('\n')+'\n');
