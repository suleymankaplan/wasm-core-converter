import { useState, useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import './OfflineManager.css';

function OfflineManager() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  const [isVerifying, setIsVerifying] = useState(true);
  const [swSupported] = useState(() => typeof navigator !== 'undefined' && 'serviceWorker' in navigator);

  useEffect(() => {
    let active = true;

    async function verifyCache() {
      if (!swSupported || typeof caches === 'undefined') {
        if (active) setIsVerifying(false);
        return;
      }

      try {
        const cacheNames = await caches.keys();
        const precacheName = cacheNames.find((name) => name.includes('workbox-precache'));
        if (precacheName) {
          const cache = await caches.open(precacheName);
          const requests = await cache.keys();
          if (active && requests.length > 0) {
            setOfflineReady(true);
          }
        }
      } catch (err) {
        console.warn('Önbellek kontrolünde hata:', err);
      } finally {
        if (active) setIsVerifying(false);
      }
    }

    verifyCache();
    return () => {
      active = false;
    };
  }, [swSupported, setOfflineReady]);

  // Geliştirme ortamında SW kapalı olduğu için gereksiz yükleniyor kartı gösterme
  if (import.meta.env.DEV && !needRefresh && !offlineReady) {
    return null;
  }

  if (isVerifying || !swSupported) {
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

  if (offlineReady) {
    return (
      <div className="pwa-status-card pwa-ready-card" role="status">
        <span className="pwa-status-text">
          ✅ Çevrimdışı Mod Hazır! İnternetsiz çalışabilirsiniz.
        </span>
      </div>
    );
  }

  return (
    <div className="pwa-status-card pwa-installing-card" role="status">
      <div className="pwa-installing-header">
        <span className="pwa-status-text">
          ⚙️ Çevrimdışı çalışma dosyaları arka planda önbelleğe alınıyor...
        </span>
      </div>
      <div className="pwa-indeterminate-bar" aria-hidden="true">
        <div className="pwa-indeterminate-fill" />
      </div>
    </div>
  );
}

export default OfflineManager;
