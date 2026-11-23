import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  clearHistory,
  getHistory,
  removeHistoryEntry,
} from '../utils/historyStore';
import { ENGINE_LABELS, formatBytes } from '../utils/formats';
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
  const [entries, setEntries] = useState(() => getHistory());

  const handleDelete = (id) => {
    setEntries(removeHistoryEntry(id));
  };

  const handleClearAll = () => {
    setEntries(clearHistory());
  };

  return (
    <div className="page-container">
      <div className="history-header-row">
        <div>
          <h1 className="page-title">Dönüştürme Geçmişi 🕒</h1>
          <p className="page-subtitle">
            Yalnızca işlem özetleri tarayıcınızda yerel olarak saklanır; dosya içeriği tutulmaz.
          </p>
        </div>

        {entries.length > 0 && (
          <button type="button" className="history-clear-btn" onClick={handleClearAll}>
            Geçmişi Temizle
          </button>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="history-empty">
          <div className="history-empty-icon" aria-hidden="true">
            📭
          </div>
          <p>Henüz kayıtlı bir dönüştürme işleminiz bulunmuyor.</p>
          <Link to="/" className="primary-link-btn">
            İlk Dosyanızı Dönüştürün
          </Link>
        </div>
      ) : (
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
                aria-label={`${item.fileName} kaydını sil`}
                title="Kaydı sil"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default History;
