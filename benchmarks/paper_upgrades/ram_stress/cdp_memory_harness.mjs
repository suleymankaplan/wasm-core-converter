import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { CHROME_BIN } from '../../common/chrome_cdp.mjs';

const BYTES_PER_MB = 1024 * 1024;
const KB_PER_MB = 1024;

export function round2(v) {
  if (!Number.isFinite(v)) return null;
  return Number(v.toFixed(2));
}

export function round1(v) {
  if (!Number.isFinite(v)) return null;
  return Number(v.toFixed(1));
}

/**
 * macOS `ps` üzerinden yalnızca bu Chrome örneğine ait süreç ağacının (browser,
 * renderer, gpu/utility) OS RSS bellek kullanımını (MB) ölçer.
 */
export function sampleChromeProcessTreeRss(browserPid) {
  try {
    const out = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    });
    const rows = [];
    for (const line of out.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const m = trimmed.match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      if (!m) continue;
      rows.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        rssKb: Number(m[3]),
        cmd: m[4],
      });
    }

    // BFS ile browserPid'den türeyen tüm alt süreçleri topla
    const treePids = new Set([browserPid]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const r of rows) {
        if (!treePids.has(r.pid) && treePids.has(r.ppid)) {
          treePids.add(r.pid);
          changed = true;
        }
      }
    }

    const members = rows.filter((r) => treePids.has(r.pid));
    let browserRssKb = 0;
    let rendererRssKb = 0;
    let nonExtRendererRssKb = 0;
    let maxRendererRssKb = 0;
    let rendererCount = 0;
    let nonExtRendererCount = 0;
    let otherRssKb = 0;

    for (const r of members) {
      if (r.pid === browserPid) {
        browserRssKb += r.rssKb;
      } else if (r.cmd.includes('--type=renderer')) {
        rendererRssKb += r.rssKb;
        rendererCount += 1;
        if (!r.cmd.includes('--extension-process')) {
          nonExtRendererRssKb += r.rssKb;
          nonExtRendererCount += 1;
          if (r.rssKb > maxRendererRssKb) maxRendererRssKb = r.rssKb;
        }
      } else {
        otherRssKb += r.rssKb;
      }
    }

    const totalKb = browserRssKb + rendererRssKb + otherRssKb;
    return {
      processCount: members.length,
      rendererCount,
      nonExtRendererCount,
      browserRssMb: round2(browserRssKb / KB_PER_MB),
      tabRendererRssMb: round2(maxRendererRssKb / KB_PER_MB),
      nonExtRendererRssMb: round2(nonExtRendererRssKb / KB_PER_MB),
      rendererRssMb: round2(rendererRssKb / KB_PER_MB),
      maxRendererRssMb: round2(maxRendererRssKb / KB_PER_MB),
      otherRssMb: round2(otherRssKb / KB_PER_MB),
      totalChromeRssMb: round2(totalKb / KB_PER_MB),
    };
  } catch {
    return {
      processCount: 0,
      rendererCount: 0,
      browserRssMb: null,
      rendererRssMb: null,
      maxRendererRssMb: null,
      otherRssMb: null,
      totalChromeRssMb: null,
    };
  }
}

export async function startPreviewServer(repoRoot, port = 4185) {
  const proc = spawn(
    'npx',
    ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let stderrBuf = '';
  proc.stderr?.on('data', (d) => {
    stderrBuf += String(d);
  });

  const baseUrl = `http://127.0.0.1:${port}/wasm-core-converter/`;
  const studioUrl = `http://127.0.0.1:${port}/wasm-core-converter/belge-isleme`;
  const deadline = Date.now() + 25000;

  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`vite preview erken sonlandı (exit=${proc.exitCode}): ${stderrBuf}`);
    }
    try {
      const res = await fetch(baseUrl);
      if (res.ok) {
        return {
          port,
          origin: `http://127.0.0.1:${port}`,
          baseUrl,
          studioUrl,
          proc,
          close: async () => {
            try {
              proc.kill('SIGTERM');
            } catch {
              // yoksay
            }
            await new Promise((r) => setTimeout(r, 300));
            try {
              if (proc.exitCode === null) proc.kill('SIGKILL');
            } catch {
              // yoksay
            }
          },
        };
      }
    } catch {
      // bekliyor
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  try {
    proc.kill('SIGKILL');
  } catch {
    // yoksay
  }
  throw new Error(`vite preview başlatılamadı (${baseUrl}): ${stderrBuf}`);
}

