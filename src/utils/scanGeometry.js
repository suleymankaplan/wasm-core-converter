export const DEFAULT_MAX_SCAN_EDGE = 2400;
export const DEFAULT_DETECT_EDGE = 720;
export const DEFAULT_SAFETY_SHRINK = 0.015;
export const DEFAULT_CORNER_OVERSCAN_RATIO = 0.18;
export const DEFAULT_FOCAL_LENGTH_RATIO = 0.82;

export const SCAN_ASPECT_RATIOS = {
  a4_portrait: 1 / Math.SQRT2,
  a4_landscape: Math.SQRT2,
  id_card: 85.6 / 53.98,
  square: 1,
};

/**
 * 32-bit WebAssembly (~2 GB) bellek sınırını korumak amacıyla yüksek çözünürlüklü
 * kamera fotoğraflarını en-boy oranını koruyarak güvenli üst sınıra ölçekler.
 */
export function computeSafeDimensions(width, height, maxEdge = DEFAULT_MAX_SCAN_EDGE) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Geçersiz görsel boyutları.');
  }

  const safeMax = Number.isFinite(maxEdge) && maxEdge > 0 ? maxEdge : DEFAULT_MAX_SCAN_EDGE;
  const longest = Math.max(width, height);
  if (longest <= safeMax) {
    return {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
      scale: 1,
      wasDownscaled: false,
    };
  }

  const scale = safeMax / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
    wasDownscaled: true,
  };
}

export function pointDistance(a, b) {
  return Math.hypot((b.x || 0) - (a.x || 0), (b.y || 0) - (a.y || 0));
}

/**
 * 4 köşe noktasını ağırlık merkezine göre saat yönünde sıralayıp
 * [topLeft, topRight, bottomRight, bottomLeft] düzenine getirir.
 */
export function orderQuadCorners(points) {
  if (!Array.isArray(points) || points.length !== 4) {
    throw new Error('Dörtgen sıralaması için tam 4 köşe noktası gereklidir.');
  }

  const pts = points.map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }));
  const cx = pts.reduce((sum, p) => sum + p.x, 0) / 4;
  const cy = pts.reduce((sum, p) => sum + p.y, 0) / 4;

  // Ekran koordinatlarında (+y aşağı) artan atan2 açısı saat yönü (TL -> TR -> BR -> BL) verir.
  const clockwise = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );

  // Sol üst (top-left) köşeyi min(x + y) ile bul ve döngüsel olarak 0. indekse al.
  let tlIndex = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i += 1) {
    const sum = clockwise[i].x + clockwise[i].y;
    if (sum < minSum) {
      minSum = sum;
      tlIndex = i;
    }
  }

  return [
    clockwise[tlIndex],
    clockwise[(tlIndex + 1) % 4],
    clockwise[(tlIndex + 2) % 4],
    clockwise[(tlIndex + 3) % 4],
  ];
}

export function computePolygonArea(corners) {
  if (!Array.isArray(corners) || corners.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < corners.length; i += 1) {
    const curr = corners[i];
    const next = corners[(i + 1) % corners.length];
    sum += curr.x * next.y - next.x * curr.y;
  }
  return Math.abs(sum) / 2;
}

export function isConvexQuad(corners) {
  if (!Array.isArray(corners) || corners.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const p0 = corners[i];
    const p1 = corners[(i + 1) % 4];
    const p2 = corners[(i + 2) % 4];
    const cross = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
    if (Math.abs(cross) < 1e-6) return false;
    const currentSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = currentSign;
    else if (sign !== currentSign) return false;
  }
  return true;
}

export function computeCornerAnglesDeg(corners) {
  if (!Array.isArray(corners) || corners.length !== 4) return [];
  const angles = [];
  for (let i = 0; i < 4; i += 1) {
    const prev = corners[(i + 3) % 4];
    const curr = corners[i];
    const next = corners[(i + 1) % 4];

    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;

    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1e-6 || len2 < 1e-6) {
      angles.push(0);
      continue;
    }

    const cosVal = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
    angles.push((Math.acos(cosVal) * 180) / Math.PI);
  }
  return angles;
}

