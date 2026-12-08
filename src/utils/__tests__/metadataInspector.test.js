import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName } from 'pdf-lib';
import {
  compareMetadataReports,
  detectBinaryFormat,
  inspectBinaryMetadata,
  inspectFileMetadata,
} from '../metadataInspector';
import { buildPdfFromJpegPages } from '../../engines/imageToPdfEngine';

const encoder = new TextEncoder();

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const arr of arrays) {
    out.set(arr, pos);
    pos += arr.byteLength;
  }
  return out;
}

function uint16LE(v) {
  return new Uint8Array([v & 0xff, (v >> 8) & 0xff]);
}

function uint32LE(v) {
  return new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
}

function uint16BE(v) {
  return new Uint8Array([(v >> 8) & 0xff, v & 0xff]);
}

function uint32BE(v) {
  return new Uint8Array([(v >> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
}

function buildSyntheticJpegWithExifGpsAndXmp() {
  // TIFF Little-Endian (II) header (8B)
  // IFD0 at offset 8: 4 entries (Make, Model, Artist, GPSInfoPointer) => 2 + 4*12 + 4 = 54B (ends at 62)
  const makeStr = encoder.encode('Apple\0'); // 6B at offset 62
  const modelStr = encoder.encode('iPhone 15 Pro\0'); // 14B at offset 68
  const artistStr = encoder.encode('Suleyman Kaplan\0'); // 16B at offset 82
  const gpsIfdOffset = 98; // 82 + 16 = 98

  // GPS IFD at offset 98: 4 entries (LatRef, Lat, LonRef, Lon) => 2 + 4*12 + 4 = 54B (ends at 152)
  const latDataOffset = 152; // 24B (3 rationals)
  const lonDataOffset = 176; // 24B (3 rationals)

  const ifdEntry = (tag, type, count, valueOrOffset) =>
    concatBytes(uint16LE(tag), uint16LE(type), uint32LE(count), uint32LE(valueOrOffset));

  const ifdEntryInlineAscii = (tag, str) => {
    const padded = new Uint8Array(4);
    const bytes = encoder.encode(str);
    padded.set(bytes.subarray(0, 4));
    return concatBytes(uint16LE(tag), uint16LE(2), uint32LE(bytes.length), padded);
  };

  const tiffHeader = concatBytes(encoder.encode('II'), uint16LE(42), uint32LE(8));
  const ifd0 = concatBytes(
    uint16LE(4),
    ifdEntry(0x010f, 2, makeStr.length, 62),
    ifdEntry(0x0110, 2, modelStr.length, 68),
    ifdEntry(0x013b, 2, artistStr.length, 82),
    ifdEntry(0x8825, 4, 1, gpsIfdOffset),
    uint32LE(0)
  );

  const gpsIfd = concatBytes(
    uint16LE(4),
    ifdEntryInlineAscii(0x0001, 'N\0'),
    ifdEntry(0x0002, 5, 3, latDataOffset),
    ifdEntryInlineAscii(0x0003, 'E\0'),
    ifdEntry(0x0004, 5, 3, lonDataOffset),
    uint32LE(0)
  );

  // 41° 0' 36" N, 28° 58' 48" E
  const latRationals = concatBytes(
    uint32LE(41), uint32LE(1),
    uint32LE(0), uint32LE(1),
    uint32LE(36), uint32LE(1)
  );
  const lonRationals = concatBytes(
    uint32LE(28), uint32LE(1),
    uint32LE(58), uint32LE(1),
    uint32LE(48), uint32LE(1)
  );

  const exifPayload = concatBytes(
    encoder.encode('Exif\0\0'),
    tiffHeader,
    ifd0,
    makeStr,
    modelStr,
    artistStr,
    gpsIfd,
    latRationals,
    lonRationals
  );
  const app1Exif = concatBytes(
    new Uint8Array([0xff, 0xe1]),
    uint16BE(exifPayload.length + 2),
    exifPayload
  );

  const xmpXml =
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description>' +
    '<dc:creator>ali@ornek.com</dc:creator>' +
    '<xmp:CreatorTool>Adobe Photoshop</xmp:CreatorTool>' +
    '</rdf:Description></rdf:RDF></x:xmpmeta>';
  const xmpPayload = concatBytes(
    encoder.encode('http://ns.adobe.com/xap/1.0/\0'),
    encoder.encode(xmpXml)
  );
  const app1Xmp = concatBytes(
    new Uint8Array([0xff, 0xe1]),
    uint16BE(xmpPayload.length + 2),
    xmpPayload
  );

  const commentBytes = encoder.encode('gizli cihaz notu');
  const comSegment = concatBytes(
    new Uint8Array([0xff, 0xfe]),
    uint16BE(commentBytes.length + 2),
    commentBytes
  );

  return concatBytes(
    new Uint8Array([0xff, 0xd8]),
    app1Exif,
    app1Xmp,
    comSegment,
    new Uint8Array([0xff, 0xd9])
  );
}

function buildPngChunk(type, data) {
  return concatBytes(uint32BE(data.length), encoder.encode(type), data, uint32BE(0));
}

function buildSyntheticPngWithMetadata() {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = buildPngChunk('IHDR', new Uint8Array(13));
  const textChunk = buildPngChunk('tEXt', encoder.encode('Author\0ayse@kurum.gov.tr'));
  const xmpChunk = buildPngChunk(
    'iTXt',
    encoder.encode(
      'XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta><xmp:CreatorTool>GIMP 3.0</xmp:CreatorTool></x:xmpmeta>'
    )
  );
  const timeChunk = buildPngChunk('tIME', new Uint8Array([0x07, 0xea, 5, 14, 12, 0, 0]));
  const iend = buildPngChunk('IEND', new Uint8Array(0));
  return concatBytes(sig, ihdr, textChunk, xmpChunk, timeChunk, iend);
}

function buildSyntheticWebpWithExif() {
  // Minimal Big-Endian (MM) TIFF with Make = "Samsung"
  const makeStr = encoder.encode('Samsung\0'); // 8B at offset 26 (8 + 2 + 12 + 4 = 26)
  const tiff = concatBytes(
    encoder.encode('MM'),
    uint16BE(42),
    uint32BE(8),
    uint16BE(1),
    uint16BE(0x010f),
    uint16BE(2),
    uint32BE(makeStr.length),
    uint32BE(26),
    uint32BE(0),
    makeStr
  );
  const exifChunk = concatBytes(encoder.encode('EXIF'), uint32LE(tiff.length), tiff);
  const riffSize = 4 + exifChunk.length;
  return concatBytes(encoder.encode('RIFF'), uint32LE(riffSize), encoder.encode('WEBP'), exifChunk);
}

describe('metadataInspector', () => {
  it('detects binary formats reliably from magic headers', () => {
    expect(detectBinaryFormat(encoder.encode('%PDF-1.7\n'))).toBe('pdf');
    expect(detectBinaryFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(
      detectBinaryFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ).toBe('png');
    expect(detectBinaryFormat(encoder.encode('RIFFxxxxWEBP'))).toBe('webp');
    expect(detectBinaryFormat(encoder.encode('ID3\x04\x00'))).toBe('mp3');
  });

  it('reports clean R0 status for fresh single-EOF PDF built by imageToPdfEngine', () => {
    const cleanPdf = buildPdfFromJpegPages([
      {
        jpegBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        width: 400,
        height: 600,
      },
    ]);

    const report = inspectBinaryMetadata(cleanPdf);
    expect(report.supported).toBe(true);
    expect(report.format).toBe('pdf');
    expect(report.riskCode).toBe('R0');
    expect(report.summary.totalFindings).toBe(0);
    expect(report.summary.eofCount).toBe(1);
    expect(report.summary.incrementalUpdateCount).toBe(0);
    expect(report.summary.hasXmp).toBe(false);
  });

  it('detects PDF /Info fields (including UTF-16BE hex), XMP, JavaScript, and incremental %%EOF layers', () => {
    // UTF-16BE BOM + "Test" => FEFF0054006500730074
    const dirtyPdfText = [
      '%PDF-1.7',
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Metadata 4 0 R >>\nendobj',
      '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj',
      '3 0 obj\n<< /Author (Mehmet Demir) /Creator (Microsoft Word) /Title <FEFF0054006500730074> >>\nendobj',
      '4 0 obj\n<< /Type /Metadata /Subtype /XML >>\nstream\n<x:xmpmeta><dc:creator>mehmet@kurum.gov.tr</dc:creator></x:xmpmeta>\nendstream\nendobj',
      '5 0 obj\n<< /S /JavaScript /JS (app.alert(1)) /EmbeddedFiles << >> >>\nendobj',
      'trailer\n<< /Size 6 /Root 1 0 R /Info 3 0 R >>\nstartxref\n0\n%%EOF',
      '% incremental revision 1',
      'trailer\n<< /Size 6 /Root 1 0 R /Info 3 0 R >>\nstartxref\n0\n%%EOF',
      '% incremental revision 2',
      'trailer\n<< /Size 6 /Root 1 0 R /Info 3 0 R >>\nstartxref\n0\n%%EOF',
    ].join('\n');

    const report = inspectBinaryMetadata(encoder.encode(dirtyPdfText));
    expect(report.format).toBe('pdf');
    expect(report.riskCode).toBe('R3');
    expect(report.summary.pdfVersion).toBe('1.7');
    expect(report.summary.eofCount).toBe(3);
    expect(report.summary.incrementalUpdateCount).toBe(2);
    expect(report.summary.hasXmp).toBe(true);
    expect(report.summary.infoFieldCount).toBe(3);

    const keys = report.findings.map((f) => f.key);
    expect(keys).toContain('IncrementalUpdates');
    expect(keys).toContain('Author');
    expect(keys).toContain('Creator');
    expect(keys).toContain('Title');
    expect(keys).toContain('dc:creator');
    expect(keys).toContain('JavaScript');
    expect(keys).toContain('EmbeddedFiles');

    const titleFinding = report.findings.find((f) => f.key === 'Title');
    expect(titleFinding?.value).toBe('Test');
  });

  it('extracts EXIF Make/Model/Artist, GPS coordinates, XMP, and COM from JPEG', () => {
    const dirtyJpeg = buildSyntheticJpegWithExifGpsAndXmp();
    const report = inspectBinaryMetadata(dirtyJpeg);

    expect(report.format).toBe('jpeg');
    expect(report.riskCode).toBe('R3');
    expect(report.summary.hasExif).toBe(true);
    expect(report.summary.hasGps).toBe(true);
    expect(report.summary.hasXmp).toBe(true);

    expect(report.findings.find((f) => f.key === 'Make')?.value).toBe('Apple');
    expect(report.findings.find((f) => f.key === 'Model')?.value).toBe('iPhone 15 Pro');
    expect(report.findings.find((f) => f.key === 'Artist')?.value).toBe('Suleyman Kaplan');
    expect(report.findings.find((f) => f.key === 'GPSCoordinates')?.value).toContain('41.01000°');
    expect(report.findings.find((f) => f.key === 'dc:creator')?.value).toBe('ali@ornek.com');
    expect(report.findings.find((f) => f.key === 'Comment')?.value).toBe('gizli cihaz notu');

    // Clean minimal JPEG comparison
    const cleanJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const afterReport = inspectBinaryMetadata(cleanJpeg);
    const diff = compareMetadataReports(report, afterReport);

    expect(diff.verifiedClean).toBe(true);
    expect(diff.beforeCount).toBeGreaterThanOrEqual(6);
    expect(diff.afterCount).toBe(0);
    expect(diff.removedCount).toBe(diff.beforeCount);
    expect(diff.beforeRiskCode).toBe('R3');
    expect(diff.afterRiskCode).toBe('R0');
  });

  it('extracts PNG tEXt, iTXt XMP, and tIME chunks and supports WebP EXIF chunks', async () => {
    const pngBytes = buildSyntheticPngWithMetadata();
    const pngReport = await inspectFileMetadata(new Blob([pngBytes], { type: 'image/png' }), {
      fileName: 'belge.png',
    });

    expect(pngReport.format).toBe('png');
    expect(pngReport.riskCode).toBe('R3');
    expect(pngReport.summary.hasXmp).toBe(true);
    expect(pngReport.findings.some((f) => f.key === 'Author')).toBe(true);
    expect(pngReport.findings.some((f) => f.key === 'tIME' && f.value === '2026-05-14')).toBe(true);

    const webpBytes = buildSyntheticWebpWithExif();
    const webpReport = inspectBinaryMetadata(webpBytes);
    expect(webpReport.format).toBe('webp');
    expect(webpReport.summary.hasExif).toBe(true);
    expect(webpReport.findings.find((f) => f.key === 'Make')?.value).toBe('Samsung');
  });

  it('detects /Info metadata inside FlateDecode-compressed /ObjStm streams (pdf-lib default useObjectStreams: true)', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]);
    doc.setTitle('Taranmis Goruntu Tabanli Sozlesme');
    doc.setAuthor('Tarayici Cihaz Epson-4500');
    doc.setCreator('Kurumsal Tarama Araci');
    doc.setProducer('WasmDoc Test Producer');
    doc.setSubject('Gizli Sozlesme');

    const pdfBytes = await doc.save({ useObjectStreams: true });
    const rawLatin1 = new TextDecoder('latin1').decode(pdfBytes);
    expect(rawLatin1).toContain('/ObjStm');
    expect(rawLatin1).not.toContain('Epson-4500');

    const report = await inspectFileMetadata(new Blob([pdfBytes], { type: 'application/pdf' }), {
      fileName: 'compressed_objstm.pdf',
    });

    expect(report.supported).toBe(true);
    expect(report.format).toBe('pdf');
    expect(report.riskCode).toBe('R3');
    expect(report.summary.infoFieldCount).toBeGreaterThanOrEqual(4);
    expect(report.findings.find((f) => f.key === 'Author')?.value).toBe(
      'Tarayici Cihaz Epson-4500'
    );
    expect(report.findings.find((f) => f.key === 'Title')?.value).toBe(
      'Taranmis Goruntu Tabanli Sozlesme'
    );
    expect(report.findings.find((f) => f.key === 'Creator')?.value).toBe('Kurumsal Tarama Araci');
    expect(report.findings.find((f) => f.key === 'Producer')?.value).toBe('WasmDoc Test Producer');
  });

  it('returns clean R0 for a pdf-lib PDF with useObjectStreams: true when metadata is absent', async () => {
    const cleanDoc = await PDFDocument.create({ updateMetadata: false });
    cleanDoc.addPage([595, 842]);
    const infoRef = cleanDoc.context.trailerInfo.Info;
    if (infoRef) {
      cleanDoc.context.delete(infoRef);
      delete cleanDoc.context.trailerInfo.Info;
    }

    const cleanBytes = await cleanDoc.save({ useObjectStreams: true });
    const rawLatin1 = new TextDecoder('latin1').decode(cleanBytes);
    expect(rawLatin1).toContain('/ObjStm');

    const report = await inspectFileMetadata(new Blob([cleanBytes], { type: 'application/pdf' }), {
      fileName: 'sanitized_objstm.pdf',
    });

    expect(report.supported).toBe(true);
    expect(report.format).toBe('pdf');
    expect(report.riskCode).toBe('R0');
    expect(report.summary.totalFindings).toBe(0);
    expect(report.summary.infoFieldCount).toBe(0);
    expect(report.summary.hasXmp).toBe(false);
  });

  it('detects FlateDecode-compressed /Metadata XMP streams and degrades gracefully on corrupt /ObjStm streams', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([400, 600]);
    const infoRef = doc.context.trailerInfo.Info;
    if (infoRef) {
      doc.context.delete(infoRef);
      delete doc.context.trailerInfo.Info;
    }

    const xmpXml =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description>' +
      '<dc:creator>denetim@kurum.gov.tr</dc:creator>' +
      '<xmp:CreatorTool>LibreOffice Writer</xmp:CreatorTool>' +
      '</rdf:Description></rdf:RDF></x:xmpmeta>';
    const compressedXmpStream = doc.context.flateStream(xmpXml, {
      Type: 'Metadata',
      Subtype: 'XML',
    });
    const xmpRef = doc.context.register(compressedXmpStream);
    doc.catalog.set(PDFName.of('Metadata'), xmpRef);

    const xmpPdfBytes = await doc.save({ useObjectStreams: true });
    const xmpReport = await inspectFileMetadata(
      new Blob([xmpPdfBytes], { type: 'application/pdf' }),
      { fileName: 'compressed_xmp.pdf' }
    );

    expect(xmpReport.format).toBe('pdf');
    expect(xmpReport.riskCode).toBe('R3');
    expect(xmpReport.summary.hasXmp).toBe(true);
    expect(xmpReport.findings.find((f) => f.key === 'dc:creator')?.value).toBe(
      'denetim@kurum.gov.tr'
    );
    expect(xmpReport.findings.find((f) => f.key === 'xmp:CreatorTool')?.value).toBe(
      'LibreOffice Writer'
    );

    // Bozuk FlateDecode /ObjStm akışı istisna fırlatmadan güvenle R0 dönmeli
    const corruptObjStmPdf = [
      '%PDF-1.7',
      '1 0 obj',
      '<< /Type /ObjStm /Filter /FlateDecode /N 1 /First 4 /Length 10 >>',
      'stream',
      'NOT_ZLIB!!',
      'endstream',
      'endobj',
      'trailer',
      '<< /Size 2 >>',
      'startxref',
      '0',
      '%%EOF',
    ].join('\n');

    const corruptReport = await inspectFileMetadata(
      new Blob([encoder.encode(corruptObjStmPdf)], { type: 'application/pdf' }),
      { fileName: 'corrupt_objstm.pdf' }
    );

    expect(corruptReport.supported).toBe(true);
    expect(corruptReport.format).toBe('pdf');
    expect(corruptReport.riskCode).toBe('R0');
    expect(corruptReport.summary.totalFindings).toBe(0);
  });
});
