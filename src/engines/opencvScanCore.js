import {
  DEFAULT_DETECT_EDGE,
  DEFAULT_MAX_SCAN_EDGE,
  DEFAULT_SAFETY_SHRINK,
  applySafetyShrink,
  computeSafeDimensions,
  computeWarpedDimensions,
  createDefaultQuad,
  orderQuadCorners,
  validateDocumentQuad,
} from '../utils/scanGeometry';

function createMatTracker() {
  const items = [];
  return {
    track(obj) {
      if (obj) items.push(obj);
      return obj;
    },
    disposeAll() {
      for (let i = items.length - 1; i >= 0; i -= 1) {
        try {
          if (items[i] && typeof items[i].delete === 'function') {
            items[i].delete();
          }
        } catch {
          // Zaten serbest bırakılmış olabilir
        }
      }
      items.length = 0;
    },
  };
}

function estimateChannelPercentile(channelMat, percentile = 0.5) {
  const data = channelMat.data;
  if (!data || data.length === 0) return 128;

  const hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(data.length / 16384));
  let total = 0;
  for (let i = 0; i < data.length; i += step) {
    hist[data[i]] += 1;
    total += 1;
  }

  const clamped = Math.max(0, Math.min(1, percentile));
  const target = total * clamped;
  let acc = 0;
  for (let val = 0; val < 256; val += 1) {
    acc += hist[val];
    if (acc >= target) return val;
  }
  return 255;
}

function estimateGrayMedian(grayMat) {
  return estimateChannelPercentile(grayMat, 0.5);
}

function extractContourPoints(approxMat) {
  const pts = [];
  const data = approxMat.data32S;
  for (let i = 0; i < approxMat.rows; i += 1) {
    pts.push({ x: data[i * 2], y: data[i * 2 + 1] });
  }
  return pts;
}

function countBorderTouchingCorners(corners, detW, detH) {
  const marginX = Math.max(4, detW * 0.02);
  const marginY = Math.max(4, detH * 0.02);
  let count = 0;
  for (const p of corners) {
    const nearLeft = p.x <= marginX;
    const nearRight = p.x >= detW - marginX;
    const nearTop = p.y <= marginY;
    const nearBottom = p.y >= detH - marginY;
    if ((nearLeft || nearRight) && (nearTop || nearBottom)) {
      count += 1;
    } else if (nearLeft || nearRight || nearTop || nearBottom) {
      count += 0.5;
    }
  }
  return count;
}

/**
 * Düz tarayıcı (flatbed) veya dijital ekran görüntüsü tespiti:
 * 4 dış kenar şeridinin tamamı tekdüze saf tarayıcı beyazı (R,G,B >= 232, düşük renk sapması)
 * ve iç kısımda gerçek metin/mürekkep varsa görsel zaten düz taranmış bir sayfadır;
 * Canny çalıştırmak iç tablo veya kutuları yanlışlıkla belge sınırı sanacaktır.
 */
function detectFlatScannedPage(detRgba) {
  const w = detRgba.cols;
  const h = detRgba.rows;
  const data = detRgba.data;
  if (w < 64 || h < 64 || !data) return false;

  const stripX = Math.max(2, Math.round(w * 0.035));
  const stripY = Math.max(2, Math.round(h * 0.035));
  const innerSkipX = Math.max(1, Math.round(w * 0.01));
  const innerSkipY = Math.max(1, Math.round(h * 0.01));
  const stepX = Math.max(1, Math.floor(w / 160));
  const stepY = Math.max(1, Math.floor(h / 160));

  const isScannerWhite = (idx) => {
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    return minC >= 220 && maxC - minC <= 18;
  };

  const horizBorderRatio = (yStart, yEnd) => {
    let white = 0;
    let total = 0;
    const yStep = Math.max(1, Math.floor((yEnd - yStart) / 4));
    for (let y = yStart; y < yEnd; y += yStep) {
      for (let x = innerSkipX; x < w - innerSkipX; x += stepX) {
        total += 1;
        if (isScannerWhite((y * w + x) * 4)) white += 1;
      }
    }
    return total > 0 ? white / total : 0;
  };

  const vertBorderRatio = (xStart, xEnd) => {
    let white = 0;
    let total = 0;
    const xStep = Math.max(1, Math.floor((xEnd - xStart) / 4));
    for (let y = innerSkipY; y < h - innerSkipY; y += stepY) {
      for (let x = xStart; x < xEnd; x += xStep) {
        total += 1;
        if (isScannerWhite((y * w + x) * 4)) white += 1;
      }
    }
    return total > 0 ? white / total : 0;
  };

  // Fotokopi kenarındaki 1% ince siyah şeridi atlayarak hem dış hem hafif iç kenar şeridini ölç
  const topRatio = Math.max(
    horizBorderRatio(0, stripY),
    horizBorderRatio(innerSkipY, Math.min(h, innerSkipY + stripY))
  );
  const botRatio = Math.max(
    horizBorderRatio(h - stripY, h),
    horizBorderRatio(Math.max(0, h - innerSkipY - stripY), h - innerSkipY)
  );
  const leftRatio = Math.max(
    vertBorderRatio(0, stripX),
    vertBorderRatio(innerSkipX, Math.min(w, innerSkipX + stripX))
  );
  const rightRatio = Math.max(
    vertBorderRatio(w - stripX, w),
    vertBorderRatio(Math.max(0, w - innerSkipX - stripX), w - innerSkipX)
  );

  const sideRatios = [topRatio, botRatio, leftRatio, rightRatio].sort((a, b) => a - b);

  // İç bölgede mürekkep varlığı + tüm görselin monokrom/düz tarayıcı karakteristiği
  let ink = 0;
  let brightWhite = 0;
  let chromaSum = 0;
  let total = 0;
  const x0 = Math.round(w * 0.08);
  const x1 = Math.round(w * 0.92);
  const y0 = Math.round(h * 0.08);
  const y1 = Math.round(h * 0.92);
  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      chromaSum += maxC - minC;
      total += 1;
      if (lum < 185) ink += 1;
      if (lum >= 215 && maxC - minC <= 14) brightWhite += 1;
    }
  }

  if (total === 0 || ink / total < 0.004) return false;

  const meanChroma = chromaSum / total;
  const brightRatio = brightWhite / total;

  // Durum 1: 4 kenarın tamamı saf tarayıcı beyazı
  if (sideRatios[0] >= 0.85) return true;

  // Durum 2: Gerçek monokrom/gri-ton düz tarama (kamera fotoğrafında asla meanChroma <= 3.5 olmaz)
  if (meanChroma <= 3.5 && brightRatio >= 0.65 && sideRatios[1] >= 0.72 && sideRatios[0] >= 0.45) {
    return true;
  }

  return false;
}

