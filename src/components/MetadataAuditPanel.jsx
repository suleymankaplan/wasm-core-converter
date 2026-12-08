import { AlertTriangle, CheckCircle2, Clock, MapPin, Search } from 'lucide-react';
import { formatBytes } from '../utils/formats';
import {
  formatDurationMs,
  formatTelemetryCsv,
  formatTelemetryJson,
  getTelemetryRecords,
} from '../utils/telemetry';

const RISK_LABELS = {
  R0: 'R0 · Temiz',
  R1: 'R1 · Düşük Risk',
  R2: 'R2 · Orta Risk',
  R3: 'R3 · Yüksek Risk',
};

const STAGE_LABELS = {
  inspect_input: 'Girdi Üst Veri Analizi',
  load_opencv: 'OpenCV.wasm Yükleme',
  process: 'Dönüştürme / Arındırma',
  warp_enhance: 'Perspektif Düzeltme & İyileştirme',
  ocr_extract: 'Metin & Kelime Koordinat Çıkarımı (OCR)',
  pii_detect: 'Otomatik PII Tespiti',
  redact_export: 'Kalıcı PII Redaksiyon & Dışa Aktarım',
  verify_output: 'Çıktı Üst Veri Doğrulaması',
};

function triggerTextDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function InputMetadataAudit({ loading, report }) {
  if (loading) {
    return (
      <div className="audit-card audit-loading" role="status">
        <span className="inline-icon-text">
          <Search size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
          <span>Dosya üst verileri (EXIF / XMP / PDF %%EOF) yerel olarak taranıyor...</span>
        </span>
      </div>
    );
  }

  if (!report || !report.supported) {
    return null;
  }

  const { summary, findings, riskCode, format } = report;
  const isPdf = format === 'pdf';
  const riskClass = `audit-risk-${riskCode.toLowerCase()}`;

  return (
    <div className={`audit-card ${riskClass}`} role="region" aria-label="Girdi üst veri denetimi">
      <div className="audit-header">
        <div className="audit-title-group">
          <strong className="audit-title inline-icon-text">
            <Search size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>Üst Veri &amp; Gizlilik Denetimi (İşlem Öncesi)</span>
          </strong>
          <span className={`audit-risk-badge ${riskClass}`}>
            {RISK_LABELS[riskCode] || riskCode}
          </span>
        </div>
        <div className="audit-stats">
          {summary.totalFindings === 0 ? (
            <span className="audit-stat-clean">Riskli üst veri tespit edilmedi</span>
          ) : (
            <span className="audit-stat-alert">
              {summary.totalFindings} üst veri / yapısal bulgu tespit edildi
            </span>
          )}
          {isPdf && (
            <span className="audit-stat-chip">
              PDF {summary.pdfVersion || '1.x'} · {summary.eofCount} %%EOF
              {summary.incrementalUpdateCount > 0
                ? ` (${summary.incrementalUpdateCount} artımlı katman)`
                : ''}
            </span>
          )}
          {summary.hasGps && (
            <span className="audit-stat-chip audit-chip-danger inline-icon-text">
              <MapPin size={12} strokeWidth={2.2} aria-hidden="true" />
              <span>GPS Konumu</span>
            </span>
          )}
          {summary.hasXmp && <span className="audit-stat-chip">XMP Akışı</span>}
        </div>
      </div>

      {findings.length > 0 && (
        <details className="audit-details">
          <summary className="audit-details-summary">
            Tespit edilen bulguları incele ({findings.length})
          </summary>
          <ul className="audit-findings-list">
            {findings.map((item, idx) => (
              <li key={`${item.category}-${item.key}-${idx}`} className="audit-finding-item">
                <span className={`audit-pill audit-pill-${item.risk.toLowerCase()}`}>
                  {item.risk}
                </span>
                <span className="audit-finding-label">{item.label}:</span>
                <span className="audit-finding-value">{item.value}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function OutputVerificationPanel({ auditDiff, outputAudit, telemetry }) {
  const handleExportJson = () => {
    const records = getTelemetryRecords();
    const payload = formatTelemetryJson(records.length > 0 ? records : telemetry ? [telemetry] : []);
    triggerTextDownload(payload, 'wasmdoc_telemetry.json', 'application/json;charset=utf-8');
  };

  const handleExportCsv = () => {
    const records = getTelemetryRecords();
    const payload = formatTelemetryCsv(records.length > 0 ? records : telemetry ? [telemetry] : []);
    triggerTextDownload(payload, 'wasmdoc_telemetry.csv', 'text/csv;charset=utf-8');
  };

  if (!auditDiff && !outputAudit && !telemetry) {
    return null;
  }

  return (
    <div className="verification-wrapper">
      {outputAudit?.supported && (
        <div
          className={`verification-card ${
            auditDiff?.verifiedClean || outputAudit.summary.totalFindings === 0
              ? 'verification-clean'
              : 'verification-warn'
          }`}
        >
          <div className="verification-header">
            <strong className="inline-icon-text">
              {auditDiff?.verifiedClean || outputAudit.summary.totalFindings === 0 ? (
                <>
                  <CheckCircle2 size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>Üst Veri Temizliği Doğrulandı (İşlem Sonrası: R0)</span>
                </>
              ) : (
                <>
                  <AlertTriangle size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>Çıktıda {outputAudit.summary.totalFindings} Üst Veri Alanı Kaldı</span>
                </>
              )}
            </strong>
            {auditDiff && (
              <span className="verification-delta">
                {auditDiff.beforeRiskCode} → {auditDiff.afterRiskCode}
              </span>
            )}
          </div>

          <p className="verification-summary-text">
            {auditDiff ? (
              auditDiff.removedCount > 0 || auditDiff.removedIncrementalLayers > 0 ? (
                <>
                  <strong>{auditDiff.removedCount}</strong> üst veri / yapısal bulgu
                  {auditDiff.removedIncrementalLayers > 0 && (
                    <>
                      {' '}
                      ve <strong>{auditDiff.removedIncrementalLayers}</strong> artımlı güncelleme
                      (<code>%%EOF</code>) katmanı
                    </>
                  )}{' '}
                  başarıyla arındırıldı.
                </>
              ) : (
                'Girdi ve çıktı dosyasında riskli üst veri kalıntısı bulunmuyor.'
              )
            ) : (
              `Çıktı dosyası bağımsız olarak doğrulandı (${outputAudit.summary.totalFindings} bulgu).`
            )}
            {outputAudit.format === 'pdf' && (
              <>
                {' '}
                Çıktı PDF: <strong>{outputAudit.summary.eofCount}</strong> <code>%%EOF</code>{' '}
                (artımlı katman: <strong>{outputAudit.summary.incrementalUpdateCount}</strong>).
              </>
            )}
          </p>

          {auditDiff && auditDiff.remainingItems.length > 0 && (
            <details className="audit-details">
              <summary className="audit-details-summary">
                Kalan alanları gör ({auditDiff.remainingItems.length})
              </summary>
              <ul className="audit-findings-list">
                {auditDiff.remainingItems.map((item, idx) => (
                  <li key={`${item.category}-${item.key}-${idx}`} className="audit-finding-item">
                    <span className={`audit-pill audit-pill-${item.risk.toLowerCase()}`}>
                      {item.risk}
                    </span>
                    <span className="audit-finding-label">{item.label}:</span>
                    <span className="audit-finding-value">{item.value}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {telemetry && (
        <details className="telemetry-card">
          <summary className="telemetry-summary">
            <span>
              <Clock size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Performans
              &amp; Telemetri Özeti ·{' '}
              <strong>{formatDurationMs(telemetry.totalDurationMs)}</strong>
              {telemetry.memory?.supported && telemetry.memory.heapPeakMb !== null
                ? ` · JS Heap Tepe: ${telemetry.memory.heapPeakMb} MB`
                : ''}
            </span>
          </summary>

          <div className="telemetry-body">
            <div className="telemetry-grid">
              <div className="telemetry-metric">
                <span className="telemetry-metric-label">Toplam Süre</span>
                <strong>{formatDurationMs(telemetry.totalDurationMs)}</strong>
              </div>
              <div className="telemetry-metric">
                <span className="telemetry-metric-label">Boyut Değişimi</span>
                <strong>
                  {formatBytes(telemetry.inputSizeBytes)} → {formatBytes(telemetry.outputSizeBytes)}
                </strong>
              </div>
              <div className="telemetry-metric">
                <span className="telemetry-metric-label">JS Heap (Tepe / Fark)</span>
                <strong>
                  {telemetry.memory?.supported && telemetry.memory.heapPeakMb !== null
                    ? `${telemetry.memory.heapPeakMb} MB (${
                        telemetry.memory.heapDeltaMb >= 0 ? '+' : ''
                      }${telemetry.memory.heapDeltaMb} MB)`
                    : 'Tarayıcı desteklemiyor'}
                </strong>
              </div>
              <div className="telemetry-metric">
                <span className="telemetry-metric-label">Çalışma Ortamı</span>
                <strong>
                  {telemetry.environment?.crossOriginIsolated ? 'COI / MT Hazır' : 'Standart'}
                  {telemetry.environment?.hardwareConcurrency
                    ? ` · ${telemetry.environment.hardwareConcurrency} çekirdek`
                    : ''}
                </strong>
              </div>
            </div>

            {Array.isArray(telemetry.stages) && telemetry.stages.length > 0 && (
              <ul className="telemetry-stage-list">
                {telemetry.stages.map((stage, idx) => (
                  <li key={`${stage.name}-${idx}`} className="telemetry-stage-item">
                    <span>{STAGE_LABELS[stage.name] || stage.name}</span>
                    <span>
                      <strong>{formatDurationMs(stage.durationMs)}</strong>
                      {stage.heapUsedMb !== null ? ` · ${stage.heapUsedMb} MB` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <div className="telemetry-export-actions">
              <button
                type="button"
                className="telemetry-export-btn"
                onClick={handleExportJson}
              >
                JSON Dışa Aktar
              </button>
              <button
                type="button"
                className="telemetry-export-btn"
                onClick={handleExportCsv}
              >
                CSV Dışa Aktar
              </button>
            </div>
          </div>
        </details>
      )}
    </div>
  );
}
