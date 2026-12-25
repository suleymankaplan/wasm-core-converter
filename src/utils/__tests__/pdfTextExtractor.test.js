import { describe, expect, it } from 'vitest';
import {
  estimateCharWidthWeight,
  evaluatePdfTextLayerQuality,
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

    // Kısa fakat geçerli dijital metin katmanı (ör. resmi PDF 2.0 "HelloWorld" örneği) OCR'a düşmemeli
    const shortDigitalRes = extractPdfTextWords(
      { items: [{ str: 'HelloWorld', transform: [12, 0, 0, 12, 72, 720], width: 62, height: 12 }] },
      viewport
    );
    expect(shortDigitalRes.hasUsableTextLayer).toBe(true);
    expect(shortDigitalRes.fullText).toBe('HelloWorld');

    expect(groupWordsIntoLines([])).toEqual({ lines: [], fullText: '' });
  });

  it('uses proportional character width weights so narrow label prefixes do not shift PII x0 right', () => {
    const viewport = {
      width: 1190,
      height: 1684,
      scale: 2,
      transform: [2, 0, 0, -2, 0, 1684],
    };

    // Gerçek 12pt Helvetica ölçümleri: "T.C. Kimlik No: 10000000146" (x=50pt, width=156.73pt -> x0=100px, widthPx=313.46px)
    // Monospace varsayımı x0'ı ~286px'e kaydırır; gerçek Helvetica başlangıcı ~266.7px'tir.
    const textContent = {
      items: [
        {
          str: 'T.C. Kimlik No: 10000000146',
          transform: [12, 0, 0, 12, 50, 679],
          width: 156.73,
          height: 12,
        },
        {
          str: 'E-posta: mehmet.kaya@ornek.com.tr',
          transform: [12, 0, 0, 12, 50, 595],
          width: 198.91,
          height: 12,
        },
        {
          str: 'Adi Soyadi: Mehmet Kaya',
          transform: [12, 0, 0, 12, 50, 707],
          width: 138.06,
          height: 12,
        },
        {
          str: 'Kredi Karti: 4242 4242 4242 4242',
          transform: [12, 0, 0, 12, 50, 539],
          width: 179.45,
          height: 12,
        },
      ],
    };

    expect(estimateCharWidthWeight('i')).toBeLessThan(estimateCharWidthWeight('m'));
    expect(estimateCharWidthWeight(' ')).toBeLessThan(estimateCharWidthWeight('M'));
    expect(estimateCharWidthWeight('@')).toBeGreaterThan(estimateCharWidthWeight(':'));

    const result = extractPdfTextWords(textContent, viewport);

    const tcknWord = result.words.find((w) => w.text === '10000000146');
    const emailWord = result.words.find((w) => w.text === 'mehmet.kaya@ornek.com.tr');
    const nameWord = result.words.find((w) => w.text === 'Mehmet');
    const cardFirstWord = result.words.find((w) => w.text === '4242');

    // Her biri gerçek Helvetica x0'ının solunda/hizasında olmalı (ilk karakter açıkta kalmamalı)
    expect(tcknWord.bbox.x0).toBeLessThanOrEqual(268);
    expect(tcknWord.bbox.x0).toBeGreaterThanOrEqual(262);
    expect(emailWord.bbox.x0).toBeLessThanOrEqual(197);
    expect(emailWord.bbox.x0).toBeGreaterThanOrEqual(192);
    expect(nameWord.bbox.x0).toBeLessThanOrEqual(229);
    expect(nameWord.bbox.x0).toBeGreaterThanOrEqual(223);
    expect(cardFirstWord.bbox.x0).toBeLessThanOrEqual(226);
    expect(cardFirstWord.bbox.x0).toBeGreaterThanOrEqual(220);
  });

  it('merges Skia/Chrome kerning-split text runs into intact words while keeping real spaces', () => {
    const viewport = {
      width: 1190,
      height: 1684,
      scale: 2,
      transform: [2, 0, 0, -2, 0, 1684],
    };

    // Chrome/Skia PDF çıktısı: "WasmDoc — Projede" kerning parçalarına bölünmüş
    const textContent = {
      items: [
        { str: 'W', width: 17.52, height: 18, transform: [18, 0, 0, 18, 42.75, 778.92] },
        { str: 'a', width: 9.98, height: 18, transform: [18, 0, 0, 18, 58.79, 778.92] },
        { str: 'sm', width: 24.89, height: 18, transform: [18, 0, 0, 18, 68.47, 778.92] },
        { str: 'D', width: 12.75, height: 18, transform: [18, 0, 0, 18, 93.05, 778.92] },
        { str: 'o', width: 10.46, height: 18, transform: [18, 0, 0, 18, 105.5, 778.92] },
        { str: 'c', width: 9.94, height: 18, transform: [18, 0, 0, 18, 115.65, 778.92] },
        { str: ' ', width: 4.18, height: 0, transform: [18, 0, 0, 18, 125.59, 778.92] },
        { str: '—', width: 15.64, height: 18, transform: [18, 0, 0, 18, 128.73, 778.92] },
        { str: ' ', width: 4.18, height: 0, transform: [18, 0, 0, 18, 144.37, 778.92] },
        { str: 'P', width: 11.29, height: 18, transform: [18, 0, 0, 18, 147.51, 778.92] },
        { str: 'ro', width: 16.65, height: 18, transform: [18, 0, 0, 18, 158.5, 778.92] },
        { str: 'jede', width: 34.74, height: 18, transform: [18, 0, 0, 18, 174.83, 778.92] },
      ],
    };

    const result = extractPdfTextWords(textContent, viewport);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].text).toBe('WasmDoc — Projede');
    expect(result.words.map((w) => w.text)).toEqual(['WasmDoc', '—', 'Projede']);

    // Birleştirilen "WasmDoc" kutusu ilk parçanın x0'ı ile son parçanın x1'ini kapsamalı
    const wasmDocWord = result.words[0];
    expect(wasmDocWord.bbox.x0).toBe(Math.floor(42.75 * 2));
    expect(wasmDocWord.bbox.x1).toBe(Math.ceil((115.65 + 9.94) * 2));
  });

  it('merges close kerning runs in groupWordsIntoLines directly without merging space-separated words', () => {
    const grouped = groupWordsIntoLines([
      { text: 'Wa', confidence: 100, bbox: { x0: 100, y0: 40, x1: 124, y1: 62 } },
      { text: 'sm', confidence: 100, bbox: { x0: 125, y0: 40, x1: 150, y1: 62 } }, // gap=1px -> birleşmeli
      { text: 'Doc', confidence: 100, bbox: { x0: 162, y0: 40, x1: 196, y1: 62 } }, // gap=12px -> ayrı kelime
    ]);

    expect(grouped.lines).toHaveLength(1);
    expect(grouped.lines[0].text).toBe('Wasm Doc');
    expect(grouped.lines[0].words).toHaveLength(2);
    expect(grouped.lines[0].words[0].bbox).toEqual({ x0: 100, y0: 40, x1: 150, y1: 62 });
  });

  it('routes broken ToUnicode CMap, page-number-only, numeric tables, and math content accurately', () => {
    const vp = { width: 1190, height: 1684, scale: 2, transform: [2, 0, 0, -2, 0, 1684] };
    const mk = (texts) => ({
      items: texts.map((str, i) => ({
        str,
        width: Math.max(20, str.length * 7),
        height: 12,
        transform: [12, 0, 0, 12, 50, 740 - i * 20],
      })),
    });

    // 1) Sağlıklı Türkçe dijital metin -> dijital çıkarım
    const trDigital = extractPdfTextWords(mk(['T.C. Kimlik No: 19482736178', 'Adı Soyadı: Selin Karaca']), vp);
    expect(trDigital.hasUsableTextLayer).toBe(true);
    expect(trDigital.textLayerQuality.corruptedRatio).toBe(0);

    // 2) Tamamen bozuk CMap kontrol/PUA karakterleri (3+ kelime olsa bile!) -> OCR fallback
    const brokenControl = extractPdfTextWords(
      mk(['\u0003\u0007\u0014', '\u0002\u000f\u0011', '\u0001\u0005\u0012', '\u0004\u0008\u0013']),
      vp
    );
    expect(brokenControl.words.length).toBeGreaterThanOrEqual(3);
    expect(brokenControl.hasUsableTextLayer).toBe(false);
    expect(brokenControl.textLayerQuality.corruptedRatio).toBe(1);

    const brokenPua = extractPdfTextWords(mk(['\uE001\uE002\uE003', '\uFFFD\uFFFD\uFFFD', '\uE010\uE011']), vp);
    expect(brokenPua.hasUsableTextLayer).toBe(false);

    // 3) Yalnızca sayfa numarası -> OCR fallback
    expect(extractPdfTextWords(mk(['Sayfa 1 / 12']), vp).hasUsableTextLayer).toBe(false);
    expect(extractPdfTextWords(mk(['- 24 -']), vp).hasUsableTextLayer).toBe(false);
    expect(extractPdfTextWords(mk(['(1/2)']), vp).hasUsableTextLayer).toBe(false);

    // 4) Kısa fakat geçerli dijital metin -> dijital çıkarım
    expect(extractPdfTextWords(mk(['TCKN: 10000000146']), vp).hasUsableTextLayer).toBe(true);

    // 5) Sayısal tablo -> dijital çıkarım
    const numTable = extractPdfTextWords(mk(['100.50 | 200.75 | 301.25', '12/05/2026 | 4.500,00 TL']), vp);
    expect(numTable.hasUsableTextLayer).toBe(true);

    // 6) Matematiksel içerik -> gereksiz OCR'a düşmeme
    const mathContent = extractPdfTextWords(mk(['f(x) = ∑ x_i + α · β ≤ 100', 'lim(n→∞) a_n = 0.001']), vp);
    expect(mathContent.hasUsableTextLayer).toBe(true);

    // Doğrudan yardımcı fonksiyon kontrolü
    const q = evaluatePdfTextLayerQuality([{ text: '---' }, { text: '===' }, { text: ':::' }], '--- === :::');
    expect(q.hasUsableTextLayer).toBe(false);
    expect(q.alnumRatio).toBe(0);
  });

  it('flags CMap control-character corruption cleanly via code-point check', () => {
    const clean = evaluatePdfTextLayerQuality(
      [{ text: 'TCKN:' }, { text: '10000000146' }],
      'TCKN: 10000000146'
    );
    expect(clean.corruptedRatio).toBe(0);
    expect(clean.hasUsableTextLayer).toBe(true);

    const corruptedText = '\u0000\u0007\u000b\u000c\u001f\ufffd\ue001 ABCD';
    const corrupted = evaluatePdfTextLayerQuality([{ text: 'ABCD' }], corruptedText);
    expect(corrupted.corruptedRatio).toBeGreaterThan(0.15);
    expect(corrupted.hasUsableTextLayer).toBe(false);
  });
});
