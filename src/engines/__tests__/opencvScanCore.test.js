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

  it('preserves dark-blue ID banner and white text while flattening diagonal paper shadows in scan_color', () => {
    const width = 600;
    const height = 480;
    const rgba = new Uint8ClampedArray(width * height * 4);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        // Üstte koyu mavi kimlik kartı başlık şeridi rgb(30, 58, 138) + beyaz metin blokları
        const inBanner = y >= 20 && y < 104 && x >= 20 && x < width - 20;
        if (inBanner) {
          const isWhiteText = y >= 48 && y < 72 && x >= 56 && x < 360 && x % 16 < 8;
          rgba[idx] = isWhiteText ? 255 : 30;
          rgba[idx + 1] = isWhiteText ? 255 : 58;
          rgba[idx + 2] = isWhiteText ? 255 : 138;
          rgba[idx + 3] = 255;
        } else {
          // Beyaz kağıt gövdesinde sol-üst 245 -> sağ-alt 145 çapraz gölge + koyu metin şeritleri
          const t = (x / width + y / height) / 2;
          const paperVal = Math.round(245 - 100 * t);
          const isDarkText = y >= 180 && y < 380 && x >= 80 && x < 520 && y % 28 < 6;
          const val = isDarkText ? Math.round(24 * (paperVal / 245)) : paperVal;
          rgba[idx] = val;
          rgba[idx + 1] = val;
          rgba[idx + 2] = val;
          rgba[idx + 3] = 255;
        }
      }
    }

    const fullQuad = [
      { x: 0, y: 0 },
      { x: width - 1, y: 0 },
      { x: width - 1, y: height - 1 },
      { x: 0, y: height - 1 },
    ];

    const rawWarp = warpAndEnhanceCv(cv, { rgba, width, height }, fullQuad, {
      enhanceMode: 'warp_only',
      safetyShrink: false,
    });
    const colorScan = warpAndEnhanceCv(cv, { rgba, width, height }, fullQuad, {
      enhanceMode: 'scan_color',
      safetyShrink: false,
    });

    const measureAvgRgb = (buf, w, x0, y0, x1, y1) => {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * w + x) * 4;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
          n += 1;
        }
      }
      return {
        r: r / n,
        g: g / n,
        b: b / n,
        luma: (0.299 * r + 0.587 * g + 0.114 * b) / n,
      };
    };

    // (a) Çapraz kağıt gölgesi temizce düzlenmiş ve gölgedeki koyu metin keskin kalmış olmalı
    const rawBrightPaper = measureAvgRgb(rawWarp.rgba, rawWarp.width, 30, 120, 130, 170);
    const rawShadowPaper = measureAvgRgb(rawWarp.rgba, rawWarp.width, 460, 390, 570, 460);
    expect(rawBrightPaper.luma - rawShadowPaper.luma).toBeGreaterThan(60);

    const scanBrightPaper = measureAvgRgb(colorScan.rgba, colorScan.width, 30, 120, 130, 170);
    const scanShadowPaper = measureAvgRgb(colorScan.rgba, colorScan.width, 460, 390, 570, 460);
    expect(Math.abs(scanBrightPaper.luma - scanShadowPaper.luma)).toBeLessThan(20);
    expect(scanShadowPaper.luma).toBeGreaterThan(225);

    let minShadowTextLuma = 255;
    for (let y = 336; y < 342; y += 1) {
      for (let x = 200; x < 420; x += 1) {
        const i = (y * colorScan.width + x) * 4;
        const luma =
          0.299 * colorScan.rgba[i] +
          0.587 * colorScan.rgba[i + 1] +
          0.114 * colorScan.rgba[i + 2];
        if (luma < minShadowTextLuma) minShadowTextLuma = luma;
      }
    }
    expect(minShadowTextLuma).toBeLessThan(70);

    // (b) Koyu mavi kimlik başlığı beyaza patlamamalı; mavi tonunu ve koyuluğunu korumalı
    const bannerEmptyRight = measureAvgRgb(colorScan.rgba, colorScan.width, 400, 34, 560, 88);
    const bannerAboveText = measureAvgRgb(colorScan.rgba, colorScan.width, 70, 26, 350, 42);

    for (const region of [bannerEmptyRight, bannerAboveText]) {
      expect(region.luma).toBeLessThan(100);
      expect(region.b).toBeGreaterThan(region.r + 60);
      expect(region.b).toBeGreaterThan(region.g + 40);
      expect(region.r).toBeLessThan(65);
    }
    // Beyaz metin çevresi ile boş başlık bölgesi arasında parlak hale farkı olmamalı
    expect(Math.abs(bannerEmptyRight.luma - bannerAboveText.luma)).toBeLessThan(20);

    // Başlık içindeki beyaz metin parlak ve okunaklı kalmalı
    let maxBannerTextLuma = 0;
    for (let y = 52; y < 68; y += 1) {
      for (let x = 56; x < 360; x += 1) {
        const i = (y * colorScan.width + x) * 4;
        const luma =
          0.299 * colorScan.rgba[i] +
          0.587 * colorScan.rgba[i + 1] +
          0.114 * colorScan.rgba[i + 2];
        if (luma > maxBannerTextLuma) maxBannerTextLuma = luma;
      }
    }
    expect(maxBannerTextLuma).toBeGreaterThan(220);
  });

  it('detects already-flat white scanned pages as full-frame without cropping internal tables', () => {
    const width = 480;
    const height = 640;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(250);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;

    // Sayfa ortasında keskin siyah çerçeveli bir iç tablo kutusu çiz
    for (let y = 240; y <= 460; y += 1) {
      for (let x = 80; x <= 400; x += 1) {
        const isBorder = y <= 243 || y >= 457 || x <= 83 || x >= 397 || y === 300;
        if (isBorder) {
          const i = (y * width + x) * 4;
          rgba[i] = 20;
          rgba[i + 1] = 20;
          rgba[i + 2] = 24;
        }
      }
    }

    const result = detectDocumentQuadCv(cv, { rgba, width, height });
    expect(result.detected).toBe(true);
    expect(result.method).toBe('flat_document');
    expect(result.isFlatScan).toBe(true);
    expect(result.areaRatio).toBe(1);
    expect(result.corners[0]).toEqual({ x: 0, y: 0 });
    expect(result.corners[2]).toEqual({ x: width, y: height });
  });

  it('detects a small document (~6% area) on a contrasting surface instead of rejecting it', () => {
    const width = 600;
    const height = 800;
    // Yaklaşık 150x190 = 28500 px (~%5.9 alan)
    const gtQuad = [
      { x: 225, y: 300 },
      { x: 375, y: 305 },
      { x: 370, y: 495 },
      { x: 220, y: 490 },
    ];
    const { rgba } = renderSyntheticDocument({
      width,
      height,
      quad: gtQuad,
      bgColor: [115, 118, 122],
      paperColor: [246, 245, 242],
    });

    const result = detectDocumentQuadCv(cv, { rgba, width, height });
    expect(result.detected).toBe(true);
    expect(result.areaRatio).toBeGreaterThan(0.04);
    expect(result.areaRatio).toBeLessThan(0.12);
    for (let i = 0; i < 4; i += 1) {
      expect(pointDistance(result.corners[i], gtQuad[i])).toBeLessThan(20);
    }
  });

  it('detects a colored ID card on a light/bright background via border-contrast segmentation without flooding the frame', () => {
    const width = 480;
    const height = 640;
    const gtQuad = [
      { x: 110, y: 210 },
      { x: 370, y: 218 },
      { x: 365, y: 390 },
      { x: 105, y: 382 },
    ];
    // Açık gri/bej arka plan (kamera beyaz kutu simülasyonu) üzerinde mavi-pembe kart
    const { rgba } = renderSyntheticDocument({
      width,
      height,
      quad: gtQuad,
      bgColor: [208, 206, 200],
      paperColor: [148, 198, 224],
    });

    const result = detectDocumentQuadCv(cv, { rgba, width, height });
    expect(result.detected).toBe(true);
    expect(result.areaRatio).toBeLessThan(0.4);
    for (let i = 0; i < 4; i += 1) {
      expect(pointDistance(result.corners[i], gtQuad[i])).toBeLessThan(22);
    }
  });

  it('locks onto the paper quad rather than horizontal wood-grain texture lines on a striped desk', () => {
    const width = 480;
    const height = 640;
    const gtQuad = [
      { x: 105, y: 120 },
      { x: 375, y: 128 },
      { x: 385, y: 525 },
      { x: 95, y: 518 },
    ];
    const { rgba } = renderSyntheticDocument({
      width,
      height,
      quad: gtQuad,
      bgColor: [122, 104, 82],
      paperColor: [236, 235, 232],
    });

    // Kağıt dışındaki masa yüzeyine yüksek kontrastlı yatay ahşap damar çizgileri ekle
    for (let y = 0; y < height; y += 1) {
      const grain = Math.round(Math.sin(y * 0.65) * 28 + Math.cos(y * 0.21) * 16);
      for (let x = 0; x < width; x += 1) {
        if (pointInConvexQuad(x, y, gtQuad)) continue;
        const i = (y * width + x) * 4;
        rgba[i] = Math.max(0, Math.min(255, rgba[i] + grain));
        rgba[i + 1] = Math.max(0, Math.min(255, rgba[i + 1] + grain));
        rgba[i + 2] = Math.max(0, Math.min(255, rgba[i + 2] + Math.round(grain * 0.8)));
      }
    }

    const result = detectDocumentQuadCv(cv, { rgba, width, height });
    expect(result.detected).toBe(true);
    for (let i = 0; i < 4; i += 1) {
      expect(pointDistance(result.corners[i], gtQuad[i])).toBeLessThan(20);
    }
  });

  it('retains a heavily shadowed white paper corner on a warm desk via low-saturation shadow cue', () => {
    const width = 480;
    const height = 640;
    const gtQuad = [
      { x: 95, y: 110 },
      { x: 385, y: 115 },
      { x: 390, y: 530 },
      { x: 90, y: 525 },
    ];
    const { rgba } = renderSyntheticDocument({
      width,
      height,
      quad: gtQuad,
      bgColor: [132, 108, 82],
      paperColor: [238, 238, 236],
    });

    // Sağ üst köşeye yoğun nötr gölge düşür (V ≈ 115, düşük S korunur)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (x > 250 && y < 230 && x - 250 > (y - 100) * 0.7) {
          const i = (y * width + x) * 4;
          rgba[i] = Math.round(rgba[i] * 0.48);
          rgba[i + 1] = Math.round(rgba[i + 1] * 0.48);
          rgba[i + 2] = Math.round(rgba[i + 2] * 0.49);
        }
      }
    }

    const result = detectDocumentQuadCv(cv, { rgba, width, height });
    expect(result.detected).toBe(true);
    // Sağ üst köşe (index 1) gölgeden kesilmeden gerçek köşeye yakın kalmalı
    expect(pointDistance(result.corners[1], gtQuad[1])).toBeLessThan(25);
  });

  it('detects monochrome flatbed scans with a thin dark photocopy edge border as full-frame without over-cropping', () => {
    const width = 480;
    const height = 640;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        // Sol kenarda 3 px ince fotokopi kenar şeridi + içeride metin satırları
        const isEdgeStrip = x < 3;
        const isText = x > 60 && x < 420 && y > 80 && y < 560 && y % 26 < 5;
        const val = isEdgeStrip ? 35 : isText ? 25 : 228;
        rgba[i] = val;
        rgba[i + 1] = val;
        rgba[i + 2] = val;
        rgba[i + 3] = 255;
      }
    }

    const result = detectDocumentQuadCv(cv, { rgba, width, height });
    expect(result.detected).toBe(true);
    expect(result.method).toBe('flat_document');
    expect(result.areaRatio).toBe(1);
  });

  it('bridges an indented thumb/edge shadow via convexHull to preserve the full perspective quad', () => {
    const width = 480;
    const height = 640;
    const gtQuad = [
      { x: 100, y: 105 },
      { x: 380, y: 112 },
      { x: 395, y: 530 },
      { x: 85, y: 525 },
    ];
    const { rgba } = renderSyntheticDocument({
      width,
      height,
      quad: gtQuad,
      bgColor: [128, 92, 62],
      paperColor: [240, 238, 234],
    });

    // Sağ kenar ortasında kağıdın içine taşan küçük parmak/nesne girintisi simüle et
    for (let y = 270; y < 350; y += 1) {
      for (let x = 355; x < 410; x += 1) {
        const dx = (x - 392) / 36;
        const dy = (y - 310) / 34;
        if (dx * dx + dy * dy <= 1) {
          const i = (y * width + x) * 4;
          rgba[i] = 132;
          rgba[i + 1] = 94;
          rgba[i + 2] = 66;
        }
      }
    }

    const result = detectDocumentQuadCv(cv, { rgba, width, height });
    expect(result.detected).toBe(true);
    for (let i = 0; i < 4; i += 1) {
      expect(pointDistance(result.corners[i], gtQuad[i])).toBeLessThan(25);
    }
  });
});
