import { useState, useEffect, useCallback, useRef } from 'react';
import { registerSW } from 'virtual:pwa-register';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileText,
  Globe,
  HardDrive,
  Lock,
  Package,
  Plane,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { formatBytes } from '../utils/formats';
import {
  PURGE_COMPLETED_SESSION_KEY,
  buildOfflinePacks,
  cacheOfflinePacks,
  clearAllOfflineCaches,
  clearOfflinePack,
  inspectOfflinePacks,
  isOfflineCacheDisabled,
  requestPersistentStorage,
  setOfflineCacheDisabled,
} from '../utils/offlinePacks';
import { captureMemorySnapshot } from '../utils/telemetry';
import { cancelFFmpeg } from '../engines/ffmpegEngine';
import { cancelScan } from '../engines/scanEngine';
import { cancelOcr } from '../engines/ocrEngine';
import { releaseTurkishNerWorker } from '../engines/turkishNerEngine';
import './OfflineManager.css';

const COI_RELOAD_KEY = 'wasm_coi_reloaded';
const BASE_URL = import.meta.env.BASE_URL;

function createInitialCacheState() {
  const packs = buildOfflinePacks(BASE_URL).map((pack) => ({
    ...pack,
    cachedCount: 0,
    totalCount: pack.assets.length,
    ready: false,
    removableFromEngineCache: false,
    missingAssets: [...pack.assets],
    cachedAssets: [],
  }));
  const totalCount = packs.reduce((sum, p) => sum + p.totalCount, 0);
  return {
    verifying: true,
    shellReady: false,
    hasShellCached: false,
    hasController: false,
    documentSuiteReady: false,
    allEnginesReady: false,
    engineCachedCount: 0,
    engineTotalCount: totalCount,
    missingEngineAssets: packs.flatMap((p) => p.assets),
    actualCacheBytes: 0,
    cacheEntryCount: 0,
    packs,
    storage: {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      usagePercent: 0,
      persisted: false,
    },
  };
}

