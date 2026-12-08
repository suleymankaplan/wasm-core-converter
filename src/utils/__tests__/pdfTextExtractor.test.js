import { describe, expect, it } from 'vitest';
import {
  extractPdfTextWords,
  groupWordsIntoLines,
  multiplyAffine2D,
} from '../pdfTextExtractor';

describe('pdfTextExtractor (Hybrid Digital PDF bbox extractor)', () => {
  it('multiplies 2D affine matrices accurately', () => {
    // 2x A4 viewport transform: scale 2, flip Y with height 1684
    const vp = [2, 0, 0, -2, 0, 1684];
    const item = [12, 0, 0, 12, 50, 760];
    const res = multiplyAffine2D(vp, item);
    expect(res[0]).toBe(24);
    expect(res[3]).toBe(-24);
    expect(res[4]).toBe(100); // 50 * 2
    expect(res[5]).toBe(164); // 1684 - 760 * 2
  });

  it('splits multi-word PDF items into proportional pixel-space word bboxes and sorts reading order', () => {
    const viewport = {
      width: 1191,
      height: 1684,
      scale: 2,
      transform: [2, 0, 0, -2, 0, 1684],
    };

    // Bilerek karışık sırada verilmiş iki satır
    const textContent = {
      items: [
        {
          str: 'IBAN: TR330006100519786457841326',
          transform: [12, 0, 0, 12, 50, 720],
          width: 240,
          height: 12,
        },
        {
          str: 'Ad Soyad: Ahmet Yılmaz',
          transform: [12, 0, 0, 12, 50, 760],
          width: 180,
          height: 12,
        },
      ],
    };

    const result = extractPdfTextWords(textContent, viewport);

    expect(result.hasUsableTextLayer).toBe(true);
    expect(result.confidence).toBe(100);
    expect(result.lines).toHaveLength(2);
    // Üstteki satır (y=760 PDF -> y≈164 px) ilk sırada gelmeli
    expect(result.lines[0].text).toBe('Ad Soyad: Ahmet Yılmaz');
    expect(result.lines[1].text).toBe('IBAN: TR330006100519786457841326');
    expect(result.words).toHaveLength(6);

    // Aynı satırdaki kelimelerin x koordinatları soldan sağa artmalı
    const line1Words = result.lines[0].words;
    for (let i = 0; i < line1Words.length; i += 1) {
      expect(line1Words[i].bbox.x1).toBeGreaterThan(line1Words[i].bbox.x0);
      expect(line1Words[i].bbox.y1).toBeGreaterThan(line1Words[i].bbox.y0);
      if (i > 0) {
        expect(line1Words[i].bbox.x0).toBeGreaterThanOrEqual(line1Words[i - 1].bbox.x1 - 1);
      }
    }
  });

  it('flags scanned/image-only PDFs with no usable text layer for Wasm OCR fallback', () => {
    const viewport = { width: 1000, height: 1400, scale: 2, transform: [2, 0, 0, -2, 0, 1400] };
    const emptyRes = extractPdfTextWords({ items: [] }, viewport);
    expect(emptyRes.hasUsableTextLayer).toBe(false);
    expect(emptyRes.words).toHaveLength(0);

    const tinyRes = extractPdfTextWords(
      { items: [{ str: '1', transform: [10, 0, 0, 10, 500, 30], width: 6, height: 10 }] },
      viewport
    );
    expect(tinyRes.hasUsableTextLayer).toBe(false);

    expect(groupWordsIntoLines([])).toEqual({ lines: [], fullText: '' });
  });
});
