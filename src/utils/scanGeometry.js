export const DEFAULT_MAX_SCAN_EDGE = 2400;
export const DEFAULT_DETECT_EDGE = 720;
export const DEFAULT_SAFETY_SHRINK = 0.015;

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

/**
 * Sıralı 4 köşeden homografi sonrası hedef belge genişlik ve yüksekliğini hesaplar.
 */
export function computeWarpedDimensions(corners, maxEdge = DEFAULT_MAX_SCAN_EDGE) {
  const [tl, tr, br, bl] = orderQuadCorners(corners);
  const topWidth = pointDistance(tl, tr);
  const bottomWidth = pointDistance(bl, br);
  const leftHeight = pointDistance(tl, bl);
  const rightHeight = pointDistance(tr, br);

  const rawWidth = Math.max(64, Math.round(Math.max(topWidth, bottomWidth)));
  const rawHeight = Math.max(64, Math.round(Math.max(leftHeight, rightHeight)));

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

export function clampCorner(point, width, height) {
  return {
    x: Math.max(0, Math.min(width, Number(point.x) || 0)),
    y: Math.max(0, Math.min(height, Number(point.y) || 0)),
  };
}