function estimateBorderMedianRgb(detRgba) {
  const w = detRgba.cols;
  const h = detRgba.rows;
  const data = detRgba.data;
  const stripX = Math.max(2, Math.round(w * 0.03));
  const stripY = Math.max(2, Math.round(h * 0.03));

  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  let borderCount = 0;

  const addPx = (x, y) => {
    const idx = (y * w + x) * 4;
    histR[data[idx]] += 1;
    histG[data[idx + 1]] += 1;
    histB[data[idx + 2]] += 1;
    borderCount += 1;
  };

  const stepX = Math.max(1, Math.floor(w / 120));
  const stepY = Math.max(1, Math.floor(h / 120));
  for (let x = 0; x < w; x += stepX) {
    addPx(x, Math.min(h - 1, Math.floor(stripY / 2)));
    addPx(x, Math.max(0, h - 1 - Math.floor(stripY / 2)));
  }
  for (let y = 0; y < h; y += stepY) {
    addPx(Math.min(w - 1, Math.floor(stripX / 2)), y);
    addPx(Math.max(0, w - 1 - Math.floor(stripX / 2)), y);
  }

  const medianHist = (hist) => {
    const target = borderCount * 0.5;
    let acc = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 128;
  };

  return {
    r: medianHist(histR),
    g: medianHist(histG),
    b: medianHist(histB),
  };
}

/**
 * Dış çerçeve (%3 kenar) piksellerinden arka plan medyan RGB rengini kestirip,
 * her pikselin bu arka plan rengine Öklid uzaklığını üreten genel ön-plan haritası.
 * Beyaz kağıt / renkli kimlik / gri masa / beyaz karton ayrımı için sabit kağıt rengi varsaymaz.
 */
/**
 * Gölge-değişmez (illumination-invariant) kromatiklik maskesi:
 * Dökülen gölge RGB parlaklığını çarpan olarak düşürür ancak normalize kromatiklik (R/S, G/S, B/S)
 * kağıt üzerinde sabit kalırken kağıt-masa/zemin sınırında keskin basamak oluşturur.
 */
function buildChromaticityContrastMask(cv, detRgba, bgRgb) {
  const local = createMatTracker();
  try {
    const w = detRgba.cols;
    const h = detRgba.rows;
    const data = detRgba.data;
    const bg = bgRgb || estimateBorderMedianRgb(detRgba);
    const bgSum = Math.max(15, bg.r + bg.g + bg.b);
    const bgNr = bg.r / bgSum;
    const bgNg = bg.g / bgSum;
    const bgNb = bg.b / bgSum;

    // Arka plan zaten nötr gri/beyaz ise kromatiklik tek başına ayırt edici değildir
    const bgChroma = Math.max(bg.r, bg.g, bg.b) - Math.min(bg.r, bg.g, bg.b);
    if (bgChroma < 14) {
      return null;
    }

    const distMat = local.track(new cv.Mat(h, w, cv.CV_8UC1));
    const distData = distMat.data;
    const pxCount = w * h;
    for (let i = 0; i < pxCount; i += 1) {
      const idx = i * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const sum = r + g + b;
      if (sum < 45) {
        distData[i] = 0;
        continue;
      }
      const dr = r / sum - bgNr;
      const dg = g / sum - bgNg;
      const db = b / sum - bgNb;
      // Kromatiklik mesafesini 0..255 aralığına ölçekle (tipik ahşap masa -> beyaz kağıt ~0.08..0.20)
      const val = Math.round(Math.sqrt(dr * dr + dg * dg + db * db) * 900);
      distData[i] = val > 255 ? 255 : val;
    }

    const blurred = local.track(new cv.Mat());
    cv.GaussianBlur(distMat, blurred, new cv.Size(5, 5), 0);

    const otsuTmp = local.track(new cv.Mat());
    const otsuThresh = cv.threshold(blurred, otsuTmp, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
    const finalThresh = Math.max(24, Math.min(95, Math.round(otsuThresh)));

    const mask = new cv.Mat();
    cv.threshold(blurred, mask, finalThresh, 255, cv.THRESH_BINARY);

    const openKernel = local.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5))
    );
    const closeKernel = local.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(13, 13))
    );
    cv.morphologyEx(mask, mask, cv.MORPH_OPEN, openKernel);
    cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, closeKernel);
    return mask;
  } finally {
    local.disposeAll();
  }
}

function buildBorderContrastMask(cv, detRgba, bgRgb) {
  const local = createMatTracker();
  try {
    const w = detRgba.cols;
    const h = detRgba.rows;
    const data = detRgba.data;
    const { r: bgR, g: bgG, b: bgB } = bgRgb || estimateBorderMedianRgb(detRgba);

    const distMat = local.track(new cv.Mat(h, w, cv.CV_8UC1));
    const distData = distMat.data;
    const pxCount = w * h;
    for (let i = 0; i < pxCount; i += 1) {
      const idx = i * 4;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      // Aşırı koyu metin piksellerinin (d≈255) Otsu eşiğini belge gövdesinin üstüne çekmesini önlemek için tavanla
      const d = Math.sqrt(dr * dr + dg * dg + db * db);
      distData[i] = d > 128 ? 128 : Math.round(d);
    }

    const blurred = local.track(new cv.Mat());
    cv.GaussianBlur(distMat, blurred, new cv.Size(5, 5), 0);

    const otsuTmp = local.track(new cv.Mat());
    const otsuThresh = cv.threshold(blurred, otsuTmp, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
    const finalThresh = Math.max(22, Math.min(58, Math.round(otsuThresh)));

    const mask = new cv.Mat();
    cv.threshold(blurred, mask, finalThresh, 255, cv.THRESH_BINARY);

    // İnce köprüleri (kablo/kalem/parmak) önce OPEN ile kır, sonra iç boşlukları CLOSE ile doldur
    const openKernel = local.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5))
    );
    const closeKernel = local.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(11, 11))
    );
    cv.morphologyEx(mask, mask, cv.MORPH_OPEN, openKernel);
    cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, closeKernel);
    return mask;
  } finally {
    local.disposeAll();
  }
}

