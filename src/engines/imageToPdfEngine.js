import { buildOutputFileName, isHeicFile } from '../utils/formats';
import { isJpegInput, stripJpegMetadataLossless } from '../utils/jpegLosslessSanitizer';

const PAGE_DIMENSIONS_PT = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
};

const MAX_PDF_DIMENSION_PT = 14400; // PDF 1.4 maksimum kullanıcı birimi sınırı
const DEFAULT_MARGIN_PT = 24;
const PX_TO_PT = 0.75; // 96 DPI -> 72 DPI

const textEncoder = new TextEncoder();

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('İşlem iptal edildi.', 'AbortError');
  }
}

function formatPdfNumber(value) {
  const rounded = Math.round(value * 100) / 100;
  if (Object.is(rounded, -0)) return '0';
  return String(rounded);
}

/**
 * Görsel boyutlarına ve seçilen sayfa biçimine göre PDF sayfa boyutunu ve
 * görsel yerleştirme koordinatlarını (pt cinsinden) hesaplar.
 */
export function computePageLayout(imgWidth, imgHeight, pageSize = 'a4', margin = DEFAULT_MARGIN_PT) {
  if (!Number.isFinite(imgWidth) || !Number.isFinite(imgHeight) || imgWidth <= 0 || imgHeight <= 0) {
    throw new Error('Geçersiz görsel boyutları.');
  }

  if (pageSize === 'fit') {
    let pageWidth = imgWidth * PX_TO_PT;
    let pageHeight = imgHeight * PX_TO_PT;
    const maxDim = Math.max(pageWidth, pageHeight);

    if (maxDim > MAX_PDF_DIMENSION_PT) {
      const clampScale = MAX_PDF_DIMENSION_PT / maxDim;
      pageWidth *= clampScale;
      pageHeight *= clampScale;
    }

    return {
      pageWidth,
      pageHeight,
      drawWidth: pageWidth,
      drawHeight: pageHeight,
      offsetX: 0,
      offsetY: 0,
    };
  }

  const preset = PAGE_DIMENSIONS_PT[pageSize] || PAGE_DIMENSIONS_PT.a4;
  const isLandscape = imgWidth > imgHeight;
  const pageWidth = isLandscape ? preset.height : preset.width;
  const pageHeight = isLandscape ? preset.width : preset.height;

  const safeMargin = Math.max(0, Math.min(margin, Math.min(pageWidth, pageHeight) / 4));
  const availWidth = Math.max(1, pageWidth - safeMargin * 2);
  const availHeight = Math.max(1, pageHeight - safeMargin * 2);

  const scale = Math.min(availWidth / imgWidth, availHeight / imgHeight);
  const drawWidth = imgWidth * scale;
  const drawHeight = imgHeight * scale;
  const offsetX = (pageWidth - drawWidth) / 2;
  const offsetY = (pageHeight - drawHeight) / 2;

  return {
    pageWidth,
    pageHeight,
    drawWidth,
    drawHeight,
    offsetX,
    offsetY,
  };
}

/**
 * JPEG bayt dizilerinden standart PDF 1.4 belgesi üretir.
 * Harici kütüphane gerektirmez; EXIF/üst veri sızdırmaz.
 */
