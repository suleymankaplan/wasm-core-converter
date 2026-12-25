/**
 * Modüler çevrimdışı Wasm motor paket yöneticisi ve StorageManager depolama kotası yardımcıları.
 * Malanin (2025), Muppaneni (2024) ve Hossain (2026) çevrimdışı-öncelikli PWA
 * önbellekleme ve depolama kalıcılığı ilkelerini uygular.
 */

export const ENGINE_CACHE_NAME = 'wasm-engines-v1';
export const OFFLINE_DISABLED_STORAGE_KEY = 'wasmdoc_offline_cache_disabled_v1';
export const PURGE_COMPLETED_SESSION_KEY = 'wasmdoc_purge_completed_v1';
export const DIRECT_FETCH_HEADER = 'X-WasmDoc-Direct-Fetch';
export const NER_TR_PACK_VERSION = 'bert-tr-cased-ner-int8-v1';

const OCR_INDEXED_DB_NAMES = ['keyval-store', 'tesseract'];
const STATIC_CACHE_INDEXED_DB_NAMES = [
  ...OCR_INDEXED_DB_NAMES,
  'workbox-expiration',
  'workbox-background-sync',
];

function resolvePrefStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function isOfflineCacheDisabled(customStorage) {
  const storage = resolvePrefStorage(customStorage);
  if (!storage) return false;
  try {
    return storage.getItem(OFFLINE_DISABLED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setOfflineCacheDisabled(disabled, customStorage) {
  const storage = resolvePrefStorage(customStorage);
  if (!storage) return Boolean(disabled);
  try {
    if (disabled) {
      storage.setItem(OFFLINE_DISABLED_STORAGE_KEY, '1');
    } else {
      storage.removeItem(OFFLINE_DISABLED_STORAGE_KEY);
    }
  } catch {
    // Depolama erişimi kısıtlıysa sessizce yoksay
  }
  return Boolean(disabled);
}

function deleteIndexedDbDatabase(dbName, idb) {
  if (!idb || typeof idb.deleteDatabase !== 'function' || !dbName) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 1500);
    try {
      const req = idb.deleteDatabase(dbName);
      req.onsuccess = () => {
        clearTimeout(timer);
        finish(true);
      };
      req.onerror = () => {
        clearTimeout(timer);
        finish(false);
      };
      req.onblocked = () => {
        clearTimeout(timer);
        finish(false);
      };
    } catch {
      clearTimeout(timer);
      finish(false);
    }
  });
}

async function clearEngineIndexedDbs({
  idb = typeof indexedDB !== 'undefined' ? indexedDB : null,
  onlyOcr = false,
} = {}) {
  if (!idb || typeof idb.deleteDatabase !== 'function') {
    return 0;
  }

  const targets = new Set(onlyOcr ? OCR_INDEXED_DB_NAMES : STATIC_CACHE_INDEXED_DB_NAMES);

  if (!onlyOcr && typeof idb.databases === 'function') {
    try {
      const existing = await idb.databases();
      for (const info of existing || []) {
        const name = info?.name;
        if (!name) continue;
        if (
          name.startsWith('workbox-') ||
          name === 'keyval-store' ||
          name.toLowerCase().includes('tesseract')
        ) {
          targets.add(name);
        }
      }
    } catch {
      // databases() Safari'nin bazı sürümlerinde desteklenmeyebilir
    }
  }

  let deletedCount = 0;
  for (const name of targets) {
    const ok = await deleteIndexedDbDatabase(name, idb);
    if (ok) deletedCount += 1;
  }
  return deletedCount;
}

function notifyServiceWorkerPurge(nav, timeoutMs = 2000) {
  const controller = nav?.serviceWorker?.controller;
  if (!controller || typeof controller.postMessage !== 'function') {
    return Promise.resolve(false);
  }
  if (typeof MessageChannel === 'undefined') {
    try {
      controller.postMessage({ type: 'PURGE_ALL_CACHES' });
    } catch {
      // yoksay
    }
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        clearTimeout(timer);
        finish(true);
      };
      controller.postMessage({ type: 'PURGE_ALL_CACHES' }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      finish(false);
    }
  });
}

