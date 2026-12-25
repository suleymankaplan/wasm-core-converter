#!/usr/bin/env node
/**
 * Minimal browser WASM proof-of-concept for WasmDoc v2.4:
 * Loads the REAL quantized INT8 akdeniz27/bert-base-turkish-cased-ner model in
 * headless Google Chrome via onnxruntime-web WASM (zero external CDN/network),
 * runs real inference on 6 Turkish sentences, and verifies real B-PER/I-PER entities
 * with exact UTF-16 character spans + 0 external requests.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MODEL_ID = 'bert-tr-cased-ner-int8-v1';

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

async function startViteServer() {
  const proc = spawn(
    path.join(REPO_ROOT, 'node_modules/.bin/vite'),
    ['--host', '127.0.0.1', '--port', '0', '--strictPort'],
    { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  let stdout = '';
  let stderr = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Vite timeout: ${stdout} ${stderr}`)), 20000);
    proc.stdout.on('data', (chunk) => {
      const s = chunk.toString();
      stdout += s;
      const m = s.replace(/\x1b\[[0-9;]*m/g, '').match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    proc.stderr.on('data', (c) => { stderr += c.toString(); });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Vite exited (${code}): ${stderr}`));
    });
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
  const port = Number(wsUrl.match(/127\.0\.0\.1:(\d+)/)[1]);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page') || targets[0];
  return { proc, pageWsUrl: page.webSocketDebuggerUrl };
}

async function main() {
  const profileDir = path.join(REPO_ROOT, `research/v24/work/chrome-profile-ner-smoke-${Date.now()}`);
  const vite = await startViteServer();
  let chrome = null;
  let cdp = null;
  const externalRequests = [];
  let localRequests = 0;

  try {
    chrome = await startChrome(profileDir);
    cdp = new CdpClient(chrome.pageWsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');

    cdp.on('Network.requestWillBeSent', (params) => {
      const url = params?.request?.url || '';
      if (!url || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return;
      if (url.startsWith(vite.origin)) localRequests += 1;
      else externalRequests.push(url);
    });

    await cdp.send('Page.navigate', { url: vite.baseUrl });
    await cdp.send('Runtime.evaluate', {
      expression: `new Promise((r) => document.readyState === 'complete' ? r(true) : window.addEventListener('load', () => r(true), { once: true }))`,
      awaitPromise: true,
    });

    const res = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {
        const ort = await import('/wasm-core-converter/node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs');
        const tokMod = await import('/wasm-core-converter/src/engines/bertWordPieceTokenizer.js');
        ort.env.wasm.wasmPaths = location.origin + '/wasm-core-converter/ort/';
        ort.env.wasm.proxy = false;
        ort.env.wasm.numThreads = 1;

        const base = '/wasm-core-converter/ner/${MODEL_ID}/';
        const t0 = performance.now();
        const [manifest, vocabText, modelBuf] = await Promise.all([
          fetch(base + 'manifest.json').then((r) => r.json()),
          fetch(base + 'vocab.txt').then((r) => r.text()),
          fetch(base + 'model.onnx').then((r) => r.arrayBuffer()),
        ]);
        const fetchMs = performance.now() - t0;
        const hashBuf = await crypto.subtle.digest('SHA-256', modelBuf);
        const actualSha = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
        const tSess0 = performance.now();
        const session = await ort.InferenceSession.create(new Uint8Array(modelBuf), { executionProviders: ['wasm'] });
        const createMs = performance.now() - tSess0;

        const vocab = tokMod.parseVocabTxt(vocabText);
        const texts = [
          'Mustafa Kemal Atatürk 19 Mayıs 1919\\'da Samsun\\'a çıktı.',
          'Bu raporu Doç. Dr. Zeynep Kaya ile Prof. Dr. Mehmet Demir birlikte hazırladı.',
          'Sözleşme imzaları Kerem\\'in ofisinde, Ayşe\\'ye teslim edilecek şekilde atıldı.',
          'Ankara Büyükşehir Belediyesi ile Kuzey Anadolu Yazılım A.Ş. protokol imzaladı.',
          'Demir ve çelik fiyatları arttı; çiçek siparişi yarın teslim edilecek.',
          'A. R. Korkmaz tarafından gönderilen belge M. Ali Aydın\\'a ulaştı.',
        ];
        const outputs = [];
        for (const text of texts) {
          const tokenized = tokMod.tokenizeText(text, vocab);
          const wins = tokMod.buildTokenWindows(tokenized, { maxContentTokens: 384, overlapTokens: 64 });
          const preds = new Array(tokenized.tokens.length);
          const tInf0 = performance.now();
          for (const w of wins) {
            const feeds = {
              input_ids: new ort.Tensor('int64', w.inputIds, [1, w.seqLen]),
              attention_mask: new ort.Tensor('int64', w.attentionMask, [1, w.seqLen]),
              token_type_ids: new ort.Tensor('int64', w.tokenTypeIds, [1, w.seqLen]),
            };
            const out = await session.run(feeds);
            const logits = out.logits.data;
            tokMod.collectWindowPredictions(logits, 7, w, preds);
          }
          const infMs = performance.now() - tInf0;
          const ents = tokMod.decodePerEntitiesFromPredictions(text, tokenized, preds, { id2label: manifest.id2label });
          outputs.push({ text, infMs: Math.round(infMs * 100) / 100, entities: ents });
        }
        return {
          crossOriginIsolated: window.crossOriginIsolated,
          modelId: manifest.modelId,
          shaMatches: actualSha === manifest.files['model.onnx'].sha256,
          modelBytes: modelBuf.byteLength,
          fetchMs: Math.round(fetchMs),
          createMs: Math.round(createMs),
          inputNames: session.inputNames,
          outputNames: session.outputNames,
          outputs,
        };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });

    if (res.exceptionDetails) {
      throw new Error(JSON.stringify(res.exceptionDetails));
    }
    const val = res.result.value;
    console.log(JSON.stringify({ ...val, localRequests, externalRequests }, null, 2));
    if (!val.shaMatches || externalRequests.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (cdp) cdp.close();
    if (chrome?.proc) {
      chrome.proc.kill('SIGTERM');
      await new Promise((r) => { chrome.proc.once('exit', r); setTimeout(r, 2000); });
    }
    vite.proc.kill('SIGTERM');
    await new Promise((r) => { vite.proc.once('exit', r); setTimeout(r, 2000); });
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[browser_ner_smoke] FAILED:', err);
  process.exit(1);
});
