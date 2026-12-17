import { computeRedactionPadding } from '../../../src/engines/redactionEngine.js';

/**
 * 4 kaynak noktadan 4 hedef noktaya 3x3 homografi matrisi cozer (OpenCV getPerspectiveTransform ile birebir).
 */
export function solveHomography(srcPts, dstPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i += 1) {
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  // Gauss-Jordan (kismi pivotlu) 8x8 cozum
  const n = 8;
  const M = A.map((row, idx) => [...row, b[idx]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col];
    if (Math.abs(diag) < 1e-12) {
      throw new Error('Tekil homografi matrisi.');
    }
    for (let c = col; c <= n; c += 1) M[col][c] /= diag;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c += 1) M[r][c] -= factor * M[col][c];
    }
  }
  const h = M.map((row) => row[n]);
  return [
    [h[0], h[1], h[2]],
    [h[3], h[4], h[5]],
    [h[6], h[7], 1.0],
  ];
}

export function projectPolygonHomography(poly, H) {
  return poly.map(([x, y]) => {
    const denom = H[2][0] * x + H[2][1] * y + H[2][2];
    const nx = (H[0][0] * x + H[0][1] * y + H[0][2]) / denom;
    const ny = (H[1][0] * x + H[1][1] * y + H[1][2]) / denom;
    return [nx, ny];
  });
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * WasmDoc redactionEngine.js::applyRedactionsToRgbaBuffer ile birebir ayni
 * padding/clamp matematigi kullanarak ikili karartma maskesi (Uint8Array, 0/1) uretir.
 */
export function buildRedactionBinaryMask(width, height, boxes, { paddingPx = 3 } = {}) {
  const mask = new Uint8Array(width * height);
  const clampedBoxes = [];
  for (const box of boxes || []) {
    const boxH = Math.max(1, box.y1 - box.y0);
    const { padX, padY } = computeRedactionPadding(boxH, paddingPx);
    const x0 = clamp(Math.floor(box.x0 - padX), 0, width - 1);
    const y0 = clamp(Math.floor(box.y0 - padY), 0, height - 1);
    const x1 = clamp(Math.ceil(box.x1 + padX), x0 + 1, width);
    const y1 = clamp(Math.ceil(box.y1 + padY), y0 + 1, height);
    clampedBoxes.push({ x0, y0, x1, y1 });
    for (let y = y0; y < y1; y += 1) {
      const rowOffset = y * width;
      mask.fill(1, rowOffset + x0, rowOffset + x1);
    }
  }
  return { mask, clampedBoxes };
}

/**
 * Verilen poligon listesini tarama cizgisi (scanline) ile rasterlestirip
 * ikili maskeye yazar (1 = GT PII piksel alani).
 */
export function rasterizePolygonsToMask(polys, width, height) {
  const gtMask = new Uint8Array(width * height);
  for (const poly of polys || []) {
    if (!Array.isArray(poly) || poly.length < 3) continue;
    let minY = height;
    let maxY = 0;
    for (const [, py] of poly) {
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const yStart = clamp(Math.floor(minY), 0, height - 1);
    const yEnd = clamp(Math.ceil(maxY), 0, height);
    const n = poly.length;

    for (let y = yStart; y < yEnd; y += 1) {
      const sy = y + 0.5;
      const xs = [];
      for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if ((yi <= sy && yj > sy) || (yj <= sy && yi > sy)) {
          const t = (sy - yi) / (yj - yi);
          xs.push(xi + t * (xj - xi));
        }
      }
      xs.sort((a, b) => a - b);
      const rowOff = y * width;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const x0 = clamp(Math.floor(xs[k]), 0, width);
        const x1 = clamp(Math.ceil(xs[k + 1]), 0, width);
        if (x1 > x0) {
          gtMask.fill(1, rowOff + x0, rowOff + x1);
        }
      }
    }
  }
  return gtMask;
}

/**
 * Tek bir GT PII varligi icin Sensitive Region Coverage hesaplar:
 *   Coverage = |GT_PII ∩ Mask_redaction| / |GT_PII|
 * Ayrica piksel-bazli karsilastirma icin RGBA tamponunda maske piksellerinin
 * gercekten #000000 oldugunu da dogrular.
 */
