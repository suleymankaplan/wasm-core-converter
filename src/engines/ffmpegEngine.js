import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import {
  buildOutputFileName,
  extractExtension,
  getOutputMimeType,
  normalizeExtension,
} from '../utils/formats';
import { buildDownscaleFilterExpr, getCompressionTierSpec } from '../utils/videoProbe';

const VIDEO_FORMATS = new Set(['mp4', 'mkv', 'mov', 'avi', 'flv', 'wmv', 'webm']);
const AUDIO_FORMATS = new Set(['mp3', 'wav', 'ogg', 'aac', 'flac', 'm4a']);
const AUDIO_BITRATE_FORMATS = new Set(['mp3', 'aac', 'ogg', 'm4a']);
const FAST_REMUX_CONTAINERS = new Set(['mp4', 'mkv', 'mov']);

// @ffmpeg/core-mt (Emscripten) sabit pthreadPoolSize=32 ile derlenmiştir.
// 12/16/24+ mantıksal çekirdekli Windows/Linux/Mac cihazlarda sınırsız çözücü+kodlayıcı
// iş parçacığı (özellikle libx264 + h264 decoder) 32 havuzunu aşıp Atomics.wait üzerinde
// %0'da kilitlenmeye (deadlock) yol açar. Bu sabitler toplamı güvenle <12 thread'de tutar.
export const FFMPEG_DECODE_THREADS = '2';
export const FFMPEG_ENCODE_THREADS = '4';
export const FFMPEG_FILTER_THREADS = '2';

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
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!isOffline) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {
      // Ağ kapalıysa aşağıda Cache Storage'dan doğrudan kontrol edilecek
    }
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

const MAX_FFMPEG_LOG_LINES = 40;
const MEMORY_CRASH_PATTERN =
  /memory access out of bounds|out of bounds memory access|out of memory/i;
