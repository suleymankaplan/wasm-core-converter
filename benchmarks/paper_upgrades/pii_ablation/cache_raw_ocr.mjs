import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  ensureDir,
  importRepoModule,
  loadLocalOpenCv,
} from '../../step1/common.mjs';
import {
  projectPolygonHomography,
  solveHomography,
} from '../redaction_audit/audit_metrics.mjs';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { computeOcrProcessingDimensions } = await importRepoModule('src/engines/ocrEngine.js');
const {
  DEFAULT_MAX_SCAN_EDGE,
  DEFAULT_SAFETY_SHRINK,
  applySafetyShrink,
  orderQuadCorners,
} = await importRepoModule('src/utils/scanGeometry.js');

export const CACHE_DIR = process.env.WASMDOC_OCR_CACHE_DIR || '/tmp/wasmdoc_raw_ocr_cache';
const OCR_WORKERS = Math.max(1, Number(process.env.OCR_WORKERS) || 4);

function decodeImageRgbaFile(imgPath, tmpDir) {
  const tmpRaw = path.join(tmpDir, `dec_${process.pid}_${Math.random().toString(36).slice(2)}.rgba`);
  try {
    const py = `
import sys
from PIL import Image, ImageOps
im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGBA")
w, h = im.size
with open(sys.argv[2], "wb") as f:
    f.write(im.tobytes())
print(f"{w},{h}")
`;
    const dims = execFileSync('python3', ['-c', py, imgPath, tmpRaw], { encoding: 'utf8' }).trim();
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

function resizeImageToPngFile(imgPath, tw, th, outPngPath) {
  const py = `
import sys
from PIL import Image, ImageOps
im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGB")
tw, th = int(sys.argv[2]), int(sys.argv[3])
if im.size != (tw, th):
    im = im.resize((tw, th), Image.Resampling.BICUBIC)
im.save(sys.argv[4], format="PNG", compress_level=1)
`;
  execFileSync('python3', ['-c', py, imgPath, String(tw), String(th), outPngPath], { stdio: 'pipe' });
}

function getImageSize(imgPath) {
  const py = `
import sys
from PIL import Image, ImageOps
im = ImageOps.exif_transpose(Image.open(sys.argv[1]))
print(f"{im.size[0]},{im.size[1]}")
`;
  const [w, h] = execFileSync('python3', ['-c', py, imgPath], { encoding: 'utf8' }).trim().split(',').map(Number);
  return { width: w, height: h };
}

function compactTesseractData(data) {
  return {
    text: typeof data?.text === 'string' ? data.text : '',
    confidence: Number.isFinite(data?.confidence) ? data.confidence : 0,
    blocks: (data?.blocks || []).map((b) => ({
      paragraphs: (b?.paragraphs || []).map((p) => ({
        lines: (p?.lines || []).map((l) => ({
          text: typeof l?.text === 'string' ? l.text : '',
          confidence: Number.isFinite(l?.confidence) ? l.confidence : 0,
          bbox: l?.bbox ? { x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 } : null,
          words: (l?.words || []).map((w) => ({
            text: typeof w?.text === 'string' ? w.text : '',
            confidence: Number.isFinite(w?.confidence) ? w.confidence : 0,
            bbox: w?.bbox ? { x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 } : null,
          })),
        })),
      })),
    })),
  };
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runner(wIdx) {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx], idx, wIdx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, (_, w) => runner(w)));
  return results;
}

async function terminatePool(workers) {
  await Promise.all(
    workers.map((w) =>
      Promise.race([
        w.terminate().catch(() => {}),
        new Promise((r) => setTimeout(r, 3000)),
      ])
    )
  );
}

function loadRealCameraGt() {
  const origDir = path.join(EXTERNAL_DIR, 'real_camera', 'originals');
  const gtJson = JSON.parse(fs.readFileSync(path.join(origDir, 'ground_truth_10_sayfa.json'), 'utf8'));
  const map = new Map();
  for (let i = 0; i < 9; i += 1) {
    const key = `P${String(i + 1).padStart(2, '0')}`;
    const pm = gtJson.pages[i];
    map.set(key, {
      baseDocId: key,
      pii: pm.pii.map((e) => ({ category: e.type, value: e.value })),
      hardNegatives: pm.hard_negatives || [],
    });
  }
  const p10 = gtJson.pages[9];
  map.set('P10A', { baseDocId: 'P10A', pii: p10.pii.slice(0, 5).map((e) => ({ category: e.type, value: e.value })), hardNegatives: p10.hard_negatives || [] });
  map.set('P10B', { baseDocId: 'P10B', pii: p10.pii.slice(5).map((e) => ({ category: e.type, value: e.value })), hardNegatives: p10.hard_negatives || [] });
  return map;
}

