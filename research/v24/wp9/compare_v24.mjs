import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  loadLocalOpenCv,
  writeCsv,
} from '../../step1/common.mjs';
import {
  buildRedactionBinaryMask, computeEntityVisualCoverage, computeDocumentPixelOverRedaction,
  calcPrf,
  checkExternalOcrEntityLeak,
  deduplicatePredictions,
  evaluateEntityLevelPii,
} from '../redaction_audit/audit_metrics.mjs';

const execFileAsync = promisify(execFile);
const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { computeOcrProcessingDimensions, normalizeTesseractBlocks } = await importRepoModule('src/engines/ocrEngine.js');
const { detectPiiInOcrResult } = await importRepoModule('src/engines/piiDetector.js');
const {
  applyRedactionsToRgbaBuffer,
  collectPageRedactionBoxes,
  scaleBoxesToDimensions,
} = await importRepoModule('src/engines/redactionEngine.js');
const { evaluatePiiDetection } = await importRepoModule('src/utils/piiMetrics.js');
const { DEFAULT_MAX_SCAN_EDGE, DEFAULT_SAFETY_SHRINK, orderQuadCorners } = await importRepoModule(
  'src/utils/scanGeometry.js'
);

import {spawn} from 'node:child_process';
const CHROME_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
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

  fs.mkdirSync(profileDir, { recursive: true });
  const proc = spawn(
    CHROME_BIN,
    [
      '--headless=new','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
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


let chrome,cdp,vite;
async function startBrowser(tmp){
  vite=await startViteServer(REPO_ROOT);
  await waitForHttp(vite.baseUrl);
  chrome=await startChrome(path.join(tmp,'browser'));
  cdp=new CdpClient(chrome.pageWsUrl);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Page.navigate',{url:vite.baseUrl});
  await new Promise(r=>setTimeout(r,1800));
  await browserEval("import('/wasm-core-converter/src/engines/piiDetector.js').then(m=>{window.P=m;return 1})");
}
async function browserEval(expression){
 const r=await cdp.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
 if(r.exceptionDetails) throw Error('Browser evaluation failed: '+r.exceptionDetails.text);
 return r.result.value;
}
async function stop(){
 cdp?.close(); chrome?.proc.kill(); vite?.proc.kill();
 await new Promise(r=>setTimeout(r,600));
}
const FREEZE=JSON.parse(fs.readFileSync(path.join(REPO_ROOT,'../evidence/FREEZE.json')));
const FROZEN_SRC_TREE_SHA='d3218391239b6c8fb28ef86d0a1b28ae88a6af77';
const shard=Number(process.env.SHARD||0), shards=Number(process.env.SHARDS||1);
const DEFAULT_DATA_DIR = path.join(EXTERNAL_DIR, 'external_institutional_v2_2');
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/external_validation');
const BOOTSTRAP_B = 5000;
const SEED = 20261217;

const SENSITIVE_EXIF_KEY_REGEX =
  /(author|creator|producer|title|subject|keywords|gps|make|model|serial|lens|software|thumbnail|mpimage|makernote|xmp|creatortool|documentid|instanceid|history|comment|iptc|photoshop|createdate|modifydate|datetimeoriginal|offsettime)/i;

function parseArgs(argv) {
  const args = {
    dataDir: DEFAULT_DATA_DIR,
    outDir: DEFAULT_OUT_DIR,
    allowDirty: false,
    selfTest: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--data-dir' && argv[i + 1]) args.dataDir = path.resolve(argv[++i]);
    else if (a === '--out-dir' && argv[i + 1]) args.outDir = path.resolve(argv[++i]);
    else if (a === '--allow-dirty') args.allowDirty = true;
    else if (a === '--self-test') args.selfTest = true;
  }
  return args;
}

function verifyFrozenSrcTree(allowDirty) {
  const treeSha = execFileSync('git', ['rev-parse', 'HEAD:src'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const dirtySrc = execFileSync('git', ['status', '--porcelain', '--', 'src/'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
  const frozenOk = treeSha === FROZEN_SRC_TREE_SHA && !dirtySrc;
  if (!frozenOk && !allowDirty) {
    throw new Error(
      `WP9 dondurulmuş motor ihlali! Beklenen src ağaç özeti=${FROZEN_SRC_TREE_SHA}, mevcut=${treeSha}, dirty='${dirtySrc}'. ` +
        `Dondurulmuş v2.2 (c203c24) üzerinde çalıştırın veya deneme için --allow-dirty ekleyin.`
    );
  }
  return { treeSha, dirtySrc: Boolean(dirtySrc), frozenVerified: frozenOk };
}

function decodeImageRgbaFile(imgPath, tmpDir, maxEdge = DEFAULT_MAX_SCAN_EDGE) {
  const tmpRaw = path.join(tmpDir, `dec_${process.pid}_${Math.random().toString(36).slice(2)}.rgba`);
  try {
    const py = `
import sys
from PIL import Image, ImageOps
im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGBA")
w, h = im.size
max_edge = int(sys.argv[3])
if max(w, h) > max_edge:
    scale = max_edge / float(max(w, h))
    im = im.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))), Image.LANCZOS)
    w, h = im.size
with open(sys.argv[2], "wb") as f:
    f.write(im.tobytes())
print(f"{w},{h}")
`;
    const dims = execFileSync('python3', ['-c', py, imgPath, tmpRaw, String(maxEdge)], { encoding: 'utf8' }).trim();
    const [w, h] = dims.split(',').map(Number);
    const buf = fs.readFileSync(tmpRaw);
    return { width: w, height: h, rgba: new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength) };
  } finally {
    fs.rmSync(tmpRaw, { force: true });
  }
}

function writeRgbaToPngFile(rgba, width, height, outPngPath) {
  const tmpRaw = `${outPngPath}.rgba.tmp`;
  fs.writeFileSync(tmpRaw, Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength));
  try {
    const py = `
import sys
from PIL import Image
w, h, raw_path, out_path = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4]
with open(raw_path, "rb") as f:
    raw = f.read()
im = Image.frombytes("RGBA", (w, h), raw).convert("RGB")
im.save(out_path, format="PNG", compress_level=1)
`;
    execFileSync('python3', ['-c', py, String(width), String(height), tmpRaw, outPngPath], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpRaw, { force: true });
  }
}

function resizePngFile(srcPath, dstW, dstH, outPngPath) {
  const py = `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB").resize((int(sys.argv[2]), int(sys.argv[3])), Image.LANCZOS)
im.save(sys.argv[4], format="PNG", compress_level=1)
`;
  execFileSync('python3', ['-c', py, srcPath, String(dstW), String(dstH), outPngPath], { stdio: 'pipe' });
}

async function runExternalTesseract(imgPath, psm) {
  const { stdout } = await execFileAsync('tesseract', [imgPath, 'stdout', '-l', 'tur', '--psm', String(psm)], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout || '';
}

function checkExifClean(filePath) {
  try {
    const out = execFileSync('exiftool', ['-j', filePath], { encoding: 'utf8' });
    const parsed = JSON.parse(out)[0] || {};
    const sensitive = Object.keys(parsed).filter(
      (k) => !k.startsWith('File') && k !== 'SourceFile' && SENSITIVE_EXIF_KEY_REGEX.test(k)
    );
    return { checked: true, clean: sensitive.length === 0, sensitiveKeys: sensitive };
  } catch {
    return { checked: false, clean: null, sensitiveKeys: [] };
  }
}

function sha256File(filePath) {
  const h = createHash('sha256');
  h.update(fs.readFileSync(filePath));
  return h.digest('hex');
}

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantileSorted(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function clusteredBootstrapF1(rows, tpKey, fpKey, fnKey) {
  const clusters = new Map();
  for (const r of rows) {
    if (!clusters.has(r.baseTemplateId)) clusters.set(r.baseTemplateId, []);
    clusters.get(r.baseTemplateId).push(r);
  }
  const clList = Array.from(clusters.values());
  const k = clList.length;
  if (k === 0) return { f1Pct: 0, ci95: [0, 0] };

  const calc = (arr) => {
    let tp = 0, fp = 0, fn = 0;
    for (const r of arr) { tp += r[tpKey]; fp += r[fpKey]; fn += r[fnKey]; }
    return calcPrf(tp, fp, fn).f1Pct;
  };
  const obs = calc(rows);
  const rng = createRng(SEED);
  const samples = new Float64Array(BOOTSTRAP_B);
  for (let b = 0; b < BOOTSTRAP_B; b += 1) {
    const pick = [];
    for (let i = 0; i < k; i += 1) {
      for (const r of clList[Math.floor(rng() * k)]) pick.push(r);
    }
    samples[b] = calc(pick);
  }
  samples.sort();
  return {
    f1Pct: obs,
    ci95: [Number(quantileSorted(samples, 0.025).toFixed(2)), Number(quantileSorted(samples, 0.975).toFixed(2))],
  };
}

function createSelfTestFixture(tmpDir) {
  const dataDir = path.join(tmpDir, 'fixture_data');
  const imgDir = path.join(dataDir, 'images');
  ensureDir(imgDir);
  const posImg = path.join(imgDir, 'EXT_TEST_01_normal.png');
  const negImg = path.join(imgDir, 'EXT_TEST_02_neg.png');

  const py = `
import sys
from PIL import Image, ImageDraw, ImageFont

def make_doc(out_path, lines):
    im = Image.new("RGB", (1240, 1754), (255, 255, 255))
    draw = ImageDraw.Draw(im)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 34)
    except Exception:
        font = ImageFont.load_default()
    y = 140
    for line in lines:
        draw.text((110, y), line, fill=(20, 20, 20), font=font)
        y += 76
    im.save(out_path, format="PNG")

make_doc(sys.argv[1], [
    "ORNEK KURUM BASVURU FORMU",
    "Ad Soyad: Deniz Arslan",
    "TC Kimlik No: 10000000146",
    "E-posta: deniz.arslan@kurum-ornek.org.tr",
    "Telefon: 0532 411 22 33",
])
make_doc(sys.argv[2], [
    "KAMUYA ACIK DUYURU VE SARTNAME",
    "Form Kodu: FR-2026-001",
    "Bu belge yalnizca genel bilgilendirme amaclidir.",
])
`;
  execFileSync('python3', ['-c', py, posImg, negImg], { stdio: 'pipe' });

  const gt = {
    datasetName: 'WP9-SelfTest-Fixture',
    frozenEngineCommit: 'c203c24',
    annotators: 1,
    interAnnotatorAgreement: null,
    documents: [
      {
        baseTemplateId: 'EXT_TEST_01',
        institutionCategory: 'universite',
        institutionId: 'INST_TEST_01',
        isNegativeControl: false,
        captures: [{ id: 'EXT_TEST_01_normal', imageFile: 'images/EXT_TEST_01_normal.png', device: 'Synthetic', condition: 'normal' }],
        pii: [
          { category: 'PERSON', value: 'Deniz Arslan' },
          { category: 'TCKN', value: '10000000146' },
          { category: 'EMAIL', value: 'deniz.arslan@kurum-ornek.org.tr' },
          { category: 'PHONE', value: '0532 411 22 33' },
        ],
        hardNegatives: ['ORNEK KURUM BASVURU FORMU'],
      },
      {
        baseTemplateId: 'EXT_TEST_02',
        institutionCategory: 'kamu',
        institutionId: 'INST_TEST_02',
        isNegativeControl: true,
        captures: [{ id: 'EXT_TEST_02_neg', imageFile: 'images/EXT_TEST_02_neg.png', device: 'Synthetic', condition: 'normal' }],
        pii: [],
        hardNegatives: ['KAMUYA ACIK DUYURU VE SARTNAME', 'Form Kodu: FR-2026-001'],
      },
    ],
  };
  fs.writeFileSync(path.join(dataDir, 'ground_truth.json'), JSON.stringify(gt, null, 2), 'utf8');
  return dataDir;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const freezeInfo = verifyFrozenSrcTree(args.allowDirty);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-wp9-ext-'));

  let dataDir = args.dataDir;
  let outDir = args.outDir;
  if (args.selfTest) {
    dataDir = createSelfTestFixture(tmpDir);
    outDir = path.join(tmpDir, 'self_test_out');
  }

  const gtPath = path.join(dataDir, 'ground_truth.json');
  if (!fs.existsSync(gtPath)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(
      `Dış doğrulama manifesti bulunamadı: ${gtPath}\n` +
        `Şema için bkz: benchmarks/paper_upgrades/EXTERNAL_VALIDATION_PROTOCOL.md (veya akışı sınamak için --self-test kullanın).`
    );
  }

  ensureDir(outDir);
  const gtManifest = JSON.parse(fs.readFileSync(gtPath, 'utf8'));
  const reg=args.selfTest ? [] : JSON.parse(fs.readFileSync(path.join(dataDir,'registration.json'))).rows;
  const regs=new Map(reg.map(r=>[r.id,r.work]));
  let idx=0;
  const cv = await loadLocalOpenCv();
  const worker = await createWorker('tur', 1, {
    langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
    cacheMethod: 'none',
    gzip: true,
  });

  await worker.setParameters({tessedit_pageseg_mode:'3'});
  await startBrowser(tmpDir);
  const perCaptureRows = [];
  const fileHashes = {};

  try {
    for (const docSpec of gtManifest.documents || []) {
      const gtPii = Array.isArray(docSpec.pii) ? docSpec.pii : [];
      const hardNegs = Array.isArray(docSpec.hardNegatives) ? docSpec.hardNegatives : [];

      for (const cap of docSpec.captures || []) {
        if (idx++ % shards !== shard) continue;
        const imgPath = path.join(dataDir, cap.imageFile);
        if (!fs.existsSync(imgPath)) {
          throw new Error(`Eksik dış doğrulama görüntüsü: ${imgPath}`);
        }
        fileHashes[cap.id] = sha256File(imgPath);

        const decoded = decodeImageRgbaFile(imgPath, tmpDir);
        const det = detectDocumentQuadCv(cv, decoded, { maxProcessEdge: 1200 });
        const ordered = orderQuadCorners(det.corners);
        const warped = warpAndEnhanceCv(cv, decoded, ordered, {
          enhanceMode: 'scan_color',
          aspectMode: 'auto',
          safetyShrink: DEFAULT_SAFETY_SHRINK,
          maxEdge: DEFAULT_MAX_SCAN_EDGE,
        });

        const workW = warped.width;
        const workH = warped.height;
        const unredactedPng = path.join(tmpDir, `${cap.id}_unredacted.png`);
        writeRgbaToPngFile(new Uint8ClampedArray(warped.rgba), workW, workH, unredactedPng);

        const ocrDims = computeOcrProcessingDimensions(workW, workH);
        const ocrInPng = path.join(tmpDir, `${cap.id}_ocr_in.png`);
        if (ocrDims.width !== workW || ocrDims.height !== workH) {
          resizePngFile(unredactedPng, ocrDims.width, ocrDims.height, ocrInPng);
        } else {
          fs.copyFileSync(unredactedPng, ocrInPng);
        }

        const { data } = await worker.recognize(ocrInPng, {}, { text: true, blocks: true });
        const norm = normalizeTesseractBlocks(data, ocrDims.width, ocrDims.height, { filterNoise: true });
        const ocrObj = {
          pages: [{ pageNumber: 1, width: ocrDims.width, height: ocrDims.height, text: norm.text, words: norm.words, lines: norm.lines }],
        };
        const {off,on}=await browserEval(`(async (o)=>({
          off:await P.detectPiiInOcrResultWithNer(o,{includeContextual:true,enableTurkishNer:false}),
          on:await P.detectPiiInOcrResultWithNer(o,{includeContextual:true,enableTurkishNer:true})
        }))(${JSON.stringify(ocrObj)})`);
        const meta=on.nerMeta;
        if(meta.fallbackOccurred||meta.status!=='active'||(meta.inferenceCalls>0 && meta.modelSha256!==FREEZE.model.quantizedModelSha256)) throw Error('NER failed '+meta.errorCode);
        const findings=on.findings.filter(f=>f.enabled!==false);
        const offPred=deduplicatePredictions(off.findings);
        const oe=evaluateEntityLevelPii(gtPii,offPred), oscore=evaluatePiiDetection(gtPii,offPred);
        const stats={id:cap.id,meta,off:[oe.tp,oe.fp,oe.fn,oscore.tp,oscore.fp,oscore.fn],review:on.findings.length-findings.length};
        if(args.selfTest) console.log(JSON.stringify(stats));
        fs.appendFileSync(path.join(outDir,'ner.jsonl'),JSON.stringify(stats)+'\n');

        const dedupPreds = deduplicatePredictions(findings);
        const entEval = evaluateEntityLevelPii(gtPii, dedupPreds);
        const strictEval = evaluatePiiDetection(gtPii, dedupPreds, {
          totalNonPiiTokens: Math.max(1, norm.words.length - gtPii.length),
        });

        // Karartma uygula ve ciktida harici Tesseract 5.5.5 (PSM 3 + PSM 6) + ExifTool denetle
        const rawBoxes = collectPageRedactionBoxes(findings, 1);
        const scaledBoxes = scaleBoxesToDimensions(rawBoxes, ocrDims.width, ocrDims.height, workW, workH);
        const redactedRgba = new Uint8ClampedArray(warped.rgba);
        applyRedactionsToRgbaBuffer(redactedRgba, workW, workH, scaledBoxes, { style: 'black', paddingPx: 3 });

        const redactedPng = path.join(tmpDir, `${cap.id}_redacted.png`);
        writeRgbaToPngFile(redactedRgba, workW, workH, redactedPng);

        const [prePsm3, prePsm6, postPsm3, postPsm6] = await Promise.all([
          runExternalTesseract(unredactedPng, 3),
          runExternalTesseract(unredactedPng, 6),
          runExternalTesseract(redactedPng, 3),
          runExternalTesseract(redactedPng, 6),
        ]);
        const preCombined = `${prePsm3}\n${prePsm6}`;
        const postCombined = `${postPsm3}\n${postPsm6}`;

        let preReadable = 0;
        let postFullLeaks = 0;
        let postPartialLeaks = 0;
        for (const ent of gtPii) {
          const preL = checkExternalOcrEntityLeak(preCombined, ent, { hardNegatives: hardNegs });
          if (preL.status !== 'none') preReadable += 1;
          const postL = checkExternalOcrEntityLeak(postCombined, ent, { hardNegatives: hardNegs });
          if (postL.status === 'full') postFullLeaks += 1;
          else if (postL.status === 'partial') postPartialLeaks += 1;
        }

        const exif = checkExifClean(redactedPng);

        if (!args.selfTest){
          const work=regs.get(cap.id);
          if(workW!==work.size[0]||workH!==work.size[1]) throw Error('geometry mismatch');
          const {mask}=buildRedactionBinaryMask(workW,workH,scaledBoxes,{paddingPx:3});
          const fields=work.fields||[];
          const polys=f=>f.parts.map(p=>p.polygon);
          const occ=fields.map(f=>{
            const b=computeEntityVisualCoverage(polys(f),workW,workH,mask,redactedRgba);
            return [f.entityId,b.coveragePct,b.coveredPixels,b.verifiedBlackPixels];
          });
          const cats={};
          for(const category of new Set([...gtPii,...dedupPreds].map(x=>x.category))){
            const {tp,fp,fn}=evaluateEntityLevelPii(gtPii.filter(x=>x.category===category),dedupPreds.filter(x=>x.category===category));
            cats[category]=[tp,fp,fn];
          }
          const area=computeDocumentPixelOverRedaction(fields.flatMap(polys),workW,workH,mask);
          fs.appendFileSync(path.join(outDir,'coverage.jsonl'),JSON.stringify({id:cap.id,occ,cats,area})+'\n');
        }
        perCaptureRows.push({
          id: cap.id,
          baseTemplateId: docSpec.baseTemplateId,
          institutionId: docSpec.institutionId || '',
          institutionCategory: docSpec.institutionCategory || '',
          device: cap.device || '',
          condition: cap.condition || '',
          isNegativeControl: docSpec.isNegativeControl ? 1 : 0,
          geomMethod: det.method,
          gtCount: gtPii.length,
          detectedCount: findings.length,
          entTp: entEval.tp,
          entFp: entEval.fp,
          entFn: entEval.fn,
          strictTp: strictEval.tp,
          strictFp: strictEval.fp,
          strictFn: strictEval.fn,
          preExtOcrReadable: preReadable,
          postExtOcrFullLeaks: postFullLeaks,
          postExtOcrPartialLeaks: postPartialLeaks,
          zeroPostLeakDoc: gtPii.length > 0 ? (postFullLeaks === 0 && postPartialLeaks === 0 ? 1 : 0) : 1,
          exifClean: exif.clean === true ? 1 : 0,
        });

        fs.appendFileSync(path.join(outDir,'counts.jsonl'),JSON.stringify(perCaptureRows.at(-1))+'\n');
        fs.rmSync(unredactedPng, { force: true });
        fs.rmSync(ocrInPng, { force: true });
        fs.rmSync(redactedPng, { force: true });
      }
    }
  } finally {
    await stop();
    await Promise.race([worker.terminate().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  }

  const posRows = perCaptureRows.filter((r) => r.gtCount > 0);
  const negRows = perCaptureRows.filter((r) => r.gtCount === 0);
  const sum = (arr, k) => arr.reduce((s, r) => s + r[k], 0);

  const entPrf = calcPrf(sum(perCaptureRows, 'entTp'), sum(perCaptureRows, 'entFp'), sum(perCaptureRows, 'entFn'));
  const strictPrf = calcPrf(sum(perCaptureRows, 'strictTp'), sum(perCaptureRows, 'strictFp'), sum(perCaptureRows, 'strictFn'));
  const entBoot = clusteredBootstrapF1(perCaptureRows, 'entTp', 'entFp', 'entFn');
  const strictBoot = clusteredBootstrapF1(perCaptureRows, 'strictTp', 'strictFp', 'strictFn');

  const summary = {
    candidate: FREEZE.commits.candidateFreeze, psm:3,shard,shards,
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    freezeVerification: freezeInfo,
    datasetName: gtManifest.datasetName || path.basename(dataDir),
    selfTest: args.selfTest,
    counts: {
      totalCaptures: perCaptureRows.length,
      positiveCaptures: posRows.length,
      negativeCaptures: negRows.length,
      uniqueTemplates: new Set(perCaptureRows.map((r) => r.baseTemplateId)).size,
      uniqueInstitutions: new Set(perCaptureRows.map((r) => r.institutionId).filter(Boolean)).size,
      totalGtPii: sum(posRows, 'gtCount'),
    },
    entityLevel: { ...entPrf, f1Ci95: entBoot.ci95 },
    strictLevel: { ...strictPrf, f1Ci95: strictBoot.ci95 },
    externalOcrAudit: {
      preReadableEntities: sum(posRows, 'preExtOcrReadable'),
      postFullLeaks: sum(posRows, 'postExtOcrFullLeaks'),
      postPartialLeaks: sum(posRows, 'postExtOcrPartialLeaks'),
      zeroLeakPositiveDocs: sum(posRows, 'zeroPostLeakDoc'),
      zeroLeakPositiveRatePct: Number(((sum(posRows, 'zeroPostLeakDoc') / Math.max(1, posRows.length)) * 100).toFixed(2)),
    },
    negativeControl: {
      captures: negRows.length,
      capturesWithFp: negRows.filter((r) => r.detectedCount > 0).length,
      totalFp: sum(negRows, 'detectedCount'),
    },
    exifCleanRatePct: Number(((sum(perCaptureRows, 'exifClean') / Math.max(1, perCaptureRows.length)) * 100).toFixed(2)),
    inputSha256: fileHashes,
    captures: perCaptureRows,
  };

  fs.writeFileSync(path.join(outDir, 'external_validation_results.json'), JSON.stringify(summary, null, 2), 'utf8');
  writeCsv(path.join(outDir, 'external_validation_per_capture.csv'), Object.keys(perCaptureRows[0]), perCaptureRows);

  console.log(
    `WP9 ${args.selfTest ? '[SELF-TEST] ' : ''}tamamlandı | FrozenSrc=${freezeInfo.frozenVerified} | ` +
      `Entity F1=${entPrf.f1Pct}% | Strict F1=${strictPrf.f1Pct}% | ` +
      `PreOCR=${summary.externalOcrAudit.preReadableEntities}/${summary.counts.totalGtPii} -> ` +
      `PostLeaks=${summary.externalOcrAudit.postFullLeaks}+${summary.externalOcrAudit.postPartialLeaks} | ` +
      `NegFP=${summary.negativeControl.totalFp}/${summary.negativeControl.captures} | ExifClean=${summary.exifCleanRatePct}%`
  );

  if (args.selfTest) {
    if (entPrf.f1Pct < 99 || summary.externalOcrAudit.postFullLeaks !== 0 || summary.negativeControl.totalFp !== 0) {
      throw new Error(`WP9 self-test başarısız oldu: ${JSON.stringify(summary.externalOcrAudit)}`);
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log('WP9 self-test PASS.');
  } else {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main()
  .then(() => process.exit(0))
  .catch(async (err) => {
    await stop();
    console.error(err);
    process.exit(1);
  });
