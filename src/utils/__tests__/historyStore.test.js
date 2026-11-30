import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_OPT_IN_KEY,
  LEGACY_STORAGE_KEY,
  addHistoryEntry,
  clearHistory,
  createMemoryHistoryStore,
  getHistory,
  isHistoryEnabled,
  maskFileName,
  removeHistoryEntry,
  setHistoryEnabled,
} from '../historyStore';

function createMemoryPrefStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

describe('historyStore (Privacy-by-Design IndexedDB)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults history persistence opt-in to false and toggles cleanly', () => {
    const prefStorage = createMemoryPrefStorage();

    expect(isHistoryEnabled(prefStorage)).toBe(false);
    expect(isHistoryEnabled()).toBe(false);

    expect(setHistoryEnabled(true, prefStorage)).toBe(true);
    expect(prefStorage.getItem(HISTORY_OPT_IN_KEY)).toBe('true');
    expect(isHistoryEnabled(prefStorage)).toBe(true);

    expect(setHistoryEnabled(false, prefStorage)).toBe(false);
    expect(prefStorage.getItem(HISTORY_OPT_IN_KEY)).toBe('false');
    expect(isHistoryEnabled(prefStorage)).toBe(false);
  });

  it('anonymizes sensitive filenames while preserving extensions', () => {
    expect(maskFileName('Ahmet_Yilmaz_TCKN.pdf')).toBe('Ah***KN.pdf');
    expect(maskFileName('ab.jpg')).toBe('**.jpg');
    expect(maskFileName('a.png')).toBe('*.png');
    expect(maskFileName('clip.mov')).toBe('****.mov');
    expect(maskFileName('ahmet.pdf')).toBe('a***t.pdf');
    expect(maskFileName('sample.png')).toBe('sa***le.png');
    expect(maskFileName('gizli_sozlesme')).toBe('gi***me');
    expect(maskFileName('')).toBe('***');
    expect(maskFileName(null)).toBe('***');
  });

  it('adds with masked filenames, reads newest first, removes, and clears entries asynchronously', async () => {
    const store = createMemoryHistoryStore();
    expect(await getHistory(store)).toEqual([]);

    const first = await addHistoryEntry(
      {
        fileName: 'Ahmet_Yilmaz_TCKN.pdf',
        sourceFormat: 'pdf',
        targetFormat: 'jpg',
        inputSize: 2048,
        outputSize: 1024,
        engine: 'pdfjs',
      },
      store
    );

    const second = await addHistoryEntry(
      {
        fileName: 'ab.jpg',
        sourceFormat: 'jpg',
        targetFormat: 'jpg',
        inputSize: 50000,
        outputSize: 48000,
        engine: 'canvas',
      },
      store
    );

    expect(first.fileName).toBe('Ah***KN.pdf');
    expect(second.fileName).toBe('**.jpg');

    const list = await getHistory(store);
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe(second.id);
    expect(list[0].fileName).toBe('**.jpg');
    expect(list[1].id).toBe(first.id);
    expect(list[1].fileName).toBe('Ah***KN.pdf');

    const afterDelete = await removeHistoryEntry(second.id, store);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].id).toBe(first.id);
    expect(afterDelete[0].fileName).toBe('Ah***KN.pdf');

    expect(await clearHistory(store)).toEqual([]);
    expect(await getHistory(store)).toEqual([]);
  });

  it('removes legacy localStorage history key during clearHistory', async () => {
    const store = createMemoryHistoryStore();
    const fakeLocalStorage = createMemoryPrefStorage();
    fakeLocalStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify([{ fileName: 'sensitive.pdf' }]));
    vi.stubGlobal('window', { localStorage: fakeLocalStorage });

    await addHistoryEntry(
      { fileName: 'fatura_2026.pdf', sourceFormat: 'pdf', targetFormat: 'png' },
      store
    );

    expect(fakeLocalStorage.getItem(LEGACY_STORAGE_KEY)).not.toBeNull();

    const cleared = await clearHistory(store);
    expect(cleared).toEqual([]);
    expect(await getHistory(store)).toEqual([]);
    expect(fakeLocalStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it('caps stored entries at 50 and keeps the newest entries', async () => {
    const store = createMemoryHistoryStore();
    const added = [];
    for (let i = 0; i < 60; i++) {
      const entry = await addHistoryEntry(
        {
          fileName: `document_${String(i).padStart(2, '0')}.png`,
          sourceFormat: 'png',
          targetFormat: 'jpg',
        },
        store
      );
      added.push(entry);
    }

    const list = await getHistory(store);
    expect(list).toHaveLength(50);
    expect(list[0].id).toBe(added[59].id);
    expect(list[49].id).toBe(added[10].id);

    const rawRecords = await store.getAll();
    expect(rawRecords).toHaveLength(50);
  });
});
