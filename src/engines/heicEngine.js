import { buildOutputFileName, getOutputMimeType } from '../utils/formats';

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('İşlem iptal edildi.', 'AbortError');
  }
}

export async function convertWithHeic(file, targetFormat, options = {}, onProgress, signal) {
  assertNotAborted(signal);

  const quality = typeof options.quality === 'number' ? options.quality : 0.9;
  const targetMime = getOutputMimeType(targetFormat);

  if (onProgress) onProgress(15);

  const { default: heic2any } = await import('heic2any');

  assertNotAborted(signal);

  if (onProgress) onProgress(30);

  const conversionPromise = heic2any({
    blob: file,
    toType: targetMime,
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
      // İptal sonrası arka plandaki heic2any reddi unhandled rejection üretmesin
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

  if (onProgress) onProgress(85);

  const finalBlob = Array.isArray(result) ? result[0] : result;
  if (!finalBlob) {
    throw new Error('HEIC dönüşümü boş sonuç döndürdü.');
  }

  assertNotAborted(signal);

  if (onProgress) onProgress(100);

  return {
    blob: finalBlob,
    mimeType: targetMime,
    outputFileName: buildOutputFileName(file.name, targetFormat),
  };
}
