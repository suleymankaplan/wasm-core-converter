import { buildOutputFileName, getOutputMimeType } from '../utils/formats';
import { computeSafeDimensions, DEFAULT_MAX_SCAN_EDGE } from '../utils/scanGeometry';
import { buildPdfFromJpegPages } from './imageToPdfEngine';
import { ensurePdfEngineLoaded } from './pdfEngine';

export const REDACTION_STYLES = [
  { value: 'black', label: 'Kalıcı Siyah Karartma (Standart)' },
  { value: 'labeled', label: 'Etiketli Karartma ([TCKN], [IBAN], [TEL])' },
  { value: 'pixelate', label: 'Pikselleştirme (Mozaik Maskeleme)' },
];

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('İşlem iptal edildi.', 'AbortError');
  }
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Orantılı PDF font sapmalarında PII baş/son karakterlerinin açıkta kalmaması için
 * yatayda daha korumacı (padX) ve dikeyde dengeli (padY) güvenlik payı hesaplar.
 */
export function computeRedactionPadding(boxHeight, paddingPx = 3) {
  const safeH = Math.max(1, Number(boxHeight) || 1);
  const rawPad = Number(paddingPx);
  const basePad = Number.isFinite(rawPad) ? Math.max(0, rawPad) : 3;
  if (basePad === 0) {
    const minimal = Math.round(safeH * 0.08);
    return { padX: minimal, padY: minimal };
  }
  return {
    padX: Math.max(basePad, 3, Math.round(safeH * 0.14)),
    padY: Math.max(basePad, Math.round(safeH * 0.08)),
  };
}

/**
 * Bir sayfadaki onaylı (enabled !== false) tüm PII bulgularının dikdörtgen kutularını
 * düzleştirerek [{ x0, y0, x1, y1, shortLabel }] biçiminde toplar.
 */
export function collectPageRedactionBoxes(findings = [], pageNumber = 1) {
  const result = [];
  for (const item of findings || []) {
    if (!item || item.enabled === false) continue;
    const itemPage = Number(item.pageNumber) || 1;
    if (itemPage !== pageNumber) continue;

    const boxes = Array.isArray(item.boxes) ? item.boxes : item.bbox ? [item.bbox] : [];
    for (const box of boxes) {
      if (!box) continue;
      result.push({
        x0: Number(box.x0) || 0,
        y0: Number(box.y0) || 0,
        x1: Number(box.x1) || 0,
        y1: Number(box.y1) || 0,
        shortLabel: item.shortLabel || item.category || 'GİZLİ',
      });
    }
  }
  return result;
}

export function scaleBoxesToDimensions(boxes, srcW, srcH, dstW, dstH) {
  if (!Array.isArray(boxes) || boxes.length === 0) return [];
  const scaleX = srcW > 0 ? dstW / srcW : 1;
  const scaleY = srcH > 0 ? dstH / srcH : 1;

  return boxes.map((box) => ({
    ...box,
    x0: box.x0 * scaleX,
    y0: box.y0 * scaleY,
    x1: box.x1 * scaleX,
    y1: box.y1 * scaleY,
  }));
}

/**
 * Ham RGBA piksel tamponu üzerinde verilen dikdörtgen bölgeleri kalıcı olarak karartır
 * ('black') veya mozaikler ('pixelate'). Orijinal piksel verileri üzerine yazıldığı için
 * geri döndürülemez redaksiyon sağlar; Node/Vitest ortamında doğrudan test edilebilir.
 */
export function applyRedactionsToRgbaBuffer(
  rgba,
  width,
  height,
  boxes,
  { style = 'black', paddingPx = 3 } = {}
) {
  if (!rgba || width <= 0 || height <= 0 || !Array.isArray(boxes) || boxes.length === 0) {
    return rgba;
  }

  for (const box of boxes) {
    const boxH = Math.max(1, box.y1 - box.y0);
    const { padX, padY } = computeRedactionPadding(boxH, paddingPx);
    const x0 = clamp(Math.floor(box.x0 - padX), 0, width - 1);
    const y0 = clamp(Math.floor(box.y0 - padY), 0, height - 1);
    const x1 = clamp(Math.ceil(box.x1 + padX), x0 + 1, width);
    const y1 = clamp(Math.ceil(box.y1 + padY), y0 + 1, height);

    if (style === 'pixelate') {
      const blockSize = Math.max(8, Math.round(Math.max(y1 - y0, 12) * 0.42));
      for (let by = y0; by < y1; by += blockSize) {
        const byEnd = Math.min(y1, by + blockSize);
        for (let bx = x0; bx < x1; bx += blockSize) {
          const bxEnd = Math.min(x1, bx + blockSize);
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let count = 0;
          for (let y = by; y < byEnd; y += 1) {
            for (let x = bx; x < bxEnd; x += 1) {
              const idx = (y * width + x) * 4;
              sumR += rgba[idx];
              sumG += rgba[idx + 1];
              sumB += rgba[idx + 2];
              count += 1;
            }
          }
          const avgR = count > 0 ? Math.round(sumR / count) : 0;
          const avgG = count > 0 ? Math.round(sumG / count) : 0;
          const avgB = count > 0 ? Math.round(sumB / count) : 0;
          for (let y = by; y < byEnd; y += 1) {
            for (let x = bx; x < bxEnd; x += 1) {
              const idx = (y * width + x) * 4;
              rgba[idx] = avgR;
              rgba[idx + 1] = avgG;
              rgba[idx + 2] = avgB;
              rgba[idx + 3] = 255;
            }
          }
        }
      }
    } else {
      // 'black' ve 'labeled' tabanı: pikselleri doğrudan #000000 ile kalıcı olarak ez
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const idx = (y * width + x) * 4;
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 255;
        }
      }
    }
  }

  return rgba;
}

