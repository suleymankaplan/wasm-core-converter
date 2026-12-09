/**
 * Chen vd. (2025) OCR başarım değerlendirme şablonu:
 * Karakter Hata Oranı (CER) ve Kelime Hata Oranı (WER) hesaplayıcı.
 */

export function normalizeOcrText(
  text,
  { lowercase = false, collapseWhitespace = true, stripPunctuation = false } = {}
) {
  if (typeof text !== 'string') return '';
  let out = text.normalize('NFC');
  if (lowercase) {
    out = out.toLocaleLowerCase('tr-TR');
  }
  if (stripPunctuation) {
    out = out.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  }
  if (collapseWhitespace) {
    out = out.replace(/\s+/g, ' ').trim();
  }
  return out;
}

/**
 * Myers (1999) 32-bit bit-paralel Levenshtein algoritması (tek blok, m <= 32).
 */
function myersSingleBlock(a, aStart, m, b, bStart, n) {
  const peq = new Map();
  for (let i = 0; i < m; i += 1) {
    const sym = a[aStart + i];
    peq.set(sym, (peq.get(sym) || 0) | (1 << i));
  }

  let pv = -1;
  let mv = 0;
  let score = m;
  const lastBit = 1 << (m - 1);

  for (let j = 0; j < n; j += 1) {
    const eq = peq.get(b[bStart + j]) || 0;
    const xv = eq | mv;
    const xh = (((eq & pv) + pv) ^ pv) | eq;

    let ph = mv | ~(xh | pv);
    let mh = pv & xh;

    if (ph & lastBit) score += 1;
    else if (mh & lastBit) score -= 1;

    ph = (ph << 1) | 1;
    mh = mh << 1;

    pv = mh | ~(xv | ph);
    mv = ph & xv;
  }

  return score;
}

/**
 * Myers (1999) çok bloklu 32-bit bit-paralel Levenshtein algoritması.
 * Küçük/orta alfabelerde (ör. karakter bazlı CER) standart O(m*n) DP'den ~32x hızlıdır.
 */
function myersMultiBlock(a, aStart, m, b, bStart, n, uniqueIndexMap, uniqueCount) {
  const blockCount = Math.ceil(m / 32);
  const peqFlat = new Int32Array(uniqueCount * blockCount);

  for (let i = 0; i < m; i += 1) {
    const symId = uniqueIndexMap.get(a[aStart + i]);
    peqFlat[symId * blockCount + (i >>> 5)] |= 1 << (i & 31);
  }

  const pv = new Int32Array(blockCount).fill(-1);
  const mv = new Int32Array(blockCount);
  const lastBlock = blockCount - 1;
  const lastBit = 1 << ((m - 1) & 31);
  let score = m;

  for (let j = 0; j < n; j += 1) {
    const symId = uniqueIndexMap.get(b[bStart + j]);
    const hasSym = symId !== undefined;
    const symOffset = hasSym ? symId * blockCount : 0;

    let carryPh = 1;
    let carryMh = 0;
    let carryAdd = 0;

    for (let k = 0; k < blockCount; k += 1) {
      const eq = hasSym ? peqFlat[symOffset + k] : 0;
      const pvK = pv[k];
      const mvK = mv[k];

      const xv = eq | mvK;
      const eqAndPv = eq & pvK;

      // 32-bit işaretsiz toplama ile bloklar arası taşıma (carryAdd)
      const sum = (eqAndPv >>> 0) + (pvK >>> 0) + carryAdd;
      carryAdd = sum > 0xffffffff ? 1 : 0;
      const xh = ((sum | 0) ^ pvK) | eq;

      const ph = mvK | ~(xh | pvK);
      const mh = pvK & xh;

      if (k === lastBlock) {
        if (ph & lastBit) score += 1;
        else if (mh & lastBit) score -= 1;
      }

      const nextCarryPh = ph >>> 31;
      const nextCarryMh = mh >>> 31;
      const phShift = (ph << 1) | carryPh;
      const mhShift = (mh << 1) | carryMh;
      carryPh = nextCarryPh;
      carryMh = nextCarryMh;

      pv[k] = mhShift | ~(xv | phShift);
      mv[k] = phShift & xv;
    }
  }

  return score;
}

/**
 * Ukkonen (1985) bantlı Levenshtein DP: mesafe üst sınırını (k) ikiye katlayarak
 * O(n * d) zamanda kesin düzenleme mesafesini ve O(n) bellek ile hesaplar.
 */
function ukkonenBandedLevenshtein(a, aStart, m, b, bStart, n) {
  const diff = Math.abs(m - n);
  const INF = m + n + 1;
  let prev = new Uint32Array(n + 1);
  let curr = new Uint32Array(n + 1);

  let threshold = Math.max(diff, 32);

  while (true) {
    const maxK = Math.min(threshold, m + n);
    // |i - j| <= maxK bandı, gerçek mesafe <= maxK ise tüm optimal yolları kapsar
    prev.fill(INF);
    const initEnd = Math.min(n, maxK);
    for (let j = 0; j <= initEnd; j += 1) {
      prev[j] = j;
    }

    let rowMin = 0;
    for (let i = 1; i <= m; i += 1) {
      const jStart = Math.max(1, i - maxK);
      const jEnd = Math.min(n, i + maxK);

      if (jStart === 1) {
        curr[0] = i;
      } else {
        curr[jStart - 1] = INF;
      }
      if (jEnd < n) {
        curr[jEnd + 1] = INF;
      }

      const ai = a[aStart + i - 1];
      let minInRow = INF;

      for (let j = jStart; j <= jEnd; j += 1) {
        const cost = ai === b[bStart + j - 1] ? 0 : 1;
        const del = prev[j] + 1;
        const ins = curr[j - 1] + 1;
        const sub = prev[j - 1] + cost;
        const val = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
        curr[j] = val;
        if (val < minInRow) minInRow = val;
      }

      const tmp = prev;
      prev = curr;
      curr = tmp;

      rowMin = minInRow;
      if (rowMin > maxK) {
        break;
      }
    }

    if (rowMin <= maxK && prev[n] <= maxK) {
      return prev[n];
    }

    if (maxK >= m + n) {
      return prev[n];
    }

    threshold *= 2;
  }
}

