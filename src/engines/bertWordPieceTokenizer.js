/**
 * Pure JavaScript WordPiece tokenizer & BIO entity decoder matching
 * akdeniz27/bert-base-turkish-cased-ner (dbmdz/bert-base-turkish-cased).
 *
 * Offset contract:
 * - All character offsets are JavaScript UTF-16 code-unit half-open intervals [start, end),
 *   where `start` is inclusive and `end` is exclusive (`text.slice(start, end)`).
 * - Astral Unicode characters (e.g. emojis) are iterated as full code points while preserving
 *   exact UTF-16 offsets (+2 per surrogate pair).
 * - NFD decomposed Turkish/Latin letters (e.g. `i\u0307`, `I\u0307`, `g\u0306`, `s\u0327`) are
 *   normalized via NFC at the word level while preserving the original UTF-16 [start, end) bounds.
 * - Model-specific tokenizer configuration:
 *     BertNormalizer(clean_text=true, handle_chinese_chars=true, strip_accents=null, lowercase=false)
 *     BertPreTokenizer
 *     WordPiece(continuing_subword_prefix='##', max_input_chars_per_word=100)
 *     Special tokens: [PAD]=0, [UNK]=1, [CLS]=2, [SEP]=3, [MASK]=4
 */

export const DEFAULT_SPECIAL_TOKENS = {
  PAD: { token: '[PAD]', id: 0 },
  UNK: { token: '[UNK]', id: 1 },
  CLS: { token: '[CLS]', id: 2 },
  SEP: { token: '[SEP]', id: 3 },
  MASK: { token: '[MASK]', id: 4 },
};

export const DEFAULT_ID2LABEL = {
  0: 'O',
  1: 'B-PER',
  2: 'I-PER',
  3: 'B-ORG',
  4: 'I-ORG',
  5: 'B-LOC',
  6: 'I-LOC',
};

const PUNCT_CLASS_REGEX = /\p{P}/u;
const WS_CLASS_REGEX = /\s/u;

function isAsciiPunct(cp) {
  return (
    (cp >= 33 && cp <= 47) ||
    (cp >= 58 && cp <= 64) ||
    (cp >= 91 && cp <= 96) ||
    (cp >= 123 && cp <= 126)
  );
}

function isPunctuation(ch, cp) {
  if (isAsciiPunct(cp)) return true;
  return PUNCT_CLASS_REGEX.test(ch);
}

function isWhitespace(ch, cp) {
  // Match HuggingFace BertNormalizer clean_text + BertPreTokenizer whitespace handling
  if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x0b || cp === 0x0c) {
    return true;
  }
  return WS_CLASS_REGEX.test(ch);
}

function isControl(cp) {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return false;
  // Match HuggingFace BertNormalizer clean_text: 0x00, 0xfffd, C0 (<0x20 including \x0b/\x0c), C1 (0x7f..0x9f) are dropped
  if (cp === 0 || cp === 0xfffd) return true;
  if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return true;
  return false;
}

function isChineseChar(cp) {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0x2a700 && cp <= 0x2b73f) ||
    (cp >= 0x2b740 && cp <= 0x2b81f) ||
    (cp >= 0x2b820 && cp <= 0x2ceaf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x2f800 && cp <= 0x2fa1f)
  );
}

function isCombiningMark(ch) {
  return /^\p{M}$/u.test(ch);
}

/**
 * Parses `vocab.txt` content into a Map<string, number>.
 */
export function parseVocabTxt(vocabText) {
  const vocab = new Map();
  const lines = String(vocabText || '').split(/\r?\n/);
  let id = 0;
  for (const rawLine of lines) {
    if (rawLine.length === 0 && id > 0) {
      // Preserve trailing empty line skip
      continue;
    }
    const token = rawLine;
    if (!vocab.has(token)) {
      vocab.set(token, id);
    }
    id += 1;
  }
  return vocab;
}

/**
 * Splits raw text into pre-tokenized word units with exact original UTF-16 [start, end) offsets.
 * Combining marks stay attached to their base character so NFD sequences like `I\u0307` or `i\u0307`
 * are never split away from the word.
 */
