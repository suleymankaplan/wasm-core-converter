import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, ensureDir } from '../../step1/common.mjs';

const RESULTS_ROOT = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades');
const OUT_FIG_DIR = path.join(RESULTS_ROOT, 'manuscript_package/figures');

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(RESULTS_ROOT, relPath), 'utf8'));
}

// =========================================================================
// FIGURE 1: System Architecture & Zero-Egress Offline-First Trust Boundary
// =========================================================================
function buildFigure1() {
  const W = 980;
  const H = 430;
  const box = (x, y, w, h, title, sub1, sub2, fill, stroke, titleColor = '#0f172a') => `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
    <text x="${x + w / 2}" y="${y + 21}" text-anchor="middle" font-size="11.5" font-weight="700" fill="${titleColor}">${esc(title)}</text>
    <text x="${x + w / 2}" y="${y + 38}" text-anchor="middle" font-size="9.8" fill="#334155">${esc(sub1)}</text>
    ${sub2 ? `<text x="${x + w / 2}" y="${y + 52}" text-anchor="middle" font-size="9.4" fill="#475569">${esc(sub2)}</text>` : ''}
  `;
  const arrow = (x1, y1, x2, y2, label = '', dashed = false) => `
    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#475569" stroke-width="1.6" ${dashed ? 'stroke-dasharray="4,3"' : ''} marker-end="url(#arr)"/>
    ${label ? `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}" text-anchor="middle" font-size="9" font-weight="600" fill="#334155">${esc(label)}</text>` : ''}
  `;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:${FONT};background:#ffffff;">
  <defs>
    <marker id="arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569"/>
    </marker>
    <marker id="arrRed" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#dc2626"/>
    </marker>
  </defs>

  <text x="${W / 2}" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a">Şekil 1. WasmDoc v2.2 Çevrimdışı-Öncelikli İstemci Taraflı Belge İşleme ve Türkçe PII Karartma Mimarisi</text>

  <!-- Browser Trust Boundary -->
  <rect x="20" y="42" width="760" height="366" rx="12" fill="#f8fafc" stroke="#1d4ed8" stroke-width="2" stroke-dasharray="7,4"/>
  <rect x="34" y="33" width="392" height="22" rx="4" fill="#1d4ed8"/>
  <text x="230" y="47.5" text-anchor="middle" font-size="10.2" font-weight="700" fill="#ffffff">TARAYICI GÜVEN SINIRI (PWA + Service Worker · 0 B Dış Yükleme)</text>

  <!-- Input -->
  ${box(40, 146, 130, 68, 'Yerel Belge Girdisi', 'Kamera JPG / PNG', 'Dijital & Taranmış PDF', '#eff6ff', '#2563eb', '#1e40af')}

  <!-- Upper Branch: Camera / Image -->
  ${box(212, 72, 198, 68, '1A. OpenCV.wasm Geometri', 'Kromatiklik + ConvexHull', 'v2 Düz Tarama Koruması', '#ecfeff', '#0891b2', '#155e75')}
  <!-- Lower Branch: PDF Hybrid Router -->
  ${box(212, 224, 198, 68, '1B. Hibrit PDF Yönlendirici', 'PDF.js Metin Katmanı + CMap', 'Okunabilirlik & Alfanümerik Eşik', '#fefce8', '#ca8a04', '#854d0e')}

  <!-- OCR Stage -->
  ${box(454, 108, 152, 72, '2. Tesseract.wasm OCR', 'Yerel SIMD (tur/eng)', 'v2.2 PII Token Koruması', '#f0fdf4', '#16a34a', '#166534')}
  <!-- Digital bypass -->
  ${box(454, 240, 152, 54, 'Doğrudan Dijital Metin', 'Sıfır OCR · Koordinatlı', '', '#fefce8', '#ca8a04', '#854d0e')}

  <!-- PII Engine -->
  ${box(636, 72, 128, 128, '3. Çok Katmanlı', 'Türkçe PII Motoru', '', '#fdf2f8', '#db2777', '#9d174d')}
  <text x="700" y="138" text-anchor="middle" font-size="9.2" fill="#475569">• Regex + Checksum</text>
  <text x="700" y="152" text-anchor="middle" font-size="9.2" fill="#475569">• Türkçe Bağlam</text>
  <text x="700" y="166" text-anchor="middle" font-size="9.2" fill="#475569">• OCR Toleransı</text>
  <text x="700" y="180" text-anchor="middle" font-size="9.2" fill="#475569">• Geo. Adres &amp; Kişi</text>

  <!-- Human-in-the-loop + Pixel Redaction -->
  ${box(454, 326, 310, 66, '4. İnsan Onaylı Kalıcı Piksel Karartma & Çıktı', 'Canvas #000000 Piksel Yakma (max(3,%14H)/max(3,%8H))', 'EXIF/XMP Sıfırlama · PDF Düzleştirme · Yerel İndirme', '#eef2ff', '#4f46e5', '#3730a3')}

  <!-- Local cache note -->
  <rect x="40" y="326" width="370" height="66" rx="8" fill="#ffffff" stroke="#94a3b8" stroke-width="1.2"/>
  <text x="225" y="346" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a">Yerel Varlık Önbelleği (CDN / Sunucu Bağımsız)</text>
  <text x="225" y="363" text-anchor="middle" font-size="9.4" fill="#475569">opencv.js · tesseract-core-simd.wasm · tur/eng.traineddata · pdf.worker</text>
  <text x="225" y="378" text-anchor="middle" font-size="9.2" fill="#16a34a" font-weight="600">İlk yükleme sonrası uçak modunda %100 çevrimdışı çalışma</text>

  <!-- Arrows inside browser -->
  ${arrow(170, 165, 210, 112, 'Görsel')}
  ${arrow(170, 195, 210, 250, 'PDF')}
  ${arrow(410, 106, 452, 134, '')}
  <text x="431" y="106" text-anchor="middle" font-size="8.6" font-weight="600" fill="#334155">Düzeltilmiş</text>
  ${arrow(410, 244, 452, 162, '')}
  <text x="415" y="198" text-anchor="middle" font-size="8.4" font-weight="600" fill="#334155">Taranmış/CMap</text>
  ${arrow(410, 268, 452, 268, 'Sağlıklı')}
  ${arrow(606, 140, 634, 140)}
  ${arrow(606, 267, 682, 202)}
  ${arrow(700, 200, 700, 324, 'Kutular + Güven')}

  <!-- Blocked External Server Box -->
  <rect x="814" y="114" width="148" height="202" rx="10" fill="#fef2f2" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="5,3"/>
  <text x="888" y="142" text-anchor="middle" font-size="11" font-weight="700" fill="#991b1b">Harici Sunucu /</text>
  <text x="888" y="157" text-anchor="middle" font-size="11" font-weight="700" fill="#991b1b">Bulut API</text>
  <text x="888" y="194" text-anchor="middle" font-size="26" font-weight="800" fill="#dc2626">0 B</text>
  <text x="888" y="214" text-anchor="middle" font-size="9.5" font-weight="700" fill="#991b1b">Belge Yüklemesi</text>
  <text x="888" y="238" text-anchor="middle" font-size="9" fill="#7f1d1d">Harici POST/PUT</text>
  <text x="888" y="252" text-anchor="middle" font-size="9" fill="#7f1d1d">trafiği tamamen</text>
  <text x="888" y="266" text-anchor="middle" font-size="9" fill="#7f1d1d">engellenir</text>
  <text x="888" y="294" text-anchor="middle" font-size="8.8" fill="#7f1d1d">(CDP ağ denetimi</text>
  <text x="888" y="306" text-anchor="middle" font-size="8.8" fill="#7f1d1d">ile doğrulanmış)</text>

  <!-- Crossed out arrow to cloud -->
  <line x1="780" y1="215" x2="812" y2="215" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="3,3"/>
  <line x1="790" y1="205" x2="804" y2="225" stroke="#dc2626" stroke-width="2.4"/>
  <line x1="804" y1="205" x2="790" y2="225" stroke="#dc2626" stroke-width="2.4"/>
</svg>`;
}

