import { extractExtension } from './formats';

const latin1Decoder = new TextDecoder('latin1');
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

const MAX_FULL_READ_BYTES = 64 * 1024 * 1024; // 64 MB
const PARTIAL_SLICE_BYTES = 4 * 1024 * 1024; // 4 MB baş + 4 MB son (büyük video/ses için)
const MAX_VALUE_LENGTH = 120;
const MAX_PDF_DECOMPRESSED_STREAMS = 64;
const MAX_INFLATED_STREAM_BYTES = 2 * 1024 * 1024; // 2 MB akış başı üst sınır

const PDF_INFO_KEYS = [
  'Author',
  'Creator',
  'Producer',
  'Title',
  'Subject',
  'Keywords',
  'CreationDate',
  'ModDate',
  'Trapped',
  'Company',
  'Manager',
  'SourceModified',
];

const PDF_INFO_KEY_SET = new Set(PDF_INFO_KEYS);

const PDF_INFO_LABELS = {
  Author: 'Yazar (Author)',
  Creator: 'Oluşturan Uygulama (Creator)',
  Producer: 'PDF Üreticisi (Producer)',
  Title: 'Belge Başlığı (Title)',
  Subject: 'Konu (Subject)',
  Keywords: 'Anahtar Kelimeler (Keywords)',
  CreationDate: 'Oluşturma Tarihi',
  ModDate: 'Değişiklik Tarihi',
  Trapped: 'Baskı Bayrağı (Trapped)',
  Company: 'Kurum / Şirket (Company)',
  Manager: 'Yönetici (Manager)',
  SourceModified: 'Kaynak Değişiklik Tarihi',
};

const TIFF_IFD0_TAGS = {
  0x010e: { key: 'ImageDescription', label: 'Görsel Açıklaması', risk: 'R2' },
  0x010f: { key: 'Make', label: 'Cihaz Markası (EXIF)', risk: 'R2' },
  0x0110: { key: 'Model', label: 'Cihaz Modeli (EXIF)', risk: 'R2' },
  0x0131: { key: 'Software', label: 'Yazılım / Sürüm (EXIF)', risk: 'R2' },
  0x0132: { key: 'DateTime', label: 'Çekim / Düzenleme Tarihi', risk: 'R2' },
  0x013b: { key: 'Artist', label: 'Sanatçı / Yazar (EXIF)', risk: 'R3' },
  0x8298: { key: 'Copyright', label: 'Telif Hakkı (EXIF)', risk: 'R2' },
};

const TIFF_EXIF_TAGS = {
  0x9003: { key: 'DateTimeOriginal', label: 'Orijinal Çekim Tarihi', risk: 'R2' },
  0x9004: { key: 'DateTimeDigitized', label: 'Dijitalleştirme Tarihi', risk: 'R2' },
  0x9286: { key: 'UserComment', label: 'Kullanıcı Notu (EXIF)', risk: 'R2' },
  0xa430: { key: 'CameraOwnerName', label: 'Kamera Sahibi', risk: 'R3' },
  0xa431: { key: 'BodySerialNumber', label: 'Cihaz Seri Numarası', risk: 'R3' },
  0xa434: { key: 'LensModel', label: 'Lens Modeli', risk: 'R1' },
};

const XMP_TAG_SPECS = [
  { tag: 'dc:creator', label: 'XMP Yazar (dc:creator)', risk: 'R3' },
  { tag: 'dc:title', label: 'XMP Başlık (dc:title)', risk: 'R2' },
  { tag: 'dc:description', label: 'XMP Açıklama (dc:description)', risk: 'R2' },
  { tag: 'xmp:CreatorTool', label: 'XMP Oluşturan Araç', risk: 'R2' },
  { tag: 'xmp:CreateDate', label: 'XMP Oluşturma Tarihi', risk: 'R2' },
  { tag: 'xmp:ModifyDate', label: 'XMP Değişiklik Tarihi', risk: 'R2' },
  { tag: 'pdf:Producer', label: 'XMP PDF Üreticisi', risk: 'R2' },
  { tag: 'pdf:Keywords', label: 'XMP Anahtar Kelimeler', risk: 'R2' },
  { tag: 'xmpMM:DocumentID', label: 'XMP Belge Kimliği', risk: 'R1' },
  { tag: 'xmpMM:InstanceID', label: 'XMP Örnek Kimliği', risk: 'R1' },
  { tag: 'photoshop:AuthorsPosition', label: 'XMP Yazar Unvanı', risk: 'R3' },
];

const ID3_FRAME_LABELS = {
  TIT2: { label: 'ID3 Parça Başlığı', risk: 'R2' },
  TPE1: { label: 'ID3 Sanatçı', risk: 'R2' },
  TALB: { label: 'ID3 Albüm', risk: 'R1' },
  TDRC: { label: 'ID3 Kayıt Tarihi', risk: 'R1' },
  TSSE: { label: 'ID3 Kodlayıcı Yazılım', risk: 'R1' },
  COMM: { label: 'ID3 Yorum', risk: 'R2' },
};

