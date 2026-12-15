import { buildOutputFileName } from '../utils/formats';
import { buildPdfFromJpegPages } from './imageToPdfEngine';
import { ensurePdfEngineLoaded } from './pdfEngine';

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('İşlem iptal edildi.', 'AbortError');
  }
}

function scrubPageDictionary(
  page,
  context,
  stripAnnotations,
  preserveSafeLinks,
  { PDFArray, PDFDict, PDFName, PDFRef }
) {
  const node = page?.node;
  if (!node) return;

  for (const key of ['Metadata', 'PieceInfo', 'AA', 'Thumb']) {
    const entry = node.get(PDFName.of(key));
    if (entry instanceof PDFRef) {
      context.delete(entry);
    }
    node.delete(PDFName.of(key));
  }

  if (!stripAnnotations) return;

  const annotsEntry = node.get(PDFName.of('Annots'));
  if (!annotsEntry) return;

  const annotsArray = context.lookupMaybe(annotsEntry, PDFArray);
  if (!annotsArray || !preserveSafeLinks) {
    // Tüm ek açıklamaları (/Text, /FreeText, /Widget, /Link vb.) ve yetim nesnelerini tamamen kaldır
    if (annotsArray) {
      for (let i = 0; i < annotsArray.size(); i += 1) {
        const item = annotsArray.get(i);
        const dict = context.lookupMaybe(item, PDFDict);
        if (dict) {
          const popupRef = dict.get(PDFName.of('Popup'));
          if (popupRef instanceof PDFRef) context.delete(popupRef);
        }
        if (item instanceof PDFRef) context.delete(item);
      }
    }
    if (annotsEntry instanceof PDFRef) {
      context.delete(annotsEntry);
    }
    node.delete(PDFName.of('Annots'));
    return;
  }

  // Yalnızca preserveSafeLinks=true istendiğinde JS içermeyen temiz /Link anotasyonlarını koru
  const keptRefs = [];
  for (let i = 0; i < annotsArray.size(); i += 1) {
    const item = annotsArray.get(i);
    const dict = context.lookupMaybe(item, PDFDict);
    if (!dict) {
      if (item instanceof PDFRef) context.delete(item);
      continue;
    }
    const subtype = dict.get(PDFName.of('Subtype'));
    const isLink = subtype instanceof PDFName && subtype.asString() === '/Link';
    if (isLink) {
      dict.delete(PDFName.of('T'));
      dict.delete(PDFName.of('M'));
      dict.delete(PDFName.of('Contents'));
      const popupRef = dict.get(PDFName.of('Popup'));
      if (popupRef instanceof PDFRef) context.delete(popupRef);
      dict.delete(PDFName.of('Popup'));
      const action = dict.lookupMaybe(PDFName.of('A'), PDFDict);
      const actionType = action?.get(PDFName.of('S'));
      const isJsAction =
        actionType instanceof PDFName && actionType.asString() === '/JavaScript';
      if (!isJsAction) {
        keptRefs.push(item);
        continue;
      }
    }
    const popupRef = dict.get(PDFName.of('Popup'));
    if (popupRef instanceof PDFRef) context.delete(popupRef);
    if (item instanceof PDFRef) context.delete(item);
  }

  if (keptRefs.length === 0) {
    if (annotsEntry instanceof PDFRef) context.delete(annotsEntry);
    node.delete(PDFName.of('Annots'));
  } else {
    const nextArray = PDFArray.withContext(context);
    for (const ref of keptRefs) {
      nextArray.push(ref);
    }
    node.set(PDFName.of('Annots'), nextArray);
  }
}

/**
 * PDF baytlarını metin ve vektör yapısını koruyarak sıfırdan yeni bir PDF belgesine
 * yeniden yazar. Tüm /Info üst verilerini, XMP akışlarını, gömülü dosyaları,
 * JavaScript aksiyonlarını, ek açıklama (/Annot) yetim nesnelerini ve eski artımlı
 * güncelleme (%%EOF) katmanlarını düşürür.
 */
