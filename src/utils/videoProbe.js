/**
 * Yerel video üst veri okuyucu (MP4/MOV ISOBMFF, MKV/WebM EBML, AVI RIFF + HTML5 <video>)
 * ve kaynak videodan yalnızca aşağı doğru (upscale / şişme yapmayan) dönüştürme seçenekleri üreticisi.
 */

const PROBE_SLICE_BYTES = 2 * 1024 * 1024; // Baş ve sondan en fazla 2 MB oku

export const VIDEO_RESOLUTION_TIERS = [
  { value: 2160, label: '2160p (4K UHD)' },
  { value: 1440, label: '1440p (2K QHD)' },
  { value: 1080, label: '1080p (Full HD)' },
  { value: 720, label: '720p (HD)' },
  { value: 480, label: '480p (SD)' },
  { value: 360, label: '360p (Küçük Boyut)' },
];

export const VIDEO_FPS_TIERS = [
  { value: 60, label: '60 FPS' },
  { value: 50, label: '50 FPS' },
  { value: 30, label: '30 FPS' },
  { value: 25, label: '25 FPS' },
  { value: 24, label: '24 FPS (Sinema)' },
  { value: 15, label: '15 FPS (Düşük Boyut)' },
];

export const VIDEO_COMPRESSION_TIERS = [
  {
    value: 'high',
    label: 'Hafif Sıkıştırma (Yüksek Kalite)',
    crf: 22,
    vp8Crf: 22,
    vp8BitrateKbps: 2400,
    qscale: 4,
    maxRatio: 0.78,
    minKbps: 1100,
    minBpp: 0.085,
  },
  {
    value: 'balanced',
    label: 'Dengeli Sıkıştırma',
    crf: 26,
    vp8Crf: 26,
    vp8BitrateKbps: 1400,
    qscale: 6,
    maxRatio: 0.56,
    minKbps: 600,
    minBpp: 0.045,
  },
  {
    value: 'compact',
    label: 'Güçlü Sıkıştırma (Küçük Boyut)',
    crf: 30,
    vp8Crf: 30,
    vp8BitrateKbps: 800,
    qscale: 9,
    maxRatio: 0.36,
    minKbps: 320,
    minBpp: 0.02,
  },
  {
    value: 'tiny',
    label: 'Maksimum Sıkıştırma (En Küçük Boyut)',
    crf: 34,
    vp8Crf: 34,
    vp8BitrateKbps: 450,
    qscale: 12,
    maxRatio: 0.22,
    minKbps: 180,
    minBpp: 0,
  },
];

function readU32BE(bytes, pos) {
  if (pos < 0 || pos + 4 > bytes.length) return 0;
  return (
    ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0
  );
}

function readU32LE(bytes, pos) {
  if (pos < 0 || pos + 4 > bytes.length) return 0;
  return (
    (bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24)) >>> 0
  );
}

function readFourCC(bytes, pos) {
  if (pos < 0 || pos + 4 > bytes.length) return '';
  return String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
}

function readIsoBoxHeader(bytes, pos, limit) {
  if (pos + 8 > limit) return null;
  let size = readU32BE(bytes, pos);
  const type = readFourCC(bytes, pos + 4);
  let headerSize = 8;

  if (size === 1) {
    if (pos + 16 > limit) return null;
    const high = readU32BE(bytes, pos + 8);
    const low = readU32BE(bytes, pos + 12);
    size = high * 0x100000000 + low;
    headerSize = 16;
  } else if (size === 0) {
    size = limit - pos;
  }

  if (size < headerSize || pos + size > limit) return null;
  return { type, start: pos, dataStart: pos + headerSize, end: pos + size };
}