export function buildOfflinePacks(baseUrl = '/') {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;

  return [
    {
      id: 'pdf',
      name: 'Belge & PDF Motoru',
      description: 'PDF.js + JSZip (PDF görselleştirme, hibrit metin katmanı ve redaksiyon)',
      category: 'document',
      estimatedBytes: Math.round(1.4 * 1024 * 1024),
      removable: false, // Precache içinde hafif kabukla birlikte gelir
      assets: [
        `${base}pdfjs/pdf.min.js`,
        `${base}pdfjs/pdf.worker.min.js`,
        `${base}pdfjs/jszip.min.js`,
      ],
    },
    {
      id: 'opencv',
      name: 'Akıllı Belge Tarama',
      description: 'OpenCV 4.12 WASM (Canny/HSV kenar tespiti, DLT homografi, Retinex gölge)',
      category: 'document',
      estimatedBytes: Math.round(10.4 * 1024 * 1024),
      removable: true,
      assets: [`${base}opencv/opencv.js`],
    },
    {
      id: 'ocr',
      name: 'Çevrimdışı Wasm SIMD OCR',
      description: 'Tesseract.js worker, 3 LSTM/SIMD çekirdeği ve yerel TR + EN dil modelleri',
      category: 'document',
      estimatedBytes: Math.round(16.0 * 1024 * 1024),
      removable: true,
      assets: [
        `${base}tesseract/worker.min.js`,
        `${base}tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js`,
        `${base}tesseract/core/tesseract-core-simd-lstm.wasm.js`,
        `${base}tesseract/core/tesseract-core-lstm.wasm.js`,
        `${base}tesseract/lang-data/tur.traineddata.gz`,
        `${base}tesseract/lang-data/eng.traineddata.gz`,
      ],
    },
    {
      id: 'ffmpeg',
      name: 'Medya Motoru (FFmpeg MT/ST)',
      description: 'Çoklu ve tek çekirdekli yerel FFmpeg.wasm video/ses/GIF dönüştürme çekirdekleri',
      category: 'media',
      estimatedBytes: Math.round(62.2 * 1024 * 1024),
      removable: true,
      assets: [
        `${base}ffmpeg/ffmpeg-core.js`,
        `${base}ffmpeg/ffmpeg-core.worker.js`,
        `${base}ffmpeg/ffmpeg-core.wasm`,
        `${base}ffmpeg/st/ffmpeg-core.js`,
        `${base}ffmpeg/st/ffmpeg-core.wasm`,
      ],
    },
    {
      id: 'ner_tr',
      name: 'Türkçe NER Modeli (İsteğe Bağlı)',
      description: `ONNX Runtime Web WASM + INT8 Türkçe BERT kişi adı tanıma (${NER_TR_PACK_VERSION})`,
      category: 'ner',
      optional: true,
      version: NER_TR_PACK_VERSION,
      estimatedBytes: Math.round(126.0 * 1024 * 1024),
      removable: true,
      assets: [
        `${base}ner/${NER_TR_PACK_VERSION}/manifest.json`,
        `${base}ner/${NER_TR_PACK_VERSION}/config.json`,
        `${base}ner/${NER_TR_PACK_VERSION}/vocab.txt`,
        `${base}ner/${NER_TR_PACK_VERSION}/tokenizer_config.json`,
        `${base}ner/${NER_TR_PACK_VERSION}/special_tokens_map.json`,
        `${base}ner/${NER_TR_PACK_VERSION}/model.onnx`,
        `${base}ort/ort-wasm-simd-threaded.mjs`,
        `${base}ort/ort-wasm-simd-threaded.wasm`,
      ],
    },
  ];
}

