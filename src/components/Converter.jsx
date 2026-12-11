import { useState, useRef, useEffect, useCallback } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FileText,
  FolderUp,
  Lock,
  Plus,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  ENGINE_LABELS,
  LARGE_FILE_WARNING_BYTES,
  formatBytes,
  isImageFile,
  isPdfFile,
  resolveFileConfig,
} from '../utils/formats';
import { isJpegInput } from '../utils/jpegLosslessSanitizer';
import { buildVideoOptionSets, probeVideoFile } from '../utils/videoProbe';
import { deliverConvertedBlob } from '../utils/download';
import { HISTORY_UPDATED_EVENT } from '../utils/conversionPopup';
import { addHistoryEntry, isHistoryEnabled } from '../utils/historyStore';
import { compareMetadataReports, inspectFileMetadata } from '../utils/metadataInspector';
import { createPipelineTelemetry } from '../utils/telemetry';
import {
  cancelFFmpeg,
  convertWithFFmpeg,
  ensureFFmpegLoaded,
  isFFmpegLoaded,
} from '../engines/ffmpegEngine';
import { convertWithCanvas } from '../engines/canvasEngine';
import { convertWithHeic } from '../engines/heicEngine';
import { convertImagesToPdf } from '../engines/imageToPdfEngine';
import {
  convertWithPdf,
  ensurePdfEngineLoaded,
  isPdfEngineLoaded,
} from '../engines/pdfEngine';
import { sanitizePdfFile } from '../engines/pdfSanitizeEngine';
import { InputMetadataAudit, OutputVerificationPanel } from './MetadataAuditPanel';
import './Converter.css';

const QUALITY_FORMATS = new Set(['jpg', 'jpeg', 'webp']);
const AUDIO_BITRATE_FORMATS = new Set(['mp3', 'aac', 'ogg', 'm4a']);
const VIDEO_OUTPUT_FORMATS = new Set(['mp4', 'mkv', 'mov', 'avi', 'flv', 'wmv', 'webm']);

