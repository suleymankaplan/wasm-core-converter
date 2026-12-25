import { computeSafeDimensions, DEFAULT_MAX_SCAN_EDGE } from '../utils/scanGeometry';
import { extractPdfTextWords } from '../utils/pdfTextExtractor';
import { ensurePdfEngineLoaded } from './pdfEngine';

export const SUPPORTED_OCR_LANGUAGES = [
  { value: 'tur', label: 'Türkçe (tur)' },
  { value: 'eng', label: 'İngilizce (eng)' },
  { value: 'tur+eng', label: 'Türkçe + İngilizce (tur+eng)' },
];

const ALLOWED_LANG_SET = new Set(SUPPORTED_OCR_LANGUAGES.map((l) => l.value));

const STATUS_LABELS = {
  'loading tesseract core': 'Tesseract Wasm SIMD çekirdeği yükleniyor...',
  'initializing tesseract': 'Wasm OCR çalışma zamanı başlatılıyor...',
  'loading language traineddata': 'Yerel dil modeli (traineddata) yükleniyor...',
  'initializing api': 'OCR dil motoru hazırlanıyor...',
  'recognizing text': 'Metin ve kelime koordinatları çıkarılıyor...',
};

let activeWorker = null;
let activeLang = null;
let activePsm = null;
let workerInitPromise = null;
let activeLoggerHandler = null;

function resolvePsmCode(psmOption = 'auto') {
  if (psmOption === 'single_block' || psmOption === '6' || psmOption === 6) return '6';
  return '3'; // PSM.AUTO
}

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException('İşlem iptal edildi.', 'AbortError');
  }
}

export function normalizeOcrLanguage(lang) {
  if (typeof lang === 'string' && ALLOWED_LANG_SET.has(lang)) {
    return lang;
  }
  return 'tur';
}

export function getTesseractLocalPaths() {
  const base = `${import.meta.env.BASE_URL}tesseract`;
  const resolveUrl = (path) =>
    typeof window !== 'undefined' && window.location?.origin
      ? new URL(path, window.location.origin).href
      : path;

  return {
    workerPath: resolveUrl(`${base}/worker.min.js`),
    corePath: resolveUrl(`${base}/core`),
    langPath: resolveUrl(`${base}/lang-data`),
  };
}

export function isOcrEngineLoaded(lang) {
  if (!activeWorker) return false;
  if (lang) {
    return activeLang === normalizeOcrLanguage(lang);
  }
  return true;
}

export function getLoadedOcrLanguage() {
  return activeLang;
}

export async function cancelOcr() {
  activeLoggerHandler = null;
  const workerToKill = activeWorker;
  activeWorker = null;
  activeLang = null;
  activePsm = null;
  workerInitPromise = null;
  if (workerToKill) {
    try {
      await workerToKill.terminate();
    } catch {
      // yoksay
    }
  }
}

function forwardLogger(message) {
  if (!activeLoggerHandler || !message) return;
  const status = message.status || '';
  const ratio = Number.isFinite(message.progress) ? Math.max(0, Math.min(1, message.progress)) : 0;
  activeLoggerHandler({
    status,
    statusLabel: STATUS_LABELS[status] || status || 'OCR işleniyor...',
    progress: Math.round(ratio * 100),
  });
}

/**
 * Harici CDN kullanmadan yerel public/tesseract/ varlıklarıyla Tesseract.js Wasm SIMD
 * worker'ını başlatır veya mevcut worker'ı hedef dile yeniden başlatır.
 */
export async function ensureOcrEngineLoaded({ lang = 'tur', psm = 'auto', onProgress, signal } = {}) {
  assertNotAborted(signal);
  const safeLang = normalizeOcrLanguage(lang);
  const targetPsm = resolvePsmCode(psm);

  if (activeWorker && activeLang === safeLang) {
    if (activePsm !== targetPsm && typeof activeWorker.setParameters === 'function') {
      await activeWorker.setParameters({ tessedit_pageseg_mode: targetPsm });
      activePsm = targetPsm;
    }
    if (onProgress) {
      onProgress({ status: 'ready', statusLabel: 'OCR motoru hazır', progress: 100 });
    }
    return activeWorker;
  }

  if (workerInitPromise) {
    await workerInitPromise;
    if (activeWorker && activeLang === safeLang) {
      if (activePsm !== targetPsm && typeof activeWorker.setParameters === 'function') {
        await activeWorker.setParameters({ tessedit_pageseg_mode: targetPsm });
        activePsm = targetPsm;
      }
      return activeWorker;
    }
  }

  activeLoggerHandler = onProgress || null;

  const onAbort = () => {
    cancelOcr();
  };
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  const initTask = (async () => {
    try {
      if (activeWorker && activeLang !== safeLang) {
        await activeWorker.reinitialize(safeLang);
        assertNotAborted(signal);
        if (typeof activeWorker.setParameters === 'function') {
          await activeWorker.setParameters({ tessedit_pageseg_mode: targetPsm });
        }
        activeLang = safeLang;
        activePsm = targetPsm;
        return activeWorker;
      }

      const { createWorker, OEM } = await import('tesseract.js');
      assertNotAborted(signal);

      const paths = getTesseractLocalPaths();
      const worker = await createWorker(safeLang, OEM.LSTM_ONLY, {
        workerPath: paths.workerPath,
        corePath: paths.corePath,
        langPath: paths.langPath,
        workerBlobURL: false,
        gzip: true,
        cacheMethod: 'write',
        logger: forwardLogger,
      });

      if (typeof worker.setParameters === 'function') {
        await worker.setParameters({ tessedit_pageseg_mode: targetPsm });
      }

      if (signal?.aborted) {
        try {
          await worker.terminate();
        } catch {
          // yoksay
        }
        throw new DOMException('İşlem iptal edildi.', 'AbortError');
      }

      activeWorker = worker;
      activeLang = safeLang;
      activePsm = targetPsm;
      return worker;
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') {
        await cancelOcr();
        throw new DOMException('İşlem iptal edildi.', 'AbortError');
      }
      await cancelOcr();
      throw err;
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      workerInitPromise = null;
    }
  })();

  workerInitPromise = initTask;
  return initTask;
}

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