/**
 * Bir aday dörtgeni salt geometriyle değil, doğrudan görüntü pikselleriyle puanlar:
 * 1) 4-Kenar Basamak Kontrastı: Her kenarın iç (belge) ve dış (masa/arka plan) tarafında gerçek renk basamağı var mı?
 *    Görüntü sınırına (x=0 / width) yapışan sahte kenarların basamak desteği sıfırdır.
 * 2) İç Homojenlik (MAD) ve Arka Plan Kirliliği: Dörtgenin içi tekdüze kağıt/kart yüzeyi mi,
 *    yoksa yarısı ahşap masa / ten rengi arka planla mı dolu?
 */
function scoreQuadVisualEvidence(detRgba, corners, bgRgb) {
  const w = detRgba.cols;
  const h = detRgba.rows;
  const data = detRgba.data;
  const [tl, tr, br, bl] = corners;

  const cx = (tl.x + tr.x + br.x + bl.x) * 0.25;
  const cy = (tl.y + tr.y + br.y + bl.y) * 0.25;

  const sampleRgb = (fx, fy) => {
    const x = Math.max(0, Math.min(w - 1, Math.round(fx)));
    const y = Math.max(0, Math.min(h - 1, Math.round(fy)));
    const idx = (y * w + x) * 4;
    return [data[idx], data[idx + 1], data[idx + 2]];
  };

  const inOff = Math.max(5, Math.round(Math.min(w, h) * 0.014));
  const outOff = Math.max(6, Math.round(Math.min(w, h) * 0.018));
  const borderTol = Math.max(3, Math.round(Math.min(w, h) * 0.006));

  // --- (1) 4 Kenar Basamak Kontrastı ---
  const edgeScores = [];
  let borderGluedEdges = 0;

  for (let i = 0; i < 4; i += 1) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey);
    if (len < 8) {
      edgeScores.push(0);
      continue;
    }

    // Merkeze doğru iç birim normal
    let nx = -ey / len;
    let ny = ex / len;
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    if (nx * (cx - midX) + ny * (cy - midY) < 0) {
      nx = -nx;
      ny = -ny;
    }

    const samples = 14;
    let supported = 0;
    let borderHits = 0;
    let deltaSum = 0;

    for (let s = 0; s < samples; s += 1) {
      const t = 0.12 + (0.76 * s) / (samples - 1);
      const px = a.x + ex * t;
      const py = a.y + ey * t;

      const onBorder =
        px <= borderTol || px >= w - 1 - borderTol || py <= borderTol || py >= h - 1 - borderTol;
      if (onBorder) {
        borderHits += 1;
        continue;
      }

      const ox = px - nx * outOff;
      const oy = py - ny * outOff;
      if (ox < 0 || ox >= w || oy < 0 || oy >= h) {
        borderHits += 1;
        continue;
      }

      const ix = px + nx * inOff;
      const iy = py + ny * inOff;
      const [ir, ig, ib] = sampleRgb(ix, iy);
      const [or, og, ob] = sampleRgb(ox, oy);
      const delta = Math.sqrt((ir - or) ** 2 + (ig - og) ** 2 + (ib - ob) ** 2);
      deltaSum += Math.min(100, delta);
      if (delta >= 22) supported += 1;
    }

    if (borderHits >= samples * 0.6) {
      borderGluedEdges += 1;
    }

    const supportFrac = supported / samples;
    const strengthFrac = Math.min(1, deltaSum / (samples * 55));
    edgeScores.push(0.65 * supportFrac + 0.35 * strengthFrac);
  }

  const sortedEdges = [...edgeScores].sort((a, b) => a - b);
  const edgeMean = (sortedEdges[0] + sortedEdges[1] + sortedEdges[2] + sortedEdges[3]) * 0.25;
  const weakTwoMean = (sortedEdges[0] + sortedEdges[1]) * 0.5;
  const edgeSupport = 0.52 * edgeMean + 0.48 * weakTwoMean;

  // --- (2) İç Homojenlik (MAD) ve Arka Plan Kirliliği ---
  const gridN = 9;
  const lumas = [];
  const surfacePixels = [];
  let bgMatchCount = 0;

  for (let gy = 0; gy < gridN; gy += 1) {
    const v = 0.1 + (0.8 * gy) / (gridN - 1);
    const lx = tl.x + (bl.x - tl.x) * v;
    const ly = tl.y + (bl.y - tl.y) * v;
    const rx = tr.x + (br.x - tr.x) * v;
    const ry = tr.y + (br.y - tr.y) * v;

    for (let gx = 0; gx < gridN; gx += 1) {
      const u = 0.1 + (0.8 * gx) / (gridN - 1);
      const px = lx + (rx - lx) * u;
      const py = ly + (ry - ly) * u;
      const [r, g, b] = sampleRgb(px, py);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      // Koyu metin ve koyu kimlik başlıklarını yüzey homojenliği cezasına dahil etme
      if (luma < 82) continue;
      lumas.push(luma);
      surfacePixels.push([r, g, b]);

      const bgDist = Math.sqrt((r - bgRgb.r) ** 2 + (g - bgRgb.g) ** 2 + (b - bgRgb.b) ** 2);
      if (bgDist < 24) {
        bgMatchCount += 1;
      }
    }
  }

  let interiorQuality = 0.5;
  if (surfacePixels.length >= 12) {
    const sortedL = [...lumas].sort((a, b) => a - b);
    const medL = sortedL[Math.floor(sortedL.length / 2)];
    const absDevs = sortedL.map((val) => Math.abs(val - medL)).sort((a, b) => a - b);
    const madL = absDevs[Math.floor(absDevs.length / 2)];

    const medR = [...surfacePixels].map((p) => p[0]).sort((a, b) => a - b)[Math.floor(surfacePixels.length / 2)];
    const medG = [...surfacePixels].map((p) => p[1]).sort((a, b) => a - b)[Math.floor(surfacePixels.length / 2)];
    const medB = [...surfacePixels].map((p) => p[2]).sort((a, b) => a - b)[Math.floor(surfacePixels.length / 2)];

    let colorDevSum = 0;
    for (const [r, g, b] of surfacePixels) {
      colorDevSum += Math.sqrt((r - medR) ** 2 + (g - medG) ** 2 + (b - medB) ** 2);
    }
    const meanColorDev = colorDevSum / surfacePixels.length;
    const bgMatchRatio = bgMatchCount / surfacePixels.length;

    const uniformityScore = Math.max(0.15, Math.min(1, 1 - Math.max(0, madL - 10) / 42));
    const colorCleanScore = Math.max(0.15, Math.min(1, 1 - Math.max(0, meanColorDev - 14) / 52));
    const nonBgScore = Math.max(0.1, Math.min(1, 1 - bgMatchRatio * 1.55));
    interiorQuality = 0.35 * uniformityScore + 0.3 * colorCleanScore + 0.35 * nonBgScore;
  }

  const borderPenalty = borderGluedEdges >= 2 ? 0.55 : borderGluedEdges === 1 ? 0.85 : 1;

  return {
    edgeSupport,
    interiorQuality,
    borderGluedEdges,
    visualScore: (0.58 * edgeSupport + 0.42 * interiorQuality) * borderPenalty,
  };
}