function findBytesIndex(bytes, pattern, from = 0) {
  outer: for (let i = from; i <= bytes.length - pattern.length; i += 1) {
    for (let j = 0; j < pattern.length; j += 1) {
      if (bytes[i + j] !== pattern[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function parseMp4TrakBox(bytes, start, end) {
  let trackId = 0;
  let handlerType = '';
  let tkhdWidth = 0;
  let tkhdHeight = 0;
  let mdhdTimescale = 0;
  let mdhdDuration = 0;
  let sttsSamples = 0;
  let sttsTotalDelta = 0;

  const walk = (from, to, depth) => {
    if (depth > 6) return;
    let pos = from;
    while (pos + 8 <= to) {
      const box = readIsoBoxHeader(bytes, pos, to);
      if (!box) break;

      if (box.type === 'tkhd' && box.end - box.dataStart >= 84) {
        const version = bytes[box.dataStart];
        const trackIdOffset = version === 1 ? box.dataStart + 20 : box.dataStart + 12;
        if (trackIdOffset + 4 <= box.end) {
          trackId = readU32BE(bytes, trackIdOffset);
        }
        const dimOffset = version === 1 ? box.dataStart + 88 : box.dataStart + 76;
        if (dimOffset + 8 <= box.end) {
          tkhdWidth = Math.round(readU32BE(bytes, dimOffset) / 65536);
          tkhdHeight = Math.round(readU32BE(bytes, dimOffset + 4) / 65536);
        }
      } else if (box.type === 'hdlr' && box.end - box.dataStart >= 12) {
        handlerType = readFourCC(bytes, box.dataStart + 8);
      } else if (box.type === 'mdhd' && box.end - box.dataStart >= 24) {
        const version = bytes[box.dataStart];
        if (version === 1 && box.end - box.dataStart >= 32) {
          mdhdTimescale = readU32BE(bytes, box.dataStart + 20);
          const high = readU32BE(bytes, box.dataStart + 24);
          const low = readU32BE(bytes, box.dataStart + 28);
          mdhdDuration = high * 0x100000000 + low;
        } else {
          mdhdTimescale = readU32BE(bytes, box.dataStart + 12);
          mdhdDuration = readU32BE(bytes, box.dataStart + 16);
        }
      } else if (box.type === 'stts' && box.end - box.dataStart >= 8) {
        const entryCount = readU32BE(bytes, box.dataStart + 4);
        const maxEntries = Math.min(entryCount, Math.floor((box.end - (box.dataStart + 8)) / 8));
        for (let i = 0; i < maxEntries; i += 1) {
          const entryPos = box.dataStart + 8 + i * 8;
          const count = readU32BE(bytes, entryPos);
          const delta = readU32BE(bytes, entryPos + 4);
          sttsSamples += count;
          sttsTotalDelta += count * delta;
        }
      } else if (box.type === 'mdia' || box.type === 'minf' || box.type === 'stbl') {
        walk(box.dataStart, box.end, depth + 1);
      }

      pos = box.end;
    }
  };

  walk(start, end, 0);

  let fps = 0;
  if (mdhdTimescale > 0 && sttsSamples > 0 && sttsTotalDelta > 0) {
    fps = (sttsSamples * mdhdTimescale) / sttsTotalDelta;
  }
  const duration = mdhdTimescale > 0 && mdhdDuration > 0 ? mdhdDuration / mdhdTimescale : 0;

  return {
    trackId,
    handlerType,
    width: tkhdWidth,
    height: tkhdHeight,
    timescale: mdhdTimescale,
    fps,
    duration,
  };
}

function parseFragmentedSampleDuration(bytes, videoTrackId, mvexStart, mvexEnd) {
  // 1. Önce moov/mvex/trex içindeki default_sample_duration değerine bak
  if (mvexStart >= 0 && mvexEnd > mvexStart) {
    let p = mvexStart;
    while (p + 8 <= mvexEnd) {
      const box = readIsoBoxHeader(bytes, p, mvexEnd);
      if (!box) break;
      if (box.type === 'trex' && box.end - box.dataStart >= 24) {
        const tid = readU32BE(bytes, box.dataStart + 4);
        const dsd = readU32BE(bytes, box.dataStart + 12);
        if ((!videoTrackId || tid === videoTrackId) && dsd > 0) {
          return dsd;
        }
      }
      p = box.end;
    }
  }

  // 2. İlk moof/traf/tfhd veya trun kutusundan örnek süresini (sample_duration) oku
  const moofTag = [0x6d, 0x6f, 0x6f, 0x66]; // "moof"
  let searchFrom = 4;
  while (searchFrom < bytes.length) {
    const idx = findBytesIndex(bytes, moofTag, searchFrom);
    if (idx < 4) break;
    const moof = readIsoBoxHeader(bytes, idx - 4, bytes.length);
    if (moof && moof.type === 'moof') {
      let p = moof.dataStart;
      while (p + 8 <= moof.end) {
        const child = readIsoBoxHeader(bytes, p, moof.end);
        if (!child) break;
        if (child.type === 'traf') {
          let tp = child.dataStart;
          let trafTrackId = 0;
          let tfhdDuration = 0;
          let trunDuration = 0;
          while (tp + 8 <= child.end) {
            const sub = readIsoBoxHeader(bytes, tp, child.end);
            if (!sub) break;
            if (sub.type === 'tfhd' && sub.end - sub.dataStart >= 8) {
              const flags = readU32BE(bytes, sub.dataStart) & 0xffffff;
              trafTrackId = readU32BE(bytes, sub.dataStart + 4);
              let off = sub.dataStart + 8;
              if (flags & 0x000001) off += 8; // base_data_offset
              if (flags & 0x000002) off += 4; // sample_description_index
              if ((flags & 0x000008) && off + 4 <= sub.end) {
                tfhdDuration = readU32BE(bytes, off);
              }
            } else if (sub.type === 'trun' && sub.end - sub.dataStart >= 8) {
              const flags = readU32BE(bytes, sub.dataStart) & 0xffffff;
              const sampleCount = readU32BE(bytes, sub.dataStart + 4);
              if (sampleCount > 0 && (flags & 0x000100)) {
                let off = sub.dataStart + 8;
                if (flags & 0x000001) off += 4; // data_offset
                if (flags & 0x000004) off += 4; // first_sample_flags
                if (off + 4 <= sub.end) {
                  trunDuration = readU32BE(bytes, off);
                }
              }
            }
            tp = sub.end;
          }
          if (!videoTrackId || trafTrackId === videoTrackId) {
            if (tfhdDuration > 0) return tfhdDuration;
            if (trunDuration > 0) return trunDuration;
          }
        }
        p = child.end;
      }
      break;
    }
    searchFrom = idx + 4;
  }

  return 0;
}

/**
 * MP4/MOV (ISOBMFF) `moov` atomundan çözünürlük, gerçek FPS, süre ve ses varlığını çıkarır.
 */
export function parseMp4MovHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) return null;

  // moov kutusunu top-level yürüyerek veya doğrudan son kesitte arayarak bul
  let moovStart = -1;
  let moovEnd = -1;

  let pos = 0;
  while (pos + 8 <= bytes.length) {
    const box = readIsoBoxHeader(bytes, pos, bytes.length);
    if (!box) break;
    if (box.type === 'moov') {
      moovStart = box.dataStart;
      moovEnd = box.end;
      break;
    }
    pos = box.end;
  }

  // Büyük dosyalarda yalnızca son 2 MB okunduysa `moov` başlığını doğrudan ara
  if (moovStart < 0) {
    const moovTag = [0x6d, 0x6f, 0x6f, 0x76]; // "moov"
    let searchFrom = 4;
    while (searchFrom < bytes.length) {
      const idx = findBytesIndex(bytes, moovTag, searchFrom);
      if (idx < 4) break;
      const box = readIsoBoxHeader(bytes, idx - 4, bytes.length);
      if (box && box.type === 'moov') {
        moovStart = box.dataStart;
        moovEnd = box.end;
        break;
      }
      searchFrom = idx + 4;
    }
  }

  if (moovStart < 0 || moovEnd <= moovStart) return null;

  let width = 0;
  let height = 0;
  let fps = 0;
  let duration = 0;
  let hasAudio = false;
  let foundVideo = false;
  let videoTrackId = 0;
  let videoTimescale = 0;
  let mvexStart = -1;
  let mvexEnd = -1;

  let cursor = moovStart;
  while (cursor + 8 <= moovEnd) {
    const box = readIsoBoxHeader(bytes, cursor, moovEnd);
    if (!box) break;

    if (box.type === 'mvhd' && box.end - box.dataStart >= 24) {
      const version = bytes[box.dataStart];
      let timescale = 0;
      let dur = 0;
      if (version === 1 && box.end - box.dataStart >= 32) {
        timescale = readU32BE(bytes, box.dataStart + 20);
        dur = readU32BE(bytes, box.dataStart + 24) * 0x100000000 + readU32BE(bytes, box.dataStart + 28);
      } else {
        timescale = readU32BE(bytes, box.dataStart + 12);
        dur = readU32BE(bytes, box.dataStart + 16);
      }
      if (timescale > 0 && dur > 0) {
        duration = dur / timescale;
      }
    } else if (box.type === 'mvex') {
      mvexStart = box.dataStart;
      mvexEnd = box.end;
    } else if (box.type === 'trak') {
      const trak = parseMp4TrakBox(bytes, box.dataStart, box.end);
      if (trak.handlerType === 'vide' && !foundVideo) {
        foundVideo = true;
        videoTrackId = trak.trackId;
        videoTimescale = trak.timescale;
        width = trak.width;
        height = trak.height;
        if (Number.isFinite(trak.fps) && trak.fps > 1 && trak.fps <= 240) {
          fps = trak.fps;
        }
        if (!duration && trak.duration > 0) {
          duration = trak.duration;
        }
      } else if (trak.handlerType === 'soun') {
        hasAudio = true;
      }
    }

    cursor = box.end;
  }

  // Parçalı MP4'lerde (iso5/fMP4: stts boş) FPS'i trex veya ilk moof/traf/tfhd'den oku
  if (!fps && videoTimescale > 0) {
    const sampleDur = parseFragmentedSampleDuration(bytes, videoTrackId, mvexStart, mvexEnd);
    if (sampleDur > 0) {
      const calcFps = videoTimescale / sampleDur;
      if (Number.isFinite(calcFps) && calcFps > 1 && calcFps <= 240) {
        fps = calcFps;
      }
    }
  }

  if (!foundVideo && width <= 0 && height <= 0) return null;
  return { width, height, fps, duration, hasAudio };
}

function readEbmlVint(bytes, pos, keepMarkerBit = false) {
  if (pos >= bytes.length) return null;
  const first = bytes[pos];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || pos + length > bytes.length) return null;

  let value = keepMarkerBit ? first : first & ~mask;
  for (let i = 1; i < length; i += 1) {
    value = value * 256 + bytes[pos + i];
  }
  return { value, length };
}

function readUintBE(bytes, pos, len) {
  if (len <= 0 || len > 8 || pos + len > bytes.length) return 0;
  let val = 0;
  for (let i = 0; i < len; i += 1) {
    val = val * 256 + bytes[pos + i];
  }
  return val;
}

function readFloatBE(bytes, pos, len) {
  if (pos + len > bytes.length) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset + pos, len);
  if (len === 4) return view.getFloat32(0, false);
  if (len === 8) return view.getFloat64(0, false);
  return 0;
}

/**
 * MKV / WebM (EBML) `Tracks` ve `Info` bloklarından çözünürlük, FPS, süre ve ses varlığını çıkarır.
 */
export function parseMkvWebmHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) return null;
  // EBML magic: 1A 45 DF A3
  if (bytes[0] !== 0x1a || bytes[1] !== 0x45 || bytes[2] !== 0xdf || bytes[3] !== 0xa3) {
    return null;
  }

  let width = 0;
  let height = 0;
  let fps = 0;
  let hasAudio = false;
  let timecodeScale = 1000000; // varsayılan 1ms (ns cinsinden)
  let rawDuration = 0;

  const parseTrackEntry = (from, to) => {
    let trackType = 0;
    let defaultDurationNs = 0;
    let pxW = 0;
    let pxH = 0;

    const scan = (s, e, depth) => {
      if (depth > 3) return;
      let p = s;
      while (p < e) {
        const idInfo = readEbmlVint(bytes, p, true);
        if (!idInfo) break;
        const sizeInfo = readEbmlVint(bytes, p + idInfo.length, false);
        if (!sizeInfo) break;
        const dataStart = p + idInfo.length + sizeInfo.length;
        const dataEnd = Math.min(e, dataStart + sizeInfo.value);

        if (idInfo.value === 0x83) {
          trackType = readUintBE(bytes, dataStart, dataEnd - dataStart);
        } else if (idInfo.value === 0x23e383) {
          defaultDurationNs = readUintBE(bytes, dataStart, dataEnd - dataStart);
        } else if (idInfo.value === 0xe0) {
          // Video sub-element
          scan(dataStart, dataEnd, depth + 1);
        } else if (idInfo.value === 0xb0) {
          pxW = readUintBE(bytes, dataStart, dataEnd - dataStart);
        } else if (idInfo.value === 0xba) {
          pxH = readUintBE(bytes, dataStart, dataEnd - dataStart);
        }

        p = dataEnd;
      }
    };

    scan(from, to, 0);
    if (trackType === 1 && width === 0) {
      width = pxW;
      height = pxH;
      if (defaultDurationNs > 0) {
        const calcFps = 1e9 / defaultDurationNs;
        if (Number.isFinite(calcFps) && calcFps > 1 && calcFps <= 240) {
          fps = calcFps;
        }
      }
    } else if (trackType === 2) {
      hasAudio = true;
    }
  };

  // Info (0x1549A966) ve Tracks (0x1654AE6B) bloklarını tara
  const infoIdx = findBytesIndex(bytes, [0x15, 0x49, 0xa9, 0x66], 4);
  if (infoIdx >= 0) {
    const sizeInfo = readEbmlVint(bytes, infoIdx + 4, false);
    if (sizeInfo) {
      let p = infoIdx + 4 + sizeInfo.length;
      const end = Math.min(bytes.length, p + sizeInfo.value);
      while (p < end) {
        const idInfo = readEbmlVint(bytes, p, true);
        if (!idInfo) break;
        const sInfo = readEbmlVint(bytes, p + idInfo.length, false);
        if (!sInfo) break;
        const dStart = p + idInfo.length + sInfo.length;
        const dEnd = Math.min(end, dStart + sInfo.value);
        if (idInfo.value === 0x2ad7b1) {
          timecodeScale = readUintBE(bytes, dStart, dEnd - dStart) || 1000000;
        } else if (idInfo.value === 0x4489) {
          rawDuration = readFloatBE(bytes, dStart, dEnd - dStart);
        }
        p = dEnd;
      }
    }
  }

  const tracksIdx = findBytesIndex(bytes, [0x16, 0x54, 0xae, 0x6b], 4);
  if (tracksIdx >= 0) {
    const sizeInfo = readEbmlVint(bytes, tracksIdx + 4, false);
    if (sizeInfo) {
      let p = tracksIdx + 4 + sizeInfo.length;
      const end = Math.min(bytes.length, p + sizeInfo.value);
      while (p < end) {
        const idInfo = readEbmlVint(bytes, p, true);
        if (!idInfo) break;
        const sInfo = readEbmlVint(bytes, p + idInfo.length, false);
        if (!sInfo) break;
        const dStart = p + idInfo.length + sInfo.length;
        const dEnd = Math.min(end, dStart + sInfo.value);
        if (idInfo.value === 0xae) {
          parseTrackEntry(dStart, dEnd);
        }
        p = dEnd;
      }
    }
  }

  const duration = rawDuration > 0 ? (rawDuration * timecodeScale) / 1e9 : 0;
  if (width <= 0 && height <= 0 && fps <= 0) return null;
  return { width, height, fps, duration, hasAudio };
}

