import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeStats,
  ensureDir,
  getGitCommitHash,
  writeCsv,
} from '../step1/common.mjs';
import { launchChromeCdp, startLocalFileBridge } from '../common/chrome_cdp.mjs';

const STEP4_REAL_RESULTS_DIR = path.join(REPO_ROOT, 'benchmarks/results/step4_real');
const CAM_DIR = path.join(EXTERNAL_DIR, 'real_camera');
const DOCSCAN_IMG_DIR = path.join(EXTERNAL_DIR, 'docscanner', 'images');
const REAL_DATA_DIR = path.join(EXTERNAL_DIR, 'real_datasets');
const DOCLAYNET_DIR = path.join(REAL_DATA_DIR, 'doclaynet');
const RG_DIR = path.join(REAL_DATA_DIR, 'resmigazete');
const NATIVE_PY = '/tmp/wasmdoc-bench-venv/bin/python';
const NATIVE_SCRIPT = path.join(REPO_ROOT, 'benchmarks/step4/native_pipeline.py');

// %100 gerçek, literatürde ve gerçek hayatta kabul görmüş iş yükleri (sıfır sentetik PDF)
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

// Gerçek Chromium CDP Network.emulateNetworkConditions profilleri (byte/sn)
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

function runNativePipelineSync(kind, inPath, outPath) {
  const out = execFileSync(NATIVE_PY, [NATIVE_SCRIPT, kind, inPath, outPath], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function runNativePipelineAsync(kind, inPath, outPath) {
  return new Promise((resolve, reject) => {
    execFile(NATIVE_PY, [NATIVE_SCRIPT, kind, inPath, outPath], { maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(JSON.parse(stdout));
    });
  });
}

async function startLocalHttpOcrServer(tmpDir) {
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

        const stats = await runNativePipelineAsync(kind, inPath, outPath);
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
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return { url, proc };
    } catch {
      // bekliyor
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill('SIGKILL');
  throw new Error(`Vite başlatılamadı (${url}).`);
}

async function main() {
  ensureDir(STEP4_REAL_RESULTS_DIR);
  for (const wl of WORKLOADS) {
    if (!fs.existsSync(wl.filePath)) {
      throw new Error(`Gerçek veri dosyası bulunamadı: ${wl.filePath}`);
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-step4-real-'));
  const vitePort = 4625 + Math.floor(Math.random() * 150);
  const vite = await startViteDevServer(vitePort);
  const httpSrv = await startLocalHttpOcrServer(tmpDir);
  const bridge = await startLocalFileBridge();
  for (const wl of WORKLOADS) bridge.registerFile(wl.id, wl.filePath);
  const chrome = await launchChromeCdp();

  const perRunRows = [];
  const comparison = [];

  try {
    console.log('Chrome CDP bağlandı, Vite sayfası ve Wasm motorları yükleniyor...');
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

    // OpenCV.wasm ön-ısıtma
    await chrome.evaluate(`(async () => {
      const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${WORKLOADS[0].id}`)});
      const buf = await resp.arrayBuffer();
      const f = new File([buf], 'warmup.jpg', { type: 'image/jpeg' });
      const prep = await window.__scan.prepareDocumentImage(f);
      await window.__scan.detectDocumentCorners(prep);
      return true;
    })()`);
    console.log('WasmDoc (OpenCV.wasm + Tesseract.wasm) ön-ısıtma tamamlandı.');

    for (const wl of WORKLOADS) {
      const fileBytes = fs.readFileSync(wl.filePath);
      const inputBytes = fileBytes.byteLength;
      const wlUrl = `${bridge.baseUrl}/get/${wl.id}`;

      // A) WasmDoc In-Browser (Real Chrome, 0 B external upload)
      console.log(`  -> [${wl.dataset}/${wl.id}] A) WasmDoc başlıyor (${(inputBytes / 1024).toFixed(0)} KB)...`);
      const wasmRes = await chrome.evaluate(`(async () => {
        const resp = await fetch(${JSON.stringify(wlUrl)});
        const buf = await resp.arrayBuffer();
        const f = new File([buf], ${JSON.stringify(path.basename(wl.filePath))}, { type: ${JSON.stringify(wl.mime)} });
        window.__step4LastBytes = new Uint8Array(buf);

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
            detectMs: Number(detectMs.toFixed(1)),
            warpMs: Number(warpMs.toFixed(1)),
            ocrMs: Number(ocrMs.toFixed(1)),
            piiMs: Number(piiMs.toFixed(2)),
            redactMs: Number(redactMs.toFixed(1)),
            totalMs: Number(totalMs.toFixed(1)),
            outputBytes: redRes.blob.size,
            findings: piiRes.findings.length,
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
            sourceSummary: ocrRes.sourceSummary,
            pageCount: ocrRes.pages.length,
            ocrMs: Number(ocrMs.toFixed(1)),
            piiMs: Number(piiMs.toFixed(2)),
            redactMs: Number(redactMs.toFixed(1)),
            totalMs: Number(totalMs.toFixed(1)),
            outputBytes: redRes.blob.size,
            findings: piiRes.findings.length,
          };
        }
      })()`);

      perRunRows.push({
        dataset: wl.dataset,
        workloadId: wl.id,
        kind: wl.kind,
        architecture: 'wasmdoc_browser_wasm',
        networkProfile: 'offline_zero_upload',
        inputBytes,
        uploadedBytes: 0,
        outputBytes: wasmRes.outputBytes,
        serverComputeMs: null,
        totalMs: wasmRes.totalMs,
      });

      // B) Native C++ Full-Pipeline Baseline (aynı Apple M2 işlemci, yerel Python cv2 + tesseract 5.5.5)
      const nativeOutPath = path.join(tmpDir, `native_${wl.id}.${wl.kind === 'pdf' ? 'pdf' : 'png'}`);
      const nativeRes = runNativePipelineSync(wl.kind, wl.filePath, nativeOutPath);
      perRunRows.push({
        dataset: wl.dataset,
        workloadId: wl.id,
        kind: wl.kind,
        architecture: 'native_cpp_local',
        networkProfile: 'local_native',
        inputBytes,
        uploadedBytes: 0,
        outputBytes: nativeRes.outputBytes,
        serverComputeMs: nativeRes.totalMs,
        totalMs: nativeRes.totalMs,
      });

      // C) Real Local HTTP Server + Real Chromium CDP Network Throttling
      const httpProfiles = {};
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
            body: window.__step4LastBytes,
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
          wasmdocSpeedupVsHttp: Number((netRes.totalMs / wasmRes.totalMs).toFixed(2)),
        };

        perRunRows.push({
          dataset: wl.dataset,
          workloadId: wl.id,
          kind: wl.kind,
          architecture: 'http_server_cdp_throttled',
          networkProfile: profileKey,
          inputBytes,
          uploadedBytes: inputBytes,
          outputBytes: netRes.outputBytes,
          serverComputeMs: netRes.serverComputeMs,
          totalMs: netRes.totalMs,
        });
      }

      await chrome.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });

      const wasmToNativeRatio = Number((wasmRes.totalMs / nativeRes.totalMs).toFixed(2));
      comparison.push({
        dataset: wl.dataset,
        workloadId: wl.id,
        kind: wl.kind,
        inputBytes,
        wasmdocBrowserWasm: { ...wasmRes, uploadedBytes: 0 },
        nativeLocalCpp: { ...nativeRes, uploadedBytes: 0 },
        wasmToNativeLatencyRatio: wasmToNativeRatio,
        httpServerThrottled: httpProfiles,
      });

      console.log(
        `[${wl.dataset}/${wl.id}] WasmDoc=${wasmRes.totalMs} ms (0 B) | Native=${nativeRes.totalMs} ms (${wasmToNativeRatio}×) | Fiber=${httpProfiles.fiber_wifi.totalMs} ms | Fast4G=${httpProfiles.fast_4g.totalMs} ms` +
          (httpProfiles.slow_4g ? ` | Slow4G=${httpProfiles.slow_4g.totalMs} ms` : '')
      );
    }

    const iphoneComps = comparison.filter((c) => c.dataset === 'real_iphone13');
    const allImageComps = comparison.filter((c) => c.kind === 'image');
    const allPdfComps = comparison.filter((c) => c.kind === 'pdf');

    const summary = {
      workloadCount: comparison.length,
      iphone13Count: iphoneComps.length,
      iphone13WasmdocTotalMs: computeStats(iphoneComps.map((c) => c.wasmdocBrowserWasm.totalMs), 1),
      iphone13NativeTotalMs: computeStats(iphoneComps.map((c) => c.nativeLocalCpp.totalMs), 1),
      iphone13WasmToNativeRatioMean: Number(
        (iphoneComps.reduce((s, c) => s + c.wasmToNativeLatencyRatio, 0) / iphoneComps.length).toFixed(2)
      ),
      iphone13HttpFiberTotalMs: computeStats(iphoneComps.map((c) => c.httpServerThrottled.fiber_wifi.totalMs), 1),
      iphone13HttpFast4gTotalMs: computeStats(iphoneComps.map((c) => c.httpServerThrottled.fast_4g.totalMs), 1),
      allImagesCount: allImageComps.length,
      allImagesWasmToNativeRatioMean: Number(
        (allImageComps.reduce((s, c) => s + c.wasmToNativeLatencyRatio, 0) / allImageComps.length).toFixed(2)
      ),
      realPdfsCount: allPdfComps.length,
      realPdfsWasmdocTotalMs: computeStats(allPdfComps.map((c) => c.wasmdocBrowserWasm.totalMs), 1),
      realPdfsNativeTotalMs: computeStats(allPdfComps.map((c) => c.nativeLocalCpp.totalMs), 1),
      realPdfsHttpFiberTotalMs: computeStats(allPdfComps.map((c) => c.httpServerThrottled.fiber_wifi.totalMs), 1),
      realPdfsHttpFast4gTotalMs: computeStats(allPdfComps.map((c) => c.httpServerThrottled.fast_4g.totalMs), 1),
      realPdfsHttpSlow4gTotalMs: computeStats(allPdfComps.map((c) => c.httpServerThrottled.slow_4g.totalMs), 1),
      totalBytesUploadedByWasmdoc: 0,
      totalBytesUploadedByHttpPerRun: comparison.reduce((s, c) => s + c.inputBytes, 0),
    };

    const report = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      frozenEngineCommit: '1905266',
      hardware: `${os.platform()} ${os.arch()} (${os.cpus()[0]?.model || 'unknown'}, ${Math.round(os.totalmem() / 1024 ** 3)} GB RAM)`,
      methodologyNotes: [
        'Tüm iş yükleri gerçek dünyadan ve kabul görmüş açık veri setlerinden (iPhone 13 12 MP, DocScanner, IBM DocLayNet-v1.2, T.C. Resmî Gazete 2026) alınmıştır; sentetik PDF yoktur.',
        'Hem WasmDoc hem Native C++ boru hattı aynı donanımda (Apple M2) aynı Tesseract tur dil modelini çalıştırır. WasmDoc dijital PDF sayfalarında gömülü PDF.js metin katmanını otomatik seçerken, native_pipeline.py her PDF sayfasını raster+OCR ile işler.',
      ],
      networkProfiles: NETWORK_PROFILES,
      summary,
      workloads: comparison,
    };

    const jsonPath = path.join(STEP4_REAL_RESULTS_DIR, 'step4_real_architecture_results.json');
    const csvPath = path.join(STEP4_REAL_RESULTS_DIR, 'step4_real_per_run.csv');
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    writeCsv(
      csvPath,
      [
        'dataset',
        'workloadId',
        'kind',
        'architecture',
        'networkProfile',
        'inputBytes',
        'uploadedBytes',
        'outputBytes',
        'serverComputeMs',
        'totalMs',
      ],
      perRunRows
    );

    console.log('\n=== ADIM 4 (GERÇEK VERİLER) MİMARİ KARŞILAŞTIRMA ÖZETİ ===');
    console.log(JSON.stringify(summary, null, 2));
    console.log('Kaydedildi:', jsonPath);
  } finally {
    await chrome.close();
    await bridge.close();
    await httpSrv.close();
    try {
      vite.proc.kill('SIGTERM');
    } catch {
      // yoksay
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
