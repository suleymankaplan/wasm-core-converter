import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { detectDocumentQuadCv, warpAndEnhanceCv } from '../opencvScanCore';
import { pointDistance } from '../../utils/scanGeometry';

let cv = null;

async function loadLocalOpenCvForTest() {
  const opencvUrl = new URL('../../../public/opencv/opencv.js', import.meta.url);
  const sourceText = readFileSync(opencvUrl, 'utf8');
  const host = {};
  const runner = new Function(
    'window',
    'module',
    'exports',
    'define',
    'importScripts',
    'process',
    'self',
    sourceText
  );
  runner.call(host, undefined, undefined, undefined, undefined, undefined, undefined, host);

  return new Promise((resolveCv, rejectCv) => {
    host.cv.then(
      (instance) => {
        if (typeof instance.then === 'function') {
          delete instance.then;
        }
        resolveCv(instance);
      },
      rejectCv
    );
  });
}

function pointInConvexQuad(px, py, quad) {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
    if (cross === 0) continue;
    const cur = cross > 0 ? 1 : -1;
    if (sign === 0) sign = cur;
    else if (sign !== cur) return false;
  }
  return true;
}

/**
 * Sentetik masaüstü arka planı üzerinde açılı (perspektif bozulmalı) ve isteğe bağlı
 * sol yarıda ağır gölgeli, metin çizgili belge görüntüsü üretir.
 */
function renderSyntheticDocument({
  width = 480,
  height = 640,
  quad,
  bgColor = [45, 52, 64],
  paperColor = [242, 240, 234],
  castShadow = false,
}) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      if (pointInConvexQuad(x, y, quad)) {
        // Sol yarıya doğru kademeli güçlü gölge simülasyonu (Retinex testi için)
        const shadowFactor = castShadow
          ? 0.45 + 0.55 * Math.min(1, Math.max(0, (x - width * 0.12) / (width * 0.72)))
          : 1;

        // Belge içine yatay koyu metin şeritleri ekle
        const isTextBand =
          y > height * 0.25 &&
          y < height * 0.75 &&
          x > width * 0.28 &&
          x < width * 0.72 &&
          y % 28 < 6;

        const baseR = isTextBand ? 28 : paperColor[0];
        const baseG = isTextBand ? 28 : paperColor[1];
        const baseB = isTextBand ? 32 : paperColor[2];

        rgba[idx] = Math.round(baseR * shadowFactor);
        rgba[idx + 1] = Math.round(baseG * shadowFactor);
        rgba[idx + 2] = Math.round(baseB * shadowFactor);
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = bgColor[0];
        rgba[idx + 1] = bgColor[1];
        rgba[idx + 2] = bgColor[2];
        rgba[idx + 3] = 255;
      }
    }
  }
  return { rgba, width, height };
}

function measureRegionLuma(rgba, width, x0, y0, x1, y1) {
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = (y * width + x) * 4;
      const luma = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      // Metin şeritlerini dışarıda bırakıp yalnızca kağıt zemin parlaklığını ölç
      if (luma > 70) {
        sum += luma;
        count += 1;
      }
    }
  }
  return count > 0 ? sum / count : 0;
}

