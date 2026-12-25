/**
 * Tarayıcıda tamamen yerel ve çevrimdışı çalışan Türkçe NER (akdeniz27/bert-base-turkish-cased-ner, INT8)
 * Web Worker yöneticisi.
 *
 * - Tekil Worker örneği ve sıralı istek yürütme.
 * - AbortSignal ile anında iptal ve Worker sonlandırma.
 * - Yükleme / çıkarım zaman aşımı koruması.
 * - Belge içeriği veya ham kişi adı hiçbir hata mesajına veya günlüğe yazılmaz.
 */

export const NER_MODEL_ID = 'bert-tr-cased-ner-int8-v1';
export const NER_MODEL_SHA256 = 'aec84ec5d4c5ab17da1ace91523309d8c13e9fdf10cd2a00035c661a22a7bd81';

const DEFAULT_LOAD_TIMEOUT_MS = 60000;
const DEFAULT_INFER_TIMEOUT_MS = 25000;

let workerInstance = null;
let loadedMeta = null;
let requestCounter = 0;
const pendingRequests = new Map();

function createNerError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('Türkçe NER işlemi iptal edildi.', 'AbortError');
  }
}

export function getTurkishNerLocalPaths() {
  const basePath = import.meta.env?.BASE_URL || '/wasm-core-converter/';
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const resolveUrl = (p) =>
    typeof window !== 'undefined' && window.location?.origin
      ? new URL(p, window.location.origin).href
      : p;

  return {
    modelBaseUrl: resolveUrl(`${normalizedBase}ner/${NER_MODEL_ID}/`),
    ortBaseUrl: resolveUrl(`${normalizedBase}ort/`),
  };
}

function rejectAllPending(error) {
  for (const [, entry] of pendingRequests) {
    entry.cleanup();
    entry.reject(error);
  }
  pendingRequests.clear();
}

export function releaseTurkishNerWorker(reasonError) {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // yoksay
    }
  }
  workerInstance = null;
  loadedMeta = null;
  if (reasonError) {
    rejectAllPending(reasonError);
  } else {
    rejectAllPending(createNerError('WORKER_RELEASED', 'Türkçe NER belleği temizlendi.'));
  }
}

export function isTurkishNerLoaded() {
  return Boolean(workerInstance && loadedMeta);
}

export function getLoadedTurkishNerMeta() {
  return loadedMeta;
}

function getOrCreateWorker() {
  if (workerInstance) return workerInstance;

  if (typeof Worker === 'undefined') {
    throw createNerError(
      'WORKER_UNSUPPORTED',
      'Bu ortam Web Worker desteklemediği için Türkçe NER çalıştırılamadı.'
    );
  }

  const worker = new Worker(new URL('../workers/turkishNerWorker.js', import.meta.url), {
    type: 'module',
  });

  worker.onmessage = (event) => {
    const { id, type, data, error, code } = event.data || {};
    const entry = pendingRequests.get(id);
    if (!entry) return;

    pendingRequests.delete(id);
    entry.cleanup();

    if (type === 'result') {
      if (data?.modelId) loadedMeta = data;
      else if (data?.modelMeta) loadedMeta = data.modelMeta;
      entry.resolve(data);
    } else {
      entry.reject(createNerError(code || 'NER_ERROR', error || 'Türkçe NER başarısız oldu.'));
    }
  };

  worker.onerror = () => {
    releaseTurkishNerWorker(
      createNerError('WORKER_CRASHED', 'Türkçe NER Web Worker beklenmedik şekilde sonlandı.')
    );
  };

  workerInstance = worker;
  return worker;
}

function postNerRequest(type, payload, { timeoutMs, signal } = {}) {
  assertNotAborted(signal);

  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = getOrCreateWorker();
    } catch (err) {
      reject(err);
      return;
    }

    const id = ++requestCounter;
    let timer = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      pendingRequests.delete(id);
      cleanup();
      releaseTurkishNerWorker(new DOMException('Türkçe NER işlemi iptal edildi.', 'AbortError'));
      reject(new DOMException('Türkçe NER işlemi iptal edildi.', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        pendingRequests.delete(id);
        cleanup();
        releaseTurkishNerWorker(
          createNerError('TIMEOUT', 'Türkçe NER işlemi zaman aşımına uğradı.')
        );
        reject(createNerError('TIMEOUT', 'Türkçe NER işlemi zaman aşımına uğradı.'));
      }, timeoutMs);
    }

    pendingRequests.set(id, { resolve, reject, cleanup });

    try {
      worker.postMessage({ id, type, payload });
    } catch {
      pendingRequests.delete(id);
      cleanup();
      reject(createNerError('POST_FAILED', 'Türkçe NER worker isteği gönderilemedi.'));
    }
  });
}

export async function ensureTurkishNerLoaded({
  modelBaseUrl,
  ortBaseUrl,
  expectedModelId = NER_MODEL_ID,
  expectedModelSha256 = NER_MODEL_SHA256,
  timeoutMs = DEFAULT_LOAD_TIMEOUT_MS,
  signal,
  numThreads = 1,
} = {}) {
  const paths = getTurkishNerLocalPaths();
  return postNerRequest(
    'init',
    {
      modelBaseUrl: modelBaseUrl || paths.modelBaseUrl,
      ortBaseUrl: ortBaseUrl || paths.ortBaseUrl,
      expectedModelId,
      expectedModelSha256,
      numThreads,
    },
    { timeoutMs, signal }
  );
}

export async function detectTurkishNerPersonsInPage(
  joinedText,
  {
    modelBaseUrl,
    ortBaseUrl,
    expectedModelId = NER_MODEL_ID,
    expectedModelSha256 = NER_MODEL_SHA256,
    minScore = 0.0,
    maxContentTokens,
    overlapTokens,
    timeoutMs,
    signal,
    numThreads = 1,
  } = {}
) {
  assertNotAborted(signal);
  const paths = getTurkishNerLocalPaths();
  const effectiveTimeout =
    timeoutMs ?? (isTurkishNerLoaded() ? DEFAULT_INFER_TIMEOUT_MS : DEFAULT_LOAD_TIMEOUT_MS + DEFAULT_INFER_TIMEOUT_MS);

  return postNerRequest(
    'detect',
    {
      modelBaseUrl: modelBaseUrl || paths.modelBaseUrl,
      ortBaseUrl: ortBaseUrl || paths.ortBaseUrl,
      expectedModelId,
      expectedModelSha256,
      numThreads,
      text: String(joinedText || ''),
      options: {
        minScore,
        maxContentTokens,
        overlapTokens,
      },
    },
    { timeoutMs: effectiveTimeout, signal }
  );
}
