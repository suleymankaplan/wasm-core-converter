import { useCallback, useEffect, useRef, useState } from 'react';
import { formatBytes, isImageFile } from '../utils/formats';
import { deliverConvertedBlob } from '../utils/download';
import { addHistoryEntry, isHistoryEnabled } from '../utils/historyStore';
import { compareMetadataReports, inspectFileMetadata } from '../utils/metadataInspector';
import { createPipelineTelemetry } from '../utils/telemetry';
import { createDefaultQuad, DEFAULT_MAX_SCAN_EDGE } from '../utils/scanGeometry';
import {
  cancelScan,
  detectDocumentCorners,
  ensureScanEngineLoaded,
  isScanEngineLoaded,
  prepareDocumentImage,
  scanAndExportDocument,
} from '../engines/scanEngine';
import CornerEditor from '../components/CornerEditor';
import { InputMetadataAudit, OutputVerificationPanel } from '../components/MetadataAuditPanel';
import '../components/Converter.css';
import './DocumentStudio.css';

const METHOD_LABELS = {
  canny_dp: 'Canny + Douglas-Peucker (Birincil)',
  hsv_fallback: 'HSV Renk Segmentasyonu (Yedek)',
  fallback: 'Varsayılan Çerçeve (Manuel Ayar)',
};

const ENHANCE_MODE_OPTIONS = [
  {
    value: 'scan_color',
    label: 'Akıllı Tarama — Renkli (Gölge Normalizasyonu + Keskinleştirme)',
  },
  {
    value: 'scan_bw',
    label: 'Yüksek Kontrast — OCR / Siyah-Beyaz Belge',
  },
  {
    value: 'warp_only',
    label: 'Yalnızca Perspektif Düzeltme (Orijinal Renk)',
  },
];

const ASPECT_MODE_OPTIONS = [
  {
    value: 'auto',
    label: 'Otomatik — 3B Perspektif Oranı (Zhang & He)',
  },
  {
    value: 'a4_portrait',
    label: 'A4 / A5 Dikey (1 : 1,414)',
  },
  {
    value: 'a4_landscape',
    label: 'A4 / A5 Yatay (1,414 : 1)',
  },
  {
    value: 'id_card',
    label: 'Kimlik / Kart (1,586 : 1)',
  },
  {
    value: 'square',
    label: 'Kare (1 : 1)',
  },
  {
    value: 'free',
    label: 'Serbest (2B Köşe Uzunlukları)',
  },
];

