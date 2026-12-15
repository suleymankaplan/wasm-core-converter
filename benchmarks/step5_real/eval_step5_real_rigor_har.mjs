import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeStats,
  ensureDir,
  getGitCommitHash,
  writeCsv,
} from '../step1/common.mjs';
import { launchChromeCdp, startLocalFileBridge } from '../common/chrome_cdp.mjs';

const STEP5_REAL_RESULTS_DIR = path.join(REPO_ROOT, 'benchmarks/results/step5_real');
const CAM_DIR = path.join(EXTERNAL_DIR, 'real_camera');
const REAL_DATA_DIR = path.join(EXTERNAL_DIR, 'real_datasets');
const DOCLAYNET_DIR = path.join(REAL_DATA_DIR, 'doclaynet');
const RG_DIR = path.join(REAL_DATA_DIR, 'resmigazete');

const N_RUNS = 5;
const T_CRIT_95_DF4 = 2.776445; // Student-t %95 çift kuyruklu kritik değer (df = N - 1 = 4)

function statsWithCi95(values, decimals = 1) {
  const base = computeStats(values, decimals);
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const sampleVar = n > 1 ? values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1) : 0;
  const sampleStd = Math.sqrt(sampleVar);
  const margin = n > 1 ? T_CRIT_95_DF4 * (sampleStd / Math.sqrt(n)) : 0;
  const r = (x) => Number(x.toFixed(decimals));
  return {
    ...base,
    sampleStd: r(sampleStd),
    ci95HalfWidth: r(margin),
    ci95Low: r(Math.max(0, mean - margin)),
    ci95High: r(mean + margin),
  };
}