const PII_EMAIL_TLD_REGEX =
  /\.(?:com\.tr|org\.tr|net\.tr|edu\.tr|gov\.tr|bel\.tr|pol\.tr|mil\.tr|k12\.tr|av\.tr|dr\.tr|gen\.tr|biz\.tr|info\.tr|co\.uk|com|org|net|edu|gov|io|co|tr|info|biz|me|dev|app|ai|de|uk|fr|nl|eu)(?:[>,;:.!?\])]*)$/i;
const PII_EMAIL_LABEL_REGEX = /(?:e[\s-]?posta|e[\s-]?mail|mail|elektronik\s*posta)/i;
const PII_OCR_AT_TOKEN_REGEX = /^(?:@|©|®|&|\([DOQ0aAoO]\)?)$/;
const PII_URL_PREFIX_REGEX = /^(?:https?:\/\/|www\.)/i;

/**
 * Gurultu filtresinden once tek bir OCR satirindaki olasi PII (ozellikle parcalanmis
 * veya dusuk guvenli e-posta / IBAN / TCKN) token indekslerini isaretler.
 * Genel OCR filtresinin (FUNSD/SROIE) davranisini bozmadan yalnizca PII adaylarini korur.
 */
export function markPiiProtectedLineWordIndices(rawLineWords) {
  const protectedIndices = new Set();
  if (!Array.isArray(rawLineWords) || rawLineWords.length === 0) {
    return protectedIndices;
  }

  const texts = rawLineWords.map((w) => (typeof w?.text === 'string' ? w.text.trim() : ''));
  const joinedLine = texts.join(' ');
  const lineHasEmailLabel = PII_EMAIL_LABEL_REGEX.test(joinedLine);

  for (let i = 0; i < texts.length; i += 1) {
    const t = texts[i];
    if (!t) continue;

    // 1) '@' veya bilinen TLD iceren e-posta adayi token'lar (URL/www haric)
    const isTldToken = PII_EMAIL_TLD_REGEX.test(t) && !PII_URL_PREFIX_REGEX.test(t);
    const hasAtOrGlyphEmail =
      !PII_URL_PREFIX_REGEX.test(t) &&
      (t.includes('@') || (/[©®&ÖÜİ€(]/.test(t) && t.includes('.')));

    if (isTldToken || hasAtOrGlyphEmail) {
      protectedIndices.add(i);
      // Ayni e-postanin parcalanmis sol komsulari: "elif. | arslan | © | kurumsal-ornek | .com"
      for (let back = 1; back <= 4 && i - back >= 0; back += 1) {
        const prev = texts[i - back];
        if (!prev || /[:;]$/.test(prev)) break;
        if (
          PII_OCR_AT_TOKEN_REGEX.test(prev) ||
          /^[<([]?[A-Za-z0-9ÇĞİÖŞÜçğıöşü._%+-]+[.,]?$/.test(prev)
        ) {
          protectedIndices.add(i - back);
          // Kisa yerel parcadan once etiket geliyorsa dur
          if (prev.startsWith('<')) break;
        } else {
          break;
        }
      }
      // Sag komsu parcalanmis TLD (".tr", ".com")
      if (i + 1 < texts.length && /^\.[a-z]{2,4}[>,;.]?$/i.test(texts[i + 1])) {
        protectedIndices.add(i + 1);
      }
      continue;
    }

    // 2) E-posta etiketi bulunan satirdaki tum deger token'larini koru
    if (lineHasEmailLabel && /[:;-]$/.test(t)) {
      for (let k = i + 1; k < Math.min(texts.length, i + 6); k += 1) {
        if (texts[k] && !/^[|—–=_]+$/.test(texts[k])) {
          protectedIndices.add(k);
        }
      }
      continue;
    }

    // 3) Uzun sayisal/IBAN bloklari (TCKN, VKN, IBAN, Kredi Karti, Telefon)
    if (/^(?:TR[\dOoIl|]{2,}|\+?\d[\d\s.-]{8,}|[\dOoIl|]{10,16})$/i.test(t)) {
      protectedIndices.add(i);
      continue;
    }

    // 4) M5: OCR bozuk TR IBAN oneki ("TRS51" + "0003") ve telefon son 2 hanesi ("536 117 74 14")
    if (/^TR[A-Z0-9]{1,3}$/i.test(t) && i + 1 < texts.length && /^\d{4}$/.test(texts[i + 1])) {
      protectedIndices.add(i);
      protectedIndices.add(i + 1);
      continue;
    }
    if (
      /^\d{2}$/.test(t) &&
      i >= 3 &&
      /^\d{2}$/.test(texts[i - 1]) &&
      /^\d{3}$/.test(texts[i - 2]) &&
      /^\(?5\d{2}\)?$/.test(texts[i - 3])
    ) {
      protectedIndices.add(i);
    }
  }

  return protectedIndices;
}

/**
 * Yazıcı lekesi, tablo çizgisi, kenar gürültüsü veya düşük güvenli Tesseract
 * halüsinasyon token'larını gerçek metin kelimelerini kaybetmeden ayıklar.
 */
export function isLikelyOcrNoiseWord(word) {
  const text = typeof word?.text === 'string' ? word.text.trim() : '';
  if (!text) return true;

  const conf = Number.isFinite(word?.confidence) ? word.confidence : 0;
  const hasAlnum = /[\p{L}\p{N}]/u.test(text);

  // 1) Yalnızca noktalama / çizgi / sembol içeren token'lar (tablo çizgisi, leke, tırnak artığı)
  if (!hasAlnum || PURE_SYMBOL_OR_LINE_REGEX.test(text)) {
    // Yüksek güvenli tekil standart bağlaç/para birimi (&, %, +, -, /) korunabilir; gerisi gürültü
    if (text.length === 1 && /^[&%$€£₺@]$/.test(text) && conf >= 75) {
      return false;
    }
    return true;
  }

  // 2) Aşırı ince/uzun çizgi benzeri bbox'a düşen düşük güvenli halüsinasyonlar
  const bbox = word?.bbox;
  if (bbox) {
    const bw = Math.max(1, (bbox.x1 || 0) - (bbox.x0 || 0));
    const bh = Math.max(1, (bbox.y1 || 0) - (bbox.y0 || 0));
    if (conf < 65 && ((bw / bh > 18 && bh <= 12) || (bh / bw > 14 && bw <= 12))) {
      return true;
    }
  }

  // 3) Kısa (1-2 karakter) düşük güvenli benek/çizgi uydurmaları ("fi", "Yr", "ih", "Ea")
  const alnumOnly = text.replace(/[^\p{L}\p{N}]/gu, '');
  if (alnumOnly.length === 1 && conf < 52) {
    // Tek rakamlar (ör. miktar, madde no) biraz daha düşük eşikle korunur
    if (!/^\d$/.test(alnumOnly) || conf < 38) return true;
  }
  if (alnumOnly.length === 2 && conf < 46) {
    return true;
  }

  // 4) Çok düşük güvenli genel gürültü token'ları (uzun kelimeler/numaralar daha esnek)
  if (alnumOnly.length <= 4 && conf < 32) {
    return true;
  }
  if (conf < 18) {
    return true;
  }

  return false;
}

/**
 * Tamamı düşük güvenli kısa uydurma token'lardan oluşan çizgi/kenar gürültüsü satırlarını eler.
 */
function isLikelyOcrNoiseLine(lineWords) {
  if (!Array.isArray(lineWords) || lineWords.length === 0) return true;
  const avgConf = lineWords.reduce((s, w) => s + (Number(w.confidence) || 0), 0) / lineWords.length;
  const maxConf = lineWords.reduce((m, w) => Math.max(m, Number(w.confidence) || 0), 0);
  const hasSolidWord = lineWords.some((w) => {
    const alnumLen = w.text.replace(/[^\p{L}\p{N}]/gu, '').length;
    return (alnumLen >= 3 && w.confidence >= 55) || (alnumLen >= 2 && w.confidence >= 72);
  });

  if (!hasSolidWord && avgConf < 52 && maxConf < 68) {
    return true;
  }
  return false;
}

/**
 * Tesseract.js v7 recognize({ text: true, blocks: true }) çıktısından düzleştirilmiş
 * kelime + satır koordinat listesi (bbox: { x0, y0, x1, y1 }) ve güven skorları çıkarır.
 * İsteğe bağlı filterNoise (varsayılan: true) ile yazıcı lekesi/çizgi halüsinasyonlarını temizler.
 */
export function normalizeTesseractBlocks(data, width = 0, height = 0, options = {}) {
  const filterNoise = options.filterNoise !== false;
  const words = [];
  const lines = [];
  const rawWordsAll = [];
  const rawLinesAll = [];
  let droppedWordCount = 0;
  let protectedPiiWordCount = 0;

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
          normalizedRawLineWords.push({
            text,
            confidence: Math.round((Number(w?.confidence) || 0) * 10) / 10,
            bbox: normalizeBbox(w?.bbox, width, height),
          });
        }

        if (normalizedRawLineWords.length > 0) {
          for (const item of normalizedRawLineWords) rawWordsAll.push(item);
          rawLinesAll.push({
            text: normalizedRawLineWords.map((item) => item.text).join(' '),
            confidence:
              Math.round(
                (normalizedRawLineWords.reduce((s, item) => s + item.confidence, 0) /
                  normalizedRawLineWords.length) *
                  10
              ) / 10,
            bbox: normalizeBbox(line?.bbox, width, height),
            words: normalizedRawLineWords,
          });
        }

        // Gurultu filtresinden ONCE satir bazli PII aday token'larini isaretle
        const protectedIdxSet = filterNoise
          ? markPiiProtectedLineWordIndices(normalizedRawLineWords)
          : new Set();
        let lineHasProtectedPii = false;

        for (let wIdx = 0; wIdx < normalizedRawLineWords.length; wIdx += 1) {
          const wordItem = normalizedRawLineWords[wIdx];
          const isProtected = protectedIdxSet.has(wIdx);
          if (filterNoise && !isProtected && isLikelyOcrNoiseWord(wordItem)) {
            droppedWordCount += 1;
            continue;
          }
          if (isProtected && isLikelyOcrNoiseWord(wordItem)) {
            protectedPiiWordCount += 1;
          }
          if (isProtected) lineHasProtectedPii = true;
          lineWords.push(wordItem);
        }

        if (
          filterNoise &&
          !lineHasProtectedPii &&
          lineWords.length > 0 &&
          isLikelyOcrNoiseLine(lineWords)
        ) {
          droppedWordCount += lineWords.length;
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
        } else if (!filterNoise) {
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

  // Eski veya düz word listesi yapısı varsa yedek olarak oku
  if (words.length === 0 && Array.isArray(data?.words)) {
    const fallbackRaw = [];
    for (const w of data.words) {
      const text = typeof w?.text === 'string' ? w.text.trim() : '';
      if (!text) continue;
      fallbackRaw.push({
        text,
        confidence: Math.round((Number(w?.confidence) || 0) * 10) / 10,
        bbox: normalizeBbox(w?.bbox, width, height),
      });
    }
    const protectedFallback = filterNoise
      ? markPiiProtectedLineWordIndices(fallbackRaw)
      : new Set();
    for (let i = 0; i < fallbackRaw.length; i += 1) {
      const wordItem = fallbackRaw[i];
      rawWordsAll.push(wordItem);
      if (filterNoise && !protectedFallback.has(i) && isLikelyOcrNoiseWord(wordItem)) {
        droppedWordCount += 1;
        continue;
      }
      if (protectedFallback.has(i) && isLikelyOcrNoiseWord(wordItem)) {
        protectedPiiWordCount += 1;
      }
      words.push(wordItem);
    }
  }

  const rebuiltFromLines = lines.map((l) => l.text).join('\n').trim();
  const rawText = typeof data?.text === 'string' ? data.text.trim() : '';
  const text =
    rebuiltFromLines ||
    (words.length > 0 ? words.map((w) => w.text).join(' ') : filterNoise ? '' : rawText);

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
    rawWords: rawWordsAll,
    rawLines: rawLinesAll,
    protectedPiiWordCount,
  };
}

export function computeOcrProcessingDimensions(width, height, maxEdge = DEFAULT_MAX_SCAN_EDGE) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {
      width: 0,
      height: 0,
      origWidth: 0,
      origHeight: 0,
      scaleX: 1,
      scaleY: 1,
      wasResized: false,
      wasUpscaled: false,
    };
  }

  const safe = computeSafeDimensions(width, height, maxEdge);
  if (safe.wasDownscaled) {
    return {
      width: safe.width,
      height: safe.height,
      origWidth: safe.width,
      origHeight: safe.height,
      scaleX: 1,
      scaleY: 1,
      wasResized: true,
      wasUpscaled: false,
    };
  }

  // Düşük çözünürlüklü taramalar ve dar fişlerde (Tesseract LSTM ideal 300 DPI x-height için)
  // 2×'e kadar yüksek kaliteli bicubic büyütme uygula; maxEdge bellek tavanını aşma.
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  if (longEdge < 1600 || shortEdge < 950) {
    const desiredByLong = longEdge < 1600 ? 1600 / longEdge : 1;
    const desiredByShort = shortEdge < 950 ? 1100 / shortEdge : 1;
    const rawScale = Math.max(desiredByLong, desiredByShort);
    const maxScaleByCeiling = maxEdge / longEdge;
    const scale = Math.max(1, Math.min(2, rawScale, maxScaleByCeiling));

    if (scale > 1.05) {
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));
      return {
        width: targetW,
        height: targetH,
        origWidth: width,
        origHeight: height,
        scaleX: targetW / width,
        scaleY: targetH / height,
        wasResized: true,
        wasUpscaled: true,
      };
    }
  }

  return {
    width,
    height,
    origWidth: width,
    origHeight: height,
    scaleX: 1,
    scaleY: 1,
    wasResized: false,
    wasUpscaled: false,
  };
}

