import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Crosshair,
  FileText,
  Info,
  Lock,
  Maximize2,
  RotateCw,
  Scissors,
  Search,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { formatBytes, isImageFile, isPdfFile } from '../utils/formats';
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
import {
  cancelOcr,
  isOcrEngineLoaded,
  recognizeImageOcr,
  recognizePdfOcr,
  renderPdfPagePreview,
} from '../engines/ocrEngine';
import { detectPiiInOcrResultWithNer } from '../engines/piiDetector';
import { releaseTurkishNerWorker } from '../engines/turkishNerEngine';
import { redactImageDocument, redactPdfDocument } from '../engines/redactionEngine';
import CornerEditor from '../components/CornerEditor';
import { InputMetadataAudit, OutputVerificationPanel } from '../components/MetadataAuditPanel';
import OcrPanel from '../components/OcrPanel';
import RedactionPanel from '../components/RedactionPanel';
import '../components/Converter.css';
import './DocumentStudio.css';

const METHOD_LABELS = {
  flat_document: 'Düz Taranmış Belge (Tam Sayfa)',
  canny_dp: 'Canny + Douglas-Peucker (Birincil)',
  border_contrast: 'Kenar-Kontrast Ön Plan Segmentasyonu',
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

function revokeUrl(url) {
  if (url) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // yoksay
    }
  }
}

