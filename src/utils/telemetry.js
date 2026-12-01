import { maskFileName } from './historyStore';

const MAX_SESSION_RECORDS = 100;
const BYTES_PER_MB = 1024 * 1024;

let telemetrySeq = 0;
let sessionRecords = [];

function round2(num) {
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100) / 100;
}

function defaultNow() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function captureMemorySnapshot(customMemoryProvider) {
  const mem =
    typeof customMemoryProvider === 'function'
      ? customMemoryProvider()
      : typeof performance !== 'undefined' && performance.memory
        ? performance.memory
        : null;

  if (!mem || !Number.isFinite(mem.usedJSHeapSize)) {
    return null;
  }

  return {
    usedMb: round2(mem.usedJSHeapSize / BYTES_PER_MB),
    totalMb: Number.isFinite(mem.totalJSHeapSize)
      ? round2(mem.totalJSHeapSize / BYTES_PER_MB)
      : null,
    limitMb: Number.isFinite(mem.jsHeapSizeLimit)
      ? round2(mem.jsHeapSizeLimit / BYTES_PER_MB)
      : null,
  };
}

function captureEnvironment() {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  return {
    crossOriginIsolated: Boolean(
      typeof globalThis !== 'undefined' && globalThis.crossOriginIsolated
    ),
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    hardwareConcurrency: nav?.hardwareConcurrency || null,
    onLine: typeof nav?.onLine === 'boolean' ? nav.onLine : null,
  };
}

function syncBrowserHook() {
  if (typeof window !== 'undefined') {
    window.__WASMDOC_TELEMETRY__ = {
      getRecords: () => getTelemetryRecords(),
      clear: () => clearTelemetryRecords(),
      toCsv: () => formatTelemetryCsv(sessionRecords),
      toJson: () => formatTelemetryJson(sessionRecords),
    };
  }
}

export function getTelemetryRecords() {
  return sessionRecords.map((item) => ({
    ...item,
    stages: Array.isArray(item.stages) ? item.stages.map((s) => ({ ...s })) : [],
  }));
}

export function recordTelemetryEntry(record) {
  if (!record) return null;
  sessionRecords = [record, ...sessionRecords].slice(0, MAX_SESSION_RECORDS);
  syncBrowserHook();
  return record;
}

export function clearTelemetryRecords() {
  sessionRecords = [];
  syncBrowserHook();
  return [];
}

/**
 * Her belge/medya işleme akışı için aşama bazlı gecikme (ms), JS heap bellek profili (MB)
 * ve üst veri temizleme doğrulama özetini toplayan telemetri oturumu oluşturur.
 */
