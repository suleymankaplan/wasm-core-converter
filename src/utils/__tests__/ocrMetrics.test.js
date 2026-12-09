import { describe, expect, it } from 'vitest';
import {
  computeCer,
  computeWer,
  evaluateOcrAccuracy,
  levenshteinDistance,
  normalizeOcrText,
} from '../ocrMetrics';

describe('ocrMetrics (Chen et al. 2025 CER/WER evaluator)', () => {
  it('computes exact Levenshtein distance for characters and word sequences', () => {
    expect(levenshteinDistance('kitten', 'sitting')).toBe(3);
    expect(levenshteinDistance('', 'abc')).toBe(3);
    expect(levenshteinDistance(['merhaba', 'dünya'], ['merhaba', 'dunya'])).toBe(1);
  });

  it('normalizes Turkish Unicode (NFD -> NFC), case, and whitespace safely', () => {
    const decomposed = 'I\u0307stanbul   S\u0327is\u0327li';
    expect(normalizeOcrText(decomposed)).toBe('İstanbul Şişli');
    expect(normalizeOcrText('İSTANBUL ŞİŞLİ', { lowercase: true })).toBe('istanbul şişli');
    expect(
      normalizeOcrText('TCKN: 12345678901, Ad: Ali.', { stripPunctuation: true })
    ).toBe('TCKN 12345678901 Ad Ali');
  });

  it('computes 0% CER/WER for identical text and accurate error rates on noisy OCR', () => {
    const ref = 'Sözleşme No 2026 TCKN 12345678901';
    const perfect = evaluateOcrAccuracy(ref, ref);
    expect(perfect.cer).toBe(0);
    expect(perfect.wer).toBe(0);
    expect(perfect.charAccuracyPercent).toBe(100);
    expect(perfect.wordAccuracyPercent).toBe(100);

    // 1 karakter hatası (ö->o) ve 1 kelime hatası (5 kelimeden 1'i = %20 WER)
    const noisy = 'Sozleşme No 2026 TCKN 12345678901';
    const cerRes = computeCer(ref, noisy);
    const werRes = computeWer(ref, noisy);
    expect(cerRes.distance).toBe(1);
    expect(cerRes.cer).toBeCloseTo(1 / ref.length, 3);
    expect(werRes.distance).toBe(1);
    expect(werRes.werPercent).toBe(20);
    expect(werRes.accuracyPercent).toBe(80);
  });

  it('handles empty reference/hypothesis edge cases cleanly', () => {
    expect(computeCer('', '').cer).toBe(0);
    expect(computeCer('', 'fazla').cer).toBe(1);
    expect(computeWer('', '').wer).toBe(0);
    expect(computeWer('', 'fazla').wer).toBe(1);
  });

  it('matches exact naive DP across Myers single-block, multi-block, and Ukkonen banded paths', () => {
    const naiveDp = (a, b) => {
      const m = a.length;
      const n = b.length;
      const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
      for (let i = 0; i <= m; i += 1) dp[i][0] = i;
      for (let j = 0; j <= n; j += 1) dp[0][j] = j;
      for (let i = 1; i <= m; i += 1) {
        for (let j = 1; j <= n; j += 1) {
          const cost = a[i - 1] === b[j - 1] ? 0 : 1;
          dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
        }
      }
      return dp[m][n];
    };

    // Tek blok (<= 32) ve çoklu blok sınırları (32, 33, 64, 65, 130)
    const alphabet = 'abcçdefgğhıijklmnoöprsştuüvyz ';
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const genStr = (len) =>
      Array.from({ length: len }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');

    for (const [lenA, lenB] of [
      [15, 18],
      [32, 32],
      [33, 40],
      [64, 64],
      [65, 95],
      [130, 110],
    ]) {
      const sA = genStr(lenA);
      const sB = genStr(lenB);
      expect(levenshteinDistance(sA, sB)).toBe(naiveDp(Array.from(sA), Array.from(sB)));
    }

    // Büyük kelime dağarcığı (> 512 benzersiz token -> Ukkonen bantlı DP yolu)
    const wordsA = Array.from({ length: 620 }, (_, i) => `kelime_${i}`);
    const wordsB = [...wordsA];
    wordsB[10] = 'degisti_10';
    wordsB.splice(250, 1); // 1 silme
    wordsB.splice(480, 0, 'eklenen_kelime'); // 1 ekleme
    wordsB[600] = 'degisti_600';
    expect(levenshteinDistance(wordsA, wordsB)).toBe(naiveDp(wordsA, wordsB));
  });

  it('evaluates 30,000-character noisy Turkish documents rapidly without freezing', () => {
    const baseSentence =
      'Türkiye Cumhuriyeti sözleşme belgesi madde numarası 2026 gizlilik korumalı yerel doğrulama. ';
    const ref = baseSentence.repeat(330); // ~30.000 karakter
    const hyp = ref.replaceAll('sözleşme', 'sozlesme').replaceAll('doğrulama', 'dogrulama');

    const t0 = performance.now();
    const res = evaluateOcrAccuracy(ref, hyp);
    const elapsedMs = performance.now() - t0;

    expect(res.referenceChars).toBeGreaterThan(25000);
    expect(res.cer).toBeGreaterThan(0);
    expect(res.cer).toBeLessThan(0.1);
    expect(res.wer).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(1000);
  });
});
