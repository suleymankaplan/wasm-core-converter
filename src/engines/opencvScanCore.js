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

function extractBestQuadFromMask(cv, maskMat, detW, detH, { allowMinAreaRect = false } = {}) {
  const local = createMatTracker();
  try {
    const contours = local.track(new cv.MatVector());
    const hierarchy = local.track(new cv.Mat());
    cv.findContours(maskMat, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    const imgArea = detW * detH;
    const minArea = imgArea * 0.08;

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
    const topCandidates = candidates.slice(0, 8);
    const epsilons = [0.02, 0.03, 0.04, 0.015, 0.05];

    let best = null;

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
              const check = validateDocumentQuad(pts, detW, detH);
              if (check.valid) {
                const score = check.confidence * Math.sqrt(check.areaRatio);
                if (!best || score > best.score) {
                  best = {
                    corners: check.ordered,
                    confidence: check.confidence,
                    areaRatio: check.areaRatio,
                    score,
                  };
                }
                matchedPoly = true;
                break;
              }
            }
          } finally {
            approx.delete();
          }
        }

        // HSV yedek modunda kısmi köşe kapanması/kıvrılma durumunda minAreaRect yedeği
        if (!matchedPoly && allowMinAreaRect && cand.area >= imgArea * 0.14 && !best) {
          const rect = cv.minAreaRect(cnt);
          const rectPts = cv.RotatedRect.points(rect);
          if (Array.isArray(rectPts) && rectPts.length === 4) {
            const clamped = rectPts.map((p) => ({
              x: Math.max(0, Math.min(detW - 1, p.x)),
              y: Math.max(0, Math.min(detH - 1, p.y)),
            }));
            const check = validateDocumentQuad(clamped, detW, detH);
            if (check.valid) {
              best = {
                corners: check.ordered,
                confidence: Math.round(check.confidence * 0.85 * 100) / 100,
                areaRatio: check.areaRatio,
                score: check.confidence * 0.85 * Math.sqrt(check.areaRatio),
              };
            }
          }
        }
      } finally {
        cnt.delete();
      }
    }

    return best;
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

    // --- 1. BİRİNCİL YOL (MP): Canny + Morfolojik Kapatma + Douglas-Peucker ---
    const gray = tracker.track(new cv.Mat());
    const blurred = tracker.track(new cv.Mat());
    cv.cvtColor(detRgba, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);

    const median = estimateGrayMedian(blurred);
    const adaptiveLow = Math.max(15, Math.round(0.5 * median));
    const adaptiveHigh = Math.min(250, Math.max(adaptiveLow + 35, Math.round(1.33 * median)));

    const cannyPairs = [
      [adaptiveLow, adaptiveHigh],
      [30, 100],
      [65, 190],
    ];

    const closeKernel = tracker.track(
      cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5))
    );
    const dilateKernel = tracker.track(
      cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3))
    );

    for (const [lowT, highT] of cannyPairs) {
      const edges = new cv.Mat();
      const closed = new cv.Mat();
      try {
        cv.Canny(blurred, edges, lowT, highT);
        cv.morphologyEx(edges, closed, cv.MORPH_CLOSE, closeKernel);
        cv.dilate(closed, closed, dilateKernel);

        const match = extractBestQuadFromMask(cv, closed, detW, detH);
        if (match) {
          return {
            detected: true,
            method: 'canny_dp',
            corners: scaleUpCorners(match.corners),
            confidence: match.confidence,
            areaRatio: match.areaRatio,
          };
        }
      } finally {
        edges.delete();
        closed.delete();
      }
    }

    // --- 2. YEDEK YOL (MF): HSV Renk Segmentasyonu ---
    const rgb = tracker.track(new cv.Mat());
    const hsv = tracker.track(new cv.Mat());
    cv.cvtColor(detRgba, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);

    const lowPaper = tracker.track(
      new cv.Mat(detH, detW, cv.CV_8UC3, new cv.Scalar(0, 0, 130))
    );
    const highPaper = tracker.track(
      new cv.Mat(detH, detW, cv.CV_8UC3, new cv.Scalar(180, 75, 255))
    );
    const hsvMask = tracker.track(new cv.Mat());
    cv.inRange(hsv, lowPaper, highPaper, hsvMask);

    const hsvCloseKernel = tracker.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(11, 11))
    );
    const hsvOpenKernel = tracker.track(
      cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5))
    );
    cv.morphologyEx(hsvMask, hsvMask, cv.MORPH_CLOSE, hsvCloseKernel);
    cv.morphologyEx(hsvMask, hsvMask, cv.MORPH_OPEN, hsvOpenKernel);

    const hsvMatch = extractBestQuadFromMask(cv, hsvMask, detW, detH, {
      allowMinAreaRect: true,
    });
    if (hsvMatch) {
      return {
        detected: true,
        method: 'hsv_fallback',
        corners: scaleUpCorners(hsvMatch.corners),
        confidence: hsvMatch.confidence,
        areaRatio: hsvMatch.areaRatio,
      };
    }

    // Düşük ışıklı ortamlar için HSV V-kanalı üzerinde adaptif Otsu yedeği
    const hsvChannels = tracker.track(new cv.MatVector());
    cv.split(hsv, hsvChannels);
    const vChannel = tracker.track(hsvChannels.get(2));
    const otsuMask = tracker.track(new cv.Mat());
    cv.GaussianBlur(vChannel, vChannel, new cv.Size(5, 5), 0);
    cv.threshold(vChannel, otsuMask, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
    cv.morphologyEx(otsuMask, otsuMask, cv.MORPH_CLOSE, hsvCloseKernel);
    cv.morphologyEx(otsuMask, otsuMask, cv.MORPH_OPEN, hsvOpenKernel);

    const otsuMatch = extractBestQuadFromMask(cv, otsuMask, detW, detH, {
      allowMinAreaRect: true,
    });
    if (otsuMatch) {
      return {
        detected: true,
        method: 'hsv_fallback',
        corners: scaleUpCorners(otsuMatch.corners),
        confidence: otsuMatch.confidence,
        areaRatio: otsuMatch.areaRatio,
      };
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

      // OCR için kenar yumuşatmayı koruyan yüksek kontrastlı beyaz-zemin ayarı
      const crisp = tracker.track(new cv.Mat());
      stretched.convertTo(crisp, -1, 1.24, -36);

      const sharpGray = tracker.track(applyUnsharpMask(cv, crisp, 0.6, 1.2));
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