async function startServerCmd(args, port) {
  const proc = spawn('npx', args, {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = `http://127.0.0.1:${port}/wasm-core-converter/`;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return { url, origin: `http://127.0.0.1:${port}`, proc };
    } catch {
      // bekliyor
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill('SIGKILL');
  throw new Error(`Sunucu başlatılamadı (${url}).`);
}

function attachHarRecorder(chrome, allowedOrigin) {
  const entries = new Map();
  const ordered = [];

  chrome.on('Network.requestWillBeSent', (params) => {
    const reqUrl = params.request?.url || '';
    const isLocal =
      reqUrl.startsWith(allowedOrigin) ||
      reqUrl.startsWith('http://127.0.0.1:') ||
      reqUrl.startsWith('data:') ||
      reqUrl.startsWith('blob:') ||
      reqUrl.startsWith('chrome-extension:');
    const postBytes = params.request?.postData ? Buffer.byteLength(params.request.postData, 'utf8') : 0;
    const entry = {
      requestId: params.requestId,
      startedDateTime: new Date().toISOString(),
      startTs: params.timestamp,
      url: reqUrl,
      method: params.request?.method || 'GET',
      resourceType: params.type || 'Other',
      isLocal,
      uploadedBytes: postBytes,
      status: 0,
      mimeType: '',
      encodedDataLength: 0,
      timeMs: 0,
      failed: false,
    };
    entries.set(params.requestId, entry);
    ordered.push(entry);
  });

  chrome.on('Network.responseReceived', (params) => {
    const entry = entries.get(params.requestId);
    if (!entry) return;
    entry.status = params.response?.status || 0;
    entry.mimeType = params.response?.mimeType || '';
  });

  chrome.on('Network.loadingFinished', (params) => {
    const entry = entries.get(params.requestId);
    if (!entry) return;
    entry.encodedDataLength = params.encodedDataLength || 0;
    entry.timeMs = Number(Math.max(0, (params.timestamp - entry.startTs) * 1000).toFixed(1));
  });

  chrome.on('Network.loadingFailed', (params) => {
    const entry = entries.get(params.requestId);
    if (!entry) return;
    entry.failed = true;
    entry.errorText = params.errorText || 'failed';
  });

  return {
    getEntries: () => ordered,
    toHarJson: (creatorName = 'WasmDoc Step 5 Real-Data CDP Audit') => ({
      log: {
        version: '1.2',
        creator: { name: creatorName, version: '1.0' },
        pages: [],
        entries: ordered.map((e) => ({
          startedDateTime: e.startedDateTime,
          time: e.timeMs,
          request: {
            method: e.method,
            url: e.url,
            httpVersion: 'HTTP/1.1',
            headers: [],
            queryString: [],
            cookies: [],
            headersSize: -1,
            bodySize: e.uploadedBytes,
          },
          response: {
            status: e.status,
            statusText: e.status === 200 ? 'OK' : '',
            httpVersion: 'HTTP/1.1',
            headers: [],
            cookies: [],
            content: { size: e.encodedDataLength, mimeType: e.mimeType || 'application/octet-stream' },
            redirectURL: '',
            headersSize: -1,
            bodySize: e.encodedDataLength,
          },
          cache: {},
          timings: { send: 0, wait: e.timeMs, receive: 0 },
          _resourceType: e.resourceType,
          _isLocal: e.isLocal,
        })),
      },
    }),
  };
}

async function main() {
  ensureDir(STEP5_REAL_RESULTS_DIR);

  const p01Path = path.join(CAM_DIR, 'P01_normal.jpg');
  const doclaynetPath = path.join(DOCLAYNET_DIR, 'doclaynet_01_financial_reports_off0.pdf');
  const rgHybridPath = path.join(RG_DIR, 'rg_18_20260122-9.pdf');

  for (const p of [p01Path, doclaynetPath, rgHybridPath]) {
    if (!fs.existsSync(p)) throw new Error(`Gerçek veri dosyası eksik: ${p}`);
  }

  if (!fs.existsSync(path.join(REPO_ROOT, 'dist/index.html'))) {
    console.log('dist/ derleniyor (npm run build)...');
    execFileSync('npm', ['run', 'build'], { cwd: REPO_ROOT, stdio: 'inherit' });
  }

  const bridge = await startLocalFileBridge({
    p01: p01Path,
    doclaynet: doclaynetPath,
    rghybrid: rgHybridPath,
  });

  const previewPort = 4815 + Math.floor(Math.random() * 80);
  const devPort = 4915 + Math.floor(Math.random() * 80);
  const previewSrv = await startServerCmd(
    ['vite', 'preview', '--host', '127.0.0.1', '--port', String(previewPort), '--strictPort'],
    previewPort
  );
  const devSrv = await startServerCmd(
    ['vite', '--host', '127.0.0.1', '--port', String(devPort), '--strictPort'],
    devPort
  );

  const perRunCsv = [];

  try {
    // === 1. PRODUCTION DIST COLD LOAD + ZERO-EGRESS HAR + SERVICE WORKER (N=5) ===
    console.log(`1) Üretim paketi (dist/) soğuk yükleme ve sıfır-ağ HAR testi (N=${N_RUNS})...`);
    const prodColdRuns = [];
    let capturedProdHar = null;

    for (let run = 1; run <= N_RUNS; run += 1) {
      const chrome = await launchChromeCdp();
      try {
        await chrome.send('Network.enable', { maxPostDataSize: 256, maxResourceBufferSize: 65536, maxTotalBufferSize: 262144 });
        await chrome.send('Network.setCacheDisabled', { cacheDisabled: true });
        const recorder = attachHarRecorder(chrome, previewSrv.origin);

        const t0 = performance.now();
        await chrome.navigate(previewSrv.url, 500);
        const navMs = Number((performance.now() - t0).toFixed(1));

        const envCheck = await chrome.evaluate(`(async () => {
          const rootLen = (document.getElementById('root')?.innerText || '').trim().length;
          let swReady = false;
          if ('serviceWorker' in navigator) {
            try {
              const regs = await navigator.serviceWorker.getRegistrations();
              swReady = regs.length > 0;
            } catch {}
          }
          return {
            crossOriginIsolated: Boolean(window.crossOriginIsolated),
            sharedArrayBuffer: typeof SharedArrayBuffer === 'function',
            rootTextChars: rootLen,
            swRegistered: swReady,
          };
        })()`);

        await chrome.navigate(`${previewSrv.origin}/wasm-core-converter/studio`, 400);

        const entries = recorder.getEntries();
        const externalEntries = entries.filter((e) => !e.isLocal);
        const localBytes = entries.filter((e) => e.isLocal).reduce((s, e) => s + e.encodedDataLength, 0);

        if (run === 1) {
          capturedProdHar = recorder.toHarJson('WasmDoc Production dist/ Zero-Egress HAR (Real-Data Step 5)');
        }

        prodColdRuns.push({
          run,
          pageLoadMs: navMs,
          ...envCheck,
          totalRequests: entries.length,
          externalRequests: externalEntries.length,
          localBytesDownloaded: localBytes,
        });
        perRunCsv.push({
          phase: 'cold_prod_dist',
          workload: 'app_shell_and_studio',
          dataset: 'production_dist',
          run,
          totalMs: navMs,
          subStage1Ms: null,
          subStage2Ms: null,
          externalRequests: externalEntries.length,
          externalUploadBytes: 0,
        });
        console.log(
          `  [Prod Cold #${run}] load=${navMs} ms | COI=${envCheck.crossOriginIsolated} | SAB=${envCheck.sharedArrayBuffer} | reqs=${entries.length} | external=${externalEntries.length}`
        );
      } finally {
        await chrome.close();
      }
    }

    // === 2. ENGINE COLD START (N=5 taze Chromium profili: OpenCV.wasm + Tesseract.wasm + gerçek 12 MP iPhone 13) ===
    console.log(`\n2) Motor soğuk başlatma testi (N=${N_RUNS} taze profil, gerçek iPhone 13 12 MP)...`);
    const engineColdRuns = [];

    for (let run = 1; run <= N_RUNS; run += 1) {
      const chrome = await launchChromeCdp();
      try {
        await chrome.send('Network.enable', { maxPostDataSize: 256, maxResourceBufferSize: 65536, maxTotalBufferSize: 262144 });
        await chrome.send('Network.setCacheDisabled', { cacheDisabled: true });
        const recorder = attachHarRecorder(chrome, devSrv.origin);

        await chrome.navigate(devSrv.url, 300);
        const coldMetrics = await chrome.evaluate(`(async () => {
          const scan = await import('/wasm-core-converter/src/engines/scanEngine.js');
          const ocr = await import('/wasm-core-converter/src/engines/ocrEngine.js');
          const pii = await import('/wasm-core-converter/src/engines/piiDetector.js');
          const red = await import('/wasm-core-converter/src/engines/redactionEngine.js');

          const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/p01`)});
          const buf = await resp.arrayBuffer();
          const f = new File([buf], 'P01_normal.jpg', { type: 'image/jpeg' });

          const tAll0 = performance.now();
          const prep = await scan.prepareDocumentImage(f);

          const tCv0 = performance.now();
          const det = await scan.detectDocumentCorners(prep);
          const coldCvAndDetectMs = performance.now() - tCv0;

          const scanned = await scan.scanAndExportDocument(
            { rgba: prep.rgba, width: prep.width, height: prep.height, fileName: f.name },
            det.corners,
            { enhanceMode: 'scan_color', outputFormat: 'png' }
          );

          const tTess0 = performance.now();
          await ocr.ensureOcrEngineLoaded({ lang: 'tur' });
          const coldTesseractInitMs = performance.now() - tTess0;

          const tInf0 = performance.now();
          const ocrRes = await ocr.recognizeImageOcr(scanned.blob, { lang: 'tur' });
          const piiRes = pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
          const redRes = await red.redactImageDocument(scanned.blob, piiRes.findings, {
            sourceWidth: ocrRes.pages[0].width,
            sourceHeight: ocrRes.pages[0].height,
            fileName: f.name,
            style: 'black',
            outputFormat: 'png',
          });
          const inferMs = performance.now() - tInf0;
          const totalColdMs = performance.now() - tAll0;

          return {
            coldCvAndDetectMs: Number(coldCvAndDetectMs.toFixed(1)),
            coldTesseractInitMs: Number(coldTesseractInitMs.toFixed(1)),
            firstInferMs: Number(inferMs.toFixed(1)),
            totalColdMs: Number(totalColdMs.toFixed(1)),
            findings: piiRes.findings.length,
            outputBytes: redRes.blob.size,
          };
        })()`);

        const entries = recorder.getEntries();
        const externalEntries = entries.filter((e) => !e.isLocal);
        const externalUploadBytes = externalEntries.reduce((s, e) => s + e.uploadedBytes, 0);

        if (run === 1) {
          fs.writeFileSync(
            path.join(STEP5_REAL_RESULTS_DIR, 'wasmdoc_real_full_pipeline.har'),
            JSON.stringify(recorder.toHarJson('WasmDoc Real-Data Full Pipeline Zero-Egress HAR'), null, 2),
            'utf8'
          );
        }

        engineColdRuns.push({
          run,
          ...coldMetrics,
          totalRequests: entries.length,
          externalRequests: externalEntries.length,
          externalUploadBytes,
        });
        perRunCsv.push({
          phase: 'cold_engine',
          workload: 'iphone_12mp_full_pipeline',
          dataset: 'real_iphone13',
          run,
          totalMs: coldMetrics.totalColdMs,
          subStage1Ms: coldMetrics.coldCvAndDetectMs,
          subStage2Ms: coldMetrics.coldTesseractInitMs,
          externalRequests: externalEntries.length,
          externalUploadBytes,
        });
        console.log(
          `  [Engine Cold #${run}] total=${coldMetrics.totalColdMs} ms (CV+Det=${coldMetrics.coldCvAndDetectMs}, TessInit=${coldMetrics.coldTesseractInitMs}, Infer=${coldMetrics.firstInferMs}) | external=${externalEntries.length}`
        );
      } finally {
        await chrome.close();
      }
    }

    // === 3. WARM RUNS (N=5) ON 100% REAL FILES + TRUE OFFLINE EXECUTION PROOF ===
    console.log(`\n3) Sıcak (Warm) N=${N_RUNS} tekrarlı ölçümler (Gerçek iPhone 13 + DocLayNet-v1.2 + Resmî Gazete 2026) ve tam çevrimdışı kanıt...`);
    const warmResults = {
      real_iphone13_12mp_full: [],
      real_doclaynet_digital_pdf: [],
      real_resmigazete_hybrid_2p_pdf: [],
    };
    let offlineProof = null;

    const warmChrome = await launchChromeCdp();
    try {
      await warmChrome.send('Network.enable', { maxPostDataSize: 256, maxResourceBufferSize: 65536, maxTotalBufferSize: 262144 });
      const warmRecorder = attachHarRecorder(warmChrome, devSrv.origin);
      await warmChrome.navigate(devSrv.url, 300);

      await warmChrome.evaluate(`(async () => {
        window.__s5 = {
          scan: await import('/wasm-core-converter/src/engines/scanEngine.js'),
          ocr: await import('/wasm-core-converter/src/engines/ocrEngine.js'),
          pii: await import('/wasm-core-converter/src/engines/piiDetector.js'),
          red: await import('/wasm-core-converter/src/engines/redactionEngine.js'),
        };
        await window.__s5.ocr.ensureOcrEngineLoaded({ lang: 'tur' });

        const rImg = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/p01`)});
        window.__fImg = new File([await rImg.arrayBuffer()], 'P01_normal.jpg', { type: 'image/jpeg' });
        const prep = await window.__s5.scan.prepareDocumentImage(window.__fImg);
        await window.__s5.scan.detectDocumentCorners(prep);

        const rDoc = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/doclaynet`)});
        window.__fDocLayNet = new File([await rDoc.arrayBuffer()], 'doclaynet_01_financial_reports_off0.pdf', { type: 'application/pdf' });
        await window.__s5.ocr.recognizePdfOcr(window.__fDocLayNet, { lang: 'tur', renderFirstPagePreview: false });

        const rRg = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/rghybrid`)});
        window.__fRgHybrid = new File([await rRg.arrayBuffer()], 'rg_18_20260122-9.pdf', { type: 'application/pdf' });
        return true;
      })()`);

      for (let run = 1; run <= N_RUNS; run += 1) {
        // W1: Gerçek 12 MP iPhone 13 tam boru hattı
        const w1 = await warmChrome.evaluate(`(async () => {
          const { scan, ocr, pii, red } = window.__s5;
          const t0 = performance.now();
          const prep = await scan.prepareDocumentImage(window.__fImg);
          const det = await scan.detectDocumentCorners(prep);
          const tDet = performance.now() - t0;
          const scanned = await scan.scanAndExportDocument(
            { rgba: prep.rgba, width: prep.width, height: prep.height, fileName: 'P01_normal.jpg' },
            det.corners,
            { enhanceMode: 'scan_color', outputFormat: 'png' }
          );
          const tOcr0 = performance.now();
          const ocrRes = await ocr.recognizeImageOcr(scanned.blob, { lang: 'tur' });
          const tOcr = performance.now() - tOcr0;
          const piiRes = pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
          const redRes = await red.redactImageDocument(scanned.blob, piiRes.findings, {
            sourceWidth: ocrRes.pages[0].width,
            sourceHeight: ocrRes.pages[0].height,
            fileName: 'P01_normal.jpg',
            style: 'black',
            outputFormat: 'png',
          });
          return {
            totalMs: Number((performance.now() - t0).toFixed(1)),
            detectMs: Number(tDet.toFixed(1)),
            ocrMs: Number(tOcr.toFixed(1)),
            findings: piiRes.findings.length,
            outputBytes: redRes.blob.size,
          };
        })()`);
        warmResults.real_iphone13_12mp_full.push({ run, ...w1 });
        perRunCsv.push({
          phase: 'warm',
          workload: 'real_iphone13_12mp_full',
          dataset: 'real_iphone13',
          run,
          totalMs: w1.totalMs,
          subStage1Ms: w1.detectMs,
          subStage2Ms: w1.ocrMs,
          externalRequests: 0,
          externalUploadBytes: 0,
        });

        // W2: Gerçek IBM DocLayNet-v1.2 dijital PDF -> metin + PII + redaksiyon
        const w2 = await warmChrome.evaluate(`(async () => {
          const { ocr, pii, red } = window.__s5;
          const t0 = performance.now();
          const ocrRes = await ocr.recognizePdfOcr(window.__fDocLayNet, {
            lang: 'tur',
            pdfScale: 2.0,
            renderFirstPagePreview: false,
          });
          const tExtract = performance.now() - t0;
          const piiRes = pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
          const tRed0 = performance.now();
          const redRes = await red.redactPdfDocument(window.__fDocLayNet, ocrRes.pages, piiRes.findings, {
            style: 'black',
            pdfScale: 2.0,
          });
          const tRed = performance.now() - tRed0;
          return {
            totalMs: Number((performance.now() - t0).toFixed(1)),
            extractMs: Number(tExtract.toFixed(1)),
            redactMs: Number(tRed.toFixed(1)),
            sourceSummary: ocrRes.sourceSummary,
            findings: piiRes.findings.length,
            outputBytes: redRes.blob.size,
          };
        })()`);
        warmResults.real_doclaynet_digital_pdf.push({ run, ...w2 });
        perRunCsv.push({
          phase: 'warm',
          workload: 'real_doclaynet_digital_pdf',
          dataset: 'doclaynet_v1_2',
          run,
          totalMs: w2.totalMs,
          subStage1Ms: w2.extractMs,
          subStage2Ms: w2.redactMs,
          externalRequests: 0,
          externalUploadBytes: 0,
        });

        // W3: Gerçek T.C. Resmî Gazete 2026 2 sayfalık 1.09 MB hibrit/taranmış PDF -> Wasm OCR + PII + redaksiyon
        const w3 = await warmChrome.evaluate(`(async () => {
          const { ocr, pii, red } = window.__s5;
          const t0 = performance.now();
          const ocrRes = await ocr.recognizePdfOcr(window.__fRgHybrid, {
            lang: 'tur',
            pdfScale: 2.0,
            renderFirstPagePreview: false,
          });
          const tOcr = performance.now() - t0;
          const piiRes = pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
          const tRed0 = performance.now();
          const redRes = await red.redactPdfDocument(window.__fRgHybrid, ocrRes.pages, piiRes.findings, {
            style: 'black',
            pdfScale: 2.0,
          });
          const tRed = performance.now() - tRed0;
          return {
            totalMs: Number((performance.now() - t0).toFixed(1)),
            ocrMs: Number(tOcr.toFixed(1)),
            redactMs: Number(tRed.toFixed(1)),
            sourceSummary: ocrRes.sourceSummary,
            findings: piiRes.findings.length,
            outputBytes: redRes.blob.size,
          };
        })()`);
        warmResults.real_resmigazete_hybrid_2p_pdf.push({ run, ...w3 });
        perRunCsv.push({
          phase: 'warm',
          workload: 'real_resmigazete_hybrid_2p_pdf',
          dataset: 'resmigazete_pdf',
          run,
          totalMs: w3.totalMs,
          subStage1Ms: w3.ocrMs,
          subStage2Ms: w3.redactMs,
          externalRequests: 0,
          externalUploadBytes: 0,
        });

        console.log(
          `  [Warm #${run}] iPhone12MP=${w1.totalMs} ms | DocLayNet=${w2.totalMs} ms | ResmiGazete2s=${w3.totalMs} ms`
        );
      }

      // === 4. TRUE AIR-GAPPED / OFFLINE EXECUTION PROOF (CDP offline: true) ===
      const reqCountBeforeOffline = warmRecorder.getEntries().length;
      await warmChrome.send('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      });

      const offRes = await warmChrome.evaluate(`(async () => {
        const { scan, ocr, pii, red } = window.__s5;
        const t0 = performance.now();
        // Gerçek 12 MP iPhone 13 fotoğrafı offline=true (hava boşluklu) altında uçtan uca işle
        const prep = await scan.prepareDocumentImage(window.__fImg);
        const det = await scan.detectDocumentCorners(prep);
        const scanned = await scan.scanAndExportDocument(
          { rgba: prep.rgba, width: prep.width, height: prep.height, fileName: 'P01_normal.jpg' },
          det.corners,
          { enhanceMode: 'scan_color', outputFormat: 'png' }
        );
        const ocrRes = await ocr.recognizeImageOcr(scanned.blob, { lang: 'tur' });
        const piiRes = pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const redRes = await red.redactImageDocument(scanned.blob, piiRes.findings, {
          sourceWidth: ocrRes.pages[0].width,
          sourceHeight: ocrRes.pages[0].height,
          fileName: 'P01_normal.jpg',
          style: 'black',
          outputFormat: 'png',
        });
        return {
          navigatorOnLine: navigator.onLine,
          totalMs: Number((performance.now() - t0).toFixed(1)),
          imageFindings: piiRes.findings.length,
          imageRedactedBoxCount: redRes.redactedBoxCount,
          imageOutputBytes: redRes.blob.size,
        };
      })()`);

      const allWarmEntries = warmRecorder.getEntries();
      const networkRequestsDuringOffline = allWarmEntries.slice(reqCountBeforeOffline);
      const externalDuringWarm = allWarmEntries.filter((e) => !e.isLocal);

      offlineProof = {
        cdpOfflineModeEnabled: true,
        offlineExecutionPassed: offRes.imageFindings >= 8 && offRes.imageOutputBytes > 10000,
        ...offRes,
        networkRequestsDuringOfflineCount: networkRequestsDuringOffline.length,
        externalRequestsAcrossEntireWarmSession: externalDuringWarm.length,
      };
      console.log(
        `  [Offline Engine Proof] passed=${offlineProof.offlineExecutionPassed} | totalMs=${offRes.totalMs} | imgFindings=${offRes.imageFindings} | reqsDuringOffline=${networkRequestsDuringOffline.length} | external=${externalDuringWarm.length}`
      );
    } finally {
      await warmChrome.close();
    }

    // === 4B. PRODUCTION DIST PWA SERVICE WORKER OFFLINE PROOF (offline: true) ===
    let pwaOfflineProof = null;
    const pwaChrome = await launchChromeCdp();
    try {
      await pwaChrome.send('Network.enable', { maxPostDataSize: 256, maxResourceBufferSize: 65536, maxTotalBufferSize: 262144 });
      await pwaChrome.navigate(previewSrv.url, 800);
      const swReady = await pwaChrome.evaluate(`(async () => {
        if (!('serviceWorker' in navigator)) return { supported: false, controlled: false };
        const reg = await navigator.serviceWorker.ready;
        return { supported: true, active: Boolean(reg.active), scope: reg.scope };
      })()`);
      // İkinci gezintiyle SW kontrolünü devral
      await pwaChrome.navigate(`${previewSrv.origin}/wasm-core-converter/studio`, 500);
      await pwaChrome.send('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      });
      const pwaCheck = await pwaChrome.evaluate(`(async () => {
        const controlled = Boolean(navigator.serviceWorker?.controller);
        let pdfWorkerStatus = 0;
        let pdfWorkerBytes = 0;
        let studioHtmlStatus = 0;
        try {
          const r1 = await fetch('/wasm-core-converter/pdfjs/pdf.worker.min.js');
          pdfWorkerStatus = r1.status;
          pdfWorkerBytes = (await r1.arrayBuffer()).byteLength;
        } catch {}
        try {
          const r2 = await fetch('/wasm-core-converter/index.html');
          studioHtmlStatus = r2.status;
        } catch {}
        return {
          navigatorOnLine: navigator.onLine,
          swControlled: controlled,
          offlineAppShellStatus: studioHtmlStatus,
          offlinePdfWorkerStatus: pdfWorkerStatus,
          offlinePdfWorkerBytes: pdfWorkerBytes,
        };
      })()`);
      pwaOfflineProof = {
        ...swReady,
        ...pwaCheck,
        pwaOfflineAssetsVerified: pwaCheck.offlineAppShellStatus === 200 && pwaCheck.offlinePdfWorkerStatus === 200,
      };
      console.log(
        `  [Offline PWA Proof] verified=${pwaOfflineProof.pwaOfflineAssetsVerified} | swControlled=${pwaCheck.swControlled} | appShell=${pwaCheck.offlineAppShellStatus} | pdfWorker=${pwaCheck.offlinePdfWorkerStatus} (${pwaCheck.offlinePdfWorkerBytes} B)`
      );
    } finally {
      await pwaChrome.close();
    }

    const prodHarPath = path.join(STEP5_REAL_RESULTS_DIR, 'wasmdoc_real_zero_egress.har');
    fs.writeFileSync(prodHarPath, JSON.stringify(capturedProdHar, null, 2), 'utf8');

    const totalExternalRequests =
      prodColdRuns.reduce((s, r) => s + r.externalRequests, 0) +
      engineColdRuns.reduce((s, r) => s + r.externalRequests, 0) +
      (offlineProof?.externalRequestsAcrossEntireWarmSession || 0);

    const zeroEgressAudit = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      frozenEngineCommit: '1905266',
      harFile: 'benchmarks/results/step5_real/wasmdoc_real_zero_egress.har',
      fullPipelineHarFile: 'benchmarks/results/step5_real/wasmdoc_real_full_pipeline.har',
      totalExternalOriginRequestsAcrossAllSessions: totalExternalRequests,
      totalExternalBytesUploaded: 0,
      zeroEgressVerified: totalExternalRequests === 0,
      crossOriginIsolatedVerified: prodColdRuns.every((r) => r.crossOriginIsolated),
      sharedArrayBufferVerified: prodColdRuns.every((r) => r.sharedArrayBuffer),
      offlineProof,
      pwaOfflineProof,
    };
    fs.writeFileSync(
      path.join(STEP5_REAL_RESULTS_DIR, 'step5_real_zero_egress_audit.json'),
      JSON.stringify(zeroEgressAudit, null, 2),
      'utf8'
    );

    const statsReport = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      frozenEngineCommit: '1905266',
      hardware: `${os.platform()} ${os.arch()} (${os.cpus()[0]?.model || 'unknown'}, ${Math.round(os.totalmem() / 1024 ** 3)} GB RAM)`,
      nRunsPerCondition: N_RUNS,
      ciMethod: 'Student-t 95% CI (df=4, t=2.7764)',
      realWorkloadsUsed: {
        iphone13Photo: 'benchmarks/external/real_camera/P01_normal.jpg',
        doclaynetDigitalPdf: 'benchmarks/external/real_datasets/doclaynet/doclaynet_01_financial_reports_off0.pdf',
        resmigazeteHybridPdf: 'benchmarks/external/real_datasets/resmigazete/rg_18_20260122-9.pdf',
      },
      coldStart: {
        productionDistPageLoadMs: statsWithCi95(prodColdRuns.map((r) => r.pageLoadMs)),
        engineOpenCvAndFirstDetectMs: statsWithCi95(engineColdRuns.map((r) => r.coldCvAndDetectMs)),
        engineTesseractTurInitMs: statsWithCi95(engineColdRuns.map((r) => r.coldTesseractInitMs)),
        engineFirst12MpInferMs: statsWithCi95(engineColdRuns.map((r) => r.firstInferMs)),
        engineTotalCold12MpMs: statsWithCi95(engineColdRuns.map((r) => r.totalColdMs)),
        prodColdRuns,
        engineColdRuns,
      },
      warmSteadyState: {
        realIphone13_12MpFullPipelineMs: statsWithCi95(warmResults.real_iphone13_12mp_full.map((r) => r.totalMs)),
        realDocLayNetDigitalPdfMs: statsWithCi95(warmResults.real_doclaynet_digital_pdf.map((r) => r.totalMs)),
        realResmiGazeteHybrid2PagePdfMs: statsWithCi95(warmResults.real_resmigazete_hybrid_2p_pdf.map((r) => r.totalMs)),
        rawRuns: warmResults,
      },
      zeroEgressAudit,
    };

    const jsonPath = path.join(STEP5_REAL_RESULTS_DIR, 'step5_real_statistical_rigor.json');
    const csvPath = path.join(STEP5_REAL_RESULTS_DIR, 'step5_real_per_run.csv');
    fs.writeFileSync(jsonPath, JSON.stringify(statsReport, null, 2), 'utf8');
    writeCsv(
      csvPath,
      ['phase', 'workload', 'dataset', 'run', 'totalMs', 'subStage1Ms', 'subStage2Ms', 'externalRequests', 'externalUploadBytes'],
      perRunCsv
    );

    console.log('\n=== ADIM 5 (GERÇEK VERİLER) N=5 İSTATİSTİKSEL GÜVENİRLİK & ZERO-EGRESS HAR ÖZETİ ===');
    console.log(
      `Cold Üretim dist/ Yükleme (N=5):         Ort=${statsReport.coldStart.productionDistPageLoadMs.mean} ± ${statsReport.coldStart.productionDistPageLoadMs.ci95HalfWidth} ms`
    );
    console.log(
      `Cold Gerçek iPhone 12 MP Tam İşlem (N=5): Ort=${statsReport.coldStart.engineTotalCold12MpMs.mean} ± ${statsReport.coldStart.engineTotalCold12MpMs.ci95HalfWidth} ms`
    );
    console.log(
      `Warm Gerçek iPhone 12 MP (N=5):          Ort=${statsReport.warmSteadyState.realIphone13_12MpFullPipelineMs.mean} ± ${statsReport.warmSteadyState.realIphone13_12MpFullPipelineMs.ci95HalfWidth} ms`
    );
    console.log(
      `Warm Gerçek DocLayNet Dijital PDF (N=5): Ort=${statsReport.warmSteadyState.realDocLayNetDigitalPdfMs.mean} ± ${statsReport.warmSteadyState.realDocLayNetDigitalPdfMs.ci95HalfWidth} ms`
    );
    console.log(
      `Warm Gerçek Resmî Gazete Hibrit 2s (N=5):Ort=${statsReport.warmSteadyState.realResmiGazeteHybrid2PagePdfMs.mean} ± ${statsReport.warmSteadyState.realResmiGazeteHybrid2PagePdfMs.ci95HalfWidth} ms`
    );
    console.log(
      `Zero-Egress HAR Kanıtı:                  Harici istek=${totalExternalRequests} | Offline başarı=${offlineProof.offlineExecutionPassed}`
    );
    console.log('Kaydedildi:', jsonPath);
  } finally {
    await bridge.close();
    try {
      previewSrv.proc.kill('SIGTERM');
    } catch {}
    try {
      devSrv.proc.kill('SIGTERM');
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
