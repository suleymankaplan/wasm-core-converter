import { buildOutputFileName, getOutputMimeType } from '../utils/formats';

export async function convertWithCanvas(file, targetFormat, options = {}, onProgress) {
  const quality = typeof options.quality === 'number' ? options.quality : 0.9;
  const targetMime = getOutputMimeType(targetFormat);
  const objectUrl = URL.createObjectURL(file);

  if (onProgress) onProgress(20);

  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Görsel dosyası okunamadı veya bozuk.'));
      image.src = objectUrl;
    });

    if (onProgress) onProgress(60);

    const canvas = document.createElement('canvas');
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

    if (onProgress) onProgress(100);

    return {
      blob,
      mimeType: targetMime,
      outputFileName: buildOutputFileName(file.name, targetFormat),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