export function createPipelineTelemetry(options = {}) {
  const now = typeof options.clock === 'function' ? options.clock : defaultNow;
  const memoryProvider = options.memoryProvider;
  const startedAt = now();
  const startMemory = captureMemorySnapshot(memoryProvider);

  let peakHeapMb = startMemory?.usedMb ?? null;
  const activeStages = new Map();
  const completedStages = [];
  let metadataDiff = null;

  const trackPeak = (snap) => {
    if (snap && Number.isFinite(snap.usedMb)) {
      if (peakHeapMb === null || snap.usedMb > peakHeapMb) {
        peakHeapMb = snap.usedMb;
      }
    }
  };

  const startStage = (name) => {
    const snap = captureMemorySnapshot(memoryProvider);
    trackPeak(snap);
    activeStages.set(name, {
      startMs: now(),
      startHeapMb: snap?.usedMb ?? null,
    });
  };

  const endStage = (name, extra = {}) => {
    const active = activeStages.get(name);
    const endMs = now();
    const snap = captureMemorySnapshot(memoryProvider);
    trackPeak(snap);
    activeStages.delete(name);

    const durationMs = active ? round2(Math.max(0, endMs - active.startMs)) : 0;
    const stageEntry = {
      name,
      durationMs,
      heapUsedMb: snap?.usedMb ?? null,
      ...extra,
    };
    completedStages.push(stageEntry);
    return stageEntry;
  };

  const measureStage = async (name, fn) => {
    startStage(name);
    try {
      const value = await fn();
      endStage(name, { ok: true });
      return value;
    } catch (err) {
      endStage(name, { ok: false, errorName: err?.name || 'Error' });
      throw err;
    }
  };

  const setMetadataDiff = (diff) => {
    if (!diff) return;
    metadataDiff = {
      beforeCount: Number(diff.beforeCount) || 0,
      afterCount: Number(diff.afterCount) || 0,
      removedCount: Number(diff.removedCount) || 0,
      beforeIncrementalLayers: Number(diff.beforeIncrementalLayers) || 0,
      afterIncrementalLayers: Number(diff.afterIncrementalLayers) || 0,
      removedIncrementalLayers: Number(diff.removedIncrementalLayers) || 0,
      verifiedClean: Boolean(diff.verifiedClean),
    };
  };

  const finalize = ({
    outputSize = 0,
    status = 'success',
    recordInSession = true,
    extra = {},
  } = {}) => {
    const endMs = now();
    const endMemory = captureMemorySnapshot(memoryProvider);
    trackPeak(endMemory);

    const inputSize = Number(options.inputSize) || 0;
    const safeOutputSize = Number(outputSize) || 0;
    const heapStartMb = startMemory?.usedMb ?? null;
    const heapEndMb = endMemory?.usedMb ?? null;
    const heapDeltaMb =
      heapStartMb !== null && heapEndMb !== null ? round2(heapEndMb - heapStartMb) : null;

    telemetrySeq += 1;
    const record = {
      id: `tel_${Date.now()}_${String(telemetrySeq).padStart(4, '0')}`,
      timestamp: new Date().toISOString(),
      operation: options.operation || 'convert',
      engine: options.engine || 'unknown',
      mode: options.mode || null,
      fileLabel: options.fileName ? maskFileName(options.fileName) : null,
      sourceFormat: (options.sourceFormat || '').toLowerCase(),
      targetFormat: (options.targetFormat || '').toLowerCase(),
      inputSizeBytes: inputSize,
      outputSizeBytes: safeOutputSize,
      sizeDeltaBytes: safeOutputSize - inputSize,
      totalDurationMs: round2(Math.max(0, endMs - startedAt)),
      memory: {
        supported: heapStartMb !== null || heapEndMb !== null,
        heapStartMb,
        heapEndMb,
        heapPeakMb: peakHeapMb,
        heapDeltaMb,
      },
      metadata: metadataDiff,
      environment: captureEnvironment(),
      stages: completedStages.map((s) => ({ ...s })),
      status,
      ...extra,
    };

    if (recordInSession) {
      recordTelemetryEntry(record);
    }

    return record;
  };

  return {
    startStage,
    endStage,
    measureStage,
    setMetadataDiff,
    finalize,
  };
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatTelemetryCsv(records = sessionRecords) {
  const headers = [
    'id',
    'timestamp',
    'operation',
    'engine',
    'mode',
    'fileLabel',
    'sourceFormat',
    'targetFormat',
    'inputSizeBytes',
    'outputSizeBytes',
    'totalDurationMs',
    'heapStartMb',
    'heapPeakMb',
    'heapDeltaMb',
    'metadataBefore',
    'metadataAfter',
    'incrementalRemoved',
    'verifiedClean',
    'crossOriginIsolated',
    'hardwareConcurrency',
    'status',
    'stagesJson',
  ];

  const rows = [headers.join(',')];
  for (const r of records || []) {
    const row = [
      r.id,
      r.timestamp,
      r.operation,
      r.engine,
      r.mode ?? '',
      r.fileLabel ?? '',
      r.sourceFormat,
      r.targetFormat,
      r.inputSizeBytes,
      r.outputSizeBytes,
      r.totalDurationMs,
      r.memory?.heapStartMb ?? '',
      r.memory?.heapPeakMb ?? '',
      r.memory?.heapDeltaMb ?? '',
      r.metadata?.beforeCount ?? '',
      r.metadata?.afterCount ?? '',
      r.metadata?.removedIncrementalLayers ?? '',
      r.metadata ? String(r.metadata.verifiedClean) : '',
      String(Boolean(r.environment?.crossOriginIsolated)),
      r.environment?.hardwareConcurrency ?? '',
      r.status,
      JSON.stringify(r.stages || []),
    ].map(escapeCsvCell);

    rows.push(row.join(','));
  }

  return rows.join('\n');
}

export function formatTelemetryJson(records = sessionRecords) {
  return JSON.stringify(records || [], null, 2);
}

export function formatDurationMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} sn`;
}

syncBrowserHook();
