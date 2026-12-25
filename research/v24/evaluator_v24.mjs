/**
 * Independent evaluator for WasmDoc v2.4 (zero imports from src/).
 *
 * Key distinctions from v2.3:
 * - Primary metric: PersonOccCov95 (physical PERSON occurrences with >=95% solid-black coverage).
 * - Tracks neighbor non-PII collateral masking (NeighborCollateralRate25 & pixel %).
 * - Excludes unselected review suggestions (enabled === false) from TP/FP/redaction counts,
 *   tracking them separately in reviewQueueCount.
 * - Separates negative control PERSON FP rate (across ALL negative docs) from empty-form
 *   any-category FP (only docs with 0 GT occurrences).
 * - Supports Experiment C (only PERSON evaluated; non-PERSON categories not scored against C).
 * - Paired family-level bootstrap (B=5000, seed=20262401).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '../..');
const PIXEL_VERIFY_PY = path.join(__dirname, 'pixel_verify_v24.py');
const VENV_PY = path.join(REPO_ROOT, '.venv/bin/python');

export const ALL_CATEGORIES = [
  'TCKN', 'IBAN', 'CREDIT_CARD', 'PHONE', 'EMAIL', 'VKN', 'PERSON', 'ADDRESS', 'BIRTH_DATE',
];
export const NON_PERSON_CATEGORIES = ALL_CATEGORIES.filter((c) => c !== 'PERSON');

export function normalizeValue(value, category = '') {
  const s = String(value || '').normalize('NFC').trim();
  if (!s) return '';
  if (category === 'TCKN' || category === 'VKN' || category === 'CREDIT_CARD') return s.replace(/\D/g, '');
  if (category === 'PHONE') {
    const d = s.replace(/\D/g, '');
    return d.length >= 10 ? d.slice(-10) : d;
  }
  if (category === 'IBAN') return s.replace(/[\s-]+/g, '').toUpperCase();
  return s.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
}

function boxesUnionArea(boxes) {
  if (!boxes || boxes.length === 0) return 0;
  const xs = Array.from(new Set(boxes.flatMap((b) => [b.x0, b.x1]))).sort((a, b) => a - b);
  const ys = Array.from(new Set(boxes.flatMap((b) => [b.y0, b.y1]))).sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i < xs.length - 1; i += 1) {
    const xm = (xs[i] + xs[i + 1]) / 2;
    const dx = xs[i + 1] - xs[i];
    if (dx <= 0) continue;
    for (let j = 0; j < ys.length - 1; j += 1) {
      const ym = (ys[j] + ys[j + 1]) / 2;
      const dy = ys[j + 1] - ys[j];
      if (dy <= 0) continue;
      if (boxes.some((b) => xm >= b.x0 && xm <= b.x1 && ym >= b.y0 && ym <= b.y1)) {
        area += dx * dy;
      }
    }
  }
  return area;
}

export function computeMultiBoxOverlap(gtBoxes, predBoxes) {
  if (!gtBoxes?.length || !predBoxes?.length) return { iou: 0, recallBox: 0, precisionBox: 0 };
  const areaGt = boxesUnionArea(gtBoxes);
  const areaPred = boxesUnionArea(predBoxes);
  if (areaGt <= 0 || areaPred <= 0) return { iou: 0, recallBox: 0, precisionBox: 0 };
  const interBoxes = [];
  for (const gb of gtBoxes) {
    for (const pb of predBoxes) {
      const x0 = Math.max(gb.x0, pb.x0);
      const y0 = Math.max(gb.y0, pb.y0);
      const x1 = Math.min(gb.x1, pb.x1);
      const y1 = Math.min(gb.y1, pb.y1);
      if (x1 > x0 && y1 > y0) interBoxes.push({ x0, y0, x1, y1 });
    }
  }
  const inter = boxesUnionArea(interBoxes);
  const union = areaGt + areaPred - inter;
  return { iou: union > 0 ? inter / union : 0, recallBox: inter / areaGt, precisionBox: inter / areaPred };
}

export function matchOccurrencesOneToOne(gtOccurrences, predictions, mode = 'strict', categories = ALL_CATEGORIES) {
  const catSet = new Set(categories);
  const gts = (Array.isArray(gtOccurrences) ? gtOccurrences : []).filter((g) => catSet.has(g.category));
  // ONLY selected predictions (enabled !== false) count as TP/FP!
  const preds = (Array.isArray(predictions) ? predictions : []).filter(
    (p) => p && p.enabled !== false && catSet.has(p.category)
  );

  const edges = [];
  for (let gi = 0; gi < gts.length; gi += 1) {
    const g = gts[gi];
    const ng = normalizeValue(g.value, g.category);
    for (let pi = 0; pi < preds.length; pi += 1) {
      const p = preds[pi];
      if ((Number(p.pageNumber) || 1) !== (Number(g.page) || 1)) continue;
      if (p.category !== g.category) continue;
      const ov = computeMultiBoxOverlap(g.boxes, p.boxes);
      let ok = false;
      if (mode === 'strict') {
        const np = normalizeValue(p.value, p.category);
        ok = Boolean(ng && np && ng === np && ov.recallBox >= 0.70 && ov.iou >= 0.30);
      } else {
        ok = ov.iou >= 0.30 || ov.recallBox >= 0.70;
      }
      if (ok) edges.push({ gi, pi, score: ov.iou * 0.6 + ov.recallBox * 0.4 });
    }
  }

  edges.sort((a, b) => b.score - a.score);
  const matchedGt = new Set();
  const matchedPred = new Set();
  const pairs = [];
  for (const e of edges) {
    if (matchedGt.has(e.gi) || matchedPred.has(e.pi)) continue;
    matchedGt.add(e.gi);
    matchedPred.add(e.pi);
    pairs.push(e);
  }

  return {
    pairs,
    matchedGt,
    matchedPred,
    tp: pairs.length,
    fp: preds.length - matchedPred.size,
    fn: gts.length - matchedGt.size,
    missedGt: gts.filter((_, idx) => !matchedGt.has(idx)),
    falsePositives: preds.filter((_, idx) => !matchedPred.has(idx)),
    gts,
    preds,
  };
}

export function calcPrf(tp, fp, fn) {
  const nGt = tp + fn;
  const nPred = tp + fp;
  const precision = nPred > 0 ? tp / nPred : null;
  const recall = nGt > 0 ? tp / nGt : null;
  const f1 = (2 * tp + fp + fn) > 0 ? (2 * tp) / (2 * tp + fp + fn) : null;
  return {
    tp,
    fp,
    fn,
    nGt,
    nPred,
    precisionPct: precision === null ? null : Number((precision * 100).toFixed(2)),
    recallPct: recall === null ? null : Number((recall * 100).toFixed(2)),
    f1Pct: f1 === null ? null : Number((f1 * 100).toFixed(2)),
  };
}

export function runPixelVerifyBatch(jobs) {
  if (!jobs || jobs.length === 0) return [];
  const stdout = execFileSync(VENV_PY, [PIXEL_VERIFY_PY], {
    input: JSON.stringify(jobs),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

export function checkPdfTextLayerChars(pdfPath) {
  const txt = execFileSync('pdftotext', [pdfPath, '-'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const nonWs = txt.replace(/\s+/g, '');
  return { charCount: nonWs.length };
}

export function renderPdfPagesToPng(pdfPath, outDir, prefix, dpi = 144) {
  fs.mkdirSync(outDir, { recursive: true });
  const targetPrefix = path.join(outDir, prefix);
  execFileSync('pdftoppm', ['-png', '-r', String(dpi), pdfPath, targetPrefix]);
  return fs
    .readdirSync(outDir)
    .filter((f) => f.startsWith(`${prefix}-`) && f.endsWith('.png'))
    .sort()
    .map((f) => path.join(outDir, f));
}

function foldTr(str) {
  return String(str || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/i̇/g, 'i')
    .replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u');
}

export function checkCliTesseractLeak(imagePath, gtOccurrences, { categories = ALL_CATEGORIES } = {}) {
  const catSet = new Set(categories);
  const ocrText = execFileSync('tesseract', [imagePath, 'stdout', '-l', 'tur', '--psm', '6'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 8 * 1024 * 1024,
  });
  const folded = foldTr(ocrText);
  const alnum = folded.replace(/[^a-z0-9]/g, '');
  const digits = ocrText.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/\D/g, '');
  const words = new Set(folded.replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean));

  const leaks = [];
  for (const occ of (gtOccurrences || []).filter((o) => catSet.has(o.category))) {
    const val = String(occ.value || '').trim();
    if (!val) continue;
    let status = 'none';
    if (occ.category === 'TCKN' || occ.category === 'VKN' || occ.category === 'CREDIT_CARD') {
      const target = val.replace(/\D/g, '');
      if (target.length >= 10 && digits.includes(target)) status = 'full';
      else if (target.length >= 10) {
        for (let i = 0; i <= target.length - 6; i += 1) {
          if (digits.includes(target.slice(i, i + 6))) { status = 'partial'; break; }
        }
      }
    } else if (occ.category === 'IBAN') {
      const target = foldTr(val).replace(/[^a-z0-9]/g, '');
      const tail = val.replace(/\D/g, '').slice(-16);
      if (alnum.includes(target)) status = 'full';
      else if (tail.length >= 8 && digits.includes(tail.slice(-8))) status = 'partial';
    } else if (occ.category === 'PHONE') {
      const d = val.replace(/\D/g, '');
      if (d.length >= 10 && digits.includes(d.slice(-10))) status = 'full';
      else if (d.length >= 7 && digits.includes(d.slice(-7))) status = 'partial';
    } else if (occ.category === 'PERSON') {
      const toks = foldTr(val).replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter((t) => t.length >= 2);
      const hit = toks.filter((t) => words.has(t));
      if (toks.length > 0 && hit.length === toks.length) status = 'full';
      else if (hit.some((t) => t.length >= 4)) status = 'partial';
    } else if (occ.category === 'ADDRESS') {
      const stop = new Set(['no', 'kat', 'daire', 'mah', 'mahallesi', 'cad', 'caddesi', 'sok', 'sokak', 'blv', 'bulvari']);
      const toks = foldTr(val).replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter((t) => t.length >= 4 && !stop.has(t));
      const hit = toks.filter((t) => words.has(t));
      if (toks.length > 0 && hit.length / toks.length >= 0.75) status = 'full';
      else if (hit.length >= 2) status = 'partial';
    }
    if (status !== 'none') leaks.push({ occurrenceId: occ.occurrenceId, category: occ.category, status });
  }
  return {
    leakCount: leaks.length,
    fullLeaks: leaks.filter((l) => l.status === 'full').length,
    partialLeaks: leaks.filter((l) => l.status === 'partial').length,
  };
}

export function pairedFamilyBootstrap(familyDeltas, { seed = 20262401, B = 5000 } = {}) {
  const n = familyDeltas.length;
  if (n === 0) return { nFamilies: 0, meanDelta: null, ci95Low: null, ci95High: null };
  let state = seed >>> 0;
  const rng = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const means = new Float64Array(B);
  for (let b = 0; b < B; b += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += familyDeltas[Math.floor(rng() * n)];
    means[b] = sum / n;
  }
  const sorted = Array.from(means).sort((a, b) => a - b);
  const meanDelta = familyDeltas.reduce((s, v) => s + v, 0) / n;
  return {
    nFamilies: n,
    B,
    seed,
    meanDelta: Number(meanDelta.toFixed(2)),
    ci95Low: Number(sorted[Math.floor(0.025 * B)].toFixed(2)),
    ci95High: Number(sorted[Math.floor(0.975 * B)].toFixed(2)),
  };
}

export function percentile(values, q) {
  if (!values || values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(s.length - 1, lo + 1);
  return Number((s[lo] + (pos - lo) * (s[hi] - s[lo])).toFixed(2));
}

export function aggregateModalitySummaryV24(docRecords, { personOnly = false } = {}) {
  const pos = docRecords.filter((d) => !d.isNegativeControl);
  const neg = docRecords.filter((d) => d.isNegativeControl);
  const emptyForms = neg.filter((d) => d.gtTotalCount === 0);
  const failedDocs = docRecords.filter((d) => d.status === 'failed').length;
  const fallbackDocs = docRecords.filter((d) => d.fallbackOccurred).length;

  const allOccs = pos.flatMap((d) => d.pixelOccurrences || []);
  const personOccs = allOccs.filter((o) => o.category === 'PERSON');
  const nonPersonOccs = allOccs.filter((o) => o.category !== 'PERSON');

  const pct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(2)) : null);

  const personOccCov95Pct = pct(personOccs.filter((o) => o.cov95).length, personOccs.length);
  const personOccCov100Pct = pct(personOccs.filter((o) => o.cov100).length, personOccs.length);
  const nonPersonOccCov95Pct = personOnly
    ? null
    : pct(nonPersonOccs.filter((o) => o.cov95).length, nonPersonOccs.length);

  const docAllSensitivePass95Pct = personOnly
    ? pct(pos.filter((d) => d.personAllCov95).length, pos.length)
    : pct(pos.filter((d) => d.docCov95).length, pos.length);
  const docsWithMissedPerson = pos.filter((d) => !d.personAllCov95).length;

  const nbTotal = pos.reduce((s, d) => s + (d.neighborTotalCount || 0), 0);
  const nbHit25 = pos.reduce((s, d) => s + (d.neighborHit25Count || 0), 0);
  const nbTotalPx = pos.reduce((s, d) => s + (d.neighborTotalPixels || 0), 0);
  const nbRedPx = pos.reduce((s, d) => s + (d.neighborRedactedPixels || 0), 0);

  const overRedactPosMeanPct = pos.length > 0
    ? Number((pos.reduce((s, d) => s + (d.overRedactAreaPct || 0), 0) / pos.length).toFixed(4))
    : null;

  // Negative controls: PERSON FP across ALL negative docs; any-cat FP ONLY on empty forms (gtTotalCount===0)
  const negCtrlPersonFpDocs = neg.filter((d) => (d.enabledPersonPredCount || 0) > 0).length;
  const negCtrlPersonFpCount = neg.reduce((s, d) => s + (d.enabledPersonPredCount || 0), 0);
  const emptyFormAnyFpDocs = emptyForms.filter((d) => (d.enabledPredCount || 0) > 0).length;
  const emptyFormAnyFpCount = emptyForms.reduce((s, d) => s + (d.enabledPredCount || 0), 0);

  const activeCats = personOnly ? ['PERSON'] : ALL_CATEGORIES;
  const strictCat = {};
  const relaxedCat = {};
  for (const c of activeCats) {
    strictCat[c] = { tp: 0, fp: 0, fn: 0 };
    relaxedCat[c] = { tp: 0, fp: 0, fn: 0 };
  }
  for (const d of docRecords) {
    for (const c of activeCats) {
      const sc = d.strictByCategory?.[c] || { tp: 0, fp: 0, fn: 0 };
      strictCat[c].tp += sc.tp; strictCat[c].fp += sc.fp; strictCat[c].fn += sc.fn;
      const rc = d.relaxedByCategory?.[c] || { tp: 0, fp: 0, fn: 0 };
      relaxedCat[c].tp += rc.tp; relaxedCat[c].fp += rc.fp; relaxedCat[c].fn += rc.fn;
    }
  }
  const strictByCategory = {};
  const relaxedByCategory = {};
  for (const c of activeCats) {
    strictByCategory[c] = calcPrf(strictCat[c].tp, strictCat[c].fp, strictCat[c].fn);
    relaxedByCategory[c] = calcPrf(relaxedCat[c].tp, relaxedCat[c].fp, relaxedCat[c].fn);
  }

  // Per-family raw table
  const byFamily = {};
  for (const d of docRecords) {
    if (!byFamily[d.family]) byFamily[d.family] = [];
    byFamily[d.family].push(d);
  }
  const familyBreakdown = Object.entries(byFamily).sort().map(([family, fdocs]) => {
    const fPos = fdocs.filter((d) => !d.isNegativeControl);
    const fPOccs = fPos.flatMap((d) => (d.pixelOccurrences || []).filter((o) => o.category === 'PERSON'));
    const fNbTot = fPos.reduce((s, d) => s + (d.neighborTotalCount || 0), 0);
    const fNbHit = fPos.reduce((s, d) => s + (d.neighborHit25Count || 0), 0);
    const pTp = fdocs.reduce((s, d) => s + (d.strictByCategory?.PERSON?.tp || 0), 0);
    const pFp = fdocs.reduce((s, d) => s + (d.strictByCategory?.PERSON?.fp || 0), 0);
    const pFn = fdocs.reduce((s, d) => s + (d.strictByCategory?.PERSON?.fn || 0), 0);
    return {
      family,
      isNegative: fdocs[0]?.isNegativeControl || false,
      docCount: fdocs.length,
      personOccTotal: fPOccs.length,
      personOccCov95: fPOccs.filter((o) => o.cov95).length,
      personOccCov95Pct: pct(fPOccs.filter((o) => o.cov95).length, fPOccs.length),
      personStrict: calcPrf(pTp, pFp, pFn),
      negPersonFpDocs: fdocs.filter((d) => d.isNegativeControl && (d.enabledPersonPredCount || 0) > 0).length,
      neighborCollateralRate25Pct: pct(fNbHit, fNbTot),
    };
  });

  const warmNer = docRecords.slice(1).map((d) => d.nerElapsedMs).filter((v) => Number.isFinite(v) && v > 0);
  const warmTot = docRecords.slice(1).map((d) => d.totalMs).filter((v) => Number.isFinite(v));
  const heaps = docRecords.map((d) => d.heapBytes).filter((v) => Number.isFinite(v));

  return {
    totalDocs: docRecords.length,
    positiveDocs: pos.length,
    negativeControlDocs: neg.length,
    emptyFormDocs: emptyForms.length,
    failedDocs,
    fallbackDocs,
    personOccTotal: personOccs.length,
    personOccCov95: personOccs.filter((o) => o.cov95).length,
    personOccCov95Pct,
    personOccCov100Pct,
    nonPersonOccTotal: personOnly ? 0 : nonPersonOccs.length,
    nonPersonOccCov95Pct,
    docAllSensitivePass95Pct,
    docsWithMissedPerson,
    neighborTotalCount: nbTotal,
    neighborHit25Count: nbHit25,
    neighborCollateralRate25Pct: pct(nbHit25, nbTotal),
    neighborCollateralPixelPct: pct(nbRedPx, nbTotalPx),
    overRedactPosMeanPct,
    negCtrlPersonFpDocs,
    negCtrlPersonFpDocRatePct: pct(negCtrlPersonFpDocs, neg.length),
    negCtrlPersonFpCount,
    emptyFormAnyFpDocs,
    emptyFormAnyFpCount,
    reviewQueueCount: docRecords.reduce((s, d) => s + (d.reviewQueueCount || 0), 0),
    unmappedCount: docRecords.reduce((s, d) => s + (d.unmappedCount || 0), 0),
    strictByCategory,
    relaxedByCategory,
    pdfTextLayerResidualChars: docRecords.reduce((s, d) => s + (d.pdfResidualChars || 0), 0),
    cliOcrFullLeaks: docRecords.reduce((s, d) => s + (d.cliOcrLeak?.fullLeaks || 0), 0),
    cliOcrPartialLeaks: docRecords.reduce((s, d) => s + (d.cliOcrLeak?.partialLeaks || 0), 0),
    totalInferenceCalls: docRecords.reduce((s, d) => s + (d.inferenceCalls || 0), 0),
    coldLoadMs: docRecords.find((d) => (d.loadMs || 0) > 0)?.loadMs ?? null,
    coldTotalMs: docRecords[0]?.totalMs ?? null,
    warmNerMedianMs: percentile(warmNer, 0.5),
    warmNerP95Ms: percentile(warmNer, 0.95),
    warmTotalMedianMs: percentile(warmTot, 0.5),
    warmTotalP95Ms: percentile(warmTot, 0.95),
    peakJsHeapBytes: heaps.length ? Math.max(...heaps) : null,
    familyBreakdown,
  };
}
