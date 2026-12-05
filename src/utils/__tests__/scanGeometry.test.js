import { describe, expect, it } from 'vitest';
import {
  applySafetyShrink,
  clampCorner,
  computePolygonArea,
  computeSafeDimensions,
  computeWarpedDimensions,
  createDefaultQuad,
  denormalizeCorners,
  isConvexQuad,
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
});
