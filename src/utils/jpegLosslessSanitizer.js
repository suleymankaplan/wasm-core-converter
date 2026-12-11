/**
 * Kayıpsız JPEG üst veri temizleyici (Zero-Reencode).
 *
 * JPEG sıkıştırılmış görüntü verisini (DQT/DHT/SOF/SOS tarama verisi) yeniden
 * kodlamadan doğrudan bayt akışından gizlilik riski taşıyan EXIF/XMP (APP1),
 * IPTC/Photoshop (APP13), gömülü küçük resimler (JFXX), yorumlar (COM) ve
 * EOI sonrası ekli verileri (ör. Motion Photo) kesip çıkarır.
 *
 * Renk doğruluğu için JFIF (APP0), ICC_PROFILE (APP2) ve Adobe (APP14) renk
 * profilleri korunur. EXIF Orientation değeri 1 dışında (döndürülmüş fotoğraf)
 * ise çağıran motorun pikselleri doğru döndürebilmesi için `losslessSafe: false`
 * döner.
 */

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const JFIF_HEADER = [0x4a, 0x46, 0x49, 0x46, 0x00]; // "JFIF\0"
const ICC_HEADER = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00]; // "ICC_PROFILE\0"
const ADOBE_HEADER = [0x41, 0x64, 0x6f, 0x62, 0x65]; // "Adobe"

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3,
  0xc5, 0xc6, 0xc7,
  0xc9, 0xca, 0xcb,
  0xcd, 0xce, 0xcf,
]);

const PDF_DCT_SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2]);

function matchesPrefix(bytes, offset, prefix) {
  if (offset < 0 || offset + prefix.length > bytes.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[offset + i] !== prefix[i]) return false;
  }
  return true;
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

/**
 * APP1 (Exif\0\0) payload içinden TIFF IFD0 Orientation etiketini (0x0112) okur.
 * Bulunamazsa veya standart dikey yönse 1 döner.
 */
function parseExifOrientation(bytes, payloadStart, payloadEnd) {
  if (!matchesPrefix(bytes, payloadStart, EXIF_HEADER)) return 1;

  const tiffStart = payloadStart + EXIF_HEADER.length;
  if (tiffStart + 8 > payloadEnd) return 1;

  const b0 = bytes[tiffStart];
  const b1 = bytes[tiffStart + 1];
  let littleEndian = false;
  if (b0 === 0x49 && b1 === 0x49) {
    littleEndian = true; // II
  } else if (b0 === 0x4d && b1 === 0x4d) {
    littleEndian = false; // MM
  } else {
    return 1;
  }

  if (readUint16(bytes, tiffStart + 2, littleEndian) !== 0x002a) {
    return 1;
  }

  const ifd0Offset = readUint32(bytes, tiffStart + 4, littleEndian);
  const ifdStart = tiffStart + ifd0Offset;
  if (ifdStart + 2 > payloadEnd) return 1;

  const entryCount = readUint16(bytes, ifdStart, littleEndian);
  for (let i = 0; i < entryCount; i += 1) {
    const entryPos = ifdStart + 2 + i * 12;
    if (entryPos + 12 > payloadEnd) break;
    const tag = readUint16(bytes, entryPos, littleEndian);
    if (tag === 0x0112) {
      const value = readUint16(bytes, entryPos + 8, littleEndian);
      if (value >= 1 && value <= 8) return value;
      return 1;
    }
  }
  return 1;
}

function isStandaloneMarker(marker) {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9);
}

function shouldKeepAppSegment(marker, bytes, payloadStart, payloadEnd) {
  if (marker === 0xe0) {
    // APP0: yalnızca standart JFIF başlığını koru (JFXX gömülü thumbnail'leri at)
    return matchesPrefix(bytes, payloadStart, JFIF_HEADER);
  }
  if (marker === 0xe2) {
    // APP2: yalnızca renk doğruluğu için ICC_PROFILE koru; MPF/diğer üst verileri at
    return matchesPrefix(bytes, payloadStart, ICC_HEADER);
  }
  if (marker === 0xee) {
    // APP14: Adobe renk uzayı dönüşüm bayrağını (YCbCr/RGB) koru
    return payloadEnd - payloadStart >= 12 && matchesPrefix(bytes, payloadStart, ADOBE_HEADER);
  }
  // APP1 (EXIF/XMP), APP3..APP13 (IPTC/Photoshop/Ducky), APP15: gizlilik için çıkar
  return false;
}

/**
 * JPEG bayt dizisinden üst veri segmentlerini kayıpsız olarak temizler.
 * Hatalı/kesik akışta `{ ok: false }` döndürerek Canvas yedek yolunun devreye girmesini sağlar.
 */