/**
 * AVI (RIFF) başlığından çözünürlük, FPS, süre ve ses kanalı varlığını çıkarır.
 */
export function parseAviHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 64) return null;
  if (readFourCC(bytes, 0) !== 'RIFF' || readFourCC(bytes, 8) !== 'AVI ') {
    return null;
  }

  const avihIdx = findBytesIndex(bytes, [0x61, 0x76, 0x69, 0x68], 12); // "avih"
  if (avihIdx < 0 || avihIdx + 48 > bytes.length) return null;

  const dataStart = avihIdx + 8;
  const microSecPerFrame = readU32LE(bytes, dataStart);
  const totalFrames = readU32LE(bytes, dataStart + 16);
  const width = readU32LE(bytes, dataStart + 32);
  const height = readU32LE(bytes, dataStart + 36);

  const fps = microSecPerFrame > 0 ? 1e6 / microSecPerFrame : 0;
  const duration = fps > 0 && totalFrames > 0 ? totalFrames / fps : 0;
  const hasAudio = findBytesIndex(bytes, [0x61, 0x75, 0x64, 0x73], 12) >= 0; // "auds"

  if (width <= 0 || height <= 0) return null;
  return {
    width,
    height,
    fps: Number.isFinite(fps) && fps > 1 && fps <= 240 ? fps : 0,
    duration,
    hasAudio,
  };
}

