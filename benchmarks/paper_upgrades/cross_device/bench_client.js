import {
  ensureScanEngineLoaded,
  prepareDocumentImage,
  detectDocumentCorners,
  scanAndExportDocument,
  cancelScan,
} from '../../../src/engines/scanEngine.js';
import {
  ensureOcrEngineLoaded,
  recognizeImageOcr,
  recognizePdfOcr,
  cancelOcr,
} from '../../../src/engines/ocrEngine.js';
import { detectPiiInOcrResult } from '../../../src/engines/piiDetector.js';
import { redactImageDocument, redactPdfDocument } from '../../../src/engines/redactionEngine.js';

const PRESETS = {
  'mac-m2-chrome': {
    tag: 'mac-m2-chrome',
    hardware: 'Apple M2, 8 GB RAM, macOS (ARM64)',
    nRuns: 3,
  },
  'mac-m2-safari': {
    tag: 'mac-m2-safari',
    hardware: 'Apple M2, 8 GB RAM, macOS (ARM64)',
    nRuns: 3,
  },
  'iphone13-safari': {
    tag: 'iphone13-safari',
    hardware: 'iPhone 13 (Apple A15 Bionic, 4 GB RAM, iOS)',
    nRuns: 3,
  },
  'poco-f5-pro-chrome': {
    tag: 'poco-f5-pro-chrome',
    hardware: 'POCO F5 Pro (Snapdragon 8+ Gen 1, Android)',
    nRuns: 3,
  },
  'win-r5-7500f-chrome': {
    tag: 'win-r5-7500f-chrome',
    hardware: 'Windows Desktop (Ryzen 5 7500F, 16 GB DDR5, RX 9060 XT)',
    nRuns: 3,
  },
  'win-r5-7500f-firefox': {
    tag: 'win-r5-7500f-firefox',
    hardware: 'Windows Desktop (Ryzen 5 7500F, 16 GB DDR5, RX 9060 XT)',
    nRuns: 3,
  },
  'win-r9-9955hx3d-chrome': {
    tag: 'win-r9-9955hx3d-chrome',
    hardware: 'Windows Laptop (Ryzen 9 9955HX3D, 32 GB DDR5, RTX 5070 Ti, Prize Takılı)',
    nRuns: 3,
  },
  'win-r9-9955hx3d-edge': {
    tag: 'win-r9-9955hx3d-edge',
    hardware: 'Windows Laptop (Ryzen 9 9955HX3D, 32 GB DDR5, RTX 5070 Ti, Prize Takılı)',
    nRuns: 3,
  },
  'win-r9-9955hx3d-firefox': {
    tag: 'win-r9-9955hx3d-firefox',
    hardware: 'Windows Laptop (Ryzen 9 9955HX3D, 32 GB DDR5, RTX 5070 Ti)',
    nRuns: 3,
  },
};

// Minimal valid WebAssembly binaries to probe SIMD & Relaxed-SIMD support natively
function probeWasmSimd() {
  try {
    // (module (func (result v128) i32.const 0 i8x16.splat))
    const simdBytes = new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0,
      1, 5, 1, 96, 0, 1, 123,
      3, 2, 1, 0,
      10, 8, 1, 6, 0, 65, 0, 253, 15, 11,
    ]);
    return WebAssembly.validate(simdBytes);
  } catch {
    return false;
  }
}

function probeWasmRelaxedSimd() {
  try {
    // (module (func (result v128) i32.const 1 i8x16.splat i32.const 2 i8x16.splat i8x16.relaxed_swizzle))
    const relaxedBytes = new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0,
      1, 5, 1, 96, 0, 1, 123,
      3, 2, 1, 0,
      10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11,
    ]);
    return WebAssembly.validate(relaxedBytes);
  } catch {
    return false;
  }
}

function detectBrowserGuess() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isWindows = /Windows/i.test(ua);
  const isMac = /Macintosh|Mac OS X/i.test(ua) && !isIOS;
  const isFirefox = /Firefox\//i.test(ua);
  const isChrome = /Chrome\//i.test(ua) && !/Edg\//i.test(ua);
  const isSafari = /Safari\//i.test(ua) && !/Chrome\//i.test(ua) && !/Chromium\//i.test(ua) && !/CriOS\//i.test(ua);

  if (isIOS) return 'iphone13-safari';
  if (isAndroid) return 'poco-f5-pro-chrome';
  if (isMac && isSafari) return 'mac-m2-safari';
  if (isMac && isChrome) return 'mac-m2-chrome';
  if (isWindows && isFirefox) return 'win-r5-7500f-firefox';
  if (isWindows) return 'win-r5-7500f-chrome';
  return 'custom';
}