export function stripJpegMetadataLossless(inputBytes) {
  if (!(inputBytes instanceof Uint8Array) || inputBytes.length < 4) {
    return { ok: false };
  }

  // SOI: FF D8
  if (inputBytes[0] !== 0xff || inputBytes[1] !== 0xd8) {
    return { ok: false };
  }

  const keptSlices = [inputBytes.subarray(0, 2)];
  let pos = 2;
  let width = 0;
  let height = 0;
  let precision = 0;
  let components = 0;
  let sofMarker = 0;
  let orientation = 1;
  let strippedSegments = 0;
  let foundSos = false;
  let foundEoi = false;

  while (pos < inputBytes.length) {
    // Her işaretçi 0xFF ile başlar
    if (inputBytes[pos] !== 0xff) {
      return { ok: false };
    }

    const markerStart = pos;
    while (pos < inputBytes.length && inputBytes[pos] === 0xff) {
      pos += 1;
    }
    if (pos >= inputBytes.length) {
      return { ok: false };
    }

    const marker = inputBytes[pos];
    pos += 1;

    // 0xFF 0x00 işaretçi değildir
    if (marker === 0x00) {
      return { ok: false };
    }

    // EOI: akış burada biter (EOI sonrasındaki ekli veriler de temizlenmiş olur)
    if (marker === 0xd9) {
      keptSlices.push(new Uint8Array([0xff, 0xd9]));
      foundEoi = true;
      break;
    }

    if (isStandaloneMarker(marker)) {
      keptSlices.push(inputBytes.subarray(markerStart, pos));
      continue;
    }

    // Uzunluk alanı (2 bayt, kendisi dahil >= 2)
    if (pos + 2 > inputBytes.length) {
      return { ok: false };
    }
    const segLen = (inputBytes[pos] << 8) | inputBytes[pos + 1];
    if (segLen < 2 || pos + segLen > inputBytes.length) {
      return { ok: false };
    }

    const payloadStart = pos + 2;
    const segEnd = pos + segLen;

    // SOS (Start of Scan): başlık + ardından gelen entropi kodlu görüntü verisi
    if (marker === 0xda) {
      foundSos = true;
      let scanPos = segEnd;
      while (scanPos < inputBytes.length) {
        if (inputBytes[scanPos] !== 0xff) {
          scanPos += 1;
          continue;
        }
        // Ardışık 0xFF dolgu baytlarını tara
        let nextPos = scanPos + 1;
        while (nextPos < inputBytes.length && inputBytes[nextPos] === 0xff) {
          nextPos += 1;
        }
        if (nextPos >= inputBytes.length) {
          return { ok: false };
        }
        const nextMarker = inputBytes[nextPos];
        // 0x00 (byte-stuffing) veya 0xD0..0xD7 (RST0..RST7) tarama verisinin parçasıdır
        if (nextMarker === 0x00 || (nextMarker >= 0xd0 && nextMarker <= 0xd7)) {
          scanPos = nextPos + 1;
          continue;
        }
        // Gerçek bir işaretçiye ulaşıldı; tarama verisi scanPos'ta biter
        break;
      }

      if (scanPos >= inputBytes.length) {
        return { ok: false };
      }

      keptSlices.push(inputBytes.subarray(markerStart, scanPos));
      pos = scanPos;
      continue;
    }

    // SOF (Start of Frame): piksel boyutları ve kanal yapısını oku
    if (SOF_MARKERS.has(marker)) {
      if (payloadStart + 6 <= segEnd) {
        precision = inputBytes[payloadStart];
        height = (inputBytes[payloadStart + 1] << 8) | inputBytes[payloadStart + 2];
        width = (inputBytes[payloadStart + 3] << 8) | inputBytes[payloadStart + 4];
        components = inputBytes[payloadStart + 5];
        sofMarker = marker;
      }
      keptSlices.push(inputBytes.subarray(markerStart, segEnd));
      pos = segEnd;
      continue;
    }

    // COM (0xFE) yorum segmentini temizle
    if (marker === 0xfe) {
      strippedSegments += 1;
      pos = segEnd;
      continue;
    }

    // APP0..APP15 (0xE0..0xEF)
    if (marker >= 0xe0 && marker <= 0xef) {
      if (marker === 0xe1 && orientation === 1) {
        orientation = parseExifOrientation(inputBytes, payloadStart, segEnd);
      }
      if (shouldKeepAppSegment(marker, inputBytes, payloadStart, segEnd)) {
        keptSlices.push(inputBytes.subarray(markerStart, segEnd));
      } else {
        strippedSegments += 1;
      }
      pos = segEnd;
      continue;
    }

    // Diğer kodlama tabloları (DQT, DHT, DRI, DAC vb.) aynen korunur
    keptSlices.push(inputBytes.subarray(markerStart, segEnd));
    pos = segEnd;
  }

  if (!foundSos || !foundEoi || width <= 0 || height <= 0) {
    return { ok: false };
  }

  const totalLength = keptSlices.reduce((sum, slice) => sum + slice.byteLength, 0);
  const output = new Uint8Array(totalLength);
  let writeOffset = 0;
  for (const slice of keptSlices) {
    output.set(slice, writeOffset);
    writeOffset += slice.byteLength;
  }

  const losslessSafe = orientation === 1;
  const pdfCompatible =
    losslessSafe &&
    precision === 8 &&
    components === 3 &&
    PDF_DCT_SOF_MARKERS.has(sofMarker);

  return {
    ok: true,
    bytes: output,
    width,
    height,
    precision,
    components,
    sofMarker,
    orientation,
    strippedSegments,
    strippedBytes: Math.max(0, inputBytes.byteLength - output.byteLength),
    losslessSafe,
    pdfCompatible,
  };
}

export function isJpegInput(file) {
  if (!file) return false;
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/jpeg' || mime === 'image/jpg') return true;
  const name = (file.name || '').toLowerCase();
  return name.endsWith('.jpg') || name.endsWith('.jpeg');
}
