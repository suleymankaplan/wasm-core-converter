export const HISTORY_DB_NAME = 'wasm_doc_privacy_db';
export const HISTORY_DB_VERSION = 1;
export const HISTORY_STORE_NAME = 'history';
export const HISTORY_OPT_IN_KEY = 'wasm_history_opt_in_v1';
export const LEGACY_STORAGE_KEY = 'wasm_converter_history_v1';

const MAX_ENTRIES = 50;

let entrySequence = 0;

function getPrefStorage(customPrefStorage) {
  if (customPrefStorage) return customPrefStorage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function isHistoryEnabled(customPrefStorage) {
  const storage = getPrefStorage(customPrefStorage);
  if (!storage) return false;
  try {
    return storage.getItem(HISTORY_OPT_IN_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setHistoryEnabled(enabled, customPrefStorage) {
  const nextValue = Boolean(enabled);
  const storage = getPrefStorage(customPrefStorage);
  if (storage) {
    try {
      storage.setItem(HISTORY_OPT_IN_KEY, String(nextValue));
    } catch {
      // Depolama erişimi kısıtlıysa sessizce yoksay
    }
  }
  return nextValue;
}

export function maskFileName(fileName) {
  if (typeof fileName !== 'string') return '***';
  const trimmed = fileName.trim();
  if (!trimmed) return '***';

  const baseName = trimmed.split(/[\\/]/).pop() || '';
  if (!baseName) return '***';

  const lastDot = baseName.lastIndexOf('.');
  const hasExt = lastDot > 0 && lastDot < baseName.length - 1;
  const stem = hasExt ? baseName.slice(0, lastDot) : baseName;
  const ext = hasExt ? baseName.slice(lastDot) : '';

  const chars = Array.from(stem);
  if (chars.length <= 4) {
    return `${'*'.repeat(chars.length)}${ext}`;
  }
  if (chars.length === 5) {
    return `${chars[0]}***${chars[chars.length - 1]}${ext}`;
  }

  return `${chars.slice(0, 2).join('')}***${chars.slice(-2).join('')}${ext}`;
}

export function createMemoryHistoryStore() {
  const records = new Map();
  return {
    async getAll() {
      return Array.from(records.values(), (item) => ({ ...item }));
    },
    async put(item) {
      records.set(item.id, { ...item });
    },
    async delete(id) {
      records.delete(id);
    },
    async clear() {
      records.clear();
    },
  };
}

function openHistoryDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB desteklenmiyor.'));
      return;
    }

    const request = indexedDB.open(HISTORY_DB_NAME, HISTORY_DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(HISTORY_STORE_NAME)) {
        db.createObjectStore(HISTORY_STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB açılamadı.'));
  });
}

function runIndexedDbTransaction(mode, operation) {
  return openHistoryDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        let result;
        const tx = db.transaction(HISTORY_STORE_NAME, mode);
        const store = tx.objectStore(HISTORY_STORE_NAME);

        let request;
        try {
          request = operation(store);
        } catch (err) {
          db.close();
          reject(err);
          return;
        }

        if (request) {
          request.onsuccess = () => {
            result = request.result;
          };
          request.onerror = () => {
            reject(request.error || new Error('IndexedDB isteği başarısız oldu.'));
          };
        }

        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error || new Error('IndexedDB işlemi başarısız oldu.'));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error || new Error('IndexedDB işlemi iptal edildi.'));
        };
      })
  );
}

const indexedDbHistoryStore = {
  getAll: () => runIndexedDbTransaction('readonly', (store) => store.getAll()),
  put: (item) => runIndexedDbTransaction('readwrite', (store) => store.put(item)),
  delete: (id) => runIndexedDbTransaction('readwrite', (store) => store.delete(id)),
  clear: () => runIndexedDbTransaction('readwrite', (store) => store.clear()),
};

function resolveStore(customStore) {
  if (customStore) return customStore;
  if (typeof indexedDB !== 'undefined') {
    return indexedDbHistoryStore;
  }
  return null;
}

function sortEntriesNewestFirst(entries) {
  if (!Array.isArray(entries)) return [];
  return [...entries].sort((a, b) => {
    const timeA = Date.parse(a?.createdAt || '') || 0;
    const timeB = Date.parse(b?.createdAt || '') || 0;
    if (timeB !== timeA) return timeB - timeA;
    const seqA = Number(a?.seq) || 0;
    const seqB = Number(b?.seq) || 0;
    if (seqB !== seqA) return seqB - seqA;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

function removeLegacyLocalStorage() {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // Depolama erişimi kısıtlıysa sessizce yoksay
    }
  }
}

export async function getHistory(customStore) {
  const store = resolveStore(customStore);
  if (!store) return [];
  try {
    const all = await store.getAll();
    return sortEntriesNewestFirst(all).slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

export async function addHistoryEntry(entry = {}, customStore) {
  const store = resolveStore(customStore);
  const seq = ++entrySequence;
  const newItem = {
    id: `${Date.now()}_${String(seq).padStart(6, '0')}_${Math.random().toString(36).slice(2, 8)}`,
    fileName: maskFileName(entry.fileName),
    sourceFormat: (entry.sourceFormat || '').toLowerCase(),
    targetFormat: (entry.targetFormat || '').toLowerCase(),
    inputSize: Number(entry.inputSize) || 0,
    outputSize: Number(entry.outputSize) || 0,
    engine: entry.engine || 'unknown',
    createdAt: entry.createdAt || new Date().toISOString(),
    seq,
  };

  if (store) {
    try {
      await store.put(newItem);
      const sorted = sortEntriesNewestFirst(await store.getAll());
      if (sorted.length > MAX_ENTRIES) {
        const overflow = sorted.slice(MAX_ENTRIES);
        for (const oldItem of overflow) {
          await store.delete(oldItem.id);
        }
      }
    } catch {
      // Depolama kotası veya erişim hatası varsa sessizce yoksay
    }
  }

  return newItem;
}

export async function removeHistoryEntry(id, customStore) {
  const store = resolveStore(customStore);
  if (store) {
    try {
      await store.delete(id);
    } catch {
      // yoksay
    }
  }
  return getHistory(customStore);
}

export async function clearHistory(customStore) {
  const store = resolveStore(customStore);
  if (store) {
    try {
      await store.clear();
    } catch {
      // yoksay
    }
  }
  removeLegacyLocalStorage();
  return [];
}
