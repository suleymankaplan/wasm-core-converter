import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

export const CHROME_BIN =
  process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function htmlToPdfWithChrome(htmlContent, outPdfPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-pdf-'));
  const htmlPath = path.join(tmpDir, 'doc.html');
  try {
    fs.writeFileSync(htmlPath, htmlContent, 'utf8');
    fs.mkdirSync(path.dirname(outPdfPath), { recursive: true });
    execFileSync(
      CHROME_BIN,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-pdf-header-footer',
        `--print-to-pdf=${outPdfPath}`,
        `file://${htmlPath}`,
      ],
      { stdio: 'pipe', timeout: 60000 }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function launchChromeCdp({ port = 0, userDataDir = null } = {}) {
  const chosenPort = port || 9222 + Math.floor(Math.random() * 1500);
  const profileDir = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-cdp-'));
  const ownProfile = !userDataDir;

  const proc = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-sync',
      '--metrics-recording-only',
      '--no-first-run',
      '--disable-features=Translate,OptimizationGuideModelDownloading,MediaRouter',
      `--remote-debugging-port=${chosenPort}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  // DevTools HTTP uç noktası hazır olana kadar bekle
  const endpointUrl = `http://127.0.0.1:${chosenPort}/json/list`;
  let pageTarget = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(endpointUrl);
      if (res.ok) {
        const list = await res.json();
        pageTarget = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (pageTarget) break;
      }
    } catch {
      // henüz dinlemiyor
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  if (!pageTarget) {
    proc.kill('SIGKILL');
    if (ownProfile) fs.rmSync(profileDir, { recursive: true, force: true });
    throw new Error(`Chrome CDP başlatılamadı (port ${chosenPort}).`);
  }

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method) {
      const handlers = listeners.get(msg.method) || [];
      for (const fn of handlers) fn(msg.params || {});
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const on = (eventName, fn) => {
    if (!listeners.has(eventName)) listeners.set(eventName, []);
    listeners.get(eventName).push(fn);
  };

  const offAll = () => {
    listeners.clear();
  };

  const evaluate = async (expression, { awaitPromise = true } = {}) => {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const desc =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Bilinmeyen tarayıcı hatası';
      throw new Error(desc);
    }
    return res.result?.value;
  };

  const navigate = async (url, waitMs = 300) => {
    await send('Page.enable');
    let loadResolve;
    const loaded = new Promise((r) => {
      loadResolve = r;
    });
    const handler = () => loadResolve();
    on('Page.loadEventFired', handler);
    await send('Page.navigate', { url });
    await Promise.race([loaded, new Promise((r) => setTimeout(r, 25000))]);
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  };

  const close = async () => {
    try {
      ws.close();
    } catch {
      // yoksay
    }
    try {
      proc.kill('SIGTERM');
    } catch {
      // yoksay
    }
    await new Promise((r) => setTimeout(r, 300));
    try {
      if (!proc.killed) proc.kill('SIGKILL');
    } catch {
      // yoksay
    }
    if (ownProfile) {
      fs.rmSync(profileDir, { recursive: true, force: true });
    }
  };

  return { send, on, offAll, evaluate, navigate, close, port: chosenPort };
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

export async function startStaticServer(rootDir, { coopCoep = true, extraRoutes = {} } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      if (extraRoutes[urlObj.pathname]) {
        await extraRoutes[urlObj.pathname](req, res, urlObj);
        return;
      }

      let relPath = decodeURIComponent(urlObj.pathname);
      if (relPath === '/' || !relPath) relPath = '/index.html';
      let fullPath = path.resolve(rootDir, `.${relPath}`);
      if (!fullPath.startsWith(path.resolve(rootDir))) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        // SPA fallback
        fullPath = path.join(rootDir, 'index.html');
      }
      if (!fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const ext = path.extname(fullPath).toLowerCase();
      const headers = {
        'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      };
      if (coopCoep) {
        headers['Cross-Origin-Opener-Policy'] = 'same-origin';
        headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
        headers['Cross-Origin-Resource-Policy'] = 'same-origin';
      }
      res.writeHead(200, headers);
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(err?.message || err));
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Büyük ikili dosyaları (12 MP JPEG / PNG / PDF) CDP WebSocket sınırına takılmadan
 * doğrudan 127.0.0.1 üzerinden tarayıcıya verip geri almak için yerel köprü sunucusu.
 */
export async function startLocalFileBridge(fileMap = {}) {
  const savedOutputs = new Map();
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && urlObj.pathname.startsWith('/get/')) {
      const key = decodeURIComponent(urlObj.pathname.slice(5));
      const fpath = fileMap[key];
      if (!fpath || !fs.existsSync(fpath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fpath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
      fs.createReadStream(fpath).pipe(res);
      return;
    }

    if (req.method === 'POST' && urlObj.pathname.startsWith('/put/')) {
      const key = decodeURIComponent(urlObj.pathname.slice(5));
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      const buf = Buffer.concat(chunks);
      savedOutputs.set(key, buf);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: buf.byteLength }));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    registerFile(key, filePath) {
      fileMap[key] = filePath;
    },
    getSavedOutput(key) {
      return savedOutputs.get(key) || null;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
