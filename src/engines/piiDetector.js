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
import {
  NER_MODEL_ID,
  NER_MODEL_SHA256,
  detectTurkishNerPersonsInPage,
} from './turkishNerEngine.js';

export const DEFAULT_NER_AUTO_SELECT_THRESHOLD = 0.90;
export const DEFAULT_NER_REVIEW_THRESHOLD = 0.50;

const NON_PERSON_NER_SUFFIX_REGEX =
  /(?:mah\.?|mahallesi|cad\.?|caddesi|sok\.?|sk\.?|soka[gğ][ıi]|blv\.?|bulvar[ıi]?|belediye(?:si)?|bakanl[ıi][gğ][ıi]|m[üu]d[üu]rl[üu][gğ][üu]|ba[şs]kanl[ıi][gğ][ıi]|valili[gğ]i|kaymakaml[ıi][gğ][ıi]|hastane(?:si)?|[üu]niversite(?:si)?|fak[üu]lte(?:si)?|kamp[üu]s[üu]?|a\.?\s*[şs]\.?|ltd\.?\s*[şs]ti\.?|holding|anonim\s+[şs]irket(?:i)?)$/iu;

const NON_PERSON_NER_STOP_WORDS_FOLDED = new Set([
  'sayın', 'bay', 'bayan', 'dr', 'prof', 'doç', 'uzm', 'av', 'müh', 'sn',
  'adı', 'soyadı', 'ad', 'soyad', 'müşteri', 'hasta', 'personel', 'yetkili',
  'ilgili', 'alıcı', 'gönderen', 'başvuran', 'sigortalı', 'kiracı', 'taraf',
  'belirtilmedi', 'yok', 'boş', 'tarih', 'adres', 'telefon', 'iban', 'tckn', 'vkn',
  'e-posta', 'eposta', 'imza', 'not', 'toplam', 'sayfa', 'form', 'tablo', 'liste',
]);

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

// Kurum, başlık, yer veya belge türü ifadelerini kişi adından ayıran genel Türkçe koruma filtresi (Türkçe küçük harf katlama üzerinde çalışır)
const NON_PERSON_TERM_FOLDED_REGEX =
  /(?:(?<![\p{L}])a\.\s*ş\.?(?![\p{L}])|(?<![\p{L}])ltd\.?(?![\p{L}])|(?<![\p{L}])şti\.?(?![\p{L}])|(?<![\p{L}])tic\.?(?![\p{L}])|(?<![\p{L}])san\.?(?![\p{L}])|üniversite|fakülte|bölüm|bakanlı[gğ]|müdürlü[gğ]|başkanlı[gğ]|heyeti|hastane|sağlık|merkezi|banka|bankacılık|kurum|kurumsal|birim|belediye|mahkeme|savcılı[gğ]|şirket|holding|teknoloji|danışmanlık|endüstriyel|lojistik|taşımacılık|ekipman|yazılım|finans|destek|katalog|fatura|sözleşme|dilekçe|özgeçmiş|bilgi(?:ler)?i?|raporu|formu|kartı|özeti|tarih|sayfa|toplam|mahalle|cadde|bulvar|sokak|kampüs|eğitim|deneyim|beceriler|referans|ekler|konu|merhaba|saygılar|iyi\s+çalışmalar|aydınlatma|onayı|şartları|hizmet|işlemleri|polikliniği|müşteri|hesap|ödeme|teslimat|garanti|standart|kapsam|vergi|kimlik|liste(?:si)?|tablo(?:su)?|çizelge(?:si)?|duyuru|başlık|katılımcı|bireysel|idari|ilçe|bölge)/u;

// Adres disi yeni alan baslangiclari (No:/Kat:/Daire:/Blok:/Posta Kodu: gibi adres alt-etiketlerini HARIC tutar)
const NON_ADDRESS_FIELD_LABEL_REGEX =
  /\s+(?:T\.?C\.?(?:\s*Kimlik)?|TCKN|Tel(?:efon)?|GSM|Faks|Fax|E[\s-]?posta|E[\s-]?mail|Mail|IBAN|VKN|Vergi(?:\s*Kimlik|\s*Dairesi|\s*No)?|Ekstre(?:\s*(?:Referans|No|Tarihi))?|Referans(?:\s*No)?|M[üu][şs]teri(?:\s*(?:No|Ad[ıi]))?|Belge(?:\s*(?:No|Tarihi))?|Fatura(?:\s*(?:No|Tarihi))?|Hesap(?:\s*(?:No|Sahibi))?|Dosya(?:\s*No)?|Poli[çc]e(?:\s*No)?|Abone(?:\s*No)?|Sicil(?:\s*No)?|S[öo]zle[şs]me(?:\s*(?:No|Tarihi))?|Protokol(?:\s*(?:No|Kodu))?|Barkod(?:\s*(?:No|Kodu))?|Laboratuvar(?:\s*(?:No|Barkod))?|Ar[şs]iv(?:\s*(?:No|Kodu))?|Sipari[şs](?:\s*(?:No|Kodu|Tarihi))?|Form(?:\s*(?:No|Kodu|Tarihi))?|Seri(?:\s*(?:No|Kodu))?|Kay[ıi]t(?:\s*(?:No|Kodu|Tarihi))?|Sistem(?:\s*(?:Bilgisi|No|Kodu))?|Do[gğ]um\s*Tarihi|Ad[ıi]\s*Soyad[ıi]|Tarih)\s*[:-][\s\S]*$/i;

const LINE_STARTS_WITH_NON_ADDRESS_LABEL_REGEX =
  /^(?:T\.?C\.?(?:\s*Kimlik)?|TCKN|Tel(?:efon)?|GSM|Faks|Fax|E[\s-]?posta|E[\s-]?mail|Mail|IBAN|VKN|Vergi(?:\s*Kimlik|\s*Dairesi|\s*No)?|Ekstre(?:\s*(?:Referans|No|Tarihi))?|Referans(?:\s*No)?|M[üu][şs]teri(?:\s*(?:No|Ad[ıi]))?|Belge(?:\s*(?:No|Tarihi))?|Fatura(?:\s*(?:No|Tarihi))?|Hesap(?:\s*(?:No|Sahibi))?|Dosya(?:\s*No)?|Poli[çc]e(?:\s*No)?|Abone(?:\s*No)?|Sicil(?:\s*No)?|S[öo]zle[şs]me(?:\s*(?:No|Tarihi))?|Protokol(?:\s*(?:No|Kodu))?|Barkod(?:\s*(?:No|Kodu))?|Laboratuvar(?:\s*(?:No|Barkod))?|Ar[şs]iv(?:\s*(?:No|Kodu))?|Sipari[şs](?:\s*(?:No|Kodu|Tarihi))?|Form(?:\s*(?:No|Kodu|Tarihi))?|Seri(?:\s*(?:No|Kodu))?|Kay[ıi]t(?:\s*(?:No|Kodu|Tarihi))?|Sistem(?:\s*(?:Bilgisi|No|Kodu))?|Do[gğ]um\s*Tarihi|Ad[ıi]\s*Soyad[ıi]|Ad\s*Soyad|Tarih|Konu|Sayg[ıi]lar[ıi]mla|İmza|Not|Açıklama)\s*[:-]?/i;

const ADDRESS_CONTINUATION_CUE_REGEX =
  /(?:\b(?:Kat|Daire|Blok|No|İç\s*Kap[ıi]|D[ıi][şs]\s*Kap[ıi]|Kap[ıi]\s*No|Posta\s*Kodu|PK|Apt\.?|Sitesi|Mah\.?|Mahallesi|Mahalle|Cad\.?|Caddesi|Cadde|Sok\.?|Sk\.?|Soka[gğ][ıi]|Sokak|Blv\.?|Bulvar[ıi]?)\b|\b[0-8]\d{4}\b|[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,18}\s*[/,]\s*[A-ZÇĞİÖŞÜ][a-zçğıöşü]{2,18})/u;

function isAddressContinuationText(rawLine) {
  const trimmed = String(rawLine || '').trim();
  if (trimmed.length < 4 || trimmed.length > 120) return false;
  if (LINE_STARTS_WITH_NON_ADDRESS_LABEL_REGEX.test(trimmed)) return false;
  if (/@|TR\s*\d{2}/i.test(trimmed)) return false;
  return ADDRESS_CONTINUATION_CUE_REGEX.test(trimmed);
}

const PLACEHOLDER_EXACT_REGEX =
  /^(?:belirtilmedi|yok|boş|bos|girilmedi|mevcut\s*de[gğ]il|bulunmamaktad[ıi]r|n\/?a|none|null|-+|gg[./-]aa[./-]y{2,4}|dd[./-]mm[./-]y{2,4}|tr[\s_-]+)$/iu;

/**
 * Boş form doldurma çizgilerini (".....", "____"), yer tutucuları ("Belirtilmedi",
 * "GG.AA.YYYY", "TR__ ____") ve yetersiz alfasayısal içerikli değerleri reddeder.
 */
function isPlaceholderOrEmptyValue(val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_EXACT_REGEX.test(trimmed)) return true;
  const alnumCount = (trimmed.match(/[\p{L}\p{N}]/gu) || []).length;
  if (alnumCount < 3) return true;
  const fillerCount = (trimmed.match(/[._\-•·…]/g) || []).length;
  if (fillerCount / trimmed.length >= 0.5) return true;
  return false;
}

