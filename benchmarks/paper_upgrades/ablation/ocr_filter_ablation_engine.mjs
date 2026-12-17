import { markPiiProtectedLineWordIndices } from '../../../src/engines/ocrEngine.js';

function clampCoord(val, maxVal) {
  const num = Number.isFinite(val) ? Math.round(val) : 0;
  if (!Number.isFinite(maxVal) || maxVal <= 0) return Math.max(0, num);
  return Math.max(0, Math.min(maxVal, num));
}

function normalizeBbox(bbox, maxW, maxH) {
  const x0 = clampCoord(bbox?.x0, maxW);
  const y0 = clampCoord(bbox?.y0, maxH);
  const x1 = Math.max(x0 + 1, clampCoord(bbox?.x1, maxW));
  const y1 = Math.max(y0 + 1, clampCoord(bbox?.y1, maxH));
  return { x0, y0, x1, y1 };
}

const PURE_SYMBOL_OR_LINE_REGEX = /^[\s|_—–=~·•.,:;'"`^~\\/\-*+<>()[\]{}«»“”‘’]+$/;

/**
 * src/engines/ocrEngine.js içindeki isLikelyOcrNoiseWord fonksiyonunun
 * 4 bağımsız alt-filtre bayrağı ile ayrıştırılmış eşdeğeri:
 * - symbolFilter: Kural 1 (saf noktalama / çizgi / sembol artıkları)
 * - lineBboxFilter: Kural 2 (aşırı ince/uzun çizgi bbox halüsinasyonları)
 * - shortSpeckleFilter: Kural 3 (1-2 karakterli düşük güvenli yazıcı benekleri)
 * - lowConfHallucinationFilter: Kural 4 (düşük güvenli genel halüsinasyon eşikleri)
 */
export function classifyOcrNoiseWord(word, flags = {}) {
  const {
    symbolFilter = true,
    lineBboxFilter = true,
    shortSpeckleFilter = true,
    lowConfHallucinationFilter = true,
  } = flags;

  const text = typeof word?.text === 'string' ? word.text.trim() : '';
  if (!text) return { isNoise: true, reason: 'empty' };

  const conf = Number.isFinite(word?.confidence) ? word.confidence : 0;
  const hasAlnum = /[\p{L}\p{N}]/u.test(text);

  // Kural 1: Saf noktalama / çizgi / sembol içeren token'lar
  if (symbolFilter && (!hasAlnum || PURE_SYMBOL_OR_LINE_REGEX.test(text))) {
    if (text.length === 1 && /^[&%$€£₺@]$/.test(text) && conf >= 75) {
      return { isNoise: false, reason: null };
    }
    return { isNoise: true, reason: 'symbol_or_line' };
  }

  // Kural 2: Aşırı ince/uzun çizgi benzeri bbox'a düşen düşük güvenli halüsinasyonlar
  if (lineBboxFilter && word?.bbox) {
    const bbox = word.bbox;
    const bw = Math.max(1, (bbox.x1 || 0) - (bbox.x0 || 0));
    const bh = Math.max(1, (bbox.y1 || 0) - (bbox.y0 || 0));
    if (conf < 65 && ((bw / bh > 18 && bh <= 12) || (bh / bw > 14 && bw <= 12))) {
      return { isNoise: true, reason: 'line_bbox' };
    }
  }

  const alnumOnly = text.replace(/[^\p{L}\p{N}]/gu, '');

  // Kural 3: Kısa (1-2 karakter) düşük güvenli benek/çizgi uydurmaları
  if (shortSpeckleFilter) {
    if (alnumOnly.length === 1 && conf < 52) {
      if (!/^\d$/.test(alnumOnly) || conf < 38) {
        return { isNoise: true, reason: 'short_speckle' };
      }
    }
    if (alnumOnly.length === 2 && conf < 46) {
      return { isNoise: true, reason: 'short_speckle' };
    }
  }

  // Kural 4: Çok düşük güvenli genel gürültü / halüsinasyon token'ları
  if (lowConfHallucinationFilter) {
    if (alnumOnly.length <= 4 && conf < 32) {
      return { isNoise: true, reason: 'low_conf_hallucination' };
    }
    if (conf < 18) {
      return { isNoise: true, reason: 'low_conf_hallucination' };
    }
  }

  return { isNoise: false, reason: null };
}

/**
 * Kural 5: Tamamı düşük güvenli kısa uydurma token'lardan oluşan çizgi/kenar gürültüsü satırları.
 */
function isLikelyOcrNoiseLine(lineWords) {
  if (!Array.isArray(lineWords) || lineWords.length === 0) return true;
  const avgConf = lineWords.reduce((s, w) => s + (Number(w.confidence) || 0), 0) / lineWords.length;
  const maxConf = lineWords.reduce((m, w) => Math.max(m, Number(w.confidence) || 0), 0);
  const hasSolidWord = lineWords.some((w) => {
    const alnumLen = w.text.replace(/[^\p{L}\p{N}]/gu, '').length;
    return (alnumLen >= 3 && w.confidence >= 55) || (alnumLen >= 2 && w.confidence >= 72);
  });

  return !hasSolidWord && avgConf < 52 && maxConf < 68;
}

/**
 * src/engines/ocrEngine.js içindeki normalizeTesseractBlocks fonksiyonunun
 * bağımsız alt-filtre bayraklarıyla (ablasyon için) parametreleştirilmiş sürümü.
 */
export function normalizeTesseractBlocksAblated(data, width = 0, height = 0, flags = {}) {
  const {
    symbolFilter = true,
    lineBboxFilter = true,
    shortSpeckleFilter = true,
    lowConfHallucinationFilter = true,
    noiseLineFilter = true,
    piiTokenProtection = false,
  } = flags;

  const anyWordFilter =
    symbolFilter || lineBboxFilter || shortSpeckleFilter || lowConfHallucinationFilter;
  const anyFilter = anyWordFilter || noiseLineFilter;

  const words = [];
  const lines = [];
  let rawWordCount = 0;
  let droppedWordCount = 0;
  let protectedPiiWordCount = 0;
  let droppedByRule = {
    symbol_or_line: 0,
    line_bbox: 0,
    short_speckle: 0,
    low_conf_hallucination: 0,
    noise_line: 0,
  };

  const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
  for (const block of blocks) {
    const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs : [];
    for (const para of paragraphs) {
      const paraLines = Array.isArray(para?.lines) ? para.lines : [];
      for (const line of paraLines) {
        const lineWords = [];
        const rawWords = Array.isArray(line?.words) ? line.words : [];
        const normalizedRawLineWords = [];
        for (const w of rawWords) {
          const text = typeof w?.text === 'string' ? w.text.trim() : '';
          if (!text) continue;
          rawWordCount += 1;
          normalizedRawLineWords.push({
            text,
            confidence: Math.round((Number(w?.confidence) || 0) * 10) / 10,
            bbox: normalizeBbox(w?.bbox, width, height),
          });
        }

        const protectedIdxSet =
          piiTokenProtection && anyFilter
            ? markPiiProtectedLineWordIndices(normalizedRawLineWords)
            : new Set();
        let lineHasProtectedPii = false;

        for (let wIdx = 0; wIdx < normalizedRawLineWords.length; wIdx += 1) {
          const wordItem = normalizedRawLineWords[wIdx];
          const isProtected = protectedIdxSet.has(wIdx);
          if (anyWordFilter) {
            const cls = classifyOcrNoiseWord(wordItem, {
              symbolFilter,
              lineBboxFilter,
              shortSpeckleFilter,
              lowConfHallucinationFilter,
            });
            if (cls.isNoise) {
              if (isProtected) {
                protectedPiiWordCount += 1;
              } else {
                droppedWordCount += 1;
                if (cls.reason && droppedByRule[cls.reason] !== undefined) {
                  droppedByRule[cls.reason] += 1;
                }
                continue;
              }
            }
          }
          if (isProtected) lineHasProtectedPii = true;
          lineWords.push(wordItem);
        }

        if (noiseLineFilter && !lineHasProtectedPii && lineWords.length > 0 && isLikelyOcrNoiseLine(lineWords)) {
          droppedWordCount += lineWords.length;
          droppedByRule.noise_line += lineWords.length;
          continue;
        }

        if (lineWords.length > 0) {
          for (const item of lineWords) words.push(item);
          const lineText = lineWords.map((item) => item.text).join(' ');
          const lineConf =
            Math.round(
              (lineWords.reduce((s, item) => s + item.confidence, 0) / lineWords.length) * 10
            ) / 10;
          lines.push({
            text: lineText,
            confidence: lineConf,
            bbox: normalizeBbox(line?.bbox, width, height),
            words: lineWords,
          });
        } else if (!anyFilter) {
          const fallbackLineText = typeof line?.text === 'string' ? line.text.trim() : '';
          if (fallbackLineText) {
            lines.push({
              text: fallbackLineText,
              confidence: Math.round((Number(line?.confidence) || 0) * 10) / 10,
              bbox: normalizeBbox(line?.bbox, width, height),
              words: [],
            });
          }
        }
      }
    }
  }

  if (words.length === 0 && Array.isArray(data?.words)) {
    for (const w of data.words) {
      const text = typeof w?.text === 'string' ? w.text.trim() : '';
      if (!text) continue;
      rawWordCount += 1;
      const wordItem = {
        text,
        confidence: Math.round((Number(w?.confidence) || 0) * 10) / 10,
        bbox: normalizeBbox(w?.bbox, width, height),
      };
      if (anyWordFilter) {
        const cls = classifyOcrNoiseWord(wordItem, {
          symbolFilter,
          lineBboxFilter,
          shortSpeckleFilter,
          lowConfHallucinationFilter,
        });
        if (cls.isNoise) {
          droppedWordCount += 1;
          if (cls.reason && droppedByRule[cls.reason] !== undefined) {
            droppedByRule[cls.reason] += 1;
          }
          continue;
        }
      }
      words.push(wordItem);
    }
  }

  const rebuiltFromLines = lines.map((l) => l.text).join('\n').trim();
  const rawText = typeof data?.text === 'string' ? data.text.trim() : '';
  const text =
    rebuiltFromLines ||
    (words.length > 0 ? words.map((w) => w.text).join(' ') : anyFilter ? '' : rawText);

  const confidence =
    droppedWordCount === 0 && Number.isFinite(data?.confidence) && data.confidence >= 0
      ? Math.round(data.confidence * 10) / 10
      : words.length > 0
        ? Math.round(
            (words.reduce((sum, item) => sum + item.confidence, 0) / words.length) * 10
          ) / 10
        : Number.isFinite(data?.confidence) && data.confidence >= 0
          ? Math.round(data.confidence * 10) / 10
          : 0;

  return {
    text,
    confidence,
    words,
    lines,
    stats: {
      rawWordCount,
      keptWordCount: words.length,
      droppedWordCount,
      protectedPiiWordCount,
      droppedByRule,
    },
  };
}
