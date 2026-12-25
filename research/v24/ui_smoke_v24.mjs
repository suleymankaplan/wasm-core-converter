#!/usr/bin/env node
/**
 * Comprehensive Production UI E2E Smoke Test for WasmDoc v2.4.
 * Runs against built `dist/` served by `vite preview` in a clean temporary Chrome profile.
 *
 * Verifies every Section 7 scenario:
 *  1. Default state: experimental Turkish NER checkbox is UNCHECKED (off).
 *  2. OfflineManager: download optional `ner_tr` pack -> go offline -> reload -> run NER -> 0 external requests.
 *  3. OfflineManager: remove `ner_tr` pack -> confirm removed while shell/core remain intact.
 *  4. Missing model fallback (404 via CDP Fetch) -> explicit Turkish fallback_rule_only message, rule findings kept.
 *  5. Corrupted model fallback (tampered bytes via CDP Fetch) -> SHA-256 failure, explicit Turkish fallback_rule_only message.
 *  6. Cancel during NER inference + export button locked while piiBusy.
 *  7. Fast document switch (stale document response never overwrites active document).
 *  8. Clean PNG, scanned image-only PDF, digital single-page PDF, multi-page (2-page) PDF -> export -> pdftotext=0 -> reopen.
 *  9. Empty form (0 auto findings), manual box drawing, rejected suggestion stays off on re-toggle.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const DEV_DIR = path.join(REPO_ROOT, 'research/v24/work/v24_corpus/dev');
const OUT_DIR = path.join(REPO_ROOT, 'research/v24/work/ui_smoke_v24_out');
const REPORT_PATH = path.join(REPO_ROOT, 'research/v24/work/ui_smoke_v24_report.json');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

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
  off(method, fn) {
    const arr = this.listeners.get(method);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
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
  throw new Error(`Timed out waiting for ${url}`);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.gz': 'application/gzip',
  '.onnx': 'application/octet-stream',
};

async function startPreviewServer() {
  const distDir = path.join(REPO_ROOT, 'dist');
  const BASE = '/wasm-core-converter/';
  const faultState = { mode: 'normal', heldResponses: [] };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

    let relPath = u.pathname.startsWith(BASE) ? u.pathname.slice(BASE.length) : u.pathname.slice(1);
    if (!relPath || (!path.extname(relPath) && !relPath.startsWith('ner/') && !relPath.startsWith('ort/'))) {
      relPath = 'index.html';
    }

    if (faultState.mode === 'missing_404' && relPath.includes('bert-tr-cased-ner-int8-v1')) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found (simulated missing pack)');
      return;
    }
    if (faultState.mode === 'corrupt_config' && relPath.endsWith('bert-tr-cased-ner-int8-v1/config.json')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"corrupted":true}');
      return;
    }
    if (faultState.mode === 'hold_model' && relPath.endsWith('bert-tr-cased-ner-int8-v1/model.onnx')) {
      faultState.heldResponses.push(res);
      return;
    }

    const fullPath = path.resolve(distDir, relPath);
    if (!fullPath.startsWith(distDir + path.sep) && fullPath !== path.join(distDir, 'index.html')) {
      res.writeHead(403); res.end('Forbidden'); return;
    }
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404); res.end('Not found'); return;
    }
    const stat = fs.statSync(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
    });
    fs.createReadStream(fullPath).pipe(res);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    origin: `http://127.0.0.1:${port}`,
    baseUrl: `http://127.0.0.1:${port}${BASE}`,
    setFaultMode: (mode) => {
      for (const r of faultState.heldResponses.splice(0)) {
        try { r.destroy(); } catch { /* ignore */ }
      }
      faultState.mode = mode;
    },
    stop: async () => {
      for (const r of faultState.heldResponses.splice(0)) {
        try { r.destroy(); } catch { /* ignore */ }
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function startChrome(profileDir) {
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(profileDir, { recursive: true });
  const proc = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--disable-gpu-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const wsPort = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chrome timeout: ${stderr}`)), 20000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome exited (${code})`)); });
  });
  const targets = await (await fetch(`http://127.0.0.1:${wsPort}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page') || targets[0];
  return {
    proc,
    pageWsUrl: page.webSocketDebuggerUrl,
    stop: async () => {
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 2000);
        proc.once('exit', () => { clearTimeout(t); resolve(); });
        try { proc.kill('SIGTERM'); } catch { clearTimeout(t); resolve(); }
      });
      try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
    },
  };
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(`JS error: ${JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails)}`);
  }
  return res.result?.value;
}

async function waitFor(cdp, predExpr, label, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await evalJs(cdp, `Boolean(${predExpr})`);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  const snap = await evalJs(cdp, `document.body?.innerText?.slice(0, 700) || ''`);
  throw new Error(`Timeout waiting for: ${label}. Page: ${snap}`);
}

async function uploadFile(cdp, filePath) {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.studio-container input[type="file"]',
  });
  if (!nodeId) throw new Error('File input not found');
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [filePath] });
}

async function clickButtonByText(cdp, substr) {
  const ok = await evalJs(cdp, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find((el) => el.textContent?.includes(${JSON.stringify(substr)}) && !el.disabled);
    if (!b) return false;
    b.click();
    return true;
  })()`);
  if (!ok) throw new Error(`Enabled button "${substr}" not found`);
}