const WRAPPER_PUNCT_REGEX = /^[()[\]<>,;:.]+$/;

function foldTurkishWithOffsets(text) {
  const src = String(text || '');
  const out = [];
  const origStarts = [];
  const origEnds = [];

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    // Birleşik noktalı küçük i (i + U+0307) -> tekil 'i'
    if (ch === 'i' && src[i + 1] === '\u0307') {
      out.push('i');
      origStarts.push(i);
      origEnds.push(i + 2);
      i += 1;
      continue;
    }
    let mapped;
    if (ch === 'İ') mapped = 'i';
    else if (ch === 'I') mapped = 'ı';
    else mapped = ch.toLocaleLowerCase('tr-TR');

    // Nadiren 1->N genişleyen karakterlerde güvenli ofset eşlemesi
    for (let k = 0; k < mapped.length; k += 1) {
      out.push(mapped[k]);
      origStarts.push(i);
      origEnds.push(i + 1);
    }
  }

  return {
    folded: out.join(''),
    origStarts,
    origEnds,
  };
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isLikelyOrganizationOrNonPerson(val) {
  if (!val || typeof val !== 'string') return true;
  const trimmed = val.trim();
  if (trimmed.length < 4 || trimmed.length > 55) return true;
  if (/\d/.test(trimmed)) return true;
  const folded = foldTurkishWithOffsets(trimmed).folded;
  if (NON_PERSON_TERM_FOLDED_REGEX.test(folded)) return true;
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
  const enableM1 = options.enableM1AddressAndEmptyGuard !== false;
  const enableM3 = options.enableM3SpatialLayout !== false;
  const enableM4 = options.enableM4OcrResilience !== false;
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
  const phoneRegex = enableM4
    ? /(?<!\d)(?:(?:\+\s*|00\s*|4\s*-\s*|\*\s*|±\s*|†\s*|‡\s*|(?<![A-Za-zÇĞİÖŞÜçğıöşü])[tT])90|\(\s*(?:\+|00|4-|\*|±)\s*90\s*\))[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?(?:\d{3}[\s.-]?\d{2}[\s.-]?\d{2}|\d{5}[\s.-]\d{2})(?!\d)|(?<!\d)(?:4?90)[\s.-]\(?\s*[2-5]\d{2}\s*\)?[\s.-]?(?:\d{3}[\s.-]?\d{2}[\s.-]?\d{2}|\d{5}[\s.-]\d{2})(?!\d)|(?<![\p{L}\d])[0O][\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?(?:\d{3}[\s.-]?\d{2}[\s.-]?\d{2}|\d{5}[\s.-]\d{2})(?!\d)|(?<!\d)(?:\(\s*5\d{2}\s*\)[\s.-]?|5\d{2}[\s.-])(?:\d{3}[\s.-]?\d{2}[\s.-]?\d{2}|\d{5}[\s.-]\d{2})(?!\d)/gu
    : /(?<!\d)(?:(?:\+\s*|00\s*|4\s*-\s*|\*\s*|±\s*|†\s*|‡\s*|(?<![A-Za-zÇĞİÖŞÜçğıöşü])[tT])90|\(\s*(?:\+|00|4-|\*|±)\s*90\s*\))[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)(?:4?90)[\s.-]\(?\s*[2-5]\d{2}\s*\)?[\s.-]\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)0[\s.-]?\(?\s*[2-5]\d{2}\s*\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)|(?<!\d)(?:\(\s*5\d{2}\s*\)|5\d{2}[\s.-])\d{3}[\s.-]\d{2}[\s.-]\d{2}(?!\d)/g;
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

  // 6. VERGİ KİMLİK NUMARASI (VKN bağlamı — parantezli biçimler ve OCR VEN/VKN dahil + 10 haneli VKN checksum)
  const vknContextRegex = enableM4
    ? /(?:(?:\(\s*)?V\.?\s*[KRNE]\.?\s*N\.?(?:\s*\))?|Vergi\s*(?:Kimlik\s*)?(?:No(?:\.?|su)?|Numaras[ıi])(?:\s*\(\s*V\.?\s*[KRNE]\.?\s*N\.?\s*\))?)\s*[:-]?\s*(\d{10})\b/gi
    : /(?:(?:\(\s*)?V\.?\s*K\.?\s*N\.?(?:\s*\))?|Vergi\s*(?:Kimlik\s*)?(?:No(?:\.?|su)?|Numaras[ıi])(?:\s*\(\s*V\.?\s*K\.?\s*N\.?\s*\))?)\s*[:-]?\s*(\d{10})\b/gi;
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

  if (enableM3) {
    const postBirthDateRegex =
      /(?<![\p{L}\d])((?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\d{2})[ \t]+do[gğ]um(?:lu|[ \t]+tarih(?:li|i|inde))(?![\p{L}\d])/giu;
    while ((match = postBirthDateRegex.exec(text)) !== null) {
      const dateStr = match[1];
      addCandidate(candidates, {
        category: 'BIRTH_DATE',
        value: dateStr,
        start: match.index,
        end: match.index + dateStr.length,
        confidence: 0.92,
        method: 'context_ner',
      });
    }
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
    // 7a-i. Tier 2 — Yüksek özgüllüklü OCR '@' glifleri (©, ®, €), (D, (O, (0, (Q, (Ö, (Ü, (İ, (2, (&, yapışık &)
    // Tüm eşleşmeler özgün `text` üzerinde yapılır; start/end ofsetleri OCR boşluklarında dahi %100 korunur.
    const ocrGlyphEmailRegex = enableM4
      ? new RegExp(
          `(?<![A-Za-z0-9._%+-])([A-Za-z0-9ÇĞİÖŞÜçğıöşü][A-Za-z0-9ÇĞİÖŞÜçğıöşü_%+-]*(?:\\.[ \\t]?[A-Za-z0-9ÇĞİÖŞÜçğıöşü_%+-]+)*)(?:[ \\t]*(?:©|®|€\\)|\\([DOQ0aAoO&ÖÜİ2]\\)?|[a@8]\\))[ \\t]*|&)[A-Za-z0-9-]+(?:[ \\t]?\\.[ \\t]?[A-Za-z0-9-]+)*[ \\t]?\\.${KNOWN_EMAIL_TLD_SRC}(?![A-Za-z0-9-])`,
          'gi'
        )
      : new RegExp(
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

    // 7a-ib. M4 — Küçük harfli yerel parça (boşluk/nokta ayrılmış olabilir) + yüksek özgüllüklü OCR '@' ('(', '(Ö', '(İ', '(2', '€)') + küçük harf alan adı
    if (enableM4) {
      const m4LowerOcrEmailRegex = new RegExp(
        `(?<![A-Za-z0-9._%+-])([a-zçğıöşü][a-z0-9çğıöşü_%+-]{1,22}(?:(?:\\.[ \\t]?|[ \\t])[a-z0-9çğıöşü_%+-]{2,24})?)[ \\t]*(?:€\\)|\\([DOQ0aAoO&ÖÜİ2]\\)?|\\()[ \\t]*([a-z][a-z0-9-]{2,32}(?:[ \\t]?\\.[ \\t]?[a-z0-9-]{2,20})*[ \\t]?(?:\\.${KNOWN_EMAIL_TLD_SRC}|(?:comtr|orgtr|nettr)))(?![A-Za-z0-9-])`,
        'g'
      );
      while ((match = m4LowerOcrEmailRegex.exec(text)) !== null) {
        const val = match[0].trim();
        if (!val || isUrlOrWebAddress(val)) continue;
        const trimLead = match[0].indexOf(val);
        addCandidate(candidates, {
          category: 'EMAIL',
          value: val,
          start: match.index + trimLead,
          end: match.index + trimLead + val.length,
          confidence: 0.92,
          method: 'ocr_email',
        });
      }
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
    const contextualOcrEmailRegex = enableM4
      ? new RegExp(
          `(?:E[ \\t-]?posta(?:[ \\t]*Adresi)?|Elektronik[ \\t]*Posta|E[ \\t-]?mail(?:[ \\t]*Adresi)?|Mail(?:[ \\t]*Adresi)?)[ \\t]*[:;-][ \\t]*([A-Za-z0-9ÇĞİÖŞÜçğıöşü][A-Za-z0-9ÇĞİÖŞÜçğıöşü._%+\\s()&©®€@\\[\\]-]{3,85}?(?:[ \\t]?\\.(?:${KNOWN_EMAIL_TLD_SRC}|comtr|orgtr|nettr)|[ \\t]+(?:com|org|net|tr|edu|gov)(?![A-Za-z0-9-])))(?![A-Za-z0-9-])`,
          'gi'
        )
      : new RegExp(
          `(?:E[ \\t-]?posta(?:[ \\t]*Adresi)?|Elektronik[ \\t]*Posta|E[ \\t-]?mail(?:[ \\t]*Adresi)?|Mail(?:[ \\t]*Adresi)?)[ \\t]*[:;-][ \\t]*([A-Za-z0-9ÇĞİÖŞÜçğıöşü][A-Za-z0-9ÇĞİÖŞÜçğıöşü._%+\\s()&©®@\\[\\]-]{3,85}?[ \\t]?\\.${KNOWN_EMAIL_TLD_SRC})(?![A-Za-z0-9-])`,
          'gi'
        );
    while ((match = contextualOcrEmailRegex.exec(text)) !== null) {
      let val = match[1].trim();
      // Aynı satırda başka bir alan etiketi başlıyorsa veya satır atladıysa reddet
      if (!val || /\r|\n/.test(val) || isUrlOrWebAddress(val)) continue;
      // Etiket sonrası birden fazla normal kelime cümlesi yerine gerçek e-posta parçası (en fazla 4 boşluk) olsun
      const spaceCount = (val.match(/[ \t]+/g) || []).length;
      if (spaceCount > 4) continue;
      // Başta kalan açılı parantez/tırnak gibi ayraçları temizle
      val = val.replace(/^[<("']+/, '').replace(/[>)"',;]+$/, '').trim();
      if (!val || isUrlOrWebAddress(val) || (enableM1 && isPlaceholderOrEmptyValue(val))) continue;
      // M4: "E-posta: Bilgi için portal.org" gibi normal Türkçe cümleleri e-posta sanma
      if (enableM4) {
        const hasGlyphOrAt = /[@©®&€(]/.test(val);
        const hasLowerMultiTokenDomain =
          /^[a-zçğıöşü][a-z0-9çğıöşü._-]*[ \t]+[a-z0-9çğıöşü._-]+[ \t]+[a-z0-9-]+(?:[ \t.]+(?:com|org|net|tr|edu|gov|comtr|orgtr|nettr))$/i.test(val) &&
          !/[A-ZÇĞİÖŞÜ]/.test(val);
        if (!hasGlyphOrAt && !hasLowerMultiTokenDomain && !/[._]/.test(val.split(/[ \t]+/)[0] || '')) {
          continue;
        }
      }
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

    // 7c. Tier 5 — Etiketsiz fakat yüksek yapısal kanıtlı küçük-harf noktalı yerel kısım + OCR '@' + küçük-harf alan adı
    // CamelCase kurum/alan adlarını ("BILGIsistemleri.com", "ABCGlobal.com", "OpenData.org", "TeknolojiGrubu.com.tr") kesin olarak reddeder.
    const strictUnlabeledOcrEmailRegex = enableM4
      ? new RegExp(
          `(?<![A-Za-z0-9._%+-])([a-zçğıöşü][a-z0-9çğıöşü_-]{1,22}(?:\\.[ \\t]?|_)[a-z0-9çğıöşü._-]{2,26})[ \\t]?[GBQDO08ÖÜ][ \\t]?([a-z][a-z0-9-]{2,32}(?:\\.[a-z0-9-]{2,20})*\\.${KNOWN_EMAIL_TLD_SRC})(?![A-Za-z0-9-])`,
          'g'
        )
      : new RegExp(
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
    const personLabelRegex = enableM1
      ? /(?:Ad[ıi]\s*Soyad[ıi]|Ad\s*Soyad|M[üu][şs]teri(?:\s*Ad[ıi])?|Hasta(?:\s*Ad[ıi]?(?:\s*Soyad[ıi])?)?|G[öo]nderen|Al[ıi]c[ıi]|Ba[şs]vuran|Dilek[çc]e\s*Sahibi|Hesap\s*Sahibi|Sigortal[ıi]|T[üu]ketici|Personel|[ÇC]al[ıi][şs]an|[ÖO][ğg]renci|Yetkili(?:\s*Ki[şs]i)?|[İI]lgili\s*Ki[şs]i|Kirac[ıi]|Kiraya\s*Veren|Bor[çc]lu|Alacakl[ıi]|Veli\s*Ad[ıi]|Anne\s*Ad[ıi]|Baba\s*Ad[ıi]|Name)[ \t]*[:-][ \t]*([^\n\r|,;]{2,80})/gi
      : /(?:Ad[ıi]\s*Soyad[ıi]|Ad\s*Soyad|M[üu][şs]teri(?:\s*Ad[ıi])?|Hasta(?:\s*Ad[ıi]?(?:\s*Soyad[ıi])?)?|G[öo]nderen|Al[ıi]c[ıi]|Ba[şs]vuran|Dilek[çc]e\s*Sahibi|Hesap\s*Sahibi|Sigortal[ıi]|T[üu]ketici|Personel|[ÇC]al[ıi][şs]an|[ÖO][ğg]renci|Yetkili(?:\s*Ki[şs]i)?|[İI]lgili\s*Ki[şs]i|Kirac[ıi]|Kiraya\s*Veren|Bor[çc]lu|Alacakl[ıi]|Veli\s*Ad[ıi]|Anne\s*Ad[ıi]|Baba\s*Ad[ıi]|Name)\s*[:-]\s*([^\n\r|,;]{2,80})/gi;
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
        !(enableM1 && isPlaceholderOrEmptyValue(val)) &&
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
    const addressLabelRegex = enableM1
      ? /(?:A[çc][ıi]k\s*Adres|Tebligat\s*Adresi|[İI]kametg[aâ]h(?:\s*Adresi)?|Fatura\s*Adresi|Teslimat\s*Adresi|Adres|Address)[ \t]*[:-][ \t]*([^\n\r]{6,160})/gi
      : /(?:A[çc][ıi]k\s*Adres|Tebligat\s*Adresi|[İI]kametg[aâ]h(?:\s*Adresi)?|Fatura\s*Adresi|Teslimat\s*Adresi|Adres|Address)\s*[:-]\s*([^\n\r]{6,160})/gi;
    while ((match = addressLabelRegex.exec(text)) !== null) {
      let line1Val = match[1].trim();
      const line1Truncated = line1Val.replace(NON_ADDRESS_FIELD_LABEL_REGEX, '').trim();
      const hadRightColumnOnLine1 = line1Truncated.length < line1Val.length;
      line1Val = line1Truncated;
      if (line1Val.length < 6 || (enableM1 && isPlaceholderOrEmptyValue(line1Val))) continue;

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
    const streetPatternRegex = enableM1
      ? /(?<![\p{L}\p{N}])(?:(?:Organize[ \t]+Sanayi[ \t]+B[öo]lgesi|(?:[A-ZÇĞİÖŞÜ][\p{L}\d.]{1,22}[ \t]+){1,4}(?:Mah\.|Mahallesi|Mahalle|Cad\.|Caddesi|Cadde|Blv\.|Bulv\.|Bulvar[ıi]|Bulvar|Sok\.|Sk\.|Soka[gğ][ıi]|Sokak))(?:[ \t]+(?:[\p{L}\d./-]+)){0,6}[ \t]+No[ \t]*[:.]?[ \t]*\d+(?:[/-]\d+)?(?:[ \t]*(?:Kat|Daire|Blok|D)[ \t]*[:.]?[ \t]*[\p{L}\d]+){0,3}(?:[ \t]+[0-8]\d{4})?(?:[ \t]+[A-ZÇĞİÖŞÜ][\p{L}]{1,20}(?:[ \t]*[,/][ \t]*[A-ZÇĞİÖŞÜ][\p{L}]{1,20})?)?)(?![\p{L}\p{N}])/gu
      : /(?<![\p{L}\p{N}])(?:(?:Organize\s+Sanayi\s+B[öo]lgesi|(?:[A-ZÇĞİÖŞÜ][\p{L}\d.]{1,22}\s+){1,3}(?:Mah\.|Mahallesi|Mahalle|Cad\.|Caddesi|Cadde|Blv\.|Bulv\.|Bulvar[ıi]|Bulvar|Sok\.|Sk\.|Soka[gğ][ıi]|Sokak))(?:\s+(?:[\p{L}\d./-]+)){0,6}\s+No\s*[:.]?\s*\d+(?:[/-]\d+)?(?:\s*(?:Kat|Daire|D)\s*[:.]?\s*\d+)?(?:\s+[A-ZÇĞİÖŞÜ][\p{L}]{1,20}(?:\s*[,/]\s*[A-ZÇĞİÖŞÜ][\p{L}]{1,20})?)?)(?![\p{L}\p{N}])/gu;
    const ADDRESS_PREFIX_LABEL_STRIP_REGEX =
      /^(?:(?:A[çc][ıi]k[ \t]+Adres|Tebligat[ \t]+Adresi|[İI]kametg[aâ]h(?:[ \t]+Adresi)?|Fatura[ \t]+Adresi|Teslimat[ \t]+Adresi|Ev[ \t]+Adresi|[İI][şs][ \t]+Adresi|Adres)[ \t]*[:-]?[ \t]+)+/iu;
    const BARE_STREET_HEAD_REGEX =
      /^(?:Mah\.|Mahallesi|Mahalle|Cad\.|Caddesi|Cadde|Blv\.|Bulv\.|Bulvar[ıi]?|Sok\.|Sk\.|Soka[gğ][ıi]|Sokak)(?![\p{L}\p{N}])/u;
    const WRAPPED_NEIGHBORHOOD_STOP_SET = new Set([
      'adres', 'adresi', 'tebligat', 'ikametgah', 'fatura', 'teslimat',
      'yeni', 'ilgili', 'resmi', 'sayın', 'beyan', 'hasta', 'kişi',
      'taraf', 'kurum', 'tüm', 'olarak', 'bulunan', 'kaydedilen', 'ait',
      'göre', 'kadar', 'olan', 'ile',
    ]);
    while ((match = streetPatternRegex.exec(text)) !== null) {
      let val = match[0].trim();
      let leadShift = 0;
      if (enableM1) {
        const lineEndIdx = text.indexOf('\n', match.index);
        const rawRestOfLine = text.slice(match.index, lineEndIdx === -1 ? text.length : lineEndIdx);
        const truncatedRest = rawRestOfLine.replace(NON_ADDRESS_FIELD_LABEL_REGEX, '').trim();
        if (truncatedRest.length < val.length) {
          val = truncatedRest;
        }
        const strippedLabel = val.replace(ADDRESS_PREFIX_LABEL_STRIP_REGEX, '');
        if (strippedLabel.length >= 10 && strippedLabel !== val) {
          leadShift += val.length - strippedLabel.length;
          val = strippedLabel;
        }
      }
      const cleanedLead = val.replace(
        /^(?:(?:Yeni|[İI]lgili|T[üu]m|Resmi|[\p{L}]{4,}(?:lar[ıi]n|lerin))[ \t]+)+/iu,
        ''
      );
      if (cleanedLead.length >= 10 && cleanedLead !== val) {
        leadShift += val.length - cleanedLead.length;
        val = cleanedLead;
      }
      val = val
        .replace(/[ \t]+(?:adresine|adresinde|adresindeki|gönderilmesini|bulunan|yer[ \t]+alan)\b[\s\S]*$/i, '')
        .replace(/[ \t]+(?:Tel|Telefon|GSM|E-?posta|Mail|TCKN|IBAN|VKN)[ \t]*[:-][\s\S]*$/i, '')
        .trim();
      if (val.length >= 10 && !(enableM1 && isPlaceholderOrEmptyValue(val))) {
        let addrStart = match.index + leadShift;
        let addrEnd = addrStart + val.length;
        if (enableM1 && BARE_STREET_HEAD_REGEX.test(val)) {
          const before = text.slice(0, addrStart);
          const prevLineWord = before.match(/(?:^|[\s,(;])([A-ZÇĞİÖŞÜ][\p{L}]{2,22})[ \t]*\r?\n$/u);
          if (prevLineWord) {
            const candidateWord = prevLineWord[1];
            const foldedWord = foldTurkishWithOffsets(candidateWord).folded;
            if (!WRAPPED_NEIGHBORHOOD_STOP_SET.has(foldedWord) && !NON_PERSON_TERM_FOLDED_REGEX.test(foldedWord)) {
              addrStart = before.length - prevLineWord[0].length + prevLineWord[0].indexOf(candidateWord);
            }
          }
        }
        if (enableM1) {
          let scanPos = addrEnd;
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
        const fullVal = text.slice(addrStart, addrEnd).trim();
        addCandidate(candidates, {
          category: 'ADDRESS',
          value: fullVal,
          start: addrStart,
          end: addrStart + fullVal.length,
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
export function buildPageTokenIndex(page) {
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
  const padLeft = relStart > 0 && WRAPPER_PUNCT_REGEX.test(tokenText.slice(0, relStart)) ? 1 : 0;
  const padRight = relEnd < tokenText.length && WRAPPER_PUNCT_REGEX.test(tokenText.slice(relEnd)) ? 1 : 0;
  const x0 = Math.max(Math.round(bbox.x0), Math.floor(bbox.x0 + leftRatio * fullW) - padLeft);
  const x1 = Math.min(Math.max(Math.round(bbox.x0) + 1, Math.round(bbox.x1)), Math.max(x0 + 1, Math.ceil(bbox.x0 + rightRatio * fullW) + padRight));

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
function extendAddressWithBboxGeometry(match, boxes, tokenIndex, existingSpans, enableM1 = true) {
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
  const colMinX = Math.max(0, firstBox.x0 - lineH * (enableM1 ? 5.5 : 4.5));
  const colMaxXStart = firstBox.x0 + lineH * (enableM1 ? 6.5 : 6.0);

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
      // (etiketsiz alt-adres devamlarinin enableM1 ile tekil Adres blogunda birlestirilmesine izin ver)
      const overlapsOther = existingSpans.some(
        (sp) =>
          sp !== match &&
          !(enableM1 && match.category === 'ADDRESS' && sp.category === 'ADDRESS' && sp.confidence <= match.confidence) &&
          tk.start < sp.end &&
          tk.end > sp.start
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

const SPATIAL_FIELD_LABELS = [
  ['PERSON', new Set([
    'ad soyad', 'adı soyadı', 'adi soyadi', 'ad ve soyad', 'ad ve soyadı', 'adı ve soyadı',
    'isim soyisim', 'başvuran', 'basvuran', 'başvuran adı soyadı', 'basvuran adi soyadi',
    'müşteri', 'musteri', 'müşteri adı', 'musteri adi', 'müşteri adı soyadı', 'musteri adi soyadi',
    'hasta', 'hasta adı', 'hasta adi', 'hasta adı soyadı', 'hasta adi soyadi',
    'personel', 'personel adı soyadı', 'personel adi soyadi', 'çalışan', 'calisan',
    'sigortalı', 'sigortali', 'alıcı', 'alici', 'gönderen', 'gonderen',
    'hesap sahibi', 'öğrenci', 'ogrenci', 'yetkili kişi', 'yetkili kisi',
    'ilgili kişi', 'ilgili kisi', 'taraf adı soyadı', 'taraf adi soyadi',
    'kiracı', 'kiraci', 'kiraya veren', 'katılımcı', 'katilimci',
    '1. taraf adı soyadı', '2. taraf adı soyadı',
  ])],
  ['BIRTH_DATE', new Set([
    'doğum tarihi', 'dogum tarihi', 'd. tarihi', 'd.tarihi', 'd tarihi', 'birth date', 'dob',
  ])],
  ['VKN', new Set([
    'vergi kimlik no', 'vergi kimlik numarası', 'vergi kimlik numarasi', 'vergi no',
    'vkn', 'v.k.n', 'gönderici vkn', 'gonderici vkn', 'alıcı vkn', 'alici vkn', 'satıcı vkn', 'satici vkn',
  ])],
  ['ADDRESS', new Set([
    'adres', 'açık adres', 'acik adres', 'tebligat adresi', 'fatura adresi',
    'teslimat adresi', 'ikametgah', 'ikametgah adresi', 'ev adresi', 'iş adresi', 'is adresi',
  ])],
  ['EMAIL', new Set([
    'e-posta', 'e-posta adresi', 'eposta', 'e posta', 'e posta adresi',
    'elektronik posta', 'e-mail', 'e-mail adresi', 'mail', 'mail adresi',
    'bildirim e-posta', 'iletişim mail', 'iletisim mail',
  ])],
  ['TCKN', new Set([
    't.c. kimlik no', 't.c kimlik no', 'tc kimlik no', 't.c. kimlik numarası',
    't.c. kimlik numarasi', 'tc kimlik numarası', 'tckn', 'kimlik no', 'kimlik numarası',
    'alıcı tckn', 'alici tckn',
  ])],
  ['PHONE', new Set([
    'telefon', 'telefon numarası', 'telefon numarasi', 'cep telefonu', 'gsm', 'tel',
    'teslimat telefon', 'iletişim telefonu',
  ])],
  ['IBAN', new Set([
    'iban', 'iban hesap no', 'iban no', 'tahsilat iban', 'ödeme iban', 'odeme iban',
  ])],
  ['CREDIT_CARD', new Set([
    'kredi kartı', 'kredi karti', 'kredi kartı no', 'kredi karti no', 'kredi / banka kartı',
    'kart numarası', 'kart numarasi', 'kart no', 'masraf kartı', 'kayıtlı kart',
  ])],
];

const SPATIAL_EXTRACTED_CATEGORIES = new Set(['PERSON', 'BIRTH_DATE', 'VKN', 'ADDRESS', 'EMAIL']);
const SPATIAL_NAME_WORD_REGEX = /^[A-ZÇĞİÖŞÜ][\p{L}'’-]{1,22}$/u;
const SPATIAL_DATE_EXACT_REGEX = /^(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\d{2}$/;
const SPATIAL_EMAIL_LIKE_REGEX =
  /[A-Za-z0-9ÇĞİÖŞÜçğıöşü._%+-].*(?:@|©|®|€\)|\([DOQ0aAoO&ÖÜİ2]?|\.)[A-Za-z0-9-].*(?:\.[a-z]{2,4}|\b(?:comtr|orgtr|nettr|com|org|net|tr|edu|gov))$/i;

function classifyTurkishFieldLabel(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^[\s|•·]+|[\s|:;,.-]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length > 36) return null;
  const lowered = foldTurkishWithOffsets(cleaned).folded;
  const dotlessNorm = lowered.replace(/ı/g, 'i');
  for (const [cat, labelSet] of SPATIAL_FIELD_LABELS) {
    if (labelSet.has(lowered) || labelSet.has(dotlessNorm)) return cat;
  }
  return null;
}

function validateSpatialCellValue(category, rawText, enableM1 = true) {
  const text = String(rawText || '').trim();
  if (!text) return false;
  if (enableM1 && isPlaceholderOrEmptyValue(text)) return false;
  const baseWithoutParen = text.replace(/\s*\([^)]*\)?$/, '').trim();
  if (classifyTurkishFieldLabel(text) || (baseWithoutParen && classifyTurkishFieldLabel(baseWithoutParen))) {
    return false;
  }

  if (category === 'PERSON') {
    if (/\d/.test(text) || /[@/:;()]/.test(text)) return false;
    if (isLikelyOrganizationOrNonPerson(text)) return false;
    const words = text.split(/\s+/);
    if (words.length < 2 || words.length > 3) return false;
    return words.every((w) => {
      if (!SPATIAL_NAME_WORD_REGEX.test(w)) return false;
      const tail = w.slice(1);
      // Baş Harf Büyük (Leyla) veya TAM BÜYÜK (LEYLA) — Rastgele cümle başı küçük/büyük kelimeleri ayır
      return tail === tail.toLocaleLowerCase('tr-TR') || tail === tail.toLocaleUpperCase('tr-TR');
    });
  }
  if (category === 'BIRTH_DATE') {
    return SPATIAL_DATE_EXACT_REGEX.test(text);
  }
  if (category === 'VKN') {
    const digits = text.replace(/\D/g, '');
    return digits.length === 10 && isValidTurkishVkn(digits);
  }
  if (category === 'ADDRESS') {
    if (text.length < 8 || isUrlOrWebAddress(text) || /@/.test(text) || !/[\p{L}]{3}/u.test(text)) {
      return false;
    }
    if (!/\d/.test(text)) {
      const folded = foldTurkishWithOffsets(text).folded;
      if (/(?:kodu|no|numarası|referans|tarihi|bilgisi|toplam|imza|özeti)$/.test(folded)) {
        return false;
      }
    }
    return true;
  }
  if (category === 'EMAIL') {
    return text.length >= 6 && !isUrlOrWebAddress(text) && SPATIAL_EMAIL_LIKE_REGEX.test(text);
  }
  return false;
}

function splitLineIntoCells(tokens, lineH) {
  const cells = [];
  const gapThr = Math.max(14, lineH * 1.35);
  for (const tk of tokens) {
    const bb = tk.word?.bbox;
    if (!bb) continue;
    const last = cells[cells.length - 1];
    if (!last || bb.x0 - last.x1 >= gapThr) {
      cells.push({ tokens: [tk], x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1 });
    } else {
      last.tokens.push(tk);
      last.x0 = Math.min(last.x0, bb.x0);
      last.y0 = Math.min(last.y0, bb.y0);
      last.x1 = Math.max(last.x1, bb.x1);
      last.y1 = Math.max(last.y1, bb.y1);
    }
  }
  for (const c of cells) {
    c.text = c.tokens.map((t) => t.text).join(' ').trim();
    c.start = c.tokens[0].start;
    c.end = c.tokens[c.tokens.length - 1].end;
  }
  return cells;
}

function makeSpatialSpanBox(tokens) {
  return {
    x0: Math.round(Math.min(...tokens.map((t) => t.word.bbox.x0))),
    y0: Math.round(Math.min(...tokens.map((t) => t.word.bbox.y0))),
    x1: Math.round(Math.max(...tokens.map((t) => t.word.bbox.x1))),
    y1: Math.round(Math.max(...tokens.map((t) => t.word.bbox.y1))),
  };
}

/**
 * Geometri tabanlı genel Türkçe düzen çıkarıcı (M3):
 * - 3a) İki noktasız 2 sütunlu KV tablosu (sol hücre etiket | sağ hücre değer)
 * - 3b) Sütun başlıklı çok satırlı çizelge (>= 2 sütun başlığı + aşağı doğru bant eşlemesi)
 * - 3c) Üst-etiket / alt-değer kutulu form (etiketin hemen altındaki hizalı hücre)
 */
function detectSpatialLayoutPiiInPage(tokenIndex, existingSpans, enableM1 = true) {
  if (!Array.isArray(tokenIndex) || tokenIndex.length === 0) return [];

  const lineMap = new Map();
  for (const tk of tokenIndex) {
    if (!tk.word?.bbox) continue;
    if (!lineMap.has(tk.lineIdx)) lineMap.set(tk.lineIdx, []);
    lineMap.get(tk.lineIdx).push(tk);
  }
  const lineEntries = Array.from(lineMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([lineIdx, tokens]) => {
      const sorted = [...tokens].sort((a, b) => a.word.bbox.x0 - b.word.bbox.x0);
      const y0 = Math.min(...sorted.map((t) => t.word.bbox.y0));
      const y1 = Math.max(...sorted.map((t) => t.word.bbox.y1));
      const lineH = Math.max(10, y1 - y0);
      return { lineIdx, tokens: sorted, cells: splitLineIntoCells(sorted, lineH), y0, y1, lineH };
    });

  const results = [];
  const localSpans = [...existingSpans];
  const isCovered = (start, end) => localSpans.some((sp) => start < sp.end && end > sp.start);

  const emitCell = (category, cellTokens, text, confidence = 0.84, allowExtendAddress = false) => {
    if (!cellTokens || cellTokens.length === 0) return false;
    const start = cellTokens[0].start;
    const end = cellTokens[cellTokens.length - 1].end;
    if (isCovered(start, end)) return false;

    let boxes = [makeSpatialSpanBox(cellTokens)];
    let finalValue = text;
    if (allowExtendAddress && category === 'ADDRESS') {
      const ext = extendAddressWithBboxGeometry(
        { category: 'ADDRESS', value: text, start, end, confidence },
        boxes,
        tokenIndex,
        existingSpans,
        enableM1
      );
      finalValue = ext.value;
      boxes = ext.boxes;
    }

    localSpans.push({ start, end, category, confidence });
    results.push({ category, value: finalValue, start, end, boxes, confidence, method: 'spatial_layout' });
    return true;
  };

  // 3a) İki noktasız 2 hücreli KV satırları
  const horizontalKvLines = new Set();
  for (const ln of lineEntries) {
    if (ln.cells.length < 2) continue;
    const first = ln.cells[0];
    const lblCat = classifyTurkishFieldLabel(first.text);
    if (!lblCat || !SPATIAL_EXTRACTED_CATEGORIES.has(lblCat)) continue;
    if (ln.cells.length === 2) {
      const valCell = ln.cells[1];
      if (!classifyTurkishFieldLabel(valCell.text) && validateSpatialCellValue(lblCat, valCell.text, enableM1)) {
        horizontalKvLines.add(ln.lineIdx);
        emitCell(lblCat, valCell.tokens, valCell.text, 0.85, true);
      }
    }
  }

  // 3b) Çok satırlı sütun başlıklı tablo (>= 3 başlık veya >= 2 başlık + 2 veri satırı)
  for (let i = 0; i < lineEntries.length; i += 1) {
    const hdrLine = lineEntries[i];
    const labeledCells = hdrLine.cells
      .map((cell) => ({ cell, cat: classifyTurkishFieldLabel(cell.text) }))
      .filter((x) => Boolean(x.cat));

    if (labeledCells.length < 2) continue;

    // Yatay sütun bantları (sağ sınır bir sonraki başlığın başlangıcına kadar)
    const columns = labeledCells.map((lc, ci) => {
      const nextLbl = labeledCells[ci + 1];
      return {
        cat: lc.cat,
        x0: lc.cell.x0 - 14,
        x1: nextLbl ? nextLbl.cell.x0 - 6 : Infinity,
      };
    });

    const isLikelyTableHeader = labeledCells.length >= 3;
    const candidateRows = [];
    let prevY1 = hdrLine.y1;
    for (let j = i + 1; j < lineEntries.length; j += 1) {
      const row = lineEntries[j];
      const vGap = row.y0 - prevY1;
      if (vGap < -row.lineH * 0.4 || vGap > Math.max(72, Math.max(hdrLine.lineH, row.lineH) * 4.2)) break;

      const firstTokText = row.tokens[0]?.text || '';
      if (/^(?:toplam|genel|ara|not|bilgi|sayfa|açıklama)\b/iu.test(firstTokText)) break;
      // Başka bir etiket satırı ise tablo bitti
      const rowLblCount = row.cells.filter((c) => Boolean(classifyTurkishFieldLabel(c.text))).length;
      if (rowLblCount >= 2) break;

      const rowMatches = [];
      for (const col of columns) {
        if (!SPATIAL_EXTRACTED_CATEGORIES.has(col.cat)) continue;
        const bandTokens = row.tokens.filter((tk) => {
          const midX = (tk.word.bbox.x0 + tk.word.bbox.x1) / 2;
          return midX >= col.x0 && midX < col.x1;
        });
        if (bandTokens.length === 0) continue;
        const bandText = bandTokens.map((t) => t.text).join(' ').trim();
        if (validateSpatialCellValue(col.cat, bandText, enableM1)) {
          rowMatches.push({ cat: col.cat, tokens: bandTokens, text: bandText });
        }
      }

      if (rowMatches.length === 0) break;
      candidateRows.push(rowMatches);
      prevY1 = row.y1;
    }

    if (isLikelyTableHeader || candidateRows.length >= 2) {
      for (const rm of candidateRows) {
        for (const item of rm) {
          emitCell(item.cat, item.tokens, item.text, 0.84, false);
        }
      }
    }
  }

  // 3c) Üst-etiket / alt-değer kutulu formlar
  for (let i = 0; i < lineEntries.length - 1; i += 1) {
    const lblLine = lineEntries[i];
    if (horizontalKvLines.has(lblLine.lineIdx)) continue;
    const valLine = lineEntries[i + 1];
    const vGap = valLine.y0 - lblLine.y1;
    if (vGap < -4 || vGap > Math.max(64, lblLine.lineH * 3.4)) continue;

    // Etiket satırındaki her hücreyi kendi sütun aralığına eşle
    for (let ci = 0; ci < lblLine.cells.length; ci += 1) {
      const lblCell = lblLine.cells[ci];
      const lblCat = classifyTurkishFieldLabel(lblCell.text);
      if (!lblCat || !SPATIAL_EXTRACTED_CATEGORIES.has(lblCat)) continue;

      const prevCell = lblLine.cells[ci - 1];
      const nextCell = lblLine.cells[ci + 1];
      const bandX0 = prevCell ? (prevCell.x1 + lblCell.x0) / 2 : lblCell.x0 - Math.max(40, lblLine.lineH * 2.5);
      const bandX1 = nextCell ? nextCell.x0 - 6 : Infinity;

      const belowTokens = valLine.tokens.filter((tk) => {
        const midX = (tk.word.bbox.x0 + tk.word.bbox.x1) / 2;
        return midX >= bandX0 && midX < bandX1;
      });
      if (belowTokens.length === 0) continue;

      // Alt hücrenin sol kenarı etiket hücresine makul yakınlıkta olmalı
      if (Math.abs(belowTokens[0].word.bbox.x0 - lblCell.x0) > Math.max(70, lblLine.lineH * 4.0)) continue;

      const valText = belowTokens.map((t) => t.text).join(' ').trim();
      if (validateSpatialCellValue(lblCat, valText, enableM1)) {
        emitCell(lblCat, belowTokens, valText, 0.84, true);
      }
    }
  }

  return results;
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

    const absorbedMatchIndices = new Set();
    for (let mIdx = 0; mIdx < matches.length; mIdx += 1) {
      if (absorbedMatchIndices.has(mIdx)) continue;
      const m = matches[mIdx];
      let boxes = mapSpanToWordBoxes(tokenIndex, m.start, m.end);
      if (boxes.length === 0) continue;
      let finalValue = m.value;

      if (includeContextual && m.category === 'ADDRESS') {
        const enableM1 = options.enableM1AddressAndEmptyGuard !== false;
        const extended = extendAddressWithBboxGeometry(m, boxes, tokenIndex, matches, enableM1);
        finalValue = extended.value;
        boxes = extended.boxes;
        if (enableM1) {
          // Birlestirilen adres kutularinin tamamen icinde kalan sonraki alt-oncelikli ADDRESS eslesmelerini tekillestir
          for (let j = mIdx + 1; j < matches.length; j += 1) {
            const other = matches[j];
            if (other.category !== 'ADDRESS') continue;
            const otherBoxes = mapSpanToWordBoxes(tokenIndex, other.start, other.end);
            if (
              otherBoxes.length > 0 &&
              otherBoxes.every((ob) =>
                boxes.some((bb) => ob.x0 >= bb.x0 - 2 && ob.x1 <= bb.x1 + 2 && ob.y0 >= bb.y0 - 2 && ob.y1 <= bb.y1 + 2)
              )
            ) {
              absorbedMatchIndices.add(j);
            }
          }
        }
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

    // M3: Geometri tabanlı KV tablo, çok satırlı çizelge ve üst-etiketli kutulu form çıkarımı
    if (includeContextual && options.enableM3SpatialLayout !== false) {
      const enableM1 = options.enableM1AddressAndEmptyGuard !== false;
      const spatialHits = detectSpatialLayoutPiiInPage(tokenIndex, coveredSpans, enableM1);
      for (const sh of spatialHits) {
        coveredSpans.push({ start: sh.start, end: sh.end });
        seq += 1;
        const catSpec = PII_CATEGORIES[sh.category] || {
          id: sh.category,
          label: sh.category,
          shortLabel: sh.category,
          risk: 'R2',
          defaultEnabled: true,
        };
        categoryCounts[sh.category] = (categoryCounts[sh.category] || 0) + 1;
        findings.push({
          id: `pii_${pageNumber}_${seq}`,
          pageNumber,
          category: sh.category,
          label: catSpec.label,
          shortLabel: catSpec.shortLabel,
          risk: catSpec.risk,
          value: sh.value,
          maskedValue: maskPiiPreview(sh.value, sh.category),
          confidence: sh.confidence,
          method: sh.method,
          boxes: sh.boxes,
          enabled: catSpec.defaultEnabled,
          manual: false,
        });
      }
    }
  }

  // Belge-geneli dogrulanmis PERSON yayilimi: ayni belgede baglamsal olarak dogrulanmis
  // cok kelimeli kisi adlarinin etiketsiz 2./3. gecislerini de tum sayfalarda yakala.
  if (includeContextual && pageContexts.length > 0) {
    const enableM2 = options.enableM2TurkishPropagation !== false;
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
    const isBoundaryChar = (ch) => !ch || !/[\p{L}\p{N}]/u.test(ch);

    if (enableM2) {
      const foldedContexts = pageContexts.map((ctx) => ({
        ctx,
        ...foldTurkishWithOffsets(ctx.joinedText),
      }));

      for (const name of confirmedNames.values()) {
        const foldedName = foldTurkishWithOffsets(name).folded;
        const namePattern = foldedName.split(/\s+/).map(escapeRegExp).join('[ \\t]+');
        const re = new RegExp(namePattern, 'gu');
        for (const { ctx, folded, origStarts, origEnds } of foldedContexts) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(folded)) !== null) {
            const fStart = m.index;
            const fEnd = fStart + m[0].length;
            if (fEnd === fStart) continue;
            const start = origStarts[fStart];
            const end = origEnds[fEnd - 1];
            // Özgün metin üzerinde Unicode harf/rakam sınırı doğrulaması
            if (!isBoundaryChar(ctx.joinedText[start - 1]) || !isBoundaryChar(ctx.joinedText[end])) {
              continue;
            }
            const origSlice = ctx.joinedText.slice(start, end);
            // Küçük harfli e-posta yerel parçalarını ("meryem ocak test-hizmet org") PERSON olarak çalma
            if (!/\p{Lu}/u.test(origSlice)) continue;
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
              value: origSlice,
              maskedValue: maskPiiPreview(origSlice, 'PERSON'),
              confidence: 0.85,
              method: 'context_ner',
              boxes,
              enabled: personSpec.defaultEnabled,
              manual: false,
            });
          }
        }
      }
    } else {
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
  }

  return {
    findings,
    totalFindings: findings.length,
    categoryCounts,
  };
}

function boxesOverlapArea(a, b) {
  if (!a || !b) return 0;
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (x1 - x0) * (y1 - y0);
}

function boxListsOverlapRatio(listA, listB) {
  if (!Array.isArray(listA) || !Array.isArray(listB) || !listA.length || !listB.length) {
    return { iou: 0, recallA: 0, recallB: 0 };
  }
  const areaA = listA.reduce((s, b) => s + Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0), 0);
  const areaB = listB.reduce((s, b) => s + Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0), 0);
  if (areaA <= 0 || areaB <= 0) return { iou: 0, recallA: 0, recallB: 0 };
  let inter = 0;
  for (const ba of listA) {
    for (const bb of listB) {
      inter += boxesOverlapArea(ba, bb);
    }
  }
  const union = areaA + areaB - inter;
  return {
    iou: union > 0 ? inter / union : 0,
    recallA: inter / areaA,
    recallB: inter / areaB,
  };
}

/**
 * Bir NER kişi adı aralığının kapsadığı token'ları sayfa içi büyük sütun/hücre boşluklarına
 * veya alakasız satır kırılmalarına göre parçalara ayırır (ilgisiz hücreleri birleştirmez).
 */
function splitSpanByCellBoundaries(tokenIndex, matchStart, matchEnd) {
  const overlapping = [];
  for (const tok of tokenIndex) {
    if (tok.end <= matchStart) continue;
    if (tok.start >= matchEnd) break;
    overlapping.push({
      tok,
      start: Math.max(tok.start, matchStart),
      end: Math.min(tok.end, matchEnd),
    });
  }
  if (overlapping.length <= 1) {
    return [{ start: matchStart, end: matchEnd }];
  }

  const segments = [];
  let curStart = overlapping[0].start;
  let curEnd = overlapping[0].end;

  for (let i = 1; i < overlapping.length; i += 1) {
    const prev = overlapping[i - 1].tok;
    const curr = overlapping[i].tok;
    let shouldSplit = false;

    if (prev.lineIdx !== curr.lineIdx) {
      // Farklı satır: yalnızca normal satır aralığının belirgin şekilde dışındaysa veya yatayda hizasızsa böl
      const pb = prev.word?.bbox;
      const cb = curr.word?.bbox;
      if (pb && cb) {
        const lineH = Math.max(8, Math.max(pb.y1 - pb.y0, cb.y1 - cb.y0));
        const vGap = cb.y0 - pb.y1;
        if (vGap > lineH * 2.4 || vGap < -lineH * 1.5) {
          shouldSplit = true;
        }
      }
      // Farklı satırlarda büyük sütun/tablo kayması varsa da böl (doğal paragraf kırılması hariç)
      if (!shouldSplit && pb && cb && cb.x0 > pb.x1 + Math.max(24, (pb.y1 - pb.y0) * 2.0)) {
        shouldSplit = true;
      }
    } else {
      const pb = prev.word?.bbox;
      const cb = curr.word?.bbox;
      if (pb && cb) {
        const lineH = Math.max(8, Math.max(pb.y1 - pb.y0, cb.y1 - cb.y0));
        const hGap = cb.x0 - pb.x1;
        if (hGap >= Math.max(20, lineH * 1.85)) {
          shouldSplit = true;
        }
      }
    }

    if (shouldSplit) {
      segments.push({ start: curStart, end: curEnd });
      curStart = overlapping[i].start;
      curEnd = overlapping[i].end;
    } else {
      curEnd = Math.max(curEnd, overlapping[i].end);
    }
  }
  segments.push({ start: curStart, end: curEnd });
  return segments;
}

function isPlausibleNerPersonValue(rawValue) {
  const val = String(rawValue || '').trim().replace(/\s+/g, ' ');
  if (val.length < 2 || val.length > 65) return false;
  if (/\d/.test(val)) return false;
  if (/[@/:;<>]/.test(val)) return false;
  if (!/[\p{L}]{2}/u.test(val)) return false;
  if (isPlaceholderOrEmptyValue(val)) return false;
  if (NON_PERSON_NER_SUFFIX_REGEX.test(val)) return false;
  const folded = foldTurkishWithOffsets(val).folded;
  if (NON_PERSON_NER_STOP_WORDS_FOLDED.has(folded)) return false;
  // Note: do NOT call isLikelyOrganizationOrNonPerson() because its length < 4 check
  // would discard valid 3-letter Turkish first names (e.g. Cem, Can, Ali, Ahu, Eda).
  if (NON_PERSON_TERM_FOLDED_REGEX.test(folded)) return false;
  const words = val.split(' ');
  if (words.length === 1 && words[0].length < 3) return false;
  if (words.length === 1 && words[0][0] === words[0][0].toLocaleLowerCase('tr-TR')) return false;
  return true;
}

function makeFindingDedupeKey(pageNumber, category, boxes) {
  const boxSig = (boxes || [])
    .map((b) => `${Math.round(b.x0)}:${Math.round(b.y0)}:${Math.round(b.x1)}:${Math.round(b.y1)}`)
    .join('|');
  return `${pageNumber}:${category}:${boxSig}`;
}

/**
 * Tek bir sayfanın kural bulguları ile Türkçe NER kişi adı aralıklarını tekilleştirip birleştirir.
 * - Kişi dışı kural bulgularıyla (TCKN, IBAN, EMAIL, ADDRESS vb.) örtüşen NER adaylarını reddeder.
 * - Kural PERSON bulgusuyla aynı fiziksel görünümü paylaşıyorsa `source: 'both'`, `sources: ['rule', 'ner']` yapar.
 * - Geometrisi bulunamayan NER aralıkları için kutu uydurmaz; `unmappedFindings` listesine ekler.
 * - Düşük güvenli NER önerileri `needsReview: true`, `enabled: false` olarak incelemeye ayrılır.
 */
export function mergeRuleAndNerPageFindings({
  pageNumber = 1,
  joinedText = '',
  tokenIndex = [],
  ruleFindings = [],
  nerSpans = [],
  autoSelectThreshold = DEFAULT_NER_AUTO_SELECT_THRESHOLD,
  reviewThreshold = DEFAULT_NER_REVIEW_THRESHOLD,
  seqStart = 0,
  rejectedKeys = null,
} = {}) {
  let seq = seqStart;
  const merged = ruleFindings.map((f) => ({
    ...f,
    source: f.source || 'rule',
    sources: Array.isArray(f.sources) ? [...f.sources] : ['rule'],
  }));
  const unmappedFindings = [];
  const personSpec = PII_CATEGORIES.PERSON;
  const stats = {
    nerRawSpans: Array.isArray(nerSpans) ? nerSpans.length : 0,
    nerMatchedRulePerson: 0,
    nerSkippedNonPersonOverlap: 0,
    nerSkippedBelowReview: 0,
    nerSkippedGuard: 0,
    nerAddedAuto: 0,
    nerAddedReview: 0,
    nerUnmapped: 0,
  };

  const splitSegments = [];
  for (const sp of nerSpans || []) {
    if (!sp || sp.label !== 'PERSON') continue;
    if (!Number.isFinite(sp.start) || !Number.isFinite(sp.end) || sp.end <= sp.start) continue;
    const score = Number.isFinite(sp.score) ? sp.score : 0;
    if (score < reviewThreshold) {
      stats.nerSkippedBelowReview += 1;
      continue;
    }
    const segs = splitSpanByCellBoundaries(tokenIndex, sp.start, sp.end);
    for (const seg of segs) {
      const segVal = joinedText.slice(seg.start, seg.end).trim();
      if (!segVal) continue;
      splitSegments.push({
        start: seg.start,
        end: seg.end,
        value: segVal,
        score: Math.round(score * 10000) / 10000,
      });
    }
  }

  for (const seg of splitSegments) {
    const boxes = mapSpanToWordBoxes(tokenIndex, seg.start, seg.end);
    if (!boxes.length) {
      if (!isPlausibleNerPersonValue(seg.value)) {
        stats.nerSkippedGuard += 1;
        continue;
      }
      seq += 1;
      stats.nerUnmapped += 1;
      unmappedFindings.push({
        id: `ner_unmapped_${pageNumber}_${seq}`,
        pageNumber,
        category: 'PERSON',
        label: personSpec.label,
        shortLabel: personSpec.shortLabel,
        risk: personSpec.risk,
        value: seg.value,
        maskedValue: maskPiiPreview(seg.value, 'PERSON'),
        confidence: seg.score,
        nerScore: seg.score,
        scoreKind: 'raw_model_score',
        method: 'turkish_ner',
        source: 'ner',
        sources: ['ner'],
        boxes: [],
        start: seg.start,
        end: seg.end,
        enabled: false,
        needsReview: true,
        unmapped: true,
        manual: false,
      });
      continue;
    }

    // 1) Mevcut kural bulgularıyla (aynı sayfa) fiziksel örtüşme denetimi
    let matchedRulePerson = null;
    let overlapsNonPersonRule = false;
    for (const rf of merged) {
      if ((Number(rf.pageNumber) || 1) !== pageNumber) continue;
      const ov = boxListsOverlapRatio(boxes, rf.boxes);
      if (rf.category === 'PERSON') {
        if (ov.iou >= 0.3 || ov.recallA >= 0.6 || ov.recallB >= 0.6) {
          matchedRulePerson = rf;
          break;
        }
      } else if (ov.recallA >= 0.4 || ov.iou >= 0.25) {
        overlapsNonPersonRule = true;
      }
    }

    if (matchedRulePerson) {
      if (!matchedRulePerson.sources.includes('ner')) {
        matchedRulePerson.sources.push('ner');
      }
      matchedRulePerson.source = 'both';
      matchedRulePerson.nerScore = Math.max(matchedRulePerson.nerScore || 0, seg.score);
      matchedRulePerson.scoreKind = 'raw_model_score';
      stats.nerMatchedRulePerson += 1;
      continue;
    }

    if (overlapsNonPersonRule) {
      stats.nerSkippedNonPersonOverlap += 1;
      continue;
    }

    if (!isPlausibleNerPersonValue(seg.value)) {
      stats.nerSkippedGuard += 1;
      continue;
    }

    // Daha önce eklenen NER önerisiyle örtüşme tekilleştirme
    const dupIdx = merged.findIndex(
      (existing) =>
        (Number(existing.pageNumber) || 1) === pageNumber &&
        existing.category === 'PERSON' &&
        existing.source === 'ner' &&
        (() => {
          const ov = boxListsOverlapRatio(boxes, existing.boxes);
          return ov.iou >= 0.4 || ov.recallA >= 0.7 || ov.recallB >= 0.7;
        })()
    );
    if (dupIdx >= 0) {
      if (seg.score > (merged[dupIdx].nerScore || 0)) {
        merged[dupIdx].nerScore = seg.score;
        merged[dupIdx].confidence = seg.score;
      }
      continue;
    }

    const needsReview = seg.score < autoSelectThreshold;
    const dedupeKey = makeFindingDedupeKey(pageNumber, 'PERSON', boxes);
    const wasRejected = Boolean(rejectedKeys && rejectedKeys.has(dedupeKey));
    const enabled = !needsReview && !wasRejected;

    seq += 1;
    if (needsReview) stats.nerAddedReview += 1;
    else stats.nerAddedAuto += 1;

    merged.push({
      id: `ner_${pageNumber}_${seq}`,
      pageNumber,
      category: 'PERSON',
      label: personSpec.label,
      shortLabel: personSpec.shortLabel,
      risk: personSpec.risk,
      value: seg.value,
      maskedValue: maskPiiPreview(seg.value, 'PERSON'),
      confidence: seg.score,
      nerScore: seg.score,
      scoreKind: 'raw_model_score',
      method: 'turkish_ner',
      source: 'ner',
      sources: ['ner'],
      boxes,
      start: seg.start,
      end: seg.end,
      enabled,
      needsReview,
      unmapped: false,
      manual: false,
    });
  }

  return {
    findings: merged,
    unmappedFindings,
    nextSeq: seq,
    stats,
  };
}

function summarizeCategoryCounts(findings) {
  const counts = {};
  for (const f of findings) {
    counts[f.category] = (counts[f.category] || 0) + 1;
  }
  return counts;
}

const NER_ERROR_MESSAGES_TR = {
  MODEL_MISSING:
    'Türkçe NER modeli bulunamadı veya çevrimdışı önbelleğe indirilmemiş. Yalnız kural tabanlı motor kullanıldı.',
  MODEL_CORRUPTED:
    'Türkçe NER model paketi bütünlük doğrulamasından (SHA-256) geçemedi. Yalnız kural tabanlı motor kullanıldı.',
  VERSION_MISMATCH:
    'Türkçe NER model sürümü uygulama ile uyuşmuyor. Yalnız kural tabanlı motor kullanıldı.',
  TIMEOUT:
    'Türkçe NER analizi zaman aşımına uğradı. Yalnız kural tabanlı motor kullanıldı.',
  OUT_OF_MEMORY:
    'Türkçe NER modeli için tarayıcı belleği yetersiz kaldı. Yalnız kural tabanlı motor kullanıldı.',
  WORKER_UNSUPPORTED:
    'Bu tarayıcı Web Worker desteklemiyor. Yalnız kural tabanlı motor kullanıldı.',
};

/**
 * Tüm uygulamanın kullandığı ortak asenkron PII tespit işlevi:
 * - `enableTurkishNer = false` (varsayılan): Mevcut senkron `detectPiiInOcrResult` ile %100 aynı
 *   bulguları ve kutuları üretir.
 * - `enableTurkishNer = true`: `buildPageTokenIndex` ile elde edilen aynı `joinedText` ve
 *   `tokenIndex` üzerinde öğrenilmiş Türkçe NER Web Worker'ını çalıştırır ve hibrit birleştirme yapar.
 * - `includeRules = false`: Yalnızca modelin PERSON önerilerini döndürür (Deney C).
 * - Hata/eksik/bozuk/zaman aşımı durumunda kural sonuçlarını koruyarak `fallback_rule_only` döndürür.
 */
export async function detectPiiInOcrResultWithNer(ocrResult, options = {}) {
  const enableTurkishNer = Boolean(options.enableTurkishNer);
  const includeRules = options.includeRules !== false;
  const autoSelectThreshold = Number.isFinite(options.autoSelectThreshold)
    ? options.autoSelectThreshold
    : DEFAULT_NER_AUTO_SELECT_THRESHOLD;
  const reviewThreshold = Number.isFinite(options.reviewThreshold)
    ? options.reviewThreshold
    : DEFAULT_NER_REVIEW_THRESHOLD;
  const signal = options.signal;
  const onProgress = options.onProgress;
  const nerRunner = options.nerRunner || detectTurkishNerPersonsInPage;
  const rejectedKeys = options.rejectedKeys || null;

  // 1) Kural tabanlı sonuç (Deney C hariç)
  const baseResult = includeRules
    ? detectPiiInOcrResult(ocrResult, options)
    : { findings: [], totalFindings: 0, categoryCounts: {} };

  if (!enableTurkishNer) {
    return {
      findings: baseResult.findings,
      totalFindings: baseResult.totalFindings,
      categoryCounts: baseResult.categoryCounts,
      unmappedFindings: [],
      nerMeta: {
        enabled: false,
        status: 'disabled',
        message: 'Türkçe NER modeli kapalı (yalnız kural tabanlı motor).',
        modelId: null,
        modelSha256: null,
        executionProvider: null,
        inferenceCalls: 0,
        windowCount: 0,
        nerElapsedMs: 0,
        loadMs: 0,
        pagesProcessed: 0,
        fallbackOccurred: false,
        errorCode: null,
        mergeStats: null,
      },
    };
  }

  const pages = Array.isArray(ocrResult?.pages) ? ocrResult.pages : [];
  const findingsByPage = new Map();
  for (const f of baseResult.findings) {
    const pNum = Number(f.pageNumber) || 1;
    if (!findingsByPage.has(pNum)) findingsByPage.set(pNum, []);
    findingsByPage.get(pNum).push(f);
  }

  const mergedAll = [];
  const unmappedAll = [];
  let seq = baseResult.findings.length;
  let inferenceCalls = 0;
  let windowCount = 0;
  let nerElapsedMs = 0;
  let loadMs = 0;
  let modelId = NER_MODEL_ID;
  let modelSha256 = null;
  let executionProvider = null;
  let pagesProcessed = 0;
  const aggStats = {
    nerRawSpans: 0,
    nerMatchedRulePerson: 0,
    nerSkippedNonPersonOverlap: 0,
    nerSkippedBelowReview: 0,
    nerSkippedGuard: 0,
    nerAddedAuto: 0,
    nerAddedReview: 0,
    nerUnmapped: 0,
  };

  try {
    for (let i = 0; i < pages.length; i += 1) {
      if (signal?.aborted) {
        throw new DOMException('Türkçe NER işlemi iptal edildi.', 'AbortError');
      }
      const page = pages[i];
      const pageNumber = Number(page?.pageNumber) || i + 1;
      const { joinedText, tokenIndex } = buildPageTokenIndex(page);
      const pageRuleFindings = findingsByPage.get(pageNumber) || [];

      if (onProgress) {
        onProgress({
          stage: 'ner_running',
          pageNumber,
          totalPages: pages.length,
          progress: Math.round((i / Math.max(1, pages.length)) * 100),
        });
      }

      if (!joinedText.trim()) {
        for (const rf of pageRuleFindings) {
          mergedAll.push({
            ...rf,
            source: rf.source || 'rule',
            sources: Array.isArray(rf.sources) ? [...rf.sources] : ['rule'],
          });
        }
        continue;
      }

      const nerRes = await nerRunner(joinedText, {
        minScore: 0.0,
        maxContentTokens: options.maxContentTokens,
        overlapTokens: options.overlapTokens,
        modelBaseUrl: options.modelBaseUrl,
        ortBaseUrl: options.ortBaseUrl,
        expectedModelId: options.expectedModelId || NER_MODEL_ID,
        expectedModelSha256: options.expectedModelSha256 || NER_MODEL_SHA256,
        timeoutMs: options.timeoutMs,
        numThreads: options.numThreads,
        signal,
      });

      if (signal?.aborted) {
        throw new DOMException('Türkçe NER işlemi iptal edildi.', 'AbortError');
      }

      pagesProcessed += 1;
      inferenceCalls += Number(nerRes?.inferenceCalls) || 0;
      windowCount += Number(nerRes?.windowCount) || 0;
      nerElapsedMs += Number(nerRes?.elapsedMs) || 0;
      if (nerRes?.modelMeta) {
        modelId = nerRes.modelMeta.modelId || modelId;
        modelSha256 = nerRes.modelMeta.modelSha256 || modelSha256;
        executionProvider = nerRes.modelMeta.executionProvider || executionProvider;
        if (!loadMs && Number.isFinite(nerRes.modelMeta.loadMs)) {
          loadMs = nerRes.modelMeta.loadMs;
        }
      }

      const mergedPage = mergeRuleAndNerPageFindings({
        pageNumber,
        joinedText,
        tokenIndex,
        ruleFindings: pageRuleFindings,
        nerSpans: nerRes?.spans || [],
        autoSelectThreshold,
        reviewThreshold,
        seqStart: seq,
        rejectedKeys,
      });

      seq = mergedPage.nextSeq;
      mergedAll.push(...mergedPage.findings);
      unmappedAll.push(...mergedPage.unmappedFindings);
      for (const k of Object.keys(aggStats)) {
        aggStats[k] += mergedPage.stats[k] || 0;
      }
    }

    if (onProgress) {
      onProgress({
        stage: 'ner_done',
        pageNumber: pages.length,
        totalPages: pages.length,
        progress: 100,
      });
    }

    return {
      findings: mergedAll,
      totalFindings: mergedAll.length,
      categoryCounts: summarizeCategoryCounts(mergedAll),
      unmappedFindings: unmappedAll,
      nerMeta: {
        enabled: true,
        status: 'active',
        message: `Türkçe NER aktif (${pagesProcessed} sayfa, ${inferenceCalls} çıkarım, ${aggStats.nerAddedAuto + aggStats.nerAddedReview} ek kişi önerisi).`,
        modelId,
        modelSha256,
        executionProvider: executionProvider || 'wasm',
        inferenceCalls,
        windowCount,
        nerElapsedMs: Math.round(nerElapsedMs * 100) / 100,
        loadMs: Math.round(loadMs * 100) / 100,
        pagesProcessed,
        fallbackOccurred: false,
        errorCode: null,
        autoSelectThreshold,
        reviewThreshold,
        mergeStats: aggStats,
      },
    };
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
    const code = err?.code || 'NER_ERROR';
    const fallbackMessage =
      NER_ERROR_MESSAGES_TR[code] ||
      'Türkçe NER çalıştırılamadı. Güvenli devam için yalnız kural tabanlı motor kullanıldı.';
    return {
      findings: baseResult.findings.map((rf) => ({
        ...rf,
        source: rf.source || 'rule',
        sources: Array.isArray(rf.sources) ? [...rf.sources] : ['rule'],
      })),
      totalFindings: baseResult.totalFindings,
      categoryCounts: baseResult.categoryCounts,
      unmappedFindings: [],
      nerMeta: {
        enabled: true,
        status: 'fallback_rule_only',
        message: fallbackMessage,
        modelId,
        modelSha256,
        executionProvider,
        inferenceCalls,
        windowCount,
        nerElapsedMs: Math.round(nerElapsedMs * 100) / 100,
        loadMs: Math.round(loadMs * 100) / 100,
        pagesProcessed,
        fallbackOccurred: true,
        errorCode: code,
        mergeStats: null,
      },
    };
  }
}
