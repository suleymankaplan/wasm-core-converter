import {
  DEFAULT_DETECT_EDGE,
  computeSafeDimensions,
  createDefaultQuad,
  orderQuadCorners,
  validateDocumentQuad,
} from '../../../src/utils/scanGeometry.js';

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
          // already disposed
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
 * WasmDoc v1 (commit 1905266) düz tarayıcı sayfası koruması.
 */
function detectFlatScannedPageV1(detRgba) {
  const w = detRgba.cols;
  const h = detRgba.rows;
  const data = detRgba.data;
  if (w < 64 || h < 64 || !data) return false;

  const stripX = Math.max(2, Math.round(w * 0.03));
  const stripY = Math.max(2, Math.round(h * 0.03));
  const stepX = Math.max(1, Math.floor(w / 160));
  const stepY = Math.max(1, Math.floor(h / 160));

  const isScannerWhite = (idx) => {
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    return minC >= 232 && maxC - minC <= 18;
  };

  const horizBorderRatio = (yStart, yEnd) => {
    let white = 0;
    let total = 0;
    const yStep = Math.max(1, Math.floor((yEnd - yStart) / 4));
    for (let y = yStart; y < yEnd; y += yStep) {
      for (let x = 0; x < w; x += stepX) {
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
    for (let y = 0; y < h; y += stepY) {
      for (let x = xStart; x < xEnd; x += xStep) {
        total += 1;
        if (isScannerWhite((y * w + x) * 4)) white += 1;
      }
    }
    return total > 0 ? white / total : 0;
  };

  if (
    horizBorderRatio(0, stripY) < 0.88 ||
    horizBorderRatio(h - stripY, h) < 0.88 ||
    vertBorderRatio(0, stripX) < 0.88 ||
    vertBorderRatio(w - stripX, w) < 0.88
  ) {
    return false;
  }

  let ink = 0;
  let total = 0;
  const x0 = Math.round(w * 0.1);
  const x1 = Math.round(w * 0.9);
  const y0 = Math.round(h * 0.1);
  const y1 = Math.round(h * 0.9);
  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const idx = (y * w + x) * 4;
      const lum = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
      total += 1;
      if (lum < 185) ink += 1;
    }
  }

  return total > 0 && ink / total >= 0.004;
}

/**
 * WasmDoc v2 düz tarayıcı sayfası koruması (fotokopi kenarı %1 atlama + monokrom düz tarama kolu).
 */
