import { useId, useRef, useState } from 'react';
import {
  DEFAULT_CORNER_OVERSCAN_RATIO,
  clampCorner,
  computeCornerOverscanPadding,
  isCornerOutsideBounds,
} from '../utils/scanGeometry';

const CORNER_LABELS = ['Sol Üst', 'Sağ Üst', 'Sağ Alt', 'Sol Alt'];

function CornerEditor({
  imageUrl,
  imageWidth,
  imageHeight,
  corners,
  onChange,
  disabled = false,
  overscanRatio = DEFAULT_CORNER_OVERSCAN_RATIO,
}) {
  const svgRef = useRef(null);
  const [activeIdx, setActiveIdx] = useState(null);
  const photoClipId = useId();

  if (!imageUrl || !imageWidth || !imageHeight || !Array.isArray(corners) || corners.length !== 4) {
    return null;
  }

  const longestSide = Math.max(imageWidth, imageHeight);
  const strokeW = Math.max(2, longestSide * 0.004);
  const handleR = Math.max(12, longestSide * 0.022);
  const hitR = Math.max(26, longestSide * 0.048);

  const overscanPadding = computeCornerOverscanPadding(imageWidth, imageHeight, overscanRatio);
  const viewPadX = overscanPadding.padX + Math.ceil(handleR * 1.4);
  const viewPadY = overscanPadding.padY + Math.ceil(handleR * 1.4);
  const vbX = -viewPadX;
  const vbY = -viewPadY;
  const vbW = imageWidth + viewPadX * 2;
  const vbH = imageHeight + viewPadY * 2;

  const clientToImageCoords = (clientX, clientY) => {
    const svg = svgRef.current;
    if (!svg) return null;

    let x;
    let y;
    const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (ctm && typeof ctm.inverse === 'function') {
      const inv = ctm.inverse();
      x = clientX * inv.a + clientY * inv.c + inv.e;
      y = clientX * inv.b + clientY * inv.d + inv.f;
    } else {
      const rect = svg.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return null;
      x = vbX + ((clientX - rect.left) / rect.width) * vbW;
      y = vbY + ((clientY - rect.top) / rect.height) * vbH;
    }

    return clampCorner({ x, y }, imageWidth, imageHeight, overscanPadding);
  };

  const updateCorner = (index, nextPoint) => {
    if (disabled || !nextPoint) return;
    const next = corners.map((pt, i) => (i === index ? nextPoint : pt));
    onChange(next);
  };

  const handlePointerDown = (index, event) => {
    if (disabled) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setActiveIdx(index);
    const pt = clientToImageCoords(event.clientX, event.clientY);
    if (pt) updateCorner(index, pt);
  };

  const handlePointerMove = (index, event) => {
    if (disabled || activeIdx !== index) return;
    event.preventDefault();
    const pt = clientToImageCoords(event.clientX, event.clientY);
    if (pt) updateCorner(index, pt);
  };

  const handlePointerUp = (index, event) => {
    if (activeIdx !== index) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setActiveIdx(null);
  };

  const handleKeyDown = (index, event) => {
    if (disabled) return;
    const step = event.shiftKey ? 20 : 5;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else return;

    event.preventDefault();
    const curr = corners[index];
    updateCorner(
      index,
      clampCorner({ x: curr.x + dx, y: curr.y + dy }, imageWidth, imageHeight, overscanPadding)
    );
  };

  const [tl, tr, br, bl] = corners;
  const polygonPoints = corners.map((p) => `${p.x},${p.y}`).join(' ');

  // Perspektif hizalama kılavuz çizgileri (3x3 iç ızgara)
  const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const h1a = lerp(tl, bl, 1 / 3);
  const h1b = lerp(tr, br, 1 / 3);
  const h2a = lerp(tl, bl, 2 / 3);
  const h2b = lerp(tr, br, 2 / 3);
  const v1a = lerp(tl, tr, 1 / 3);
  const v1b = lerp(bl, br, 1 / 3);
  const v2a = lerp(tl, tr, 2 / 3);
  const v2b = lerp(bl, br, 2 / 3);

  const outerPath = `M 0 0 H ${imageWidth} V ${imageHeight} H 0 Z M ${tl.x} ${tl.y} L ${tr.x} ${tr.y} L ${br.x} ${br.y} L ${bl.x} ${bl.y} Z`;
  const hasOutsideCorner = corners.some((pt) => isCornerOutsideBounds(pt, imageWidth, imageHeight));

  return (
    <div className="corner-editor-frame">
      <div
        className={`corner-editor-stage ${disabled ? 'is-disabled' : ''}`}
        style={{
          aspectRatio: `${vbW} / ${vbH}`,
          width: `min(100%, calc(var(--corner-stage-max-h, 520px) * ${vbW / vbH}))`,
        }}
      >
        <svg
          ref={svgRef}
          className="corner-editor-svg"
          viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
          preserveAspectRatio="xMidYMid meet"
          aria-label="Belge köşe seçici"
        >
          <defs>
            <clipPath id={photoClipId}>
              <rect x="0" y="0" width={imageWidth} height={imageHeight} />
            </clipPath>
          </defs>

          {/* Orijinal belge fotoğrafı */}
          <image
            href={imageUrl}
            x="0"
            y="0"
            width={imageWidth}
            height={imageHeight}
            preserveAspectRatio="none"
            className="corner-editor-svg-image"
          />

          {/* Yalnızca fotoğraf içinde kalıp seçili dörtgenin dışına düşen alanları karart */}
          <path
            d={outerPath}
            fill="rgba(15, 23, 42, 0.48)"
            fillRule="evenodd"
            clipPath={`url(#${photoClipId})`}
          />

          {/* Fotoğrafın gerçek sınır çerçevesi (dış taşma alanından ayırt etmek için) */}
          <rect
            x="0"
            y="0"
            width={imageWidth}
            height={imageHeight}
            fill="none"
            stroke="rgba(255, 255, 255, 0.34)"
            strokeWidth={strokeW * 0.65}
            strokeDasharray={`${strokeW * 3} ${strokeW * 2.5}`}
            pointerEvents="none"
          />

          {/* İç perspektif ızgarası */}
          <g
            stroke="rgba(255, 255, 255, 0.48)"
            strokeWidth={strokeW * 0.55}
            strokeDasharray={`${strokeW * 2.5} ${strokeW * 2}`}
            pointerEvents="none"
          >
            <line x1={h1a.x} y1={h1a.y} x2={h1b.x} y2={h1b.y} />
            <line x1={h2a.x} y1={h2a.y} x2={h2b.x} y2={h2b.y} />
            <line x1={v1a.x} y1={v1a.y} x2={v1b.x} y2={v1b.y} />
            <line x1={v2a.x} y1={v2a.y} x2={v2b.x} y2={v2b.y} />
          </g>

          {/* Belge sınırı dörtgeni */}
          <polygon
            points={polygonPoints}
            fill="rgba(37, 99, 235, 0.1)"
            stroke="#3b82f6"
            strokeWidth={strokeW}
            strokeLinejoin="round"
            pointerEvents="none"
          />

          {/* 4 sürüklenebilir köşe tutamacı */}
          {corners.map((pt, index) => {
            const isActive = activeIdx === index;
            const isOutside = isCornerOutsideBounds(pt, imageWidth, imageHeight);
            const fillColor = isActive ? '#10b981' : isOutside ? '#f59e0b' : '#2563eb';
            return (
              <g
                key={CORNER_LABELS[index]}
                className={`corner-handle ${isActive ? 'is-active' : ''} ${isOutside ? 'is-outside' : ''}`}
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={`${CORNER_LABELS[index]} köşesi${isOutside ? ' (fotoğraf dışı)' : ''}`}
                aria-valuetext={`X ${Math.round(pt.x)}, Y ${Math.round(pt.y)}`}
                onPointerDown={(e) => handlePointerDown(index, e)}
                onPointerMove={(e) => handlePointerMove(index, e)}
                onPointerUp={(e) => handlePointerUp(index, e)}
                onPointerCancel={(e) => handlePointerUp(index, e)}
                onKeyDown={(e) => handleKeyDown(index, e)}
              >
                <circle cx={pt.x} cy={pt.y} r={hitR} fill="transparent" />
                {isOutside && (
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={(isActive ? handleR * 1.25 : handleR) + strokeW * 1.8}
                    fill="none"
                    stroke="rgba(245, 158, 11, 0.7)"
                    strokeWidth={strokeW * 0.7}
                    strokeDasharray={`${strokeW * 1.8} ${strokeW * 1.4}`}
                  />
                )}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isActive ? handleR * 1.25 : handleR}
                  fill={fillColor}
                  stroke="#ffffff"
                  strokeWidth={strokeW * 0.9}
                />
              </g>
            );
          })}
        </svg>
      </div>
      <p className="corner-editor-hint">
        {hasOutsideCorner
          ? 'Turuncu köşeler fotoğraf sınırının dışında konumlandırıldı; görünmeyen kenarlar perspektif hesabına dahil edilir.'
          : 'İpucu: Köşe noktalarını sürükleyerek (veya ok tuşlarıyla) belge sınırlarını ayarlayabilirsiniz. Fotoğrafta kesilen/görünmeyen köşeler için tutamacı fotoğrafın dışındaki koyu alana taşıyabilirsiniz.'}
      </p>
    </div>
  );
}

export default CornerEditor;