function drawRedactionsOnCanvas(ctx, width, height, boxes, { style = 'black', paddingPx = 3 } = {}) {
  if (!boxes || boxes.length === 0) return;

  if (style === 'pixelate') {
    const imgData = ctx.getImageData(0, 0, width, height);
    applyRedactionsToRgbaBuffer(imgData.data, width, height, boxes, {
      style: 'pixelate',
      paddingPx,
    });
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  for (const box of boxes) {
    const boxH = Math.max(1, box.y1 - box.y0);
    const { padX, padY } = computeRedactionPadding(boxH, paddingPx);
    const x0 = clamp(Math.floor(box.x0 - padX), 0, width - 1);
    const y0 = clamp(Math.floor(box.y0 - padY), 0, height - 1);
    const x1 = clamp(Math.ceil(box.x1 + padX), x0 + 1, width);
    const y1 = clamp(Math.ceil(box.y1 + padY), y0 + 1, height);
    const rectW = x1 - x0;
    const rectH = y1 - y0;

    ctx.fillStyle = '#000000';
    ctx.fillRect(x0, y0, rectW, rectH);

    if (style === 'labeled' && rectW >= 34 && rectH >= 12) {
      const tag = `[${box.shortLabel || 'GİZLİ'}]`;
      const fontSize = Math.max(9, Math.min(22, Math.floor(rectH * 0.62)));
      ctx.save();
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, x0 + rectW / 2, y0 + rectH / 2, Math.max(10, rectW - 6));
      ctx.restore();
    }
  }
}

function buildRedactedFileName(originalName, outputFormat) {
  return buildOutputFileName(originalName, outputFormat, { sameFormat: false }).replace(
    /^converted_/,
    'redacted_'
  );
}

/**
 * Tek bir belge görseli (Blob/File veya { rgba, width, height }) üzerinde onaylı PII
 * kutularını piksellere kalıcı olarak işler ve üst verisiz PDF/PNG/JPG çıktısı üretir.
 */
export async function redactImageDocument(
  imageSource,
  findings,
  {
    sourceWidth = 0,
    sourceHeight = 0,
    fileName = 'belge.png',
    style = 'black',
    paddingPx = 3,
    outputFormat = 'pdf', // 'pdf' | 'png' | 'jpg'
    quality = 0.92,
    pdfPageSize = 'a4',
  } = {},
  { onProgress, signal } = {}
) {
  assertNotAborted(signal);
  if (onProgress) onProgress(10);

  let bitmap = null;
  const canvas = document.createElement('canvas');

  try {
    let width = 0;
    let height = 0;

    if (imageSource && imageSource.rgba && imageSource.width > 0 && imageSource.height > 0) {
      width = imageSource.width;
      height = imageSource.height;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('2D Canvas bağlamı oluşturulamadı.');
      ctx.putImageData(
        new ImageData(new Uint8ClampedArray(imageSource.rgba), width, height),
        0,
        0
      );
    } else if (typeof Blob !== 'undefined' && imageSource instanceof Blob) {
      bitmap = await createImageBitmap(imageSource);
      assertNotAborted(signal);
      width = bitmap.width;
      height = bitmap.height;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('2D Canvas bağlamı oluşturulamadı.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0);
    } else {
      throw new Error('Redaksiyon için geçerli bir görsel girdisi bulunamadı.');
    }

    assertNotAborted(signal);
    if (onProgress) onProgress(40);

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const rawBoxes = collectPageRedactionBoxes(findings, 1);
    const scaledBoxes = scaleBoxesToDimensions(
      rawBoxes,
      sourceWidth || width,
      sourceHeight || height,
      width,
      height
    );

    drawRedactionsOnCanvas(ctx, width, height, scaledBoxes, { style, paddingPx });
    assertNotAborted(signal);
    if (onProgress) onProgress(70);

    const encodeMime = outputFormat === 'png' ? 'image/png' : 'image/jpeg';
    const imageBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (res) => (res ? resolve(res) : reject(new Error('Redakte görsel kodlanamadı.'))),
        encodeMime,
        quality
      );
    });

    assertNotAborted(signal);

    let finalBlob = imageBlob;
    let mimeType = getOutputMimeType(outputFormat);

    if (outputFormat === 'pdf') {
      const jpegBuffer = await imageBlob.arrayBuffer();
      assertNotAborted(signal);
      const pdfBytes = buildPdfFromJpegPages(
        [{ jpegBytes: new Uint8Array(jpegBuffer), width, height }],
        { pageSize: pdfPageSize }
      );
      finalBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      mimeType = 'application/pdf';
    }

    if (onProgress) onProgress(100);

    return {
      blob: finalBlob,
      previewImageBlob: imageBlob,
      mimeType,
      outputFileName: buildRedactedFileName(fileName, outputFormat),
      width,
      height,
      pageCount: 1,
      redactedBoxCount: scaledBoxes.length,
    };
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // yoksay
      }
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Çok sayfalı PDF belgesini sayfa sayfa rasterize edip onaylı PII kutularını piksellere
 * kalıcı olarak işler ve altta kopyalanabilir metin, /Info, XMP veya artımlı %%EOF
 * katmanı barındırmayan sıfırdan temiz PDF 1.4 üretir.
 */