async function prepareSynthItems(datasetKey, synthDir, cv, workImgDir) {
  const corpus = JSON.parse(fs.readFileSync(path.join(synthDir, 'corpus_ground_truth_full.json'), 'utf8'));
  const boxes = JSON.parse(fs.readFileSync(path.join(synthDir, 'gt_pii_boxes.json'), 'utf8'));
  const boxMap = new Map(boxes.documents.map((d) => [d.id, d]));

  const items = [];
  for (let i = 0; i < corpus.documents.length; i += 1) {
    const doc = corpus.documents[i];
    const binfo = boxMap.get(doc.id);
    const imgPath = path.join(synthDir, doc.imageFile);
    let workSourcePath = imgPath;
    let workW;
    let workH;
    let evalEntities;

    if (doc.stratum === 'S3') {
      const decoded = decodeImageRgbaFile(imgPath, workImgDir);
      const det = detectDocumentQuadCv(cv, decoded, { maxProcessEdge: 1200 });
      const orderedPred = orderQuadCorners(det.corners);
      const warped = warpAndEnhanceCv(cv, decoded, orderedPred, {
        enhanceMode: 'scan_color',
        aspectMode: 'auto',
        safetyShrink: DEFAULT_SAFETY_SHRINK,
        maxEdge: DEFAULT_MAX_SCAN_EDGE,
      });
      workW = warped.width;
      workH = warped.height;
      const activeCorners =
        DEFAULT_SAFETY_SHRINK > 0 ? applySafetyShrink(orderedPred, DEFAULT_SAFETY_SHRINK) : orderedPred;
      const dstQuad = [
        { x: 0, y: 0 },
        { x: workW - 1, y: 0 },
        { x: workW - 1, y: workH - 1 },
        { x: 0, y: workH - 1 },
      ];
      const H = solveHomography(activeCorners, dstQuad);
      evalEntities = (binfo.piiEntities || []).map((ent) => ({
        entityIndex: ent.entityIndex,
        category: ent.category,
        value: ent.value,
        evalPolys: (ent.polys || []).map((poly) => projectPolygonHomography(poly, H)),
      }));
      const warpedPng = path.join(workImgDir, `${datasetKey}_warped_${doc.id}.png`);
      writeRgbaToPngFile(new Uint8ClampedArray(warped.rgba), workW, workH, warpedPng);
      workSourcePath = warpedPng;
    } else {
      const sz = getImageSize(imgPath);
      workW = sz.width;
      workH = sz.height;
      evalEntities = (binfo.piiEntities || []).map((ent) => ({
        entityIndex: ent.entityIndex,
        category: ent.category,
        value: ent.value,
        evalPolys: ent.polys || [],
      }));
    }

    const ocrDims = computeOcrProcessingDimensions(workW, workH);
    const ocrInPng = path.join(workImgDir, `${datasetKey}_ocr_${doc.id}.png`);
    if (ocrDims.width !== workW || ocrDims.height !== workH) {
      resizeImageToPngFile(workSourcePath, ocrDims.width, ocrDims.height, ocrInPng);
    } else {
      fs.copyFileSync(workSourcePath, ocrInPng);
    }

    items.push({
      id: doc.id,
      baseDocId: doc.id,
      docType: doc.docType || 'unknown',
      stratum: doc.stratum || 'S1',
      wordCount: doc.wordCount || 100,
      gtPii: doc.pii || [],
      hardNegatives: [],
      workSourcePath,
      workW,
      workH,
      ocrW: ocrDims.width,
      ocrH: ocrDims.height,
      ocrInPng,
      evalEntities,
    });
  }
  return items;
}

function prepareIphoneItems(workImgDir) {
  const camDir = path.join(EXTERNAL_DIR, 'real_camera');
  const debugDir = path.join(camDir, '_debug_outputs');
  const gtMap = loadRealCameraGt();
  const photos = fs.readdirSync(camDir).filter((f) => /\.jpg$/i.test(f)).sort();

  return photos.map((fname) => {
    const id = fname.replace(/\.jpg$/i, '');
    const prefix = id.split('_')[0];
    const gt = gtMap.get(prefix);
    const warpedPath = path.join(debugDir, `warped_${id}.png`);
    const sz = getImageSize(warpedPath);
    const ocrDims = computeOcrProcessingDimensions(sz.width, sz.height);
    const ocrInPng = path.join(workImgDir, `iphone22_ocr_${id}.png`);
    if (ocrDims.width !== sz.width || ocrDims.height !== sz.height) {
      resizeImageToPngFile(warpedPath, ocrDims.width, ocrDims.height, ocrInPng);
    } else {
      fs.copyFileSync(warpedPath, ocrInPng);
    }
    return {
      id,
      baseDocId: gt.baseDocId,
      docType: prefix,
      stratum: id.split('_')[1] || 'normal',
      wordCount: 120,
      gtPii: gt.pii,
      hardNegatives: gt.hardNegatives || [],
      workSourcePath: warpedPath,
      workW: sz.width,
      workH: sz.height,
      ocrW: ocrDims.width,
      ocrH: ocrDims.height,
      ocrInPng,
      evalEntities: null,
    };
  });
}

