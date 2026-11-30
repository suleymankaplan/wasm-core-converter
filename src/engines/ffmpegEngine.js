import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import {
  buildOutputFileName,
  extractExtension,
  getOutputMimeType,
  normalizeExtension,
} from '../utils/formats';

const VIDEO_FORMATS = new Set(['mp4', 'mkv', 'mov', 'avi', 'flv', 'wmv', 'webm']);
const AUDIO_FORMATS = new Set(['mp3', 'wav', 'ogg', 'aac', 'flac', 'm4a']);
const AUDIO_BITRATE_FORMATS = new Set(['mp3', 'aac', 'ogg', 'm4a']);

let ffmpegInstance = null;
let loadedMode = null; // 'mt' | 'st' | null
let loadPromise = null;
let activeBlobUrls = [];

function safeRevokeObjectURL(url) {
  if (!url) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // yoksay
  }
}

function revokeActiveBlobUrls() {
  for (const url of activeBlobUrls) {
    safeRevokeObjectURL(url);
  }
  activeBlobUrls = [];
}

export function supportsMultiThread() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.crossOriginIsolated) &&
    typeof SharedArrayBuffer !== 'undefined'
  );
}

async function fetchWithCacheFallback(url) {
  try {
    const response = await fetch(url);
    if (response.ok) return response;
  } catch {
    // Ağ kapalıysa aşağıda Cache Storage'dan doğrudan kontrol edilecek
  }

  if (typeof caches !== 'undefined') {
    const absoluteUrl = new URL(url, window.location.origin).href;
    const cached =
      (await caches.match(absoluteUrl, { ignoreSearch: true })) ||
      (await caches.match(url, { ignoreSearch: true }));
    if (cached && cached.ok) {
      return cached;
    }
  }

  throw new Error(`Motor dosyası indirilemedi veya önbellekte bulunamadı: ${url}`);
}

async function fetchAsBlobURLWithProgress(url, mimeType, onProgress) {
  const response = await fetchWithCacheFallback(url);

  const contentLengthHeader = response.headers.get('Content-Length');
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;

  if (!response.body || !Number.isFinite(contentLength) || contentLength <= 0) {
    const buffer = await response.arrayBuffer();
    if (onProgress) onProgress(100);
    return URL.createObjectURL(new Blob([buffer], { type: mimeType }));
  }

  const reader = response.body.getReader();
  let receivedLength = 0;
  const chunks = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      receivedLength += value.length;
      if (onProgress) {
        const percent = Math.min(100, Math.round((receivedLength / contentLength) * 100));
        onProgress(percent);
      }
    }
  }

  if (onProgress) onProgress(100);

  return URL.createObjectURL(new Blob(chunks, { type: mimeType }));
}

export function isFFmpegLoaded() {
  return Boolean(ffmpegInstance && loadedMode);
}

export function getFFmpegMode() {
  return loadedMode;
}

export async function ensureFFmpegLoaded({ onProgress } = {}) {
  if (ffmpegInstance && loadedMode) {
    if (onProgress) onProgress(100);
    return { mode: loadedMode };
  }

  if (loadPromise) {
    return loadPromise;
  }

  loadPromise = (async () => {
    const instance = new FFmpeg();
    const useMultiThread = supportsMultiThread();
    const baseUrl = import.meta.env.BASE_URL;
    const persistentBlobUrls = [];
    let wasmURL = null;

    try {
      if (useMultiThread) {
        const coreURL = await fetchAsBlobURLWithProgress(
          `${baseUrl}ffmpeg/ffmpeg-core.js`,
          'text/javascript'
        );
        persistentBlobUrls.push(coreURL);
        const workerURL = await fetchAsBlobURLWithProgress(
          `${baseUrl}ffmpeg/ffmpeg-core.worker.js`,
          'text/javascript'
        );
        persistentBlobUrls.push(workerURL);
        wasmURL = await fetchAsBlobURLWithProgress(
          `${baseUrl}ffmpeg/ffmpeg-core.wasm`,
          'application/wasm',
          onProgress
        );

        await instance.load({ coreURL, wasmURL, workerURL });

        // Derlenmiş wasmModule PThread worker'larına postMessage ile aktarılır;
        // wasmURL yükleme sonrası tekrar okunmayacağından RAM için hemen serbest bırakılır.
        safeRevokeObjectURL(wasmURL);
        wasmURL = null;

        // Çoklu çekirdek (PThread) worker'ları ffmpeg.exec() sırasında coreURL ve workerURL'yi
        // tekrar yükler; bu yüzden bu URL'ler motor sonlandırılana (cancelFFmpeg) kadar canlı tutulur.
        revokeActiveBlobUrls();
        activeBlobUrls = persistentBlobUrls;
        ffmpegInstance = instance;
        loadedMode = 'mt';
        return { mode: 'mt' };
      }

      // Cross-Origin Isolation veya SharedArrayBuffer yoksa yerel tek çekirdekli @ffmpeg/core fallback
      // (Harici CDN kullanmaz; Cache Storage üzerinden çevrimdışı da çalışır)
      const coreURL = await fetchAsBlobURLWithProgress(
        `${baseUrl}ffmpeg/st/ffmpeg-core.js`,
        'text/javascript'
      );
      persistentBlobUrls.push(coreURL);
      wasmURL = await fetchAsBlobURLWithProgress(
        `${baseUrl}ffmpeg/st/ffmpeg-core.wasm`,
        'application/wasm',
        onProgress
      );

      await instance.load({ coreURL, wasmURL });

      safeRevokeObjectURL(wasmURL);
      wasmURL = null;

      revokeActiveBlobUrls();
      activeBlobUrls = persistentBlobUrls;
      ffmpegInstance = instance;
      loadedMode = 'st';
      return { mode: 'st' };
    } catch (err) {
      safeRevokeObjectURL(wasmURL);
      for (const url of persistentBlobUrls) {
        safeRevokeObjectURL(url);
      }
      ffmpegInstance = null;
      loadedMode = null;
      throw err;
    } finally {
      loadPromise = null;
    }
  })();

  return loadPromise;
}

