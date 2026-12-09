import { detectDocumentQuadCv, warpAndEnhanceCv } from '../engines/opencvScanCore';

let cvInstance = null;
let cvLoadPromise = null;

async function fetchOpenCvSourceWithProgress(url, onProgress) {
  let response = null;
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!isOffline) {
    try {
      const fetched = await fetch(url);
      if (fetched.ok) {
        response = fetched;
      }
    } catch {
      // Çevrimdışıysa aşağıda Cache Storage'dan oku
    }
  }

  if (!response && typeof caches !== 'undefined') {
    const absoluteUrl = new URL(url, self.location.origin).href;
    const cached =
      (await caches.match(absoluteUrl, { ignoreSearch: true })) ||
      (await caches.match(url, { ignoreSearch: true }));
    if (cached && cached.ok) {
      response = cached;
    }
  }

  if (!response) {
    throw new Error(`OpenCV.wasm motor dosyası indirilemedi veya önbellekte bulunamadı: ${url}`);
  }

  const contentLengthHeader = response.headers.get('Content-Length');
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;

  if (!response.body || !Number.isFinite(contentLength) || contentLength <= 0) {
    const text = await response.text();
    if (onProgress) onProgress(100);
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.length;
      if (onProgress) {
        onProgress(Math.min(95, Math.round((received / contentLength) * 95)));
      }
    }
  }

  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  if (onProgress) onProgress(96);
  return new TextDecoder('utf-8').decode(combined);
}

function unwrapEmscriptenCv(candidate) {
  if (candidate && typeof candidate.Mat === 'function') {
    if (typeof candidate.then === 'function') {
      delete candidate.then;
    }
    return Promise.resolve(candidate);
  }

  if (candidate && typeof candidate.then === 'function') {
    return new Promise((resolve, reject) => {
      candidate.then(
        (resolved) => {
          if (resolved && typeof resolved.then === 'function') {
            delete resolved.then;
          }
          resolve(resolved);
        },
        (err) => reject(err)
      );
    });
  }

  return Promise.reject(new Error('OpenCV.wasm çalışma zamanı başlatılamadı.'));
}

async function ensureCvReady(opencvUrl, onProgress) {
  if (cvInstance) {
    if (onProgress) onProgress(100);
    return cvInstance;
  }

  if (cvLoadPromise) {
    return cvLoadPromise;
  }

  cvLoadPromise = (async () => {
    const sourceText = await fetchOpenCvSourceWithProgress(opencvUrl, onProgress);

    // Modül worker ortamında UMD sarmalayıcısını izole olarak çalıştır
    const runtimeHost = {
      location: self.location,
      performance: self.performance,
      crypto: self.crypto,
    };
    const runner = new Function(
      'window',
      'module',
      'exports',
      'define',
      'importScripts',
      'process',
      'self',
      sourceText
    );
    runner.call(
      runtimeHost,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      runtimeHost
    );

    const instance = await unwrapEmscriptenCv(runtimeHost.cv);
    cvInstance = instance;
    if (onProgress) onProgress(100);
    return instance;
  })().catch((err) => {
    cvLoadPromise = null;
    cvInstance = null;
    throw err;
  });

  return cvLoadPromise;
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data || {};
  if (!id || !type) return;

  try {
    if (type === 'init') {
      await ensureCvReady(payload.opencvUrl, (percent) => {
        self.postMessage({ id, type: 'progress', percent });
      });
      self.postMessage({ id, type: 'result', data: { ready: true } });
      return;
    }

    const cv = await ensureCvReady(payload.opencvUrl, (percent) => {
      self.postMessage({ id, type: 'progress', percent });
    });

    if (type === 'detect') {
      const rgba = new Uint8ClampedArray(payload.buffer);
      const detection = detectDocumentQuadCv(
        cv,
        { rgba, width: payload.width, height: payload.height },
        payload.options
      );
      self.postMessage({ id, type: 'result', data: detection });
      return;
    }

    if (type === 'warp_enhance') {
      const rgba = new Uint8ClampedArray(payload.buffer);
      const output = warpAndEnhanceCv(
        cv,
        { rgba, width: payload.width, height: payload.height },
        payload.corners,
        payload.options
      );
      const outBuffer = output.rgba.buffer;
      self.postMessage(
        {
          id,
          type: 'result',
          data: {
            buffer: outBuffer,
            width: output.width,
            height: output.height,
            mode: output.mode,
          },
        },
        [outBuffer]
      );
      return;
    }

    throw new Error(`Bilinmeyen tarama komutu: ${type}`);
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      error: err?.message || 'OpenCV.wasm işlemi sırasında hata oluştu.',
    });
  }
};