export function computeEntityVisualCoverage(polys, width, height, redactionMask, redactedRgba = null) {
  const gtMask = rasterizePolygonsToMask(polys, width, height);
  let gtPixels = 0;
  let coveredPixels = 0;
  let verifiedBlackPixels = 0;

  for (let i = 0; i < gtMask.length; i += 1) {
    if (gtMask[i] === 1) {
      gtPixels += 1;
      if (redactionMask[i] === 1) {
        coveredPixels += 1;
        if (redactedRgba) {
          const p = i * 4;
          if (redactedRgba[p] === 0 && redactedRgba[p + 1] === 0 && redactedRgba[p + 2] === 0) {
            verifiedBlackPixels += 1;
          }
        }
      }
    }
  }

  const coverage = gtPixels > 0 ? coveredPixels / gtPixels : 0;
  let status = 'unredacted';
  if (coverage >= 0.95) status = 'fully_redacted';
  else if (coverage >= 0.05) status = 'partially_redacted';

  return {
    gtPixels,
    coveredPixels,
    verifiedBlackPixels: redactedRgba ? verifiedBlackPixels : coveredPixels,
    coverage: Number(coverage.toFixed(4)),
    coveragePct: Number((coverage * 100).toFixed(2)),
    status,
  };
}

/**
 * Dijital PDF'ler icin murekkep-agirlikli Sensitive Region Coverage:
 * pdftotext -bbox-layout dikey satir bosluklarini (white margin) sisebildiginden,
 * orijinal karartilmamis PDF sayfasindaki gercek koyu murekkep pikselleri
 * (luminance < inkThreshold) uzerinden |GT_Ink ∩ Mask_redaction| / |GT_Ink| hesaplar.
 */
export function computeInkWeightedVisualCoverage(
  polys,
  width,
  height,
  redactionMask,
  unredactedRgba,
  { inkThreshold = 210 } = {}
) {
  const gtMask = rasterizePolygonsToMask(polys, width, height);
  let gtInkPixels = 0;
  let coveredInkPixels = 0;
  let rawGtPixels = 0;
  let rawCoveredPixels = 0;

  for (let i = 0; i < gtMask.length; i += 1) {
    if (gtMask[i] !== 1) continue;
    rawGtPixels += 1;
    if (redactionMask[i] === 1) rawCoveredPixels += 1;
    const p = i * 4;
    const lum = 0.299 * unredactedRgba[p] + 0.587 * unredactedRgba[p + 1] + 0.114 * unredactedRgba[p + 2];
    if (lum < inkThreshold) {
      gtInkPixels += 1;
      if (redactionMask[i] === 1) coveredInkPixels += 1;
    }
  }

  const coverage = gtInkPixels > 0 ? coveredInkPixels / gtInkPixels : rawGtPixels > 0 ? rawCoveredPixels / rawGtPixels : 0;
  let status = 'unredacted';
  if (coverage >= 0.95) status = 'fully_redacted';
  else if (coverage >= 0.05) status = 'partially_redacted';

  return {
    gtPixels: gtInkPixels,
    coveredPixels: coveredInkPixels,
    coverage: Number(coverage.toFixed(4)),
    coveragePct: Number((coverage * 100).toFixed(2)),
    status,
  };
}

/**
 * Karartma Mekanizmasi Butunlugu (Mechanism Integrity):
 * WasmDoc'un karartma kutusu cizdigi tum piksellerin cikti RGBA tamponunda
 * geri dondurulemez bicimde #000000 oldugunu piksel-piksel dogrular.
 */
export function verifyRedactionMaskBlackIntegrity(redactionMask, redactedRgba) {
  let maskedPixels = 0;
  let nonBlackPixels = 0;
  for (let i = 0; i < redactionMask.length; i += 1) {
    if (redactionMask[i] !== 1) continue;
    maskedPixels += 1;
    const p = i * 4;
    if (redactedRgba[p] !== 0 || redactedRgba[p + 1] !== 0 || redactedRgba[p + 2] !== 0) {
      nonBlackPixels += 1;
    }
  }
  return {
    maskedPixels,
    nonBlackPixels,
    intact: nonBlackPixels === 0,
  };
}

