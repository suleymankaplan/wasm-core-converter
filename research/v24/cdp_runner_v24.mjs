#!/usr/bin/env node
/**
 * Real Headless Chrome (CDP) Benchmark Runner for WasmDoc v2.4.
 *
 * Arms:
 *   A: Untouched v2.3 motor extracted via `git archive BASE` into research/v24/work/base_v23/
 *      (uses sync detectPiiInOcrResult; saves frozen OCR/PDF JSON if --save-ocr-dir given).
 *   B: v2.4 async detectPiiInOcrResultWithNer with enableTurkishNer: false (proves A == B).
 *   C: v2.4 async detectPiiInOcrResultWithNer with includeRules: false, enableTurkishNer: true.
 *   D: v2.4 async detectPiiInOcrResultWithNer with includeRules: true, enableTurkishNer: true.
 *
 * Modalities: pdf, image, scanned_pdf, degraded (separate stratum).
 * Logs zero raw document text or personal names in results.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ALL_CATEGORIES,
  REPO_ROOT,
  aggregateModalitySummaryV24,
  checkCliTesseractLeak,
  checkPdfTextLayerChars,
  matchOccurrencesOneToOne,
  renderPdfPagesToPng,
  runPixelVerifyBatch,
} from './evaluator_v24.mjs';

const __filename = fileURLToPath(import.meta.url);
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CORPUS_ROOT = path.join(REPO_ROOT, 'research/v24/work/v24_corpus');

function parseArgs(argv) {
  const args = {
    split: 'dev',
    arm: 'D',
    label: '',
    corpusRoot: CORPUS_ROOT,
    manifestFile: '',
    outDir: '',
    saveOcrDir: '',
    frozenOcrDir: '',
    viteRoot: REPO_ROOT,
    modalities: ['pdf', 'image', 'scanned_pdf'],
    includeDegraded: false,
    skipCliOcr: false,
    limit: 0,
    autoSelectThreshold: undefined,
    reviewThreshold: undefined,
    enableTurkishNer: true,
    includeRules: true,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--split') args.split = argv[++i];
    else if (a === '--arm') args.arm = argv[++i].toUpperCase();
    else if (a === '--label') args.label = argv[++i];
    else if (a === '--corpus-root') args.corpusRoot = path.resolve(argv[++i]);
    else if (a === '--manifest-file') args.manifestFile = path.resolve(argv[++i]);
    else if (a === '--out-dir') args.outDir = path.resolve(argv[++i]);
    else if (a === '--save-ocr-dir') args.saveOcrDir = path.resolve(argv[++i]);
    else if (a === '--frozen-ocr') args.frozenOcrDir = path.resolve(argv[++i]);
    else if (a === '--vite-root') args.viteRoot = path.resolve(argv[++i]);
    else if (a === '--modalities') args.modalities = argv[++i].split(',');
    else if (a === '--include-degraded') args.includeDegraded = true;
    else if (a === '--skip-cli-ocr') args.skipCliOcr = true;
    else if (a === '--limit') args.limit = Number(argv[++i]) || 0;
    else if (a === '--auto-threshold') args.autoSelectThreshold = Number(argv[++i]);
    else if (a === '--review-threshold') args.reviewThreshold = Number(argv[++i]);
  }
  if (!args.label) args.label = `${args.split}_arm${args.arm}`;
  if (!args.outDir) args.outDir = path.join(REPO_ROOT, `research/v24/work/runs/${args.label}`);
  if (args.arm === 'A') { args.enableTurkishNer = false; args.includeRules = true; }
  else if (args.arm === 'B') { args.enableTurkishNer = false; args.includeRules = true; }
  else if (args.arm === 'C') { args.enableTurkishNer = true; args.includeRules = false; }
  else if (args.arm === 'D') { args.enableTurkishNer = true; args.includeRules = true; }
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
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function startViteServer(viteRoot) {
  const proc = spawn(
    path.join(REPO_ROOT, 'node_modules/.bin/vite'),
    ['--host', '127.0.0.1', '--port', '0'],
    { cwd: viteRoot, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let stdout = '';
  let stderr = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Vite timeout: ${stdout} ${stderr}`)), 20000);
    proc.stdout.on('data', (chunk) => {
      const s = chunk.toString();
      stdout += s;
      const m = s.replace(/\x1b\[[0-9;]*m/g, '').match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    proc.stderr.on('data', (c) => { stderr += c.toString(); });
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Vite exited (${code}): ${stderr}`)); });
  });
  return { proc, origin: `http://127.0.0.1:${port}`, baseUrl: `http://127.0.0.1:${port}/wasm-core-converter/` };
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
    const timer = setTimeout(() => reject(new Error(`Chrome timeout: ${stderr}`)), 20000);
    proc.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      stderr += s;
      const m = s.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome exited (${code})`)); });
  });
  const debugPort = Number(wsUrl.match(/127\.0\.0\.1:(\d+)/)[1]);
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page') || targets[0];
  return { proc, pageWsUrl: page.webSocketDebuggerUrl };
}

function startArtifactServer(allowedDirs) {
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
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const buf = Buffer.concat(chunks);
        const dest = u.searchParams.get('dest');
        if (dest && allowedDirs.some((d) => path.resolve(dest).startsWith(path.resolve(d) + path.sep))) {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, buf);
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
      resolve({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function summarizeCategoryCounts(gtOccs, matchRes, cats) {
  const byCat = {};
  for (const c of cats) byCat[c] = { tp: 0, fp: 0, fn: 0 };
  for (const pair of matchRes.pairs) {
    const cat = matchRes.gts[pair.gi].category;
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

function buildCompactFindingsSignature(findings) {
  return (findings || [])
    .filter((f) => f && f.enabled !== false)
    .map((f) => ({
      pageNumber: Number(f.pageNumber) || 1,
      category: f.category,
      boxes: (f.boxes || []).map((b) => [Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)]),
    }));
}

async function main() {
  const args = parseArgs(process.argv);
  const manifestPath = args.manifestFile || path.join(args.corpusRoot, `${args.split}_manifest.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const splitDir = path.join(args.corpusRoot, args.split);
  const personOnly = args.arm === 'C';
  const activeCats = personOnly ? ['PERSON'] : ALL_CATEGORIES;

  fs.mkdirSync(args.outDir, { recursive: true });
  const outputsDir = path.join(args.outDir, 'outputs');
  const renderedDir = path.join(args.outDir, 'rendered_pdf_pages');
  fs.mkdirSync(outputsDir, { recursive: true });
  if (args.saveOcrDir) fs.mkdirSync(args.saveOcrDir, { recursive: true });

  const allowedDirs = [args.corpusRoot, args.outDir];
  if (args.frozenOcrDir) allowedDirs.push(args.frozenOcrDir);

  const profileDir = path.join(REPO_ROOT, `research/v24/work/chrome-profile-${args.label}-${Date.now()}`);
  const vite = await startViteServer(args.viteRoot);
  const artifactSrv = await startArtifactServer(allowedDirs);
  let chrome = null;
  let cdp = null;

  const networkLog = { localRequests: 0, externalRequests: [] };
  const piiOptsBase = {
    includeContextual: true,
    enableTurkishNer: args.enableTurkishNer,
    includeRules: args.includeRules,
    ...(Number.isFinite(args.autoSelectThreshold) ? { autoSelectThreshold: args.autoSelectThreshold } : {}),
    ...(Number.isFinite(args.reviewThreshold) ? { reviewThreshold: args.reviewThreshold } : {}),
  };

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
      if (url.startsWith(vite.origin) || url.startsWith(artifactSrv.origin)) networkLog.localRequests += 1;
      else networkLog.externalRequests.push({ url, method: params?.request?.method });
    });

    await cdp.send('Page.navigate', { url: vite.baseUrl });
    await cdp.send('Runtime.evaluate', {
      expression: `new Promise((r) => document.readyState === 'complete' ? r(true) : window.addEventListener('load', () => r(true), { once: true }))`,
      awaitPromise: true,
    });

    const isArmA = args.arm === 'A';
    const initEval = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        window.__WD_OCR = await import('/wasm-core-converter/src/engines/ocrEngine.js');
        window.__WD_PII = await import('/wasm-core-converter/src/engines/piiDetector.js');
        window.__WD_RED = await import('/wasm-core-converter/src/engines/redactionEngine.js');
        window.__WD_ART = ${JSON.stringify(artifactSrv.origin)};
        window.__WD_IS_ARM_A = ${JSON.stringify(isArmA)};

        async function runDetect(ocrResult, piiOpts) {
          if (window.__WD_IS_ARM_A || typeof window.__WD_PII.detectPiiInOcrResultWithNer !== 'function') {
            const r = window.__WD_PII.detectPiiInOcrResult(ocrResult, piiOpts);
            return { ...r, unmappedFindings: [], nerMeta: { enabled: false, status: 'disabled_v23', inferenceCalls: 0, nerElapsedMs: 0, loadMs: 0, fallbackOccurred: false } };
          }
          return await window.__WD_PII.detectPiiInOcrResultWithNer(ocrResult, piiOpts);
        }

        window.__WD_RUN_IMAGE = async (opts) => {
          const t0 = performance.now();
          let ocrResult = opts.frozenOcrUrl ? await (await fetch(opts.frozenOcrUrl)).json() : null;
          const imgBlob = await (await fetch(opts.inputUrl)).blob();
          const imgFile = new File([imgBlob], opts.fileName, { type: opts.mimeType });
          const tOcr0 = performance.now();
          if (!ocrResult) ocrResult = await window.__WD_OCR.recognizeImageOcr(imgFile, { lang: 'tur' });
          const ocrMs = performance.now() - tOcr0;
          const tDet0 = performance.now();
          const piiRes = await runDetect(ocrResult, opts.piiOptions || {});
          const detMs = performance.now() - tDet0;
          const page = ocrResult.pages[0];
          const tRed0 = performance.now();
          const redRes = await window.__WD_RED.redactImageDocument(
            imgFile,
            piiRes.findings,
            { sourceWidth: page?.width || 0, sourceHeight: page?.height || 0, fileName: opts.fileName, style: 'black', paddingPx: 3, outputFormat: 'png' }
          );
          const redMs = performance.now() - tRed0;
          await fetch(window.__WD_ART + '/upload?dest=' + encodeURIComponent(opts.outDest), { method: 'POST', body: redRes.blob });
          return {
            ocrResult: opts.returnOcr ? ocrResult : null,
            findings: piiRes.findings,
            unmappedCount: (piiRes.unmappedFindings || []).length,
            nerMeta: piiRes.nerMeta,
            redactedBoxCount: redRes.redactedBoxCount,
            ocrMs, detMs, redMs,
            totalMs: performance.now() - t0,
            heapBytes: performance.memory ? performance.memory.usedJSHeapSize : null,
          };
        };

        window.__WD_RUN_PDF = async (opts) => {
          const t0 = performance.now();
          const pdfBlob = await (await fetch(opts.inputUrl)).blob();
          const pdfFile = new File([pdfBlob], opts.fileName, { type: 'application/pdf' });
          let ocrResult = opts.frozenOcrUrl ? await (await fetch(opts.frozenOcrUrl)).json() : null;
          const tOcr0 = performance.now();
          if (!ocrResult) ocrResult = await window.__WD_OCR.recognizePdfOcr(pdfFile, { lang: 'tur', pdfScale: 2.0, forceOcr: false, renderFirstPagePreview: false });
          const ocrMs = performance.now() - tOcr0;
          const tDet0 = performance.now();
          const piiRes = await runDetect(ocrResult, opts.piiOptions || {});
          const detMs = performance.now() - tDet0;
          const tRed0 = performance.now();
          const redRes = await window.__WD_RED.redactPdfDocument(
            pdfFile, ocrResult.pages, piiRes.findings, { style: 'black', paddingPx: 3, pdfScale: 2.0, quality: 0.92 }
          );
          const redMs = performance.now() - tRed0;
          await fetch(window.__WD_ART + '/upload?dest=' + encodeURIComponent(opts.outDest), { method: 'POST', body: redRes.blob });
          return {
            ocrResult: opts.returnOcr ? ocrResult : null,
            findings: piiRes.findings,
            unmappedCount: (piiRes.unmappedFindings || []).length,
            nerMeta: piiRes.nerMeta,
            redactedBoxCount: redRes.redactedBoxCount,
            pageCount: redRes.pageCount,
            ocrMs, detMs, redMs,
            totalMs: performance.now() - t0,
            heapBytes: performance.memory ? performance.memory.usedJSHeapSize : null,
          };
        };

        return { ok: true, crossOriginIsolated: window.crossOriginIsolated, isArmA: window.__WD_IS_ARM_A };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (initEval.exceptionDetails) throw new Error(`Init failed: ${JSON.stringify(initEval.exceptionDetails)}`);
    const envInfo = initEval.result.value;

    const callBrowser = async (fnName, opts) => {
      const ev = await cdp.send('Runtime.evaluate', {
        expression: `window.${fnName}(${JSON.stringify(opts)})`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (ev.exceptionDetails) throw new Error(ev.exceptionDetails.exception?.description || JSON.stringify(ev.exceptionDetails));
      return ev.result.value;
    };

    const docs = args.limit > 0 ? manifest.documents.slice(0, args.limit) : manifest.documents;
    const modalitiesOut = {};
    const signatureMap = {};
    let runModelMeta = null;

    const captureMeta = (nm) => {
      if (nm?.modelSha256 && !runModelMeta) {
        runModelMeta = { modelId: nm.modelId, modelSha256: nm.modelSha256, executionProvider: nm.executionProvider, loadMs: nm.loadMs };
      }
    };

    const runPdfModality = async (modName, fileProp, ocrSuffix) => {
      console.log(`[cdp_runner_v24] ${args.label} ${modName} (${docs.length} docs)...`);
      const records = [];
      for (const doc of docs) {
        const subDir = modName === 'scanned_pdf' ? 'scanned_pdfs' : 'pdfs';
        const pdfFileName = doc[fileProp];
        const pdfPath = path.join(splitDir, subDir, pdfFileName);
        if (!fs.existsSync(pdfPath)) continue;
        const outPdfPath = path.join(outputsDir, `${doc.id}_${modName}_redacted.pdf`);
        const frozenPath = args.frozenOcrDir ? path.join(args.frozenOcrDir, `${doc.id}_${ocrSuffix}.json`) : null;
        try {
          const res = await callBrowser('__WD_RUN_PDF', {
            inputUrl: `${artifactSrv.origin}/file?path=${encodeURIComponent(pdfPath)}`,
            fileName: pdfFileName,
            outDest: outPdfPath,
            frozenOcrUrl: frozenPath && fs.existsSync(frozenPath) ? `${artifactSrv.origin}/file?path=${encodeURIComponent(frozenPath)}` : null,
            returnOcr: Boolean(args.saveOcrDir),
            piiOptions: piiOptsBase,
          });
          if (args.saveOcrDir && res.ocrResult) {
            fs.writeFileSync(path.join(args.saveOcrDir, `${doc.id}_${ocrSuffix}.json`), JSON.stringify(res.ocrResult));
          }
          captureMeta(res.nerMeta);

          const origPngs = renderPdfPagesToPng(pdfPath, renderedDir, `orig_${modName}_${doc.id}`, 144);
          const outPngs = renderPdfPagesToPng(outPdfPath, renderedDir, `out_${modName}_${doc.id}`, 144);
          const textLayer = checkPdfTextLayerChars(outPdfPath);

          const getOccs = (pm) => (modName === 'scanned_pdf' && pm.scannedPdfOccurrences ? pm.scannedPdfOccurrences : pm.pdfOccurrences);
          const getNbs = (pm) => (modName === 'scanned_pdf' && pm.scannedPdfNeighbors ? pm.scannedPdfNeighbors : (pm.pdfNeighbors || []));
          const pixelJobs = doc.pages.map((pm, idx) => ({
            origPath: origPngs[idx],
            outPath: outPngs[idx],
            isLossless: false,
            marginPx: 6,
            occurrences: getOccs(pm),
            neighbors: getNbs(pm),
          }));
          const pxRes = runPixelVerifyBatch(pixelJobs);
          const allOccRes = pxRes.flatMap((pr) => pr.occurrences);
          const gtOccs = doc.pages.flatMap((pm) => getOccs(pm));
          const findings = res.findings || [];
          const enabledFindings = findings.filter((f) => f && f.enabled !== false);
          const personOccs = allOccRes.filter((o) => o.category === 'PERSON');

          const strictMatch = matchOccurrencesOneToOne(gtOccs, findings, 'strict', activeCats);
          const relaxedMatch = matchOccurrencesOneToOne(gtOccs, findings, 'relaxed', activeCats);

          let cliOcrLeak = { leakCount: 0, fullLeaks: 0, partialLeaks: 0 };
          if (!args.skipCliOcr && !doc.isNegativeControl) {
            for (let pi = 0; pi < outPngs.length; pi += 1) {
              const lk = checkCliTesseractLeak(outPngs[pi], getOccs(doc.pages[pi]), { categories: activeCats });
              cliOcrLeak.leakCount += lk.leakCount; cliOcrLeak.fullLeaks += lk.fullLeaks; cliOcrLeak.partialLeaks += lk.partialLeaks;
            }
          }

          signatureMap[`${doc.id}:${modName}`] = buildCompactFindingsSignature(findings);
          records.push({
            id: doc.id,
            family: doc.family,
            modality: modName,
            isNegativeControl: doc.isNegativeControl,
            gtTotalCount: gtOccs.length,
            status: 'ok',
            docCov95: allOccRes.every((o) => o.cov95),
            personAllCov95: personOccs.every((o) => o.cov95),
            overRedactAreaPct: Number((pxRes.reduce((s, p) => s + p.overRedactAreaPct, 0) / Math.max(1, pxRes.length)).toFixed(4)),
            neighborTotalCount: pxRes.reduce((s, p) => s + p.neighborTotalCount, 0),
            neighborHit25Count: pxRes.reduce((s, p) => s + p.neighborHit25Count, 0),
            neighborTotalPixels: pxRes.reduce((s, p) => s + p.neighborTotalPixels, 0),
            neighborRedactedPixels: pxRes.reduce((s, p) => s + p.neighborRedactedPixels, 0),
            pixelOccurrences: allOccRes,
            enabledPredCount: enabledFindings.length,
            enabledPersonPredCount: enabledFindings.filter((f) => f.category === 'PERSON').length,
            nerOnlyEnabledCount: enabledFindings.filter((f) => f.source === 'ner').length,
            reviewQueueCount: findings.filter((f) => f.needsReview && f.enabled === false).length,
            unmappedCount: res.unmappedCount || 0,
            strictByCategory: summarizeCategoryCounts(gtOccs, strictMatch, activeCats),
            relaxedByCategory: summarizeCategoryCounts(gtOccs, relaxedMatch, activeCats),
            pdfResidualChars: textLayer.charCount,
            cliOcrLeak,
            inferenceCalls: res.nerMeta?.inferenceCalls || 0,
            nerElapsedMs: res.nerMeta?.nerElapsedMs || 0,
            loadMs: res.nerMeta?.loadMs || 0,
            fallbackOccurred: Boolean(res.nerMeta?.fallbackOccurred),
            totalMs: Number(res.totalMs.toFixed(2)),
            heapBytes: res.heapBytes,
          });
        } catch (err) {
          console.error(`[cdp_runner_v24] FAILED ${doc.id} ${modName}:`, err.message);
          records.push({
            id: doc.id, family: doc.family, modality: modName, isNegativeControl: doc.isNegativeControl,
            gtTotalCount: doc.pages.flatMap((p) => p.pdfOccurrences).length, status: 'failed',
            docCov95: false, personAllCov95: false, pixelOccurrences: [], fallbackOccurred: false,
          });
        }
      }
      modalitiesOut[modName] = { summary: aggregateModalitySummaryV24(records, { personOnly }), records };
      console.log(`[cdp_runner_v24] ${modName} done: PersonOccCov95=${modalitiesOut[modName].summary.personOccCov95Pct}% NegPersonFP=${modalitiesOut[modName].summary.negCtrlPersonFpDocs}/${modalitiesOut[modName].summary.negativeControlDocs}`);
    };

    if (args.modalities.includes('pdf')) await runPdfModality('pdf', 'pdfFile', 'pdf');
    if (args.modalities.includes('scanned_pdf')) await runPdfModality('scanned_pdf', 'scannedPdfFile', 'scanpdf');

    const runImageModality = async (modName, docList, subDir, ocrSuffix) => {
      console.log(`[cdp_runner_v24] ${args.label} ${modName} (${docList.length} docs)...`);
      const records = [];
      for (const doc of docList) {
        try {
          const allOccRes = [];
          const allGtOccs = [];
          const allFindings = [];
          let overSum = 0, nbTot = 0, nbHit = 0, nbTotPx = 0, nbRedPx = 0;
          let infCalls = 0, nerMs = 0, loadMs = 0, fallbackAny = false, unmappedSum = 0;
          let totalMs = 0, heapBytes = null;

          for (const pm of doc.pages) {
            const imgPath = path.join(splitDir, subDir, pm.imageFile);
            const outImgPath = path.join(outputsDir, `${doc.id}_p${pm.page}_${modName}_redacted.png`);
            const frozenPath = args.frozenOcrDir ? path.join(args.frozenOcrDir, `${doc.id}_p${pm.page}_${ocrSuffix}.json`) : null;
            const res = await callBrowser('__WD_RUN_IMAGE', {
              inputUrl: `${artifactSrv.origin}/file?path=${encodeURIComponent(imgPath)}`,
              fileName: pm.imageFile,
              mimeType: pm.imageFile.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
              outDest: outImgPath,
              frozenOcrUrl: frozenPath && fs.existsSync(frozenPath) ? `${artifactSrv.origin}/file?path=${encodeURIComponent(frozenPath)}` : null,
              returnOcr: Boolean(args.saveOcrDir),
              piiOptions: piiOptsBase,
            });
            if (args.saveOcrDir && res.ocrResult) {
              fs.writeFileSync(path.join(args.saveOcrDir, `${doc.id}_p${pm.page}_${ocrSuffix}.json`), JSON.stringify(res.ocrResult));
            }
            captureMeta(res.nerMeta);
            totalMs += res.totalMs; heapBytes = res.heapBytes;
            infCalls += res.nerMeta?.inferenceCalls || 0;
            nerMs += res.nerMeta?.nerElapsedMs || 0;
            if (!loadMs && res.nerMeta?.loadMs) loadMs = res.nerMeta.loadMs;
            if (res.nerMeta?.fallbackOccurred) fallbackAny = true;
            unmappedSum += res.unmappedCount || 0;

            const px = runPixelVerifyBatch([{
              origPath: imgPath,
              outPath: outImgPath,
              isLossless: true,
              marginPx: 6,
              occurrences: pm.imageOccurrences,
              neighbors: pm.imageNeighbors || [],
            }])[0];
            allOccRes.push(...px.occurrences);
            overSum += px.overRedactAreaPct;
            nbTot += px.neighborTotalCount; nbHit += px.neighborHit25Count;
            nbTotPx += px.neighborTotalPixels; nbRedPx += px.neighborRedactedPixels;
            allGtOccs.push(...pm.imageOccurrences);
            for (const f of res.findings || []) allFindings.push({ ...f, pageNumber: pm.page });
          }

          const enabledFindings = allFindings.filter((f) => f && f.enabled !== false);
          const personOccs = allOccRes.filter((o) => o.category === 'PERSON');
          const strictMatch = matchOccurrencesOneToOne(allGtOccs, allFindings, 'strict', activeCats);
          const relaxedMatch = matchOccurrencesOneToOne(allGtOccs, allFindings, 'relaxed', activeCats);

          let cliOcrLeak = { leakCount: 0, fullLeaks: 0, partialLeaks: 0 };
          if (!args.skipCliOcr && !doc.isNegativeControl) {
            for (const pm of doc.pages) {
              const outImgPath = path.join(outputsDir, `${doc.id}_p${pm.page}_${modName}_redacted.png`);
              const lk = checkCliTesseractLeak(outImgPath, pm.imageOccurrences, { categories: activeCats });
              cliOcrLeak.leakCount += lk.leakCount; cliOcrLeak.fullLeaks += lk.fullLeaks; cliOcrLeak.partialLeaks += lk.partialLeaks;
            }
          }

          signatureMap[`${doc.id}:${modName}`] = buildCompactFindingsSignature(allFindings);
          records.push({
            id: doc.id,
            family: doc.family,
            modality: modName,
            isNegativeControl: doc.isNegativeControl,
            isDegradedCopy: Boolean(doc.isDegradedCopy),
            gtTotalCount: allGtOccs.length,
            status: 'ok',
            docCov95: allOccRes.every((o) => o.cov95),
            personAllCov95: personOccs.every((o) => o.cov95),
            overRedactAreaPct: Number((overSum / Math.max(1, doc.pages.length)).toFixed(4)),
            neighborTotalCount: nbTot, neighborHit25Count: nbHit,
            neighborTotalPixels: nbTotPx, neighborRedactedPixels: nbRedPx,
            pixelOccurrences: allOccRes,
            enabledPredCount: enabledFindings.length,
            enabledPersonPredCount: enabledFindings.filter((f) => f.category === 'PERSON').length,
            nerOnlyEnabledCount: enabledFindings.filter((f) => f.source === 'ner').length,
            reviewQueueCount: allFindings.filter((f) => f.needsReview && f.enabled === false).length,
            unmappedCount: unmappedSum,
            strictByCategory: summarizeCategoryCounts(allGtOccs, strictMatch, activeCats),
            relaxedByCategory: summarizeCategoryCounts(allGtOccs, relaxedMatch, activeCats),
            pdfResidualChars: 0,
            cliOcrLeak,
            inferenceCalls: infCalls,
            nerElapsedMs: Number(nerMs.toFixed(2)),
            loadMs,
            fallbackOccurred: fallbackAny,
            totalMs: Number(totalMs.toFixed(2)),
            heapBytes,
          });
        } catch (err) {
          console.error(`[cdp_runner_v24] FAILED ${doc.id} ${modName}:`, err.message);
          records.push({
            id: doc.id, family: doc.family, modality: modName, isNegativeControl: doc.isNegativeControl,
            gtTotalCount: 0, status: 'failed', docCov95: false, personAllCov95: false, pixelOccurrences: [],
          });
        }
      }
      modalitiesOut[modName] = { summary: aggregateModalitySummaryV24(records, { personOnly }), records };
      console.log(`[cdp_runner_v24] ${modName} done: PersonOccCov95=${modalitiesOut[modName].summary.personOccCov95Pct}% NegPersonFP=${modalitiesOut[modName].summary.negCtrlPersonFpDocs}/${modalitiesOut[modName].summary.negativeControlDocs}`);
    };

    if (args.modalities.includes('image')) await runImageModality('image', docs, 'images', 'img');
    if (args.includeDegraded && manifest.degradedCopies?.length) {
      const degList = args.limit > 0 ? manifest.degradedCopies.slice(0, args.limit) : manifest.degradedCopies;
      await runImageModality('degraded', degList, 'degraded', 'deg');
    }

    const report = {
      label: args.label,
      split: args.split,
      arm: args.arm,
      timestamp: new Date().toISOString(),
      piiOptions: piiOptsBase,
      browserEnv: envInfo,
      modelMeta: runModelMeta,
      networkAudit: {
        localRequests: networkLog.localRequests,
        externalRequestCount: networkLog.externalRequests.length,
        externalRequests: networkLog.externalRequests,
      },
      modalities: modalitiesOut,
    };
    fs.writeFileSync(path.join(args.outDir, 'results.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(args.outDir, 'signatures.json'), JSON.stringify(signatureMap));
    console.log(`[cdp_runner_v24] DONE -> ${path.join(args.outDir, 'results.json')} (externalRequests=${networkLog.externalRequests.length})`);
  } finally {
    if (cdp) cdp.close();
    if (chrome?.proc) {
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { chrome.proc.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 2000);
        chrome.proc.once('exit', () => { clearTimeout(t); resolve(); });
        try { chrome.proc.kill('SIGTERM'); } catch { clearTimeout(t); resolve(); }
      });
    }
    if (vite?.proc) {
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { vite.proc.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 2000);
        vite.proc.once('exit', () => { clearTimeout(t); resolve(); });
        try { vite.proc.kill('SIGTERM'); } catch { clearTimeout(t); resolve(); }
      });
    }
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
    try { artifactSrv.server.close(); } catch { /* ignore */ }
  }
}

main().catch((err) => {
  console.error('[cdp_runner_v24] FAILED:', err);
  process.exit(1);
});
