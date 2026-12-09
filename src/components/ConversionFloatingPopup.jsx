import { ArrowRight, X } from 'lucide-react';
import { buildPopupSummary } from '../utils/conversionPopup';
import './ConversionFloatingPopup.css';

const ConversionFloatingPopup = ({
  snapshot,
  summary: customSummary = null,
  onReturn,
  onDismiss,
  className = '',
  returnLabel = 'Dönüştürücüye Dön',
  ariaLabel = 'Arka plan dönüştürme durumu',
}) => {
  const summary = customSummary || buildPopupSummary(snapshot);
  if (!summary) return null;

  const showProgressBar =
    summary.variant === 'processing' ||
    summary.variant === 'loading' ||
    summary.variant === 'done';

  return (
    <aside
      className={`conversion-status-banner is-${summary.variant}${className ? ` ${className}` : ''}`}
      role="status"
      aria-live="polite"
      aria-label={ariaLabel}
    >
      <div className="csb-row">
        <div className="csb-info">
          <div className="csb-header">
            <span className="csb-status-dot" aria-hidden="true" />
            <span className="csb-title">{summary.title}</span>
            <span className="csb-format-pill">{summary.routeBadge}</span>
          </div>
          <span className="csb-file-name" title={summary.fileName}>
            {summary.fileName}
          </span>
        </div>

        <div className="csb-actions">
          {summary.showPercent && (
            <span className="csb-percent">%{summary.percent}</span>
          )}
          <button
            type="button"
            className="csb-return-btn"
            onClick={onReturn}
          >
            {returnLabel} <ArrowRight size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="csb-close-btn"
            onClick={onDismiss}
            aria-label="Durum kutusunu gizle"
            title="Kutuyu gizle (işlem arka planda devam eder)"
          >
            <X size={15} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>

      {showProgressBar && (
        <div className="csb-progress-track" aria-hidden="true">
          <div
            className={`csb-progress-fill ${summary.indeterminate ? 'indeterminate' : ''}`}
            style={summary.indeterminate ? undefined : { width: `${summary.percent}%` }}
          />
        </div>
      )}
    </aside>
  );
};

export default ConversionFloatingPopup;
