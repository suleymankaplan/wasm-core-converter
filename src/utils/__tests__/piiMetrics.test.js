import { describe, expect, it } from 'vitest';
import {
  computeBoxIoU,
  evaluatePiiDetection,
  normalizePiiComparisonValue,
} from '../piiMetrics';

describe('piiMetrics (Thetbanthad et al. 2025 Precision/Recall/F1/Over-redaction)', () => {
  it('normalizes PII comparison values across spacing and Turkish case variants', () => {
    expect(normalizePiiComparisonValue('TR33 0006 1005 1978 6457 8413 26', 'IBAN')).toBe(
      'TR330006100519786457841326'
    );
    expect(normalizePiiComparisonValue('+90 (532) 123-45-67', 'PHONE')).toBe('905321234567');
    expect(normalizePiiComparisonValue('AHMET   YILMAZ', 'PERSON')).toBe('ahmet yılmaz');
  });

  it('computes accurate Precision, Recall, F1, over-redaction, and per-category breakdown', () => {
    const gt = [
      { category: 'TCKN', value: '10000000146', pageNumber: 1 },
      { category: 'IBAN', value: 'TR330006100519786457841326', pageNumber: 1 },
      { category: 'PHONE', value: '0532 123 45 67', pageNumber: 1 },
      { category: 'EMAIL', value: 'ali@kurum.gov.tr', pageNumber: 1 },
    ];

    // 3 TP (IBAN boşluklu, PHONE +90 önekli eşleşmeli), 1 FP (yanlış kişi adı), 1 FN (kaçırılan EMAIL)
    const pred = [
      { category: 'TCKN', value: '10000000146', pageNumber: 1 },
      { category: 'IBAN', value: 'TR33 0006 1005 1978 6457 8413 26', pageNumber: 1 },
      { category: 'PHONE', value: '+90 532 123 45 67', pageNumber: 1 },
      { category: 'PERSON', value: 'Fatura Toplamı', pageNumber: 1 },
    ];

    const metrics = evaluatePiiDetection(gt, pred, { totalDocumentTokens: 54 });
    expect(metrics.tp).toBe(3);
    expect(metrics.fp).toBe(1);
    expect(metrics.fn).toBe(1);
    expect(metrics.precisionPercent).toBe(75);
    expect(metrics.recallPercent).toBe(75);
    expect(metrics.f1Percent).toBe(75);
    // 1 FP / (54 - 4 = 50 non-PII token) = %2.0 over-redaction
    expect(metrics.overRedactionPercent).toBe(2);
    expect(metrics.byCategory.TCKN.f1Percent).toBe(100);
    expect(metrics.byCategory.EMAIL.recallPercent).toBe(0);
    expect(metrics.byCategory.PERSON.precisionPercent).toBe(0);
  });

  it('computes bounding box IoU accurately', () => {
    const a = { x0: 0, y0: 0, x1: 100, y1: 100 };
    const b = { x0: 50, y0: 0, x1: 150, y1: 100 };
    const c = { x0: 200, y0: 200, x1: 250, y1: 250 };

    expect(computeBoxIoU(a, a)).toBe(1);
    // Kesişim = 5000, Birleşim = 15000 => 1/3
    expect(computeBoxIoU(a, b)).toBeCloseTo(0.3333, 3);
    expect(computeBoxIoU(a, c)).toBe(0);
  });
});
