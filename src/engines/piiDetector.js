/**
 * Harici LLM API kullanmadan tamamen istemci tarafında çalışan iki katmanlı PII tespit motoru:
 * - Katman A (Deterministik + Checksum): TCKN (mod 10/11), IBAN (ISO 13616 Mod-97),
 *   Kredi Kartı (Luhn), VKN (mod-10), Telefon (TR/uluslararası), E-posta, Doğum Tarihi.
 * - Katman B (Bağlamsal Kural / Hafif NER): Türkçe belge etiketleri (Adı Soyadı, Adres,
 *   Müşteri, Hasta, Yetkili, Sayın vb.) üzerinden değer token'larının tespiti.
 *
 * Thetbanthad vd. (2025) ve Mishra vd. (2025) yaklaşımlarının gizlilik riskini gidererek
 * OCR kelime koordinatlarına (bbox) alt-kelime hassasiyetinde eşleme yapar.
 */

import { computeCumulativeCharWeights } from '../utils/pdfTextExtractor.js';

export const PII_CATEGORIES = {
  TCKN: {
    id: 'TCKN',
    label: 'T.C. Kimlik No',
    shortLabel: 'TCKN',
    risk: 'R3',
    defaultEnabled: true,
  },
  IBAN: {
    id: 'IBAN',
    label: 'IBAN Hesap No',
    shortLabel: 'IBAN',
    risk: 'R3',
    defaultEnabled: true,
  },
  CREDIT_CARD: {
    id: 'CREDIT_CARD',
    label: 'Kredi / Banka Kartı',
    shortLabel: 'KART',
    risk: 'R3',
    defaultEnabled: true,
  },
  PHONE: {
    id: 'PHONE',
    label: 'Telefon Numarası',
    shortLabel: 'TEL',
    risk: 'R3',
    defaultEnabled: true,
  },
  EMAIL: {
    id: 'EMAIL',
    label: 'E-posta Adresi',
    shortLabel: 'E-POSTA',
    risk: 'R3',
    defaultEnabled: true,
  },
  VKN: {
    id: 'VKN',
    label: 'Vergi Kimlik No',
    shortLabel: 'VKN',
    risk: 'R2',
    defaultEnabled: true,
  },
  PERSON: {
    id: 'PERSON',
    label: 'Kişi Adı / Soyadı',
    shortLabel: 'AD SOYAD',
    risk: 'R3',
    defaultEnabled: true,
  },
  ADDRESS: {
    id: 'ADDRESS',
    label: 'Açık Adres',
    shortLabel: 'ADRES',
    risk: 'R3',
    defaultEnabled: true,
  },
  BIRTH_DATE: {
    id: 'BIRTH_DATE',
    label: 'Doğum Tarihi',
    shortLabel: 'D.TARİHİ',
    risk: 'R2',
    defaultEnabled: true,
  },
};

/**
 * Resmi Türkiye Cumhuriyeti Kimlik Numarası (TCKN) 11 haneli algoritma doğrulaması.
 * Rastgele 11 haneli ürün/fatura kodlarını eleyerek aşırı redaksiyonu (over-redaction) azaltır.
 */
export function isValidTckn(rawValue) {
  const digits = String(rawValue || '').replace(/\D/g, '');
  if (!/^[1-9]\d{10}$/.test(digits)) return false;

  const d = Array.from(digits, Number);
  const oddSum = d[0] + d[2] + d[4] + d[6] + d[8];
  const evenSum = d[1] + d[3] + d[5] + d[7];
  const check10 = (((oddSum * 7 - evenSum) % 10) + 10) % 10;
  if (check10 !== d[9]) return false;

  const first10Sum = d.slice(0, 10).reduce((acc, n) => acc + n, 0);
  return first10Sum % 10 === d[10];
}

/**
 * ISO 13616 Mod-97 IBAN doğrulaması (Türkiye TR=26 karakter ve uluslararası IBAN).
 */
export function isValidIban(rawValue) {
  const cleaned = String(rawValue || '')
    .replace(/[\s-]+/g, '')
    .toUpperCase();

  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(cleaned)) return false;
  if (cleaned.startsWith('TR') && cleaned.length !== 26) return false;

  const rearranged = cleaned.slice(4) + cleaned.slice(0, 4);
  let remainder = 0;

  for (let i = 0; i < rearranged.length; i += 1) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      const val = code - 55; // A=10 .. Z=35
      remainder = (remainder * 100 + val) % 97;
    } else {
      return false;
    }
  }

  return remainder === 1;
}

/**
 * Luhn Mod-10 kredi/banka kartı doğrulaması + bilinen kart ağı öneki (Visa/MC/Troy/Amex/Discover).
 */
