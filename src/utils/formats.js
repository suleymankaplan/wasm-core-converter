export const LARGE_FILE_WARNING_BYTES = 500 * 1024 * 1024; // 500 MB

export const FORMAT_MAP = {
  // --- VİDEO FORMATLARI ---
  'video/mp4': { formats: ['mp4', 'mkv', 'mov', 'avi', 'flv', 'wmv', 'webm', 'mp3', 'gif'], engine: 'ffmpeg' },
  'video/x-matroska': { formats: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'mp3', 'gif'], engine: 'ffmpeg' },
  'video/quicktime': { formats: ['mov', 'mp4', 'mkv', 'avi', 'webm', 'mp3', 'gif'], engine: 'ffmpeg' },
  'video/x-msvideo': { formats: ['avi', 'mp4', 'mkv', 'webm', 'mp3', 'gif'], engine: 'ffmpeg' },
  'video/x-flv': { formats: ['mp4', 'flv', 'avi', 'mkv', 'mp3'], engine: 'ffmpeg' },
  'video/x-ms-wmv': { formats: ['mp4', 'mkv', 'avi', 'webm', 'mp3'], engine: 'ffmpeg' },
  'video/webm': { formats: ['mp4', 'mkv', 'webm', 'mp3', 'gif'], engine: 'ffmpeg' },

  // --- SES FORMATLARI ---
  'audio/mpeg': { formats: ['mp3', 'wav', 'ogg', 'aac', 'flac', 'm4a'], engine: 'ffmpeg' },
  'audio/wav': { formats: ['wav', 'mp3', 'ogg', 'aac', 'flac', 'm4a'], engine: 'ffmpeg' },
  'audio/x-wav': { formats: ['wav', 'mp3', 'ogg', 'aac', 'flac', 'm4a'], engine: 'ffmpeg' },
  'audio/x-m4a': { formats: ['m4a', 'mp3', 'wav', 'ogg', 'flac'], engine: 'ffmpeg' },
  'audio/mp4': { formats: ['m4a', 'mp3', 'wav', 'ogg', 'flac'], engine: 'ffmpeg' },
  'audio/ogg': { formats: ['ogg', 'mp3', 'wav', 'aac', 'flac'], engine: 'ffmpeg' },
  'audio/aac': { formats: ['aac', 'mp3', 'wav', 'ogg', 'flac'], engine: 'ffmpeg' },
  'audio/flac': { formats: ['flac', 'mp3', 'wav', 'ogg', 'aac', 'm4a'], engine: 'ffmpeg' },
  'audio/x-flac': { formats: ['flac', 'mp3', 'wav', 'ogg', 'aac', 'm4a'], engine: 'ffmpeg' },

  // --- RESİM & ANİMASYON ---
  'image/gif': { formats: ['mp4', 'webm', 'webp', 'png', 'mov', 'pdf'], engine: 'ffmpeg' },
  'image/png': { formats: ['webp', 'jpg', 'pdf', 'png'], engine: 'canvas' },
  'image/jpeg': { formats: ['webp', 'png', 'pdf', 'jpg'], engine: 'canvas' },
  'image/webp': { formats: ['jpg', 'png', 'pdf', 'webp'], engine: 'canvas' },
  'image/bmp': { formats: ['jpg', 'png', 'pdf', 'webp'], engine: 'canvas' },
  'image/avif': { formats: ['jpg', 'png', 'pdf', 'webp'], engine: 'canvas' },

  // --- APPLE FORMATLARI ---
  'image/heic': { formats: ['jpg', 'png', 'webp', 'pdf'], engine: 'heic2any' },
  'image/heif': { formats: ['jpg', 'png', 'webp', 'pdf'], engine: 'heic2any' },

  // --- DOKÜMAN ---
  'application/pdf': { formats: ['jpg', 'png', 'pdf'], engine: 'pdfjs' },
};

const EXTENSION_TO_MIME = {
  mp4: 'video/mp4',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  flv: 'video/x-flv',
  wmv: 'video/x-ms-wmv',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/x-m4a',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  gif: 'image/gif',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  pdf: 'application/pdf',
};

