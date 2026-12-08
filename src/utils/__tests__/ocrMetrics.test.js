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
});
