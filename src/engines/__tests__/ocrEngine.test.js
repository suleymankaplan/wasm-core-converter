import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createWorker, OEM } from 'tesseract.js';
import {
  computeOcrProcessingDimensions,
  getTesseractLocalPaths,
  normalizeOcrLanguage,
  normalizeTesseractBlocks,
  rescaleNormalizedOcrResult,
} from '../ocrEngine';

// 5x7 yüksek kontrastlı piksel font (sentetik çevrimdışı OCR testi için)
const FONT_5X7 = {
  'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function renderTextToBmpBuffer(text, scale = 8) {
  const padX = 40;
  const padY = 40;
  const charStep = 7 * scale;
  const width = padX * 2 + text.length * charStep;
  const height = padY * 2 + 7 * scale;

  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowStride * height;
  const fileSize = 54 + pixelBytes;
  const buf = new Uint8Array(fileSize);
  const view = new DataView(buf.buffer);

  // BMP Header (24-bit uncompressed)
  buf[0] = 0x42; // 'B'
  buf[1] = 0x4d; // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelBytes, true);

  // Beyaz arka plan
  buf.fill(255, 54);

  const setBlack = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const bmpRow = height - 1 - y;
    const off = 54 + bmpRow * rowStride + x * 3;
    buf[off] = 15;
    buf[off + 1] = 15;
    buf[off + 2] = 15;
  };

  for (let i = 0; i < text.length; i += 1) {
    const glyph = FONT_5X7[text[i]] || FONT_5X7[' '];
    const ox = padX + i * charStep;
    for (let gy = 0; gy < 7; gy += 1) {
      for (let gx = 0; gx < 5; gx += 1) {
        if (glyph[gy][gx] === '1') {
          for (let dy = 0; dy < scale; dy += 1) {
            for (let dx = 0; dx < scale; dx += 1) {
              setBlack(ox + gx * scale + dx, padY + gy * scale + dy);
            }
          }
        }
      }
    }
  }

  return { buffer: buf, width, height };
}