export function buildPdfFromJpegPages(pages, options = {}) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error('PDF oluşturmak için en az bir görsel gereklidir.');
  }

  const pageSize = options.pageSize || 'a4';
  const margin = typeof options.margin === 'number' ? options.margin : DEFAULT_MARGIN_PT;

  const chunks = [];
  let currentOffset = 0;

  const pushBytes = (bytes) => {
    chunks.push(bytes);
    currentOffset += bytes.byteLength;
  };

  const pushText = (str) => {
    pushBytes(textEncoder.encode(str));
  };

  const totalObjects = 2 + pages.length * 3;
  const objectOffsets = new Array(totalObjects + 1).fill(0);

  // PDF 1.4 Başlığı + ikili dosya belirteci
  pushText('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Nesne 1: Catalog
  objectOffsets[1] = currentOffset;
  pushText('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Nesne 2: Pages
  const kidsRefs = pages.map((_, idx) => `${3 + idx * 3} 0 R`).join(' ');
  objectOffsets[2] = currentOffset;
  pushText(`2 0 obj\n<< /Type /Pages /Kids [ ${kidsRefs} ] /Count ${pages.length} >>\nendobj\n`);

  // Her sayfa için 3 nesne: Page, Image XObject, Content Stream
  pages.forEach((page, idx) => {
    const { jpegBytes, width, height, pageWidthPt, pageHeightPt } = page || {};
    if (!(jpegBytes instanceof Uint8Array) || jpegBytes.byteLength === 0) {
      throw new Error(`Sayfa ${idx + 1} için geçerli JPEG verisi oluşturulamadı.`);
    }

    const hasExplicitSize =
      Number.isFinite(pageWidthPt) &&
      Number.isFinite(pageHeightPt) &&
      pageWidthPt > 0 &&
      pageHeightPt > 0;

    const layout = hasExplicitSize
      ? {
          pageWidth: pageWidthPt,
          pageHeight: pageHeightPt,
          drawWidth: pageWidthPt,
          drawHeight: pageHeightPt,
          offsetX: 0,
          offsetY: 0,
        }
      : computePageLayout(width, height, pageSize, margin);
    const pageObjId = 3 + idx * 3;
    const imageObjId = 4 + idx * 3;
    const contentObjId = 5 + idx * 3;

    // Page nesnesi
    objectOffsets[pageObjId] = currentOffset;
    pushText(
      `${pageObjId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R ` +
        `/MediaBox [0 0 ${formatPdfNumber(layout.pageWidth)} ${formatPdfNumber(layout.pageHeight)}] ` +
        `/Resources << /XObject << /Im0 ${imageObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>\n` +
        `endobj\n`
    );

    // Image XObject (DCTDecode / JPEG)
    objectOffsets[imageObjId] = currentOffset;
    pushText(
      `${imageObjId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image ` +
        `/Width ${Math.round(width)} /Height ${Math.round(height)} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
        `/Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\n` +
        `stream\n`
    );
    pushBytes(jpegBytes);
    pushText('\nendstream\nendobj\n');

    // Content stream
    const contentStr =
      `q\n` +
      `${formatPdfNumber(layout.drawWidth)} 0 0 ${formatPdfNumber(layout.drawHeight)} ` +
      `${formatPdfNumber(layout.offsetX)} ${formatPdfNumber(layout.offsetY)} cm\n` +
      `/Im0 Do\n` +
      `Q\n`;
    const contentBytes = textEncoder.encode(contentStr);

    objectOffsets[contentObjId] = currentOffset;
    pushText(`${contentObjId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
    pushBytes(contentBytes);
    pushText('endstream\nendobj\n');
  });

  // Çapraz başvuru tablosu (xref)
  const xrefOffset = currentOffset;
  pushText(`xref\n0 ${totalObjects + 1}\n`);
  pushText('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id++) {
    const padded = String(objectOffsets[id]).padStart(10, '0');
    pushText(`${padded} 00000 n \n`);
  }

  // Trailer
  pushText(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  // Tüm parçaları tek Uint8Array içinde birleştir
  const output = new Uint8Array(currentOffset);
  let writePos = 0;
  for (const chunk of chunks) {
    output.set(chunk, writePos);
    writePos += chunk.byteLength;
  }

  return output;
}

async function decodeHeicIfNeeded(file, quality, signal) {
  if (!isHeicFile(file)) {
    return file;
  }

  assertNotAborted(signal);
  const { default: heic2any } = await import('heic2any');
  assertNotAborted(signal);

  const conversionPromise = heic2any({
    blob: file,
    toType: 'image/jpeg',
    quality,
  });

  let result;
  if (signal) {
    let onAbort;
    const abortPromise = new Promise((_, reject) => {
      if (signal.aborted) {
        reject(new DOMException('İşlem iptal edildi.', 'AbortError'));
        return;
      }
      onAbort = () => reject(new DOMException('İşlem iptal edildi.', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
    });

    try {
      conversionPromise.catch(() => {});
      result = await Promise.race([conversionPromise, abortPromise]);
    } finally {
      if (onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  } else {
    result = await conversionPromise;
  }

  assertNotAborted(signal);
  const decoded = Array.isArray(result) ? result[0] : result;
  if (!decoded) {
    throw new Error(`HEIC dosyası çözümlenemedi: ${file.name}`);
  }
  return decoded;
}

async function rasterizeWithOffscreenCanvas(blob, quality, signal) {
  assertNotAborted(signal);
  let bitmap = null;
  let canvas = null;

  try {
    bitmap = await createImageBitmap(blob);
    assertNotAborted(signal);

    const width = bitmap.width;
    const height = bitmap.height;

    canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Şeffaf görsellerde (PNG/WebP/GIF) siyah arka plan oluşmaması için beyaz zemin uygula
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0);
    assertNotAborted(signal);

    const jpegBlob = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality,
    });
    assertNotAborted(signal);

    if (!jpegBlob) return null;

    const buffer = await jpegBlob.arrayBuffer();
    assertNotAborted(signal);

    return {
      jpegBytes: new Uint8Array(buffer),
      width,
      height,
    };
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // yoksay
      }
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

async function rasterizeWithHtmlCanvas(blob, quality, signal) {
  assertNotAborted(signal);
  const objectUrl = URL.createObjectURL(blob);
  let image = null;
  let canvas = null;

  try {
    const img = await new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('İşlem iptal edildi.', 'AbortError'));
        return;
      }

      image = new Image();

      const cleanupListeners = () => {
        if (signal) {
          signal.removeEventListener('abort', handleAbort);
        }
        if (image) {
          image.onload = null;
          image.onerror = null;
        }
      };

      const handleAbort = () => {
        cleanupListeners();
        if (image) {
          image.src = '';
        }
        reject(new DOMException('İşlem iptal edildi.', 'AbortError'));
      };

      if (signal) {
        signal.addEventListener('abort', handleAbort, { once: true });
      }

      image.onload = () => {
        cleanupListeners();
        resolve(image);
      };
      image.onerror = () => {
        cleanupListeners();
        reject(new Error('Görsel dosyası okunamadı veya bozuk.'));
      };
      image.src = objectUrl;
    });

    assertNotAborted(signal);

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Tarayıcı 2D Canvas bağlamı oluşturamadı.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0);
    assertNotAborted(signal);

    const jpegBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (!result) reject(new Error('Görsel PDF sayfası için işlenemedi.'));
          else resolve(result);
        },
        'image/jpeg',
        quality
      );
    });

    assertNotAborted(signal);
    const buffer = await jpegBlob.arrayBuffer();
    assertNotAborted(signal);

    return {
      jpegBytes: new Uint8Array(buffer),
      width,
      height,
    };
  } finally {
    if (image) {
      image.onload = null;
      image.onerror = null;
      image.src = '';
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    URL.revokeObjectURL(objectUrl);
  }
}