export function probeVideoBuffer(bytes, fileSize = bytes?.byteLength || 0) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) return null;
  const parsed =
    parseMkvWebmHeader(bytes) || parseAviHeader(bytes) || parseMp4MovHeader(bytes);
  if (!parsed) return null;

  const bitrateKbps =
    fileSize > 0 && parsed.duration > 0
      ? Math.round((fileSize * 8) / (parsed.duration * 1000))
      : 0;

  return {
    width: parsed.width || 0,
    height: parsed.height || 0,
    fps: parsed.fps ? Math.round(parsed.fps * 100) / 100 : 0,
    duration: parsed.duration ? Math.round(parsed.duration * 100) / 100 : 0,
    bitrateKbps,
    hasAudio: typeof parsed.hasAudio === 'boolean' ? parsed.hasAudio : null,
  };
}

function probeVideoElement(file) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      try {
        video.removeAttribute('src');
        video.load();
      } catch {
        // yoksay
      }
      URL.revokeObjectURL(url);
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), 2500);
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => {
      finish({
        width: Number(video.videoWidth) || 0,
        height: Number(video.videoHeight) || 0,
        duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0,
      });
    };
    video.onerror = () => finish(null);
    video.src = url;
  });
}

/**
 * Dosyanın tamamını RAM'e yüklemeden baş/son kesitlerinden ve (tarayıcıda)
 * `<video preload="metadata">` üzerinden çözünürlük, FPS, bit hızı ve ses bilgisini okur.
 */