function getErrorMessage(error, fallback) {
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  if (typeof error?.message === 'string' && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
}

const Converter = ({ onStateChange }) => {
  const [files, setFiles] = useState([]);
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
  const [pdfPageSize, setPdfPageSize] = useState('a4');
  const [pdfSanitizeMode, setPdfSanitizeMode] = useState('rewrite');
  const [gifFps, setGifFps] = useState(10);
  const [gifWidth, setGifWidth] = useState(480);
  const [audioBitrate, setAudioBitrate] = useState('192k');
  const [videoResolution, setVideoResolution] = useState('original');
  const [videoFps, setVideoFps] = useState('original');
  const [videoCompression, setVideoCompression] = useState('original');
  const [muteAudio, setMuteAudio] = useState(false);
  const [videoProbe, setVideoProbe] = useState(null);
  const [stripMetadata, setStripMetadata] = useState(true);

  // Girdi üst veri denetim durumu
  const [inputAudit, setInputAudit] = useState({ loading: false, report: null });

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Önizleme ve tekrar indirme için son çıktı
  const [outputResult, setOutputResult] = useState(null);

  const abortControllerRef = useRef(null);
  const loadTokenRef = useRef(0);
  const auditTokenRef = useRef(0);
  const videoProbeTokenRef = useRef(0);
  const fileInputRef = useRef(null);
  const addImagesInputRef = useRef(null);

  const file = files[0] || null;
  const isMultiImageMode = files.length > 1;
  const isImageSource = Boolean(file && isImageFile(file));
  const isPdfSource = Boolean(!isMultiImageMode && file && isPdfFile(file));
  const isImageToPdf = Boolean(isImageSource && selectedOutput === 'pdf');
  const isPdfSanitize = Boolean(isPdfSource && selectedOutput === 'pdf');
  const effectiveEngine = isImageToPdf
    ? 'img2pdf'
    : isPdfSanitize
      ? 'pdfSanitize'
      : requiredEngine;

  const revokeOutputPreview = useCallback((result) => {
    if (result?.url) {
      URL.revokeObjectURL(result.url);
    }
  }, []);

  useEffect(() => {
    return () => {
      auditTokenRef.current += 1;
      videoProbeTokenRef.current += 1;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const runVideoProbe = useCallback(async (selectedFile, sourceExt) => {
    const token = ++videoProbeTokenRef.current;
    setVideoResolution('original');
    setVideoFps('original');
    setVideoCompression('original');
    setMuteAudio(false);

    if (!selectedFile || !VIDEO_OUTPUT_FORMATS.has(sourceExt)) {
      setVideoProbe(null);
      return;
    }

    setVideoProbe(null);
    try {
      const info = await probeVideoFile(selectedFile);
      if (videoProbeTokenRef.current === token) {
        setVideoProbe(info);
      }
    } catch {
      if (videoProbeTokenRef.current === token) {
        setVideoProbe(null);
      }
    }
  }, []);

  const runInputAudit = useCallback(async (selectedFile) => {
    const token = ++auditTokenRef.current;
    if (!selectedFile) {
      setInputAudit({ loading: false, report: null });
      return;
    }

    setInputAudit({ loading: true, report: null });
    try {
      const report = await inspectFileMetadata(selectedFile);
      if (auditTokenRef.current === token) {
        setInputAudit({ loading: false, report });
      }
    } catch (err) {
      console.warn('Üst veri ön analizi tamamlanamadı:', err);
      if (auditTokenRef.current === token) {
        setInputAudit({ loading: false, report: null });
      }
    }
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

    if (engineType === 'img2pdf') {
      setEngineReady(true);
      setEngineLoading(false);
      setLoadProgress(100);
      setLoadingMsg('Görsel → PDF Motoru Hazır (Yerel PDF Oluşturucu — Otomatik EXIF Temizliği)');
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
            ? 'Medya Motoru Hazır (FFmpeg Çoklu Çekirdek — Yerel)'
            : 'Medya Motoru Hazır (FFmpeg Tek Çekirdek — Yerel)'
        );
      } catch (err) {
        if (loadTokenRef.current !== token) return;
        setEngineReady(false);
        setLoadingMsg('');
        setErrorMsg(`FFmpeg motoru yüklenemedi: ${getErrorMessage(err, 'Bilinmeyen hata')}`);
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
        setLoadingMsg('PDF & ZIP Motoru Hazır');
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
        setLoadingMsg('PDF & ZIP Motoru Hazır');
      } catch (err) {
        if (loadTokenRef.current !== token) return;
        setEngineReady(false);
        setLoadingMsg('');
        setErrorMsg(`PDF motoru yüklenemedi: ${getErrorMessage(err, 'Kütüphane dosyaları bulunamadı')}`);
      } finally {
        if (loadTokenRef.current === token) {
          setEngineLoading(false);
        }
      }
    }
  }, []);

  const selectSingleFile = useCallback(
    (selectedFile, preferredOutput = '') => {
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
      setFiles([selectedFile]);
      setSourceFormat(resolved.sourceFormat);
      setNormalizedSourceFormat(resolved.normalizedSourceFormat || resolved.sourceFormat);
      setAllowedFormats(resolved.allowedFormats);
      const nextOutput =
        preferredOutput && resolved.allowedFormats.includes(preferredOutput)
          ? preferredOutput
          : resolved.allowedFormats[0] || '';
      setSelectedOutput(nextOutput);
      setProcessing(false);
      setProgress(0);
      setStatus('');
      setErrorMsg('');

      prepareEngine(resolved.engine);
      runInputAudit(selectedFile);
      runVideoProbe(selectedFile, resolved.normalizedSourceFormat || resolved.sourceFormat);
    },
    [prepareEngine, revokeOutputPreview, runInputAudit, runVideoProbe]
  );

  const selectFiles = useCallback(
    (fileList) => {
      const selected = Array.from(fileList || []).filter(Boolean);
      if (selected.length === 0) return;

      if (selected.length === 1) {
        selectSingleFile(selected[0]);
        return;
      }

      const invalidFile = selected.find((item) => !isImageFile(item));
      if (invalidFile) {
        setErrorMsg(
          `"${invalidFile.name}" bir görsel dosyası değil. Birden fazla dosya seçimi yalnızca görselleri tek bir PDF belgesinde birleştirmek için desteklenir.`
        );
        return;
      }

      auditTokenRef.current += 1;
      setInputAudit({ loading: false, report: null });
      setOutputResult((prev) => {
        revokeOutputPreview(prev);
        return null;
      });
      setFiles(selected);
      setSourceFormat('görsel');
      setNormalizedSourceFormat('');
      setAllowedFormats(['pdf']);
      setSelectedOutput('pdf');
      setProcessing(false);
      setProgress(0);
      setStatus('');
      setErrorMsg('');

      prepareEngine('img2pdf');
    },
    [prepareEngine, revokeOutputPreview, selectSingleFile]
  );

  const appendImagesForPdf = useCallback(
    (fileList) => {
      const incoming = Array.from(fileList || []).filter(Boolean);
      if (incoming.length === 0) return;

      const validImages = incoming.filter((item) => isImageFile(item));
      const invalidCount = incoming.length - validImages.length;

      if (validImages.length === 0) {
        setErrorMsg('PDF belgesine yalnızca görsel dosyaları (PNG, JPG, WebP, BMP, AVIF, GIF, HEIC) eklenebilir.');
        return;
      }

      auditTokenRef.current += 1;
      setInputAudit({ loading: false, report: null });
      setOutputResult((prev) => {
        revokeOutputPreview(prev);
        return null;
      });
      setFiles((prev) => [...prev, ...validImages]);
      setSourceFormat('görsel');
      setNormalizedSourceFormat('');
      setAllowedFormats(['pdf']);
      setSelectedOutput('pdf');
      setStatus('');
      setProgress(0);
      setErrorMsg(
        invalidCount > 0
          ? `${invalidCount} desteklenmeyen dosya atlandı; ${validImages.length} görsel PDF listesine eklendi.`
          : ''
      );

      prepareEngine('img2pdf');
    },
    [prepareEngine, revokeOutputPreview]
  );

  const moveImage = (index, direction) => {
    if (processing) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= files.length) return;
    setFiles((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    if (status === 'Done' || status === 'Error' || status === 'Cancelled') {
      setStatus('');
      setProgress(0);
    }
  };

  const removeImageAt = (index) => {
    if (processing) return;
    const next = files.filter((_, i) => i !== index);
    if (next.length === 0) {
      resetConverter();
      return;
    }
    if (next.length === 1) {
      selectSingleFile(next[0], 'pdf');
      return;
    }
    setOutputResult((prev) => {
      revokeOutputPreview(prev);
      return null;
    });
    setFiles(next);
    setStatus('');
    setProgress(0);
  };

  const handleFileInputChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      selectFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleAddImagesInputChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      appendImagesForPdf(e.target.files);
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
    const droppedFiles = e.dataTransfer?.files;
    if (droppedFiles && droppedFiles.length > 0) {
      selectFiles(droppedFiles);
    }
  };

  const handleProcessingZoneDrop = (e) => {
    if (!isImageToPdf || processing) return;
    e.preventDefault();
    setIsDragging(false);
    const droppedFiles = e.dataTransfer?.files;
    if (droppedFiles && droppedFiles.length > 0) {
      appendImagesForPdf(droppedFiles);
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

    if (effectiveEngine === 'ffmpeg') {
      cancelFFmpeg();
      prepareEngine('ffmpeg');
    }
  };

  const isSameFormat = Boolean(
    !isMultiImageMode && normalizedSourceFormat && selectedOutput === normalizedSourceFormat
  );
  const isPdfRewriteMode = isPdfSanitize && pdfSanitizeMode === 'rewrite';
  const isRasterEngine =
    effectiveEngine === 'canvas' ||
    effectiveEngine === 'heic2any' ||
    effectiveEngine === 'pdfjs' ||
    effectiveEngine === 'img2pdf' ||
    effectiveEngine === 'pdfSanitize';
  const effectiveStripMetadata = isRasterEngine ? true : stripMetadata;
  const effectiveEngineReady =
    effectiveEngine === 'img2pdf' || isPdfRewriteMode ? true : engineReady;
  const effectiveEngineLoading =
    effectiveEngine === 'img2pdf' || isPdfRewriteMode ? false : engineLoading;
  const totalInputSize = files.reduce((sum, item) => sum + (item?.size || 0), 0);

  useEffect(() => {
    if (typeof onStateChange !== 'function') return;
    onStateChange({
      hasFile: Boolean(file),
      fileName: file
        ? isMultiImageMode
          ? `${file.name} (+${files.length - 1} görsel)`
          : file.name
        : '',
      sourceFormat: isMultiImageMode ? 'görsel' : sourceFormat,
      targetFormat: selectedOutput,
      isSameFormat,
      processing,
      engineLoading: effectiveEngineLoading,
      loadProgress,
      progress,
      status,
      errorMsg,
    });
  }, [
    onStateChange,
    file,
    files.length,
    isMultiImageMode,
    sourceFormat,
    selectedOutput,
    isSameFormat,
    processing,
    effectiveEngineLoading,
    loadProgress,
    progress,
    status,
    errorMsg,
  ]);

  const videoOptionSets = buildVideoOptionSets(videoProbe);
  const effectiveVideoResolution = videoOptionSets.resolutionOptions.some(
    (opt) => opt.value === videoResolution
  )
    ? videoResolution
    : 'original';
  const effectiveVideoFps = videoOptionSets.fpsOptions.some((opt) => opt.value === videoFps)
    ? videoFps
    : 'original';
  const effectiveVideoCompression = videoOptionSets.compressionOptions.some(
    (opt) => opt.value === videoCompression
  )
    ? videoCompression
    : 'original';
  const selectedCompressionOption = videoOptionSets.compressionOptions.find(
    (opt) => opt.value === effectiveVideoCompression
  );
  const effectiveMuteAudio = videoOptionSets.hasAudio === false ? false : muteAudio;

  const convertFile = async () => {
    if (!file || !selectedOutput || !effectiveEngine || processing) return;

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
      pdfPageSize,
      pdfSanitizeMode,
      gifFps,
      gifWidth,
      audioBitrate,
      videoResolution: effectiveVideoResolution,
      videoFps: effectiveVideoFps,
      videoCompression: effectiveVideoCompression,
      videoMaxrateKbps: selectedCompressionOption?.maxrateKbps || 0,
      muteAudio: effectiveMuteAudio,
      stripMetadata: effectiveStripMetadata,
      sameFormat: isSameFormat,
    };

    const telemetry = createPipelineTelemetry({
      operation: isSameFormat ? 'sanitize' : 'convert',
      engine: effectiveEngine,
      mode: isPdfSanitize ? pdfSanitizeMode : null,
      sourceFormat: isMultiImageMode ? 'images' : sourceFormat,
      targetFormat: selectedOutput,
      inputSize: totalInputSize,
      fileName: file.name,
    });

    try {
      let beforeReport = inputAudit.report;
      if (!beforeReport && !isMultiImageMode) {
        beforeReport = await telemetry.measureStage('inspect_input', () =>
          inspectFileMetadata(file)
        );
      }

      if (controller.signal.aborted) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }

      const result = await telemetry.measureStage('process', async () => {
        if (effectiveEngine === 'img2pdf') {
          return convertImagesToPdf(files, options, setProgress, controller.signal);
        }
        if (effectiveEngine === 'pdfSanitize') {
          return sanitizePdfFile(file, options, setProgress, controller.signal);
        }
        if (effectiveEngine === 'ffmpeg') {
          return convertWithFFmpeg(file, selectedOutput, options, setProgress);
        }
        if (effectiveEngine === 'canvas') {
          return convertWithCanvas(
            file,
            selectedOutput,
            options,
            setProgress,
            controller.signal
          );
        }
        if (effectiveEngine === 'heic2any') {
          return convertWithHeic(
            file,
            selectedOutput,
            options,
            setProgress,
            controller.signal
          );
        }
        if (effectiveEngine === 'pdfjs') {
          return convertWithPdf(file, selectedOutput, options, setProgress, controller.signal);
        }
        throw new Error('Geçersiz dönüştürme motoru.');
      });

      if (controller.signal.aborted) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }

      let outputAudit = null;
      let auditDiff = null;
      if (result.mimeType !== 'application/zip') {
        try {
          outputAudit = await telemetry.measureStage('verify_output', () =>
            inspectFileMetadata(result.blob, {
              fileName: result.outputFileName,
              mimeType: result.mimeType,
            })
          );
          if (beforeReport?.supported && outputAudit?.supported) {
            auditDiff = compareMetadataReports(beforeReport, outputAudit);
            telemetry.setMetadataDiff(auditDiff);
          }
        } catch (auditErr) {
          console.warn('Çıktı üst veri doğrulaması atlandı:', auditErr);
        }
      }

      const telemetryRecord = telemetry.finalize({
        outputSize: result.blob.size,
        status: 'success',
      });

      const previewUrl = URL.createObjectURL(result.blob);
      const nextOutput = {
        blob: result.blob,
        url: previewUrl,
        fileName: result.outputFileName,
        mimeType: result.mimeType,
        size: result.blob.size,
        pageCount: result.pageCount,
        sanitizeMode: result.sanitizeMode,
        outputAudit,
        auditDiff,
        telemetry: telemetryRecord,
      };
      setOutputResult(nextOutput);

      if (isHistoryEnabled()) {
        try {
          await addHistoryEntry({
            fileName: isMultiImageMode
              ? `${file.name} (+${files.length - 1} görsel)`
              : file.name,
            sourceFormat: isMultiImageMode ? 'görsel' : sourceFormat,
            targetFormat:
              result.mimeType === 'application/zip' ? `${selectedOutput} (zip)` : selectedOutput,
            inputSize: totalInputSize,
            outputSize: result.blob.size,
            engine: effectiveEngine,
          });
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(HISTORY_UPDATED_EVENT));
          }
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
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        setStatus('Cancelled');
        return;
      }
      telemetry.finalize({ outputSize: 0, status: 'error' });
      console.error('Dönüştürme hatası:', error);
      setStatus('Error');
      setErrorMsg(getErrorMessage(error, 'İşlem sırasında beklenmeyen bir hata oluştu.'));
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
      setErrorMsg(`Dosya indirilemedi: ${getErrorMessage(err, 'Bilinmeyen hata')}`);
    }
  };

  const resetConverter = () => {
    if (processing) handleCancel();
    auditTokenRef.current += 1;
    videoProbeTokenRef.current += 1;
    setInputAudit({ loading: false, report: null });
    setVideoProbe(null);
    setVideoResolution('original');
    setVideoFps('original');
    setVideoCompression('original');
    setMuteAudio(false);
    setOutputResult((prev) => {
      revokeOutputPreview(prev);
      return null;
    });
    setFiles([]);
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

  const isLargeFile = totalInputSize > LARGE_FILE_WARNING_BYTES;
  const showPdfSanitizeModeOption = isPdfSanitize;
  const showQualityOption =
    ((effectiveEngine === 'canvas' ||
      effectiveEngine === 'heic2any' ||
      effectiveEngine === 'pdfjs') &&
      QUALITY_FORMATS.has(selectedOutput)) ||
    isImageToPdf ||
    (isPdfSanitize && pdfSanitizeMode === 'flatten');
  const showPdfScaleOption =
    effectiveEngine === 'pdfjs' || (isPdfSanitize && pdfSanitizeMode === 'flatten');
  const showPdfPageSizeOption = isImageToPdf;
  const showGifOptions = effectiveEngine === 'ffmpeg' && selectedOutput === 'gif';
  const showVideoOptions =
    effectiveEngine === 'ffmpeg' &&
    VIDEO_OUTPUT_FORMATS.has(selectedOutput) &&
    VIDEO_OUTPUT_FORMATS.has(normalizedSourceFormat);
  const hasCustomVideoTransform =
    effectiveVideoResolution !== 'original' ||
    effectiveVideoFps !== 'original' ||
    effectiveVideoCompression !== 'original';
  const showAudioBitrateOption =
    effectiveEngine === 'ffmpeg' && AUDIO_BITRATE_FORMATS.has(selectedOutput);

  const isLosslessJpegEligible = Boolean(
    files.length > 0 &&
      (selectedOutput === 'jpg' || selectedOutput === 'pdf') &&
      files.every((item) => isJpegInput(item))
  );
  const isLosslessJpegMode = isLosslessJpegEligible && quality >= 99;
  const showQualityBloatWarning = !isLosslessJpegMode && quality >= 95;

  const engineStatusMessage = isImageToPdf
    ? 'Görsel → PDF Motoru Hazır (Yerel PDF Oluşturucu — Otomatik EXIF Temizliği)'
    : isPdfSanitize
      ? pdfSanitizeMode === 'rewrite'
        ? 'PDF Arındırıcı Hazır (Yapısal Yeniden Yazım — Metin Korumalı, /Info + XMP + %%EOF Temizliği)'
        : 'PDF Arındırıcı Hazır (Tam Düzleştirme — Maksimum Gizlilik, Tüm Katmanlar Arındırılır)'
      : loadingMsg;

  const canConvert = Boolean(
    file && selectedOutput && effectiveEngineReady && !effectiveEngineLoading && !processing
  );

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
          <X size={16} strokeWidth={2.2} aria-hidden="true" />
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
          <span className="inline-icon-text">
            <AlertTriangle size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
            <span>{errorMsg}</span>
          </span>
          <button
            type="button"
            className="alert-close"
            onClick={() => setErrorMsg('')}
            aria-label="Hata mesajını kapat"
          >
            <X size={15} strokeWidth={2.2} aria-hidden="true" />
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
            multiple
            className="file-input-hidden"
            onChange={handleFileInputChange}
            disabled={processing}
          />
          <div className="dropzone-icon" aria-hidden="true">
            <FolderUp size={38} strokeWidth={1.6} />
          </div>
          <p className="dropzone-title">
            {isDragging ? 'Dosyaları buraya bırakın' : 'Dosya seçin veya sürükleyip bırakın'}
          </p>
          <p className="dropzone-hint">
            PDF, PNG, JPG, WebP, HEIC/HEIF, MP4, MKV, MOV, WebM, MP3, WAV, FLAC · Birden fazla
            görsel seçerek tek PDF oluşturabilirsiniz
          </p>
          <span className="dropzone-cta">Dosya Seç</span>
        </div>
      )}

      {file && (
        <div
          className={`processing-zone ${isImageToPdf && isDragging ? 'dragging-images' : ''}`}
          onDragOver={isImageToPdf ? handleDragOver : undefined}
          onDragLeave={isImageToPdf ? handleDragLeave : undefined}
          onDrop={isImageToPdf ? handleProcessingZoneDrop : undefined}
        >
          <div className="file-info">
            <div className="file-info-main">
              <span className="file-info-label">
                {isMultiImageMode ? `Seçilen Görseller (${files.length} Sayfa)` : 'Seçilen Dosya'}
              </span>
              <strong className="file-name">
                {isMultiImageMode
                  ? `${file.name} ve ${files.length - 1} görsel daha`
                  : file.name}
              </strong>
            </div>
            <div className="file-info-badges">
              <span className="badge">{formatBytes(totalInputSize)}</span>
              {effectiveEngine && (
                <span className="badge badge-engine">{ENGINE_LABELS[effectiveEngine]}</span>
              )}
            </div>
          </div>

          {!isMultiImageMode && (
            <InputMetadataAudit loading={inputAudit.loading} report={inputAudit.report} />
          )}

          {isImageToPdf && (
            <div className="pdf-images-panel">
              <div className="pdf-images-header">
                <span className="pdf-images-title inline-icon-text">
                  <FileText size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>PDF Sayfa Sırası ({files.length} görsel)</span>
                </span>
                <button
                  type="button"
                  className="add-images-button inline-icon-text"
                  onClick={() => addImagesInputRef.current?.click()}
                  disabled={processing}
                >
                  <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
                  <span>Görsel Ekle</span>
                </button>
                <input
                  ref={addImagesInputRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  multiple
                  className="file-input-hidden"
                  onChange={handleAddImagesInputChange}
                  disabled={processing}
                />
              </div>

              {files.length > 1 ? (
                <ul className="pdf-images-list" aria-label="PDF sayfa sırası">
                  {files.map((imgFile, index) => (
                    <li key={`${imgFile.name}-${imgFile.size}-${index}`} className="pdf-image-item">
                      <span className="pdf-page-number">{index + 1}</span>
                      <span className="pdf-image-name" title={imgFile.name}>
                        {imgFile.name}
                      </span>
                      <span className="pdf-image-size">{formatBytes(imgFile.size)}</span>
                      <div className="pdf-image-controls">
                        <button
                          type="button"
                          className="pdf-image-ctrl-btn"
                          onClick={() => moveImage(index, -1)}
                          disabled={processing || index === 0}
                          aria-label={`${imgFile.name} görselini yukarı taşı`}
                          title="Yukarı taşı"
                        >
                          <ArrowUp size={13} strokeWidth={2.2} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="pdf-image-ctrl-btn"
                          onClick={() => moveImage(index, 1)}
                          disabled={processing || index === files.length - 1}
                          aria-label={`${imgFile.name} görselini aşağı taşı`}
                          title="Aşağı taşı"
                        >
                          <ArrowDown size={13} strokeWidth={2.2} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="pdf-image-ctrl-btn pdf-image-remove-btn"
                          onClick={() => removeImageAt(index)}
                          disabled={processing}
                          aria-label={`${imgFile.name} görselini çıkar`}
                          title="Listeden çıkar"
                        >
                          <X size={13} strokeWidth={2.2} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="pdf-images-hint">
                  İsterseniz &ldquo;+ Görsel Ekle&rdquo; butonuna tıklayarak veya buraya görsel
                  sürükleyerek birden fazla görseli tek bir PDF belgesinde birleştirebilirsiniz.
                </p>
              )}
            </div>
          )}

          {isLargeFile && (
            <div className="alert-banner alert-warning" role="note">
              <span className="inline-icon-text">
                <AlertTriangle size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                <span>
                  Büyük dosya uyarısı ({formatBytes(totalInputSize)}): Tarayıcı RAM sınırları
                  nedeniyle işlem uzun sürebilir veya bellek dolabilir.
                </span>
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
                    ? fmt === 'pdf'
                      ? 'PDF (Aynı Format — Üst Veri & %%EOF Temizle)'
                      : `${fmt.toUpperCase()} (Aynı Format — Üst Veri Temizle)`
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
                  <strong className="privacy-checkbox-title inline-icon-text">
                    <ShieldCheck size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                    <span>Üst Verileri (Metadata / EXIF / PDF %%EOF) Otomatik Temizle</span>
                  </strong>
                  <small className="option-hint">
                    {isPdfSanitize
                      ? 'PDF /Info sözlüğü, XMP akışı, gömülü betikler ve artımlı güncelleme (%%EOF) katmanları otomatik olarak arındırılır.'
                      : isRasterEngine
                        ? 'Görsel ve PDF yeniden işleme sırasında EXIF, GPS ve cihaz bilgileri otomatik olarak temizlenir.'
                        : 'GPS, cihaz bilgisi, oluşturma tarihi ve ID3 üst verilerini çıktı dosyasından arındırır.'}
                  </small>
                </span>
              </label>
              {isSameFormat && (
                <span className="badge badge-privacy">Üst Veri Temizleme Modu</span>
              )}
            </div>

            {showPdfSanitizeModeOption && (
              <div className="option-row">
                <label htmlFor="pdf-sanitize-mode-select" className="option-label">
                  PDF Arındırma Modu
                </label>
                <select
                  id="pdf-sanitize-mode-select"
                  className="option-select"
                  value={pdfSanitizeMode}
                  onChange={(e) => setPdfSanitizeMode(e.target.value)}
                  disabled={processing}
                >
                  <option value="rewrite">Yapısal Yeniden Yazım (Metin Korumalı)</option>
                  <option value="flatten">Tam Düzleştirme (Maksimum Gizlilik)</option>
                </select>
              </div>
            )}

            {showQualityOption && (
              <div className="option-row-quality">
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
                <small
                  className={`option-hint ${
                    isLosslessJpegMode
                      ? 'option-hint-ok'
                      : showQualityBloatWarning
                        ? 'option-hint-warn'
                        : ''
                  }`}
                >
                  {isLosslessJpegMode
                    ? 'Kayıpsız mod: Orijinal JPEG görüntü verisi yeniden sıkıştırılmadan korunur, yalnızca EXIF/üst veriler temizlenir (dosya boyutu şişmez).'
                    : showQualityBloatWarning
                      ? 'Not: Çözünürlük zaten 1:1 korunur. %95–%100 aralığı yeniden kodlamada ek netlik sağlamadan dosya boyutunu 2–3 kat artırabilir; en iyi kalite/boyut dengesi %85–%90 aralığıdır.'
                      : 'Piksel çözünürlüğü orijinal boyutunda (1:1) korunur; yalnızca sıkıştırma oranı ayarlanır (önerilen: %85–%90).'}
                </small>
              </div>
            )}

            {showPdfPageSizeOption && (
              <div className="option-row">
                <label htmlFor="pdf-page-size-select" className="option-label">
                  PDF Sayfa Boyutu
                </label>
                <select
                  id="pdf-page-size-select"
                  className="option-select"
                  value={pdfPageSize}
                  onChange={(e) => setPdfPageSize(e.target.value)}
                  disabled={processing}
                >
                  <option value="a4">A4 (Otomatik Yön)</option>
                  <option value="fit">Görsel Boyutu (Kenar Boşluksuz)</option>
                  <option value="letter">Letter (Otomatik Yön)</option>
                </select>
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

            {showVideoOptions && (
              <>
                <div className="option-row">
                  <label htmlFor="video-resolution-select" className="option-label">
                    Çözünürlük
                  </label>
                  <select
                    id="video-resolution-select"
                    className="option-select"
                    value={effectiveVideoResolution}
                    onChange={(e) => setVideoResolution(e.target.value)}
                    disabled={processing}
                  >
                    {videoOptionSets.resolutionOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="option-row">
                  <label htmlFor="video-compression-select" className="option-label">
                    Video Sıkıştırma
                  </label>
                  <select
                    id="video-compression-select"
                    className="option-select"
                    value={effectiveVideoCompression}
                    onChange={(e) => setVideoCompression(e.target.value)}
                    disabled={processing}
                  >
                    {videoOptionSets.compressionOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="option-row">
                  <label htmlFor="video-fps-select" className="option-label">
                    Kare Hızı (FPS)
                  </label>
                  <select
                    id="video-fps-select"
                    className="option-select"
                    value={effectiveVideoFps}
                    onChange={(e) => setVideoFps(e.target.value)}
                    disabled={processing}
                  >
                    {videoOptionSets.fpsOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="option-row option-row-video-mute">
                  <label htmlFor="video-mute-checkbox" className="video-mute-label">
                    <input
                      id="video-mute-checkbox"
                      type="checkbox"
                      className="privacy-checkbox"
                      checked={effectiveMuteAudio}
                      onChange={(e) => setMuteAudio(e.target.checked)}
                      disabled={processing || videoOptionSets.hasAudio === false}
                    />
                    <span className="option-label">
                      Sesi Kaldır (Sessiz Video)
                      {videoOptionSets.hasAudio === false && ' — Kaynak videoda ses kanalı yok'}
                    </span>
                  </label>
                </div>

                <small className="option-hint">
                  {hasCustomVideoTransform
                    ? 'Seçilen düşürme/sıkıştırma ayarları uygulanırken video güvenli çoklu çekirdek sınırıyla yeniden kodlanır (asla büyütülmez).'
                    : 'Tüm değerler Orijinal bırakıldığında uyumlu kaplarda (MP4 ↔ MKV ↔ MOV) video yeniden kodlanmadan saniyeler içinde aktarılır.'}
                </small>
              </>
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

          {effectiveEngineLoading && (
            <div className="engine-load-status" role="status">
              <p className="load-percentage">
                {effectiveEngine === 'ffmpeg' && loadProgress > 0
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

          {engineStatusMessage && !effectiveEngineLoading && (
            <p className="loading-message" role="status">
              {engineStatusMessage}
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
                {status === 'Done' && (
                  <span className="inline-icon-text">
                    <CheckCircle2 size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                    <span>
                      {isSameFormat
                        ? 'Üst veri temizleme tamamlandı!'
                        : 'Dönüştürme tamamlandı!'}
                    </span>
                  </span>
                )}
                {status === 'Cancelled' && 'İşlem kullanıcı tarafından iptal edildi.'}
                {status === 'Error' && (
                  <span className="inline-icon-text">
                    <XCircle size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                    <span>İşlem başarısız oldu.</span>
                  </span>
                )}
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
                  {outputResult.mimeType === 'application/zip' && outputResult.pageCount > 1
                    ? ` · ${outputResult.pageCount} sayfa (ZIP)`
                    : ''}
                  {outputResult.mimeType === 'application/pdf' && outputResult.pageCount
                    ? ` · ${outputResult.pageCount} sayfa PDF`
                    : ''}
                </span>
              </div>

              {outputResult.mimeType.startsWith('image/') && (
                <img
                  src={outputResult.url}
                  alt="İşlenen görsel önizlemesi"
                  className="preview-media preview-image"
                />
              )}
              {outputResult.mimeType === 'application/pdf' && (
                <a
                  href={outputResult.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="preview-pdf-link inline-icon-text"
                >
                  <FileText size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>PDF Belgesini Yeni Sekmede Önizle</span>
                </a>
              )}
              {outputResult.mimeType.startsWith('audio/') && (
                <audio controls src={outputResult.url} className="preview-media preview-audio" />
              )}
              {outputResult.mimeType.startsWith('video/') && (
                <video controls src={outputResult.url} className="preview-media preview-video" />
              )}

              <OutputVerificationPanel
                auditDiff={outputResult.auditDiff}
                outputAudit={outputResult.outputAudit}
                telemetry={outputResult.telemetry}
              />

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
        <Lock size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Sıfır Veri Çıkışı
        (Zero-Upload): Tüm WebAssembly işlemleri cihazınızın yerel belleğinde gerçekleşir; üst
        veriler (EXIF/GPS/ID3) otomatik temizlenir ve dış sunuculara dosya gönderilmez.
      </footer>
    </section>
  );
};

export default Converter;
