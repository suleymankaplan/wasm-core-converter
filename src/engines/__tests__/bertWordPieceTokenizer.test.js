import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildTokenWindows,
  collectWindowPredictions,
  decodePerEntitiesFromPredictions,
  parseVocabTxt,
  preTokenizeWithOffsets,
  tokenizeText,
} from '../bertWordPieceTokenizer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const VOCAB_PATH = path.resolve(
  __dirname,
  '../../../public/ner/bert-tr-cased-ner-int8-v1/vocab.txt'
);

// Self-contained minimal vocabulary so unit tests pass cleanly even before running prepare:ner-model.
function buildMinimalVocab() {
  const tokens = [
    '[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]',
    'Mustafa', 'Kemal', 'Atatürk', '19', 'Mayıs', '1919', "'", 'da', 'Samsun', 'a', 'çıktı', '.',
    'İsmail', 'Özdemir', 've', 'Işık', 'Demir',
    'Ahmet', 'Yılmaz', 'Ayşe', 'Kaya', 'Mehmet', 'Kerem', 'in',
    'ofisi', 'Ankara', 'şubesinde', ',', 'Kuzey', 'Anadolu', 'A', 'Ş', 'için', 'açıldı',
    'Belge', 'R', 'Korkmaz', 'tarafından', 'iletildi',
    'geldi', 'Sonra', 'gitti', 'Zeynep', '🚀', '📄', '🎉',
    'Fatma', '-', 'Nur', 'Doç', 'Dr', '(', ')', 'kelime', '##0', '##1', '##2', '##3',
  ];
  const map = new Map();
  tokens.forEach((tok, idx) => map.set(tok, idx));
  return map;
}

const vocab = fs.existsSync(VOCAB_PATH)
  ? parseVocabTxt(fs.readFileSync(VOCAB_PATH, 'utf8'))
  : buildMinimalVocab();