// =========================================================================
// FIGURE 2: Controlled Bandwidth Crossover Curve + Analytical M1 Model (2x2)
// =========================================================================
function buildFigure2(crossData) {
  const W = 980;
  const H = 620;
  const speeds = [0.5, 1.6, 5, 10, 15, 25, 50, 100];
  const ids = [
    { id: 'P01_normal', title: '(a) 12 MP Fotoğraf — P01_normal (4,2 MB · Kalibrasyon)' },
    { id: 'rg_18_20260122-9', title: '(b) Hibrit PDF — rg_18 (1,0 MB · Kalibrasyon)' },
    { id: 'docscan_17_printed_a4_S1', title: '(c) Kamera A4 — docscan_17 (133 KB · Doğrulama)' },
    { id: 'rg_14_20260119-15', title: '(d) 5s Taranmış PDF — rg_14 (523 KB · Doğrulama)' },
  ];
  const byId = new Map(crossData.workloads.map((w) => [w.id, w]));
  const alpha = crossData.analyticalCalibration.alpha;
  const beta = crossData.analyticalCalibration.betaMs;
  const tNet40 = alpha * 40 + beta;

  const panels = ids.map((spec, idx) => {
    const w = byId.get(spec.id);
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const ox = 46 + col * 474;
    const oy = 60 + row * 268;
    const pw = 424;
    const ph = 186;
    const pl = ox + 58;
    const pt = oy + 26;
    const iw = pw - 74;
    const ih = ph - 48;

    const pts = speeds.map((sp) => {
      const pid = `P${speeds.indexOf(sp) + 1}_${sp}Mbps`;
      const ps = w.profiles[pid];
      return { sp, obsSec: ps.total.median / 1000, m1Sec: ps.modelM1PredMs / 1000 };
    });
    const clientSec = w.clientStats.median / 1000;

    // Log scale for both X (0.5..100 Mbps) and Y (cleanly shows 0.5s to 75s without crushing crossover!)
    const minX = Math.log10(0.42);
    const maxX = Math.log10(118);
    const yVals = [...pts.map((p) => p.obsSec), ...pts.map((p) => p.m1Sec), clientSec];
    const minY = Math.log10(Math.min(...yVals) * 0.65);
    const maxY = Math.log10(Math.max(...yVals) * 1.35);

    const sx = (v) => pl + ((Math.log10(v) - minX) / (maxX - minX)) * iw;
    const sy = (v) => pt + ih - ((Math.log10(v) - minY) / (maxY - minY)) * ih;

    // Smooth M1 analytical curve (40 dense points)
    const denseCurve = [];
    for (let k = 0; k <= 40; k += 1) {
      const sp = 10 ** (Math.log10(0.5) + (k / 40) * (Math.log10(100) - Math.log10(0.5)));
      const tMs =
        w.nativeComputeStats.median +
        ((8 * w.inputBytes) / (sp * 1e6)) * 1000 +
        ((8 * w.serverOutputBytes) / (100 * 1e6)) * 1000 +
        tNet40;
      denseCurve.push(`${sx(sp).toFixed(1)},${sy(tMs / 1000).toFixed(1)}`);
    }

    const crossMeas = w.measuredCrossoverExpA.mbps;
    const crossM1 = w.analyticalModel.m1_calibrated.bCritical.mbps;
    const errM1 = w.analyticalModel.m1_calibrated.crossoverRelErrorPct;
    const cx = sx(crossMeas);
    const cy = sy(clientSec);

    // Y ticks
    const candidateTicks = [0.5, 1, 2, 5, 10, 20, 50, 100];
    const yTicks = candidateTicks.filter((t) => Math.log10(t) >= minY && Math.log10(t) <= maxY);

    return `
      <rect x="${ox}" y="${oy}" width="${pw}" height="${ph + 16}" rx="8" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.2"/>
      <text x="${ox + pw / 2}" y="${oy + 16}" text-anchor="middle" font-size="11" font-weight="700" fill="#0f172a">${esc(spec.title)}</text>

      <!-- WasmDoc advantage zone (left of crossover) -->
      <rect x="${pl}" y="${pt}" width="${Math.max(0, cx - pl).toFixed(1)}" height="${ih}" fill="#eff6ff" opacity="0.65"/>
      <rect x="${cx.toFixed(1)}" y="${pt}" width="${Math.max(0, pl + iw - cx).toFixed(1)}" height="${ih}" fill="#fff7ed" opacity="0.55"/>

      <!-- Grid & axes -->
      ${yTicks
        .map((t) => {
          const yy = sy(t);
          return `<line x1="${pl}" y1="${yy.toFixed(1)}" x2="${pl + iw}" y2="${yy.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.9"/>
                  <text x="${pl - 6}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="9" fill="#475569">${t}s</text>`;
        })
        .join('')}
      ${[0.5, 1.6, 5, 15, 50, 100]
        .map((t) => {
          const xx = sx(t);
          return `<line x1="${xx.toFixed(1)}" y1="${pt}" x2="${xx.toFixed(1)}" y2="${pt + ih}" stroke="#f1f5f9" stroke-width="0.9"/>
                  <text x="${xx.toFixed(1)}" y="${pt + ih + 13}" text-anchor="middle" font-size="9" fill="#475569">${t}</text>`;
        })
        .join('')}
      <rect x="${pl}" y="${pt}" width="${iw}" height="${ih}" fill="none" stroke="#94a3b8" stroke-width="1"/>

      <!-- Analytical M1 curve -->
      <polyline points="${denseCurve.join(' ')}" fill="none" stroke="#ea580c" stroke-width="2"/>
      <!-- Measured server median points -->
      ${pts
        .map((p) => `<circle cx="${sx(p.sp).toFixed(1)}" cy="${sy(p.obsSec).toFixed(1)}" r="3.5" fill="#c2410c" stroke="#ffffff" stroke-width="1"/>`)
        .join('')}

      <!-- WasmDoc client horizontal line -->
      <line x1="${pl}" y1="${cy.toFixed(1)}" x2="${pl + iw}" y2="${cy.toFixed(1)}" stroke="#1d4ed8" stroke-width="2" stroke-dasharray="6,3"/>

      <!-- Crossover vertical marker -->
      <line x1="${cx.toFixed(1)}" y1="${pt}" x2="${cx.toFixed(1)}" y2="${pt + ih}" stroke="#0f766e" stroke-width="1.3" stroke-dasharray="3,3"/>
      <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5" fill="#0f766e" stroke="#ffffff" stroke-width="1.5"/>

      <!-- Annotation badge -->
      <rect x="${(cx + 8 > pl + iw - 148 ? cx - 154 : cx + 8).toFixed(1)}" y="${(pt + 6).toFixed(1)}" width="146" height="36" rx="5" fill="#ffffff" stroke="#0f766e" stroke-width="1" opacity="0.95"/>
      <text x="${(cx + 8 > pl + iw - 148 ? cx - 81 : cx + 81).toFixed(1)}" y="${(pt + 20).toFixed(1)}" text-anchor="middle" font-size="9.2" font-weight="700" fill="#0f766e">Ölçülen: ${crossMeas} Mbps</text>
      <text x="${(cx + 8 > pl + iw - 148 ? cx - 81 : cx + 81).toFixed(1)}" y="${(pt + 34).toFixed(1)}" text-anchor="middle" font-size="8.8" fill="#334155">M1: ${crossM1} Mbps (Hata: ${errM1 > 0 ? '+' : ''}${errM1}%)</text>

      <!-- Axis labels -->
      <text x="${pl + iw / 2}" y="${pt + ih + 26}" text-anchor="middle" font-size="9.2" fill="#334155">Yükleme Bant Genişliği (Mbps, log ölçek · Sabit 100 Mbps ↓, 40 ms RTT)</text>
      <text x="${ox + 15}" y="${pt + ih / 2}" text-anchor="middle" font-size="9.2" fill="#334155" transform="rotate(-90 ${ox + 15} ${pt + ih / 2})">Toplam Süre (sn, log)</text>
    `;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:${FONT};background:#ffffff;">
  <text x="${W / 2}" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a">Şekil 5. Kontrollü Bant Genişliği Geçiş Eğrileri ve Koşullu Analitik Model (M1) Doğrulaması (N = 5 Medyan)</text>
  <text x="${W / 2}" y="42" text-anchor="middle" font-size="10.0" fill="#475569">Mavi bölge: WasmDoc daha hızlı · Turuncu bölge: Sunucu daha hızlı · Diğer 4 belgede WasmDoc test edilen 100 Mbps'e kadar hızlı · Koşullu M1 MAPE: %${crossData.analyticalCalibration.validationOutOfSampleMeanMapePct.m1_calibrated}</text>
  ${panels.join('\n')}
  <!-- Legend -->
  <g transform="translate(175, 595)">
    <line x1="0" y1="5" x2="22" y2="5" stroke="#1d4ed8" stroke-width="2" stroke-dasharray="6,3"/>
    <text x="28" y="9" font-size="10" fill="#0f172a">WasmDoc v2.2 (Yerel)</text>
    <circle cx="176" cy="5" r="3.8" fill="#c2410c"/>
    <text x="186" y="9" font-size="10" fill="#0f172a">Ölçülen HTTP Sunucu (N=5 Medyan)</text>
    <line x1="388" y1="5" x2="412" y2="5" stroke="#ea580c" stroke-width="2"/>
    <text x="418" y="9" font-size="10" fill="#0f172a">Analitik Model M1</text>
    <circle cx="536" cy="5" r="4.5" fill="#0f766e"/>
    <text x="546" y="9" font-size="10" fill="#0f172a">Geçiş Eşiği (B_critical)</text>
  </g>
</svg>`;
}