export function preTokenizeWithOffsets(text) {
  const src = String(text || '');
  const words = [];
  let i = 0;
  let curText = '';
  let curStart = -1;
  let curEnd = -1;

  const flush = () => {
    if (curText.length > 0 && curStart >= 0 && curEnd > curStart) {
      words.push({
        raw: curText,
        text: curText,
        start: curStart,
        end: curEnd,
      });
    }
    curText = '';
    curStart = -1;
    curEnd = -1;
  };

  while (i < src.length) {
    const cp = src.codePointAt(i);
    const charLen = cp > 0xffff ? 2 : 1;
    const ch = src.slice(i, i + charLen);
    const nextIdx = i + charLen;

    if (isControl(cp)) {
      // Match HuggingFace BertNormalizer clean_text: control chars are dropped in-place
      // while preserving exact original UTF-16 [start, end) word bounds.
      i = nextIdx;
      continue;
    }

    if (isWhitespace(ch, cp)) {
      flush();
      i = nextIdx;
      continue;
    }

    if (isChineseChar(cp)) {
      flush();
      words.push({ raw: ch, text: ch, start: i, end: nextIdx });
      i = nextIdx;
      continue;
    }

    if (isCombiningMark(ch)) {
      if (curText.length > 0) {
        curText += ch;
        curEnd = nextIdx;
      } else {
        words.push({ raw: ch, text: ch, start: i, end: nextIdx });
      }
      i = nextIdx;
      continue;
    }

    if (isPunctuation(ch, cp)) {
      flush();
      words.push({ raw: ch, text: ch, start: i, end: nextIdx });
      i = nextIdx;
      continue;
    }

    if (curStart < 0) curStart = i;
    curText += ch;
    curEnd = nextIdx;
    i = nextIdx;
  }
  flush();

  return words;
}

/**
 * Splits a single pre-tokenized word into WordPiece subword tokens using greedy longest-match-first.
 * Tracks subword UTF-16 [start, end) offsets when NFC length equals raw length; otherwise maps
 * subwords cleanly to the word's original [start, end) range.
 */
function wordPieceEncodeWord(wordObj, vocab, { unkId = 1, maxInputCharsPerWord = 100 } = {}) {
  const { text, raw, start, end } = wordObj;
  const codePoints = Array.from(text);
  if (text.length > maxInputCharsPerWord) {
    return [{ id: unkId, token: '[UNK]', start, end, isFirstSubword: true, isContinuation: false }];
  }

  const preserveExactSubOffsets = text.length === raw.length;
  const tokens = [];
  let cpStart = 0;
  let utf16Start = 0;

  // Build prefix UTF-16 offsets for code points
  const cpOffsets = new Array(codePoints.length + 1);
  cpOffsets[0] = 0;
  for (let k = 0; k < codePoints.length; k += 1) {
    cpOffsets[k + 1] = cpOffsets[k] + codePoints[k].length;
  }

  while (cpStart < codePoints.length) {
    let cpEnd = codePoints.length;
    let foundToken = null;
    let foundId = -1;

    while (cpStart < cpEnd) {
      let substr = codePoints.slice(cpStart, cpEnd).join('');
      if (cpStart > 0) substr = `##${substr}`;
      const hit = vocab.get(substr);
      if (hit !== undefined) {
        foundToken = substr;
        foundId = hit;
        break;
      }
      cpEnd -= 1;
    }

    if (foundId === -1) {
      return [{ id: unkId, token: '[UNK]', start, end, isFirstSubword: true, isContinuation: false }];
    }

    const subStart = preserveExactSubOffsets ? start + cpOffsets[cpStart] : start;
    const subEnd = preserveExactSubOffsets ? start + cpOffsets[cpEnd] : end;
    tokens.push({
      id: foundId,
      token: foundToken,
      start: subStart,
      end: subEnd,
      isFirstSubword: cpStart === 0,
      isContinuation: cpStart > 0,
    });
    cpStart = cpEnd;
    utf16Start = cpOffsets[cpEnd];
  }

  void utf16Start;
  return tokens;
}

/**
 * Tokenizes raw text into pre-tokenized words and WordPiece subwords.
 * Returns { words, tokens } where each token includes its `wordIdx` and UTF-16 [start, end).
 */
export function tokenizeText(text, vocab, options = {}) {
  const unkId = options.unkId ?? DEFAULT_SPECIAL_TOKENS.UNK.id;
  const maxInputCharsPerWord = options.maxInputCharsPerWord ?? 100;
  const rawWords = preTokenizeWithOffsets(text);
  const words = [];
  const tokens = [];

  for (let wIdx = 0; wIdx < rawWords.length; wIdx += 1) {
    const w = rawWords[wIdx];
    const subwords = wordPieceEncodeWord(w, vocab, { unkId, maxInputCharsPerWord });
    const firstTokenIdx = tokens.length;
    for (const sw of subwords) {
      tokens.push({
        ...sw,
        wordIdx: wIdx,
      });
    }
    words.push({
      index: wIdx,
      text: w.text,
      raw: w.raw,
      start: w.start,
      end: w.end,
      firstTokenIdx,
      tokenCount: subwords.length,
    });
  }

  return { words, tokens };
}

