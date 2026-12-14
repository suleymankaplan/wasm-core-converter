#!/usr/bin/env node
/**
 * Faz 6 — Otomatik Playwright + Chrome DevTools Protocol (CDP) Tarayıcı Kıyaslama Koşucusu.
 *
 * Üretim derlemesini (`dist/` + gerçek `sw.js` + COOP/COEP/CORP) yerel `vite preview` üzerinden sunar;
 * gerçek Google Chrome içinde:
 *  1. Soğuk açılış, COOP/COEP + SharedArrayBuffer ve `document_suite` (~27 MB) çevrimdışı önbellekleme süresini ölçer.
 *  2. Gerçek Uçak Modu'nu (`context.setOffline(true)`) açıp sayfayı çevrimdışı yeniler (Offline Boot doğrulaması).
 *  3. 24 sentetik KVKK belgesinin tamamını (Sınıf A–E) TAMAMEN ÇEVRİMDIŞI olarak Belge Stüdyosu'ndan geçirir:
 *     - Aşama bazlı gecikme (ms), JS Heap tepe bellek (MB), CDP TaskDuration / CPU kullanımı (%)
 *     - Kenar tespit başarısı (Gagan vd., 2026), CER/WER (Chen vd., 2025)
 *     - PII Precision/Recall/F1/Over-redaction (Thetbanthad vd., 2025 & Mishra vd., 2025)
 *     - EXIF/GPS ve PDF /Info + XMP + /ObjStm + %%EOF arındırma doğrulaması (Soni 2025; Abo Hasan vd., 2026)
 *  4. Dönüştürücü üzerinden PDF rewrite vs flatten, JPG->JPG EXIF temizliği ve FFmpeg.wasm MT medya arındırmasını ölçer.
 *  5. Tüm oturum boyunca 0 bayt harici/CDN ağ trafiği ve 0 konsol hatası denetimi yapar.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { evaluateOcrAccuracy, levenshteinDistance } from '../src/utils/ocrMetrics.js';
import { detectPiiInText } from '../src/engines/piiDetector.js';
import { evaluatePiiDetection, normalizePiiComparisonValue } from '../src/utils/piiMetrics.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATASET_DIR = path.join(__dirname, 'dataset');
const RESULTS_DIR = path.join(__dirname, 'results');

const PORT = Number(process.env.BENCH_PORT || 4189);
const ORIGIN = `http://localhost:${PORT}`;
const BASE_URL = `${ORIGIN}/wasm-core-converter`;

function findChromeExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error('Chrome/Chromium executable not found. Set CHROME_PATH env variable.');
  }
  return found;
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not become ready at ${url}`);
}

async function getCdpMetrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const map = {};
  for (const m of metrics) {
    map[m.name] = m.value;
  }
  return {
    jsHeapUsedMb: Math.round(((map.JSHeapUsedSize || 0) / (1024 * 1024)) * 100) / 100,
    jsHeapTotalMb: Math.round(((map.JSHeapTotalSize || 0) / (1024 * 1024)) * 100) / 100,
    taskDurationMs: Math.round((map.TaskDuration || 0) * 1000 * 100) / 100,
    scriptDurationMs: Math.round((map.ScriptDuration || 0) * 1000 * 100) / 100,
    layoutDurationMs: Math.round((map.LayoutDuration || 0) * 1000 * 100) / 100,
  };
}

/**
 * Kutu/redaksiyon düzeyi PII eşleştirici (Thetbanthad vd., 2025 uyumlu):
 * OCR kaynaklı 1-2 karakterlik sembol/harf hatası olsa dahi (ör. `@` -> `(D` veya `ı` -> `i`)
 * aynı sayfa ve aynı kategoride yüksek benzerlikle tespit edilip karartılan PII'ı TP sayar.
 */