function sanitizePreviewValue(value) {
  if (value === null || value === undefined) return '';
  const cleaned = String(value)
    .split('\0')
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= MAX_VALUE_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_VALUE_LENGTH - 1)}…`;
}

function hasPersonalLeakPattern(text) {
  if (!text) return false;
  return (
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text) ||
    /[A-Za-z]:\\Users\\/i.test(text) ||
    /\/Users\/[^/\s]+/i.test(text) ||
    /\/home\/[^/\s]+/i.test(text)
  );
}

function readUint16(bytes, offset, littleEndian) {
  if (offset < 0 || offset + 2 > bytes.length) return 0;
  return littleEndian
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32(bytes, offset, littleEndian) {
  if (offset < 0 || offset + 4 > bytes.length) return 0;
  if (littleEndian) {
    return (
      (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
      0
    );
  }
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readAscii(bytes, start, length) {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(bytes.length, safeStart + Math.max(0, length));
  return latin1Decoder.decode(bytes.subarray(safeStart, safeEnd));
}

function matchesSignature(bytes, offset, signature) {
  if (offset < 0 || offset + signature.length > bytes.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

export function detectBinaryFormat(bytes, { fileName = '', mimeType = '' } = {}) {
  if (bytes && bytes.length >= 4) {
    // PDF: %PDF-
    if (matchesSignature(bytes, 0, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
      return 'pdf';
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'jpeg';
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (matchesSignature(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      return 'png';
    }
    // WebP: RIFF....WEBP
    if (
      bytes.length >= 12 &&
      readAscii(bytes, 0, 4) === 'RIFF' &&
      readAscii(bytes, 8, 4) === 'WEBP'
    ) {
      return 'webp';
    }
    // ISO BMFF (HEIC/HEIF/AVIF/MP4/MOV/M4A)
    if (bytes.length >= 12 && readAscii(bytes, 4, 4) === 'ftyp') {
      const brand = readAscii(bytes, 8, 4).toLowerCase();
      if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'avif', 'avis'].includes(brand)) {
        return 'heif';
      }
      return 'mp4';
    }
    // MP3 with ID3 header
    if (readAscii(bytes, 0, 3) === 'ID3') {
      return 'mp3';
    }
  }

  const lowerMime = (mimeType || '').toLowerCase();
  const ext = extractExtension(fileName);
  if (lowerMime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (lowerMime === 'image/jpeg' || ext === 'jpg' || ext === 'jpeg') return 'jpeg';
  if (lowerMime === 'image/png' || ext === 'png') return 'png';
  if (lowerMime === 'image/webp' || ext === 'webp') return 'webp';
  if (
    lowerMime === 'image/heic' ||
    lowerMime === 'image/heif' ||
    lowerMime === 'image/avif' ||
    ext === 'heic' ||
    ext === 'heif' ||
    ext === 'avif'
  ) {
    return 'heif';
  }
  if (
    lowerMime === 'video/mp4' ||
    lowerMime === 'video/quicktime' ||
    lowerMime === 'audio/mp4' ||
    lowerMime === 'audio/x-m4a' ||
    ext === 'mp4' ||
    ext === 'mov' ||
    ext === 'm4a'
  ) {
    return 'mp4';
  }
  if (lowerMime === 'audio/mpeg' || ext === 'mp3') return 'mp3';
  return 'other';
}

function decodeUtf16Be(bytes) {
  const chars = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    chars.push(String.fromCharCode((bytes[i] << 8) | bytes[i + 1]));
  }
  return chars.join('');
}

function decodePdfLiteralString(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 'n') {
        out.push(0x0a);
        i += 1;
      } else if (next === 'r') {
        out.push(0x0d);
        i += 1;
      } else if (next === 't') {
        out.push(0x09);
        i += 1;
      } else if (next === 'b') {
        out.push(0x08);
        i += 1;
      } else if (next === 'f') {
        out.push(0x0c);
        i += 1;
      } else if (next === '(' || next === ')' || next === '\\') {
        out.push(next.charCodeAt(0));
        i += 1;
      } else if (/[0-7]/.test(next)) {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
        out.push(parseInt(oct, 8) & 0xff);
        i += oct.length;
      } else {
        out.push(next.charCodeAt(0));
        i += 1;
      }
    } else {
      out.push(ch.charCodeAt(0) & 0xff);
    }
  }
  const arr = new Uint8Array(out);
  if (arr.length >= 2 && arr[0] === 0xfe && arr[1] === 0xff) {
    return decodeUtf16Be(arr.subarray(2));
  }
  return utf8Decoder.decode(arr);
}

function decodePdfHexString(hexRaw) {
  const cleaned = hexRaw.replace(/\s+/g, '');
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const arr = new Uint8Array(padded.length / 2);
  for (let i = 0; i < arr.length; i += 1) {
    const parsed = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
    arr[i] = Number.isNaN(parsed) ? 0 : parsed;
  }
  if (arr.length >= 2 && arr[0] === 0xfe && arr[1] === 0xff) {
    return decodeUtf16Be(arr.subarray(2));
  }
  return utf8Decoder.decode(arr);
}

function extractBalancedPdfDictWithRange(text, startIndex, maxChars = 0) {
  const openIdx = text.indexOf('<<', startIndex);
  if (openIdx === -1) return null;
  let depth = 0;
  let inParens = 0;
  let escaped = false;
  const limit = maxChars > 0 ? Math.min(text.length - 1, openIdx + maxChars) : text.length - 1;

  for (let i = openIdx; i < limit; i += 1) {
    const ch = text[i];
    if (inParens > 0) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '(') {
        inParens += 1;
      } else if (ch === ')') {
        inParens -= 1;
      }
      continue;
    }

    if (ch === '(') {
      inParens = 1;
      continue;
    }
    if (ch === '<' && text[i + 1] === '<') {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === '>' && text[i + 1] === '>') {
      depth -= 1;
      i += 1;
      if (depth === 0) {
        return {
          dict: text.slice(openIdx, i + 1),
          start: openIdx,
          end: i + 1,
        };
      }
    }
  }
  return null;
}

function extractBalancedPdfDict(text, startIndex) {
  const range = extractBalancedPdfDictWithRange(text, startIndex);
  return range ? range.dict : '';
}

function parsePdfInfoDictionary(dictText) {
  const entries = [];
  if (!dictText) return entries;

  const keyRegex = /\/([A-Za-z][A-Za-z0-9_.-]*)\s*/g;
  let match;
  while ((match = keyRegex.exec(dictText)) !== null) {
    const key = match[1];
    let pos = keyRegex.lastIndex;
    if (pos >= dictText.length) break;

    let decodedValue = '';
    const first = dictText[pos];

    if (first === '(') {
      let depth = 1;
      let escaped = false;
      let end = pos + 1;
      while (end < dictText.length && depth > 0) {
        const ch = dictText[end];
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '(') {
          depth += 1;
        } else if (ch === ')') {
          depth -= 1;
        }
        end += 1;
      }
      const rawLiteral = dictText.slice(pos + 1, Math.max(pos + 1, end - 1));
      decodedValue = decodePdfLiteralString(rawLiteral);
      keyRegex.lastIndex = end;
    } else if (first === '<' && dictText[pos + 1] !== '<') {
      const end = dictText.indexOf('>', pos + 1);
      if (end !== -1) {
        decodedValue = decodePdfHexString(dictText.slice(pos + 1, end));
        keyRegex.lastIndex = end + 1;
      }
    } else if (first === '/') {
      const nameMatch = dictText.slice(pos + 1).match(/^[^\s/<>()[\]{}]+/);
      if (nameMatch) {
        decodedValue = nameMatch[0];
        keyRegex.lastIndex = pos + 1 + nameMatch[0].length;
      }
    } else {
      continue;
    }

    const preview = sanitizePreviewValue(decodedValue);
    if (preview) {
      entries.push({ key, value: preview });
    }
  }

  return entries;
}

function extractXmpFindings(xmlText, findings, seenKeys) {
  if (!xmlText) return false;
  let foundAny = false;

  for (const spec of XMP_TAG_SPECS) {
    const escapedTag = spec.tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const elementRegex = new RegExp(
      `<${escapedTag}[^>]*>([\\s\\S]*?)<\\/${escapedTag}>`,
      'i'
    );
    const attrRegex = new RegExp(`${escapedTag}\\s*=\\s*["']([^"']+)["']`, 'i');

    const elementMatch = xmlText.match(elementRegex);
    let rawVal = '';
    if (elementMatch) {
      rawVal = elementMatch[1].replace(/<[^>]+>/g, ' ');
    } else {
      const attrMatch = xmlText.match(attrRegex);
      if (attrMatch) {
        rawVal = attrMatch[1];
      }
    }

    const preview = sanitizePreviewValue(rawVal);
    if (preview) {
      foundAny = true;
      const dedupeKey = `xmp:${spec.tag}`;
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.add(dedupeKey);
        const risk =
          spec.risk === 'R3' || hasPersonalLeakPattern(preview) ? 'R3' : spec.risk;
        findings.push({
          category: 'xmp',
          key: spec.tag,
          label: spec.label,
          value: preview,
          risk,
        });
      }
    }
  }

  if (!foundAny && !seenKeys.has('xmp:packet')) {
    seenKeys.add('xmp:packet');
    findings.push({
      category: 'xmp',
      key: 'XMP',
      label: 'Gömülü XMP Üst Veri Paketi',
      value: 'XML/XMP akışı tespit edildi',
      risk: 'R2',
    });
  }

  return true;
}

function readTiffTagString(bytes, tiffStart, valueOffset, count, type, littleEndian) {
  if (count <= 0) return '';
  if (type === 2) {
    // ASCII
    const len = Math.min(count, 256);
    if (tiffStart + valueOffset + len > bytes.length) return '';
    return sanitizePreviewValue(readAscii(bytes, tiffStart + valueOffset, len));
  }
  if (type === 7) {
    // UNDEFINED (e.g. UserComment)
    const len = Math.min(count, 256);
    if (tiffStart + valueOffset + len > bytes.length) return '';
    const slice = bytes.subarray(tiffStart + valueOffset, tiffStart + valueOffset + len);
    const prefix = readAscii(slice, 0, Math.min(8, slice.length));
    const payload = prefix.startsWith('ASCII') ? slice.subarray(8) : slice;
    return sanitizePreviewValue(utf8Decoder.decode(payload));
  }
  if (type === 3 && count === 1) {
    return String(readUint16(bytes, tiffStart + valueOffset, littleEndian));
  }
  if (type === 4 && count === 1) {
    return String(readUint32(bytes, tiffStart + valueOffset, littleEndian));
  }
  return '';
}

function readTiffRationals(bytes, tiffStart, valueOffset, count, littleEndian) {
  const result = [];
  const base = tiffStart + valueOffset;
  for (let i = 0; i < count; i += 1) {
    const pos = base + i * 8;
    if (pos + 8 > bytes.length) break;
    const num = readUint32(bytes, pos, littleEndian);
    const den = readUint32(bytes, pos + 4, littleEndian);
    result.push(den === 0 ? 0 : num / den);
  }
  return result;
}

function formatGpsCoordinate(dms, ref) {
  if (!Array.isArray(dms) || dms.length < 3) return '';
  const decimal = dms[0] + dms[1] / 60 + dms[2] / 3600;
  if (!Number.isFinite(decimal)) return '';
  const signed = ref === 'S' || ref === 'W' ? -decimal : decimal;
  return `${signed.toFixed(5)}° (${ref || '?'})`;
}

function parseTiffExifBlock(bytes, tiffStart, findings, seenKeys) {
  if (tiffStart + 8 > bytes.length) return { hasExif: false, hasGps: false };

  const byteOrder = readAscii(bytes, tiffStart, 2);
  if (byteOrder !== 'II' && byteOrder !== 'MM') {
    return { hasExif: false, hasGps: false };
  }
  const littleEndian = byteOrder === 'II';
  const magic = readUint16(bytes, tiffStart + 2, littleEndian);
  if (magic !== 42) {
    return { hasExif: false, hasGps: false };
  }

  const ifd0RelOffset = readUint32(bytes, tiffStart + 4, littleEndian);
  const parseIfd = (relOffset, tagMap, onSpecialTag) => {
    const ifdPos = tiffStart + relOffset;
    if (relOffset === 0 || ifdPos + 2 > bytes.length) return;
    const entryCount = Math.min(readUint16(bytes, ifdPos, littleEndian), 128);

    for (let i = 0; i < entryCount; i += 1) {
      const entryPos = ifdPos + 2 + i * 12;
      if (entryPos + 12 > bytes.length) break;

      const tagId = readUint16(bytes, entryPos, littleEndian);
      const type = readUint16(bytes, entryPos + 2, littleEndian);
      const count = readUint32(bytes, entryPos + 4, littleEndian);
      const typeSizeMap = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
      const byteLength = (typeSizeMap[type] || 1) * count;
      const valueRelOffset =
        byteLength <= 4
          ? entryPos + 8 - tiffStart
          : readUint32(bytes, entryPos + 8, littleEndian);

      if (onSpecialTag) {
        onSpecialTag(tagId, type, count, valueRelOffset, entryPos);
      }

      const spec = tagMap?.[tagId];
      if (spec) {
        const value = readTiffTagString(bytes, tiffStart, valueRelOffset, count, type, littleEndian);
        if (value) {
          const dedupeKey = `exif:${spec.key}`;
          if (!seenKeys.has(dedupeKey)) {
            seenKeys.add(dedupeKey);
            findings.push({
              category: 'exif',
              key: spec.key,
              label: spec.label,
              value,
              risk: hasPersonalLeakPattern(value) ? 'R3' : spec.risk,
            });
          }
        }
      }
    }
  };

  let exifSubIfdOffset = 0;
  let gpsSubIfdOffset = 0;

  parseIfd(ifd0RelOffset, TIFF_IFD0_TAGS, (tagId, _type, _count, _valOff, entryPos) => {
    if (tagId === 0x8769) {
      exifSubIfdOffset = readUint32(bytes, entryPos + 8, littleEndian);
    } else if (tagId === 0x8825) {
      gpsSubIfdOffset = readUint32(bytes, entryPos + 8, littleEndian);
    }
  });

  if (exifSubIfdOffset > 0) {
    parseIfd(exifSubIfdOffset, TIFF_EXIF_TAGS);
  }

  let hasGps = false;
  if (gpsSubIfdOffset > 0) {
    let latRef = '';
    let lonRef = '';
    let latDms = null;
    let lonDms = null;
    let gpsTagCount = 0;

    parseIfd(gpsSubIfdOffset, null, (tagId, type, count, valueRelOffset) => {
      gpsTagCount += 1;
      if (tagId === 0x0001) {
        latRef = readTiffTagString(bytes, tiffStart, valueRelOffset, count, type, littleEndian);
      } else if (tagId === 0x0002 && type === 5) {
        latDms = readTiffRationals(bytes, tiffStart, valueRelOffset, Math.min(count, 3), littleEndian);
      } else if (tagId === 0x0003) {
        lonRef = readTiffTagString(bytes, tiffStart, valueRelOffset, count, type, littleEndian);
      } else if (tagId === 0x0004 && type === 5) {
        lonDms = readTiffRationals(bytes, tiffStart, valueRelOffset, Math.min(count, 3), littleEndian);
      }
    });

    if (gpsTagCount > 0) {
      hasGps = true;
      const latStr = formatGpsCoordinate(latDms, latRef);
      const lonStr = formatGpsCoordinate(lonDms, lonRef);
      const coords = latStr && lonStr ? `${latStr}, ${lonStr}` : `${gpsTagCount} GPS etiketi tespit edildi`;
      if (!seenKeys.has('gps:coordinates')) {
        seenKeys.add('gps:coordinates');
        findings.push({
          category: 'gps',
          key: 'GPSCoordinates',
          label: 'GPS Konum Verisi (EXIF)',
          value: coords,
          risk: 'R3',
        });
      }
    }
  }

  const hasExif = true;
  if (findings.every((item) => item.category !== 'exif' && item.category !== 'gps')) {
    if (!seenKeys.has('exif:header')) {
      seenKeys.add('exif:header');
      findings.push({
        category: 'exif',
        key: 'EXIF',
        label: 'EXIF Üst Veri Bloğu',
        value: 'TIFF/EXIF başlığı mevcut',
        risk: 'R2',
      });
    }
  }

  return { hasExif, hasGps };
}

async function inflatePdfFlateStream(compressedBytes) {
  if (
    typeof DecompressionStream !== 'function' ||
    !(compressedBytes instanceof Uint8Array) ||
    compressedBytes.byteLength === 0
  ) {
    return null;
  }

  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    const chunks = [];
    let totalBytes = 0;

    const readPromise = (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            if (totalBytes + value.byteLength > MAX_INFLATED_STREAM_BYTES) {
              const remaining = MAX_INFLATED_STREAM_BYTES - totalBytes;
              if (remaining > 0) {
                chunks.push(value.subarray(0, remaining));
                totalBytes += remaining;
              }
              await reader.cancel().catch(() => {});
              break;
            }
            chunks.push(value);
            totalBytes += value.byteLength;
          }
        }
      } catch {
        // Bozuk akış veya zlib EOF sonrası fazlalık baytları sessizce tolere et
      }
    })();

    const writePromise = (async () => {
      try {
        await writer.write(compressedBytes);
        await writer.close();
      } catch {
        // Akış kapatma/yazma hatalarında istisna fırlatma
      }
    })();

    await Promise.all([writePromise, readPromise]);

    if (totalBytes === 0) {
      return null;
    }

    const out = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

function findEnclosingPdfStreamDict(text, matchIdx) {
  const lookbackStart = Math.max(0, matchIdx - 8192);
  const prefix = text.slice(lookbackStart, matchIdx);

  const objHeaderRegex = /(?:^|[\r\n\s])\d+\s+\d+\s+obj\b/g;
  let lastObjEnd = -1;
  let objMatch;
  while ((objMatch = objHeaderRegex.exec(prefix)) !== null) {
    lastObjEnd = lookbackStart + objMatch.index + objMatch[0].length;
  }

  if (lastObjEnd !== -1) {
    const range = extractBalancedPdfDictWithRange(text, lastObjEnd, 65536);
    if (range && matchIdx >= range.start && matchIdx < range.end) {
      return range;
    }
  }

  let searchPos = matchIdx;
  while (searchPos >= lookbackStart) {
    const openIdx = text.lastIndexOf('<<', searchPos);
    if (openIdx === -1 || openIdx < lookbackStart) break;
    const range = extractBalancedPdfDictWithRange(text, openIdx, 65536);
    if (range && matchIdx >= range.start && matchIdx < range.end) {
      return range;
    }
    searchPos = openIdx - 1;
  }

  return null;
}

function extractPdfStreamSlice(bytes, text, dictRange) {
  const afterDict = text.slice(dictRange.end, dictRange.end + 64);
  const streamMatch = afterDict.match(/^\s*stream(\r\n|\n|\r)/);
  if (!streamMatch) return null;

  const dataStart = dictRange.end + streamMatch[0].length;
  if (dataStart >= bytes.length) return null;

  // Doğrudan tamsayı /Length verilmişse ve ardından endstream geliyorsa kesin dilimi kullan
  const lengthMatch = dictRange.dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)\b/);
  if (lengthMatch) {
    const declaredLen = parseInt(lengthMatch[1], 10);
    if (
      Number.isFinite(declaredLen) &&
      declaredLen > 0 &&
      dataStart + declaredLen <= bytes.length
    ) {
      const tailCheck = text.slice(dataStart + declaredLen, dataStart + declaredLen + 32);
      if (/^\s*endstream\b/.test(tailCheck)) {
        return bytes.subarray(dataStart, dataStart + declaredLen);
      }
    }
  }

  const endStreamIdx = text.indexOf('endstream', dataStart);
  if (endStreamIdx === -1 || endStreamIdx <= dataStart) return null;

  let dataEnd = endStreamIdx;
  if (dataEnd >= dataStart + 2 && bytes[dataEnd - 2] === 0x0d && bytes[dataEnd - 1] === 0x0a) {
    dataEnd -= 2;
  } else if (
    dataEnd >= dataStart + 1 &&
    (bytes[dataEnd - 1] === 0x0a || bytes[dataEnd - 1] === 0x0d)
  ) {
    dataEnd -= 1;
  }

  return dataEnd > dataStart ? bytes.subarray(dataStart, dataEnd) : null;
}

function parsePdfObjStmObjects(dictText, streamText) {
  const nMatch = dictText.match(/\/N\s+(\d+)\b/);
  const firstMatch = dictText.match(/\/First\s+(\d+)\b/);
  if (!nMatch || !firstMatch) return [];

  const count = parseInt(nMatch[1], 10);
  const firstOffset = parseInt(firstMatch[1], 10);
  if (
    !Number.isFinite(count) ||
    count <= 0 ||
    !Number.isFinite(firstOffset) ||
    firstOffset < 0 ||
    firstOffset > streamText.length
  ) {
    return [];
  }

  const headerTokens = streamText.slice(0, firstOffset).match(/\d+/g);
  if (!headerTokens || headerTokens.length < 2) return [];

  const pairCount = Math.min(count, Math.floor(headerTokens.length / 2));
  const entries = [];
  for (let i = 0; i < pairCount; i += 1) {
    const objNum = parseInt(headerTokens[i * 2], 10);
    const relOffset = parseInt(headerTokens[i * 2 + 1], 10);
    if (Number.isFinite(objNum) && Number.isFinite(relOffset) && relOffset >= 0) {
      entries.push({ objNum, absOffset: firstOffset + relOffset });
    }
  }

  entries.sort((a, b) => a.absOffset - b.absOffset);

  const objects = [];
  for (let i = 0; i < entries.length; i += 1) {
    const start = entries[i].absOffset;
    if (start >= streamText.length) continue;
    const end =
      i + 1 < entries.length
        ? Math.min(streamText.length, entries[i + 1].absOffset)
        : streamText.length;
    if (end <= start) continue;
    objects.push({
      objNum: entries[i].objNum,
      body: streamText.slice(start, end),
    });
  }

  return objects;
}

function isLikelyPdfInfoCandidateDict(dictText) {
  if (!dictText) return false;
  return !/\/(?:Type|Subtype|Parent|Kids|Dest|MediaBox|CropBox|Resources|BaseFont|FontDescriptor|Rect|Annots|Contents|BBox|Matrix|XObject|ExtGState|First|Last|Next|Prev)\b/.test(
    dictText
  );
}

function extractTopLevelPdfDicts(sourceText) {
  const dicts = [];
  let pos = 0;
  while (pos < sourceText.length) {
    const range = extractBalancedPdfDictWithRange(sourceText, pos, 65536);
    if (!range) break;
    dicts.push(range.dict);
    pos = range.end;
  }
  return dicts;
}

function scanPdfStructuralMarkers(sourceText, findings, seenKeys) {
  if (/\/EmbeddedFiles\b/.test(sourceText) && !seenKeys.has('pdf-structure:EmbeddedFiles')) {
    seenKeys.add('pdf-structure:EmbeddedFiles');
    findings.push({
      category: 'pdf-structure',
      key: 'EmbeddedFiles',
      label: 'Gömülü Dosya Eki (/EmbeddedFiles)',
      value: 'PDF içinde gömülü ek dosya referansı tespit edildi',
      risk: 'R2',
    });
  }

  if (/\/(?:JavaScript|JS)\b/.test(sourceText) && !seenKeys.has('pdf-structure:JavaScript')) {
    seenKeys.add('pdf-structure:JavaScript');
    findings.push({
      category: 'pdf-structure',
      key: 'JavaScript',
      label: 'Gömülü Betik (/JavaScript)',
      value: 'PDF içinde çalıştırılabilir betik referansı tespit edildi',
      risk: 'R3',
    });
  }

  if (/\/PieceInfo\b/.test(sourceText) && !seenKeys.has('pdf-structure:PieceInfo')) {
    seenKeys.add('pdf-structure:PieceInfo');
    findings.push({
      category: 'pdf-structure',
      key: 'PieceInfo',
      label: 'Uygulamaya Özel Katman (/PieceInfo)',
      value: 'Düzenleyici uygulamaya ait özel veri katmanı mevcut',
      risk: 'R1',
    });
  }
}

function scanPdfXmpText(sourceText, findings, seenKeys) {
  let hasXmp = false;
  const xmpMatches = sourceText.match(/<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/gi);
  if (xmpMatches && xmpMatches.length > 0) {
    for (const packet of xmpMatches) {
      if (extractXmpFindings(packet, findings, seenKeys)) {
        hasXmp = true;
      }
    }
    return hasXmp;
  }

  const rdfMatch = sourceText.match(/<rdf:RDF[\s\S]*?<\/rdf:RDF>/i);
  if (rdfMatch) {
    return extractXmpFindings(rdfMatch[0], findings, seenKeys);
  }

  return false;
}

function createPdfInspectionState(bytes) {
  const findings = [];
  const seenKeys = new Set();
  const text = latin1Decoder.decode(bytes);

  const versionMatch = text.match(/%PDF-(\d+\.\d+)/);
  const pdfVersion = versionMatch ? versionMatch[1] : null;

  // %%EOF işaretçilerini say (Abo Hasan vd., 2026: artımlı güncelleme katman analizi)
  const lineStartEofs = text.match(/(?:^|[\r\n])%%EOF(?=\s|$)/g);
  const fallbackEofs = text.match(/%%EOF/g);
  const eofCount = lineStartEofs ? lineStartEofs.length : fallbackEofs ? fallbackEofs.length : 0;
  const incrementalUpdateCount = Math.max(0, eofCount - 1);

  if (incrementalUpdateCount > 0) {
    findings.push({
      category: 'pdf-incremental',
      key: 'IncrementalUpdates',
      label: 'Artımlı Güncelleme Katmanı (%%EOF)',
      value: `${incrementalUpdateCount} ek revizyon (${eofCount} %%EOF işaretçisi — önceki değişiklikler kurtarılabilir)`,
      risk: 'R3',
    });
  }

  // /Info dolaylı referanslarını topla (tüm revizyonlar ve XRef akışları dahil)
  const infoObjectRefs = new Set();
  const infoObjectNums = new Set();
  const infoRefRegex = /\/Info\s+(\d+)\s+(\d+)\s+R/g;
  let refMatch;
  while ((refMatch = infoRefRegex.exec(text)) !== null) {
    infoObjectRefs.add(`${refMatch[1]} ${refMatch[2]}`);
    if (refMatch[2] === '0') {
      infoObjectNums.add(parseInt(refMatch[1], 10));
    }
  }

  const infoDicts = [];
  for (const ref of infoObjectRefs) {
    const [objNum, genNum] = ref.split(' ');
    const objRegex = new RegExp(`(?:^|[\\r\\n\\s])${objNum}\\s+${genNum}\\s+obj\\b`, 'g');
    let objMatch;
    while ((objMatch = objRegex.exec(text)) !== null) {
      const dict = extractBalancedPdfDict(text, objMatch.index + objMatch[0].length);
      if (dict) infoDicts.push(dict);
    }
  }

  // Doğrudan satır içi /Info << ... >> sözlüklerini de kontrol et
  const inlineInfoRegex = /\/Info\s*<</g;
  let inlineMatch;
  while ((inlineMatch = inlineInfoRegex.exec(text)) !== null) {
    const dict = extractBalancedPdfDict(text, inlineMatch.index + 5);
    if (dict) infoDicts.push(dict);
  }

  let infoFieldCount = 0;
  const addInfoEntry = (key, value) => {
    const dedupeKey = `pdf-info:${key}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    infoFieldCount += 1;

    let risk = 'R2';
    if (key === 'Author' || key === 'Manager' || key === 'Company' || hasPersonalLeakPattern(value)) {
      risk = 'R3';
    } else if (key === 'Trapped') {
      risk = 'R1';
    }

    findings.push({
      category: 'pdf-info',
      key,
      label: PDF_INFO_LABELS[key] || `PDF Üst Veri (${key})`,
      value,
      risk,
    });
  };

  for (const dict of infoDicts) {
    const parsedEntries = parsePdfInfoDictionary(dict);
    for (const entry of parsedEntries) {
      addInfoEntry(entry.key, entry.value);
    }
  }

  // XMP üst veri akışları (<x:xmpmeta ...> veya <rdf:RDF ...>)
  let hasXmp = scanPdfXmpText(text, findings, seenKeys);

  // Yapısal gizlilik / güvenlik kalıntıları
  scanPdfStructuralMarkers(text, findings, seenKeys);

  return {
    text,
    findings,
    seenKeys,
    infoObjectNums,
    pdfVersion,
    eofCount,
    incrementalUpdateCount,
    getInfoFieldCount: () => infoFieldCount,
    getHasXmp: () => hasXmp,
    setHasXmp: (value) => {
      if (value) hasXmp = true;
    },
    addInfoEntry,
  };
}