/**
 * Tespit edilen dörtgenin geçerli bir belge sınırı olup olmadığını dışbükeylik,
 * alan oranı, kenar uzunluğu ve iç açılar bakımından doğrular.
 */
export function validateDocumentQuad(corners, imgW, imgH, options = {}) {
  const minAreaRatio = options.minAreaRatio ?? 0.08;
  const maxAreaRatio = options.maxAreaRatio ?? 0.96;
  const minAngleDeg = options.minAngleDeg ?? 35;
  const maxAngleDeg = options.maxAngleDeg ?? 145;

  if (!Array.isArray(corners) || corners.length !== 4 || imgW <= 0 || imgH <= 0) {
    return { valid: false, areaRatio: 0, confidence: 0, minAngle: 0, maxAngle: 0 };
  }

  const ordered = orderQuadCorners(corners);
  if (!isConvexQuad(ordered)) {
    return { valid: false, areaRatio: 0, confidence: 0, minAngle: 0, maxAngle: 0 };
  }

  const totalArea = imgW * imgH;
  const area = computePolygonArea(ordered);
  const areaRatio = area / totalArea;
  if (areaRatio < minAreaRatio || areaRatio > maxAreaRatio) {
    return { valid: false, areaRatio, confidence: 0, minAngle: 0, maxAngle: 0 };
  }

  const minSideLimit = Math.min(imgW, imgH) * 0.1;
  for (let i = 0; i < 4; i += 1) {
    if (pointDistance(ordered[i], ordered[(i + 1) % 4]) < minSideLimit) {
      return { valid: false, areaRatio, confidence: 0, minAngle: 0, maxAngle: 0 };
    }
  }

  const angles = computeCornerAnglesDeg(ordered);
  const minAngle = Math.min(...angles);
  const maxAngle = Math.max(...angles);
  if (minAngle < minAngleDeg || maxAngle > maxAngleDeg) {
    return { valid: false, areaRatio, confidence: 0, minAngle, maxAngle };
  }

  // Güven skoru: iç açıların 90 dereceye yakınlığı (%60) + görüntü alan kapsaması (%40)
  const avgAngleDev = angles.reduce((sum, deg) => sum + Math.abs(deg - 90), 0) / 4;
  const angleScore = Math.max(0, 1 - avgAngleDev / 55);
  const areaScore = Math.min(1, areaRatio / 0.55);
  const confidence = Math.round((angleScore * 0.6 + areaScore * 0.4) * 100) / 100;

  return {
    valid: true,
    ordered,
    areaRatio: Math.round(areaRatio * 1000) / 1000,
    confidence,
    minAngle: Math.round(minAngle * 10) / 10,
    maxAngle: Math.round(maxAngle * 10) / 10,
  };
}

/**
 * Gagan vd. (2026) Safety Shrink: Perspektif düzeltme öncesinde kağıt kenarlarındaki
 * koyu arka plan şeritlerini elemek için köşeleri ağırlık merkezine doğru hafifçe içe çeker.
 */