function evaluateEntityRedactionPii(groundTruth, predicted, totalDocTokens) {
  const matchedGt = new Set();
  const matchedPred = new Set();

  const entityMatches = (gt, pred) => {
    if (gt.category !== pred.category) return false;
    if (
      Number.isFinite(gt.pageNumber) &&
      Number.isFinite(pred.pageNumber) &&
      gt.pageNumber !== pred.pageNumber
    ) {
      return false;
    }
    const a = normalizePiiComparisonValue(gt.value, gt.category);
    const b = normalizePiiComparisonValue(pred.value, pred.category);
    if (!a || !b) return false;
    if (a === b) return true;
    if (gt.category === 'PHONE' && a.length >= 10 && b.length >= 10 && a.slice(-10) === b.slice(-10)) {
      return true;
    }
    if (gt.category === 'EMAIL') {
      // OCR '@' sembolünü bozsa bile domain veya local kısım örtüşüyorsa aynı e-posta kutusu redakte edilmiştir
      const [localA, domA] = a.split('@');
      if (domA && b.includes(domA)) return true;
      if (localA && localA.length >= 5 && b.includes(localA.slice(0, 6))) return true;
    }
    const maxLen = Math.max(a.length, b.length);
    const dist = levenshteinDistance(Array.from(a), Array.from(b));
    const sim = maxLen > 0 ? 1 - dist / maxLen : 0;
    return sim >= 0.72;
  };

  const byCategory = {};
  const ensureCat = (cat) => {
    if (!byCategory[cat]) byCategory[cat] = { tp: 0, fp: 0, fn: 0 };
    return byCategory[cat];
  };

  for (let pIdx = 0; pIdx < predicted.length; pIdx += 1) {
    for (let gIdx = 0; gIdx < groundTruth.length; gIdx += 1) {
      if (matchedGt.has(gIdx)) continue;
      if (entityMatches(groundTruth[gIdx], predicted[pIdx])) {
        matchedGt.add(gIdx);
        matchedPred.add(pIdx);
        ensureCat(groundTruth[gIdx].category).tp += 1;
        break;
      }
    }
  }
  for (let pIdx = 0; pIdx < predicted.length; pIdx += 1) {
    if (!matchedPred.has(pIdx)) ensureCat(predicted[pIdx].category).fp += 1;
  }
  for (let gIdx = 0; gIdx < groundTruth.length; gIdx += 1) {
    if (!matchedGt.has(gIdx)) ensureCat(groundTruth[gIdx].category).fn += 1;
  }

  const tp = matchedPred.size;
  const fp = predicted.length - tp;
  const fn = groundTruth.length - matchedGt.size;
  const precision = tp + fp === 0 ? (fn === 0 ? 1 : 0) : tp / (tp + fp);
  const recall = tp + fn === 0 ? (fp === 0 ? 1 : 0) : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const nonPiiTokens = Math.max(1, totalDocTokens - groundTruth.length);
  const overRedactionRate = fp === 0 ? 0 : Math.min(1, fp / nonPiiTokens);

  return {
    tp,
    fp,
    fn,
    precisionPercent: Math.round(precision * 10000) / 100,
    recallPercent: Math.round(recall * 10000) / 100,
    f1Percent: Math.round(f1 * 10000) / 100,
    overRedactionPercent: Math.round(overRedactionRate * 10000) / 100,
    byCategory,
  };
}

function parsePerPagePiiFromText(fullText, pageCount) {
  if (pageCount <= 1) {
    return detectPiiInText(fullText, { includeContextual: true }).map((item) => ({
      category: item.category,
      value: item.value,
      pageNumber: 1,
      method: item.method,
    }));
  }
  // ocrEngine çok sayfalı çıktıda sayfaları `--- Sayfa N ---` başlığıyla birleştirir
  const chunks = fullText.split(/---\s*Sayfa\s+(\d+)\s*---/g);
  if (chunks.length >= 3) {
    const out = [];
    for (let i = 1; i < chunks.length; i += 2) {
      const pageNum = Number(chunks[i]) || 1;
      const pageText = chunks[i + 1] || '';
      const found = detectPiiInText(pageText, { includeContextual: true });
      for (const item of found) {
        out.push({
          category: item.category,
          value: item.value,
          pageNumber: pageNum,
          method: item.method,
        });
      }
    }
    return out;
  }
  return detectPiiInText(fullText, { includeContextual: true }).map((item) => ({
    category: item.category,
    value: item.value,
    pageNumber: 1,
    method: item.method,
  }));
}