const WASM_CRASH_PATTERN =
  /RuntimeError|memory access out of bounds|out of bounds memory access|out of memory|unreachable|table index is out of bounds|maximum call stack|stack overflow|aborted\(|wasm|errnoerror|terminated/i;

export function extractFFmpegErrorMessage(error) {
  if (!error) return '';
  if (typeof error === 'string') return error.trim();
  if (typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim();
  }
  try {
    const str = String(error).trim();
    return str === '[object Object]' ? '' : str;
  } catch {
    return '';
  }
}

export function isWasmCrashError(error) {
  const message = extractFFmpegErrorMessage(error);
  return Boolean(message && WASM_CRASH_PATTERN.test(message));
}

function parseVideoTransformOptions(options = {}) {
  const rawRes = options.videoResolution;
  const targetShortEdge =
    rawRes && rawRes !== 'original' && Number.isFinite(Number(rawRes)) && Number(rawRes) > 0
      ? Math.floor(Number(rawRes))
      : 0;

  const rawFps = options.videoFps;
  const targetFps =
    rawFps && rawFps !== 'original' && Number.isFinite(Number(rawFps)) && Number(rawFps) > 0
      ? Math.round(Number(rawFps))
      : 0;

  const compressionSpec =
    options.videoCompression && options.videoCompression !== 'original'
      ? getCompressionTierSpec(options.videoCompression)
      : null;

  const maxrateKbps =
    Number.isFinite(Number(options.videoMaxrateKbps)) && Number(options.videoMaxrateKbps) > 0
      ? Math.round(Number(options.videoMaxrateKbps))
      : 0;

  const muteAudio = Boolean(options.muteAudio);
  const hasVideoTransform = Boolean(targetShortEdge > 0 || targetFps > 0 || compressionSpec);

  return {
    targetShortEdge,
    targetFps,
    compressionSpec,
    maxrateKbps,
    muteAudio,
    hasVideoTransform,
  };
}

function buildVideoEncodeCommand(
  inputName,
  tempOutputName,
  targetExt,
  metadataArgs,
  sourceExt,
  options = {}
) {
  const {
    targetShortEdge,
    targetFps,
    compressionSpec,
    maxrateKbps,
    muteAudio,
    hasVideoTransform,
  } = parseVideoTransformOptions(options);

  const scaleFilter = targetShortEdge > 0 ? buildDownscaleFilterExpr(targetShortEdge) : '';
  const filterArgs = scaleFilter
    ? ['-filter_threads', FFMPEG_FILTER_THREADS, '-vf', scaleFilter]
    : [];
  const fpsArgs = targetFps > 0 ? ['-r', String(targetFps)] : [];

  if (targetExt === 'webm') {
    // @ffmpeg/core(-mt) 0.12.x'te:
    // 1) Varsayılan libvpx-vp9 her videoda WASM belleğini çökertiyor (out of bounds),
    // 2) libopus stereo (2 kanal) ses akışlarında aynı WASM bellek çökmesine yol açıyor,
    // 3) Çoklu iş parçacığı libvpx içinde Emscripten pthread havuzunu kilitleyebiliyor.
    // VP8 (libvpx) + Vorbis (libvorbis, 48kHz) + -threads 1 hem tek hem çok çekirdekli
    // çekirdekte (mono, stereo, 5.1, sessiz, 11kHz ve 4K dahil) kararlı çalışır.
    const vp8Crf = compressionSpec ? String(compressionSpec.vp8Crf) : '24';
    let vp8Bitrate = '2M';
    if (compressionSpec) {
      const targetKbps =
        maxrateKbps > 0
          ? Math.min(compressionSpec.vp8BitrateKbps, maxrateKbps)
          : compressionSpec.vp8BitrateKbps;
      vp8Bitrate = `${Math.max(180, targetKbps)}k`;
    }

    const baseWebmVideoArgs = [
      '-threads',
      '1',
      '-i',
      inputName,
      '-threads',
      '1',
      ...filterArgs,
      ...fpsArgs,
      '-c:v',
      'libvpx',
      '-b:v',
      vp8Bitrate,
      '-crf',
      vp8Crf,
      '-deadline',
      'realtime',
      '-cpu-used',
      '4',
      '-pix_fmt',
      'yuv420p',
    ];

    if (muteAudio) {
      return {
        primary: [...baseWebmVideoArgs, '-an', ...metadataArgs, tempOutputName],
        fallback: null,
      };
    }

    return {
      primary: [
        ...baseWebmVideoArgs,
        '-c:a',
        'libvorbis',
        '-q:a',
        '4',
        '-ar',
        '48000',
        ...metadataArgs,
        tempOutputName,
      ],
      fallback: [
        ...baseWebmVideoArgs,
        '-c:a',
        'libvorbis',
        '-q:a',
        '4',
        '-ar',
        '48000',
        '-ac',
        '2',
        ...metadataArgs,
        tempOutputName,
      ],
    };
  }

  if (targetExt === 'avi') {
    // Çok çekirdekli modda varsayılan mpeg4 kodlayıcısı sınırsız iş parçacığıyla kilitlenebilir
    const qualityArgs = compressionSpec ? ['-q:v', String(compressionSpec.qscale)] : [];
    const audioArgs = muteAudio ? ['-an'] : [];
    return {
      primary: [
        '-threads',
        '1',
        '-i',
        inputName,
        '-threads',
        '1',
        ...filterArgs,
        ...fpsArgs,
        ...qualityArgs,
        ...audioArgs,
        ...metadataArgs,
        tempOutputName,
      ],
      fallback: null,
    };
  }

  if (sourceExt === 'gif' && (targetExt === 'mp4' || targetExt === 'mov')) {
    const extraArgs = targetExt === 'mp4' ? ['-movflags', '+faststart'] : [];
    const gifScale = scaleFilter || 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
    const crfArgs = compressionSpec ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(compressionSpec.crf)] : [];
    const audioArgs = muteAudio ? ['-an'] : [];
    return {
      primary: [
        '-threads',
        FFMPEG_DECODE_THREADS,
        '-i',
        inputName,
        '-filter_threads',
        FFMPEG_FILTER_THREADS,
        '-threads',
        FFMPEG_ENCODE_THREADS,
        '-vf',
        gifScale,
        ...fpsArgs,
        ...crfArgs,
        '-pix_fmt',
        'yuv420p',
        ...audioArgs,
        ...extraArgs,
        ...metadataArgs,
        tempOutputName,
      ],
      fallback: null,
    };
  }

  const audioArgs = muteAudio ? ['-an'] : [];
  let codecQualityArgs = [];
  if (FAST_REMUX_CONTAINERS.has(targetExt) && hasVideoTransform) {
    codecQualityArgs = [
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      String(compressionSpec ? compressionSpec.crf : 23),
      '-pix_fmt',
      'yuv420p',
    ];
    if (compressionSpec && maxrateKbps > 0) {
      codecQualityArgs.push('-maxrate', `${maxrateKbps}k`, '-bufsize', `${maxrateKbps * 2}k`);
    }
    if (targetExt === 'mp4') {
      codecQualityArgs.push('-movflags', '+faststart');
    }
  } else if (compressionSpec && (targetExt === 'flv' || targetExt === 'wmv')) {
    codecQualityArgs = ['-q:v', String(compressionSpec.qscale)];
  }

  const reencodeArgs = [
    '-threads',
    FFMPEG_DECODE_THREADS,
    '-i',
    inputName,
    '-threads',
    FFMPEG_ENCODE_THREADS,
    ...filterArgs,
    ...fpsArgs,
    ...codecQualityArgs,
    ...audioArgs,
    ...metadataArgs,
    tempOutputName,
  ];

  // Video dönüştürmesi (çözünürlük/FPS/sıkıştırma) istenmediyse uyumlu kap dönüşümlerinde
  // (MP4 ↔ MKV ↔ MOV) önce kayıpsız ve çok hızlı remux (-c copy) dene;
  // ses kaldırma (-an) bile videoyu yeniden kodlamadan anında tamamlanır.
  if (
    !hasVideoTransform &&
    FAST_REMUX_CONTAINERS.has(sourceExt) &&
    FAST_REMUX_CONTAINERS.has(targetExt)
  ) {
    const primary = muteAudio
      ? [
          '-threads',
          FFMPEG_DECODE_THREADS,
          '-i',
          inputName,
          '-map',
          '0:v?',
          '-c:v',
          'copy',
          '-an',
          ...metadataArgs,
          tempOutputName,
        ]
      : [
          '-threads',
          FFMPEG_DECODE_THREADS,
          '-i',
          inputName,
          '-map',
          '0:v?',
          '-map',
          '0:a?',
          '-c',
          'copy',
          ...metadataArgs,
          tempOutputName,
        ];
    return {
      primary,
      fallback: reencodeArgs,
    };
  }

  return {
    primary: reencodeArgs,
    fallback: null,
  };
}