const OUTPUT_MIME_MAP = {
  // Video
  mp4: 'video/mp4',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  flv: 'video/x-flv',
  wmv: 'video/x-ms-wmv',
  webm: 'video/webm',
  // Audio
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  // Image
  gif: 'image/gif',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  // Document
  pdf: 'application/pdf',
  // Archive
  zip: 'application/zip',
};

export const ENGINE_LABELS = {
  ffmpeg: 'FFmpeg.wasm',
  canvas: 'HTML5 Canvas',
  heic2any: 'HEIC2Any (WASM)',
  pdfjs: 'PDF.js + JSZip',
  pdfSanitize: 'PDF Arındırıcı',
  img2pdf: 'Canvas → PDF',
  opencv: 'OpenCV.wasm (Akıllı Tarama)',
  ocr: 'Tesseract.wasm (SIMD OCR)',
  redaction: 'PII Redaksiyon Motoru',
  'opencv+ocr+pii': 'Bütünleşik Boru Hattı (OpenCV + OCR + PII)',
};

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'bmp',
  'avif',
  'gif',
  'heic',
  'heif',
]);

export function isImageFile(file) {
  if (!file || !file.name) return false;
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const rawExt = extractExtension(file.name);
  return IMAGE_EXTENSIONS.has(rawExt);
}

export function isHeicFile(file) {
  if (!file || !file.name) return false;
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/heic' || mime === 'image/heif') return true;
  const rawExt = extractExtension(file.name);
  return rawExt === 'heic' || rawExt === 'heif';
}

export function isPdfFile(file) {
  if (!file) return false;
  const mime = (file.type || '').toLowerCase();
  if (mime === 'application/pdf') return true;
  if (!file.name) return false;
  return extractExtension(file.name) === 'pdf';
}

export function extractExtension(filename = '') {
  const parts = filename.split('.');
  if (parts.length < 2) return '';
  return parts.pop().toLowerCase();
}

export function normalizeExtension(ext = '') {
  const lower = ext.toLowerCase();
  if (lower === 'jpeg') return 'jpg';
  if (lower === 'heif') return 'heic';
  return lower;
}

export function getOutputMimeType(ext = '') {
  const lower = ext.toLowerCase();
  return OUTPUT_MIME_MAP[lower] || 'application/octet-stream';
}

export function resolveFileConfig(file) {
  if (!file || !file.name) return null;

  const rawExt = extractExtension(file.name);
  const normalizedExt = normalizeExtension(rawExt);
  let mime = (file.type || '').toLowerCase();

  if (!mime || mime === 'application/octet-stream') {
    mime = EXTENSION_TO_MIME[rawExt] || '';
  }

  let config = FORMAT_MAP[mime];

  if (!config && rawExt && EXTENSION_TO_MIME[rawExt]) {
    config = FORMAT_MAP[EXTENSION_TO_MIME[rawExt]];
  }

  if (!config) {
    if (mime.startsWith('video/') || mime.startsWith('audio/')) {
      config = { formats: ['mp4', 'mkv', 'mp3', 'wav'], engine: 'ffmpeg' };
    } else if (mime.startsWith('image/')) {
      config = { formats: ['webp', 'jpg', 'png', 'pdf'], engine: 'canvas' };
    } else if (mime === 'application/pdf') {
      config = { formats: ['jpg', 'png', 'pdf'], engine: 'pdfjs' };
    } else {
      return null;
    }
  }

  const otherFormats = config.formats.filter(
    (fmt) => normalizeExtension(fmt) !== normalizedExt
  );
  const sameFormats = config.formats.filter(
    (fmt) => normalizeExtension(fmt) === normalizedExt
  );
  const allowedFormats = [...otherFormats, ...sameFormats];

  return {
    engine: config.engine,
    sourceFormat: rawExt || mime.split('/')[1] || 'dosya',
    normalizedSourceFormat: normalizedExt,
    allowedFormats,
  };
}

export function buildOutputFileName(originalName = 'file', targetExt = 'bin', options = {}) {
  const baseName = originalName.replace(/\.[^/.]+$/, '').replace(/[^\w.-]/g, '_') || 'dosya';
  const prefix = options?.sameFormat ? 'cleaned' : 'converted';
  return `${prefix}_${baseName}.${targetExt}`;
}

export function formatBytes(bytes, decimals = 2) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Bayt';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bayt', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}