async function buildDatasetCache(datasetKey, items, langPath) {
  const outPath = path.join(CACHE_DIR, `${datasetKey}.json`);
  const workers = [];
  for (let i = 0; i < OCR_WORKERS; i += 1) {
    workers.push(await createWorker('tur', 1, { langPath, gzip: true, cacheMethod: 'none' }));
  }

  let done = 0;
  let records;
  try {
    records = await runPool(items, OCR_WORKERS, async (item, _idx, wIdx) => {
      const { data } = await workers[wIdx].recognize(item.ocrInPng, {}, { text: true, blocks: true });
      done += 1;
      if (done % 20 === 0 || done === items.length) {
        console.log(`   [${datasetKey}] OCR cached: ${done}/${items.length}`);
      }
      const { ocrInPng, ...meta } = item;
      return {
        ...meta,
        rawOcrData: compactTesseractData(data),
      };
    });
  } finally {
    await terminatePool(workers);
  }

  const payload = {
    datasetKey,
    generatedAt: new Date().toISOString(),
    totalDocuments: records.length,
    documents: records,
  };
  const serialized = JSON.stringify(payload);
  fs.writeFileSync(outPath, serialized, 'utf8');
  const sha = crypto.createHash('sha256').update(serialized).digest('hex');
  console.log(`   [${datasetKey}] Saved ${outPath} (${(serialized.length / 1024 / 1024).toFixed(2)} MB, sha256=${sha.slice(0, 12)})`);
  return { datasetKey, path: outPath, totalDocuments: records.length, sha256: sha };
}

async function main() {
  ensureDir(CACHE_DIR);
  const workImgDir = path.join(CACHE_DIR, 'work_images');
  ensureDir(workImgDir);
  const langPath = path.join(REPO_ROOT, 'public/tesseract/lang-data');

  // Temiz bir makinede /tmp sentetik veri setleri yoksa deterministik tohumlarla otomatik uret
  const synthDir = '/tmp/wasmdoc_synth_kvkk_160';
  if (!fs.existsSync(path.join(synthDir, 'gt_pii_boxes.json'))) {
    console.log('Rendering deterministic WasmDoc-Synth-KVKK-160...');
    execFileSync(
      process.execPath,
      ['--import', './benchmarks/step1/esm_loader.mjs', 'benchmarks/paper_upgrades/synth_kvkk/generate_synth_kvkk.mjs'],
      { cwd: REPO_ROOT, stdio: 'inherit' }
    );
    execFileSync('python3', [path.join(REPO_ROOT, 'benchmarks/paper_upgrades/synth_kvkk/render_synth_images.py')], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  }

  const holdoutDir = '/tmp/wasmdoc_synth_kvkk_holdout';
  if (!fs.existsSync(path.join(holdoutDir, 'gt_pii_boxes.json'))) {
    console.log('Rendering deterministic WasmDoc-Synth-KVKK-Holdout/Regresyon (120)...');
    execFileSync(
      process.execPath,
      ['--import', './benchmarks/step1/esm_loader.mjs', 'benchmarks/paper_upgrades/holdout_kvkk/generate_holdout_kvkk.mjs'],
      { cwd: REPO_ROOT, stdio: 'inherit' }
    );
    execFileSync('python3', [path.join(REPO_ROOT, 'benchmarks/paper_upgrades/holdout_kvkk/render_holdout_images.py')], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  }

  const pilotDir = '/tmp/wasmdoc_pilot_48';
  if (!fs.existsSync(path.join(pilotDir, 'gt_pii_boxes.json'))) {
    console.log('Rendering deterministic WasmDoc-Pilot-48...');
    execFileSync('python3', [path.join(REPO_ROOT, 'benchmarks/paper_upgrades/redaction_audit/render_pilot.py'), pilotDir], {
      stdio: 'inherit',
    });
  }

  const requested = process.argv.slice(2);
  const targets = requested.length > 0 ? requested : ['iphone22', 'pilot48', 'regression120', 'synth160'];

  const needCv = targets.includes('regression120') || targets.includes('synth160');
  let cv = null;
  if (needCv) {
    console.log('Loading OpenCV.wasm for S3 warp geometry...');
    cv = await loadLocalOpenCv();
  }

  const summary = [];
  for (const key of targets) {
    console.log(`\n=== Caching raw OCR blocks for ${key} ===`);
    let items;
    if (key === 'iphone22') {
      items = prepareIphoneItems(workImgDir);
    } else if (key === 'pilot48') {
      items = await prepareSynthItems('pilot48', pilotDir, cv, workImgDir);
    } else if (key === 'regression120') {
      items = await prepareSynthItems('regression120', '/tmp/wasmdoc_synth_kvkk_holdout', cv, workImgDir);
    } else if (key === 'synth160') {
      items = await prepareSynthItems('synth160', '/tmp/wasmdoc_synth_kvkk_160', cv, workImgDir);
    } else {
      throw new Error(`Unknown dataset key: ${key}`);
    }
    summary.push(await buildDatasetCache(key, items, langPath));
  }

  fs.writeFileSync(path.join(CACHE_DIR, 'cache_manifest.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\nRaw OCR cache ready.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