export async function redactPdfDocument(
  pdfFile,
  ocrPages,
  findings,
  {
    style = 'black',
    paddingPx = 3,
    pdfScale = 2.0,
    quality = 0.92,
    maxEdge = DEFAULT_MAX_SCAN_EDGE,
  } = {},
  { onProgress, signal } = {}
) {
  assertNotAborted(signal);
  await ensurePdfEngineLoaded();
  assertNotAborted(signal);

  const arrayBuffer = await pdfFile.arrayBuffer();
  assertNotAborted(signal);

  const pdf = await window.pdfjsLib.getDocument(new Uint8Array(arrayBuffer)).promise;

  try {
    assertNotAborted(signal);
    const totalPages = pdf.numPages;
    if (totalPages === 0) {
      throw new Error('Redakte edilecek PDF sayfası bulunamadı.');
    }

    const pageMap = new Map();
    for (const p of ocrPages || []) {
      pageMap.set(Number(p.pageNumber) || 1, p);
    }

    const renderedPages = [];
    let firstPagePreviewBlob = null;
    let totalRedactedBoxes = 0;

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      assertNotAborted(signal);
      const page = await pdf.getPage(pageNumber);
      const canvas = document.createElement('canvas');

      try {
        const baseViewport = page.getViewport({ scale: 1.0 });
        const safeDims = computeSafeDimensions(
          baseViewport.width * pdfScale,
          baseViewport.height * pdfScale,
          maxEdge
        );
        const effectiveScale = pdfScale * safeDims.scale;
        const viewport = page.getViewport({ scale: effectiveScale });

        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('2D Canvas bağlamı oluşturulamadı.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const renderTask = page.render({ canvasContext: ctx, viewport });
        const onAbort = () => {
          try {
            renderTask.cancel();
          } catch {
            // yoksay
          }
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        try {
          await renderTask.promise;
        } catch (err) {
          if (signal?.aborted || err?.name === 'RenderingCancelledException') {
            throw new DOMException('İşlem iptal edildi.', 'AbortError');
          }
          throw err;
        } finally {
          if (signal) signal.removeEventListener('abort', onAbort);
        }

        assertNotAborted(signal);

        const ocrPage = pageMap.get(pageNumber);
        const rawBoxes = collectPageRedactionBoxes(findings, pageNumber);
        const scaledBoxes = scaleBoxesToDimensions(
          rawBoxes,
          ocrPage?.width || canvas.width,
          ocrPage?.height || canvas.height,
          canvas.width,
          canvas.height
        );

        drawRedactionsOnCanvas(ctx, canvas.width, canvas.height, scaledBoxes, {
          style,
          paddingPx,
        });
        totalRedactedBoxes += scaledBoxes.length;

        const jpegBlob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            (res) =>
              res ? resolve(res) : reject(new Error(`Sayfa ${pageNumber} redakte edilemedi.`)),
            'image/jpeg',
            quality
          );
        });

        assertNotAborted(signal);
        if (pageNumber === 1) {
          firstPagePreviewBlob = jpegBlob;
        }

        const jpegBuffer = await jpegBlob.arrayBuffer();
        assertNotAborted(signal);

        renderedPages.push({
          jpegBytes: new Uint8Array(jpegBuffer),
          width: canvas.width,
          height: canvas.height,
          pageWidthPt: baseViewport.width,
          pageHeightPt: baseViewport.height,
        });

        if (onProgress) {
          onProgress(Math.round((pageNumber / totalPages) * 92));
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
    const pdfBytes = buildPdfFromJpegPages(renderedPages);
    assertNotAborted(signal);

    if (onProgress) onProgress(100);

    return {
      blob: new Blob([pdfBytes], { type: 'application/pdf' }),
      previewImageBlob: firstPagePreviewBlob,
      mimeType: 'application/pdf',
      outputFileName: buildRedactedFileName(pdfFile.name, 'pdf'),
      width: renderedPages[0]?.width || 0,
      height: renderedPages[0]?.height || 0,
      pageCount: renderedPages.length,
      redactedBoxCount: totalRedactedBoxes,
    };
  } finally {
    try {
      await pdf.destroy();
    } catch {
      // yoksay
    }
  }
}