export function rescaleNormalizedOcrResult(parsed, scaleX, scaleY, origWidth, origHeight) {
  if (!parsed || (Math.abs(scaleX - 1) < 1e-4 && Math.abs(scaleY - 1) < 1e-4)) {
    return parsed;
  }

  const scaleBox = (bbox) =>
    normalizeBbox(
      {
        x0: (bbox?.x0 || 0) / scaleX,
        y0: (bbox?.y0 || 0) / scaleY,
        x1: (bbox?.x1 || 0) / scaleX,
        y1: (bbox?.y1 || 0) / scaleY,
      },
      origWidth,
      origHeight
    );

  const mapWord = (w) => ({
    ...w,
    bbox: scaleBox(w.bbox),
  });

  const words = Array.isArray(parsed.words) ? parsed.words.map(mapWord) : [];
  const lines = Array.isArray(parsed.lines)
    ? parsed.lines.map((line) => ({
        ...line,
        bbox: scaleBox(line.bbox),
        words: Array.isArray(line.words) ? line.words.map(mapWord) : [],
      }))
    : [];
  const rawWords = Array.isArray(parsed.rawWords) ? parsed.rawWords.map(mapWord) : parsed.rawWords;
  const rawLines = Array.isArray(parsed.rawLines)
    ? parsed.rawLines.map((line) => ({
        ...line,
        bbox: scaleBox(line.bbox),
        words: Array.isArray(line.words) ? line.words.map(mapWord) : [],
      }))
    : parsed.rawLines;

  return {
    ...parsed,
    words,
    lines,
    ...(rawWords !== undefined ? { rawWords } : {}),
    ...(rawLines !== undefined ? { rawLines } : {}),
  };
}

