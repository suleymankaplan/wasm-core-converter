import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { EXTERNAL_DIR, REPO_ROOT, ensureDir, getGitCommitHash, writeCsv } from '../../step1/common.mjs';
import { launchChromeCdp, startLocalFileBridge } from '../../common/chrome_cdp.mjs';

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/network_crossover');
const NATIVE_PY = fs.existsSync('/tmp/wasmdoc-bench-venv/bin/python')
  ? '/tmp/wasmdoc-bench-venv/bin/python'
  : 'python3';
const NATIVE_SCRIPT = path.join(REPO_ROOT, 'benchmarks/paper_upgrades/native_hybrid/native_pipelines.py');

const CAM_DIR = path.join(EXTERNAL_DIR, 'real_camera');
const DOCSCAN_IMG_DIR = path.join(EXTERNAL_DIR, 'docscanner', 'images');
const DOCLAYNET_DIR = path.join(EXTERNAL_DIR, 'real_datasets', 'doclaynet');
const RG_DIR = path.join(EXTERNAL_DIR, 'real_datasets', 'resmigazete');

const WARMUP_ROUNDS = 1;
const MEASURED_ROUNDS = 5;
const SEED = 20261217;
const TIE_THRESHOLD_PCT = 1.0; // ±%1 beraberlik esigi (PROTOCOL_FREEZE.md)

// 4 Kalibrasyon (ana belge tipleri) + 4 Ayri Orneklem-Disi Dogrulama belgesi
const WORKLOADS = [
  {
    id: 'P01_normal',
    role: 'calibration',
    category: '12 MP Fotoğraf (iPhone 13)',
    kind: 'image',
    mime: 'image/jpeg',
    filePath: path.join(CAM_DIR, 'P01_normal.jpg'),
  },
  {
    id: 'doclaynet_01_financial_reports_off0',
    role: 'calibration',
    category: 'Dijital PDF (1 Sayfa)',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(DOCLAYNET_DIR, 'doclaynet_01_financial_reports_off0.pdf'),
  },
  {
    id: 'rg_05_20260108-7',
    role: 'calibration',
    category: 'Taranmış / Bozuk CMap PDF (3 Sayfa)',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(RG_DIR, 'rg_05_20260108-7.pdf'),
  },
  {
    id: 'rg_18_20260122-9',
    role: 'calibration',
    category: 'Hibrit PDF (2 Sayfa)',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(RG_DIR, 'rg_18_20260122-9.pdf'),
  },
  // --- Ayri Orneklem-Disi Model Dogrulama Belgeleri ---
  {
    id: 'docscan_17_printed_a4_S1',
    role: 'validation',
    category: 'Kamera Fotoğrafı — Basılı A4 (Doğrulama)',
    kind: 'image',
    mime: 'image/jpeg',
    filePath: path.join(DOCSCAN_IMG_DIR, 'docscan_17_printed_a4_S1.jpg'),
  },
  {
    id: 'docscan_03_handwritten_S3',
    role: 'validation',
    category: 'Perspektifli Fotoğraf — S3 (Doğrulama)',
    kind: 'image',
    mime: 'image/jpeg',
    filePath: path.join(DOCSCAN_IMG_DIR, 'docscan_03_handwritten_S3.jpg'),
  },
  {
    id: 'doclaynet_04_financial_reports_off550',
    role: 'validation',
    category: 'Büyük Dijital PDF — 398 KB (Doğrulama)',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(DOCLAYNET_DIR, 'doclaynet_04_financial_reports_off550.pdf'),
  },
  {
    id: 'rg_14_20260119-15',
    role: 'validation',
    category: 'Çok Sayfalı Taranmış PDF — 5 Sayfa (Doğrulama)',
    kind: 'pdf',
    mime: 'application/pdf',
    filePath: path.join(RG_DIR, 'rg_14_20260119-15.pdf'),
  },
];

// SI 1 Mbps = 1_000_000 bit/s = 125_000 bayt/s (analitik model ile birebir birim tutarliligi)
const mbpsToBytesPerSec = (mbps) => (mbps * 1_000_000) / 8;

const EXP_A_PROFILES = [0.5, 1.6, 5, 10, 15, 25, 50, 100].map((upMbps, idx) => ({
  id: `P${idx + 1}_${upMbps}Mbps`,
  exp: 'exp_a_controlled',
  label: `P${idx + 1} (${upMbps}↑ / 100↓ Mbps, 40 ms)`,
  upMbps,
  downMbps: 100,
  rttMs: 40,
  uploadThroughput: mbpsToBytesPerSec(upMbps),
  downloadThroughput: mbpsToBytesPerSec(100),
}));