/**
 * Builds overlapping token windows respecting word boundaries and model maxLength.
 * Each window includes:
 *   - inputIds: [CLS, ...subwordIds, SEP]
 *   - attentionMask: all 1s
 *   - tokenTypeIds: all 0s
 *   - tokenRange: [startTokenIdx, endTokenIdx) in `tokens`
 *   - keepRange: [keepStartIdx, keepEndIdx) — center-owned slice to deduplicate overlap safely
 */
export function buildTokenWindows(
  tokenized,
  {
    maxContentTokens = 384,
    overlapTokens = 64,
    clsId = DEFAULT_SPECIAL_TOKENS.CLS.id,
    sepId = DEFAULT_SPECIAL_TOKENS.SEP.id,
  } = {}
) {
  const { words, tokens } = tokenized;
  if (!tokens || tokens.length === 0) return [];

  const safeMax = Math.max(16, Math.min(510, Math.floor(maxContentTokens)));
  const safeOverlap = Math.max(0, Math.min(Math.floor(safeMax / 2), Math.floor(overlapTokens)));

  if (tokens.length <= safeMax) {
    const seqLen = tokens.length + 2;
    const inputIds = new BigInt64Array(seqLen);
    const attentionMask = new BigInt64Array(seqLen);
    const tokenTypeIds = new BigInt64Array(seqLen);
    inputIds[0] = BigInt(clsId);
    attentionMask[0] = 1n;
    for (let i = 0; i < tokens.length; i += 1) {
      inputIds[i + 1] = BigInt(tokens[i].id);
      attentionMask[i + 1] = 1n;
    }
    inputIds[seqLen - 1] = BigInt(sepId);
    attentionMask[seqLen - 1] = 1n;
    return [
      {
        inputIds,
        attentionMask,
        tokenTypeIds,
        seqLen,
        tokenStart: 0,
        tokenEnd: tokens.length,
        keepStart: 0,
        keepEnd: tokens.length,
      },
    ];
  }

  const rawWindows = [];
  let startWordIdx = 0;

  while (startWordIdx < words.length) {
    const tokenStart = words[startWordIdx].firstTokenIdx;
    let endWordIdx = startWordIdx;
    let tokenEnd = tokenStart;

    while (endWordIdx < words.length) {
      const wEnd = words[endWordIdx].firstTokenIdx + words[endWordIdx].tokenCount;
      if (wEnd - tokenStart > safeMax && endWordIdx > startWordIdx) break;
      if (wEnd - tokenStart > safeMax) {
        // Single pathological word exceeding safeMax: cap inside word
        tokenEnd = tokenStart + safeMax;
        endWordIdx += 1;
        break;
      }
      tokenEnd = wEnd;
      endWordIdx += 1;
    }

    rawWindows.push({ startWordIdx, endWordIdx, tokenStart, tokenEnd });
    if (endWordIdx >= words.length) break;

    // Back up by ~overlapTokens along word boundaries
    const targetBack = tokenEnd - safeOverlap;
    let nextStartWordIdx = endWordIdx;
    while (
      nextStartWordIdx > startWordIdx + 1 &&
      words[nextStartWordIdx - 1].firstTokenIdx >= targetBack
    ) {
      nextStartWordIdx -= 1;
    }
    if (nextStartWordIdx === startWordIdx) nextStartWordIdx = startWordIdx + 1;
    startWordIdx = nextStartWordIdx;
  }

  // Compute non-overlapping center-owned keep ranges (splits each overlap at its midpoint)
  return rawWindows.map((win, idx) => {
    const prev = idx > 0 ? rawWindows[idx - 1] : null;
    const next = idx < rawWindows.length - 1 ? rawWindows[idx + 1] : null;
    const keepStart = prev ? Math.floor((prev.tokenEnd + win.tokenStart) / 2) : win.tokenStart;
    const keepEnd = next ? Math.floor((win.tokenEnd + next.tokenStart) / 2) : win.tokenEnd;

    const contentLen = win.tokenEnd - win.tokenStart;
    const seqLen = contentLen + 2;
    const inputIds = new BigInt64Array(seqLen);
    const attentionMask = new BigInt64Array(seqLen);
    const tokenTypeIds = new BigInt64Array(seqLen);
    inputIds[0] = BigInt(clsId);
    attentionMask[0] = 1n;
    for (let i = 0; i < contentLen; i += 1) {
      inputIds[i + 1] = BigInt(tokens[win.tokenStart + i].id);
      attentionMask[i + 1] = 1n;
    }
    inputIds[seqLen - 1] = BigInt(sepId);
    attentionMask[seqLen - 1] = 1n;

    return {
      inputIds,
      attentionMask,
      tokenTypeIds,
      seqLen,
      tokenStart: win.tokenStart,
      tokenEnd: win.tokenEnd,
      keepStart,
      keepEnd,
    };
  });
}