async function rasterizeImageFileToJpeg(file, quality, signal) {
  // Orijinal JPEG %100 kalitede PDF'e gömülüyorsa Canvas'ta yeniden sıkıştırmadan
  // üst verileri kayıpsız temizleyip doğrudan /DCTDecode akışına aktar (boyut şişmesini önler).
  if (quality >= 0.99 && isJpegInput(file)) {
    try {
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      assertNotAborted(signal);
      const stripped = stripJpegMetadataLossless(rawBytes);
      if (stripped.ok && stripped.pdfCompatible) {
        return {
          jpegBytes: stripped.bytes,
          width: stripped.width,
          height: stripped.height,
        };
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new DOMException('İşlem iptal edildi.', 'AbortError');
      }
      // Uyumlu değilse standart Canvas yoluna düş
    }
  }

  const sourceBlob = await decodeHeicIfNeeded(file, quality, signal);
  assertNotAborted(signal);

  const canUseOffscreen =
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas.prototype?.convertToBlob === 'function';

  if (canUseOffscreen) {
    try {
      const result = await rasterizeWithOffscreenCanvas(sourceBlob, quality, signal);
      if (result) return result;
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new DOMException('İşlem iptal edildi.', 'AbortError');
      }
    }
  }

  return rasterizeWithHtmlCanvas(sourceBlob, quality, signal);
}

/**
 * Tek veya birden fazla görsel dosyasını (PNG, JPG, WebP, BMP, AVIF, GIF, HEIC/HEIF)
 * cihaz içinde tamamen yerel olarak tek bir PDF belgesine dönüştürür.
 */
export async function convertImagesToPdf(filesInput, options = {}, onProgress, signal) {
  assertNotAborted(signal);

  const files = Array.isArray(filesInput) ? filesInput.filter(Boolean) : [filesInput].filter(Boolean);
  if (files.length === 0) {
    throw new Error('PDF oluşturmak için en az bir görsel seçilmelidir.');
  }

  const quality = typeof options.quality === 'number' ? options.quality : 0.9;
  const pageSize = options.pdfPageSize || 'a4';

  if (onProgress) onProgress(5);

  const pages = [];
  for (let i = 0; i < files.length; i++) {
    assertNotAborted(signal);
    const pageData = await rasterizeImageFileToJpeg(files[i], quality, signal);
    pages.push(pageData);

    if (onProgress) {
      const pct = Math.round(5 + ((i + 1) / files.length) * 85);
      onProgress(pct);
    }
  }

  assertNotAborted(signal);
  const pdfBytes = buildPdfFromJpegPages(pages, { pageSize });
  assertNotAborted(signal);

  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const outputFileName =
    files.length === 1
      ? buildOutputFileName(files[0].name, 'pdf')
      : buildOutputFileName(
          `${files[0].name.replace(/\.[^/.]+$/, '')}_${files.length}_sayfa.img`,
          'pdf'
        );

  if (onProgress) onProgress(100);

  return {
    blob,
    mimeType: 'application/pdf',
    outputFileName,
    pageCount: pages.length,
  };
}
