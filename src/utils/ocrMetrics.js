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
 * İki dizi (karakter veya kelime listesi) arasındaki Levenshtein düzenleme mesafesini
 * O(min(m, n)) bellek karmaşıklığıyla hesaplar.
 */
export function levenshteinDistance(seqA, seqB) {
  const a = Array.isArray(seqA) ? seqA : Array.from(String(seqA || ''));
  const b = Array.isArray(seqB) ? seqB : Array.from(String(seqB || ''));

  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  // Daha kısa diziyi sütun olarak kullanarak bellek tüketimini minimize et
  if (n > m) {
    return levenshteinDistance(b, a);
  }

  let prev = new Uint32Array(n + 1);
  let curr = new Uint32Array(n + 1);

  for (let j = 0; j <= n; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ai = a[i - 1];
    for (let j = 1; j <= n; j += 1) {
      const cost = ai === b[j - 1] ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n];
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