export function buildFFmpegCommands(
  inputName,
  tempOutputName,
  targetExt,
  options = {},
  sameFormat = false,
  sourceExt = ''
) {
  const stripMetadata = options.stripMetadata !== false;
  const metadataArgs = stripMetadata ? ['-map_metadata', '-1'] : [];

  if (targetExt === 'png' || targetExt === 'jpg') {
    return {
      primary: [
        '-threads',
        FFMPEG_DECODE_THREADS,
        '-i',
        inputName,
        '-vframes',
        '1',
        ...metadataArgs,
        tempOutputName,
      ],
      fallback: null,
    };
  }

  if (targetExt === 'gif') {
    const fps = Number(options.gifFps) || 10;
    const width = Number(options.gifWidth) || 320;
    return {
      primary: [
        '-threads',
        FFMPEG_DECODE_THREADS,
        '-i',
        inputName,
        '-filter_threads',
        FFMPEG_FILTER_THREADS,
        '-threads',
        FFMPEG_DECODE_THREADS,
        '-vf',
        `fps=${fps},scale=${width}:-1:flags=lanczos`,
        ...metadataArgs,
        tempOutputName,
      ],
      fallback: null,
    };
  }

  if (sameFormat && VIDEO_FORMATS.has(targetExt)) {
    const { hasVideoTransform, muteAudio } = parseVideoTransformOptions(options);
    const reencode = buildVideoEncodeCommand(
      inputName,
      tempOutputName,
      targetExt,
      metadataArgs,
      sourceExt,
      options
    );
    // Çözünürlük, FPS veya sıkıştırma istendiyse doğrudan yeniden kodla (-c copy kullanılamaz)
    if (hasVideoTransform) {
      return reencode;
    }
    const fallbackArgs =
      FAST_REMUX_CONTAINERS.has(sourceExt) && FAST_REMUX_CONTAINERS.has(targetExt)
        ? reencode.fallback
        : reencode.primary;
    const copyPrimary = muteAudio
      ? [
          '-threads',
          FFMPEG_DECODE_THREADS,
          '-i',
          inputName,
          '-c:v',
          'copy',
          '-an',
          ...metadataArgs,
          tempOutputName,
        ]
      : [
          '-threads',
          FFMPEG_DECODE_THREADS,
          '-i',
          inputName,
          '-c',
          'copy',
          ...metadataArgs,
          tempOutputName,
        ];
    return {
      primary: copyPrimary,
      fallback: fallbackArgs,
    };
  }

  if (AUDIO_FORMATS.has(targetExt)) {
    if (AUDIO_BITRATE_FORMATS.has(targetExt) && options.audioBitrate) {
      return {
        primary: [
          '-threads',
          FFMPEG_DECODE_THREADS,
          '-i',
          inputName,
          '-vn',
          '-threads',
          FFMPEG_DECODE_THREADS,
          '-b:a',
          options.audioBitrate,
          ...metadataArgs,
          tempOutputName,
        ],
        fallback: null,
      };
    }

    if (sameFormat) {
      return {
        primary: [
          '-threads',
          FFMPEG_DECODE_THREADS,
          '-i',
          inputName,
          '-vn',
          '-c:a',
          'copy',
          ...metadataArgs,
          tempOutputName,
        ],
        fallback: [
          '-threads',
          FFMPEG_DECODE_THREADS,
          '-i',
          inputName,
          '-vn',
          '-threads',
          FFMPEG_DECODE_THREADS,
          ...metadataArgs,
          tempOutputName,
        ],
      };
    }

    return {
      primary: [
        '-threads',
        FFMPEG_DECODE_THREADS,
        '-i',
        inputName,
        '-vn',
        '-threads',
        FFMPEG_DECODE_THREADS,
        ...metadataArgs,
        tempOutputName,
      ],
      fallback: null,
    };
  }

  return buildVideoEncodeCommand(
    inputName,
    tempOutputName,
    targetExt,
    metadataArgs,
    sourceExt,
    options
  );
}

