import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import { buildOutputFileName, getOutputMimeType } from '../utils/formats';

const ST_CDN_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';

let ffmpegInstance = null;
let loadedMode = null; // 'mt' | 'st' | null
let loadPromise = null;

async function fetchAsBlobURLWithProgress(url, mimeType, onProgress) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Motor dosyası indirilemedi (${response.status}): ${url}`);
  }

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
    chunks.push(value);
    receivedLength += value.length;
    if (onProgress) {
      const percent = Math.min(100, Math.round((receivedLength / contentLength) * 100));
      onProgress(percent);
    }
  }

  const combined = new Uint8Array(receivedLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  return URL.createObjectURL(new Blob([combined], { type: mimeType }));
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
    const isIsolated = typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);
    const localBase = `${import.meta.env.BASE_URL}ffmpeg`;

    const blobUrlsToRevoke = [];

    try {
      if (isIsolated) {
        const coreURL = await toBlobURL(`${localBase}/ffmpeg-core.js`, 'text/javascript');
        blobUrlsToRevoke.push(coreURL);
        const workerURL = await toBlobURL(`${localBase}/ffmpeg-core.worker.js`, 'text/javascript');
        blobUrlsToRevoke.push(workerURL);
        const wasmURL = await fetchAsBlobURLWithProgress(
          `${localBase}/ffmpeg-core.wasm`,
          'application/wasm',
          onProgress
        );
        blobUrlsToRevoke.push(wasmURL);

        await instance.load({ coreURL, wasmURL, workerURL });
        ffmpegInstance = instance;
        loadedMode = 'mt';
        return { mode: 'mt' };
      }

      // Cross-Origin Isolation yoksa (örn. GitHub Pages) tek çekirdekli @ffmpeg/core'a düş
      const coreURL = await toBlobURL(`${ST_CDN_BASE}/ffmpeg-core.js`, 'text/javascript');
      blobUrlsToRevoke.push(coreURL);
      const wasmURL = await fetchAsBlobURLWithProgress(
        `${ST_CDN_BASE}/ffmpeg-core.wasm`,
        'application/wasm',
        onProgress
      );
      blobUrlsToRevoke.push(wasmURL);

      await instance.load({ coreURL, wasmURL });
      ffmpegInstance = instance;
      loadedMode = 'st';
      return { mode: 'st' };
    } catch (err) {
      ffmpegInstance = null;
      loadedMode = null;
      throw err;
    } finally {
      for (const url of blobUrlsToRevoke) {
        URL.revokeObjectURL(url);
      }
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
  ffmpegInstance = null;
  loadedMode = null;
  loadPromise = null;
}

export async function convertWithFFmpeg(file, targetFormat, options = {}, onProgress) {
  await ensureFFmpegLoaded();
  const ffmpeg = ffmpegInstance;
  if (!ffmpeg) {
    throw new Error('FFmpeg motoru başlatılamadı.');
  }

  const cleanName = file.name.replace(/[^\w.-]/g, '_');
  const stamp = Date.now();
  const inputName = `in_${stamp}_${cleanName}`;
  const tempOutputName = `out_${stamp}.${targetFormat}`;

  const progressHandler = ({ progress }) => {
    if (onProgress && Number.isFinite(progress) && progress >= 0 && progress <= 1) {
      onProgress(Math.round(progress * 100));
    }
  };

  ffmpeg.on('progress', progressHandler);

  try {
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    let command;
    if (targetFormat === 'png' || targetFormat === 'jpg') {
      command = ['-i', inputName, '-vframes', '1', tempOutputName];
    } else if (targetFormat === 'gif') {
      const fps = Number(options.gifFps) || 10;
      const width = Number(options.gifWidth) || 360;
      command = ['-i', inputName, '-vf', `fps=${fps},scale=${width}:-1:flags=lanczos`, tempOutputName];
    } else if (['mp3', 'aac', 'ogg', 'm4a'].includes(targetFormat) && options.audioBitrate) {
      command = ['-i', inputName, '-b:a', options.audioBitrate, tempOutputName];
    } else {
      command = ['-i', inputName, tempOutputName];
    }

    const exitCode = await ffmpeg.exec(command);
    if (exitCode !== 0) {
      throw new Error(`FFmpeg dönüştürme işlemi başarısız oldu (çıkış kodu: ${exitCode}).`);
    }

    const data = await ffmpeg.readFile(tempOutputName);
    const mimeType = getOutputMimeType(targetFormat);
    const blob = new Blob([data.buffer], { type: mimeType });

    return {
      blob,
      mimeType,
      outputFileName: buildOutputFileName(file.name, targetFormat),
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
