import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../step1/common.mjs';
import { htmlToPdfWithChrome } from '../common/chrome_cdp.mjs';

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));

const v2 = readJson('benchmarks/results/v2_ablation/v1_vs_v2_ablation.json');
const vanilla = readJson('benchmarks/results/v2_ablation/vanilla_opencv_baseline.json');
const step2 = readJson('benchmarks/results/step2_real/step2_real_results.json');
const step3v2 = readJson('benchmarks/results/v2_ablation/step3_real_v2/step3_real_forensic_results.json');
const step4 = readJson('benchmarks/results/step4_real/step4_real_architecture_results.json');
const step5 = readJson('benchmarks/results/step5_real/step5_real_statistical_rigor.json');
const step5z = readJson('benchmarks/results/step5_real/step5_real_zero_egress_audit.json');

const fmtNum = (n) => (n === null || n === undefined ? '—' : String(n));
const fmtBytes = (b) => {
  if (b >= 1_000_000) return `${(b / 1_000_000).toFixed(2)} MB`;
  return `${Math.round(b / 1000)} KB`;
};

const wlLabels = {
  P01_normal: 'iPhone 13 — P01 normal (12 MP)',
  P02_egik: 'iPhone 13 — P02 eğik (12 MP)',
  P04_golge: 'iPhone 13 — P04 gölge (12 MP)',
  docscan_17_printed_a4_S1: 'DocScanner — A4 S1',
  doclaynet_01_financial_reports_off0: 'DocLayNet — Dijital PDF (1s)',
  doclaynet_02_financial_reports_off150: 'DocLayNet — Taranmış PDF (1s)',
  'rg_05_20260108-7': 'Resmî Gazete — Hibrit PDF (3s)',
  'rg_18_20260122-9': 'Resmî Gazete — Yoğun PDF (2s)',
};

const step4RowsHtml = step4.workloads
  .map((w) => {
    const wasm = w.wasmdocBrowserWasm.totalMs;
    const nat = w.nativeLocalCpp.totalMs;
    const fib = w.httpServerThrottled.fiber_wifi?.totalMs;
    const f4g = w.httpServerThrottled.fast_4g?.totalMs;
    const s4g = w.httpServerThrottled.slow_4g?.totalMs;
    const winWasmFiber = fib !== undefined && wasm < fib;
    const winWasmF4g = f4g !== undefined && wasm < f4g;
    const winWasmS4g = s4g !== undefined && wasm < s4g;
    return `
      <tr>
        <td>${wlLabels[w.workloadId] || w.workloadId}</td>
        <td class="num">${fmtBytes(w.inputBytes)}</td>
        <td class="num ${winWasmFiber ? 'best' : ''}">${wasm} ms</td>
        <td class="num">${nat} ms</td>
        <td class="num">${w.wasmToNativeLatencyRatio}×</td>
        <td class="num">${fib !== undefined ? `${fib} ms` : '—'}</td>
        <td class="num">${f4g !== undefined ? `${f4g} ms` : '—'}</td>
        <td class="num ${winWasmS4g ? '' : ''}">${s4g !== undefined ? `${s4g} ms` : '—'}</td>
        <td class="center">${winWasmFiber ? 'Fiber+' : winWasmF4g ? 'Fast 4G+' : winWasmS4g ? 'Slow 4G' : '—'}</td>
      </tr>`;
  })
  .join('');