describe('ocrEngine (Zero-CDN Local Tesseract.wasm SIMD)', () => {
  it('normalizes supported OCR language codes and resolves strictly local same-origin paths', () => {
    expect(normalizeOcrLanguage('tur')).toBe('tur');
    expect(normalizeOcrLanguage('eng')).toBe('eng');
    expect(normalizeOcrLanguage('tur+eng')).toBe('tur+eng');
    expect(normalizeOcrLanguage('invalid')).toBe('tur');

    const paths = getTesseractLocalPaths();
    expect(paths.workerPath).not.toMatch(/cdn\.jsdelivr|unpkg/i);
    expect(paths.corePath).not.toMatch(/cdn\.jsdelivr|unpkg/i);
    expect(paths.langPath).not.toMatch(/cdn\.jsdelivr|unpkg/i);
    expect(paths.workerPath).toContain('tesseract/worker.min.js');
    expect(paths.corePath).toContain('tesseract/core');
    expect(paths.langPath).toContain('tesseract/lang-data');
  });

  it('verifies all staged offline Tesseract worker, LSTM/SIMD cores, and TR/EN traineddata exist locally', () => {
    const requiredFiles = [
      '../../../public/tesseract/worker.min.js',
      '../../../public/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js',
      '../../../public/tesseract/core/tesseract-core-simd-lstm.wasm.js',
      '../../../public/tesseract/core/tesseract-core-lstm.wasm.js',
      '../../../public/tesseract/lang-data/tur.traineddata.gz',
      '../../../public/tesseract/lang-data/eng.traineddata.gz',
    ];

    for (const rel of requiredFiles) {
      const absPath = fileURLToPath(new URL(rel, import.meta.url));
      expect(existsSync(absPath)).toBe(true);
      expect(statSync(absPath).size).toBeGreaterThan(50 * 1024);
    }
  });

  it('flattens Tesseract v7 nested blocks into clamped word and line bounding boxes', () => {
    const mockData = {
      text: 'TCKN 12345678901\n',
      confidence: 92.46,
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  text: 'TCKN 12345678901',
                  confidence: 92.5,
                  bbox: { x0: 20, y0: 40, x1: 310, y1: 72 },
                  words: [
                    { text: 'TCKN', confidence: 95.12, bbox: { x0: -5, y0: 40, x1: 100, y1: 70 } },
                    { text: '   ', confidence: 0, bbox: { x0: 100, y0: 40, x1: 110, y1: 70 } },
                    {
                      text: '12345678901',
                      confidence: 89.84,
                      bbox: { x0: 120, y0: 42, x1: 500, y1: 72 },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const parsed = normalizeTesseractBlocks(mockData, 400, 200);
    expect(parsed.text).toBe('TCKN 12345678901');
    expect(parsed.confidence).toBe(92.5);
    expect(parsed.words).toHaveLength(2);
    expect(parsed.words[0]).toEqual({
      text: 'TCKN',
      confidence: 95.1,
      bbox: { x0: 0, y0: 40, x1: 100, y1: 70 },
    });
    expect(parsed.words[1].bbox.x1).toBe(400); // width sınırına kırpıldı
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.lines[0].words).toHaveLength(2);
  });

  it('upscales low-resolution scans up to 2x within maxEdge ceiling and rescales bboxes back cleanly', () => {
    const narrow = computeOcrProcessingDimensions(460, 900, 2400);
    expect(narrow.wasUpscaled).toBe(true);
    expect(narrow.width).toBe(920);
    expect(narrow.height).toBe(1800);
    expect(narrow.scaleX).toBe(2);
    expect(narrow.scaleY).toBe(2);

    const hiRes = computeOcrProcessingDimensions(1800, 2200, 2400);
    expect(hiRes.wasUpscaled).toBe(false);
    expect(hiRes.wasResized).toBe(false);
    expect(hiRes.scaleX).toBe(1);

    const rescaled = rescaleNormalizedOcrResult(
      {
        text: 'HELLO',
        confidence: 90,
        words: [{ text: 'HELLO', confidence: 90, bbox: { x0: 100, y0: 200, x1: 300, y1: 240 } }],
        lines: [
          {
            text: 'HELLO',
            confidence: 90,
            bbox: { x0: 100, y0: 200, x1: 300, y1: 240 },
            words: [{ text: 'HELLO', confidence: 90, bbox: { x0: 100, y0: 200, x1: 300, y1: 240 } }],
          },
        ],
      },
      2,
      2,
      460,
      900
    );
    expect(rescaled.words[0].bbox).toEqual({ x0: 50, y0: 100, x1: 150, y1: 120 });
    expect(rescaled.lines[0].bbox).toEqual({ x0: 50, y0: 100, x1: 150, y1: 120 });
  });

  it('filters low-confidence speckle, punctuation-line, and border hallucinations while preserving valid words', () => {
    const noisyData = {
      text: '. , | fi Yr\nNAME: GEORGE R. TELFORD | Ea\n',
      confidence: 55,
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  text: '. , | fi Yr',
                  confidence: 28,
                  bbox: { x0: 10, y0: 10, x1: 200, y1: 30 },
                  words: [
                    { text: '.', confidence: 35, bbox: { x0: 10, y0: 12, x1: 14, y1: 16 } },
                    { text: '|', confidence: 40, bbox: { x0: 20, y0: 10, x1: 23, y1: 30 } },
                    { text: 'fi', confidence: 31, bbox: { x0: 40, y0: 10, x1: 54, y1: 28 } },
                    { text: 'Yr', confidence: 29, bbox: { x0: 70, y0: 10, x1: 88, y1: 28 } },
                  ],
                },
                {
                  text: 'NAME: GEORGE R. TELFORD | Ea',
                  confidence: 78,
                  bbox: { x0: 10, y0: 60, x1: 400, y1: 90 },
                  words: [
                    { text: 'NAME:', confidence: 92, bbox: { x0: 10, y0: 60, x1: 80, y1: 88 } },
                    { text: 'GEORGE', confidence: 91, bbox: { x0: 90, y0: 60, x1: 180, y1: 88 } },
                    { text: 'R.', confidence: 76, bbox: { x0: 190, y0: 60, x1: 210, y1: 88 } },
                    { text: 'TELFORD', confidence: 93, bbox: { x0: 220, y0: 60, x1: 330, y1: 88 } },
                    { text: '|', confidence: 88, bbox: { x0: 340, y0: 60, x1: 344, y1: 88 } },
                    { text: 'Ea', confidence: 34, bbox: { x0: 360, y0: 60, x1: 382, y1: 88 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const parsed = normalizeTesseractBlocks(noisyData, 500, 200);
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.text).toBe('NAME: GEORGE R. TELFORD');
    expect(parsed.words.map((w) => w.text)).toEqual(['NAME:', 'GEORGE', 'R.', 'TELFORD']);
    expect(parsed.rawWords.length).toBeGreaterThan(parsed.words.length);
  });

  it('protects split low-confidence email and PII tokens before noise filtering while preserving rawWords', () => {
    const splitEmailData = {
      text: 'E-posta: elif. arslan © kurumsal-ornek .com\n| Yr',
      confidence: 52,
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  text: 'E-posta: elif. arslan © kurumsal-ornek .com',
                  confidence: 45,
                  bbox: { x0: 10, y0: 20, x1: 480, y1: 48 },
                  words: [
                    { text: 'E-posta:', confidence: 88, bbox: { x0: 10, y0: 20, x1: 90, y1: 48 } },
                    { text: 'elif.', confidence: 24, bbox: { x0: 96, y0: 20, x1: 140, y1: 48 } },
                    { text: 'arslan', confidence: 14, bbox: { x0: 146, y0: 20, x1: 210, y1: 48 } },
                    { text: '©', confidence: 12, bbox: { x0: 214, y0: 20, x1: 230, y1: 48 } },
                    { text: 'kurumsal-ornek', confidence: 15, bbox: { x0: 236, y0: 20, x1: 390, y1: 48 } },
                    { text: '.com', confidence: 16, bbox: { x0: 394, y0: 20, x1: 450, y1: 48 } },
                  ],
                },
                {
                  text: '| Yr',
                  confidence: 22,
                  bbox: { x0: 10, y0: 80, x1: 90, y1: 100 },
                  words: [
                    { text: '|', confidence: 80, bbox: { x0: 10, y0: 80, x1: 14, y1: 100 } },
                    { text: 'Yr', confidence: 25, bbox: { x0: 30, y0: 80, x1: 60, y1: 100 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const parsed = normalizeTesseractBlocks(splitEmailData, 500, 200);
    expect(parsed.lines).toHaveLength(1);
    expect(parsed.text).toBe('E-posta: elif. arslan © kurumsal-ornek .com');
    expect(parsed.protectedPiiWordCount).toBeGreaterThanOrEqual(4);
    expect(parsed.rawLines).toHaveLength(2);
    expect(parsed.rawWords).toHaveLength(8);
  });

  it('M5: protects low-conf IBAN prefix, trailing phone digits, and Turkish OCR email tokens, and rescales rawWords/rawLines', () => {
    const trData = {
      text: 'TRS51 0003 2097 0913 8689 5880 07\n490 536 117 74 14\nleyla.demirelÖdev-ornek.com.tr\n| Yr . fi',
      confidence: 45,
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  text: 'TRS51 0003 2097 0913 8689 5880 07',
                  confidence: 65,
                  bbox: { x0: 10, y0: 20, x1: 420, y1: 44 },
                  words: [
                    { text: 'TRS51', confidence: 15, bbox: { x0: 10, y0: 20, x1: 68, y1: 44 } },
                    { text: '0003', confidence: 92, bbox: { x0: 74, y0: 20, x1: 120, y1: 44 } },
                    { text: '2097', confidence: 92, bbox: { x0: 126, y0: 20, x1: 172, y1: 44 } },
                    { text: '0913', confidence: 92, bbox: { x0: 178, y0: 20, x1: 224, y1: 44 } },
                    { text: '8689', confidence: 92, bbox: { x0: 230, y0: 20, x1: 276, y1: 44 } },
                    { text: '5880', confidence: 92, bbox: { x0: 282, y0: 20, x1: 328, y1: 44 } },
                    { text: '07', confidence: 49, bbox: { x0: 334, y0: 20, x1: 360, y1: 44 } },
                  ],
                },
                {
                  text: '490 536 117 74 14',
                  confidence: 70,
                  bbox: { x0: 10, y0: 60, x1: 240, y1: 84 },
                  words: [
                    { text: '490', confidence: 85, bbox: { x0: 10, y0: 60, x1: 45, y1: 84 } },
                    { text: '536', confidence: 90, bbox: { x0: 52, y0: 60, x1: 88, y1: 84 } },
                    { text: '117', confidence: 90, bbox: { x0: 94, y0: 60, x1: 130, y1: 84 } },
                    { text: '74', confidence: 88, bbox: { x0: 136, y0: 60, x1: 162, y1: 84 } },
                    { text: '14', confidence: 30, bbox: { x0: 168, y0: 60, x1: 194, y1: 84 } },
                  ],
                },
                {
                  text: 'leyla.demirelÖdev-ornek.com.tr',
                  confidence: 7,
                  bbox: { x0: 10, y0: 100, x1: 320, y1: 124 },
                  words: [
                    { text: 'leyla.demirelÖdev-ornek.com.tr', confidence: 7, bbox: { x0: 10, y0: 100, x1: 320, y1: 124 } },
                  ],
                },
                {
                  text: '| Yr . fi',
                  confidence: 20,
                  bbox: { x0: 10, y0: 150, x1: 90, y1: 170 },
                  words: [
                    { text: '|', confidence: 80, bbox: { x0: 10, y0: 150, x1: 14, y1: 170 } },
                    { text: 'Yr', confidence: 20, bbox: { x0: 20, y0: 150, x1: 40, y1: 170 } },
                    { text: '.', confidence: 20, bbox: { x0: 44, y0: 150, x1: 48, y1: 170 } },
                    { text: 'fi', confidence: 22, bbox: { x0: 54, y0: 150, x1: 72, y1: 170 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const parsed = normalizeTesseractBlocks(trData, 500, 200);
    const texts = parsed.words.map((w) => w.text);
    expect(texts).toContain('TRS51');
    expect(texts).toContain('14');
    expect(texts).toContain('leyla.demirelÖdev-ornek.com.tr');
    expect(texts).not.toContain('Yr');
    expect(texts).not.toContain('fi');

    const rescaled = rescaleNormalizedOcrResult(
      {
        text: 'A',
        confidence: 90,
        words: [{ text: 'A', confidence: 90, bbox: { x0: 20, y0: 40, x1: 60, y1: 80 } }],
        lines: [{ text: 'A', confidence: 90, bbox: { x0: 20, y0: 40, x1: 60, y1: 80 }, words: [{ text: 'A', confidence: 90, bbox: { x0: 20, y0: 40, x1: 60, y1: 80 } }] }],
        rawWords: [{ text: 'A', confidence: 90, bbox: { x0: 20, y0: 40, x1: 60, y1: 80 } }],
        rawLines: [{ text: 'A', confidence: 90, bbox: { x0: 20, y0: 40, x1: 60, y1: 80 }, words: [{ text: 'A', confidence: 90, bbox: { x0: 20, y0: 40, x1: 60, y1: 80 } }] }],
      },
      2,
      2,
      250,
      100
    );
    expect(rescaled.rawWords[0].bbox).toEqual({ x0: 10, y0: 20, x1: 30, y1: 40 });
    expect(rescaled.rawLines[0].bbox).toEqual({ x0: 10, y0: 20, x1: 30, y1: 40 });
  });

  it('runs real offline Tesseract.wasm recognition using local tur.traineddata.gz and returns word bboxes', async () => {
    const localLangDir = fileURLToPath(new URL('../../../public/tesseract/lang-data', import.meta.url));
    const { buffer, width, height } = renderTextToBmpBuffer('TEST BELGE', 8);

    const worker = await createWorker('tur', OEM.LSTM_ONLY, {
      langPath: localLangDir,
      gzip: true,
      cacheMethod: 'none',
    });

    try {
      const result = await worker.recognize(buffer, {}, { text: true, blocks: true });
      const parsed = normalizeTesseractBlocks(result.data, width, height);

      expect(parsed.text).toMatch(/TEST/i);
      expect(parsed.text).toMatch(/BELGE/i);
      expect(parsed.words.length).toBeGreaterThanOrEqual(2);
      expect(parsed.confidence).toBeGreaterThan(50);

      for (const word of parsed.words) {
        expect(word.bbox.x1).toBeGreaterThan(word.bbox.x0);
        expect(word.bbox.y1).toBeGreaterThan(word.bbox.y0);
      }
    } finally {
      await worker.terminate();
    }
  }, 20000);
});
