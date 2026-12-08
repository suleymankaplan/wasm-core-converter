import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Inbox, ShieldCheck, X } from 'lucide-react';
import {
  clearHistory,
  getHistory,
  isHistoryEnabled,
  removeHistoryEntry,
  setHistoryEnabled,
} from '../utils/historyStore';
import { ENGINE_LABELS, formatBytes } from '../utils/formats';
import { HISTORY_UPDATED_EVENT } from '../utils/conversionPopup';
import './Pages.css';

function formatDate(isoString) {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

const History = () => {
  const [historyEnabled, setHistoryEnabledState] = useState(() => isHistoryEnabled());
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadEntries() {
      try {
        const items = await getHistory();
        if (!cancelled) {
          setEntries(Array.isArray(items) ? items : []);
        }
      } catch {
        if (!cancelled) {
          setEntries([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadEntries();

    const handleHistoryUpdated = () => {
      loadEntries();
    };
    window.addEventListener(HISTORY_UPDATED_EVENT, handleHistoryUpdated);

    return () => {
      cancelled = true;
      window.removeEventListener(HISTORY_UPDATED_EVENT, handleHistoryUpdated);
    };
  }, []);

  const handleToggleHistory = (e) => {
    const nextEnabled = Boolean(e.target.checked);
    const saved = setHistoryEnabled(nextEnabled);
    setHistoryEnabledState(Boolean(saved));
  };

  const handleDelete = async (id) => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await removeHistoryEntry(id);
      setEntries(Array.isArray(next) ? next : []);
    } finally {
      setBusy(false);
    }
  };

  const handleClearAll = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await clearHistory();
      setEntries(Array.isArray(next) ? next : []);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page-container">
      <div className="history-header-row">
        <div>
          <h1 className="page-title inline-icon-text">
            <Clock size={26} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>Yerel İşlem Geçmişi</span>
          </h1>
          <p className="page-subtitle">
            Tasarım gereği gizlilik (Privacy-by-Design) ilkesiyle geçmiş kaydı varsayılan olarak
            kapalıdır.
          </p>
        </div>

        {!loading && entries.length > 0 && (
          <button
            type="button"
            className="history-clear-btn"
            onClick={handleClearAll}
            disabled={busy}
          >
            Geçmişi Temizle
          </button>
        )}
      </div>

      <section className="history-privacy-card" aria-labelledby="history-opt-in-heading">
        <div className="history-toggle-row">
          <label htmlFor="history-opt-in-toggle" className="history-toggle-label">
            <input
              id="history-opt-in-toggle"
              type="checkbox"
              className="history-toggle-input"
              checked={historyEnabled}
              onChange={handleToggleHistory}
            />
            <span id="history-opt-in-heading" className="history-toggle-title">
              Yerel İşlem Geçmişini Kaydet (IndexedDB)
            </span>
          </label>
          <span
            className={`history-status-badge ${historyEnabled ? 'enabled' : 'disabled'}`}
            role="status"
          >
            {historyEnabled ? 'Açık · Anonimleştirilmiş' : 'Kapalı · Varsayılan'}
          </span>
        </div>
        <p className="history-privacy-desc">
          Kimlik, sözleşme ve fatura gibi hassas belgelerin cihazınızda yerel üst veri izi
          bırakmaması için geçmiş kaydı <strong>varsayılan olarak kapalıdır</strong>. Bu seçeneği
          açtığınızda yalnızca otomatik anonimleştirilmiş dosya adları (ör.{' '}
          <code>Ah***KN.pdf</code>), format, boyut ve tarih özetleri tarayıcınızın yerel{' '}
          <code>IndexedDB</code> alanında saklanır; dosya içeriği asla kaydedilmez.
        </p>
      </section>

      {loading ? (
        <div className="history-loading" role="status">
          Yerel IndexedDB geçmişi yükleniyor...
        </div>
      ) : entries.length === 0 ? (
        <div className="history-empty">
          <div className="history-empty-icon" aria-hidden="true">
            {historyEnabled ? (
              <Inbox size={42} strokeWidth={1.6} />
            ) : (
              <ShieldCheck size={42} strokeWidth={1.6} />
            )}
          </div>
          <p>
            {historyEnabled
              ? 'Henüz kayıtlı bir işlem özetiniz bulunmuyor.'
              : 'Yerel işlem geçmişi kapalı — belgeleriniz cihazda hiçbir kayıt izi bırakmadan işlenir.'}
          </p>
          <Link to="/" className="primary-link-btn">
            Belge / Dosya İşlemeye Başla
          </Link>
        </div>
      ) : (
        <>
          {!historyEnabled && (
            <p className="history-paused-note" role="note">
              Geçmiş kaydı şu anda kapalı; yeni işlemler kaydedilmez. Aşağıdaki mevcut yerel
              kayıtları inceleyebilir veya tek tıkla silebilirsiniz.
            </p>
          )}
          <ul className="history-list">
            {entries.map((item) => (
              <li key={item.id} className="history-item">
                <div className="history-item-main">
                  <span className="history-file-name">{item.fileName}</span>
                  <div className="history-meta">
                    <span className="format-pill">
                      {item.sourceFormat.toUpperCase()} → {item.targetFormat.toUpperCase()}
                    </span>
                    <span>
                      {formatBytes(item.inputSize)} → {formatBytes(item.outputSize)}
                    </span>
                    <span>· {ENGINE_LABELS[item.engine] || item.engine}</span>
                    <span>· {formatDate(item.createdAt)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="history-delete-btn"
                  onClick={() => handleDelete(item.id)}
                  disabled={busy}
                  aria-label={`${item.fileName} kaydını sil`}
                  title="Kaydı sil"
                >
                  <X size={16} strokeWidth={2.1} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

export default History;