export function isValidCreditCard(rawValue) {
  const digits = String(rawValue || '').replace(/[\s-]+/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;

  // Bilinen kart şemaları dışındaki rastgele uzun numaraları ele
  const knownPrefix =
    /^4\d{12}(\d{3})?(\d{3})?$/.test(digits) || // Visa
    /^(5[1-5]\d{14}|2(22[1-9]|2[3-9]\d|[3-6]\d{2}|7[01]\d|720)\d{12})$/.test(digits) || // Mastercard
    /^9792\d{12}$/.test(digits) || // TROY (Türkiye)
    /^3[47]\d{13}$/.test(digits) || // Amex
    /^6(?:011|5\d{2})\d{12}$/.test(digits); // Discover

  if (!knownPrefix) return false;

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * Resmi Türkiye 10 haneli Vergi Kimlik Numarası (VKN) algoritma doğrulaması.
 */
export function isValidTurkishVkn(rawValue) {
  const digits = String(rawValue || '').replace(/\D/g, '');
  if (!/^\d{10}$/.test(digits)) return false;

  const d = Array.from(digits, Number);
  let total = 0;
  for (let i = 0; i < 9; i += 1) {
    const tmp = (d[i] + (9 - i)) % 10;
    const pow = (tmp * Math.pow(2, 9 - i)) % 9;
    total += tmp !== 0 && pow === 0 ? 9 : pow;
  }
  const check = (10 - (total % 10)) % 10;
  return check === d[9];
}

/**
 * Hassas değeri UI listesinde güvenli biçimde maskeleyerek gösterir (Privacy-by-Design).
 */
export function maskPiiPreview(value, category) {
  const str = String(value || '').trim();
  if (!str) return '***';

  if (category === 'EMAIL') {
    const at = str.indexOf('@');
    if (at >= 1) {
      const local = str.slice(0, at);
      const domain = str.slice(at + 1);
      const visible = local.length > 1 ? local.slice(0, 2) : local.slice(0, 1);
      return `${visible}***@${domain}`;
    }

    // OCR '@' yanlış okuması (ör. "(D", "(O", "©", "&") içeren e-posta önizlemesi
    const ocrAtMatch = str.match(/(\([DOQ0aAoO]\)?|©|®|&)/);
    if (ocrAtMatch && ocrAtMatch.index > 0) {
      const domain = str.slice(ocrAtMatch.index + ocrAtMatch[0].length).trim();
      if (domain.includes('.')) {
        return `${str.slice(0, 2)}***@${domain}`;
      }
    }

    const lastDot = str.lastIndexOf('.');
    if (lastDot > 3) {
      return `${str.slice(0, 2)}***${str.slice(lastDot)}`;
    }
  }

  if (str.length <= 4) return '*'.repeat(str.length);
  if (str.length <= 8) return `${str.slice(0, 2)}${'*'.repeat(str.length - 3)}${str.slice(-1)}`;
  return `${str.slice(0, 3)}***${str.slice(-3)}`;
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

// Kurum, başlık, yer veya belge türü ifadelerini kişi adından ayıran genel Türkçe koruma filtresi
const NON_PERSON_TERM_REGEX =
  /(?:(?<![\p{L}])A\.\s*Ş\.?(?![\p{L}])|(?<![\p{L}])Ltd\.?(?![\p{L}])|(?<![\p{L}])Şti\.?(?![\p{L}])|(?<![\p{L}])Tic\.?(?![\p{L}])|(?<![\p{L}])San\.?(?![\p{L}])|Üniversite|Fakülte|Bölüm|Bakanlı[gğ]|Müdürlü[gğ]|Başkanlı[gğ]|Heyeti|Hastane|Sağlık|Merkezi|Banka|Bankacılık|Kurum|Kurumsal|Birim|Belediye|Mahkeme|Savcılı[gğ]|Şirket|Holding|Teknoloji|Danışmanlık|Endüstriyel|Lojistik|Taşımacılık|Ekipman|Yazılım|Finans|Destek|Katalog|Fatura|Sözleşme|Dilekçe|Özgeçmiş|Bilgi(?:ler)?i?|Raporu|Formu|Kartı|Özeti|Tarih|Sayfa|Toplam|Mahalle|Cadde|Bulvar|Sokak|Kampüs|Eğitim|Deneyim|Beceriler|Referans|Ekler|Konu|Merhaba|Saygılar|İyi\s+Çalışmalar|Aydınlatma|Onayı|Şartları|Hizmet|İşlemleri|Polikliniği|Müşteri|Hesap|Ödeme|Teslimat|Garanti|Standart|Kapsam|Vergi|Kimlik)/iu;

// Adres disi yeni alan baslangiclari (No:/Kat:/Daire:/Blok:/Posta Kodu: gibi adres alt-etiketlerini HARIC tutar)
const NON_ADDRESS_FIELD_LABEL_REGEX =
  /\s+(?:T\.?C\.?(?:\s*Kimlik)?|TCKN|Tel(?:efon)?|GSM|Faks|Fax|E[\s-]?posta|E[\s-]?mail|Mail|IBAN|VKN|Vergi(?:\s*Kimlik|\s*Dairesi|\s*No)?|Ekstre(?:\s*(?:Referans|No|Tarihi))?|Referans(?:\s*No)?|M[üu][şs]teri(?:\s*(?:No|Ad[ıi]))?|Belge(?:\s*(?:No|Tarihi))?|Fatura(?:\s*(?:No|Tarihi))?|Hesap(?:\s*(?:No|Sahibi))?|Dosya(?:\s*No)?|Poli[çc]e(?:\s*No)?|Abone(?:\s*No)?|Sicil(?:\s*No)?|S[öo]zle[şs]me(?:\s*(?:No|Tarihi))?|Do[gğ]um\s*Tarihi|Ad[ıi]\s*Soyad[ıi]|Tarih)\s*[:-][\s\S]*$/i;

const LINE_STARTS_WITH_NON_ADDRESS_LABEL_REGEX =
  /^(?:T\.?C\.?(?:\s*Kimlik)?|TCKN|Tel(?:efon)?|GSM|Faks|Fax|E[\s-]?posta|E[\s-]?mail|Mail|IBAN|VKN|Vergi(?:\s*Kimlik|\s*Dairesi|\s*No)?|Ekstre(?:\s*(?:Referans|No|Tarihi))?|Referans(?:\s*No)?|M[üu][şs]teri(?:\s*(?:No|Ad[ıi]))?|Belge(?:\s*(?:No|Tarihi))?|Fatura(?:\s*(?:No|Tarihi))?|Hesap(?:\s*(?:No|Sahibi))?|Dosya(?:\s*No)?|Poli[çc]e(?:\s*No)?|Abone(?:\s*No)?|Sicil(?:\s*No)?|S[öo]zle[şs]me(?:\s*(?:No|Tarihi))?|Do[gğ]um\s*Tarihi|Ad[ıi]\s*Soyad[ıi]|Ad\s*Soyad|Tarih|Konu|Sayg[ıi]lar[ıi]mla|İmza|Not|Açıklama)\s*[:-]?/i;

const ADDRESS_CONTINUATION_CUE_REGEX =
  /(?:\b(?:Kat|Daire|Blok|No|İç\s*Kap[ıi]|D[ıi][şs]\s*Kap[ıi]|Kap[ıi]\s*No|Posta\s*Kodu|PK|Apt\.?|Sitesi|Mah\.?|Mahallesi|Mahalle|Cad\.?|Caddesi|Cadde|Sok\.?|Sk\.?|Soka[gğ][ıi]|Sokak|Blv\.?|Bulvar[ıi]?)\b|\b[0-8]\d{4}\b|[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,18}\s*[/,]\s*[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,18})/u;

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

const TITLE_CASE_NAME_REGEX =
  /^[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2}$/;

function normalizeOcrDigits(str) {
  return String(str || '')
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1');
}

function deduplicateOverlappingCandidates(candidates) {
  // Öncelik: daha yüksek güven -> deterministik checksum -> daha uzun eşleşme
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
    if (!overlaps) {
      accepted.push(cand);
    }
  }

  return accepted.sort((a, b) => a.start - b.start);
}

// Bilinen e-posta üst seviye alan adları (OCR bozulmuş '@' onarımı için güvenli TLD sınırı)
const KNOWN_EMAIL_TLD_SRC =
  '(?:com\\.tr|org\\.tr|net\\.tr|edu\\.tr|gov\\.tr|bel\\.tr|pol\\.tr|mil\\.tr|k12\\.tr|av\\.tr|dr\\.tr|gen\\.tr|biz\\.tr|info\\.tr|co\\.uk|com|org|net|edu|gov|io|co|tr|info|biz|me|dev|app|ai|de|uk|fr|nl|eu)';

function isUrlOrWebAddress(str) {
  return /(?:^|[\s(<])(?:https?:\/\/|ftp:\/\/|www\.)/i.test(String(str || '').trim());
}

/**
 * Verilen düz metin üzerinde iki katmanlı (Deterministik Checksum + Bağlamsal Türkçe NER)
 * PII tespiti çalıştırır ve karakter konumlarıyla ([start, end)) döndürür.
 */
export function detectPiiInText(rawText, options = {}) {
  if (typeof rawText !== 'string' || !rawText.trim()) return [];
  const text = rawText;
  const includeContextual = options.includeContextual !== false;
  const includeAllDates = Boolean(options.includeAllDates);
  const candidates = [];

  // 1. E-POSTA ADRESİ (Tier 1 — Standart deterministik '@')
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g;
  let match;
  while ((match = emailRegex.exec(text)) !== null) {
    // Etiketli OCR alanında "ad. soyad@..." iki kutuya bölünebilir.
    // Sadece yerel bölümün noktayla ayrılmış parçalarını kapsa, önceki cümleyi alma.
    let start = match.index;
    if (includeContextual && /[ \t]/.test(text[start - 1] || '')) {
      const prefix = text.slice(Math.max(0, start - 128), start);
      const splitLocal = /(?:^|[ \t\n<])(?:E[ \t-]?(?:posta|mail)|Mail|Elektronik[ \t]+Posta)(?:[ \t]+Adresi)?[ \t]*[:;-][ \t]*<?((?:[\p{L}\d_%+-]{1,40}\.[ \t]*){1,4})$/iu.exec(prefix);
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

  // 2. IBAN (Türkiye 4'lü boşluklu/bitişik + OCR O/I->0/1 onarımlı + uluslararası ISO 13616 Mod-97)
  const ibanRegex =
    /\bTR(?:[\s-]?[0-9OoIl|]){24}\b|\b[A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]{4}){3,7}(?:[\s-]?[A-Z0-9]{1,4})?\b/gi;
  while ((match = ibanRegex.exec(text)) !== null) {
    const snippet = match[0];
    const upper = snippet.toUpperCase();
    const candidateIban = upper.startsWith('TR')
      ? `TR${normalizeOcrDigits(snippet.slice(2))}`
      : snippet;
    if (isValidIban(candidateIban)) {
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

  // 3. KREDİ / BANKA KARTI (Luhn Mod-10 + kart ağı öneki doğrulamalı)
  const cardRegex = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;
  while ((match = cardRegex.exec(text)) !== null) {
    const raw = match[0].trim();
    const trimLead = match[0].indexOf(raw);
    const digitCount = raw.replace(/\D/g, '').length;
    // OCR '+90' -> '4-90' / '490' bozulmuş 13 haneli TR telefon biçimini eski 13 haneli Visa ile karıştırma
    const looksLikeOcrTrPhone =
      /^4\s*-?\s*90[\s-][2-5]\d{2}[\s-]\d{3}[\s-]\d{2}[\s-]\d{2}$/.test(raw);
    if (!looksLikeOcrTrPhone && digitCount >= 13 && digitCount <= 19 && isValidCreditCard(raw)) {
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

  // 4. T.C. KİMLİK NUMARASI (11 hane, resmi mod 10/11 doğrulamalı; en fazla 2 OCR O/I karışıklığına dayanıklı)
  const tcknRegex = /(?<![\p{L}\d])[1-9Il](?:[ \t-]?[0-9OoIl]){10}(?![\p{L}\d])/gu;
  while ((match = tcknRegex.exec(text)) !== null) {
    const raw = match[0];
    const realDigitCount = (raw.match(/\d/g) || []).length;
    if (realDigitCount < 9) continue;
    const normalized = normalizeOcrDigits(raw);
    if (isValidTckn(normalized)) {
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

  // 5. TELEFON NUMARASI (Türkiye GSM/Sabit, uluslararası ve OCR bozulmuş +90 önekleri)
  const phoneRegex =
    /(?<!\d)(?:(?:\+\s*|00\s*|4\s*-\s*|\*\s*|±\s*|†\s*|‡\s*|(?<![A-Za-zÇĞİÖŞÜçğıöşü])[tT])90|\(\s*(?:\+|00|4-|\*|±)\s*90\s*\))[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)(?:4?90)[\s.-]\(?\s*[2-5]\d{2}\s*\)?[\s.-]\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)0[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)(?:\(\s*5\d{2}\s*\)|5\d{2}[\s.-])\d{3}[\s.-]\d{2}[\s.-]\d{2}(?!\d)/g;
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

  // 6. VERGİ KİMLİK NUMARASI (VKN bağlamı — parantezli biçimler dahil + 10 haneli VKN checksum)
  const vknContextRegex =
    /(?:(?:\(\s*)?V\.?\s*K\.?\s*N\.?(?:\s*\))?|Vergi\s*(?:Kimlik\s*)?(?:No(?:\.?|su)?|Numaras[ıi])(?:\s*\(\s*V\.?\s*K\.?\s*N\.?\s*\))?)\s*[:-]?\s*(\d{10})\b/gi;
  while ((match = vknContextRegex.exec(text)) !== null) {
    const num = match[1];
    const valueOffset = match[0].lastIndexOf(num);
    if (isValidTurkishVkn(num)) {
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

  // 7. DOĞUM TARİHİ (bağlam destekli; includeAllDates=true ise tüm geçerli tarihler)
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

  if (includeAllDates) {
    const anyDateRegex = /\b(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\d{2}\b/g;
    while ((match = anyDateRegex.exec(text)) !== null) {
      addCandidate(candidates, {
        category: 'BIRTH_DATE',
        value: match[0],
        start: match.index,
        end: match.index + match[0].length,
        confidence: 0.8,
        method: 'regex',
      });
    }
  }

  // --- KATMAN B: BAĞLAMSAL TÜRKÇE KİŞİ ADI, ADRES VE KADEMELİ OCR-DAYANIKLI E-POSTA TESPİTİ ---
  if (includeContextual) {
    // 7a-i. Tier 2 — Yüksek özgüllüklü OCR '@' glifleri (©, ®, (D, (O, (0, (Q, (&, yapışık &)
    // Tüm eşleşmeler özgün `text` üzerinde yapılır; start/end ofsetleri OCR boşluklarında dahi %100 korunur.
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

    // 7a-ii. Tier 3 — RFC 5322 açılı parantez '<...>' içindeki OCR bozulmuş e-postalar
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

    // 7b. Tier 4 — OCR-dayanıklı bağlamsal E-posta (etiket sonrası boşluk parçalanması ve '@' glif bozulmaları dahil)
    const contextualOcrEmailRegex = new RegExp(
      `(?:E[ \\t-]?posta(?:[ \\t]*Adresi)?|Elektronik[ \\t]*Posta|E[ \\t-]?mail(?:[ \\t]*Adresi)?|Mail(?:[ \\t]*Adresi)?)[ \\t]*[:;-][ \\t]*([A-Za-z0-9ÇĞİÖŞÜçğıöşü][A-Za-z0-9ÇĞİÖŞÜçğıöşü._%+\\s()&©®@\\[\\]-]{3,85}?[ \\t]?\\.${KNOWN_EMAIL_TLD_SRC})(?![A-Za-z0-9-])`,
      'gi'
    );
    while ((match = contextualOcrEmailRegex.exec(text)) !== null) {
      let val = match[1].trim();
      // Aynı satırda başka bir alan etiketi başlıyorsa veya satır atladıysa reddet
      if (!val || /\r|\n/.test(val) || isUrlOrWebAddress(val)) continue;
      // Etiket sonrası birden fazla normal kelime cümlesi yerine gerçek e-posta parçası (en fazla 3 boşluk) olsun
      const spaceCount = (val.match(/[ \t]+/g) || []).length;
      if (spaceCount > 4) continue;
      // Başta kalan açılı parantez/tırnak gibi ayraçları temizle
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

    // 7c. Tier 5 — Etiketsiz fakat yüksek yapısal kanıtlı küçük-harf noktalı yerel kısım + [GBQDO08] OCR '@' + küçük-harf alan adı
    // CamelCase kurum/alan adlarını ("BILGIsistemleri.com", "ABCGlobal.com", "OpenData.org", "TeknolojiGrubu.com.tr") kesin olarak reddeder.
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

    // 8. Etiketli Kişi Adı (satır sonuna veya sonraki alana kadar sadece değer kısmını yakala)
    const personLabelRegex =
      /(?:Ad[ıi]\s*Soyad[ıi]|Ad\s*Soyad|M[üu][şs]teri(?:\s*Ad[ıi])?|Hasta(?:\s*Ad[ıi]?(?:\s*Soyad[ıi])?)?|G[öo]nderen|Al[ıi]c[ıi]|Ba[şs]vuran|Dilek[çc]e\s*Sahibi|Hesap\s*Sahibi|Sigortal[ıi]|T[üu]ketici|Personel|[ÇC]al[ıi][şs]an|[ÖO][ğg]renci|Yetkili(?:\s*Ki[şs]i)?|[İI]lgili\s*Ki[şs]i|Kirac[ıi]|Kiraya\s*Veren|Bor[çc]lu|Alacakl[ıi]|Veli\s*Ad[ıi]|Anne\s*Ad[ıi]|Baba\s*Ad[ıi]|Name)\s*[:-]\s*([^\n\r|,;]{2,80})/gi;
    while ((match = personLabelRegex.exec(text)) !== null) {
      let val = match[1].trim();
      // Aynı satırda başka alan etiketi (ör. "Ekstre Referans:", "Müşteri No:"), e-posta açılı parantezi (<...>) veya kurum/ünvan parantezi başlıyorsa kes
      val = val
        .replace(/\s*<[^>]*>[\s\S]*$/, '')
        .replace(/\s*\([^)]*\)[\s\S]*$/, '')
        .replace(
          /\s+(?:T\.?C\.?|TCKN|Tel|Telefon|GSM|E-?posta|Mail|IBAN|Adres|Do[gğ]um|VKN|(?:Ödeme|Kayıt|Başvuru|İşlem|Teslim|Düzenleme|Son[ \t]+Ödeme)[ \t]+Tarih[iİ]|Tarih|Ekstre|Referans|M[üu][şs]teri\s*No|Belge\s*No|Hesap\s*No|Fatura\s*No|Dosya\s*No|Poli[çc]e\s*No|Abone\s*No|Sicil\s*No|S[öo]zle[şs]me\s*No)\b[\s\S]*$/i,
          ''
        )
        // Bilinmeyen alanın başına soyadı eklememek için ilk iki sözcüğü koru.
        .replace(
          /^(\S+[ \t]+\S+)(.*)$/u,
          (_, name, rest) => name + rest.replace(
            /[ \t]+[A-ZÇĞİÖŞÜ][\p{L}\d./-]{1,22}(?:[ \t]+[A-ZÇĞİÖŞÜ][\p{L}\d./-]{1,22}){0,2}[ \t]*:[\s\S]*$/u,
            ''
          )
        )
        .trim();

      if (
        val.length >= 2 &&
        /[\p{L}]{2}/u.test(val) &&
        !/^\d+$/.test(val) &&
        !isLikelyOrganizationOrNonPerson(val)
      ) {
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

    // 8b. Hitaplı kişi adı ("Sayın Ahmet Yılmaz", "Dr. Ayşe Kaya", "Av. Mehmet Demir")
    const honorificRegex =
      /(?<![\p{L}])(?:Say[ıi]n|Sn\.|Dr\.|Prof\.[ \t]*Dr\.|Av\.|Uzm\.[ \t]*Dr\.)[ \t]+([A-ZÇĞİÖŞÜ][a-zçğıöşü]+(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşüA-ZÇĞİÖŞÜ]+){1,2})(?![\p{L}])/gu;
    while ((match = honorificRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].indexOf(val);
      addCandidate(candidates, {
        category: 'PERSON',
        value: val,
        start: match.index + valueOffset,
        end: match.index + valueOffset + val.length,
        confidence: 0.84,
        method: 'context_ner',
      });
    }

    // 8c. Birinci tekil şahıs Türkçe beyan/dilekçe kalıbı ("Ben <Ad Soyad>, ...")
    const firstPersonDeclRegex =
      /(?<![\p{L}])Ben[ \t]+([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})(?=[\s,.;:])/gu;
    while ((match = firstPersonDeclRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].indexOf(val);
      addCandidate(candidates, {
        category: 'PERSON',
        value: val,
        start: match.index + valueOffset,
        end: match.index + valueOffset + val.length,
        confidence: 0.83,
        method: 'context_ner',
      });
    }

    // 8d. RFC 5322 e-posta görünen adı ("Ad Soyad <ornek@domain.com>" veya OCR bozuk '@' içeren '<...>')
    const emailDisplayNameRegex = new RegExp(
      `(?<![\\p{L}])([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \\t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})[ \\t]*<[^\\n\\r>]{4,90}\\.${KNOWN_EMAIL_TLD_SRC}>`,
      'gu'
    );
    while ((match = emailDisplayNameRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].indexOf(val);
      addCandidate(candidates, {
        category: 'PERSON',
        value: val,
        start: match.index + valueOffset,
        end: match.index + valueOffset + val.length,
        confidence: 0.85,
        method: 'context_ner',
      });
    }

    // 8e. Dilekçe / yazışma kapanış imzası ("Saygılarımla,", "arz ederim.", "rica ederim." sonrası bağımsız ad satırı)
    const signOffRegex =
      /(?:[Ss]ayg[ıi]lar[ıi]mla|[İIıi]yi[ \t]*[çcÇC]al[ıi][şs]malar|[Bb]ilgilerinize(?:[ \t]*sunar[ıi]m)?|[Aa]rz[ \t]*[Ee]derim|[Rr]ica[ \t]*[Ee]derim)[,.:]?[ \t]*(?:\r?\n[ \t]*(?:(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|[İI]mza\s*:?)[ \t]*)?){1,3}([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})(?=[ \t]*(?:\r?\n|$))/gu;
    while ((match = signOffRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].lastIndexOf(val);
      addCandidate(candidates, {
        category: 'PERSON',
        value: val,
        start: match.index + valueOffset,
        end: match.index + valueOffset + val.length,
        confidence: 0.82,
        method: 'context_ner',
      });
    }

    // 8f. Referans / iletişim satırı ("Ad Soyad (Ünvan/Şirket) — İletişim: ..."; satır atlamadan yakalar)
    const refContactLineRegex =
      /(?:^|\r?\n)[ \t]*([A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}(?:[ \t]+[A-ZÇĞİÖŞÜ][a-zçğıöşü]{1,20}){1,2})[ \t]*\([^)\n\r]{4,90}\)[^\n\r]{0,50}(?:[İI]leti[şs]im\s*:|Tel(?:efon)?\s*:|GSM\s*:|(?<!\d)(?:\+90|0)?[ \t]*5\d{2}[\s.-]\d{3}|@)/gu;
    while ((match = refContactLineRegex.exec(text)) !== null) {
      const val = match[1].trim();
      if (isLikelyOrganizationOrNonPerson(val)) continue;
      const valueOffset = match[0].indexOf(val);
      addCandidate(candidates, {
        category: 'PERSON',
        value: val,
        start: match.index + valueOffset,
        end: match.index + valueOffset + val.length,
        confidence: 0.82,
        method: 'context_ner',
      });
    }

    // 8g. Kişisel profil / özgeçmiş üst başlığı (belge başında kişisel iletişim sinyali olan tek başına Ad Soyad)
    const hasPersonalProfileCue =
      /(?:[ÖO]zge[çc]mi[şs]|\bCV\b|E[ğg]itim\s*Bilgileri|[İI][şs]\s*Deneyimi)/i.test(text) &&
      /(?:E-?posta|Telefon|Do[gğ]um\s*Tarihi)/i.test(text);
    if (hasPersonalProfileCue) {
      let lineCursor = 0;
      let checkedNonEmpty = 0;
      const lines = text.split('\n');
      for (const rawLine of lines) {
        const trimmed = rawLine.trim();
        if (trimmed) {
          checkedNonEmpty += 1;
          if (
            checkedNonEmpty <= 4 &&
            !trimmed.includes(':') &&
            TITLE_CASE_NAME_REGEX.test(trimmed) &&
            !isLikelyOrganizationOrNonPerson(trimmed)
          ) {
            const lead = rawLine.indexOf(trimmed);
            addCandidate(candidates, {
              category: 'PERSON',
              value: trimmed,
              start: lineCursor + lead,
              end: lineCursor + lead + trimmed.length,
              confidence: 0.81,
              method: 'context_ner',
            });
            break;
          }
          if (checkedNonEmpty >= 4) break;
        }
        lineCursor += rawLine.length + 1;
      }
    }

    // 9. Etiketli Açık Adres ("Adres: ...", "İkametgah: ...", "Tebligat Adresi: ...")
    // Adres alt-etiketlerini (No:, Kat:, Daire:, Blok:, Posta Kodu:) korur; adres dışı yeni alanlarda keser;
    // takip eden en fazla 2 devam satırını (yeni alan etiketiyle başlamıyorsa ve adres sinyali taşıyorsa) kapsar.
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

      // Tek sütunlu çok satırlı adres devamı (satır 1'de sağ sütun yoksa metin düzeyinde birleştir;
      // iki sütunlu formlarda geometrik sütun birleştirmesi detectPiiInOcrResult içinde bbox ile yapılır)
      if (!hadRightColumnOnLine1) {
        let scanPos = match.index + match[0].length;
        for (let contIdx = 0; contIdx < 2; contIdx += 1) {
          const nlMatch = text.slice(scanPos).match(/^\r?\n([^\n\r]+)/);
          if (!nlMatch) break;
          const nextRawLine = nlMatch[1];
          const nextTrimmed = nextRawLine.replace(NON_ADDRESS_FIELD_LABEL_REGEX, '').trim();
          // Sağ sütun etiketi taşıyan bir devam satırını düz metinde kesmek güvenli olmayabilir; yalnızca temiz tek sütun devamlarını ekle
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
        addCandidate(candidates, {
          category: 'ADDRESS',
          value: fullAddrVal,
          start: addrStart,
          end: addrStart + fullAddrVal.length,
          confidence: 0.85,
          method: 'context_ner',
        });
      }
    }

    // 9b. Unicode-güvenli etiketsiz Türkçe açık adres kalıbı
    // (JS '\b' Türkçe 'ı/ğ/ş/ç/ö/ü' harflerinde kırıldığı için (?<![\p{L}\p{N}]) sınırları kullanılır;
    // kurum/kampüs adlarıyla karışmaması için cadde/bulvar/mahalle + kapı/bina numarası ('No:') koşulu aranır.)
    const streetPatternRegex =
      /(?<![\p{L}\p{N}])(?:(?:Organize\s+Sanayi\s+B[öo]lgesi|(?:[A-ZÇĞİÖŞÜ][\p{L}\d.]{1,22}\s+){1,3}(?:Mah\.|Mahallesi|Mahalle|Cad\.|Caddesi|Cadde|Blv\.|Bulv\.|Bulvar[ıi]|Bulvar|Sok\.|Sk\.|Soka[gğ][ıi]|Sokak))(?:\s+(?:[\p{L}\d./-]+)){0,6}\s+No\s*[:.]?\s*\d+(?:[/-]\d+)?(?:\s*(?:Kat|Daire|D)\s*[:.]?\s*\d+)?(?:\s+[A-ZÇĞİÖŞÜ][\p{L}]{1,20}(?:\s*[,/]\s*[A-ZÇĞİÖŞÜ][\p{L}]{1,20})?)?)(?![\p{L}\p{N}])/gu;
    while ((match = streetPatternRegex.exec(text)) !== null) {
      let val = match[0].trim();
      let leadShift = 0;
      const cleanedLead = val.replace(
        /^(?:(?:Yeni|[İI]lgili|T[üu]m|Resmi|[\p{L}]{4,}(?:lar[ıi]n|lerin))\s+)+/iu,
        ''
      );
      if (cleanedLead.length >= 10 && cleanedLead !== val) {
        leadShift = val.length - cleanedLead.length;
        val = cleanedLead;
      }
      val = val
        .replace(/\s+(?:adresine|adresinde|adresindeki|gönderilmesini|bulunan|yer\s+alan)\b[\s\S]*$/i, '')
        .replace(/\s+(?:Tel|Telefon|GSM|E-?posta|Mail|TCKN|IBAN|VKN)\s*[:-][\s\S]*$/i, '')
        .trim();
      if (val.length >= 10) {
        addCandidate(candidates, {
          category: 'ADDRESS',
          value: val,
          start: match.index + leadShift,
          end: match.index + leadShift + val.length,
          confidence: 0.83,
          method: 'context_ner',
        });
      }
    }
  }

  return deduplicateOverlappingCandidates(candidates);
}

/**
 * Bir sayfanın OCR satır/kelime listesinden karakter ofset indeksi üretir.
 * Satırlar '\n', aynı satırdaki kelimeler ' ' ile birleştirilir.
 */
function buildPageTokenIndex(page) {
  const tokenIndex = [];
  const textParts = [];
  let cursor = 0;

  const hasLines =
    Array.isArray(page?.lines) &&
    page.lines.some((line) => Array.isArray(line?.words) && line.words.length > 0);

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
        tokenIndex.push({
          word,
          text: wText,
          start,
          end,
          lineIdx,
        });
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
      tokenIndex.push({
        word,
        text: wText,
        start,
        end,
        lineIdx: 0,
      });
      cursor = end;
    });
  }

  return {
    joinedText: textParts.join(''),
    tokenIndex,
  };
}

function sliceSubWordBbox(token, matchStart, matchEnd) {
  const { bbox } = token.word;
  if (!bbox) return null;

  const overlapStart = Math.max(token.start, matchStart);
  const overlapEnd = Math.min(token.end, matchEnd);
  if (overlapEnd <= overlapStart) return null;

  if (overlapStart === token.start && overlapEnd === token.end) {
    const x0 = Math.round(bbox.x0);
    return {
      x0,
      y0: Math.round(bbox.y0),
      x1: Math.max(x0 + 1, Math.round(bbox.x1)),
      y1: Math.round(bbox.y1),
    };
  }

  const tokenText = token.text || '';
  const tokenLen = Math.max(1, token.end - token.start);
  const relStart = overlapStart - token.start;
  const relEnd = overlapEnd - token.start;

  let leftRatio = relStart / tokenLen;
  let rightRatio = relEnd / tokenLen;
  if (tokenText.length === tokenLen) {
    const prefixWeights = computeCumulativeCharWeights(tokenText);
    const totalWeight = prefixWeights[tokenLen];
    if (totalWeight > 0) {
      leftRatio = prefixWeights[relStart] / totalWeight;
      rightRatio = prefixWeights[relEnd] / totalWeight;
    }
  }

  const fullW = Math.max(1, bbox.x1 - bbox.x0);
  const x0 = Math.floor(bbox.x0 + leftRatio * fullW);
  const x1 = Math.max(x0 + 1, Math.ceil(bbox.x0 + rightRatio * fullW));

  return {
    x0,
    y0: Math.round(bbox.y0),
    x1,
    y1: Math.round(bbox.y1),
  };
}

/**
 * Bir PII karakter aralığını ([start, end)) örtüşen OCR kelimelerine eşler.
 * - Aynı satırdaki bitişik kelime kutularını tek dikdörtgende birleştirir.
 * - Çok satırlı eşleşmelerde satır başına ayrı dikdörtgen döndürür (aşırı karartmayı önler).
 * - Tek token içinde alt-string eşleşmesinde ("TCKN:12345678901") orantılı kırpma yapar.
 */
export function mapSpanToWordBoxes(tokenIndex, matchStart, matchEnd) {
  const byLine = new Map();

  for (const token of tokenIndex) {
    if (token.end <= matchStart) continue;
    if (token.start >= matchEnd) break;

    const sliced = sliceSubWordBbox(token, matchStart, matchEnd);
    if (!sliced) continue;

    const existing = byLine.get(token.lineIdx);
    if (!existing) {
      byLine.set(token.lineIdx, { ...sliced });
    } else {
      existing.x0 = Math.min(existing.x0, sliced.x0);
      existing.y0 = Math.min(existing.y0, sliced.y0);
      existing.x1 = Math.max(existing.x1, sliced.x1);
      existing.y1 = Math.max(existing.y1, sliced.y1);
    }
  }

  return Array.from(byLine.values());
}

/**
 * Iki sutunlu formlarda adres degerinin alt satirlara tasan devamlarini metinsel sinyal
 * + OCR kelime bbox geometrisi (ayni sutun x-hizasi, normal dikey satir araligi,
 * yatay sutun boslugunda durma) ile birlestirerek sag sutunu karartmadan tam kapsar.
 */
function extendAddressWithBboxGeometry(match, boxes, tokenIndex, existingSpans) {
  if (!boxes || boxes.length === 0 || !tokenIndex || tokenIndex.length === 0) {
    return { value: match.value, boxes };
  }

  // Satir indeksine gore token'lari grupla
  const lineTokensMap = new Map();
  for (const t of tokenIndex) {
    if (!lineTokensMap.has(t.lineIdx)) lineTokensMap.set(t.lineIdx, []);
    lineTokensMap.get(t.lineIdx).push(t);
  }

  // Eslesmenin kapsadigi en son satir indeksini bul
  let lastLineIdx = -1;
  for (const t of tokenIndex) {
    if (t.end > match.start && t.start < match.end) {
      if (t.lineIdx > lastLineIdx) lastLineIdx = t.lineIdx;
    }
  }
  if (lastLineIdx < 0) return { value: match.value, boxes };

  const outBoxes = boxes.map((b) => ({ ...b }));
  const textParts = [match.value];

  // Referans adres sutunu sol siniri ve ortalama satir yuksekligi
  const firstBox = outBoxes[0];
  let prevBox = outBoxes[outBoxes.length - 1];
  const lineH = Math.max(8, prevBox.y1 - prevBox.y0);
  const colMinX = Math.max(0, firstBox.x0 - lineH * 4.5);
  const colMaxXStart = firstBox.x0 + lineH * 6.0;

  for (let step = 1; step <= 2; step += 1) {
    const nextLineIdx = lastLineIdx + step;
    const nextTokens = lineTokensMap.get(nextLineIdx);
    if (!nextTokens || nextTokens.length === 0) break;

    // Ayni sutundaki baslangic token'ini bul
    const colTokens = [];
    for (const tk of nextTokens) {
      const bb = tk.word?.bbox;
      if (!bb) continue;
      // Zaten baska bir PII eslesmesiyle ortusuyorsa bu satiri alma
      const overlapsOther = existingSpans.some(
        (sp) => sp !== match && tk.start < sp.end && tk.end > sp.start
      );
      if (overlapsOther) break;

      if (colTokens.length === 0) {
        if (bb.x0 < colMinX || bb.x0 > colMaxXStart) continue;
        // Dikey mesafe kontrolu: normal satir araligi (<= 2.2 * lineH)
        const vGap = bb.y0 - prevBox.y1;
        if (vGap < -lineH * 0.5 || vGap > lineH * 2.2) break;
        colTokens.push(tk);
      } else {
        const prevTkBox = colTokens[colTokens.length - 1].word.bbox;
        const hGap = bb.x0 - prevTkBox.x1;
        // Buyuk yatay sutun boslugu varsa sag sutuna gecmeden dur
        if (hGap > lineH * 2.6) break;
        colTokens.push(tk);
      }
    }

    if (colTokens.length === 0) break;

    const rawColText = colTokens.map((tk) => tk.text).join(' ').trim();
    const cleanedColText = rawColText.replace(NON_ADDRESS_FIELD_LABEL_REGEX, '').trim();
    if (!cleanedColText || !isAddressContinuationText(cleanedColText)) break;

    // Eger sag tarafta adres-disi alan etiketi kesildiyse yalnizca kalan token'larin kutularini al
    let keptTokens = colTokens;
    if (cleanedColText.length < rawColText.length) {
      let accLen = 0;
      keptTokens = [];
      for (const tk of colTokens) {
        const nextLen = accLen === 0 ? tk.text.length : accLen + 1 + tk.text.length;
        if (nextLen <= cleanedColText.length) {
          keptTokens.push(tk);
          accLen = nextLen;
        } else {
          break;
        }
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

  return {
    value: textParts.join('\n'),
    boxes: outBoxes,
  };
}

/**
 * OCR sonucundaki tüm sayfaları (ocrEngine recognizeImageOcr / recognizePdfOcr çıktısı)
 * tarayarak koordinatlı (bbox) PII bulgularını üretir.
 */
export function detectPiiInOcrResult(ocrResult, options = {}) {
  const pages = Array.isArray(ocrResult?.pages) ? ocrResult.pages : [];
  const includeContextual = options.includeContextual !== false;
  const findings = [];
  const categoryCounts = {};
  let seq = 0;

  const pageContexts = [];

  for (const page of pages) {
    const pageNumber = Number(page?.pageNumber) || 1;
    const { joinedText, tokenIndex } = buildPageTokenIndex(page);
    if (!joinedText) continue;

    const matches = detectPiiInText(joinedText, options);
    const coveredSpans = matches.map((m) => ({ start: m.start, end: m.end }));
    pageContexts.push({ pageNumber, joinedText, tokenIndex, coveredSpans });

    for (const m of matches) {
      let boxes = mapSpanToWordBoxes(tokenIndex, m.start, m.end);
      if (boxes.length === 0) continue;
      let finalValue = m.value;

      if (includeContextual && m.category === 'ADDRESS') {
        const extended = extendAddressWithBboxGeometry(m, boxes, tokenIndex, matches);
        finalValue = extended.value;
        boxes = extended.boxes;
      }

      seq += 1;
      const catSpec = PII_CATEGORIES[m.category] || {
        id: m.category,
        label: m.category,
        shortLabel: m.category,
        risk: 'R2',
        defaultEnabled: true,
      };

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

  // Belge-geneli dogrulanmis PERSON yayilimi: ayni belgede baglamsal olarak dogrulanmis
  // cok kelimeli kisi adlarinin etiketsiz 2./3. gecislerini de tum sayfalarda yakala.
  if (includeContextual && pageContexts.length > 0) {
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
          const alreadyCovered = ctx.coveredSpans.some((sp) => start < sp.end && end > sp.start);
          if (alreadyCovered) continue;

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

  return {
    findings,
    totalFindings: findings.length,
    categoryCounts,
  };
}