function detectFlatScannedPageV2(detRgba) {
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

  if (sideRatios[0] >= 0.85) return true;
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
  {
    allowMinAreaRect = false,
    rejectFrameFlood = false,
    maxResults = 3,
    useConvexHull = true,
    useAreaCenterPrior = true,
  } = {}
) {
  const local = createMatTracker();
  try {
    const contours = local.track(new cv.MatVector());
    const hierarchy = local.track(new cv.Mat());
    cv.findContours(maskMat, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    const imgArea = detW * detH;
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

      if (rejectFrameFlood && isFrameFlood) {
        return;
      }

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

      const areaExp = useAreaCenterPrior ? 0.30 : 0.22;
      let geomScore =
        geomConfidence * Math.pow(check.areaRatio, areaExp) * (0.65 + 0.35 * rectangularity);

      if (useAreaCenterPrior && check.areaRatio < 0.09) {
        const cx =
          (check.ordered[0].x + check.ordered[1].x + check.ordered[2].x + check.ordered[3].x) * 0.25;
        const cy =
          (check.ordered[0].y + check.ordered[1].y + check.ordered[2].y + check.ordered[3].y) * 0.25;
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

        if (useConvexHull && cand.area >= imgArea * 0.05) {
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
 * Standart ders kitabı / PyImageSearch tarzı yalın OpenCV belge köşesi tespiti.
 * benchmarks/v2_ablation/eval_vanilla_opencv_baseline.mjs ile birebir aynıdır.
 */
export function detectVanillaOpenCvQuad(cv, { rgba, width, height }) {
  const maxEdge = 720;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const detW = Math.max(1, Math.round(width * scale));
  const detH = Math.max(1, Math.round(height * scale));

  const src = new cv.Mat(height, width, cv.CV_8UC4);
  const resized = new cv.Mat();
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const edged = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();

  try {
    src.data.set(rgba);
    if (scale < 1) {
      cv.resize(src, resized, new cv.Size(detW, detH), 0, 0, cv.INTER_AREA);
    } else {
      src.copyTo(resized);
    }
    cv.cvtColor(resized, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edged, 75, 200);
    cv.findContours(edged, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    const imgArea = detW * detH;
    const ranked = [];
    for (let i = 0; i < contours.size(); i += 1) {
      const cnt = contours.get(i);
      const area = cv.contourArea(cnt);
      cnt.delete();
      if (area >= imgArea * 0.05) {
        ranked.push({ index: i, area });
      }
    }
    ranked.sort((a, b) => b.area - a.area);

    const invX = width / detW;
    const invY = height / detH;

    for (const item of ranked.slice(0, 5)) {
      const cnt = contours.get(item.index);
      const approx = new cv.Mat();
      try {
        const peri = cv.arcLength(cnt, true);
        cv.approxPolyDP(cnt, approx, 0.02 * peri, true);
        if (approx.rows === 4 && cv.isContourConvex(approx)) {
          const pts = [];
          for (let k = 0; k < 4; k += 1) {
            pts.push({
              x: Math.max(0, Math.min(width, approx.data32S[k * 2] * invX)),
              y: Math.max(0, Math.min(height, approx.data32S[k * 2 + 1] * invY)),
            });
          }
          return {
            detected: true,
            method: 'vanilla_canny_dp',
            corners: orderQuadCorners(pts),
          };
        }
      } finally {
        approx.delete();
        cnt.delete();
      }
    }

    return {
      detected: false,
      method: 'full_frame_fallback',
      corners: [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ],
    };
  } finally {
    src.delete();
    resized.delete();
    gray.delete();
    blurred.delete();
    edged.delete();
    contours.delete();
    hierarchy.delete();
  }
}

/**
 * Bağımsız bileşen bayraklarıyla (feature flags) parametreleştirilmiş WasmDoc köşe tespit boru hattı.
 *
 * Bayraklar:
 * - flatScanMode: 'none' | 'v1' | 'v2'
 * - useChromaticity: boolean (gölge-değişmez kromatiklik kanalı)
 * - useConvexHull: boolean (dışbükey zarf köşe tamamlama)
 * - useAreaCenterPrior: boolean (v2 alan üssü 0.30 + küçük kenar-dışı merkez dengesi)
 */
export function detectDocumentQuadAblated(cv, { rgba, width, height }, flags = {}) {
  const {
    mode = 'wasmdoc',
    flatScanMode = 'v2',
    useChromaticity = true,
    useConvexHull = true,
    useAreaCenterPrior = true,
    detectMaxEdge = DEFAULT_DETECT_EDGE,
  } = flags;

  if (mode === 'vanilla_opencv') {
    return detectVanillaOpenCvQuad(cv, { rgba, width, height });
  }

  const tracker = createMatTracker();
  try {
    const safeDet = computeSafeDimensions(width, height, detectMaxEdge);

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
    let isFlat = false;
    if (flatScanMode === 'v2') {
      isFlat = detectFlatScannedPageV2(detRgba);
    } else if (flatScanMode === 'v1') {
      isFlat = detectFlatScannedPageV1(detRgba);
    }

    if (isFlat) {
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

    const bgRgb = estimateBorderMedianRgb(detRgba);
    const candidatePool = [];
    const pushCandidates = (list, method) => {
      for (const item of list) {
        candidatePool.push({ ...item, method });
      }
    };

    const extractOptsBase = { useConvexHull, useAreaCenterPrior };

    // --- 1A. CANNY ÖNCESİ DOKU BASTIRMA ---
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
          pushCandidates(
            extractCandidatesFromMask(cv, closed, detW, detH, {
              ...extractOptsBase,
              maxResults: 3,
            }),
            method
          );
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
        ...extractOptsBase,
        allowMinAreaRect: true,
        rejectFrameFlood: true,
        maxResults: 3,
      }),
      'border_contrast'
    );

    // --- 2A-2. GÖLGE-DEĞİŞMEZ KROMATİKLİK SEGMENTASYONU ---
    if (useChromaticity) {
      const chromaMask = buildChromaticityContrastMask(cv, detRgba, bgRgb);
      if (chromaMask) {
        tracker.track(chromaMask);
        pushCandidates(
          extractCandidatesFromMask(cv, chromaMask, detW, detH, {
            ...extractOptsBase,
            allowMinAreaRect: true,
            rejectFrameFlood: true,
            maxResults: 3,
          }),
          'chroma_contrast'
        );
      }
    }

    // --- 2B. DÜŞÜK DOYGUNLUKLU KAĞIT HSV SEGMENTASYONU ---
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
        cv.morphologyEx(hsvMask, hsvMask, cv.MORPH_OPEN, hsvOpenKernel);
        cv.morphologyEx(hsvMask, hsvMask, cv.MORPH_CLOSE, hsvCloseKernel);
        pushCandidates(
          extractCandidatesFromMask(cv, hsvMask, detW, detH, {
            ...extractOptsBase,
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
          ...extractOptsBase,
          allowMinAreaRect: true,
          rejectFrameFlood: true,
          maxResults: 3,
        }),
        'hsv_fallback'
      );
    }

    // --- 3. GÖRSEL KANIT PUANLAMASI ---
    if (candidatePool.length > 0) {
      let winner = null;
      for (const cand of candidatePool) {
        const evidence = scoreQuadVisualEvidence(detRgba, cand.corners, bgRgb);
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