export async function sanitizePdfBytesRewrite(pdfBytes, options = {}, onProgress, signal) {
  assertNotAborted(signal);
  const bytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const stripAnnotations = options.stripAnnotations !== false;
  const preserveSafeLinks = Boolean(options.preserveSafeLinks);

  if (onProgress) onProgress(10);

  const { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef } = await import('pdf-lib');
  assertNotAborted(signal);

  if (onProgress) onProgress(15);

  let sourceDoc;
  try {
    sourceDoc = await PDFDocument.load(bytes, {
      updateMetadata: false,
      ignoreEncryption: false,
    });
  } catch (err) {
    const msg = err?.message || '';
    if (/encrypt/i.test(msg)) {
      throw new Error(
        'Şifrelenmiş PDF dosyaları Yapısal Yeniden Yazım moduyla arındırılamaz. "Tam Düzleştirme" modunu deneyebilirsiniz.'
      );
    }
    throw new Error(
      `PDF yapısı okunamadı (${msg || 'bozuk veya standart dışı akış'}). "Tam Düzleştirme" modunu seçerek görsel olarak yeniden oluşturabilirsiniz.`
    );
  }

  assertNotAborted(signal);
  const pageIndices = sourceDoc.getPageIndices();
  if (pageIndices.length === 0) {
    throw new Error('PDF dosyasında arındırılacak sayfa bulunamadı.');
  }

  if (onProgress) onProgress(30);

  // Önce kaynak sayfa sözlüklerini temizle ki copyPages() yetim /Annot, /Popup, /Metadata
  // veya /PieceInfo dolaylı nesnelerini yeni belgenin nesne grafiğine hiç kopyalamasın.
  const sourcePages = sourceDoc.getPages();
  sourcePages.forEach((page) => {
    assertNotAborted(signal);
    scrubPageDictionary(page, sourceDoc.context, stripAnnotations, preserveSafeLinks, {
      PDFArray,
      PDFDict,
      PDFName,
      PDFRef,
    });
  });

  if (onProgress) onProgress(45);

  const cleanDoc = await PDFDocument.create({ updateMetadata: false });
  const copiedPages = await cleanDoc.copyPages(sourceDoc, pageIndices);
  assertNotAborted(signal);

  copiedPages.forEach((page, index) => {
    assertNotAborted(signal);
    scrubPageDictionary(page, cleanDoc.context, stripAnnotations, preserveSafeLinks, {
      PDFArray,
      PDFDict,
      PDFName,
      PDFRef,
    });
    cleanDoc.addPage(page);
    if (onProgress) {
      const pct = Math.round(45 + ((index + 1) / copiedPages.length) * 35);
      onProgress(pct);
    }
  });

  // Katalog düzeyindeki XMP, gömülü dosya, betik ve uygulama katmanlarını temizle
  cleanDoc.catalog.delete(PDFName.of('Metadata'));
  cleanDoc.catalog.delete(PDFName.of('PieceInfo'));
  cleanDoc.catalog.delete(PDFName.of('Names'));
  cleanDoc.catalog.delete(PDFName.of('OpenAction'));
  cleanDoc.catalog.delete(PDFName.of('AA'));
  cleanDoc.catalog.delete(PDFName.of('JavaScript'));
  cleanDoc.catalog.delete(PDFName.of('Outlines'));

  // pdf-lib varsayılan olarak /Info (Producer, Creator, CreationDate) oluşturur;
  // gerçek sıfır-üst-veri garantisi için /Info nesnesini tamamen kaldır.
  const infoRef = cleanDoc.context.trailerInfo.Info;
  if (infoRef) {
    cleanDoc.context.delete(infoRef);
    delete cleanDoc.context.trailerInfo.Info;
  }

  assertNotAborted(signal);
  if (onProgress) onProgress(88);

  const sanitizedBytes = await cleanDoc.save({
    useObjectStreams: false,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });

  assertNotAborted(signal);
  if (onProgress) onProgress(100);

  return {
    pdfBytes: sanitizedBytes,
    pageCount: copiedPages.length,
    mode: 'rewrite',
  };
}

/**
 * PDF sayfalarını PDF.js ile yeniden pikseller (rasterize) ve sıfırdan tek %%EOF'lu,
 * üst verisiz bir PDF 1.4 belgesi olarak derler. Gizli metin katmanları, silinmiş
 * artımlı güncellemeler, gömülü font/betik ve XMP kalıntılarını %100 ortadan kaldırır.
 */
