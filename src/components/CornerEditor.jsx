import { useRef, useState } from 'react';
import { clampCorner } from '../utils/scanGeometry';

const CORNER_LABELS = ['Sol Üst', 'Sağ Üst', 'Sağ Alt', 'Sol Alt'];

function CornerEditor({ imageUrl, imageWidth, imageHeight, corners, onChange, disabled = false }) {
  const stageRef = useRef(null);
  const [activeIdx, setActiveIdx] = useState(null);

  if (!imageUrl || !imageWidth || !imageHeight || !Array.isArray(corners) || corners.length !== 4) {
    return null;
  }

  const clientToImageCoords = (clientX, clientY) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * imageWidth;
    const y = ((clientY - rect.top) / rect.height) * imageHeight;
    return clampCorner({ x, y }, imageWidth, imageHeight);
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
    updateCorner(index, clampCorner({ x: curr.x + dx, y: curr.y + dy }, imageWidth, imageHeight));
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

  const longestSide = Math.max(imageWidth, imageHeight);
  const strokeW = Math.max(2, longestSide * 0.004);
  const handleR = Math.max(12, longestSide * 0.022);
  const hitR = Math.max(26, longestSide * 0.048);

  const outerPath = `M 0 0 H ${imageWidth} V ${imageHeight} H 0 Z M ${tl.x} ${tl.y} L ${tr.x} ${tr.y} L ${br.x} ${br.y} L ${bl.x} ${bl.y} Z`;

  return (
    <div className="corner-editor-frame">
      <div
        ref={stageRef}
        className={`corner-editor-stage ${disabled ? 'is-disabled' : ''}`}
      >
        <img
          src={imageUrl}
          alt="Taranacak belge önizlemesi"
          className="corner-editor-image"
          draggable={false}
        />

        <svg
          className="corner-editor-svg"
          viewBox={`0 0 ${imageWidth} ${imageHeight}`}
          preserveAspectRatio="none"
          aria-label="Belge köşe seçici"
        >
          {/* Seçili dörtgen dışını karartan yarı saydam katman */}
          <path d={outerPath} fill="rgba(15, 23, 42, 0.48)" fillRule="evenodd" />

          {/* İç perspektif ızgarası */}
          <g
            stroke="rgba(255, 255, 255, 0.45)"
            strokeWidth={strokeW * 0.55}
            strokeDasharray={`${strokeW * 2.5} ${strokeW * 2}`}
          >
            <line x1={h1a.x} y1={h1a.y} x2={h1b.x} y2={h1b.y} />
            <line x1={h2a.x} y1={h2a.y} x2={h2b.x} y2={h2b.y} />
            <line x1={v1a.x} y1={v1a.y} x2={v1b.x} y2={v1b.y} />
            <line x1={v2a.x} y1={v2a.y} x2={v2b.x} y2={v2b.y} />
          </g>

          {/* Belge sınırı dörtgeni */}
          <polygon
            points={polygonPoints}
            fill="rgba(37, 99, 235, 0.08)"
            stroke="#3b82f6"
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />

          {/* 4 sürüklenebilir köşe tutamacı */}
          {corners.map((pt, index) => {
            const isActive = activeIdx === index;
            return (
              <g
                key={CORNER_LABELS[index]}
                className={`corner-handle ${isActive ? 'is-active' : ''}`}
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={`${CORNER_LABELS[index]} köşesi`}
                aria-valuetext={`X ${Math.round(pt.x)}, Y ${Math.round(pt.y)}`}
                onPointerDown={(e) => handlePointerDown(index, e)}
                onPointerMove={(e) => handlePointerMove(index, e)}
                onPointerUp={(e) => handlePointerUp(index, e)}
                onPointerCancel={(e) => handlePointerUp(index, e)}
                onKeyDown={(e) => handleKeyDown(index, e)}
              >
                <circle cx={pt.x} cy={pt.y} r={hitR} fill="transparent" />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isActive ? handleR * 1.25 : handleR}
                  fill={isActive ? '#10b981' : '#2563eb'}
                  stroke="#ffffff"
                  strokeWidth={strokeW * 0.9}
                />
              </g>
            );
          })}
        </svg>
      </div>
      <p className="corner-editor-hint">
        İpucu: Mavi köşe noktalarını sürükleyerek (veya klavye ok tuşlarıyla) belge sınırlarını
        hassas biçimde düzeltebilirsiniz.
      </p>
    </div>
  );
}

export default CornerEditor;
