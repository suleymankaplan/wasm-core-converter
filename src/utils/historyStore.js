const STORAGE_KEY = 'wasm_converter_history_v1';
const MAX_ENTRIES = 50;

function getStorage(customStorage) {
  if (customStorage) return customStorage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function getHistory(customStorage) {
  const storage = getStorage(customStorage);
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addHistoryEntry(entry, customStorage) {
  const storage = getStorage(customStorage);
  const current = getHistory(storage);
  const newItem = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    fileName: entry.fileName || 'Bilinmeyen Dosya',
    sourceFormat: (entry.sourceFormat || '').toLowerCase(),
    targetFormat: (entry.targetFormat || '').toLowerCase(),
    inputSize: Number(entry.inputSize) || 0,
    outputSize: Number(entry.outputSize) || 0,
    engine: entry.engine || 'unknown',
    createdAt: entry.createdAt || new Date().toISOString(),
  };

  const next = [newItem, ...current].slice(0, MAX_ENTRIES);
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Depolama kotası doluysa sessizce yoksay
    }
  }
  return newItem;
}

export function removeHistoryEntry(id, customStorage) {
  const storage = getStorage(customStorage);
  const next = getHistory(storage).filter((item) => item.id !== id);
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // yoksay
    }
  }
  return next;
}

export function clearHistory(customStorage) {
  const storage = getStorage(customStorage);
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // yoksay
    }
  }
  return [];
}