/**
 * İki dizi (karakter veya kelime listesi) arasındaki kesin Levenshtein düzenleme mesafesini
 * ortak önek/sonek kırpma + Myers 32-bit bit-paralel + Ukkonen bantlı DP ile hesaplar.
 */
export function levenshteinDistance(seqA, seqB) {
  let a = Array.isArray(seqA) ? seqA : Array.from(String(seqA || ''));
  let b = Array.isArray(seqB) ? seqB : Array.from(String(seqB || ''));

  let m = a.length;
  let n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  // 1. Ortak önek ve sonek kırpma (birebir aynı uzun metinlerde O(n) anlık çıkış)
  let start = 0;
  const minLen = m < n ? m : n;
  while (start < minLen && a[start] === b[start]) {
    start += 1;
  }

  let endA = m;
  let endB = n;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  m = endA - start;
  n = endB - start;
  if (m === 0) return n;
  if (n === 0) return m;

  // Daha kısa dilimi pattern (a) olarak seçerek blok sayısını minimize et
  let aStart = start;
  let bStart = start;
  if (m > n) {
    const tmpArr = a;
    a = b;
    b = tmpArr;
    const tmpLen = m;
    m = n;
    n = tmpLen;
  }

  // 2. Tek 32-bit kelimeye sığan kısa dizilerde anlık Myers
  if (m <= 32) {
    return myersSingleBlock(a, aStart, m, b, bStart, n);
  }

  // 3. Karakter dizileri gibi alfabe boyutu sınırlı durumlarda çok bloklu Myers (~32x hız)
  const MAX_MYERS_ALPHABET = 512;
  const uniqueIndexMap = new Map();
  let tooManySymbols = false;
  for (let i = 0; i < m; i += 1) {
    const sym = a[aStart + i];
    if (!uniqueIndexMap.has(sym)) {
      if (uniqueIndexMap.size >= MAX_MYERS_ALPHABET) {
        tooManySymbols = true;
        break;
      }
      uniqueIndexMap.set(sym, uniqueIndexMap.size);
    }
  }

  if (!tooManySymbols) {
    return myersMultiBlock(a, aStart, m, b, bStart, n, uniqueIndexMap, uniqueIndexMap.size);
  }

  // 4. Büyük kelime dağarcığı (WER) için Ukkonen bantlı DP — O(n * d) zaman, O(n) bellek
  return ukkonenBandedLevenshtein(a, aStart, m, b, bStart, n);
}

function round4(val) {
  return Math.round(val * 10000) / 10000;
}

function round2(val) {
  return Math.round(val * 100) / 100;
}

export function computeCer(referenceText, hypothesisText, options = {}) {
  const ref = normalizeOcrText(referenceText, options);
  const hyp = normalizeOcrText(hypothesisText, options);
  const refChars = Array.from(ref);
  const hypChars = Array.from(hyp);

  const distance = levenshteinDistance(refChars, hypChars);
  const referenceLength = refChars.length;
  const cer = referenceLength === 0 ? (hypChars.length === 0 ? 0 : 1) : distance / referenceLength;
  const accuracy = Math.max(0, 1 - cer);

  return {
    cer: round4(cer),
    cerPercent: round2(cer * 100),
    accuracy: round4(accuracy),
    accuracyPercent: round2(accuracy * 100),
    distance,
    referenceLength,
    hypothesisLength: hypChars.length,
  };
}

export function computeWer(referenceText, hypothesisText, options = {}) {
  const ref = normalizeOcrText(referenceText, options);
  const hyp = normalizeOcrText(hypothesisText, options);
  const refWords = ref ? ref.split(' ') : [];
  const hypWords = hyp ? hyp.split(' ') : [];

  const distance = levenshteinDistance(refWords, hypWords);
  const referenceWordCount = refWords.length;
  const wer =
    referenceWordCount === 0 ? (hypWords.length === 0 ? 0 : 1) : distance / referenceWordCount;
  const accuracy = Math.max(0, 1 - wer);

  return {
    wer: round4(wer),
    werPercent: round2(wer * 100),
    accuracy: round4(accuracy),
    accuracyPercent: round2(accuracy * 100),
    distance,
    referenceWordCount,
    hypothesisWordCount: hypWords.length,
  };
}

export function evaluateOcrAccuracy(referenceText, hypothesisText, options = {}) {
  const charRes = computeCer(referenceText, hypothesisText, options);
  const wordRes = computeWer(referenceText, hypothesisText, options);

  return {
    cer: charRes.cer,
    wer: wordRes.wer,
    cerPercent: charRes.cerPercent,
    werPercent: wordRes.werPercent,
    charAccuracyPercent: charRes.accuracyPercent,
    wordAccuracyPercent: wordRes.accuracyPercent,
    charDistance: charRes.distance,
    wordDistance: wordRes.distance,
    referenceChars: charRes.referenceLength,
    referenceWords: wordRes.referenceWordCount,
  };
}
