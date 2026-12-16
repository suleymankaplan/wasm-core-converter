import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

const PORT = Number(process.env.CROSS_DEVICE_PORT || 4190);
const BUILD_DIR = '/tmp/wasmdoc_cross_device_dist';
const RAW_RESULTS_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/cross_device/raw');
const BASE_PREFIX = '/wasm-core-converter';

const FIXTURES = {
  p01: {
    filePath: path.join(REPO_ROOT, 'benchmarks/external/real_camera/P01_normal.jpg'),
    contentType: 'image/jpeg',
  },
  doclaynet: {
    filePath: path.join(REPO_ROOT, 'benchmarks/external/real_datasets/doclaynet/doclaynet_01_financial_reports_off0.pdf'),
    contentType: 'application/pdf',
  },
  rghybrid: {
    filePath: path.join(REPO_ROOT, 'benchmarks/external/real_datasets/resmigazete/rg_18_20260122-9.pdf'),
    contentType: 'application/pdf',
  },
};

const MIME_TYPES = {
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
  '.txt': 'text/plain; charset=utf-8',
};

const COI_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-cache',
};

fs.mkdirSync(RAW_RESULTS_DIR, { recursive: true });

for (const [k, info] of Object.entries(FIXTURES)) {
  if (!fs.existsSync(info.filePath)) {
    throw new Error(`Eksik test dosyası (${k}): ${info.filePath}`);
  }
}

console.log('1/2: Çapraz cihaz benchmark üretim paketi derleniyor (src/ değişmez)...');
await viteBuild({
  configFile: false,
  root: __dirname,
  base: `${BASE_PREFIX}/`,
  publicDir: path.join(REPO_ROOT, 'public'),
  logLevel: 'warn',
  build: {
    outDir: BUILD_DIR,
    emptyOutDir: true,
    rollupOptions: {
      input: path.join(__dirname, 'bench.html'),
    },
  },
});
console.log(`Derleme tamamlandı -> ${BUILD_DIR}`);

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    ...COI_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function serveFile(res, filePath, explicitType = null, cacheControl = null) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { ...COI_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const contentType = explicitType || MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);
  const headers = {
    ...COI_HEADERS,
    'Content-Type': contentType,
    'Content-Length': stat.size,
  };
  if (cacheControl) {
    headers['Cache-Control'] = cacheControl;
  }
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(urlObj.pathname);

  if (pathname === '/' || pathname === '/bench' || pathname === `${BASE_PREFIX}` || pathname === `${BASE_PREFIX}/`) {
    res.writeHead(302, { ...COI_HEADERS, Location: `${BASE_PREFIX}/bench.html` });
    res.end();
    return;
  }

  if (pathname === '/api/collected' && req.method === 'GET') {
    const files = fs
      .readdirSync(RAW_RESULTS_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((fname) => {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(RAW_RESULTS_DIR, fname), 'utf8'));
          return {
            file: fname,
            tag: parsed.deviceTag || fname.replace(/\.json$/, ''),
            hardwareDesc: parsed.hardwareDesc || '',
            nRuns: parsed.nRuns || null,
            recordedAt: parsed.recordedAt || null,
          };
        } catch {
          return { file: fname, tag: fname.replace(/\.json$/, ''), nRuns: null };
        }
      });
    sendJson(res, 200, { ok: true, count: files.length, files });
    return;
  }

  if (pathname === '/api/bench-result' && req.method === 'POST') {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(raw);
        const safeTag = String(payload.deviceTag || 'device')
          .trim()
          .replace(/[^a-zA-Z0-9._-]/g, '-')
          .slice(0, 64);
        if (!safeTag) throw new Error('Geçersiz deviceTag');
        const outFile = `${safeTag}.json`;
        const fullPath = path.join(RAW_RESULTS_DIR, outFile);
        fs.writeFileSync(fullPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
        const w1 = payload.summary?.w1_iphone13_12mp_full?.totalMs?.median;
        const w2 = payload.summary?.w2_doclaynet_digital_pdf?.totalMs?.median;
        const w3 = payload.summary?.w3_resmigazete_hybrid_pdf?.totalMs?.median;
        console.log(
          `[KAYDEDİLDİ] ${outFile} | COI=${payload.environment?.crossOriginIsolated} | SIMD=${payload.environment?.wasmSimdSupported} | W1=${w1}ms W2=${w2}ms W3=${w3}ms`
        );
        sendJson(res, 200, { ok: true, savedFile: outFile });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
    });
    return;
  }

  if (pathname.startsWith('/bench-fixtures/')) {
    const key = pathname.slice('/bench-fixtures/'.length);
    const fix = FIXTURES[key];
    if (!fix) {
      res.writeHead(404, { ...COI_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Unknown fixture');
      return;
    }
    serveFile(res, fix.filePath, fix.contentType);
    return;
  }

  if (pathname.startsWith(`${BASE_PREFIX}/`)) {
    const rel = pathname.slice(`${BASE_PREFIX}/`.length);
    const resolved = path.resolve(BUILD_DIR, rel);
    if (!resolved.startsWith(BUILD_DIR)) {
      res.writeHead(403, COI_HEADERS);
      res.end('Forbidden');
      return;
    }
    const isImmutableEngineAsset =
      rel.startsWith('pdfjs/') ||
      rel.startsWith('opencv/') ||
      rel.startsWith('tesseract/') ||
      rel.startsWith('assets/');
    serveFile(
      res,
      resolved,
      null,
      isImmutableEngineAsset ? 'public, max-age=86400, immutable' : 'no-cache'
    );
    return;
  }

  res.writeHead(404, { ...COI_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`2/2: Sunucu dinlemede -> http://localhost:${PORT}${BASE_PREFIX}/bench.html`);
  console.log(`Sonuç dizini -> ${RAW_RESULTS_DIR}`);
});
