import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, getGitCommitHash } from '../../step1/common.mjs';

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/ablation');
const BOOTSTRAP_B = 5000;
const SEED = 20261217;

function parseCsv(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  const lines = raw.split(/\r?\n/);
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const vals = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = vals[i] ?? '';
    });
    return obj;
  });
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQ = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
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
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function meanVal(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}

function medianVal(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function logFact(n) {
  let s = 0;
  for (let i = 2; i <= n; i += 1) s += Math.log(i);
  return s;
}

function exactMcNemarTwoSided(binA, binB) {
  let n00 = 0, n01 = 0, n10 = 0, n11 = 0;
  for (let i = 0; i < binA.length; i += 1) {
    const a = binA[i] ? 1 : 0;
    const b = binB[i] ? 1 : 0;
    if (a === 0 && b === 0) n00 += 1;
    else if (a === 0 && b === 1) n01 += 1; // A=0 -> B=1 (iyilesen / kazanc)
    else if (a === 1 && b === 0) n10 += 1; // A=1 -> B=0 (kotulesen / kayip)
    else n11 += 1;
  }
  const discordant = n01 + n10;
  let p = 1.0;
  if (discordant > 0) {
    const k = Math.min(n01, n10);
    const lfN = logFact(discordant);
    const lnHalfN = discordant * Math.log(0.5);
    let tail = 0;
    for (let j = 0; j <= k; j += 1) {
      tail += Math.exp(lfN - logFact(j) - logFact(discordant - j) + lnHalfN);
    }
    p = Math.min(1.0, 2 * tail);
  }
  const rateA = (binA.reduce((s, v) => s + (v ? 1 : 0), 0) / Math.max(1, binA.length)) * 100;
  const rateB = (binB.reduce((s, v) => s + (v ? 1 : 0), 0) / Math.max(1, binB.length)) * 100;
  return {
    n: binA.length,
    rateAPct: Number(rateA.toFixed(2)),
    rateBPct: Number(rateB.toFixed(2)),
    deltaPctPt: Number((rateB - rateA).toFixed(2)),
    n11,
    n00,
    improvedAtoB: n01,
    worsenedAtoB: n10,
    discordant,
    pExact: Number(p.toExponential(3)),
    pExactNum: p,
  };
}

function applyHolmCorrection(items, pKey = 'pRawNum', outKey = 'pHolm') {
  const indexed = items.map((item, idx) => ({ idx, p: item[pKey] ?? 1.0 }));
  indexed.sort((a, b) => a.p - b.p);
  const m = indexed.length;
  let runningMax = 0;
  const adjusted = new Array(m);
  for (let i = 0; i < m; i += 1) {
    const val = Math.min(1.0, (m - i) * indexed[i].p);
    runningMax = Math.max(runningMax, val);
    adjusted[indexed[i].idx] = runningMax;
  }
  items.forEach((item, idx) => {
    item[`${outKey}Num`] = adjusted[idx];
    item[outKey] = adjusted[idx] < 1e-3 ? adjusted[idx].toExponential(2) : Number(adjusted[idx].toFixed(4));
  });
}

function pairedClusterBootstrap(rowsA, rowsB, valueFn, clusterKey, digits = 4) {
  // Kume bazli eslestirme (rowlarin ayni doc id sirasinda oldugunu garanti et)
  const mapA = new Map(rowsA.map((r) => [r.id, r]));
  const mapB = new Map(rowsB.map((r) => [r.id, r]));
  const ids = rowsA.map((r) => r.id).filter((id) => mapB.has(id));

  const clusters = new Map();
  for (const id of ids) {
    const rA = mapA.get(id);
    const rB = mapB.get(id);
    const ck = clusterKey ? rA[clusterKey] : id;
    if (!clusters.has(ck)) clusters.set(ck, []);
    clusters.get(ck).push([valueFn(rA), valueFn(rB)]);
  }
  const clusterList = Array.from(clusters.values());
  const k = clusterList.length;

  const allA = clusterList.flatMap((cl) => cl.map((p) => p[0]));
  const allB = clusterList.flatMap((cl) => cl.map((p) => p[1]));
  const obsMeanA = meanVal(allA);
  const obsMeanB = meanVal(allB);
  const obsMedA = medianVal(allA);
  const obsMedB = medianVal(allB);
  const obsDeltaMean = obsMeanB - obsMeanA;
  const obsDeltaMed = obsMedB - obsMedA;

  const rng = createRng(SEED);
  const dMeans = new Float64Array(BOOTSTRAP_B);
  const dMeds = new Float64Array(BOOTSTRAP_B);
  let leZero = 0;
  let geZero = 0;

  for (let b = 0; b < BOOTSTRAP_B; b += 1) {
    const sA = [];
    const sB = [];
    for (let i = 0; i < k; i += 1) {
      const cl = clusterList[Math.floor(rng() * k)];
      for (let j = 0; j < cl.length; j += 1) {
        sA.push(cl[j][0]);
        sB.push(cl[j][1]);
      }
    }
    const dm = meanVal(sB) - meanVal(sA);
    dMeans[b] = dm;
    dMeds[b] = medianVal(sB) - medianVal(sA);
    if (dm <= 0) leZero += 1;
    if (dm >= 0) geZero += 1;
  }

  dMeans.sort();
  dMeds.sort();
  const pBoot = Math.min(1.0, (2 * Math.min(leZero, geZero) + 1) / (BOOTSTRAP_B + 1));

  return {
    nItems: ids.length,
    nClusters: k,
    meanA: Number(obsMeanA.toFixed(digits)),
    meanB: Number(obsMeanB.toFixed(digits)),
    deltaMean: Number(obsDeltaMean.toFixed(digits)),
    deltaMeanCi95: [
      Number(quantileSorted(dMeans, 0.025).toFixed(digits)),
      Number(quantileSorted(dMeans, 0.975).toFixed(digits)),
    ],
    medianA: Number(obsMedA.toFixed(digits)),
    medianB: Number(obsMedB.toFixed(digits)),
    deltaMedian: Number(obsDeltaMed.toFixed(digits)),
    deltaMedianCi95: [
      Number(quantileSorted(dMeds, 0.025).toFixed(digits)),
      Number(quantileSorted(dMeds, 0.975).toFixed(digits)),
    ],
    pRawNum: pBoot,
    pRaw: pBoot < 1e-3 ? pBoot.toExponential(2) : Number(pBoot.toFixed(4)),
  };
}

function main() {
  const cornerRows = parseCsv(path.join(OUT_DIR, 'corner_ablation_per_document.csv'));
  const ocrRows = parseCsv(path.join(OUT_DIR, 'ocr_ablation_per_document.csv'));

  const getCorner = (dataset, variantId) =>
    cornerRows.filter((r) => r.dataset === dataset && r.variant_id === variantId);
  const getOcr = (dataset, variantId) =>
    ocrRows.filter((r) => r.dataset === dataset && r.variant_id === variantId);

  // === 1. GEOMETRİ KARŞILAŞTIRMALARI ===
  const cornerPairs = [
    { label: 'Vanilla OpenCV → Tam v2', a: 'vanilla_opencv', b: 'full_v2' },
    { label: 'WasmDoc v1 → Tam v2', a: 'v1_base', b: 'full_v2' },
    { label: 'v2 − Kromatiklik → Tam v2', a: 'v2_no_chromaticity', b: 'full_v2' },
    { label: 'v2 − ConvexHull → Tam v2', a: 'v2_no_convex_hull', b: 'full_v2' },
    { label: 'v2 − Alan/Merkez Önseli → Tam v2', a: 'v2_no_area_center_prior', b: 'full_v2' },
    { label: 'v2 − Düz Tarama Koruması → Tam v2', a: 'v2_no_flat_scan_guard', b: 'full_v2' },
    { label: 'v2 (Yalnız v1 Düz Tarama) → Tam v2', a: 'v2_flat_scan_v1_only', b: 'full_v2' },
  ];

  const cornerBootResults = {};
  const cornerMcNemarResults = {};

  for (const dsSpec of [
    { key: 'docscanner48', label: 'DocScanner-48', clusterModes: [{ name: 'doc', col: null }] },
    {
      key: 'midv500_60',
      label: 'MIDV-500-60',
      clusterModes: [
        { name: 'frame_60', col: null },
        { name: 'video_seq_11', col: 'cluster_id' },
      ],
    },
    { key: 'funsd50', label: 'FUNSD-50', clusterModes: [{ name: 'doc', col: null }] },
  ]) {
    cornerBootResults[dsSpec.key] = {};
    for (const cm of dsSpec.clusterModes) {
      const list = cornerPairs.map((pair) => {
        const rA = getCorner(dsSpec.key, pair.a);
        const rB = getCorner(dsSpec.key, pair.b);
        return {
          comparison: pair.label,
          from: pair.a,
          to: pair.b,
          ...pairedClusterBootstrap(rA, rB, (r) => Number(r.iou), cm.col, 4),
        };
      });
      applyHolmCorrection(list, 'pRawNum', 'pHolm');
      cornerBootResults[dsSpec.key][cm.name] = list;
    }

    // McNemar ikili sonlanimlar
    const binaryEndpoints =
      dsSpec.key === 'funsd50'
        ? [
            { col: 'flat_detected', label: 'Düz Tarama Tespiti' },
            { col: 'over_cropped_lt85', label: 'Hatalı Kırpma (IoU < 0.85)' },
          ]
        : [
            { col: 'pass80', label: 'Pass@80 (IoU ≥ 0.80)' },
            { col: 'pass85', label: 'Pass@85 (IoU ≥ 0.85)' },
            { col: 'pass90', label: 'Pass@90 (IoU ≥ 0.90)' },
          ];

    cornerMcNemarResults[dsSpec.key] = {};
    for (const ep of binaryEndpoints) {
      const list = cornerPairs.map((pair) => {
        const rA = getCorner(dsSpec.key, pair.a);
        const rB = getCorner(dsSpec.key, pair.b);
        const mapB = new Map(rB.map((r) => [r.id, r]));
        const binA = [];
        const binB = [];
        for (const a of rA) {
          const b = mapB.get(a.id);
          if (!b) continue;
          binA.push(Number(a[ep.col]));
          binB.push(Number(b[ep.col]));
        }
        return {
          comparison: pair.label,
          from: pair.a,
          to: pair.b,
          ...exactMcNemarTwoSided(binA, binB),
        };
      });
      applyHolmCorrection(list, 'pExactNum', 'pHolm');
      cornerMcNemarResults[dsSpec.key][ep.col] = { label: ep.label, results: list };
    }
  }

  // === 2. OCR FİLTRESİ KARŞILAŞTIRMALARI ===
  const ocrPairs = [
    { label: 'Ham OCR (Filtresiz) → Tam v2', a: 'no_filter', b: 'full_v2' },
    { label: 'Ham OCR (Filtresiz) → Tam v2.2 (+Token Kor.)', a: 'no_filter', b: 'full_v2_2' },
    { label: 'Tam v2 → Tam v2.2 (Token Koruması Regresyon)', a: 'full_v2', b: 'full_v2_2' },
    { label: 'v2 − Sembol Filtresi → Tam v2', a: 'v2_no_symbol_filter', b: 'full_v2' },
    { label: 'v2 − İnce Çizgi BBox → Tam v2', a: 'v2_no_line_bbox_filter', b: 'full_v2' },
    { label: 'v2 − Kısa Benek → Tam v2', a: 'v2_no_short_speckle_filter', b: 'full_v2' },
    { label: 'v2 − Düşük Güven → Tam v2', a: 'v2_no_low_conf_filter', b: 'full_v2' },
    { label: 'v2 − Gürültü Satırı → Tam v2', a: 'v2_no_noise_line_filter', b: 'full_v2' },
  ];

  const ocrBootResults = {};
  for (const dsSpec of [
    { key: 'funsd50', label: 'FUNSD-50', clusterCol: null, metrics: ['cer_pct', 'wer_pct', 'bow_f1_pct'] },
    { key: 'sroie30', label: 'SROIE-30', clusterCol: null, metrics: ['cer_pct', 'wer_pct', 'bow_f1_pct', 'entity_recall_pct'] },
    { key: 'iphone13_22', label: 'iPhone 13-22 (11 Temel Belge Kümeli)', clusterCol: 'base_doc_id', metrics: ['cer_pct', 'wer_pct', 'bow_f1_pct'] },
  ]) {
    ocrBootResults[dsSpec.key] = {};
    for (const metric of dsSpec.metrics) {
      const list = ocrPairs.map((pair) => {
        const rA = getOcr(dsSpec.key, pair.a);
        const rB = getOcr(dsSpec.key, pair.b);
        return {
          comparison: pair.label,
          from: pair.a,
          to: pair.b,
          ...pairedClusterBootstrap(rA, rB, (r) => Number(r[metric]), dsSpec.clusterCol, 2),
        };
      });
      applyHolmCorrection(list, 'pRawNum', 'pHolm');
      ocrBootResults[dsSpec.key][metric] = list;
    }
  }

  const bootstrapJson = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    bootstrapIterations: BOOTSTRAP_B,
    bootstrapSeed: SEED,
    midvClusteringNote:
      'MIDV-500 alt kümesinde ham video_id etiketi bulunmadığından, ardışık kare RGB histogram kosinüs benzerliği >= 0.90 (medyan 0.992) ile K=11 ardışık video kümesi yeniden oluşturulmuş ve hem kare (N=60) hem küme (K=11) tabanlı bootstrap %95 GA birlikte raporlanmıştır.',
    cornerGeometry: cornerBootResults,
    ocrNoiseFilter: ocrBootResults,
  };

  const mcnemarJson = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    test: 'Exact two-sided McNemar with Holm-Bonferroni step-down correction',
    cornerGeometry: cornerMcNemarResults,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'paired_bootstrap_results.json'), JSON.stringify(bootstrapJson, null, 2), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'mcnemar_results.json'), JSON.stringify(mcnemarJson, null, 2), 'utf8');

  // Markdown istatistik raporu
  const md = [];
  md.push('# WP6: Geometri ve OCR Ablasyonu — Eşleştirilmiş Bootstrap, Kesin McNemar ve Holm İstatistik Raporu');
  md.push('');
  md.push(`- **Bootstrap:** Eşleştirilmiş küme bootstrap (\`B = ${BOOTSTRAP_B}\`, \`seed = ${SEED}\`). Çoklu karşılaştırmalarda **Holm–Bonferroni** düzeltmesi uygulanmıştır.`);
  md.push(`- **Kümeleme:** iPhone 13 (22 foto → \`11\` temel belge); MIDV-500 (60 kare → hem \`N = 60\` kare hem ardışık RGB benzerliği ≥ 0,90 ile yeniden kurulan \`K = 11\` video sekans kümesi).`);
  md.push(`- **Kaynak Ham CSV'ler:** \`corner_ablation_per_document.csv\` (\`${cornerRows.length}\` satır), \`ocr_ablation_per_document.csv\` (\`${ocrRows.length}\` satır).`);
  md.push('');

  md.push('## 1. Belge Geometrisi (IoU — Eşleştirilmiş Bootstrap %95 GA)');
  md.push('');
  for (const [dsKey, title, mode] of [
    ['docscanner48', 'DocScanner-48 (N = 48)', 'doc'],
    ['midv500_60', 'MIDV-500-60 — Kare Düzeyi (N = 60)', 'frame_60'],
    ['midv500_60', 'MIDV-500-60 — Video Sekans Kümeli (K = 11 Küme)', 'video_seq_11'],
    ['funsd50', 'FUNSD-50 Düz Tarama (N = 50)', 'doc'],
  ]) {
    md.push(`### ${title}`);
    md.push('');
    md.push('| Karşılaştırma (A → B) | Ort. A | Ort. B | ΔOrt. (%95 GA) | Med. A → B | ΔMed. (%95 GA) | p_boot | p_Holm |');
    md.push('|---|---:|---:|---|---:|---|---:|---:|');
    for (const r of cornerBootResults[dsKey][mode]) {
      md.push(
        `| ${r.comparison} | ${r.meanA} | ${r.meanB} | ${r.deltaMean >= 0 ? '+' : ''}${r.deltaMean} [${r.deltaMeanCi95[0]}, ${r.deltaMeanCi95[1]}] | ${r.medianA} → ${r.medianB} | ${r.deltaMedian >= 0 ? '+' : ''}${r.deltaMedian} [${r.deltaMedianCi95[0]}, ${r.deltaMedianCi95[1]}] | ${r.pRaw} | ${r.pHolm} |`
      );
    }
    md.push('');
  }

  md.push('## 2. Belge Geometrisi İkili Sonlanımlar (Kesin McNemar + Holm)');
  md.push('');
  for (const [dsKey, epCol, title] of [
    ['docscanner48', 'pass80', 'DocScanner-48 — Pass@80'],
    ['docscanner48', 'pass90', 'DocScanner-48 — Pass@90'],
    ['midv500_60', 'pass80', 'MIDV-500-60 — Pass@80'],
    ['midv500_60', 'pass90', 'MIDV-500-60 — Pass@90'],
    ['funsd50', 'over_cropped_lt85', 'FUNSD-50 — Hatalı Kırpma (IoU < 0.85, düşük daha iyi)'],
  ]) {
    const ep = cornerMcNemarResults[dsKey][epCol];
    md.push(`### ${title}`);
    md.push('');
    md.push('| Karşılaştırma (A → B) | Oran A (%) | Oran B (%) | Δ (puan) | İyileşen / Kötüleşen (0→1 / 1→0) | p_McNemar | p_Holm |');
    md.push('|---|---:|---:|---:|---:|---:|---:|');
    for (const r of ep.results) {
      md.push(
        `| ${r.comparison} | ${r.rateAPct} | ${r.rateBPct} | ${r.deltaPctPt >= 0 ? '+' : ''}${r.deltaPctPt} | ${r.improvedAtoB} / ${r.worsenedAtoB} | ${r.pExact} | ${r.pHolm} |`
      );
    }
    md.push('');
  }

  md.push('## 3. OCR Gürültü Filtresi ve `v2.2` Token Koruması Regresyonu (Eşleştirilmiş Bootstrap + Holm)');
  md.push('');
  for (const [dsKey, title, metrics] of [
    ['funsd50', 'FUNSD-50 (N = 50)', [['wer_pct', 'WER (%)'], ['cer_pct', 'CER (%)'], ['bow_f1_pct', 'BoW-F1 (%)']]],
    ['sroie30', 'SROIE-30 (N = 30)', [['wer_pct', 'WER (%)'], ['cer_pct', 'CER (%)'], ['bow_f1_pct', 'BoW-F1 (%)'], ['entity_recall_pct', 'Alan Yakalama (%)']]],
    ['iphone13_22', 'iPhone 13-22 (11 Temel Belge Kümeli)', [['wer_pct', 'WER (%)'], ['cer_pct', 'CER (%)'], ['bow_f1_pct', 'BoW-F1 (%)']]],
  ]) {
    md.push(`### ${title}`);
    md.push('');
    for (const [mCol, mLabel] of metrics) {
      md.push(`#### ${mLabel}`);
      md.push('');
      md.push('| Karşılaştırma (A → B) | Ort. A | Ort. B | ΔOrt. (%95 GA) | ΔMed. (%95 GA) | p_boot | p_Holm |');
      md.push('|---|---:|---:|---|---|---:|---:|');
      for (const r of ocrBootResults[dsKey][mCol]) {
        md.push(
          `| ${r.comparison} | ${r.meanA} | ${r.meanB} | ${r.deltaMean >= 0 ? '+' : ''}${r.deltaMean} [${r.deltaMeanCi95[0]}, ${r.deltaMeanCi95[1]}] | ${r.deltaMedian >= 0 ? '+' : ''}${r.deltaMedian} [${r.deltaMedianCi95[0]}, ${r.deltaMedianCi95[1]}] | ${r.pRaw} | ${r.pHolm} |`
        );
      }
      md.push('');
    }
  }

  fs.writeFileSync(path.join(OUT_DIR, 'statistical_summary.md'), `${md.join('\n')}\n`, 'utf8');
  console.log(`WP6 istatistik raporu oluşturuldu -> ${OUT_DIR}/statistical_summary.md`);
}

main();