function runPdfLooseFallback(state) {
  // Bazı PDF'lerde Info nesnesi doğrudan trailer'da çözümlenemese dahi açık anahtarları tara
  if (state.getInfoFieldCount() === 0) {
    const looseKeyRegex = new RegExp(
      `\\/(${PDF_INFO_KEYS.join('|')})\\s*(?:\\(([^()]{1,200})\\)|<([0-9A-Fa-f\\s]{2,400})>)`,
      'g'
    );
    let looseMatch;
    while ((looseMatch = looseKeyRegex.exec(state.text)) !== null) {
      const key = looseMatch[1];
      const rawValue =
        looseMatch[2] !== undefined
          ? decodePdfLiteralString(looseMatch[2])
          : decodePdfHexString(looseMatch[3]);
      const preview = sanitizePreviewValue(rawValue);
      if (preview) {
        state.addInfoEntry(key, preview);
      }
    }
  }
}

async function inspectCompressedPdfStreams(bytes, state) {
  const { text, findings, seenKeys, infoObjectNums, addInfoEntry } = state;
  const streamTypeRegex = /\/Type\s*\/(ObjStm|Metadata)\b/g;
  const seenDictStarts = new Set();
  const candidateObjStmDicts = [];
  let processedStreams = 0;
  let match;

  while (
    processedStreams < MAX_PDF_DECOMPRESSED_STREAMS &&
    (match = streamTypeRegex.exec(text)) !== null
  ) {
    const streamType = match[1];
    const dictRange = findEnclosingPdfStreamDict(text, match.index);
    if (!dictRange || seenDictStarts.has(dictRange.start)) continue;
    seenDictStarts.add(dictRange.start);

    const hasFilter = /\/Filter\b/.test(dictRange.dict);
    const isFlateOnly = /\/Filter\s*(?:\/FlateDecode\b|\[\s*\/FlateDecode\s*\])/.test(
      dictRange.dict
    );

    if (streamType === 'Metadata' && !isFlateOnly) {
      continue;
    }
    if (streamType === 'ObjStm' && hasFilter && !isFlateOnly) {
      continue;
    }

    const rawSlice = extractPdfStreamSlice(bytes, text, dictRange);
    if (!rawSlice || rawSlice.byteLength === 0) continue;

    processedStreams += 1;
    const decodedBytes = isFlateOnly ? await inflatePdfFlateStream(rawSlice) : rawSlice;
    if (!decodedBytes || decodedBytes.byteLength === 0) continue;

    if (streamType === 'Metadata') {
      const xmlText = utf8Decoder.decode(decodedBytes);
      if (scanPdfXmpText(xmlText, findings, seenKeys)) {
        state.setHasXmp(true);
      } else if (xmlText.trim().length > 0 && extractXmpFindings(xmlText, findings, seenKeys)) {
        state.setHasXmp(true);
      }
      continue;
    }

    // PDF 1.5+ /ObjStm (sıkıştırılmış nesne akışı) ayrıştırma
    const streamText = latin1Decoder.decode(decodedBytes);

    if (scanPdfXmpText(streamText, findings, seenKeys)) {
      state.setHasXmp(true);
    }
    scanPdfStructuralMarkers(streamText, findings, seenKeys);

    const objects = parsePdfObjStmObjects(dictRange.dict, streamText);
    if (objects.length > 0) {
      for (const obj of objects) {
        if (infoObjectNums.has(obj.objNum)) {
          const infoDict = extractBalancedPdfDict(obj.body, 0);
          if (infoDict) {
            for (const entry of parsePdfInfoDictionary(infoDict)) {
              addInfoEntry(entry.key, entry.value);
            }
          }
        } else {
          const dict = extractBalancedPdfDict(obj.body, 0);
          if (dict) candidateObjStmDicts.push(dict);
        }
      }
    } else {
      for (const dict of extractTopLevelPdfDicts(streamText)) {
        candidateObjStmDicts.push(dict);
      }
    }
  }

  // /Info referansı açıkça bulunamadıysa yapısal olmayan /ObjStm sözlüklerinde bilinen Info anahtarlarını tara
  if (state.getInfoFieldCount() === 0 && candidateObjStmDicts.length > 0) {
    for (const dict of candidateObjStmDicts) {
      if (!isLikelyPdfInfoCandidateDict(dict)) continue;
      for (const entry of parsePdfInfoDictionary(dict)) {
        if (PDF_INFO_KEY_SET.has(entry.key)) {
          addInfoEntry(entry.key, entry.value);
        }
      }
    }
  }
}

