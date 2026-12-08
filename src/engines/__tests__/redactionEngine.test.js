import { describe, expect, it } from 'vitest';
import {
  applyRedactionsToRgbaBuffer,
  collectPageRedactionBoxes,
  computeRedactionPadding,
  scaleBoxesToDimensions,
} from '../redactionEngine';

describe('redactionEngine (Irreversible Pixel Redaction)', () => {
  it('collects only enabled findings for the target page and scales coordinates accurately', () => {
    const findings = [
      {
        id: '1',
        pageNumber: 1,
        shortLabel: 'TCKN',
        enabled: true,
        boxes: [{ x0: 100, y0: 50, x1: 200, y1: 70 }],
      },
      {
        id: '2',
        pageNumber: 1,
        shortLabel: 'PERSON',
        enabled: false,
        boxes: [{ x0: 10, y0: 10, x1: 50, y1: 30 }],
      },
      {
        id: '3',
        pageNumber: 2,
        shortLabel: 'IBAN',
        enabled: true,
        boxes: [{ x0: 40, y0: 80, x1: 300, y1: 100 }],
      },
    ];

    const page1 = collectPageRedactionBoxes(findings, 1);
    expect(page1).toHaveLength(1);
    expect(page1[0].shortLabel).toBe('TCKN');

    const scaled = scaleBoxesToDimensions(page1, 500, 1000, 1000, 2000);
    expect(scaled[0].x0).toBe(200);
    expect(scaled[0].y0).toBe(100);
    expect(scaled[0].x1).toBe(400);
    expect(scaled[0].y1).toBe(140);
  });

  it('permanently overwrites RGBA pixels with #000000 inside black redaction boxes', () => {
    const width = 200;
    const height = 120;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);

    // Kutu içinde renkli "gizli metin" pikselleri çiz
    for (let y = 45; y < 65; y += 1) {
      for (let x = 60; x < 140; x += 1) {
        const idx = (y * width + x) * 4;
        rgba[idx] = 220;
        rgba[idx + 1] = 30;
        rgba[idx + 2] = 40;
        rgba[idx + 3] = 255;
      }
    }

    applyRedactionsToRgbaBuffer(
      rgba,
      width,
      height,
      [{ x0: 60, y0: 45, x1: 140, y1: 65 }],
      { style: 'black', paddingPx: 2 }
    );

    // Kutu içi pikseller geri döndürülemez biçimde saf siyah (0, 0, 0, 255) olmalı
    for (let y = 45; y < 65; y += 1) {
      for (let x = 60; x < 140; x += 1) {
        const idx = (y * width + x) * 4;
        expect(rgba[idx]).toBe(0);
        expect(rgba[idx + 1]).toBe(0);
        expect(rgba[idx + 2]).toBe(0);
        expect(rgba[idx + 3]).toBe(255);
      }
    }

    // Kutu dışındaki uzak piksel dokunulmamış beyaz kalmalı
    expect(rgba[0]).toBe(255);
    expect(rgba[1]).toBe(255);
    expect(rgba[2]).toBe(255);
  });

  it('destroys fine detail via block averaging in pixelate mode while preserving outside pixels', () => {
    const width = 160;
    const height = 100;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);

    // Kutu içinde 1 px siyah/beyaz yüksek kontrastlı dikey çizgiler (metin taklidi)
    for (let y = 30; y < 60; y += 1) {
      for (let x = 40; x < 120; x += 1) {
        const idx = (y * width + x) * 4;
        const val = x % 2 === 0 ? 10 : 245;
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }

    applyRedactionsToRgbaBuffer(
      rgba,
      width,
      height,
      [{ x0: 40, y0: 30, x1: 120, y1: 60 }],
      { style: 'pixelate', paddingPx: 0 }
    );

    // Mozaiklenen alanda komşu x=42 ve x=43 pikselleri aynı blok ortalamasına (~128) çökmüş olmalı
    const idxA = (40 * width + 42) * 4;
    const idxB = (40 * width + 43) * 4;
    expect(rgba[idxA]).toBe(rgba[idxB]);
    expect(rgba[idxA]).toBeGreaterThan(90);
    expect(rgba[idxA]).toBeLessThan(170);

    // Dış piksel beyaz kalmalı
    expect(rgba[0]).toBe(255);
  });

  it('applies conservative horizontal safety padding (padX) so leading and trailing glyphs stay covered', () => {
    // 26px yüksekliğinde dijital PDF satırı: padX = Math.max(3, Math.round(26 * 0.14)) = 4px
    const pad26 = computeRedactionPadding(26, 3);
    expect(pad26.padX).toBe(4);
    expect(pad26.padY).toBe(3);

    // 40px yüksekliğinde başlık: padX = Math.max(3, Math.round(40 * 0.14)) = 6px
    const pad40 = computeRedactionPadding(40, 3);
    expect(pad40.padX).toBe(6);
    expect(pad40.padY).toBe(3);

    const width = 120;
    const height = 80;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);

    applyRedactionsToRgbaBuffer(
      rgba,
      width,
      height,
      [{ x0: 30, y0: 20, x1: 90, y1: 46 }], // height = 26 -> padX = 4 -> [26..94]
      { style: 'black' }
    );

    // Sol güvenlik payındaki x=26 ve sağ güvenlik payındaki x=93 siyah olmalı
    const leftEdgeIdx = (30 * width + 26) * 4;
    const rightEdgeIdx = (30 * width + 93) * 4;
    expect(rgba[leftEdgeIdx]).toBe(0);
    expect(rgba[rightEdgeIdx]).toBe(0);

    // Güvenlik payının dışındaki x=25 beyaz kalmalı
    const outsideLeftIdx = (30 * width + 25) * 4;
    expect(rgba[outsideLeftIdx]).toBe(255);
  });
});