export function cancelFFmpeg() {
  if (ffmpegInstance) {
    try {
      ffmpegInstance.terminate();
    } catch {
      // zaten sonlanmış olabilir
    }
  }
  revokeActiveBlobUrls();
  ffmpegInstance = null;
  loadedMode = null;
  loadPromise = null;
}

function buildFFmpegCommands(inputName, tempOutputName, targetExt, options, sameFormat) {
  const stripMetadata = options.stripMetadata !== false;
  const metadataArgs = stripMetadata ? ['-map_metadata', '-1'] : [];

  if (targetExt === 'png' || targetExt === 'jpg') {
    return {
      primary: ['-i', inputName, '-vframes', '1', ...metadataArgs, tempOutputName],
      fallback: null,
    };
  }

  if (targetExt === 'gif') {
    const fps = Number(options.gifFps) || 10;
    const width = Number(options.gifWidth) || 320;
    return {
      primary: [
        '-i',
        inputName,
        '-vf',
        `fps=${fps},scale=${width}:-1:flags=lanczos`,
        ...metadataArgs,
        tempOutputName,
      ],
      fallback: null,
    };
  }

  if (sameFormat && VIDEO_FORMATS.has(targetExt)) {
    return {
      primary: ['-i', inputName, '-c', 'copy', ...metadataArgs, tempOutputName],
      fallback: ['-i', inputName, ...metadataArgs, tempOutputName],
    };
  }

  if (AUDIO_FORMATS.has(targetExt)) {
    if (AUDIO_BITRATE_FORMATS.has(targetExt) && options.audioBitrate) {
      return {
        primary: ['-i', inputName, '-vn', '-b:a', options.audioBitrate, ...metadataArgs, tempOutputName],
        fallback: null,
      };
    }

    if (sameFormat) {
      return {
        primary: ['-i', inputName, '-vn', '-c:a', 'copy', ...metadataArgs, tempOutputName],
        fallback: ['-i', inputName, '-vn', ...metadataArgs, tempOutputName],
      };
    }

    return {
      primary: ['-i', inputName, '-vn', ...metadataArgs, tempOutputName],
      fallback: null,
    };
  }

  return {
    primary: ['-i', inputName, ...metadataArgs, tempOutputName],
    fallback: null,
  };
}

export async function convertWithFFmpeg(file, targetFormat, options = {}, onProgress) {
  await ensureFFmpegLoaded();
  const ffmpeg = ffmpegInstance;
  if (!ffmpeg) {
    throw new Error('FFmpeg motoru başlatılamadı.');
  }

  const targetExt = normalizeExtension(targetFormat);
  const sourceExt = normalizeExtension(extractExtension(file.name));
  const sameFormat = Boolean(sourceExt && sourceExt === targetExt);

  const cleanName = file.name.replace(/[^\w.-]/g, '_');
  const stamp = Date.now();
  const inputName = `in_${stamp}_${cleanName}`;
  const tempOutputName = `out_${stamp}.${targetExt}`;

  const progressHandler = ({ progress }) => {
    if (onProgress && Number.isFinite(progress) && progress >= 0 && progress <= 1) {
      onProgress(Math.round(progress * 100));
    }
  };

  ffmpeg.on('progress', progressHandler);

  try {
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    const { primary, fallback } = buildFFmpegCommands(
      inputName,
      tempOutputName,
      targetExt,
      options,
      sameFormat
    );

    let exitCode = await ffmpeg.exec(primary);

    if (exitCode !== 0 && fallback) {
      try {
        await ffmpeg.deleteFile(tempOutputName);
      } catch {
        // yoksay
      }
      exitCode = await ffmpeg.exec(fallback);
    }

    if (exitCode !== 0) {
      throw new Error(`FFmpeg dönüştürme işlemi başarısız oldu (çıkış kodu: ${exitCode}).`);
    }

    const data = await ffmpeg.readFile(tempOutputName);
    const mimeType = getOutputMimeType(targetFormat);
    const blob = new Blob([data], { type: mimeType });

    return {
      blob,
      mimeType,
      outputFileName: buildOutputFileName(file.name, targetFormat, { sameFormat }),
    };
  } finally {
    try {
      ffmpeg.off('progress', progressHandler);
    } catch {
      // yoksay
    }
    if (ffmpegInstance === ffmpeg) {
      try {
        await ffmpeg.deleteFile(inputName);
      } catch {
        // yoksay
      }
      try {
        await ffmpeg.deleteFile(tempOutputName);
      } catch {
        // yoksay
      }
    }
  }
}