export async function estimateStorageQuota(nav = typeof navigator !== 'undefined' ? navigator : null) {
  const storage = nav?.storage;
  if (!storage || typeof storage.estimate !== 'function') {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      usagePercent: 0,
      persisted: false,
    };
  }

  try {
    const estimate = await storage.estimate();
    const usageBytes = Number(estimate?.usage) || 0;
    const quotaBytes = Number(estimate?.quota) || 0;
    const usagePercent =
      quotaBytes > 0 ? Math.min(100, Math.round((usageBytes / quotaBytes) * 1000) / 10) : 0;

    let persisted = false;
    if (typeof storage.persisted === 'function') {
      try {
        persisted = Boolean(await storage.persisted());
      } catch {
        persisted = false;
      }
    }

    return {
      supported: true,
      usageBytes,
      quotaBytes,
      usagePercent,
      persisted,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      usagePercent: 0,
      persisted: false,
    };
  }
}

export async function requestPersistentStorage(
  nav = typeof navigator !== 'undefined' ? navigator : null
) {
  const storage = nav?.storage;
  if (!storage || typeof storage.persist !== 'function') {
    return { supported: false, granted: false };
  }

  try {
    const granted = Boolean(await storage.persist());
    return { supported: true, granted };
  } catch {
    return { supported: true, granted: false };
  }
}

async function collectCacheStats(cacheApi, cacheName) {
  const paths = new Set();
  let totalBytes = 0;
  let measuredCount = 0;
  const cache = await cacheApi.open(cacheName);
  const requests = await cache.keys();
  for (const req of requests) {
    try {
      const rawUrl = typeof req === 'string' ? req : req?.url;
      if (rawUrl) {
        const pathname = rawUrl.startsWith('http')
          ? new URL(rawUrl).pathname
          : new URL(rawUrl, 'https://local.invalid').pathname;
        paths.add(pathname);
      }
      if (typeof cache.match === 'function') {
        const res = await cache.match(req);
        if (res) {
          const lenHeader = res.headers?.get?.('Content-Length');
          const len = lenHeader ? Number(lenHeader) : 0;
          if (Number.isFinite(len) && len > 0) {
            totalBytes += len;
            measuredCount += 1;
          }
          // WebKit/Safari'de açık Response akışı tutamacı kalmaması için gövdeyi anında iptal et
          if (res.body && typeof res.body.cancel === 'function') {
            res.body.cancel().catch(() => {});
          }
        }
      }
    } catch {
      // geçersiz URL veya okuma hatasını yoksay
    }
  }
  return { paths, totalBytes, measuredCount, entryCount: requests.length };
}

/**
 * Workbox precache ve wasm-engines-v1 önbelleğini paket bazında tarayarak
 * gerçek çevrimdışı hazırlık durumunu, aktif önbellek boyutunu ve depolama kotasını döndürür.
 */