async function normalizeImageInputForOcr(imageInput, maxEdge = DEFAULT_MAX_SCAN_EDGE, signal) {
  assertNotAborted(signal);

  // Doğrudan RGBA tamponu verildiyse geçici canvas üzerinden PNG Blob üret (gerekirse upscale/downscale)
  if (imageInput && imageInput.rgba && imageInput.width > 0 && imageInput.height > 0) {
    const dims = computeOcrProcessingDimensions(imageInput.width, imageInput.height, maxEdge);
    const srcCanvas = document.createElement('canvas');
    const outCanvas = document.createElement('canvas');
    try {
      srcCanvas.width = imageInput.width;
      srcCanvas.height = imageInput.height;
      const srcCtx = srcCanvas.getContext('2d');
      if (!srcCtx) throw new Error('2D Canvas bağlamı oluşturulamadı.');
      srcCtx.putImageData(
        new ImageData(new Uint8ClampedArray(imageInput.rgba), imageInput.width, imageInput.height),
        0,
        0
      );

      let targetCanvas = srcCanvas;
      if (dims.wasResized) {
        outCanvas.width = dims.width;
        outCanvas.height = dims.height;
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) throw new Error('2D Canvas bağlamı oluşturulamadı.');
        outCtx.imageSmoothingEnabled = true;
        outCtx.imageSmoothingQuality = 'high';
        outCtx.drawImage(srcCanvas, 0, 0, dims.width, dims.height);
        targetCanvas = outCanvas;
      }

      const blob = await new Promise((resolve, reject) => {
        targetCanvas.toBlob(
          (res) => (res ? resolve(res) : reject(new Error('OCR görseli hazırlanamadı.'))),
          'image/png'
        );
      });
      return {
        blob,
        width: dims.origWidth,
        height: dims.origHeight,
        ocrWidth: dims.width,
        ocrHeight: dims.height,
        scaleX: dims.scaleX,
        scaleY: dims.scaleY,
      };
    } finally {
      srcCanvas.width = 0;
      srcCanvas.height = 0;
      outCanvas.width = 0;
      outCanvas.height = 0;
    }
  }

  // Blob / File verildiyse boyutunu oku; büyükse 32-bit Wasm belleğini koru, küçükse LSTM için büyüt
  if (typeof Blob !== 'undefined' && imageInput instanceof Blob) {
    let bitmap = null;
    const canvas = document.createElement('canvas');
    try {
      if (typeof createImageBitmap === 'function') {
        bitmap = await createImageBitmap(imageInput);
        assertNotAborted(signal);
        const dims = computeOcrProcessingDimensions(bitmap.width, bitmap.height, maxEdge);
        if (!dims.wasResized) {
          return {
            blob: imageInput,
            width: dims.origWidth,
            height: dims.origHeight,
            ocrWidth: dims.width,
            ocrHeight: dims.height,
            scaleX: 1,
            scaleY: 1,
          };
        }
        canvas.width = dims.width;
        canvas.height = dims.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2D Canvas bağlamı oluşturulamadı.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, dims.width, dims.height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, dims.width, dims.height);
        const scaledBlob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            (res) => (res ? resolve(res) : reject(new Error('OCR görseli ölçeklenemedi.'))),
            'image/png'
          );
        });
        return {
          blob: scaledBlob,
          width: dims.origWidth,
          height: dims.origHeight,
          ocrWidth: dims.width,
          ocrHeight: dims.height,
          scaleX: dims.scaleX,
          scaleY: dims.scaleY,
        };
      }
      return { blob: imageInput, width: 0, height: 0, ocrWidth: 0, ocrHeight: 0, scaleX: 1, scaleY: 1 };
    } finally {
      if (bitmap) {
        try {
          bitmap.close();
        } catch {
          // yoksay
        }
      }
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  throw new Error('Desteklenmeyen OCR görsel girdisi.');
}

