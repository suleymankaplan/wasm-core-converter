/**
 * Dijital (metin katmanlı) PDF sayfalarında PDF.js getTextContent() çıktılarını
 * piksel koordinatlı kelime bounding box'larına (x0, y0, x1, y1) dönüştürür.
 * Böylece taranmamış dijital PDF'ler Wasm OCR'a gerek kalmadan milisaniyeler içinde
 * Faz 4 PII redaksiyon boru hattına uygun kelime+koordinat çıktısı üretir.
 */

const MIN_DIGITAL_TEXT_CHARS = 4;

// Orantılı PDF fontları (Helvetica/Arial/DejaVu Sans) için normalize karakter genişlik ağırlıkları
const THIN_LETTERS = new Set(['i', 'l', 'ı', 'j']);
const ULTRA_NARROW_CHARS = new Set(['I', 'İ', '.', ',', ':', ';', '!', '|', "'", '`']);
const NARROW_CHARS = new Set(['t', 'f', 'r', '(', ')', '[', ']', '{', '}', '-', '/', '\\', '"']);
const WIDE_CHARS = new Set(['m', 'w', 'M']);
const EXTRA_WIDE_CHARS = new Set(['W', '@', '%', '—', '–']);
const WIDE_UPPER_CHARS = new Set(['O', 'Ö', 'Q', 'G', 'Ğ', 'D', 'H', 'N', 'U', 'Ü', 'C', 'Ç']);

export function estimateCharWidthWeight(ch) {
  if (!ch) return 0;
  if (/\s/.test(ch)) return 0.28;
  if (THIN_LETTERS.has(ch)) return 0.23;
  if (ULTRA_NARROW_CHARS.has(ch)) return 0.27;
  if (NARROW_CHARS.has(ch)) return 0.32;
  if (ch >= '0' && ch <= '9') return 0.56;
  if (EXTRA_WIDE_CHARS.has(ch)) return 0.94;
  if (WIDE_CHARS.has(ch)) return 0.83;
  if (WIDE_UPPER_CHARS.has(ch)) return 0.73;
  if ((ch >= 'A' && ch <= 'Z') || ch === 'Ş') return 0.65;
  return 0.54;
}

export function computeCumulativeCharWeights(str) {
  const weights = new Array(str.length + 1);
  weights[0] = 0;
  for (let i = 0; i < str.length; i += 1) {
    weights[i + 1] = weights[i] + estimateCharWidthWeight(str[i]);
  }
  return weights;
}

