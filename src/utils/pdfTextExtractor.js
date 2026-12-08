/**
 * Dijital (metin katmanlı) PDF sayfalarında PDF.js getTextContent() çıktılarını
 * piksel koordinatlı kelime bounding box'larına (x0, y0, x1, y1) dönüştürür.
 * Böylece taranmamış dijital PDF'ler Wasm OCR'a gerek kalmadan milisaniyeler içinde
 * Faz 4 PII redaksiyon boru hattına uygun kelime+koordinat çıktısı üretir.
 */

const MIN_DIGITAL_TEXT_CHARS = 12;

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

function splitItemIntoPositionedWords(str, x0, y0, widthPx, heightPx, pageW, pageH) {
  const words = [];
  if (!str || !str.trim()) return words;

  const totalChars = str.length;
  const tokenRegex = /\S+/g;
  let match;

  while ((match = tokenRegex.exec(str)) !== null) {
    const token = match[0];
    const startRatio = match.index / totalChars;
    const endRatio = (match.index + token.length) / totalChars;

    const wx0 = clamp(Math.round(x0 + startRatio * widthPx), 0, pageW);
    const wx1 = clamp(Math.round(x0 + endRatio * widthPx), wx0 + 1, pageW);
    const wy0 = clamp(Math.round(y0), 0, pageH);
    const wy1 = clamp(Math.round(y0 + Math.max(4, heightPx)), wy0 + 1, pageH);

    words.push({
      text: token,
      confidence: 100,
      bbox: { x0: wx0, y0: wy0, x1: wx1, y1: wy1 },
    });
  }

  return words;
}

/**
 * Kelime listesini dikey hizaya göre okuma satırlarına gruplar ve temiz tam metin üretir.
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
    const text = line.words.map((w) => w.text).join(' ');
    const avgConf =
      line.words.reduce((sum, w) => sum + (Number(w.confidence) || 0), 0) /
      Math.max(1, line.words.length);
    return {
      text,
      confidence: Math.round(avgConf * 10) / 10,
      bbox: line.bbox,
      words: line.words,
    };
  });

  return {
    lines: finalizedLines,
    fullText: finalizedLines.map((l) => l.text).join('\n'),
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

  const words = [];

  for (const item of items) {
    const str = typeof item?.str === 'string' ? item.str : '';
    if (!str.trim()) continue;

    const itemTransform = Array.isArray(item.transform) ? item.transform : [12, 0, 0, 12, 0, 0];
    const tx = multiplyAffine2D(vpTransform, itemTransform);

    const fontHeightPx = Math.max(
      6,
      Math.hypot(tx[2], tx[3]) || Math.abs(item.height || 12) * scale
    );
    const widthPx = Math.max(
      fontHeightPx * 0.4,
      Math.abs(item.width || 0) * scale || str.length * fontHeightPx * 0.55
    );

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
      vpH
    );
    for (const w of itemWords) {
      words.push(w);
    }
  }

  const { lines, fullText } = groupWordsIntoLines(words);
  const nonSpaceChars = fullText.replace(/\s+/g, '').length;
  const hasUsableTextLayer = nonSpaceChars >= MIN_DIGITAL_TEXT_CHARS || words.length >= 3;

  return {
    words,
    lines,
    fullText,
    width: vpW,
    height: vpH,
    confidence: words.length > 0 ? 100 : 0,
    hasUsableTextLayer,
  };
}