function buildPdfInspectionResult(state) {
  return {
    supported: true,
    format: 'pdf',
    findings: state.findings,
    meta: {
      hasGps: false,
      hasExif: false,
      hasXmp: state.getHasXmp(),
      pdfVersion: state.pdfVersion,
      eofCount: state.eofCount,
      incrementalUpdateCount: state.incrementalUpdateCount,
      infoFieldCount: state.getInfoFieldCount(),
    },
  };
}

function inspectPdfBytesSync(bytes) {
  const state = createPdfInspectionState(bytes);
  runPdfLooseFallback(state);
  return buildPdfInspectionResult(state);
}

async function inspectPdfBytes(bytes) {
  const state = createPdfInspectionState(bytes);
  await inspectCompressedPdfStreams(bytes, state);
  runPdfLooseFallback(state);
  return buildPdfInspectionResult(state);
}

function inspectJpegBytes(bytes) {
  const findings = [];
  const seenKeys = new Set();
  let hasExif = false;
  let hasGps = false;
  let hasXmp = false;

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset];
    offset += 1;

    // SOS (0xDA) veya EOI (0xD9) sonrası görsel veri akışı başlar
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers (RST0..RST7, TEM)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;

    if (offset + 2 > bytes.length) break;
    const segmentLength = readUint16(bytes, offset, false);
    if (segmentLength < 2) break;

    const dataStart = offset + 2;
    const dataEnd = Math.min(bytes.length, offset + segmentLength);

    if (marker === 0xe1 && dataEnd - dataStart >= 6) {
      const header6 = readAscii(bytes, dataStart, 6);
      if (header6 === 'Exif\u0000\u0000') {
        const res = parseTiffExifBlock(bytes, dataStart + 6, findings, seenKeys);
        hasExif = hasExif || res.hasExif;
        hasGps = hasGps || res.hasGps;
      } else if (
        dataEnd - dataStart >= 29 &&
        readAscii(bytes, dataStart, 29) === 'http://ns.adobe.com/xap/1.0/\u0000'
      ) {
        const xmpText = utf8Decoder.decode(bytes.subarray(dataStart + 29, dataEnd));
        hasXmp = extractXmpFindings(xmpText, findings, seenKeys) || hasXmp;
      }
    } else if (marker === 0xed && dataEnd > dataStart) {
      if (!seenKeys.has('iptc:app13')) {
        seenKeys.add('iptc:app13');
        findings.push({
          category: 'iptc',
          key: 'IPTC',
          label: 'IPTC / Photoshop Üst Verisi (APP13)',
          value: `${dataEnd - dataStart} baytlık IPTC/Photoshop bloğu`,
          risk: 'R2',
        });
      }
    } else if (marker === 0xfe && dataEnd > dataStart) {
      const comment = sanitizePreviewValue(utf8Decoder.decode(bytes.subarray(dataStart, dataEnd)));
      if (comment && !seenKeys.has('jpeg:comment')) {
        seenKeys.add('jpeg:comment');
        findings.push({
          category: 'exif',
          key: 'Comment',
          label: 'JPEG Yorum Alanı (COM)',
          value: comment,
          risk: hasPersonalLeakPattern(comment) ? 'R3' : 'R2',
        });
      }
    }

    offset += segmentLength;
  }

  return {
    supported: true,
    format: 'jpeg',
    findings,
    meta: {
      hasGps,
      hasExif,
      hasXmp,
      pdfVersion: null,
      eofCount: 0,
      incrementalUpdateCount: 0,
      infoFieldCount: 0,
    },
  };
}