function extractCandidatesFromMask(
  cv,
  maskMat,
  detW,
  detH,
  { allowMinAreaRect = false, rejectFrameFlood = false, maxResults = 3 } = {}
) {
  const local = createMatTracker();
  try {
    const contours = local.track(new cv.MatVector());
    const hierarchy = local.track(new cv.Mat());
    cv.findContours(maskMat, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    const imgArea = detW * detH;
    // Uzaktan çekilen fiş/kart belgelerini (alan %3.5–%8) kaybetmemek için genel alt sınır
    const minArea = imgArea * 0.035;

    const candidates = [];
    for (let i = 0; i < contours.size(); i += 1) {
      const cnt = contours.get(i);
      const area = cv.contourArea(cnt);
      cnt.delete();
      if (area >= minArea) {
        candidates.push({ index: i, area });
      }
    }

    candidates.sort((a, b) => b.area - a.area);
    const topCandidates = candidates.slice(0, 10);
    const epsilons = [0.02, 0.03, 0.04, 0.015, 0.05];

    const found = [];

    const evaluateCandidate = (pts, contourArea, isMinRect = false) => {
      const check = validateDocumentQuad(pts, detW, detH, { minAreaRatio: 0.035 });
      if (!check.valid) return;

      const borderTouch = countBorderTouchingCorners(check.ordered, detW, detH);
      const isFrameFlood = borderTouch >= 2.5 && check.areaRatio > 0.82;

      // Renk/kontrast eşikleme maskesi tüm kadraja taşmışsa bu belgenin değil arka planın kendisidir
      if (rejectFrameFlood && isFrameFlood) {
        return;
      }

      // Küçük konturlarda (<%12 alan) gürültü parçacıklarını elemek için doluluk kontrolü
      const quadArea = check.areaRatio * imgArea;
      const rectangularity = quadArea > 0 ? Math.min(1, contourArea / quadArea) : 0;
      if (check.areaRatio < 0.12 && rectangularity < 0.65 && check.confidence < 0.65) {
        return;
      }

      let geomConfidence = check.confidence;
      if (isMinRect) {
        geomConfidence *= 0.88;
      }
      if (isFrameFlood) {
        geomConfidence = Math.min(geomConfidence * 0.55, 0.52);
      }

      let geomScore =
        geomConfidence * Math.pow(check.areaRatio, 0.30) * (0.65 + 0.35 * rectangularity);
      // Çok küçük (<%9 alan) kenar-dışı parçacıkların ana belgeyi bastırmasını önlemek için hafif merkez/alan dengesi
      if (check.areaRatio < 0.09) {
        const cx = (check.ordered[0].x + check.ordered[1].x + check.ordered[2].x + check.ordered[3].x) * 0.25;
        const cy = (check.ordered[0].y + check.ordered[1].y + check.ordered[2].y + check.ordered[3].y) * 0.25;
        const normDist = Math.hypot((cx - detW * 0.5) / detW, (cy - detH * 0.5) / detH);
        geomScore *= Math.max(0.55, 0.92 - normDist * 0.6);
      }
      if (isFrameFlood) {
        geomScore *= 0.35;
      }

      found.push({
        corners: check.ordered,
        confidence: Math.round(geomConfidence * 100) / 100,
        areaRatio: check.areaRatio,
        rectangularity,
        geomScore,
        isFrameFlood,
        isMinRect,
      });
    };

    for (const cand of topCandidates) {
      const cnt = contours.get(cand.index);
      try {
        const peri = cv.arcLength(cnt, true);
        if (peri <= 0) continue;

        let matchedPoly = false;
        for (const eps of epsilons) {
          const approx = new cv.Mat();
          try {
            cv.approxPolyDP(cnt, approx, eps * peri, true);
            if (approx.rows === 4) {
              const pts = extractContourPoints(approx);
              evaluateCandidate(pts, cand.area, false);
              matchedPoly = true;
              break;
            }
          } finally {
            approx.delete();
          }
        }

        // Gölge, parmak veya kağıt kırışıklığının konturda oluşturduğu iç girintileri köprülemek için
        // dışbükey zarf (convexHull) + Douglas-Peucker ile gerçek perspektif dörtgeni kurtar.
        if (cand.area >= imgArea * 0.05) {
          const hull = new cv.Mat();
          try {
            cv.convexHull(cnt, hull, false, true);
            const hullArea = cv.contourArea(hull);
            const solidity = hullArea > 0 ? cand.area / hullArea : 0;
            if (solidity >= 0.72) {
              const hullPeri = cv.arcLength(hull, true);
              if (hullPeri > 0) {
                for (const eps of [0.02, 0.03, 0.04, 0.05]) {
                  const approxHull = new cv.Mat();
                  try {
                    cv.approxPolyDP(hull, approxHull, eps * hullPeri, true);
                    if (approxHull.rows === 4) {
                      const pts = extractContourPoints(approxHull);
                      evaluateCandidate(pts, cand.area, false);
                      matchedPoly = true;
                      break;
                    }
                  } finally {
                    approxHull.delete();
                  }
                }
              }
            }
          } finally {
            hull.delete();
          }
        }

        // Yedek modlarda kısmi köşe kapanması/kıvrılma durumunda minAreaRect yedeği
        if (!matchedPoly && allowMinAreaRect && cand.area >= imgArea * 0.04) {
          const rect = cv.minAreaRect(cnt);
          const rectPts = cv.RotatedRect.points(rect);
          if (Array.isArray(rectPts) && rectPts.length === 4) {
            const clamped = rectPts.map((p) => ({
              x: Math.max(0, Math.min(detW - 1, p.x)),
              y: Math.max(0, Math.min(detH - 1, p.y)),
            }));
            evaluateCandidate(clamped, cand.area, true);
          }
        }
      } finally {
        cnt.delete();
      }
    }

    found.sort((a, b) => b.geomScore - a.geomScore);
    return found.slice(0, maxResults);
  } finally {
    local.disposeAll();
  }
}

/**
 * Gagan vd. (2026) hibrit kademeli sınır tespiti:
 * 1) Birincil yol (MP): Canny kenar tespiti + morfolojik kapatma + Douglas-Peucker dörtgeni
 * 2) Yedek yol (MF): HSV kağıt renk segmentasyonu + Otsu parlaklık yedeği
 * 3) Güvenli düşüş: Manuel düzeltmeye hazır varsayılan iç çerçeve
 */
export function detectDocumentQuadCv(cv, { rgba, width, height }, options = {}) {
  if (!cv || typeof cv.Mat !== 'function') {
    throw new Error('OpenCV.wasm çalışma zamanı hazır değil.');
  }
  if (!rgba || width <= 0 || height <= 0) {
    throw new Error('Geçersiz görsel tamponu.');
  }

  const tracker = createMatTracker();
  try {
    const safeDet = computeSafeDimensions(
      width,
      height,
      options.detectMaxEdge || DEFAULT_DETECT_EDGE
    );

    const srcRgba = tracker.track(new cv.Mat(height, width, cv.CV_8UC4));
    srcRgba.data.set(rgba);

    let detRgba = srcRgba;
    if (safeDet.wasDownscaled) {
      detRgba = tracker.track(new cv.Mat());
      cv.resize(srcRgba, detRgba, new cv.Size(safeDet.width, safeDet.height), 0, 0, cv.INTER_AREA);
    }

    const detW = detRgba.cols;
    const detH = detRgba.rows;
    const invScaleX = width / detW;
    const invScaleY = height / detH;

    const scaleUpCorners = (corners) =>
      orderQuadCorners(
        corners.map((p) => ({
          x: Math.max(0, Math.min(width, p.x * invScaleX)),
          y: Math.max(0, Math.min(height, p.y * invScaleY)),
        }))
      );

    // --- 0. DÜZ TARANMIŞ / DİJİTAL SAYFA KORUMASI ---
    if (options.detectFlatScan !== false && detectFlatScannedPage(detRgba)) {
      return {
        detected: true,
        method: 'flat_document',
        isFlatScan: true,
        corners: [
          { x: 0, y: 0 },
          { x: width, y: 0 },
          { x: width, y: height },
          { x: 0, y: height },
        ],
        confidence: 0.96,
        areaRatio: 1,
      };
    }

    // Çoklu genel ipucu havuzu: ilk eşleşmede durmak yerine tüm genel yöntemlerden aday topla,
    // ardından doğrudan görüntü pikselleriyle (4-kenar kontrastı + iç homojenlik) en doğru belgeyi seç.
    const bgRgb = estimateBorderMedianRgb(detRgba);
    const candidatePool = [];
    const pushCandidates = (list, method) => {
      for (const item of list) {
        candidatePool.push({ ...item, method });
      }
    };

    // --- 1A. CANNY ÖNCESİ DOKU BASTIRMA (Morphological Close + Median + Canny) ---
    // Ahşap masa damarları, kumaş dokusu ve belge içi metni Canny öncesinde bastırarak
    // kağıt kenarının arka plan dokusuyla kaynamasını önler.
    const gray = tracker.track(new cv.Mat());
    cv.cvtColor(detRgba, gray, cv.COLOR_RGBA2GRAY);

    const preCloseKernel = tracker.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9))
    );
    const morphGray = tracker.track(new cv.Mat());
    cv.morphologyEx(gray, morphGray, cv.MORPH_CLOSE, preCloseKernel);
    const smoothMorph = tracker.track(new cv.Mat());
    cv.medianBlur(morphGray, smoothMorph, 5);

    const blurred = tracker.track(new cv.Mat());
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);

    const median = estimateGrayMedian(smoothMorph);
    const adaptiveLow = Math.max(15, Math.round(0.45 * median));
    const adaptiveHigh = Math.min(245, Math.max(adaptiveLow + 35, Math.round(1.25 * median)));

    const tightCloseKernel = tracker.track(
      cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3))
    );

    const runCannyCue = (srcMat, pairs, method) => {
      for (const [lowT, highT] of pairs) {
        const edges = new cv.Mat();
        const closed = new cv.Mat();
        try {
          cv.Canny(srcMat, edges, lowT, highT);
          cv.morphologyEx(edges, closed, cv.MORPH_CLOSE, tightCloseKernel);
          pushCandidates(extractCandidatesFromMask(cv, closed, detW, detH, { maxResults: 3 }), method);
        } finally {
          edges.delete();
          closed.delete();
        }
      }
    };

    runCannyCue(
      smoothMorph,
      [
        [adaptiveLow, adaptiveHigh],
        [25, 90],
      ],
      'canny_dp'
    );
    runCannyCue(
      blurred,
      [
        [adaptiveLow, adaptiveHigh],
        [50, 150],
      ],
      'canny_dp'
    );

    // --- 2A. GENEL KENAR-RENGİ KONTRAST ÖN-PLAN SEGMENTASYONU ---
    const borderContrastMask = tracker.track(buildBorderContrastMask(cv, detRgba, bgRgb));
    pushCandidates(
      extractCandidatesFromMask(cv, borderContrastMask, detW, detH, {
        allowMinAreaRect: true,
        rejectFrameFlood: true,
        maxResults: 3,
      }),
      'border_contrast'
    );

    // --- 2A-2. GÖLGE-DEĞİŞMEZ KROMATİKLİK SEGMENTASYONU ---
    // Renkli/ahşap masa üzerinde sert gölge düşen belgelerde (L düşse de kromatiklik sabit kalır)
    const chromaMask = buildChromaticityContrastMask(cv, detRgba, bgRgb);
    if (chromaMask) {
      tracker.track(chromaMask);
      pushCandidates(
        extractCandidatesFromMask(cv, chromaMask, detW, detH, {
          allowMinAreaRect: true,
          rejectFrameFlood: true,
          maxResults: 3,
        }),
        'chroma_contrast'
      );
    }

    // --- 2B. YEDEK YOL: DÜŞÜK DOYGUNLUKLU KAĞIT HSV SEGMENTASYONU (Sıkı + Geniş) ---
    const rgb = tracker.track(new cv.Mat());
    const hsv = tracker.track(new cv.Mat());
    cv.cvtColor(detRgba, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);

    const hsvOpenKernel = tracker.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5))
    );
    const hsvCloseKernel = tracker.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(11, 11))
    );

    // 1) Sıkı nötr beyaz kağıt (el/ten ve sıcak ahşap masayı dışlar),
    // 2) Gölge-dayanıklı nötr kağıt (Lambertian gölge V parlaklığını düşürür ama nötr kağıtta S<=35 korunur),
    // 3) Geniş sıcak ışık yedeği
    const hsvRanges = [
      [new cv.Scalar(0, 0, 155), new cv.Scalar(180, 45, 255)],
      [new cv.Scalar(0, 0, 90), new cv.Scalar(180, 35, 255)],
      [new cv.Scalar(0, 0, 130), new cv.Scalar(180, 72, 255)],
    ];

    for (const [lowScalar, highScalar] of hsvRanges) {
      const lowMat = new cv.Mat(detH, detW, cv.CV_8UC3, lowScalar);
      const highMat = new cv.Mat(detH, detW, cv.CV_8UC3, highScalar);
      const hsvMask = new cv.Mat();
      try {
        cv.inRange(hsv, lowMat, highMat, hsvMask);
        // İnce parmak/kablo bağlantılarını kırmak için önce OPEN, sonra metin boşlukları için CLOSE
        cv.morphologyEx(hsvMask, hsvMask, cv.MORPH_OPEN, hsvOpenKernel);
        cv.morphologyEx(hsvMask, hsvMask, cv.MORPH_CLOSE, hsvCloseKernel);
        pushCandidates(
          extractCandidatesFromMask(cv, hsvMask, detW, detH, {
            allowMinAreaRect: true,
            rejectFrameFlood: true,
            maxResults: 3,
          }),
          'hsv_fallback'
        );
      } finally {
        lowMat.delete();
        highMat.delete();
        hsvMask.delete();
      }
    }

    if (candidatePool.length === 0) {
      // Düşük ışıklı ortamlar için HSV V-kanalı üzerinde adaptif Otsu yedeği
      const hsvChannels = tracker.track(new cv.MatVector());
      cv.split(hsv, hsvChannels);
      const vChannel = tracker.track(hsvChannels.get(2));
      const otsuMask = tracker.track(new cv.Mat());
      cv.GaussianBlur(vChannel, vChannel, new cv.Size(5, 5), 0);
      cv.threshold(vChannel, otsuMask, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      cv.morphologyEx(otsuMask, otsuMask, cv.MORPH_OPEN, hsvOpenKernel);
      cv.morphologyEx(otsuMask, otsuMask, cv.MORPH_CLOSE, hsvCloseKernel);
      pushCandidates(
        extractCandidatesFromMask(cv, otsuMask, detW, detH, {
          allowMinAreaRect: true,
          rejectFrameFlood: true,
          maxResults: 3,
        }),
        'hsv_fallback'
      );
    }

    // --- 3. GÖRSEL KANIT PUANLAMASI İLE EN İYİ ADAYI SEÇ ---
    if (candidatePool.length > 0) {
      let winner = null;
      for (const cand of candidatePool) {
        const evidence = scoreQuadVisualEvidence(detRgba, cand.corners, bgRgb);
        // Gerçek kenar basamağı ve iç homojenlik + geometri birleşik skoru
        const combinedScore = evidence.visualScore * (0.4 + 0.6 * cand.geomScore);
        const calibratedConf = Math.min(
          0.99,
          Math.max(0.15, Math.round((0.55 * cand.confidence + 0.45 * evidence.visualScore) * 100) / 100)
        );
        if (!winner || combinedScore > winner.combinedScore) {
          winner = {
            ...cand,
            combinedScore,
            confidence: calibratedConf,
          };
        }
      }

      if (winner) {
        return {
          detected: true,
          method: winner.method,
          corners: scaleUpCorners(winner.corners),
          confidence: winner.confidence,
          areaRatio: winner.areaRatio,
        };
      }
    }

    // --- 3. MANUEL DÜZELTME İÇİN VARSAYILAN ÇERÇEVE ---
    return {
      detected: false,
      method: 'fallback',
      corners: createDefaultQuad(width, height, 0.05),
      confidence: 0,
      areaRatio: 0.81,
    };
  } finally {
    tracker.disposeAll();
  }
}