function DocumentStudio({ onStateChange }) {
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

  const [scanResult, setScanResult] = useState(null); // { blob, previewImageBlob, url, previewUrl, fileName, mimeType, size, width, height, mode, outputAudit, auditDiff, telemetry }
  const [compareTab, setCompareTab] = useState('after'); // 'after' | 'split' | 'before'

  // Faz 3: İstemci taraflı Wasm SIMD OCR & Hibrit PDF durumu
  const [ocrLang, setOcrLang] = useState('tur');
  const [ocrTarget, setOcrTarget] = useState('scanned'); // 'scanned' | 'original'
  const [forcePdfOcr, setForcePdfOcr] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(null);
  const [ocrResult, setOcrResult] = useState(null);
  const [ocrResultSource, setOcrResultSource] = useState(''); // 'scanned' | 'original' | 'pdf'
  const [activePdfPage, setActivePdfPage] = useState(1);
  const [pdfPagePreviewUrls, setPdfPagePreviewUrls] = useState({}); // { [pageNumber]: objectUrl }
  const [pagePreviewLoading, setPagePreviewLoading] = useState(false);
  const [ocrTelemetry, setOcrTelemetry] = useState(null);
  const [ocrError, setOcrError] = useState('');

  // Faz 4: Otomatik PII tespiti ve kalıcı redaksiyon durumu
  const [piiFindings, setPiiFindings] = useState([]);
  const [unmappedPiiFindings, setUnmappedPiiFindings] = useState([]);
  const [includeContextualPii, setIncludeContextualPii] = useState(true);
  // Deneysel Türkçe NER modeli başlangıçta KAPALI olarak gelir (v2.4 protokolü).
  const [enableTurkishNer, setEnableTurkishNer] = useState(false);
  const [piiBusy, setPiiBusy] = useState(false);
  const [piiProgress, setPiiProgress] = useState(null);
  const [nerStatus, setNerStatus] = useState(null);
  const [redactionStyle, setRedactionStyle] = useState('black');
  const [redactionFormat, setRedactionFormat] = useState('pdf');
  const [redactionBusy, setRedactionBusy] = useState(false);
  const [redactionProgress, setRedactionProgress] = useState(0);
  const [redactionError, setRedactionError] = useState('');
  const [redactionResult, setRedactionResult] = useState(null);

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const redactionSectionRef = useRef(null);
  const abortRef = useRef(null);
  const ocrAbortRef = useRef(null);
  const piiAbortRef = useRef(null);
  const redactionAbortRef = useRef(null);
  const pagePreviewAbortRef = useRef(null);
  const pdfPagePreviewUrlsRef = useRef({});
  const rejectedFindingKeysRef = useRef(new Set());
  const sessionTokenRef = useRef(0);

  const isPdfDoc = Boolean(sourceFile && isPdfFile(sourceFile));

  const clearPdfPagePreviewCache = useCallback(() => {
    pagePreviewAbortRef.current?.abort();
    pagePreviewAbortRef.current = null;
    for (const url of Object.values(pdfPagePreviewUrlsRef.current)) {
      revokeUrl(url);
    }
    pdfPagePreviewUrlsRef.current = {};
    setPdfPagePreviewUrls({});
    setActivePdfPage(1);
    setPagePreviewLoading(false);
  }, []);

  useEffect(() => {
    return () => {
      sessionTokenRef.current += 1;
      abortRef.current?.abort();
      ocrAbortRef.current?.abort();
      piiAbortRef.current?.abort();
      redactionAbortRef.current?.abort();
      pagePreviewAbortRef.current?.abort();
      for (const url of Object.values(pdfPagePreviewUrlsRef.current)) {
        revokeUrl(url);
      }
      pdfPagePreviewUrlsRef.current = {};
    };
  }, []);

  useEffect(() => {
    return () => {
      revokeUrl(preparedDoc?.previewUrl);
    };
  }, [preparedDoc]);

  useEffect(() => {
    return () => {
      revokeUrl(redactionResult?.url);
      if (redactionResult?.previewUrl && redactionResult.previewUrl !== redactionResult.url) {
        revokeUrl(redactionResult.previewUrl);
      }
    };
  }, [redactionResult]);

  useEffect(() => {
    return () => {
      revokeUrl(scanResult?.url);
      if (scanResult?.previewUrl && scanResult.previewUrl !== scanResult.url) {
        revokeUrl(scanResult.previewUrl);
      }
    };
  }, [scanResult]);

  const makeFindingKey = useCallback((item) => {
    const pageNum = Number(item?.pageNumber) || 1;
    const cat = item?.category || 'OTHER';
    const boxSig = (item?.boxes || [])
      .map((b) => `${Math.round(b.x0)}:${Math.round(b.y0)}:${Math.round(b.x1)}:${Math.round(b.y1)}`)
      .join('|');
    return `${pageNum}:${cat}:${boxSig}`;
  }, []);

  const handleFindingsChange = useCallback(
    (nextFindings) => {
      // Kullanıcının elle kapattığı önerileri belge oturumu boyunca hatırla ki
      // yeniden tarama veya anahtar değişiminde sessizce tekrar açılmasınlar.
      const prevMap = new Map(piiFindings.map((it) => [it.id, it]));
      for (const item of nextFindings) {
        if (item.manual) continue;
        const prev = prevMap.get(item.id);
        const key = makeFindingKey(item);
        if (prev && prev.enabled !== false && item.enabled === false) {
          rejectedFindingKeysRef.current.add(key);
        } else if (prev && prev.enabled === false && item.enabled !== false) {
          rejectedFindingKeysRef.current.delete(key);
        }
      }
      setPiiFindings(nextFindings);
      setRedactionResult(null);
    },
    [makeFindingKey, piiFindings]
  );

  const runPiiDetection = useCallback(
    async (
      ocrOutput,
      {
        includeContextual = includeContextualPii,
        enableNer = enableTurkishNer,
        preserveManual = true,
        token = sessionTokenRef.current,
        externalSignal = null,
      } = {}
    ) => {
      if (!ocrOutput) return null;

      piiAbortRef.current?.abort();
      const localController = new AbortController();
      piiAbortRef.current = localController;

      const onExternalAbort = () => localController.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          localController.abort();
        } else {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }

      if (enableNer) {
        setPiiBusy(true);
        setPiiProgress({ stage: 'ner_running', pageNumber: 1, totalPages: ocrOutput.pages?.length || 1, progress: 0 });
        setNerStatus({
          enabled: true,
          status: 'loading',
          message: 'Türkçe NER modeli yükleniyor ve belge yerel olarak analiz ediliyor...',
          fallbackOccurred: false,
        });
      }

      try {
        const detected = await detectPiiInOcrResultWithNer(ocrOutput, {
          includeContextual,
          enableTurkishNer: enableNer,
          rejectedKeys: rejectedFindingKeysRef.current,
          signal: localController.signal,
          onProgress: (info) => {
            if (!localController.signal.aborted && sessionTokenRef.current === token) {
              setPiiProgress(info);
            }
          },
        });

        if (localController.signal.aborted || sessionTokenRef.current !== token) {
          return null;
        }

        const rejectedSet = rejectedFindingKeysRef.current;
        const normalizedFindings = detected.findings.map((f) => {
          const key = makeFindingKey(f);
          if (rejectedSet.has(key)) {
            return { ...f, enabled: false };
          }
          return f;
        });

        setPiiFindings((prev) => {
          const manualItems = preserveManual ? prev.filter((item) => item.manual) : [];
          return [...normalizedFindings, ...manualItems];
        });
        setUnmappedPiiFindings(detected.unmappedFindings || []);
        setNerStatus(detected.nerMeta || null);
        setRedactionResult(null);
        return { ...detected, findings: normalizedFindings };
      } catch (err) {
        if (err?.name === 'AbortError' || localController.signal.aborted) {
          return null;
        }
        throw err;
      } finally {
        if (externalSignal) {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
        if (piiAbortRef.current === localController) {
          piiAbortRef.current = null;
        }
        if (sessionTokenRef.current === token) {
          setPiiBusy(false);
          setPiiProgress(null);
        }
      }
    },
    [enableTurkishNer, includeContextualPii, makeFindingKey]
  );

  const handleCancelPii = useCallback(() => {
    piiAbortRef.current?.abort();
    releaseTurkishNerWorker();
    setPiiBusy(false);
    setPiiProgress(null);
    setNerStatus({
      enabled: enableTurkishNer,
      status: 'cancelled',
      message: 'Türkçe NER analizi iptal edildi. Kural tabanlı bulgular korundu.',
      fallbackOccurred: false,
    });
  }, [enableTurkishNer]);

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

  const processSelectedFile = useCallback(
    async (selectedFile, rotationDeg = 0, { reuseAudit = false } = {}) => {
      if (!selectedFile) return;

      const isPdf = isPdfFile(selectedFile);
      const isImg = isImageFile(selectedFile);
      if (!isPdf && !isImg) {
        setErrorMsg(
          `"${selectedFile.name}" desteklenmiyor. Akıllı tarama ve OCR için JPG, PNG, WebP, HEIC görsel veya PDF belgesi seçebilirsiniz.`
        );
        return;
      }

      abortRef.current?.abort();
      ocrAbortRef.current?.abort();
      piiAbortRef.current?.abort();
      redactionAbortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const token = ++sessionTokenRef.current;
      rejectedFindingKeysRef.current = new Set();

      setErrorMsg('');
      setScanResult(null);
      setDetectionMeta(null);
      setOcrResult(null);
      setOcrResultSource('');
      clearPdfPagePreviewCache();
      setOcrTelemetry(null);
      setOcrError('');
      setOcrProgress(null);
      setOcrBusy(false);
      setPiiFindings([]);
      setUnmappedPiiFindings([]);
      setPiiBusy(false);
      setPiiProgress(null);
      setNerStatus(null);
      setRedactionResult(null);
      setRedactionError('');
      setRedactionBusy(false);
      setRedactionProgress(0);
      setSourceFile(selectedFile);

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

      if (isPdf) {
        setPreparedDoc(null);
        setCorners(null);
        setBusyStage('');
        return;
      }

      setBusyStage('preparing');
      let preparedOk = false;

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
        preparedOk = true;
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
        if (detection.isFlatScan) {
          setSafetyShrink(false);
        }
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        if (sessionTokenRef.current !== token) {
          return;
        }
        if (!preparedOk) {
          sessionTokenRef.current += 1;
          setSourceFile(null);
          setPreparedDoc(null);
          setCorners(null);
          setDetectionMeta(null);
          setInputAudit({ loading: false, report: null });
          setBusyStage('');
          console.warn('Belge görseli açılamadı (geçersiz veya bozuk dosya):', err);
        } else {
          console.error('Belge kenar tespiti hatası:', err);
        }
        setErrorMsg(err?.message || 'Belge işlenirken beklenmeyen bir hata oluştu.');
      } finally {
        if (sessionTokenRef.current === token) {
          setBusyStage('');
        }
      }
    },
    [clearPdfPagePreviewCache, loadEngineIfNeeded]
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
    processSelectedFile(sourceFile, nextRot, { reuseAudit: true });
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    piiAbortRef.current?.abort();
    cancelScan();
    if (busyStage === 'pipeline_scan' || busyStage === 'pipeline_ocr') {
      ocrAbortRef.current?.abort();
      cancelOcr();
      setOcrBusy(false);
      setOcrProgress(null);
    }
    setPiiBusy(false);
    setPiiProgress(null);
    setEngineReady(false);
    setEngineLoading(false);
    setBusyStage('');
  };

  const handleCancelOcr = () => {
    ocrAbortRef.current?.abort();
    cancelOcr();
    setOcrBusy(false);
    setOcrProgress(null);
  };

  const handleCancelRedaction = () => {
    redactionAbortRef.current?.abort();
    setRedactionBusy(false);
    setRedactionProgress(0);
  };

  const handleReset = () => {
    if (busyStage) {
      handleCancel();
    }
    if (ocrBusy) {
      handleCancelOcr();
    }
    if (redactionBusy) {
      handleCancelRedaction();
    }
    piiAbortRef.current?.abort();
    sessionTokenRef.current += 1;
    rejectedFindingKeysRef.current = new Set();
    setSourceFile(null);
    setPreparedDoc(null);
    setCorners(null);
    setDetectionMeta(null);
    setInputAudit({ loading: false, report: null });
    setScanResult(null);
    setOcrResult(null);
    setOcrResultSource('');
    clearPdfPagePreviewCache();
    setOcrTelemetry(null);
    setOcrError('');
    setOcrProgress(null);
    setPiiFindings([]);
    setUnmappedPiiFindings([]);
    setPiiBusy(false);
    setPiiProgress(null);
    setNerStatus(null);
    setRedactionResult(null);
    setRedactionError('');
    setRedactionProgress(0);
    setErrorMsg('');
    setCompareTab('after');
    // Belge bazlı işlem ayarlarını temiz varsayılanlara sıfırla (P2-11)
    setEnhanceMode('scan_color');
    setAspectMode('auto');
    setSafetyShrink(true);
    setOutputFormat('pdf');
    setPdfPageSize('a4');
    setQuality(92);
    setOcrLang('tur');
    setOcrTarget('scanned');
    setForcePdfOcr(false);
    setIncludeContextualPii(true);
    setEnableTurkishNer(false);
    setRedactionStyle('black');
    setRedactionFormat('pdf');
  };

  const handleRunScan = async () => {
    if (!sourceFile || !preparedDoc || !corners || busyStage || ocrBusy || redactionBusy) return;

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
        previewImageBlob: exported.previewImageBlob,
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
      setOcrTarget('scanned');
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

  const handleRunFullPipeline = async () => {
    if (!sourceFile || !preparedDoc || !corners || busyStage || ocrBusy || redactionBusy) return;

    abortRef.current?.abort();
    ocrAbortRef.current?.abort();
    piiAbortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    ocrAbortRef.current = controller;
    const token = sessionTokenRef.current;

    setBusyStage('pipeline_scan');
    setErrorMsg('');
    setOcrError('');
    setRedactionError('');
    setScanResult(null);
    setOcrResult(null);
    setOcrResultSource('');
    setOcrTelemetry(null);
    clearPdfPagePreviewCache();
    setPiiFindings([]);
    setRedactionResult(null);

    const telemetry = createPipelineTelemetry({
      operation: 'full_pipeline',
      engine: 'opencv+ocr+pii',
      mode: `${enhanceMode}+${ocrLang}+${includeContextualPii ? 'hybrid_pii' : 'det_pii'}`,
      sourceFormat: (sourceFile.name.split('.').pop() || 'img').toLowerCase(),
      targetFormat: outputFormat,
      inputSize: sourceFile.size,
      fileName: sourceFile.name,
    });

    let exported = null;
    let outputAudit = null;
    let auditDiff = null;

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

      exported = await telemetry.measureStage('warp_enhance', () =>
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

      if (controller.signal.aborted || sessionTokenRef.current !== token) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }

      setBusyStage('pipeline_ocr');
      setOcrBusy(true);
      setOcrProgress({
        status: 'starting',
        statusLabel: isOcrEngineLoaded(ocrLang)
          ? 'Taranmış belge üzerinde OCR başlatılıyor...'
          : 'Yerel Tesseract.wasm motoru yükleniyor...',
        progress: 0,
      });

      const ocrOutput = await telemetry.measureStage('ocr_extract', () =>
        recognizeImageOcr(
          exported.previewImageBlob,
          { lang: ocrLang },
          { onProgress: setOcrProgress, signal: controller.signal }
        )
      );

      if (controller.signal.aborted || sessionTokenRef.current !== token) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }

      const detectedPii = await telemetry.measureStage('pii_detect', () =>
        runPiiDetection(ocrOutput, {
          includeContextual: includeContextualPii,
          enableNer: enableTurkishNer,
          preserveManual: false,
          token,
          externalSignal: controller.signal,
        })
      );

      if (!detectedPii || controller.signal.aborted || sessionTokenRef.current !== token) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }

      const telemetryRecord = telemetry.finalize({
        outputSize: exported.blob.size,
        status: 'success',
        extra: {
          detectionMethod: detectionMeta?.method || null,
          detectionDurationMs: detectionMeta?.durationMs || null,
          outputDimensions: `${exported.width}x${exported.height}`,
          ocrLanguage: ocrOutput.language,
          ocrSource: ocrOutput.sourceSummary,
          totalWords: ocrOutput.totalWords,
          averageConfidence: ocrOutput.averageConfidence,
          piiFindingCount: detectedPii.findings.length,
          turkishNerStatus: detectedPii.nerMeta?.status || 'disabled',
        },
      });

      const downloadUrl = URL.createObjectURL(exported.blob);
      const previewImgUrl =
        exported.mimeType === 'application/pdf'
          ? URL.createObjectURL(exported.previewImageBlob)
          : downloadUrl;

      setScanResult({
        blob: exported.blob,
        previewImageBlob: exported.previewImageBlob,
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
      setOcrTarget('scanned');
      setCompareTab('after');
      setOcrResult(ocrOutput);
      setOcrResultSource('scanned');
      setOcrTelemetry(telemetryRecord);

      if (isHistoryEnabled()) {
        try {
          await addHistoryEntry({
            fileName: sourceFile.name,
            sourceFormat: (sourceFile.name.split('.').pop() || 'img').toLowerCase(),
            targetFormat: `${outputFormat} + ocr(${ocrLang}) + pii`,
            inputSize: sourceFile.size,
            outputSize: exported.blob.size,
            engine: 'opencv+ocr+pii',
          });
        } catch {
          // yoksay
        }
      }

      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          redactionSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }
      const failedRecord = telemetry.finalize({
        outputSize: exported?.blob?.size || 0,
        status: 'error',
      });
      console.error('Bütünleşik belge işleme hatası:', err);

      if (exported && sessionTokenRef.current === token) {
        const downloadUrl = URL.createObjectURL(exported.blob);
        const previewImgUrl =
          exported.mimeType === 'application/pdf'
            ? URL.createObjectURL(exported.previewImageBlob)
            : downloadUrl;
        setScanResult({
          blob: exported.blob,
          previewImageBlob: exported.previewImageBlob,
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
          telemetry: failedRecord,
        });
        setOcrTarget('scanned');
        setCompareTab('after');
        setOcrError(
          err?.message ||
            'Tarama tamamlandı ancak OCR aşaması başarısız oldu. Çevrimdışı OCR paketini kontrol edin.'
        );
      } else {
        setErrorMsg(
          err?.message || 'Bütünleşik tarama, OCR ve PII boru hattı sırasında hata oluştu.'
        );
      }
    } finally {
      if (sessionTokenRef.current === token) {
        setBusyStage('');
        setOcrBusy(false);
      }
    }
  };

  const handleRunOcr = async () => {
    if (!sourceFile || ocrBusy) return;

    ocrAbortRef.current?.abort();
    piiAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;
    const token = sessionTokenRef.current;

    const useScanned = !isPdfDoc && Boolean(scanResult?.previewImageBlob) && ocrTarget === 'scanned';
    const targetKind = isPdfDoc ? 'pdf' : useScanned ? 'scanned' : 'original';

    setOcrBusy(true);
    setOcrError('');
    setOcrResult(null);
    setOcrTelemetry(null);
    clearPdfPagePreviewCache();
    setOcrProgress({
      status: 'starting',
      statusLabel: isOcrEngineLoaded(ocrLang)
        ? 'OCR başlatılıyor...'
        : 'Yerel Tesseract.wasm motoru yükleniyor...',
      progress: 0,
    });

    const telemetry = createPipelineTelemetry({
      operation: 'ocr_extract',
      engine: 'ocr',
      mode: `${ocrLang}${isPdfDoc ? (forcePdfOcr ? ':pdf_forced_ocr' : ':pdf_hybrid') : `:${targetKind}`}`,
      sourceFormat: (sourceFile.name.split('.').pop() || 'doc').toLowerCase(),
      targetFormat: 'txt',
      inputSize: useScanned ? scanResult.previewImageBlob.size : sourceFile.size,
      fileName: sourceFile.name,
    });

    try {
      const result = await telemetry.measureStage('ocr_extract', async () => {
        if (isPdfDoc) {
          return recognizePdfOcr(
            sourceFile,
            { lang: ocrLang, forceOcr: forcePdfOcr, pdfScale: 2.0 },
            { onProgress: setOcrProgress, signal: controller.signal }
          );
        }

        const inputSource = useScanned
          ? scanResult.previewImageBlob
          : preparedDoc
            ? { rgba: preparedDoc.rgba, width: preparedDoc.width, height: preparedDoc.height }
            : sourceFile;

        return recognizeImageOcr(
          inputSource,
          { lang: ocrLang },
          { onProgress: setOcrProgress, signal: controller.signal }
        );
      });

      if (controller.signal.aborted || sessionTokenRef.current !== token) {
        telemetry.finalize({ outputSize: 0, status: 'cancelled' });
        return;
      }

      const textByteLength = new TextEncoder().encode(result.fullText || '').byteLength;
      const telemetryRecord = telemetry.finalize({
        outputSize: textByteLength,
        status: 'success',
        extra: {
          ocrLanguage: result.language,
          ocrSource: result.sourceSummary,
          totalPages: result.totalPages,
          totalWords: result.totalWords,
          averageConfidence: result.averageConfidence,
        },
      });

      if (result.firstPagePreviewBlob) {
        const page1Url = URL.createObjectURL(result.firstPagePreviewBlob);
        const nextCache = { 1: page1Url };
        pdfPagePreviewUrlsRef.current = nextCache;
        setPdfPagePreviewUrls(nextCache);
        setActivePdfPage(1);
      }

      setOcrResult(result);
      setOcrResultSource(targetKind);
      setOcrTelemetry(telemetryRecord);
      setRedactionResult(null);
      setRedactionError('');

      // OCR tamamlandığında ortak işlev üzerinden yerel PII (+ isteğe bağlı Türkçe NER) çalıştır
      await runPiiDetection(result, {
        includeContextual: includeContextualPii,
        enableNer: enableTurkishNer,
        preserveManual: false,
        token,
        externalSignal: controller.signal,
      });

      if (isHistoryEnabled()) {
        try {
          await addHistoryEntry({
            fileName: sourceFile.name,
            sourceFormat: (sourceFile.name.split('.').pop() || 'doc').toLowerCase(),
            targetFormat: `ocr (${ocrLang})`,
            inputSize: sourceFile.size,
            outputSize: textByteLength,
            engine: 'ocr',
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
      console.error('Wasm OCR hatası:', err);
      setOcrError(err?.message || 'OCR işlemi sırasında beklenmeyen bir hata oluştu.');
    } finally {
      if (sessionTokenRef.current === token) {
        setOcrBusy(false);
      }
    }
  };

  const handleChangePdfPage = useCallback(
    async (requestedPage) => {
      const totalPages = ocrResult?.totalPages || ocrResult?.pages?.length || 1;
      const targetPage = Math.max(1, Math.min(totalPages, Math.floor(Number(requestedPage) || 1)));
      setActivePdfPage(targetPage);

      if (!isPdfDoc || !sourceFile || ocrResultSource !== 'pdf') return;
      if (pdfPagePreviewUrlsRef.current[targetPage]) {
        pagePreviewAbortRef.current?.abort();
        pagePreviewAbortRef.current = null;
        setPagePreviewLoading(false);
        return;
      }

      pagePreviewAbortRef.current?.abort();
      const controller = new AbortController();
      pagePreviewAbortRef.current = controller;
      const token = sessionTokenRef.current;

      setPagePreviewLoading(true);
      try {
        const blob = await renderPdfPagePreview(sourceFile, targetPage, {
          scale: 1.5,
          signal: controller.signal,
        });
        if (controller.signal.aborted || sessionTokenRef.current !== token) {
          return;
        }
        const url = URL.createObjectURL(blob);
        if (pdfPagePreviewUrlsRef.current[targetPage]) {
          revokeUrl(url);
        } else {
          const nextCache = { ...pdfPagePreviewUrlsRef.current, [targetPage]: url };
          pdfPagePreviewUrlsRef.current = nextCache;
          setPdfPagePreviewUrls(nextCache);
        }
      } catch (err) {
        if (err?.name !== 'AbortError' && !controller.signal.aborted) {
          console.warn(`PDF sayfa ${targetPage} önizlemesi oluşturulamadı:`, err);
        }
      } finally {
        if (pagePreviewAbortRef.current === controller && sessionTokenRef.current === token) {
          pagePreviewAbortRef.current = null;
          setPagePreviewLoading(false);
        }
      }
    },
    [isPdfDoc, ocrResult, ocrResultSource, sourceFile]
  );

  const handleToggleContextualPii = (nextEnabled) => {
    setIncludeContextualPii(nextEnabled);
    if (!ocrResult) return;
    runPiiDetection(ocrResult, {
      includeContextual: nextEnabled,
      enableNer: enableTurkishNer,
      preserveManual: true,
      token: sessionTokenRef.current,
    });
  };

  const handleToggleTurkishNer = (nextEnabled) => {
    setEnableTurkishNer(nextEnabled);
    if (!ocrResult) {
      setNerStatus(
        nextEnabled
          ? {
              enabled: true,
              status: 'ready_pending',
              message: 'Türkçe NER etkinleştirildi. OCR/metin çıkarımı tamamlandığında çalışacaktır.',
              fallbackOccurred: false,
            }
          : null
      );
      return;
    }
    runPiiDetection(ocrResult, {
      includeContextual: includeContextualPii,
      enableNer: nextEnabled,
      preserveManual: true,
      token: sessionTokenRef.current,
    });
  };

  const handleApplyRedaction = async () => {
    if (!sourceFile || !ocrResult || redactionBusy || piiBusy) return;

    redactionAbortRef.current?.abort();
    const controller = new AbortController();
    redactionAbortRef.current = controller;
    const token = sessionTokenRef.current;

    setRedactionBusy(true);
    setRedactionProgress(0);
    setRedactionError('');
    setRedactionResult(null);

    const effectiveFormat = isPdfDoc ? 'pdf' : redactionFormat;
    const telemetry = createPipelineTelemetry({
      operation: 'pii_redact',
      engine: 'redaction',
      mode: `${redactionStyle}:${includeContextualPii ? 'hybrid' : 'deterministic'}`,
      sourceFormat: (sourceFile.name.split('.').pop() || 'doc').toLowerCase(),
      targetFormat: effectiveFormat,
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

      const exported = await telemetry.measureStage('redact_export', async () => {
        if (isPdfDoc) {
          return redactPdfDocument(
            sourceFile,
            ocrResult.pages,
            piiFindings,
            {
              style: redactionStyle,
              pdfScale: 2.0,
              quality: quality / 100,
            },
            { onProgress: setRedactionProgress, signal: controller.signal }
          );
        }

        const useScanned =
          ocrResultSource === 'scanned' && Boolean(scanResult?.previewImageBlob);
        const targetImage = useScanned
          ? scanResult.previewImageBlob
          : preparedDoc
            ? { rgba: preparedDoc.rgba, width: preparedDoc.width, height: preparedDoc.height }
            : sourceFile;
        const ocrPage1 = ocrResult.pages?.[0];

        return redactImageDocument(
          targetImage,
          piiFindings,
          {
            sourceWidth: ocrPage1?.width || 0,
            sourceHeight: ocrPage1?.height || 0,
            fileName: sourceFile.name,
            style: redactionStyle,
            outputFormat: effectiveFormat,
            quality: quality / 100,
            pdfPageSize,
          },
          { onProgress: setRedactionProgress, signal: controller.signal }
        );
      });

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

      const enabledItems = piiFindings.filter((item) => item.enabled !== false);
      const telemetryRecord = telemetry.finalize({
        outputSize: exported.blob.size,
        status: 'success',
        extra: {
          redactedBoxCount: exported.redactedBoxCount,
          redactedFindingCount: enabledItems.length,
          manualRedactionCount: enabledItems.filter((item) => item.manual).length,
          redactionStyle,
        },
      });

      const downloadUrl = URL.createObjectURL(exported.blob);
      const previewImgUrl =
        exported.mimeType === 'application/pdf' && exported.previewImageBlob
          ? URL.createObjectURL(exported.previewImageBlob)
          : downloadUrl;

      setRedactionResult({
        blob: exported.blob,
        url: downloadUrl,
        previewUrl: previewImgUrl,
        fileName: exported.outputFileName,
        mimeType: exported.mimeType,
        size: exported.blob.size,
        pageCount: exported.pageCount,
        redactedBoxCount: exported.redactedBoxCount,
        outputAudit,
        auditDiff,
        telemetry: telemetryRecord,
      });

      if (isHistoryEnabled()) {
        try {
          await addHistoryEntry({
            fileName: sourceFile.name,
            sourceFormat: (sourceFile.name.split('.').pop() || 'doc').toLowerCase(),
            targetFormat: `${effectiveFormat} (redakte)`,
            inputSize: sourceFile.size,
            outputSize: exported.blob.size,
            engine: 'redaction',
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
      console.error('PII redaksiyon hatası:', err);
      setRedactionError(err?.message || 'Kalıcı karartma uygulanırken bir hata oluştu.');
    } finally {
      if (sessionTokenRef.current === token) {
        setRedactionBusy(false);
      }
    }
  };

  const handleDownloadRedacted = async () => {
    if (!redactionResult) return;
    try {
      await deliverConvertedBlob(redactionResult.blob, redactionResult.fileName);
    } catch (err) {
      setRedactionError(`Redakte dosya indirilemedi: ${err.message}`);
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
      processSelectedFile(picked, 0);
    }
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (busyStage || ocrBusy) return;
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) {
      processSelectedFile(dropped, 0);
    }
  };

  const isBusy = Boolean(busyStage);

  useEffect(() => {
    if (typeof onStateChange !== 'function') return;

    const hasFile = Boolean(sourceFile);
    const fileName = sourceFile?.name || '';
    const hasError = Boolean(errorMsg || ocrError || redactionError);

    let active = false;
    let activeKind = '';
    let stageLabel = '';
    let badge = 'Belge Stüdyosu';
    let progress = 0;
    let hasNumericProgress = false;
    let completionLabel = 'Belge işlemi tamamlandı';
    let errorLabel = 'Belge işlemi başarısız oldu';

    if (redactionBusy) {
      active = true;
      activeKind = 'redaction';
      stageLabel = 'Kalıcı PII redaksiyonu uygulanıyor';
      badge = 'PII Redaksiyon';
      progress = redactionProgress;
      hasNumericProgress = true;
      completionLabel = 'Kalıcı redaksiyon tamamlandı';
      errorLabel = 'Redaksiyon başarısız oldu';
    } else if (piiBusy) {
      active = true;
      activeKind = 'pii_ner';
      stageLabel = 'Türkçe NER kişi adı analizi çalışıyor';
      badge = 'Türkçe NER';
      progress = Number.isFinite(piiProgress?.progress) ? piiProgress.progress : 0;
      hasNumericProgress = true;
      completionLabel = 'Türkçe NER analizi tamamlandı';
      errorLabel = 'Türkçe NER başarısız oldu';
    } else if (busyStage === 'pipeline_ocr' || ocrBusy) {
      active = true;
      activeKind = busyStage === 'pipeline_ocr' ? 'pipeline_ocr' : 'ocr';
      const pageSuffix =
        ocrProgress?.pageNumber && ocrProgress?.totalPages > 1
          ? ` (Sayfa ${ocrProgress.pageNumber}/${ocrProgress.totalPages})`
          : '';
      stageLabel = ocrProgress?.statusLabel
        ? `${ocrProgress.statusLabel}${pageSuffix}`
        : busyStage === 'pipeline_ocr'
          ? `2/2 OCR & PII Tespiti${pageSuffix}`
          : `Wasm OCR çalışıyor${pageSuffix}`;
      badge =
        busyStage === 'pipeline_ocr'
          ? 'Tara → OCR → PII'
          : isPdfDoc && forcePdfOcr
            ? 'Wasm OCR · Zorla'
            : 'Wasm OCR';
      progress = Number.isFinite(ocrProgress?.progress) ? ocrProgress.progress : 0;
      hasNumericProgress = true;
      completionLabel =
        busyStage === 'pipeline_ocr'
          ? 'Tam boru hattı (Tara → OCR → PII) tamamlandı'
          : 'Wasm OCR & PII tespiti tamamlandı';
      errorLabel = 'Wasm OCR başarısız oldu';
    } else if (busyStage === 'pipeline_scan') {
      active = true;
      activeKind = 'pipeline_scan';
      stageLabel = '1/2 Perspektif düzeltiliyor ve iyileştiriliyor';
      badge = 'Tara → OCR → PII';
      completionLabel = 'Tam boru hattı tamamlandı';
      errorLabel = 'Belge taraması başarısız oldu';
    } else if (busyStage === 'scanning') {
      active = true;
      activeKind = 'scan';
      stageLabel = 'Belge taranıyor ve iyileştiriliyor';
      badge = 'OpenCV Tarama';
      completionLabel = 'Belge taraması tamamlandı';
      errorLabel = 'Belge taraması başarısız oldu';
    } else if (busyStage === 'detecting' || busyStage === 'preparing') {
      active = true;
      activeKind = busyStage;
      stageLabel =
        busyStage === 'detecting' ? 'Belge sınırları algılanıyor' : 'Belge hazırlanıyor';
      badge = 'Belge Stüdyosu';
      completionLabel = 'Belge hazırlandı';
      errorLabel = 'Belge hazırlama başarısız oldu';
    } else if (engineLoading) {
      active = true;
      activeKind = 'engine_load';
      stageLabel = 'OpenCV.wasm tarama motoru yükleniyor';
      badge = 'OpenCV.wasm';
      progress = engineProgress;
      hasNumericProgress = engineProgress > 0;
      completionLabel = 'OpenCV.wasm motoru hazır';
      errorLabel = 'OpenCV.wasm yüklenemedi';
    }

    onStateChange({
      hasFile,
      fileName,
      active,
      activeKind,
      stageLabel,
      badge,
      progress,
      hasNumericProgress,
      hasError,
      completionLabel,
      errorLabel,
    });
  }, [
    onStateChange,
    sourceFile,
    isPdfDoc,
    forcePdfOcr,
    busyStage,
    engineLoading,
    engineProgress,
    ocrBusy,
    ocrProgress,
    piiBusy,
    piiProgress,
    redactionBusy,
    redactionProgress,
    errorMsg,
    ocrError,
    redactionError,
  ]);
  const totalOcrPages = ocrResult?.totalPages || ocrResult?.pages?.length || 1;
  const effectiveActivePage = Math.max(1, Math.min(totalOcrPages, activePdfPage));
  const ocrPreviewUrl =
    ocrResultSource === 'pdf'
      ? pdfPagePreviewUrls[effectiveActivePage] || ''
      : ocrResultSource === 'scanned'
        ? scanResult?.previewUrl || ''
        : preparedDoc?.previewUrl || '';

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
          <X size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>
      )}

      <header className="studio-header">
        <h1 id="studio-heading" className="converter-title inline-icon-text">
          <ShieldCheck size={24} strokeWidth={2.1} className="ui-icon" aria-hidden="true" />
          <span>Gizlilik Korumalı Belge İşleme Stüdyosu</span>
        </h1>
        <p className="converter-subtitle">
          OpenCV.wasm ile akıllı tarama, Tesseract.wasm (SIMD) ile çevrimdışı OCR, otomatik PII
          maskeleme (TCKN/IBAN/tel/e-posta/kişi/adres) ve üst verisiz kalıcı PDF üretimi.
        </p>

        <ol className="studio-pipeline-steps" aria-label="Bütünleşik belge işleme boru hattı">
          <li className={`pipeline-step ${scanResult || isPdfDoc ? 'is-done' : 'is-active'}`}>
            <span className="pipeline-step-num">
              {scanResult || isPdfDoc ? <Check size={12} strokeWidth={2.8} aria-hidden="true" /> : '1'}
            </span>
            <span>Akıllı Tarama (OpenCV.wasm)</span>
          </li>
          <li
            className={`pipeline-step ${
              scanResult?.auditDiff?.verifiedClean || redactionResult?.auditDiff?.verifiedClean
                ? 'is-done'
                : 'is-active'
            }`}
          >
            <span className="pipeline-step-num">
              {scanResult?.auditDiff?.verifiedClean || redactionResult?.auditDiff?.verifiedClean ? (
                <Check size={12} strokeWidth={2.8} aria-hidden="true" />
              ) : (
                '2'
              )}
            </span>
            <span>Üst Veri Arındırma</span>
          </li>
          <li className={`pipeline-step ${ocrResult ? 'is-done' : 'is-active'}`}>
            <span className="pipeline-step-num">
              {ocrResult ? <Check size={12} strokeWidth={2.8} aria-hidden="true" /> : '3'}
            </span>
            <span>Wasm SIMD OCR</span>
          </li>
          <li className={`pipeline-step ${redactionResult ? 'is-done' : 'is-active'}`}>
            <span className="pipeline-step-num">
              {redactionResult ? <Check size={12} strokeWidth={2.8} aria-hidden="true" /> : '4'}
            </span>
            <span>PII Maskeleme</span>
          </li>
        </ol>
      </header>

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
            accept="image/*,.heic,.heif,application/pdf,.pdf"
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
            <FileText size={38} strokeWidth={1.6} />
          </div>
          <p className="dropzone-title">
            {isDragging ? 'Belgeyi buraya bırakın' : 'Belge fotoğrafı veya PDF yükleyin'}
          </p>
          <p className="dropzone-hint">
            JPG, PNG, WebP, HEIC/HEIF ve PDF · Fotoğraflar OpenCV.wasm ile doğrultulup iyileştirilir;
            taranmış belgeler ve PDF&apos;ler yerel Tesseract.wasm (SIMD) ile metne dönüştürülür.
          </p>

          <div className="studio-upload-actions">
            <span className="dropzone-cta">Belge / Fotoğraf Seç</span>
            <button
              type="button"
              className="studio-camera-btn inline-icon-text"
              onClick={(e) => {
                e.stopPropagation();
                cameraInputRef.current?.click();
              }}
            >
              <Camera size={16} strokeWidth={2} aria-hidden="true" />
              <span>Kamera ile Çek</span>
            </button>
          </div>

          <p className="studio-engine-note">
            {engineReady ? (
              <>
                <CheckCircle2 size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />{' '}
                OpenCV.wasm hazır · Tesseract.wasm (TR/EN) talep üzerine çevrimdışı yüklenir
              </>
            ) : (
              <>
                <Zap size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" /> OpenCV 4.12
                WASM ve Tesseract.wasm SIMD (TR/EN) harici CDN kullanmadan yerel olarak önbelleklenir.
              </>
            )}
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
              <span className="badge badge-engine">
                {isPdfDoc ? 'PDF + Tesseract.wasm' : 'OpenCV.wasm + OCR'}
              </span>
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
                    <span className="inline-icon-text">
                      <Search size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                      <span>OpenCV.wasm belge sınırlarını algılıyor...</span>
                    </span>
                  ) : detectionMeta ? (
                    <span>
                      {detectionMeta.detected ? (
                        <CheckCircle2 size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                      ) : (
                        <Info size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                      )}{' '}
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
                    className="studio-tool-btn inline-icon-text"
                    onClick={handleRedetect}
                    disabled={isBusy}
                  >
                    <Crosshair size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Yeniden Algıla</span>
                  </button>
                  <button
                    type="button"
                    className="studio-tool-btn inline-icon-text"
                    onClick={handleSelectFullFrame}
                    disabled={isBusy}
                  >
                    <Maximize2 size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Tam Sayfa</span>
                  </button>
                  <button
                    type="button"
                    className="studio-tool-btn inline-icon-text"
                    onClick={handleRotate90}
                    disabled={isBusy}
                  >
                    <RotateCw size={14} strokeWidth={2} aria-hidden="true" />
                    <span>90° Döndür</span>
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
                      <strong className="privacy-checkbox-title inline-icon-text">
                        <Scissors size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                        <span>Safety Shrink (%1,5 Kenar Güvenlik Kırpması)</span>
                      </strong>
                      <small className="option-hint">
                        Perspektif düzeltme sırasında belge kenarlarında kalabilecek koyu masa/arka
                        plan çizgilerini otomatik eler (Gagan vd., 2026).
                      </small>
                    </span>
                  </label>
                </div>
              </div>

              <div className="action-buttons studio-action-buttons">
                <button
                  type="button"
                  className={`convert-button ${!isBusy && !ocrBusy && !redactionBusy && corners ? 'active' : 'disabled'}`}
                  onClick={handleRunScan}
                  disabled={isBusy || ocrBusy || redactionBusy || !corners}
                >
                  {busyStage === 'preparing' ? (
                    'Görsel Hazırlanıyor...'
                  ) : busyStage === 'detecting' ? (
                    'Sınırlar Algılanıyor...'
                  ) : busyStage === 'scanning' ? (
                    'Perspektif Düzeltiliyor ve İyileştiriliyor...'
                  ) : (
                    <span className="inline-icon-text">
                      <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
                      <span>Belgeyi Tara ve Üst Verisiz Oluştur</span>
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  className={`pipeline-auto-button ${!isBusy && !ocrBusy && !redactionBusy && corners ? 'active' : 'disabled'}`}
                  onClick={handleRunFullPipeline}
                  disabled={isBusy || ocrBusy || redactionBusy || !corners}
                  title="OpenCV.wasm tarama, üst veri doğrulama, Wasm SIMD OCR ve otomatik PII tespitini tek seferde uçtan uca çalıştırır"
                >
                  {busyStage === 'pipeline_scan' ? (
                    '1/2 Perspektif Düzeltiliyor (OpenCV.wasm)...'
                  ) : busyStage === 'pipeline_ocr' ? (
                    `2/2 OCR & PII Tespiti (${ocrProgress?.progress ?? 0}%)...`
                  ) : (
                    <span className="inline-icon-text">
                      <Zap size={16} strokeWidth={2} aria-hidden="true" />
                      <span>Tek Tıkla: Tara → OCR → PII Tespit Et</span>
                    </span>
                  )}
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
                <span className="output-file-name inline-icon-text">
                  <CheckCircle2 size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>{scanResult.fileName}</span>
                </span>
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
                  className="preview-pdf-link inline-icon-text"
                >
                  <FileText size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" />
                  <span>Temiz PDF Belgesini Yeni Sekmede Önizle</span>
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

          {(isPdfDoc || preparedDoc) && (
            <OcrPanel
              isPdfMode={isPdfDoc}
              hasScannedImage={Boolean(scanResult?.previewImageBlob)}
              ocrLang={ocrLang}
              onChangeLang={setOcrLang}
              ocrTarget={ocrTarget}
              onChangeTarget={setOcrTarget}
              forcePdfOcr={forcePdfOcr}
              onChangeForcePdfOcr={setForcePdfOcr}
              ocrBusy={ocrBusy}
              ocrProgress={ocrProgress}
              ocrResult={ocrResult}
              ocrPreviewUrl={ocrPreviewUrl}
              ocrTelemetry={ocrTelemetry}
              ocrError={ocrError}
              onRunOcr={handleRunOcr}
              onCancelOcr={handleCancelOcr}
              sourceFileName={sourceFile.name}
              activePageNumber={effectiveActivePage}
              totalPages={totalOcrPages}
              onChangePage={handleChangePdfPage}
              pagePreviewLoading={pagePreviewLoading}
            />
          )}

          {ocrResult && (
            <div ref={redactionSectionRef}>
              <RedactionPanel
                isPdfMode={isPdfDoc}
                ocrResult={ocrResult}
                previewUrl={ocrPreviewUrl}
                findings={piiFindings}
                unmappedFindings={unmappedPiiFindings}
                onChangeFindings={handleFindingsChange}
                includeContextual={includeContextualPii}
                onChangeIncludeContextual={handleToggleContextualPii}
                enableTurkishNer={enableTurkishNer}
                onChangeEnableTurkishNer={handleToggleTurkishNer}
                piiBusy={piiBusy}
                piiProgress={piiProgress}
                nerStatus={nerStatus}
                onCancelPii={handleCancelPii}
                redactionStyle={redactionStyle}
                onChangeStyle={setRedactionStyle}
                redactionFormat={redactionFormat}
                onChangeFormat={setRedactionFormat}
                redactionBusy={redactionBusy}
                redactionProgress={redactionProgress}
                redactionError={redactionError}
                redactionResult={redactionResult}
                onApplyRedaction={handleApplyRedaction}
                onCancelRedaction={handleCancelRedaction}
                onDownloadRedacted={handleDownloadRedacted}
                activePageNumber={effectiveActivePage}
                totalPages={totalOcrPages}
                onChangePage={handleChangePdfPage}
                pagePreviewLoading={pagePreviewLoading}
              />
            </div>
          )}
        </div>
      )}

      <footer className="converter-footer">
        <Lock size={14} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Sıfır Veri Çıkışı
        (Zero-Upload): Akıllı tarama, Wasm SIMD OCR, otomatik PII maskeleme ve üst veri temizliği
        tamamen cihazınızın yerel belleğinde çalışır.
      </footer>
    </section>
  );
}

export default DocumentStudio;
