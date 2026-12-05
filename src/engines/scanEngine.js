import { buildOutputFileName, getOutputMimeType, isHeicFile } from '../utils/formats';
import {
  DEFAULT_MAX_SCAN_EDGE,
  computeSafeDimensions,
} from '../utils/scanGeometry';
import { buildPdfFromJpegPages } from './imageToPdfEngine';

let workerInstance = null;
let engineReady = false;
let requestCounter = 0;
const pendingRequests = new Map();

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('İşlem iptal edildi.', 'AbortError');
  }
}

function getOpenCvUrl() {
  const basePath = `${import.meta.env.BASE_URL}opencv/opencv.js`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return new URL(basePath, window.location.origin).href;
  }
  return basePath;
}

function rejectAllPending(error) {
  for (const [, entry] of pendingRequests) {
    entry.cleanup();
    entry.reject(error);
  }
  pendingRequests.clear();
}

function resetWorker(reasonError) {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // yoksay
    }
  }
  workerInstance = null;
  engineReady = false;
  if (reasonError) {
    rejectAllPending(reasonError);
  }
}

function getOrCreateWorker() {
  if (workerInstance) return workerInstance;

  const worker = new Worker(new URL('../workers/scanWorker.js', import.meta.url), {
    type: 'module',
  });

  worker.onmessage = (event) => {
    const { id, type, data, percent, error } = event.data || {};
    const entry = pendingRequests.get(id);
    if (!entry) return;

    if (type === 'progress') {
      if (entry.onProgress && Number.isFinite(percent)) {
        entry.onProgress(percent);
      }
      return;
    }

    pendingRequests.delete(id);
    entry.cleanup();

    if (type === 'result') {
      engineReady = true;
      entry.resolve(data);
    } else {
      entry.reject(new Error(error || 'OpenCV.wasm işlemi başarısız oldu.'));
    }
  };

  worker.onerror = (event) => {
    const msg = event?.message || 'OpenCV.wasm Web Worker beklenmedik şekilde sonlandı.';
    resetWorker(new Error(msg));
  };

  workerInstance = worker;
  return worker;
}

function postWorkerRequest(type, payload, { transfer = [], onProgress, signal } = {}) {
  assertNotAborted(signal);

  return new Promise((resolve, reject) => {
    const worker = getOrCreateWorker();
    const id = ++requestCounter;

    const onAbort = () => {
      pendingRequests.delete(id);
      resetWorker(new DOMException('İşlem iptal edildi.', 'AbortError'));
      reject(new DOMException('İşlem iptal edildi.', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    pendingRequests.set(id, { resolve, reject, onProgress, cleanup });

    try {
      worker.postMessage(
        {
          id,
          type,
          payload: {
            ...payload,
            opencvUrl: getOpenCvUrl(),
          },
        },
        transfer
      );
    } catch (err) {
      pendingRequests.delete(id);
      cleanup();
      reject(err);
    }
  });
}

export function isScanEngineLoaded() {
  return Boolean(workerInstance && engineReady);
}

export async function ensureScanEngineLoaded({ onProgress, signal } = {}) {
  if (isScanEngineLoaded()) {
    if (onProgress) onProgress(100);
    return { ready: true };
  }
  return postWorkerRequest('init', {}, { onProgress, signal });
}

export function cancelScan() {
  resetWorker(new DOMException('İşlem iptal edildi.', 'AbortError'));
}

async function decodeHeicIfNeeded(file, signal) {
  if (!isHeicFile(file)) return file;
  assertNotAborted(signal);
  const { default: heic2any } = await import('heic2any');
  assertNotAborted(signal);
  const res = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.94 });
  assertNotAborted(signal);
  const decoded = Array.isArray(res) ? res[0] : res;
  if (!decoded) {
    throw new Error('HEIC görseli çözümlenemedi.');
  }
  return decoded;
}

function loadHtmlImage(blob, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('İşlem iptal edildi.', 'AbortError'));
      return;
    }

    const url = URL.createObjectURL(blob);
    const img = new Image();

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', handleAbort);
      img.onload = null;
      img.onerror = null;
      URL.revokeObjectURL(url);
    };

    const handleAbort = () => {
      cleanup();
      img.src = '';
      reject(new DOMException('İşlem iptal edildi.', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new Error('Görsel dosyası okunamadı veya bozuk.'));
    };
    img.src = url;
  });
}

/**
 * Belge görselini (HEIC dahil) 32-bit Wasm bellek korumasıyla güvenli üst sınıra
 * (varsayılan 2400 px uzun kenar) ölçekler, isteğe bağlı döndürür ve RGBA tamponu +
 * önizleme Blob'u üretir.
 */