const html = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<title>WasmDoc — Karşılaştırmalı Test Tabloları</title>
<style>
  @page {
    size: A4 portrait;
    margin: 12mm 13mm 12mm 13mm;
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif;
    color: #0f172a;
    margin: 0;
    padding: 0;
    font-size: 8.6pt;
    line-height: 1.32;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .header {
    border-bottom: 2px solid #1e3a8a;
    padding-bottom: 6px;
    margin-bottom: 10px;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
  }
  .header h1 {
    margin: 0;
    font-size: 13.5pt;
    font-weight: 700;
    color: #0f172a;
    letter-spacing: -0.01em;
  }
  .header .meta {
    font-size: 7.5pt;
    color: #475569;
    text-align: right;
  }
  .section {
    margin-bottom: 11px;
    break-inside: avoid;
  }
  .section-title {
    font-size: 9.4pt;
    font-weight: 700;
    color: #1e3a8a;
    margin: 0 0 4px 0;
    padding-left: 6px;
    border-left: 3px solid #2563eb;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 7.9pt;
    margin-bottom: 3px;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 3.5px 5.5px;
    vertical-align: middle;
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
  .total-row td {
    font-weight: 700;
    background: #eff6ff !important;
    border-top: 1.5px solid #93c5fd;
  }
  .footnote {
    font-size: 7.1pt;
    color: #475569;
    margin: 2px 0 0 0;
  }
  .page-break {
    page-break-before: always;
    break-before: page;
  }
  .badge-pass {
    display: inline-block;
    padding: 1px 5px;
    border-radius: 3px;
    background: #dcfce7;
    color: #166534;
    font-weight: 700;
    font-size: 7.3pt;
  }
</style>
</head>
<body>

<div class="header">
  <div>
    <h1>WasmDoc — Gerçek Veri Karşılaştırmalı Test Tabloları</h1>
  </div>
  <div class="meta">
    Apple M2 · 8 GB RAM · macOS (ARM64)<br/>
    100% Gerçek / Açık Veri Setleri · 0 B Harici Veri Çıkışı
  </div>
</div>

<!-- TABLO 1 -->
<div class="section">
  <div class="section-title">Tablo 1 — Belge Köşesi / Geometri Karşılaştırması (Aynı Eğitimsiz Klasik Sınıf: WasmDoc vs Yalın OpenCV)</div>
  <table>
    <thead>
      <tr>
        <th>Veri Seti (Örneklem)</th>
        <th>Metrik</th>
        <th class="num">Standart Yalın OpenCV*</th>
        <th class="num">WasmDoc</th>
        <th class="num">Fark (WasmDoc − Yalın)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>DocScanner (48 mobil belge)</td>
        <td>Dörtgen tespit oranı / Ort. IoU / Medyan IoU ↑</td>
        <td class="num">13/48 · ${vanilla.vanillaSummary.docscanner48.mean} · ${vanilla.vanillaSummary.docscanner48.median}</td>
        <td class="num best">48/48 · ${v2.geometryV2.docscanner48.mean} · ${v2.geometryV2.docscanner48.median}</td>
        <td class="num">+0.2977 Ort. / +0.3542 Med.</td>
      </tr>
      <tr>
        <td>DocScanner (48 mobil belge)</td>
        <td>Pass@80 ↑ / Pass@85 ↑ / Medyan NCE ↓</td>
        <td class="num">%${vanilla.vanillaSummary.docscanner48.pass80Pct} · %${vanilla.vanillaSummary.docscanner48.pass85Pct} · %${vanilla.vanillaSummary.docscanner48.nceMedianPct}</td>
        <td class="num best">%${v2.geometryV2.docscanner48.pass80Pct} · %${v2.geometryV2.docscanner48.pass85Pct} · %${v2.geometryV2.docscanner48.nceMedianPct}</td>
        <td class="num">+56.2 / +52.1 puan · −12.07</td>
      </tr>
      <tr>
        <td>MIDV-500 (60 kimlik karesi)</td>
        <td>Dörtgen tespiti / Ort. IoU ↑ / Pass@80 ↑ / Pass@85 ↑</td>
        <td class="num">14/60 · ${vanilla.vanillaSummary.midv500_60.overall.mean} · %${vanilla.vanillaSummary.midv500_60.overall.pass80Pct} · %${vanilla.vanillaSummary.midv500_60.overall.pass85Pct}</td>
        <td class="num best">60/60 · ${v2.geometryV2.midv500_60.overall.mean} · %${v2.geometryV2.midv500_60.overall.pass80Pct} · %${v2.geometryV2.midv500_60.overall.pass85Pct}</td>
        <td class="num">+0.3721 · +40.0 / +28.3 puan</td>
      </tr>
      <tr>
        <td>MIDV-500 (44 tam kadraj)</td>
        <td>Ort. IoU ↑ / Medyan IoU ↑ / Pass@80 ↑</td>
        <td class="num">${vanilla.vanillaSummary.midv500_60.fullInFrame.mean} · ${vanilla.vanillaSummary.midv500_60.fullInFrame.median} · %${vanilla.vanillaSummary.midv500_60.fullInFrame.pass80Pct}</td>
        <td class="num best">${v2.geometryV2.midv500_60.fullInFrame.mean} · ${v2.geometryV2.midv500_60.fullInFrame.median} · %${v2.geometryV2.midv500_60.fullInFrame.pass80Pct}</td>
        <td class="num">+0.3702 · +43.2 puan</td>
      </tr>
      <tr>
        <td>FUNSD (50 düz tarama)</td>
        <td>Ort. IoU ↑ / Yanlış iç kırpma (IoU &lt; 0.85) ↓</td>
        <td class="num">${vanilla.vanillaSummary.funsd50.meanIoU} · ${vanilla.vanillaSummary.funsd50.overCroppedUnder85}/50</td>
        <td class="num best">${v2.geometryV2.funsd50.meanIoU} · ${v2.geometryV2.funsd50.overCroppedUnder85}/50</td>
        <td class="num">+0.3014 · −19 belge</td>
      </tr>
    </tbody>
  </table>
  <p class="footnote">*Standart Yalın OpenCV: GaussianBlur(5×5) → Canny(75,200) → findContours → en büyük 5 konturda approxPolyDP(0.02×çevre); bulunamazsa tam çerçeve. Aynı sınıfta literatür referansı: Tropin vd. (2021, Computer Optics, arXiv:2106.09987 — MIDV-500 derin öğrenmesiz cihaz içi Hough).</p>
</div>

<!-- TABLO 2 -->
<div class="section">
  <div class="section-title">Tablo 2 — OCR, Hibrit PDF Metin Çıkarımı ve Kişisel Veri (PII) Karşılaştırması</div>
  <table>
    <thead>
      <tr>
        <th>Görev / Veri Seti</th>
        <th>Karşılaştırılan Yaklaşım / Taban</th>
        <th>Referans / Taban Sonucu</th>
        <th>WasmDoc (Tarayıcı İçi, 0 Sunucu)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>OCR — FUNSD</strong> (50 form)</td>
        <td>Jaume vd. (ICDAR 2019, arXiv:1905.13538) eğitimsiz ham Tesseract tabanı</td>
        <td>Kelime tespiti F1 = 0.54 (P=%45.4, R=%68.0)</td>
        <td class="best">CER %${v2.ocrV2.funsd50.cerMeanPct} · WER %${v2.ocrV2.funsd50.werMeanPct} · BoW-F1 %${v2.ocrV2.funsd50.bowF1MeanPct}</td>
      </tr>
      <tr>
        <td><strong>OCR — SROIE</strong> (30 fiş)</td>
        <td>Aynı fişlerde ham tarayıcı OCR (filtre kapalı)</td>
        <td>WER %70.62 · BoW-F1 %76.93 · Alan Recall %67.5</td>
        <td>CER %${v2.ocrV2.sroie30RawUpscaled.cerMeanPct} · <strong>WER %${v2.ocrV2.sroie30RawUpscaled.werMeanPct}</strong> · <strong>BoW-F1 %${v2.ocrV2.sroie30RawUpscaled.bowF1MeanPct}</strong> · Alan R %${v2.ocrV2.sroie30RawUpscaled.entityRecallMeanPct}</td>
      </tr>
      <tr>
        <td><strong>OCR — iPhone 13</strong> (22 gerçek foto)</td>
        <td>Uçtan uca (Geometri + Perspektif + Wasm OCR)</td>
        <td>Ham kamera → 12 MP (3024×4032)</td>
        <td class="best">CER %${v2.realCameraV2.ocr.cerMeanPct} · WER %${v2.realCameraV2.ocr.werMeanPct} · BoW-F1 %${v2.realCameraV2.ocr.bowF1MeanPct}</td>
      </tr>
      <tr>
        <td><strong>PDF Metin — DocLayNet-v1.2</strong> (24 PDF)</td>
        <td>Bağımsız masaüstü Poppler (<code>pdftotext</code>)</td>
        <td>Referans metin (23 dijital + 1 taralı PDF)</td>
        <td class="best">BoW-F1 Ort. %${step2.doclaynetV12.bowF1VsPopplerPct.mean} (Medyan %${step2.doclaynetV12.bowF1VsPopplerPct.median}) · Ort. ${step2.doclaynetV12.totalMs.mean} ms</td>
      </tr>
      <tr>
        <td><strong>PDF Metin — T.C. Resmî Gazete</strong> (15 PDF / 39s)</td>
        <td>Bağımsız masaüstü Poppler (<code>pdftotext</code>)</td>
        <td>11 dijital + 4 taralı gerçek kamu PDF'i</td>
        <td>9/15 otomatik hibrit mod · Medyan BoW-F1 %100 (Ort. %83.82)</td>
      </tr>
      <tr>
        <td><strong>PII — Türkçe KVKK</strong> (22 gerçek iPhone 13)</td>
        <td>Microsoft Presidio (sunucu tarafı Python, varsayılan)</td>
        <td>Kutudan çıktığı hâliyle Türkçe TCKN/VKN/Plaka R = %0; sunucu gerektirir</td>
        <td class="best">Precision %${v2.realCameraV2.piiEntityLevel.precisionPct} (0 FP) · Recall %${v2.realCameraV2.piiEntityLevel.recallPct} · F1 %${v2.realCameraV2.piiEntityLevel.f1Pct} (112/122)</td>
      </tr>
      <tr>
        <td><strong>PII — TAB ECHR</strong> (127 İngilizce hukuk)</td>
        <td>Pilán vd. (CL 2022) — İngilizce bağlamsal anonimleştirme</td>
        <td>5161 maskeli varlık (Presidio/spaCy İngilizce ~P 0.83 / R 0.88)</td>
        <td>0 tahmin (Recall %0, FP 0) — <em>Türkçe kural seti kapsam sınırı</em></td>
      </tr>
    </tbody>
  </table>
</div>

<!-- TABLO 3 -->
<div class="section">
  <div class="section-title">Tablo 3 — Bağımsız 3. Parti Adli Denetim (ExifTool 13.68 · qpdf 12.4.3 · Harici Tesseract 5.5.5)</div>
  <table>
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
        <td>Tarama + PII Redaksiyon</td>
        <td class="center">7</td>
        <td>iPhone 13: 56–59 EXIF etiketi · 20 GPS · 71 MakerNote/MPO</td>
        <td>0 EXIF · 0 GPS · 0 MakerNote · Harici Tesseract 5.5.5: 0 PII sızıntısı</td>
        <td class="center"><span class="badge-pass">${step3v2.summary.realImagesPass}</span></td>
      </tr>
      <tr class="total-row">
        <td colspan="2">Toplam Bağımsız Adli Denetim</td>
        <td class="center">${step3v2.summary.totalCases}</td>
        <td colspan="2">Tüm gerçek PDF ve kamera vakalarında 0 üstveri / 0 yetim nesne / 0 görsel PII sızıntısı</td>
        <td class="center">${step3v2.summary.passedCases}/${step3v2.summary.totalCases} (%${step3v2.summary.passRatePct})</td>
      </tr>
    </tbody>
  </table>
</div>

<!-- SAYFA 2 -->
<div class="page-break"></div>

<div class="header">
  <div>
    <h1>WasmDoc — Mimari Performans, Güven Aralıkları ve Sıfır Veri Çıkışı</h1>
  </div>
  <div class="meta">
    CDP Ağ Emülasyonu (Fiber · Fast 4G · Slow 4G)<br/>
    N=5 Student-t %95 GA · HAR &amp; Çevrimdışı PWA Kanıtı
  </div>
</div>

<!-- TABLO 4 -->
<div class="section">
  <div class="section-title">Tablo 4 — Mimari ve Ağ Performansı Karşılaştırması (WasmDoc vs Yerel Native C++ vs HTTP Sunucu)</div>
  <table>
    <thead>
      <tr>
        <th style="width:27%">Gerçek İş Yükü</th>
        <th class="num" style="width:9%">Girdi</th>
        <th class="num">WasmDoc (0 B)</th>
        <th class="num">Native C++</th>
        <th class="num">Wasm/Nat</th>
        <th class="num">Fiber (50/20)</th>
        <th class="num">Fast 4G (10/5)</th>
        <th class="num">Slow 4G (1.6/0.75)</th>
        <th class="center">WasmDoc Önde</th>
      </tr>
    </thead>
    <tbody>
      ${step4RowsHtml}
      <tr class="total-row">
        <td>iPhone 13 12 MP Ortalama (3 foto)</td>
        <td class="num">~4.1 MB</td>
        <td class="num">${step4.summary.iphone13WasmdocTotalMs.mean} ms</td>
        <td class="num">${step4.summary.iphone13NativeTotalMs.mean} ms</td>
        <td class="num">${step4.summary.iphone13WasmToNativeRatioMean}×</td>
        <td class="num">${step4.summary.iphone13HttpFiberTotalMs.mean} ms</td>
        <td class="num">${step4.summary.iphone13HttpFast4gTotalMs.mean} ms</td>
        <td class="num">56697.7 ms (P01)</td>
        <td class="center">Fiber+ (33.7× Slow4G)</td>
      </tr>
      <tr class="total-row">
        <td>Gerçek PDF Ortalama (4 PDF)</td>
        <td class="num">68 KB–1.09 MB</td>
        <td class="num">${step4.summary.realPdfsWasmdocTotalMs.mean} ms</td>
        <td class="num">${step4.summary.realPdfsNativeTotalMs.mean} ms</td>
        <td class="num">0.85×</td>
        <td class="num">${step4.summary.realPdfsHttpFiberTotalMs.mean} ms</td>
        <td class="num">${step4.summary.realPdfsHttpFast4gTotalMs.mean} ms</td>
        <td class="num">${step4.summary.realPdfsHttpSlow4gTotalMs.mean} ms</td>
        <td class="center">3/4 Fiber+ · 4/4 Slow4G</td>
      </tr>
      <tr class="total-row">
        <td>Toplam Ağa Yüklenen Ham Veri (8 dosya)</td>
        <td class="num">${fmtBytes(step4.summary.totalBytesUploadedByHttpPerRun)}</td>
        <td class="num best">0 B</td>
        <td class="num">0 B (yerel)</td>
        <td class="num">—</td>
        <td class="num">${fmtBytes(step4.summary.totalBytesUploadedByHttpPerRun)}</td>
        <td class="num">${fmtBytes(step4.summary.totalBytesUploadedByHttpPerRun)}</td>
        <td class="num">${fmtBytes(step4.summary.totalBytesUploadedByHttpPerRun)}</td>
        <td class="center">Zero-Upload</td>
      </tr>
    </tbody>
  </table>
  <p class="footnote">Not: 12 MP fotoğraflarda 2.59× Wasm/Native oranı Jangda vd. (USENIX ATC 2019) Chrome Wasm/Native tepe bandıyla (2.5×) uyumludur. WasmDoc dijital PDF sayfalarında gömülü PDF.js metin katmanını seçerken Native baseline tüm PDF sayfalarını raster+OCR ile işler; yoğun taralı 2s Resmî Gazete 18'de (4240.8 ms) HTTP Fiber/Fast 4G daha hızlıdır.</p>
</div>

<!-- TABLO 5 -->
<div class="section">
  <div class="section-title">Tablo 5 — Tekrarlı Ölçümler (N=5, Student-t %95 Güven Aralığı, df=4, t=2.7764)</div>
  <table>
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

<!-- TABLO 6 -->
<div class="section">
  <div class="section-title">Tablo 6 — Sıfır Veri Çıkışı (Zero-Egress .har) ve Hava Boşluklu Çevrimdışı PWA Doğrulaması</div>
  <table>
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

</body>
</html>`;

const outPdf = path.join(REPO_ROOT, 'benchmarks/results/WasmDoc_Karsilastirmali_Test_Sonuclari.pdf');
htmlToPdfWithChrome(html, outPdf);
console.log('PDF oluşturuldu:', outPdf, `(${fs.statSync(outPdf).size} B)`);
