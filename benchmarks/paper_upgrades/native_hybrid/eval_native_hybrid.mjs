import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeBowMetrics,
  computeStats,
  ensureDir,
  getGitCommitHash,
  writeCsv,
} from '../../step1/common.mjs';
import { launchChromeCdp, startLocalFileBridge } from '../../common/chrome_cdp.mjs';

const OUT_DIR = process.env.WASMDOC_NATIVE_OUT || path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/native_hybrid');
const STEP4_REF_PATH = path.join(REPO_ROOT, 'benchmarks/results/step4_real/step4_real_architecture_results.json');
const NATIVE_PY = '/tmp/wasmdoc-bench-venv/bin/python';
const NATIVE_SCRIPT = path.join(REPO_ROOT, 'benchmarks/paper_upgrades/native_hybrid/native_pipelines.py');

const CAM_DIR = path.join(EXTERNAL_DIR, 'real_camera');
const DOCSCAN_IMG_DIR = path.join(EXTERNAL_DIR, 'docscanner', 'images');
const REAL_DATA_DIR = path.join(EXTERNAL_DIR, 'real_datasets');
const DOCLAYNET_DIR = path.join(REAL_DATA_DIR, 'doclaynet');
const RG_DIR = path.join(REAL_DATA_DIR, 'resmigazete');

const MEASURED_RUNS = 5;
const WARMUP_RUNS = 1;

// Exact same 8 real workloads from benchmarks/step4_real/eval_step4_real_architecture.mjs
const WORKLOADS = [
  {
    id: 'P01_normal',
    dataset: 'real_iphone13',
    kind: 'image',
    mime: 'image/jpeg',
    filePath: path.join(CAM_DIR, 'P01_normal.jpg'),
    slow4g: true,
  },
  {
    id: 'P02_egik',
    dataset: 'real_iphone13',
    kind: 'image',
    mime: 'image/jpeg',
    filePath: path.join(CAM_DIR, 'P02_egik.jpg'),
    slow4g: false,
  },
  {
    id: 'P04_golge',
    dataset: 'real_iphone13',
    kind: 'image',
    mime: 'image/jpeg',
    filePath: path.join(CAM_DIR, 'P04_golge.jpg'),
    slow4g: false,
  },
  {
    id: 'docscan_17_printed_a4_S1',
    dataset: 'docscanner',
    kind: 'image',
    mime: 'image/jpeg',
    filePath: path.join(DOCSCAN_IMG_DIR, 'docscan_17_printed_a4_S1.jpg'),
    slow4g: true,
  },
  {
    id: 'doclaynet_01_financial_reports_off0',
    dataset: 'doclaynet_v1_2',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(DOCLAYNET_DIR, 'doclaynet_01_financial_reports_off0.pdf'),
    slow4g: true,
  },
  {
    id: 'doclaynet_02_financial_reports_off150',
    dataset: 'doclaynet_v1_2',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(DOCLAYNET_DIR, 'doclaynet_02_financial_reports_off150.pdf'),
    slow4g: true,
  },
  {
    id: 'rg_05_20260108-7',
    dataset: 'resmigazete_pdf',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(RG_DIR, 'rg_05_20260108-7.pdf'),
    slow4g: true,
  },
  {
    id: 'rg_18_20260122-9',
    dataset: 'resmigazete_pdf',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(RG_DIR, 'rg_18_20260122-9.pdf'),
    slow4g: true,
  },
];

// Exact same Chromium CDP Network.emulateNetworkConditions profiles from step4_real
const NETWORK_PROFILES = {
  fiber_wifi: {
    label: 'Fiber / Wi-Fi (50↓ / 20↑ Mbps, 20 ms RTT)',
    offline: false,
    latency: 20,
    downloadThroughput: (50 * 1024 * 1024) / 8,
    uploadThroughput: (20 * 1024 * 1024) / 8,
  },
  fast_4g: {
    label: 'Fast 4G / LTE (10↓ / 5↑ Mbps, 60 ms RTT)',
    offline: false,
    latency: 60,
    downloadThroughput: (10 * 1024 * 1024) / 8,
    uploadThroughput: (5 * 1024 * 1024) / 8,
  },
  slow_4g: {
    label: 'Slow 4G / Mobil (1.6↓ / 0.75↑ Mbps, 150 ms RTT)',
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (0.75 * 1024 * 1024) / 8,
  },
};

