import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileJson,
  FileText,
  Gauge,
  Loader2,
  MapPin,
  Search,
  Zap,
} from 'lucide-react';
import { SUPPORTED_OCR_LANGUAGES } from '../engines/ocrEngine';
import { evaluateOcrAccuracy } from '../utils/ocrMetrics';
import { OutputVerificationPanel } from './MetadataAuditPanel';

const SOURCE_BADGE_LABELS = {
  wasm_ocr: 'Tesseract.wasm (SIMD OCR)',
  pdf_text: 'Dijital PDF Metin Katmanı',
  hybrid: 'Hibrit (PDF Metin + Wasm OCR)',
};

function triggerTextFileDownload(content, fileName, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getWordBoxColor(confidence) {
  if (confidence >= 80) return '#10b981';
  if (confidence >= 55) return '#f59e0b';
  return '#ef4444';
}

function OcrPanel({
  isPdfMode = false,
  hasScannedImage = false,
  ocrLang,
  onChangeLang,
  ocrTarget,
  onChangeTarget,
  forcePdfOcr,
  onChangeForcePdfOcr,
  ocrBusy,
  ocrProgress,
  ocrResult,
  ocrPreviewUrl,
  ocrTelemetry,
  ocrError,
  onRunOcr,
  onCancelOcr,
  sourceFileName = 'belge',
  activePageNumber = 1,
  totalPages = 1,
  onChangePage,
  pagePreviewLoading = false,
}) {
  const [showWordBoxes, setShowWordBoxes] = useState(true);
  const [copied, setCopied] = useState(false);
  const [referenceText, setReferenceText] = useState('');
  const [accuracyState, setAccuracyState] = useState({
    calculating: false,
    metrics: null,
    error: '',
  });
  const metricsWorkerRef = useRef(null);
  const metricsReqIdRef = useRef(0);
  const metricsInFlightRef = useRef(false);

  const pageCount = Math.max(
    1,
    totalPages || ocrResult?.totalPages || ocrResult?.pages?.length || 1
  );
  const safeActivePage = Math.max(1, Math.min(pageCount, Number(activePageNumber) || 1));
  const activePage =
    ocrResult?.pages?.find((p) => (Number(p.pageNumber) || 1) === safeActivePage) ||
    ocrResult?.pages?.[safeActivePage - 1] ||
    ocrResult?.pages?.[0] ||
    null;

  const hypothesisFullText = ocrResult?.fullText ?? '';
  const hasReferenceInput = Boolean(ocrResult && referenceText.trim().length > 0);

  // Bileşen kaldırıldığında arka plan CER/WER worker'ını temizle
  useEffect(() => {
    return () => {
      if (metricsWorkerRef.current) {
        try {
          metricsWorkerRef.current.terminate();
        } catch {
          // yoksay
        }
        metricsWorkerRef.current = null;
      }
      metricsInFlightRef.current = false;
    };
  }, []);

  // Uzun metin yapıştırıldığında ana iş parçacığını (UI) kilitlememek için
  // CER/WER hesabını 220 ms debounce + Web Worker ile arka planda çalıştır.
  useEffect(() => {
    const reqId = ++metricsReqIdRef.current;

    if (!hasReferenceInput) {
      if (metricsInFlightRef.current && metricsWorkerRef.current) {
        try {
          metricsWorkerRef.current.terminate();
        } catch {
          // yoksay
        }
        metricsWorkerRef.current = null;
        metricsInFlightRef.current = false;
      }
      return undefined;
    }

    const timerId = setTimeout(() => {
      if (metricsReqIdRef.current !== reqId) return;

      // Önceki çok uzun bir hesap hâlâ sürüyorsa eski worker'ı sonlandırıp yenisini başlat
      if (metricsInFlightRef.current && metricsWorkerRef.current) {
        try {
          metricsWorkerRef.current.terminate();
        } catch {
          // yoksay
        }
        metricsWorkerRef.current = null;
        metricsInFlightRef.current = false;
      }

      setAccuracyState((prev) => ({ ...prev, calculating: true, error: '' }));

      if (typeof Worker !== 'undefined') {
        try {
          if (!metricsWorkerRef.current) {
            metricsWorkerRef.current = new Worker(
              new URL('../workers/ocrMetricsWorker.js', import.meta.url),
              { type: 'module' }
            );
          }

          const worker = metricsWorkerRef.current;
          worker.onmessage = (event) => {
            const { id, result, error } = event.data || {};
            if (id !== metricsReqIdRef.current) return;
            metricsInFlightRef.current = false;
            if (error) {
              setAccuracyState({ calculating: false, metrics: null, error });
            } else {
              setAccuracyState({ calculating: false, metrics: result, error: '' });
            }
          };
          worker.onerror = () => {
            if (metricsReqIdRef.current !== reqId) return;
            metricsInFlightRef.current = false;
            try {
              worker.terminate();
            } catch {
              // yoksay
            }
            if (metricsWorkerRef.current === worker) {
              metricsWorkerRef.current = null;
            }
            setAccuracyState({
              calculating: false,
              metrics: null,
              error: 'CER/WER hesaplama motoru beklenmeyen bir hata aldı.',
            });
          };

          metricsInFlightRef.current = true;
          worker.postMessage({
            id: reqId,
            referenceText,
            hypothesisText: hypothesisFullText,
          });
          return;
        } catch {
          // Worker oluşturulamazsa aşağıdaki güvenli senkron yedeğe düş
        }
      }

      try {
        const result = evaluateOcrAccuracy(referenceText, hypothesisFullText);
        if (metricsReqIdRef.current === reqId) {
          setAccuracyState({ calculating: false, metrics: result, error: '' });
        }
      } catch (err) {
        if (metricsReqIdRef.current === reqId) {
          setAccuracyState({
            calculating: false,
            metrics: null,
            error: err?.message || 'CER/WER hesaplanamadı.',
          });
        }
      }
    }, 220);

    return () => {
      clearTimeout(timerId);
    };
  }, [hasReferenceInput, referenceText, hypothesisFullText]);

  const accuracyMetrics = hasReferenceInput ? accuracyState.metrics : null;
  const accuracyCalculating = hasReferenceInput && accuracyState.calculating;
  const accuracyError = hasReferenceInput ? accuracyState.error : '';

  const baseStem = sourceFileName.replace(/\.[^/.]+$/, '').replace(/[^\w.-]/g, '_') || 'belge';

  const handleCopyText = async () => {
    if (!ocrResult?.fullText) return;
    try {
      await navigator.clipboard.writeText(ocrResult.fullText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API desteklenmiyorsa yoksay
    }
  };

  const handleDownloadTxt = () => {
    if (!ocrResult) return;
    triggerTextFileDownload(
      ocrResult.fullText,
      `ocr_${baseStem}.txt`,
      'text/plain;charset=utf-8'
    );
  };

  const handleDownloadBboxJson = () => {
    if (!ocrResult) return;
    const payload = JSON.stringify(
      {
        language: ocrResult.language,
        sourceSummary: ocrResult.sourceSummary,
        totalPages: ocrResult.totalPages,
        totalWords: ocrResult.totalWords,
        averageConfidence: ocrResult.averageConfidence,
        pages: ocrResult.pages,
      },
      null,
      2
    );
    triggerTextFileDownload(
      payload,
      `ocr_bbox_${baseStem}.json`,
      'application/json;charset=utf-8'
    );
  };

  return (
    <section className="ocr-panel" aria-labelledby="ocr-panel-heading">
      <div className="ocr-panel-header">
        <div>
          <h2 id="ocr-panel-heading" className="ocr-panel-title inline-icon-text">
            <Search size={19} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>İstemci Taraflı Çevrimdışı Wasm OCR</span>
          </h2>
          <p className="ocr-panel-subtitle">
            {isPdfMode
              ? 'Dijital PDF sayfalarında metin katmanı doğrudan okunur; taranmış sayfalarda yerel Tesseract.wasm (SIMD) otomatik devreye girer.'
              : 'Harici API veya CDN kullanmadan kelime bazlı metin ve koordinat (bbox) çıkarımı yapar.'}
          </p>
        </div>
        <span className="badge badge-engine">Tesseract.wasm SIMD</span>
      </div>

      <div className="options-panel ocr-options-panel">
        <div className="option-row">
          <label htmlFor="ocr-lang-select" className="option-label">
            OCR Dili (Yerel Model)
          </label>
          <select
            id="ocr-lang-select"
            className="option-select"
            value={ocrLang}
            onChange={(e) => onChangeLang(e.target.value)}
            disabled={ocrBusy}
          >
            {SUPPORTED_OCR_LANGUAGES.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {!isPdfMode && (
          <div className="option-row">
            <label htmlFor="ocr-source-select" className="option-label">
              OCR Girdi Görüntüsü
            </label>
            <select
              id="ocr-source-select"
              className="option-select studio-select-wide"
              value={hasScannedImage ? ocrTarget : 'original'}
              onChange={(e) => onChangeTarget(e.target.value)}
              disabled={ocrBusy || !hasScannedImage}
            >
              {hasScannedImage && (
                <option value="scanned">
                  Taranmış &amp; İyileştirilmiş Belge (Gölgeli / Eğik Fotoğraflar İçin)
                </option>
              )}
              <option value="original">
                Orijinal Görüntü (Düz Taranmış Belge / Ekran Görüntüsü İçin)
              </option>
            </select>
          </div>
        )}

        {isPdfMode && (
          <div className="option-row option-row-privacy">
            <label htmlFor="force-pdf-ocr-checkbox" className="privacy-checkbox-label">
              <input
                id="force-pdf-ocr-checkbox"
                type="checkbox"
                className="privacy-checkbox"
                checked={forcePdfOcr}
                onChange={(e) => onChangeForcePdfOcr(e.target.checked)}
                disabled={ocrBusy}
              />
              <span className="privacy-checkbox-text">
                <strong className="privacy-checkbox-title inline-icon-text">
                  <Zap size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>Tüm Sayfalarda Wasm OCR Zorla</span>
                </strong>
                <small className="option-hint">
                  Kapalıyken dijital metin katmanı bulunan sayfalar milisaniyeler içinde okunur;
                  taranmış sayfalar otomatik olarak Wasm SIMD OCR ile işlenir.
                </small>
              </span>
            </label>
          </div>
        )}
      </div>

      {ocrError && (
        <div className="alert-banner alert-error" role="alert">
          <span className="inline-icon-text">
            <AlertTriangle size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>{ocrError}</span>
          </span>
        </div>
      )}

      <div className="action-buttons">
        <button
          type="button"
          className={`convert-button ${!ocrBusy ? 'active' : 'disabled'}`}
          onClick={onRunOcr}
          disabled={ocrBusy}
        >
          {ocrBusy ? (
            `${ocrProgress?.statusLabel || 'OCR işleniyor...'} %${ocrProgress?.progress || 0}`
          ) : (
            <span className="inline-icon-text">
              <Search size={17} strokeWidth={2} aria-hidden="true" />
              <span>
                {isPdfMode
                  ? 'PDF Metin & Koordinat Çıkar (Hibrit Wasm OCR)'
                  : 'Metin & Kelime Koordinatlarını Çıkar (Wasm OCR)'}
              </span>
            </span>
          )}
        </button>

        {ocrBusy && (
          <button type="button" className="cancel-button" onClick={onCancelOcr}>
            İptal Et
          </button>
        )}
      </div>

      {ocrBusy && (
        <div className="ocr-progress-box" role="status" aria-live="polite">
          <div className="load-progress-bar-wrapper">
            <div
              className={`load-progress-bar ${
                !ocrProgress?.progress ? 'indeterminate' : ''
              }`}
              style={ocrProgress?.progress ? { width: `${ocrProgress.progress}%` } : undefined}
            />
          </div>
          <small className="load-note">
            {ocrProgress?.statusLabel || 'Yerel Tesseract.wasm motoru hazırlanıyor...'}
          </small>
        </div>
      )}

      {ocrResult && (
        <div className="ocr-result-card">
          <div className="ocr-result-badges">
            <span className="badge badge-engine">
              {SOURCE_BADGE_LABELS[ocrResult.sourceSummary] || ocrResult.sourceSummary}
            </span>
            <span className="badge">{ocrResult.totalPages} sayfa</span>
            <span className="badge">{ocrResult.totalWords} kelime (bbox hazır)</span>
            <span className="badge badge-privacy">
              Ort. Güven: %{ocrResult.averageConfidence}
            </span>
          </div>

          {(ocrPreviewUrl || pagePreviewLoading || pageCount > 1) &&
            activePage &&
            activePage.width > 0 &&
            activePage.height > 0 && (
              <div className="ocr-bbox-preview-section">
                <div className="ocr-bbox-toolbar">
                  <span className="ocr-bbox-title inline-icon-text">
                    <MapPin size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                    <span>
                      Sayfa {safeActivePage}
                      {pageCount > 1 ? ` / ${pageCount}` : ''} Kelime Koordinat Haritası (
                      {activePage.words.length} kutu)
                    </span>
                  </span>
                  <label className="ocr-bbox-toggle">
                    <input
                      type="checkbox"
                      checked={showWordBoxes}
                      onChange={(e) => setShowWordBoxes(e.target.checked)}
                    />
                    <span>Kelime Kutularını Göster</span>
                  </label>
                </div>

                {pageCount > 1 && onChangePage && (
                  <div className="studio-page-nav" role="navigation" aria-label="OCR sayfa gezgini">
                    <button
                      type="button"
                      className="studio-tool-btn studio-page-nav-btn inline-icon-text"
                      onClick={() => onChangePage(safeActivePage - 1)}
                      disabled={safeActivePage <= 1 || ocrBusy}
                    >
                      <ChevronLeft size={14} strokeWidth={2.2} aria-hidden="true" />
                      <span>Önceki</span>
                    </button>
                    <span className="studio-page-nav-indicator" aria-live="polite">
                      Sayfa {safeActivePage} / {pageCount}
                      {pagePreviewLoading ? ' · Yükleniyor...' : ''}
                    </span>
                    <button
                      type="button"
                      className="studio-tool-btn studio-page-nav-btn inline-icon-text"
                      onClick={() => onChangePage(safeActivePage + 1)}
                      disabled={safeActivePage >= pageCount || ocrBusy}
                    >
                      <span>Sonraki</span>
                      <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </div>
                )}

                <div className="ocr-bbox-stage-wrap">
                  {pagePreviewLoading && !ocrPreviewUrl ? (
                    <div className="studio-page-loading inline-icon-text" role="status" aria-live="polite">
                      <Loader2 size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                      <span>Sayfa {safeActivePage} önizlemesi hazırlanıyor...</span>
                    </div>
                  ) : !ocrPreviewUrl ? (
                    <div className="studio-page-loading" role="status">
                      Sayfa {safeActivePage} önizlemesi görüntülenemedi.
                    </div>
                  ) : (
                    <div className="ocr-bbox-stage">
                      <img
                        src={ocrPreviewUrl}
                        alt={`Sayfa ${safeActivePage} OCR kelime kutuları önizlemesi`}
                        className="ocr-bbox-image"
                      />
                      {showWordBoxes && (
                        <svg
                          className="ocr-bbox-svg"
                          viewBox={`0 0 ${activePage.width} ${activePage.height}`}
                          preserveAspectRatio="none"
                          aria-label={`Sayfa ${safeActivePage} tespit edilen kelime koordinat kutuları`}
                        >
                          {activePage.words.map((word, idx) => {
                            const { x0, y0, x1, y1 } = word.bbox;
                            const color = getWordBoxColor(word.confidence);
                            return (
                              <rect
                                key={`${safeActivePage}-${idx}-${x0}-${y0}`}
                                x={x0}
                                y={y0}
                                width={Math.max(1, x1 - x0)}
                                height={Math.max(1, y1 - y0)}
                                fill={`${color}22`}
                                stroke={color}
                                strokeWidth={Math.max(
                                  1.5,
                                  Math.max(activePage.width, activePage.height) * 0.0018
                                )}
                              >
                                <title>{`${word.text} (%${word.confidence})`}</title>
                              </rect>
                            );
                          })}
                        </svg>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

          <div className="ocr-text-section">
            <label htmlFor="ocr-output-textarea" className="ocr-text-label">
              Çıkarılan Metin
            </label>
            <textarea
              id="ocr-output-textarea"
              className="ocr-output-textarea"
              rows={8}
              value={ocrResult.fullText}
              readOnly
              placeholder="Metin tespit edilemedi."
            />
          </div>

          <div className="ocr-export-actions">
            <button
              type="button"
              className="studio-tool-btn inline-icon-text"
              onClick={handleCopyText}
              disabled={!ocrResult.fullText}
            >
              {copied ? (
                <>
                  <Check size={14} strokeWidth={2.2} aria-hidden="true" />
                  <span>Kopyalandı</span>
                </>
              ) : (
                <>
                  <Copy size={14} strokeWidth={2} aria-hidden="true" />
                  <span>Metni Kopyala</span>
                </>
              )}
            </button>
            <button
              type="button"
              className="studio-tool-btn inline-icon-text"
              onClick={handleDownloadTxt}
              disabled={!ocrResult.fullText}
            >
              <FileText size={14} strokeWidth={2} aria-hidden="true" />
              <span>TXT İndir</span>
            </button>
            <button
              type="button"
              className="studio-tool-btn inline-icon-text"
              onClick={handleDownloadBboxJson}
            >
              <FileJson size={14} strokeWidth={2} aria-hidden="true" />
              <span>Kelime + BBox JSON İndir</span>
            </button>
          </div>

          <details className="ocr-metrics-details">
            <summary className="audit-details-summary">
              <Gauge size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" /> OCR Kalite
              Ölçümü (CER / WER — Chen vd., 2025)
            </summary>
            <div className="ocr-metrics-body">
              <label htmlFor="ocr-ground-truth-input" className="option-hint">
                Referans (ground-truth) metni yapıştırarak Karakter Hata Oranı (CER) ve Kelime Hata
                Oranı (WER) değerlerini anlık ölçebilirsiniz:
              </label>
              <textarea
                id="ocr-ground-truth-input"
                className="ocr-reference-textarea"
                rows={3}
                value={referenceText}
                onChange={(e) => setReferenceText(e.target.value)}
                placeholder="Karşılaştırma için belgenin gerçek referans metnini buraya yapıştırın..."
              />
              {accuracyCalculating && (
                <p className="option-hint" role="status" aria-live="polite">
                  CER / WER arka planda hesaplanıyor...
                </p>
              )}
              {accuracyError && (
                <p className="option-hint" role="alert">
                  {accuracyError}
                </p>
              )}
              {accuracyMetrics && !accuracyCalculating && (
                <div className="telemetry-grid">
                  <div className="telemetry-metric">
                    <span className="telemetry-metric-label">CER (Karakter Hata Oranı)</span>
                    <strong>
                      %{accuracyMetrics.cerPercent} (Doğruluk: %{accuracyMetrics.charAccuracyPercent})
                    </strong>
                  </div>
                  <div className="telemetry-metric">
                    <span className="telemetry-metric-label">WER (Kelime Hata Oranı)</span>
                    <strong>
                      %{accuracyMetrics.werPercent} (Doğruluk: %{accuracyMetrics.wordAccuracyPercent})
                    </strong>
                  </div>
                </div>
              )}
            </div>
          </details>

          <OutputVerificationPanel telemetry={ocrTelemetry} />
        </div>
      )}
    </section>
  );
}

export default OcrPanel;
