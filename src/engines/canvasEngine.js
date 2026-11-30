import {
  buildOutputFileName,
  extractExtension,
  getOutputMimeType,
  normalizeExtension,
} from '../utils/formats';

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('İşlem iptal edildi.', 'AbortError');
  }
}

async function convertWithOffscreenCanvas(file, targetMime, quality, onProgress, signal) {
  assertNotAborted(signal);
  let bitmap = null;
  let canvas = null;

  try {
    bitmap = await createImageBitmap(file);
    assertNotAborted(signal);

    if (onProgress) onProgress(60);

    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }

    // Şeffaf PNG/WebP görselleri JPEG'e çevirirken siyah arka plan oluşmasını engelle
    if (targetMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.drawImage(bitmap, 0, 0);
    assertNotAborted(signal);

    const blob = await canvas.convertToBlob({
      type: targetMime,
      quality,
    });
    assertNotAborted(signal);

    if (!blob) {
      throw new Error('Görsel hedef formata dönüştürülemedi.');
    }

    return blob;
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

async function convertWithHtmlCanvas(file, targetMime, quality, onProgress, signal) {
  assertNotAborted(signal);
  const objectUrl = URL.createObjectURL(file);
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

    if (onProgress) onProgress(60);

    canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Tarayıcı 2D Canvas bağlamı oluşturamadı.');
    }

    // Şeffaf PNG/WebP görselleri JPEG'e çevirirken siyah arka plan oluşmasını engelle
    if (targetMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.drawImage(img, 0, 0);
    assertNotAborted(signal);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (!result) {
            reject(new Error('Görsel hedef formata dönüştürülemedi.'));
          } else {
            resolve(result);
          }
        },
        targetMime,
        quality
      );
    });

    assertNotAborted(signal);
    return blob;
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

export async function convertWithCanvas(file, targetFormat, options = {}, onProgress, signal) {
  assertNotAborted(signal);

  const quality = typeof options.quality === 'number' ? options.quality : 0.9;
  const targetMime = getOutputMimeType(targetFormat);
  const sourceExt = normalizeExtension(extractExtension(file.name));
  const normalizedTarget = normalizeExtension(targetFormat);
  const sameFormat = Boolean(sourceExt && sourceExt === normalizedTarget);

  if (onProgress) onProgress(20);

  let blob = null;
  const canUseOffscreen =
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas.prototype?.convertToBlob === 'function';

  if (canUseOffscreen) {
    try {
      blob = await convertWithOffscreenCanvas(file, targetMime, quality, onProgress, signal);
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new DOMException('İşlem iptal edildi.', 'AbortError');
      }
      // OffscreenCanvas/createImageBitmap bu görseli çözemezse klasik Image+Canvas yoluna düş
      blob = null;
    }
  }

  if (!blob) {
    blob = await convertWithHtmlCanvas(file, targetMime, quality, onProgress, signal);
  }

  assertNotAborted(signal);

  if (onProgress) onProgress(100);

  return {
    blob,
    mimeType: targetMime,
    outputFileName: buildOutputFileName(file.name, targetFormat, { sameFormat }),
  };
}