export async function inspectOfflinePacks({
  baseUrl = '/',
  cacheApi = typeof caches !== 'undefined' ? caches : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  const packsDef = buildOfflinePacks(baseUrl);
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const shellIndexPath = `${base}index.html`;

  const storage = await estimateStorageQuota(nav);

  if (!cacheApi) {
    const emptyPacks = packsDef.map((pack) => ({
      ...pack,
      cachedCount: 0,
      totalCount: pack.assets.length,
      ready: false,
      missingAssets: [...pack.assets],
      cachedAssets: [],
    }));
    const allAssets = packsDef.flatMap((p) => p.assets);
    return {
      shellReady: false,
      hasShellCached: false,
      hasController: false,
      documentSuiteReady: false,
      allEnginesReady: false,
      engineCachedCount: 0,
      engineTotalCount: allAssets.length,
      missingEngineAssets: allAssets,
      actualCacheBytes: 0,
      cacheEntryCount: 0,
      packs: emptyPacks,
      storage,
    };
  }

  const cacheNames = await cacheApi.keys();
  const precachePaths = new Set();
  const engineCachePaths = new Set();
  let actualCacheBytes = 0;
  let cacheEntryCount = 0;

  for (const name of cacheNames) {
    const stats = await collectCacheStats(cacheApi, name);
    actualCacheBytes += stats.totalBytes;
    cacheEntryCount += stats.entryCount;
    if (name.includes('workbox-precache')) {
      for (const p of stats.paths) precachePaths.add(p);
    } else if (name === ENGINE_CACHE_NAME) {
      for (const p of stats.paths) engineCachePaths.add(p);
    }
  }

  const combinedPaths = new Set([...precachePaths, ...engineCachePaths]);

  const hasShellCached =
    precachePaths.has(shellIndexPath) ||
    Array.from(precachePaths).some((path) => path.endsWith('/index.html'));

  const hasController = Boolean(nav && 'serviceWorker' in nav && nav.serviceWorker?.controller);

  const packs = packsDef.map((pack) => {
    const cachedAssets = [];
    const missingAssets = [];
    for (const asset of pack.assets) {
      if (combinedPaths.has(asset)) {
        cachedAssets.push(asset);
      } else {
        missingAssets.push(asset);
      }
    }
    return {
      ...pack,
      cachedCount: cachedAssets.length,
      totalCount: pack.assets.length,
      ready: missingAssets.length === 0,
      removableFromEngineCache:
        pack.removable && pack.assets.some((asset) => engineCachePaths.has(asset)),
      missingAssets,
      cachedAssets,
    };
  });

  const corePacks = packs.filter((p) => !p.optional);
  const missingCoreAssets = corePacks.flatMap((p) => p.missingAssets);
  const coreTotalCount = corePacks.reduce((sum, p) => sum + p.totalCount, 0);
  const coreCachedCount = coreTotalCount - missingCoreAssets.length;
  const missingEngineAssets = packs.flatMap((p) => p.missingAssets);
  const documentSuiteReady = packs
    .filter((p) => p.category === 'document')
    .every((p) => p.ready);
  const optionalPacksReady = packs.filter((p) => p.optional).every((p) => p.ready);

  return {
    shellReady: hasShellCached && hasController,
    hasShellCached,
    hasController,
    documentSuiteReady,
    allEnginesReady: missingCoreAssets.length === 0,
    optionalPacksReady,
    engineCachedCount: coreCachedCount,
    engineTotalCount: coreTotalCount,
    missingEngineAssets,
    actualCacheBytes,
    cacheEntryCount,
    packs,
    storage,
  };
}

export async function fetchAndCacheAsset(
  cache,
  assetPath,
  { fetchFn = fetch, signal, onFileProgress } = {}
) {
  const response = await fetchFn(assetPath, {
    signal,
    cache: 'no-store',
    headers: { [DIRECT_FETCH_HEADER]: '1' },
  });
  if (!response.ok) {
    throw new Error(`${assetPath} indirilemedi (HTTP ${response.status}).`);
  }

  const contentLengthHeader = response.headers?.get?.('Content-Length');
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;

  // WebKit/Chromium'da aynı anahtar üzerine yazarken eski blob'un birikmesini önlemek için önce mevcut kaydı sil
  if (typeof cache.delete === 'function') {
    try {
      await cache.delete(assetPath);
    } catch {
      // yoksay
    }
  }

  if (!response.body || typeof response.body.getReader !== 'function' || !Number.isFinite(contentLength) || contentLength <= 0) {
    if (typeof response.arrayBuffer === 'function') {
      const buffer = await response.arrayBuffer();
      const headers = new Headers(response.headers);
      headers.delete('Content-Encoding');
      headers.delete('Transfer-Encoding');
      if (buffer.byteLength > 0) {
        headers.set('Content-Length', String(buffer.byteLength));
      } else {
        headers.delete('Content-Length');
      }
      const cacheableResponse = new Response(buffer, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
      await cache.put(assetPath, cacheableResponse);
    } else {
      await cache.put(assetPath, response.clone ? response.clone() : response);
    }
    if (onFileProgress) onFileProgress(1);
    return;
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
      if (onFileProgress) {
        onFileProgress(Math.min(1, received / contentLength));
      }
    }
  }

  const mergedBytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    mergedBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Transfer-Encoding');
  if (received > 0) {
    headers.set('Content-Length', String(received));
  } else {
    headers.delete('Content-Length');
  }
  const cacheableResponse = new Response(mergedBytes, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });

  await cache.put(assetPath, cacheableResponse);
  if (onFileProgress) onFileProgress(1);
}