describe('bertWordPieceTokenizer (UTF-16 offsets & Turkish edge cases)', () => {
  it('preserves exact UTF-16 half-open [start, end) offsets across Turkish İ/ı/I/i, NFD marks, emojis, apostrophes, hyphens, and newlines', () => {
    const samples = [
      "Mustafa Kemal Atatürk 19 Mayıs 1919'da Samsun'a çıktı.",
      'İsmail Özdemir ve Işık Demir',
      'i\u0307stanbul I\u0307zmir g\u0306u\u0308nes\u0327',
      '🚀 Ahmet Yılmaz 📄 Ayşe Kaya 🎉',
      'Fatma-Nur Kaya-Demir (Doç. Dr.)\nMehmet Demir',
      "Ahmet Yılmaz'ın belgesi, Ahmet Yılmaz tarafından imzalandı.",
    ];

    for (const text of samples) {
      const { words, tokens } = tokenizeText(text, vocab);
      expect(words.length).toBeGreaterThan(0);
      expect(tokens.length).toBeGreaterThan(0);
      for (const w of words) {
        expect(w.start).toBeGreaterThanOrEqual(0);
        expect(w.end).toBeGreaterThan(w.start);
        expect(w.end).toBeLessThanOrEqual(text.length);
        expect(text.slice(w.start, w.end)).toBe(w.raw);
      }
      for (const t of tokens) {
        expect(t.start).toBeGreaterThanOrEqual(0);
        expect(t.end).toBeGreaterThan(t.start);
        expect(t.end).toBeLessThanOrEqual(text.length);
      }
    }
  });

  it('handles emoji surrogate pairs without shifting subsequent entity offsets', () => {
    const text = '🚀 Ahmet Yılmaz 🎉';
    const tokenized = tokenizeText(text, vocab);
    const preds = tokenized.tokens.map(() => ({ labelId: 0, score: 0.99 }));
    const ahmetIdx = tokenized.words.find((w) => w.raw === 'Ahmet').firstTokenIdx;
    const yilmazIdx = tokenized.words.find((w) => w.raw === 'Yılmaz').firstTokenIdx;
    preds[ahmetIdx] = { labelId: 1, score: 0.98 }; // B-PER
    preds[yilmazIdx] = { labelId: 2, score: 0.97 }; // I-PER

    const ents = decodePerEntitiesFromPredictions(text, tokenized, preds);
    expect(ents).toHaveLength(1);
    expect(ents[0].text).toBe('Ahmet Yılmaz');
    expect(text.slice(ents[0].start, ents[0].end)).toBe('Ahmet Yılmaz');
  });

  it('keeps duplicate name occurrences distinct with their own exact spans', () => {
    const text = 'Ahmet Yılmaz geldi. Sonra Ahmet Yılmaz gitti.';
    const tokenized = tokenizeText(text, vocab);
    const preds = tokenized.tokens.map(() => ({ labelId: 0, score: 0.99 }));
    const ahmetWords = tokenized.words.filter((w) => w.raw === 'Ahmet');
    const yilmazWords = tokenized.words.filter((w) => w.raw === 'Yılmaz');
    expect(ahmetWords).toHaveLength(2);

    for (let i = 0; i < 2; i += 1) {
      preds[ahmetWords[i].firstTokenIdx] = { labelId: 1, score: 0.99 };
      preds[yilmazWords[i].firstTokenIdx] = { labelId: 2, score: 0.98 };
    }

    const ents = decodePerEntitiesFromPredictions(text, tokenized, preds);
    expect(ents).toHaveLength(2);
    expect(ents[0].start).toBe(0);
    expect(ents[0].end).toBe(12);
    expect(ents[1].start).toBe(text.lastIndexOf('Ahmet Yılmaz'));
    expect(ents[1].end).toBe(ents[1].start + 12);
  });

  it('strips Turkish apostrophe inflection suffixes and ignores ORG/LOC labels', () => {
    const text = "Kerem'in ofisi Ankara şubesinde, Kuzey Anadolu A.Ş. için açıldı.";
    const tokenized = tokenizeText(text, vocab);
    const preds = tokenized.tokens.map(() => ({ labelId: 0, score: 0.99 }));

    const keremW = tokenized.words.find((w) => w.raw === 'Kerem');
    const aposW = tokenized.words.find((w) => w.raw === "'");
    const inW = tokenized.words.find((w) => w.raw === 'in');
    const ankaraW = tokenized.words.find((w) => w.raw === 'Ankara');
    const kuzeyW = tokenized.words.find((w) => w.raw === 'Kuzey');
    const anadoluW = tokenized.words.find((w) => w.raw === 'Anadolu');

    preds[keremW.firstTokenIdx] = { labelId: 1, score: 0.99 }; // B-PER
    preds[aposW.firstTokenIdx] = { labelId: 2, score: 0.85 }; // I-PER
    preds[inW.firstTokenIdx] = { labelId: 2, score: 0.80 }; // I-PER suffix
    preds[ankaraW.firstTokenIdx] = { labelId: 5, score: 0.99 }; // B-LOC (ignored)
    preds[kuzeyW.firstTokenIdx] = { labelId: 3, score: 0.99 }; // B-ORG (ignored)
    preds[anadoluW.firstTokenIdx] = { labelId: 4, score: 0.99 }; // I-ORG (ignored)

    const ents = decodePerEntitiesFromPredictions(text, tokenized, preds);
    expect(ents).toHaveLength(1);
    expect(ents[0].text).toBe('Kerem');
    expect(ents[0].label).toBe('PERSON');
  });

  it('recovers initial letter preceding stray dot (e.g. A. R. Korkmaz)', () => {
    const text = 'Belge A. R. Korkmaz tarafından iletildi.';
    const tokenized = tokenizeText(text, vocab);
    const preds = tokenized.tokens.map(() => ({ labelId: 0, score: 0.99 }));
    const dot1 = tokenized.words.find((w) => w.raw === '.');
    const rW = tokenized.words.find((w) => w.raw === 'R');
    const dot2 = tokenized.words.filter((w) => w.raw === '.')[1];
    const kW = tokenized.words.find((w) => w.raw === 'Korkmaz');
    preds[dot1.firstTokenIdx] = { labelId: 1, score: 0.99 };
    preds[rW.firstTokenIdx] = { labelId: 2, score: 0.99 };
    preds[dot2.firstTokenIdx] = { labelId: 2, score: 0.99 };
    preds[kW.firstTokenIdx] = { labelId: 2, score: 0.99 };

    const ents = decodePerEntitiesFromPredictions(text, tokenized, preds);
    expect(ents).toHaveLength(1);
    expect(ents[0].text).toBe('A. R. Korkmaz');
  });

  it('splits long documents into overlapping windows and preserves entities crossing the boundary without duplicates', () => {
    const filler = Array.from({ length: 120 }, (_, i) => `kelime${i}`).join(' ');
    const text = `${filler} Zeynep Kaya ${filler} Mehmet Demir ${filler}`;
    const tokenized = tokenizeText(text, vocab);
    expect(tokenized.tokens.length).toBeGreaterThan(384);

    const windows = buildTokenWindows(tokenized, { maxContentTokens: 160, overlapTokens: 40 });
    expect(windows.length).toBeGreaterThan(1);

    // Every token must be owned by EXACTLY one window keepRange
    const owned = new Array(tokenized.tokens.length).fill(0);
    for (const w of windows) {
      expect(w.seqLen).toBeLessThanOrEqual(162);
      expect(Number(w.inputIds[0])).toBe(2); // [CLS]
      expect(Number(w.inputIds[w.seqLen - 1])).toBe(3); // [SEP]
      for (let t = w.keepStart; t < w.keepEnd; t += 1) {
        owned[t] += 1;
      }
    }
    expect(owned.every((c) => c === 1)).toBe(true);

    // Simulate logits predicting Zeynep Kaya and Mehmet Demir
    const targetPreds = new Array(tokenized.tokens.length);
    const labelMap = new Map();
    for (const w of tokenized.words) {
      if (w.raw === 'Zeynep' || w.raw === 'Mehmet') labelMap.set(w.firstTokenIdx, 1);
      if (w.raw === 'Kaya' || w.raw === 'Demir') labelMap.set(w.firstTokenIdx, 2);
    }
    for (const win of windows) {
      const logits = new Float32Array(win.seqLen * 7);
      for (let pos = 0; pos < win.seqLen; pos += 1) {
        logits[pos * 7 + 0] = 5.0; // default O
      }
      for (let t = win.tokenStart; t < win.tokenEnd; t += 1) {
        const lid = labelMap.get(t);
        if (lid !== undefined) {
          const pos = t - win.tokenStart + 1;
          logits[pos * 7 + 0] = 0.0;
          logits[pos * 7 + lid] = 6.0;
        }
      }
      collectWindowPredictions(logits, 7, win, targetPreds);
    }

    const ents = decodePerEntitiesFromPredictions(text, tokenized, targetPreds);
    expect(ents.map((e) => e.text)).toEqual(['Zeynep Kaya', 'Mehmet Demir']);
  });

  it('keeps line breaks out of cross-line entity merging', () => {
    const text = 'Ahmet Yılmaz\nMehmet Demir';
    const words = preTokenizeWithOffsets(text);
    expect(words.map((w) => w.raw)).toEqual(['Ahmet', 'Yılmaz', 'Mehmet', 'Demir']);
    const tokenized = tokenizeText(text, vocab);
    const preds = tokenized.tokens.map(() => ({ labelId: 0, score: 0.99 }));
    preds[tokenized.words[0].firstTokenIdx] = { labelId: 1, score: 0.99 };
    preds[tokenized.words[1].firstTokenIdx] = { labelId: 2, score: 0.99 };
    preds[tokenized.words[2].firstTokenIdx] = { labelId: 2, score: 0.99 };
    preds[tokenized.words[3].firstTokenIdx] = { labelId: 2, score: 0.99 };

    const ents = decodePerEntitiesFromPredictions(text, tokenized, preds, { stopAtNewline: true });
    expect(ents.map((e) => e.text)).toEqual(['Ahmet Yılmaz', 'Mehmet Demir']);
  });
});