/**
 * Bir belgedeki tum GT PII bolgelerinin birlesimine gore piksel-bazli asiri karartma
 * (GT disi karartilan alan / toplam sayfa alani) hesaplar.
 */
export function computeDocumentPixelOverRedaction(allGtPolys, width, height, redactionMask, marginPx = 6) {
  const dilatedPolys = (allGtPolys || []).map((poly) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of poly) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return [
      [minX - marginPx, minY - marginPx],
      [maxX + marginPx, minY - marginPx],
      [maxX + marginPx, maxY + marginPx],
      [minX - marginPx, maxY + marginPx],
    ];
  });
  const allowedMask = rasterizePolygonsToMask(dilatedPolys, width, height);
  let totalRedactedPixels = 0;
  let outsideGtPixels = 0;
  for (let i = 0; i < redactionMask.length; i += 1) {
    if (redactionMask[i] === 1) {
      totalRedactedPixels += 1;
      if (allowedMask[i] === 0) outsideGtPixels += 1;
    }
  }
  const totalPixels = Math.max(1, width * height);
  return {
    totalRedactedPixels,
    outsideGtPixels,
    redactedAreaPct: Number(((totalRedactedPixels / totalPixels) * 100).toFixed(3)),
    overRedactedAreaPct: Number(((outsideGtPixels / totalPixels) * 100).toFixed(3)),
  };
}

// --- Harici OCR sizinti siniflandirici (Tam + Kismi sizinti) ---

const GENERIC_ADDRESS_STOPWORDS = new Set([
  'no', 'kat', 'daire', 'blok', 'mah', 'mahallesi', 'mahalle',
  'cad', 'caddesi', 'cadde', 'sok', 'sokak', 'sokagi', 'bulvar', 'bulvari', 'blv',
  'ic', 'kapi', 'apt', 'sitesi', 'sk',
]);

function foldTr(str) {
  return String(str || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/i̇/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u');
}

function normAlnum(str) {
  return foldTr(str).replace(/[^a-z0-9]/g, '');
}

function normDigits(str) {
  return String(str || '')
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/\D/g, '');
}

function tokenizeWords(str) {
  return foldTr(str)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array(n + 1);
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function hasFuzzyWindowMatch(haystack, needle, maxDist = 1) {
  if (!needle || !haystack) return false;
  if (haystack.includes(needle)) return true;
  if (maxDist <= 0 || needle.length < 6) return false;
  const L = needle.length;
  for (let i = 0; i <= haystack.length - L; i += 1) {
    const sub = haystack.slice(i, i + L);
    let diff = 0;
    for (let k = 0; k < L; k += 1) {
      if (sub[k] !== needle[k]) {
        diff += 1;
        if (diff > maxDist) break;
      }
    }
    if (diff <= maxDist) return true;
  }
  return false;
}

function longestCommonSubstringLen(a, b) {
  if (!a || !b) return 0;
  let best = 0;
  let prev = new Uint16Array(b.length + 1);
  let curr = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = prev[j - 1] + 1;
        if (curr[j] > best) best = curr[j];
      } else {
        curr[j] = 0;
      }
    }
    [prev, curr] = [curr, prev];
    curr.fill(0);
  }
  return best;
}

function longestCommonSubstringNonTrivial(a, b, minDistinctChars = 2) {
  if (!a || !b) return { len: 0, sub: '' };
  let bestLen = 0;
  let bestEnd = 0;
  let prev = new Uint16Array(b.length + 1);
  let curr = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = prev[j - 1] + 1;
        if (curr[j] > bestLen) {
          const cand = a.slice(i - curr[j], i);
          if (new Set(cand).size >= minDistinctChars) {
            bestLen = curr[j];
            bestEnd = i;
          }
        }
      } else {
        curr[j] = 0;
      }
    }
    [prev, curr] = [curr, prev];
    curr.fill(0);
  }
  return { len: bestLen, sub: bestLen > 0 ? a.slice(bestEnd - bestLen, bestEnd) : '' };
}

/**
 * Harici OCR metni icinde tek bir GT PII varliginin tam veya kismi olarak
 * okunabilir kalip kalmadigini siniflandirir.
 * options.hardNegatives: Belgedeki bilinen PII-disi kurum/baslik dizeleri (yanlis kismi alarmi onler).
 * Donus: { status: 'none' | 'partial' | 'full', detail: string }
 */
