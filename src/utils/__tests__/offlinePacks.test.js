import { describe, expect, it, vi } from 'vitest';
import {
  DIRECT_FETCH_HEADER,
  ENGINE_CACHE_NAME,
  OFFLINE_DISABLED_STORAGE_KEY,
  buildOfflinePacks,
  cacheOfflinePacks,
  clearAllOfflineCaches,
  clearOfflinePack,
  estimateStorageQuota,
  inspectOfflinePacks,
  isOfflineCacheDisabled,
  requestPersistentStorage,
  setOfflineCacheDisabled,
} from '../offlinePacks';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => {
      map.set(key, String(val));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function createMockIndexedDB(existingDbNames = []) {
  const deleted = [];
  const remaining = new Set(existingDbNames);
  return {
    _deleted: deleted,
    _remaining: remaining,
    async databases() {
      return Array.from(remaining).map((name) => ({ name }));
    },
    deleteDatabase(name) {
      const req = {};
      queueMicrotask(() => {
        deleted.push(name);
        remaining.delete(name);
        req.onsuccess?.();
      });
      return req;
    },
  };
}

function createMockCacheStorage(initialCaches = {}) {
  const stores = new Map();
  for (const [name, entries] of Object.entries(initialCaches)) {
    const map = new Map();
    for (const url of entries) {
      map.set(
        url,
        new Response('cached', {
          status: 200,
          headers: { 'Content-Length': '6' },
        })
      );
    }
    stores.set(name, map);
  }

  return {
    _stores: stores,
    _callLog: [],
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name) {
      this._callLog.push(`caches.delete:${name}`);
      return stores.delete(name);
    },
    async open(name) {
      if (!stores.has(name)) {
        stores.set(name, new Map());
      }
      const map = stores.get(name);
      const callLog = this._callLog;
      return {
        async keys() {
          return Array.from(map.keys()).map((url) => ({ url }));
        },
        async match(req) {
          const url = typeof req === 'string' ? req : req.url;
          const hit = map.get(url);
          return hit ? (hit.clone ? hit.clone() : hit) : undefined;
        },
        async put(req, res) {
          const url = typeof req === 'string' ? req : req.url;
          callLog.push(`cache.put:${name}:${url}`);
          map.set(url, res);
        },
        async delete(req) {
          const url = typeof req === 'string' ? req : req.url;
          callLog.push(`cache.delete:${name}:${url}`);
          return map.delete(url);
        },
      };
    },
  };
}

function createMockNavigator({
  hasController = true,
  usage = 28 * 1024 * 1024,
  quota = 1024 * 1024 * 1024,
  persisted = false,
  persistResult = true,
  storageSupported = true,
} = {}) {
  return {
    serviceWorker: {
      controller: hasController ? { state: 'activated' } : null,
    },
    storage: storageSupported
      ? {
          estimate: vi.fn(async () => ({ usage, quota })),
          persisted: vi.fn(async () => persisted),
          persist: vi.fn(async () => persistResult),
        }
      : undefined,
  };
}

