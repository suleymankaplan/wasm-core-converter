import { describe, expect, it } from 'vitest';
import { isJpegInput, stripJpegMetadataLossless } from '../jpegLosslessSanitizer';
import { inspectBinaryMetadata } from '../metadataInspector';
import { convertImagesToPdf } from '../../engines/imageToPdfEngine';

function concatBytes(...parts) {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function makeSegment(marker, payload) {
  const len = payload.length + 2;
  const out = new Uint8Array(4 + payload.length);
  out[0] = 0xff;
  out[1] = marker;
  out[2] = (len >> 8) & 0xff;
  out[3] = len & 0xff;
  out.set(payload, 4);
  return out;
}

function makeExifSegment({ orientation = 1, make = 'Apple' } = {}) {
  // Minimal little-endian TIFF with IFD0: Orientation (0x0112) + Make (0x010F)
  const makeBytes = new TextEncoder().encode(`${make}\0`);
  const ifdOffset = 8;
  const entryCount = 2;
  const valuesOffset = ifdOffset + 2 + entryCount * 12 + 4;
  const tiff = new Uint8Array(valuesOffset + makeBytes.length);
  // II + 0x002A + IFD0 offset 8
  tiff[0] = 0x49;
  tiff[1] = 0x49;
  tiff[2] = 0x2a;
  tiff[3] = 0x00;
  tiff[4] = ifdOffset;
  // entry count = 2
  tiff[ifdOffset] = entryCount;
  // Entry 0: Make (0x010F), ASCII (2), count, offset
  const e0 = ifdOffset + 2;
  tiff[e0] = 0x0f;
  tiff[e0 + 1] = 0x01;
  tiff[e0 + 2] = 0x02;
  tiff[e0 + 4] = makeBytes.length;
  tiff[e0 + 8] = valuesOffset;
  // Entry 1: Orientation (0x0112), SHORT (3), count 1, inline value
  const e1 = e0 + 12;
  tiff[e1] = 0x12;
  tiff[e1 + 1] = 0x01;
  tiff[e1 + 2] = 0x03;
  tiff[e1 + 4] = 0x01;
  tiff[e1 + 8] = orientation;
  tiff.set(makeBytes, valuesOffset);

  const header = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]); // Exif\0\0
  return makeSegment(0xe1, concatBytes(header, tiff));
}

function makeSyntheticJpeg({
  width = 800,
  height = 600,
  components = 3,
  orientation = 1,
  includeExif = true,
  includeIcc = true,
  includeComment = true,
  trailingBytes = new Uint8Array(0),
} = {}) {
  const soi = new Uint8Array([0xff, 0xd8]);
  const jfif = makeSegment(
    0xe0,
    new Uint8Array([0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0])
  );
  const icc = includeIcc
    ? makeSegment(
        0xe2,
        concatBytes(
          new TextEncoder().encode('ICC_PROFILE\0'),
          new Uint8Array([1, 1, 0xaa, 0xbb])
        )
      )
    : new Uint8Array(0);
  const exif = includeExif ? makeExifSegment({ orientation, make: 'TestCam' }) : new Uint8Array(0);
  const iptc = makeSegment(0xed, new TextEncoder().encode('Photoshop 3.0\0secret-iptc'));
  const com = includeComment
    ? makeSegment(0xfe, new TextEncoder().encode('Secret JPEG Comment'))
    : new Uint8Array(0);

  // SOF0 (0xC0)
  const sofPayload = new Uint8Array(6 + components * 3);
  sofPayload[0] = 8; // precision
  sofPayload[1] = (height >> 8) & 0xff;
  sofPayload[2] = height & 0xff;
  sofPayload[3] = (width >> 8) & 0xff;
  sofPayload[4] = width & 0xff;
  sofPayload[5] = components;
  for (let c = 0; c < components; c += 1) {
    sofPayload[6 + c * 3] = c + 1;
    sofPayload[7 + c * 3] = 0x11;
    sofPayload[8 + c * 3] = 0;
  }
  const sof0 = makeSegment(0xc0, sofPayload);

  // SOS (0xDA) + stuffed entropy scan bytes (including 0xFF 0x00 and RST0 0xFF 0xD0)
  const sosHeader = makeSegment(0xda, new Uint8Array([1, 1, 0, 0, 63, 0]));
  const scanData = new Uint8Array([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0x78]);
  const eoi = new Uint8Array([0xff, 0xd9]);

  return concatBytes(soi, jfif, exif, icc, iptc, com, sof0, sosHeader, scanData, eoi, trailingBytes);
}

