import { useState, useEffect, useCallback, useRef } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import './OfflineManager.css';

const COI_RELOAD_KEY = 'wasm_coi_reloaded';
const ENGINE_CACHE_NAME = 'wasm-engines-v1';
const BASE_URL = import.meta.env.BASE_URL;

const SHELL_INDEX_PATH = `${BASE_URL}index.html`;

const FFMPEG_MT_ASSETS = [
  `${BASE_URL}ffmpeg/ffmpeg-core.js`,
  `${BASE_URL}ffmpeg/ffmpeg-core.worker.js`,
  `${BASE_URL}ffmpeg/ffmpeg-core.wasm`,
];

const FFMPEG_ST_ASSETS = [
  `${BASE_URL}ffmpeg/st/ffmpeg-core.js`,
  `${BASE_URL}ffmpeg/st/ffmpeg-core.wasm`,
];

const FFMPEG_ENGINE_ASSETS = [...FFMPEG_MT_ASSETS, ...FFMPEG_ST_ASSETS];

const PDF_ENGINE_ASSETS = [
  `${BASE_URL}pdfjs/pdf.min.js`,
  `${BASE_URL}pdfjs/pdf.worker.min.js`,
  `${BASE_URL}pdfjs/jszip.min.js`,
];

const OPENCV_ENGINE_ASSETS = [`${BASE_URL}opencv/opencv.js`];

const ALL_ENGINE_ASSETS = [
  ...FFMPEG_ENGINE_ASSETS,
  ...PDF_ENGINE_ASSETS,
  ...OPENCV_ENGINE_ASSETS,
];

async function collectCachePathnames(cacheName) {
  const paths = new Set();
  const cache = await caches.open(cacheName);
  const requests = await cache.keys();
  for (const req of requests) {
    try {
      paths.add(new URL(req.url).pathname);
    } catch {
      // geçersiz URL'yi yoksay
    }
  }
  return paths;
}

async function inspectOfflineReadiness() {
  const emptyState = {
    shellReady: false,
    hasShellCached: false,
    hasController: false,
    ffmpegReady: false,
    allEnginesReady: false,
    ffmpegCachedCount: 0,
    ffmpegTotalCount: FFMPEG_ENGINE_ASSETS.length,
    engineCachedCount: 0,
    engineTotalCount: ALL_ENGINE_ASSETS.length,
    missingEngineAssets: [...ALL_ENGINE_ASSETS],
  };

  if (typeof caches === 'undefined') {
    return emptyState;
  }

  const cacheNames = await caches.keys();
  const precacheNames = cacheNames.filter((name) => name.includes('workbox-precache'));

  const precachePaths = new Set();
  for (const name of precacheNames) {
    const paths = await collectCachePathnames(name);
    for (const p of paths) {
      precachePaths.add(p);
    }
  }

  const engineCachePaths = cacheNames.includes(ENGINE_CACHE_NAME)
    ? await collectCachePathnames(ENGINE_CACHE_NAME)
    : new Set();

  const combinedPaths = new Set([...precachePaths, ...engineCachePaths]);

  const hasShellCached =
    precachePaths.has(SHELL_INDEX_PATH) ||
    Array.from(precachePaths).some((path) => path.endsWith('/index.html'));

  const hasController =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    Boolean(navigator.serviceWorker.controller);

  const missingFfmpegAssets = FFMPEG_ENGINE_ASSETS.filter(
    (asset) => !engineCachePaths.has(asset) && !precachePaths.has(asset)
  );
  const missingPdfAssets = PDF_ENGINE_ASSETS.filter((asset) => !combinedPaths.has(asset));
  const missingOpencvAssets = OPENCV_ENGINE_ASSETS.filter((asset) => !combinedPaths.has(asset));
  const missingEngineAssets = [
    ...missingFfmpegAssets,
    ...missingPdfAssets,
    ...missingOpencvAssets,
  ];

  const ffmpegCachedCount = FFMPEG_ENGINE_ASSETS.length - missingFfmpegAssets.length;
  const engineCachedCount = ALL_ENGINE_ASSETS.length - missingEngineAssets.length;

  return {
    shellReady: hasShellCached && hasController,
    hasShellCached,
    hasController,
    ffmpegReady: missingFfmpegAssets.length === 0,
    allEnginesReady: missingEngineAssets.length === 0,
    ffmpegCachedCount,
    ffmpegTotalCount: FFMPEG_ENGINE_ASSETS.length,
    engineCachedCount,
    engineTotalCount: ALL_ENGINE_ASSETS.length,
    missingEngineAssets,
  };
}

