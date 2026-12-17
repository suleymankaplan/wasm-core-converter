import {
  PII_CATEGORIES,
  isValidCreditCard,
  isValidIban,
  isValidTckn,
  isValidTurkishVkn,
  mapSpanToWordBoxes,
  maskPiiPreview,
} from '../../../src/engines/piiDetector.js';
import {
  isLikelyOcrNoiseWord,
  normalizeTesseractBlocks,
} from '../../../src/engines/ocrEngine.js';

const NON_PERSON_TERM_REGEX =
  /(?:(?<![\p{L}])A\.\s*Ş\.?(?![\p{L}])|(?<![\p{L}])Ltd\.?(?![\p{L}])|(?<![\p{L}])Şti\.?(?![\p{L}])|(?<![\p{L}])Tic\.?(?![\p{L}])|(?<![\p{L}])San\.?(?![\p{L}])|Üniversite|Fakülte|Bölüm|Bakanlı[gğ]|Müdürlü[gğ]|Başkanlı[gğ]|Heyeti|Hastane|Sağlık|Merkezi|Banka|Bankacılık|Kurum|Kurumsal|Birim|Belediye|Mahkeme|Savcılı[gğ]|Şirket|Holding|Teknoloji|Danışmanlık|Endüstriyel|Lojistik|Taşımacılık|Ekipman|Yazılım|Finans|Destek|Katalog|Fatura|Sözleşme|Dilekçe|Özgeçmiş|Bilgi(?:ler)?i?|Raporu|Formu|Kartı|Özeti|Tarih|Sayfa|Toplam|Mahalle|Cadde|Bulvar|Sokak|Kampüs|Eğitim|Deneyim|Beceriler|Referans|Ekler|Konu|Merhaba|Saygılar|İyi\s+Çalışmalar|Aydınlatma|Onayı|Şartları|Hizmet|İşlemleri|Polikliniği|Müşteri|Hesap|Ödeme|Teslimat|Garanti|Standart|Kapsam|Vergi|Kimlik)/iu;

const NON_ADDRESS_FIELD_LABEL_REGEX =
  /\s+(?:T\.?C\.?(?:\s*Kimlik)?|TCKN|Tel(?:efon)?|GSM|Faks|Fax|E[\s-]?posta|E[\s-]?mail|Mail|IBAN|VKN|Vergi(?:\s*Kimlik|\s*Dairesi|\s*No)?|Ekstre(?:\s*(?:Referans|No|Tarihi))?|Referans(?:\s*No)?|M[üu][şs]teri(?:\s*(?:No|Ad[ıi]))?|Belge(?:\s*(?:No|Tarihi))?|Fatura(?:\s*(?:No|Tarihi))?|Hesap(?:\s*(?:No|Sahibi))?|Dosya(?:\s*No)?|Poli[çc]e(?:\s*No)?|Abone(?:\s*No)?|Sicil(?:\s*No)?|S[öo]zle[şs]me(?:\s*(?:No|Tarihi))?|Do[gğ]um\s*Tarihi|Ad[ıi]\s*Soyad[ıi]|Tarih)\s*[:-][\s\S]*$/i;

const LINE_STARTS_WITH_NON_ADDRESS_LABEL_REGEX =
  /^(?:T\.?C\.?(?:\s*Kimlik)?|TCKN|Tel(?:efon)?|GSM|Faks|Fax|E[\s-]?posta|E[\s-]?mail|Mail|IBAN|VKN|Vergi(?:\s*Kimlik|\s*Dairesi|\s*No)?|Ekstre(?:\s*(?:Referans|No|Tarihi))?|Referans(?:\s*No)?|M[üu][şs]teri(?:\s*(?:No|Ad[ıi]))?|Belge(?:\s*(?:No|Tarihi))?|Fatura(?:\s*(?:No|Tarihi))?|Hesap(?:\s*(?:No|Sahibi))?|Dosya(?:\s*No)?|Poli[çc]e(?:\s*No)?|Abone(?:\s*No)?|Sicil(?:\s*No)?|S[öo]zle[şs]me(?:\s*(?:No|Tarihi))?|Do[gğ]um\s*Tarihi|Ad[ıi]\s*Soyad[ıi]|Ad\s*Soyad|Tarih|Konu|Sayg[ıi]lar[ıi]mla|İmza|Not|Açıklama)\s*[:-]?/i;

const ADDRESS_CONTINUATION_CUE_REGEX =
  /(?:\b(?:Kat|Daire|Blok|No|İç\s*Kap[ıi]|D[ıi][şs]\s*Kap[ıi]|Kap[ıi]\s*No|Posta\s*Kodu|PK|Apt\.?|Sitesi|Mah\.?|Mahallesi|Mahalle|Cad\.?|Caddesi|Cadde|Sok\.?|Sk\.?|Soka[gğ][ıi]|Sokak|Blv\.?|Bulvar[ıi]?)\b|\b[0-8]\d{4}\b|[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,18}\s*[/,]\s*[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,18})/u;

const TITLE_CASE_NAME_REGEX =
  /^[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2}$/;

const KNOWN_EMAIL_TLD_SRC =
  '(?:com\\.tr|org\\.tr|net\\.tr|edu\\.tr|gov\\.tr|bel\\.tr|pol\\.tr|mil\\.tr|k12\\.tr|av\\.tr|dr\\.tr|gen\\.tr|biz\\.tr|info\\.tr|co\\.uk|com|org|net|edu|gov|io|co|tr|info|biz|me|dev|app|ai|de|uk|fr|nl|eu)';