describe('jpegLosslessSanitizer', () => {
  it('strips EXIF, IPTC, COM, and trailing bytes while keeping JFIF, ICC, SOF, and scan data intact', () => {
    const trailing = new TextEncoder().encode('TRAILING_MOTION_PHOTO_DATA');
    const raw = makeSyntheticJpeg({
      width: 1920,
      height: 1080,
      orientation: 1,
      trailingBytes: trailing,
    });

    const beforeAudit = inspectBinaryMetadata(raw, { fileName: 'photo.jpg', mimeType: 'image/jpeg' });
    expect(beforeAudit.findings.length).toBeGreaterThan(0);

    const res = stripJpegMetadataLossless(raw);
    expect(res.ok).toBe(true);
    expect(res.losslessSafe).toBe(true);
    expect(res.pdfCompatible).toBe(true);
    expect(res.width).toBe(1920);
    expect(res.height).toBe(1080);
    expect(res.orientation).toBe(1);
    expect(res.strippedSegments).toBe(3); // EXIF + IPTC + COM
    expect(res.bytes.byteLength).toBeLessThan(raw.byteLength);

    // Ends cleanly at EOI (FF D9) with trailing bytes removed
    expect(res.bytes[res.bytes.length - 2]).toBe(0xff);
    expect(res.bytes[res.bytes.length - 1]).toBe(0xd9);

    // ICC_PROFILE preserved, metadata findings completely cleared
    const text = new TextDecoder('latin1').decode(res.bytes);
    expect(text).toContain('ICC_PROFILE');
    expect(text).not.toContain('TestCam');
    expect(text).not.toContain('Secret JPEG Comment');
    expect(text).not.toContain('TRAILING_MOTION_PHOTO_DATA');

    const afterAudit = inspectBinaryMetadata(res.bytes, {
      fileName: 'photo.jpg',
      mimeType: 'image/jpeg',
    });
    expect(afterAudit.findings).toHaveLength(0);
  });

  it('marks rotated EXIF orientation (!== 1) as not losslessSafe so Canvas bakes pixel rotation', () => {
    const rotated = makeSyntheticJpeg({ orientation: 6 });
    const res = stripJpegMetadataLossless(rotated);
    expect(res.ok).toBe(true);
    expect(res.orientation).toBe(6);
    expect(res.losslessSafe).toBe(false);
    expect(res.pdfCompatible).toBe(false);
  });

  it('marks grayscale (1-component) JPEG as losslessSafe but not DeviceRGB pdfCompatible', () => {
    const gray = makeSyntheticJpeg({ components: 1, orientation: 1 });
    const res = stripJpegMetadataLossless(gray);
    expect(res.ok).toBe(true);
    expect(res.losslessSafe).toBe(true);
    expect(res.pdfCompatible).toBe(false);
  });

  it('rejects non-JPEG or truncated inputs gracefully', () => {
    expect(stripJpegMetadataLossless(new Uint8Array([0x89, 0x50, 0x4e, 0x47])).ok).toBe(false);
    expect(stripJpegMetadataLossless(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00])).ok).toBe(false);
    expect(isJpegInput({ name: 'map.JPG', type: '' })).toBe(true);
    expect(isJpegInput({ name: 'pic.png', type: 'image/png' })).toBe(false);
  });

  it('embeds lossless-stripped JPEG directly into PDF at 100% quality without Canvas re-encoding', async () => {
    const raw = makeSyntheticJpeg({ width: 1200, height: 900, orientation: 1 });
    const file = new File([raw], 'leonida.jpg', { type: 'image/jpeg' });

    const result = await convertImagesToPdf([file], { quality: 1.0, pdfPageSize: 'fit' });
    const pdfBytes = new Uint8Array(await result.blob.arrayBuffer());
    const pdfText = new TextDecoder('latin1').decode(pdfBytes);

    expect(result.mimeType).toBe('application/pdf');
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('/Width 1200 /Height 900');
    expect(pdfText).not.toContain('TestCam');
    expect(pdfText).not.toContain('Secret JPEG Comment');
    // PDF should be close to original stripped JPEG size (not inflated 3x)
    expect(pdfBytes.byteLength).toBeLessThan(raw.byteLength + 2048);
  });
});