function DocumentStudio() {
  const [sourceFile, setSourceFile] = useState(null);
  const [preparedDoc, setPreparedDoc] = useState(null); // { rgba, width, height, originalWidth, originalHeight, wasDownscaled, rotationDeg, previewUrl }
  const [corners, setCorners] = useState(null);
  const [detectionMeta, setDetectionMeta] = useState(null); // { detected, method, confidence, areaRatio }

  const [inputAudit, setInputAudit] = useState({ loading: false, report: null });
  const [engineReady, setEngineReady] = useState(() => isScanEngineLoaded());
  const [engineLoading, setEngineLoading] = useState(false);
  const [engineProgress, setEngineProgress] = useState(0);

  const [enhanceMode, setEnhanceMode] = useState('scan_color');
  const [aspectMode, setAspectMode] = useState('auto');
  const [safetyShrink, setSafetyShrink] = useState(true);
  const [outputFormat, setOutputFormat] = useState('pdf');
  const [pdfPageSize, setPdfPageSize] = useState('a4');
  const [quality, setQuality] = useState(92);

  const [busyStage, setBusyStage] = useState(''); // '' | 'preparing' | 'detecting' | 'scanning'
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const [scanResult, setScanResult] = useState(null); // { blob, url, previewUrl, fileName, mimeType, size, width, height, mode, outputAudit, auditDiff, telemetry }
  const [compareTab, setCompareTab] = useState('after'); // 'after' | 'split' | 'before'

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const abortRef = useRef(null);
  const sessionTokenRef = useRef(0);

  const revokeUrl = (url) => {
    if (url) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // yoksay
      }
    }
  };

  useEffect(() => {
    return () => {
      sessionTokenRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      revokeUrl(preparedDoc?.previewUrl);
    };
  }, [preparedDoc]);

  useEffect(() => {
    return () => {
      revokeUrl(scanResult?.url);
      if (scanResult?.previewUrl && scanResult.previewUrl !== scanResult.url) {
        revokeUrl(scanResult.previewUrl);
      }
    };
  }, [scanResult]);

  const loadEngineIfNeeded = useCallback(async (signal) => {
    if (isScanEngineLoaded()) {
      setEngineReady(true);
      return;
    }
    setEngineLoading(true);
    setEngineProgress(0);
    try {
      await ensureScanEngineLoaded({
        onProgress: (pct) => setEngineProgress(pct),
        signal,
      });
      setEngineReady(true);
      setEngineProgress(100);
    } finally {
      setEngineLoading(false);
    }
  }, []);

  const processSelectedImage = useCallback(
    async (selectedFile, rotationDeg = 0, { reuseAudit = false } = {}) => {
      if (!selectedFile) return;
      if (!isImageFile(selectedFile)) {
        setErrorMsg(
          `"${selectedFile.name}" bir görsel dosyası değil. Akıllı tarama için JPG, PNG, WebP veya HEIC fotoğraf seçin.`
        );
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const token = ++sessionTokenRef.current;

      setErrorMsg('');
      setScanResult(null);
      setDetectionMeta(null);
      setSourceFile(selectedFile);
      setBusyStage('preparing');

      if (!reuseAudit) {
        setInputAudit({ loading: true, report: null });
        inspectFileMetadata(selectedFile)
          .then((report) => {
            if (sessionTokenRef.current === token) {
              setInputAudit({ loading: false, report });
            }
          })
          .catch(() => {
            if (sessionTokenRef.current === token) {
              setInputAudit({ loading: false, report: null });
            }
          });
      }

      try {
        const prepared = await prepareDocumentImage(
          selectedFile,
          { maxEdge: DEFAULT_MAX_SCAN_EDGE, rotationDeg },
          controller.signal
        );
        if (sessionTokenRef.current !== token) return;

        const previewUrl = URL.createObjectURL(prepared.previewBlob);
        const nextDoc = {
          rgba: prepared.rgba,
          width: prepared.width,
          height: prepared.height,
          originalWidth: prepared.originalWidth,
          originalHeight: prepared.originalHeight,
          wasDownscaled: prepared.wasDownscaled,
          rotationDeg: prepared.rotationDeg,
          previewUrl,
        };
        setPreparedDoc(nextDoc);
        setCorners(createDefaultQuad(prepared.width, prepared.height, 0.05));

        setBusyStage('detecting');
        await loadEngineIfNeeded(controller.signal);
        if (sessionTokenRef.current !== token) return;

        const t0 = performance.now();
        const detection = await detectDocumentCorners(
          { rgba: prepared.rgba, width: prepared.width, height: prepared.height },
          {},
          { signal: controller.signal }
        );
        const durationMs = Math.round((performance.now() - t0) * 100) / 100;

        if (sessionTokenRef.current !== token) return;
        setCorners(detection.corners);
        setDetectionMeta({ ...detection, durationMs });
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        console.error('Belge hazırlama / kenar tespiti hatası:', err);
        setErrorMsg(err?.message || 'Belge işlenirken beklenmeyen bir hata oluştu.');
      } finally {
        if (sessionTokenRef.current === token) {
          setBusyStage('');
        }
      }
    },
    [loadEngineIfNeeded]
  );

  const handleRedetect = async () => {
    if (!preparedDoc || busyStage) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const token = sessionTokenRef.current;

    setBusyStage('detecting');
    setErrorMsg('');
    try {
      await loadEngineIfNeeded(controller.signal);
      const t0 = performance.now();
      const detection = await detectDocumentCorners(
        { rgba: preparedDoc.rgba, width: preparedDoc.width, height: preparedDoc.height },
        {},
        { signal: controller.signal }
      );
      const durationMs = Math.round((performance.now() - t0) * 100) / 100;
      if (sessionTokenRef.current !== token) return;
      setCorners(detection.corners);
      setDetectionMeta({ ...detection, durationMs });
      setScanResult(null);
    } catch (err) {
      if (err?.name !== 'AbortError' && !controller.signal.aborted) {
        setErrorMsg(err?.message || 'Kenar tespiti başarısız oldu.');
      }
    } finally {
      if (sessionTokenRef.current === token) {
        setBusyStage('');
      }
    }
  };

  const handleSelectFullFrame = () => {
    if (!preparedDoc || busyStage) return;
    setCorners(createDefaultQuad(preparedDoc.width, preparedDoc.height, 0));
    setScanResult(null);
  };

  const handleRotate90 = () => {
    if (!sourceFile || !preparedDoc || busyStage) return;
    const nextRot = (preparedDoc.rotationDeg + 90) % 360;
    processSelectedImage(sourceFile, nextRot, { reuseAudit: true });
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    cancelScan();
    setEngineReady(false);
    setEngineLoading(false);
    setBusyStage('');
  };

  const handleReset = () => {
    if (busyStage) {
      handleCancel();
    }
    sessionTokenRef.current += 1;
    setSourceFile(null);
    setPreparedDoc(null);
    setCorners(null);
    setDetectionMeta(null);
    setInputAudit({ loading: false, report: null });
    setScanResult(null);
    setErrorMsg('');
    setCompareTab('after');
  };

  const handleRunScan = async () => {
    if (!sourceFile || !preparedDoc || !corners || busyStage) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const token = sessionTokenRef.current;

    setBusyStage('scanning');
    setErrorMsg('');
    setScanResult(null);

    const telemetry = createPipelineTelemetry({
      operation: 'smart_scan',
      engine: 'opencv',
      mode: enhanceMode,
      sourceFormat: (sourceFile.name.split('.').pop() || 'img').toLowerCase(),
      targetFormat: outputFormat,
      inputSize: sourceFile.size,
      fileName: sourceFile.name,
    });

    try {
      let beforeReport = inputAudit.report;
      if (!beforeReport) {
        beforeReport = await telemetry.measureStage('inspect_input', () =>
          inspectFileMetadata(sourceFile)
        );
      }

      if (!isScanEngineLoaded()) {
        await telemetry.measureStage('load_opencv', () => loadEngineIfNeeded(controller.signal));
      }

      const exported = await telemetry.measureStage('warp_enhance', () =>
        scanAndExportDocument(
          {
            rgba: preparedDoc.rgba,
            width: preparedDoc.width,
            height: preparedDoc.height,
            fileName: sourceFile.name,
          },
          corners,
          {
            enhanceMode,
            aspectMode,
            safetyShrink,
            outputFormat,
            pdfPageSize,
            quality: quality / 100,
          },
          { signal: controller.signal }
        )
      );

      if (controller.signal.aborted || sessionTokenRef.current !== token) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }

      let outputAudit = null;
      let auditDiff = null;
      try {
        outputAudit = await telemetry.measureStage('verify_output', () =>
          inspectFileMetadata(exported.blob, {
            fileName: exported.outputFileName,
            mimeType: exported.mimeType,
          })
        );
        if (beforeReport?.supported && outputAudit?.supported) {
          auditDiff = compareMetadataReports(beforeReport, outputAudit);
          telemetry.setMetadataDiff(auditDiff);
        }
      } catch {
        // yoksay
      }

      const telemetryRecord = telemetry.finalize({
        outputSize: exported.blob.size,
        status: 'success',
        extra: {
          detectionMethod: detectionMeta?.method || null,
          detectionDurationMs: detectionMeta?.durationMs || null,
          outputDimensions: `${exported.width}x${exported.height}`,
        },
      });

      const downloadUrl = URL.createObjectURL(exported.blob);
      const previewImgUrl =
        exported.mimeType === 'application/pdf'
          ? URL.createObjectURL(exported.previewImageBlob)
          : downloadUrl;

      setScanResult({
        blob: exported.blob,
        url: downloadUrl,
        previewUrl: previewImgUrl,
        fileName: exported.outputFileName,
        mimeType: exported.mimeType,
        size: exported.blob.size,
        width: exported.width,
        height: exported.height,
        mode: exported.mode,
        outputAudit,
        auditDiff,
        telemetry: telemetryRecord,
      });
      setCompareTab('after');

      if (isHistoryEnabled()) {
        try {
          await addHistoryEntry({
            fileName: sourceFile.name,
            sourceFormat: (sourceFile.name.split('.').pop() || 'img').toLowerCase(),
            targetFormat: outputFormat,
            inputSize: sourceFile.size,
            outputSize: exported.blob.size,
            engine: 'opencv',
          });
        } catch {
          // yoksay
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }
      telemetry.finalize({ outputSize: 0, status: 'error' });
      console.error('Akıllı tarama hatası:', err);
      setErrorMsg(err?.message || 'Perspektif düzeltme ve iyileştirme sırasında hata oluştu.');
    } finally {
      if (sessionTokenRef.current === token) {
        setBusyStage('');
      }
    }
  };

  const handleDownloadResult = async () => {
    if (!scanResult) return;
    try {
      await deliverConvertedBlob(scanResult.blob, scanResult.fileName);
    } catch (err) {
      setErrorMsg(`Çıktı indirilemedi: ${err.message}`);
    }
  };

  const handleFileChange = (e) => {
    const picked = e.target.files?.[0];
    if (picked) {
      processSelectedImage(picked, 0);
    }
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (busyStage) return;
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) {
      processSelectedImage(dropped, 0);
    }
  };

  const isBusy = Boolean(busyStage);

  return (
    <section className="studio-container" aria-labelledby="studio-heading">
      {sourceFile && (
        <button
          type="button"
          className="change-file-button"
          onClick={handleReset}
          aria-label="Belgeyi kapat"
          title="Belgeyi kapat"
        >
          ✕
        </button>
      )}

      <header className="studio-header">
        <h1 id="studio-heading" className="converter-title">
          📐 Akıllı Belge Tarama Stüdyosu
        </h1>
        <p className="converter-subtitle">
          OpenCV.wasm ile tamamen çevrimdışı kenar tespiti, DLT perspektif düzeltme, Retinex gölge
          normalizasyonu ve üst verisiz PDF/görsel üretimi.
        </p>

        <ol className="studio-pipeline-steps" aria-label="Bütünleşik belge işleme boru hattı">
          <li className="pipeline-step is-active">
            <span className="pipeline-step-num">1</span>
            <span>Akıllı Tarama (OpenCV.wasm)</span>
          </li>
          <li className="pipeline-step is-active">
            <span className="pipeline-step-num">2</span>
            <span>Üst Veri Arındırma</span>
          </li>
          <li className="pipeline-step is-planned">
            <span className="pipeline-step-num">3</span>
            <span>Wasm OCR · Faz 3</span>
          </li>
          <li className="pipeline-step is-planned">
            <span className="pipeline-step-num">4</span>
            <span>PII Maskeleme · Faz 4</span>
          </li>
        </ol>
      </header>

      {errorMsg && (
        <div className="alert-banner alert-error" role="alert">
          <span>⚠️ {errorMsg}</span>
          <button
            type="button"
            className="alert-close"
            onClick={() => setErrorMsg('')}
            aria-label="Hata mesajını kapat"
          >
            ✕
          </button>
        </div>
      )}

      {!sourceFile && (
        <div
          className={`file-dropzone studio-dropzone ${isDragging ? 'dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isBusy) setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          aria-label="Taranacak belge fotoğrafı seçin veya sürükleyip bırakın"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif"
            className="file-input-hidden"
            onChange={handleFileChange}
            disabled={isBusy}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="file-input-hidden"
            onChange={handleFileChange}
            disabled={isBusy}
          />

          <div className="dropzone-icon" aria-hidden="true">
            📄
          </div>
          <p className="dropzone-title">
            {isDragging ? 'Belge fotoğrafını bırakın' : 'Belge fotoğrafı yükleyin veya kamerayla çekin'}
          </p>
          <p className="dropzone-hint">
            JPG, PNG, WebP, HEIC/HEIF · Eğik, gölgeli veya masada çekilmiş belgeler otomatik
            doğrultulur ve EXIF/GPS verileri temizlenir.
          </p>

          <div className="studio-upload-actions">
            <span className="dropzone-cta">Fotoğraf Seç</span>
            <button
              type="button"
              className="studio-camera-btn"
              onClick={(e) => {
                e.stopPropagation();
                cameraInputRef.current?.click();
              }}
            >
              📷 Kamera ile Çek
            </button>
          </div>

          <p className="studio-engine-note">
            {engineReady
              ? '✅ OpenCV.wasm Web Worker hazır (çevrimdışı bellekte)'
              : '⚡ OpenCV 4.12 WASM motoru ilk taramada yerel olarak yüklenir ve çevrimdışı önbelleğe alınır.'}
          </p>
        </div>
      )}

      {sourceFile && (
        <div className="studio-workspace">
          <div className="file-info">
            <div className="file-info-main">
              <span className="file-info-label">Taranacak Belge</span>
              <strong className="file-name">{sourceFile.name}</strong>
            </div>
            <div className="file-info-badges">
              <span className="badge">{formatBytes(sourceFile.size)}</span>
              {preparedDoc && (
                <span className="badge">
                  {preparedDoc.width}×{preparedDoc.height} px
                  {preparedDoc.wasDownscaled ? ' (RAM Korumalı)' : ''}
                </span>
              )}
              <span className="badge badge-engine">OpenCV.wasm</span>
            </div>
          </div>

          <InputMetadataAudit loading={inputAudit.loading} report={inputAudit.report} />

          {engineLoading && (
            <div className="engine-load-status" role="status">
              <p className="load-percentage">
                {engineProgress > 0
                  ? `Yerel OpenCV.wasm Tarama Motoru Yükleniyor: %${engineProgress}`
                  : 'Yerel OpenCV.wasm Tarama Motoru Hazırlanıyor...'}
              </p>
              <div className="load-progress-bar-wrapper">
                <div
                  className={`load-progress-bar ${engineProgress === 0 ? 'indeterminate' : ''}`}
                  style={engineProgress > 0 ? { width: `${engineProgress}%` } : undefined}
                />
              </div>
              <small className="load-note">
                Ağır derin öğrenme modeli gerektirmez (O(N)); harici CDN kullanmadan yerel Web
                Worker içinde çalışır.
              </small>
            </div>
          )}

          {preparedDoc && (
            <>
              <div className="studio-detection-bar">
                <div className="studio-detection-status">
                  {busyStage === 'detecting' ? (
                    <span>🔍 OpenCV.wasm belge sınırlarını algılıyor...</span>
                  ) : detectionMeta ? (
                    <span>
                      {detectionMeta.detected ? '✅ ' : 'ℹ️ '}
                      <strong>{METHOD_LABELS[detectionMeta.method] || detectionMeta.method}</strong>
                      {detectionMeta.detected && (
                        <>
                          {' '}
                          · Güven: <strong>%{Math.round(detectionMeta.confidence * 100)}</strong>
                        </>
                      )}
                      {detectionMeta.durationMs > 0 && (
                        <> · {Math.round(detectionMeta.durationMs)} ms</>
                      )}
                    </span>
                  ) : (
                    <span>Belge hazırlanıyor...</span>
                  )}
                </div>

                <div className="studio-toolbar">
                  <button
                    type="button"
                    className="studio-tool-btn"
                    onClick={handleRedetect}
                    disabled={isBusy}
                  >
                    🎯 Yeniden Algıla
                  </button>
                  <button
                    type="button"
                    className="studio-tool-btn"
                    onClick={handleSelectFullFrame}
                    disabled={isBusy}
                  >
                    ⬜ Tam Sayfa
                  </button>
                  <button
                    type="button"
                    className="studio-tool-btn"
                    onClick={handleRotate90}
                    disabled={isBusy}
                  >
                    ↻ 90° Döndür
                  </button>
                </div>
              </div>

              <CornerEditor
                imageUrl={preparedDoc.previewUrl}
                imageWidth={preparedDoc.width}
                imageHeight={preparedDoc.height}
                corners={corners}
                onChange={(nextCorners) => {
                  setCorners(nextCorners);
                  setScanResult(null);
                }}
                disabled={isBusy}
              />

              <div className="options-panel">
                <div className="option-row">
                  <label htmlFor="scan-enhance-mode" className="option-label">
                    Görüntü İyileştirme Modu
                  </label>
                  <select
                    id="scan-enhance-mode"
                    className="option-select studio-select-wide"
                    value={enhanceMode}
                    onChange={(e) => setEnhanceMode(e.target.value)}
                    disabled={isBusy}
                  >
                    {ENHANCE_MODE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="option-row">
                  <label htmlFor="scan-aspect-mode" className="option-label">
                    Belge En-Boy Oranı
                  </label>
                  <select
                    id="scan-aspect-mode"
                    className="option-select studio-select-wide"
                    value={aspectMode}
                    onChange={(e) => setAspectMode(e.target.value)}
                    disabled={isBusy}
                  >
                    {ASPECT_MODE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="option-row">
                  <label htmlFor="scan-output-format" className="option-label">
                    Çıktı Formatı
                  </label>
                  <select
                    id="scan-output-format"
                    className="option-select"
                    value={outputFormat}
                    onChange={(e) => setOutputFormat(e.target.value)}
                    disabled={isBusy}
                  >
                    <option value="pdf">PDF (Tek %%EOF, Üst Verisiz)</option>
                    <option value="jpg">JPG (EXIF Temiz)</option>
                    <option value="png">PNG (EXIF Temiz)</option>
                  </select>
                </div>

                {outputFormat === 'pdf' && (
                  <div className="option-row">
                    <label htmlFor="scan-pdf-size" className="option-label">
                      PDF Sayfa Boyutu
                    </label>
                    <select
                      id="scan-pdf-size"
                      className="option-select"
                      value={pdfPageSize}
                      onChange={(e) => setPdfPageSize(e.target.value)}
                      disabled={isBusy}
                    >
                      <option value="a4">A4 (Otomatik Yön)</option>
                      <option value="fit">Taranan Belge Boyutu</option>
                      <option value="letter">Letter (Otomatik Yön)</option>
                    </select>
                  </div>
                )}

                {outputFormat !== 'png' && (
                  <div className="option-row">
                    <label htmlFor="scan-quality-range" className="option-label">
                      Görsel Kalitesi: <strong>%{quality}</strong>
                    </label>
                    <input
                      id="scan-quality-range"
                      type="range"
                      min="70"
                      max="100"
                      step="2"
                      value={quality}
                      onChange={(e) => setQuality(Number(e.target.value))}
                      disabled={isBusy}
                    />
                  </div>
                )}

                <div className="option-row option-row-privacy">
                  <label htmlFor="safety-shrink-checkbox" className="privacy-checkbox-label">
                    <input
                      id="safety-shrink-checkbox"
                      type="checkbox"
                      className="privacy-checkbox"
                      checked={safetyShrink}
                      onChange={(e) => setSafetyShrink(e.target.checked)}
                      disabled={isBusy}
                    />
                    <span className="privacy-checkbox-text">
                      <strong className="privacy-checkbox-title">
                        ✂️ Safety Shrink (%1,5 Kenar Güvenlik Kırpması)
                      </strong>
                      <small className="option-hint">
                        Perspektif düzeltme sırasında belge kenarlarında kalabilecek koyu masa/arka
                        plan çizgilerini otomatik eler (Gagan vd., 2026).
                      </small>
                    </span>
                  </label>
                </div>
              </div>

              <div className="action-buttons">
                <button
                  type="button"
                  className={`convert-button ${!isBusy && corners ? 'active' : 'disabled'}`}
                  onClick={handleRunScan}
                  disabled={isBusy || !corners}
                >
                  {busyStage === 'preparing'
                    ? 'Görsel Hazırlanıyor...'
                    : busyStage === 'detecting'
                      ? 'Sınırlar Algılanıyor...'
                      : busyStage === 'scanning'
                        ? 'Perspektif Düzeltiliyor ve İyileştiriliyor...'
                        : '✨ Belgeyi Tara ve Üst Verisiz Oluştur'}
                </button>

                {isBusy && (
                  <button type="button" className="cancel-button" onClick={handleCancel}>
                    İptal Et
                  </button>
                )}
              </div>
            </>
          )}

          {scanResult && (
            <div className="output-preview-card studio-result-card">
              <div className="output-preview-meta">
                <span className="output-file-name">✅ {scanResult.fileName}</span>
                <span className="badge">
                  {formatBytes(scanResult.size)} · {scanResult.width}×{scanResult.height} px
                </span>
              </div>

              <div className="studio-compare-tabs" role="tablist" aria-label="Önizleme modu">
                <button
                  type="button"
                  role="tab"
                  aria-selected={compareTab === 'after'}
                  className={`studio-tab-btn ${compareTab === 'after' ? 'is-active' : ''}`}
                  onClick={() => setCompareTab('after')}
                >
                  Taranmış Sonuç
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={compareTab === 'split'}
                  className={`studio-tab-btn ${compareTab === 'split' ? 'is-active' : ''}`}
                  onClick={() => setCompareTab('split')}
                >
                  Öncesi / Sonrası
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={compareTab === 'before'}
                  className={`studio-tab-btn ${compareTab === 'before' ? 'is-active' : ''}`}
                  onClick={() => setCompareTab('before')}
                >
                  Orijinal Fotoğraf
                </button>
              </div>

              {compareTab === 'after' && (
                <img
                  src={scanResult.previewUrl}
                  alt="Akıllı tarama sonrası belge çıktısı"
                  className="studio-result-image"
                />
              )}

              {compareTab === 'before' && preparedDoc && (
                <img
                  src={preparedDoc.previewUrl}
                  alt="Orijinal belge fotoğrafı"
                  className="studio-result-image"
                />
              )}

              {compareTab === 'split' && preparedDoc && (
                <div className="studio-split-grid">
                  <figure className="studio-split-figure">
                    <figcaption>Öncesi (Orijinal)</figcaption>
                    <img src={preparedDoc.previewUrl} alt="Orijinal fotoğraf" />
                  </figure>
                  <figure className="studio-split-figure">
                    <figcaption>Sonrası (OpenCV.wasm)</figcaption>
                    <img src={scanResult.previewUrl} alt="Taranmış çıktı" />
                  </figure>
                </div>
              )}

              {scanResult.mimeType === 'application/pdf' && (
                <a
                  href={scanResult.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="preview-pdf-link"
                >
                  📄 Temiz PDF Belgesini Yeni Sekmede Önizle
                </a>
              )}

              <OutputVerificationPanel
                auditDiff={scanResult.auditDiff}
                outputAudit={scanResult.outputAudit}
                telemetry={scanResult.telemetry}
              />

              <div className="output-actions">
                <button type="button" className="redownload-button" onClick={handleDownloadResult}>
                  İndir / Paylaş
                </button>
                <button type="button" className="reset-button" onClick={handleReset}>
                  Yeni Belge Tara
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <footer className="converter-footer">
        🔒 Sıfır Veri Çıkışı (Zero-Upload): OpenCV.wasm görüntü işleme, perspektif düzeltme ve üst
        veri temizliği tamamen cihazınızın Web Worker belleğinde çalışır.
      </footer>
    </section>
  );
}

export default DocumentStudio;