function inspectPngBytes(bytes) {
  const findings = [];
  const seenKeys = new Set();
  let hasExif = false;
  let hasGps = false;
  let hasXmp = false;

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = readUint32(bytes, offset, false);
    const chunkType = readAscii(bytes, offset + 4, 4);
    const dataStart = offset + 8;
    const dataEnd = Math.min(bytes.length, dataStart + length);

    if (chunkType === 'IEND') break;

    if (chunkType === 'eXIf' && dataEnd > dataStart) {
      const res = parseTiffExifBlock(bytes, dataStart, findings, seenKeys);
      hasExif = hasExif || res.hasExif;
      hasGps = hasGps || res.hasGps;
    } else if (chunkType === 'tEXt' && dataEnd > dataStart) {
      const raw = readAscii(bytes, dataStart, dataEnd - dataStart);
      const sep = raw.indexOf('\u0000');
      const key = sanitizePreviewValue(sep === -1 ? 'PNG tEXt' : raw.slice(0, sep));
      const val = sanitizePreviewValue(sep === -1 ? raw : raw.slice(sep + 1));
      if (key && val && !seenKeys.has(`png:${key}`)) {
        seenKeys.add(`png:${key}`);
        const isPersonal =
          /author|artist|gps|location|owner|creator/i.test(key) || hasPersonalLeakPattern(val);
        findings.push({
          category: 'exif',
          key,
          label: `PNG Metin Üst Verisi (${key})`,
          value: val,
          risk: isPersonal ? 'R3' : 'R2',
        });
      }
    } else if (chunkType === 'iTXt' && dataEnd > dataStart) {
      const slice = bytes.subarray(dataStart, dataEnd);
      const nulIdx = slice.indexOf(0);
      const key = sanitizePreviewValue(
        nulIdx === -1 ? 'PNG iTXt' : readAscii(slice, 0, nulIdx)
      );
      const fullText = utf8Decoder.decode(slice);
      if (key.toLowerCase().includes('xmp') || fullText.includes('<x:xmpmeta')) {
        hasXmp = extractXmpFindings(fullText, findings, seenKeys) || hasXmp;
      } else if (key && !seenKeys.has(`png:${key}`)) {
        seenKeys.add(`png:${key}`);
        findings.push({
          category: 'exif',
          key,
          label: `PNG Uluslararası Metin (${key})`,
          value: sanitizePreviewValue(fullText.slice(Math.max(0, nulIdx + 1))) || 'Gömülü iTXt bloğu',
          risk: 'R2',
        });
      }
    } else if (chunkType === 'zTXt' && dataEnd > dataStart) {
      const slice = bytes.subarray(dataStart, dataEnd);
      const nulIdx = slice.indexOf(0);
      const key = sanitizePreviewValue(
        nulIdx === -1 ? 'PNG zTXt' : readAscii(slice, 0, nulIdx)
      );
      if (key && !seenKeys.has(`png:ztxt:${key}`)) {
        seenKeys.add(`png:ztxt:${key}`);
        findings.push({
          category: 'exif',
          key,
          label: `PNG Sıkıştırılmış Metin (${key})`,
          value: `${dataEnd - dataStart} baytlık zTXt bloğu`,
          risk: 'R2',
        });
      }
    } else if (chunkType === 'tIME' && dataEnd - dataStart === 7) {
      const year = readUint16(bytes, dataStart, false);
      const month = String(bytes[dataStart + 2]).padStart(2, '0');
      const day = String(bytes[dataStart + 3]).padStart(2, '0');
      if (!seenKeys.has('png:tIME')) {
        seenKeys.add('png:tIME');
        findings.push({
          category: 'exif',
          key: 'tIME',
          label: 'PNG Değişiklik Zamanı (tIME)',
          value: `${year}-${month}-${day}`,
          risk: 'R1',
        });
      }
    }

    offset = dataStart + length + 4;
  }

  return {
    supported: true,
    format: 'png',
    findings,
    meta: {
      hasGps,
      hasExif,
      hasXmp,
      pdfVersion: null,
      eofCount: 0,
      incrementalUpdateCount: 0,
      infoFieldCount: 0,
    },
  };
}

