import { useState, useRef, useEffect, useCallback } from 'react';
import {
  ENGINE_LABELS,
  LARGE_FILE_WARNING_BYTES,
  formatBytes,
  resolveFileConfig,
} from '../utils/formats';
import { deliverConvertedBlob } from '../utils/download';
import { addHistoryEntry, isHistoryEnabled } from '../utils/historyStore';
import {
  cancelFFmpeg,
  convertWithFFmpeg,
  ensureFFmpegLoaded,
  isFFmpegLoaded,
} from '../engines/ffmpegEngine';
import { convertWithCanvas } from '../engines/canvasEngine';
import { convertWithHeic } from '../engines/heicEngine';
import {
  convertWithPdf,
  ensurePdfEngineLoaded,
  isPdfEngineLoaded,
} from '../engines/pdfEngine';
import './Converter.css';

const QUALITY_FORMATS = new Set(['jpg', 'jpeg', 'webp']);
const AUDIO_BITRATE_FORMATS = new Set(['mp3', 'aac', 'ogg', 'm4a']);

const Converter = () => {
  const [file, setFile] = useState(null);
  const [sourceFormat, setSourceFormat] = useState('');
  const [normalizedSourceFormat, setNormalizedSourceFormat] = useState('');
  const [requiredEngine, setRequiredEngine] = useState(null);
  const [engineReady, setEngineReady] = useState(false);
  const [engineLoading, setEngineLoading] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadingMsg, setLoadingMsg] = useState('');

  const [allowedFormats, setAllowedFormats] = useState([]);
  const [selectedOutput, setSelectedOutput] = useState('');

  // Dönüşüm ve gizlilik ayarları
  const [quality, setQuality] = useState(90);
  const [pdfScale, setPdfScale] = useState(2);
  const [gifFps, setGifFps] = useState(10);
  const [gifWidth, setGifWidth] = useState(480);
  const [audioBitrate, setAudioBitrate] = useState('192k');
  const [stripMetadata, setStripMetadata] = useState(true);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Önizleme ve tekrar indirme için son çıktı
  const [outputResult, setOutputResult] = useState(null);

  const abortControllerRef = useRef(null);
  const loadTokenRef = useRef(0);
  const fileInputRef = useRef(null);

  const revokeOutputPreview = useCallback((result) => {
    if (result?.url) {
      URL.revokeObjectURL(result.url);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      revokeOutputPreview(outputResult);
    };
  }, [outputResult, revokeOutputPreview]);

  const prepareEngine = useCallback(async (engineType) => {
    const token = ++loadTokenRef.current;
    setRequiredEngine(engineType);
    setErrorMsg('');

    if (engineType === 'canvas') {
      setEngineReady(true);
      setEngineLoading(false);
      setLoadProgress(100);
      setLoadingMsg('Görsel Motoru Hazır (HTML5 Canvas — Otomatik EXIF Temizliği)');
      return;
    }

    if (engineType === 'heic2any') {
      setEngineReady(true);
      setEngineLoading(false);
      setLoadProgress(100);
      setLoadingMsg('Apple HEIC Motoru Hazır (WASM — Otomatik EXIF Temizliği)');
      return;
    }

    if (engineType === 'ffmpeg') {
      if (isFFmpegLoaded()) {
        setEngineReady(true);
        setEngineLoading(false);
        setLoadProgress(100);
        setLoadingMsg('Medya Motoru Hazır (FFmpeg.wasm — Yerel)');
        return;
      }

      setEngineReady(false);
      setEngineLoading(true);
      setLoadProgress(0);
      setLoadingMsg('Yerel FFmpeg.wasm motoru hazırlanıyor...');

      try {
        const { mode } = await ensureFFmpegLoaded({
          onProgress: (pct) => {
            if (loadTokenRef.current === token) {
              setLoadProgress(pct);
            }
          },
        });
        if (loadTokenRef.current !== token) return;
        setEngineReady(true);
        setLoadingMsg(
          mode === 'mt'
            ? 'Medya Motoru Hazır (FFmpeg Çoklu Çekirdek — Yerel) 🚀'
            : 'Medya Motoru Hazır (FFmpeg Tek Çekirdek — Yerel) ⚡'
        );
      } catch (err) {
        if (loadTokenRef.current !== token) return;
        setEngineReady(false);
        setLoadingMsg('');
        setErrorMsg(`FFmpeg motoru yüklenemedi: ${err.message || 'Bilinmeyen hata'}`);
      } finally {
        if (loadTokenRef.current === token) {
          setEngineLoading(false);
        }
      }
      return;
    }

    if (engineType === 'pdfjs') {
      if (isPdfEngineLoaded()) {
        setEngineReady(true);
        setEngineLoading(false);
        setLoadProgress(100);
        setLoadingMsg('PDF & ZIP Motoru Hazır 📄');
        return;
      }

      setEngineReady(false);
      setEngineLoading(true);
      setLoadProgress(0);
      setLoadingMsg('PDF & ZIP motoru yükleniyor...');

      try {
        await ensurePdfEngineLoaded();
        if (loadTokenRef.current !== token) return;
        setEngineReady(true);
        setLoadProgress(100);
        setLoadingMsg('PDF & ZIP Motoru Hazır 📄');
      } catch (err) {
        if (loadTokenRef.current !== token) return;
        setEngineReady(false);
        setLoadingMsg('');
        setErrorMsg(`PDF motoru yüklenemedi: ${err.message || 'Kütüphane dosyaları bulunamadı'}`);
      } finally {
        if (loadTokenRef.current === token) {
          setEngineLoading(false);
        }
      }
    }
  }, []);

  const selectFile = useCallback(
    (selectedFile) => {
      if (!selectedFile) return;

      const resolved = resolveFileConfig(selectedFile);
      if (!resolved) {
        setErrorMsg(
          `"${selectedFile.name}" dosya türü desteklenmiyor. Video, ses, görsel (HEIC dahil) veya PDF dosyası seçebilirsiniz.`
        );
        return;
      }

      setOutputResult((prev) => {
        revokeOutputPreview(prev);
        return null;
      });
      setFile(selectedFile);
      setSourceFormat(resolved.sourceFormat);
      setNormalizedSourceFormat(resolved.normalizedSourceFormat || resolved.sourceFormat);
      setAllowedFormats(resolved.allowedFormats);
      setSelectedOutput(resolved.allowedFormats[0] || '');
      setProcessing(false);
      setProgress(0);
      setStatus('');
      setErrorMsg('');

      prepareEngine(resolved.engine);
    },
    [prepareEngine, revokeOutputPreview]
  );

  const handleFileInputChange = (e) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      selectFile(selectedFile);
    }
    e.target.value = '';
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    if (!processing) setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (processing) return;
    const droppedFile = e.dataTransfer?.files?.[0];
    if (droppedFile) {
      selectFile(droppedFile);
    }
  };

  const handleCancel = () => {
    if (!processing) return;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setProcessing(false);
    setStatus('Cancelled');
    setProgress(0);

    if (requiredEngine === 'ffmpeg') {
      cancelFFmpeg();
      prepareEngine('ffmpeg');
    }
  };

  const isSameFormat = Boolean(
    normalizedSourceFormat && selectedOutput === normalizedSourceFormat
  );
  const isRasterEngine =
    requiredEngine === 'canvas' || requiredEngine === 'heic2any' || requiredEngine === 'pdfjs';
  const effectiveStripMetadata = isRasterEngine ? true : stripMetadata;

  const convertFile = async () => {
    if (!file || !selectedOutput || !requiredEngine || processing) return;

    setProcessing(true);
    setProgress(0);
    setStatus('Processing');
    setErrorMsg('');
    setOutputResult((prev) => {
      revokeOutputPreview(prev);
      return null;
    });

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const options = {
      quality: quality / 100,
      pdfScale,
      gifFps,
      gifWidth,
      audioBitrate,
      stripMetadata: effectiveStripMetadata,
      sameFormat: isSameFormat,
    };

    try {
      let result;

      if (requiredEngine === 'ffmpeg') {
        result = await convertWithFFmpeg(file, selectedOutput, options, setProgress);
      } else if (requiredEngine === 'canvas') {
        result = await convertWithCanvas(
          file,
          selectedOutput,
          options,
          setProgress,
          controller.signal
        );
      } else if (requiredEngine === 'heic2any') {
        result = await convertWithHeic(
          file,
          selectedOutput,
          options,
          setProgress,
          controller.signal
        );
      } else if (requiredEngine === 'pdfjs') {
        result = await convertWithPdf(file, selectedOutput, options, setProgress, controller.signal);
      } else {
        throw new Error('Geçersiz dönüştürme motoru.');
      }

      if (controller.signal.aborted) {
        return;
      }

      const previewUrl = URL.createObjectURL(result.blob);
      const nextOutput = {
        blob: result.blob,
        url: previewUrl,
        fileName: result.outputFileName,
        mimeType: result.mimeType,
        size: result.blob.size,
        pageCount: result.pageCount,
      };
      setOutputResult(nextOutput);

      if (isHistoryEnabled()) {
        try {
          await addHistoryEntry({
            fileName: file.name,
            sourceFormat,
            targetFormat:
              result.mimeType === 'application/zip' ? `${selectedOutput} (zip)` : selectedOutput,
            inputSize: file.size,
            outputSize: result.blob.size,
            engine: requiredEngine,
          });
        } catch (historyError) {
          console.warn('Yerel işlem geçmişi kaydedilemedi:', historyError);
        }
      }

      setStatus('Downloading');
      await deliverConvertedBlob(result.blob, result.outputFileName);
      setProgress(100);
      setStatus('Done');
    } catch (error) {
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        setStatus('Cancelled');
        return;
      }
      console.error('Dönüştürme hatası:', error);
      setStatus('Error');
      setErrorMsg(error?.message || 'İşlem sırasında beklenmeyen bir hata oluştu.');
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setProcessing(false);
      }
    }
  };

  const handleRedownload = async () => {
    if (!outputResult) return;
    try {
      await deliverConvertedBlob(outputResult.blob, outputResult.fileName);
    } catch (err) {
      setErrorMsg(`Dosya indirilemedi: ${err.message}`);
    }
  };

  const resetConverter = () => {
    if (processing) handleCancel();
    setOutputResult((prev) => {
      revokeOutputPreview(prev);
      return null;
    });
    setFile(null);
    setSourceFormat('');
    setNormalizedSourceFormat('');
    setRequiredEngine(null);
    setEngineReady(false);
    setEngineLoading(false);
    setLoadProgress(0);
    setLoadingMsg('');
    setAllowedFormats([]);
    setSelectedOutput('');
    setStatus('');
    setProgress(0);
    setErrorMsg('');
  };

  const isLargeFile = file && file.size > LARGE_FILE_WARNING_BYTES;
  const showQualityOption =
    (requiredEngine === 'canvas' || requiredEngine === 'heic2any' || requiredEngine === 'pdfjs') &&
    QUALITY_FORMATS.has(selectedOutput);
  const showPdfScaleOption = requiredEngine === 'pdfjs';
  const showGifOptions = requiredEngine === 'ffmpeg' && selectedOutput === 'gif';
  const showAudioBitrateOption =
    requiredEngine === 'ffmpeg' && AUDIO_BITRATE_FORMATS.has(selectedOutput);

  const canConvert = Boolean(file && selectedOutput && engineReady && !engineLoading && !processing);

  return (
    <section className="converter-container" aria-labelledby="converter-heading">
      {file && (
        <button
          type="button"
          className="change-file-button"
          onClick={resetConverter}
          aria-label="Seçili dosyayı kaldır"
          title="Dosyayı kaldır"
        >
          ✕
        </button>
      )}

      <h1 id="converter-heading" className="converter-title">
        Gizlilik Korumalı Belge İşleme ve Dönüştürücü
      </h1>
      <p className="converter-subtitle">
        PDF, görsel (HEIC dahil), ses ve video dosyalarını sıfır sunucu yüklemesiyle cihazınızda
        dönüştürün; EXIF ve üst verileri otomatik temizleyin.
      </p>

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

      {!file && (
        <div
          className={`file-dropzone ${isDragging ? 'dragging' : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          aria-label="Dosya seçmek için tıklayın veya buraya sürükleyip bırakın"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <input
            ref={fileInputRef}
            id="file-upload-input"
            type="file"
            className="file-input-hidden"
            onChange={handleFileInputChange}
            disabled={processing}
          />
          <div className="dropzone-icon" aria-hidden="true">
            📁
          </div>
          <p className="dropzone-title">
            {isDragging ? 'Dosyayı buraya bırakın' : 'Dosya seçin veya sürükleyip bırakın'}
          </p>
          <p className="dropzone-hint">
            PDF, PNG, JPG, WebP, HEIC/HEIF, MP4, MKV, MOV, WebM, MP3, WAV, FLAC
          </p>
          <span className="dropzone-cta">Dosya Seç</span>
        </div>
      )}

      {file && (
        <div className="processing-zone">
          <div className="file-info">
            <div className="file-info-main">
              <span className="file-info-label">Seçilen Dosya</span>
              <strong className="file-name">{file.name}</strong>
            </div>
            <div className="file-info-badges">
              <span className="badge">{formatBytes(file.size)}</span>
              {requiredEngine && (
                <span className="badge badge-engine">{ENGINE_LABELS[requiredEngine]}</span>
              )}
            </div>
          </div>

          {isLargeFile && (
            <div className="alert-banner alert-warning" role="note">
              <span>
                ⚡ Büyük dosya uyarısı ({formatBytes(file.size)}): Tarayıcı RAM sınırları nedeniyle
                işlem uzun sürebilir veya bellek dolabilir.
              </span>
            </div>
          )}

          <div className="format-selector-wrapper">
            <label htmlFor="target-format-select" className="format-label">
              Hedef Format
            </label>
            <select
              id="target-format-select"
              className="format-select"
              value={selectedOutput}
              onChange={(e) => {
                const nextFormat = e.target.value;
                setSelectedOutput(nextFormat);
                if (normalizedSourceFormat && nextFormat === normalizedSourceFormat) {
                  setStripMetadata(true);
                }
                if (status === 'Done' || status === 'Error' || status === 'Cancelled') {
                  setStatus('');
                  setProgress(0);
                }
              }}
              disabled={processing}
            >
              {allowedFormats.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {fmt === normalizedSourceFormat
                    ? `${fmt.toUpperCase()} (Aynı Format — Üst Veri Temizle)`
                    : fmt.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          <div className="options-panel">
            <div className="option-row option-row-privacy">
              <label htmlFor="strip-metadata-checkbox" className="privacy-checkbox-label">
                <input
                  id="strip-metadata-checkbox"
                  type="checkbox"
                  className="privacy-checkbox"
                  checked={effectiveStripMetadata}
                  onChange={(e) => setStripMetadata(e.target.checked)}
                  disabled={processing || isRasterEngine}
                />
                <span className="privacy-checkbox-text">
                  <strong className="privacy-checkbox-title">
                    🛡️ Üst Verileri (Metadata / EXIF) Otomatik Temizle
                  </strong>
                  <small className="option-hint">
                    {isRasterEngine
                      ? 'Görsel ve PDF yeniden işleme sırasında EXIF, GPS ve cihaz bilgileri otomatik olarak temizlenir.'
                      : 'GPS, cihaz bilgisi, oluşturma tarihi ve ID3 üst verilerini çıktı dosyasından arındırır.'}
                  </small>
                </span>
              </label>
              {isSameFormat && (
                <span className="badge badge-privacy">Üst Veri Temizleme Modu</span>
              )}
            </div>

            {showQualityOption && (
              <div className="option-row">
                <label htmlFor="quality-range" className="option-label">
                  Görsel Kalitesi: <strong>%{quality}</strong>
                </label>
                <input
                  id="quality-range"
                  type="range"
                  min="20"
                  max="100"
                  step="5"
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  disabled={processing}
                />
              </div>
            )}

            {showPdfScaleOption && (
              <div className="option-row">
                <label htmlFor="pdf-scale-select" className="option-label">
                  PDF Çözünürlük Ölçeği
                </label>
                <select
                  id="pdf-scale-select"
                  className="option-select"
                  value={pdfScale}
                  onChange={(e) => setPdfScale(Number(e.target.value))}
                  disabled={processing}
                >
                  <option value={1}>1x (Hızlı / Düşük Boyut)</option>
                  <option value={1.5}>1.5x (Dengeli)</option>
                  <option value={2}>2x (Yüksek Çözünürlük)</option>
                </select>
              </div>
            )}

            {showGifOptions && (
              <>
                <div className="option-row">
                  <label htmlFor="gif-fps-select" className="option-label">
                    GIF Kare Hızı (FPS)
                  </label>
                  <select
                    id="gif-fps-select"
                    className="option-select"
                    value={gifFps}
                    onChange={(e) => setGifFps(Number(e.target.value))}
                    disabled={processing}
                  >
                    <option value={8}>8 FPS (Küçük Boyut)</option>
                    <option value={10}>10 FPS (Standart)</option>
                    <option value={15}>15 FPS (Akıcı)</option>
                  </select>
                </div>
                <div className="option-row">
                  <label htmlFor="gif-width-select" className="option-label">
                    GIF Genişliği
                  </label>
                  <select
                    id="gif-width-select"
                    className="option-select"
                    value={gifWidth}
                    onChange={(e) => setGifWidth(Number(e.target.value))}
                    disabled={processing}
                  >
                    <option value={320}>320 px</option>
                    <option value={480}>480 px</option>
                    <option value={640}>640 px</option>
                  </select>
                </div>
              </>
            )}

            {showAudioBitrateOption && (
              <div className="option-row">
                <label htmlFor="audio-bitrate-select" className="option-label">
                  Ses Kalitesi (Bitrate)
                </label>
                <select
                  id="audio-bitrate-select"
                  className="option-select"
                  value={audioBitrate}
                  onChange={(e) => setAudioBitrate(e.target.value)}
                  disabled={processing}
                >
                  <option value="128k">128 kbps (Standart)</option>
                  <option value="192k">192 kbps (Yüksek)</option>
                  <option value="320k">320 kbps (Maksimum)</option>
                </select>
              </div>
            )}
          </div>

          {engineLoading && (
            <div className="engine-load-status" role="status">
              <p className="load-percentage">
                {requiredEngine === 'ffmpeg' && loadProgress > 0
                  ? `Yerel Sistem Motoru Yükleniyor: %${loadProgress}`
                  : 'Yerel Sistem Motoru Hazırlanıyor...'}
              </p>
              <div className="load-progress-bar-wrapper">
                <div
                  className={`load-progress-bar ${loadProgress === 0 ? 'indeterminate' : ''}`}
                  style={loadProgress > 0 ? { width: `${loadProgress}%` } : undefined}
                />
              </div>
              <small className="load-note">
                Yerel WebAssembly motoru bir kez yüklendikten sonra oturum boyunca tekrar indirilmez
                ve önbellekten çevrimdışı çalışır.
              </small>
            </div>
          )}

          {loadingMsg && !engineLoading && (
            <p className="loading-message" role="status">
              {loadingMsg}
            </p>
          )}

          <div className="action-buttons">
            <button
              type="button"
              className={`convert-button ${canConvert ? 'active' : 'disabled'}`}
              onClick={convertFile}
              disabled={!canConvert}
            >
              {processing
                ? isSameFormat
                  ? `Temizleniyor... %${progress}`
                  : `Dönüştürülüyor... %${progress}`
                : isSameFormat
                  ? 'Üst Verileri Temizle ve İndir'
                  : 'Dönüştürmeyi Başlat'}
            </button>

            {processing && (
              <button type="button" className="cancel-button" onClick={handleCancel}>
                İptal Et
              </button>
            )}
          </div>

          {status && (
            <div className="operation-status-wrapper" role="status" aria-live="polite">
              <p className={`status-text status-${status.toLowerCase()}`}>
                {status === 'Processing' &&
                  (isSameFormat
                    ? `Üst veriler temizleniyor... %${progress}`
                    : `Dönüştürülüyor... %${progress}`)}
                {status === 'Downloading' && 'Dosya hazırlanıyor ve indiriliyor...'}
                {status === 'Done' &&
                  (isSameFormat
                    ? '✅ Üst veri temizleme tamamlandı!'
                    : '✅ Dönüştürme tamamlandı!')}
                {status === 'Cancelled' && 'İşlem kullanıcı tarafından iptal edildi.'}
                {status === 'Error' && '❌ İşlem başarısız oldu.'}
              </p>

              {(status === 'Processing' || status === 'Downloading') && (
                <div className="operation-progress-bar-wrapper">
                  <div
                    className="operation-progress-bar processing"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {outputResult && status === 'Done' && (
            <div className="output-preview-card">
              <div className="output-preview-meta">
                <span className="output-file-name">{outputResult.fileName}</span>
                <span className="badge">
                  {formatBytes(outputResult.size)}
                  {outputResult.pageCount > 1 ? ` · ${outputResult.pageCount} sayfa (ZIP)` : ''}
                </span>
              </div>

              {outputResult.mimeType.startsWith('image/') && (
                <img
                  src={outputResult.url}
                  alt="İşlenen görsel önizlemesi"
                  className="preview-media preview-image"
                />
              )}
              {outputResult.mimeType.startsWith('audio/') && (
                <audio controls src={outputResult.url} className="preview-media preview-audio" />
              )}
              {outputResult.mimeType.startsWith('video/') && (
                <video controls src={outputResult.url} className="preview-media preview-video" />
              )}

              <div className="output-actions">
                <button type="button" className="redownload-button" onClick={handleRedownload}>
                  Tekrar İndir / Paylaş
                </button>
                <button type="button" className="reset-button" onClick={resetConverter}>
                  Yeni Dosya İşle
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <footer className="converter-footer">
        🔒 Sıfır Veri Çıkışı (Zero-Upload): Tüm WebAssembly işlemleri cihazınızın yerel belleğinde
        gerçekleşir; üst veriler (EXIF/GPS/ID3) otomatik temizlenir ve dış sunuculara dosya
        gönderilmez.
      </footer>
    </section>
  );
};

export default Converter;