/**
 * Retinex benzeri aydınlatma/gölge bölme normalizasyonu (O(N)):
 * Düşük frekanslı gölge ve aydınlatma alanını 1/4 ölçekte morfolojik genişletme
 * + Gaussian bulanıklaştırma ile tahmin eder ve kanalı arka plana böler.
 */
function retinexNormalizeChannel(cv, channelMat) {
  const local = createMatTracker();
  try {
    const origW = channelMat.cols;
    const origH = channelMat.rows;

    const smallW = Math.max(32, Math.round(origW / 4));
    const smallH = Math.max(32, Math.round(origH / 4));

    const small = local.track(new cv.Mat());
    cv.resize(channelMat, small, new cv.Size(smallW, smallH), 0, 0, cv.INTER_AREA);

    // Metin çizgilerini arka plan tahmininden silmek için morfolojik genişletme (dilate)
    const dilateSize = Math.max(5, (Math.round(Math.min(smallW, smallH) * 0.025) | 1));
    const dilateKernel = local.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(dilateSize, dilateSize))
    );
    const dilated = local.track(new cv.Mat());
    cv.dilate(small, dilated, dilateKernel);

    // Gölge geçişlerini pürüzsüzleştirmek için geniş Gaussian çekirdeği
    let blurSize = Math.max(11, (Math.round(Math.min(smallW, smallH) * 0.08) | 1));
    if (blurSize > 71) blurSize = 71;
    const bgSmall = local.track(new cv.Mat());
    cv.GaussianBlur(dilated, bgSmall, new cv.Size(blurSize, blurSize), 0);

    const bgFull = local.track(new cv.Mat());
    cv.resize(bgSmall, bgFull, new cv.Size(origW, origH), 0, 0, cv.INTER_LINEAR);

    // Sıfıra bölme / aşırı karanlık gölgelerde taşma önlemek için alt eşik (min=8)
    const bgData = bgFull.data;
    for (let i = 0; i < bgData.length; i += 1) {
      if (bgData[i] < 8) bgData[i] = 8;
    }

    const normalized = new cv.Mat();
    cv.divide(channelMat, bgFull, normalized, 255.0);
    return normalized;
  } finally {
    local.disposeAll();
  }
}