describe('opencvScanCore (real OpenCV 4.12 WASM integration)', () => {
  beforeAll(async () => {
    cv = await loadLocalOpenCvForTest();
  }, 15000);

  it('accurately detects a tilted document quad using Canny + Douglas-Peucker', () => {
    const trueQuad = [
      { x: 96, y: 74 },
      { x: 392, y: 102 },
      { x: 422, y: 554 },
      { x: 64, y: 528 },
    ];

    const doc = renderSyntheticDocument({ quad: trueQuad });
    const res = detectDocumentQuadCv(cv, doc);

    expect(res.detected).toBe(true);
    expect(['canny_dp', 'hsv_fallback']).toContain(res.method);
    expect(res.confidence).toBeGreaterThan(0.7);
    expect(res.corners).toHaveLength(4);

    for (let i = 0; i < 4; i += 1) {
      expect(pointDistance(res.corners[i], trueQuad[i])).toBeLessThan(12);
    }
  });

  it('unwarps perspective and removes cast shadows via Retinex division normalization', () => {
    const trueQuad = [
      { x: 90, y: 80 },
      { x: 395, y: 105 },
      { x: 420, y: 555 },
      { x: 68, y: 530 },
    ];

    const shadowedDoc = renderSyntheticDocument({
      quad: trueQuad,
      castShadow: true,
    });

    const rawWarp = warpAndEnhanceCv(cv, shadowedDoc, trueQuad, {
      enhanceMode: 'warp_only',
      safetyShrink: true,
    });
    const colorScan = warpAndEnhanceCv(cv, shadowedDoc, trueQuad, {
      enhanceMode: 'scan_color',
      safetyShrink: true,
    });
    const bwScan = warpAndEnhanceCv(cv, shadowedDoc, trueQuad, {
      enhanceMode: 'scan_bw',
      safetyShrink: true,
    });

    expect(colorScan.width).toBe(rawWarp.width);
    expect(colorScan.height).toBe(rawWarp.height);
    expect(bwScan.width).toBe(rawWarp.width);

    // Gölge testi: sol kağıt kenarı ile sağ kağıt kenarı arasındaki parlaklık farkı
    const leftX0 = Math.round(rawWarp.width * 0.06);
    const leftX1 = Math.round(rawWarp.width * 0.22);
    const rightX0 = Math.round(rawWarp.width * 0.78);
    const rightX1 = Math.round(rawWarp.width * 0.94);
    const y0 = Math.round(rawWarp.height * 0.15);
    const y1 = Math.round(rawWarp.height * 0.85);

    const rawLeft = measureRegionLuma(rawWarp.rgba, rawWarp.width, leftX0, y0, leftX1, y1);
    const rawRight = measureRegionLuma(rawWarp.rgba, rawWarp.width, rightX0, y0, rightX1, y1);
    const rawShadowGap = Math.abs(rawRight - rawLeft);

    const enhancedLeft = measureRegionLuma(colorScan.rgba, colorScan.width, leftX0, y0, leftX1, y1);
    const enhancedRight = measureRegionLuma(
      colorScan.rgba,
      colorScan.width,
      rightX0,
      y0,
      rightX1,
      y1
    );
    const enhancedShadowGap = Math.abs(enhancedRight - enhancedLeft);

    const bwLeft = measureRegionLuma(bwScan.rgba, bwScan.width, leftX0, y0, leftX1, y1);
    const bwRight = measureRegionLuma(bwScan.rgba, bwScan.width, rightX0, y0, rightX1, y1);
    const bwShadowGap = Math.abs(bwRight - bwLeft);

    // Ham düzeltmede gölge farkı belirgin (> 65), Retinex sonrası çok ciddi düşmeli (< 25)
    expect(rawShadowGap).toBeGreaterThan(65);
    expect(enhancedShadowGap).toBeLessThan(25);
    expect(bwShadowGap).toBeLessThan(25);
    // Kağıt arka planı temiz beyaza yakın olmalı
    expect(enhancedLeft).toBeGreaterThan(210);
    expect(bwLeft).toBeGreaterThan(220);
  });

  it('returns safe manual fallback quad when no document boundary exists', () => {
    const width = 300;
    const height = 400;
    const blank = new Uint8ClampedArray(width * height * 4).fill(180);
    const res = detectDocumentQuadCv(cv, { rgba: blank, width, height });

    expect(res.detected).toBe(false);
    expect(res.method).toBe('fallback');
    expect(res.corners).toHaveLength(4);
    expect(res.corners[0].x).toBeGreaterThan(0);
    expect(res.corners[2].x).toBeLessThan(width);
  });

  it('warps cleanly when corners extend outside image boundaries for cropped document edges', () => {
    const doc = renderSyntheticDocument({
      width: 480,
      height: 640,
      quad: [
        { x: 50, y: 30 },
        { x: 430, y: 20 },
        { x: 515, y: 580 },
        { x: 25, y: 610 },
      ],
    });

    const outOfBoundsQuad = [
      { x: 50, y: 30 },
      { x: 430, y: -12 },
      { x: 515, y: 580 },
      { x: 25, y: 610 },
    ];

    const warped = warpAndEnhanceCv(cv, doc, outOfBoundsQuad, {
      enhanceMode: 'scan_color',
      safetyShrink: false,
    });
    expect(warped.width).toBeGreaterThan(400);
    expect(warped.height).toBeGreaterThan(500);
    expect(warped.rgba.length).toBe(warped.width * warped.height * 4);
  });

  it('elongates foreshortened steeply tilted documents automatically in auto aspect mode', () => {
    const steepQuad = [
      { x: 110, y: 120 },
      { x: 370, y: 120 },
      { x: 455, y: 360 },
      { x: 25, y: 360 },
    ];
    const doc = renderSyntheticDocument({
      width: 480,
      height: 640,
      quad: steepQuad,
    });

    const freeWarp = warpAndEnhanceCv(cv, doc, steepQuad, {
      enhanceMode: 'warp_only',
      aspectMode: 'free',
      safetyShrink: false,
    });
    const autoWarp = warpAndEnhanceCv(cv, doc, steepQuad, {
      enhanceMode: 'warp_only',
      aspectMode: 'auto',
      safetyShrink: false,
    });

    expect(freeWarp.width).toBeGreaterThan(freeWarp.height);
    expect(autoWarp.height).toBeGreaterThan(freeWarp.height * 1.4);
    expect(autoWarp.height).toBeGreaterThan(autoWarp.width);
  });
});
