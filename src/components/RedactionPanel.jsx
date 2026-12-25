import { useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  FileText,
  Loader2,
  Lock,
  PenTool,
  X,
} from 'lucide-react';
import { formatBytes } from '../utils/formats';
import { REDACTION_STYLES } from '../engines/redactionEngine';
import { OutputVerificationPanel } from './MetadataAuditPanel';

const METHOD_BADGES = {
  checksum: 'Checksum',
  regex: 'Regex',
  context_ner: 'Bağlam Kural',
  spatial_layout: 'Tablo/Düzen',
  turkish_ner: 'Türkçe NER',
  manual: 'Manuel',
};

const SOURCE_BADGES = {
  rule: 'Kural',
  ner: 'Türkçe NER',
  both: 'Kural + NER',
  manual: 'Manuel',
};

function RedactionPanel({
  isPdfMode = false,
  ocrResult,
  previewUrl,
  findings = [],
  unmappedFindings = [],
  onChangeFindings,
  includeContextual,
  onChangeIncludeContextual,
  enableTurkishNer = false,
  onChangeEnableTurkishNer,
  piiBusy = false,
  piiProgress = null,
  nerStatus = null,
  onCancelPii,
  redactionStyle,
  onChangeStyle,
  redactionFormat,
  onChangeFormat,
  redactionBusy,
  redactionProgress,
  redactionError,
  redactionResult,
  onApplyRedaction,
  onCancelRedaction,
  onDownloadRedacted,
  activePageNumber = 1,
  totalPages = 1,
  onChangePage,
  pagePreviewLoading = false,
}) {
  const svgRef = useRef(null);
  const pageNavRef = useRef(null);
  const scrollAnchorTopRef = useRef(null);
  const manualSeqRef = useRef(0);
  const [draftBox, setDraftBox] = useState(null); // { startX, startY, currX, currY }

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
  const pageW = activePage?.width || 0;
  const pageH = activePage?.height || 0;

  const enabledFindings = findings.filter((item) => item.enabled !== false);
  const enabledBoxCount = enabledFindings.reduce(
    (sum, item) => sum + (Array.isArray(item.boxes) ? item.boxes.length : 0),
    0
  );
  const manualCount = findings.filter((item) => item.manual).length;
  const activePageFindings = findings.filter(
    (item) => (Number(item.pageNumber) || 1) === safeActivePage
  );

  const categorySummary = {};
  for (const item of findings) {
    const key = item.shortLabel || item.category;
    categorySummary[key] = (categorySummary[key] || 0) + 1;
  }

  const clientToPageCoords = (clientX, clientY) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0 || !pageW || !pageH) return null;
    const x = Math.max(0, Math.min(pageW, ((clientX - rect.left) / rect.width) * pageW));
    const y = Math.max(0, Math.min(pageH, ((clientY - rect.top) / rect.height) * pageH));
    return { x, y };
  };

  const handleSvgPointerDown = (event) => {
    if (redactionBusy || !pageW || !pageH) return;
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const pt = clientToPageCoords(event.clientX, event.clientY);
    if (!pt) return;
    setDraftBox({ startX: pt.x, startY: pt.y, currX: pt.x, currY: pt.y });
  };

  const handleSvgPointerMove = (event) => {
    if (!draftBox || redactionBusy) return;
    event.preventDefault();
    const pt = clientToPageCoords(event.clientX, event.clientY);
    if (!pt) return;
    setDraftBox((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
  };

  const handleSvgPointerUp = (event) => {
    if (!draftBox) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    const x0 = Math.round(Math.min(draftBox.startX, draftBox.currX));
    const y0 = Math.round(Math.min(draftBox.startY, draftBox.currY));
    const x1 = Math.round(Math.max(draftBox.startX, draftBox.currX));
    const y1 = Math.round(Math.max(draftBox.startY, draftBox.currY));
    setDraftBox(null);

    // Yanlışlıkla tek tıkla 1-2 px'lik mikro kutu çizilmesini önle
    const minDim = Math.max(10, Math.round(Math.min(pageW, pageH) * 0.012));
    if (x1 - x0 < minDim || y1 - y0 < minDim) return;

    manualSeqRef.current += 1;
    const manualItem = {
      id: `manual_${safeActivePage}_${manualSeqRef.current}_${x0}_${y0}`,
      pageNumber: safeActivePage,
      category: 'MANUAL',
      label: 'Manuel Karartma Alanı',
      shortLabel: 'MANUEL',
      risk: 'R3',
      value: `${x1 - x0}×${y1 - y0} px alan`,
      maskedValue: `Elle çizilen alan (${x1 - x0}×${y1 - y0} px)`,
      confidence: 1,
      method: 'manual',
      boxes: [{ x0, y0, x1, y1 }],
      enabled: true,
      manual: true,
    };
    onChangeFindings([...findings, manualItem]);
  };

  const restoreNavScrollAnchor = (clearAfter = false) => {
    if (scrollAnchorTopRef.current === null || !pageNavRef.current) return;
    const currentTop = pageNavRef.current.getBoundingClientRect().top;
    const deltaY = currentTop - scrollAnchorTopRef.current;
    if (Math.abs(deltaY) > 0.5) {
      window.scrollBy({ top: deltaY, behavior: 'instant' });
    }
    if (clearAfter) {
      scrollAnchorTopRef.current = null;
    }
  };

  useLayoutEffect(() => {
    restoreNavScrollAnchor(!pagePreviewLoading && !previewUrl);
    if (!pagePreviewLoading && previewUrl && scrollAnchorTopRef.current !== null) {
      const rafId = requestAnimationFrame(() => {
        restoreNavScrollAnchor(true);
      });
      return () => cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [safeActivePage, previewUrl, pagePreviewLoading]);

  const handleNavigatePage = (targetPage) => {
    if (!onChangePage) return;
    if (pageNavRef.current) {
      scrollAnchorTopRef.current = pageNavRef.current.getBoundingClientRect().top;
    }
    setDraftBox(null);
    onChangePage(targetPage);
  };

  const toggleFinding = (id) => {
    onChangeFindings(
      findings.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item))
    );
  };

  const removeManualFinding = (id) => {
    onChangeFindings(findings.filter((item) => item.id !== id));
  };

  const setAllEnabled = (enabled) => {
    onChangeFindings(findings.map((item) => ({ ...item, enabled })));
  };

  const clearManualFindings = () => {
    onChangeFindings(findings.filter((item) => !item.manual));
  };

  const longestSide = Math.max(pageW || 1, pageH || 1);
  const strokeW = Math.max(2, longestSide * 0.0024);

  return (
    <section className="redaction-panel" aria-labelledby="redaction-panel-heading">
      <div className="redaction-panel-header">
        <div>
          <h2 id="redaction-panel-heading" className="redaction-panel-title inline-icon-text">
            <EyeOff size={19} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>Otomatik PII Tespiti ve Kalıcı Redaksiyon (İnsan Denetimli)</span>
          </h2>
          <p className="ocr-panel-subtitle">
            TCKN (mod 10/11), IBAN (Mod-97), Kredi Kartı (Luhn), telefon, e-posta ve Türkçe kişi
            adı/adres verileri harici API olmadan tespit edilir; onayladığınız alanlar piksellere
            geri döndürülemez biçimde karartılır.
          </p>
        </div>
        <span className="badge badge-privacy">
          {enabledFindings.length}/{findings.length} alan seçili
        </span>
      </div>

      <div className="options-panel redaction-options-panel">
        <div className="option-row option-row-privacy">
          <label htmlFor="pii-contextual-checkbox" className="privacy-checkbox-label">
            <input
              id="pii-contextual-checkbox"
              type="checkbox"
              className="privacy-checkbox"
              checked={includeContextual}
              onChange={(e) => onChangeIncludeContextual(e.target.checked)}
              disabled={redactionBusy || piiBusy}
            />
            <span className="privacy-checkbox-text">
              <strong className="privacy-checkbox-title inline-icon-text">
                <Brain size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                <span>Bağlamsal Türkçe Kişi Adı &amp; Adres Tespiti (Katman B)</span>
              </strong>
              <small className="option-hint">
                Etiket ve hitap kalıplarıyla (Adı Soyadı, Müşteri, Hasta, Adres, Sayın vb.) serbest
                metin kişisel verilerini de tespit eder.
              </small>
            </span>
          </label>
        </div>

        {typeof onChangeEnableTurkishNer === 'function' && (
          <div className="option-row option-row-privacy">
            <label htmlFor="pii-turkish-ner-checkbox" className="privacy-checkbox-label">
              <input
                id="pii-turkish-ner-checkbox"
                type="checkbox"
                className="privacy-checkbox"
                checked={enableTurkishNer}
                onChange={(e) => onChangeEnableTurkishNer(e.target.checked)}
                disabled={redactionBusy || piiBusy}
              />
              <span className="privacy-checkbox-text">
                <strong className="privacy-checkbox-title inline-icon-text">
                  <Brain size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>Deneysel Türkçe NER Modeli (Kişi Adları · Yerel WASM)</span>
                </strong>
                <small className="option-hint">
                  İsteğe bağlı INT8 BERT modeliyle etiketsiz Türkçe kişi adlarını tarayıcı içinde
                  tespit eder (~106 MB model + ~14 MB çalışma zamanı). Düşük skorlu öneriler
                  inceleme için varsayılan olarak seçilmeden listelenir; skorlar kalibre olasılık
                  değildir.
                </small>
              </span>
            </label>
          </div>
        )}

        <div className="option-row">
          <label htmlFor="redaction-style-select" className="option-label">
            Maskeleme Stili
          </label>
          <select
            id="redaction-style-select"
            className="option-select studio-select-wide"
            value={redactionStyle}
            onChange={(e) => onChangeStyle(e.target.value)}
            disabled={redactionBusy}
          >
            {REDACTION_STYLES.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {!isPdfMode && (
          <div className="option-row">
            <label htmlFor="redaction-format-select" className="option-label">
              Redakte Çıktı Formatı
            </label>
            <select
              id="redaction-format-select"
              className="option-select"
              value={redactionFormat}
              onChange={(e) => onChangeFormat(e.target.value)}
              disabled={redactionBusy}
            >
              <option value="pdf">Kalıcı Redakte PDF (Tek %%EOF, Metinsiz)</option>
              <option value="png">Redakte PNG (Kayıpsız, EXIF Temiz)</option>
              <option value="jpg">Redakte JPG (EXIF Temiz)</option>
            </select>
          </div>
        )}
      </div>

      {piiBusy && (
        <div className="alert-banner ner-status-banner is-busy" role="status" aria-live="polite">
          <span className="inline-icon-text">
            <Loader2 size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>
              Türkçe NER analizi çalışıyor
              {piiProgress?.totalPages > 1
                ? ` (Sayfa ${piiProgress.pageNumber || 1}/${piiProgress.totalPages})`
                : ''}
              ... Dışa aktarma analiz bitene kadar kilitlidir.
            </span>
          </span>
          {typeof onCancelPii === 'function' && (
            <button type="button" className="studio-tool-btn" onClick={onCancelPii}>
              İptal
            </button>
          )}
        </div>
      )}

      {!piiBusy && nerStatus && nerStatus.status && nerStatus.status !== 'disabled' && (
        <div
          className={`alert-banner ner-status-banner ${
            nerStatus.status === 'fallback_rule_only'
              ? 'alert-error'
              : nerStatus.status === 'active'
                ? 'is-active'
                : 'is-info'
          }`}
          role={nerStatus.status === 'fallback_rule_only' ? 'alert' : 'status'}
          data-ner-status={nerStatus.status}
        >
          <span className="inline-icon-text">
            {nerStatus.status === 'fallback_rule_only' ? (
              <AlertTriangle size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            ) : (
              <Brain size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            )}
            <span>{nerStatus.message}</span>
          </span>
          {nerStatus.executionProvider && nerStatus.status === 'active' && (
            <span className="audit-stat-chip">
              {nerStatus.modelId} · {nerStatus.executionProvider.toUpperCase()}
            </span>
          )}
        </div>
      )}

      {unmappedFindings.length > 0 && (
        <div className="alert-banner ner-unmapped-warning" role="status">
          <span className="inline-icon-text">
            <AlertTriangle size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>
              <strong>{unmappedFindings.length}</strong> Türkçe NER önerisi belge koordinatlarına
              eşlenemedi (kutu uydurulmadı). Lütfen ilgili metni belge üzerinde kontrol edip
              gerekiyorsa elle kutu çizin.
            </span>
          </span>
        </div>
      )}

      {/* Kategori özeti ve toplu seçim araç çubuğu */}
      <div className="redaction-summary-bar">
        <div className="redaction-category-chips">
          {Object.keys(categorySummary).length === 0 ? (
            <span className="option-hint">
              Otomatik hassas veri bulunmadı; aşağıda belge üzerine sürükleyerek elle karartma
              kutusu çizebilirsiniz.
            </span>
          ) : (
            Object.entries(categorySummary).map(([cat, count]) => (
              <span key={cat} className="audit-stat-chip audit-chip-danger">
                {cat}: {count}
              </span>
            ))
          )}
        </div>

        {findings.length > 0 && (
          <div className="redaction-bulk-actions">
            <button
              type="button"
              className="studio-tool-btn"
              onClick={() => setAllEnabled(true)}
              disabled={redactionBusy}
            >
              Tümünü Seç
            </button>
            <button
              type="button"
              className="studio-tool-btn"
              onClick={() => setAllEnabled(false)}
              disabled={redactionBusy}
            >
              Temizle
            </button>
            {manualCount > 0 && (
              <button
                type="button"
                className="studio-tool-btn"
                onClick={clearManualFindings}
                disabled={redactionBusy}
              >
                Manuel Kutuları Sil ({manualCount})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Etkileşimli görsel redaksiyon tuvali (tıklayarak aç/kapa + sürükleyerek manuel kutu çiz) */}
      {(previewUrl || pagePreviewLoading || pageCount > 1) && pageW > 0 && pageH > 0 && (
        <div className="redaction-canvas-section">
          <div className="redaction-canvas-header">
            <strong className="inline-icon-text">
              <PenTool size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
              <span>
                Etkileşimli Redaksiyon Önizlemesi (Sayfa {safeActivePage}
                {pageCount > 1 ? ` / ${pageCount}` : ''})
              </span>
            </strong>
            <span className="option-hint">
              Kutuya tıklayarak aç/kapa yapabilir, boş alana sürükleyerek imza/fotoğraf için manuel
              karartma ekleyebilirsiniz.
            </span>
          </div>

          {pageCount > 1 && onChangePage && (
            <div
              ref={pageNavRef}
              className="studio-page-nav"
              role="navigation"
              aria-label="Redaksiyon sayfa gezgini"
            >
              <button
                type="button"
                className="studio-tool-btn studio-page-nav-btn inline-icon-text"
                onClick={() => handleNavigatePage(safeActivePage - 1)}
                disabled={safeActivePage <= 1 || redactionBusy}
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
                onClick={() => handleNavigatePage(safeActivePage + 1)}
                disabled={safeActivePage >= pageCount || redactionBusy}
              >
                <span>Sonraki</span>
                <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="ocr-bbox-stage-wrap">
            {pagePreviewLoading && !previewUrl ? (
              <div className="studio-page-loading inline-icon-text" role="status" aria-live="polite">
                <Loader2 size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                <span>Sayfa {safeActivePage} önizlemesi hazırlanıyor...</span>
              </div>
            ) : !previewUrl ? (
              <div className="studio-page-loading" role="status">
                Sayfa {safeActivePage} önizlemesi görüntülenemedi.
              </div>
            ) : (
              <div className="redaction-interactive-stage">
                <img
                  src={previewUrl}
                  alt={`Sayfa ${safeActivePage} redaksiyon önizleme belgesi`}
                  className="ocr-bbox-image"
                  draggable={false}
                  onLoad={() => restoreNavScrollAnchor(true)}
                />
                <svg
                  ref={svgRef}
                  className="redaction-svg-overlay"
                  viewBox={`0 0 ${pageW} ${pageH}`}
                  preserveAspectRatio="none"
                  aria-label={`Sayfa ${safeActivePage} etkileşimli PII redaksiyon katmanı`}
                  onPointerDown={handleSvgPointerDown}
                  onPointerMove={handleSvgPointerMove}
                  onPointerUp={handleSvgPointerUp}
                  onPointerCancel={() => setDraftBox(null)}
                >
                  {activePageFindings.map((item) =>
                    (item.boxes || []).map((box, bIdx) => {
                      const rectW = Math.max(2, box.x1 - box.x0);
                      const rectH = Math.max(2, box.y1 - box.y0);
                      const isEnabled = item.enabled !== false;
                      return (
                        <g
                          key={`${item.id}-${bIdx}`}
                          className="redaction-svg-box"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!redactionBusy) toggleFinding(item.id);
                          }}
                        >
                          <rect
                            x={box.x0}
                            y={box.y0}
                            width={rectW}
                            height={rectH}
                            fill={
                              isEnabled ? 'rgba(15, 23, 42, 0.82)' : 'rgba(148, 163, 184, 0.16)'
                            }
                            stroke={isEnabled ? '#ef4444' : '#64748b'}
                            strokeWidth={strokeW}
                            strokeDasharray={isEnabled ? undefined : `${strokeW * 2} ${strokeW * 2}`}
                          >
                            <title>
                              {`${item.label}: ${item.maskedValue} (${
                                isEnabled
                                  ? 'Karartılacak — tıklayarak hariç tut'
                                  : 'Hariç tutuldu — tıklayarak etkinleştir'
                              })`}
                            </title>
                          </rect>
                        </g>
                      );
                    })
                  )}

                  {draftBox && (
                    <rect
                      x={Math.min(draftBox.startX, draftBox.currX)}
                      y={Math.min(draftBox.startY, draftBox.currY)}
                      width={Math.abs(draftBox.currX - draftBox.startX)}
                      height={Math.abs(draftBox.currY - draftBox.startY)}
                      fill="rgba(239, 68, 68, 0.25)"
                      stroke="#ef4444"
                      strokeWidth={strokeW}
                      strokeDasharray={`${strokeW * 3} ${strokeW * 2}`}
                    />
                  )}
                </svg>
              </div>
            )}
          </div>
        </div>
      )}

      {/* İnsan denetimli PII onay listesi */}
      {findings.length > 0 && (
        <ul className="redaction-findings-list" aria-label="Tespit edilen hassas veriler">
          {findings.map((item) => (
            <li
              key={item.id}
              className={`redaction-finding-row ${item.enabled === false ? 'is-excluded' : ''}`}
            >
              <label className="redaction-finding-check">
                <input
                  type="checkbox"
                  checked={item.enabled !== false}
                  onChange={() => toggleFinding(item.id)}
                  disabled={redactionBusy}
                />
                <span className={`audit-pill audit-pill-${(item.risk || 'R2').toLowerCase()}`}>
                  {item.shortLabel}
                </span>
                <span className="redaction-finding-masked">{item.maskedValue}</span>
              </label>

              <div className="redaction-finding-meta">
                {pageCount > 1 &&
                  (onChangePage ? (
                    <button
                      type="button"
                      className={`audit-stat-chip studio-page-jump-chip ${
                        (Number(item.pageNumber) || 1) === safeActivePage ? 'is-current-page' : ''
                      }`}
                      onClick={() => handleNavigatePage(Number(item.pageNumber) || 1)}
                      disabled={redactionBusy}
                      title={`Sayfa ${Number(item.pageNumber) || 1} önizlemesine geç`}
                    >
                      S.{Number(item.pageNumber) || 1}
                    </button>
                  ) : (
                    <span className="audit-stat-chip">S.{Number(item.pageNumber) || 1}</span>
                  ))}
                <span className="audit-stat-chip">
                  {SOURCE_BADGES[item.manual ? 'manual' : item.source] ||
                    METHOD_BADGES[item.method] ||
                    item.method}{' '}
                  · {item.scoreKind === 'raw_model_score' ? 'Ham skor ' : '%'}
                  {Math.round((item.confidence || 0) * 100)}
                  {item.scoreKind === 'raw_model_score' ? '%' : ''}
                </span>
                {item.needsReview && (
                  <span className="audit-stat-chip ner-review-chip">İnceleme Gerekli</span>
                )}
                {item.manual && (
                  <button
                    type="button"
                    className="pdf-image-ctrl-btn pdf-image-remove-btn"
                    onClick={() => removeManualFinding(item.id)}
                    disabled={redactionBusy}
                    aria-label="Manuel kutuyu kaldır"
                    title="Kaldır"
                  >
                    <X size={13} strokeWidth={2.2} aria-hidden="true" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {redactionError && (
        <div className="alert-banner alert-error" role="alert">
          <span className="inline-icon-text">
            <AlertTriangle size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>{redactionError}</span>
          </span>
        </div>
      )}

      <div className="action-buttons">
        <button
          type="button"
          className={`convert-button ${!redactionBusy && !piiBusy && enabledBoxCount > 0 ? 'active' : 'disabled'}`}
          onClick={onApplyRedaction}
          disabled={redactionBusy || piiBusy || enabledBoxCount === 0}
        >
          {redactionBusy ? (
            `Kalıcı Karartma Uygulanıyor... %${redactionProgress || 0}`
          ) : piiBusy ? (
            'Türkçe NER Analizi Bekleniyor...'
          ) : (
            <span className="inline-icon-text">
              <Lock size={16} strokeWidth={2} aria-hidden="true" />
              <span>{enabledFindings.length} Alanı Kalıcı Karart ve Temiz Belge Oluştur</span>
            </span>
          )}
        </button>

        {redactionBusy && (
          <button type="button" className="cancel-button" onClick={onCancelRedaction}>
            İptal Et
          </button>
        )}
      </div>

      {redactionResult && (
        <div className="output-preview-card redaction-result-card">
          <div className="output-preview-meta">
            <span className="output-file-name inline-icon-text">
              <Lock size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
              <span>{redactionResult.fileName}</span>
            </span>
            <span className="badge badge-privacy">
              {formatBytes(redactionResult.size)} · {redactionResult.redactedBoxCount} kutu kalıcı
              karartıldı
              {redactionResult.pageCount > 1 ? ` · ${redactionResult.pageCount} sayfa PDF` : ''}
            </span>
          </div>

          {redactionResult.previewUrl && (
            <img
              src={redactionResult.previewUrl}
              alt="Kalıcı karartılmış belge önizlemesi"
              className="studio-result-image"
            />
          )}

          {redactionResult.mimeType === 'application/pdf' && (
            <a
              href={redactionResult.url}
              target="_blank"
              rel="noopener noreferrer"
              className="preview-pdf-link inline-icon-text"
            >
              <FileText size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
              <span>Kalıcı Redakte PDF Belgesini Yeni Sekmede Önizle</span>
            </a>
          )}

          <OutputVerificationPanel
            auditDiff={redactionResult.auditDiff}
            outputAudit={redactionResult.outputAudit}
            telemetry={redactionResult.telemetry}
          />

          <div className="output-actions">
            <button type="button" className="redownload-button" onClick={onDownloadRedacted}>
              Redakte Belgeyi İndir / Paylaş
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default RedactionPanel;