function summarizePages(pages, language) {
  const totalWords = pages.reduce((sum, p) => sum + p.words.length, 0);
  const weightedConfSum = pages.reduce(
    (sum, p) => sum + p.confidence * Math.max(1, p.words.length),
    0
  );
  const weightTotal = pages.reduce((sum, p) => sum + Math.max(1, p.words.length), 0);
  const averageConfidence =
    pages.length > 0 ? Math.round((weightedConfSum / weightTotal) * 10) / 10 : 0;

  const sources = new Set(pages.map((p) => p.source));
  const sourceSummary =
    sources.size > 1 ? 'hybrid' : sources.has('pdf_text') ? 'pdf_text' : 'wasm_ocr';

  const fullText = pages
    .map((p) => (pages.length > 1 ? `--- Sayfa ${p.pageNumber} ---\n${p.text}` : p.text))
    .join('\n\n')
    .trim();

  return {
    pages,
    fullText,
    language,
    totalPages: pages.length,
    totalWords,
    averageConfidence,
    sourceSummary,
  };
}

/**
 * Tek bir görsel (File, Blob veya { rgba, width, height }) üzerinde yerel Tesseract.wasm
 * SIMD OCR çalıştırır ve kelime + satır bounding box'larını döndürür.
 */
export async function recognizeImageOcr(
  imageInput,
  { lang = 'tur', maxEdge = DEFAULT_MAX_SCAN_EDGE, psm = 'auto' } = {},
  { onProgress, signal } = {}
) {
  assertNotAborted(signal);
  const safeLang = normalizeOcrLanguage(lang);

  const prepared = await normalizeImageInputForOcr(imageInput, maxEdge, signal);
  assertNotAborted(signal);

  const worker = await ensureOcrEngineLoaded({ lang: safeLang, psm, onProgress, signal });
  assertNotAborted(signal);

  activeLoggerHandler = onProgress || null;

  const onAbort = () => {
    cancelOcr();
  };
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const result = await worker.recognize(prepared.blob, {}, { text: true, blocks: true });
    assertNotAborted(signal);

    const targetW = prepared.ocrWidth || prepared.width;
    const targetH = prepared.ocrHeight || prepared.height;
    const rawParsed = normalizeTesseractBlocks(result?.data, targetW, targetH);

    const parsed = rescaleNormalizedOcrResult(
      rawParsed,
      prepared.scaleX || 1,
      prepared.scaleY || 1,
      prepared.width,
      prepared.height
    );
    const page = {
      pageNumber: 1,
      width: prepared.width,
      height: prepared.height,
      source: 'wasm_ocr',
      text: parsed.text,
      confidence: parsed.confidence,
      words: parsed.words,
      lines: parsed.lines,
    };

    if (onProgress) {
      onProgress({ status: 'done', statusLabel: 'OCR tamamlandı', progress: 100 });
    }

    return summarizePages([page], safeLang);
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') {
      throw new DOMException('İşlem iptal edildi.', 'AbortError');
    }
    throw err;
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
    activeLoggerHandler = null;
  }
}

