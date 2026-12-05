import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CORNER_OVERSCAN_RATIO,
  SCAN_ASPECT_RATIOS,
  applySafetyShrink,
  clampCorner,
  computeCornerOverscanPadding,
  computePolygonArea,
  computeSafeDimensions,
  computeWarpedDimensions,
  createDefaultQuad,
  denormalizeCorners,
  estimateProjectiveAspectRatio,
  isConvexQuad,
  isCornerOutsideBounds,
  normalizeCorners,
  orderQuadCorners,
  validateDocumentQuad,
} from '../scanGeometry';

describe('scanGeometry utilities', () => {
  it('enforces 32-bit Wasm memory ceiling while preserving aspect ratio', () => {
    const small = computeSafeDimensions(1200, 1600, 2400);
    expect(small).toEqual({ width: 1200, height: 1600, scale: 1, wasDownscaled: false });

    // 48 MP mobil fotoğrafı (8000x6000) güvenli 2400 px uzun kenara ölçekle
    const huge = computeSafeDimensions(8000, 6000, 2400);
    expect(huge.width).toBe(2400);
    expect(huge.height).toBe(1800);
    expect(huge.scale).toBeCloseTo(0.3, 4);
    expect(huge.wasDownscaled).toBe(true);

    expect(() => computeSafeDimensions(0, 100)).toThrow();
  });

  it('orders shuffled and tilted 4-corner quads strictly into [TL, TR, BR, BL]', () => {
    const tl = { x: 110, y: 80 };
    const tr = { x: 520, y: 120 };
    const br = { x: 490, y: 710 };
    const bl = { x: 75, y: 660 };

    // Rastgele karıştırılmış sıra
    const ordered = orderQuadCorners([br, tl, bl, tr]);
    expect(ordered).toEqual([tl, tr, br, bl]);
  });

  it('validates convex document quads and rejects concave or tiny polygons', () => {
    const validQuad = [
      { x: 100, y: 100 },
      { x: 500, y: 110 },
      { x: 490, y: 700 },
      { x: 90, y: 680 },
    ];
    const ok = validateDocumentQuad(validQuad, 600, 800);
    expect(ok.valid).toBe(true);
    expect(ok.confidence).toBeGreaterThan(0.75);
    expect(ok.areaRatio).toBeGreaterThan(0.45);
    expect(isConvexQuad(ok.ordered)).toBe(true);

    // Papyon (kendini kesen) veya içbükey çokgen reddedilmeli
    const bowTie = [
      { x: 100, y: 100 },
      { x: 500, y: 700 },
      { x: 500, y: 100 },
      { x: 100, y: 700 },
    ];
    expect(isConvexQuad(bowTie)).toBe(false);

    // Çok küçük gürültü konturu (< %8 alan) reddedilmeli
    const tiny = [
      { x: 10, y: 10 },
      { x: 40, y: 10 },
      { x: 40, y: 40 },
      { x: 10, y: 40 },
    ];
    expect(validateDocumentQuad(tiny, 600, 800).valid).toBe(false);
  });

  it('applies Gagan et al. Safety Shrink inward toward centroid', () => {
    const rect = [
      { x: 100, y: 100 },
      { x: 500, y: 100 },
      { x: 500, y: 700 },
      { x: 100, y: 700 },
    ];
    const shrunk = applySafetyShrink(rect, 0.02);
    expect(computePolygonArea(shrunk)).toBeLessThan(computePolygonArea(rect));
    expect(shrunk[0].x).toBeGreaterThan(100);
    expect(shrunk[0].y).toBeGreaterThan(100);
    expect(shrunk[2].x).toBeLessThan(500);
    expect(shrunk[2].y).toBeLessThan(700);
  });

  it('computes warped dimensions, default quads, clamping, and normalized round-trips', () => {
    const quad = [
      { x: 80, y: 60 },
      { x: 480, y: 80 },
      { x: 500, y: 680 },
      { x: 60, y: 660 },
    ];
    const dims = computeWarpedDimensions(quad, 2400);
    expect(dims.width).toBeGreaterThan(390);
    expect(dims.height).toBeGreaterThan(590);

    const def = createDefaultQuad(1000, 800, 0.05);
    expect(def[0]).toEqual({ x: 50, y: 40 });
    expect(def[2]).toEqual({ x: 950, y: 760 });

    const norm = normalizeCorners(def, 1000, 800);
    const denorm = denormalizeCorners(norm, 1000, 800);
    expect(denorm[0].x).toBeCloseTo(50, 5);
    expect(denorm[2].y).toBeCloseTo(760, 5);

    expect(clampCorner({ x: -20, y: 9999 }, 600, 800)).toEqual({ x: 0, y: 800 });
  });

  it('supports overscan clamping and detects out-of-bounds extrapolated corners', () => {
    const pad = computeCornerOverscanPadding(768, 1024, DEFAULT_CORNER_OVERSCAN_RATIO);
    expect(pad.padX).toBe(Math.round(1024 * DEFAULT_CORNER_OVERSCAN_RATIO));
    expect(pad.padY).toBe(pad.padX);

    // İzin verilen taşma sınırı içindeki fotoğraf dışı köşeler korunmalı
    const nearOutside = clampCorner({ x: 820, y: -30 }, 768, 1024, pad);
    expect(nearOutside).toEqual({ x: 820, y: -30 });
    expect(isCornerOutsideBounds(nearOutside, 768, 1024)).toBe(true);
    expect(isCornerOutsideBounds({ x: 100, y: 100 }, 768, 1024)).toBe(false);

    // Aşırı uzak koordinatlar overscan sınırına kırpılmalı
    const farOutside = clampCorner({ x: -9999, y: 9999 }, 768, 1024, pad);
    expect(farOutside).toEqual({ x: -pad.padX, y: 1024 + pad.padY });

    // Sayısal oran parametresiyle de çalışmalı
    expect(clampCorner({ x: -50, y: 900 }, 600, 800, 0.2)).toEqual({ x: -50, y: 900 });
    expect(clampCorner({ x: -500, y: 2000 }, 600, 800, 0.2)).toEqual({ x: -120, y: 960 });
  });

  it('recovers true 3D portrait aspect ratio on steeply pitched documents (Zhang & He)', () => {
    // 900x1200 görüntüde ~55-60 derece eğik (dikey kısalmalı) spiral defter köşeleri
    const steepQuad = [
      { x: 194, y: 185 },
      { x: 626, y: 180 },
      { x: 860, y: 580 },
      { x: 52, y: 624 },
    ];

    const estAspect = estimateProjectiveAspectRatio(steepQuad, 900, 1200);
    expect(estAspect).not.toBeNull();
    // Gerçek A5/A4 dikey defter oranı ~0.707; 2B oran ~1.75 yerine dikey (< 0.85) dönmeli
    expect(estAspect).toBeGreaterThan(0.6);
    expect(estAspect).toBeLessThan(0.82);

    const dimsFree = computeWarpedDimensions(steepQuad, 2400, {
      imageWidth: 900,
      imageHeight: 1200,
      aspectMode: 'free',
    });
    const dimsAuto = computeWarpedDimensions(steepQuad, 2400, {
      imageWidth: 900,
      imageHeight: 1200,
      aspectMode: 'auto',
    });

    // 2B mod basık yatay kalırken, otomatik 3B mod dikey belgeye uzatmalı
    expect(dimsFree.width).toBeGreaterThan(dimsFree.height);
    expect(dimsAuto.height).toBeGreaterThan(dimsAuto.width);
    expect(dimsAuto.width).toBe(dimsFree.width);

    // Sabit ön ayar oranları tam uyumlu olmalı
    const dimsA4 = computeWarpedDimensions(steepQuad, 2400, {
      imageWidth: 900,
      imageHeight: 1200,
      aspectMode: 'a4_portrait',
    });
    expect(dimsA4.width / dimsA4.height).toBeCloseTo(SCAN_ASPECT_RATIOS.a4_portrait, 2);

    const dimsId = computeWarpedDimensions(steepQuad, 2400, {
      imageWidth: 900,
      imageHeight: 1200,
      aspectMode: 'id_card',
    });
    expect(dimsId.width / dimsId.height).toBeCloseTo(SCAN_ASPECT_RATIOS.id_card, 2);

    // Tepeden (perspektifsiz) çekilmiş dikdörtgen doğal oranını korumalı
    const flatRect = [
      { x: 150, y: 100 },
      { x: 750, y: 100 },
      { x: 750, y: 900 },
      { x: 150, y: 900 },
    ];
    const flatAspect = estimateProjectiveAspectRatio(flatRect, 900, 1000);
    expect(flatAspect).toBeCloseTo(600 / 800, 2);
  });

  it('solves focal length directly in 2-point perspective (pitch + yaw)', () => {
    // Gerçek 3B dikdörtgeni (W=210, H=297 -> ratio=0.7071) kamera matrisiyle (f=1000) projekte et
    const imgW = 1000;
    const imgH = 1200;
    const f = 1000;
    const pitch = (35 * Math.PI) / 180;
    const yaw = (28 * Math.PI) / 180;

    const project = (X, Y) => {
      // Önce X etrafında pitch, sonra Y etrafında yaw
      const y1 = Y * Math.cos(pitch);
      const z1 = Y * Math.sin(pitch);
      const x2 = X * Math.cos(yaw) + z1 * Math.sin(yaw);
      const z2 = -X * Math.sin(yaw) + z1 * Math.cos(yaw) + 600;
      return { x: imgW / 2 + (f * x2) / z2, y: imgH / 2 + (f * y1) / z2 };
    };

    const projectedQuad = [
      project(-105, -148.5),
      project(105, -148.5),
      project(105, 148.5),
      project(-105, 148.5),
    ];

    const recovered = estimateProjectiveAspectRatio(projectedQuad, imgW, imgH);
    expect(recovered).toBeCloseTo(210 / 297, 2);
  });
});
