import { buildOutputFileName, getOutputMimeType } from '../utils/formats';

let pdfLoadPromise = null;

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('İşlem iptal edildi.', 'AbortError');
  }
}

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Script yüklenemedi: ${src}`)), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error(`Script yüklenemedi: ${src}`));
    };
    document.body.appendChild(script);
  });
}

export function isPdfEngineLoaded() {
  return typeof window !== 'undefined' && Boolean(window.pdfjsLib && window.JSZip);
}

export async function ensurePdfEngineLoaded() {
  if (isPdfEngineLoaded()) return;
  if (pdfLoadPromise) return pdfLoadPromise;

  const baseUrl = import.meta.env.BASE_URL;
  pdfLoadPromise = Promise.all([
    loadScriptOnce(`${baseUrl}pdfjs/pdf.min.js`),
    loadScriptOnce(`${baseUrl}pdfjs/jszip.min.js`),
  ])
    .then(() => {
      if (!window.pdfjsLib || !window.JSZip) {
        throw new Error('PDF.js veya JSZip kütüphanesi başlatılamadı.');
      }
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${baseUrl}pdfjs/pdf.worker.min.js`;
    })
    .catch((err) => {
      pdfLoadPromise = null;
      throw err;
    });

  return pdfLoadPromise;
}

export async function convertWithPdf(file, targetFormat, options = {}, onProgress, signal) {
  assertNotAborted(signal);
  await ensurePdfEngineLoaded();
  assertNotAborted(signal);

  const scale = Number(options.pdfScale) || 2.0;
  const quality = typeof options.quality === 'number' ? options.quality : 0.9;
  const targetMime = getOutputMimeType(targetFormat);

  const arrayBuffer = await file.arrayBuffer();
  assertNotAborted(signal);

  const typedArray = new Uint8Array(arrayBuffer);
  const pdf = await window.pdfjsLib.getDocument(typedArray).promise;

  try {
    assertNotAborted(signal);

    const totalPages = pdf.numPages;

    if (totalPages === 0) {
      throw new Error('PDF dosyasında dönüştürülecek sayfa bulunamadı.');
    }

    // Tek sayfalık PDF ise doğrudan tek görsel, çok sayfalıysa ZIP olarak paketleyelim.
    const zip = totalPages > 1 ? new window.JSZip() : null;
    let singlePageBlob = null;

    for (let i = 1; i <= totalPages; i++) {
      assertNotAborted(signal);

      const page = await pdf.getPage(i);
      const canvas = document.createElement('canvas');

      try {
        assertNotAborted(signal);

        const viewport = page.getViewport({ scale });
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Tarayıcı 2D Canvas bağlamı oluşturamadı.');
        }

        canvas.height = viewport.height;
        canvas.width = viewport.width;

        if (targetMime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        const renderTask = page.render({ canvasContext: ctx, viewport });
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

        const imgBlob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            (result) => {
              if (!result) reject(new Error(`Sayfa ${i} görsele dönüştürülemedi.`));
              else resolve(result);
            },
            targetMime,
            quality
          );
        });

        assertNotAborted(signal);

        if (totalPages === 1) {
          singlePageBlob = imgBlob;
        } else {
          zip.file(`sayfa_${String(i).padStart(3, '0')}.${targetFormat}`, imgBlob);
        }

        if (onProgress) {
          onProgress(Math.round((i / totalPages) * 95));
        }
      } finally {
        // Canvas ve PDF.js sayfa belleğini hata/iptal durumunda dahi serbest bırak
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

    if (totalPages === 1 && singlePageBlob) {
      if (onProgress) onProgress(100);
      return {
        blob: singlePageBlob,
        mimeType: targetMime,
        outputFileName: buildOutputFileName(file.name, targetFormat),
        pageCount: 1,
      };
    }

    const zipBlob = await zip.generateAsync({ type: 'blob' });
    assertNotAborted(signal);

    if (onProgress) onProgress(100);

    return {
      blob: zipBlob,
      mimeType: 'application/zip',
      outputFileName: buildOutputFileName(file.name, 'zip'),
      pageCount: totalPages,
    };
  } finally {
    try {
      await pdf.destroy();
    } catch {
      // yoksay
    }
  }
}