function inspectWebpBytes(bytes) {
  const findings = [];
  const seenKeys = new Set();
  let hasExif = false;
  let hasGps = false;
  let hasXmp = false;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkType = readAscii(bytes, offset, 4);
    const chunkSize = readUint32(bytes, offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = Math.min(bytes.length, dataStart + chunkSize);

    if (chunkType === 'EXIF' && dataEnd > dataStart) {
      const hasPrefix =
        dataEnd - dataStart >= 6 && readAscii(bytes, dataStart, 6) === 'Exif\u0000\u0000';
      const res = parseTiffExifBlock(
        bytes,
        hasPrefix ? dataStart + 6 : dataStart,
        findings,
        seenKeys
      );
      hasExif = hasExif || res.hasExif;
      hasGps = hasGps || res.hasGps;
    } else if (chunkType === 'XMP ' && dataEnd > dataStart) {
      const xmlText = utf8Decoder.decode(bytes.subarray(dataStart, dataEnd));
      hasXmp = extractXmpFindings(xmlText, findings, seenKeys) || hasXmp;
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }

  return {
    supported: true,
    format: 'webp',
    findings,
    meta: {
      hasGps,
      hasExif,
      hasXmp,
      pdfVersion: null,
      eofCount: 0,
      incrementalUpdateCount: 0,
      infoFieldCount: 0,
    },
  };
}

function inspectIsoBmffBytes(bytes, format) {
  const findings = [];
  const seenKeys = new Set();
  let hasExif = false;
  let hasGps = false;
  let hasXmp = false;

  const text = latin1Decoder.decode(bytes);

  // EXIF TIFF bloğu arama (HEIC/HEIF/MP4 içinde gömülü Exif\0\0 veya TIFF başlığı)
  const exifIdx = text.indexOf('Exif\u0000\u0000');
  if (exifIdx !== -1 && exifIdx + 14 <= bytes.length) {
    const res = parseTiffExifBlock(bytes, exifIdx + 6, findings, seenKeys);
    hasExif = hasExif || res.hasExif;
    hasGps = hasGps || res.hasGps;
  }

  // XMP paketi
  const xmpMatch = text.match(/<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/i);
  if (xmpMatch) {
    hasXmp = extractXmpFindings(xmpMatch[0], findings, seenKeys) || hasXmp;
  }

  // QuickTime / MP4 konum ve cihaz atomları
  if (
    text.includes('com.apple.quicktime.location.ISO6709') ||
    text.includes('\u00a9xyz')
  ) {
    hasGps = true;
    if (!seenKeys.has('media:gps')) {
      seenKeys.add('media:gps');
      findings.push({
        category: 'gps',
        key: 'LocationAtom',
        label: 'Konum Üst Verisi (ISO6709 / ©xyz)',
        value: 'Medya konteyneri içinde GPS konum atomu tespit edildi',
        risk: 'R3',
      });
    }
  }

  const atomChecks = [
    { marker: 'com.apple.quicktime.make', key: 'Make', label: 'Cihaz Markası (QuickTime)', risk: 'R2' },
    { marker: 'com.apple.quicktime.model', key: 'Model', label: 'Cihaz Modeli (QuickTime)', risk: 'R2' },
    { marker: 'com.apple.quicktime.software', key: 'Software', label: 'Yazılım Bilgisi (QuickTime)', risk: 'R2' },
    { marker: '\u00a9too', key: 'Encoder', label: 'Kodlayıcı Yazılım (©too)', risk: 'R1' },
    { marker: '\u00a9nam', key: 'Title', label: 'Medya Başlığı (©nam)', risk: 'R2' },
    { marker: '\u00a9ART', key: 'Artist', label: 'Sanatçı / Yazar (©ART)', risk: 'R2' },
  ];

  for (const check of atomChecks) {
    if (text.includes(check.marker) && !seenKeys.has(`media:${check.key}`)) {
      seenKeys.add(`media:${check.key}`);
      findings.push({
        category: 'media-tag',
        key: check.key,
        label: check.label,
        value: 'Konteyner üst veri atomu mevcut',
        risk: check.risk,
      });
    }
  }

  return {
    supported: true,
    format,
    findings,
    meta: {
      hasGps,
      hasExif,
      hasXmp,
      pdfVersion: null,
      eofCount: 0,
      incrementalUpdateCount: 0,
      infoFieldCount: 0,
    },
  };
}

function inspectMp3Bytes(bytes) {
  const findings = [];
  const seenKeys = new Set();

  if (bytes.length >= 10 && readAscii(bytes, 0, 3) === 'ID3') {
    const version = bytes[3];
    const tagSize =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    const limit = Math.min(bytes.length, 10 + tagSize);

    let offset = 10;
    while (version >= 3 && offset + 10 <= limit) {
      const frameId = readAscii(bytes, offset, 4);
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

      const frameSize =
        version === 4
          ? ((bytes[offset + 4] & 0x7f) << 21) |
            ((bytes[offset + 5] & 0x7f) << 14) |
            ((bytes[offset + 6] & 0x7f) << 7) |
            (bytes[offset + 7] & 0x7f)
          : readUint32(bytes, offset + 4, false);

      if (frameSize <= 0 || offset + 10 + frameSize > limit) break;

      const spec = ID3_FRAME_LABELS[frameId];
      if (spec && !seenKeys.has(`id3:${frameId}`)) {
        seenKeys.add(`id3:${frameId}`);
        const payload = bytes.subarray(offset + 11, offset + 10 + frameSize);
        const value = sanitizePreviewValue(utf8Decoder.decode(payload)) || 'ID3 etiketi mevcut';
        findings.push({
          category: 'media-tag',
          key: frameId,
          label: spec.label,
          value,
          risk: spec.risk,
        });
      }

      offset += 10 + frameSize;
    }

    if (findings.length === 0) {
      findings.push({
        category: 'media-tag',
        key: 'ID3v2',
        label: 'ID3v2 Üst Veri Başlığı',
        value: `ID3v2.${version} (${tagSize} bayt)`,
        risk: 'R1',
      });
    }
  }

  if (bytes.length >= 128 && readAscii(bytes, bytes.length - 128, 3) === 'TAG') {
    findings.push({
      category: 'media-tag',
      key: 'ID3v1',
      label: 'ID3v1 Üst Veri Etiketi',
      value: 'Dosya sonu ID3v1 bloğu mevcut',
      risk: 'R1',
    });
  }

  return {
    supported: true,
    format: 'mp3',
    findings,
    meta: {
      hasGps: false,
      hasExif: false,
      hasXmp: false,
      pdfVersion: null,
      eofCount: 0,
      incrementalUpdateCount: 0,
      infoFieldCount: 0,
    },
  };
}

function finalizeReport(parsed, fileSize) {
  const findings = parsed.findings || [];
  let highRiskCount = 0;
  let mediumRiskCount = 0;
  let lowRiskCount = 0;

  for (const item of findings) {
    if (item.risk === 'R3') highRiskCount += 1;
    else if (item.risk === 'R2') mediumRiskCount += 1;
    else lowRiskCount += 1;
  }

  let riskLevel = 'clean';
  let riskCode = 'R0';
  if (highRiskCount > 0) {
    riskLevel = 'high';
    riskCode = 'R3';
  } else if (mediumRiskCount > 0) {
    riskLevel = 'medium';
    riskCode = 'R2';
  } else if (lowRiskCount > 0) {
    riskLevel = 'low';
    riskCode = 'R1';
  }

  return {
    supported: Boolean(parsed.supported),
    format: parsed.format || 'other',
    fileSize,
    riskLevel,
    riskCode,
    findings,
    summary: {
      totalFindings: findings.length,
      highRiskCount,
      mediumRiskCount,
      lowRiskCount,
      hasGps: Boolean(parsed.meta?.hasGps),
      hasExif: Boolean(parsed.meta?.hasExif),
      hasXmp: Boolean(parsed.meta?.hasXmp),
      pdfVersion: parsed.meta?.pdfVersion || null,
      eofCount: Number(parsed.meta?.eofCount) || 0,
      incrementalUpdateCount: Number(parsed.meta?.incrementalUpdateCount) || 0,
      infoFieldCount: Number(parsed.meta?.infoFieldCount) || 0,
    },
  };
}

/**
 * Verilen ikili dosya baytlarındaki üst verileri (EXIF, GPS, XMP, IPTC, PDF /Info,
 * PDF artımlı güncelleme %%EOF katmanları ve medya etiketleri) yerel olarak analiz eder.
 */
export function inspectBinaryMetadata(inputBytes, options = {}) {
  const bytes =
    inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes || new ArrayBuffer(0));
  const fileSize = Number.isFinite(options.fileSize) ? options.fileSize : bytes.byteLength;
  const format = detectBinaryFormat(bytes, options);

  let parsed;
  if (format === 'pdf') {
    parsed = inspectPdfBytesSync(bytes);
  } else if (format === 'jpeg') {
    parsed = inspectJpegBytes(bytes);
  } else if (format === 'png') {
    parsed = inspectPngBytes(bytes);
  } else if (format === 'webp') {
    parsed = inspectWebpBytes(bytes);
  } else if (format === 'heif' || format === 'mp4') {
    parsed = inspectIsoBmffBytes(bytes, format);
  } else if (format === 'mp3') {
    parsed = inspectMp3Bytes(bytes);
  } else {
    parsed = { supported: false, format: 'other', findings: [], meta: {} };
  }

  return finalizeReport(parsed, fileSize);
}