export function applySafetyShrink(corners, shrinkRatio = DEFAULT_SAFETY_SHRINK) {
  const ordered = orderQuadCorners(corners);
  const ratio = Math.max(0, Math.min(0.15, Number(shrinkRatio) || 0));
  if (ratio === 0) return ordered;

  const cx = ordered.reduce((sum, p) => sum + p.x, 0) / 4;
  const cy = ordered.reduce((sum, p) => sum + p.y, 0) / 4;

  return ordered.map((p) => ({
    x: cx + (p.x - cx) * (1 - ratio),
    y: cy + (p.y - cy) * (1 - ratio),
  }));
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Zhang & He (2007) projektif geometri yöntemiyle eğik çekilmiş düzlemsel bir
 * dikdörtgenin 4 köşesinden gerçek 3B en-boy oranını (genişlik / yükseklik) kestirir.
 *
 * İki yönde birden perspektif daralması varsa (2 noktalı perspektif) odak uzaklığı f
 * doğrudan çözülür; tek eksende eğim varsa (saf pitch/yaw) tipik akıllı telefon kamera
 * odak uzaklığı önseli (0.82 × uzun kenar) kullanılır.
 */
export function estimateProjectiveAspectRatio(
  corners,
  imageWidth,
  imageHeight,
  { focalLengthRatio = DEFAULT_FOCAL_LENGTH_RATIO } = {}
) {
  if (
    !Array.isArray(corners) ||
    corners.length !== 4 ||
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    return null;
  }

  const [tl, tr, br, bl] = orderQuadCorners(corners);
  if (!isConvexQuad([tl, tr, br, bl])) {
    return null;
  }

  const u0 = imageWidth / 2;
  const v0 = imageHeight / 2;

  // Zhang & He Z-sıralaması: m1=TL, m2=TR, m3=BL, m4=BR
  const m1 = [tl.x - u0, tl.y - v0, 1];
  const m2 = [tr.x - u0, tr.y - v0, 1];
  const m3 = [bl.x - u0, bl.y - v0, 1];
  const m4 = [br.x - u0, br.y - v0, 1];

  const m3x4 = cross3(m3, m4);
  const m2x4 = cross3(m2, m4);
  const denom2 = dot3(m2, m3x4);
  const denom3 = dot3(m3, m2x4);

  if (Math.abs(denom2) < 1e-6 || Math.abs(denom3) < 1e-6) {
    return null;
  }

  const k2 = dot3(m1, m3x4) / denom2;
  const k3 = dot3(m1, m2x4) / denom3;
  if (!Number.isFinite(k2) || !Number.isFinite(k3) || k2 <= 0 || k3 <= 0) {
    return null;
  }

  const n2x = k2 * m2[0] - m1[0];
  const n2y = k2 * m2[1] - m1[1];
  const n2z = k2 - 1;

  const n3x = k3 * m3[0] - m1[0];
  const n3y = k3 * m3[1] - m1[1];
  const n3z = k3 - 1;

  const longestImgEdge = Math.max(imageWidth, imageHeight);
  const priorF = longestImgEdge * (Number.isFinite(focalLengthRatio) && focalLengthRatio > 0 ? focalLengthRatio : DEFAULT_FOCAL_LENGTH_RATIO);
  let f2 = priorF * priorF;

  // Her iki eksende belirgin perspektif daralması varsa (2 noktalı perspektif) f^2'yi çöz
  if (Math.abs(n2z) > 0.08 && Math.abs(n3z) > 0.08) {
    const solvedF2 = -(n2x * n3x + n2y * n3y) / (n2z * n3z);
    const minF = longestImgEdge * 0.45;
    const maxF = longestImgEdge * 2.5;
    if (Number.isFinite(solvedF2) && solvedF2 >= minF * minF && solvedF2 <= maxF * maxF) {
      f2 = solvedF2;
    }
  }

  const w2 = n2x * n2x + n2y * n2y + n2z * n2z * f2;
  const h2 = n3x * n3x + n3y * n3y + n3z * n3z * f2;
  if (!Number.isFinite(w2) || !Number.isFinite(h2) || w2 <= 1e-6 || h2 <= 1e-6) {
    return null;
  }

  const rawAspect = Math.sqrt(w2 / h2);
  if (!Number.isFinite(rawAspect) || rawAspect <= 0) {
    return null;
  }

  // Fiziksel olarak makul belge oranı aralığına (1:4 .. 4:1) sınırla
  return Math.max(0.25, Math.min(4, rawAspect));
}

/**
 * Sıralı 4 köşeden homografi sonrası hedef belge genişlik ve yüksekliğini hesaplar.
 * - aspectMode === 'free' (veya imageWidth/imageHeight verilmemişse): 2B kenar uzunlukları
 * - aspectMode === 'auto': Zhang & He (2007) 3B projektif en-boy oranı geri kazanımı
 * - Sabit ön ayar ('a4_portrait', 'a4_landscape', 'id_card', 'square'): ilgili fiziksel oran
 */
export function computeWarpedDimensions(
  corners,
  maxEdge = DEFAULT_MAX_SCAN_EDGE,
  options = {}
) {
  const [tl, tr, br, bl] = orderQuadCorners(corners);
  const topWidth = pointDistance(tl, tr);
  const bottomWidth = pointDistance(bl, br);
  const leftHeight = pointDistance(tl, bl);
  const rightHeight = pointDistance(tr, br);

  const w2d = Math.max(64, Math.round(Math.max(topWidth, bottomWidth)));
  const h2d = Math.max(64, Math.round(Math.max(leftHeight, rightHeight)));

  const aspectMode = options?.aspectMode || 'free';
  let targetAspect = null;

  if (Object.prototype.hasOwnProperty.call(SCAN_ASPECT_RATIOS, aspectMode)) {
    targetAspect = SCAN_ASPECT_RATIOS[aspectMode];
  } else if (
    aspectMode === 'auto' &&
    Number.isFinite(options?.imageWidth) &&
    Number.isFinite(options?.imageHeight) &&
    options.imageWidth > 0 &&
    options.imageHeight > 0
  ) {
    targetAspect = estimateProjectiveAspectRatio(
      [tl, tr, br, bl],
      options.imageWidth,
      options.imageHeight
    );
  }

  let rawWidth = w2d;
  let rawHeight = h2d;

  if (Number.isFinite(targetAspect) && targetAspect > 0) {
    // Çözünürlüğü korumak için perspektiften daha az kısalan ekseni baz al, sıkışmış ekseni uzat
    if (w2d >= h2d * targetAspect) {
      rawWidth = w2d;
      rawHeight = Math.max(64, Math.round(w2d / targetAspect));
    } else {
      rawHeight = h2d;
      rawWidth = Math.max(64, Math.round(h2d * targetAspect));
    }
  }

  const safe = computeSafeDimensions(rawWidth, rawHeight, maxEdge);
  return {
    width: Math.max(64, safe.width),
    height: Math.max(64, safe.height),
  };
}

export function createDefaultQuad(width, height, insetRatio = 0.05) {
  const ratio = Math.max(0, Math.min(0.25, Number(insetRatio) || 0));
  const dx = width * ratio;
  const dy = height * ratio;
  return [
    { x: dx, y: dy },
    { x: width - dx, y: dy },
    { x: width - dx, y: height - dy },
    { x: dx, y: height - dy },
  ];
}

export function normalizeCorners(corners, width, height) {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  return corners.map((p) => ({
    x: Math.max(0, Math.min(1, p.x / safeW)),
    y: Math.max(0, Math.min(1, p.y / safeH)),
  }));
}

export function denormalizeCorners(normCorners, width, height) {
  return normCorners.map((p) => ({
    x: Math.max(0, Math.min(width, p.x * width)),
    y: Math.max(0, Math.min(height, p.y * height)),
  }));
}

/**
 * Fotoğrafta kesilmiş veya çerçeve dışında kalan belge köşelerinin tahmin edilerek
 * seçilebilmesi için fotoğraf çevresindeki izin verilen taşma (overscan) payını hesaplar.
 */
export function computeCornerOverscanPadding(
  width,
  height,
  overscanRatio = DEFAULT_CORNER_OVERSCAN_RATIO
) {
  const ratio = Math.max(0, Math.min(0.5, Number(overscanRatio) || 0));
  const safeW = Math.max(0, Number(width) || 0);
  const safeH = Math.max(0, Number(height) || 0);
  const pad = Math.round(Math.max(safeW, safeH) * ratio);
  return { padX: pad, padY: pad };
}

export function isCornerOutsideBounds(point, width, height) {
  if (!point) return false;
  const x = Number(point.x) || 0;
  const y = Number(point.y) || 0;
  return x < 0 || x > width || y < 0 || y > height;
}

export function clampCorner(point, width, height, overscan = 0) {
  let padX = 0;
  let padY = 0;
  if (typeof overscan === 'number') {
    const ratio = Math.max(0, Math.min(0.5, overscan));
    padX = width * ratio;
    padY = height * ratio;
  } else if (overscan && typeof overscan === 'object') {
    padX = Math.max(0, Number(overscan.padX) || 0);
    padY = Math.max(0, Number(overscan.padY) || 0);
  }

  const minX = padX > 0 ? -padX : 0;
  const minY = padY > 0 ? -padY : 0;
  const clampedX = Math.max(minX, Math.min(width + padX, Number(point.x) || 0));
  const clampedY = Math.max(minY, Math.min(height + padY, Number(point.y) || 0));

  return {
    x: clampedX === 0 ? 0 : clampedX,
    y: clampedY === 0 ? 0 : clampedY,
  };
}
