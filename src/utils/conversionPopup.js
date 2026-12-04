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