export async function prepareDocumentImage(
  file,
  { maxEdge = DEFAULT_MAX_SCAN_EDGE, rotationDeg = 0 } = {},
  signal
) {
  assertNotAborted(signal);
  const sourceBlob = await decodeHeicIfNeeded(file, signal);
  assertNotAborted(signal);

  let bitmap = null;
  let htmlImg = null;
  const canvas = document.createElement('canvas');

  try {
    let rawW = 0;
    let rawH = 0;

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(sourceBlob);
        rawW = bitmap.width;
        rawH = bitmap.height;
      } catch {
        bitmap = null;
      }
    }

    if (!bitmap) {
      htmlImg = await loadHtmlImage(sourceBlob, signal);
      rawW = htmlImg.naturalWidth || htmlImg.width;
      rawH = htmlImg.naturalHeight || htmlImg.height;
    }

    assertNotAborted(signal);

    const safe = computeSafeDimensions(rawW, rawH, maxEdge);
    const normalizedRot = ((Math.round(rotationDeg / 90) * 90) % 360 + 360) % 360;
    const swapDims = normalizedRot === 90 || normalizedRot === 270;

    const outW = swapDims ? safe.height : safe.width;
    const outH = swapDims ? safe.width : safe.height;

    canvas.width = outW;
    canvas.height = outH;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Tarayıcı 2D Canvas bağlamı oluşturamadı.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);

    ctx.save();
    ctx.translate(outW / 2, outH / 2);
    if (normalizedRot !== 0) {
      ctx.rotate((normalizedRot * Math.PI) / 180);
    }
    ctx.drawImage(bitmap || htmlImg, -safe.width / 2, -safe.height / 2, safe.width, safe.height);
    ctx.restore();

    const imageData = ctx.getImageData(0, 0, outW, outH);
    assertNotAborted(signal);

    const previewBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (res) => {
          if (!res) reject(new Error('Belge önizlemesi oluşturulamadı.'));
          else resolve(res);
        },
        'image/jpeg',
        0.92
      );
    });

    assertNotAborted(signal);

    return {
      rgba: imageData.data,
      width: outW,
      height: outH,
      originalWidth: rawW,
      originalHeight: rawH,
      wasDownscaled: safe.wasDownscaled,
      rotationDeg: normalizedRot,
      previewBlob,
    };
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // yoksay
      }
    }
    if (htmlImg) {
      htmlImg.src = '';
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Web Worker içindeki OpenCV.wasm ile Gagan vd. (2026) kademeli belge sınır tespiti çalıştırır.
 */
export async function detectDocumentCorners(
  { rgba, width, height },
  options = {},
  { onProgress, signal } = {}
) {
  assertNotAborted(signal);
  // Çağıranın elindeki tamponu bozmamak için bağımsız kopyayı sıfır-kopya Transferable olarak gönder
  const copy = new Uint8ClampedArray(rgba);
  return postWorkerRequest(
    'detect',
    { buffer: copy.buffer, width, height, options },
    { transfer: [copy.buffer], onProgress, signal }
  );
}

async function encodeRgbaToBlob(rgba, width, height, targetFormat, quality, pdfPageSize, signal) {
  assertNotAborted(signal);
  const canvas = document.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Tarayıcı 2D Canvas bağlamı oluşturamadı.');
    }

    const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(imageData, 0, 0);
    assertNotAborted(signal);

    const encodeMime = targetFormat === 'png' ? 'image/png' : 'image/jpeg';
    const imageBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (res) => {
          if (!res) reject(new Error('Taranmış görsel kodlanamadı.'));
          else resolve(res);
        },
        encodeMime,
        quality
      );
    });

    assertNotAborted(signal);

    if (targetFormat === 'pdf') {
      const jpegBuffer = await imageBlob.arrayBuffer();
      assertNotAborted(signal);
      const pdfBytes = buildPdfFromJpegPages(
        [{ jpegBytes: new Uint8Array(jpegBuffer), width, height }],
        { pageSize: pdfPageSize || 'a4' }
      );
      return {
        blob: new Blob([pdfBytes], { type: 'application/pdf' }),
        mimeType: 'application/pdf',
        previewImageBlob: imageBlob,
      };
    }

    return {
      blob: imageBlob,
      mimeType: getOutputMimeType(targetFormat),
      previewImageBlob: imageBlob,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Seçilen 4 köşeye göre OpenCV.wasm Web Worker'ında perspektif düzeltme +
 * gölge/aydınlatma iyileştirmesi uygular ve üst verisiz çıktı (PDF/JPG/PNG) üretir.
 */
export async function scanAndExportDocument(
  { rgba, width, height, fileName = 'belge.jpg' },
  corners,
  options = {},
  { onProgress, signal } = {}
) {
  assertNotAborted(signal);

  const enhanceMode = options.enhanceMode || 'scan_color';
  const aspectMode = options.aspectMode || 'auto';
  const safetyShrink = options.safetyShrink !== false;
  const outputFormat = options.outputFormat || 'pdf'; // 'pdf' | 'jpg' | 'png'
  const quality = typeof options.quality === 'number' ? options.quality : 0.92;
  const pdfPageSize = options.pdfPageSize || 'a4';
  const maxEdge = options.maxEdge || DEFAULT_MAX_SCAN_EDGE;

  const copy = new Uint8ClampedArray(rgba);
  const warped = await postWorkerRequest(
    'warp_enhance',
    {
      buffer: copy.buffer,
      width,
      height,
      corners,
      options: { enhanceMode, aspectMode, safetyShrink, maxEdge },
    },
    { transfer: [copy.buffer], onProgress, signal }
  );

  assertNotAborted(signal);
  const outRgba = new Uint8ClampedArray(warped.buffer);

  const encoded = await encodeRgbaToBlob(
    outRgba,
    warped.width,
    warped.height,
    outputFormat,
    quality,
    pdfPageSize,
    signal
  );

  const outputFileName = buildOutputFileName(
    fileName.replace(/\.[^/.]+$/, '') + '_taranmis.img',
    outputFormat,
    { sameFormat: false }
  ).replace(/^converted_/, 'scanned_');

  return {
    blob: encoded.blob,
    previewImageBlob: encoded.previewImageBlob,
    mimeType: encoded.mimeType,
    outputFileName,
    width: warped.width,
    height: warped.height,
    mode: warped.mode,
    pageCount: outputFormat === 'pdf' ? 1 : undefined,
  };
}
