import * as ort from 'onnxruntime-web/wasm';
import {
  buildTokenWindows,
  collectWindowPredictions,
  decodePerEntitiesFromPredictions,
  parseVocabTxt,
  tokenizeText,
} from '../engines/bertWordPieceTokenizer';

let sessionInstance = null;
let loadedModelMeta = null;
let loadedVocab = null;
let loadedConfig = null;
let loadPromise = null;
let ortConfigured = false;
let inferenceCounter = 0;

function makeCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

async function sha256Hex(arrayBuffer) {
  if (!self.crypto?.subtle?.digest) {
    throw makeCodedError('CRYPTO_UNAVAILABLE', 'Tarayıcı SHA-256 doğrulamasını desteklemiyor.');
  }
  const hashBuf = await self.crypto.subtle.digest('SHA-256', arrayBuffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchLocalAsset(url) {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  let response = null;

  if (typeof caches !== 'undefined') {
    const absUrl = new URL(url, self.location.origin).href;
    const cached =
      (await caches.match(absUrl, { ignoreSearch: true })) ||
      (await caches.match(url, { ignoreSearch: true }));
    if (cached && cached.ok) {
      response = cached;
    }
  }

  if (!response && !isOffline) {
    try {
      const fetched = await fetch(url, { credentials: 'same-origin' });
      if (fetched.ok) {
        response = fetched;
      } else if (fetched.status === 404) {
        throw makeCodedError('MODEL_MISSING', 'Yerel Türkçe NER paket dosyası bulunamadı.');
      }
    } catch (err) {
      if (err?.code === 'MODEL_MISSING') throw err;
    }
  }

  if (!response) {
    throw makeCodedError(
      'MODEL_MISSING',
      'Türkçe NER modeli yerel olarak veya çevrimdışı önbellekte bulunamadı.'
    );
  }

  return response;
}

async function fetchVerifiedBytes(url, expectedSpec, label) {
  const response = await fetchLocalAsset(url);
  const buffer = await response.arrayBuffer();
  if (expectedSpec?.bytes && buffer.byteLength !== expectedSpec.bytes) {
    throw makeCodedError(
      'MODEL_CORRUPTED',
      `Türkçe NER paket dosyası bütünlük doğrulamasından geçemedi (boyut uyuşmazlığı: ${label}).`
    );
  }
  if (expectedSpec?.sha256) {
    const actualSha = await sha256Hex(buffer);
    if (actualSha !== expectedSpec.sha256) {
      throw makeCodedError(
        'MODEL_CORRUPTED',
        `Türkçe NER paket dosyası bütünlük doğrulamasından geçemedi (SHA-256 uyuşmazlığı: ${label}).`
      );
    }
  }
  return buffer;
}

function configureOrt(ortBaseUrl, numThreads = 1) {
  if (ortConfigured) return;
  const safeBase = ortBaseUrl.endsWith('/') ? ortBaseUrl : `${ortBaseUrl}/`;
  ort.env.wasm.wasmPaths = safeBase;
  ort.env.wasm.proxy = false;
  // Tek iş parçacıklı WASM, COOP/COEP geçişleri ve Worker içi iç içe pthread
  // sızıntılarına karşı deterministik ve kararlı çalışır.
  const threads =
    self.crossOriginIsolated && Number.isFinite(numThreads) && numThreads > 1
      ? Math.min(2, Math.floor(numThreads))
      : 1;
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.simd = true;
  ortConfigured = true;
}

async function ensureModelReady({
  modelBaseUrl,
  ortBaseUrl,
  expectedModelId,
  expectedModelSha256,
  numThreads = 1,
}) {
  if (sessionInstance && loadedModelMeta && loadedVocab && loadedConfig) {
    if (expectedModelId && loadedModelMeta.modelId !== expectedModelId) {
      throw makeCodedError(
        'VERSION_MISMATCH',
        'Yüklü Türkçe NER model sürümü beklenen sürümle eşleşmiyor.'
      );
    }
    return loadedModelMeta;
  }

  if (loadPromise) return loadPromise;

  const base = modelBaseUrl.endsWith('/') ? modelBaseUrl : `${modelBaseUrl}/`;

  loadPromise = (async () => {
    const t0 = performance.now();
    configureOrt(ortBaseUrl, numThreads);

    // 1) Manifest dosyasını yükle ve model sürümünü doğrula
    const manifestResp = await fetchLocalAsset(`${base}manifest.json`);
    let manifest;
    try {
      manifest = await manifestResp.json();
    } catch {
      throw makeCodedError('MODEL_CORRUPTED', 'Türkçe NER manifest dosyası okunamadı.');
    }

    if (!manifest?.modelId || !manifest?.files?.['model.onnx']) {
      throw makeCodedError('MODEL_CORRUPTED', 'Türkçe NER manifest şeması geçersiz.');
    }
    if (expectedModelId && manifest.modelId !== expectedModelId) {
      throw makeCodedError(
        'VERSION_MISMATCH',
        'Türkçe NER paket sürümü uygulamanın beklediği sürümle uyuşmuyor.'
      );
    }
    if (
      expectedModelSha256 &&
      manifest.files['model.onnx'].sha256 !== expectedModelSha256
    ) {
      throw makeCodedError(
        'VERSION_MISMATCH',
        'Türkçe NER model özeti beklenen sürüm manifestiyle uyuşmuyor.'
      );
    }

    // 2) Yapılandırma, sözlük ve model ağırlıklarını SHA-256 doğrulamasıyla oku
    const [configBuf, vocabBuf, modelBuf] = await Promise.all([
      fetchVerifiedBytes(`${base}config.json`, manifest.files['config.json'], 'config.json'),
      fetchVerifiedBytes(`${base}vocab.txt`, manifest.files['vocab.txt'], 'vocab.txt'),
      fetchVerifiedBytes(`${base}model.onnx`, manifest.files['model.onnx'], 'model.onnx'),
    ]);

    const decoder = new TextDecoder('utf-8');
    let configJson;
    try {
      configJson = JSON.parse(decoder.decode(configBuf));
    } catch {
      throw makeCodedError('MODEL_CORRUPTED', 'Türkçe NER config.json dosyası bozuk.');
    }

    const vocabText = decoder.decode(vocabBuf);
    const vocab = parseVocabTxt(vocabText);
    if (vocab.size < 1000) {
      throw makeCodedError('MODEL_CORRUPTED', 'Türkçe NER sözlük dosyası (vocab.txt) eksik.');
    }

    // 3) ONNX Runtime WASM oturumunu oluştur ve model tamponunu serbest bırak
    let session;
    try {
      const modelBytes = new Uint8Array(modelBuf);
      session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
    } catch (err) {
      const msg = String(err?.message || err || '').toLowerCase();
      if (msg.includes('memory') || msg.includes('oom') || msg.includes('allocate')) {
        throw makeCodedError(
          'OUT_OF_MEMORY',
          'Türkçe NER modeli için tarayıcı belleği yetersiz kaldı.'
        );
      }
      throw makeCodedError(
        'MODEL_LOAD_FAILED',
        'Türkçe NER modeli ONNX Runtime WASM ile başlatılamadı.'
      );
    }

    const id2label = configJson.id2label || manifest.id2label;
    const numLabels = Object.keys(id2label || {}).length;
    if (numLabels < 3 || !Object.values(id2label).includes('B-PER')) {
      throw makeCodedError('MODEL_CORRUPTED', 'Model etiket haritası B-PER etiketini içermiyor.');
    }

    const loadMs = Math.round((performance.now() - t0) * 100) / 100;
    sessionInstance = session;
    loadedVocab = vocab;
    loadedConfig = {
      id2label,
      numLabels,
      maxContentTokens: manifest.runtime?.defaultMaxContentTokens || 384,
      overlapTokens: manifest.runtime?.defaultOverlapTokens || 64,
      inputNames: session.inputNames,
      outputName: session.outputNames[0],
    };
    loadedModelMeta = {
      modelId: manifest.modelId,
      modelSha256: manifest.files['model.onnx'].sha256,
      modelBytes: manifest.files['model.onnx'].bytes,
      sourceRepo: manifest.sourceRepo,
      sourceRevision: manifest.sourceRevision,
      license: manifest.license,
      executionProvider: 'wasm',
      numThreads: ort.env.wasm.numThreads,
      simd: Boolean(ort.env.wasm.simd),
      loadMs,
    };
    return loadedModelMeta;
  })().catch((err) => {
    loadPromise = null;
    sessionInstance = null;
    loadedVocab = null;
    loadedConfig = null;
    loadedModelMeta = null;
    throw err;
  });

  return loadPromise;
}

async function runNerOnText(text, options = {}) {
  if (!sessionInstance || !loadedVocab || !loadedConfig || !loadedModelMeta) {
    throw makeCodedError('MODEL_NOT_LOADED', 'Türkçe NER modeli henüz yüklenmedi.');
  }

  const src = String(text || '');
  if (!src.trim()) {
    return {
      spans: [],
      windowCount: 0,
      inferenceCalls: 0,
      tokenCount: 0,
      elapsedMs: 0,
      modelMeta: loadedModelMeta,
    };
  }

  const t0 = performance.now();
  const tokenized = tokenizeText(src, loadedVocab);
  const windows = buildTokenWindows(tokenized, {
    maxContentTokens: options.maxContentTokens || loadedConfig.maxContentTokens,
    overlapTokens: options.overlapTokens || loadedConfig.overlapTokens,
  });

  if (windows.length === 0) {
    return {
      spans: [],
      windowCount: 0,
      inferenceCalls: 0,
      tokenCount: 0,
      elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
      modelMeta: loadedModelMeta,
    };
  }

  const tokenPredictions = new Array(tokenized.tokens.length);
  const inputSet = new Set(loadedConfig.inputNames);
  let calls = 0;

  for (const win of windows) {
    const feeds = {};
    if (inputSet.has('input_ids')) {
      feeds.input_ids = new ort.Tensor('int64', win.inputIds, [1, win.seqLen]);
    }
    if (inputSet.has('attention_mask')) {
      feeds.attention_mask = new ort.Tensor('int64', win.attentionMask, [1, win.seqLen]);
    }
    if (inputSet.has('token_type_ids')) {
      feeds.token_type_ids = new ort.Tensor('int64', win.tokenTypeIds, [1, win.seqLen]);
    }

    let results;
    try {
      results = await sessionInstance.run(feeds);
    } catch (err) {
      const msg = String(err?.message || err || '').toLowerCase();
      if (msg.includes('memory') || msg.includes('oom') || msg.includes('allocate')) {
        throw makeCodedError('OUT_OF_MEMORY', 'NER çıkarımı sırasında bellek yetersiz kaldı.');
      }
      throw makeCodedError('INFERENCE_FAILED', 'Türkçe NER çıkarımı tamamlanamadı.');
    }

    calls += 1;
    inferenceCounter += 1;
    const logitsTensor = results[loadedConfig.outputName];
    const logitsData = logitsTensor?.data;
    if (!logitsData) {
      throw makeCodedError('INFERENCE_FAILED', 'Model çıktısı okunamadı.');
    }

    collectWindowPredictions(logitsData, loadedConfig.numLabels, win, tokenPredictions);

    // Explicitly dispose WASM tensors if supported
    for (const key of Object.keys(feeds)) {
      feeds[key]?.dispose?.();
    }
    logitsTensor?.dispose?.();
  }

  const spans = decodePerEntitiesFromPredictions(src, tokenized, tokenPredictions, {
    id2label: loadedConfig.id2label,
    minScore: Number.isFinite(options.minScore) ? options.minScore : 0.0,
    stopAtNewline: options.stopAtNewline !== false,
  });

  return {
    spans,
    windowCount: windows.length,
    inferenceCalls: calls,
    totalInferenceCalls: inferenceCounter,
    tokenCount: tokenized.tokens.length,
    elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
    modelMeta: loadedModelMeta,
  };
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data || {};
  if (!id || !type) return;

  try {
    if (type === 'init') {
      const meta = await ensureModelReady(payload || {});
      self.postMessage({ id, type: 'result', data: meta });
      return;
    }

    if (type === 'detect') {
      await ensureModelReady(payload || {});
      const out = await runNerOnText(payload.text, payload.options || {});
      self.postMessage({ id, type: 'result', data: out });
      return;
    }

    if (type === 'release') {
      if (sessionInstance?.release) {
        try {
          await sessionInstance.release();
        } catch {
          // yoksay
        }
      }
      sessionInstance = null;
      loadedVocab = null;
      loadedConfig = null;
      loadedModelMeta = null;
      loadPromise = null;
      inferenceCounter = 0;
      self.postMessage({ id, type: 'result', data: { released: true } });
      return;
    }

    throw makeCodedError('UNKNOWN_COMMAND', 'Bilinmeyen NER worker komutu.');
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      code: err?.code || 'NER_ERROR',
      // Hata mesajına asla ham belge metni ekleme
      error: err?.message || 'Türkçe NER işlemi sırasında hata oluştu.',
    });
  }
};
