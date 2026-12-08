/**
 * Thetbanthad vd. (2025) ve Mishra vd. (2025) PII değerlendirme şablonu:
 * Precision, Recall, F1-Skoru, Aşırı Redaksiyon (Over-redaction) ve BBox IoU hesaplayıcı.
 */

function round4(val) {
  return Math.round(val * 10000) / 10000;
}

function round2(val) {
  return Math.round(val * 100) / 100;
}

export function normalizePiiComparisonValue(value, category = '') {
  const str = String(value || '').normalize('NFC').trim();
  if (!str) return '';

  if (['TCKN', 'VKN', 'CREDIT_CARD', 'PHONE'].includes(category)) {
    return str.replace(/\D/g, '');
  }
  if (category === 'IBAN') {
    return str.replace(/[\s-]+/g, '').toUpperCase();
  }
  return str.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
}

export function computeBoxIoU(boxA, boxB) {
  if (!boxA || !boxB) return 0;
  const x0 = Math.max(boxA.x0, boxB.x0);
  const y0 = Math.max(boxA.y0, boxB.y0);
  const x1 = Math.min(boxA.x1, boxB.x1);
  const y1 = Math.min(boxA.y1, boxB.y1);

  const interW = Math.max(0, x1 - x0);
  const interH = Math.max(0, y1 - y0);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA = Math.max(0, boxA.x1 - boxA.x0) * Math.max(0, boxA.y1 - boxA.y0);
  const areaB = Math.max(0, boxB.x1 - boxB.x0) * Math.max(0, boxB.y1 - boxB.y0);
  const unionArea = areaA + areaB - interArea;
  return unionArea > 0 ? round4(interArea / unionArea) : 0;
}

function itemsMatch(gt, pred, strictCategory) {
  if (strictCategory && gt.category !== pred.category) return false;
  if (
    Number.isFinite(gt.pageNumber) &&
    Number.isFinite(pred.pageNumber) &&
    gt.pageNumber !== pred.pageNumber
  ) {
    return false;
  }

  const normGt = normalizePiiComparisonValue(gt.value, gt.category);
  const normPred = normalizePiiComparisonValue(pred.value, pred.category);
  if (!normGt || !normPred) return false;

  if (normGt === normPred) return true;
  // Telefonlarda +90 / 0 öneki farkı (son 10 hane eşleşmesi)
  if (
    gt.category === 'PHONE' &&
    pred.category === 'PHONE' &&
    normGt.length >= 10 &&
    normPred.length >= 10 &&
    normGt.slice(-10) === normPred.slice(-10)
  ) {
    return true;
  }
  return false;
}

function summarizeCounts(tp, fp, fn) {
  const precision = tp + fp === 0 ? (fn === 0 ? 1 : 0) : tp / (tp + fp);
  const recall = tp + fn === 0 ? (fp === 0 ? 1 : 0) : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  return {
    tp,
    fp,
    fn,
    precision: round4(precision),
    recall: round4(recall),
    f1: round4(f1),
    precisionPercent: round2(precision * 100),
    recallPercent: round2(recall * 100),
    f1Percent: round2(f1 * 100),
  };
}

/**
 * Gerçek etiketler (groundTruth) ile tahmin edilen PII bulgularını karşılaştırarak
 * genel ve kategori bazlı Precision, Recall, F1 ve Over-redaction metriklerini hesaplar.
 */
export function evaluatePiiDetection(groundTruth = [], predicted = [], options = {}) {
  const strictCategory = options.strictCategory !== false;
  const gtList = Array.isArray(groundTruth) ? groundTruth : [];
  const predList = Array.isArray(predicted) ? predicted : [];

  const matchedGt = new Set();
  const matchedPred = new Set();

  const perCategory = new Map();
  const ensureCat = (cat) => {
    const key = cat || 'OTHER';
    if (!perCategory.has(key)) {
      perCategory.set(key, { tp: 0, fp: 0, fn: 0 });
    }
    return perCategory.get(key);
  };

  for (let pIdx = 0; pIdx < predList.length; pIdx += 1) {
    const pred = predList[pIdx];
    for (let gIdx = 0; gIdx < gtList.length; gIdx += 1) {
      if (matchedGt.has(gIdx)) continue;
      if (itemsMatch(gtList[gIdx], pred, strictCategory)) {
        matchedGt.add(gIdx);
        matchedPred.add(pIdx);
        ensureCat(gtList[gIdx].category).tp += 1;
        break;
      }
    }
  }

  for (let pIdx = 0; pIdx < predList.length; pIdx += 1) {
    if (!matchedPred.has(pIdx)) {
      ensureCat(predList[pIdx].category).fp += 1;
    }
  }

  for (let gIdx = 0; gIdx < gtList.length; gIdx += 1) {
    if (!matchedGt.has(gIdx)) {
      ensureCat(gtList[gIdx].category).fn += 1;
    }
  }

  const tp = matchedPred.size;
  const fp = predList.length - tp;
  const fn = gtList.length - matchedGt.size;
  const overall = summarizeCounts(tp, fp, fn);

  const totalNonPii = Number.isFinite(options.totalNonPiiTokens)
    ? Math.max(1, options.totalNonPiiTokens)
    : Number.isFinite(options.totalDocumentTokens)
      ? Math.max(1, options.totalDocumentTokens - gtList.length)
      : Math.max(1, tp + fp);

  const overRedactionRate = fp === 0 ? 0 : Math.min(1, fp / totalNonPii);

  const byCategory = {};
  for (const [cat, counts] of perCategory.entries()) {
    byCategory[cat] = summarizeCounts(counts.tp, counts.fp, counts.fn);
  }

  return {
    ...overall,
    overRedactionRate: round4(overRedactionRate),
    overRedactionPercent: round2(overRedactionRate * 100),
    byCategory,
  };
}