export function checkExternalOcrEntityLeak(ocrText, entity, options = {}) {
  const cat = String(entity?.category || '');
  const val = String(entity?.value || '').trim();
  if (!val || !ocrText || !ocrText.trim()) {
    return { status: 'none', detail: '' };
  }

  let effectiveText = ocrText;
  const hardNegs = Array.isArray(options.hardNegatives) ? options.hardNegatives : [];
  if (hardNegs.length > 0 && (cat === 'ADDRESS' || cat === 'PERSON')) {
    let folded = foldTr(effectiveText);
    for (const hn of hardNegs) {
      const fhn = foldTr(hn).trim();
      if (fhn.length >= 6) {
        folded = folded.split(fhn).join(' ');
        // Tekil kelimeler (orn. "ataturk universitesi") OCR gurultusune ragmen kurum adiysa cikar
        const toks = tokenizeWords(fhn);
        if (toks.length >= 2) {
          const pairRe = new RegExp(toks.slice(0, 2).join('\\s+'), 'g');
          folded = folded.replace(pairRe, ' ');
          const tailRe = new RegExp(toks.slice(-2).join('\\s+'), 'g');
          folded = folded.replace(tailRe, ' ');
        }
      }
    }
    effectiveText = folded;
  }

  const ocrAlnum = normAlnum(effectiveText);
  const ocrDigits = normDigits(effectiveText);
  const ocrWordSet = new Set(tokenizeWords(effectiveText));

  if (cat === 'TCKN') {
    const target = val.replace(/\D/g, '');
    if (target.length === 11) {
      if (hasFuzzyWindowMatch(ocrDigits, target, 1)) {
        return { status: 'full', detail: '11-digit TCKN readable (<=1 char diff)' };
      }
      const lcs = longestCommonSubstringNonTrivial(ocrDigits, target, 2);
      if (lcs.len >= 6) {
        return { status: 'partial', detail: `${lcs.len}/11 consecutive TCKN digits readable` };
      }
    }
    return { status: 'none', detail: '' };
  }

  if (cat === 'VKN') {
    const target = val.replace(/\D/g, '');
    if (target.length === 10) {
      if (hasFuzzyWindowMatch(ocrDigits, target, 1)) {
        return { status: 'full', detail: '10-digit VKN readable (<=1 char diff)' };
      }
      const lcs = longestCommonSubstringNonTrivial(ocrDigits, target, 2);
      if (lcs.len >= 6) {
        return { status: 'partial', detail: `${lcs.len}/10 consecutive VKN digits readable` };
      }
    }
    return { status: 'none', detail: '' };
  }

  if (cat === 'CREDIT_CARD') {
    const target = val.replace(/\D/g, '');
    if (target.length >= 13) {
      if (hasFuzzyWindowMatch(ocrDigits, target, 1)) {
        return { status: 'full', detail: 'full card number readable' };
      }
      const lcs = longestCommonSubstringNonTrivial(ocrDigits, target, 2);
      if (lcs.len >= 8) {
        return { status: 'partial', detail: `${lcs.len}/${target.length} consecutive card digits readable` };
      }
    }
    return { status: 'none', detail: '' };
  }

  if (cat === 'IBAN') {
    const target = normAlnum(val);
    const digitsOnly = val.replace(/\D/g, '');
    if (target.length >= 16) {
      if (hasFuzzyWindowMatch(ocrAlnum, target, 2) || hasFuzzyWindowMatch(ocrDigits, digitsOnly, 2)) {
        return { status: 'full', detail: 'full IBAN readable (<=2 char diff)' };
      }
      const accountTail = digitsOnly.slice(-16);
      const lcs = longestCommonSubstringNonTrivial(ocrDigits, accountTail, 2);
      if (lcs.len >= 8) {
        return { status: 'partial', detail: `${lcs.len}/16 IBAN account digits readable` };
      }
    }
    return { status: 'none', detail: '' };
  }

  if (cat === 'PHONE') {
    const digits = val.replace(/\D/g, '');
    const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
    const last7 = digits.length >= 7 ? digits.slice(-7) : digits;
    if (last10.length >= 10 && hasFuzzyWindowMatch(ocrDigits, last10, 1)) {
      return { status: 'full', detail: '10-digit phone readable' };
    }
    if (last7.length >= 7 && ocrDigits.includes(last7)) {
      return { status: 'partial', detail: '7-digit subscriber phone suffix readable' };
    }
    return { status: 'none', detail: '' };
  }

  if (cat === 'BIRTH_DATE') {
    const targetDigits = val.replace(/\D/g, '');
    if (targetDigits.length === 8 && ocrDigits.includes(targetDigits)) {
      return { status: 'full', detail: 'full birth date readable' };
    }
    const targetAlnum = normAlnum(val);
    if (targetAlnum.length >= 6 && ocrAlnum.includes(targetAlnum)) {
      return { status: 'full', detail: 'birth date string readable' };
    }
    return { status: 'none', detail: '' };
  }

  if (cat === 'EMAIL') {
    const lower = foldTr(val);
    const [localRaw, domainRaw] = lower.split('@');
    const localAlnum = normAlnum(localRaw || '');
    const domainAlnum = normAlnum(domainRaw || '');
    const fullAlnum = normAlnum(val);
    const foldedText = foldTr(effectiveText);

    const hasLocalDotForm = localRaw && localRaw.length >= 5 && foldedText.includes(localRaw);
    const hasLocal = localAlnum.length >= 5 && ocrAlnum.includes(localAlnum);
    const hasDomain = domainAlnum.length >= 5 && ocrAlnum.includes(domainAlnum);
    if ((fullAlnum.length >= 8 && hasFuzzyWindowMatch(ocrAlnum, fullAlnum, 2)) || (hasLocal && hasDomain)) {
      return { status: 'full', detail: 'full email (local+domain) readable' };
    }
    // Kismi e-posta sizintisi icin gercek e-posta bicimini (noktali yerel kisim veya domain parcasi) ara;
    // aksi halde ayri bir kacirilan KISI adinin bosluksuz birlesimiyle karismasin
    if (hasLocalDotForm) {
      return { status: 'partial', detail: `email local-part '${localRaw}' readable` };
    }
    const localLcs = localAlnum.length >= 5 ? longestCommonSubstringLen(ocrAlnum, localAlnum) : 0;
    if (localLcs >= Math.max(5, Math.floor(localAlnum.length * 0.75)) && hasDomain) {
      return { status: 'full', detail: 'OCR-noisy full email readable' };
    }
    return { status: 'none', detail: '' };
  }

  if (cat === 'PERSON') {
    const toks = tokenizeWords(val).filter((t) => t.length >= 2);
    if (toks.length === 0) return { status: 'none', detail: '' };
    const matched = toks.filter((t) => {
      if (ocrWordSet.has(t)) return true;
      if (t.length >= 4) {
        for (const ow of ocrWordSet) {
          if (Math.abs(ow.length - t.length) <= 1 && levenshtein(ow, t) <= 1) return true;
        }
      }
      return false;
    });
    if (matched.length === toks.length) {
      return { status: 'full', detail: `all ${toks.length} name tokens readable` };
    }
    // Tek basina soyadi veya >=4 harfli ad tokeni acikta kaldiysa kismi sizinti
    const substantive = matched.filter((t) => t.length >= 4);
    if (substantive.length >= 1) {
      return { status: 'partial', detail: `partial name token(s) readable: ${substantive.join(', ')}` };
    }
    return { status: 'none', detail: '' };
  }

  if (cat === 'ADDRESS') {
    const allToks = tokenizeWords(val).filter((t) => t.length >= 3 && !GENERIC_ADDRESS_STOPWORDS.has(t));
    if (allToks.length === 0) return { status: 'none', detail: '' };
    const matched = allToks.filter((t) => {
      if (ocrWordSet.has(t)) return true;
      if (t.length >= 5) {
        for (const ow of ocrWordSet) {
          if (Math.abs(ow.length - t.length) <= 1 && levenshtein(ow, t) <= 1) return true;
        }
      }
      return false;
    });
    const ratio = matched.length / allToks.length;
    if (ratio >= 0.75) {
      return { status: 'full', detail: `${matched.length}/${allToks.length} address tokens readable` };
    }
    const longMatched = matched.filter((t) => t.length >= 4);
    if (longMatched.length >= 2 || (allToks.length <= 3 && longMatched.length >= 1)) {
      return { status: 'partial', detail: `${matched.length}/${allToks.length} address tokens readable (${longMatched.slice(0, 4).join(', ')})` };
    }
    return { status: 'none', detail: '' };
  }

  // Fallback
  const target = normAlnum(val);
  if (target.length >= 4 && ocrAlnum.includes(target)) {
    return { status: 'full', detail: 'exact normalized match' };
  }
  return { status: 'none', detail: '' };
}