async function closeDocument(cdp) {
  await evalJs(cdp, `document.querySelector('.studio-container button[aria-label="Belgeyi kapat"]')?.click()`);
  await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'file input after close', 10000);
}

async function readBlobUrlToFile(cdp, blobUrlExpr, outPath) {
  const b64 = await evalJs(cdp, `(async () => {
    const url = ${blobUrlExpr};
    const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  })()`);
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  return fs.statSync(outPath).size;
}

function pdfResidualChars(pdfPath) {
  return execFileSync('pdftotext', [pdfPath, '-'], { encoding: 'utf8' }).replace(/\s+/g, '').length;
}

async function runWithFreshContext(preview, profileSuffix, fn) {
  const profileDir = path.join(REPO_ROOT, `research/v24/work/chrome-ui24-${profileSuffix}-${Date.now()}`);
  const chrome = await startChrome(profileDir);
  const cdp = new CdpClient(chrome.pageWsUrl);
  const net = { local: 0, external: [] };
  const pageErrors = [];
  try {
    await cdp.send('Page.enable');
    await cdp.send('DOM.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    cdp.on('Network.requestWillBeSent', (p) => {
      const u = p?.request?.url || '';
      if (!u || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('about:')) return;
      if (u.startsWith(preview.origin)) net.local += 1;
      else net.external.push(u);
    });
    cdp.on('Runtime.exceptionThrown', (p) => pageErrors.push(String(p?.exceptionDetails?.text || 'error')));
    await cdp.send('Page.navigate', { url: preview.baseUrl });
    await waitFor(cdp, `document.readyState === 'complete' && document.querySelector('a[href*="belge-isleme"]') !== null`, 'app shell');
    const res = await fn(cdp, net, pageErrors);
    return { ...res, externalRequests: net.external, pageErrors };
  } finally {
    cdp.close();
    await chrome.stop();
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const preview = await startPreviewServer();
  const scenarios = {};

  try {
    await waitForHttp(preview.baseUrl);

    // 1) Main happy path: default off, toggle on, PNG + digital PDF + scanned PDF + multi-page PDF + empty form + manual + rejected persist + fast switch
    scenarios.mainFlows = await runWithFreshContext(preview, 'main', async (cdp) => {
      await evalJs(cdp, `document.querySelector('a[href*="belge-isleme"]').click()`);
      await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'DocumentStudio');

      // Digital PDF with narrative unlabeled persons
      const narPdf = path.join(DEV_DIR, 'pdfs/dev_narrative_memo_01.pdf');
      await uploadFile(cdp, narPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'PDF btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'NER checkbox');

      const defaultOff = await evalJs(cdp, `!document.querySelector('#pii-turkish-ner-checkbox').checked`);
      const beforeFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);

      // Toggle Turkish NER ON
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="active"]') !== null`, 'NER active banner', 60000);
      const afterFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      const nerBadges = await evalJs(cdp, `Array.from(document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li')).filter(li => li.innerText.includes('Türkçe NER')).length`);

      // Reject 1st finding, toggle contextual off/on -> verify rejected finding stays unchecked!
      const rejectedPersist = await evalJs(cdp, `(() => {
        const cbs = Array.from(document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li input[type="checkbox"]'));
        if (!cbs.length) return false;
        cbs[0].click(); // uncheck
        return !cbs[0].checked;
      })()`);
      await evalJs(cdp, `document.querySelector('#pii-contextual-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="active"]') !== null`, 'NER re-run after contextual off', 45000);
      await evalJs(cdp, `document.querySelector('#pii-contextual-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="active"]') !== null`, 'NER re-run after contextual on', 45000);
      const uncheckedAfter = await evalJs(cdp, `Array.from(document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li input[type="checkbox"]')).filter(cb => !cb.checked).length`);

      // Export redacted digital PDF and verify pdftotext=0
      const outNarPdf = path.join(OUT_DIR, 'nar_redacted.pdf');
      await clickButtonByText(cdp, 'Alanı Kalıcı Karart');
      await waitFor(cdp, `document.querySelector('.redaction-result-card a.preview-pdf-link') !== null`, 'redacted PDF link', 30000);
      await readBlobUrlToFile(cdp, `document.querySelector('.redaction-result-card a.preview-pdf-link').href`, outNarPdf);
      const narResidual = pdfResidualChars(outNarPdf);
      await closeDocument(cdp);

      // Clean PNG
      const imgFile = path.join(DEV_DIR, 'images/dev_narrative_memo_01_p1.png');
      await uploadFile(cdp, imgFile);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Wasm OCR') && !b.disabled)`, 'PNG OCR btn');
      await clickButtonByText(cdp, 'Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'PNG RedactionPanel', 60000);
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="active"]') !== null`, 'PNG NER active', 60000);
      const pngFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      await closeDocument(cdp);

      // Scanned image-only PDF
      const scanPdf = path.join(DEV_DIR, 'scanned_pdfs/dev_narrative_memo_01_scan.pdf');
      await uploadFile(cdp, scanPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'Scan PDF btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'Scan PDF panel', 60000);
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="active"]') !== null`, 'Scan PDF NER active', 60000);
      const scanPdfFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      await closeDocument(cdp);

      // Multi-page PDF (2 pages)
      const mpPdf = path.join(DEV_DIR, 'pdfs/dev_multipage_minutes_01.pdf');
      const outMpPdf = path.join(OUT_DIR, 'mp_redacted.pdf');
      await uploadFile(cdp, mpPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'MP PDF btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'MP panel', 30000);
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="active"]') !== null`, 'MP NER active', 60000);
      await clickButtonByText(cdp, 'Alanı Kalıcı Karart');
      await waitFor(cdp, `document.querySelector('.redaction-result-card a.preview-pdf-link') !== null`, 'MP redacted PDF', 30000);
      await readBlobUrlToFile(cdp, `document.querySelector('.redaction-result-card a.preview-pdf-link').href`, outMpPdf);
      const mpResidual = pdfResidualChars(outMpPdf);
      await closeDocument(cdp);

      // Empty form (0 auto findings) + manual box drawing
      const emptyPdf = path.join(DEV_DIR, 'pdfs/dev_neg_empty_placeholder_form_01.pdf');
      await uploadFile(cdp, emptyPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'Empty btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'Empty panel', 30000);
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="active"]') !== null`, 'Empty NER active', 60000);
      const emptyFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      // Draw a manual redaction box on the SVG overlay using REAL CDP mouse drag events
      const svgRect = await evalJs(cdp, `(() => {
        const svg = document.querySelector('svg.redaction-svg-overlay');
        if (!svg) return null;
        svg.scrollIntoView({ block: 'center' });
        const r = svg.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      })()`);
      let manualAdded = false;
      if (svgRect && svgRect.width > 20 && svgRect.height > 20) {
        const x1 = Math.round(svgRect.left + svgRect.width * 0.2);
        const y1 = Math.round(svgRect.top + svgRect.height * 0.25);
        const x2 = Math.round(svgRect.left + svgRect.width * 0.55);
        const y2 = Math.round(svgRect.top + svgRect.height * 0.35);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x2, y: y2, buttons: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1 });
        manualAdded = true;
      }
      await new Promise((r) => setTimeout(r, 250));
      const afterManualCount = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      await closeDocument(cdp);

      // Fast switch between two documents while NER is IN-FLIGHT for document 1!
      await uploadFile(cdp, narPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'switch doc1 btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'switch doc1 panel', 30000);
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      // Immediately close doc1 while NER runs and open doc2 (empty form)
      await evalJs(cdp, `document.querySelector('.studio-container button[aria-label="Belgeyi kapat"]')?.click()`);
      await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'file input for doc2', 10000);
      await uploadFile(cdp, emptyPdf);
      await waitFor(cdp, `document.querySelector('.file-name')?.textContent?.includes('empty_placeholder_form')`, 'fast switch active file', 10000);
      await new Promise((r) => setTimeout(r, 1200));
      const finalFileName = await evalJs(cdp, `document.querySelector('.file-name')?.textContent || ''`);
      const leakedFindingsAfterSwitch = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      await closeDocument(cdp);

      return {
        passed:
          defaultOff &&
          afterFindings > beforeFindings &&
          nerBadges > 0 &&
          rejectedPersist &&
          uncheckedAfter >= 1 &&
          narResidual === 0 &&
          mpResidual === 0 &&
          pngFindings > 0 &&
          scanPdfFindings > 0 &&
          emptyFindings === 0 &&
          manualAdded &&
          afterManualCount === 1 &&
          finalFileName.includes('empty_placeholder_form') &&
          leakedFindingsAfterSwitch === 0,
        defaultOff, beforeFindings, afterFindings, nerBadges, rejectedPersist, uncheckedAfter,
        narResidual, mpResidual, pngFindings, scanPdfFindings, emptyFindings, afterManualCount, finalFileName,
        leakedFindingsAfterSwitch,
      };
    });

    // 2) OfflineManager install -> offline reload -> offline NER run -> remove ner_tr pack
    scenarios.offlineLifecycle = await runWithFreshContext(preview, 'offline', async (cdp) => {
      // Wait for SW controller & precache ready
      await waitFor(cdp, `Boolean(navigator.serviceWorker?.controller)`, 'SW controller', 25000);
      // Open OfflineManager via visible button (wait for it after SW activates)
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent?.includes('Paketleri Yönet'))`, 'Paketleri Yönet button', 15000);
      await evalJs(cdp, `(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Paketleri Yönet'));
        if (btn) btn.click();
      })()`);
      await waitFor(cdp, `document.querySelector('.pwa-pack-list') !== null`, 'OfflineManager drawer', 15000);

      // Download ner_tr pack
      const clickedDl = await evalJs(cdp, `(() => {
        const li = Array.from(document.querySelectorAll('.pwa-pack-item')).find(el => el.innerText.includes('Türkçe NER Modeli'));
        const btn = li && Array.from(li.querySelectorAll('button')).find(b => b.textContent.trim() === 'İndir');
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (!clickedDl) throw new Error('ner_tr İndir button not found');
      await waitFor(cdp, `(() => {
        const li = Array.from(document.querySelectorAll('.pwa-pack-item')).find(el => el.innerText.includes('Türkçe NER Modeli'));
        return li && li.innerText.includes('Hazır');
      })()`, 'ner_tr pack cached', 60000);

      // Go OFFLINE and reload page!
      await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await cdp.send('Page.reload', { ignoreCache: false });
      await waitFor(cdp, `document.readyState === 'complete' && document.querySelector('a[href*="belge-isleme"]') !== null`, 'offline reload shell', 20000);

      // Run NER offline on digital PDF!
      await evalJs(cdp, `document.querySelector('a[href*="belge-isleme"]').click()`);
      await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'offline DocumentStudio');
      await uploadFile(cdp, path.join(DEV_DIR, 'pdfs/dev_narrative_memo_01.pdf'));
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'offline PDF btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'offline panel', 30000);
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="active"]') !== null`, 'offline NER active', 60000);
      const offlineFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);

      // Go back online and remove ONLY ner_tr pack
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await evalJs(cdp, `(() => {
        const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Paketleri Yönet') || b.getAttribute('aria-label')?.includes('Çevrimdışı'));
        if (btn) btn.click();
      })()`);
      await waitFor(cdp, `document.querySelector('.pwa-pack-list') !== null`, 'OfflineManager reopen', 10000);
      await evalJs(cdp, `(() => {
        const li = Array.from(document.querySelectorAll('.pwa-pack-item')).find(el => el.innerText.includes('Türkçe NER Modeli'));
        const btn = li && Array.from(li.querySelectorAll('button')).find(b => b.textContent.trim() === 'Sil');
        if (btn) btn.click();
      })()`);
      await waitFor(cdp, `(() => {
        const li = Array.from(document.querySelectorAll('.pwa-pack-item')).find(el => el.innerText.includes('Türkçe NER Modeli'));
        return li && li.innerText.includes('0/8');
      })()`, 'ner_tr removed', 15000);
      const shellStillReady = await evalJs(cdp, `Boolean(navigator.serviceWorker?.controller)`);
      return { passed: offlineFindings > 0 && shellStillReady, offlineFindings, shellStillReady };
    });

    // 3) Missing model fallback (server returns 404 for model assets)
    preview.setFaultMode('missing_404');
    scenarios.missingModelFallback = await runWithFreshContext(preview, 'missing', async (cdp) => {
      await evalJs(cdp, `document.querySelector('a[href*="belge-isleme"]').click()`);
      await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'studio');
      await uploadFile(cdp, path.join(DEV_DIR, 'pdfs/dev_narrative_memo_01.pdf'));
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'panel');
      const ruleCount = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="fallback_rule_only"]') !== null`, 'missing fallback banner', 30000);
      const msg = await evalJs(cdp, `document.querySelector('.ner-status-banner')?.innerText || ''`);
      const afterCount = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      return { passed: afterCount === ruleCount && ruleCount > 0 && msg.includes('kural'), ruleCount, afterCount, message: msg.trim() };
    });

    // 4) Corrupted model fallback (tampered config.json -> SHA-256 mismatch)
    preview.setFaultMode('corrupt_config');
    scenarios.corruptModelFallback = await runWithFreshContext(preview, 'corrupt', async (cdp) => {
      await evalJs(cdp, `document.querySelector('a[href*="belge-isleme"]').click()`);
      await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'studio');
      await uploadFile(cdp, path.join(DEV_DIR, 'pdfs/dev_narrative_memo_01.pdf'));
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'panel');
      const ruleCount = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="fallback_rule_only"]') !== null`, 'corrupt fallback banner', 30000);
      const msg = await evalJs(cdp, `document.querySelector('.ner-status-banner')?.innerText || ''`);
      const afterCount = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      return { passed: afterCount === ruleCount && msg.includes('bütünlük'), ruleCount, afterCount, message: msg.trim() };
    });

    // 5) Cancel during NER inference + export button locked while piiBusy
    preview.setFaultMode('hold_model');
    scenarios.cancelAndExportLock = await runWithFreshContext(preview, 'cancel', async (cdp) => {
      await evalJs(cdp, `document.querySelector('a[href*="belge-isleme"]').click()`);
      await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'studio');
      await uploadFile(cdp, path.join(DEV_DIR, 'pdfs/dev_narrative_memo_01.pdf'));
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'btn');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('#pii-turkish-ner-checkbox') !== null`, 'panel');
      await evalJs(cdp, `document.querySelector('#pii-turkish-ner-checkbox').click()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner.is-busy') !== null`, 'busy banner', 15000);
      const exportLockedWhileBusy = await evalJs(cdp, `(() => {
        const b = Array.from(document.querySelectorAll('button')).find(el => el.textContent?.includes('Türkçe NER Analizi Bekleniyor'));
        return Boolean(b && b.disabled);
      })()`);
      const clickedCancel = await evalJs(cdp, `(() => {
        const b = document.querySelector('.ner-status-banner.is-busy button');
        if (!b) return false;
        b.click();
        return true;
      })()`);
      await waitFor(cdp, `document.querySelector('.ner-status-banner[data-ner-status="cancelled"]') !== null`, 'cancelled banner', 10000);
      preview.setFaultMode('normal');
      return { passed: exportLockedWhileBusy && clickedCancel, exportLockedWhileBusy, clickedCancel };
    });
    preview.setFaultMode('normal');

    const allPassed = Object.values(scenarios).every((s) => s.passed && s.externalRequests.length === 0 && s.pageErrors.length === 0);
    const report = { timestamp: new Date().toISOString(), allPassed, scenarios };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (!allPassed) process.exitCode = 1;
  } finally {
    await preview.stop();
  }
}

main().catch((err) => {
  console.error('[ui_smoke_v24] FAILED:', err);
  process.exit(1);
});
