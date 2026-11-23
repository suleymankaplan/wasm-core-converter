import { buildOutputFileName, getOutputMimeType } from '../utils/formats';

export async function convertWithHeic(file, targetFormat, options = {}, onProgress) {
  const quality = typeof options.quality === 'number' ? options.quality : 0.9;
  const targetMime = getOutputMimeType(targetFormat);

  if (onProgress) onProgress(15);

  const { default: heic2any } = await import('heic2any');

  if (onProgress) onProgress(30);

  const result = await heic2any({
    blob: file,
    toType: targetMime,
    quality,
  });

  if (onProgress) onProgress(85);

  const finalBlob = Array.isArray(result) ? result[0] : result;
  if (!finalBlob) {
    throw new Error('HEIC dönüşümü boş sonuç döndürdü.');
  }

  if (onProgress) onProgress(100);

  return {
    blob: finalBlob,
    mimeType: targetMime,
    outputFileName: buildOutputFileName(file.name, targetFormat),
  };
}