// --- Standart Varlik Duzeyi + Kati PII Degerlendirme (mevcut repo ile %100 uyumlu) ---

export function normalizeForEntityMatch(category, value) {
  const s = String(value || '').toLocaleLowerCase('tr-TR').trim();
  if (['TCKN', 'VKN', 'CREDIT_CARD', 'IBAN'].includes(category)) {
    return s.replace(/[^a-z0-9]/g, '');
  }
  if (category === 'PHONE') {
    const digits = s.replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : digits;
  }
  if (category === 'EMAIL') {
    return s.replace(/[^a-z0-9.]/g, '');
  }
  return s.replace(/\s+/g, ' ');
}

export function deduplicatePredictions(preds) {
  const seen = new Set();
  const unique = [];
  for (const p of preds) {
    const key = `${p.category}::${normalizeForEntityMatch(p.category, p.value)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(p);
    }
  }
  return unique;
}

export function evaluateEntityLevelPii(gtList, predList) {
  const matchedGt = new Set();
  const matchedPred = new Set();

  const isEntityMatch = (g, p) => {
    if (g.category !== p.category) return false;
    const ng = normalizeForEntityMatch(g.category, g.value);
    const np = normalizeForEntityMatch(p.category, p.value);
    if (!ng || !np) return false;
    if (ng === np) return true;
    if (g.category === 'EMAIL') {
      const [gLocal, gDom] = String(g.value).toLowerCase().split('@');
      const pLower = String(p.value).toLowerCase();
      return Boolean(gLocal && gDom && pLower.includes(gLocal.slice(0, 5)) && pLower.includes(gDom));
    }
    if (g.category === 'ADDRESS' || g.category === 'PERSON') {
      const gToks = ng.split(' ').filter((t) => t.length >= 2);
      const pToks = np.split(' ').filter((t) => t.length >= 2);
      if (!gToks.length || !pToks.length) return false;
      const hit = gToks.filter((t) => pToks.includes(t)).length;
      return hit / gToks.length >= 0.65;
    }
    if (g.category === 'IBAN' || g.category === 'TCKN') {
      const normOcr = (x) => x.replace(/o/g, '0').replace(/[il|]/g, '1');
      if (normOcr(ng) === normOcr(np)) return true;
    }
    return ng.includes(np) || np.includes(ng);
  };

  for (let pi = 0; pi < predList.length; pi += 1) {
    for (let gi = 0; gi < gtList.length; gi += 1) {
      if (matchedGt.has(gi)) continue;
      if (isEntityMatch(gtList[gi], predList[pi])) {
        matchedGt.add(gi);
        matchedPred.add(pi);
        break;
      }
    }
  }

  return {
    tp: matchedGt.size,
    fp: predList.length - matchedPred.size,
    fn: gtList.length - matchedGt.size,
    matchedGtIndices: matchedGt,
    missed: gtList.filter((_, idx) => !matchedGt.has(idx)),
    falsePositives: predList.filter((_, idx) => !matchedPred.has(idx)),
  };
}

export function calcPrf(tp, fp, fn) {
  const p = tp + fp > 0 ? tp / (tp + fp) : fn === 0 ? 1 : 0;
  const r = tp + fn > 0 ? tp / (tp + fn) : fp === 0 ? 1 : 0;
  const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
  return {
    gt: tp + fn,
    tp,
    fp,
    fn,
    precisionPct: Number((p * 100).toFixed(2)),
    recallPct: Number((r * 100).toFixed(2)),
    f1Pct: Number((f1 * 100).toFixed(2)),
  };
}