/**
 * CIE Lab parlaklık (L) kanalı üzerinde kağıt-duyarlı Retinex gölge normalizasyonu:
 * - Yalnızca L kanalını normalize eder; a/b renk kanalları korunduğu için renk tonu ve doygunluk bozulmaz.
 * - Sayfanın küresel parlak kağıt referansını (92. yüzdelik) ve bölgesel/piksel renk doygunluğunu (chroma)
 *   kullanarak koyu/renkli başlık şeritlerinde normalizasyon ağırlığını yumuşakça sıfıra indirir;
 *   böylece beyaz patlama ve hale oluşmazken kağıt gölgeleri temizce düzlenir.
 */
function retinexNormalizeLabLuminance(cv, lCh, aCh, bCh) {
  const local = createMatTracker();
  try {
    const origW = lCh.cols;
    const origH = lCh.rows;

    const smallW = Math.max(32, Math.round(origW / 4));
    const smallH = Math.max(32, Math.round(origH / 4));
    const smallSize = new cv.Size(smallW, smallH);
    const fullSize = new cv.Size(origW, origH);

    // 1) Küresel parlak kağıt referansı (92. yüzdelik)
    const paperRefL = Math.max(120, Math.min(255, estimateChannelPercentile(lCh, 0.92)));
    const targetL = Math.max(250, paperRefL);

    // 2) 1/4 ölçekte yerel arka plan parlaklığı (dilate + GaussianBlur)
    const smallL = local.track(new cv.Mat());
    cv.resize(lCh, smallL, smallSize, 0, 0, cv.INTER_AREA);

    const dilateSize = Math.max(5, Math.round(Math.min(smallW, smallH) * 0.025) | 1);
    const dilateKernel = local.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(dilateSize, dilateSize))
    );
    const dilatedL = local.track(new cv.Mat());
    cv.dilate(smallL, dilatedL, dilateKernel);

    let blurSize = Math.max(11, Math.round(Math.min(smallW, smallH) * 0.08) | 1);
    if (blurSize > 71) blurSize = 71;
    const blurKernelSize = new cv.Size(blurSize, blurSize);

    const bgLSmall = local.track(new cv.Mat());
    cv.GaussianBlur(dilatedL, bgLSmall, blurKernelSize, 0);

    const bgLFull = local.track(new cv.Mat());
    cv.resize(bgLSmall, bgLFull, fullSize, 0, 0, cv.INTER_LINEAR);

    // 3) 1/4 ölçekte bölgesel renk doygunluğu (chroma) haritası
    const smallA = local.track(new cv.Mat());
    const smallB = local.track(new cv.Mat());
    cv.resize(aCh, smallA, smallSize, 0, 0, cv.INTER_AREA);
    cv.resize(bCh, smallB, smallSize, 0, 0, cv.INTER_AREA);

    const smallChroma = local.track(new cv.Mat(smallH, smallW, cv.CV_8UC1));
    const saData = smallA.data;
    const sbData = smallB.data;
    const scData = smallChroma.data;
    for (let i = 0; i < scData.length; i += 1) {
      const da = saData[i] - 128;
      const db = sbData[i] - 128;
      const c = Math.sqrt(da * da + db * db);
      scData[i] = c > 255 ? 255 : Math.round(c);
    }

    const bgChromaSmall = local.track(new cv.Mat());
    cv.GaussianBlur(smallChroma, bgChromaSmall, blurKernelSize, 0);

    const bgChromaFull = local.track(new cv.Mat());
    cv.resize(bgChromaSmall, bgChromaFull, fullSize, 0, 0, cv.INTER_LINEAR);

    // 4) Kağıt-duyarlı yumuşak ağırlıklı parlaklık normalizasyonu
    const outL = new cv.Mat(origH, origW, cv.CV_8UC1);
    const lData = lCh.data;
    const aData = aCh.data;
    const bData = bCh.data;
    const bgLData = bgLFull.data;
    const bgCData = bgChromaFull.data;
    const outData = outL.data;

    const minLumaRatio = 0.3;
    const fullLumaRatio = 0.44;
    const invLumaSpan = 1 / (fullLumaRatio - minLumaRatio);
    const invPaperRefL = 1 / paperRefL;
    const maxGain = 2.6;

    for (let i = 0; i < lData.length; i += 1) {
      const srcL = lData[i];
      const bgL = bgLData[i] > 8 ? bgLData[i] : 8;
      const rawGain = Math.min(maxGain, targetL / bgL);

      if (rawGain <= 1.001) {
        outData[i] = srcL;
        continue;
      }

      // Yerel arka plan parlaklık makuliyeti (koyu siyah/gri blokları kağıt gölgesi sanma)
      const lumaRatio = bgL * invPaperRefL;
      let wLuma = 0;
      if (lumaRatio >= fullLumaRatio) {
        wLuma = 1;
      } else if (lumaRatio > minLumaRatio) {
        const t = (lumaRatio - minLumaRatio) * invLumaSpan;
        wLuma = t * t * (3 - 2 * t);
      }

      if (wLuma <= 0) {
        outData[i] = srcL;
        continue;
      }

      // Bölgesel renk doygunluğu koruması (renkli şerit içi beyaz metin etrafında hale önleme)
      const bgC = bgCData[i];
      let wBgChroma = 1;
      if (bgC >= 28) {
        wBgChroma = 0;
      } else if (bgC > 14) {
        const t = (bgC - 14) / 14;
        wBgChroma = 1 - t * t * (3 - 2 * t);
      }

      if (wBgChroma <= 0) {
        outData[i] = srcL;
        continue;
      }

      // Piksel düzeyi renk doygunluğu koruması (renkli başlık kenarlarında taşma önleme)
      const da = aData[i] - 128;
      const db = bData[i] - 128;
      const pxC2 = da * da + db * db;
      let wPxChroma = 1;
      if (pxC2 >= 36 * 36) {
        wPxChroma = 0;
      } else if (pxC2 > 18 * 18) {
        const pxC = Math.sqrt(pxC2);
        const t = (pxC - 18) / 18;
        wPxChroma = 1 - t * t * (3 - 2 * t);
      }

      const weight = wLuma * wBgChroma * wPxChroma;
      const gain = 1 + weight * (rawGain - 1);
      const val = srcL * gain;
      outData[i] = val >= 255 ? 255 : Math.round(val);
    }

    return outL;
  } finally {
    local.disposeAll();
  }
}

