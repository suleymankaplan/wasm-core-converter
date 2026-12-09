/**
 * Modüler çevrimdışı Wasm motor paket yöneticisi ve StorageManager depolama kotası yardımcıları.
 * Malanin (2025), Muppaneni (2024) ve Hossain (2026) çevrimdışı-öncelikli PWA
 * önbellekleme ve depolama kalıcılığı ilkelerini uygular.
 */

export const ENGINE_CACHE_NAME = 'wasm-engines-v1';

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

async function collectCachePathnames(cacheApi, cacheName) {
  const paths = new Set();
  const cache = await cacheApi.open(cacheName);
  const requests = await cache.keys();
  for (const req of requests) {
    try {
      const rawUrl = typeof req === 'string' ? req : req?.url;
      if (!rawUrl) continue;
      const pathname = rawUrl.startsWith('http')
        ? new URL(rawUrl).pathname
        : new URL(rawUrl, 'https://local.invalid').pathname;
      paths.add(pathname);
    } catch {
      // geçersiz URL'yi yoksay
    }
  }
  return paths;
}

/**
 * Workbox precache ve wasm-engines-v1 önbelleğini paket bazında tarayarak
 * gerçek çevrimdışı hazırlık durumunu ve depolama kotasını döndürür.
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
      packs: emptyPacks,
      storage,
    };
  }

  const cacheNames = await cacheApi.keys();
  const precacheNames = cacheNames.filter((name) => name.includes('workbox-precache'));

  const precachePaths = new Set();
  for (const name of precacheNames) {
    const paths = await collectCachePathnames(cacheApi, name);
    for (const p of paths) {
      precachePaths.add(p);
    }
  }

  const engineCachePaths = cacheNames.includes(ENGINE_CACHE_NAME)
    ? await collectCachePathnames(cacheApi, ENGINE_CACHE_NAME)
    : new Set();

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

  const missingEngineAssets = packs.flatMap((p) => p.missingAssets);
  const engineTotalCount = packs.reduce((sum, p) => sum + p.totalCount, 0);
  const engineCachedCount = engineTotalCount - missingEngineAssets.length;
  const documentSuiteReady = packs
    .filter((p) => p.category === 'document')
    .every((p) => p.ready);

  return {
    shellReady: hasShellCached && hasController,
    hasShellCached,
    hasController,
    documentSuiteReady,
    allEnginesReady: missingEngineAssets.length === 0,
    engineCachedCount,
    engineTotalCount,
    missingEngineAssets,
    packs,
    storage,
  };
}

export async function fetchAndCacheAsset(
  cache,
  assetPath,
  { fetchFn = fetch, signal, onFileProgress } = {}
) {
  const response = await fetchFn(assetPath, { signal });
  if (!response.ok) {
    throw new Error(`${assetPath} indirilemedi (HTTP ${response.status}).`);
  }

  const contentLengthHeader = response.headers?.get?.('Content-Length');
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;

  if (!response.body || typeof response.body.getReader !== 'function' || !Number.isFinite(contentLength) || contentLength <= 0) {
    await cache.put(assetPath, response.clone ? response.clone() : response);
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

  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Transfer-Encoding');
  if (received > 0) {
    headers.set('Content-Length', String(received));
  } else {
    headers.delete('Content-Length');
  }
  const contentType = headers.get('Content-Type') || 'application/octet-stream';
  const cacheableResponse = new Response(new Blob(chunks, { type: contentType }), {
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
  }

  return inspectOfflinePacks({ baseUrl, cacheApi, nav });
}

/**
 * Web sitesi ön yüzü (Workbox precache), tüm Wasm motor önbellekleri ve
 * kayıtlı Service Worker'lar dahil cihazdaki tüm çevrimdışı önbelleği siler.
 */
export async function clearAllOfflineCaches({
  baseUrl = '/',
  cacheApi = typeof caches !== 'undefined' ? caches : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  let deletedCachesCount = 0;
  let unregisteredSwCount = 0;

  if (cacheApi && typeof cacheApi.keys === 'function' && typeof cacheApi.delete === 'function') {
    const cacheNames = await cacheApi.keys();
    for (const name of cacheNames) {
      try {
        const deleted = await cacheApi.delete(name);
        if (deleted) deletedCachesCount += 1;
      } catch {
        // yoksay
      }
    }
  }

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

  const state = await inspectOfflinePacks({ baseUrl, cacheApi, nav });
  return {
    deletedCachesCount,
    unregisteredSwCount,
    state,
  };
}