function OfflineManager({ onStatusChange, panelOpen = false, onTogglePanel }) {
  const [swSupported] = useState(
    () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator
  );
  const [offlineDisabled, setOfflineDisabled] = useState(() => isOfflineCacheDisabled());
  const [justPurged] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      if (window.sessionStorage.getItem(PURGE_COMPLETED_SESSION_KEY) === '1') {
        window.sessionStorage.removeItem(PURGE_COMPLETED_SESSION_KEY);
        return true;
      }
    } catch {
      // yoksay
    }
    return false;
  });
  const [swOfflineReady, setSwOfflineReady] = useState(false);
  const [needRefresh, setNeedRefresh] = useState(false);
  const [isOnline, setIsOnline] = useState(
    () => (typeof navigator !== 'undefined' ? navigator.onLine !== false : true)
  );
  const [cacheState, setCacheState] = useState(createInitialCacheState);

  const [activePackOp, setActivePackOp] = useState(''); // '' | packId | 'document_suite' | 'all'
  const [downloadProgress, setDownloadProgress] = useState({
    current: 0,
    total: 0,
    percent: 0,
  });
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState(() =>
    justPurged
      ? 'Web sitesi ön yüzü, Service Worker ve tüm yerel motor verileri silindi. Çevrimdışı önbellekleme kapalı.'
      : ''
  );
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);
  const [purgingAll, setPurgingAll] = useState(false);
  const [memorySnap, setMemorySnap] = useState(() => captureMemorySnapshot());

  const abortControllerRef = useRef(null);
  const swRegisteredRef = useRef(false);
  const updateSwFnRef = useRef(null);
  const activePackOpRef = useRef('');
  const pendingCoiReloadRef = useRef(false);

  const ensureSwRegistered = useCallback(() => {
    if (!import.meta.env.PROD || !swSupported || swRegisteredRef.current) {
      return;
    }
    swRegisteredRef.current = true;
    try {
      updateSwFnRef.current = registerSW({
        immediate: true,
        onOfflineReady() {
          setSwOfflineReady(true);
        },
        onNeedRefresh() {
          setNeedRefresh(true);
        },
        onRegisterError(err) {
          console.warn('Service Worker kaydı başarısız oldu:', err);
          swRegisteredRef.current = false;
        },
      });
    } catch (err) {
      console.warn('Service Worker başlatılamadı:', err);
      swRegisteredRef.current = false;
    }
  }, [swSupported]);

  const updateServiceWorker = useCallback((reloadPage = true) => {
    if (typeof updateSwFnRef.current === 'function') {
      return updateSwFnRef.current(reloadPage);
    }
    if (reloadPage && typeof window !== 'undefined') {
      window.location.reload();
    }
    return undefined;
  }, []);

  // Kullanıcı tüm önbelleği silmediyse Service Worker'ı normal şekilde kaydet;
  // sildiyse sayfa yenilendiğinde yeniden önbellekleme yapma.
  useEffect(() => {
    if (!swSupported) return;
    if (offlineDisabled) {
      if (typeof navigator.serviceWorker.getRegistrations === 'function') {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister().catch(() => false))))
          .catch(() => {});
      }
      return;
    }
    ensureSwRegistered();
  }, [swSupported, offlineDisabled, ensureSwRegistered]);

  useEffect(() => {
    if (justPurged && typeof onTogglePanel === 'function') {
      onTogglePanel(true);
    }
  }, [justPurged, onTogglePanel]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Gerçek zamanlı çevrimiçi / uçak modu takibi
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // GitHub Pages gibi COOP/COEP başlığı göndermeyen ortamlarda, Service Worker ilk kez
  // kontrolü devraldığında sayfayı yalnızca 1 kez yenileyerek Cross-Origin Isolation'ı etkinleştir.
  useEffect(() => {
    if (!import.meta.env.PROD || !swSupported || offlineDisabled || window.crossOriginIsolated) {
      return;
    }

    const triggerOneTimeReload = () => {
      // Aktif motor indirmesi sürerken sayfayı yenilemek cache.put akışlarını yarıda kesip
      // Safari/WebKit'te yetim blob birikmesine yol açabileceği için indirme bitimine ertele.
      if (activePackOpRef.current) {
        pendingCoiReloadRef.current = true;
        return;
      }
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
  }, [swSupported, offlineDisabled]);

  const refreshState = useCallback(async () => {
    try {
      const result = await inspectOfflinePacks({ baseUrl: BASE_URL });
      setCacheState({ verifying: false, ...result });
      setMemorySnap(captureMemorySnapshot());
      return result;
    } catch (err) {
      console.warn('Önbellek kontrolünde hata:', err);
      setCacheState((prev) => ({ ...prev, verifying: false }));
      return null;
    }
  }, []);

  // Uygulama çekirdeği ve modüler motorların gerçek Cache Storage durumunu takip et.
  useEffect(() => {
    if (!swSupported && typeof caches === 'undefined') {
      return;
    }

    let cancelled = false;
    let intervalId = null;

    const check = async () => {
      if (cancelled) return;
      try {
        const result = await inspectOfflinePacks({ baseUrl: BASE_URL });
        if (cancelled) return;
        setCacheState({ verifying: false, ...result });
        setMemorySnap(captureMemorySnapshot());
        if ((result.shellReady || offlineDisabled || import.meta.env.DEV) && intervalId) {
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
    if (swSupported) {
      navigator.serviceWorker.addEventListener('controllerchange', check);
    }
    window.addEventListener('focus', check);
    if (!import.meta.env.DEV && !offlineDisabled) {
      intervalId = setInterval(check, 800);
    }

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
      if (swSupported) {
        navigator.serviceWorker.removeEventListener('controllerchange', check);
      }
      window.removeEventListener('focus', check);
    };
  }, [swSupported, swOfflineReady, offlineDisabled]);

  const handleDownloadPack = useCallback(
    async (targetId) => {
      if (activePackOp || typeof caches === 'undefined') return;

      setActionError('');
      setActionNotice('');
      activePackOpRef.current = targetId;
      pendingCoiReloadRef.current = false;
      setActivePackOp(targetId);
      setDownloadProgress({ current: 0, total: 0, percent: 0 });

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        if (offlineDisabled) {
          setOfflineCacheDisabled(false);
          setOfflineDisabled(false);
          ensureSwRegistered();
          if (swSupported && navigator.serviceWorker?.ready) {
            try {
              await Promise.race([
                navigator.serviceWorker.ready,
                new Promise((resolve) => setTimeout(resolve, 2500)),
              ]);
            } catch {
              // yoksay
            }
          }
        }

        const updated = await cacheOfflinePacks(targetId, {
          baseUrl: BASE_URL,
          signal: controller.signal,
          onProgress: (info) => {
            if (!controller.signal.aborted) {
              setDownloadProgress({
                current: info.current,
                total: info.total,
                percent: info.percent,
              });
            }
          },
        });
        if (!controller.signal.aborted) {
          setCacheState({ verifying: false, ...updated });
          setMemorySnap(captureMemorySnapshot());
          setActionNotice('Seçili çevrimdışı motor paketi önbelleğe alındı.');
        }
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          setActionNotice('Önbelleğe alma işlemi iptal edildi.');
          return;
        }
        console.warn('Çevrimdışı motor önbellekleme hatası:', err);
        setActionError(
          'Motor dosyaları önbelleğe alınamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
        );
        await refreshState();
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        activePackOpRef.current = '';
        setActivePackOp('');
        if (
          pendingCoiReloadRef.current &&
          import.meta.env.PROD &&
          typeof window !== 'undefined' &&
          !window.crossOriginIsolated
        ) {
          pendingCoiReloadRef.current = false;
          try {
            if (!window.sessionStorage.getItem(COI_RELOAD_KEY)) {
              window.sessionStorage.setItem(COI_RELOAD_KEY, '1');
              window.location.reload();
            }
          } catch {
            // yoksay
          }
        }
      }
    },
    [activePackOp, offlineDisabled, swSupported, ensureSwRegistered, refreshState]
  );

  const handleReenableOffline = useCallback(() => {
    if (!isOnline) return;
    setActionError('');
    setOfflineCacheDisabled(false);
    setOfflineDisabled(false);
    ensureSwRegistered();
    setActionNotice(
      'Çevrimdışı önbellekleme yeniden etkinleştirildi; uygulama çekirdeği hazırlanıyor.'
    );
  }, [isOnline, ensureSwRegistered]);

  const handleCancelDownload = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleClearPack = useCallback(
    async (targetId) => {
      if (activePackOp || typeof caches === 'undefined') return;
      setActionError('');
      setActionNotice('');
      try {
        const updated = await clearOfflinePack(targetId, { baseUrl: BASE_URL });
        setCacheState({ verifying: false, ...updated });
        setMemorySnap(captureMemorySnapshot());
        setActionNotice('Seçili motor önbellekten kaldırıldı.');
      } catch (err) {
        setActionError(err?.message || 'Önbellek temizlenemedi.');
      }
    },
    [activePackOp]
  );

  const handleRequestPersist = useCallback(async () => {
    setActionError('');
    setActionNotice('');
    const res = await requestPersistentStorage();
    await refreshState();
    if (!res.supported) {
      setActionNotice('Bu tarayıcı kalıcı depolama isteğini desteklemiyor.');
    } else if (res.granted) {
      setActionNotice('Kalıcı depolama etkinleştirildi; tarayıcı motor önbelleğini korumaya alacak.');
    } else {
      setActionNotice('Tarayıcı kalıcı depolama iznini henüz onaylamadı (PWA kurulumu sonrası otomatik onaylanır).');
    }
  }, [refreshState]);

  const handleReleaseWorkers = useCallback(async () => {
    setActionError('');
    cancelFFmpeg();
    cancelScan();
    await cancelOcr();
    releaseTurkishNerWorker();
    setMemorySnap(captureMemorySnapshot());
    setActionNotice('Aktif Wasm worker bellekleri (FFmpeg, OpenCV, OCR, Türkçe NER) serbest bırakıldı.');
  }, []);

  const handleConfirmPurgeAll = useCallback(async () => {
    if (activePackOp || purgingAll) return;
    setPurgingAll(true);
    setActionError('');
    setActionNotice('');
    try {
      cancelFFmpeg();
      cancelScan();
      await cancelOcr();
      releaseTurkishNerWorker();

      try {
        window.sessionStorage.removeItem(COI_RELOAD_KEY);
      } catch {
        // yoksay
      }

      const { state } = await clearAllOfflineCaches({ baseUrl: BASE_URL });
      swRegisteredRef.current = false;
      updateSwFnRef.current = null;
      setSwOfflineReady(false);
      setNeedRefresh(false);
      setOfflineDisabled(true);
      setCacheState({ verifying: false, ...state });
      setMemorySnap(captureMemorySnapshot());
      setConfirmPurgeOpen(false);

      // Çevrimiçiysek sayfayı temiz bir şekilde yenileyerek eski Service Worker kontrolcüsünü,
      // bellek içi JS/Wasm kabuğunu ve Safari/Chromium önbellek tutamaçlarını anında bırak.
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        try {
          window.sessionStorage.setItem(PURGE_COMPLETED_SESSION_KEY, '1');
        } catch {
          // yoksay
        }
        window.location.reload();
        return;
      }

      setActionNotice(
        'Tüm önbellek, Service Worker ve yerel motor verileri silindi. Sekme kapatıldığında veya yenilendiğinde çevrimdışı erişim tamamen duracaktır.'
      );
    } catch (err) {
      setActionError(err?.message || 'Tüm önbellek silinirken bir hata oluştu.');
    } finally {
      setPurgingAll(false);
    }
  }, [activePackOp, purgingAll]);

  useEffect(() => {
    if (!panelOpen || typeof onTogglePanel !== 'function') return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (confirmPurgeOpen) {
          if (!purgingAll) setConfirmPurgeOpen(false);
          return;
        }
        onTogglePanel(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [panelOpen, onTogglePanel, confirmPurgeOpen, purgingAll]);

  useEffect(() => {
    if (typeof onStatusChange !== 'function') return;
    const isolated = typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);
    onStatusChange({
      ready: Boolean(!cacheState.verifying && cacheState.shellReady && cacheState.allEnginesReady),
      documentSuiteReady: Boolean(
        !cacheState.verifying && cacheState.shellReady && cacheState.documentSuiteReady
      ),
      shellReady: Boolean(cacheState.shellReady),
      isIsolated: isolated,
      isOnline,
      engineCachedCount: cacheState.engineCachedCount,
      engineTotalCount: cacheState.engineTotalCount,
      verifying: cacheState.verifying,
    });
  }, [
    onStatusChange,
    cacheState.verifying,
    cacheState.shellReady,
    cacheState.documentSuiteReady,
    cacheState.allEnginesReady,
    cacheState.engineCachedCount,
    cacheState.engineTotalCount,
    isOnline,
  ]);

  const isIsolated = typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);
  const sharedArraySupported = typeof SharedArrayBuffer !== 'undefined';

  const renderPackManagerDrawer = () => (
    <div
      className="pwa-drawer-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && typeof onTogglePanel === 'function') {
          onTogglePanel(false);
        }
      }}
    >
      <section
        className="pwa-status-card pwa-pack-drawer pwa-pack-drawer-popover"
        role="dialog"
        aria-modal="false"
        aria-label="Modüler çevrimdışı motor ve depolama yöneticisi"
      >
        <div className="pwa-drawer-header">
          <div>
            <strong className="pwa-drawer-title inline-icon-text">
              <Package size={17} strokeWidth={2} className="ui-icon" aria-hidden="true" />
              <span>Çevrimdışı Motor Paketleri &amp; Depolama Yönetimi</span>
            </strong>
            <p className="pwa-drawer-subtitle">
              Yalnızca ihtiyacınız olan WebAssembly motorlarını önbelleğe alarak cihaz depolamasını
              koruyun.
            </p>
          </div>
          {typeof onTogglePanel === 'function' && (
            <button
              type="button"
              className="pwa-btn pwa-btn-ghost inline-icon-text"
              onClick={() => onTogglePanel(false)}
            >
              <span>Kapat</span>
              <X size={14} strokeWidth={2.2} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Ağ, İzolasyon ve Bellek Durum Çipleri */}
        <div className="pwa-env-chips">
          <span className={`pwa-env-chip ${isOnline ? 'chip-ok' : 'chip-offline'}`}>
            {isOnline ? (
              <>
                <Globe size={13} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Çevrimiçi
              </>
            ) : (
              <>
                <Plane size={13} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Çevrimdışı
                (Uçak Modu)
              </>
            )}
          </span>
          <span className={`pwa-env-chip ${isIsolated ? 'chip-ok' : 'chip-warn'}`}>
            {isIsolated ? (
              <>
                <Lock size={13} strokeWidth={2} className="ui-icon" aria-hidden="true" /> COOP/COEP
                Aktif (MT Hazır)
              </>
            ) : (
              <>
                <Settings size={13} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Standart
                Mod (ST)
              </>
            )}
          </span>
          <span className={`pwa-env-chip ${sharedArraySupported ? 'chip-ok' : 'chip-muted'}`}>
            {sharedArraySupported ? (
              <>
                <Zap size={13} strokeWidth={2} className="ui-icon" aria-hidden="true" />{' '}
                SharedArrayBuffer
              </>
            ) : (
              'Tek Çekirdek'
            )}
          </span>
          {offlineDisabled && (
            <span className="pwa-env-chip chip-warn">
              <AlertTriangle size={13} strokeWidth={2} className="ui-icon" aria-hidden="true" />{' '}
              Önbellek Kapalı
            </span>
          )}
          {memorySnap && (
            <span className="pwa-env-chip chip-muted">
              <Cpu size={13} strokeWidth={2} className="ui-icon" aria-hidden="true" /> JS Heap:{' '}
              {memorySnap.usedMb} MB
              {memorySnap.limitMb ? ` / ${memorySnap.limitMb} MB` : ''}
            </span>
          )}
        </div>

        {/* Tarayıcı Depolama Kotası (StorageManager API + Gerçek Cache Storage Ölçümü) */}
        {(cacheState.storage?.supported || cacheState.actualCacheBytes > 0) && (() => {
          const actualBytes = Number(cacheState.actualCacheBytes) || 0;
          const entryCount = Number(cacheState.cacheEntryCount) || 0;
          const estimateUsage = Number(cacheState.storage?.usageBytes) || 0;
          const quotaBytes = Number(cacheState.storage?.quotaBytes) || 0;
          // Safari/WebKit, silinen CacheStorage bloklarını arka planda geç sıkıştırdığı için
          // storage.estimate().usage değeri aktif önbellekten belirgin biçimde yüksek kalabilir.
          const hasBrowserReclaimLag =
            Boolean(cacheState.storage?.supported) &&
            ((entryCount === 0 && estimateUsage > 1024 * 1024) ||
              (estimateUsage > actualBytes + 15 * 1024 * 1024 &&
                estimateUsage > actualBytes * 1.25));
          const displayBytes =
            hasBrowserReclaimLag || !cacheState.storage?.supported
              ? actualBytes
              : Math.max(actualBytes, estimateUsage);
          const displayPercent =
            quotaBytes > 0
              ? Math.min(100, Math.round((displayBytes / quotaBytes) * 1000) / 10)
              : 0;

          return (
            <div className="pwa-quota-box">
              <div className="pwa-quota-row">
                <span className="pwa-quota-label">
                  <HardDrive size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Cihaz
                  Depolama Kullanımı:{' '}
                  <strong>{formatBytes(displayBytes)}</strong>
                  {quotaBytes > 0 && (
                    <>
                      {' '}
                      / {formatBytes(quotaBytes)} (%{displayPercent})
                    </>
                  )}
                </span>
                {cacheState.storage?.supported &&
                  (cacheState.storage.persisted ? (
                    <span className="pwa-pack-status status-ready inline-icon-text">
                      <CheckCircle2 size={12} strokeWidth={2.2} aria-hidden="true" /> Kalıcı Depolama
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="pwa-btn pwa-btn-ghost pwa-btn-sm"
                      onClick={handleRequestPersist}
                    >
                      Kalıcı Depolama İste
                    </button>
                  ))}
              </div>
              <div className="pwa-progress-bar-bg" aria-hidden="true">
                <div
                  className="pwa-progress-bar-fill"
                  style={{
                    width: `${displayBytes > 0 ? Math.min(100, Math.max(1, displayPercent)) : 0}%`,
                  }}
                />
              </div>
              {hasBrowserReclaimLag && (
                <small className="pwa-quota-note">
                  Aktif önbellek: <strong>{formatBytes(actualBytes)}</strong> ({entryCount} dosya).
                  Tarayıcı depolama sayacı ({formatBytes(estimateUsage)}) Safari/WebKit&apos;in
                  silinen disk bloklarını gecikmeli sıkıştırması nedeniyle yüksek görünüyor; tarayıcı
                  tamamen kapatılıp (Cmd+Q) yeniden açıldığında disk alanı otomatik sıfırlanır.
                </small>
              )}
            </div>
          );
        })()}

        {/* Aktif indirme ilerleme çubuğu */}
        {activePackOp && (
          <div className="pwa-drawer-progress" role="status" aria-live="polite">
            <div className="pwa-card-row">
              <span className="pwa-status-text">
                <Settings size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />{' '}
                Önbelleğe alınıyor... ({downloadProgress.current}/{downloadProgress.total}) %
                {downloadProgress.percent}
              </span>
              <button
                type="button"
                className="pwa-btn pwa-btn-danger pwa-btn-sm"
                onClick={handleCancelDownload}
              >
                İptal Et
              </button>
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
        )}

        {/* Modüler Motor Listesi */}
        <ul className="pwa-pack-list">
          {cacheState.packs.map((pack) => (
            <li key={pack.id} className="pwa-pack-item">
              <div className="pwa-pack-info">
                <div className="pwa-pack-name-row">
                  <strong>{pack.name}</strong>
                  <span className="pwa-pack-size">~{formatBytes(pack.estimatedBytes)}</span>
                  <span
                    className={`pwa-pack-status ${
                      pack.ready ? 'status-ready' : pack.cachedCount > 0 ? 'status-partial' : 'status-missing'
                    }`}
                  >
                    {pack.ready
                      ? `Hazır (${pack.cachedCount}/${pack.totalCount})`
                      : `${pack.cachedCount}/${pack.totalCount}`}
                  </span>
                </div>
                <small className="pwa-pack-desc">{pack.description}</small>
              </div>

              <div className="pwa-pack-actions">
                {!pack.ready && (
                  <button
                    type="button"
                    className="pwa-btn pwa-btn-primary pwa-btn-sm"
                    onClick={() => handleDownloadPack(pack.id)}
                    disabled={Boolean(activePackOp) || !isOnline}
                  >
                    İndir
                  </button>
                )}
                {pack.removableFromEngineCache && (
                  <button
                    type="button"
                    className="pwa-btn pwa-btn-ghost pwa-btn-sm"
                    onClick={() => handleClearPack(pack.id)}
                    disabled={Boolean(activePackOp)}
                  >
                    Sil
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>

        {/* Toplu kısayol işlemleri ve Wasm RAM temizliği */}
        <div className="pwa-drawer-footer">
          {offlineDisabled && (
            <button
              type="button"
              className="pwa-btn pwa-btn-primary pwa-btn-sm inline-icon-text"
              onClick={handleReenableOffline}
              disabled={Boolean(activePackOp) || purgingAll || !isOnline}
            >
              <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
              <span>Çevrimdışı Modu Yeniden Etkinleştir</span>
            </button>
          )}
          {!cacheState.documentSuiteReady && (
            <button
              type="button"
              className="pwa-btn pwa-btn-primary pwa-btn-sm inline-icon-text"
              onClick={() => handleDownloadPack('document_suite')}
              disabled={Boolean(activePackOp) || !isOnline}
            >
              <FileText size={14} strokeWidth={2} aria-hidden="true" />
              <span>Belge Paketini İndir (~27 MB)</span>
            </button>
          )}
          {!cacheState.allEnginesReady && (
            <button
              type="button"
              className="pwa-btn pwa-btn-ghost pwa-btn-sm inline-icon-text"
              onClick={() => handleDownloadPack('all')}
              disabled={Boolean(activePackOp) || !isOnline}
            >
              <Package size={14} strokeWidth={2} aria-hidden="true" />
              <span>Tüm Motorları İndir</span>
            </button>
          )}
          <button
            type="button"
            className="pwa-btn pwa-btn-ghost pwa-btn-sm inline-icon-text"
            onClick={handleReleaseWorkers}
            disabled={Boolean(activePackOp) || purgingAll}
          >
            <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
            <span>Wasm Worker Belleğini Temizle</span>
          </button>
          <button
            type="button"
            className="pwa-btn pwa-btn-danger pwa-btn-sm inline-icon-text pwa-purge-all-btn"
            onClick={() => setConfirmPurgeOpen(true)}
            disabled={Boolean(activePackOp) || purgingAll}
          >
            <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
            <span>Tüm Önbelleği Sil</span>
          </button>
        </div>

        {actionError && (
          <span className="pwa-status-error inline-icon-text" role="alert">
            <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
            <span>{actionError}</span>
          </span>
        )}
        {actionNotice && (
          <span className="pwa-status-notice inline-icon-text" role="status">
            <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
            <span>{actionNotice}</span>
          </span>
        )}
      </section>

      {confirmPurgeOpen && (
        <div
          className="pwa-confirm-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !purgingAll) {
              setConfirmPurgeOpen(false);
            }
          }}
        >
          <div
            className="pwa-confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="pwa-purge-confirm-title"
            aria-describedby="pwa-purge-confirm-desc"
          >
            <div className="pwa-confirm-header">
              <AlertTriangle size={20} strokeWidth={2.2} className="pwa-confirm-icon" aria-hidden="true" />
              <strong id="pwa-purge-confirm-title" className="pwa-confirm-title">
                Tüm Önbelleği Silmek İstediğinize Emin Misiniz?
              </strong>
            </div>
            <p id="pwa-purge-confirm-desc" className="pwa-confirm-desc">
              Bu işlem <strong>web sitesi ön yüzü (HTML, JS, CSS)</strong>, Service Worker kaydı ve
              önbellekteki tüm WebAssembly motorları (PDF, OpenCV, OCR, FFmpeg ile yerel OCR dil
              verileri) dahil cihazınızdaki tüm çevrimdışı verileri kalıcı olarak silecektir.
              Çevrimdışı önbellekleme kapatılacak ve etkin Service Worker&apos;ı tamamen ayırmak
              için sayfa (çevrimiçiyseniz) temiz olarak yenilenecektir.
            </p>
            <div className="pwa-confirm-actions">
              <button
                type="button"
                className="pwa-btn pwa-btn-ghost"
                onClick={() => setConfirmPurgeOpen(false)}
                disabled={purgingAll}
              >
                Vazgeç
              </button>
              <button
                type="button"
                className="pwa-btn pwa-btn-danger-solid"
                onClick={handleConfirmPurgeAll}
                disabled={purgingAll}
              >
                {purgingAll ? 'Siliniyor...' : 'Evet, Tüm Önbelleği Sil'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  // Kullanıcı Navbar'dan yöneticiyi açtıysa DEV veya PROD fark etmeksizin göster
  if (panelOpen) {
    return renderPackManagerDrawer();
  }

  if (import.meta.env.DEV && !needRefresh) {
    return null;
  }

  if (cacheState.verifying || !swSupported || offlineDisabled) {
    return null;
  }

  if (needRefresh) {
    return (
      <div className="pwa-status-card pwa-update-card" role="status">
        <span className="pwa-status-text">
          <Sparkles size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Yeni bir
          sürüm hazır. Güncellemek için yenileyin.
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

  if (cacheState.shellReady && cacheState.allEnginesReady && isIsolated) {
    return null;
  }

  if (cacheState.shellReady && cacheState.allEnginesReady && !isIsolated) {
    return (
      <div className="pwa-status-card pwa-update-card" role="status">
        <span className="pwa-status-text">
          <Settings size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Çoklu
          çekirdek (Cross-Origin Isolation) modunu etkinleştirmek için sayfayı bir kez yenileyin.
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

  if (cacheState.shellReady && activePackOp) {
    return (
      <div className="pwa-status-card pwa-installing-card" role="status" aria-live="polite">
        <div className="pwa-card-row">
          <span className="pwa-status-text">
            <Settings size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Çevrimdışı
            motor paketi önbelleğe alınıyor... ({downloadProgress.current}/{downloadProgress.total})
            %{downloadProgress.percent}
          </span>
          <button
            type="button"
            className="pwa-btn pwa-btn-danger pwa-btn-sm"
            onClick={handleCancelDownload}
          >
            İptal
          </button>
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
            <CheckCircle2 size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />{' '}
            Uygulama çekirdeği çevrimdışı hazır ({cacheState.engineCachedCount}/
            {cacheState.engineTotalCount} motor önbellekte). İstediğiniz paketleri seçerek uçak
            moduna hazırlayabilirsiniz.
          </span>
          <div className="pwa-update-actions">
            {!cacheState.documentSuiteReady && (
              <button
                type="button"
                className="pwa-btn pwa-btn-primary"
                onClick={() => handleDownloadPack('document_suite')}
                disabled={!isOnline}
              >
                Belge Paketini İndir (~27 MB)
              </button>
            )}
            {typeof onTogglePanel === 'function' && (
              <button
                type="button"
                className="pwa-btn pwa-btn-ghost"
                onClick={() => onTogglePanel(true)}
              >
                Paketleri Yönet
              </button>
            )}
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
        {actionError && (
          <span className="pwa-status-error inline-icon-text" role="alert">
            <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
            <span>{actionError}</span>
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="pwa-status-card pwa-installing-card" role="status">
      <div className="pwa-installing-header">
        <span className="pwa-status-text">
          <Settings size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />{' '}
          {cacheState.hasShellCached && !cacheState.hasController
            ? 'Uygulama çekirdeği indirildi, çevrimdışı servis etkinleştiriliyor...'
            : 'Uygulama çekirdeği çevrimdışı kullanım için hazırlanıyor...'}
        </span>
      </div>
      <div className="pwa-progress-bar-bg" aria-hidden="true">
        <div className="pwa-indeterminate-fill" />
      </div>
    </div>
  );
}

export default OfflineManager;
