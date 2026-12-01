import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearTelemetryRecords,
  createPipelineTelemetry,
  formatDurationMs,
  formatTelemetryCsv,
  formatTelemetryJson,
  getTelemetryRecords,
} from '../telemetry';

describe('telemetry utility', () => {
  beforeEach(() => {
    clearTelemetryRecords();
  });

  it('measures pipeline stages, tracks peak heap MB, masks filename, and exports JSON/CSV', async () => {
    let clockMs = 100;
    const mockClock = () => clockMs;

    const heapSamples = [
      { usedJSHeapSize: 40 * 1024 * 1024, totalJSHeapSize: 80 * 1024 * 1024, jsHeapSizeLimit: 2048 * 1024 * 1024 },
      { usedJSHeapSize: 55 * 1024 * 1024, totalJSHeapSize: 80 * 1024 * 1024, jsHeapSizeLimit: 2048 * 1024 * 1024 },
      { usedJSHeapSize: 92 * 1024 * 1024, totalJSHeapSize: 120 * 1024 * 1024, jsHeapSizeLimit: 2048 * 1024 * 1024 },
      { usedJSHeapSize: 60 * 1024 * 1024, totalJSHeapSize: 120 * 1024 * 1024, jsHeapSizeLimit: 2048 * 1024 * 1024 },
    ];
    let sampleIndex = 0;
    const mockMemory = () => heapSamples[Math.min(sampleIndex++, heapSamples.length - 1)];

    const tel = createPipelineTelemetry({
      operation: 'sanitize',
      engine: 'pdfSanitize',
      mode: 'rewrite',
      sourceFormat: 'pdf',
      targetFormat: 'pdf',
      inputSize: 250000,
      fileName: 'Ahmet_Yilmaz_TCKN.pdf',
      clock: mockClock,
      memoryProvider: mockMemory,
    });

    await tel.measureStage('process', async () => {
      clockMs += 145.5;
      return 'ok';
    });

    tel.setMetadataDiff({
      beforeCount: 6,
      afterCount: 0,
      removedCount: 6,
      beforeIncrementalLayers: 2,
      afterIncrementalLayers: 0,
      removedIncrementalLayers: 2,
      verifiedClean: true,
    });

    clockMs += 20;
    const record = tel.finalize({ outputSize: 180000, status: 'success' });

    expect(record.fileLabel).toBe('Ah***KN.pdf');
    expect(record.totalDurationMs).toBe(165.5);
    expect(record.sizeDeltaBytes).toBe(-70000);
    expect(record.stages).toHaveLength(1);
    expect(record.stages[0].name).toBe('process');
    expect(record.stages[0].durationMs).toBe(145.5);
    expect(record.memory.supported).toBe(true);
    expect(record.memory.heapStartMb).toBe(40);
    expect(record.memory.heapPeakMb).toBe(92);
    expect(record.memory.heapEndMb).toBe(60);
    expect(record.memory.heapDeltaMb).toBe(20);
    expect(record.metadata?.verifiedClean).toBe(true);
    expect(record.metadata?.removedIncrementalLayers).toBe(2);

    const records = getTelemetryRecords();
    expect(records).toHaveLength(1);

    const csv = formatTelemetryCsv(records);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('totalDurationMs');
    expect(lines[0]).toContain('incrementalRemoved');
    expect(lines[1]).toContain('pdfSanitize');
    expect(lines[1]).toContain('Ah***KN.pdf');
    expect(lines[1]).toContain('true');

    const parsedJson = JSON.parse(formatTelemetryJson(records));
    expect(parsedJson).toHaveLength(1);
    expect(parsedJson[0].id).toBe(record.id);
  });

  it('records failed stages and formats durations cleanly', async () => {
    let clockMs = 0;
    const tel = createPipelineTelemetry({
      engine: 'pdfSanitize',
      clock: () => (clockMs += 15),
    });

    await expect(
      tel.measureStage('process', async () => {
        throw new TypeError('bozuk pdf');
      })
    ).rejects.toThrow('bozuk pdf');

    const record = tel.finalize({ status: 'error' });
    expect(record.status).toBe('error');
    expect(record.stages[0].ok).toBe(false);
    expect(record.stages[0].errorName).toBe('TypeError');

    expect(formatDurationMs(42)).toBe('42 ms');
    expect(formatDurationMs(1450)).toBe('1.45 sn');
    expect(formatDurationMs(-5)).toBe('0 ms');
  });
});