/**
 * File veya Blob nesnesini cihaz belleğinden çıkmadan okuyup üst veri raporu üretir.
 * Büyük medya dosyalarında RAM taşmasını önlemek için baş+son dilimleme uygular.
 */
export async function inspectFileMetadata(fileOrBlob, options = {}) {
  if (!fileOrBlob) {
    return finalizeReport({ supported: false, format: 'other', findings: [], meta: {} }, 0);
  }

  const fileName = options.fileName || fileOrBlob.name || '';
  const mimeType = options.mimeType || fileOrBlob.type || '';
  const fileSize = Number(fileOrBlob.size) || 0;

  let bytes;
  if (fileSize > MAX_FULL_READ_BYTES && typeof fileOrBlob.slice === 'function') {
    const headBuf = await fileOrBlob.slice(0, PARTIAL_SLICE_BYTES).arrayBuffer();
    const tailStart = Math.max(PARTIAL_SLICE_BYTES, fileSize - PARTIAL_SLICE_BYTES);
    const tailBuf = await fileOrBlob.slice(tailStart, fileSize).arrayBuffer();
    const head = new Uint8Array(headBuf);
    const tail = new Uint8Array(tailBuf);
    bytes = new Uint8Array(head.byteLength + tail.byteLength);
    bytes.set(head, 0);
    bytes.set(tail, head.byteLength);
  } else {
    const buffer = await fileOrBlob.arrayBuffer();
    bytes = new Uint8Array(buffer);
  }

  const format = detectBinaryFormat(bytes, { fileName, mimeType });
  if (format === 'pdf') {
    const parsed = await inspectPdfBytes(bytes);
    return finalizeReport(parsed, fileSize || bytes.byteLength);
  }

  return inspectBinaryMetadata(bytes, { fileName, mimeType, fileSize });
}

