export const HISTORY_UPDATED_EVENT = 'wasmdoc:history-updated';

export function buildPopupPhaseKey(snapshot) {
  if (!snapshot || !snapshot.hasFile) return '';
  return [
    snapshot.fileName || '',
    snapshot.targetFormat || '',
    snapshot.status || '',
    snapshot.processing ? '1' : '0',
    snapshot.engineLoading ? '1' : '0',
  ].join('|');
}

export function buildPopupSummary(snapshot) {
  if (!snapshot || !snapshot.hasFile) {
    return null;
  }

  const sourceLabel = (snapshot.sourceFormat || 'DOSYA').toUpperCase();
  const targetLabel = (snapshot.targetFormat || '').toUpperCase();
  const routeBadge = snapshot.isSameFormat
    ? targetLabel
      ? `${targetLabel} · Temizle`
      : 'Üst Veri Temizle'
    : targetLabel
      ? `${sourceLabel} → ${targetLabel}`
      : sourceLabel;

  const rawProgress = Number.isFinite(snapshot.progress) ? snapshot.progress : 0;
  const clampedProgress = Math.max(0, Math.min(100, Math.round(rawProgress)));
  const rawLoadProgress = Number.isFinite(snapshot.loadProgress) ? snapshot.loadProgress : 0;
  const clampedLoadProgress = Math.max(0, Math.min(100, Math.round(rawLoadProgress)));

  if (snapshot.status === 'Downloading') {
    return {
      variant: 'processing',
      title: 'İndirmeye hazırlanıyor...',
      percent: 100,
      showPercent: true,
      indeterminate: true,
      routeBadge,
      fileName: snapshot.fileName,
    };
  }

  if (snapshot.processing || snapshot.status === 'Processing') {
    return {
      variant: 'processing',
      title: snapshot.isSameFormat ? 'Üst veriler temizleniyor' : 'Dönüştürülüyor',
      percent: clampedProgress,
      showPercent: true,
      indeterminate: false,
      routeBadge,
      fileName: snapshot.fileName,
    };
  }

  if (snapshot.engineLoading) {
    return {
      variant: 'loading',
      title: 'Motor hazırlanıyor',
      percent: clampedLoadProgress,
      showPercent: clampedLoadProgress > 0,
      indeterminate: clampedLoadProgress === 0,
      routeBadge,
      fileName: snapshot.fileName,
    };
  }

  if (snapshot.status === 'Done') {
    return {
      variant: 'done',
      title: snapshot.isSameFormat ? 'Temizleme tamamlandı' : 'Dönüştürme tamamlandı',
      percent: 100,
      showPercent: true,
      indeterminate: false,
      routeBadge,
      fileName: snapshot.fileName,
    };
  }

  if (snapshot.status === 'Error') {
    return {
      variant: 'error',
      title: 'İşlem başarısız oldu',
      percent: clampedProgress,
      showPercent: false,
      indeterminate: false,
      routeBadge,
      fileName: snapshot.fileName,
    };
  }

  if (snapshot.status === 'Cancelled') {
    return {
      variant: 'idle',
      title: 'İşlem iptal edildi',
      percent: 0,
      showPercent: false,
      indeterminate: false,
      routeBadge,
      fileName: snapshot.fileName,
    };
  }

  return {
    variant: 'idle',
    title: 'Dönüştürmeye hazır',
    percent: 0,
    showPercent: false,
    indeterminate: false,
    routeBadge,
    fileName: snapshot.fileName,
  };
}

export function buildStudioPopupPhaseKey(snapshot) {
  if (!snapshot || !snapshot.hasFile) return '';
  return [
    snapshot.fileName || '',
    snapshot.activeKind || '',
    snapshot.active ? '1' : '0',
    snapshot.outcome || '',
  ].join('|');
}

/**
 * Belge Stüdyosu için yalnızca aktif işlem (Wasm OCR, Tara -> OCR -> PII,
 * kalıcı redaksiyon, tarama/motor yükleme) veya arka planda yeni tamamlanma/hata
 * durumlarında özet üretir; boşta (idle) iken null döner.
 */
export function buildStudioPopupSummary(snapshot) {
  if (!snapshot || !snapshot.hasFile) {
    return null;
  }

  const fileName = snapshot.fileName || 'Belge';
  const rawPercent = Number.isFinite(snapshot.progress) ? snapshot.progress : 0;
  const clampedPercent = Math.max(0, Math.min(100, Math.round(rawPercent)));

  if (snapshot.active) {
    if (snapshot.activeKind === 'engine_load') {
      return {
        variant: 'loading',
        title: snapshot.stageLabel || 'OpenCV.wasm motoru hazırlanıyor',
        percent: clampedPercent,
        showPercent: clampedPercent > 0,
        indeterminate: clampedPercent === 0,
        routeBadge: snapshot.badge || 'Belge Stüdyosu',
        fileName,
      };
    }

    return {
      variant: 'processing',
      title: snapshot.stageLabel || 'Belge işleniyor',
      percent: clampedPercent,
      showPercent: Boolean(snapshot.hasNumericProgress),
      indeterminate: !snapshot.hasNumericProgress || clampedPercent === 0,
      routeBadge: snapshot.badge || 'Belge Stüdyosu',
      fileName,
    };
  }

  if (snapshot.outcome === 'done') {
    return {
      variant: 'done',
      title: snapshot.outcomeLabel || 'Belge işlemi tamamlandı',
      percent: 100,
      showPercent: true,
      indeterminate: false,
      routeBadge: snapshot.badge || 'Belge Stüdyosu',
      fileName,
    };
  }

  if (snapshot.outcome === 'error') {
    return {
      variant: 'error',
      title: snapshot.outcomeLabel || 'Belge işlemi başarısız oldu',
      percent: clampedPercent,
      showPercent: false,
      indeterminate: false,
      routeBadge: snapshot.badge || 'Belge Stüdyosu',
      fileName,
    };
  }

  return null;
}
