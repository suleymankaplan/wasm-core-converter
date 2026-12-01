import { describe, expect, it } from 'vitest';
import { buildPdfFromJpegPages, computePageLayout } from '../imageToPdfEngine';

const decoder = new TextDecoder('latin1');

function fakeJpegBytes(seed = 1) {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, seed, 0x42, 0xff, 0xd9]);
}

describe('imageToPdfEngine', () => {
  it('computes auto-oriented A4 and Letter layouts with preserved aspect ratio', () => {
    const portrait = computePageLayout(800, 1200, 'a4', 24);
    expect(portrait.pageWidth).toBeCloseTo(595.28, 2);
    expect(portrait.pageHeight).toBeCloseTo(841.89, 2);
    expect(portrait.drawWidth / portrait.drawHeight).toBeCloseTo(800 / 1200, 4);
    expect(portrait.offsetX).toBeGreaterThanOrEqual(24 - 0.01);
    expect(portrait.offsetY).toBeGreaterThanOrEqual(24 - 0.01);

    const landscape = computePageLayout(1600, 900, 'a4', 24);
    expect(landscape.pageWidth).toBeCloseTo(841.89, 2);
    expect(landscape.pageHeight).toBeCloseTo(595.28, 2);
    expect(landscape.drawWidth / landscape.drawHeight).toBeCloseTo(1600 / 900, 4);

    const letter = computePageLayout(1200, 800, 'letter', 24);
    expect(letter.pageWidth).toBe(792);
    expect(letter.pageHeight).toBe(612);
  });

  it('computes fit-to-image layout with zero margins and clamps oversized dimensions', () => {
    const fit = computePageLayout(1000, 500, 'fit');
    expect(fit.pageWidth).toBe(750);
    expect(fit.pageHeight).toBe(375);
    expect(fit.offsetX).toBe(0);
    expect(fit.offsetY).toBe(0);

    const huge = computePageLayout(30000, 15000, 'fit');
    expect(huge.pageWidth).toBe(14400);
    expect(huge.pageHeight).toBe(7200);
  });

  it('throws on invalid image dimensions or empty page list', () => {
    expect(() => computePageLayout(0, 100)).toThrow();
    expect(() => computePageLayout(100, -5)).toThrow();
    expect(() => buildPdfFromJpegPages([])).toThrow();
  });

  it('builds a valid multi-page PDF 1.4 binary with exact xref offsets and preserved JPEG streams', () => {
    const img1 = fakeJpegBytes(11);
    const img2 = fakeJpegBytes(22);
    const img3 = fakeJpegBytes(33);

    const pdfBytes = buildPdfFromJpegPages(
      [
        { jpegBytes: img1, width: 800, height: 1200 },
        { jpegBytes: img2, width: 1600, height: 900 },
        { jpegBytes: img3, width: 640, height: 640 },
      ],
      { pageSize: 'a4' }
    );

    const text = decoder.decode(pdfBytes);

    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.includes('/Count 3')).toBe(true);
    expect(text.includes('/Kids [ 3 0 R 6 0 R 9 0 R ]')).toBe(true);
    expect(text.includes('/Filter /DCTDecode')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);

    // Verify startxref points directly to "xref\n"
    const startXrefMatch = text.match(/startxref\n(\d+)\n%%EOF/);
    expect(startXrefMatch).not.toBeNull();
    const xrefOffset = Number(startXrefMatch[1]);
    expect(decoder.decode(pdfBytes.slice(xrefOffset, xrefOffset + 5))).toBe('xref\n');

    // Verify every single object offset in the xref table points to "<id> 0 obj"
    const xrefSection = text.slice(xrefOffset);
    const entryLines = xrefSection
      .split('\n')
      .slice(2, 2 + 12) // 0 + 11 objects (2 + 3*3)
      .filter(Boolean);

    expect(entryLines).toHaveLength(12);
    expect(entryLines[0]).toBe('0000000000 65535 f ');

    for (let objId = 1; objId <= 11; objId++) {
      const line = entryLines[objId];
      expect(line).toMatch(/^\d{10} 00000 n $/);
      const offset = Number(line.slice(0, 10));
      const objHeader = decoder.decode(pdfBytes.slice(offset, offset + 12));
      expect(objHeader.startsWith(`${objId} 0 obj\n`)).toBe(true);
    }

    // Verify raw JPEG bytes appear intact inside the PDF binary
    for (const sample of [img1, img2, img3]) {
      const idx = text.indexOf(decoder.decode(sample));
      expect(idx).toBeGreaterThan(0);
    }
  });

  it('respects explicit pageWidthPt and pageHeightPt for flattened PDF pages', () => {
    const img = fakeJpegBytes(77);
    const pdfBytes = buildPdfFromJpegPages([
      { jpegBytes: img, width: 1190, height: 1684, pageWidthPt: 595.28, pageHeightPt: 841.89 },
    ]);
    const text = decoder.decode(pdfBytes);
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(text).toContain('595.28 0 0 841.89 0 0 cm');
  });
});