function isUrlOrWebAddress(str) {
  return /(?:^|[\s(<])(?:https?:\/\/|ftp:\/\/|www\.)/i.test(String(str || '').trim());
}

function isAddressContinuationText(rawLine) {
  const trimmed = String(rawLine || '').trim();
  if (trimmed.length < 4 || trimmed.length > 120) return false;
  if (LINE_STARTS_WITH_NON_ADDRESS_LABEL_REGEX.test(trimmed)) return false;
  if (/@|TR\s*\d{2}/i.test(trimmed)) return false;
  return ADDRESS_CONTINUATION_CUE_REGEX.test(trimmed);
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isLikelyOrganizationOrNonPerson(val) {
  if (!val || typeof val !== 'string') return true;
  const trimmed = val.trim();
  if (trimmed.length < 4 || trimmed.length > 55) return true;
  if (/\d/.test(trimmed)) return true;
  if (NON_PERSON_TERM_REGEX.test(trimmed)) return true;
  return false;
}

function normalizeOcrDigits(str) {
  return String(str || '')
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1');
}

function addCandidate(list, candidate) {
  const { start, end, category, value } = candidate;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
  if (!value || !String(value).trim()) return;
  list.push({
    category,
    value: String(value).trim(),
    start,
    end,
    confidence: candidate.confidence ?? 0.9,
    method: candidate.method || 'regex',
    source: candidate.source || 'rule',
  });
}

function deduplicateOverlappingCandidates(candidates) {
  const methodRank = { checksum: 4, regex: 3, ocr_email: 2, context_ner: 1 };
  const sorted = [...candidates].sort((a, b) => {
    const confDiff = (b.confidence || 0) - (a.confidence || 0);
    if (Math.abs(confDiff) > 0.01) return confDiff;
    const rankDiff = (methodRank[b.method] || 0) - (methodRank[a.method] || 0);
    if (rankDiff !== 0) return rankDiff;
    return b.end - b.start - (a.end - a.start);
  });

  const accepted = [];
  for (const cand of sorted) {
    const overlaps = accepted.some((prev) => cand.start < prev.end && cand.end > prev.start);
    if (!overlaps) accepted.push(cand);
  }
  return accepted.sort((a, b) => a.start - b.start);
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
 * OCR normalizasyonu: useTokenProtection=true iken dogrudan src/engines/ocrEngine.js::normalizeTesseractBlocks
 * kullanilir; false iken markPiiProtectedLineWordIndices olmadan birebir ayni v2 gurultu filtresi uygulanir.
 */
export function normalizeOcrWithTokenProtectionFlag(rawData, width, height, { useTokenProtection = true } = {}) {
  if (useTokenProtection) {
    return normalizeTesseractBlocks(rawData, width, height, { filterNoise: true });
  }

  const words = [];
  const lines = [];
  let droppedWordCount = 0;
  const blocks = Array.isArray(rawData?.blocks) ? rawData.blocks : [];
  for (const block of blocks) {
    for (const para of block?.paragraphs || []) {
      for (const line of para?.lines || []) {
        const lineWords = [];
        for (const w of line?.words || []) {
          const text = typeof w?.text === 'string' ? w.text.trim() : '';
          if (!text) continue;
          const wordItem = {
            text,
            confidence: Math.round((Number(w?.confidence) || 0) * 10) / 10,
            bbox: normalizeBbox(w?.bbox, width, height),
          };
          if (isLikelyOcrNoiseWord(wordItem)) {
            droppedWordCount += 1;
            continue;
          }
          lineWords.push(wordItem);
        }
        if (lineWords.length > 0 && isLikelyOcrNoiseLine(lineWords)) {
          droppedWordCount += lineWords.length;
          continue;
        }
        if (lineWords.length > 0) {
          for (const item of lineWords) words.push(item);
          const lineText = lineWords.map((item) => item.text).join(' ');
          const lineConf =
            Math.round((lineWords.reduce((s, item) => s + item.confidence, 0) / lineWords.length) * 10) / 10;
          lines.push({
            text: lineText,
            confidence: lineConf,
            bbox: normalizeBbox(line?.bbox, width, height),
            words: lineWords,
          });
        }
      }
    }
  }

  const text = lines.map((l) => l.text).join('\n').trim();
  const confidence =
    words.length > 0
      ? Math.round((words.reduce((sum, item) => sum + item.confidence, 0) / words.length) * 10) / 10
      : 0;
  return { text, confidence, words, lines, droppedWordCount };
}

function buildPageTokenIndex(page) {
  const tokenIndex = [];
  const textParts = [];
  let cursor = 0;
  const hasLines =
    Array.isArray(page?.lines) && page.lines.some((line) => Array.isArray(line?.words) && line.words.length > 0);
  if (hasLines) {
    page.lines.forEach((line, lineIdx) => {
      const words = Array.isArray(line.words) ? line.words : [];
      if (words.length === 0) return;
      if (textParts.length > 0) {
        textParts.push('\n');
        cursor += 1;
      }
      words.forEach((word, wIdx) => {
        const wText = typeof word?.text === 'string' ? word.text.trim() : '';
        if (!wText) return;
        if (wIdx > 0 && textParts[textParts.length - 1] !== '\n') {
          textParts.push(' ');
          cursor += 1;
        }
        const start = cursor;
        const end = start + wText.length;
        textParts.push(wText);
        tokenIndex.push({ word, text: wText, start, end, lineIdx });
        cursor = end;
      });
    });
  } else {
    const words = Array.isArray(page?.words) ? page.words : [];
    words.forEach((word, idx) => {
      const wText = typeof word?.text === 'string' ? word.text.trim() : '';
      if (!wText) return;
      if (idx > 0) {
        textParts.push(' ');
        cursor += 1;
      }
      const start = cursor;
      const end = start + wText.length;
      textParts.push(wText);
      tokenIndex.push({ word, text: wText, start, end, lineIdx: 0 });
      cursor = end;
    });
  }
  return { joinedText: textParts.join(''), tokenIndex };
}

function extendAddressWithBboxGeometry(match, boxes, tokenIndex, existingSpans) {
  if (!boxes || boxes.length === 0 || !tokenIndex || tokenIndex.length === 0) {
    return { value: match.value, boxes };
  }
  const lineTokensMap = new Map();
  for (const t of tokenIndex) {
    if (!lineTokensMap.has(t.lineIdx)) lineTokensMap.set(t.lineIdx, []);
    lineTokensMap.get(t.lineIdx).push(t);
  }
  let lastLineIdx = -1;
  for (const t of tokenIndex) {
    if (t.end > match.start && t.start < match.end && t.lineIdx > lastLineIdx) lastLineIdx = t.lineIdx;
  }
  if (lastLineIdx < 0) return { value: match.value, boxes };

  const outBoxes = boxes.map((b) => ({ ...b }));
  const textParts = [match.value];
  const firstBox = outBoxes[0];
  let prevBox = outBoxes[outBoxes.length - 1];
  const lineH = Math.max(8, prevBox.y1 - prevBox.y0);
  const colMinX = Math.max(0, firstBox.x0 - lineH * 4.5);
  const colMaxXStart = firstBox.x0 + lineH * 6.0;

  for (let step = 1; step <= 2; step += 1) {
    const nextTokens = lineTokensMap.get(lastLineIdx + step);
    if (!nextTokens || nextTokens.length === 0) break;
    const colTokens = [];
    for (const tk of nextTokens) {
      const bb = tk.word?.bbox;
      if (!bb) continue;
      if (existingSpans.some((sp) => sp !== match && tk.start < sp.end && tk.end > sp.start)) break;
      if (colTokens.length === 0) {
        if (bb.x0 < colMinX || bb.x0 > colMaxXStart) continue;
        const vGap = bb.y0 - prevBox.y1;
        if (vGap < -lineH * 0.5 || vGap > lineH * 2.2) break;
        colTokens.push(tk);
      } else {
        const prevTkBox = colTokens[colTokens.length - 1].word.bbox;
        if (bb.x0 - prevTkBox.x1 > lineH * 2.6) break;
        colTokens.push(tk);
      }
    }
    if (colTokens.length === 0) break;
    const rawColText = colTokens.map((tk) => tk.text).join(' ').trim();
    const cleanedColText = rawColText.replace(NON_ADDRESS_FIELD_LABEL_REGEX, '').trim();
    if (!cleanedColText || !isAddressContinuationText(cleanedColText)) break;
    let keptTokens = colTokens;
    if (cleanedColText.length < rawColText.length) {
      let accLen = 0;
      keptTokens = [];
      for (const tk of colTokens) {
        const nextLen = accLen === 0 ? tk.text.length : accLen + 1 + tk.text.length;
        if (nextLen <= cleanedColText.length) {
          keptTokens.push(tk);
          accLen = nextLen;
        } else break;
      }
    }
    if (keptTokens.length === 0) break;
    const mergedBox = {
      x0: Math.round(Math.min(...keptTokens.map((tk) => tk.word.bbox.x0))),
      y0: Math.round(Math.min(...keptTokens.map((tk) => tk.word.bbox.y0))),
      x1: Math.round(Math.max(...keptTokens.map((tk) => tk.word.bbox.x1))),
      y1: Math.round(Math.max(...keptTokens.map((tk) => tk.word.bbox.y1))),
    };
    outBoxes.push(mergedBox);
    textParts.push(cleanedColText);
    prevBox = mergedBox;
  }
  return { value: textParts.join('\n'), boxes: outBoxes };
}

/**
 * Bagimsiz bayrak kontrollu PII ablasyon metin motoru.
 * Tum bayraklar true oldugunda src/engines/piiDetector.js (v2.2 c203c24) ile 0 fark uretir.
 */
export function detectPiiInTextAblated(rawText, flags = {}) {
  if (typeof rawText !== 'string' || !rawText.trim()) return [];
  const text = rawText;
  const useChecksum = flags.useChecksum !== false;
  const useContext = flags.useContext !== false;
  const useOcrTolerance = flags.useOcrTolerance !== false;
  const candidates = [];

  // 1. E-POSTA ADRESİ (Tier 1 standart '@'; split-local geri sarma yalnızca useContext && useOcrTolerance ile)
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g;
  let match;
  while ((match = emailRegex.exec(text)) !== null) {
    let start = match.index;
    if (useContext && useOcrTolerance && /[ \t]/.test(text[start - 1] || '')) {
      const prefix = text.slice(Math.max(0, start - 128), start);
      const splitLocal =
        /(?:^|[ \t\n<])(?:E[ \t-]?(?:posta|mail)|Mail|Elektronik[ \t]+Posta)(?:[ \t]+Adresi)?[ \t]*[:;-][ \t]*<?((?:[\p{L}\d_%+-]{1,40}\.[ \t]*){1,4})$/iu.exec(
          prefix
        );
      if (splitLocal) start -= splitLocal[1].length;
    }
    addCandidate(candidates, {
      category: 'EMAIL',
      value: text.slice(start, match.index + match[0].length),
      start,
      end: match.index + match[0].length,
      confidence: 0.98,
      method: 'regex',
    });
  }

  // 2. IBAN (useOcrTolerance kapalıysa yalnızca rakamlı saf TR/uluslararası IBAN; useChecksum kapalıysa Mod-97 atlanır)
  const ibanRegex = useOcrTolerance
    ? /\bTR(?:[\s-]?[0-9OoIl|]){24}\b|\b[A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]{4}){3,7}(?:[\s-]?[A-Z0-9]{1,4})?\b/gi
    : /\bTR(?:[\s-]?\d){24}\b|\b[A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]{4}){3,7}(?:[\s-]?[A-Z0-9]{1,4})?\b/gi;
  while ((match = ibanRegex.exec(text)) !== null) {
    const snippet = match[0];
    const upper = snippet.toUpperCase();
    const candidateIban =
      useOcrTolerance && upper.startsWith('TR') ? `TR${normalizeOcrDigits(snippet.slice(2))}` : snippet;
    const valid = useChecksum
      ? isValidIban(candidateIban)
      : upper.startsWith('TR')
        ? candidateIban.replace(/[\s-]+/g, '').length === 26
        : /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(candidateIban.replace(/[\s-]+/g, '').toUpperCase());
    if (valid) {
      addCandidate(candidates, {
        category: 'IBAN',
        value: snippet,
        start: match.index,
        end: match.index + snippet.length,
        confidence: candidateIban === snippet ? 0.99 : 0.96,
        method: 'checksum',
      });
    }
  }

  // 3. KREDİ / BANKA KARTI (useChecksum kapalıysa 13-19 haneli ham sayısal desen Luhn/ağ kontrolsüz kabul edilir)
  const cardRegex = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;
  while ((match = cardRegex.exec(text)) !== null) {
    const raw = match[0].trim();
    const trimLead = match[0].indexOf(raw);
    const digitCount = raw.replace(/\D/g, '').length;
    const looksLikeOcrTrPhone =
      useOcrTolerance && /^4\s*-?\s*90[\s-][2-5]\d{2}[\s-]\d{3}[\s-]\d{2}[\s-]\d{2}$/.test(raw);
    const valid = useChecksum ? isValidCreditCard(raw) : digitCount >= 13 && digitCount <= 19;
    if (!looksLikeOcrTrPhone && digitCount >= 13 && digitCount <= 19 && valid) {
      addCandidate(candidates, {
        category: 'CREDIT_CARD',
        value: raw,
        start: match.index + trimLead,
        end: match.index + trimLead + raw.length,
        confidence: 0.97,
        method: 'checksum',
      });
    }
  }

  // 4. T.C. KİMLİK NUMARASI (useOcrTolerance kapalıysa O/I harfleri hariç; useChecksum kapalıysa mod-10/11 atlanır)
  const tcknRegex = useOcrTolerance
    ? /(?<![\p{L}\d])[1-9Il](?:[ \t-]?[0-9OoIl]){10}(?![\p{L}\d])/gu
    : /(?<![\p{L}\d])[1-9](?:[ \t-]?\d){10}(?![\p{L}\d])/gu;
  while ((match = tcknRegex.exec(text)) !== null) {
    const raw = match[0];
    const realDigitCount = (raw.match(/\d/g) || []).length;
    if (realDigitCount < 9) continue;
    const normalized = useOcrTolerance ? normalizeOcrDigits(raw) : raw;
    const valid = useChecksum ? isValidTckn(normalized) : /^[1-9]\d{10}$/.test(normalized.replace(/\D/g, ''));
    if (valid) {
      addCandidate(candidates, {
        category: 'TCKN',
        value: raw,
        start: match.index,
        end: match.index + raw.length,
        confidence: realDigitCount === 11 ? 0.99 : 0.95,
        method: 'checksum',
      });
    }
  }

  // 5. TELEFON NUMARASI (useOcrTolerance kapalıysa yalnızca standart +90 / 0090 / 05xx / 5xx; OCR 4-90/t90/*90 hariç)
  const phoneRegex = useOcrTolerance
    ? /(?<!\d)(?:(?:\+\s*|00\s*|4\s*-\s*|\*\s*|±\s*|†\s*|‡\s*|(?<![A-Za-zÇĞİÖŞÜçğıöşü])[tT])90|\(\s*(?:\+|00|4-|\*|±)\s*90\s*\))[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)(?:4?90)[\s.-]\(?\s*[2-5]\d{2}\s*\)?[\s.-]\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)0[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)(?:\(\s*5\d{2}\s*\)|5\d{2}[\s.-])\d{3}[\s.-]\d{2}[\s.-]\d{2}(?!\d)/g
    : /(?<!\d)(?:(?:\+\s*|00\s*)90|\(\s*(?:\+|00)\s*90\s*\))[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)0[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)(?:\(\s*5\d{2}\s*\)|5\d{2}[\s.-])\d{3}[\s.-]\d{2}[\s.-]\d{2}(?!\d)/g;
  while ((match = phoneRegex.exec(text)) !== null) {
    const raw = match[0].trim();
    const trimLead = match[0].indexOf(raw);
    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 14) {
      addCandidate(candidates, {
        category: 'PHONE',
        value: raw,
        start: match.index + trimLead,
        end: match.index + trimLead + raw.length,
        confidence: 0.94,
        method: 'regex',
      });
    }
  }

  // 6. VERGİ KİMLİK NUMARASI (A0/A1'de VKN checksum katkisini olcmek icin yapisal VKN kurali acik; checksum bayragina bagli)
  const vknContextRegex =
    /(?:(?:\(\s*)?V\.?\s*K\.?\s*N\.?(?:\s*\))?|Vergi\s*(?:Kimlik\s*)?(?:No(?:\.?|su)?|Numaras[ıi])(?:\s*\(\s*V\.?\s*K\.?\s*N\.?\s*\))?)\s*[:-]?\s*(\d{10})\b/gi;
  while ((match = vknContextRegex.exec(text)) !== null) {
    const num = match[1];
    const valueOffset = match[0].lastIndexOf(num);
    if (!useChecksum || isValidTurkishVkn(num)) {
      addCandidate(candidates, {
        category: 'VKN',
        value: num,
        start: match.index + valueOffset,
        end: match.index + valueOffset + num.length,
        confidence: 0.95,
        method: 'checksum',
      });
    }
  }

  // 7. DOĞUM TARİHİ (Türkçe bağlamsal alan kuralı -> useContext ile kontrol edilir)
  if (useContext) {
    const birthDateRegex =
      /(?:Do[gğ]um\s*Tarihi|D\.?\s*Tarihi|Birth\s*Date|DOB)\s*[:-]?\s*((?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\d{2})\b/gi;
    while ((match = birthDateRegex.exec(text)) !== null) {
      const dateStr = match[1];
      const valueOffset = match[0].lastIndexOf(dateStr);
      addCandidate(candidates, {
        category: 'BIRTH_DATE',
        value: dateStr,
        start: match.index + valueOffset,
        end: match.index + valueOffset + dateStr.length,
        confidence: 0.93,
        method: 'context_ner',
      });
    }
  }

  // --- KATMAN B: OCR-DAYANIKLI E-POSTA & BAĞLAMSAL TÜRKÇE KİŞİ ADI / ADRES ---
  if (useContext && useOcrTolerance) {
    // 7a-i. Tier 2 OCR '@' glifleri
    const ocrGlyphEmailRegex = new RegExp(
      `(?<![A-Za-z0-9._%+-])([A-Za-z0-9ÇĞİÖŞÜçğıöşü][A-Za-z0-9ÇĞİÖŞÜçğıöşü_%+-]*(?:\\.[ \\t]?[A-Za-z0-9ÇĞİÖŞÜçğıöşü_%+-]+)*)(?:[ \\t]*(?:©|®|\\([DOQ0aAoO&]\\)?|[a@8]\\))[ \\t]*|&)[A-Za-z0-9-]+(?:[ \\t]?\\.[ \\t]?[A-Za-z0-9-]+)*[ \\t]?\\.${KNOWN_EMAIL_TLD_SRC}(?![A-Za-z0-9-])`,
      'gi'
    );
    while ((match = ocrGlyphEmailRegex.exec(text)) !== null) {
      const val = match[0].trim();
      if (!val || isUrlOrWebAddress(val)) continue;
      const localPart = (match[1] || '').trim();
      if (localPart.replace(/[^A-Za-z0-9ÇĞİÖŞÜçğıöşü]/g, '').length < 3) continue;
      const trimLead = match[0].indexOf(val);
      addCandidate(candidates, {
        category: 'EMAIL',
        value: val,
        start: match.index + trimLead,
        end: match.index + trimLead + val.length,
        confidence: 0.91,
        method: 'ocr_email',
      });
    }

    // 7a-ii. Tier 3 '<...>' OCR e-posta
    const angleBracketEmailRegex = new RegExp(
      `<[ \\t]*([A-Za-z0-9ÇĞİÖŞÜçğıöşü][A-Za-z0-9ÇĞİÖŞÜçğıöşü._%+\\s()&©®@\\[\\]-]{4,90}[ \\t]?\\.${KNOWN_EMAIL_TLD_SRC})[ \\t]*>`,
      'gi'
    );
    while ((match = angleBracketEmailRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (!val || isUrlOrWebAddress(val) || /\r|\n/.test(val)) continue;
      const innerOffset = match[0].indexOf(val);
      addCandidate(candidates, {
        category: 'EMAIL',
        value: val,
        start: match.index + innerOffset,
        end: match.index + innerOffset + val.length,
        confidence: 0.9,
        method: 'ocr_email',
      });
    }

    // 7b. Tier 4 etiketli OCR e-posta
    const contextualOcrEmailRegex = new RegExp(
      `(?:E[ \\t-]?posta(?:[ \\t]*Adresi)?|Elektronik[ \\t]*Posta|E[ \\t-]?mail(?:[ \\t]*Adresi)?|Mail(?:[ \\t]*Adresi)?)[ \\t]*[:;-][ \\t]*([A-Za-z0-9ÇĞİÖŞÜçğıöşü][A-Za-z0-9ÇĞİÖŞÜçğıöşü._%+\\s()&©®@\\[\\]-]{3,85}?[ \\t]?\\.${KNOWN_EMAIL_TLD_SRC})(?![A-Za-z0-9-])`,
      'gi'
    );
    while ((match = contextualOcrEmailRegex.exec(text)) !== null) {
      let val = match[1].trim();
      if (!val || /\r|\n/.test(val) || isUrlOrWebAddress(val)) continue;
      const spaceCount = (val.match(/[ \t]+/g) || []).length;
      if (spaceCount > 4) continue;
      val = val.replace(/^[<("']+/, '').replace(/[>)"',;]+$/, '').trim();
      if (!val || isUrlOrWebAddress(val)) continue;
      const valueOffset = match[0].lastIndexOf(val);
      if (valueOffset < 0) continue;
      addCandidate(candidates, {
        category: 'EMAIL',
        value: val,
        start: match.index + valueOffset,
        end: match.index + valueOffset + val.length,
        confidence: 0.88,
        method: 'context_ner',
      });
    }

    // 7c. Tier 5 katı küçük-harf noktalı yerel + [GBQDO08] + küçük-harf alan adı
    const strictUnlabeledOcrEmailRegex = new RegExp(
      `(?<![A-Za-z0-9._%+-])([a-zçğıöşü][a-z0-9çğıöşü_-]{1,22}(?:\\.[ \\t]?|_)[a-z0-9çğıöşü._-]{2,26})[ \\t]?[GBQDO08][ \\t]?([a-z][a-z0-9-]{2,32}(?:\\.[a-z0-9-]{2,20})*\\.${KNOWN_EMAIL_TLD_SRC})(?![A-Za-z0-9-])`,
      'g'
    );
    while ((match = strictUnlabeledOcrEmailRegex.exec(text)) !== null) {
      const val = match[0].trim();
      if (!val || isUrlOrWebAddress(val)) continue;
      const trimLead = match[0].indexOf(val);
      addCandidate(candidates, {
        category: 'EMAIL',
        value: val,
        start: match.index + trimLead,
        end: match.index + trimLead + val.length,
        confidence: 0.79,
        method: 'ocr_email',
      });
    }
  }

  if (useContext) {
    // 8. Etiketli Kişi Adı (v2.2 c203c24 ile birebir)
    const personLabelRegex =
      /(?:Ad[ıi]\s*Soyad[ıi]|Ad\s*Soyad|M[üu][şs]teri(?:\s*Ad[ıi])?|Hasta(?:\s*Ad[ıi]?(?:\s*Soyad[ıi])?)?|G[öo]nderen|Al[ıi]c[ıi]|Ba[şs]vuran|Dilek[çc]e\s*Sahibi|Hesap\s*Sahibi|Sigortal[ıi]|T[üu]ketici|Personel|[ÇC]al[ıi][şs]an|[ÖO][ğg]renci|Yetkili(?:\s*Ki[şs]i)?|[İI]lgili\s*Ki[şs]i|Kirac[ıi]|Kiraya\s*Veren|Bor[çc]lu|Alacakl[ıi]|Veli\s*Ad[ıi]|Anne\s*Ad[ıi]|Baba\s*Ad[ıi]|Name)\s*[:-]\s*([^\n\r|,;]{2,80})/gi;
    while ((match = personLabelRegex.exec(text)) !== null) {
      let val = match[1].trim();
      val = val
        .replace(/\s*<[^>]*>[\s\S]*$/, '')
        .replace(/\s*\([^)]*\)[\s\S]*$/, '')
        .replace(
          /\s+(?:T\.?C\.?|TCKN|Tel|Telefon|GSM|E-?posta|Mail|IBAN|Adres|Do[gğ]um|VKN|(?:Ödeme|Kayıt|Başvuru|İşlem|Teslim|Düzenleme|Son[ \t]+Ödeme)[ \t]+Tarih[iİ]|Tarih|Ekstre|Referans|M[üu][şs]teri\s*No|Belge\s*No|Hesap\s*No|Fatura\s*No|Dosya\s*No|Poli[çc]e\s*No|Abone\s*No|Sicil\s*No|S[öo]zle[şs]me\s*No)\b[\s\S]*$/i,
          ''
        )
        .replace(
          /^(\S+[ \t]+\S+)(.*)$/u,
          (_, name, rest) =>
            name +
            rest.replace(
              /[ \t]+[A-ZÇĞİÖŞÜ][\p{L}\d./-]{1,22}(?:[ \t]+[A-ZÇĞİÖŞÜ][\p{L}\d./-]{1,22}){0,2}[ \t]*:[\s\S]*$/u,
              ''
            )
        )
        .trim();

      if (val.length >= 2 && /[\p{L}]{2}/u.test(val) && !/^\d+$/.test(val) && !isLikelyOrganizationOrNonPerson(val)) {
        const valueOffset = match[0].indexOf(val);
        addCandidate(candidates, {
          category: 'PERSON',
          value: val,
          start: match.index + valueOffset,
          end: match.index + valueOffset + val.length,
          confidence: 0.86,
          method: 'context_ner',
        });
      }
    }

    // 8b–8g
    const honorificRegex =
      /(?<![\p{L}])(?:Say[ıi]n|Sn\.|Dr\.|Prof\.[ \t]*Dr\.|Av\.|Uzm\.[ \t]*Dr\.)[ \t]+([A-ZÇĞİÖŞÜ][a-zçğıöşü]+(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşüA-ZÇĞİÖŞÜ]+){1,2})(?![\p{L}])/gu;
    while ((match = honorificRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].indexOf(val);
      addCandidate(candidates, { category: 'PERSON', value: val, start: match.index + valueOffset, end: match.index + valueOffset + val.length, confidence: 0.84, method: 'context_ner' });
    }

    const firstPersonDeclRegex =
      /(?<![\p{L}])Ben[ \t]+([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})(?=[\s,.;:])/gu;
    while ((match = firstPersonDeclRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].indexOf(val);
      addCandidate(candidates, { category: 'PERSON', value: val, start: match.index + valueOffset, end: match.index + valueOffset + val.length, confidence: 0.83, method: 'context_ner' });
    }

    const emailDisplayNameRegex = useOcrTolerance
      ? new RegExp(`(?<![\\p{L}])([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \\t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})[ \\t]*<[^\\n\\r>]{4,90}\\.${KNOWN_EMAIL_TLD_SRC}>`, 'gu')
      : /(?<![\p{L}])([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})[ \t]*<[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+>/gu;
    while ((match = emailDisplayNameRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].indexOf(val);
      addCandidate(candidates, { category: 'PERSON', value: val, start: match.index + valueOffset, end: match.index + valueOffset + val.length, confidence: 0.85, method: 'context_ner' });
    }

    const signOffRegex =
      /(?:[Ss]ayg[ıi]lar[ıi]mla|[İIıi]yi[ \t]*[çcÇC]al[ıi][şs]malar|[Bb]ilgilerinize(?:[ \t]*sunar[ıi]m)?|[Aa]rz[ \t]*[Ee]derim|[Rr]ica[ \t]*[Ee]derim)[,.:]?[ \t]*(?:\r?\n[ \t]*(?:(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|[İI]mza\s*:?)[ \t]*)?){1,3}([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})(?=[ \t]*(?:\r?\n|$))/gu;
    while ((match = signOffRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].lastIndexOf(val);
      addCandidate(candidates, { category: 'PERSON', value: val, start: match.index + valueOffset, end: match.index + valueOffset + val.length, confidence: 0.82, method: 'context_ner' });
    }

    const refContactLineRegex =
      /(?:^|\r?\n)[ \t]*([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})[ \t]*\([^)\n\r]{4,90}\)[^\n\r]{0,50}(?:[İI]leti[şs]im\s*:|Tel(?:efon)?\s*:|GSM\s*:|(?<!\d)(?:\+90|0)?[ \t]*5\d{2}[\s.-]\d{3}|@)/gu;
    while ((match = refContactLineRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].indexOf(val);
      addCandidate(candidates, { category: 'PERSON', value: val, start: match.index + valueOffset, end: match.index + valueOffset + val.length, confidence: 0.82, method: 'context_ner' });
    }

    const hasPersonalProfileCue =
      /(?:[ÖO]zge[çc]mi[şs]|\bCV\b|E[ğg]itim\s*Bilgileri|[İI][şs]\s*Deneyimi)/i.test(text) &&
      /(?:E-?posta|Telefon|Do[gğ]um\s*Tarihi)/i.test(text);
    if (hasPersonalProfileCue) {
      let lineCursor = 0;
      let checkedNonEmpty = 0;
      for (const rawLine of text.split('\n')) {
        const trimmed = rawLine.trim();
        if (trimmed) {
          checkedNonEmpty += 1;
          if (checkedNonEmpty <= 4 && !trimmed.includes(':') && TITLE_CASE_NAME_REGEX.test(trimmed) && !isLikelyOrganizationOrNonPerson(trimmed)) {
            const lead = rawLine.indexOf(trimmed);
            addCandidate(candidates, { category: 'PERSON', value: trimmed, start: lineCursor + lead, end: lineCursor + lead + trimmed.length, confidence: 0.81, method: 'context_ner' });
            break;
          }
          if (checkedNonEmpty >= 4) break;
        }
        lineCursor += rawLine.length + 1;
      }
    }

    // 9. Etiketli Açık Adres
    const addressLabelRegex =
      /(?:A[çc][ıi]k\s*Adres|Tebligat\s*Adresi|[İI]kametg[aâ]h(?:\s*Adresi)?|Fatura\s*Adresi|Teslimat\s*Adresi|Adres|Address)\s*[:-]\s*([^\n\r]{6,160})/gi;
    while ((match = addressLabelRegex.exec(text)) !== null) {
      let line1Val = match[1].trim();
      const line1Truncated = line1Val.replace(NON_ADDRESS_FIELD_LABEL_REGEX, '').trim();
      const hadRightColumnOnLine1 = line1Truncated.length < line1Val.length;
      line1Val = line1Truncated;
      if (line1Val.length < 6) continue;
      const valueOffset = match[0].indexOf(line1Val);
      if (valueOffset < 0) continue;
      const addrStart = match.index + valueOffset;
      let addrEnd = addrStart + line1Val.length;

      if (!hadRightColumnOnLine1) {
        let scanPos = match.index + match[0].length;
        for (let contIdx = 0; contIdx < 2; contIdx += 1) {
          const nlMatch = text.slice(scanPos).match(/^\r?\n([^\n\r]+)/);
          if (!nlMatch) break;
          const nextRawLine = nlMatch[1];
          const nextTrimmed = nextRawLine.replace(NON_ADDRESS_FIELD_LABEL_REGEX, '').trim();
          if (nextTrimmed.length < nextRawLine.trim().length) break;
          if (!isAddressContinuationText(nextTrimmed)) break;
          const lineStartInText = scanPos + nlMatch[0].indexOf(nextRawLine);
          const trimmedLead = nextRawLine.indexOf(nextTrimmed);
          addrEnd = lineStartInText + trimmedLead + nextTrimmed.length;
          scanPos += nlMatch[0].length;
        }
      }
      const fullAddrVal = text.slice(addrStart, addrEnd).trim();
      if (fullAddrVal.length >= 6) {
        addCandidate(candidates, { category: 'ADDRESS', value: fullAddrVal, start: addrStart, end: addrStart + fullAddrVal.length, confidence: 0.85, method: 'context_ner' });
      }
    }

    // 9b. Etiketsiz sokak/cadde/mahalle açık adres kalıbı
    const streetPatternRegex =
      /(?<![\p{L}\p{N}])(?:(?:Organize\s+Sanayi\s+B[öo]lgesi|(?:[A-ZÇĞİÖŞÜ][\p{L}\d.]{1,22}\s+){1,3}(?:Mah\.|Mahallesi|Mahalle|Cad\.|Caddesi|Cadde|Blv\.|Bulv\.|Bulvar[ıi]|Bulvar|Sok\.|Sk\.|Soka[gğ][ıi]|Sokak))(?:\s+(?:[\p{L}\d./-]+)){0,6}\s+No\s*[:.]?\s*\d+(?:[/-]\d+)?(?:\s*(?:Kat|Daire|D)\s*[:.]?\s*\d+)?(?:\s+[A-ZÇĞİÖŞÜ][\p{L}]{1,20}(?:\s*[,/]\s*[A-ZÇĞİÖŞÜ][\p{L}]{1,20})?)?)(?![\p{L}\p{N}])/gu;
    while ((match = streetPatternRegex.exec(text)) !== null) {
      let val = match[0].trim();
      let leadShift = 0;
      const cleanedLead = val.replace(/^(?:(?:Yeni|[İI]lgili|T[üu]m|Resmi|[\p{L}]{4,}(?:lar[ıi]n|lerin))\s+)+/iu, '');
      if (cleanedLead.length >= 10 && cleanedLead !== val) {
        leadShift = val.length - cleanedLead.length;
        val = cleanedLead;
      }
      val = val
        .replace(/\s+(?:adresine|adresinde|adresindeki|gönderilmesini|bulunan|yer\s+alan)\b[\s\S]*$/i, '')
        .replace(/\s+(?:Tel|Telefon|GSM|E-?posta|Mail|TCKN|IBAN|VKN)\s*[:-][\s\S]*$/i, '')
        .trim();
      if (val.length >= 10) {
        addCandidate(candidates, { category: 'ADDRESS', value: val, start: match.index + leadShift, end: match.index + leadShift + val.length, confidence: 0.83, method: 'context_ner' });
      }
    }
  }

  return deduplicateOverlappingCandidates(candidates);
}

export function detectPiiInOcrResultAblated(ocrResult, flags = {}) {
  const pages = Array.isArray(ocrResult?.pages) ? ocrResult.pages : [];
  const useContext = flags.useContext !== false;
  const useGeometricAddress = flags.useGeometricAddress !== false;
  const usePersonPropagation = flags.usePersonPropagation !== false;
  const findings = [];
  const categoryCounts = {};
  let seq = 0;
  const pageContexts = [];

  for (const page of pages) {
    const pageNumber = Number(page?.pageNumber) || 1;
    const { joinedText, tokenIndex } = buildPageTokenIndex(page);
    if (!joinedText) continue;

    const matches = detectPiiInTextAblated(joinedText, flags);
    const coveredSpans = matches.map((m) => ({ start: m.start, end: m.end }));
    pageContexts.push({ pageNumber, joinedText, tokenIndex, coveredSpans });

    for (const m of matches) {
      let boxes = mapSpanToWordBoxes(tokenIndex, m.start, m.end);
      if (boxes.length === 0) continue;
      let finalValue = m.value;
      if (useContext && useGeometricAddress && m.category === 'ADDRESS') {
        const extended = extendAddressWithBboxGeometry(m, boxes, tokenIndex, matches);
        finalValue = extended.value;
        boxes = extended.boxes;
      }
      seq += 1;
      const catSpec = PII_CATEGORIES[m.category] || { id: m.category, label: m.category, shortLabel: m.category, risk: 'R2', defaultEnabled: true };
      categoryCounts[m.category] = (categoryCounts[m.category] || 0) + 1;
      findings.push({
        id: `pii_${pageNumber}_${seq}`,
        pageNumber,
        category: m.category,
        label: catSpec.label,
        shortLabel: catSpec.shortLabel,
        risk: catSpec.risk,
        value: finalValue,
        maskedValue: maskPiiPreview(finalValue, m.category),
        confidence: m.confidence,
        method: m.method,
        boxes,
        enabled: catSpec.defaultEnabled,
        manual: false,
      });
    }
  }

  if (useContext && usePersonPropagation && pageContexts.length > 0) {
    const confirmedNames = new Map();
    for (const f of findings) {
      if (f.category !== 'PERSON') continue;
      const cleanName = String(f.value || '').trim().replace(/\s+/g, ' ');
      const toks = cleanName.split(' ').filter((t) => t.length >= 2);
      if (toks.length >= 2 && cleanName.length >= 6 && !isLikelyOrganizationOrNonPerson(cleanName)) {
        const key = cleanName.toLocaleLowerCase('tr-TR');
        if (!confirmedNames.has(key)) confirmedNames.set(key, cleanName);
      }
    }
    const personSpec = PII_CATEGORIES.PERSON;
    for (const name of confirmedNames.values()) {
      const namePattern = name.split(' ').map(escapeRegExp).join('[ \\t]+');
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${namePattern}(?![\\p{L}\\p{N}])`, 'giu');
      for (const ctx of pageContexts) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(ctx.joinedText)) !== null) {
          const start = m.index;
          const end = start + m[0].length;
          if (ctx.coveredSpans.some((sp) => start < sp.end && end > sp.start)) continue;
          const boxes = mapSpanToWordBoxes(ctx.tokenIndex, start, end);
          if (boxes.length === 0) continue;
          ctx.coveredSpans.push({ start, end });
          seq += 1;
          categoryCounts.PERSON = (categoryCounts.PERSON || 0) + 1;
          findings.push({
            id: `pii_${ctx.pageNumber}_${seq}`,
            pageNumber: ctx.pageNumber,
            category: 'PERSON',
            label: personSpec.label,
            shortLabel: personSpec.shortLabel,
            risk: personSpec.risk,
            value: m[0],
            maskedValue: maskPiiPreview(m[0], 'PERSON'),
            confidence: 0.85,
            method: 'context_ner',
            boxes,
            enabled: personSpec.defaultEnabled,
            manual: false,
          });
        }
      }
    }
  }

  return { findings, totalFindings: findings.length, categoryCounts };
}

export const PII_ABLATION_VARIANTS = [
  // 6 Kademeli (Cumulative)
  { id: 'A0_regex_only', group: 'cumulative', label: 'A0 — Yalnız Regex', useChecksum: false, useContext: false, useOcrTolerance: false, useTokenProtection: false, useGeometricAddress: false, usePersonPropagation: false },
  { id: 'A1_plus_checksum', group: 'cumulative', label: 'A1 — + Checksum', useChecksum: true, useContext: false, useOcrTolerance: false, useTokenProtection: false, useGeometricAddress: false, usePersonPropagation: false },
  { id: 'A2_plus_context', group: 'cumulative', label: 'A2 — + Türkçe Bağlam', useChecksum: true, useContext: true, useOcrTolerance: false, useTokenProtection: false, useGeometricAddress: false, usePersonPropagation: false },
  { id: 'A3_plus_ocr_tolerance', group: 'cumulative', label: 'A3 — + OCR Toleransı', useChecksum: true, useContext: true, useOcrTolerance: true, useTokenProtection: false, useGeometricAddress: false, usePersonPropagation: false },
  { id: 'A4_plus_token_protection', group: 'cumulative', label: 'A4 — + Token Koruması', useChecksum: true, useContext: true, useOcrTolerance: true, useTokenProtection: true, useGeometricAddress: false, usePersonPropagation: false },
  { id: 'A5_full_v2_2', group: 'cumulative', label: 'A5 — Tam WasmDoc v2.2', useChecksum: true, useContext: true, useOcrTolerance: true, useTokenProtection: true, useGeometricAddress: true, usePersonPropagation: true },
  // 6 Bırak-Bir-Çıkar (Leave-One-Out from A5)
  { id: 'LOO_no_checksum', group: 'loo', label: 'Tam v2.2 − Checksum', useChecksum: false, useContext: true, useOcrTolerance: true, useTokenProtection: true, useGeometricAddress: true, usePersonPropagation: true },
  { id: 'LOO_no_context', group: 'loo', label: 'Tam v2.2 − Türkçe Bağlam', useChecksum: true, useContext: false, useOcrTolerance: true, useTokenProtection: true, useGeometricAddress: true, usePersonPropagation: true },
  { id: 'LOO_no_ocr_tolerance', group: 'loo', label: 'Tam v2.2 − OCR Toleransı', useChecksum: true, useContext: true, useOcrTolerance: false, useTokenProtection: true, useGeometricAddress: true, usePersonPropagation: true },
  { id: 'LOO_no_token_protection', group: 'loo', label: 'Tam v2.2 − Token Koruması', useChecksum: true, useContext: true, useOcrTolerance: true, useTokenProtection: false, useGeometricAddress: true, usePersonPropagation: true },
  { id: 'LOO_no_geometric_address', group: 'loo', label: 'Tam v2.2 − Geometrik Adres', useChecksum: true, useContext: true, useOcrTolerance: true, useTokenProtection: true, useGeometricAddress: false, usePersonPropagation: true },
  { id: 'LOO_no_person_propagation', group: 'loo', label: 'Tam v2.2 − Kişi Yayılımı', useChecksum: true, useContext: true, useOcrTolerance: true, useTokenProtection: true, useGeometricAddress: true, usePersonPropagation: false },
];