export async function sanitizePdfFileFlatten(file, options = {}, onProgress, signal) {
  assertNotAborted(signal);
  await ensurePdfEngineLoaded();
  assertNotAborted(signal);

  const scale = Number(options.pdfScale) || 2.0;
  const quality = typeof options.quality === 'number' ? options.quality : 0.9;

  const arrayBuffer = await file.arrayBuffer();
  assertNotAborted(signal);

  const pdf = await window.pdfjsLib.getDocument(new Uint8Array(arrayBuffer)).promise;

  try {
    assertNotAborted(signal);
    const totalPages = pdf.numPages;
    if (totalPages === 0) {
      throw new Error('PDF dosyasında arındırılacak sayfa bulunamadı.');
    }

    const pages = [];

    for (let i = 1; i <= totalPages; i += 1) {
      assertNotAborted(signal);
      const page = await pdf.getPage(i);
      const canvas = document.createElement('canvas');

      try {
        assertNotAborted(signal);
        const baseViewport = page.getViewport({ scale: 1.0 });
        const renderViewport = page.getViewport({ scale });
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Tarayıcı 2D Canvas bağlamı oluşturamadı.');
        }

        canvas.width = Math.max(1, Math.round(renderViewport.width));
        canvas.height = Math.max(1, Math.round(renderViewport.height));

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const renderTask = page.render({ canvasContext: ctx, viewport: renderViewport });
        const onAbort = () => {
          try {
            renderTask.cancel();
          } catch {
            // yoksay
          }
        };

        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        try {
          await renderTask.promise;
        } catch (err) {
          if (signal?.aborted || err?.name === 'RenderingCancelledException') {
            throw new DOMException('İşlem iptal edildi.', 'AbortError');
          }
          throw err;
        } finally {
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
        }

        assertNotAborted(signal);

        const jpegBlob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            (result) => {
              if (!result) reject(new Error(`Sayfa ${i} düzleştirilemedi.`));
              else resolve(result);
            },
            'image/jpeg',
            quality
          );
        });

        assertNotAborted(signal);
        const jpegBuffer = await jpegBlob.arrayBuffer();
        assertNotAborted(signal);

        pages.push({
          jpegBytes: new Uint8Array(jpegBuffer),
          width: canvas.width,
          height: canvas.height,
          pageWidthPt: baseViewport.width,
          pageHeightPt: baseViewport.height,
        });

        if (onProgress) {
          onProgress(Math.round((i / totalPages) * 90));
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        try {
          page.cleanup();
        } catch {
          // yoksay
        }
      }
    }

    assertNotAborted(signal);
    const pdfBytes = buildPdfFromJpegPages(pages);
    assertNotAborted(signal);

    if (onProgress) onProgress(100);

    return {
      pdfBytes,
      pageCount: pages.length,
      mode: 'flatten',
    };
  } finally {
    try {
      await pdf.destroy();
    } catch {
      // yoksay
    }
  }
}

/**
 * PDF dosyasını seçilen moda göre ('rewrite' veya 'flatten') tamamen istemci
 * tarafında arındırıp yeni, tek %%EOF'lu, üst verisiz PDF Blob çıktısı döndürür.
 */
export async function sanitizePdfFile(file, options = {}, onProgress, signal) {
  assertNotAborted(signal);
  const mode = options.pdfSanitizeMode === 'flatten' ? 'flatten' : 'rewrite';

  let result;
  if (mode === 'flatten') {
    result = await sanitizePdfFileFlatten(file, options, onProgress, signal);
  } else {
    const buffer = await file.arrayBuffer();
    assertNotAborted(signal);
    result = await sanitizePdfBytesRewrite(new Uint8Array(buffer), options, onProgress, signal);
  }

  const blob = new Blob([result.pdfBytes], { type: 'application/pdf' });
  return {
    blob,
    mimeType: 'application/pdf',
    outputFileName: buildOutputFileName(file.name, 'pdf', { sameFormat: true }),
    pageCount: result.pageCount,
    sanitizeMode: result.mode,
  };
}