export async function launchInstrumentedChrome({ debugPort = 0 } = {}) {
  const chosenPort = debugPort || 9350 + Math.floor(Math.random() * 1400);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-ram-cdp-'));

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
      '--window-size=1440,960',
      '--disable-features=Translate,OptimizationGuideModelDownloading,MediaRouter',
      `--remote-debugging-port=${chosenPort}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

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
      // bekliyor
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  if (!pageTarget) {
    proc.kill('SIGKILL');
    fs.rmSync(profileDir, { recursive: true, force: true });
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
  let targetCrashed = false;
  let wsClosed = false;

  ws.addEventListener('close', () => {
    wsClosed = true;
    for (const [, entry] of pending) {
      entry.reject(new Error('CDP WebSocket beklenmedik şekilde kapandı'));
    }
    pending.clear();
  });

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method) {
      if (msg.method === 'Inspector.targetCrashed') {
        targetCrashed = true;
      }
      const handlers = listeners.get(msg.method) || [];
      for (const fn of handlers) fn(msg.params || {});
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (wsClosed) {
        reject(new Error(`CDP kapalı (${method})`));
        return;
      }
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const on = (eventName, fn) => {
    if (!listeners.has(eventName)) listeners.set(eventName, []);
    listeners.get(eventName).push(fn);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Performance.enable');
  await send('HeapProfiler.enable');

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

  const navigate = async (url, waitMs = 600) => {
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

  /**
   * CDP Performance.getMetrics + OS Chrome süreç ağacı RSS örneği alır.
   */
  const sampleMemory = async () => {
    const res = await send('Performance.getMetrics');
    const map = {};
    for (const m of res.metrics || []) {
      map[m.name] = m.value;
    }
    const rss = sampleChromeProcessTreeRss(proc.pid);
    return {
      ts: Date.now(),
      jsHeapUsedMb: round2((map.JSHeapUsedSize || 0) / BYTES_PER_MB),
      jsHeapTotalMb: round2((map.JSHeapTotalSize || 0) / BYTES_PER_MB),
      nodes: Math.round(map.Nodes || 0),
      documents: Math.round(map.Documents || 0),
      jsEventListeners: Math.round(map.JSEventListeners || 0),
      frames: Math.round(map.Frames || 0),
      ...rss,
    };
  };

  /**
   * COOP/COEP izole ortamda (crossOriginIsolated=true) WebAssembly + Web Worker
   * bellek dağılımını ölçmek için performance.measureUserAgentSpecificMemory() çağırır.
   * Not: Tarayıcı içinde GC tetiklediği için yalnızca ayrık kilometre taşlarında çağrılmalıdır.
   */
  const measureUaSpecificMemory = async () => {
    try {
      const res = await evaluate(`(async () => {
        const coi = Boolean(window.crossOriginIsolated);
        const perfMem = performance.memory ? {
          usedMb: Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)),
          totalMb: Number((performance.memory.totalJSHeapSize / 1048576).toFixed(2)),
          limitMb: Number((performance.memory.jsHeapSizeLimit / 1048576).toFixed(2)),
        } : null;
        if (typeof performance.measureUserAgentSpecificMemory !== 'function' || !coi) {
          return { supported: false, crossOriginIsolated: coi, perfMem, totalMb: null, breakdown: [] };
        }
        const ua = await performance.measureUserAgentSpecificMemory();
        const breakdown = (ua.breakdown || [])
          .filter((b) => (b.bytes || 0) > 0)
          .map((b) => ({
            mb: Number((b.bytes / 1048576).toFixed(2)),
            types: b.types || [],
            attribution: (b.attribution || []).map((a) => ({
              url: a.url || '',
              scope: a.scope || '',
            })),
          }));
        const workerMb = breakdown
          .filter((b) => b.attribution.some((a) => String(a.scope).includes('Worker') || String(a.url).includes('worker') || String(a.url).includes('tesseract') || String(a.url).includes('opencv')))
          .reduce((s, b) => s + b.mb, 0);
        return {
          supported: true,
          crossOriginIsolated: coi,
          perfMem,
          totalMb: Number(((ua.bytes || 0) / 1048576).toFixed(2)),
          workerAttributedMb: Number(workerMb.toFixed(2)),
          breakdownCount: breakdown.length,
          breakdown: breakdown.slice(0, 12),
        };
      })()`);
      return res;
    } catch (err) {
      return { supported: false, error: String(err?.message || err), totalMb: null };
    }
  };

  const collectGarbage = async () => {
    try {
      await send('HeapProfiler.collectGarbage');
    } catch {
      // yoksay
    }
  };

  const setFileInput = async (selector, filePath) => {
    const doc = await send('DOM.getDocument', { depth: -1 });
    const q = await send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector,
    });
    if (!q || !q.nodeId) {
      throw new Error(`Dosya girdisi bulunamadı: ${selector}`);
    }
    await send('DOM.setFileInputFiles', {
      nodeId: q.nodeId,
      files: [path.resolve(filePath)],
    });
  };

  const waitForCondition = async (
    jsPredicate,
    { timeoutMs = 120000, pollIntervalMs = 150, onSample = null } = {}
  ) => {
    const start = Date.now();
    let peak = null;
    const samples = [];

    const updatePeak = (s) => {
      if (!peak) {
        peak = {
          jsHeapUsedMb: s.jsHeapUsedMb,
          jsHeapTotalMb: s.jsHeapTotalMb,
          nodes: s.nodes,
          tabRendererRssMb: s.tabRendererRssMb,
          rendererRssMb: s.rendererRssMb,
          maxRendererRssMb: s.maxRendererRssMb,
          totalChromeRssMb: s.totalChromeRssMb,
        };
        return;
      }
      if (s.jsHeapUsedMb > peak.jsHeapUsedMb) peak.jsHeapUsedMb = s.jsHeapUsedMb;
      if (s.jsHeapTotalMb > peak.jsHeapTotalMb) peak.jsHeapTotalMb = s.jsHeapTotalMb;
      if (s.nodes > peak.nodes) peak.nodes = s.nodes;
      if ((s.tabRendererRssMb || 0) > (peak.tabRendererRssMb || 0)) {
        peak.tabRendererRssMb = s.tabRendererRssMb;
      }
      if ((s.rendererRssMb || 0) > (peak.rendererRssMb || 0)) peak.rendererRssMb = s.rendererRssMb;
      if ((s.maxRendererRssMb || 0) > (peak.maxRendererRssMb || 0)) {
        peak.maxRendererRssMb = s.maxRendererRssMb;
      }
      if ((s.totalChromeRssMb || 0) > (peak.totalChromeRssMb || 0)) {
        peak.totalChromeRssMb = s.totalChromeRssMb;
      }
    };

    while (Date.now() - start < timeoutMs) {
      if (targetCrashed || wsClosed) {
        throw new Error('Chrome renderer çöktü veya OOM nedeniyle kapandı.');
      }
      const s = await sampleMemory();
      updatePeak(s);
      if (onSample) {
        await onSample(s, samples);
      }
      const done = await evaluate(jsPredicate);
      if (done) {
        return {
          elapsedMs: Date.now() - start,
          peak,
          lastSample: s,
          samples,
          result: done,
        };
      }
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    throw new Error(`Bekleme zaman aşımı (${timeoutMs} ms): ${jsPredicate.slice(0, 120)}`);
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
    await new Promise((r) => setTimeout(r, 350));
    try {
      if (proc.exitCode === null) proc.kill('SIGKILL');
    } catch {
      // yoksay
    }
    fs.rmSync(profileDir, { recursive: true, force: true });
  };

  return {
    pid: proc.pid,
    port: chosenPort,
    profileDir,
    isCrashed: () => targetCrashed || wsClosed,
    send,
    on,
    evaluate,
    navigate,
    sampleMemory,
    measureUaSpecificMemory,
    collectGarbage,
    setFileInput,
    waitForCondition,
    close,
  };
}
