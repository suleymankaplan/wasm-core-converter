import { describe, expect, it } from 'vitest';
import {
  buildPopupPhaseKey,
  buildPopupSummary,
  buildStudioPopupPhaseKey,
  buildStudioPopupSummary,
} from '../conversionPopup';

describe('conversionPopup utilities', () => {
  it('returns null summary and empty phase key when no file is selected', () => {
    expect(buildPopupSummary(null)).toBeNull();
    expect(buildPopupSummary({ hasFile: false })).toBeNull();
    expect(buildPopupPhaseKey({ hasFile: false })).toBe('');
  });

  it('summarizes active conversion with clamped percentage and format route badge', () => {
    const summary = buildPopupSummary({
      hasFile: true,
      fileName: 'klip.mp4',
      sourceFormat: 'mp4',
      targetFormat: 'webm',
      isSameFormat: false,
      processing: true,
      progress: 47.6,
      status: 'Processing',
    });

    expect(summary).toEqual({
      variant: 'processing',
      title: 'Dönüştürülüyor',
      percent: 48,
      showPercent: true,
      indeterminate: false,
      routeBadge: 'MP4 → WEBM',
      fileName: 'klip.mp4',
    });
  });

  it('formats same-format metadata cleaning state properly', () => {
    const summary = buildPopupSummary({
      hasFile: true,
      fileName: 'sozlesme.pdf',
      sourceFormat: 'pdf',
      targetFormat: 'pdf',
      isSameFormat: true,
      processing: true,
      progress: 72,
      status: 'Processing',
    });

    expect(summary?.title).toBe('Üst veriler temizleniyor');
    expect(summary?.routeBadge).toBe('PDF · Temizle');
    expect(summary?.percent).toBe(72);
  });

  it('handles engine loading, downloading, done, error, cancelled, and idle states', () => {
    const loading = buildPopupSummary({
      hasFile: true,
      fileName: 'clip.mov',
      sourceFormat: 'mov',
      targetFormat: 'mp3',
      engineLoading: true,
      loadProgress: 35,
      status: '',
    });
    expect(loading?.variant).toBe('loading');
    expect(loading?.percent).toBe(35);
    expect(loading?.showPercent).toBe(true);

    const downloading = buildPopupSummary({
      hasFile: true,
      fileName: 'clip.mov',
      sourceFormat: 'mov',
      targetFormat: 'mp3',
      status: 'Downloading',
    });
    expect(downloading?.variant).toBe('processing');
    expect(downloading?.indeterminate).toBe(true);

    const done = buildPopupSummary({
      hasFile: true,
      fileName: 'clip.mov',
      sourceFormat: 'mov',
      targetFormat: 'mp3',
      status: 'Done',
    });
    expect(done?.variant).toBe('done');
    expect(done?.percent).toBe(100);

    const error = buildPopupSummary({
      hasFile: true,
      fileName: 'clip.mov',
      sourceFormat: 'mov',
      targetFormat: 'mp3',
      status: 'Error',
    });
    expect(error?.variant).toBe('error');
    expect(error?.showPercent).toBe(false);

    const idle = buildPopupSummary({
      hasFile: true,
      fileName: 'foto.png',
      sourceFormat: 'png',
      targetFormat: 'webp',
      status: '',
    });
    expect(idle?.variant).toBe('idle');
    expect(idle?.title).toBe('Dönüştürmeye hazır');
  });

  it('keeps phase key stable across progress ticks and changes on phase transitions', () => {
    const tick1 = buildPopupPhaseKey({
      hasFile: true,
      fileName: 'video.mp4',
      targetFormat: 'webm',
      status: 'Processing',
      processing: true,
      progress: 12,
    });
    const tick2 = buildPopupPhaseKey({
      hasFile: true,
      fileName: 'video.mp4',
      targetFormat: 'webm',
      status: 'Processing',
      processing: true,
      progress: 89,
    });
    const completed = buildPopupPhaseKey({
      hasFile: true,
      fileName: 'video.mp4',
      targetFormat: 'webm',
      status: 'Done',
      processing: false,
      progress: 100,
    });

    expect(tick1).toBe(tick2);
    expect(completed).not.toBe(tick1);
  });

  it('returns null for idle DocumentStudio state and summarizes active/done/error studio jobs', () => {
    // Boşta (idle) iken pop-up üretmemeli
    expect(
      buildStudioPopupSummary({
        hasFile: true,
        fileName: 'sozlesme.pdf',
        active: false,
      })
    ).toBeNull();

    // Aktif Wasm OCR (Sayfa bazlı yüzde ile)
    const activeOcr = buildStudioPopupSummary({
      hasFile: true,
      fileName: 'sozlesme.pdf',
      active: true,
      activeKind: 'ocr',
      stageLabel: 'Metin tanınıyor... (Sayfa 3/10)',
      badge: 'Wasm OCR · Zorla',
      progress: 34.4,
      hasNumericProgress: true,
    });
    expect(activeOcr).toEqual({
      variant: 'processing',
      title: 'Metin tanınıyor... (Sayfa 3/10)',
      percent: 34,
      showPercent: true,
      indeterminate: false,
      routeBadge: 'Wasm OCR · Zorla',
      fileName: 'sozlesme.pdf',
    });

    // Motor yükleme durumu
    const loading = buildStudioPopupSummary({
      hasFile: true,
      fileName: 'belge.jpg',
      active: true,
      activeKind: 'engine_load',
      stageLabel: 'OpenCV.wasm tarama motoru yükleniyor',
      badge: 'OpenCV.wasm',
      progress: 0,
      hasNumericProgress: false,
    });
    expect(loading?.variant).toBe('loading');
    expect(loading?.indeterminate).toBe(true);

    // Arka planda tamamlanma ve hata bildirimleri
    const done = buildStudioPopupSummary({
      hasFile: true,
      fileName: 'sozlesme.pdf',
      active: false,
      badge: 'Wasm OCR · Zorla',
      outcome: 'done',
      outcomeLabel: 'Wasm OCR & PII tespiti tamamlandı',
    });
    expect(done?.variant).toBe('done');
    expect(done?.percent).toBe(100);

    const err = buildStudioPopupSummary({
      hasFile: true,
      fileName: 'sozlesme.pdf',
      active: false,
      badge: 'Wasm OCR',
      outcome: 'error',
      outcomeLabel: 'Wasm OCR başarısız oldu',
    });
    expect(err?.variant).toBe('error');
    expect(err?.showPercent).toBe(false);

    // Faz anahtarı yüzde artışında sabit kalıp tamamlanmada değişmeli
    const k1 = buildStudioPopupPhaseKey({
      hasFile: true,
      fileName: 'sozlesme.pdf',
      active: true,
      activeKind: 'ocr',
      progress: 20,
    });
    const k2 = buildStudioPopupPhaseKey({
      hasFile: true,
      fileName: 'sozlesme.pdf',
      active: true,
      activeKind: 'ocr',
      progress: 75,
    });
    const kDone = buildStudioPopupPhaseKey({
      hasFile: true,
      fileName: 'sozlesme.pdf',
      active: false,
      activeKind: 'ocr',
      outcome: 'done',
    });
    expect(k1).toBe(k2);
    expect(kDone).not.toBe(k1);
  });
});