export function multiplyAffine2D(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function splitItemIntoPositionedWords(
  str,
  x0,
  y0,
  widthPx,
  heightPx,
  pageW,
  pageH,
  { leadingSpaceFromPrev = false } = {}
) {
  const words = [];
  if (!str || !str.trim()) return words;

  const totalChars = str.length;
  const prefixWeights = computeCumulativeCharWeights(str);
  const totalWeight = prefixWeights[totalChars];
  const hasLeadingWs = leadingSpaceFromPrev || /^\s/.test(str);
  const hasTrailingWs = /\s$/.test(str);

  const tokenRegex = /\S+/g;
  let match;
  let tokenIdx = 0;

  while ((match = tokenRegex.exec(str)) !== null) {
    const token = match[0];
    const startIdx = match.index;
    const endIdx = startIdx + token.length;
    const startRatio =
      totalWeight > 0 ? prefixWeights[startIdx] / totalWeight : startIdx / totalChars;
    const endRatio =
      totalWeight > 0 ? prefixWeights[endIdx] / totalWeight : endIdx / totalChars;

    const wx0 = clamp(Math.floor(x0 + startRatio * widthPx), 0, pageW);
    const wx1 = clamp(Math.ceil(x0 + endRatio * widthPx), wx0 + 1, pageW);
    const wy0 = clamp(Math.round(y0), 0, pageH);
    const wy1 = clamp(Math.round(y0 + Math.max(4, heightPx)), wy0 + 1, pageH);

    if (tokenIdx > 0 && words.length > 0) {
      words[words.length - 1]._trailingSpace = true;
    }

    words.push({
      text: token,
      confidence: 100,
      bbox: { x0: wx0, y0: wy0, x1: wx1, y1: wy1 },
      _leadingSpace: tokenIdx === 0 ? hasLeadingWs : true,
      _trailingSpace: false,
    });
    tokenIdx += 1;
  }

  if (words.length > 0 && hasTrailingWs) {
    words[words.length - 1]._trailingSpace = true;
  }

  return words;
}

function shouldMergeAdjacentRuns(prev, next) {
  if (!prev || !next) return false;
  if (prev._trailingSpace || next._leadingSpace) return false;
  if (/\s$/.test(prev.text) || /^\s/.test(next.text)) return false;

  const gap = next.bbox.x0 - prev.bbox.x1;
  const prevLen = Math.max(1, prev.text.length);
  const nextLen = Math.max(1, next.text.length);
  const prevCharW = Math.max(1, (prev.bbox.x1 - prev.bbox.x0) / prevLen);
  const nextCharW = Math.max(1, (next.bbox.x1 - next.bbox.x0) / nextLen);
  const avgCharWidth = (prevCharW + nextCharW) / 2;
  const avgHeight = Math.max(
    6,
    (prev.bbox.y1 - prev.bbox.y0 + (next.bbox.y1 - next.bbox.y0)) / 2
  );

  // Negatif büyük örtüşmeler farklı katman/sütun çakışması olabilir; yalnızca kerning aralığını birleştir
  const minKerningGap = -Math.max(avgCharWidth * 0.85, avgHeight * 0.55);
  if (gap < minKerningGap) return false;

  // Gerçek boşluklar tipik olarak >= 0.17 * fontHeight (~0.25-0.35 * avgCharWidth) olur.
  // Skia/Chrome PDF kerning parçaları ise genellikle <= 0.02 * fontHeight (hatta negatif) boşlukludur.
  const maxMergeGap = Math.min(
    Math.max(1, avgCharWidth * 0.22),
    Math.max(1, avgHeight * 0.14)
  );
  return gap <= maxMergeGap;
}

function mergeLineTextRuns(sortedLineWords) {
  const merged = [];

  for (const rawWord of sortedLineWords) {
    const prev = merged[merged.length - 1];
    if (prev && shouldMergeAdjacentRuns(prev, rawWord)) {
      const prevLen = Math.max(1, prev.text.length);
      const nextLen = Math.max(1, rawWord.text.length);
      const prevConf = Number(prev.confidence) || 0;
      const nextConf = Number(rawWord.confidence) || 0;

      prev.text = `${prev.text}${rawWord.text}`;
      prev.confidence =
        Math.round(((prevConf * prevLen + nextConf * nextLen) / (prevLen + nextLen)) * 10) / 10;
      prev.bbox = {
        x0: Math.min(prev.bbox.x0, rawWord.bbox.x0),
        y0: Math.min(prev.bbox.y0, rawWord.bbox.y0),
        x1: Math.max(prev.bbox.x1, rawWord.bbox.x1),
        y1: Math.max(prev.bbox.y1, rawWord.bbox.y1),
      };
      prev._trailingSpace = Boolean(rawWord._trailingSpace);
    } else {
      merged.push({
        text: rawWord.text,
        confidence: rawWord.confidence,
        bbox: { ...rawWord.bbox },
        _leadingSpace: Boolean(rawWord._leadingSpace),
        _trailingSpace: Boolean(rawWord._trailingSpace),
      });
    }
  }

  return merged.map(({ text, confidence, bbox }) => ({ text, confidence, bbox }));
}

/**
 * Kelime listesini dikey hizaya göre okuma satırlarına gruplar, aynı kelimeye ait
 * kerning parçalarını (Skia/Chrome PDF) birleştirir ve temiz tam metin üretir.
 */
export function groupWordsIntoLines(words) {
  if (!Array.isArray(words) || words.length === 0) {
    return { lines: [], fullText: '' };
  }

  const sorted = [...words].sort((a, b) => {
    const aMidY = (a.bbox.y0 + a.bbox.y1) / 2;
    const bMidY = (b.bbox.y0 + b.bbox.y1) / 2;
    const avgH =
      Math.max(8, (a.bbox.y1 - a.bbox.y0 + (b.bbox.y1 - b.bbox.y0)) / 2);
    if (Math.abs(aMidY - bMidY) <= avgH * 0.55) {
      return a.bbox.x0 - b.bbox.x0;
    }
    return aMidY - bMidY;
  });

  const lines = [];
  for (const word of sorted) {
    const wordMidY = (word.bbox.y0 + word.bbox.y1) / 2;
    const wordH = Math.max(8, word.bbox.y1 - word.bbox.y0);

    const lastLine = lines[lines.length - 1];
    if (lastLine) {
      const lineMidY = (lastLine.bbox.y0 + lastLine.bbox.y1) / 2;
      const lineH = Math.max(8, lastLine.bbox.y1 - lastLine.bbox.y0);
      const tolerance = Math.max(wordH, lineH) * 0.6;

      if (Math.abs(wordMidY - lineMidY) <= tolerance) {
        lastLine.words.push(word);
        lastLine.bbox = {
          x0: Math.min(lastLine.bbox.x0, word.bbox.x0),
          y0: Math.min(lastLine.bbox.y0, word.bbox.y0),
          x1: Math.max(lastLine.bbox.x1, word.bbox.x1),
          y1: Math.max(lastLine.bbox.y1, word.bbox.y1),
        };
        continue;
      }
    }

    lines.push({
      words: [word],
      bbox: { ...word.bbox },
    });
  }

  const finalizedLines = lines.map((line) => {
    line.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const mergedWords = mergeLineTextRuns(line.words);
    const text = mergedWords.map((w) => w.text).join(' ');
    const avgConf =
      mergedWords.reduce((sum, w) => sum + (Number(w.confidence) || 0), 0) /
      Math.max(1, mergedWords.length);
    return {
      text,
      confidence: Math.round(avgConf * 10) / 10,
      bbox: line.bbox,
      words: mergedWords,
    };
  });

  return {
    lines: finalizedLines,
    fullText: finalizedLines.map((l) => l.text).join('\n'),
  };
}

function isCorruptedCmapCode(code) {
  return (
    (code >= 0x00 && code <= 0x08) ||
    code === 0x0b ||
    code === 0x0c ||
    (code >= 0x0e && code <= 0x1f) ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0xfffd ||
    (code >= 0xe000 && code <= 0xf8ff)
  );
}

function countCorruptedCmapChars(str) {
  let count = 0;
  for (let i = 0; i < str.length; i += 1) {
    if (isCorruptedCmapCode(str.charCodeAt(i))) count += 1;
  }
  return count;
}

const READABLE_ALNUM_CHAR_REGEX = /[\p{L}\p{N}]/gu;
const PAGE_NUMBER_ONLY_REGEX =
  /^[-–—|•.()\s]*(?:(?:sayfa|page|s\.|p\.)\s*)?\d{1,4}(?:\s*[/|-]\s*\d{1,4})?[-–—|•.()\s]*$/i;

/**
 * Dijital PDF metin katmaninin gercekten okunabilir olup olmadigini denetler.
 * Bozuk ToUnicode CMap iceren kontrol/PUA karakterli sayfalari veya yalnizca sayfa
 * numarasindan olusan taranmis sayfalari OCR yoluna yonlendirir; kisa gecerli metin,
 * sayisal tablo ve matematiksel icerikte gereksiz OCR'a dusmez.
 */
export function evaluatePdfTextLayerQuality(words = [], fullText = '') {
  const safeText = typeof fullText === 'string' ? fullText : '';
  const trimmed = safeText.trim();
  const nonSpaceChars = safeText.replace(/\s+/g, '').length;
  const alnumChars = (safeText.match(READABLE_ALNUM_CHAR_REGEX) || []).length;
  const corruptedChars = countCorruptedCmapChars(safeText);
  const alnumRatio = nonSpaceChars > 0 ? alnumChars / nonSpaceChars : 0;
  const corruptedRatio = nonSpaceChars > 0 ? corruptedChars / nonSpaceChars : 0;
  const hasReadableToken = (words || []).some((w) => /[\p{L}\p{N}]{3,}/u.test(w?.text || ''));
  const isPageNumberOnly = trimmed.length > 0 && PAGE_NUMBER_ONLY_REGEX.test(trimmed);

  const hasUsableTextLayer =
    nonSpaceChars >= MIN_DIGITAL_TEXT_CHARS &&
    !isPageNumberOnly &&
    hasReadableToken &&
    alnumRatio >= 0.3 &&
    corruptedRatio <= 0.15;

  return {
    nonSpaceChars,
    wordCount: Array.isArray(words) ? words.length : 0,
    alnumRatio: Number(alnumRatio.toFixed(4)),
    corruptedRatio: Number(corruptedRatio.toFixed(4)),
    hasReadableToken,
    isPageNumberOnly,
    hasUsableTextLayer,
  };
}

/**
 * PDF.js getTextContent() ve page.getViewport({ scale }) nesnelerinden
 * kelime bazlı piksel bbox ve tam metin çıkarır.
 */
export function extractPdfTextWords(textContent, viewport) {
  const items = Array.isArray(textContent?.items) ? textContent.items : [];
  const vpW = Math.max(1, Math.round(viewport?.width || 1));
  const vpH = Math.max(1, Math.round(viewport?.height || 1));
  const vpTransform = Array.isArray(viewport?.transform)
    ? viewport.transform
    : [1, 0, 0, -1, 0, vpH];
  const scale = Number(viewport?.scale) || Math.hypot(vpTransform[0], vpTransform[1]) || 1;

  const rawWords = [];
  let sawSpaceSinceLastWord = false;

  for (const item of items) {
    const str = typeof item?.str === 'string' ? item.str : '';
    if (!str) continue;
    if (!str.trim()) {
      sawSpaceSinceLastWord = true;
      continue;
    }

    const itemTransform = Array.isArray(item.transform) ? item.transform : [12, 0, 0, 12, 0, 0];
    const tx = multiplyAffine2D(vpTransform, itemTransform);

    const fontHeightPx = Math.max(
      6,
      Math.hypot(tx[2], tx[3]) || Math.abs(item.height || 12) * scale
    );
    const measuredWidthPx = Math.abs(item.width || 0) * scale;
    const widthPx =
      measuredWidthPx > 0
        ? Math.max(1, measuredWidthPx)
        : Math.max(fontHeightPx * 0.35, str.length * fontHeightPx * 0.55);

    // PDF metin başlangıcı taban çizgisidir (baseline); üst kenar yaklaşık fontHeight * 0.85 yukarıdadır.
    const x0 = tx[4];
    const y0 = tx[5] - fontHeightPx * 0.85;

    const itemWords = splitItemIntoPositionedWords(
      str,
      x0,
      y0,
      widthPx,
      fontHeightPx * 1.1,
      vpW,
      vpH,
      { leadingSpaceFromPrev: sawSpaceSinceLastWord }
    );
    for (const w of itemWords) {
      rawWords.push(w);
    }
    sawSpaceSinceLastWord = false;
  }

  const { lines, fullText } = groupWordsIntoLines(rawWords);
  const words = lines.flatMap((l) => l.words);
  const textLayerQuality = evaluatePdfTextLayerQuality(words, fullText);
  const { hasUsableTextLayer } = textLayerQuality;

  return {
    words,
    lines,
    fullText,
    width: vpW,
    height: vpH,
    confidence: words.length > 0 ? 100 : 0,
    hasUsableTextLayer,
    textLayerQuality,
  };
}