export async function probeVideoFile(file) {
  if (!file || typeof file.slice !== 'function') return null;

  let binaryProbe = null;
  try {
    const headBuf = await file.slice(0, Math.min(file.size, PROBE_SLICE_BYTES)).arrayBuffer();
    binaryProbe = probeVideoBuffer(new Uint8Array(headBuf), file.size);

    // MP4/MOV'da `moov` atomu dosyanın sonunda yer alıyorsa son 2 MB kesitini de tara
    if (!binaryProbe && file.size > PROBE_SLICE_BYTES) {
      const tailStart = Math.max(0, file.size - PROBE_SLICE_BYTES);
      const tailBuf = await file.slice(tailStart, file.size).arrayBuffer();
      binaryProbe = probeVideoBuffer(new Uint8Array(tailBuf), file.size);
    }
  } catch {
    binaryProbe = null;
  }

  let domProbe = null;
  if (!binaryProbe || !binaryProbe.width || !binaryProbe.height || !binaryProbe.duration) {
    domProbe = await probeVideoElement(file);
  }

  const width = binaryProbe?.width || domProbe?.width || 0;
  const height = binaryProbe?.height || domProbe?.height || 0;
  const duration = binaryProbe?.duration || domProbe?.duration || 0;
  const fps = binaryProbe?.fps || 0;
  const hasAudio = binaryProbe ? binaryProbe.hasAudio : null;
  const bitrateKbps =
    file.size > 0 && duration > 0 ? Math.round((file.size * 8) / (duration * 1000)) : 0;

  if (!width && !height && !fps && !duration && hasAudio === null) {
    return null;
  }

  return {
    width,
    height,
    fps,
    duration,
    bitrateKbps,
    hasAudio,
  };
}

