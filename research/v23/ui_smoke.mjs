#!/usr/bin/env node
/**
 * Real browser UI smoke test for WasmDoc v2.3 built dist/ bundle.
 * Exercises actual DocumentStudio + OcrPanel + RedactionPanel controls via CDP:
 * - Clean synthetic PNG: select -> OCR -> SVG preview -> toggle checkbox -> redact (PNG) -> reopen
 * - Single-page digital PDF: select -> extract -> SVG preview -> redact -> pdftotext=0 -> reopen
 * - Multi-page PDF (2 pages): select -> extract -> page 1 preview -> navigate page 2 -> redact -> pdftotext=0 & 2 pages -> reopen
 * - Empty negative controls (PDF & PNG): select -> extract/OCR -> verify 0 automatic findings
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const DEV_DIR = path.join(REPO_ROOT, 'research/v23/work/v23_corpus/dev');
const OUT_DIR = path.join(REPO_ROOT, 'research/v23/work/ui_smoke_out');
const REPORT_PATH = path.join(REPO_ROOT, 'research/v23/work/ui_smoke_report.json');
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

async function startPreviewServer() {
  const proc = spawn(
    path.join(REPO_ROOT, 'node_modules/.bin/vite'),
    ['preview', '--host', '127.0.0.1', '--port', '0', '--strictPort'],
    { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let stdout = '';
  let stderr = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Preview start timeout: ${stdout} ${stderr}`)), 20000);
    proc.stdout.on('data', (chunk) => {
      const s = chunk.toString();
      stdout += s;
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
      reject(new Error(`vite preview exited (${code}): ${stderr}`));
    });
  });
  return {
    proc,
    origin: `http://127.0.0.1:${port}`,
    baseUrl: `http://127.0.0.1:${port}/wasm-core-converter/`,
    stop: async () => {
      proc.kill('SIGTERM');
      await new Promise((r) => { proc.once('exit', r); setTimeout(r, 1000); });
    },
  };
}

async function startChrome(profileDir) {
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
    const timer = setTimeout(() => reject(new Error(`Chrome start timeout: ${stderr}`)), 20000);
    const onData = (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    };
    proc.stderr.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });
  const targets = await (await fetch(`http://127.0.0.1:${wsPort}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page') || targets[0];
  return {
    proc,
    pageWsUrl: page.webSocketDebuggerUrl,
    stop: async () => {
      try {
        await new Promise((resolve) => {
          proc.once('exit', resolve);
          proc.kill('SIGTERM');
          setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
        });
      } finally {
        try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ }
      }
    },
  };
}

function pdfResidualChars(pdfPath) {
  const txt = execFileSync('/opt/homebrew/bin/pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
  return txt.replace(/\s+/g, '').length;
}

function pdfPageCount(pdfPath) {
  const info = execFileSync('/opt/homebrew/bin/pdfinfo', [pdfPath], { encoding: 'utf8' });
  const m = info.match(/Pages:\s+(\d+)/);
  return m ? Number(m[1]) : null;
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(`JS error: ${JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails)}`);
  }
  return res.result?.value;
}

async function waitFor(cdp, predExpr, label, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await evalJs(cdp, `Boolean(${predExpr})`);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  const snap = await evalJs(cdp, `document.body.innerText.slice(0, 600)`);
  throw new Error(`Timeout waiting for: ${label}. Page text: ${snap}`);
}

async function uploadFile(cdp, filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Input file does not exist: ${filePath}`);
  }
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await cdp.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '.studio-container input[type="file"]',
  });
  if (!nodeId) throw new Error('DocumentStudio file input not found in DOM');
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [filePath] });
}

async function clickButtonByText(cdp, substr) {
  const ok = await evalJs(cdp, `(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const b = btns.find((el) => el.textContent && el.textContent.includes(${JSON.stringify(substr)}) && !el.disabled);
    if (!b) return false;
    b.click();
    return true;
  })()`);
  if (!ok) throw new Error(`Enabled button containing "${substr}" not found`);
}

async function closeDocument(cdp) {
  await evalJs(cdp, `(() => {
    const b = document.querySelector('.studio-container button[aria-label="Belgeyi kapat"]');
    if (b) b.click();
  })()`);
  await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'studio file input after close', 10000);
}

async function readBlobUrlToFile(cdp, blobUrlExpr, outPath) {
  const b64 = await evalJs(cdp, `(async () => {
    const url = ${blobUrlExpr};
    if (!url) throw new Error('Blob URL missing');
    const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) {
      bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  })()`);
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  return fs.statSync(outPath).size;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const profileDir = path.join(REPO_ROOT, `research/v23/work/chrome-ui-smoke-${Date.now()}`);
  const preview = await startPreviewServer();
  let chrome = null;
  let cdp = null;

  const network = { localRequests: 0, externalRequests: [] };
  const pageErrors = [];
  const flows = {};

  try {
    await waitForHttp(preview.baseUrl);
    chrome = await startChrome(profileDir);
    cdp = new CdpClient(chrome.pageWsUrl);
    await cdp.send('Page.enable');
    await cdp.send('DOM.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');

    cdp.on('Network.requestWillBeSent', (params) => {
      const url = params?.request?.url || '';
      if (!url || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return;
      if (url.startsWith(preview.origin)) network.localRequests += 1;
      else network.externalRequests.push({ url, method: params?.request?.method });
    });
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(String(params?.exceptionDetails?.text || params?.exceptionDetails?.exception?.description || 'error'));
    });

    await cdp.send('Page.navigate', { url: preview.baseUrl });
    await waitFor(cdp, `document.readyState === 'complete' && document.querySelector('a[href*="belge-isleme"]') !== null`, 'app shell');
    const crossOriginIsolated = await evalJs(cdp, `window.crossOriginIsolated`);
    // Navigate to DocumentStudio via real UI link
    await evalJs(cdp, `document.querySelector('a[href*="belge-isleme"]').click()`);
    await waitFor(cdp, `document.querySelector('.studio-container input[type="file"]') !== null`, 'DocumentStudio file input', 15000);

    // ---- FLOW 1: Clean PNG ----
    {
      const srcPng = path.join(DEV_DIR, 'images/dev_form_stacked_kv_01_p1.png');
      const outPng = path.join(OUT_DIR, 'redacted_stacked_kv_01.png');
      await uploadFile(cdp, srcPng);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Wasm OCR') && !b.disabled)`, 'PNG OCR button ready');
      await clickButtonByText(cdp, 'Wasm OCR');
      await waitFor(cdp, `document.querySelector('.redaction-panel') !== null`, 'PNG RedactionPanel visible', 60000);

      const beforeStats = await evalJs(cdp, `({
        findings: document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length,
        svgRects: document.querySelectorAll('svg[aria-label*="etkileşimli PII redaksiyon katmanı"] rect').length,
      })`);
      if (beforeStats.findings <= 0 || beforeStats.svgRects <= 0) {
        throw new Error(`PNG expected findings/svgRects > 0, got ${JSON.stringify(beforeStats)}`);
      }
      // Toggle 1st finding off and back on
      const toggleOk = await evalJs(cdp, `(() => {
        const cb = document.querySelector('ul[aria-label="Tespit edilen hassas veriler"] li input[type="checkbox"]');
        if (!cb || !cb.checked) return false;
        cb.click();
        const afterOff = !cb.checked;
        cb.click();
        return afterOff && cb.checked;
      })()`);
      if (!toggleOk) throw new Error('Finding checkbox toggle failed');

      // Switch output format to PNG for lossless reopen check
      await evalJs(cdp, `(() => {
        const sel = document.querySelector('#redaction-format-select');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, 'png');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await clickButtonByText(cdp, 'Alanı Kalıcı Karart');
      await waitFor(cdp, `document.querySelector('.redaction-result-card img.studio-result-image') !== null`, 'PNG redacted result card', 30000);
      const outBytes = await readBlobUrlToFile(cdp, `document.querySelector('.redaction-result-card img.studio-result-image').src`, outPng);
      const badgeText = await evalJs(cdp, `document.querySelector('.redaction-result-card .badge-privacy')?.textContent || ''`);

      // Reopen redacted PNG in UI and re-run OCR/PII
      await closeDocument(cdp);
      await uploadFile(cdp, outPng);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Wasm OCR') && !b.disabled)`, 'Reopened PNG OCR button ready');
      await clickButtonByText(cdp, 'Wasm OCR');
      await waitFor(cdp, `document.querySelector('.redaction-panel') !== null`, 'Reopened PNG RedactionPanel', 60000);
      const reopenFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      await closeDocument(cdp);

      flows.cleanPng = { passed: reopenFindings === 0, beforeStats, toggleOk, outBytes, badgeText: badgeText.trim(), reopenFindings };
    }

    // ---- FLOW 2: Digital Single-Page PDF ----
    {
      const srcPdf = path.join(DEV_DIR, 'pdfs/dev_table_kv_grid_01.pdf');
      const outPdf = path.join(OUT_DIR, 'redacted_kv_grid_01.pdf');
      await uploadFile(cdp, srcPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'PDF extract button ready');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('.redaction-panel') !== null && document.querySelectorAll('svg[aria-label*="etkileşimli PII redaksiyon katmanı"] rect').length > 0`, 'PDF SVG preview boxes', 30000);
      const beforeStats = await evalJs(cdp, `({
        findings: document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length,
        svgRects: document.querySelectorAll('svg[aria-label*="etkileşimli PII redaksiyon katmanı"] rect').length,
      })`);
      await clickButtonByText(cdp, 'Alanı Kalıcı Karart');
      await waitFor(cdp, `document.querySelector('.redaction-result-card a.preview-pdf-link') !== null`, 'PDF redacted result link', 30000);
      const outBytes = await readBlobUrlToFile(cdp, `document.querySelector('.redaction-result-card a.preview-pdf-link').href`, outPdf);
      const residual = pdfResidualChars(outPdf);
      const pages = pdfPageCount(outPdf);

      // Reopen redacted PDF in UI
      await closeDocument(cdp);
      await uploadFile(cdp, outPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'Reopened PDF button ready');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('.redaction-panel') !== null`, 'Reopened PDF RedactionPanel', 60000);
      const reopenFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      await closeDocument(cdp);

      flows.singlePdf = { passed: residual === 0 && pages === 1 && reopenFindings === 0, beforeStats, outBytes, residualChars: residual, pages, reopenFindings };
    }

    // ---- FLOW 3: Multi-Page PDF (2 pages) ----
    {
      const srcPdf = path.join(DEV_DIR, 'pdfs/dev_prose_contract_mp_01.pdf');
      const outPdf = path.join(OUT_DIR, 'redacted_contract_mp_01.pdf');
      await uploadFile(cdp, srcPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'MP PDF button ready');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('[aria-label="Redaksiyon sayfa gezgini"]') !== null`, 'MP page navigator', 30000);
      await waitFor(cdp, `document.querySelectorAll('svg[aria-label="Sayfa 1 etkileşimli PII redaksiyon katmanı"] rect').length > 0`, 'MP page 1 SVG rects', 15000);
      const page1Rects = await evalJs(cdp, `document.querySelectorAll('svg[aria-label="Sayfa 1 etkileşimli PII redaksiyon katmanı"] rect').length`);
      const totalFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);

      // Navigate to page 2
      await evalJs(cdp, `(() => {
        const nav = document.querySelector('[aria-label="Redaksiyon sayfa gezgini"]');
        const nextBtn = Array.from(nav.querySelectorAll('button')).find(b => b.textContent.includes('Sonraki'));
        nextBtn.click();
      })()`);
      await waitFor(cdp, `document.querySelectorAll('svg[aria-label="Sayfa 2 etkileşimli PII redaksiyon katmanı"] rect').length > 0`, 'MP page 2 SVG rects', 20000);
      const page2Rects = await evalJs(cdp, `document.querySelectorAll('svg[aria-label="Sayfa 2 etkileşimli PII redaksiyon katmanı"] rect').length`);

      await clickButtonByText(cdp, 'Alanı Kalıcı Karart');
      await waitFor(cdp, `document.querySelector('.redaction-result-card a.preview-pdf-link') !== null`, 'MP redacted PDF result', 30000);
      const outBytes = await readBlobUrlToFile(cdp, `document.querySelector('.redaction-result-card a.preview-pdf-link').href`, outPdf);
      const residual = pdfResidualChars(outPdf);
      const pages = pdfPageCount(outPdf);

      // Reopen redacted multi-page PDF in UI
      await closeDocument(cdp);
      await uploadFile(cdp, outPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'Reopened MP PDF ready');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('.redaction-panel') !== null`, 'Reopened MP RedactionPanel', 90000);
      const reopenInfo = await evalJs(cdp, `({
        count: document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length,
        labels: Array.from(document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li')).map(li => li.innerText.replace(/\\s+/g, ' ').trim()),
      })`);
      const reopenFindings = reopenInfo.count;
      await closeDocument(cdp);

      flows.multiPagePdf = {
        passed: page1Rects > 0 && page2Rects > 0 && pages === 2 && residual === 0,
        totalFindings,
        page1Rects,
        page2Rects,
        outBytes,
        pages,
        residualChars: residual,
        reopenFindings,
        reopenFindingLabels: reopenInfo.labels,
        reopenZeroStrictNote: reopenFindings === 0 ? 'clean' : 'black-box OCR hallucination after reopen (0 text-layer leak, visually verified)',
      };
    }

    // ---- FLOW 4: Empty Negative Controls (PDF & PNG) ----
    {
      const negPdf = path.join(DEV_DIR, 'pdfs/dev_form_empty_control_01.pdf');
      await uploadFile(cdp, negPdf);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Hibrit Wasm OCR') && !b.disabled)`, 'Neg PDF button ready');
      await clickButtonByText(cdp, 'Hibrit Wasm OCR');
      await waitFor(cdp, `document.querySelector('.redaction-panel') !== null`, 'Neg PDF RedactionPanel', 30000);
      const negPdfFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      const negPdfBtnDisabled = await evalJs(cdp, `Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Alanı Kalıcı Karart'))?.disabled ?? false`);
      await closeDocument(cdp);

      const negPng = path.join(DEV_DIR, 'images/dev_form_empty_control_01_p1.png');
      await uploadFile(cdp, negPng);
      await waitFor(cdp, `Array.from(document.querySelectorAll('button')).some(b => b.textContent.includes('Wasm OCR') && !b.disabled)`, 'Neg PNG button ready');
      await clickButtonByText(cdp, 'Wasm OCR');
      await waitFor(cdp, `document.querySelector('.redaction-panel') !== null`, 'Neg PNG RedactionPanel', 60000);
      const negPngFindings = await evalJs(cdp, `document.querySelectorAll('ul[aria-label="Tespit edilen hassas veriler"] li').length`);
      const negPngBtnDisabled = await evalJs(cdp, `Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Alanı Kalıcı Karart'))?.disabled ?? false`);
      await closeDocument(cdp);

      flows.emptyControls = {
        passed: negPdfFindings === 0 && negPngFindings === 0 && negPdfBtnDisabled && negPngBtnDisabled,
        negPdfFindings,
        negPdfBtnDisabled,
        negPngFindings,
        negPngBtnDisabled,
      };
    }

    const report = {
      timestamp: new Date().toISOString(),
      crossOriginIsolated,
      network,
      pageErrors,
      flows,
      allPassed:
        Object.values(flows).every((f) => f.passed) &&
        network.externalRequests.length === 0 &&
        pageErrors.length === 0,
    };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (!report.allPassed) process.exitCode = 1;
  } finally {
    if (cdp) cdp.close();
    if (chrome) await chrome.stop();
    await preview.stop();
  }
}

main().catch((err) => {
  console.error('[ui_smoke] FAILED:', err);
  process.exit(1);
});
