import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';
import { sanitizePdfBytesRewrite, sanitizePdfFile } from '../pdfSanitizeEngine';
import { compareMetadataReports, inspectBinaryMetadata } from '../../utils/metadataInspector';

const encoder = new TextEncoder();

async function createDirtyIncrementalPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  doc.setAuthor('Ahmet Yilmaz');
  doc.setCreator('Microsoft Word 2024');
  doc.setProducer('Adobe Acrobat Pro');
  doc.setTitle('Gizli Kurumsal Sozlesme');
  doc.setSubject('KVKK Belgesi');
  doc.setKeywords(['tckn', 'iban', 'gizli']);

  const page1 = doc.addPage([595.28, 841.89]);
  page1.drawText('Sayfa 1: Gizlilik testi', { x: 50, y: 760, size: 16, font });
  const page2 = doc.addPage([595.28, 841.89]);
  page2.drawText('Sayfa 2: Ikinci sayfa', { x: 50, y: 760, size: 16, font });

  // Katalog düzeyinde XMP akışı ve PieceInfo enjekte et
  const xmpXml =
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description>' +
    '<dc:creator>ahmet.yilmaz@kurum.gov.tr</dc:creator>' +
    '<xmp:CreatorTool>Word for Mac</xmp:CreatorTool>' +
    '</rdf:Description></rdf:RDF></x:xmpmeta>';
  const xmpStream = doc.context.stream(xmpXml, {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  const xmpRef = doc.context.register(xmpStream);
  doc.catalog.set(PDFName.of('Metadata'), xmpRef);
  doc.catalog.set(PDFName.of('PieceInfo'), doc.context.obj({ PrivateApp: PDFString.of('v1') }));

  // Sayfa düzeyinde yorum anotasyonu (yazar sızdıran) ekle
  const commentAnnot = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Text',
    T: PDFString.of('Inceleyen Kullanici'),
    Contents: PDFString.of('Bu paragrafi sil'),
    Rect: [50, 700, 100, 720],
  });
  page1.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(commentAnnot)]));

  const baseBytes = await doc.save({ useObjectStreams: false });

  // Gerçek bir artımlı güncelleme (2. %%EOF revizyonu) ekle
  const incrementalTail = encoder.encode(
    '\n% simulated incremental update layer\nxref\n0 0\ntrailer\n<< /Size 1 >>\nstartxref\n0\n%%EOF\n'
  );
  const combined = new Uint8Array(baseBytes.byteLength + incrementalTail.byteLength);
  combined.set(baseBytes, 0);
  combined.set(incrementalTail, baseBytes.byteLength);
  return combined;
}

describe('pdfSanitizeEngine', () => {
  it('strips /Info, XMP, PieceInfo, annotations, and incremental %%EOF layers while preserving pages', async () => {
    const dirtyBytes = await createDirtyIncrementalPdf();
    const beforeReport = inspectBinaryMetadata(dirtyBytes);

    expect(beforeReport.format).toBe('pdf');
    expect(beforeReport.riskCode).toBe('R3');
    expect(beforeReport.summary.eofCount).toBe(2);
    expect(beforeReport.summary.incrementalUpdateCount).toBe(1);
    expect(beforeReport.summary.hasXmp).toBe(true);
    expect(beforeReport.summary.infoFieldCount).toBeGreaterThanOrEqual(4);

    const progressMarks = [];
    const result = await sanitizePdfBytesRewrite(dirtyBytes, {}, (pct) => progressMarks.push(pct));

    expect(result.mode).toBe('rewrite');
    expect(result.pageCount).toBe(2);
    expect(progressMarks[progressMarks.length - 1]).toBe(100);

    // Çıktı geçerli PDF olarak tekrar yüklenebilmeli ve sayfa sayısı korunmalı
    const reloaded = await PDFDocument.load(result.pdfBytes, { updateMetadata: false });
    expect(reloaded.getPageCount()).toBe(2);
    expect(reloaded.getPage(0).node.get(PDFName.of('Annots'))).toBeUndefined();

    // Ham PDF bayt akışında yetim /Annot veya yorum içeriği kalmamalı
    const rawPdfText = new TextDecoder('latin1').decode(result.pdfBytes);
    expect(rawPdfText).not.toContain('/Annot');
    expect(rawPdfText).not.toContain('Inceleyen Kullanici');
    expect(rawPdfText).not.toContain('Bu paragrafi sil');

    // Adli üst veri doğrulaması: R0, sıfır /Info, sıfır XMP, tek %%EOF
    const afterReport = inspectBinaryMetadata(result.pdfBytes);
    expect(afterReport.format).toBe('pdf');
    expect(afterReport.riskCode).toBe('R0');
    expect(afterReport.summary.eofCount).toBe(1);
    expect(afterReport.summary.incrementalUpdateCount).toBe(0);
    expect(afterReport.summary.infoFieldCount).toBe(0);
    expect(afterReport.summary.hasXmp).toBe(false);
    expect(afterReport.summary.totalFindings).toBe(0);

    const diff = compareMetadataReports(beforeReport, afterReport);
    expect(diff.verifiedClean).toBe(true);
    expect(diff.removedIncrementalLayers).toBe(1);
    expect(diff.removedCount).toBeGreaterThanOrEqual(6);
  });

  it('produces cleaned_ PDF blob via sanitizePdfFile and respects AbortSignal', async () => {
    const dirtyBytes = await createDirtyIncrementalPdf();
    const fakeFile = new Blob([dirtyBytes], { type: 'application/pdf' });
    Object.defineProperty(fakeFile, 'name', { value: 'kurumsal_rapor.pdf' });

    const output = await sanitizePdfFile(fakeFile, { pdfSanitizeMode: 'rewrite' });
    expect(output.mimeType).toBe('application/pdf');
    expect(output.outputFileName).toBe('cleaned_kurumsal_rapor.pdf');
    expect(output.pageCount).toBe(2);
    expect(output.sanitizeMode).toBe('rewrite');

    const controller = new AbortController();
    controller.abort();
    await expect(
      sanitizePdfBytesRewrite(dirtyBytes, {}, undefined, controller.signal)
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