/**
 * Hibrit PDF metin ve koordinat çıkarıcı:
 * - Dijital metin katmanı olan sayfalarda PDF.js getTextContent() ile milisaniyelik çıkarım yapar.
 * - Taranmış (görsel tabanlı) sayfalarda veya forceOcr=true iken sayfayı rasterize edip
 *   Tesseract.wasm SIMD OCR ile kelime + bbox çıkarır ve her sayfa sonrası belleği temizler.
 */
export async function recognizePdfOcr(
  pdfFile,
  {
    lang = 'tur',
    pdfScale = 2.0,
    forceOcr = false,
    maxEdge = DEFAULT_MAX_SCAN_EDGE,
    renderFirstPagePreview = true,
  } = {},
  { onProgress, signal } = {}
) {
  assertNotAborted(signal);
  const safeLang = normalizeOcrLanguage(lang);

  await ensurePdfEngineLoaded();
  assertNotAborted(signal);

  const arrayBuffer = await pdfFile.arrayBuffer();
  assertNotAborted(signal);

  const pdf = await window.pdfjsLib.getDocument(new Uint8Array(arrayBuffer)).promise;

  try {
    assertNotAborted(signal);
    const totalPages = pdf.numPages;
    if (totalPages === 0) {
      throw new Error('PDF dosyasında okunacak sayfa bulunamadı.');
    }

    const pages = [];
    let firstPagePreviewBlob = null;

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      assertNotAborted(signal);
      const page = await pdf.getPage(pageNumber);
      const canvas = document.createElement('canvas');

      try {
        const baseViewport = page.getViewport({ scale: 1.0 });
        const desiredW = baseViewport.width * pdfScale;
        const desiredH = baseViewport.height * pdfScale;
        const safeDims = computeSafeDimensions(desiredW, desiredH, maxEdge);
        const effectiveScale = pdfScale * safeDims.scale;
        const viewport = page.getViewport({ scale: effectiveScale });
        const pageW = Math.max(1, Math.round(viewport.width));
        const pageH = Math.max(1, Math.round(viewport.height));

        const reportPageProgress = (statusLabel, pageRatio) => {
          if (!onProgress) return;
          const overall = Math.round(((pageNumber - 1 + pageRatio) / totalPages) * 100);
          onProgress({
            status: 'pdf_page',
            statusLabel: `Sayfa ${pageNumber}/${totalPages}: ${statusLabel}`,
            progress: Math.min(99, overall),
            pageNumber,
            totalPages,
          });
        };

        let digitalResult = null;
        if (!forceOcr) {
          reportPageProgress('Metin katmanı kontrol ediliyor...', 0.15);
          const textContent = await page.getTextContent();
          assertNotAborted(signal);
          digitalResult = extractPdfTextWords(textContent, viewport);
        }

        const needCanvasRender =
          !digitalResult?.hasUsableTextLayer || (renderFirstPagePreview && pageNumber === 1);

        let pageImageBlob = null;
        if (needCanvasRender) {
          canvas.width = pageW;
          canvas.height = pageH;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Tarayıcı 2D Canvas bağlamı oluşturamadı.');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, pageW, pageH);

          const renderTask = page.render({ canvasContext: ctx, viewport });
          const onRenderAbort = () => {
            try {
              renderTask.cancel();
            } catch {
              // yoksay
            }
          };
          if (signal) signal.addEventListener('abort', onRenderAbort, { once: true });
          try {
            await renderTask.promise;
          } catch (err) {
            if (signal?.aborted || err?.name === 'RenderingCancelledException') {
              throw new DOMException('İşlem iptal edildi.', 'AbortError');
            }
            throw err;
          } finally {
            if (signal) signal.removeEventListener('abort', onRenderAbort);
          }

          assertNotAborted(signal);
          pageImageBlob = await new Promise((resolve, reject) => {
            canvas.toBlob(
              (res) =>
                res ? resolve(res) : reject(new Error(`Sayfa ${pageNumber} görselleştirilemedi.`)),
              'image/png'
            );
          });

          if (renderFirstPagePreview && pageNumber === 1) {
            firstPagePreviewBlob = pageImageBlob;
          }

          // Canvas belleğini OCR başlamadan hemen boşalt
          canvas.width = 0;
          canvas.height = 0;
        }

        if (digitalResult?.hasUsableTextLayer) {
          pages.push({
            pageNumber,
            width: pageW,
            height: pageH,
            source: 'pdf_text',
            text: digitalResult.fullText,
            confidence: digitalResult.confidence,
            words: digitalResult.words,
            lines: digitalResult.lines,
          });
          reportPageProgress('Dijital metin katmanı çıkarıldı', 1);
          continue;
        }

        // Taranmış PDF sayfası -> Yerel Tesseract.wasm SIMD OCR
        reportPageProgress('Wasm SIMD OCR çalışıyor...', 0.3);
        const worker = await ensureOcrEngineLoaded({
          lang: safeLang,
          onProgress: (info) =>
            reportPageProgress(info.statusLabel || 'Wasm OCR...', 0.25 + (info.progress / 100) * 0.7),
          signal,
        });
        assertNotAborted(signal);

        activeLoggerHandler = (info) =>
          reportPageProgress(info.statusLabel || 'Wasm OCR...', 0.3 + (info.progress / 100) * 0.65);

        const onOcrAbort = () => {
          cancelOcr();
        };
        if (signal) signal.addEventListener('abort', onOcrAbort, { once: true });

        try {
          const ocrRes = await worker.recognize(pageImageBlob, {}, { text: true, blocks: true });
          assertNotAborted(signal);
          const parsed = normalizeTesseractBlocks(ocrRes?.data, pageW, pageH);
          pages.push({
            pageNumber,
            width: pageW,
            height: pageH,
            source: 'wasm_ocr',
            text: parsed.text,
            confidence: parsed.confidence,
            words: parsed.words,
            lines: parsed.lines,
          });
        } finally {
          if (signal) signal.removeEventListener('abort', onOcrAbort);
          activeLoggerHandler = null;
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        try {
          page.cleanup();
        } catch {
          // yoksay
        }
      }
    }

    if (onProgress) {
      onProgress({ status: 'done', statusLabel: 'PDF metin çıkarımı tamamlandı', progress: 100 });
    }

    return {
      ...summarizePages(pages, safeLang),
      firstPagePreviewBlob,
    };
  } finally {
    try {
      await pdf.destroy();
    } catch {
      // yoksay
    }
  }
}

