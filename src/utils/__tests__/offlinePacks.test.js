import { describe, expect, it, vi } from 'vitest';
import {
  ENGINE_CACHE_NAME,
  buildOfflinePacks,
  cacheOfflinePacks,
  clearAllOfflineCaches,
  clearOfflinePack,
  estimateStorageQuota,
  inspectOfflinePacks,
  requestPersistentStorage,
} from '../offlinePacks';

function createMockCacheStorage(initialCaches = {}) {
  const stores = new Map();
  for (const [name, entries] of Object.entries(initialCaches)) {
    const map = new Map();
    for (const url of entries) {
      map.set(url, new Response('cached', { status: 200 }));
    }
    stores.set(name, map);
  }

  return {
    _stores: stores,
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name) {
      return stores.delete(name);
    },
    async open(name) {
      if (!stores.has(name)) {
        stores.set(name, new Map());
      }
      const map = stores.get(name);
      return {
        async keys() {
          return Array.from(map.keys()).map((url) => ({ url }));
        },
        async put(req, res) {
          const url = typeof req === 'string' ? req : req.url;
          map.set(url, res);
        },
        async delete(req) {
          const url = typeof req === 'string' ? req : req.url;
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
  it('builds 4 modular packs with normalized base URLs and removable flags', () => {
    const rootPacks = buildOfflinePacks('/');
    expect(rootPacks.map((p) => p.id)).toEqual(['pdf', 'opencv', 'ocr', 'ffmpeg']);
    expect(rootPacks.find((p) => p.id === 'pdf').removable).toBe(false);
    expect(rootPacks.find((p) => p.id === 'opencv').removable).toBe(true);
    expect(rootPacks.find((p) => p.id === 'ocr').assets).toContain(
      '/tesseract/lang-data/tur.traineddata.gz'
    );
    expect(rootPacks.find((p) => p.id === 'ffmpeg').category).toBe('media');

    const subPathPacks = buildOfflinePacks('/wasmdoc');
    expect(subPathPacks.find((p) => p.id === 'opencv').assets).toEqual([
      '/wasmdoc/opencv/opencv.js',
    ]);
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
    const fetchFn = vi.fn(async (assetPath) => {
      fetchedPaths.push(assetPath);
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

  it('clears all caches including frontend precache and unregisters service workers', async () => {
    const packs = buildOfflinePacks('/');
    const pdfAssets = packs.find((p) => p.id === 'pdf').assets;
    const opencvAssets = packs.find((p) => p.id === 'opencv').assets;

    const cacheApi = createMockCacheStorage({
      'workbox-precache-v2-local': ['https://wasmdoc.local/index.html', ...pdfAssets],
      [ENGINE_CACHE_NAME]: opencvAssets.map((a) => `https://wasmdoc.local${a}`),
      'runtime-other-cache': ['https://wasmdoc.local/manifest.webmanifest'],
    });

    const unregisterMock = vi.fn(async () => true);
    const nav = {
      ...createMockNavigator({ hasController: true }),
      serviceWorker: {
        controller: { state: 'activated' },
        getRegistrations: vi.fn(async () => [{ unregister: unregisterMock }]),
      },
    };

    const result = await clearAllOfflineCaches({ baseUrl: '/', cacheApi, nav });

    expect(result.deletedCachesCount).toBe(3);
    expect(result.unregisteredSwCount).toBe(1);
    expect(unregisterMock).toHaveBeenCalledTimes(1);
    expect(await cacheApi.keys()).toEqual([]);
    expect(result.state.hasShellCached).toBe(false);
    expect(result.state.shellReady).toBe(false);
    expect(result.state.engineCachedCount).toBe(0);
    expect(result.state.packs.every((p) => p.cachedCount === 0 && !p.ready)).toBe(true);
  });
});