const EXP_B_PROFILES = [
  {
    id: 'fiber',
    exp: 'exp_b_realistic',
    label: 'Fiber / Wi-Fi (20↑ / 50↓ Mbps, 20 ms)',
    upMbps: 20,
    downMbps: 50,
    rttMs: 20,
    uploadThroughput: mbpsToBytesPerSec(20),
    downloadThroughput: mbpsToBytesPerSec(50),
  },
  {
    id: 'fast_4g',
    exp: 'exp_b_realistic',
    label: 'Fast 4G / LTE (5↑ / 10↓ Mbps, 60 ms)',
    upMbps: 5,
    downMbps: 10,
    rttMs: 60,
    uploadThroughput: mbpsToBytesPerSec(5),
    downloadThroughput: mbpsToBytesPerSec(10),
  },
  {
    id: 'slow_4g',
    exp: 'exp_b_realistic',
    label: 'Slow 4G / Mobil (0.75↑ / 1.6↓ Mbps, 150 ms)',
    upMbps: 0.75,
    downMbps: 1.6,
    rttMs: 150,
    uploadThroughput: mbpsToBytesPerSec(0.75),
    downloadThroughput: mbpsToBytesPerSec(1.6),
  },
];

const ALL_PROFILES = [...EXP_A_PROFILES, ...EXP_B_PROFILES];

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng(arr, rng) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function quantile(arr, q) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

function summarizeDist(arr, digits = 1) {
  if (!arr.length) return { n: 0, mean: 0, median: 0, iqr: 0, p25: 0, p75: 0, p95: 0, min: 0, max: 0 };
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  const p25 = quantile(arr, 0.25);
  const med = quantile(arr, 0.5);
  const p75 = quantile(arr, 0.75);
  const p95 = quantile(arr, 0.95);
  return {
    n: arr.length,
    mean: Number(mean.toFixed(digits)),
    median: Number(med.toFixed(digits)),
    p25: Number(p25.toFixed(digits)),
    p75: Number(p75.toFixed(digits)),
    iqr: Number((p75 - p25).toFixed(digits)),
    p95: Number(p95.toFixed(digits)),
    min: Number(Math.min(...arr).toFixed(digits)),
    max: Number(Math.max(...arr).toFixed(digits)),
  };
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
  let optionsCount = 0;
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'X-Server-Compute-Ms, X-Output-Bytes');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

    if (req.method === 'OPTIONS') {
      optionsCount += 1;
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'POST' && req.url?.startsWith('/api/process')) {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        const kind = u.searchParams.get('kind') === 'pdf' ? 'pdf' : 'image';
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
    getOptionsCount: () => optionsCount,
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

/**
 * 1/B_up uzayinda (T_server 1/B_up'a dogrusal oldugu icin fiziksel olarak tutarli)
 * olculen gecis esigini (Mbps) interpole eder.
 */
function interpolateMeasuredCrossoverMbps(tClientMs, expAPoints) {
  // expAPoints: upMbps artan sirada [{ upMbps, medianTotalMs }]
  const sorted = [...expAPoints].sort((a, b) => a.upMbps - b.upMbps);
  const slowest = sorted[0];
  const fastest = sorted[sorted.length - 1];

  if (fastest.medianTotalMs >= tClientMs) {
    return { status: 'client_always_faster_gt100', mbps: null, display: '>100 Mbps (İstemci her hızda hızlı)' };
  }
  if (slowest.medianTotalMs < tClientMs) {
    return { status: 'server_always_faster_lt0.5', mbps: null, display: '<0.5 Mbps (Sunucu her hızda hızlı)' };
  }

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (a.medianTotalMs >= tClientMs && b.medianTotalMs <= tClientMs) {
      const invA = 1 / a.upMbps;
      const invB = 1 / b.upMbps;
      const frac =
        a.medianTotalMs === b.medianTotalMs
          ? 0.5
          : (tClientMs - a.medianTotalMs) / (b.medianTotalMs - a.medianTotalMs);
      const invCross = invA + frac * (invB - invA);
      const crossMbps = 1 / invCross;
      return {
        status: 'crossed',
        mbps: Number(crossMbps.toFixed(2)),
        bracket: [a.upMbps, b.upMbps],
        display: `${crossMbps.toFixed(2)} Mbps`,
      };
    }
  }
  return { status: 'no_crossing', mbps: null, display: '—' };
}