export function buildWebpFallbackCommand(inputName, tempOutputName, quality = 0.9) {
  const numericQuality = Number.isFinite(quality)
    ? Math.max(10, Math.min(100, Math.round(quality * 100)))
    : 90;
  return [
    '-threads',
    FFMPEG_DECODE_THREADS,
    '-i',
    inputName,
    '-threads',
    FFMPEG_DECODE_THREADS,
    '-c:v',
    'libwebp',
    '-quality',
    String(numericQuality),
    '-compression_level',
    '4',
    '-map_metadata',
    '-1',
    tempOutputName,
  ];
}

/**
 * Safari/WebKit gibi Canvas `image/webp` kodlamasını desteklemeyen tarayıcılarda
 * yerel FFmpeg.wasm (`libwebp`) üzerinden gerçek WebP çıktısı üretir.
 */
export async function encodeBlobToWebpWithFFmpeg(sourceBlob, quality = 0.9, onProgress) {
  await ensureFFmpegLoaded();
  const ffmpeg = ffmpegInstance;
  if (!ffmpeg) {
    throw new Error('FFmpeg WebP kodlayıcısı başlatılamadı.');
  }

  const stamp = Date.now();
  const ext = sourceBlob?.type === 'image/jpeg' ? 'jpg' : 'png';
  const inputName = `webp_in_${stamp}.${ext}`;
  const tempOutputName = `webp_out_${stamp}.webp`;

  try {
    await ffmpeg.writeFile(inputName, await fetchFile(sourceBlob));
    if (onProgress) onProgress(75);

    const args = buildWebpFallbackCommand(inputName, tempOutputName, quality);
    let exitCode;
    try {
      exitCode = await ffmpeg.exec(args);
    } catch (execErr) {
      if (ffmpegInstance === ffmpeg) {
        cancelFFmpeg();
      }
      throw execErr;
    }

    if (exitCode !== 0) {
      throw new Error(`FFmpeg WebP kodlaması başarısız oldu (çıkış kodu: ${exitCode}).`);
    }

    const data = await ffmpeg.readFile(tempOutputName);
    if (onProgress) onProgress(95);
    return new Blob([data], { type: 'image/webp' });
  } finally {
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

export function buildFFmpegFailureError({ exitCode, logs = [], targetExt = '' }) {
  const logText = logs.join('\n');

  if (
    AUDIO_FORMATS.has(targetExt) &&
    /does not contain any stream|matches no streams/i.test(logText)
  ) {
    return new Error(
      'Seçilen video veya medya dosyasında ses kanalı bulunmadığı için ses formatına dönüştürülemedi.'
    );
  }

  if (/Invalid data found when processing input/i.test(logText)) {
    return new Error('Girdi dosyası bozuk veya FFmpeg tarafından okunamıyor.');
  }

  return new Error(`FFmpeg dönüştürme işlemi başarısız oldu (çıkış kodu: ${exitCode}).`);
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
  const recentLogs = [];

  const progressHandler = ({ progress }) => {
    if (onProgress && Number.isFinite(progress) && progress >= 0 && progress <= 1) {
      onProgress(Math.round(progress * 100));
    }
  };

  const logHandler = ({ message }) => {
    if (typeof message !== 'string' || !message) return;
    recentLogs.push(message);
    if (recentLogs.length > MAX_FFMPEG_LOG_LINES) {
      recentLogs.shift();
    }
  };

  ffmpeg.on('progress', progressHandler);
  ffmpeg.on('log', logHandler);

  try {
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    const { primary, fallback } = buildFFmpegCommands(
      inputName,
      tempOutputName,
      targetExt,
      options,
      sameFormat,
      sourceExt
    );

    let exitCode;
    try {
      exitCode = await ffmpeg.exec(primary);
    } catch (execErr) {
      // ffmpeg.exec normal hatalarda çıkış kodu döndürür; istisna fırlaması WASM/Worker çökmesidir.
      // Bozulan tekil örneği hemen sıfırlıyoruz ki sonraki dönüşümler (ör. -> MP3) etkilenmesin.
      if (ffmpegInstance === ffmpeg) {
        cancelFFmpeg();
      }
      const rawMessage = extractFFmpegErrorMessage(execErr);
      if (MEMORY_CRASH_PATTERN.test(rawMessage)) {
        throw new Error(
          'FFmpeg WebAssembly bellek hatası nedeniyle durdu ve motor otomatik sıfırlandı. Lütfen tekrar deneyin veya daha küçük bir dosya kullanın.'
        );
      }
      throw new Error(
        rawMessage
          ? `FFmpeg motoru beklenmeyen bir hata nedeniyle sıfırlandı: ${rawMessage}`
          : 'FFmpeg motoru beklenmeyen bir hata nedeniyle durdu ve sıfırlandı.'
      );
    }

    if (exitCode !== 0 && fallback) {
      try {
        await ffmpeg.deleteFile(tempOutputName);
      } catch {
        // yoksay
      }
      recentLogs.length = 0;
      try {
        exitCode = await ffmpeg.exec(fallback);
      } catch (fallbackErr) {
        if (ffmpegInstance === ffmpeg) {
          cancelFFmpeg();
        }
        const rawMessage = extractFFmpegErrorMessage(fallbackErr);
        throw new Error(
          rawMessage
            ? `FFmpeg yedek dönüştürme sırasında hata aldı ve motor sıfırlandı: ${rawMessage}`
            : 'FFmpeg yedek dönüştürme sırasında beklenmeyen bir hata aldı ve sıfırlandı.'
        );
      }
    }

    if (exitCode !== 0) {
      throw buildFFmpegFailureError({ exitCode, logs: recentLogs, targetExt });
    }

    const data = await ffmpeg.readFile(tempOutputName);
    const mimeType = getOutputMimeType(targetFormat);
    const blob = new Blob([data], { type: mimeType });

    return {
      blob,
      mimeType,
      outputFileName: buildOutputFileName(file.name, targetFormat, { sameFormat }),
    };
  } catch (err) {
    if (isWasmCrashError(err) && ffmpegInstance === ffmpeg) {
      cancelFFmpeg();
    }
    if (err instanceof Error) {
      throw err;
    }
    const rawMessage = extractFFmpegErrorMessage(err);
    throw new Error(rawMessage || 'FFmpeg dönüştürme işlemi sırasında beklenmeyen bir hata oluştu.');
  } finally {
    try {
      ffmpeg.off('progress', progressHandler);
    } catch {
      // yoksay
    }
    try {
      ffmpeg.off('log', logHandler);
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