function runNativeBatch(jobs, tmpDir) {
  const manifestPath = path.join(tmpDir, 'native_jobs.json');
  fs.writeFileSync(manifestPath, JSON.stringify({ jobs }), 'utf8');
  const stdout = execFileSync(NATIVE_PY, [NATIVE_SCRIPT, '--batch', manifestPath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(stdout).results;
}

function runNativeHybridSingleAsync(kind, inPath, outPath) {
  return new Promise((resolve, reject) => {
    execFile(
      NATIVE_PY,
      [NATIVE_SCRIPT, 'hybrid', kind, inPath, outPath],
      { maxBuffer: 32 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`${err.message}: ${stderr}`));
        else resolve(JSON.parse(stdout));
      }
    );
  });
}

async function startNativeHybridHttpServer(tmpDir) {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Workload-Kind');
    res.setHeader('Access-Control-Expose-Headers', 'X-Server-Compute-Ms, X-Output-Bytes');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'POST' && req.url?.startsWith('/api/process')) {
      try {
        const kind = req.headers['x-workload-kind'] === 'pdf' ? 'pdf' : 'image';
        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const body = Buffer.concat(chunks);

        const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const inPath = path.join(tmpDir, `srv_in_${stamp}.${kind === 'pdf' ? 'pdf' : 'jpg'}`);
        const outPath = path.join(tmpDir, `srv_out_${stamp}.${kind === 'pdf' ? 'pdf' : 'png'}`);
        fs.writeFileSync(inPath, body);

        const stats = await runNativeHybridSingleAsync(kind, inPath, outPath);
        const outBuf = fs.readFileSync(outPath);
        fs.rmSync(inPath, { force: true });
        fs.rmSync(outPath, { force: true });

        res.writeHead(200, {
          'Content-Type': kind === 'pdf' ? 'application/pdf' : 'image/png',
          'Content-Length': outBuf.byteLength,
          'X-Server-Compute-Ms': String(stats.totalMs),
          'X-Output-Bytes': String(outBuf.byteLength),
        });
        res.end(outBuf);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(String(err?.message || err));
      }
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function startViteDevServer(port) {
  const proc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return { url, proc };
    } catch {
      // waiting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill('SIGKILL');
  throw new Error(`Vite failed to start on ${url}`);
}

function getToolVersions() {
  const safeExec = (bin, args) => {
    try {
      const res = spawnSync(bin, args, { encoding: 'utf8' });
      const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
      return combined.split('\n').find((l) => l.trim()) || 'unknown';
    } catch {
      return 'unknown';
    }
  };
  return {
    pdftotext: safeExec('/opt/homebrew/bin/pdftotext', ['-v']),
    pdftoppm: safeExec('/opt/homebrew/bin/pdftoppm', ['-v']),
    tesseract: safeExec('/opt/homebrew/bin/tesseract', ['--version']),
    node: process.version,
  };
}

function safeRatio(num, den, decimals = 2) {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  return Number((num / den).toFixed(decimals));
}

function printableAsciiRatio(text) {
  const nonWs = String(text || '').replace(/\s+/g, '');
  if (!nonWs.length) return 0;
  const readable = (nonWs.match(/[\p{L}\p{N}]/gu) || []).length;
  return Number((readable / nonWs.length).toFixed(4));
}

function geometricMean(values, decimals = 2) {
  const valid = values.filter((v) => Number.isFinite(v) && v > 0);
  if (!valid.length) return null;
  const logSum = valid.reduce((s, v) => s + Math.log(v), 0);
  return Number(Math.exp(logSum / valid.length).toFixed(decimals));
}

async function main() {
  ensureDir(OUT_DIR);
  for (const wl of WORKLOADS) {
    if (!fs.existsSync(wl.filePath)) {
      throw new Error(`Real workload file missing: ${wl.filePath}`);
    }
  }

  const step4Ref = fs.existsSync(STEP4_REF_PATH)
    ? JSON.parse(fs.readFileSync(STEP4_REF_PATH, 'utf8'))
    : null;
  const step4ById = new Map((step4Ref?.workloads || []).map((w) => [w.workloadId, w]));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-native-hybrid-'));
  // Dedicated Vite port (4711..4760) to never collide with other workers
  const vitePort = 4711 + Math.floor(Math.random() * 50);
  const cdpPort = 9420 + Math.floor(Math.random() * 200);

  console.log(`=== Native Hybrid Fair Benchmark (N=${MEASURED_RUNS} runs + ${WARMUP_RUNS} warmup) ===`);
  console.log('1/3 Running Native C++ pipelines (Saf Raster+OCR & Hibrit pdftotext+Tesseract)...');

  // Build native batch jobs:
  // - For PDFs: run raster_ocr and hybrid INTERLEAVED (1 warmup + 5 runs each) to cancel thermal drift
  // - For Images: run identical OpenCV+Tesseract image pipeline once (no PDF text layer exists, so hybrid === raster_ocr, routing gain = 1.00x)
  const nativeJobs = [];
  for (const wl of WORKLOADS) {
    if (wl.kind === 'pdf') {
      nativeJobs.push({
        id: wl.id,
        kind: 'pdf',
        interleaved: true,
        filePath: wl.filePath,
        warmup: WARMUP_RUNS,
        runs: MEASURED_RUNS,
      });
    } else {
      nativeJobs.push({
        id: wl.id,
        mode: 'raster_ocr',
        kind: 'image',
        filePath: wl.filePath,
        warmup: WARMUP_RUNS,
        runs: MEASURED_RUNS,
      });
    }
  }

  const nativeBatchResults = runNativeBatch(nativeJobs, tmpDir);
  const nativeRasterMap = new Map();
  const nativeHybridMap = new Map();
  for (const entry of nativeBatchResults) {
    if (entry.kind === 'image') {
      nativeRasterMap.set(entry.id, entry.runs);
      nativeHybridMap.set(entry.id, entry.runs);
    } else if (entry.mode === 'raster_ocr') {
      nativeRasterMap.set(entry.id, entry.runs);
    } else if (entry.mode === 'hybrid') {
      nativeHybridMap.set(entry.id, entry.runs);
    }
  }
  console.log('Native C++ batch completed cleanly.');

  console.log(`2/3 Launching Vite (port ${vitePort}) and Chrome CDP (port ${cdpPort}) for WasmDoc re-measurement...`);
  const vite = await startViteDevServer(vitePort);
  const httpSrv = await startNativeHybridHttpServer(tmpDir);
  const bridge = await startLocalFileBridge();
  for (const wl of WORKLOADS) bridge.registerFile(wl.id, wl.filePath);
  const chrome = await launchChromeCdp({ port: cdpPort });

  const wasmMap = new Map();
  const httpHybridMap = new Map();

  try {
    await chrome.send('Network.enable', {
      maxPostDataSize: 256,
      maxResourceBufferSize: 65536,
      maxTotalBufferSize: 262144,
    });
    await chrome.navigate(`${vite.url}/wasm-core-converter/`, 600);
    await chrome.evaluate(`(async () => {
      window.__scan = await import('/wasm-core-converter/src/engines/scanEngine.js');
      window.__ocr = await import('/wasm-core-converter/src/engines/ocrEngine.js');
      window.__pii = await import('/wasm-core-converter/src/engines/piiDetector.js');
      window.__red = await import('/wasm-core-converter/src/engines/redactionEngine.js');
      await window.__ocr.ensureOcrEngineLoaded({ lang: 'tur' });
      return true;
    })()`);

    // Engine warm-up (OpenCV.wasm + Tesseract.wasm)
    await chrome.evaluate(`(async () => {
      const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${WORKLOADS[0].id}`)});
      const buf = await resp.arrayBuffer();
      const f = new File([buf], 'warmup.jpg', { type: 'image/jpeg' });
      const prep = await window.__scan.prepareDocumentImage(f);
      await window.__scan.detectDocumentCorners(prep);
      return true;
    })()`);
    console.log('WasmDoc engine warm-up complete.');

    for (const wl of WORKLOADS) {
      const wlUrl = `${bridge.baseUrl}/get/${wl.id}`;
      console.log(`  -> [${wl.dataset}/${wl.id}] WasmDoc (${WARMUP_RUNS} warmup + ${MEASURED_RUNS} runs)...`);

      // Load file bytes once into browser memory (not counted in pipeline timer)
      await chrome.evaluate(`(async () => {
        const resp = await fetch(${JSON.stringify(wlUrl)});
        const buf = await resp.arrayBuffer();
        window.__curBuf = buf;
        window.__curBytes = new Uint8Array(buf);
        return buf.byteLength;
      })()`);

      const wasmRuns = [];
      for (let iter = 0; iter < WARMUP_RUNS + MEASURED_RUNS; iter += 1) {
        const isWarmup = iter < WARMUP_RUNS;
        const captureText = iter === WARMUP_RUNS; // first measured run captures text & routing
        const res = await chrome.evaluate(`(async () => {
          const f = new File([window.__curBuf], ${JSON.stringify(path.basename(wl.filePath))}, { type: ${JSON.stringify(wl.mime)} });
          const tTotal0 = performance.now();
          if (${JSON.stringify(wl.kind)} === 'image') {
            const t0 = performance.now();
            const prep = await window.__scan.prepareDocumentImage(f);
            const det = await window.__scan.detectDocumentCorners(prep);
            const detectMs = performance.now() - t0;

            const t1 = performance.now();
            const scanned = await window.__scan.scanAndExportDocument(
              { rgba: prep.rgba, width: prep.width, height: prep.height, fileName: f.name },
              det.corners,
              { enhanceMode: 'scan_color', outputFormat: 'png' }
            );
            const warpMs = performance.now() - t1;

            const t2 = performance.now();
            const ocrRes = await window.__ocr.recognizeImageOcr(scanned.blob, { lang: 'tur' });
            const ocrMs = performance.now() - t2;

            const t3 = performance.now();
            const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
            const piiMs = performance.now() - t3;

            const t4 = performance.now();
            const redRes = await window.__red.redactImageDocument(scanned.blob, piiRes.findings, {
              sourceWidth: ocrRes.pages[0].width,
              sourceHeight: ocrRes.pages[0].height,
              fileName: f.name,
              style: 'black',
              outputFormat: 'png',
            });
            const redactMs = performance.now() - t4;
            const totalMs = performance.now() - tTotal0;
            return {
              kind: 'image',
              sourceSummary: ocrRes.sourceSummary,
              pages: 1,
              detectMs: Number(detectMs.toFixed(2)),
              warpMs: Number(warpMs.toFixed(2)),
              extractStageMs: Number(ocrMs.toFixed(2)),
              ocrMs: Number(ocrMs.toFixed(2)),
              piiMs: Number(piiMs.toFixed(2)),
              redactMs: Number(redactMs.toFixed(2)),
              totalMs: Number(totalMs.toFixed(2)),
              outputBytes: redRes.blob.size,
              wordCount: ocrRes.totalWords,
              findings: piiRes.findings.length,
              extractedText: ${captureText ? 'ocrRes.fullText' : 'null'},
            };
          } else {
            const t2 = performance.now();
            const ocrRes = await window.__ocr.recognizePdfOcr(f, {
              lang: 'tur',
              pdfScale: 2.0,
              forceOcr: false,
              renderFirstPagePreview: false,
            });
            const ocrMs = performance.now() - t2;

            const t3 = performance.now();
            const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
            const piiMs = performance.now() - t3;

            const t4 = performance.now();
            const redRes = await window.__red.redactPdfDocument(f, ocrRes.pages, piiRes.findings, {
              style: 'black',
              paddingPx: 3,
              pdfScale: 2.0,
            });
            const redactMs = performance.now() - t4;
            const totalMs = performance.now() - tTotal0;
            return {
              kind: 'pdf',
              sourceSummary: ocrRes.sourceSummary,
              pages: ocrRes.pages.length,
              digitalPages: ocrRes.pages.filter((p) => p.source === 'pdf_text').length,
              ocrPages: ocrRes.pages.filter((p) => p.source === 'wasm_ocr').length,
              pageRoutes: ocrRes.pages.map((p) => ({
                pageNumber: p.pageNumber,
                route: p.source,
                wordCount: p.words.length,
              })),
              extractStageMs: Number(ocrMs.toFixed(2)),
              ocrMs: Number(ocrMs.toFixed(2)),
              piiMs: Number(piiMs.toFixed(2)),
              redactMs: Number(redactMs.toFixed(2)),
              totalMs: Number(totalMs.toFixed(2)),
              outputBytes: redRes.blob.size,
              wordCount: ocrRes.totalWords,
              findings: piiRes.findings.length,
              pageTexts: ${captureText ? 'ocrRes.pages.map((p) => p.text)' : 'null'},
              extractedText: ${captureText ? 'ocrRes.fullText' : 'null'},
            };
          }
        })()`);
        if (!isWarmup) wasmRuns.push(res);
      }
      wasmMap.set(wl.id, wasmRuns);

      // 3) Measure HTTP Server backed by Native Hybrid over real Chromium CDP Network Throttling
      const httpProfiles = {};
      const inputBytes = fs.statSync(wl.filePath).size;
      const wasmMedianTotal = computeStats(wasmRuns.map((r) => r.totalMs), 1).median;
      for (const [profileKey, profile] of Object.entries(NETWORK_PROFILES)) {
        if (profileKey === 'slow_4g' && !wl.slow4g) continue;
        await chrome.send('Network.emulateNetworkConditions', {
          offline: profile.offline,
          latency: profile.latency,
          downloadThroughput: profile.downloadThroughput,
          uploadThroughput: profile.uploadThroughput,
        });
        const netRes = await chrome.evaluate(`(async () => {
          const t0 = performance.now();
          const resp = await fetch(${JSON.stringify(`${httpSrv.url}/api/process`)}, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Workload-Kind': ${JSON.stringify(wl.kind)},
            },
            body: window.__curBytes,
          });
          const outBuf = await resp.arrayBuffer();
          const totalMs = performance.now() - t0;
          return {
            status: resp.status,
            serverComputeMs: Number(resp.headers.get('X-Server-Compute-Ms') || 0),
            outputBytes: outBuf.byteLength,
            totalMs: Number(totalMs.toFixed(1)),
          };
        })()`);
        const networkTransferMs = Number(Math.max(0, netRes.totalMs - netRes.serverComputeMs).toFixed(1));
        httpProfiles[profileKey] = {
          label: profile.label,
          uploadedBytes: inputBytes,
          outputBytes: netRes.outputBytes,
          serverComputeMs: netRes.serverComputeMs,
          networkTransferMs,
          totalMs: netRes.totalMs,
          wasmdocSpeedupVsHttpHybrid: safeRatio(netRes.totalMs, wasmMedianTotal, 2),
        };
      }
      await chrome.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
      httpHybridMap.set(wl.id, httpProfiles);
    }
  } finally {
    await chrome.close();
    await bridge.close();
    await httpSrv.close();
    try {
      vite.proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('3/3 Aggregating statistics, two-view decomposition, and text quality audit...');

  const workloadsOut = [];
  const csvRows = [];
  const textQualityChecks = [];

  for (const wl of WORKLOADS) {
    const inputBytes = fs.statSync(wl.filePath).size;
    const rRuns = nativeRasterMap.get(wl.id);
    const hRuns = nativeHybridMap.get(wl.id);
    const wRuns = wasmMap.get(wl.id);
    const httpProfiles = httpHybridMap.get(wl.id);
    const s4 = step4ById.get(wl.id) || null;

    const rTotalStats = computeStats(rRuns.map((r) => r.totalMs), 1);
    const hTotalStats = computeStats(hRuns.map((r) => r.totalMs), 1);
    const wTotalStats = computeStats(wRuns.map((r) => r.totalMs), 1);

    const rExtractStats = computeStats(rRuns.map((r) => r.extractStageMs), 1);
    const hExtractStats = computeStats(hRuns.map((r) => r.extractStageMs), 1);
    const wExtractStats = computeStats(wRuns.map((r) => r.extractStageMs), 1);

    const rRedactStats = computeStats(rRuns.map((r) => r.redactMs), 1);
    const hRedactStats = computeStats(hRuns.map((r) => r.redactMs), 1);
    const wRedactStats = computeStats(wRuns.map((r) => r.redactMs), 1);

    // Decomposed ratios (median = primary, mean = secondary)
    const pureWasmOverheadMedian = safeRatio(wTotalStats.median, hTotalStats.median, 2);
    const pureWasmOverheadMean = safeRatio(wTotalStats.mean, hTotalStats.mean, 2);
    const pureWasmExtractOverheadMedian = safeRatio(wExtractStats.median, hExtractStats.median, 2);

    const routingGainMedian = safeRatio(rTotalStats.median, hTotalStats.median, 2);
    const routingGainMean = safeRatio(rTotalStats.mean, hTotalStats.mean, 2);
    const routingExtractGainMedian = safeRatio(rExtractStats.median, hExtractStats.median, 2);

    const apparentWasmVsRasterMedian = safeRatio(wTotalStats.median, rTotalStats.median, 2);
    const apparentWasmVsRasterMean = safeRatio(wTotalStats.mean, rTotalStats.mean, 2);

    // Routing parity & text quality check for PDFs
    let routingParity = null;
    if (wl.kind === 'pdf') {
      const h0 = hRuns[0];
      const w0 = wRuns[0];
      const r0 = rRuns[0];
      const nativeRoutes = (h0.pageRoutes || []).map((p) => (p.route === 'pdf_text' ? 'pdf_text' : 'ocr'));
      const wasmRoutes = (w0.pageRoutes || []).map((p) => (p.route === 'pdf_text' ? 'pdf_text' : 'ocr'));
      const exactMatch =
        nativeRoutes.length === wasmRoutes.length &&
        nativeRoutes.every((val, i) => val === wasmRoutes[i]);

      routingParity = {
        pages: h0.pages,
        digitalPages: h0.digitalPages,
        ocrPages: h0.ocrPages,
        nativeHybridSourceSummary: h0.sourceSummary,
        wasmdocSourceSummary: w0.sourceSummary,
        nativeHybridPageRoutes: h0.pageRoutes,
        wasmdocPageRoutes: w0.pageRoutes,
        exactPageRoutingMatch: exactMatch,
      };

      // Per-page text quality verification on digital pages
      for (let i = 0; i < (h0.pageRoutes || []).length; i += 1) {
        const pr = h0.pageRoutes[i];
        const hTxt = (h0.pageTexts || [])[i] || '';
        const wTxt = (w0.pageTexts || [])[i] || '';
        const rTxt = (r0.pageTexts || [])[i] || '';
        const bowNativeHybridVsWasm = computeBowMetrics(wTxt, hTxt, { unicodeTurkish: true });
        const bowNativeHybridVsOcr = computeBowMetrics(rTxt, hTxt, { unicodeTurkish: true });
        const bowWasmVsOcr = computeBowMetrics(rTxt, wTxt, { unicodeTurkish: true });
        const hAlnumRatio = printableAsciiRatio(hTxt);
        const wAlnumRatio = printableAsciiRatio(wTxt);
        const cmapHealthy = pr.route !== 'pdf_text' ? null : (hAlnumRatio >= 0.5 && wAlnumRatio >= 0.5);

        textQualityChecks.push({
          workloadId: wl.id,
          pageNumber: pr.pageNumber,
          route: pr.route,
          nativeHybridWordCount: pr.wordCount,
          wasmdocWordCount: (w0.pageRoutes[i] || {}).wordCount ?? 0,
          nativeRasterOcrWordCount: (r0.pageRoutes[i] || {}).wordCount ?? 0,
          nativeHybridChars: hTxt.replace(/\s+/g, '').length,
          wasmdocChars: wTxt.replace(/\s+/g, '').length,
          nativeRasterOcrChars: rTxt.replace(/\s+/g, '').length,
          nativeHybridAlnumRatio: hAlnumRatio,
          wasmdocAlnumRatio: wAlnumRatio,
          toUnicodeCmapHealthy: cmapHealthy,
          pdftotextVsPdfjsBowF1Pct: bowNativeHybridVsWasm.f1Pct,
          pdftotextVsTesseractBowF1Pct: bowNativeHybridVsOcr.f1Pct,
          pdfjsVsTesseractBowF1Pct: bowWasmVsOcr.f1Pct,
          nativeHybridSample: hTxt.replace(/\s+/g, ' ').slice(0, 120),
          wasmdocSample: wTxt.replace(/\s+/g, ' ').slice(0, 120),
        });
      }
    }

    // Strip huge full-text strings from per-run raw arrays to keep JSON concise & clean
    const stripText = (runs) =>
      runs.map((r) => {
        const copy = { ...r };
        delete copy.extractedText;
        delete copy.pageTexts;
        return copy;
      });

    workloadsOut.push({
      dataset: wl.dataset,
      workloadId: wl.id,
      kind: wl.kind,
      inputBytes,
      routingParity,
      nativeRasterOcr: {
        totalMs: rTotalStats,
        extractStageMs: rExtractStats,
        redactMs: rRedactStats,
        rawRuns: stripText(rRuns),
      },
      nativeHybrid: {
        totalMs: hTotalStats,
        extractStageMs: hExtractStats,
        redactMs: hRedactStats,
        textLayerInspectMsMedian: computeStats(hRuns.map((r) => r.textLayerInspectMs || 0), 1).median,
        rawRuns: stripText(hRuns),
      },
      wasmdocBrowserWasm: {
        totalMs: wTotalStats,
        extractStageMs: wExtractStats,
        redactMs: wRedactStats,
        uploadedBytes: 0,
        rawRuns: stripText(wRuns),
      },
      decomposition: {
        pureWasmOverheadTotalMedian: pureWasmOverheadMedian,
        pureWasmOverheadTotalMean: pureWasmOverheadMean,
        pureWasmOverheadExtractMedian: pureWasmExtractOverheadMedian,
        architecturalRoutingGainTotalMedian: routingGainMedian,
        architecturalRoutingGainTotalMean: routingGainMean,
        architecturalRoutingGainExtractMedian: routingExtractGainMedian,
        apparentWasmToNativeRasterMedian: apparentWasmVsRasterMedian,
        apparentWasmToNativeRasterMean: apparentWasmVsRasterMean,
      },
      httpNativeHybridThrottled: httpProfiles,
      step4SingleRunReference: s4
        ? {
            wasmdocTotalMs: s4.wasmdocBrowserWasm?.totalMs ?? null,
            nativePngRasterTotalMs: s4.nativeLocalCpp?.totalMs ?? null,
            nativePngRenderMs: s4.nativeLocalCpp?.renderMs ?? null,
            step4Ratio: s4.wasmToNativeLatencyRatio ?? null,
          }
        : null,
    });

    csvRows.push({
      dataset: wl.dataset,
      workloadId: wl.id,
      kind: wl.kind,
      inputBytes,
      pages: wl.kind === 'pdf' ? routingParity.pages : 1,
      digitalPages: wl.kind === 'pdf' ? routingParity.digitalPages : 0,
      ocrPages: wl.kind === 'pdf' ? routingParity.ocrPages : 1,
      routeSummary: wl.kind === 'pdf' ? routingParity.nativeHybridSourceSummary : 'image_ocr',
      routingExactMatch: wl.kind === 'pdf' ? routingParity.exactPageRoutingMatch : true,
      nativeRasterTotalMedianMs: rTotalStats.median,
      nativeRasterTotalMeanMs: rTotalStats.mean,
      nativeRasterTotalStdMs: rTotalStats.std,
      nativeRasterTotalIqrMs: rTotalStats.iqr,
      nativeHybridTotalMedianMs: hTotalStats.median,
      nativeHybridTotalMeanMs: hTotalStats.mean,
      nativeHybridTotalStdMs: hTotalStats.std,
      nativeHybridTotalIqrMs: hTotalStats.iqr,
      wasmdocTotalMedianMs: wTotalStats.median,
      wasmdocTotalMeanMs: wTotalStats.mean,
      wasmdocTotalStdMs: wTotalStats.std,
      wasmdocTotalIqrMs: wTotalStats.iqr,
      nativeRasterExtractMedianMs: rExtractStats.median,
      nativeHybridExtractMedianMs: hExtractStats.median,
      wasmdocExtractMedianMs: wExtractStats.median,
      pureWasmOverheadTotalMedianX: pureWasmOverheadMedian,
      pureWasmOverheadExtractMedianX: pureWasmExtractOverheadMedian,
      routingGainTotalMedianX: routingGainMedian,
      routingGainExtractMedianX: routingExtractGainMedian,
      apparentWasmVsRasterMedianX: apparentWasmVsRasterMedian,
      httpHybridFiberMs: httpProfiles.fiber_wifi?.totalMs ?? '',
      httpHybridFast4gMs: httpProfiles.fast_4g?.totalMs ?? '',
      httpHybridSlow4gMs: httpProfiles.slow_4g?.totalMs ?? '',
      wasmdocSpeedupVsHttpHybridFiberX: httpProfiles.fiber_wifi?.wasmdocSpeedupVsHttpHybrid ?? '',
      wasmdocSpeedupVsHttpHybridFast4gX: httpProfiles.fast_4g?.wasmdocSpeedupVsHttpHybrid ?? '',
      wasmdocSpeedupVsHttpHybridSlow4gX: httpProfiles.slow_4g?.wasmdocSpeedupVsHttpHybrid ?? '',
    });

    console.log(
      `  [${wl.id}] Raster=${rTotalStats.median}ms | Hybrid=${hTotalStats.median}ms | WasmDoc=${wTotalStats.median}ms ` +
        `|| PureWasm=${pureWasmOverheadMedian}x | RoutingGain=${routingGainMedian}x | FiberHTTP(Hyb)=${httpProfiles.fiber_wifi.totalMs}ms`
    );
  }

  // Group aggregates
  const imgWls = workloadsOut.filter((w) => w.kind === 'image');
  const iphoneWls = workloadsOut.filter((w) => w.dataset === 'real_iphone13');
  const pdfWls = workloadsOut.filter((w) => w.kind === 'pdf');
  const digitalOrHybridPdfs = pdfWls.filter((w) => (w.routingParity?.digitalPages || 0) > 0);
  const pureDigitalPdfs = pdfWls.filter((w) => w.routingParity?.nativeHybridSourceSummary === 'pdf_text');
  const pureScannedPdfs = pdfWls.filter((w) => w.routingParity?.nativeHybridSourceSummary === 'native_ocr');

  const aggGroup = (list) => ({
    count: list.length,
    nativeRasterTotalMedianMs: computeStats(list.map((w) => w.nativeRasterOcr.totalMs.median), 1),
    nativeHybridTotalMedianMs: computeStats(list.map((w) => w.nativeHybrid.totalMs.median), 1),
    wasmdocTotalMedianMs: computeStats(list.map((w) => w.wasmdocBrowserWasm.totalMs.median), 1),
    pureWasmOverheadGeomeanX: geometricMean(list.map((w) => w.decomposition.pureWasmOverheadTotalMedian), 2),
    pureWasmOverheadMeanX: Number(
      (list.reduce((s, w) => s + w.decomposition.pureWasmOverheadTotalMedian, 0) / Math.max(1, list.length)).toFixed(2)
    ),
    routingGainGeomeanX: geometricMean(list.map((w) => w.decomposition.architecturalRoutingGainTotalMedian), 2),
    routingGainMeanX: Number(
      (list.reduce((s, w) => s + w.decomposition.architecturalRoutingGainTotalMedian, 0) / Math.max(1, list.length)).toFixed(2)
    ),
    routingExtractGainGeomeanX: geometricMean(
      list.map((w) => w.decomposition.architecturalRoutingGainExtractMedian),
      2
    ),
    apparentWasmVsRasterGeomeanX: geometricMean(
      list.map((w) => w.decomposition.apparentWasmToNativeRasterMedian),
      2
    ),
  });

  const summary = {
    measuredRunsPerWorkload: MEASURED_RUNS,
    warmupRunsPerWorkload: WARMUP_RUNS,
    workloadCount: workloadsOut.length,
    allPdfRoutingExactMatch: pdfWls.every((w) => w.routingParity?.exactPageRoutingMatch === true),
    groups: {
      all8Workloads: aggGroup(workloadsOut),
      all4Images: aggGroup(imgWls),
      iphone13Images3: aggGroup(iphoneWls),
      all4Pdfs: aggGroup(pdfWls),
      pdfsWithDigitalPages3: aggGroup(digitalOrHybridPdfs),
      pureDigitalPdf1: aggGroup(pureDigitalPdfs),
      pureScannedPdf1: aggGroup(pureScannedPdfs),
    },
    totalBytesUploadedByWasmdoc: 0,
    totalBytesUploadedByHttpPerRun: workloadsOut.reduce((s, w) => s + w.inputBytes, 0),
  };

  const report = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    hardware: `${os.platform()} ${os.arch()} (${os.cpus()[0]?.model || 'unknown'}, ${Math.round(os.totalmem() / 1024 ** 3)} GB RAM)`,
    toolVersions: getToolVersions(),
    protocol: {
      measuredRunsPerWorkload: MEASURED_RUNS,
      warmupRunsPerWorkload: WARMUP_RUNS,
      wasmdocReMeasuredFreshly: true,
      nativePdfRasterFormat: 'pdftoppm -r 144 (lossless uncompressed PPM; avoids Poppler libpng compression bottleneck discovered in step4_real)',
      nativeHybridRoutingRule: process.env.WASMDOC_ROUTING_RULE === 'v2' ? 'v2 legacy' : 'v2.1: >=4 non-space chars, readable token, alnum >=30%, corrupt <=15%, exclude page numbers',
      engineTree: execFileSync('git', ['rev-parse','HEAD:src'], {cwd: REPO_ROOT, encoding:'utf8'}).trim(),
      networkProfiles: NETWORK_PROFILES,
    },
    summary,
    textQualityChecks,
    workloads: workloadsOut,
  };

  const jsonPath = path.join(OUT_DIR, 'native_hybrid_results.json');
  const csvPath = path.join(OUT_DIR, 'native_hybrid_comparison.csv');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  writeCsv(csvPath, Object.keys(csvRows[0]), csvRows);

  console.log('\n=== NATIVE HYBRID DECOMPOSITION SUMMARY ===');
  console.log(JSON.stringify(summary.groups, null, 2));
  console.log('Saved JSON:', jsonPath);
  console.log('Saved CSV:', csvPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