async function fetchAndCacheAsset(cache, assetPath, signal, onFileProgress) {
  const response = await fetch(assetPath, { signal });
  if (!response.ok) {
    throw new Error(`${assetPath} indirilemedi (HTTP ${response.status}).`);
  }

  const contentLengthHeader = response.headers.get('Content-Length');
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;

  if (!response.body || !Number.isFinite(contentLength) || contentLength <= 0) {
    await cache.put(assetPath, response.clone());
    onFileProgress(1);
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
      onFileProgress(Math.min(1, received / contentLength));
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
  onFileProgress(1);
}

function OfflineManager({ onStatusChange }) {
  const {
    offlineReady: [swOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  const [swSupported] = useState(
    () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator
  );
  const [cacheState, setCacheState] = useState({
    verifying: true,
    shellReady: false,
    hasShellCached: false,
    hasController: false,
    ffmpegReady: false,
    allEnginesReady: false,
    ffmpegCachedCount: 0,
    ffmpegTotalCount: FFMPEG_ENGINE_ASSETS.length,
    engineCachedCount: 0,
    engineTotalCount: ALL_ENGINE_ASSETS.length,
    missingEngineAssets: [...ALL_ENGINE_ASSETS],
  });

  const [downloadingEngines, setDownloadingEngines] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState({
    current: 0,
    total: 0,
    percent: 0,
  });
  const [downloadError, setDownloadError] = useState('');

  const abortControllerRef = useRef(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // GitHub Pages gibi COOP/COEP başlığı göndermeyen ortamlarda, Service Worker ilk kez
  // kontrolü devraldığında sayfayı yalnızca 1 kez yenileyerek Cross-Origin Isolation'ı etkinleştir.
  useEffect(() => {
    if (!import.meta.env.PROD || !swSupported || window.crossOriginIsolated) {
      return;
    }

    const triggerOneTimeReload = () => {
      try {
        if (window.sessionStorage.getItem(COI_RELOAD_KEY)) return;
        window.sessionStorage.setItem(COI_RELOAD_KEY, '1');
      } catch {
        return;
      }
      window.location.reload();
    };

    if (navigator.serviceWorker.controller) {
      triggerOneTimeReload();
      return;
    }

    navigator.serviceWorker.addEventListener('controllerchange', triggerOneTimeReload);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', triggerOneTimeReload);
    };
  }, [swSupported]);

  // Uygulama çekirdeği ve çevrimdışı motorların gerçek Cache Storage durumunu takip et.
  useEffect(() => {
    if (!swSupported || import.meta.env.DEV) {
      return;
    }

    let cancelled = false;
    let intervalId = null;

    const check = async () => {
      if (cancelled) return;
      try {
        const result = await inspectOfflineReadiness();
        if (cancelled) return;
        setCacheState({ verifying: false, ...result });
        if (result.shellReady && intervalId) {
          clearInterval(intervalId);
          intervalId = null;
        }
      } catch (err) {
        console.warn('Önbellek kontrolünde hata:', err);
        if (!cancelled) {
          setCacheState((prev) => ({ ...prev, verifying: false }));
        }
      }
    };

    check();
    navigator.serviceWorker.addEventListener('controllerchange', check);
    window.addEventListener('focus', check);
    intervalId = setInterval(check, 800);

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
      navigator.serviceWorker.removeEventListener('controllerchange', check);
      window.removeEventListener('focus', check);
    };
  }, [swSupported, swOfflineReady]);

  const handleCacheEngines = useCallback(async () => {
    if (downloadingEngines || typeof caches === 'undefined') return;

    setDownloadError('');
    setDownloadingEngines(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const current = await inspectOfflineReadiness();
      const assetsToCache = current.missingEngineAssets;

      if (assetsToCache.length === 0) {
        setCacheState({ verifying: false, ...current });
        return;
      }

      const cache = await caches.open(ENGINE_CACHE_NAME);
      const total = assetsToCache.length;
      setDownloadProgress({ current: 0, total, percent: 0 });

      for (let index = 0; index < total; index += 1) {
        if (controller.signal.aborted) return;
        const assetPath = assetsToCache[index];

        await fetchAndCacheAsset(cache, assetPath, controller.signal, (fileRatio) => {
          if (controller.signal.aborted) return;
          const overallPercent = Math.min(
            100,
            Math.round(((index + fileRatio) / total) * 100)
          );
          setDownloadProgress({
            current: Math.min(total, index + 1),
            total,
            percent: overallPercent,
          });
        });
      }

      if (controller.signal.aborted) return;
      const updated = await inspectOfflineReadiness();
      if (!controller.signal.aborted) {
        setCacheState({ verifying: false, ...updated });
      }
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      console.warn('Çevrimdışı motor önbellekleme hatası:', err);
      setDownloadError(
        'Motor dosyaları önbelleğe alınamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
      );
      try {
        const refreshed = await inspectOfflineReadiness();
        if (!controller.signal.aborted) {
          setCacheState({ verifying: false, ...refreshed });
        }
      } catch {
        // yoksay
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (!controller.signal.aborted) {
        setDownloadingEngines(false);
      }
    }
  }, [downloadingEngines]);

  useEffect(() => {
    if (typeof onStatusChange !== 'function') return;
    const isolated = typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);
    onStatusChange({
      ready: Boolean(!cacheState.verifying && cacheState.shellReady && cacheState.allEnginesReady),
      isIsolated: isolated,
      engineCachedCount: cacheState.engineCachedCount,
      engineTotalCount: cacheState.engineTotalCount,
    });
  }, [
    onStatusChange,
    cacheState.verifying,
    cacheState.shellReady,
    cacheState.allEnginesReady,
    cacheState.engineCachedCount,
    cacheState.engineTotalCount,
  ]);

  if (import.meta.env.DEV && !needRefresh) {
    return null;
  }

  if (cacheState.verifying || !swSupported) {
    return null;
  }

  if (needRefresh) {
    return (
      <div className="pwa-status-card pwa-update-card" role="status">
        <span className="pwa-status-text">
          ✨ Yeni bir sürüm hazır. Güncellemek için yenileyin.
        </span>
        <div className="pwa-update-actions">
          <button
            type="button"
            className="pwa-btn pwa-btn-primary"
            onClick={() => updateServiceWorker(true)}
          >
            Güncelle
          </button>
          <button
            type="button"
            className="pwa-btn pwa-btn-ghost"
            onClick={() => setNeedRefresh(false)}
          >
            Sonra
          </button>
        </div>
      </div>
    );
  }

  const isIsolated = typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);

  if (cacheState.shellReady && cacheState.allEnginesReady && isIsolated) {
    // Çevrimdışı hazır durumu artık Navbar'da gece modu butonunun solunda gösterilir;
    // güncelleme (needRefresh) geldiğinde yukarıdaki güncelleme kutusu yine navbar altında görünür.
    return null;
  }

  if (cacheState.shellReady && cacheState.allEnginesReady && !isIsolated) {
    return (
      <div className="pwa-status-card pwa-update-card" role="status">
        <span className="pwa-status-text">
          ⚙️ Çoklu çekirdek (Cross-Origin Isolation) modunu etkinleştirmek için sayfayı bir kez
          yenileyin.
        </span>
        <div className="pwa-update-actions">
          <button
            type="button"
            className="pwa-btn pwa-btn-primary"
            onClick={() => window.location.reload()}
          >
            Sayfayı Yenile
          </button>
        </div>
      </div>
    );
  }

  if (cacheState.shellReady && downloadingEngines) {
    return (
      <div className="pwa-status-card pwa-installing-card" role="status" aria-live="polite">
        <div className="pwa-installing-header">
          <span className="pwa-status-text">
            ⚙️ Çevrimdışı motorlar önbelleğe alınıyor... ({downloadProgress.current}/
            {downloadProgress.total}) %{downloadProgress.percent}
          </span>
        </div>
        <div className="pwa-progress-bar-bg" aria-hidden="true">
          {downloadProgress.percent > 0 ? (
            <div
              className="pwa-progress-bar-fill"
              style={{ width: `${downloadProgress.percent}%` }}
            />
          ) : (
            <div className="pwa-indeterminate-fill" />
          )}
        </div>
      </div>
    );
  }

  if (cacheState.shellReady && !cacheState.allEnginesReady) {
    return (
      <div className="pwa-status-card pwa-engines-card" role="status">
        <div className="pwa-card-row">
          <span className="pwa-status-text">
            ✅ Uygulama çekirdeği çevrimdışı hazır ({cacheState.engineCachedCount}/
            {cacheState.engineTotalCount} motor önbellekte). Tam uçak modu için FFmpeg ve OpenCV
            motorlarını isteğe bağlı indirebilirsiniz.
          </span>
          <div className="pwa-update-actions">
            <button
              type="button"
              className="pwa-btn pwa-btn-primary"
              onClick={handleCacheEngines}
            >
              Çevrimdışı Motorları Önbelleğe Al
            </button>
            {!isIsolated && (
              <button
                type="button"
                className="pwa-btn pwa-btn-ghost"
                onClick={() => window.location.reload()}
              >
                Sayfayı Yenile
              </button>
            )}
          </div>
        </div>
        {downloadError && (
          <span className="pwa-status-error" role="alert">
            ⚠️ {downloadError}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="pwa-status-card pwa-installing-card" role="status">
      <div className="pwa-installing-header">
        <span className="pwa-status-text">
          {cacheState.hasShellCached && !cacheState.hasController
            ? '⚙️ Uygulama çekirdeği indirildi, çevrimdışı servis etkinleştiriliyor...'
            : '⚙️ Uygulama çekirdeği çevrimdışı kullanım için hazırlanıyor...'}
        </span>
      </div>
      <div className="pwa-progress-bar-bg" aria-hidden="true">
        <div className="pwa-indeterminate-fill" />
      </div>
    </div>
  );
}

export default OfflineManager;