/**
 * Seçili paket(ler)in ('pdf' | 'opencv' | 'ocr' | 'ffmpeg' | 'document_suite' | 'all')
 * eksik varlıklarını wasm-engines-v1 önbelleğine indirir.
 */
export async function cacheOfflinePacks(
  targetId,
  {
    baseUrl = '/',
    cacheApi = typeof caches !== 'undefined' ? caches : null,
    nav = typeof navigator !== 'undefined' ? navigator : null,
    fetchFn = fetch,
    signal,
    onProgress,
  } = {}
) {
  if (!cacheApi) {
    throw new Error('Bu tarayıcı Cache Storage API desteklemiyor.');
  }

  const current = await inspectOfflinePacks({ baseUrl, cacheApi, nav });
  const targetPacks =
    targetId === 'all'
      ? current.packs.filter((p) => !p.optional)
      : targetId === 'all_with_optional'
        ? current.packs
        : targetId === 'document_suite'
          ? current.packs.filter((p) => p.category === 'document')
          : current.packs.filter((p) => p.id === targetId);

  const assetsToCache = targetPacks.flatMap((p) => p.missingAssets);
  if (assetsToCache.length === 0) {
    return current;
  }

  const cache = await cacheApi.open(ENGINE_CACHE_NAME);
  const total = assetsToCache.length;

  for (let index = 0; index < total; index += 1) {
    if (signal?.aborted) {
      throw new DOMException('İşlem iptal edildi.', 'AbortError');
    }
    const assetPath = assetsToCache[index];
    await fetchAndCacheAsset(cache, assetPath, {
      fetchFn,
      signal,
      onFileProgress: (fileRatio) => {
        if (signal?.aborted || !onProgress) return;
        const percent = Math.min(100, Math.round(((index + fileRatio) / total) * 100));
        onProgress({
          current: Math.min(total, index + 1),
          total,
          percent,
          assetPath,
        });
      },
    });
  }

  return inspectOfflinePacks({ baseUrl, cacheApi, nav });
}

/**
 * Seçili modüler paketin ('opencv' | 'ocr' | 'ffmpeg' | 'all') önbellekteki motor
 * dosyalarını siler; uygulama kabuğu precache'ine dokunmaz.
 */
export async function clearOfflinePack(
  targetId,
  {
    baseUrl = '/',
    cacheApi = typeof caches !== 'undefined' ? caches : null,
    nav = typeof navigator !== 'undefined' ? navigator : null,
    idb = typeof indexedDB !== 'undefined' ? indexedDB : null,
  } = {}
) {
  if (!cacheApi) {
    return inspectOfflinePacks({ baseUrl, cacheApi, nav });
  }

  const packsDef = buildOfflinePacks(baseUrl);
  const targetPacks =
    targetId === 'all'
      ? packsDef.filter((p) => p.removable)
      : packsDef.filter((p) => p.id === targetId && p.removable);

  const assetsToDelete = new Set(targetPacks.flatMap((p) => p.assets));
  if (assetsToDelete.size === 0) {
    return inspectOfflinePacks({ baseUrl, cacheApi, nav });
  }

  const cacheNames = await cacheApi.keys();
  if (cacheNames.includes(ENGINE_CACHE_NAME)) {
    const cache = await cacheApi.open(ENGINE_CACHE_NAME);
    const keys = await cache.keys();
    for (const req of keys) {
      try {
        const rawUrl = typeof req === 'string' ? req : req?.url;
        if (!rawUrl) continue;
        const pathname = rawUrl.startsWith('http')
          ? new URL(rawUrl).pathname
          : new URL(rawUrl, 'https://local.invalid').pathname;
        if (assetsToDelete.has(pathname)) {
          await cache.delete(req);
        }
      } catch {
        // yoksay
      }
    }

    // Motor önbelleği tamamen boşaldıysa boş cache kabuğunu da kaldır
    try {
      const remaining = await cache.keys();
      if (remaining.length === 0 && typeof cacheApi.delete === 'function') {
        await cacheApi.delete(ENGINE_CACHE_NAME);
      }
    } catch {
      // yoksay
    }
  }

  if (targetId === 'ocr' || targetId === 'all') {
    await clearEngineIndexedDbs({ idb, onlyOcr: true });
  }

  return inspectOfflinePacks({ baseUrl, cacheApi, nav });
}

