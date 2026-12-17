import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../step1/common.mjs';
import { htmlToPdfWithChrome } from '../common/chrome_cdp.mjs';

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));

// Mevcut temel kıyaslama JSON dosyaları
const v2 = readJson('benchmarks/results/v2_ablation/v1_vs_v2_ablation.json');
const vanilla = readJson('benchmarks/results/v2_ablation/vanilla_opencv_baseline.json');
const step2 = readJson('benchmarks/results/step2_real/step2_real_results.json');
const step3v2 = readJson('benchmarks/results/v2_ablation/step3_real_v2/step3_real_forensic_results.json');
const step5 = readJson('benchmarks/results/step5_real/step5_real_statistical_rigor.json');
const step5z = readJson('benchmarks/results/step5_real/step5_real_zero_egress_audit.json');

// Ek karşılaştırmalı analiz JSON dosyaları (7 çalışma paketi / 9 JSON)
const abl = readJson('benchmarks/results/paper_upgrades/ablation/ablation_results.json');
const nh = readJson('benchmarks/results/paper_upgrades/native_hybrid/native_hybrid_results.json');
const pr = readJson('benchmarks/results/paper_upgrades/presidio_error/presidio_tr_comparison.json');
const err = readJson('benchmarks/results/paper_upgrades/presidio_error/error_analysis.json');
const cm = readJson('benchmarks/results/paper_upgrades/presidio_error/competitor_matrix.json');
const rs = readJson('benchmarks/results/paper_upgrades/ram_stress/ram_stress_results.json');
const sk = readJson('benchmarks/results/paper_upgrades/synth_kvkk/synth_kvkk_results.json');
const lit = readJson('benchmarks/results/paper_upgrades/literature_baselines/table1_literature_baselines.json');
const cd = readJson('benchmarks/results/paper_upgrades/cross_device/cross_device_summary.json');

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const f = (n, d = 2) => (n === null || n === undefined ? '—' : Number(n).toFixed(d));
const f1 = (n) => f(n, 1);
const f2 = (n) => f(n, 2);
const f4 = (n) => f(n, 4);
const sign = (n, d = 4) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(d)}`;

const fmtBytes = (b) => {
  if (b >= 1_000_000) return `${(b / 1_000_000).toFixed(2)} MB`;
  return `${Math.round(b / 1000)} KB`;
};

const byId = (arr, id) => arr.find((x) => x.id === id);

// Tablo 1 dinamik farklar
const dsMeanDiff = sign(v2.geometryV2.docscanner48.mean - vanilla.vanillaSummary.docscanner48.mean, 4);
const dsMedDiff = sign(v2.geometryV2.docscanner48.median - vanilla.vanillaSummary.docscanner48.median, 4);
const dsP80Diff = sign(v2.geometryV2.docscanner48.pass80Pct - vanilla.vanillaSummary.docscanner48.pass80Pct, 1);
const dsP85Diff = sign(v2.geometryV2.docscanner48.pass85Pct - vanilla.vanillaSummary.docscanner48.pass85Pct, 1);
const dsNceDiff = sign(v2.geometryV2.docscanner48.nceMedianPct - vanilla.vanillaSummary.docscanner48.nceMedianPct, 2);
const mvMeanDiff = sign(v2.geometryV2.midv500_60.overall.mean - vanilla.vanillaSummary.midv500_60.overall.mean, 4);
const mvP80Diff = sign(v2.geometryV2.midv500_60.overall.pass80Pct - vanilla.vanillaSummary.midv500_60.overall.pass80Pct, 1);
const mvP85Diff = sign(v2.geometryV2.midv500_60.overall.pass85Pct - vanilla.vanillaSummary.midv500_60.overall.pass85Pct, 1);
const mvFifMeanDiff = sign(v2.geometryV2.midv500_60.fullInFrame.mean - vanilla.vanillaSummary.midv500_60.fullInFrame.mean, 4);
const mvFifP80Diff = sign(v2.geometryV2.midv500_60.fullInFrame.pass80Pct - vanilla.vanillaSummary.midv500_60.fullInFrame.pass80Pct, 1);
const fnIoUDiff = sign(v2.geometryV2.funsd50.meanIoU - vanilla.vanillaSummary.funsd50.meanIoU, 4);
const fnOverDiff = v2.geometryV2.funsd50.overCroppedUnder85 - vanilla.vanillaSummary.funsd50.overCroppedUnder85;

// Tablo 1B dinamik literatür referans satırları (MIDV-500)
const litMidvRowsHtml = lit.midv500Comparison
  .map((row) => {
    const isWasm = Boolean(row.highlight);
    const trCls = isWasm ? ' class="total-row"' : '';
    const scoreCls = isWasm ? ' class="num best"' : ' class="num"';
    return `
      <tr${trCls}>
        <td>${isWasm ? `<strong>${esc(row.method)}</strong>` : esc(row.method)}</td>
        <td>${esc(row.methodClass)}</td>
        <td>${esc(row.aspectOrContentPrior)}</td>
        <td>${esc(row.midvProtocol)}</td>
        <td${scoreCls}>${esc(row.fullSetScore)}</td>
        <td${scoreCls}>${esc(row.inFrameScore)}</td>
        <td>${esc(row.extraMetric)}</td>
      </tr>`;
  })
  .join('');

// Tablo 13 dinamik çoklu cihaz / tarayıcı satırları
const cdRowsHtml = cd.environments
  .map((r) => {
    const isBestW1 = r.tag === cd.highlights.fastestW1;
    const isBestW2 = r.tag === cd.highlights.fastestW2;
    const isBestW3 = r.tag === cd.highlights.fastestW3;
    return `
      <tr>
        <td>${esc(r.device)}</td>
        <td>${esc(r.os)} (${esc(r.arch)})</td>
        <td>${esc(r.browser)} (${esc(r.engine)})</td>
        <td class="center">${r.crossOriginIsolated ? 'Evet' : 'Hayır'} / ${r.sharedArrayBuffer ? 'Evet' : 'Hayır'}</td>
        <td class="center">${r.wasmSimd ? 'Evet' : 'Hayır'} / ${r.wasmRelaxedSimd ? 'Evet' : 'Hayır'}</td>
        <td class="num ${isBestW1 ? 'best' : ''}">${f1(r.w1TotalMedianMs)} ms</td>
        <td class="center best">${r.w1PiiFindings}/9</td>
        <td class="num ${isBestW2 ? 'best' : ''}">${f1(r.w2TotalMedianMs)} ms</td>
        <td class="num ${isBestW3 ? 'best' : ''}">${f1(r.w3TotalMedianMs)} ms</td>
      </tr>`;
  })
  .join('');

// Tablo 2 dinamik veriler
const ocrNoFilter = byId(abl.ocrFilterAblation, 'no_filter');
const prDefAll = pr.comparisonTable[0];
const prDefMap = pr.comparisonTable[1];
const prTrRegex = pr.comparisonTable[3];
const prTrCheck = pr.comparisonTable[4];
const prWasm = pr.comparisonTable[5];

// Tablo 4 (Native Hibrit + Saf Raster+OCR + WasmDoc + HTTP Native Hibrit)
const wlLabels = {
  P01_normal: 'iPhone 13 — P01 normal (12 MP)',
  P02_egik: 'iPhone 13 — P02 eğik (12 MP)',
  P04_golge: 'iPhone 13 — P04 gölge (12 MP)',
  docscan_17_printed_a4_S1: 'DocScanner — A4 S1',
  doclaynet_01_financial_reports_off0: 'DocLayNet — Dijital PDF (1s)',
  doclaynet_02_financial_reports_off150: 'DocLayNet — Taranmış PDF (1s)',
  'rg_05_20260108-7': 'Resmî Gazete — Hibrit (3s)',
  'rg_18_20260122-9': 'Resmî Gazete — Yoğun (2s)',
};

const nhRowsHtml = nh.workloads
  .map((w) => {
    const wasm = w.wasmdocBrowserWasm.totalMs.median;
    const natR = w.nativeRasterOcr.totalMs.median;
    const natH = w.nativeHybrid.totalMs.median;
    const pureOv = w.decomposition.pureWasmOverheadTotalMedian;
    const routG = w.decomposition.architecturalRoutingGainTotalMedian;
    const fib = w.httpNativeHybridThrottled?.fiber_wifi;
    const f4g = w.httpNativeHybridThrottled?.fast_4g;
    const s4g = w.httpNativeHybridThrottled?.slow_4g;
    const winFib = fib && wasm < fib.totalMs;
    const winF4g = f4g && wasm < f4g.totalMs;
    return `
      <tr>
        <td>${wlLabels[w.workloadId] || esc(w.workloadId)}</td>
        <td class="num">${fmtBytes(w.inputBytes)}</td>
        <td class="num">${f1(natR)}</td>
        <td class="num">${f1(natH)}</td>
        <td class="num ${winFib ? 'best' : ''}">${f1(wasm)}</td>
        <td class="num"><strong>${f2(pureOv)}×</strong></td>
        <td class="num ${routG > 1.05 ? 'best' : ''}">${f2(routG)}×</td>
        <td class="num">${fib ? `${f1(fib.totalMs)}` : '—'}</td>
        <td class="num">${f4g ? `${f1(f4g.totalMs)}` : '—'}</td>
        <td class="num">${s4g ? `${f1(s4g.totalMs)}` : '—'}</td>
        <td class="center">${winFib ? 'Fiber+' : winF4g ? 'Fast 4G+' : 'Slow 4G'}</td>
      </tr>`;
  })
  .join('');

const nhGrpAll = nh.summary.groups.all8Workloads;
const nhGrpImg = nh.summary.groups.all4Images;
const nhGrpDigPdf = nh.summary.groups.pdfsWithDigitalPages3;
const nhGrpAllPdf = nh.summary.groups.all4Pdfs;

// Tablo 7A (Köşe Ablasyonu — 10 varyant)
const cornerShortLabel = {
  vanilla_opencv: 'Vanilla OpenCV (Taban)',
  v1_base: 'WasmDoc v1 Taban',
  v1_plus_flat_v2: 'v1 + v2 Düz Tarama Koruması',
  v1_plus_flat_v2_chroma: 'v1 + v2 Düz Tarama + Kromatiklik',
  v2_no_area_center_prior: 'v2 − Alan/Merkez Önseli',
  v2_no_chromaticity: 'v2 − Gölge-Değişmez Kromatiklik',
  v2_no_convex_hull: 'v2 − ConvexHull Köşe Tamamlama',
  v2_no_flat_scan_guard: 'v2 − Düz Tarama Koruması (Kapalı)',
  v2_flat_scan_v1_only: 'v2 (Yalnızca v1 Düz Tarama)',
  full_v2: 'Tam WasmDoc v2',
};

const cornerAblRowsHtml = abl.cornerAblation
  .map((row) => {
    const isFull = row.id === 'full_v2';
    const cls = isFull ? ' class="total-row"' : '';
    return `
      <tr${cls}>
        <td>${cornerShortLabel[row.id] || esc(row.label)}</td>
        <td class="num">${f4(row.docscanner48.mean)}</td>
        <td class="num">${f4(row.docscanner48.median)}</td>
        <td class="num">%${f1(row.docscanner48.pass80Pct)}</td>
        <td class="num">${f4(row.midv500_60.overall.mean)}</td>
        <td class="num">${f4(row.midv500_60.overall.median)}</td>
        <td class="num">%${f1(row.midv500_60.overall.pass80Pct)}</td>
        <td class="num">${row.funsd50.flatDocumentDetected}/${row.funsd50.total}</td>
        <td class="num ${row.funsd50.overCroppedUnder85 > 10 ? 'warn' : ''}">${row.funsd50.overCroppedUnder85}/${row.funsd50.total}</td>
        <td class="num">${f4(row.funsd50.meanIoU)}</td>
      </tr>`;
  })
  .join('');

// Tablo 7B (OCR Filtresi Ablasyonu — 7 varyant)
const ocrShortLabel = {
  no_filter: 'OCR Filtresi Yok (Ham Tesseract)',
  v2_no_symbol_filter: 'v2 − Saf Sembol/Çizgi (Kural 1)',
  v2_no_line_bbox_filter: 'v2 − İnce Çizgi BBox (Kural 2)',
  v2_no_short_speckle_filter: 'v2 − Kısa Yazıcı Beneği (Kural 3)',
  v2_no_low_conf_filter: 'v2 − Düşük Güven Halüsinasyon (Kural 4)',
  v2_no_noise_line_filter: 'v2 − Gürültü Satırı (Kural 5)',
  full_v2: 'Tam WasmDoc v2 OCR Filtresi',
};

const ocrAblRowsHtml = abl.ocrFilterAblation
  .map((row) => {
    const isFull = row.id === 'full_v2';
    const cls = isFull ? ' class="total-row"' : '';
    return `
      <tr${cls}>
        <td>${ocrShortLabel[row.id] || esc(row.label)}</td>
        <td class="num">%${f2(row.funsd50.cerMeanPct)} / %${f2(row.funsd50.cerMedianPct)}</td>
        <td class="num">%${f2(row.funsd50.werMeanPct)} / %${f2(row.funsd50.werMedianPct)}</td>
        <td class="num">%${f2(row.sroie30.cerMeanPct)} / %${f2(row.sroie30.cerMedianPct)}</td>
        <td class="num">%${f2(row.sroie30.werMeanPct)} / %${f2(row.sroie30.werMedianPct)}</td>
        <td class="num">%${f2(row.iphone13_22.cerMeanPct)} / %${f2(row.iphone13_22.cerMedianPct)}</td>
        <td class="num">%${f2(row.iphone13_22.werMeanPct)} / %${f2(row.iphone13_22.werMedianPct)}</td>
        <td class="num">%${f2(row.iphone13_22.piiEntityLevel.f1Pct)}</td>
      </tr>`;
  })
  .join('');

// Tablo 8 (Adil Presidio Karşılaştırması — 6 yapılandırma)
const prShortNames = {
  'Presidio Default (Out-of-the-Box, All Built-in)': 'Presidio Varsayılan (Tüm Dahili Tanıyıcılar)',
  'Presidio Default (KVKK-Mapped Entities Only)': 'Presidio Varsayılan (KVKK Eşlenebilir)',
  'Presidio + TR Regex + spaCy NER (No Checksum)': 'Presidio + TR Regex + spaCy NER (Checksum Yok)',
  'Presidio + TR Regex Only (No spaCy PERSON, No Checksum)': 'Presidio + TR Regex (spaCy Kapalı, Checksum Yok)',
  'Presidio + TR Regex + Checksum (No OCR Tolerance)': 'Presidio + TR Regex + Checksum (OCR Toleransı Yok)',
  'WasmDoc v2 (Browser Wasm, Full Checksum + OCR Tolerance)': 'WasmDoc v2 (Tarayıcı Wasm, Checksum + OCR Toleransı)',
};

const presidioRowsHtml = pr.comparisonTable
  .map((row) => {
    const isW = row.zeroUpload;
    const cls = isW ? ' class="total-row"' : '';
    const lat = isW ? f4(row.meanLatencyMs) : f2(row.meanLatencyMs);
    return `
      <tr${cls}>
        <td>${prShortNames[row.system] || esc(row.system)}</td>
        <td class="center">${isW ? '<span class="badge-pass">0 B</span>' : 'Sunucu'}</td>
        <td class="num">${row.tp}</td>
        <td class="num">${row.fp}</td>
        <td class="num">${row.fn}</td>
        <td class="num">%${f2(row.precisionPct)}</td>
        <td class="num">%${f2(row.recallPct)}</td>
        <td class="num ${isW ? 'best' : ''}">%${f2(row.f1Pct)}</td>
        <td class="num">%${f2(row.overRedactionPct)}</td>
        <td class="num">${row.hardNegFp} / ${row.negCtrlFp}</td>
        <td class="num ${isW ? 'best' : ''}">${lat} ms</td>
      </tr>`;
  })
  .join('');

// Tablo 9A (Kaçırılan 10 PII)
const missedPiiRowsHtml = err.missedPiiEntities
  .map((m, i) => `
      <tr>
        <td class="center">${i + 1}</td>
        <td><code>${esc(m.documentId)}</code></td>
        <td class="center"><code>${esc(m.piiCategory)}</code></td>
        <td><code>${esc(m.maskedPreview)}</code></td>
        <td>${esc(m.rootCauseCategoryTr)}</td>
      </tr>`)
  .join('');

// Tablo 9B (Aşırı Kırpılan 2 FUNSD Belgesi)
const funsdOverRowsHtml = err.funsdOverCroppedDocs
  .map((d) => {
    const diag = d.flatScanDiagnostics;
    const outer = diag.outerDarkFractions;
    return `
      <tr>
        <td><code>${esc(d.filename)}</code> (${esc(d.imageDimensions)})</td>
        <td class="center"><code>${esc(d.detectedMethod)}</code></td>
        <td class="num">${f2(d.predictedIoU)}</td>
        <td class="num">${f2(diag.topWhiteRatio)} / ${f2(diag.bottomWhiteRatio)} / ${f2(diag.leftWhiteRatio)} / ${f2(diag.rightWhiteRatio)}</td>
        <td class="num">%${f1(outer.top5Pct * 100)} / %${f1(outer.bottom5Pct * 100)}</td>
        <td>Kalın siyah fotokopi kenar bandı Koşul-2 eşiğini düşürdü; iç tablo halüsinasyonu <strong>yok</strong> (0/2).</td>
      </tr>`;
  })
  .join('');

// Tablo 10 (Rakip Matrisi — 8 araç)
const compCompactMap = {
  wasmdoc_v2: {
    model: 'Tarayıcı Wasm/JS',
    zero: 'Evet (0 B)',
    pwa: 'Evet',
    forensic: 'Evet (Rewrite+Flatten, %%EOF/XMP + EXIF)',
    ocr: 'Evet (Tesseract.wasm TR + OpenCV)',
    pii: 'Evet (Otomatik KVKK checksum + kalıcı)',
    lic: 'Açık kaynak ($0)',
  },
  stirling_pdf: {
    model: 'Öz-barındırılan (Docker/Java)',
    zero: 'Kısmi (Yerel HTTP)',
    pwa: 'Hayır',
    forensic: 'Evet (Metadata + Sanitize)',
    ocr: 'Hayır (Sunucu OCRmyPDF)',
    pii: 'Kısmi (Manuel / özel regex; KVKK yok)',
    lic: 'Open-Core (Ücretsiz/Kurumsal)',
  },
  pdf24: {
    model: 'Bulut (Web) / Win Masaüstü',
    zero: 'Web: Hayır / Win: Evet',
    pwa: 'Hayır (Sadece Win)',
    forensic: 'Kısmi (Temel metadata silme)',
    ocr: 'Hayır (Web: bulut / Win yerel)',
    pii: 'Kısmi (Manuel raster; KVKK yok)',
    lic: 'Ücretsiz (Reklamlı, kapalı)',
  },
  ilovepdf: {
    model: 'Bulut SaaS (AET)',
    zero: 'Hayır (Bulut, 2s)',
    pwa: 'Hayır',
    forensic: 'Sınırlı',
    ocr: 'Hayır (Bulut; Premium)',
    pii: 'Kısmi (Bulut karartma; KVKK yok)',
    lic: 'Freemium (~$9/ay)',
  },
  smallpdf: {
    model: 'Bulut SaaS (CH)',
    zero: 'Hayır (Bulut)',
    pwa: 'Hayır',
    forensic: 'Hayır / Sınırlı',
    ocr: 'Hayır (Bulut; Pro)',
    pii: 'Kısmi (Bulut manuel; oto PII yok)',
    lic: 'Freemium (~$15/ay)',
  },
  adobe_acrobat_web: {
    model: 'Bulut (Web) + Masaüstü Pro',
    zero: 'Web: Hayır / Pro: Yerel',
    pwa: 'Hayır',
    forensic: 'Evet (Yalnızca Pro Sanitize)',
    ocr: 'Hayır (Web: bulut / Pro yerel)',
    pii: 'Kısmi (Pro: genel desen; KVKK yok)',
    lic: 'Ticari (~$20–23/ay)',
  },
  bentopdf: {
    model: 'Tarayıcı Wasm (PyMuPDF/GS)',
    zero: 'Evet (0 B)',
    pwa: 'Evet',
    forensic: 'Kısmi/Evet (PDF; JPEG/kamera yok)',
    ocr: 'Evet (Tesseract; kırpma yok)',
    pii: 'Hayır (Manuel; oto KVKK yok)',
    lic: 'Açık kaynak (AGPL-3.0)',
  },
  simplepdf: {
    model: 'Tarayıcı JS (Editör)',
    zero: 'Evet (Editör)',
    pwa: 'Hayır',
    forensic: 'Hayır',
    ocr: 'Hayır',
    pii: 'Hayır (Editör kapatma; oto yok)',
    lic: 'Freemium (Tescilli)',
  },
};

const compMatrixRowsHtml = cm.competitors
  .map((c) => {
    const isW = c.id === 'wasmdoc_v2';
    const d = compCompactMap[c.id];
    const cls = isW ? ' class="total-row"' : '';
    return `
      <tr${cls}>
        <td>${esc(c.name)}</td>
        <td>${d.model}</td>
        <td class="center ${isW ? 'best' : ''}">${d.zero}</td>
        <td class="center ${isW ? 'best' : ''}">${d.pwa}</td>
        <td>${d.forensic}</td>
        <td>${d.ocr}</td>
        <td>${d.pii}</td>
        <td>${d.lic}</td>
      </tr>`;
  })
  .join('');

// Tablo 11A & 11B (Chrome CDP Tepe RAM & Stres Testleri)
const bIdle = rs.baselineAndEngines.baselineIdle;
const bLoaded = rs.baselineAndEngines.documentSuiteEnginesLoaded;
const bRel = rs.baselineAndEngines.postWorkerRelease;
const ps = rs.photoStressTest;
const lkSs = ps.leakAnalysis.steadyState2to10;
const lkAll = ps.leakAnalysis.all10;

const ramStdLabels = {
  std_highres_photo_iphone13: '12 MP iPhone 13 Fotoğraf — P01_normal',
  std_digital_multipage_pdf: 'Dijital Çok Sayfalı PDF (3 Sayfa, KVKK PII)',
  std_scanned_pdf: 'Taranmış PDF (2 Sayfa, %100 Wasm OCR)',
  std_resmigazete_hybrid_pdf: 'Resmî Gazete Hibrit PDF (2 Sayfa)',
};

const ramRowsHtml = [
  `<tr>
    <td>Boşta Stüdyo → Motorlar Yüklü → Worker Temizliği</td>
    <td class="num">—</td>
    <td class="num">${f2(bIdle.mem.jsHeapUsedMb)} → ${f2(bLoaded.mem.jsHeapUsedMb)} → ${f2(bRel.afterGc.jsHeapUsedMb)}</td>
    <td class="num">${f2(bIdle.mem.tabRendererRssMb)} → ${f2(bLoaded.mem.tabRendererRssMb)}</td>
    <td class="num best">${f2(bRel.natural.tabRendererRssMb)} (GC: ${f2(bRel.afterGc.tabRendererRssMb)})</td>
    <td class="center">−${f2(bLoaded.mem.tabRendererRssMb - bRel.natural.tabRendererRssMb)} MB anlık</td>
  </tr>`,
  ...rs.standardWorkloads.map(
    (w) => `<tr>
      <td>${ramStdLabels[w.id] || esc(w.label)} (${f2(w.inputMb)} MB)</td>
      <td class="num">${f1(w.totalMs)} ms</td>
      <td class="num">${f2(w.peak.jsHeapUsedMb)} (Tel: ${f2(w.telemetryPeakHeapMb)})</td>
      <td class="num">${f2(w.peak.tabRendererRssMb)}</td>
      <td class="num">${f2(w.postWorkerRelease.natural.tabRendererRssMb)}</td>
      <td class="center">${w.piiFindings} PII / ${w.redactedBoxes} kutu</td>
    </tr>`
  ),
  ...rs.pdfStressTests.map(
    (p) => `<tr class="total-row">
      <td><strong>Stres: ${p.meta.totalPages} Sayfa Hibrit PDF</strong> (${p.meta.digitalPages} Dij + ${p.meta.scannedPages} Tar, ${f2(p.inputMb)} MB)</td>
      <td class="num">${f1(p.totalMs / 1000)} sn</td>
      <td class="num">${f2(p.peak.jsHeapUsedMb)}</td>
      <td class="num">${f2(p.peak.tabRendererRssMb)}</td>
      <td class="num best">${f2(p.postWorkerRelease.natural.tabRendererRssMb)} (GC: ${f2(p.postWorkerRelease.afterGc.tabRendererRssMb)})</td>
      <td class="center"><span class="badge-pass">0 OOM · ${p.redactedBoxes} kutu</span></td>
    </tr>`
  ),
  `<tr class="total-row">
    <td><strong>Stres: ${ps.photoCount} Ardışık 12 MP Fotoğraf</strong> (${f2(ps.totalInputMb)} MB, tek sekme)</td>
    <td class="num">Ort. ${f1(ps.latencyStatsMs.mean)} ms</td>
    <td class="num">${f2(ps.overallPeak.jsHeapUsedMb)} (Eğim: ${f4(lkSs.postResetJsHeap.slope)})</td>
    <td class="num">${f2(ps.overallPeak.tabRendererRssMb)} (Eğim: ${f2(lkSs.postResetTabRss.slope)})</td>
    <td class="num best">${f2(ps.postWorkerRelease.natural.tabRendererRssMb)} (GC: ${f2(ps.postWorkerRelease.afterGc.tabRendererRssMb)})</td>
    <td class="center"><span class="badge-pass">0 Sızıntı · −${f2(ps.workerReleaseDropMb)} MB</span></td>
  </tr>`,
].join('');

// Tablo 12 (Sentetik KVKK 160 — Katman ve Kategori)
const skClean = sk.overall.cleanTextUpperBound;
const skE2e = sk.overall.endToEndWasmDocV2;

const skStratumNames = {
  S1: 'S1 — Temiz dijital tarama',
  S2: 'S2 — Dengesiz ışık + gölge',
  S3: 'S3 — 4°–11° perspektif (OpenCV v2)',
  S4: 'S4 — Bulanıklık + gürültü + JPEG',
};

const skStratumRowsHtml = ['S1', 'S2', 'S3', 'S4']
  .map((k) => {
    const s = sk.byStratum[k].endToEnd;
    return `
      <tr>
        <td>${skStratumNames[k]}</td>
        <td class="num">%${f2(s.entityLevel.precisionPct)}</td>
        <td class="num">%${f2(s.entityLevel.recallPct)}</td>
        <td class="num ${k === 'S3' || k === 'S1' ? 'best' : ''}">%${f2(s.entityLevel.f1Pct)}</td>
        <td class="num">%${f2(s.ocr.cerMeanPct)}</td>
        <td class="num">${s.decoys.falsePositives}/${s.decoys.total}</td>
      </tr>`;
  })
  .join('');

const catOrder = ['TCKN', 'PERSON', 'ADDRESS', 'VKN', 'CREDIT_CARD', 'PHONE', 'BIRTH_DATE', 'IBAN', 'EMAIL'];
const nonEmailCats = catOrder.filter((c) => c !== 'EMAIL');
const neGt = nonEmailCats.reduce((s, c) => s + sk.byCategory[c].endToEndEntityLevel.gt, 0);
const neTp = nonEmailCats.reduce((s, c) => s + sk.byCategory[c].endToEndEntityLevel.tp, 0);
const neFp = nonEmailCats.reduce((s, c) => s + sk.byCategory[c].endToEndEntityLevel.fp, 0);
const neP = (neTp / (neTp + neFp)) * 100;
const neR = (neTp / neGt) * 100;
const neF1 = (2 * neP * neR) / (neP + neR);

const skCatRowsHtml = catOrder
  .map((c) => {
    const item = sk.byCategory[c];
    const e = item.endToEndEntityLevel;
    return `
      <tr>
        <td><code>${c}</code></td>
        <td class="num">${item.gtCount}</td>
        <td class="num">%${f2(e.precisionPct)}</td>
        <td class="num">%${f2(e.recallPct)}</td>
        <td class="num ${c === 'EMAIL' ? 'warn' : ''}">%${f2(e.f1Pct)}</td>
      </tr>`;
  })
  .join('');

const html = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<title>WasmDoc v2 — Karşılaştırmalı Test Sonuçları</title>
<style>
  @page {
    size: A4 portrait;
    margin: 10.5mm 11.5mm 10.5mm 11.5mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif;
    color: #0f172a;
    margin: 0;
    padding: 0;
    font-size: 8.1pt;
    line-height: 1.28;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .header {
    border-bottom: 2px solid #1e3a8a;
    padding-bottom: 5px;
    margin-bottom: 8px;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
  }
  .header h1 {
    margin: 0;
    font-size: 11.5pt;
    font-weight: 700;
    color: #0f172a;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .header .meta {
    font-size: 7.0pt;
    color: #475569;
    text-align: right;
    white-space: nowrap;
  }
  .section {
    margin-bottom: 9px;
    break-inside: avoid;
  }
  .section-title {
    font-size: 8.9pt;
    font-weight: 700;
    color: #1e3a8a;
    margin: 0 0 3.5px 0;
    padding-left: 6px;
    border-left: 3px solid #2563eb;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 7.4pt;
    margin-bottom: 2.5px;
  }
  table.compact {
    font-size: 7.05pt;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 2.8px 4.5px;
    vertical-align: middle;
  }
  table.compact th, table.compact td {
    padding: 2.3px 3.8px;
  }
  th {
    background: #f1f5f9;
    color: #0f172a;
    font-weight: 600;
    text-align: left;
  }
  tr:nth-child(even) td {
    background: #fafcff;
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .center {
    text-align: center;
    white-space: nowrap;
  }
  .best {
    font-weight: 700;
    color: #0f5132;
    background: #ecfdf5 !important;
  }
  .warn {
    font-weight: 600;
    color: #991b1b;
    background: #fef2f2 !important;
  }
  .total-row td {
    font-weight: 700;
    background: #eff6ff !important;
    border-top: 1.5px solid #93c5fd;
  }
  .footnote {
    font-size: 6.85pt;
    color: #475569;
    margin: 2px 0 0 0;
    line-height: 1.3;
  }
  .notice-box {
    background: #fffbeb;
    border: 1px solid #fcd34d;
    border-left: 3px solid #d97706;
    color: #78350f;
    padding: 4px 7px;
    font-size: 7.1pt;
    margin-bottom: 5px;
    border-radius: 2px;
  }
  .two-col {
    display: flex;
    gap: 9px;
    align-items: flex-start;
  }
  .two-col > div {
    flex: 1;
    min-width: 0;
  }
  .page-break {
    page-break-before: always;
    break-before: page;
  }
  .badge-pass {
    display: inline-block;
    padding: 1px 4.5px;
    border-radius: 3px;
    background: #dcfce7;
    color: #166534;
    font-weight: 700;
    font-size: 6.9pt;
  }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 6.8pt;
  }
</style>
</head>
<body>

<!-- ==================== SAYFA 1 ==================== -->
<div class="header">
  <div><h1>WasmDoc v2 — Gerçek Veri Karşılaştırmalı Test Sonuçları</h1></div>
  <div class="meta">
    Apple M2 · 8 GB RAM · macOS (ARM64) · Sayfa 1 / 6<br/>
    Gerçek / Açık Veri Setleri · Literatür Konumlandırması · 0 B Harici Veri Çıkışı
  </div>
</div>

<!-- TABLO 1A -->
<div class="section">
  <div class="section-title">Tablo 1A — Belge Köşesi / Geometri Karşılaştırması (Aynı Örneklemde Doğrudan Ölçüm: Yalın OpenCV vs WasmDoc v2)</div>
  <table class="compact">
    <thead>
      <tr>
        <th>Veri Seti (Örneklem)</th>
        <th>Metrik</th>
        <th class="num">Standart Yalın OpenCV*</th>
        <th class="num">WasmDoc v2</th>
        <th class="num">Fark (WasmDoc − Yalın)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>DocScanner (48 mobil belge)</td>
        <td>Dörtgen tespit oranı / Ort. IoU / Medyan IoU ↑</td>
        <td class="num">13/48 · ${f4(vanilla.vanillaSummary.docscanner48.mean)} · ${f4(vanilla.vanillaSummary.docscanner48.median)}</td>
        <td class="num best">48/48 · ${f4(v2.geometryV2.docscanner48.mean)} · ${f4(v2.geometryV2.docscanner48.median)}</td>
        <td class="num">${dsMeanDiff} Ort. / ${dsMedDiff} Med.</td>
      </tr>
      <tr>
        <td>DocScanner (48 mobil belge)</td>
        <td>Pass@80 ↑ / Pass@85 ↑ / Medyan NCE ↓</td>
        <td class="num">%${f1(vanilla.vanillaSummary.docscanner48.pass80Pct)} · %${f1(vanilla.vanillaSummary.docscanner48.pass85Pct)} · %${f2(vanilla.vanillaSummary.docscanner48.nceMedianPct)}</td>
        <td class="num best">%${f1(v2.geometryV2.docscanner48.pass80Pct)} · %${f1(v2.geometryV2.docscanner48.pass85Pct)} · %${f2(v2.geometryV2.docscanner48.nceMedianPct)}</td>
        <td class="num">${dsP80Diff} / ${dsP85Diff} puan · ${dsNceDiff}</td>
      </tr>
      <tr>
        <td>MIDV-500 (60 kimlik karesi)</td>
        <td>Dörtgen tespiti / Ort. IoU ↑ / Pass@80 ↑ / Pass@85 ↑</td>
        <td class="num">14/60 · ${f4(vanilla.vanillaSummary.midv500_60.overall.mean)} · %${f1(vanilla.vanillaSummary.midv500_60.overall.pass80Pct)} · %${f1(vanilla.vanillaSummary.midv500_60.overall.pass85Pct)}</td>
        <td class="num best">60/60 · ${f4(v2.geometryV2.midv500_60.overall.mean)} · %${f1(v2.geometryV2.midv500_60.overall.pass80Pct)} · %${f1(v2.geometryV2.midv500_60.overall.pass85Pct)}</td>
        <td class="num">${mvMeanDiff} · ${mvP80Diff} / ${mvP85Diff} puan</td>
      </tr>
      <tr>
        <td>MIDV-500 (44 tam kadraj)</td>
        <td>Ort. IoU ↑ / Medyan IoU ↑ / Pass@80 ↑</td>
        <td class="num">${f4(vanilla.vanillaSummary.midv500_60.fullInFrame.mean)} · ${f4(vanilla.vanillaSummary.midv500_60.fullInFrame.median)} · %${f1(vanilla.vanillaSummary.midv500_60.fullInFrame.pass80Pct)}</td>
        <td class="num best">${f4(v2.geometryV2.midv500_60.fullInFrame.mean)} · ${f4(v2.geometryV2.midv500_60.fullInFrame.median)} · %${f1(v2.geometryV2.midv500_60.fullInFrame.pass80Pct)}</td>
        <td class="num">${mvFifMeanDiff} · ${mvFifP80Diff} puan</td>
      </tr>
      <tr>
        <td>FUNSD (50 düz tarama)</td>
        <td>Ort. IoU ↑ / Yanlış iç kırpma (IoU &lt; 0.85) ↓</td>
        <td class="num">${f4(vanilla.vanillaSummary.funsd50.meanIoU)} · ${vanilla.vanillaSummary.funsd50.overCroppedUnder85}/50</td>
        <td class="num best">${f4(v2.geometryV2.funsd50.meanIoU)} · ${v2.geometryV2.funsd50.overCroppedUnder85}/50</td>
        <td class="num">${fnIoUDiff} · ${fnOverDiff} belge</td>
      </tr>
    </tbody>
  </table>
  <p class="footnote">*Standart Yalın OpenCV: GaussianBlur(5×5) → Canny(75,200) → findContours → en büyük 5 konturda approxPolyDP(0.02×çevre); bulunamazsa tam çerçeve.</p>
</div>

<!-- TABLO 1B -->
<div class="section">
  <div class="section-title">Tablo 1B — MIDV-500 Literatür Referans Konumlandırması (Eğitimsiz Klasik, Sıfır-Atış CNN, Hafif Mobil CNN ve Şablon Üst Sınırı)</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:21%">Yöntem / Çalışma</th>
        <th style="width:16%">Sınıf</th>
        <th style="width:13%">Önsel / Eğitim</th>
        <th style="width:15%">MIDV-500 Protokolü*</th>
        <th class="num" style="width:11%">Tam Set</th>
        <th class="num" style="width:12%">Kadraj İçi</th>
        <th style="width:12%">Ek Metrik / Not</th>
      </tr>
    </thead>
    <tbody>
      ${litMidvRowsHtml}
    </tbody>
  </table>
  <p class="footnote">*Protokol farkı: Literatür değerleri (<code>arXiv:2008.02615</code> Tablo II &amp; <code>arXiv:2106.09987</code> Tablo 2) tam MIDV-500 bölmelerinde (15.000 / 11.965 / 9.791) doğrultulmuş şablon <code>IoU_gt</code> veya önplan+arkaplan <code>MeanIoU</code> ile; bu çalışmadaki Yalın OpenCV ve WasmDoc v2 ise 60 karelik doğrulama alt kümesinde (44 tam kadraj) doğrudan görüntü-uzayı maske IoU ile ölçülmüştür. Farklı alt küme ve metrik tanımları nedeniyle bu tablo birebir üstünlük iddiası değil, yöntem sınıfları (eğitimsiz klasik, alan-dışı ön-eğitimli CNN, bilinen en-boy oranlı yerel C++ Hough ve alan-içi eğitimli hafif CNN) arası konumlandırma referansıdır.</p>
</div>

<!-- TABLO 2 -->
<div class="section">
  <div class="section-title">Tablo 2 — OCR, Hibrit PDF Metin Çıkarımı ve Kişisel Veri (PII) Karşılaştırması</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:22%">Görev / Veri Seti</th>
        <th style="width:27%">Karşılaştırılan Yaklaşım / Taban</th>
        <th style="width:25%">Referans / Taban Sonucu</th>
        <th style="width:26%">WasmDoc v2 (Tarayıcı İçi, 0 B)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>OCR — FUNSD</strong> (50 form)</td>
        <td>Jaume vd. (ICDAR 2019) ham Tesseract tabanı</td>
        <td>Kelime F1 = 0.54 (P=%45.4, R=%68.0)</td>
        <td class="best">CER %${f2(v2.ocrV2.funsd50.cerMeanPct)} · WER %${f2(v2.ocrV2.funsd50.werMeanPct)} · BoW-F1 %${f2(v2.ocrV2.funsd50.bowF1MeanPct)}</td>
      </tr>
      <tr>
        <td><strong>OCR — SROIE</strong> (30 fiş)</td>
        <td>Aynı fişlerde ham tarayıcı OCR (filtre kapalı)</td>
        <td>WER %${f2(ocrNoFilter.sroie30.werMeanPct)} · BoW-F1 %${f2(ocrNoFilter.sroie30.bowF1MeanPct)} · Alan R %${f1(ocrNoFilter.sroie30.entityRecallMeanPct)}</td>
        <td>CER %${f2(v2.ocrV2.sroie30RawUpscaled.cerMeanPct)} · <strong>WER %${f2(v2.ocrV2.sroie30RawUpscaled.werMeanPct)}</strong> · <strong>BoW-F1 %${f2(v2.ocrV2.sroie30RawUpscaled.bowF1MeanPct)}</strong> · Alan R %${f1(v2.ocrV2.sroie30RawUpscaled.entityRecallMeanPct)}</td>
      </tr>
      <tr>
        <td><strong>OCR — iPhone 13</strong> (22 foto)</td>
        <td>Sabit v2 geometride filtresiz ham OCR</td>
        <td>CER %${f2(ocrNoFilter.iphone13_22.cerMeanPct)} · WER %${f2(ocrNoFilter.iphone13_22.werMeanPct)} · BoW-F1 %${f2(ocrNoFilter.iphone13_22.bowF1MeanPct)}</td>
        <td class="best">CER %${f2(v2.realCameraV2.ocr.cerMeanPct)} · WER %${f2(v2.realCameraV2.ocr.werMeanPct)} · BoW-F1 %${f2(v2.realCameraV2.ocr.bowF1MeanPct)}</td>
      </tr>
      <tr>
        <td><strong>PDF — DocLayNet-v1.2</strong> (24 PDF)</td>
        <td>Masaüstü Poppler (<code>pdftotext</code>)</td>
        <td>Referans metin (23 dijital + 1 taralı)</td>
        <td class="best">BoW-F1 Ort. %${f2(step2.doclaynetV12.bowF1VsPopplerPct.mean)} (Med. %${f2(step2.doclaynetV12.bowF1VsPopplerPct.median)}) · ${f1(step2.doclaynetV12.totalMs.mean)} ms</td>
      </tr>
      <tr>
        <td><strong>PDF — Resmî Gazete</strong> (15 PDF)</td>
        <td>Masaüstü Poppler (<code>pdftotext</code>)</td>
        <td>11 dijital + 4 taralı kamu PDF'i (39 sayfa)</td>
        <td>9/15 oto hibrit · Medyan BoW-F1 %100 (Ort. %83.82)</td>
      </tr>
      <tr>
        <td><strong>PII — Türkçe PII (Sentetik içerikli 22 iPhone 13 fotosu, 11 temel belge, 122 varlık)</strong></td>
        <td>Microsoft Presidio ${esc(pr.environment.presidioAnalyzerVersion)} (aynı OCR girdisi): Varsayılan / TR Regex / TR Regex+Checksum</td>
        <td>Varsayılan: F1 %${f2(prDefAll.f1Pct)} (KVKK: %${f2(prDefMap.f1Pct)})<br/>TR Regex: F1 %${f2(prTrRegex.f1Pct)} (${prTrRegex.fp} FP)<br/>TR+Checksum: F1 %${f2(prTrCheck.f1Pct)} (${f2(prTrCheck.meanLatencyMs)} ms)</td>
        <td class="best">P %${f2(prWasm.precisionPct)} (0 FP) · R %${f2(prWasm.recallPct)} · F1 %${f2(prWasm.f1Pct)} (${prWasm.tp}/${pr.dataset.totalGtPiiEntities}) · ${f4(prWasm.meanLatencyMs)} ms (${f1(pr.architecturalComparison.wasmdocV2.latencySpeedupVsPresidioTrChecksum)}×)</td>
      </tr>
      <tr>
        <td><strong>PII — TAB ECHR</strong> (127 EN hukuk)</td>
        <td>Pilán vd. (CL 2022) — İngilizce anonimleştirme</td>
        <td>5161 varlık (EN Presidio/spaCy ~P 0.83 / R 0.88)</td>
        <td>0 tahmin (R %0, FP 0) — <em>Türkçe kural kapsam sınırı</em></td>
      </tr>
    </tbody>
  </table>
</div>

<!-- ==================== SAYFA 2 ==================== -->
<div class="page-break"></div>

<div class="header">
  <div><h1>WasmDoc v2 — Adli Denetim, Ayrıştırılmış Mimari Performans ve Güven Aralığı</h1></div>
  <div class="meta">
    ExifTool/qpdf/Tesseract · Native Hibrit (pdftotext) · Sayfa 2 / 6<br/>
    43/43 Yapısal/Üstveri Denetimi · N=5 Medyanlar &amp; Student-t %95 GA
  </div>
</div>

<!-- TABLO 3 -->
<div class="section">
  <div class="section-title">Tablo 3 — Bağımsız 3. Parti Adli Denetim (ExifTool 13.68 · qpdf 12.4.3 · Harici Tesseract 5.5.5)</div>
  <table class="compact">
    <thead>
      <tr>
        <th>Gerçek Veri Grubu</th>
        <th>İşlem Modu</th>
        <th class="center">Vaka</th>
        <th>Girdi (İşlem Öncesi Doğal Sızıntı)</th>
        <th>WasmDoc Çıktısı (Bağımsız Doğrulama)</th>
        <th class="center">Sonuç</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>T.C. Resmî Gazete 2026 (12 PDF)</td>
        <td>PDF Rewrite</td>
        <td class="center">12</td>
        <td>12/12 XMP · 11/12 çoklu %%EOF · 1/12 ObjStm · Ort. 17 hassas etiket</td>
        <td>0 hassas etiket · 1 %%EOF · XMP=false · qpdf OK</td>
        <td class="center"><span class="badge-pass">${step3v2.summary.resmiGazeteRewritePass}</span></td>
      </tr>
      <tr>
        <td>T.C. Resmî Gazete 2026 (12 PDF)</td>
        <td>PDF Flatten</td>
        <td class="center">12</td>
        <td>12/12 XMP · 11/12 çoklu %%EOF · 1/12 ObjStm · Ort. 17 hassas etiket</td>
        <td>0 hassas etiket · 1 %%EOF · 0 gizli metin · qpdf OK</td>
        <td class="center"><span class="badge-pass">${step3v2.summary.resmiGazeteFlattenPass}</span></td>
      </tr>
      <tr>
        <td>IBM DocLayNet-v1.2 (6 kategori)</td>
        <td>PDF Rewrite</td>
        <td class="center">6</td>
        <td>Gerçek makale / ihale / yasa / patent (1 doğal /Annot)</td>
        <td>0 hassas etiket · 0 /Annot yetim nesnesi · qpdf OK</td>
        <td class="center"><span class="badge-pass">${step3v2.summary.doclaynetRewritePass}</span></td>
      </tr>
      <tr>
        <td>IBM DocLayNet-v1.2 (6 kategori)</td>
        <td>PDF Flatten</td>
        <td class="center">6</td>
        <td>6 kategoriden gerçek PDF'ler</td>
        <td>0 hassas etiket · 0 gizli metin · 0 /Annot · qpdf OK</td>
        <td class="center"><span class="badge-pass">${step3v2.summary.doclaynetFlattenPass}</span></td>
      </tr>
      <tr>
        <td>Gerçek Telefonlar (5 iPhone 13 + 2 DocScanner)</td>
        <td>Üstveri Temizliği + Tespit Edilen Kutu Kontrolü</td>
        <td class="center">7</td>
        <td>iPhone 13: 56–59 EXIF · 20 GPS · 71 MakerNote/MPO</td>
        <td>0 EXIF · 0 GPS · 0 MakerNote · Tespit edilen kutularda 0 sızıntı*</td>
        <td class="center"><span class="badge-pass">${step3v2.summary.realImagesPass}</span></td>
      </tr>
      <tr class="total-row">
        <td colspan="2">Toplam Yapısal &amp; Üstveri Denetimi</td>
        <td class="center">${step3v2.summary.totalCases}</td>
        <td colspan="2">43 yapısal/üstveri vakasında 0 artık etiket ve 0 yetim nesne (*bağımsız GT PII karartma denetimi için bkz. v2.1/v2.2 raporu)</td>
        <td class="center">${step3v2.summary.passedCases}/${step3v2.summary.totalCases} (%${step3v2.summary.passRatePct})</td>
      </tr>
    </tbody>
  </table>
</div>

<!-- TABLO 4 -->
<div class="section">
  <div class="section-title">Tablo 4 — Adil Mimari Ayrıştırma: Native Saf Raster+OCR vs Native Hibrit (pdftotext+Tesseract) vs WasmDoc Hibrit (N=5 Medyan, ms)</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:27%">Gerçek İş Yükü</th>
        <th class="num">Girdi</th>
        <th class="num">Nat. Saf Raster</th>
        <th class="num">Nat. Hibrit</th>
        <th class="num">WasmDoc (0 B)</th>
        <th class="num">Uçtan Uca Oran*</th>
        <th class="num">Yönlend. Kazancı*</th>
        <th class="num">HTTP Hib. Fiber</th>
        <th class="num">HTTP Hib. Fast4G</th>
        <th class="num">HTTP Hib. Slow4G</th>
        <th class="center">WasmDoc Önde</th>
      </tr>
    </thead>
    <tbody>
      ${nhRowsHtml}
      <tr class="total-row">
        <td>Tüm 8 İş Yükü (Geomean / Medyan)</td>
        <td class="num">${fmtBytes(nh.summary.totalBytesUploadedByHttpPerRun)}</td>
        <td class="num">${f1(nhGrpAll.nativeRasterTotalMedianMs.median)}</td>
        <td class="num">${f1(nhGrpAll.nativeHybridTotalMedianMs.median)}</td>
        <td class="num">${f1(nhGrpAll.wasmdocTotalMedianMs.median)}</td>
        <td class="num">${f2(nhGrpAll.pureWasmOverheadGeomeanX)}×</td>
        <td class="num">${f2(nhGrpAll.routingGainGeomeanX)}×</td>
        <td class="num">5/8 (4 net, 1 ±%1)</td>
        <td class="num best">7/8 önde</td>
        <td class="num best">6/6 önde</td>
        <td class="center">0 B yükleme</td>
      </tr>
      <tr class="total-row">
        <td>4 Görsel / 3 Dijital Sayfalı PDF (Geomean)</td>
        <td class="num">0 B (Wasm)</td>
        <td class="num">${f1(nhGrpImg.nativeRasterTotalMedianMs.median)} / ${f1(nhGrpDigPdf.nativeRasterTotalMedianMs.median)}</td>
        <td class="num">${f1(nhGrpImg.nativeHybridTotalMedianMs.median)} / ${f1(nhGrpDigPdf.nativeHybridTotalMedianMs.median)}</td>
        <td class="num">${f1(nhGrpImg.wasmdocTotalMedianMs.median)} / ${f1(nhGrpDigPdf.wasmdocTotalMedianMs.median)}</td>
        <td class="num">${f2(nhGrpImg.pureWasmOverheadGeomeanX)}× / ${f2(nhGrpDigPdf.pureWasmOverheadGeomeanX)}×</td>
        <td class="num">1.00× / ${f2(nhGrpDigPdf.routingGainGeomeanX)}×</td>
        <td class="num" colspan="3">Dijital PDF çıkarım yönlendirme kazancı: <strong>${f2(nh.workloads[4].decomposition.architecturalRoutingGainExtractMedian)}×</strong> (3 PDF: <strong>${f2(nhGrpDigPdf.routingExtractGainGeomeanX)}×</strong>)</td>
        <td class="center">Zero-Upload</td>
      </tr>
    </tbody>
  </table>
  <p class="footnote">*Uçtan Uca Oran = <code>WasmDoc Hibrit / Native Hibrit</code> (iki farklı uygulama yığınının aynı yönlendirme eşiğindeki uçtan uca süre oranı; tüm 4 PDF geomean: ${f2(nhGrpAllPdf.pureWasmOverheadGeomeanX)}×). Yönlendirme Kazancı = <code>Native Saf Raster+OCR / Native Hibrit</code> (aynı C++ araç zinciri, kayıpsız PPM 144 DPI). Sağlıklı Unicode dijital sayfalarda (<code>doclaynet_01</code> s.1 ve <code>rg_18</code> s.1) <code>pdftotext</code> vs <code>PDF.js</code> BoW-F1 = <strong>%100.00</strong>. HTTP Native Hibrit sunucu 8 dosya için <strong>${fmtBytes(nh.summary.totalBytesUploadedByHttpPerRun)}</strong> ham veri yüklerken WasmDoc <strong>0 B</strong> yükler. (v2.1 CMap-düzeltilmiş güncel performans ölçümleri için bkz. <code>WasmDoc_v2_1_v2_2_Deney_Raporu.pdf</code>.)</p>
</div>

<!-- TABLO 5 -->
<div class="section">
  <div class="section-title">Tablo 5 — Tekrarlı Ölçümler (N=5, Student-t %95 Güven Aralığı, df=4, t=2.7764)</div>
  <table class="compact">
    <thead>
      <tr>
        <th>Koşul</th>
        <th>Gerçek İş Yükü / Aşama</th>
        <th class="num">Ortalama (ms)</th>
        <th class="num">Örneklem SS</th>
        <th class="num">Medyan (ms)</th>
        <th class="num">%95 Güven Aralığı</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Soğuk (Cold)</td>
        <td>Üretim <code>dist/</code> sayfa yükleme (COI + SAB + SW)</td>
        <td class="num">${step5.coldStart.productionDistPageLoadMs.mean}</td>
        <td class="num">${step5.coldStart.productionDistPageLoadMs.sampleStd}</td>
        <td class="num">${step5.coldStart.productionDistPageLoadMs.median}</td>
        <td class="num">[${step5.coldStart.productionDistPageLoadMs.ci95Low}, ${step5.coldStart.productionDistPageLoadMs.ci95High}] ms</td>
      </tr>
      <tr>
        <td>Soğuk (Cold)</td>
        <td>OpenCV.wasm başlatma + ilk köşe tespiti</td>
        <td class="num">${step5.coldStart.engineOpenCvAndFirstDetectMs.mean}</td>
        <td class="num">${step5.coldStart.engineOpenCvAndFirstDetectMs.sampleStd}</td>
        <td class="num">${step5.coldStart.engineOpenCvAndFirstDetectMs.median}</td>
        <td class="num">[${step5.coldStart.engineOpenCvAndFirstDetectMs.ci95Low}, ${step5.coldStart.engineOpenCvAndFirstDetectMs.ci95High}] ms</td>
      </tr>
      <tr>
        <td>Soğuk (Cold)</td>
        <td>Tesseract.wasm (<code>tur</code>) model başlatma</td>
        <td class="num">${step5.coldStart.engineTesseractTurInitMs.mean}</td>
        <td class="num">${step5.coldStart.engineTesseractTurInitMs.sampleStd}</td>
        <td class="num">${step5.coldStart.engineTesseractTurInitMs.median}</td>
        <td class="num">[${step5.coldStart.engineTesseractTurInitMs.ci95Low}, ${step5.coldStart.engineTesseractTurInitMs.ci95High}] ms</td>
      </tr>
      <tr>
        <td>Soğuk (Cold)</td>
        <td><strong>İlk 12 MP iPhone 13 uçtan uca toplam (taze profil)</strong></td>
        <td class="num"><strong>${step5.coldStart.engineTotalCold12MpMs.mean}</strong></td>
        <td class="num">${step5.coldStart.engineTotalCold12MpMs.sampleStd}</td>
        <td class="num">${step5.coldStart.engineTotalCold12MpMs.median}</td>
        <td class="num"><strong>[${step5.coldStart.engineTotalCold12MpMs.ci95Low}, ${step5.coldStart.engineTotalCold12MpMs.ci95High}] ms</strong></td>
      </tr>
      <tr>
        <td>Sıcak (Warm)</td>
        <td><strong>Gerçek iPhone 13 — 12 MP uçtan uca (tarama+OCR+PII+red.)</strong></td>
        <td class="num best">${step5.warmSteadyState.realIphone13_12MpFullPipelineMs.mean}</td>
        <td class="num">${step5.warmSteadyState.realIphone13_12MpFullPipelineMs.sampleStd}</td>
        <td class="num">${step5.warmSteadyState.realIphone13_12MpFullPipelineMs.median}</td>
        <td class="num best">[${step5.warmSteadyState.realIphone13_12MpFullPipelineMs.ci95Low}, ${step5.warmSteadyState.realIphone13_12MpFullPipelineMs.ci95High}] ms</td>
      </tr>
      <tr>
        <td>Sıcak (Warm)</td>
        <td><strong>Gerçek DocLayNet-v1.2 dijital PDF (1 sayfa)</strong></td>
        <td class="num best">${step5.warmSteadyState.realDocLayNetDigitalPdfMs.mean}</td>
        <td class="num">${step5.warmSteadyState.realDocLayNetDigitalPdfMs.sampleStd}</td>
        <td class="num">${step5.warmSteadyState.realDocLayNetDigitalPdfMs.median}</td>
        <td class="num best">[${step5.warmSteadyState.realDocLayNetDigitalPdfMs.ci95Low}, ${step5.warmSteadyState.realDocLayNetDigitalPdfMs.ci95High}] ms</td>
      </tr>
      <tr>
        <td>Sıcak (Warm)</td>
        <td><strong>Gerçek Resmî Gazete 2026 hibrit PDF (2 sayfa, 1.09 MB)</strong></td>
        <td class="num">${step5.warmSteadyState.realResmiGazeteHybrid2PagePdfMs.mean}</td>
        <td class="num">${step5.warmSteadyState.realResmiGazeteHybrid2PagePdfMs.sampleStd}</td>
        <td class="num">${step5.warmSteadyState.realResmiGazeteHybrid2PagePdfMs.median}</td>
        <td class="num">[${step5.warmSteadyState.realResmiGazeteHybrid2PagePdfMs.ci95Low}, ${step5.warmSteadyState.realResmiGazeteHybrid2PagePdfMs.ci95High}] ms</td>
      </tr>
    </tbody>
  </table>
</div>

<!-- ==================== SAYFA 3 ==================== -->
<div class="page-break"></div>

<div class="header">
  <div><h1>WasmDoc v2 — Sıfır Veri Çıkışı (Zero-Egress) ve Modül Bazlı Ablasyon</h1></div>
  <div class="meta">
    HAR &amp; Çevrimdışı PWA · 158 Köşe + 102 OCR Görsel · Sayfa 3 / 6<br/>
    Kaynak Kod Paritesi: 0 Tutarsızlık · 12/12 Referans Doğrulama
  </div>
</div>

<!-- TABLO 6 -->
<div class="section">
  <div class="section-title">Tablo 6 — Sıfır Veri Çıkışı (Zero-Egress .har) ve Hava Boşluklu Çevrimdışı PWA Doğrulaması</div>
  <table class="compact">
    <thead>
      <tr>
        <th>Güvenlik / Mimari Doğrulama Kriteri</th>
        <th>Geleneksel Bulut / Sunucu Yaklaşımı</th>
        <th>WasmDoc Ölçülen Kanıt</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Tüm oturumlarda harici origin ağ isteği (<code>.har</code>)</td>
        <td>Her belgede dış API'ye POST isteği</td>
        <td class="best">${step5z.totalExternalOriginRequestsAcrossAllSessions} harici istek · ${step5z.totalExternalBytesUploaded} B yükleme</td>
      </tr>
      <tr>
        <td>Tarayıcı izolasyonu (<code>Cross-Origin-Isolation</code> &amp; <code>SharedArrayBuffer</code>)</td>
        <td>— (sunucu taraflı)</td>
        <td class="best">COI = ${step5z.crossOriginIsolatedVerified} · SAB = ${step5z.sharedArrayBufferVerified}</td>
      </tr>
      <tr>
        <td>CDP <code>offline=true</code> (<code>navigator.onLine=false</code>) altında 12 MP tam işlem</td>
        <td>Çalışmaz (ağ bağlantısı zorunlu)</td>
        <td class="best">Başarılı · ${step5z.offlineProof.totalMs} ms · ${step5z.offlineProof.imageFindings} PII bulgusu · ${step5z.offlineProof.networkRequestsDuringOfflineCount} ağ isteği</td>
      </tr>
      <tr>
        <td>Üretim <code>dist/</code> PWA Service Worker çevrimdışı kaynak erişimi</td>
        <td>Çalışmaz</td>
        <td class="best">SW aktif · <code>index.html</code> HTTP ${step5z.pwaOfflineProof.offlineAppShellStatus} · <code>pdf.worker.min.js</code> HTTP ${step5z.pwaOfflineProof.offlinePdfWorkerStatus} (1.09 MB)</td>
      </tr>
    </tbody>
  </table>
</div>

<!-- TABLO 7A -->
<div class="section">
  <div class="section-title">Tablo 7A — Belge Köşesi Tespiti Modül Ablasyonu (158 Gerçek Görsel, 10 Varyant, OpenCV.wasm)</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:27%">Ablasyon Varyantı</th>
        <th class="num">DS48 Ort.</th>
        <th class="num">DS48 Med.</th>
        <th class="num">DS48 P@80</th>
        <th class="num">MIDV Ort.</th>
        <th class="num">MIDV Med.</th>
        <th class="num">MIDV P@80</th>
        <th class="num">FUNSD Düz</th>
        <th class="num">FUNSD &lt;0.85</th>
        <th class="num">FUNSD IoU</th>
      </tr>
    </thead>
    <tbody>
      ${cornerAblRowsHtml}
    </tbody>
  </table>
  <p class="footnote">Kromatiklik çıkarıldığında MIDV-500 Ort. IoU −0.0387 ve Pass@80 −8.4 puan düşer. Düz tarama koruması kapatıldığında FUNSD aşırı kırpma 2/50 → 49/50 olur (0/108 yanlış kamera tetiklemesi). ConvexHull çıkarıldığında DocScanner Medyan IoU 0.9739 → 0.9667 ve Pass@90 %75.0 → %72.9 geriler.</p>
</div>

<!-- TABLO 7B -->
<div class="section">
  <div class="section-title">Tablo 7B — OCR Gürültü / Halüsinasyon Son-Filtresi Ablasyonu (102 Gerçek Görsel, 7 Varyant, Aynı Ham Tesseract.wasm Çıktısı)</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:28%">OCR Filtre Varyantı</th>
        <th class="num">FUNSD CER O/M</th>
        <th class="num">FUNSD WER O/M</th>
        <th class="num">SROIE CER O/M</th>
        <th class="num">SROIE WER O/M</th>
        <th class="num">iPhone13 CER O/M</th>
        <th class="num">iPhone13 WER O/M</th>
        <th class="num">PII F1</th>
      </tr>
    </thead>
    <tbody>
      ${ocrAblRowsHtml}
    </tbody>
  </table>
  <p class="footnote">Tam v2 filtresi WER'i FUNSD'da −16.84 puan, SROIE'de −7.79 puan, iPhone 13'te −12.21 puan düşürürken 7 varyantın tamamında iPhone 13 PII F1=%95.73 (%100 P / %91.80 R, 0 FP) korunur. Kural 1 FUNSD'da (+2.75 WER), Kural 5 iPhone 13 (+0.79) ve SROIE'de (+0.52) en yüksek tekil WER katkısını verir; Kural 4 üç sette WER–CER ödünleşimi gösterir.</p>
</div>

<!-- ==================== SAYFA 4 ==================== -->
<div class="page-break"></div>

<div class="header">
  <div><h1>WasmDoc v2 — Adil Presidio Kıyaslaması ve Kök Neden Hata Analizi</h1></div>
  <div class="meta">
    Presidio ${esc(pr.environment.presidioAnalyzerVersion)} + TR Regex · 10/10 PII + 2/2 FUNSD · Sayfa 4 / 6<br/>
    22 Gerçek iPhone 13 Fotoğrafı (122 PII) · Aynı OCR Girdisi
  </div>
</div>

<!-- TABLO 8 -->
<div class="section">
  <div class="section-title">Tablo 8 — Adil Microsoft Presidio + Türkçe Regex Kıyaslaması (22 Gerçek iPhone 13 Fotoğrafı, 122 PII, Aynı OCR Girdisi)</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:30%">Sistem / Yapılandırma</th>
        <th class="center">Çalışma</th>
        <th class="num">TP</th>
        <th class="num">FP</th>
        <th class="num">FN</th>
        <th class="num">Prec.</th>
        <th class="num">Recall</th>
        <th class="num">F1</th>
        <th class="num">Aşırı Kar.</th>
        <th class="num">ZN / NK FP*</th>
        <th class="num">Ort. Süre</th>
      </tr>
    </thead>
    <tbody>
      ${presidioRowsHtml}
    </tbody>
  </table>
  <p class="footnote">*ZN / NK FP: Zor-negatif (geçersiz kod/referans) FP / 4 sıfır-PII negatif kontrol belgesi FP. Adil taban kanıtı: <code>Presidio + TR Regex + Checksum</code> temiz dijital HTML metninde <strong>%${f2(pr.cleanGroundTruthUpperBound.presidioTrRegexChecksumOnly.recallPct)} R / %${f2(pr.cleanGroundTruthUpperBound.presidioTrRegexChecksumOnly.f1Pct)} F1</strong> verirken gerçek OCR bozulmalarında (<code>@→©/&amp;/G</code>, <code>+90→4-90/490</code>, <code>TR04→TRO4</code>) Recall −28.69 puan düşer. WasmDoc v2 (${pr.architecturalComparison.wasmdocV2.piiEngineFootprintKB} KB JS vs ${pr.architecturalComparison.presidio.modelFootprintMB} MB spaCy) <strong>${f1(pr.architecturalComparison.wasmdocV2.latencySpeedupVsPresidioDefault)}×</strong> (Varsayılan) / <strong>${f1(pr.architecturalComparison.wasmdocV2.latencySpeedupVsPresidioTrChecksum)}×</strong> (TR+Checksum) daha hızlıdır.</p>
</div>

<!-- TABLO 9A -->
<div class="section">
  <div class="section-title">Tablo 9A — Kök Neden Hata Analizi: 22 Gerçek iPhone 13 Fotoğrafında Kaçırılan 10/122 PII Varlığı (Temiz Metin: 122/122)</div>
  <table class="compact">
    <thead>
      <tr>
        <th class="center" style="width:4%">#</th>
        <th style="width:15%">Belge</th>
        <th class="center" style="width:9%">PII Türü</th>
        <th style="width:20%">Maskeli Önizleme*</th>
        <th style="width:52%">Doğrulanmış Kök Neden Sınıfı</th>
      </tr>
    </thead>
    <tbody>
      ${missedPiiRowsHtml}
    </tbody>
  </table>
  <p class="footnote">*22 iPhone 13 fotoğrafı sentetik KVKK test belgelerinin gerçek kamera çekimleridir (0 gerçek kişi verisi). Dağılım: 5 EMAIL, 3 PERSON, 2 IBAN; diğer 6 KVKK kategorisinde (TCKN, VKN, PHONE, BIRTH_DATE, ADDRESS, CREDIT_CARD) <strong>%100 Recall (0 kaçırma)</strong>. OCR gürültü filtresi bu 10 kaçırmanın <strong>0/10</strong>'unun tekil nedenidir.</p>
</div>

<!-- TABLO 9B -->
<div class="section">
  <div class="section-title">Tablo 9B — Kök Neden Hata Analizi: FUNSD 50 Tarama Setinde Aşırı Kırpılan 2/50 Belge (48/50 Düz Tarama, Ort. IoU = ${f4(err.funsdOverCroppedSummary.meanIoU)})</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:22%">Belge (Boyut)</th>
        <th class="center" style="width:9%">Yöntem</th>
        <th class="num" style="width:6%">IoU</th>
        <th class="num" style="width:18%">Beyazlık (Ü/A/L/R)</th>
        <th class="num" style="width:12%">Dış %5 Koyu (Ü/A)</th>
        <th style="width:33%">Geometrik Kök Neden</th>
      </tr>
    </thead>
    <tbody>
      ${funsdOverRowsHtml}
    </tbody>
  </table>
</div>

<!-- ==================== SAYFA 5 ==================== -->
<div class="page-break"></div>

<div class="header">
  <div><h1>WasmDoc v2 — Rakip Özellik Matrisi ve Chrome CDP Tepe RAM / Stres Profili</h1></div>
  <div class="meta">
    8 Rakip Araç (${cm.verifiedDate}) · Üretim dist/ (COI=true) · Sayfa 5 / 6<br/>
    30/50 Sayfa Hibrit PDF &amp; 10 Ardışık 12 MP Fotoğraf Sızıntı Testi
  </div>
</div>

<!-- TABLO 10 -->
<div class="section">
  <div class="section-title">Tablo 10 — Web / PDF / OCR Rakip Araçları Özellik ve Gizlilik Matrisi (8 Araç × 7 Boyut)</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:14%">Araç / Platform</th>
        <th style="width:13%">Çalışma Modeli</th>
        <th class="center" style="width:10%">0-Yükleme</th>
        <th class="center" style="width:7%">PWA</th>
        <th style="width:17%">Adli Metadata / PDF</th>
        <th style="width:14%">Yerel Tarayıcı OCR</th>
        <th style="width:15%">TR KVKK &amp; Karartma</th>
        <th style="width:10%">Lisans / Fiyat</th>
      </tr>
    </thead>
    <tbody>
      ${compMatrixRowsHtml}
    </tbody>
  </table>
  <p class="footnote">Bulut SaaS araçları dosya yükleme gerektirirken öz-barındırılan sunucular (Stirling-PDF) yerel HTTP/sunucu kurulumu ister; mevcut Wasm/JS tarayıcı araçları (BentoPDF, SimplePDF) ise mobil perspektif düzeltme + Türkçe OCR gürültü filtresi + otomatik KVKK checksum/bağlamsal PII tespiti + adli <code>%%EOF</code>/EXIF temizliğini tek çevrimdışı PWA'da birleştirmez.</p>
</div>

<!-- TABLO 11 -->
<div class="section">
  <div class="section-title">Tablo 11 — Chrome CDP Tepe RAM Profili, Büyük Hibrit PDF (30/50s) ve 10 Ardışık 12 MP Fotoğraf Sızıntı Stres Testi</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:36%">Senaryo / İş Yükü (Apple M2 8 GB, Headless Chrome CDP + OS ps)</th>
        <th class="num" style="width:9%">Süre</th>
        <th class="num" style="width:14%">Tepe JSHeap (MB)</th>
        <th class="num" style="width:14%">Tepe Sekme RSS</th>
        <th class="num" style="width:14%">Temizlik Sonrası RSS</th>
        <th class="center" style="width:13%">Durum / Etki</th>
      </tr>
    </thead>
    <tbody>
      ${ramRowsHtml}
    </tbody>
  </table>
  <p class="footnote">Ana iş parçacığı JSHeap tüm iş yüklerinde <strong>2.56–22.98 MB</strong> bandında kalır; Sekme OS Renderer RSS (Wasm doğrusal bellek + Worker + Canvas) 50 sayfalık hibrit PDF'te dahi <strong>${f2(rs.pdfStressTests[1].peak.tabRendererRssMb)} MB</strong> ile 32-bit Wasm (~2 GB) tavanının altındadır. 10 ardışık 12 MP fotoğrafta kararlı durum (2–10) sıfırlama sonrası OLS eğimi JSHeap <strong>${f4(lkSs.postResetJsHeap.slope)} MB/foto</strong> (R²=${f4(lkSs.postResetJsHeap.r2)}), Sekme RSS <strong>${f2(lkSs.postResetTabRss.slope)} MB/foto</strong> (R²=${f4(lkSs.postResetTabRss.r2)}), DOM Nodes ${lkAll.postResetNodes.firstY}→${lkAll.postResetNodes.lastY}; <em>"Wasm Worker Belleğini Temizle"</em> düğmesi RSS'i anlık <strong>−${f2(ps.workerReleaseDropMb)} MB</strong> düşürür (UA-Mem: ${f2(ps.postWorkerRelease.uaMemory.totalMb)} MB).</p>
</div>

<!-- ==================== SAYFA 6 ==================== -->
<div class="page-break"></div>

<div class="header">
  <div><h1>WasmDoc v2 — Ek Sentetik KVKK Doğrulaması ve Çoklu Cihaz / Tarayıcı Matrisi</h1></div>
  <div class="meta">
    WasmDoc-Synth-KVKK-160 (seed=${sk.seed}) · 5 Cihaz × 8 Ortam · Sayfa 6 / 6<br/>
    4 İşletim Sistemi · 2 Mimari (ARM64 + x86_64) · 3 Tarayıcı Motoru
  </div>
</div>

<!-- TABLO 12 -->
<div class="section">
  <div class="section-title">Tablo 12 — Ek Sentetik Doğrulama (22 Gerçek Fotoğraftan Ayrı): WasmDoc-Synth-KVKK-160 (seed=${sk.seed}, 160 Belge, 1.040 PII, 1.000 Tuzak)</div>
  <div class="notice-box">
    <strong>Zorunlu Ayrım Bildirimi:</strong> Aşağıdaki sonuçlar <strong>%100 sentetik-gerçekçi ek doğrulama veri setine</strong> aittir ve <strong>22 gerçek iPhone 13 fotoğrafı (122 PII)</strong> sonuçlarından kesin biçimde ayrı raporlanır. Hiçbir gerçek kişi/kurum verisi içermez.
  </div>
  <div class="two-col">
    <div>
      <table class="compact">
        <thead>
          <tr>
            <th>Özet &amp; Bozulma Katmanı (S1–S4)</th>
            <th class="num">Prec.</th>
            <th class="num">Recall</th>
            <th class="num">Varlık F1</th>
            <th class="num">CER</th>
            <th class="num">Tuzak FP</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Temiz Metin Üst Sınır (160 belge)</td>
            <td class="num">%${f2(skClean.entityLevel.precisionPct)}</td>
            <td class="num">%${f2(skClean.entityLevel.recallPct)}</td>
            <td class="num best">%${f2(skClean.entityLevel.f1Pct)}</td>
            <td class="num">—</td>
            <td class="num">${skClean.decoys.falsePositives}/${skClean.decoys.total}</td>
          </tr>
          ${skStratumRowsHtml}
          <tr class="total-row">
            <td>Genel Uçtan Uca (Varlık Düzeyi)</td>
            <td class="num">%${f2(skE2e.entityLevel.precisionPct)}</td>
            <td class="num">%${f2(skE2e.entityLevel.recallPct)}</td>
            <td class="num best">%${f2(skE2e.entityLevel.f1Pct)}</td>
            <td class="num">%${f2(skE2e.ocr.cerMeanPct)}</td>
            <td class="num best">${sk.decoyAnalysis.endToEndDecoyFp}/${sk.decoyAnalysis.totalDecoys}</td>
          </tr>
        </tbody>
      </table>
      <table class="compact" style="margin-top:5px;">
        <thead>
          <tr>
            <th>Belge Türü (40'ar Belge)</th>
            <th class="num">GT</th>
            <th class="num">Prec.</th>
            <th class="num">Recall</th>
            <th class="num">Varlık F1</th>
            <th class="num">CER</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>Sözleşme (<code>sozlesme</code>)</td><td class="num">${sk.byDocType.sozlesme.endToEnd.entityLevel.gt}</td><td class="num">%${f2(sk.byDocType.sozlesme.endToEnd.entityLevel.precisionPct)}</td><td class="num">%${f2(sk.byDocType.sozlesme.endToEnd.entityLevel.recallPct)}</td><td class="num best">%${f2(sk.byDocType.sozlesme.endToEnd.entityLevel.f1Pct)}</td><td class="num">%${f2(sk.byDocType.sozlesme.endToEnd.ocr.cerMeanPct)}</td></tr>
          <tr><td>Bordro / Başvuru</td><td class="num">${sk.byDocType.bordro_basvuru.endToEnd.entityLevel.gt}</td><td class="num">%${f2(sk.byDocType.bordro_basvuru.endToEnd.entityLevel.precisionPct)}</td><td class="num">%${f2(sk.byDocType.bordro_basvuru.endToEnd.entityLevel.recallPct)}</td><td class="num">%${f2(sk.byDocType.bordro_basvuru.endToEnd.entityLevel.f1Pct)}</td><td class="num">%${f2(sk.byDocType.bordro_basvuru.endToEnd.ocr.cerMeanPct)}</td></tr>
          <tr><td>Dilekçe (<code>dilekce</code>)</td><td class="num">${sk.byDocType.dilekce.endToEnd.entityLevel.gt}</td><td class="num">%${f2(sk.byDocType.dilekce.endToEnd.entityLevel.precisionPct)}</td><td class="num">%${f2(sk.byDocType.dilekce.endToEnd.entityLevel.recallPct)}</td><td class="num">%${f2(sk.byDocType.dilekce.endToEnd.entityLevel.f1Pct)}</td><td class="num">%${f2(sk.byDocType.dilekce.endToEnd.ocr.cerMeanPct)}</td></tr>
          <tr><td>Fatura (<code>fatura</code>)</td><td class="num">${sk.byDocType.fatura.endToEnd.entityLevel.gt}</td><td class="num">%${f2(sk.byDocType.fatura.endToEnd.entityLevel.precisionPct)}</td><td class="num">%${f2(sk.byDocType.fatura.endToEnd.entityLevel.recallPct)}</td><td class="num">%${f2(sk.byDocType.fatura.endToEnd.entityLevel.f1Pct)}</td><td class="num">%${f2(sk.byDocType.fatura.endToEnd.ocr.cerMeanPct)}</td></tr>
        </tbody>
      </table>
      <p class="footnote"><strong>Katı (<code>piiMetrics</code>):</strong> P %${f2(skE2e.strictLevel.precisionPct)} · R %${f2(skE2e.strictLevel.recallPct)} · F1 %${f2(skE2e.strictLevel.f1Pct)}. <strong>Aşırı redaksiyon:</strong> %${f4(skE2e.entityLevel.overRedactionPct)} (${skE2e.entityLevel.fp} FP / ${skE2e.nonPiiTokens} PII-dışı token). <strong>S3 OpenCV v2:</strong> Ort. IoU ${f4(skE2e.s3QuadGeometry.meanIoU)} (40/40 Pass@90).</p>
    </div>
    <div>
      <table class="compact">
        <thead>
          <tr>
            <th>PII Kategorisi (9 KVKK)</th>
            <th class="num">GT</th>
            <th class="num">Prec.</th>
            <th class="num">Recall</th>
            <th class="num">Varlık F1</th>
          </tr>
        </thead>
        <tbody>
          ${skCatRowsHtml}
          <tr class="total-row">
            <td><code>EMAIL</code> Hariç 8 Kategori</td>
            <td class="num">${neGt}</td>
            <td class="num">%${f2(neP)}</td>
            <td class="num">%${f2(neR)}</td>
            <td class="num best">%${f2(neF1)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</div>

<!-- TABLO 13 -->
<div class="section">
  <div class="section-title">Tablo 13 — Çoklu Cihaz, İşletim Sistemi ve Tarayıcı Motoru Karşılaştırması (${cd.coverage.uniqueDevices} Cihaz × ${cd.coverage.totalEnvironments} Ortam, N=3 Sıcak Medyan)</div>
  <table class="compact">
    <thead>
      <tr>
        <th style="width:22%">Gerçek Cihaz</th>
        <th style="width:12%">İS (Mimari)</th>
        <th style="width:18%">Tarayıcı (Motor)</th>
        <th class="center" style="width:9%">COI / SAB</th>
        <th class="center" style="width:10%">SIMD / Rel.</th>
        <th class="num" style="width:9%">W1: 12 MP</th>
        <th class="center" style="width:5%">PII</th>
        <th class="num" style="width:7%">W2: Dij.</th>
        <th class="num" style="width:8%">W3: Hib.</th>
      </tr>
    </thead>
    <tbody>
      ${cdRowsHtml}
    </tbody>
  </table>
  <p class="footnote">Tüm 8 ortamda (4 İS: Windows 11, macOS, iOS, Android · 2 mimari: x86_64, ARM64 · 3 motor: Gecko, Blink, WebKit) <code>COI=true</code>, <code>SAB=true</code>, <code>Wasm SIMD=true</code> ve gerçek 12 MP iPhone 13 fotoğrafında birebir <strong>9/9 PII</strong> paritesi doğrulanmıştır. Aynı donanımda Firefox/Gecko vs Chrome/Blink <strong>${cd.highlights.winFirefoxVsChromeW1Ratio}×</strong>, WebKit/Safari (Relaxed-SIMD yok) vs Chrome/Blink <strong>${cd.highlights.macSafariVsChromeW1Ratio}×</strong>; iPhone 13 Safari M2 Chrome'a <strong>${cd.highlights.iphoneVsMacChromeW1Ratio}×</strong> mesafededir. Not: Firefox sıkı <code>privacy.resistFingerprinting</code> kalkanı aktifken Canvas çıktısını gizlediği için yerel tarayıcı OCR'ında site bazlı Canvas izni gereklidir.</p>
</div>

</body>
</html>`;

const outPdf = path.join(REPO_ROOT, 'benchmarks/results/WasmDoc_Karsilastirmali_Test_Sonuclari.pdf');
htmlToPdfWithChrome(html, outPdf);
console.log('PDF oluşturuldu:', outPdf, `(${fs.statSync(outPdf).size} B)`);