function predictServerMs(sInBytes, sOutBytes, tNativeMs, upMbps, downMbps, tNetworkMs) {
  const tUpMs = ((8 * sInBytes) / (upMbps * 1_000_000)) * 1000;
  const tDownMs = ((8 * sOutBytes) / (downMbps * 1_000_000)) * 1000;
  return tNativeMs + tUpMs + tDownMs + tNetworkMs;
}

function predictCriticalMbps(sInBytes, sOutBytes, tClientMs, tNativeMs, downMbps, tNetworkMs) {
  const tDownMs = ((8 * sOutBytes) / (downMbps * 1_000_000)) * 1000;
  const denomSec = (tClientMs - tNativeMs - tDownMs - tNetworkMs) / 1000;
  if (denomSec <= 0) {
    return { status: 'non_positive_denom', mbps: null, denomMs: Number((denomSec * 1000).toFixed(1)), display: '∞ (Payda ≤ 0)' };
  }
  const bCritBps = (8 * sInBytes) / denomSec;
  const bCritMbps = bCritBps / 1_000_000;
  return {
    status: 'finite',
    mbps: Number(bCritMbps.toFixed(2)),
    denomMs: Number((denomSec * 1000).toFixed(1)),
    display: `${bCritMbps.toFixed(2)} Mbps`,
  };
}