describe('offlinePacks', () => {
  it('builds 5 modular packs (including optional ner_tr) with normalized base URLs and removable flags', () => {
    const rootPacks = buildOfflinePacks('/');
    expect(rootPacks.map((p) => p.id)).toEqual(['pdf', 'opencv', 'ocr', 'ffmpeg', 'ner_tr']);
    expect(rootPacks.find((p) => p.id === 'pdf').removable).toBe(false);
    expect(rootPacks.find((p) => p.id === 'opencv').removable).toBe(true);
    expect(rootPacks.find((p) => p.id === 'ocr').assets).toContain(
      '/tesseract/lang-data/tur.traineddata.gz'
    );
    expect(rootPacks.find((p) => p.id === 'ffmpeg').category).toBe('media');
    expect(rootPacks.find((p) => p.id === 'ner_tr').optional).toBe(true);
    expect(rootPacks.find((p) => p.id === 'ner_tr').removable).toBe(true);
    expect(rootPacks.find((p) => p.id === 'ner_tr').category).toBe('ner');

    const subPathPacks = buildOfflinePacks('/wasmdoc');
    expect(subPathPacks.find((p) => p.id === 'opencv').assets).toEqual([
      '/wasmdoc/opencv/opencv.js',
    ]);
    expect(subPathPacks.find((p) => p.id === 'ner_tr').assets.every((a) => a.startsWith('/wasmdoc/'))).toBe(true);
  });

  it('inspects precache, engine cache, document suite readiness and storage quota', async () => {
    const precacheUrls = [
      'https://wasmdoc.local/index.html',
      'https://wasmdoc.local/pdfjs/pdf.min.js',
      'https://wasmdoc.local/pdfjs/pdf.worker.min.js',
      'https://wasmdoc.local/pdfjs/jszip.min.js',
    ];
    const ocrPack = buildOfflinePacks('/').find((p) => p.id === 'ocr');
    const engineUrls = [
      'https://wasmdoc.local/opencv/opencv.js',
      ...ocrPack.assets.map((a) => `https://wasmdoc.local${a}`),
    ];

    const cacheApi = createMockCacheStorage({
      'workbox-precache-v2-https://wasmdoc.local/': precacheUrls,
      [ENGINE_CACHE_NAME]: engineUrls,
    });
    const nav = createMockNavigator({
      hasController: true,
      usage: 50 * 1024 * 1024,
      quota: 500 * 1024 * 1024,
      persisted: true,
    });

    const report = await inspectOfflinePacks({ baseUrl: '/', cacheApi, nav });

    expect(report.shellReady).toBe(true);
    expect(report.documentSuiteReady).toBe(true);
    expect(report.allEnginesReady).toBe(false);
    expect(report.engineCachedCount).toBe(10); // 3 pdf + 1 opencv + 6 ocr
    expect(report.engineTotalCount).toBe(15); // + 5 ffmpeg
    expect(report.cacheEntryCount).toBe(11); // 4 precache + 7 engine
    expect(report.actualCacheBytes).toBe(66); // 11 * 6 bytes
    expect(report.storage).toEqual({
      supported: true,
      usageBytes: 50 * 1024 * 1024,
      quotaBytes: 500 * 1024 * 1024,
      usagePercent: 10,
      persisted: true,
    });

    const pdfPack = report.packs.find((p) => p.id === 'pdf');
    const opencvPack = report.packs.find((p) => p.id === 'opencv');
    const ffmpegPack = report.packs.find((p) => p.id === 'ffmpeg');
    expect(pdfPack.ready).toBe(true);
    expect(pdfPack.removableFromEngineCache).toBe(false);
    expect(opencvPack.ready).toBe(true);
    expect(opencvPack.removableFromEngineCache).toBe(true);
    expect(ffmpegPack.ready).toBe(false);
    expect(ffmpegPack.missingAssets).toHaveLength(5);
  });

  it('caches only document_suite assets without fetching ffmpeg and streams progress', async () => {
    const cacheApi = createMockCacheStorage({
      'workbox-precache-v2-local': [
        'https://wasmdoc.local/index.html',
        'https://wasmdoc.local/pdfjs/pdf.min.js',
        'https://wasmdoc.local/pdfjs/pdf.worker.min.js',
        'https://wasmdoc.local/pdfjs/jszip.min.js',
      ],
    });
    const nav = createMockNavigator();

    const fetchedPaths = [];
    const fetchInitCalls = [];
    const fetchFn = vi.fn(async (assetPath, init) => {
      fetchedPaths.push(assetPath);
      fetchInitCalls.push(init);
      const bodyBytes = new Uint8Array([1, 2, 3, 4]);
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(bodyBytes.slice(0, 2));
          controller.enqueue(bodyBytes.slice(2));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Length': '4',
          'Content-Type': 'application/wasm',
        },
      });
    });

    const progressEvents = [];
    const updated = await cacheOfflinePacks('document_suite', {
      baseUrl: '/',
      cacheApi,
      nav,
      fetchFn,
      onProgress: (evt) => progressEvents.push(evt),
    });

    expect(fetchedPaths).toHaveLength(7); // 1 opencv + 6 ocr (pdf already precached)
    expect(fetchedPaths.some((p) => p.includes('/ffmpeg/'))).toBe(false);
    expect(fetchedPaths.some((p) => p.includes('/ner/') || p.includes('/ort/'))).toBe(false);
    expect(fetchInitCalls.every((init) => init?.cache === 'no-store')).toBe(true);
    expect(fetchInitCalls.every((init) => init?.headers?.[DIRECT_FETCH_HEADER] === '1')).toBe(true);
    expect(updated.documentSuiteReady).toBe(true);
    expect(updated.allEnginesReady).toBe(false);
    expect(progressEvents.length).toBeGreaterThanOrEqual(7);
    expect(progressEvents[progressEvents.length - 1].percent).toBe(100);
  });

  it('aborts caching immediately when AbortSignal is already aborted', async () => {
    const cacheApi = createMockCacheStorage();
    const controller = new AbortController();
    controller.abort();

    const fetchFn = vi.fn();
    await expect(
      cacheOfflinePacks('opencv', {
        baseUrl: '/',
        cacheApi,
        nav: createMockNavigator(),
        fetchFn,
        signal: controller.signal,
      })
    ).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('clears only the selected removable engine pack and preserves precache and other packs', async () => {
    const packs = buildOfflinePacks('/');
    const ffmpegAssets = packs.find((p) => p.id === 'ffmpeg').assets;
    const opencvAssets = packs.find((p) => p.id === 'opencv').assets;
    const pdfAssets = packs.find((p) => p.id === 'pdf').assets;

    const cacheApi = createMockCacheStorage({
      'workbox-precache-v2-local': ['https://wasmdoc.local/index.html', ...pdfAssets],
      [ENGINE_CACHE_NAME]: [
        ...opencvAssets.map((a) => `https://wasmdoc.local${a}`),
        ...ffmpegAssets.map((a) => `https://wasmdoc.local${a}`),
      ],
    });
    const nav = createMockNavigator();

    // Non-removable pack ('pdf') must remain untouched
    const afterPdfAttempt = await clearOfflinePack('pdf', { baseUrl: '/', cacheApi, nav });
    expect(afterPdfAttempt.packs.find((p) => p.id === 'pdf').ready).toBe(true);
    expect(afterPdfAttempt.packs.find((p) => p.id === 'ffmpeg').ready).toBe(true);

    // Clear only ffmpeg
    const afterFfmpegClear = await clearOfflinePack('ffmpeg', { baseUrl: '/', cacheApi, nav });
    expect(afterFfmpegClear.packs.find((p) => p.id === 'ffmpeg').cachedCount).toBe(0);
    expect(afterFfmpegClear.packs.find((p) => p.id === 'opencv').ready).toBe(true);
    expect(afterFfmpegClear.packs.find((p) => p.id === 'pdf').ready).toBe(true);
    expect(afterFfmpegClear.shellReady).toBe(true);
  });

  it('handles StorageManager quota and persist gracefully when supported or unsupported', async () => {
    const supportedNav = createMockNavigator({ persistResult: true });
    expect(await requestPersistentStorage(supportedNav)).toEqual({
      supported: true,
      granted: true,
    });

    const unsupportedNav = createMockNavigator({ storageSupported: false });
    expect(await requestPersistentStorage(unsupportedNav)).toEqual({
      supported: false,
      granted: false,
    });
    expect(await estimateStorageQuota(unsupportedNav)).toEqual({
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      usagePercent: 0,
      persisted: false,
    });
  });

  it('clears OCR IndexedDB cache and removes empty engine cache shell on clearOfflinePack', async () => {
    const ocrAssets = buildOfflinePacks('/').find((p) => p.id === 'ocr').assets;
    const cacheApi = createMockCacheStorage({
      [ENGINE_CACHE_NAME]: ocrAssets.map((a) => `https://wasmdoc.local${a}`),
    });
    const idb = createMockIndexedDB(['keyval-store', 'wasm_doc_privacy_db']);
    const nav = createMockNavigator();

    const updated = await clearOfflinePack('ocr', { baseUrl: '/', cacheApi, nav, idb });

    expect(updated.packs.find((p) => p.id === 'ocr').cachedCount).toBe(0);
    expect(await cacheApi.keys()).toEqual([]);
    expect(idb._deleted).toContain('keyval-store');
    expect(idb._remaining.has('wasm_doc_privacy_db')).toBe(true);
  });

  it('persists offline cache opt-out flag across reloads', () => {
    const storage = createMemoryStorage();
    expect(isOfflineCacheDisabled(storage)).toBe(false);
    setOfflineCacheDisabled(true, storage);
    expect(storage.getItem(OFFLINE_DISABLED_STORAGE_KEY)).toBe('1');
    expect(isOfflineCacheDisabled(storage)).toBe(true);
    setOfflineCacheDisabled(false, storage);
    expect(storage.getItem(OFFLINE_DISABLED_STORAGE_KEY)).toBe(null);
    expect(isOfflineCacheDisabled(storage)).toBe(false);
  });

  it('empties entries before deleting caches, clears engine IndexedDBs, notifies SW, unregisters SWs, and disables auto-registration', async () => {
    const packs = buildOfflinePacks('/');
    const pdfAssets = packs.find((p) => p.id === 'pdf').assets;
    const opencvAssets = packs.find((p) => p.id === 'opencv').assets;

    const cacheApi = createMockCacheStorage({
      'workbox-precache-v2-local': ['https://wasmdoc.local/index.html', ...pdfAssets],
      [ENGINE_CACHE_NAME]: opencvAssets.map((a) => `https://wasmdoc.local${a}`),
      'runtime-other-cache': ['https://wasmdoc.local/manifest.webmanifest'],
    });
    const idb = createMockIndexedDB([
      'keyval-store',
      'workbox-expiration',
      'wasm_doc_privacy_db',
    ]);
    const prefStorage = createMemoryStorage();

    const postMessageMock = vi.fn((msg, ports) => {
      if (ports && ports[0]) {
        ports[0].postMessage({ ok: true });
      }
    });
    const unregisterMock = vi.fn(async () => true);
    const nav = {
      ...createMockNavigator({ hasController: true }),
      serviceWorker: {
        controller: { state: 'activated', postMessage: postMessageMock },
        getRegistrations: vi.fn(async () => [{ unregister: unregisterMock }]),
      },
    };

    const result = await clearAllOfflineCaches({
      baseUrl: '/',
      cacheApi,
      nav,
      idb,
      prefStorage,
      settleMs: 0,
    });

    expect(postMessageMock).toHaveBeenCalledWith(
      { type: 'PURGE_ALL_CACHES' },
      expect.any(Array)
    );
    expect(result.deletedCachesCount).toBe(3);
    expect(result.deletedEntriesCount).toBe(6); // 4 precache + 1 opencv + 1 runtime
    expect(result.deletedIdbCount).toBeGreaterThanOrEqual(2);
    expect(result.unregisteredSwCount).toBe(1);
    expect(unregisterMock).toHaveBeenCalledTimes(1);
    expect(await cacheApi.keys()).toEqual([]);

    // Entry deletion must happen BEFORE caches.delete(name) so Chromium/WebKit reclaim disk blobs immediately
    const entryDelIdx = cacheApi._callLog.findIndex((c) =>
      c.startsWith(`cache.delete:${ENGINE_CACHE_NAME}:`)
    );
    const cacheDelIdx = cacheApi._callLog.indexOf(`caches.delete:${ENGINE_CACHE_NAME}`);
    expect(entryDelIdx).toBeGreaterThanOrEqual(0);
    expect(cacheDelIdx).toBeGreaterThan(entryDelIdx);

    // Engine/Workbox IDBs deleted while preserving user history DB
    expect(idb._deleted).toContain('keyval-store');
    expect(idb._deleted).toContain('workbox-expiration');
    expect(idb._remaining.has('wasm_doc_privacy_db')).toBe(true);

    // Offline cache opt-out persisted
    expect(isOfflineCacheDisabled(prefStorage)).toBe(true);

    expect(result.state.hasShellCached).toBe(false);
    expect(result.state.shellReady).toBe(false);
    expect(result.state.engineCachedCount).toBe(0);
    expect(result.state.actualCacheBytes).toBe(0);
    expect(result.state.cacheEntryCount).toBe(0);
    expect(result.state.packs.every((p) => p.cachedCount === 0 && !p.ready)).toBe(true);
  });
});