async function run() {
  const manifestPath = path.join(DATASET_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('Dataset manifest not found. Run `node benchmarks/generate_dataset.mjs` first.');
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  fs.mkdirSync(RESULTS_DIR, { recursive: true });

  const distSw = path.join(ROOT_DIR, 'dist', 'sw.js');
  if (!fs.existsSync(distSw)) {
    throw new Error('Production build missing (`dist/sw.js`). Run `npm run build` first.');
  }

  const serverProc = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser = null;
  try {
    await waitForServer(`${BASE_URL}/`);

    const chromePath = findChromeExecutable();
    browser = await chromium.launch({
      executablePath: chromePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--enable-precise-memory-info',
      ],
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');

    const networkLog = {
      totalRequests: 0,
      localRequests: 0,
      externalRequests: [],
      externalBytesUploaded: 0,
    };
    const consoleErrors = [];
    const pageErrors = [];

    page.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('data:') || url.startsWith('blob:')) return;
      networkLog.totalRequests += 1;
      if (url.startsWith(ORIGIN)) {
        networkLog.localRequests += 1;
      } else {
        const postData = req.postDataBuffer();
        networkLog.externalBytesUploaded += postData ? postData.length : 0;
        networkLog.externalRequests.push({ url, method: req.method() });
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    // =========================================================================
    // PHASE 0: Cold Load + Service Worker + Document Suite Offline Caching + Airplane Mode
    // =========================================================================
    const coldStart = performance.now();
    await page.goto(`${BASE_URL}/belge-isleme`, { waitUntil: 'networkidle' });
    const coldLoadMs = Math.round((performance.now() - coldStart) * 100) / 100;

    // Wait for SW registration & controller activation
    await page.waitForFunction(
      () => Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
      { timeout: 20000 }
    );
    await page.waitForSelector('.offline-ready-badge', { timeout: 15000 });

    const envInfo = await page.evaluate(async () => {
      const estimate = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
      return {
        userAgent: navigator.userAgent,
        crossOriginIsolated: Boolean(window.crossOriginIsolated),
        sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
        hardwareConcurrency: navigator.hardwareConcurrency || null,
        swControlled: Boolean(navigator.serviceWorker?.controller),
        initialStorageUsageBytes: estimate?.usage || 0,
      };
    });

    // Cache modular `document_suite` (~27 MB: PDF + OpenCV + Tesseract SIMD + TR/EN) via Offline Manager UI
    const cacheStart = performance.now();
    await page.locator('.offline-ready-badge').click();
    await page.waitForSelector('.pwa-pack-drawer', { timeout: 10000 });
    const docSuiteBtn = page.locator('.pwa-pack-drawer button', { hasText: 'Belge Paketini İndir' });
    if ((await docSuiteBtn.count()) > 0) {
      await docSuiteBtn.click();
      await page.waitForFunction(
        () => {
          const btn = Array.from(document.querySelectorAll('.pwa-pack-drawer button')).find((b) =>
            b.textContent?.includes('Belge Paketini İndir')
          );
          return !btn;
        },
        { timeout: 60000 }
      );
    }
    const offlineCacheMs = Math.round((performance.now() - cacheStart) * 100) / 100;
    const postCacheStorage = await page.evaluate(async () => {
      const estimate = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
      return { usageBytes: estimate?.usage || 0, quotaBytes: estimate?.quota || 0 };
    });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.pwa-pack-drawer', { state: 'detached', timeout: 5000 });

    // TRUE AIRPLANE MODE VERIFICATION (Malanin 2025 / Muppaneni 2024 / Hossain 2026)
    await context.setOffline(true);
    const offlineReloadStart = performance.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#studio-heading', { timeout: 15000 });
    const offlineReloadMs = Math.round((performance.now() - offlineReloadStart) * 100) / 100;
    const offlineBadgeText = await page.locator('.offline-ready-badge').textContent();

    const offlineVerification = {
      coldLoadMs,
      documentSuiteCacheMs: offlineCacheMs,
      offlineReloadMs,
      offlineReloadPassed: true,
      offlineBadgeText: (offlineBadgeText || '').trim(),
      storageUsageMb: Math.round((postCacheStorage.usageBytes / (1024 * 1024)) * 100) / 100,
    };

    // =========================================================================
    // PHASE 1: Run ALL 24 Document Benchmark Files COMPLETELY OFFLINE
    // =========================================================================
    const docDocs = manifest.documents.filter((d) => d.docClass !== 'F_media_mp4');
    const documentResults = [];

    for (let idx = 0; idx < docDocs.length; idx += 1) {
      const doc = docDocs[idx];
      const filePath = path.join(DATASET_DIR, doc.fileName);
      const isPdf = doc.mimeType === 'application/pdf';

      // Clear telemetry buffer before each document
      await page.evaluate(() => window.__WASMDOC_TELEMETRY__?.clear?.());

      const cdpBefore = await getCdpMetrics(cdp);
      const wallStart = performance.now();

      // Upload document into Document Studio
      await page.locator('.studio-container input[type="file"]').first().setInputFiles(filePath);

      // Wait for Input Metadata Audit to finish
      await page.waitForSelector('.studio-workspace .audit-card:not(.audit-loading)', {
        timeout: 20000,
      });

      const inputAuditInfo = await page.evaluate(() => {
        const card = document.querySelector('.studio-workspace .audit-card');
        if (!card) return null;
        const badge = card.querySelector('.audit-risk-badge')?.textContent?.trim() || '';
        const riskCode = badge.split('·')[0]?.trim() || 'R0';
        const hasGps = Boolean(card.querySelector('.audit-chip-danger'));
        const statsText = card.querySelector('.audit-stats')?.textContent || '';
        const findMatch = statsText.match(/(\d+)\s+üst veri/);
        const eofMatch = statsText.match(/(\d+)\s+%%EOF/);
        return {
          riskCode,
          totalFindings: findMatch ? Number(findMatch[1]) : 0,
          hasGps,
          eofCount: eofMatch ? Number(eofMatch[1]) : 0,
        };
      });

      let cornerInfo = null;
      let ocrSourceLabel = '';
      let avgOcrConfidence = 0;
      let ocrWordCount = 0;
      let extractedText = '';
      let redactionBoxCount = 0;
      let redactionOutputBytes = 0;
      let outputAuditInfo = null;

      if (!isPdf) {
        // Wait for OpenCV corner detection to complete
        await page.waitForFunction(
          () => {
            const el = document.querySelector('.studio-detection-status');
            return Boolean(el && el.querySelector('strong'));
          },
          { timeout: 30000 }
        );

        cornerInfo = await page.evaluate(() => {
          const el = document.querySelector('.studio-detection-status');
          const text = el?.textContent || '';
          const method = el?.querySelector('strong')?.textContent?.trim() || '';
          const confMatch = text.match(/Güven:\s*%(\d+)/);
          const msMatch = text.match(/(\d+)\s*ms/);
          return {
            method,
            detected: !method.includes('Varsayılan'),
            confidencePercent: confMatch ? Number(confMatch[1]) : 0,
            detectionMs: msMatch ? Number(msMatch[1]) : 0,
          };
        });

        if (doc.aspectMode && doc.aspectMode !== 'auto') {
          await page.selectOption('#scan-aspect-mode', doc.aspectMode);
        }

        // Run One-Click Unified Pipeline (Scan -> Verify -> OCR -> PII Detect)
        await page.locator('.pipeline-auto-button').click();
        await page.waitForSelector('#ocr-output-textarea', { timeout: 60000 });
        await page.waitForSelector('.redaction-panel', { timeout: 30000 });
      } else {
        // Digital or Scanned PDF -> Run Hybrid OCR
        await page.locator('.ocr-panel .convert-button').click();
        await page.waitForSelector('#ocr-output-textarea', { timeout: 60000 });
        await page.waitForSelector('.redaction-panel', { timeout: 30000 });
      }

      const ocrSummary = await page.evaluate(() => {
        const text = document.querySelector('#ocr-output-textarea')?.value || '';
        const badges = Array.from(document.querySelectorAll('.ocr-result-badges .badge')).map(
          (b) => b.textContent?.trim() || ''
        );
        const source = badges[0] || '';
        const wordBadge = badges.find((b) => b.includes('kelime')) || '';
        const confBadge = badges.find((b) => b.includes('Güven')) || '';
        const domFindingsCount = document.querySelectorAll('.redaction-findings-list .redaction-finding-row').length;
        return {
          text,
          source,
          wordCount: Number((wordBadge.match(/(\d+)/) || [])[1] || 0),
          confidence: Number((confBadge.match(/%(\d+(?:\.\d+)?)/) || [])[1] || 0),
          domFindingsCount,
        };
      });

      extractedText = ocrSummary.text;
      ocrSourceLabel = ocrSummary.source;
      ocrWordCount = ocrSummary.wordCount;
      avgOcrConfidence = ocrSummary.confidence;

      // Apply permanent irreversible redaction whenever findings exist (or inspect scan output verification for zero-PII images)
      if (ocrSummary.domFindingsCount > 0) {
        await page.locator('.redaction-panel .action-buttons .convert-button').click();
        await page.waitForSelector('.redaction-result-card', { timeout: 60000 });

        const redactionInfo = await page.evaluate(() => {
          const card = document.querySelector('.redaction-result-card');
          const badgeText = card?.querySelector('.output-preview-meta .badge')?.textContent || '';
          const boxMatch = badgeText.match(/(\d+)\s+kutu/);
          const verCard = card?.querySelector('.verification-card');
          const verDelta = verCard?.querySelector('.verification-delta')?.textContent?.trim() || '';
          const verSummary = verCard?.querySelector('.verification-summary-text')?.textContent || '';
          const eofMatch = verSummary.match(/Çıktı PDF:\s*(\d+)\s*%%EOF/);
          const verifiedClean = Boolean(verCard?.classList.contains('verification-clean'));
          return {
            redactedBoxCount: boxMatch ? Number(boxMatch[1]) : 0,
            verifiedClean,
            riskDelta: verDelta,
            outputEofCount: eofMatch ? Number(eofMatch[1]) : null,
          };
        });
        redactionBoxCount = redactionInfo.redactedBoxCount;
        outputAuditInfo = redactionInfo;
      } else if (!isPdf) {
        outputAuditInfo = await page.evaluate(() => {
          const card = document.querySelector('.studio-result-card');
          const verCard = card?.querySelector('.verification-card');
          const verDelta = verCard?.querySelector('.verification-delta')?.textContent?.trim() || '';
          const verSummary = verCard?.querySelector('.verification-summary-text')?.textContent || '';
          const eofMatch = verSummary.match(/Çıktı PDF:\s*(\d+)\s*%%EOF/);
          return {
            redactedBoxCount: 0,
            verifiedClean: Boolean(verCard?.classList.contains('verification-clean')),
            riskDelta: verDelta,
            outputEofCount: eofMatch ? Number(eofMatch[1]) : null,
          };
        });
      }

      const wallMs = Math.round((performance.now() - wallStart) * 100) / 100;
      const cdpAfter = await getCdpMetrics(cdp);
      const telemetryRecords = await page.evaluate(
        () => window.__WASMDOC_TELEMETRY__?.getRecords?.() || []
      );

      // Extract stage timings from telemetry records
      const stageDurations = {};
      let peakHeapMb = cdpAfter.jsHeapUsedMb;
      for (const rec of telemetryRecords) {
        if (rec.memory?.heapPeakMb && rec.memory.heapPeakMb > peakHeapMb) {
          peakHeapMb = rec.memory.heapPeakMb;
        }
        if (rec.operation === 'pii_redact') {
          redactionOutputBytes = rec.outputSizeBytes || 0;
        }
        for (const st of rec.stages || []) {
          stageDurations[st.name] = Math.round(((stageDurations[st.name] || 0) + (st.durationMs || 0)) * 100) / 100;
        }
      }

      const deltaTaskMs = Math.max(0, Math.round((cdpAfter.taskDurationMs - cdpBefore.taskDurationMs) * 100) / 100);
      const mainThreadCpuPct = wallMs > 0 ? Math.min(100, Math.round((deltaTaskMs / wallMs) * 1000) / 10) : 0;

      // Evaluate OCR accuracy (CER / WER — Chen vd., 2025)
      // Çok sayfalı PDF'lerde arayüzün eklediği `--- Sayfa N ---` başlıklarını referans karşılaştırmasından çıkar
      const textForCer = extractedText.replace(/---\s*Sayfa\s+\d+\s*---/g, ' ').trim();
      const ocrMetrics = evaluateOcrAccuracy(doc.groundTruthText, textForCer);

      // Evaluate PII Detection (Strict + Entity/Redaction Level — Thetbanthad vd., 2025 / Mishra vd., 2025)
      const predictedPii = parsePerPagePiiFromText(extractedText, doc.pageCount);
      const strictPiiMetrics = evaluatePiiDetection(doc.groundTruthPii, predictedPii, {
        totalDocumentTokens: Math.max(ocrWordCount, predictedPii.length + 10),
      });
      const entityPiiMetrics = evaluateEntityRedactionPii(
        doc.groundTruthPii,
        predictedPii,
        Math.max(ocrWordCount, predictedPii.length + 10)
      );

      documentResults.push({
        id: doc.id,
        fileName: doc.fileName,
        docClass: doc.docClass,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        pageCount: doc.pageCount,
        executedOffline: true,
        wallDurationMs: wallMs,
        telemetryTotalMs:
          Math.round(
            telemetryRecords.reduce((s, r) => s + (r.totalDurationMs || 0), 0) * 100
          ) / 100,
        stageDurations,
        cdpHeapUsedMb: cdpAfter.jsHeapUsedMb,
        cdpHeapTotalMb: cdpAfter.jsHeapTotalMb,
        peakHeapMb: Math.round(peakHeapMb * 100) / 100,
        cdpTaskDurationMs: deltaTaskMs,
        mainThreadCpuPct,
        inputAudit: inputAuditInfo,
        outputAudit: outputAuditInfo,
        cornerDetection: cornerInfo,
        ocr: {
          source: ocrSourceLabel,
          wordCount: ocrWordCount,
          avgConfidencePercent: avgOcrConfidence,
          cerPercent: ocrMetrics.cerPercent,
          werPercent: ocrMetrics.werPercent,
          charAccuracyPercent: ocrMetrics.charAccuracyPercent,
          wordAccuracyPercent: ocrMetrics.wordAccuracyPercent,
        },
        pii: {
          groundTruthCount: doc.groundTruthPii.length,
          domDetectedCount: ocrSummary.domFindingsCount,
          predictedCount: predictedPii.length,
          redactedBoxCount: redactionBoxCount,
          redactionOutputBytes,
          strict: strictPiiMetrics,
          entityLevel: entityPiiMetrics,
        },
      });

      // Reset Document Studio cleanly before next document
      await page.locator('.studio-container .change-file-button').click();
      await page.waitForSelector('.studio-dropzone', { timeout: 10000 });
      console.log(
        `[${idx + 1}/${docDocs.length}] ${doc.id} (${doc.docClass}) | wall=${wallMs}ms | CER=${ocrMetrics.cerPercent}% | PII F1=${entityPiiMetrics.f1Percent}% (${entityPiiMetrics.tp}/${doc.groundTruthPii.length}) | in=${inputAuditInfo?.riskCode} -> clean=${outputAuditInfo?.verifiedClean ?? 'n/a'}`
      );
    }

    // =========================================================================
    // PHASE 2: Converter Benchmarks (PDF Rewrite vs Flatten, EXIF JPG->JPG, FFmpeg.wasm MT)
    // =========================================================================
    await context.setOffline(false);
    await page.locator('.navbar-menu a', { hasText: 'Dönüştürücü' }).click();
    await page.waitForSelector('#converter-heading', { timeout: 10000 });

    const converterBenchmarks = {};

    // Helper for Converter runs
    async function runConverterJob(fileName, targetFormat, extraSetup) {
      await page.evaluate(() => window.__WASMDOC_TELEMETRY__?.clear?.());
      const cdpBefore = await getCdpMetrics(cdp);
      const t0 = performance.now();

      await page.locator('#file-upload-input').setInputFiles(path.join(DATASET_DIR, fileName));
      await page.waitForSelector('#target-format-select', { timeout: 20000 });
      await page.selectOption('#target-format-select', targetFormat);
      if (extraSetup) await extraSetup();

      // Wait until convert button is enabled (engine loaded)
      await page.waitForFunction(
        () => {
          const btn = document.querySelector('.converter-container .convert-button');
          return Boolean(btn && !btn.disabled);
        },
        { timeout: 60000 }
      );
      const engineReadyMs = Math.round((performance.now() - t0) * 100) / 100;

      const execStart = performance.now();
      await page.locator('.converter-container .convert-button').click();
      await page.waitForSelector('.converter-container .output-preview-card', { timeout: 90000 });
      const execWallMs = Math.round((performance.now() - execStart) * 100) / 100;
      const cdpAfter = await getCdpMetrics(cdp);
      const records = await page.evaluate(() => window.__WASMDOC_TELEMETRY__?.getRecords?.() || []);
      const rec = records[0] || {};

      const verifiedClean = await page.evaluate(() => {
        const card = document.querySelector('.converter-container .verification-card');
        return card ? card.classList.contains('verification-clean') : null;
      });

      await page.locator('.converter-container .change-file-button').click();
      await page.waitForSelector('#file-upload-input', { state: 'attached', timeout: 10000 });

      return {
        fileName,
        targetFormat,
        inputBytes: rec.inputSizeBytes || fs.statSync(path.join(DATASET_DIR, fileName)).size,
        outputBytes: rec.outputSizeBytes || 0,
        engineReadyMs,
        execWallMs,
        telemetryTotalMs: rec.totalDurationMs || execWallMs,
        peakHeapMb: rec.memory?.heapPeakMb || cdpAfter.jsHeapUsedMb,
        cdpHeapUsedMb: cdpAfter.jsHeapUsedMb,
        cdpTaskDurationMs: Math.max(0, Math.round((cdpAfter.taskDurationMs - cdpBefore.taskDurationMs) * 100) / 100),
        verifiedClean,
        metadataDiff: rec.metadataDiff || null,
      };
    }

    converterBenchmarks.pdfRewrite = await runConverterJob(
      'C01_digital_multipage_incremental.pdf',
      'pdf',
      async () => {
        await page.selectOption('#pdf-sanitize-mode-select', 'rewrite');
      }
    );
    converterBenchmarks.pdfFlatten = await runConverterJob(
      'C01_digital_multipage_incremental.pdf',
      'pdf',
      async () => {
        await page.selectOption('#pdf-sanitize-mode-select', 'flatten');
      }
    );
    converterBenchmarks.jpgExifStrip = await runConverterJob('A01_kvkk_skewed_exif.jpg', 'jpg');

    const hasF01 = manifest.documents.some((d) => d.id === 'F01');
    if (hasF01) {
      converterBenchmarks.ffmpegWasmMtMp4 = await runConverterJob('F01_sample_media_metadata.mp4', 'mp4');
    }

    const output = {
      timestamp: new Date().toISOString(),
      hardware: {
        platform: os.platform(),
        arch: os.arch(),
        cpus: os.cpus()[0]?.model || 'unknown',
        cpuCores: os.cpus().length,
        totalMemoryGb: Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10,
      },
      browserEnvironment: envInfo,
      offlineVerification,
      networkAudit: {
        ...networkLog,
        zeroExternalRequestsVerified: networkLog.externalRequests.length === 0,
        zeroBytesUploadedVerified: networkLog.externalBytesUploaded === 0,
      },
      consoleErrors,
      pageErrors,
      documents: documentResults,
      converterBenchmarks,
    };

    const outPath = path.join(RESULTS_DIR, 'browser_results.json');
    fs.writeFileSync(outPath, JSON.stringify(output, null, 2));
    console.log(`\nBrowser benchmark complete! Saved -> ${outPath}`);
    console.log(
      `Network audit: ${networkLog.localRequests} local reqs, ${networkLog.externalRequests.length} external reqs, ${networkLog.externalBytesUploaded} external bytes uploaded, ${consoleErrors.length} console errors.`
    );
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('Browser benchmark failed:', err);
  process.exit(1);
});