export function formatFpsLabel(fps) {
  if (!Number.isFinite(fps) || fps <= 0) return '';
  const rounded = Math.round(fps * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

export function formatBitrateLabel(kbps) {
  if (!Number.isFinite(kbps) || kbps <= 0) return '';
  if (kbps >= 1000) {
    return `${(kbps / 1000).toFixed(1).replace(/\.0$/, '')} Mbps`;
  }
  return `${Math.round(kbps)} kbps`;
}

/**
 * Kaynak video özelliklerine göre yalnızca orijinalden AŞAĞI doğru (upscale veya
 * boyut şişmesi yapmayan) çözünürlük, FPS ve sıkıştırma seçenek listeleri üretir.
 */
export function buildVideoOptionSets(probe) {
  const width = Number(probe?.width) || 0;
  const height = Number(probe?.height) || 0;
  const shortEdge = width > 0 && height > 0 ? Math.min(width, height) : 0;
  const fps = Number(probe?.fps) || 0;
  const bitrateKbps = Number(probe?.bitrateKbps) || 0;

  // 1. Çözünürlük seçenekleri: yalnızca orijinal kısa kenardan kesin küçük değerler
  const originalResLabel =
    width > 0 && height > 0 ? `Orijinal (${width}×${height})` : 'Orijinal';
  const filteredResolutions =
    shortEdge > 0
      ? VIDEO_RESOLUTION_TIERS.filter((tier) => tier.value < shortEdge)
      : VIDEO_RESOLUTION_TIERS.filter((tier) => tier.value <= 1080);
  const resolutionOptions = [
    { value: 'original', label: originalResLabel },
    ...filteredResolutions.map((tier) => ({
      value: String(tier.value),
      label: tier.label,
    })),
  ];

  // 2. Kare hızı (FPS) seçenekleri: yalnızca orijinal FPS'ten kesin düşük değerler
  const originalFpsLabel = fps > 0 ? `Orijinal (${formatFpsLabel(fps)} FPS)` : 'Orijinal';
  const filteredFps =
    fps > 0
      ? VIDEO_FPS_TIERS.filter((tier) => tier.value < fps - 0.4)
      : VIDEO_FPS_TIERS.filter((tier) => tier.value <= 30);
  const fpsOptions = [
    { value: 'original', label: originalFpsLabel },
    ...filteredFps.map((tier) => ({
      value: String(tier.value),
      label: tier.label,
    })),
  ];

  // 3. Sıkıştırma seçenekleri: kaynak bit hızı/piksel yoğunluğundan yalnızca daha düşük/küçük seviyeler
  const originalCompLabel =
    bitrateKbps > 0
      ? `Orijinal (~${formatBitrateLabel(bitrateKbps)} — Yeniden Sıkıştırma Yok)`
      : 'Orijinal (Yeniden Sıkıştırma Yok)';

  let filteredCompressions = VIDEO_COMPRESSION_TIERS;
  if (bitrateKbps > 0) {
    const effectiveFps = fps > 0 ? fps : 30;
    const bpp = width > 0 && height > 0 ? (bitrateKbps * 1000) / (width * height * effectiveFps) : 0.15;

    filteredCompressions = VIDEO_COMPRESSION_TIERS.filter((tier) => {
      if (tier.value === 'tiny') {
        return bitrateKbps > 220;
      }
      return bitrateKbps > tier.minKbps && bpp >= tier.minBpp;
    });
  }

  const compressionOptions = [
    { value: 'original', label: originalCompLabel },
    ...filteredCompressions.map((tier) => {
      const targetCapKbps =
        bitrateKbps > 0
          ? Math.min(
              Math.round(bitrateKbps * 0.85),
              Math.max(tier.minKbps, Math.round(bitrateKbps * tier.maxRatio))
            )
          : 0;
      return {
        value: tier.value,
        label:
          targetCapKbps > 0
            ? `${tier.label} (≤ ${formatBitrateLabel(targetCapKbps)})`
            : tier.label,
        maxrateKbps: targetCapKbps,
      };
    }),
  ];

  return {
    resolutionOptions,
    fpsOptions,
    compressionOptions,
    hasAudio: probe ? probe.hasAudio : null,
  };
}

export function getCompressionTierSpec(compressionKey) {
  return VIDEO_COMPRESSION_TIERS.find((tier) => tier.value === compressionKey) || null;
}

export function buildDownscaleFilterExpr(maxShortEdge) {
  const target = Number(maxShortEdge);
  if (!Number.isFinite(target) || target <= 0) return '';
  const evenTarget = Math.max(2, Math.floor(target / 2) * 2);
  // Yatay ve dikey videolarda kısa kenarı evenTarget ile sınırlar, asla büyütmez (upscale yok),
  // en-boy oranını korur ve her iki boyutu çift sayı (-2) garantiler.
  return `scale='if(gte(iw,ih),-2,trunc(min(iw,${evenTarget})/2)*2)':'if(gte(iw,ih),trunc(min(ih,${evenTarget})/2)*2,-2)'`;
}