function getMemorySnapshot() {
  const out = {
    jsHeapUsedMb: null,
    jsHeapTotalMb: null,
    jsHeapLimitMb: null,
  };
  if (performance && performance.memory) {
    out.jsHeapUsedMb = Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2));
    out.jsHeapTotalMb = Number((performance.memory.totalJSHeapSize / (1024 * 1024)).toFixed(2));
    out.jsHeapLimitMb = Number((performance.memory.jsHeapSizeLimit / (1024 * 1024)).toFixed(2));
  }
  return out;
}

function detectLoadedTesseractCore() {
  try {
    const entries = performance.getEntriesByType('resource') || [];
    const wasmEntries = entries
      .map((e) => e.name)
      .filter((name) => /tesseract-core.*\.(wasm|js)/i.test(name));
    if (wasmEntries.length === 0) return 'unknown';
    const last = wasmEntries[wasmEntries.length - 1];
    const m = last.match(/(tesseract-core[^/?#]+)/i);
    return m ? m[1] : last;
  } catch {
    return 'unknown';
  }
}

function stats(values) {
  const nums = values.filter((v) => Number.isFinite(v));
  const sorted = [...nums].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return { n: 0, mean: null, median: null, std: null, min: null, max: null };
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const variance = n > 1 ? sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (n - 1) : 0;
  return {
    n,
    mean: Number(mean.toFixed(1)),
    median: Number(median.toFixed(1)),
    std: Number(Math.sqrt(variance).toFixed(1)),
    min: Number(sorted[0].toFixed(1)),
    max: Number(sorted[n - 1].toFixed(1)),
  };
}

const elPreset = document.getElementById('devicePreset');
const elTag = document.getElementById('deviceTag');
const elHw = document.getElementById('hardwareDesc');
const elNRuns = document.getElementById('nRuns');
const elStart = document.getElementById('startBtn');
const elDownload = document.getElementById('downloadBtn');
const elResend = document.getElementById('resendBtn');
const elLog = document.getElementById('logBox');
const elProgress = document.getElementById('progressFill');
const elStatus = document.getElementById('statusBanner');
const elEnvPills = document.getElementById('envPills');
const elResultCard = document.getElementById('resultCard');
const elResultBody = document.getElementById('resultBody');
const elCollected = document.getElementById('collectedPills');

let lastPayload = null;

function log(msg) {
  const ts = new Date().toLocaleTimeString('tr-TR');
  elLog.textContent += `\n[${ts}] ${msg}`;
  elLog.scrollTop = elLog.scrollHeight;
}

function setProgress(pct) {
  elProgress.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

function setStatus(kind, msg) {
  elStatus.className = `status-banner ${kind}`;
  elStatus.textContent = msg;
}

const envInfo = {
  userAgent: navigator.userAgent,
  platform: navigator.platform || null,
  language: navigator.language || null,
  hardwareConcurrency: navigator.hardwareConcurrency || null,
  deviceMemoryGb: navigator.deviceMemory || null,
  screen: `${window.screen?.width || 0}x${window.screen?.height || 0}@${window.devicePixelRatio || 1}x`,
  origin: window.location.origin,
  isSecureContext: Boolean(window.isSecureContext),
  crossOriginIsolated: Boolean(window.crossOriginIsolated),
  sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
  wasmSupported: typeof WebAssembly === 'object',
  wasmSimdSupported: probeWasmSimd(),
  wasmRelaxedSimdSupported: probeWasmRelaxedSimd(),
  serviceWorkerSupported: 'serviceWorker' in navigator,
};

function renderEnvPills() {
  const pills = [
    ['HTTPS / Secure', envInfo.isSecureContext ? 'Evet' : 'Hayır', envInfo.isSecureContext ? 'ok' : 'err'],
    ['COI (COOP/COEP)', envInfo.crossOriginIsolated ? 'true' : 'false', envInfo.crossOriginIsolated ? 'ok' : 'warn'],
    ['SharedArrayBuffer', envInfo.sharedArrayBuffer ? 'Var' : 'Yok', envInfo.sharedArrayBuffer ? 'ok' : 'warn'],
    ['Wasm SIMD', envInfo.wasmSimdSupported ? 'Var' : 'Yok', envInfo.wasmSimdSupported ? 'ok' : 'warn'],
    ['Relaxed SIMD', envInfo.wasmRelaxedSimdSupported ? 'Var' : 'Yok', envInfo.wasmRelaxedSimdSupported ? 'ok' : ''],
    ['CPU Çekirdek', String(envInfo.hardwareConcurrency || '?'), ''],
  ];
  elEnvPills.innerHTML = pills
    .map(([k, v, cls]) => `<span class="pill ${cls}">${k}: ${v}</span>`)
    .join('');
}

async function refreshCollected() {
  try {
    const res = await fetch('/api/collected');
    const data = await res.json();
    if (!data.files || data.files.length === 0) {
      elCollected.innerHTML = '<span class="pill">Henüz kaydedilmiş cihaz yok.</span>';
      return;
    }
    elCollected.innerHTML = data.files
      .map((f) => `<span class="pill ok">✓ ${f.tag} (${f.nRuns} koşu)</span>`)
      .join('');
  } catch {
    elCollected.innerHTML = '<span class="pill warn">Sunucu listesi okunamadı</span>';
  }
}

function applyPreset(key) {
  const p = PRESETS[key];
  if (!p) return;
  elTag.value = p.tag;
  elHw.value = p.hardware;
  elNRuns.value = String(p.nRuns);
}

elPreset.addEventListener('change', () => applyPreset(elPreset.value));

// Auto-detect sensible preset on load
const guessed = detectBrowserGuess();
elPreset.value = guessed;
if (PRESETS[guessed]) applyPreset(guessed);
renderEnvPills();
refreshCollected();

async function submitPayload(payload) {
  try {
    const res = await fetch('/api/bench-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || `HTTP ${res.status}`);
    setStatus('ok', `Tamamlandı ve Mac sunucusuna kaydedildi: ${out.savedFile}`);
    log(`Sunucu kaydı başarılı -> ${out.savedFile}`);
    await refreshCollected();
    return true;
  } catch (err) {
    setStatus('err', `Test bitti fakat sunucuya gönderilemedi (${err.message}). "JSON İndir" ile kaydedebilirsiniz.`);
    log(`Sunucu gönderim hatası: ${err.message}`);
    return false;
  }
}

async function runBenchmark() {
  const tag = (elTag.value || 'unknown-device').trim().replace(/[^a-zA-Z0-9._-]/g, '-');
  const hardwareDesc = (elHw.value || '').trim();
  const nRuns = Number(elNRuns.value) || 3;

  elStart.disabled = true;
  elDownload.disabled = true;
  elResend.disabled = true;
  elResultCard.style.display = 'none';
  elStatus.className = 'status-banner';
  elLog.textContent = `Başlatılıyor -> Etiket: ${tag} | Donanım: ${hardwareDesc} | Tekrar: N=${nRuns}`;
  setProgress(3);

  try {
    // 0. Preload all 3 real benchmark files into memory BEFORE timing compute
    log('Adım 0/5: 3 gerçek test dosyası yerel belleğe indiriliyor (işlem süresine dahil değil)...');
    const tFetch0 = performance.now();
    const [rImg, rDoc, rRg] = await Promise.all([
      fetch('/bench-fixtures/p01'),
      fetch('/bench-fixtures/doclaynet'),
      fetch('/bench-fixtures/rghybrid'),
    ]);
    if (!rImg.ok || !rDoc.ok || !rRg.ok) {
      throw new Error(`Fixture yükleme hatası: ${rImg.status}/${rDoc.status}/${rRg.status}`);
    }
    const [bImg, bDoc, bRg] = await Promise.all([
      rImg.arrayBuffer(),
      rDoc.arrayBuffer(),
      rRg.arrayBuffer(),
    ]);
    const fImg = new File([bImg], 'P01_normal.jpg', { type: 'image/jpeg' });
    const fDoc = new File([bDoc], 'doclaynet_01_financial_reports_off0.pdf', { type: 'application/pdf' });
    const fRg = new File([bRg], 'rg_18_20260122-9.pdf', { type: 'application/pdf' });
    const fixturePreloadMs = Number((performance.now() - tFetch0).toFixed(1));
    log(
      `Dosyalar bellekte (${fixturePreloadMs} ms): P01=${(fImg.size / 1e6).toFixed(2)} MB, DocLayNet=${Math.round(
        fDoc.size / 1000
      )} KB, RG18=${(fRg.size / 1e6).toFixed(2)} MB`
    );
    setProgress(12);

    const memBaseline = getMemorySnapshot();

    // 1. Cold Engine Init (ensure clean workers first)
    await cancelOcr();
    cancelScan();

    log('Adım 1/5: Soğuk OpenCV.wasm yükleme + ilk köşe tespiti ölçülüyor...');
    const tCv0 = performance.now();
    await ensureScanEngineLoaded();
    const prepCold = await prepareDocumentImage(fImg);
    const detCold = await detectDocumentCorners(prepCold);
    const coldOpenCvAndFirstDetectMs = Number((performance.now() - tCv0).toFixed(1));
    log(`OpenCV.wasm soğuk hazır: ${coldOpenCvAndFirstDetectMs} ms (yöntem=${detCold.method}, tespit=${detCold.detected})`);
    setProgress(24);

    log('Adım 2/5: Soğuk Tesseract.wasm (tur) başlatılıyor...');
    const tOcr0 = performance.now();
    await ensureOcrEngineLoaded({ lang: 'tur' });
    const coldTesseractTurInitMs = Number((performance.now() - tOcr0).toFixed(1));
    const tesseractCoreDetected = detectLoadedTesseractCore();
    log(`Tesseract.wasm (tur) soğuk hazır: ${coldTesseractTurInitMs} ms (çekirdek=${tesseractCoreDetected})`);
    setProgress(35);

    // 2. Warmup (1 unmeasured run per workload so JIT/Wasm & PDF.js worker cache warm up)
    log('Adım 3/5: Isınma turu (1 ölçülmemiş tam koşu — JIT/Wasm ve PDF.js önbellek)...');
    {
      const scW = await scanAndExportDocument(
        { rgba: prepCold.rgba, width: prepCold.width, height: prepCold.height, fileName: 'P01_normal.jpg' },
        detCold.corners,
        { enhanceMode: 'scan_color', outputFormat: 'png' }
      );
      await recognizeImageOcr(scW.blob, { lang: 'tur' });
      const pdfW = await recognizePdfOcr(fDoc, { lang: 'tur', pdfScale: 2.0, renderFirstPagePreview: false });
      await redactPdfDocument(fDoc, pdfW.pages, [], { style: 'black', pdfScale: 2.0 });
    }
    log('Isınma tamamlandı.');
    setProgress(48);

    // 3. Measured warm steady-state runs (exact Step 5 workloads)
    const runsW1 = [];
    const runsW2 = [];
    const runsW3 = [];

    for (let r = 1; r <= nRuns; r += 1) {
      log(`Adım 4/5 [Koşu ${r}/${nRuns}]: W1 — 12 MP iPhone 13 tam boru hattı (OpenCV+OCR+PII+Redaksiyon)...`);
      {
        const t0 = performance.now();
        const prep = await prepareDocumentImage(fImg);
        const det = await detectDocumentCorners(prep);
        const tDet = performance.now() - t0;

        const tWarp0 = performance.now();
        const scanned = await scanAndExportDocument(
          { rgba: prep.rgba, width: prep.width, height: prep.height, fileName: 'P01_normal.jpg' },
          det.corners,
          { enhanceMode: 'scan_color', outputFormat: 'png' }
        );
        const tWarp = performance.now() - tWarp0;

        const tO0 = performance.now();
        const ocrRes = await recognizeImageOcr(scanned.blob, { lang: 'tur' });
        const tO = performance.now() - tO0;

        const tP0 = performance.now();
        const piiRes = detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const tP = performance.now() - tP0;

        const tR0 = performance.now();
        const redRes = await redactImageDocument(scanned.blob, piiRes.findings, {
          sourceWidth: ocrRes.pages[0].width,
          sourceHeight: ocrRes.pages[0].height,
          fileName: 'P01_normal.jpg',
          style: 'black',
          outputFormat: 'png',
        });
        const tR = performance.now() - tR0;

        const totalMs = Number((performance.now() - t0).toFixed(1));
        runsW1.push({
          run: r,
          totalMs,
          detectMs: Number(tDet.toFixed(1)),
          warpMs: Number(tWarp.toFixed(1)),
          ocrMs: Number(tO.toFixed(1)),
          piiMs: Number(tP.toFixed(2)),
          redactMs: Number(tR.toFixed(1)),
          findings: piiRes.findings.length,
          outputBytes: redRes.blob.size,
          memory: getMemorySnapshot(),
        });
        log(`  -> W1 [${r}/${nRuns}]: ${totalMs} ms (detect=${tDet.toFixed(0)}, ocr=${tO.toFixed(0)}, pii=${piiRes.findings.length})`);
      }

      log(`Adım 4/5 [Koşu ${r}/${nRuns}]: W2 — DocLayNet-v1.2 dijital PDF (1 sayfa)...`);
      {
        const t0 = performance.now();
        const ocrRes = await recognizePdfOcr(fDoc, {
          lang: 'tur',
          pdfScale: 2.0,
          renderFirstPagePreview: false,
        });
        const tExt = performance.now() - t0;

        const tP0 = performance.now();
        const piiRes = detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const tP = performance.now() - tP0;

        const tR0 = performance.now();
        const redRes = await redactPdfDocument(fDoc, ocrRes.pages, piiRes.findings, {
          style: 'black',
          pdfScale: 2.0,
        });
        const tR = performance.now() - tR0;

        const totalMs = Number((performance.now() - t0).toFixed(1));
        runsW2.push({
          run: r,
          totalMs,
          extractMs: Number(tExt.toFixed(1)),
          piiMs: Number(tP.toFixed(2)),
          redactMs: Number(tR.toFixed(1)),
          sourceSummary: ocrRes.sourceSummary,
          findings: piiRes.findings.length,
          outputBytes: redRes.blob.size,
        });
        log(`  -> W2 [${r}/${nRuns}]: ${totalMs} ms (extract=${tExt.toFixed(0)}, redact=${tR.toFixed(0)})`);
      }

      log(`Adım 4/5 [Koşu ${r}/${nRuns}]: W3 — Resmî Gazete 2026 hibrit PDF (2 sayfa, 1.09 MB)...`);
      {
        const t0 = performance.now();
        const ocrRes = await recognizePdfOcr(fRg, {
          lang: 'tur',
          pdfScale: 2.0,
          renderFirstPagePreview: false,
        });
        const tExt = performance.now() - t0;

        const tP0 = performance.now();
        const piiRes = detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const tP = performance.now() - tP0;

        const tR0 = performance.now();
        const redRes = await redactPdfDocument(fRg, ocrRes.pages, piiRes.findings, {
          style: 'black',
          pdfScale: 2.0,
        });
        const tR = performance.now() - tR0;

        const totalMs = Number((performance.now() - t0).toFixed(1));
        runsW3.push({
          run: r,
          totalMs,
          extractMs: Number(tExt.toFixed(1)),
          piiMs: Number(tP.toFixed(2)),
          redactMs: Number(tR.toFixed(1)),
          sourceSummary: ocrRes.sourceSummary,
          findings: piiRes.findings.length,
          outputBytes: redRes.blob.size,
        });
        log(`  -> W3 [${r}/${nRuns}]: ${totalMs} ms (extract=${tExt.toFixed(0)}, redact=${tR.toFixed(0)})`);
      }

      setProgress(48 + Math.round((r / nRuns) * 44));
    }

    const memPeakBeforeRelease = getMemorySnapshot();
    log('Adım 5/5: Wasm worker temizliği yapılıyor...');
    await cancelOcr();
    cancelScan();
    const memPostRelease = getMemorySnapshot();
    setProgress(96);

    const summary = {
      coldOpenCvAndFirstDetectMs,
      coldTesseractTurInitMs,
      tesseractCoreDetected: detectLoadedTesseractCore() || tesseractCoreDetected,
      w1_iphone13_12mp_full: {
        totalMs: stats(runsW1.map((x) => x.totalMs)),
        detectMs: stats(runsW1.map((x) => x.detectMs)),
        warpMs: stats(runsW1.map((x) => x.warpMs)),
        ocrMs: stats(runsW1.map((x) => x.ocrMs)),
        piiMs: stats(runsW1.map((x) => x.piiMs)),
        redactMs: stats(runsW1.map((x) => x.redactMs)),
        findings: runsW1[0]?.findings ?? null,
        outputBytes: runsW1[0]?.outputBytes ?? null,
      },
      w2_doclaynet_digital_pdf: {
        totalMs: stats(runsW2.map((x) => x.totalMs)),
        extractMs: stats(runsW2.map((x) => x.extractMs)),
        redactMs: stats(runsW2.map((x) => x.redactMs)),
        sourceSummary: runsW2[0]?.sourceSummary ?? null,
        findings: runsW2[0]?.findings ?? null,
        outputBytes: runsW2[0]?.outputBytes ?? null,
      },
      w3_resmigazete_hybrid_pdf: {
        totalMs: stats(runsW3.map((x) => x.totalMs)),
        extractMs: stats(runsW3.map((x) => x.extractMs)),
        redactMs: stats(runsW3.map((x) => x.redactMs)),
        sourceSummary: runsW3[0]?.sourceSummary ?? null,
        findings: runsW3[0]?.findings ?? null,
        outputBytes: runsW3[0]?.outputBytes ?? null,
      },
    };

    const payload = {
      schemaVersion: '1.0',
      recordedAt: new Date().toISOString(),
      deviceTag: tag,
      hardwareDesc,
      nRuns,
      fixturePreloadMs,
      environment: {
        ...envInfo,
        tesseractCoreDetected: summary.tesseractCoreDetected,
      },
      memory: {
        baseline: memBaseline,
        peakBeforeRelease: memPeakBeforeRelease,
        postRelease: memPostRelease,
      },
      summary,
      rawRuns: {
        w1_iphone13_12mp_full: runsW1,
        w2_doclaynet_digital_pdf: runsW2,
        w3_resmigazete_hybrid_pdf: runsW3,
      },
    };

    lastPayload = payload;
    renderResultTable(summary);
    setProgress(100);
    elDownload.disabled = false;
    elResend.disabled = false;
    await submitPayload(payload);
  } catch (err) {
    log(`HATA: ${err?.stack || err?.message || err}`);
    setStatus('err', `Hata oluştu: ${err?.message || err}`);
  } finally {
    elStart.disabled = false;
  }
}

function renderResultTable(summary) {
  const rows = [
    ['Soğuk OpenCV.wasm + ilk köşe', summary.coldOpenCvAndFirstDetectMs, '—', '—', 'OK'],
    ['Soğuk Tesseract.wasm (tur)', summary.coldTesseractTurInitMs, '—', '—', summary.tesseractCoreDetected],
    [
      'W1: 12 MP iPhone 13 Tam Boru Hattı',
      summary.w1_iphone13_12mp_full.totalMs.median,
      summary.w1_iphone13_12mp_full.totalMs.mean,
      summary.w1_iphone13_12mp_full.totalMs.std,
      `${summary.w1_iphone13_12mp_full.findings} PII`,
    ],
    [
      'W2: DocLayNet Dijital PDF (1s)',
      summary.w2_doclaynet_digital_pdf.totalMs.median,
      summary.w2_doclaynet_digital_pdf.totalMs.mean,
      summary.w2_doclaynet_digital_pdf.totalMs.std,
      `${summary.w2_doclaynet_digital_pdf.findings} PII`,
    ],
    [
      'W3: Resmî Gazete Hibrit PDF (2s)',
      summary.w3_resmigazete_hybrid_pdf.totalMs.median,
      summary.w3_resmigazete_hybrid_pdf.totalMs.mean,
      summary.w3_resmigazete_hybrid_pdf.totalMs.std,
      `${Math.round((summary.w3_resmigazete_hybrid_pdf.outputBytes || 0) / 1000)} KB PDF`,
    ],
  ];
  elResultBody.innerHTML = rows
    .map(
      ([name, med, mean, sd, note]) =>
        `<tr><td>${name}</td><td class="num"><strong>${med}</strong></td><td class="num">${mean}</td><td class="num">${sd}</td><td class="num">${note}</td></tr>`
    )
    .join('');
  elResultCard.style.display = 'block';
}

elStart.addEventListener('click', runBenchmark);
elDownload.addEventListener('click', () => {
  if (!lastPayload) return;
  const blob = new Blob([JSON.stringify(lastPayload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${lastPayload.deviceTag}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
});
elResend.addEventListener('click', () => {
  if (lastPayload) submitPayload(lastPayload);
});