/**
 * Web sitesi ön yüzü (Workbox precache), tüm Wasm motor önbellekleri,
 * OCR/Workbox IndexedDB depoları ve kayıtlı Service Worker'lar dahil cihazdaki
 * tüm çevrimdışı önbelleği kalıcı olarak siler.
 *
 * Önemli: Chromium ve WebKit'te `caches.delete(name)` tek başına çağrıldığında
 * açık Cache/SW tutamaçları nedeniyle disk blob'ları hemen serbest bırakılmayıp
 * yeniden indirmede depolama kullanımını katlayabilir. Bu nedenle her önbelleğin
 * kayıtları önce tek tek `cache.delete(req)` ile boşaltılır, ardından cache silinir.
 */
export async function clearAllOfflineCaches({
  baseUrl = '/',
  cacheApi = typeof caches !== 'undefined' ? caches : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  idb = typeof indexedDB !== 'undefined' ? indexedDB : null,
  prefStorage,
  settleMs = 150,
} = {}) {
  let deletedCachesCount = 0;
  let deletedEntriesCount = 0;
  let unregisteredSwCount = 0;

  // 1. Yeniden yüklemede SW'nin otomatik tekrar kurulmasını engellemek için devre dışı bayrağını işaretle
  setOfflineCacheDisabled(true, prefStorage);

  // 2. Aktif Service Worker'a önbelleklemeyi anında durdurmasını ve kendi tutamaçlarını boşaltmasını bildir
  await notifyServiceWorkerPurge(nav);

  // 3. Her önbelleği önce kayıt bazında boşalt, sonra önbelleğin kendisini sil (disk alanını anında serbest bırakır)
  if (cacheApi && typeof cacheApi.keys === 'function' && typeof cacheApi.delete === 'function') {
    const cacheNames = await cacheApi.keys();
    for (const name of cacheNames) {
      if (typeof cacheApi.open === 'function') {
        try {
          const cache = await cacheApi.open(name);
          const keys = await cache.keys();
          const results = await Promise.all(
            keys.map((req) => cache.delete(req).catch(() => false))
          );
          deletedEntriesCount += results.filter(Boolean).length;
        } catch {
          // yoksay
        }
      }
      try {
        const deleted = await cacheApi.delete(name);
        if (deleted) deletedCachesCount += 1;
      } catch {
        // yoksay
      }
    }
  }

  // 4. Tesseract OCR ve Workbox IndexedDB önbelleklerini temizle
  const deletedIdbCount = await clearEngineIndexedDbs({ idb, onlyOcr: false });

  // 5. Kalan tüm Service Worker kayıtlarını kaldır
  if (nav?.serviceWorker && typeof nav.serviceWorker.getRegistrations === 'function') {
    try {
      const registrations = await nav.serviceWorker.getRegistrations();
      for (const reg of registrations) {
        try {
          const ok = await reg.unregister();
          if (ok) unregisteredSwCount += 1;
        } catch {
          // yoksay
        }
      }
    } catch {
      // yoksay
    }
  }

  // Tarayıcı depolama tahmincisinin (StorageManager) serbest kalan disk alanını yansıtması için kısa bekleme
  if (settleMs > 0 && (deletedCachesCount > 0 || deletedEntriesCount > 0 || deletedIdbCount > 0)) {
    await new Promise((resolve) => setTimeout(resolve, settleMs));
  }

  const state = await inspectOfflinePacks({ baseUrl, cacheApi, nav });
  return {
    deletedCachesCount,
    deletedEntriesCount,
    deletedIdbCount,
    unregisteredSwCount,
    state,
  };
}