function softmaxAt(logits, offset, numLabels) {
  let maxLogit = -Infinity;
  for (let c = 0; c < numLabels; c += 1) {
    const v = logits[offset + c];
    if (v > maxLogit) maxLogit = v;
  }
  let sumExp = 0;
  let bestId = 0;
  let bestVal = -Infinity;
  for (let c = 0; c < numLabels; c += 1) {
    const v = logits[offset + c];
    if (v > bestVal) {
      bestVal = v;
      bestId = c;
    }
    sumExp += Math.exp(v - maxLogit);
  }
  const bestProb = sumExp > 0 ? Math.exp(bestVal - maxLogit) / sumExp : 0;
  return { bestId, bestProb };
}

const TURKISH_APOSTROPHE_CHARS = new Set(["'", '’', 'ʼ', '`']);

/**
 * Assigns each word its first-subword prediction from window outputs,
 * then merges BIO tags strictly for `PER` (`B-PER`, `I-PER`) while keeping `ORG` and `LOC` ignored.
 *
 * Returns array of `{ start, end, text, label: 'PERSON', score, tokenCount, rawScoreNote }`
 * where `text === originalText.slice(start, end)`.
 * Note: `score` is the raw softmax average over entity word heads — NOT a calibrated probability.
 */
export function decodePerEntitiesFromPredictions(
  originalText,
  tokenized,
  tokenPredictions,
  { id2label = DEFAULT_ID2LABEL, minScore = 0.0, stopAtNewline = true } = {}
) {
  const src = String(originalText || '');
  const { words, tokens } = tokenized;
  if (!words.length || !tokens.length || !tokenPredictions.length) return [];

  // Map each word to its first-subword prediction (aggregation_strategy="first")
  const wordPreds = new Array(words.length).fill(null);
  for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
    const tokIdx = words[wIdx].firstTokenIdx;
    const pred = tokenPredictions[tokIdx];
    if (!pred) continue;
    const label = id2label[pred.labelId] ?? id2label[String(pred.labelId)] ?? 'O';
    wordPreds[wIdx] = { label, score: pred.score };
  }

  const rawSpans = [];
  let cur = null;

  const flush = () => {
    if (!cur) return;
    const avgScore = cur.scores.reduce((s, v) => s + v, 0) / Math.max(1, cur.scores.length);
    if (avgScore >= minScore) {
      rawSpans.push({
        start: cur.start,
        end: cur.end,
        score: Math.round(avgScore * 10000) / 10000,
        wordCount: cur.wordCount,
      });
    }
    cur = null;
  };

  for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
    const w = words[wIdx];
    const p = wordPreds[wIdx];
    if (!p) {
      flush();
      continue;
    }

    const gapText = cur ? src.slice(cur.end, w.start) : '';
    const hasNewlineGap = cur && stopAtNewline && /[\r\n]/.test(gapText);
    const hasWideSepGap = cur && /[|;!?]/.test(gapText);
    const prevW = wIdx > 0 ? words[wIdx - 1] : null;
    // Handle hyphenated compound names (e.g. "Kaan-Taner Akın-Dinç"): BERT often tags `-` and
    // the right-hand part as B-PER or O/I-PER tightly adjacent with zero whitespace.
    const isTightHyphenJoin =
      cur &&
      !hasNewlineGap &&
      !hasWideSepGap &&
      prevW &&
      (w.raw === '-' && w.start === cur.end ||
        (prevW.raw === '-' && w.start === prevW.end && w.raw !== '-'));

    if (p.label === 'B-PER') {
      if (isTightHyphenJoin && (w.raw !== '-' || (words[wIdx + 1] && wordPreds[wIdx + 1]?.label?.endsWith('-PER')))) {
        cur.end = w.end;
        cur.scores.push(p.score);
        cur.wordCount += 1;
      } else {
        flush();
        cur = { start: w.start, end: w.end, scores: [p.score], wordCount: 1 };
      }
    } else if (p.label === 'O' && isTightHyphenJoin && w.raw === '-' && words[wIdx + 1] && wordPreds[wIdx + 1]?.label?.endsWith('-PER')) {
      // Keep hyphen bridging two adjacent PER tokens inside the same compound name
      cur.end = w.end;
    } else if (p.label === 'I-PER') {
      if (cur && !hasNewlineGap && !hasWideSepGap) {
        // Handle Turkish apostrophe suffix inside entity: stop before `'in`, `'e`, `'den`, etc.
        if (TURKISH_APOSTROPHE_CHARS.has(w.raw)) {
          // Peek next word: if it looks like a short lowercase Turkish inflectional suffix, end entity here
          const nextW = words[wIdx + 1];
          const isSuffix =
            nextW &&
            nextW.start === w.end &&
            nextW.raw.length <= 5 &&
            /^[a-zçğıöşü]+$/u.test(nextW.raw);
          if (isSuffix) {
            flush();
            // Skip apostrophe + suffix tokens
            wIdx += 1;
            continue;
          }
        }
        const prevW = words[wIdx - 1];
        if (
          prevW &&
          TURKISH_APOSTROPHE_CHARS.has(prevW.raw) &&
          w.start === prevW.end &&
          w.raw.length <= 5 &&
          /^[a-zçğıöşü]+$/u.test(w.raw)
        ) {
          // Do not absorb apostrophe suffix
          flush();
          continue;
        }
        cur.end = w.end;
        cur.scores.push(p.score);
        cur.wordCount += 1;
      } else {
        // Orphan I-PER (or after newline): start a fresh entity only if it's a plausible word token
        flush();
        if (!TURKISH_APOSTROPHE_CHARS.has(w.raw)) {
          cur = { start: w.start, end: w.end, scores: [p.score], wordCount: 1 };
        }
      }
    } else {
      flush();
    }
  }
  flush();

  // Trim stray leading/trailing punctuation (keep inner hyphens, dots for initials like "A. R.")
  const cleaned = [];
  for (const sp of rawSpans) {
    let start = sp.start;
    let end = sp.end;
    while (start < end && /^[\s,;:()[\]{}"'’“”«»•–—/-]$/u.test(src[start])) start += 1;
    // Recover initial letter immediately preceding a stray leading dot (e.g. ". R. Korkmaz" -> "A. R. Korkmaz")
    if (src[start] === '.' && start >= 1 && /^[A-ZÇĞİÖŞÜ]$/u.test(src[start - 1])) {
      const before = src[start - 2];
      if (!before || /[\s,;:(["'’“”«»•–—/-]/u.test(before)) {
        start -= 1;
      }
    }
    while (end > start && /^[\s,;:()[\]{}"'’“”«»•–—/-]$/u.test(src[end - 1])) end -= 1;
    // Strip trailing Turkish apostrophe suffix if attached inside span
    const slice = src.slice(start, end);
    const suffixMatch = slice.match(/['’ʼ`][a-zçğıöşü]{1,6}$/u);
    if (suffixMatch) {
      end -= suffixMatch[0].length;
    }
    if (end <= start) continue;
    const text = src.slice(start, end);
    if (!/[\p{L}]{2}/u.test(text)) continue;
    cleaned.push({
      start,
      end,
      text,
      label: 'PERSON',
      score: sp.score,
      wordCount: sp.wordCount,
    });
  }

  return cleaned;
}

/**
 * Extracts predictions from a window's raw logits tensor ([1, seqLen, numLabels])
 * and writes center-owned token predictions into `targetPredictions`.
 */
export function collectWindowPredictions(logitsData, numLabels, window, targetPredictions) {
  const { tokenStart, keepStart, keepEnd } = window;
  for (let tokIdx = keepStart; tokIdx < keepEnd; tokIdx += 1) {
    const posInSeq = tokIdx - tokenStart + 1; // +1 skips [CLS]
    const offset = posInSeq * numLabels;
    const { bestId, bestProb } = softmaxAt(logitsData, offset, numLabels);
    targetPredictions[tokIdx] = { labelId: bestId, score: bestProb };
  }
}
