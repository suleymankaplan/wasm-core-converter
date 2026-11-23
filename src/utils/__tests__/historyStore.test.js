import { describe, expect, it } from 'vitest';
import {
  addHistoryEntry,
  clearHistory,
  getHistory,
  removeHistoryEntry,
} from '../historyStore';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

describe('historyStore', () => {
  it('adds, reads, removes, and clears history entries', () => {
    const storage = createMemoryStorage();
    expect(getHistory(storage)).toEqual([]);

    const first = addHistoryEntry(
      {
        fileName: 'sample.png',
        sourceFormat: 'png',
        targetFormat: 'webp',
        inputSize: 2048,
        outputSize: 1024,
        engine: 'canvas',
      },
      storage
    );

    const second = addHistoryEntry(
      {
        fileName: 'clip.mov',
        sourceFormat: 'mov',
        targetFormat: 'mp4',
        inputSize: 50000,
        outputSize: 30000,
        engine: 'ffmpeg',
      },
      storage
    );

    const list = getHistory(storage);
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe(second.id);
    expect(list[1].id).toBe(first.id);

    const afterDelete = removeHistoryEntry(second.id, storage);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].fileName).toBe('sample.png');

    expect(clearHistory(storage)).toEqual([]);
    expect(getHistory(storage)).toEqual([]);
  });

  it('caps stored entries at 50', () => {
    const storage = createMemoryStorage();
    for (let i = 0; i < 60; i++) {
      addHistoryEntry({ fileName: `file_${i}.png`, sourceFormat: 'png', targetFormat: 'jpg' }, storage);
    }
    expect(getHistory(storage)).toHaveLength(50);
  });
});