// =========================================================================
// FIGURE 3: Privacy-Utility Trade-off (Padding Sweep Pareto Frontier)
// =========================================================================
function buildFigure3(wp5Data) {
  const W = 980;
  const H = 390;
  const panelsSpec = [
    { key: 'regression120', title: '(a) WasmDoc-Synth-KVKK-Regresyon (120 Belge · Harici OCR Denetimli)', maxOver: 1.1 },
    { key: 'synth160', title: '(b) WasmDoc-Synth-KVKK-160 (160 Belge)', maxOver: 0.9 },
  ];
  const fixedIds = ['fix_0px', 'fix_1px', 'fix_3px', 'fix_5px', 'fix_8px', 'fix_12px'];
  const relIds = ['rel_05pct', 'rel_10pct', 'rel_15pct', 'rel_20pct', 'rel_30pct'];

  const panels = panelsSpec.map((spec, idx) => {
    const pObj = wp5Data.paddingPrivacyUtility[spec.key].policies;
    const ox = 28 + idx * 474;
    const oy = 52;
    const pw = 450;
    const ph = 296;
    const pl = ox + 58;
    const pt = oy + 26;
    const iw = pw - 80;
    const ih = ph - 72;

    const fixedPts = fixedIds.map((id) => pObj[id]);
    const relPts = relIds.map((id) => pObj[id]);
    const defPt = pObj.v2_2_default;

    const allY = [...fixedPts, ...relPts, defPt].map((p) => p.docBox95RatePct);
    const minY = Math.floor((Math.min(...allY) - 3) / 5) * 5;
    const maxY = Math.ceil((Math.max(...allY) + 3) / 5) * 5;
    const sx = (x) => pl + (x / spec.maxOver) * iw;
    const sy = (y) => pt + ih - ((y - minY) / Math.max(1, maxY - minY)) * ih;

    const fixedLine = fixedPts.map((p) => `${sx(p.meanOverRedactedMargin6Pct).toFixed(1)},${sy(p.docBox95RatePct).toFixed(1)}`).join(' ');
    const relLine = relPts.map((p) => `${sx(p.meanOverRedactedMargin6Pct).toFixed(1)},${sy(p.docBox95RatePct).toFixed(1)}`).join(' ');

    const yTicks = [];
    for (let y = minY; y <= maxY; y += 5) yTicks.push(y);
    const xTicks = [0, 0.2, 0.4, 0.6, 0.8, 1.0].filter((x) => x <= spec.maxOver + 0.01);

    const dx = sx(defPt.meanOverRedactedMargin6Pct);
    const dy = sy(defPt.docBox95RatePct);

    return `
      <rect x="${ox}" y="${oy}" width="${pw}" height="${ph}" rx="8" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.2"/>
      <text x="${ox + pw / 2}" y="${oy + 17}" text-anchor="middle" font-size="10.8" font-weight="700" fill="#0f172a">${esc(spec.title)}</text>

      ${yTicks
        .map((t) => {
          const yy = sy(t);
          return `<line x1="${pl}" y1="${yy.toFixed(1)}" x2="${pl + iw}" y2="${yy.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.9"/>
                  <text x="${pl - 6}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="9" fill="#475569">%${t}</text>`;
        })
        .join('')}
      ${xTicks
        .map((t) => {
          const xx = sx(t);
          return `<line x1="${xx.toFixed(1)}" y1="${pt}" x2="${xx.toFixed(1)}" y2="${pt + ih}" stroke="#f1f5f9" stroke-width="0.9"/>
                  <text x="${xx.toFixed(1)}" y="${pt + ih + 14}" text-anchor="middle" font-size="9" fill="#475569">%${t.toFixed(1)}</text>`;
        })
        .join('')}
      <rect x="${pl}" y="${pt}" width="${iw}" height="${ih}" fill="none" stroke="#94a3b8" stroke-width="1"/>

      <polyline points="${fixedLine}" fill="none" stroke="#2563eb" stroke-width="2"/>
      <polyline points="${relLine}" fill="none" stroke="#7c3aed" stroke-width="1.8" stroke-dasharray="5,3"/>

      ${fixedPts
        .map((p) => {
          const x = sx(p.meanOverRedactedMargin6Pct);
          const y = sy(p.docBox95RatePct);
          const short = p.policyId.replace('fix_', '');
          const offsets = {
            '0px': [8, 12, 'start'],
            '1px': [10, 12, 'start'],
            '3px': [-6, -9, 'end'],
            '5px': [8, -9, 'start'],
            '8px': [0, -9, 'middle'],
            '12px': [-6, -9, 'end'],
          };
          const [offX, offY, anchor] = offsets[short] || [6, -8, 'start'];
          const leakTxt = p.extOcrTotalLeaks !== null && ['0px', '3px', '8px', '12px'].includes(short) ? ` (${p.extOcrTotalLeaks} sız.)` : '';
          return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#2563eb" stroke="#ffffff" stroke-width="1"/>
                  <text x="${(x + offX).toFixed(1)}" y="${(y + offY).toFixed(1)}" text-anchor="${anchor}" font-size="8.5" font-weight="600" fill="#1e40af">${short}${leakTxt}</text>`;
        })
        .join('')}
      ${relPts
        .map((p) => {
          const x = sx(p.meanOverRedactedMargin6Pct);
          const y = sy(p.docBox95RatePct);
          return `<rect x="${(x - 3.2).toFixed(1)}" y="${(y - 3.2).toFixed(1)}" width="6.4" height="6.4" fill="#7c3aed" stroke="#ffffff" stroke-width="1"/>`;
        })
        .join('')}

      <!-- v2.2 Default Pareto Knee Highlight -->
      <circle cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" r="7.5" fill="none" stroke="#dc2626" stroke-width="2"/>
      <circle cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" r="3.5" fill="#dc2626"/>
      <line x1="${(dx + 6).toFixed(1)}" y1="${(dy + 6).toFixed(1)}" x2="${(dx + 42).toFixed(1)}" y2="${(dy + 34).toFixed(1)}" stroke="#dc2626" stroke-width="1.2"/>
      <rect x="${(dx + 42).toFixed(1)}" y="${(dy + 22).toFixed(1)}" width="154" height="34" rx="5" fill="#fef2f2" stroke="#dc2626" stroke-width="1"/>
      <text x="${(dx + 119).toFixed(1)}" y="${(dy + 36).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#991b1b">v2.2 Varsayılan Pay</text>
      <text x="${(dx + 119).toFixed(1)}" y="${(dy + 49).toFixed(1)}" text-anchor="middle" font-size="8.5" fill="#7f1d1d">Belge ≥%95: %${defPt.docBox95RatePct} · Alan: %${defPt.meanOverRedactedMargin6Pct.toFixed(3)}</text>

      <text x="${pl + iw / 2}" y="${pt + ih + 30}" text-anchor="middle" font-size="9.3" fill="#334155">Gereksiz Karartılan Sayfa Alanı (margin = 6 px, %)</text>
      <text x="${ox + 16}" y="${pt + ih / 2}" text-anchor="middle" font-size="9.3" fill="#334155" transform="rotate(-90 ${ox + 16} ${pt + ih / 2})">Belge Tam Görsel Başarısı (≥%95)</text>
    `;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:${FONT};background:#ffffff;">
  <text x="${W / 2}" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a">Şekil 3. Güvenlik Payı (Padding) Gizlilik–Kullanılabilirlik Ödünleşimi (v2.2 c203c24)</text>
  <text x="${W / 2}" y="41" text-anchor="middle" font-size="9.8" fill="#475569">Sabit 3 px ve v2.2 varsayılanı benzer düşük maliyetli diz bölgesindedir; 8–12 px'de gereksiz alan hızla artarken yeniden okunabilen OCR sinyalleri plato yapar</text>
  ${panels.join('\n')}
  <g transform="translate(210, 366)">
    <circle cx="8" cy="5" r="4" fill="#2563eb"/>
    <text x="18" y="9" font-size="10" fill="#0f172a">Sabit Piksel (0, 1, 3, 5, 8, 12 px)</text>
    <rect x="215" y="1.5" width="7" height="7" fill="#7c3aed"/>
    <text x="228" y="9" font-size="10" fill="#0f172a">Yüksekliğe Oransal (%5–%30 H)</text>
    <circle cx="420" cy="5" r="5" fill="#dc2626"/>
    <text x="430" y="9" font-size="10" fill="#0f172a">v2.2 Varsayılan Adaptif Pay</text>
  </g>
</svg>`;
}

// =========================================================================
// FIGURE 4: Visual Coverage Threshold Sensitivity (Box vs Ink-Weighted)
// =========================================================================
function buildFigure4(wp5Data) {
  const W = 980;
  const H = 390;
  const taus = wp5Data.thresholdsPct; // [80, 90, 95, 98, 99, 100]
  const panelsSpec = [
    { key: 'regression120', title: '(a) WasmDoc-Synth-KVKK-Regresyon (96 Pozitif Belge)' },
    { key: 'synth160', title: '(b) WasmDoc-Synth-KVKK-160 (160 Pozitif Belge)' },
  ];
  const verColors = {
    v2: { stroke: '#64748b', label: 'v2 (56dfac3)' },
    v2_1: { stroke: '#2563eb', label: 'v2.1 (9d7e2bd)' },
    v2_2: { stroke: '#059669', label: 'v2.2 (c203c24)' },
  };

  const panels = panelsSpec.map((spec, idx) => {
    const tObj = wp5Data.thresholdSensitivity[spec.key].versions;
    const ox = 28 + idx * 474;
    const oy = 52;
    const pw = 450;
    const ph = 296;
    const pl = ox + 56;
    const pt = oy + 26;
    const iw = pw - 82;
    const ih = ph - 72;

    const sx = (i) => pl + (i / (taus.length - 1)) * iw;
    const sy = (val) => pt + ih - (val / 85) * ih;

    const yTicks = [0, 20, 40, 60, 80];

    const seriesSvg = Object.entries(verColors)
      .map(([vk, vc]) => {
        const byT = tObj[vk].byThreshold;
        const boxPts = taus.map((t, i) => `${sx(i).toFixed(1)},${sy(byT[t].docBoxPassRatePct).toFixed(1)}`).join(' ');
        const inkPts = taus.map((t, i) => `${sx(i).toFixed(1)},${sy(byT[t].docInkAdaptPassRatePct).toFixed(1)}`).join(' ');
        return `
          <polyline points="${boxPts}" fill="none" stroke="${vc.stroke}" stroke-width="1.8" stroke-dasharray="5,3" opacity="0.85"/>
          <polyline points="${inkPts}" fill="none" stroke="${vc.stroke}" stroke-width="2.4"/>
          ${taus
            .map((t, i) => {
              const x = sx(i);
              const yBox = sy(byT[t].docBoxPassRatePct);
              const yInk = sy(byT[t].docInkAdaptPassRatePct);
              return `<circle cx="${x.toFixed(1)}" cy="${yInk.toFixed(1)}" r="3.4" fill="${vc.stroke}"/>
                      <circle cx="${x.toFixed(1)}" cy="${yBox.toFixed(1)}" r="2.6" fill="#ffffff" stroke="${vc.stroke}" stroke-width="1.4"/>`;
            })
            .join('')}
        `;
      })
      .join('');

    // Highlight gap at tau = 100% for v2.2
    const v22_100 = tObj.v2_2.byThreshold[100];
    const x100 = sx(taus.length - 1);
    const yBox100 = sy(v22_100.docBoxPassRatePct);
    const yInk100 = sy(v22_100.docInkAdaptPassRatePct);

    return `
      <rect x="${ox}" y="${oy}" width="${pw}" height="${ph}" rx="8" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.2"/>
      <text x="${ox + pw / 2}" y="${oy + 17}" text-anchor="middle" font-size="10.8" font-weight="700" fill="#0f172a">${esc(spec.title)}</text>

      ${yTicks
        .map((t) => {
          const yy = sy(t);
          return `<line x1="${pl}" y1="${yy.toFixed(1)}" x2="${pl + iw}" y2="${yy.toFixed(1)}" stroke="#e2e8f0" stroke-width="0.9"/>
                  <text x="${pl - 6}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="9" fill="#475569">%${t}</text>`;
        })
        .join('')}
      ${taus
        .map((t, i) => {
          const xx = sx(i);
          const highlight = t === 95 ? '#fef3c7' : 'none';
          return `${t === 95 ? `<rect x="${(xx - 14).toFixed(1)}" y="${pt}" width="28" height="${ih}" fill="${highlight}" opacity="0.6"/>` : ''}
                  <line x1="${xx.toFixed(1)}" y1="${pt}" x2="${xx.toFixed(1)}" y2="${pt + ih}" stroke="#f1f5f9" stroke-width="0.9"/>
                  <text x="${xx.toFixed(1)}" y="${pt + ih + 14}" text-anchor="middle" font-size="9.2" font-weight="${t === 95 ? '700' : '400'}" fill="${t === 95 ? '#92400e' : '#475569'}">≥%${t}</text>`;
        })
        .join('')}
      <rect x="${pl}" y="${pt}" width="${iw}" height="${ih}" fill="none" stroke="#94a3b8" stroke-width="1"/>

      ${seriesSvg}

      <!-- Callout for 100% Ink vs Box gap -->
      <line x1="${(x100 - 4).toFixed(1)}" y1="${yInk100.toFixed(1)}" x2="${(x100 - 4).toFixed(1)}" y2="${yBox100.toFixed(1)}" stroke="#dc2626" stroke-width="2"/>
      <rect x="${(x100 - 148).toFixed(1)}" y="${(yBox100 + 8).toFixed(1)}" width="144" height="32" rx="4" fill="#fff1f2" stroke="#dc2626" stroke-width="0.9"/>
      <text x="${(x100 - 76).toFixed(1)}" y="${(yBox100 + 21).toFixed(1)}" text-anchor="middle" font-size="8.6" font-weight="700" fill="#9f1239">=%100 Boş Kenar Etkisi</text>
      <text x="${(x100 - 76).toFixed(1)}" y="${(yBox100 + 34).toFixed(1)}" text-anchor="middle" font-size="8.4" fill="#881337">Kutu %${v22_100.docBoxPassRatePct} vs Mür. %${v22_100.docInkAdaptPassRatePct}</text>

      <text x="${pl + iw / 2}" y="${pt + ih + 30}" text-anchor="middle" font-size="9.3" fill="#334155">Görsel Kapsam Başarı Eşiği (τ)</text>
      <text x="${ox + 16}" y="${pt + ih / 2}" text-anchor="middle" font-size="9.3" fill="#334155" transform="rotate(-90 ${ox + 16} ${pt + ih / 2})">Belge Tam Koruma Oranı (%)</text>
    `;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:${FONT};background:#ffffff;">
  <text x="${W / 2}" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a">Şekil 4. Görsel Kapsam Eşiği Duyarlılık Analizi: Kutu Alanı (Kesikli) vs Adaptif Mürekkep Ağırlıklı Kapsam (Düz)</text>
  <text x="${W / 2}" y="41" text-anchor="middle" font-size="10" fill="#475569">≥%80–%99 bandında sonuçlar kararlıdır; =%100 eşiğindeki kutu düşüşü, mürekkep ağırlıklı ölçümde büyük ölçüde ortadan kalkmaktadır</text>
  ${panels.join('\n')}
  <g transform="translate(110, 366)">
    <line x1="0" y1="5" x2="22" y2="5" stroke="#64748b" stroke-width="2.4"/>
    <text x="28" y="9" font-size="10" fill="#0f172a">v2 (56dfac3)</text>
    <line x1="120" y1="5" x2="142" y2="5" stroke="#2563eb" stroke-width="2.4"/>
    <text x="148" y="9" font-size="10" fill="#0f172a">v2.1 (9d7e2bd)</text>
    <line x1="252" y1="5" x2="274" y2="5" stroke="#059669" stroke-width="2.4"/>
    <text x="280" y="9" font-size="10" fill="#0f172a">v2.2 (c203c24)</text>
    <line x1="395" y1="5" x2="420" y2="5" stroke="#0f172a" stroke-width="2.2"/>
    <text x="426" y="9" font-size="10" fill="#0f172a">Düz: Adaptif Mürekkep</text>
    <line x1="572" y1="5" x2="597" y2="5" stroke="#0f172a" stroke-width="1.8" stroke-dasharray="5,3"/>
    <text x="603" y="9" font-size="10" fill="#0f172a">Kesikli: Kutu Alanı</text>
  </g>
</svg>`;
}

// =========================================================================
// FIGURE 5: 12-Variant PII Ablation (Text F1 vs Doc Visual) & Category Recall
// =========================================================================
function buildFigure5(piiAblData, regV22Audit, holdV2Audit, holdV21Audit) {
  const W = 980;
  const H = 430;
  const regVars = piiAblData.datasets.regression120.variants;
  const orderedIds = [
    ['A0_regex_only', 'A0: Yalnız Regex'],
    ['A1_plus_checksum', 'A1: + Checksum'],
    ['A2_plus_context', 'A2: + Türkçe Bağlam'],
    ['A3_plus_ocr_tolerance', 'A3: + OCR Toleransı'],
    ['A4_plus_token_protection', 'A4: + Token Koruması'],
    ['A5_full_v2_2', 'A5: Tam v2.2'],
    ['LOO_no_checksum', 'LOO: − Checksum'],
    ['LOO_no_context', 'LOO: − Bağlam'],
    ['LOO_no_ocr_tolerance', 'LOO: − OCR Toleransı'],
    ['LOO_no_token_protection', 'LOO: − Token Koruması'],
    ['LOO_no_geometric_address', 'LOO: − Geo. Adres'],
    ['LOO_no_person_propagation', 'LOO: − Kişi Yayılımı'],
  ];

  // Panel A: left half (x: 24..530)
  const ax = 152;
  const ay = 74;
  const aw = 344;
  const rowH = 26;

  const panelABars = orderedIds
    .map(([vid, label], i) => {
      const s = regVars[vid];
      const f1 = s.entityLevel.f1Pct;
      const docVis = s.visual.docCompleteVis95RatePct;
      const y = ay + i * rowH;
      const isHighlight = vid === 'LOO_no_person_propagation' || vid === 'A5_full_v2_2';
      return `
        ${isHighlight ? `<rect x="28" y="${y - 2}" width="486" height="${rowH - 2}" rx="3" fill="${vid === 'A5_full_v2_2' ? '#ecfdf5' : '#fef2f2'}"/>` : ''}
        <text x="${ax - 6}" y="${y + 13}" text-anchor="end" font-size="9.2" font-weight="${isHighlight ? '700' : '500'}" fill="#1e293b">${esc(label)}</text>
        <rect x="${ax}" y="${y + 2}" width="${((f1 / 100) * aw).toFixed(1)}" height="9" rx="2" fill="#2563eb"/>
        <text x="${(ax + (f1 / 100) * aw + 4).toFixed(1)}" y="${y + 9.5}" font-size="8.2" fill="#1e40af" font-weight="600">${f1.toFixed(1)}%</text>
        <rect x="${ax}" y="${y + 12}" width="${((docVis / 100) * aw).toFixed(1)}" height="9" rx="2" fill="#059669"/>
        <text x="${(ax + (docVis / 100) * aw + 4).toFixed(1)}" y="${y + 19.5}" font-size="8.2" fill="#065f46" font-weight="600">${docVis.toFixed(1)}%</text>
      `;
    })
    .join('');

  // Panel B: right half — Category-level Visual Coverage progression (v2 -> v2.1 -> v2.2) on Regression-120
  const cats = ['TCKN', 'VKN', 'IBAN', 'CREDIT_CARD', 'PHONE', 'EMAIL', 'BIRTH_DATE', 'PERSON', 'ADDRESS'];
  const bx = 626;
  const by = 78;
  const bw = 310;
  const catRowH = 34;

  const panelBBars = cats
    .map((cat, i) => {
      const c2 = holdV2Audit.suites.synth.byCategory[cat]?.meanVisualCoveragePct ?? 0;
      const c21 = holdV21Audit.suites.synth.byCategory[cat]?.meanVisualCoveragePct ?? 0;
      const c22 = regV22Audit.suites.synth.byCategory[cat]?.meanVisualCoveragePct ?? 0;
      const y = by + i * catRowH;
      return `
        <text x="${bx - 8}" y="${y + 16}" text-anchor="end" font-size="9.3" font-weight="600" fill="#1e293b">${cat}</text>
        <rect x="${bx}" y="${y + 1}" width="${((c2 / 100) * bw).toFixed(1)}" height="7" rx="1.5" fill="#94a3b8"/>
        <rect x="${bx}" y="${y + 9}" width="${((c21 / 100) * bw).toFixed(1)}" height="7" rx="1.5" fill="#3b82f6"/>
        <rect x="${bx}" y="${y + 17}" width="${((c22 / 100) * bw).toFixed(1)}" height="7" rx="1.5" fill="#059669"/>
        <text x="${(bx + (c22 / 100) * bw + 4).toFixed(1)}" y="${y + 23.5}" font-size="8.4" font-weight="700" fill="#065f46">${c22.toFixed(1)}%</text>
      `;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:${FONT};background:#ffffff;">
  <text x="${W / 2}" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a">Şekil 2. 12 Varyantlı PII Bileşen Ablasyonu ve Kategori Bazlı Görsel Karartma İlerlemesi (Regresyon-120)</text>
  <text x="${W / 2}" y="41" text-anchor="middle" font-size="9.8" fill="#475569">Kişi Yayılımı çıkarıldığında metin F1 sabit (%${regVars.A5_full_v2_2.entityLevel.f1Pct}) kalırken Belge Görsel ≥%95 oranı ${(regVars.LOO_no_person_propagation.visual.docCompleteVis95RatePct - regVars.A5_full_v2_2.visual.docCompleteVis95RatePct).toFixed(2)} puan düşmektedir (McNemar 17/0, p=1,53e-5)</text>

  <!-- Panel A Frame -->
  <rect x="20" y="52" width="504" height="346" rx="8" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.2"/>
  <text x="272" y="68" text-anchor="middle" font-size="10.8" font-weight="700" fill="#0f172a">(a) 12 Varyantlı PII Ablasyonu: Esnek F1 vs Belge Görsel ≥%95</text>
  ${panelABars}

  <!-- Panel B Frame -->
  <rect x="538" y="52" width="424" height="346" rx="8" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.2"/>
  <text x="750" y="68" text-anchor="middle" font-size="10.8" font-weight="700" fill="#0f172a">(b) Kategori Bazlı Ortalama Görsel Kapsam (v2 → v2.1 → v2.2)</text>
  ${panelBBars}

  <!-- Legends -->
  <g transform="translate(88, 408)">
    <rect x="0" y="0" width="12" height="9" rx="2" fill="#2563eb"/>
    <text x="17" y="8.5" font-size="9.6" fill="#0f172a">Esnek Varlık F1 (%)</text>
    <rect x="148" y="0" width="12" height="9" rx="2" fill="#059669"/>
    <text x="165" y="8.5" font-size="9.6" fill="#0f172a">Belge Tam Görsel ≥%95 (%)</text>

    <rect x="462" y="0" width="12" height="8" rx="1.5" fill="#94a3b8"/>
    <text x="479" y="8" font-size="9.6" fill="#0f172a">v2 (56dfac3)</text>
    <rect x="568" y="0" width="12" height="8" rx="1.5" fill="#3b82f6"/>
    <text x="585" y="8" font-size="9.6" fill="#0f172a">v2.1 (9d7e2bd)</text>
    <rect x="684" y="0" width="12" height="8" rx="1.5" fill="#059669"/>
    <text x="701" y="8" font-size="9.6" fill="#0f172a">v2.2 (c203c24)</text>
  </g>
</svg>`;
}

function main() {
  ensureDir(OUT_FIG_DIR);
  const crossData = readJson('network_crossover/crossover_results.json');
  const wp5Data = readJson('privacy_utility_sensitivity/privacy_utility_sensitivity_results.json');
  const piiAblData = readJson('pii_ablation/pii_ablation_results.json');
  const regV22Audit = readJson('redaction_audit/regression_v2_2/independent_redaction_audit.json');
  const holdV2Audit = readJson('redaction_audit/holdout_v2/independent_redaction_audit.json');
  const holdV21Audit = readJson('redaction_audit/holdout_v2_1/independent_redaction_audit.json');

  const figures = [
    ['fig1_system_architecture.svg', buildFigure1()],
    ['fig2_pii_ablation_and_categories.svg', buildFigure5(piiAblData, regV22Audit, holdV2Audit, holdV21Audit)],
    ['fig3_privacy_utility_pareto.svg', buildFigure3(wp5Data)],
    ['fig4_threshold_sensitivity.svg', buildFigure4(wp5Data)],
    ['fig5_bandwidth_crossover.svg', buildFigure2(crossData)],
  ];
  for (const stale of ['fig2_bandwidth_crossover.svg', 'fig5_pii_ablation_and_categories.svg']) {
    fs.rmSync(path.join(OUT_FIG_DIR, stale), { force: true });
  }

  for (const [name, svg] of figures) {
    fs.writeFileSync(path.join(OUT_FIG_DIR, name), svg, 'utf8');
    console.log(`  Generated ${name} (${svg.length} B)`);
  }
  console.log(`5 publication-grade vector figures written -> ${OUT_FIG_DIR}`);
}

main();