function applyUnsharpMask(cv, srcMat, amount = 0.45, sigma = 1.4) {
  const blur = new cv.Mat();
  const sharp = new cv.Mat();
  try {
    cv.GaussianBlur(srcMat, blur, new cv.Size(0, 0), sigma);
    cv.addWeighted(srcMat, 1 + amount, blur, -amount, 0, sharp);
    return sharp;
  } finally {
    blur.delete();
  }
}

/**
 * Gagan vd. (2026) DLT Homografi + Safety Shrink + Lanczos enterpolasyonu +
 * Retinex gölge normalizasyonu ve Unsharp Masking boru hattı.
 */
export function warpAndEnhanceCv(cv, { rgba, width, height }, corners, options = {}) {
  if (!cv || typeof cv.Mat !== 'function') {
    throw new Error('OpenCV.wasm çalışma zamanı hazır değil.');
  }
  if (!rgba || width <= 0 || height <= 0) {
    throw new Error('Geçersiz görsel tamponu.');
  }

  const mode = options.enhanceMode || 'scan_color'; // 'scan_color' | 'scan_bw' | 'warp_only'
  const aspectMode = options.aspectMode || 'auto';
  const shrinkRatio =
    options.safetyShrink === false
      ? 0
      : typeof options.safetyShrink === 'number'
        ? options.safetyShrink
        : DEFAULT_SAFETY_SHRINK;
  const maxEdge = options.maxEdge || DEFAULT_MAX_SCAN_EDGE;

  const tracker = createMatTracker();
  try {
    const ordered = orderQuadCorners(corners);
    const activeCorners = shrinkRatio > 0 ? applySafetyShrink(ordered, shrinkRatio) : ordered;
    const { width: dstW, height: dstH } = computeWarpedDimensions(activeCorners, maxEdge, {
      imageWidth: width,
      imageHeight: height,
      aspectMode,
    });

    const srcRgba = tracker.track(new cv.Mat(height, width, cv.CV_8UC4));
    srcRgba.data.set(rgba);

    const [tl, tr, br, bl] = activeCorners;
    const srcCoords = tracker.track(
      cv.matFromArray(4, 1, cv.CV_32FC2, [
        tl.x,
        tl.y,
        tr.x,
        tr.y,
        br.x,
        br.y,
        bl.x,
        bl.y,
      ])
    );
    const dstCoords = tracker.track(
      cv.matFromArray(4, 1, cv.CV_32FC2, [
        0,
        0,
        dstW - 1,
        0,
        dstW - 1,
        dstH - 1,
        0,
        dstH - 1,
      ])
    );

    const homography = tracker.track(cv.getPerspectiveTransform(srcCoords, dstCoords));
    const warpedRgba = tracker.track(new cv.Mat());
    const interpFlag = cv.INTER_LANCZOS4 ?? cv.INTER_CUBIC;
    cv.warpPerspective(
      srcRgba,
      warpedRgba,
      homography,
      new cv.Size(dstW, dstH),
      interpFlag,
      cv.BORDER_REPLICATE,
      new cv.Scalar()
    );

    let outputRgba = warpedRgba;

    if (mode === 'scan_color') {
      const rgb = tracker.track(new cv.Mat());
      cv.cvtColor(warpedRgba, rgb, cv.COLOR_RGBA2RGB);

      // Aydınlatma normalizasyonunu yalnızca CIE Lab parlaklık (L) kanalında yap; a/b rengini koru
      const lab = tracker.track(new cv.Mat());
      cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);

      const labChannels = tracker.track(new cv.MatVector());
      cv.split(lab, labChannels);

      const lCh = tracker.track(labChannels.get(0));
      const aCh = tracker.track(labChannels.get(1));
      const bCh = tracker.track(labChannels.get(2));
      const normL = tracker.track(retinexNormalizeLabLuminance(cv, lCh, aCh, bCh));

      const mergedLabChannels = tracker.track(new cv.MatVector());
      mergedLabChannels.push_back(normL);
      mergedLabChannels.push_back(aCh);
      mergedLabChannels.push_back(bCh);

      const mergedLab = tracker.track(new cv.Mat());
      cv.merge(mergedLabChannels, mergedLab);

      const mergedRgb = tracker.track(new cv.Mat());
      cv.cvtColor(mergedLab, mergedRgb, cv.COLOR_Lab2RGB);

      // Hafif kontrast esnetme + Unsharp Masking (metin keskinleştirme)
      const contrastRgb = tracker.track(new cv.Mat());
      mergedRgb.convertTo(contrastRgb, -1, 1.08, -12);

      const sharpRgb = tracker.track(applyUnsharpMask(cv, contrastRgb, 0.45, 1.3));
      outputRgba = tracker.track(new cv.Mat());
      cv.cvtColor(sharpRgb, outputRgba, cv.COLOR_RGB2RGBA);
    } else if (mode === 'scan_bw') {
      const gray = tracker.track(new cv.Mat());
      cv.cvtColor(warpedRgba, gray, cv.COLOR_RGBA2GRAY);

      const normGray = tracker.track(retinexNormalizeChannel(cv, gray));
      const stretched = tracker.track(new cv.Mat());
      cv.normalize(normGray, stretched, 0, 255, cv.NORM_MINMAX);

      // OCR LSTM için ince karakter çizgilerini koparmayan yumuşak yüksek kontrast ayarı
      const crisp = tracker.track(new cv.Mat());
      stretched.convertTo(crisp, -1, 1.12, -16);

      const sharpGray = tracker.track(applyUnsharpMask(cv, crisp, 0.28, 1.0));
      outputRgba = tracker.track(new cv.Mat());
      cv.cvtColor(sharpGray, outputRgba, cv.COLOR_GRAY2RGBA);
    }

    // Wasm heap belleğinden bağımsız temiz kopya üret
    const outBytes = new Uint8ClampedArray(outputRgba.data);
    return {
      rgba: outBytes,
      width: dstW,
      height: dstH,
      mode,
    };
  } finally {
    tracker.disposeAll();
  }
}