/**
 * Çok sayfalı PDF belgesinin istenen sayfasını (1..numPages) önizleme görseli (Blob) olarak
 * rasterize eder; sayfa ve PDF belgesi işlem sonunda bellekten temizlenir.
 */
export async function renderPdfPagePreview(
  pdfSource,
  pageNumber = 1,
  {
    scale = 1.5,
    maxEdge = DEFAULT_MAX_SCAN_EDGE,
    mimeType = 'image/jpeg',
    quality = 0.9,
    signal,
  } = {}
) {
  assertNotAborted(signal);
  await ensurePdfEngineLoaded();
  assertNotAborted(signal);

  let dataBytes;
  if (pdfSource instanceof Uint8Array) {
    dataBytes = pdfSource.slice();
  } else if (pdfSource instanceof ArrayBuffer) {
    dataBytes = new Uint8Array(pdfSource.slice(0));
  } else if (pdfSource && typeof pdfSource.arrayBuffer === 'function') {
    const arrayBuffer = await pdfSource.arrayBuffer();
    assertNotAborted(signal);
    dataBytes = new Uint8Array(arrayBuffer);
  } else {
    throw new Error('Önizleme için geçerli bir PDF kaynağı bulunamadı.');
  }

  const pdf = await window.pdfjsLib.getDocument(dataBytes).promise;

  try {
    assertNotAborted(signal);
    const totalPages = pdf.numPages;
    if (totalPages === 0) {
      throw new Error('PDF dosyasında görüntülenecek sayfa bulunamadı.');
    }

    const safePage = Math.max(1, Math.min(totalPages, Math.floor(Number(pageNumber) || 1)));
    const page = await pdf.getPage(safePage);
    const canvas = document.createElement('canvas');

    try {
      assertNotAborted(signal);
      const baseViewport = page.getViewport({ scale: 1.0 });
      const safeDims = computeSafeDimensions(
        baseViewport.width * scale,
        baseViewport.height * scale,
        maxEdge
      );
      const effectiveScale = scale * safeDims.scale;
      const viewport = page.getViewport({ scale: effectiveScale });
      const pageW = Math.max(1, Math.round(viewport.width));
      const pageH = Math.max(1, Math.round(viewport.height));

      canvas.width = pageW;
      canvas.height = pageH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Tarayıcı 2D Canvas bağlamı oluşturamadı.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pageW, pageH);

      const renderTask = page.render({ canvasContext: ctx, viewport });
      const onRenderAbort = () => {
        try {
          renderTask.cancel();
        } catch {
          // yoksay
        }
      };
      if (signal) signal.addEventListener('abort', onRenderAbort, { once: true });
      try {
        await renderTask.promise;
      } catch (err) {
        if (signal?.aborted || err?.name === 'RenderingCancelledException') {
          throw new DOMException('İşlem iptal edildi.', 'AbortError');
        }
        throw err;
      } finally {
        if (signal) signal.removeEventListener('abort', onRenderAbort);
      }

      assertNotAborted(signal);
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (res) =>
            res
              ? resolve(res)
              : reject(new Error(`Sayfa ${safePage} önizlemesi oluşturulamadı.`)),
          mimeType,
          quality
        );
      });

      assertNotAborted(signal);
      return blob;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      try {
        page.cleanup();
      } catch {
        // yoksay
      }
    }
  } finally {
    try {
      await pdf.destroy();
    } catch {
      // yoksay
    }
  }
}