async function main() {
  ensureDir(OUT_DIR);
  for (const wl of WORKLOADS) {
    if (!fs.existsSync(wl.filePath)) throw new Error(`Eksik belge: ${wl.filePath}`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-wp7-crossover-'));
  const vitePort = 4771 + Math.floor(Math.random() * 40);
  const cdpPort = 9520 + Math.floor(Math.random() * 200);

  console.log(`=== WP7–WP8 Kontrollü Bant Genişliği Geçiş Deneyi (${WORKLOADS.length} belge × ${ALL_PROFILES.length} ağ profili, ${WARMUP_ROUNDS} ısınma + N=${MEASURED_ROUNDS}) ===`);

  const vite = await startViteDevServer(vitePort);
  const httpSrv = await startNativeHybridHttpServer(tmpDir);
  const bridge = await startLocalFileBridge();
  for (const wl of WORKLOADS) bridge.registerFile(wl.id, wl.filePath);
  const chrome = await launchChromeCdp({ port: cdpPort });

  const rawCsvRows = [];
  const workloadResults = [];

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

    // Motor isinmasi
    await chrome.evaluate(`(async () => {
      const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${WORKLOADS[0].id}`)});
      const buf = await resp.arrayBuffer();
      const f = new File([buf], 'warmup.jpg', { type: 'image/jpeg' });
      const prep = await window.__scan.prepareDocumentImage(f);
      await window.__scan.detectDocumentCorners(prep);
      return true;
    })()`);

    for (let wlIdx = 0; wlIdx < WORKLOADS.length; wlIdx += 1) {
      const wl = WORKLOADS[wlIdx];
      const inputBytes = fs.statSync(wl.filePath).size;
      const tWl0 = Date.now();
      console.log(`\n[${wlIdx + 1}/${WORKLOADS.length}] ${wl.id} (${wl.role}, ${(inputBytes / 1024).toFixed(1)} KB)...`);

      await chrome.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });

      await chrome.evaluate(`(async () => {
        const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${wl.id}`)});
        const buf = await resp.arrayBuffer();
        window.__curBuf = buf;
        window.__curBytes = new Uint8Array(buf);
        return buf.byteLength;
      })()`);

      // 1) WasmDoc istemci (1 isinma + N=5 olcum)
      const clientRuns = [];
      for (let iter = 0; iter < WARMUP_ROUNDS + MEASURED_ROUNDS; iter += 1) {
        const isWarmup = iter < WARMUP_ROUNDS;
        const res = await chrome.evaluate(`(async () => {
          const f = new File([window.__curBuf], ${JSON.stringify(path.basename(wl.filePath))}, { type: ${JSON.stringify(wl.mime)} });
          const tTotal0 = performance.now();
          if (${JSON.stringify(wl.kind)} === 'image') {
            const prep = await window.__scan.prepareDocumentImage(f);
            const det = await window.__scan.detectDocumentCorners(prep);
            const scanned = await window.__scan.scanAndExportDocument(
              { rgba: prep.rgba, width: prep.width, height: prep.height, fileName: f.name },
              det.corners,
              { enhanceMode: 'scan_color', outputFormat: 'png' }
            );
            const ocrRes = await window.__ocr.recognizeImageOcr(scanned.blob, { lang: 'tur' });
            const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
            const redRes = await window.__red.redactImageDocument(scanned.blob, piiRes.findings, {
              sourceWidth: ocrRes.pages[0].width,
              sourceHeight: ocrRes.pages[0].height,
              fileName: f.name,
              style: 'black',
              outputFormat: 'png',
            });
            return {
              totalMs: Number((performance.now() - tTotal0).toFixed(1)),
              outputBytes: redRes.blob.size,
              pages: 1,
              digitalPages: 0,
              ocrPages: 1,
              findings: piiRes.findings.length,
            };
          } else {
            const ocrRes = await window.__ocr.recognizePdfOcr(f, {
              lang: 'tur',
              pdfScale: 2.0,
              forceOcr: false,
              renderFirstPagePreview: false,
            });
            const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
            const redRes = await window.__red.redactPdfDocument(f, ocrRes.pages, piiRes.findings, {
              style: 'black',
              paddingPx: 3,
              pdfScale: 2.0,
            });
            return {
              totalMs: Number((performance.now() - tTotal0).toFixed(1)),
              outputBytes: redRes.blob.size,
              pages: ocrRes.pages.length,
              digitalPages: ocrRes.pages.filter((p) => p.source === 'pdf_text').length,
              ocrPages: ocrRes.pages.filter((p) => p.source === 'wasm_ocr').length,
              findings: piiRes.findings.length,
            };
          }
        })()`);
        if (!isWarmup) {
          clientRuns.push(res);
          rawCsvRows.push({
            workloadId: wl.id,
            role: wl.role,
            kind: wl.kind,
            mode: 'wasmdoc_client',
            exp: 'client',
            profileId: 'local_offline',
            round: iter - WARMUP_ROUNDS + 1,
            orderInRound: 0,
            upMbps: 0,
            downMbps: 0,
            rttMs: 0,
            inputBytes,
            outputBytes: res.outputBytes,
            serverComputeMs: 0,
            transferMs: 0,
            totalMs: res.totalMs,
          });
        }
      }
      const clientStats = summarizeDist(clientRuns.map((r) => r.totalMs), 1);
      console.log(
        `  WasmDoc istemci: med=${clientStats.median} ms (IQR=${clientStats.iqr}, P95=${clientStats.p95}) | ` +
          `sayfa=${clientRuns[0].pages} (dij=${clientRuns[0].digitalPages}, ocr=${clientRuns[0].ocrPages})`
      );

      // 2) HTTP Native Hybrid: 1 isinma turu + 5 olcum turu (her turda 11 profil rastgele sirada!)
      const runsByProfile = Object.fromEntries(ALL_PROFILES.map((p) => [p.id, []]));

      for (let round = 0; round < WARMUP_ROUNDS + MEASURED_ROUNDS; round += 1) {
        const isWarmup = round < WARMUP_ROUNDS;
        const rng = createRng(SEED + wlIdx * 100 + round);
        const orderedProfiles = shuffleWithRng(ALL_PROFILES, rng);

        for (let ordIdx = 0; ordIdx < orderedProfiles.length; ordIdx += 1) {
          const prof = orderedProfiles[ordIdx];
          await chrome.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: prof.rttMs,
            downloadThroughput: prof.downloadThroughput,
            uploadThroughput: prof.uploadThroughput,
          });

          const netRes = await chrome.evaluate(`(async () => {
            const t0 = performance.now();
            const resp = await fetch(${JSON.stringify(`${httpSrv.url}/api/process?kind=${wl.kind}`)}, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain' },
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

          if (netRes.status !== 200) {
            throw new Error(`HTTP ${netRes.status} on ${wl.id}/${prof.id}`);
          }
          const transferMs = Number(Math.max(0, netRes.totalMs - netRes.serverComputeMs).toFixed(1));

          if (!isWarmup) {
            runsByProfile[prof.id].push({
              serverComputeMs: netRes.serverComputeMs,
              transferMs,
              totalMs: netRes.totalMs,
              outputBytes: netRes.outputBytes,
            });
            rawCsvRows.push({
              workloadId: wl.id,
              role: wl.role,
              kind: wl.kind,
              mode: 'http_native_hybrid',
              exp: prof.exp,
              profileId: prof.id,
              round: round - WARMUP_ROUNDS + 1,
              orderInRound: ordIdx + 1,
              upMbps: prof.upMbps,
              downMbps: prof.downMbps,
              rttMs: prof.rttMs,
              inputBytes,
              outputBytes: netRes.outputBytes,
              serverComputeMs: netRes.serverComputeMs,
              transferMs,
              totalMs: netRes.totalMs,
            });
          }
        }
        console.log(`  Tur ${isWarmup ? 'Isınma' : `${round}/${MEASURED_ROUNDS}`} tamamlandı (${((Date.now() - tWl0) / 1000).toFixed(0)} sn)`);
      }

      const profileSummaries = {};
      for (const prof of ALL_PROFILES) {
        const arr = runsByProfile[prof.id];
        const totalSt = summarizeDist(arr.map((x) => x.totalMs), 1);
        const srvSt = summarizeDist(arr.map((x) => x.serverComputeMs), 1);
        const trSt = summarizeDist(arr.map((x) => x.transferMs), 1);
        const outBytes = arr[0]?.outputBytes || 0;
        const diffPct =
          Math.min(totalSt.median, clientStats.median) > 0
            ? (Math.abs(totalSt.median - clientStats.median) / Math.min(totalSt.median, clientStats.median)) * 100
            : 0;
        const winner =
          diffPct <= TIE_THRESHOLD_PCT
            ? 'tie'
            : clientStats.median < totalSt.median
              ? 'wasmdoc'
              : 'server';

        profileSummaries[prof.id] = {
          profileId: prof.id,
          exp: prof.exp,
          label: prof.label,
          upMbps: prof.upMbps,
          downMbps: prof.downMbps,
          rttMs: prof.rttMs,
          inputBytes,
          outputBytes: outBytes,
          serverCompute: srvSt,
          transfer: trSt,
          total: totalSt,
          speedupVsServer: Number((totalSt.median / Math.max(0.1, clientStats.median)).toFixed(2)),
          winner,
        };
      }

      const allSrvComputes = ALL_PROFILES.flatMap((p) => runsByProfile[p.id].map((x) => x.serverComputeMs));
      const nativeComputeStats = summarizeDist(allSrvComputes, 1);
      const expAPoints = EXP_A_PROFILES.map((p) => ({
        upMbps: p.upMbps,
        medianTotalMs: profileSummaries[p.id].total.median,
      }));
      const measuredCross = interpolateMeasuredCrossoverMbps(clientStats.median, expAPoints);

      workloadResults.push({
        id: wl.id,
        role: wl.role,
        category: wl.category,
        kind: wl.kind,
        inputBytes,
        clientOutputBytes: clientRuns[0].outputBytes,
        serverOutputBytes: profileSummaries[EXP_A_PROFILES[0].id].outputBytes,
        pages: clientRuns[0].pages,
        digitalPages: clientRuns[0].digitalPages,
        ocrPages: clientRuns[0].ocrPages,
        clientStats,
        nativeComputeStats,
        measuredCrossoverExpA: measuredCross,
        profiles: profileSummaries,
      });

      console.log(
        `  -> Özet [${wl.id}]: Client=${clientStats.median} ms | Native=${nativeComputeStats.median} ms | ` +
          `Ölçülen Eşik (Exp A)=${measuredCross.display} | CORS OPTIONS=${httpSrv.getOptionsCount()}`
      );
    }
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

  // === WP8: ANALİTİK PERFORMANS MODELİ KALİBRASYONU (YALNIZCA 4 KALİBRASYON BELGESİ) & ÖRNEKLEM-DIŞI DOĞRULAMA ===
  const calSamples = [];
  for (const wr of workloadResults.filter((w) => w.role === 'calibration')) {
    for (const prof of ALL_PROFILES) {
      const ps = wr.profiles[prof.id];
      const tSerMs =
        ((8 * wr.inputBytes) / (prof.upMbps * 1_000_000) + (8 * ps.outputBytes) / (prof.downMbps * 1_000_000)) * 1000;
      const ovhMs = ps.transfer.median - tSerMs;
      calSamples.push({ rttMs: prof.rttMs, ovhMs });
    }
  }

  // OLS: T_network(RTT) = alpha * RTT + beta (kalibrasyon kumelerinden)
  const meanX = calSamples.reduce((s, d) => s + d.rttMs, 0) / calSamples.length;
  const meanY = calSamples.reduce((s, d) => s + d.ovhMs, 0) / calSamples.length;
  let num = 0;
  let den = 0;
  for (const d of calSamples) {
    num += (d.rttMs - meanX) * (d.ovhMs - meanY);
    den += (d.rttMs - meanX) ** 2;
  }
  const alpha = den > 0 ? num / den : 1.0;
  const beta = meanY - alpha * meanX;
  const calibratedTNet = (rttMs) => Math.max(0, alpha * rttMs + beta);

  const summaryCsvRows = [];
  const modelValidationRows = [];

  for (const wr of workloadResults) {
    const tNetM0_40 = 40; // Sifir parametreli: T_network = 1 * RTT
    const tNetM1_40 = calibratedTNet(40);

    const predCrossM0 = predictCriticalMbps(
      wr.inputBytes,
      wr.serverOutputBytes,
      wr.clientStats.median,
      wr.nativeComputeStats.median,
      100,
      tNetM0_40
    );
    const predCrossM1 = predictCriticalMbps(
      wr.inputBytes,
      wr.serverOutputBytes,
      wr.clientStats.median,
      wr.nativeComputeStats.median,
      100,
      tNetM1_40
    );

    const relErr = (pred, meas) =>
      pred !== null && meas !== null && meas > 0 ? Number((((pred - meas) / meas) * 100).toFixed(2)) : null;

    // Tum 11 profilde T_server tahmin hatasi (MAPE, MAE)
    const apeM0 = [];
    const apeM1 = [];
    const aeM0 = [];
    const aeM1 = [];

    for (const prof of ALL_PROFILES) {
      const ps = wr.profiles[prof.id];
      const predM0 = predictServerMs(
        wr.inputBytes,
        ps.outputBytes,
        wr.nativeComputeStats.median,
        prof.upMbps,
        prof.downMbps,
        prof.rttMs
      );
      const predM1 = predictServerMs(
        wr.inputBytes,
        ps.outputBytes,
        wr.nativeComputeStats.median,
        prof.upMbps,
        prof.downMbps,
        calibratedTNet(prof.rttMs)
      );
      const obs = ps.total.median;
      apeM0.push((Math.abs(predM0 - obs) / Math.max(1, obs)) * 100);
      apeM1.push((Math.abs(predM1 - obs) / Math.max(1, obs)) * 100);
      aeM0.push(Math.abs(predM0 - obs));
      aeM1.push(Math.abs(predM1 - obs));

      ps.modelM0PredMs = Number(predM0.toFixed(1));
      ps.modelM1PredMs = Number(predM1.toFixed(1));

      summaryCsvRows.push({
        workloadId: wr.id,
        role: wr.role,
        category: wr.category,
        exp: prof.exp,
        profileId: prof.id,
        upMbps: prof.upMbps,
        downMbps: prof.downMbps,
        rttMs: prof.rttMs,
        inputBytes: wr.inputBytes,
        outputBytes: ps.outputBytes,
        clientMedianMs: wr.clientStats.median,
        clientIqrMs: wr.clientStats.iqr,
        serverComputeMedianMs: ps.serverCompute.median,
        transferMedianMs: ps.transfer.median,
        serverTotalMedianMs: ps.total.median,
        serverTotalIqrMs: ps.total.iqr,
        serverTotalP95Ms: ps.total.p95,
        modelM0PredMs: ps.modelM0PredMs,
        modelM1PredMs: ps.modelM1PredMs,
        speedupVsServer: ps.speedupVsServer,
        winner: ps.winner,
      });
    }

    const mapeM0 = Number((apeM0.reduce((a, b) => a + b, 0) / apeM0.length).toFixed(2));
    const mapeM1 = Number((apeM1.reduce((a, b) => a + b, 0) / apeM1.length).toFixed(2));
    const maeM0 = Number((aeM0.reduce((a, b) => a + b, 0) / aeM0.length).toFixed(1));
    const maeM1 = Number((aeM1.reduce((a, b) => a + b, 0) / aeM1.length).toFixed(1));

    wr.analyticalModel = {
      m0_zeroParam: {
        tNetwork40Ms: tNetM0_40,
        bCritical: predCrossM0,
        crossoverRelErrorPct: relErr(predCrossM0.mbps, wr.measuredCrossoverExpA.mbps),
        serverMapePct: mapeM0,
        serverMaeMs: maeM0,
      },
      m1_calibrated: {
        tNetwork40Ms: Number(tNetM1_40.toFixed(1)),
        bCritical: predCrossM1,
        crossoverRelErrorPct: relErr(predCrossM1.mbps, wr.measuredCrossoverExpA.mbps),
        serverMapePct: mapeM1,
        serverMaeMs: maeM1,
      },
    };

    modelValidationRows.push({
      workloadId: wr.id,
      role: wr.role,
      category: wr.category,
      inputKB: Number((wr.inputBytes / 1024).toFixed(1)),
      serverOutputKB: Number((wr.serverOutputBytes / 1024).toFixed(1)),
      clientMedianMs: wr.clientStats.median,
      nativeMedianMs: wr.nativeComputeStats.median,
      measuredCrossoverMbps: wr.measuredCrossoverExpA.mbps ?? wr.measuredCrossoverExpA.status,
      m0TheoryMbps: predCrossM0.mbps ?? predCrossM0.status,
      m0CrossErrPct: wr.analyticalModel.m0_zeroParam.crossoverRelErrorPct ?? '',
      m0ServerMapePct: mapeM0,
      m1TheoryMbps: predCrossM1.mbps ?? predCrossM1.status,
      m1CrossErrPct: wr.analyticalModel.m1_calibrated.crossoverRelErrorPct ?? '',
      m1ServerMapePct: mapeM1,
    });
  }

  const calMapeM0 = Number(
    (
      workloadResults.filter((w) => w.role === 'calibration').reduce((s, w) => s + w.analyticalModel.m0_zeroParam.serverMapePct, 0) /
      4
    ).toFixed(2)
  );
  const valMapeM0 = Number(
    (
      workloadResults.filter((w) => w.role === 'validation').reduce((s, w) => s + w.analyticalModel.m0_zeroParam.serverMapePct, 0) /
      4
    ).toFixed(2)
  );
  const calMapeM1 = Number(
    (
      workloadResults.filter((w) => w.role === 'calibration').reduce((s, w) => s + w.analyticalModel.m1_calibrated.serverMapePct, 0) /
      4
    ).toFixed(2)
  );
  const valMapeM1 = Number(
    (
      workloadResults.filter((w) => w.role === 'validation').reduce((s, w) => s + w.analyticalModel.m1_calibrated.serverMapePct, 0) /
      4
    ).toFixed(2)
  );

  const report = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    frozenEngineCommit: 'c203c24',
    units: 'SI Mbps (1 Mbps = 1,000,000 bit/s = 125,000 B/s)',
    protocol: {
      warmupRounds: WARMUP_ROUNDS,
      measuredRounds: MEASURED_ROUNDS,
      randomizedOrderSeed: SEED,
      tieThresholdPct: TIE_THRESHOLD_PCT,
      corsPreflightOptionsCount: httpSrv.getOptionsCount(),
    },
    analyticalCalibration: {
      fittedOn: '4 calibration workloads x 11 profiles (N=44 medians)',
      formula: 'T_network(RTT) = alpha * RTT + beta',
      alpha: Number(alpha.toFixed(4)),
      betaMs: Number(beta.toFixed(2)),
      tNetworkAt40ms: Number(calibratedTNet(40).toFixed(1)),
      calibrationMeanMapePct: { m0_zeroParam: calMapeM0, m1_calibrated: calMapeM1 },
      validationOutOfSampleMeanMapePct: { m0_zeroParam: valMapeM0, m1_calibrated: valMapeM1 },
    },
    workloads: workloadResults,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'crossover_results.json'), JSON.stringify(report, null, 2), 'utf8');
  writeCsv(path.join(OUT_DIR, 'crossover_raw_runs.csv'), Object.keys(rawCsvRows[0]), rawCsvRows);
  writeCsv(path.join(OUT_DIR, 'crossover_summary.csv'), Object.keys(summaryCsvRows[0]), summaryCsvRows);
  writeCsv(path.join(OUT_DIR, 'crossover_model_validation.csv'), Object.keys(modelValidationRows[0]), modelValidationRows);

  // Markdown raporu
  const md = [];
  md.push('# WP7–WP8: Kontrollü Bant Genişliği Geçiş Eşiği ve Analitik Performans Modeli');
  md.push('');
  md.push(`- **Motor:** Dondurulmuş WasmDoc \`v2.2\` (\`c203c24\`) vs Yerel C++ Hibrit Sunucu (\`pdftotext\` + \`pdftoppm\` + OpenCV + Tesseract)`);
  md.push(`- **Protokol:** Her belge × profil için \`${WARMUP_ROUNDS}\` ısınma + \`N = ${MEASURED_ROUNDS}\` ölçüm, her turda deterministik rastgeleleştirilmiş profil sırası (\`seed = ${SEED}\`), SI birim standardı (\`1 Mbps = 1.000.000 bit/s\`), beraberlik eşiği \`±%${TIE_THRESHOLD_PCT}\`. CORS ön-kontrol (\`OPTIONS\`) sayısı: \`${httpSrv.getOptionsCount()}\`.`);
  md.push(`- **Analitik Model Kalibrasyonu (yalnızca 4 kalibrasyon belgesi):** \`T_network(RTT) = ${alpha.toFixed(3)} · RTT + ${beta.toFixed(1)} ms\` (40 ms RTT için \`${calibratedTNet(40).toFixed(1)} ms\`).`);
  md.push(`- **Genelleme Doğruluğu (T_server MAPE):** Kalibrasyon (4 belge): M0 \`%${calMapeM0}\` / M1 \`%${calMapeM1}\`; **Örneklem-Dışı Doğrulama (4 ayrı belge):** M0 \`%${valMapeM0}\` / M1 \`%${valMapeM1}\`.`);
  md.push('');

  md.push('## 1. Analitik Eşik (`B_critical`) vs Ölçülen Geçiş Eşiği (Exp A: Sabit 100 Mbps ↓, 40 ms RTT)');
  md.push('');
  md.push('| Belge | Rol | Boyut (Girdi / Çıktı KB) | WasmDoc Med. (IQR) ms | Native Med. ms | Ölçülen Eşik | Teorik M0 (1·RTT) | Hata M0 | Teorik M1 (Kalibre) | Hata M1 | M1 MAPE (%) |');
  md.push('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const w of workloadResults) {
    const m0 = w.analyticalModel.m0_zeroParam;
    const m1 = w.analyticalModel.m1_calibrated;
    md.push(
      `| ${w.category} (\`${w.id}\`) | ${w.role} | ${(w.inputBytes / 1024).toFixed(1)} / ${(w.serverOutputBytes / 1024).toFixed(1)} | ${w.clientStats.median} (${w.clientStats.iqr}) | ${w.nativeComputeStats.median} | **${w.measuredCrossoverExpA.display}** | ${m0.bCritical.display} | ${m0.crossoverRelErrorPct !== null ? `${m0.crossoverRelErrorPct > 0 ? '+' : ''}${m0.crossoverRelErrorPct}%` : '—'} | ${m1.bCritical.display} | ${m1.crossoverRelErrorPct !== null ? `${m1.crossoverRelErrorPct > 0 ? '+' : ''}${m1.crossoverRelErrorPct}%` : '—'} | ${m1.serverMapePct} |`
    );
  }
  md.push('');

  md.push('## 2. Deney A — Kontrollü Tek Etkenli Yükleme Hızı Taraması (Medyan Toplam Süre, ms)');
  md.push('');
  md.push('| Belge | WasmDoc | 0.5 Mbps | 1.6 Mbps | 5 Mbps | 10 Mbps | 15 Mbps | 25 Mbps | 50 Mbps | 100 Mbps |');
  md.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const w of workloadResults) {
    const cols = EXP_A_PROFILES.map((p) => {
      const ps = w.profiles[p.id];
      const mark = ps.winner === 'wasmdoc' ? '**W**' : ps.winner === 'tie' ? '≈' : 'S';
      return `${ps.total.median} (${mark})`;
    });
    md.push(`| \`${w.id}\` | **${w.clientStats.median}** | ${cols.join(' | ')} |`);
  }
  md.push('');
  md.push('*Not: `(W)` = WasmDoc istemci daha hızlı, `(S)` = Sunucu daha hızlı, `(≈)` = ±%1 beraberlik bandı.*');
  md.push('');

  md.push('## 3. Deney B — Gerçekçi Ağ Profilleri (Medyan [IQR] ms, N = 5)');
  md.push('');
  md.push('| Belge | Rol | WasmDoc Med. [IQR] | Fiber (20↑/50↓/20ms) | Fast 4G (5↑/10↓/60ms) | Slow 4G (0.75↑/1.6↓/150ms) |');
  md.push('|---|---|---:|---:|---:|---:|');
  for (const w of workloadResults) {
    const fmt = (pid) => {
      const ps = w.profiles[pid];
      const mark = ps.winner === 'wasmdoc' ? 'W' : ps.winner === 'tie' ? '≈' : 'S';
      return `${ps.total.median} [${ps.total.iqr}] (${ps.speedupVsServer}×, ${mark})`;
    };
    md.push(`| \`${w.id}\` | ${w.role} | **${w.clientStats.median}** [${w.clientStats.iqr}] | ${fmt('fiber')} | ${fmt('fast_4g')} | ${fmt('slow_4g')} |`);
  }
  md.push('');

  fs.writeFileSync(path.join(OUT_DIR, 'summary.md'), `${md.join('\n')}\n`, 'utf8');
  console.log(`\nWP7–WP8 tamamlandı -> ${OUT_DIR}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
