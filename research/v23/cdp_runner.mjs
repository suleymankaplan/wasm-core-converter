#!/usr/bin/env node
/**
 * Real Headless Chrome (CDP) End-to-End Benchmark Runner for WasmDoc v2.3.
 *
 * Features:
 * - Starts local Vite server on 127.0.0.1 with COOP/COEP headers (required for Wasm SIMD).
 * - Launches clean temporary Google Chrome profile (deleted on exit).
 * - Monitors ALL CDP Network requests (separating 127.0.0.1 static assets vs external requests).
 * - Supports:
 *     Track B (--track B): real product pipeline from raw PNG/PDF bytes
 *       (recognizeImageOcr / recognizePdfOcr -> detectPiiInOcrResult -> redactImageDocument / redactPdfDocument)
 *     Track A (--track A --frozen-ocr <dir>): feeds exact frozen v2.2 OCR JSON into
 *       detectPiiInOcrResult -> redactImageDocument / redactPdfDocument
 * - Saves actual redacted PNG/PDF outputs, evaluates via independent evaluator.mjs
 *   (NumPy solid-black pixel check + pdftotext + CLI tesseract + Strict/Relaxed 1-to-1 matching).
 *
 * Usage:
 *   node research/v23/cdp_runner.mjs \
 *     --split dev --label v22 --track B \
 *     --out-dir research/v23/work/v22_dev \
 *     --save-ocr-dir research/v23/work/frozen_v22_ocr_dev \
 *     [--include-degraded] [--skip-cli-ocr] [--limit 0]
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ALL_CATEGORIES,
  REPO_ROOT,
  aggregateModalitySummary,
  checkCliTesseractLeak,
  checkPdfTextLayerChars,
  matchOccurrencesOneToOne,
  renderPdfPagesToPng,
  runPixelVerifyBatch,
} from './evaluator.mjs';

const __filename = fileURLToPath(import.meta.url);
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CORPUS_DIR = path.join(REPO_ROOT, 'research/v23/work/v23_corpus');

function parseArgs(argv) {
  const args = {
    split: 'dev',
    label: 'run',
    track: 'B',
    outDir: '',
    saveOcrDir: '',
    frozenOcrDir: '',
    includeDegraded: false,
    skipCliOcr: false,
    modalities: ['pdf', 'image'],
    limit: 0,
    viteRoot: REPO_ROOT,
    piiOptions: {},
    ocrOptions: {},
  };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--split') args.split = argv[++i];
    else if (a === '--label') args.label = argv[++i];
    else if (a === '--track') args.track = argv[++i].toUpperCase();
    else if (a === '--out-dir') args.outDir = argv[++i];
    else if (a === '--save-ocr-dir') args.saveOcrDir = argv[++i];
    else if (a === '--frozen-ocr') args.frozenOcrDir = argv[++i];
    else if (a === '--include-degraded') args.includeDegraded = true;
    else if (a === '--skip-cli-ocr') args.skipCliOcr = true;
    else if (a === '--modalities') args.modalities = argv[++i].split(',');
    else if (a === '--limit') args.limit = Number(argv[++i]) || 0;
    else if (a === '--vite-root') args.viteRoot = path.isAbsolute(argv[i + 1]) ? argv[++i] : path.join(REPO_ROOT, argv[++i]);
    else if (a === '--pii-options') args.piiOptions = JSON.parse(argv[++i]);
    else if (a === '--ocr-options') args.ocrOptions = JSON.parse(argv[++i]);
  }
  if (!args.outDir) {
    args.outDir = path.join(REPO_ROOT, `research/v23/work/${args.label}_${args.split}_${args.track}`);
  } else if (!path.isAbsolute(args.outDir)) {
    args.outDir = path.join(REPO_ROOT, args.outDir);
  }
  if (args.saveOcrDir && !path.isAbsolute(args.saveOcrDir)) args.saveOcrDir = path.join(REPO_ROOT, args.saveOcrDir);
  if (args.frozenOcrDir && !path.isAbsolute(args.frozenOcrDir)) args.frozenOcrDir = path.join(REPO_ROOT, args.frozenOcrDir);
  return args;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return true;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function startViteServer(viteRoot = REPO_ROOT) {
  const proc = spawn(
    path.join(REPO_ROOT, 'node_modules/.bin/vite'),
    ['--host', '127.0.0.1', '--port', '0', '--strictPort'],
    { cwd: viteRoot, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let stdout = '';
  let stderr = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Vite start timeout. stdout=${stdout} stderr=${stderr}`)), 20000);
    proc.stdout.on('data', (chunk) => {
      const s = chunk.toString();
      stdout += s;
      // Strip ANSI
      const clean = s.replace(/\x1b\[[0-9;]*m/g, '');
      const m = clean.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Vite exited early (${code}): ${stderr}`));
    });
  });
  return { proc, port, origin: `http://127.0.0.1:${port}`, baseUrl: `http://127.0.0.1:${port}/wasm-core-converter/` };
}

async function startChrome(profileDir) {
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(profileDir, { recursive: true });
  const proc = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-extensions',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let stderr = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Chrome start timeout: ${stderr}`)), 20000);
    proc.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      stderr += s;
      const m = s.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });
  const m = wsUrl.match(/127\.0\.0\.1:(\d+)/);
  const debugPort = Number(m[1]);
  const listRes = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  return { proc, debugPort, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

// Local micro file server inside the same Node process to serve corpus files & receive output bytes
// cleanly without huge base64 strings through CDP!
function startArtifactServer(allowedDirs) {
  const uploads = new Map();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    if (req.method === 'GET' && u.pathname === '/file') {
      const reqPath = path.resolve(u.searchParams.get('path') || '');
      if (!allowedDirs.some((d) => reqPath.startsWith(path.resolve(d) + path.sep))) {
        res.writeHead(403); res.end('forbidden'); return;
      }
      if (!fs.existsSync(reqPath)) { res.writeHead(404); res.end('missing'); return; }
      const ext = path.extname(reqPath).toLowerCase();
      const mime = ext === '.pdf' ? 'application/pdf' : ext === '.png' ? 'image/png' : ext === '.jpg' ? 'image/jpeg' : 'application/json';
      res.writeHead(200, { 'Content-Type': mime });
      fs.createReadStream(reqPath).pipe(res);
      return;
    }

    if (req.method === 'POST' && u.pathname === '/upload') {
      const key = u.searchParams.get('key') || String(Date.now());
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const buf = Buffer.concat(chunks);
        const dest = u.searchParams.get('dest');
        if (dest && allowedDirs.some((d) => path.resolve(dest).startsWith(path.resolve(d) + path.sep))) {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, buf);
        } else {
          uploads.set(key, buf);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, bytes: buf.length }));
      });
      return;
    }

    res.writeHead(404); res.end('not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function summarizeCategoryCounts(gtOccs, matchRes) {
  const byCat = {};
  for (const c of ALL_CATEGORIES) byCat[c] = { tp: 0, fp: 0, fn: 0 };
  for (const pair of matchRes.pairs) {
    const cat = gtOccs[pair.gi].category;
    if (byCat[cat]) byCat[cat].tp += 1;
  }
  for (const m of matchRes.missedGt) {
    if (byCat[m.category]) byCat[m.category].fn += 1;
  }
  for (const fp of matchRes.falsePositives) {
    if (byCat[fp.category]) byCat[fp.category].fp += 1;
  }
  return byCat;
}

async function main() {
  const args = parseArgs(process.argv);
  const manifestPath = path.join(CORPUS_DIR, `${args.split}_manifest.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const splitDir = path.join(CORPUS_DIR, args.split);

  fs.mkdirSync(args.outDir, { recursive: true });
  const outputsDir = path.join(args.outDir, 'outputs');
  const renderedDir = path.join(args.outDir, 'rendered_pdf_pages');
  fs.mkdirSync(outputsDir, { recursive: true });
  if (args.saveOcrDir) fs.mkdirSync(args.saveOcrDir, { recursive: true });

  const profileDir = path.join(REPO_ROOT, `research/v23/work/chrome-profile-${args.label}-${Date.now()}`);
  const vite = await startViteServer(args.viteRoot);
  const artifactSrv = await startArtifactServer([CORPUS_DIR, args.outDir, args.frozenOcrDir || args.outDir]);
  let chrome = null;
  let cdp = null;

  const networkLog = { localRequests: 0, externalRequests: [], dataTransferWarnings: [] };

  try {
    await waitForHttp(vite.baseUrl);
    chrome = await startChrome(profileDir);
    cdp = new CdpClient(chrome.pageWsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');

    cdp.on('Network.requestWillBeSent', (params) => {
      const url = params?.request?.url || '';
      if (!url || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return;
      if (url.startsWith(vite.origin) || url.startsWith(artifactSrv.origin)) {
        networkLog.localRequests += 1;
      } else {
        networkLog.externalRequests.push({ url, method: params?.request?.method });
      }
    });

    await cdp.send('Page.navigate', { url: vite.baseUrl });
    // Wait until app DOM is ready & modules can be dynamically imported
    await cdp.send('Runtime.evaluate', {
      expression: `new Promise((resolve) => {
        const check = () => document.readyState === 'complete' ? resolve(true) : setTimeout(check, 50);
        check();
      })`,
      awaitPromise: true,
    });

    // Inject runner helper inside the real browser context
    const initEval = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        window.__WD_OCR = await import('/wasm-core-converter/src/engines/ocrEngine.js');
        window.__WD_PII = await import('/wasm-core-converter/src/engines/piiDetector.js');
        window.__WD_RED = await import('/wasm-core-converter/src/engines/redactionEngine.js');
        window.__WD_ART = ${JSON.stringify(artifactSrv.origin)};
        window.__WD_RUN_IMAGE = async (opts) => {
          const t0 = performance.now();
          let ocrResult;
          if (opts.frozenOcrUrl) {
            ocrResult = await (await fetch(opts.frozenOcrUrl)).json();
          }
          const imgBlob = await (await fetch(opts.inputUrl)).blob();
          const imgFile = new File([imgBlob], opts.fileName, { type: opts.mimeType });
          const tOcr0 = performance.now();
          if (!ocrResult) {
            ocrResult = await window.__WD_OCR.recognizeImageOcr(imgFile, { lang: 'tur', ...(opts.ocrOptions || {}) });
          }
          const ocrMs = performance.now() - tOcr0;
          const tDet0 = performance.now();
          const piiRes = window.__WD_PII.detectPiiInOcrResult(ocrResult, { includeContextual: true, ...(opts.piiOptions || {}) });
          const detMs = performance.now() - tDet0;
          const page = ocrResult.pages[0];
          const tRed0 = performance.now();
          const redRes = await window.__WD_RED.redactImageDocument(
            imgFile,
            piiRes.findings,
            {
              sourceWidth: page?.width || 0,
              sourceHeight: page?.height || 0,
              fileName: opts.fileName,
              style: 'black',
              paddingPx: 3,
              outputFormat: 'png',
            }
          );
          const redMs = performance.now() - tRed0;
          await fetch(window.__WD_ART + '/upload?dest=' + encodeURIComponent(opts.outDest), {
            method: 'POST',
            body: redRes.blob,
          });
          const heap = performance.memory ? performance.memory.usedJSHeapSize : null;
          return {
            ocrResult: opts.returnOcr ? ocrResult : null,
            findings: piiRes.findings,
            redactedBoxCount: redRes.redactedBoxCount,
            ocrMs, detMs, redMs,
            totalMs: performance.now() - t0,
            heapBytes: heap,
          };
        };
        window.__WD_RUN_PDF = async (opts) => {
          const t0 = performance.now();
          const pdfBlob = await (await fetch(opts.inputUrl)).blob();
          const pdfFile = new File([pdfBlob], opts.fileName, { type: 'application/pdf' });
          let ocrResult;
          if (opts.frozenOcrUrl) {
            ocrResult = await (await fetch(opts.frozenOcrUrl)).json();
          }
          const tOcr0 = performance.now();
          if (!ocrResult) {
            ocrResult = await window.__WD_OCR.recognizePdfOcr(pdfFile, { lang: 'tur', pdfScale: 2.0, forceOcr: false, renderFirstPagePreview: false, ...(opts.ocrOptions || {}) });
          }
          const ocrMs = performance.now() - tOcr0;
          const tDet0 = performance.now();
          const piiRes = window.__WD_PII.detectPiiInOcrResult(ocrResult, { includeContextual: true, ...(opts.piiOptions || {}) });
          const detMs = performance.now() - tDet0;
          const tRed0 = performance.now();
          const redRes = await window.__WD_RED.redactPdfDocument(
            pdfFile,
            ocrResult.pages,
            piiRes.findings,
            { style: 'black', paddingPx: 3, pdfScale: 2.0, quality: 0.92 }
          );
          const redMs = performance.now() - tRed0;
          await fetch(window.__WD_ART + '/upload?dest=' + encodeURIComponent(opts.outDest), {
            method: 'POST',
            body: redRes.blob,
          });
          const heap = performance.memory ? performance.memory.usedJSHeapSize : null;
          return {
            ocrResult: opts.returnOcr ? ocrResult : null,
            findings: piiRes.findings,
            redactedBoxCount: redRes.redactedBoxCount,
            pageCount: redRes.pageCount,
            ocrMs, detMs, redMs,
            totalMs: performance.now() - t0,
            heapBytes: heap,
          };
        };
        return {
          ok: true,
          crossOriginIsolated: window.crossOriginIsolated,
          pdfjsReady: typeof window.pdfjsLib !== 'undefined',
        };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (initEval.exceptionDetails) {
      throw new Error(`Browser harness init failed: ${JSON.stringify(initEval.exceptionDetails)}`);
    }
    const envInfo = initEval.result.value;
    console.log(`[cdp_runner] browser ready:`, JSON.stringify(envInfo));

    const docs = args.limit > 0 ? manifest.documents.slice(0, args.limit) : manifest.documents;
    const allResults = {};
    const errors = [];

    // Helper to call browser function
    const callBrowser = async (fnName, opts) => {
      const ev = await cdp.send('Runtime.evaluate', {
        expression: `window.${fnName}(${JSON.stringify(opts)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (ev.exceptionDetails) {
        throw new Error(ev.exceptionDetails.exception?.description || JSON.stringify(ev.exceptionDetails));
      }
      return ev.result.value;
    };

    // ------------------- DIGITAL PDF MODALITY -------------------
    if (args.modalities.includes('pdf')) {
      console.log(`[cdp_runner] Running PDF modality (${docs.length} docs)...`);
      const pdfRecords = [];
      for (const doc of docs) {
        const pdfPath = path.join(splitDir, 'pdfs', doc.pdfFile);
        const outPdfPath = path.join(outputsDir, `${doc.id}_redacted.pdf`);
        const frozenPath = args.frozenOcrDir ? path.join(args.frozenOcrDir, `${doc.id}_pdf.json`) : null;
        try {
          const res = await callBrowser('__WD_RUN_PDF', {
            inputUrl: `${artifactSrv.origin}/file?path=${encodeURIComponent(pdfPath)}`,
            fileName: doc.pdfFile,
            outDest: outPdfPath,
            frozenOcrUrl: frozenPath && fs.existsSync(frozenPath) ? `${artifactSrv.origin}/file?path=${encodeURIComponent(frozenPath)}` : null,
            returnOcr: Boolean(args.saveOcrDir),
            piiOptions: args.piiOptions,
            ocrOptions: args.ocrOptions,
          });
          if (args.saveOcrDir && res.ocrResult) {
            fs.writeFileSync(path.join(args.saveOcrDir, `${doc.id}_pdf.json`), JSON.stringify(res.ocrResult));
          }

          // Render original & redacted PDF pages at 144 DPI (= pdfScale 2.0)
          const origPngs = renderPdfPagesToPng(pdfPath, renderedDir, `orig_${doc.id}`, 144);
          const outPngs = renderPdfPagesToPng(outPdfPath, renderedDir, `out_${doc.id}`, 144);
          const textLayerCheck = checkPdfTextLayerChars(outPdfPath);

          const pixelJobs = doc.pages.map((pm, idx) => ({
            origPath: origPngs[idx],
            outPath: outPngs[idx],
            isLossless: false, // redacted PDF uses DCTDecode JPEG streams
            marginPx: 6,
            occurrences: pm.pdfOccurrences,
          }));
          const pixelRes = runPixelVerifyBatch(pixelJobs);
          const allOccRes = pixelRes.flatMap((pr) => pr.occurrences);
          const gtOccs = doc.pages.flatMap((pm) => pm.pdfOccurrences);
          const findings = res.findings || [];

          const strictMatch = matchOccurrencesOneToOne(gtOccs, findings, 'strict');
          const relaxedMatch = matchOccurrencesOneToOne(gtOccs, findings, 'relaxed');

          let cliOcrLeak = { leakCount: 0, fullLeaks: 0, partialLeaks: 0, leaks: [] };
          if (!args.skipCliOcr && !doc.isNegativeControl) {
            for (let pi = 0; pi < outPngs.length; pi += 1) {
              const lk = checkCliTesseractLeak(outPngs[pi], doc.pages[pi].pdfOccurrences);
              cliOcrLeak.leakCount += lk.leakCount;
              cliOcrLeak.fullLeaks += lk.fullLeaks;
              cliOcrLeak.partialLeaks += lk.partialLeaks;
              cliOcrLeak.leaks.push(...lk.leaks);
            }
          }

          const overMean = pixelRes.reduce((s, pr) => s + pr.overRedactAreaPct, 0) / Math.max(1, pixelRes.length);
          const rec = {
            id: doc.id,
            family: doc.family,
            modality: 'pdf',
            isNegativeControl: doc.isNegativeControl,
            status: 'ok',
            pageCount: doc.pageCount,
            predictionCount: findings.length,
            redactedBoxCount: res.redactedBoxCount,
            docCov95: allOccRes.every((o) => o.cov95),
            docCov100: allOccRes.every((o) => o.cov100),
            docInkCov95: allOccRes.every((o) => o.inkCov95),
            overRedactAreaPct: Number(overMean.toFixed(4)),
            pixelOccurrences: allOccRes,
            strictByCategory: summarizeCategoryCounts(gtOccs, strictMatch),
            relaxedByCategory: summarizeCategoryCounts(gtOccs, relaxedMatch),
            pdfResidualChars: textLayerCheck.charCount,
            cliOcrLeak,
            ocrMs: Number(res.ocrMs.toFixed(2)),
            detMs: Number(res.detMs.toFixed(2)),
            redMs: Number(res.redMs.toFixed(2)),
            totalMs: Number(res.totalMs.toFixed(2)),
            heapBytes: res.heapBytes,
          };
          pdfRecords.push(rec);

          // Collect diagnostic error details
          const underRedacted = allOccRes.filter((o) => !o.cov95);
          if (underRedacted.length > 0 || strictMatch.fp > 0 || strictMatch.fn > 0) {
            errors.push({
              id: doc.id,
              family: doc.family,
              modality: 'pdf',
              isNegativeControl: doc.isNegativeControl,
              underRedacted,
              strictMissed: strictMatch.missedGt.map((g) => ({ occurrenceId: g.occurrenceId, category: g.category, value: g.value, page: g.page })),
              strictFp: strictMatch.falsePositives.map((p) => ({ category: p.category, value: p.value, pageNumber: p.pageNumber, method: p.method })),
              relaxedMissed: relaxedMatch.missedGt.map((g) => ({ occurrenceId: g.occurrenceId, category: g.category, value: g.value, page: g.page })),
              overRedactAreaPct: rec.overRedactAreaPct,
            });
          }
        } catch (err) {
          console.error(`[cdp_runner] PDF FAILED ${doc.id}:`, err.message);
          pdfRecords.push({
            id: doc.id, family: doc.family, modality: 'pdf', isNegativeControl: doc.isNegativeControl,
            status: 'failed', error: err.message, docCov95: false, docCov100: false, docInkCov95: false,
            pixelOccurrences: doc.pages.flatMap((pm) => pm.pdfOccurrences).map((o) => ({ occurrenceId: o.occurrenceId, category: o.category, cov95: false, cov100: false, inkCov95: false, areaCov: 0 })),
          });
        }
      }
      allResults.pdf = { summary: aggregateModalitySummary(pdfRecords), records: pdfRecords };
      console.log(`[cdp_runner] PDF done: DocCov95=${allResults.pdf.summary.docCov95Pct}% NegFP=${allResults.pdf.summary.negCtrlFpDocs}/${allResults.pdf.summary.negativeControlDocs}`);
    }

    // ------------------- CLEAN IMAGE MODALITY -------------------
    if (args.modalities.includes('image')) {
      console.log(`[cdp_runner] Running clean IMAGE modality (${docs.length} docs)...`);
      const imgRecords = [];
      for (const doc of docs) {
        try {
          const allOccRes = [];
          const allGtOccs = [];
          const allFindings = [];
          const ocrPagesForSave = [];
          let ocrMs = 0, detMs = 0, redMs = 0, totalMs = 0, heapBytes = null, overSum = 0;

          for (const pm of doc.pages) {
            const imgPath = path.join(splitDir, 'images', pm.imageFile);
            const outImgPath = path.join(outputsDir, `${doc.id}_p${pm.page}_redacted.png`);
            const frozenPath = args.frozenOcrDir ? path.join(args.frozenOcrDir, `${doc.id}_p${pm.page}_img.json`) : null;
            const res = await callBrowser('__WD_RUN_IMAGE', {
              inputUrl: `${artifactSrv.origin}/file?path=${encodeURIComponent(imgPath)}`,
              fileName: pm.imageFile,
              mimeType: 'image/png',
              outDest: outImgPath,
              frozenOcrUrl: frozenPath && fs.existsSync(frozenPath) ? `${artifactSrv.origin}/file?path=${encodeURIComponent(frozenPath)}` : null,
              returnOcr: Boolean(args.saveOcrDir),
              piiOptions: args.piiOptions,
              ocrOptions: args.ocrOptions,
            });
            if (args.saveOcrDir && res.ocrResult) {
              fs.writeFileSync(path.join(args.saveOcrDir, `${doc.id}_p${pm.page}_img.json`), JSON.stringify(res.ocrResult));
              ocrPagesForSave.push(res.ocrResult);
            }
            ocrMs += res.ocrMs; detMs += res.detMs; redMs += res.redMs; totalMs += res.totalMs;
            heapBytes = res.heapBytes;

            const px = runPixelVerifyBatch([{
              origPath: imgPath,
              outPath: outImgPath,
              isLossless: true,
              marginPx: 6,
              occurrences: pm.imageOccurrences,
            }])[0];
            allOccRes.push(...px.occurrences);
            overSum += px.overRedactAreaPct;
            allGtOccs.push(...pm.imageOccurrences);
            for (const f of res.findings || []) {
              allFindings.push({ ...f, pageNumber: pm.page });
            }
          }

          // Track A multi-page cross-page propagation check: if doc has >1 page and saved/frozen ocr exists,
          // note per-page execution matches image mode in UI (single image upload per page).
          const strictMatch = matchOccurrencesOneToOne(allGtOccs, allFindings, 'strict');
          const relaxedMatch = matchOccurrencesOneToOne(allGtOccs, allFindings, 'relaxed');

          let cliOcrLeak = { leakCount: 0, fullLeaks: 0, partialLeaks: 0, leaks: [] };
          if (!args.skipCliOcr && !doc.isNegativeControl) {
            for (const pm of doc.pages) {
              const outImgPath = path.join(outputsDir, `${doc.id}_p${pm.page}_redacted.png`);
              const lk = checkCliTesseractLeak(outImgPath, pm.imageOccurrences);
              cliOcrLeak.leakCount += lk.leakCount;
              cliOcrLeak.fullLeaks += lk.fullLeaks;
              cliOcrLeak.partialLeaks += lk.partialLeaks;
              cliOcrLeak.leaks.push(...lk.leaks);
            }
          }

          const rec = {
            id: doc.id,
            family: doc.family,
            modality: 'image',
            isNegativeControl: doc.isNegativeControl,
            status: 'ok',
            pageCount: doc.pageCount,
            predictionCount: allFindings.length,
            docCov95: allOccRes.every((o) => o.cov95),
            docCov100: allOccRes.every((o) => o.cov100),
            docInkCov95: allOccRes.every((o) => o.inkCov95),
            overRedactAreaPct: Number((overSum / Math.max(1, doc.pages.length)).toFixed(4)),
            pixelOccurrences: allOccRes,
            strictByCategory: summarizeCategoryCounts(allGtOccs, strictMatch),
            relaxedByCategory: summarizeCategoryCounts(allGtOccs, relaxedMatch),
            pdfResidualChars: 0,
            cliOcrLeak,
            ocrMs: Number(ocrMs.toFixed(2)),
            detMs: Number(detMs.toFixed(2)),
            redMs: Number(redMs.toFixed(2)),
            totalMs: Number(totalMs.toFixed(2)),
            heapBytes,
          };
          imgRecords.push(rec);

          const underRedacted = allOccRes.filter((o) => !o.cov95);
          if (underRedacted.length > 0 || strictMatch.fp > 0 || strictMatch.fn > 0) {
            errors.push({
              id: doc.id,
              family: doc.family,
              modality: 'image',
              isNegativeControl: doc.isNegativeControl,
              underRedacted,
              strictMissed: strictMatch.missedGt.map((g) => ({ occurrenceId: g.occurrenceId, category: g.category, value: g.value, page: g.page })),
              strictFp: strictMatch.falsePositives.map((p) => ({ category: p.category, value: p.value, pageNumber: p.pageNumber, method: p.method })),
              relaxedMissed: relaxedMatch.missedGt.map((g) => ({ occurrenceId: g.occurrenceId, category: g.category, value: g.value, page: g.page })),
              overRedactAreaPct: rec.overRedactAreaPct,
            });
          }
        } catch (err) {
          console.error(`[cdp_runner] IMAGE FAILED ${doc.id}:`, err.message);
          imgRecords.push({
            id: doc.id, family: doc.family, modality: 'image', isNegativeControl: doc.isNegativeControl,
            status: 'failed', error: err.message, docCov95: false, docCov100: false, docInkCov95: false,
            pixelOccurrences: doc.pages.flatMap((pm) => pm.imageOccurrences).map((o) => ({ occurrenceId: o.occurrenceId, category: o.category, cov95: false, cov100: false, inkCov95: false, areaCov: 0 })),
          });
        }
      }
      allResults.image = { summary: aggregateModalitySummary(imgRecords), records: imgRecords };
      console.log(`[cdp_runner] IMAGE done: DocCov95=${allResults.image.summary.docCov95Pct}% NegFP=${allResults.image.summary.negCtrlFpDocs}/${allResults.image.summary.negativeControlDocs}`);
    }

    // ------------------- DEGRADED IMAGE COPIES (SEPARATE STRATUM) -------------------
    if (args.includeDegraded) {
      const degDocs = args.limit > 0 ? manifest.degradedCopies.slice(0, args.limit) : manifest.degradedCopies;
      console.log(`[cdp_runner] Running DEGRADED copies (${degDocs.length} copies, reported separately)...`);
      const degRecords = [];
      for (const doc of degDocs) {
        try {
          const allOccRes = [];
          const allGtOccs = [];
          const allFindings = [];
          let ocrMs = 0, detMs = 0, redMs = 0, totalMs = 0, heapBytes = null, overSum = 0;

          for (const pm of doc.pages) {
            const imgPath = path.join(splitDir, 'degraded', pm.imageFile);
            const outImgPath = path.join(outputsDir, `${doc.id}_p${pm.page}_redacted.png`);
            const frozenPath = args.frozenOcrDir ? path.join(args.frozenOcrDir, `${doc.id}_p${pm.page}_deg.json`) : null;
            const res = await callBrowser('__WD_RUN_IMAGE', {
              inputUrl: `${artifactSrv.origin}/file?path=${encodeURIComponent(imgPath)}`,
              fileName: pm.imageFile,
              mimeType: pm.imageFile.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
              outDest: outImgPath,
              frozenOcrUrl: frozenPath && fs.existsSync(frozenPath) ? `${artifactSrv.origin}/file?path=${encodeURIComponent(frozenPath)}` : null,
              returnOcr: Boolean(args.saveOcrDir),
              piiOptions: args.piiOptions,
              ocrOptions: args.ocrOptions,
            });
            if (args.saveOcrDir && res.ocrResult) {
              fs.writeFileSync(path.join(args.saveOcrDir, `${doc.id}_p${pm.page}_deg.json`), JSON.stringify(res.ocrResult));
            }
            ocrMs += res.ocrMs; detMs += res.detMs; redMs += res.redMs; totalMs += res.totalMs;
            heapBytes = res.heapBytes;

            const px = runPixelVerifyBatch([{
              origPath: imgPath,
              outPath: outImgPath,
              isLossless: true,
              marginPx: 6,
              occurrences: pm.imageOccurrences,
            }])[0];
            allOccRes.push(...px.occurrences);
            overSum += px.overRedactAreaPct;
            allGtOccs.push(...pm.imageOccurrences);
            for (const f of res.findings || []) allFindings.push({ ...f, pageNumber: pm.page });
          }

          const strictMatch = matchOccurrencesOneToOne(allGtOccs, allFindings, 'strict');
          const relaxedMatch = matchOccurrencesOneToOne(allGtOccs, allFindings, 'relaxed');

          degRecords.push({
            id: doc.id,
            baseDocId: doc.baseDocId,
            family: doc.family,
            stratum: doc.stratum,
            modality: 'degraded',
            isNegativeControl: doc.isNegativeControl,
            isDegradedCopy: true,
            status: 'ok',
            pageCount: doc.pageCount,
            predictionCount: allFindings.length,
            docCov95: allOccRes.every((o) => o.cov95),
            docCov100: allOccRes.every((o) => o.cov100),
            docInkCov95: allOccRes.every((o) => o.inkCov95),
            overRedactAreaPct: Number((overSum / Math.max(1, doc.pages.length)).toFixed(4)),
            pixelOccurrences: allOccRes,
            strictByCategory: summarizeCategoryCounts(allGtOccs, strictMatch),
            relaxedByCategory: summarizeCategoryCounts(allGtOccs, relaxedMatch),
            pdfResidualChars: 0,
            ocrMs: Number(ocrMs.toFixed(2)),
            detMs: Number(detMs.toFixed(2)),
            redMs: Number(redMs.toFixed(2)),
            totalMs: Number(totalMs.toFixed(2)),
            heapBytes,
          });
        } catch (err) {
          console.error(`[cdp_runner] DEGRADED FAILED ${doc.id}:`, err.message);
          degRecords.push({
            id: doc.id, family: doc.family, stratum: doc.stratum, modality: 'degraded',
            isNegativeControl: doc.isNegativeControl, status: 'failed', error: err.message,
            docCov95: false, docCov100: false, docInkCov95: false, pixelOccurrences: [],
          });
        }
      }
      allResults.degraded = { summary: aggregateModalitySummary(degRecords), records: degRecords };
      console.log(`[cdp_runner] DEGRADED done: DocCov95=${allResults.degraded.summary.docCov95Pct}%`);
    }

    // Combined Clean (PDF + Clean Image)
    const combinedCleanRecords = [
      ...(allResults.pdf?.records || []),
      ...(allResults.image?.records || []),
    ];
    const combinedSummary = combinedCleanRecords.length > 0 ? aggregateModalitySummary(combinedCleanRecords) : null;

    const report = {
      label: args.label,
      split: args.split,
      track: args.track,
      timestamp: new Date().toISOString(),
      browserEnv: envInfo,
      networkAudit: {
        localStaticRequests: networkLog.localRequests,
        externalRequestCount: networkLog.externalRequests.length,
        externalRequests: networkLog.externalRequests,
      },
      combinedCleanSummary: combinedSummary,
      modalities: allResults,
    };

    const outJson = path.join(args.outDir, 'results.json');
    const errJson = path.join(args.outDir, 'errors.json');
    fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
    fs.writeFileSync(errJson, JSON.stringify(errors, null, 2));
    console.log(`[cdp_runner] DONE -> ${outJson} (externalRequests=${networkLog.externalRequests.length})`);
  } finally {
    if (cdp) cdp.close();
    if (chrome?.proc) {
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { chrome.proc.kill('SIGKILL'); } catch {} resolve(); }, 2000);
        chrome.proc.once('exit', () => { clearTimeout(t); resolve(); });
        try { chrome.proc.kill('SIGTERM'); } catch { clearTimeout(t); resolve(); }
      });
    }
    if (vite?.proc) vite.proc.kill('SIGTERM');
    artifactSrv.server.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