/**
 * Temizlik öncesi ve sonrası üst veri denetim raporlarını karşılaştırır.
 */
export function compareMetadataReports(beforeReport, afterReport) {
  const beforeFindings = beforeReport?.findings || [];
  const afterFindings = afterReport?.findings || [];
  const afterKeySet = new Set(afterFindings.map((item) => `${item.category}:${item.key}`));

  const removedItems = beforeFindings.filter(
    (item) => !afterKeySet.has(`${item.category}:${item.key}`)
  );

  const beforeIncrementalLayers = beforeReport?.summary?.incrementalUpdateCount || 0;
  const afterIncrementalLayers = afterReport?.summary?.incrementalUpdateCount || 0;
  const removedIncrementalLayers = Math.max(0, beforeIncrementalLayers - afterIncrementalLayers);

  return {
    beforeCount: beforeFindings.length,
    afterCount: afterFindings.length,
    removedCount: removedItems.length,
    beforeIncrementalLayers,
    afterIncrementalLayers,
    removedIncrementalLayers,
    beforeRiskCode: beforeReport?.riskCode || 'R0',
    afterRiskCode: afterReport?.riskCode || 'R0',
    verifiedClean: Boolean(
      afterReport?.supported &&
        afterFindings.length === 0 &&
        afterIncrementalLayers === 0
    ),
    removedItems,
    remainingItems: afterFindings,
  };
}
