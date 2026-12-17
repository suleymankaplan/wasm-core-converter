import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, ensureDir, getGitCommitHash, importRepoModule, writeCsv } from '../../step1/common.mjs';
import {
  checkExternalOcrEntityLeak,
  computeDocumentPixelOverRedaction,
  computeInkWeightedVisualCoverage,
  rasterizePolygonsToMask,
} from './audit_metrics.mjs';

const execFileAsync = promisify(execFile);

const { collectPageRedactionBoxes, computeRedactionPadding, scaleBoxesToDimensions } = await importRepoModule(
  'src/engines/redactionEngine.js'
);

const CACHE_DIR = process.env.WASMDOC_OCR_CACHE_DIR || '/tmp/wasmdoc_raw_ocr_cache';
const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/privacy_utility_sensitivity');
const EXT_OCR_CONCURRENCY = Math.max(1, Number(process.env.EXT_OCR_CONCURRENCY) || 6);
const BOOTSTRAP_B = 5000;
const SEED = 20261217;

const THRESHOLDS = [80, 90, 95, 98, 99, 100];

const FROZEN_VERSIONS = [
  { key: 'v2', commit: '56dfac3', label: 'WasmDoc v2 (56dfac3)' },
  { key: 'v2_1', commit: '9d7e2bd', label: 'WasmDoc v2.1 (9d7e2bd)' },
  { key: 'v2_2', commit: 'c203c24', label: 'WasmDoc v2.2 (c203c24)' },
];

const VISUAL_DATASETS = [
  { key: 'synth160', label: 'WasmDoc-Synth-KVKK-160 (Geliştirme, 160 Belge)', runExtOcrSweep: false },
  { key: 'regression120', label: 'WasmDoc-Synth-KVKK-Regresyon (120 Belge: 96 Poz + 24 Neg)', runExtOcrSweep: true },
  { key: 'pilot48', label: 'WasmDoc-Pilot-48 (Kontrollü Pilot, 48 Belge: 40 Poz + 8 Neg)', runExtOcrSweep: true },
];

const PADDING_POLICIES = [
  { id: 'fix_0px', group: 'fixed_px', label: 'Sabit 0 px', padFn: () => ({ padX: 0, padY: 0 }) },
  { id: 'fix_1px', group: 'fixed_px', label: 'Sabit 1 px', padFn: () => ({ padX: 1, padY: 1 }) },
  { id: 'fix_3px', group: 'fixed_px', label: 'Sabit 3 px', padFn: () => ({ padX: 3, padY: 3 }) },
  { id: 'fix_5px', group: 'fixed_px', label: 'Sabit 5 px', padFn: () => ({ padX: 5, padY: 5 }) },
  { id: 'fix_8px', group: 'fixed_px', label: 'Sabit 8 px', padFn: () => ({ padX: 8, padY: 8 }) },
  { id: 'fix_12px', group: 'fixed_px', label: 'Sabit 12 px', padFn: () => ({ padX: 12, padY: 12 }) },
  { id: 'rel_05pct', group: 'relative_h', label: 'Oransal %5 H', padFn: (h) => ({ padX: Math.round(h * 0.05), padY: Math.round(h * 0.05) }) },
  { id: 'rel_10pct', group: 'relative_h', label: 'Oransal %10 H', padFn: (h) => ({ padX: Math.round(h * 0.1), padY: Math.round(h * 0.1) }) },
  { id: 'rel_15pct', group: 'relative_h', label: 'Oransal %15 H', padFn: (h) => ({ padX: Math.round(h * 0.15), padY: Math.round(h * 0.15) }) },
  { id: 'rel_20pct', group: 'relative_h', label: 'Oransal %20 H', padFn: (h) => ({ padX: Math.round(h * 0.2), padY: Math.round(h * 0.2) }) },
  { id: 'rel_30pct', group: 'relative_h', label: 'Oransal %30 H', padFn: (h) => ({ padX: Math.round(h * 0.3), padY: Math.round(h * 0.3) }) },
  { id: 'v2_2_default', group: 'adaptive_default', label: 'v2.2 Varsayılan (max(3,%14H) / max(3,%8H))', padFn: (h) => computeRedactionPadding(h, 3) },
];

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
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

function bootstrapMeanCi(values) {
  if (!values.length) return { mean: 0, ci95: [0, 0] };
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const rng = createRng(SEED);
  const samples = new Float64Array(BOOTSTRAP_B);
  for (let b = 0; b < BOOTSTRAP_B; b += 1) {
    let s = 0;
    for (let i = 0; i < n; i += 1) {
      s += values[Math.floor(rng() * n)];
    }
    samples[b] = s / n;
  }
  samples.sort();
  return {
    mean: Number(mean.toFixed(2)),
    ci95: [Number(quantileSorted(samples, 0.025).toFixed(2)), Number(quantileSorted(samples, 0.975).toFixed(2))],
  };
}

async function runPool(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runner(workerIdx) {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      results[idx] = await workerFn(items[idx], idx, workerIdx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, (_, w) => runner(w)));
  return results;
}

function extractFrozenSrc(commit, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  ensureDir(destDir);
  execFileSync('sh', ['-c', `git archive ${commit} src | tar -x -C "${destDir}"`], {
    cwd: REPO_ROOT,
    stdio: 'pipe',
  });
}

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

function buildMaskWithPolicy(width, height, boxes, padFn) {
  const mask = new Uint8Array(width * height);
  const clampedBoxes = [];
  for (const box of boxes || []) {
    const boxH = Math.max(1, box.y1 - box.y0);
    const { padX, padY } = padFn(boxH);
    const x0 = clamp(Math.floor(box.x0 - padX), 0, width - 1);
    const y0 = clamp(Math.floor(box.y0 - padY), 0, height - 1);
    const x1 = clamp(Math.ceil(box.x1 + padX), x0 + 1, width);
    const y1 = clamp(Math.ceil(box.y1 + padY), y0 + 1, height);
    clampedBoxes.push({ x0, y0, x1, y1 });
    for (let y = y0; y < y1; y += 1) {
      mask.fill(1, y * width + x0, y * width + x1);
    }
  }
  return { mask, clampedBoxes };
}

/**
 * Sayfanin yerel arka plan aydinligini (64x64 karo 90. yuzdelik) hesaplayip
 * golgeli S2 belgelerinde bile yalnizca gercek koyu murekkep piksellerini (lum < localBg - 38) isaretler.
 */
function buildAdaptiveInkMask(rgba, width, height, { tileSize = 64, delta = 38 } = {}) {
  const n = width * height;
  const lum = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    lum[i] = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
  }
  const cols = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  const tileBg = new Uint8Array(cols * rows);
  const hist = new Int32Array(256);

  for (let tr = 0; tr < rows; tr += 1) {
    const y0 = tr * tileSize;
    const y1 = Math.min(height, y0 + tileSize);
    for (let tc = 0; tc < cols; tc += 1) {
      const x0 = tc * tileSize;
      const x1 = Math.min(width, x0 + tileSize);
      hist.fill(0);
      let cnt = 0;
      for (let y = y0; y < y1; y += 1) {
        const off = y * width;
        for (let x = x0; x < x1; x += 1) {
          hist[lum[off + x]] += 1;
          cnt += 1;
        }
      }
      const target = Math.floor(cnt * 0.9);
      let acc = 0;
      let bg = 240;
      for (let v = 0; v < 256; v += 1) {
        acc += hist[v];
        if (acc >= target) {
          bg = v;
          break;
        }
      }
      tileBg[tr * cols + tc] = bg;
    }
  }

  const inkMask = new Uint8Array(n);
  for (let y = 0; y < height; y += 1) {
    const tr = Math.floor(y / tileSize);
    const off = y * width;
    for (let x = 0; x < width; x += 1) {
      const tc = Math.floor(x / tileSize);
      const bg = tileBg[tr * cols + tc];
      const thresh = Math.max(40, Math.min(215, bg - delta));
      if (lum[off + x] < thresh) {
        inkMask[off + x] = 1;
      }
    }
  }
  return { lum, inkMask };
}

/**
 * Tek bir belgenin tum GT varliklarinin piksel indekslerini ve sabit/adaptif murekkep indekslerini
 * bir kez onceden hesaplar; boylece 3 surum ve 12 padding politikasi milisaniyeler icinde degerlendirilir.
 */
function precomputeDocPixelMaps(doc, tmpDir) {
  const { width, height, rgba } = decodeImageRgbaFile(doc.workSourcePath, tmpDir);
  const { lum, inkMask } = buildAdaptiveInkMask(rgba, width, height);
  const entities = (doc.evalEntities || []).map((ent) => {
    const gtMask = rasterizePolygonsToMask(ent.evalPolys, width, height);
    const boxIdx = [];
    const ink210Idx = [];
    const inkAdaptIdx = [];
    for (let i = 0; i < gtMask.length; i += 1) {
      if (gtMask[i] !== 1) continue;
      boxIdx.push(i);
      if (lum[i] < 210) ink210Idx.push(i);
      if (inkMask[i] === 1) inkAdaptIdx.push(i);
    }
    return {
      category: ent.category,
      value: ent.value,
      evalPolys: ent.evalPolys,
      boxIdx: new Int32Array(boxIdx),
      ink210Idx: new Int32Array(ink210Idx),
      inkAdaptIdx: new Int32Array(inkAdaptIdx),
    };
  });

  const allGtPolys = entities.flatMap((e) => e.evalPolys);
  const allGtMask = rasterizePolygonsToMask(allGtPolys, width, height);
  let totalNonPiiInk = 0;
  for (let i = 0; i < inkMask.length; i += 1) {
    if (inkMask[i] === 1 && allGtMask[i] === 0) totalNonPiiInk += 1;
  }

  return { width, height, rgba, inkMask, allGtPolys, allGtMask, totalNonPiiInk, entities };
}

function evalCoverageFromPrecomputed(pre, redactionMask) {
  const entityScores = [];
  for (const ent of pre.entities) {
    let boxCov = 0;
    if (ent.boxIdx.length > 0) {
      let c = 0;
      for (let i = 0; i < ent.boxIdx.length; i += 1) if (redactionMask[ent.boxIdx[i]] === 1) c += 1;
      boxCov = (c / ent.boxIdx.length) * 100;
    }

    let ink210Cov = boxCov;
    if (ent.ink210Idx.length > 0) {
      let c = 0;
      for (let i = 0; i < ent.ink210Idx.length; i += 1) if (redactionMask[ent.ink210Idx[i]] === 1) c += 1;
      ink210Cov = (c / ent.ink210Idx.length) * 100;
    }

    let inkAdaptCov = boxCov;
    if (ent.inkAdaptIdx.length > 0) {
      let c = 0;
      for (let i = 0; i < ent.inkAdaptIdx.length; i += 1) if (redactionMask[ent.inkAdaptIdx[i]] === 1) c += 1;
      inkAdaptCov = (c / ent.inkAdaptIdx.length) * 100;
    }

    entityScores.push({
      category: ent.category,
      boxCov: Number(boxCov.toFixed(2)),
      ink210Cov: Number(ink210Cov.toFixed(2)),
      inkAdaptCov: Number(inkAdaptCov.toFixed(2)),
    });
  }

  // Belge duzeyi alan ve PII-disi murekkep kaybi (usability/utility)
  let totalRedactedPixels = 0;
  let outsideGtZeroMargin = 0;
  let lostNonPiiInk = 0;
  for (let i = 0; i < redactionMask.length; i += 1) {
    if (redactionMask[i] === 1) {
      totalRedactedPixels += 1;
      if (pre.allGtMask[i] === 0) {
        outsideGtZeroMargin += 1;
        if (pre.inkMask[i] === 1) lostNonPiiInk += 1;
      }
    }
  }
  const totalPixels = Math.max(1, pre.width * pre.height);
  const over6 = computeDocumentPixelOverRedaction(pre.allGtPolys, pre.width, pre.height, redactionMask, 6);

  return {
    entityScores,
    redactedAreaPct: Number(((totalRedactedPixels / totalPixels) * 100).toFixed(4)),
    nonGtRedactedAreaMargin0Pct: Number(((outsideGtZeroMargin / totalPixels) * 100).toFixed(4)),
    overRedactedAreaMargin6Pct: over6.overRedactedAreaPct,
    nonPiiInkLossPct:
      pre.totalNonPiiInk > 0 ? Number(((lostNonPiiInk / pre.totalNonPiiInk) * 100).toFixed(4)) : 0,
  };
}

/**
 * Tek bir Python cagrisiyla bir veri kumesindeki tum belgeler x 12 padding politikasi icin
 * siyah kutulu PNG'leri hizla uretir (sifir pipe deadlock, tek PIL sureci).
 */
function renderBatchRedactedPngs(jobsJsonPath) {
  const py = `
import json, sys
from PIL import Image, ImageDraw, ImageOps

with open(sys.argv[1], "r", encoding="utf-8") as f:
    jobs = json.load(f)

for doc_job in jobs:
    src = ImageOps.exif_transpose(Image.open(doc_job["srcPath"])).convert("RGB")
    for var in doc_job["variants"]:
        im = src.copy()
        draw = ImageDraw.Draw(im)
        for b in var["boxes"]:
            x0, y0, x1, y1 = int(b["x0"]), int(b["y0"]), int(b["x1"]), int(b["y1"])
            if x1 > x0 and y1 > y0:
                draw.rectangle([x0, y0, x1 - 1, y1 - 1], fill=(0, 0, 0))
        im.save(var["outPath"], format="PNG", compress_level=1)
`;
  execFileSync('python3', ['-c', py, jobsJsonPath], { stdio: 'pipe' });
}

async function runExternalTesseractAsync(imgPath) {
  const { stdout } = await execFileAsync('tesseract', [imgPath, 'stdout', '-l', 'tur', '--psm', '3'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout || '';
}

async function main() {
  ensureDir(OUT_DIR);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-wp5-'));
  const frozenRoot = path.join(tmpDir, 'frozen_src');
  const pngOutDir = path.join(tmpDir, 'padded_pngs');
  ensureDir(pngOutDir);

  try {
    // 1. Donmus v2, v2.1, v2.2 motorlarini yukle
    const engines = {};
    for (const ver of FROZEN_VERSIONS) {
      const dest = path.join(frozenRoot, ver.key);
      extractFrozenSrc(ver.commit, dest);
      const ocrMod = await import(pathToFileURL(path.join(dest, 'src/engines/ocrEngine.js')).href);
      const piiMod = await import(pathToFileURL(path.join(dest, 'src/engines/piiDetector.js')).href);
      engines[ver.key] = {
        ...ver,
        normalizeTesseractBlocks: ocrMod.normalizeTesseractBlocks,
        detectPiiInOcrResult: piiMod.detectPiiInOcrResult,
      };
    }

    // Parite kontrolu: computeInkWeightedVisualCoverage ornek dogrulamasi (1 belge)
    let inkParityVerified = false;

    const thresholdPerDocRows = [];
    const thresholdSummaryRows = [];
    const thresholdReport = {};

    const paddingPerDocRows = [];
    const paddingSummaryRows = [];
    const paddingReport = {};

    for (const ds of VISUAL_DATASETS) {
      const cachePath = path.join(CACHE_DIR, `${ds.key}.json`);
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const docs = cached.documents;
      console.log(`\n=== [${ds.key}] Ön hesaplama (${docs.length} belge) ===`);

      const precomputed = docs.map((doc) => precomputeDocPixelMaps(doc, tmpDir));

      // --- PART 5B: Visual Coverage Threshold Sensitivity (v2 vs v2.1 vs v2.2) ---
      thresholdReport[ds.key] = { label: ds.label, versions: {} };

      const v22ScaledBoxesByDoc = new Array(docs.length);

      for (const ver of FROZEN_VERSIONS) {
        const eng = engines[ver.key];
        const posDocBoxCovs = [];
        const posDocInk210Covs = [];
        const posDocInkAdaptCovs = [];
        const entityBoxCovs = [];
        const entityInk210Covs = [];
        const entityInkAdaptCovs = [];
        const perDocEntityArrays = [];
        const overRed6List = [];
        const nonPiiInkLossList = [];

        for (let i = 0; i < docs.length; i += 1) {
          const doc = docs[i];
          const pre = precomputed[i];
          const norm = eng.normalizeTesseractBlocks(doc.rawOcrData, doc.ocrW, doc.ocrH, { filterNoise: true });
          const ocrObj = {
            pages: [{ pageNumber: 1, width: doc.ocrW, height: doc.ocrH, text: norm.text, words: norm.words, lines: norm.lines }],
          };
          const piiRes = eng.detectPiiInOcrResult(ocrObj, { includeContextual: true });
          const rawBoxes = collectPageRedactionBoxes(piiRes.findings || [], 1);
          const scaledBoxes = scaleBoxesToDimensions(rawBoxes, doc.ocrW, doc.ocrH, doc.workW, doc.workH);
          if (ver.key === 'v2_2') {
            v22ScaledBoxesByDoc[i] = scaledBoxes;
          }

          const { mask: redMask } = buildMaskWithPolicy(doc.workW, doc.workH, scaledBoxes, (h) =>
            computeRedactionPadding(h, 3)
          );

          // Ilk pozitif belgede computeInkWeightedVisualCoverage ile birebir parite dogrula
          if (!inkParityVerified && pre.entities.length > 0 && ver.key === 'v2_2') {
            const ref = computeInkWeightedVisualCoverage(
              pre.entities[0].evalPolys,
              pre.width,
              pre.height,
              redMask,
              pre.rgba,
              { inkThreshold: 210 }
            );
            const ev = evalCoverageFromPrecomputed(pre, redMask);
            if (Math.abs(ref.coveragePct - ev.entityScores[0].ink210Cov) > 0.05) {
              throw new Error(
                `Ink-weighted coverage parity mismatch: ref=${ref.coveragePct} vs fast=${ev.entityScores[0].ink210Cov}`
              );
            }
            inkParityVerified = true;
          }

          const ev = evalCoverageFromPrecomputed(pre, redMask);
          overRed6List.push(ev.overRedactedAreaMargin6Pct);
          nonPiiInkLossList.push(ev.nonPiiInkLossPct);

          if (pre.entities.length > 0) {
            const docBoxMean = ev.entityScores.reduce((s, e) => s + e.boxCov, 0) / ev.entityScores.length;
            const docInk210Mean = ev.entityScores.reduce((s, e) => s + e.ink210Cov, 0) / ev.entityScores.length;
            const docInkAdaptMean = ev.entityScores.reduce((s, e) => s + e.inkAdaptCov, 0) / ev.entityScores.length;
            posDocBoxCovs.push(docBoxMean);
            posDocInk210Covs.push(docInk210Mean);
            posDocInkAdaptCovs.push(docInkAdaptMean);
            perDocEntityArrays.push(ev.entityScores);
            for (const e of ev.entityScores) {
              entityBoxCovs.push(e.boxCov);
              entityInk210Covs.push(e.ink210Cov);
              entityInkAdaptCovs.push(e.inkAdaptCov);
            }

            const row = {
              dataset: ds.key,
              version: ver.key,
              id: doc.id,
              docType: doc.docType,
              stratum: doc.stratum,
              gtCount: pre.entities.length,
              meanBoxCovPct: Number(docBoxMean.toFixed(2)),
              meanInk210CovPct: Number(docInk210Mean.toFixed(2)),
              meanInkAdaptCovPct: Number(docInkAdaptMean.toFixed(2)),
              minBoxCovPct: Math.min(...ev.entityScores.map((e) => e.boxCov)),
              minInkAdaptCovPct: Math.min(...ev.entityScores.map((e) => e.inkAdaptCov)),
              overRedactedAreaMargin6Pct: ev.overRedactedAreaMargin6Pct,
              nonPiiInkLossPct: ev.nonPiiInkLossPct,
            };
            for (const tau of THRESHOLDS) {
              row[`docPassBox_${tau}`] = ev.entityScores.every((e) => e.boxCov >= tau) ? 1 : 0;
              row[`docPassInkAdapt_${tau}`] = ev.entityScores.every((e) => e.inkAdaptCov >= tau) ? 1 : 0;
            }
            thresholdPerDocRows.push(row);
          }
        }

        const totalEnt = entityBoxCovs.length;
        const totalPosDocs = perDocEntityArrays.length;
        const thresholdsSummary = {};
        for (const tau of THRESHOLDS) {
          const entBoxPass = entityBoxCovs.filter((v) => v >= tau).length;
          const entInk210Pass = entityInk210Covs.filter((v) => v >= tau).length;
          const entInkAdaptPass = entityInkAdaptCovs.filter((v) => v >= tau).length;

          const docBoxPass = perDocEntityArrays.filter((arr) => arr.every((e) => e.boxCov >= tau)).length;
          const docInk210Pass = perDocEntityArrays.filter((arr) => arr.every((e) => e.ink210Cov >= tau)).length;
          const docInkAdaptPass = perDocEntityArrays.filter((arr) => arr.every((e) => e.inkAdaptCov >= tau)).length;

          thresholdsSummary[tau] = {
            thresholdPct: tau,
            entityBoxPassRatePct: Number(((entBoxPass / Math.max(1, totalEnt)) * 100).toFixed(2)),
            entityInk210PassRatePct: Number(((entInk210Pass / Math.max(1, totalEnt)) * 100).toFixed(2)),
            entityInkAdaptPassRatePct: Number(((entInkAdaptPass / Math.max(1, totalEnt)) * 100).toFixed(2)),
            docBoxPassCount: docBoxPass,
            docBoxPassRatePct: Number(((docBoxPass / Math.max(1, totalPosDocs)) * 100).toFixed(2)),
            docInk210PassCount: docInk210Pass,
            docInk210PassRatePct: Number(((docInk210Pass / Math.max(1, totalPosDocs)) * 100).toFixed(2)),
            docInkAdaptPassCount: docInkAdaptPass,
            docInkAdaptPassRatePct: Number(((docInkAdaptPass / Math.max(1, totalPosDocs)) * 100).toFixed(2)),
          };

          thresholdSummaryRows.push({
            dataset: ds.key,
            version: ver.key,
            commit: ver.commit,
            thresholdPct: tau,
            totalEntities: totalEnt,
            totalPosDocs,
            ...thresholdsSummary[tau],
          });
        }

        const boxBoot = bootstrapMeanCi(posDocBoxCovs);
        const ink210Boot = bootstrapMeanCi(posDocInk210Covs);
        const inkAdaptBoot = bootstrapMeanCi(posDocInkAdaptCovs);

        thresholdReport[ds.key].versions[ver.key] = {
          label: ver.label,
          commit: ver.commit,
          totalEntities: totalEnt,
          totalPosDocs,
          meanEntityBoxCovPct: Number((entityBoxCovs.reduce((a, b) => a + b, 0) / Math.max(1, totalEnt)).toFixed(2)),
          meanEntityInk210CovPct: Number((entityInk210Covs.reduce((a, b) => a + b, 0) / Math.max(1, totalEnt)).toFixed(2)),
          meanEntityInkAdaptCovPct: Number((entityInkAdaptCovs.reduce((a, b) => a + b, 0) / Math.max(1, totalEnt)).toFixed(2)),
          docMeanBoxCovBoot: boxBoot,
          docMeanInk210CovBoot: ink210Boot,
          docMeanInkAdaptCovBoot: inkAdaptBoot,
          meanOverRedactedMargin6Pct: Number((overRed6List.reduce((a, b) => a + b, 0) / Math.max(1, overRed6List.length)).toFixed(4)),
          meanNonPiiInkLossPct: Number((nonPiiInkLossList.reduce((a, b) => a + b, 0) / Math.max(1, nonPiiInkLossList.length)).toFixed(4)),
          byThreshold: thresholdsSummary,
        };

        console.log(
          `  [5B ${ds.key}/${ver.key}] Box=${thresholdReport[ds.key].versions[ver.key].meanEntityBoxCovPct}% | ` +
            `Ink210=${thresholdReport[ds.key].versions[ver.key].meanEntityInk210CovPct}% | ` +
            `InkAdapt=${thresholdReport[ds.key].versions[ver.key].meanEntityInkAdaptCovPct}% | ` +
            `Doc≥95%(Box/InkA)=${thresholdsSummary[95].docBoxPassRatePct}%/${thresholdsSummary[95].docInkAdaptPassRatePct}% | ` +
            `Doc=100%(Box/InkA)=${thresholdsSummary[100].docBoxPassRatePct}%/${thresholdsSummary[100].docInkAdaptPassRatePct}%`
        );
      }

      // --- PART 5A: Privacy-Utility Padding Trade-off Sweep (frozen v2.2 detections) ---
      console.log(`  [5A ${ds.key}] 12 güvenlik payı politikası değerlendiriliyor (ExtOCR=${ds.runExtOcrSweep})...`);

      // Harici OCR gerekiyorsa once tek Python cagrisiyla tum pozitif belgelerin 12 varyant PNG'lerini uret
      const extOcrTextsByKey = new Map();
      if (ds.runExtOcrSweep) {
        const renderJobs = [];
        const ocrTasks = [];
        for (let i = 0; i < docs.length; i += 1) {
          const doc = docs[i];
          if (precomputed[i].entities.length === 0) continue;
          const scaledBoxes = v22ScaledBoxesByDoc[i];
          const variants = [];
          for (const pol of PADDING_POLICIES) {
            const { clampedBoxes } = buildMaskWithPolicy(doc.workW, doc.workH, scaledBoxes, pol.padFn);
            const outPath = path.join(pngOutDir, `${ds.key}_${doc.id}_${pol.id}.png`);
            variants.push({ policyId: pol.id, boxes: clampedBoxes, outPath });
            ocrTasks.push({ key: `${doc.id}__${pol.id}`, outPath });
          }
          renderJobs.push({ docId: doc.id, srcPath: doc.workSourcePath, variants });
        }
        const jobsPath = path.join(tmpDir, `render_jobs_${ds.key}.json`);
        fs.writeFileSync(jobsPath, JSON.stringify(renderJobs), 'utf8');
        renderBatchRedactedPngs(jobsPath);

        console.log(`  [5A ${ds.key}] Harici Tesseract 5.5.5 çalıştırılıyor (${ocrTasks.length} görsel, eşzamanlı=${EXT_OCR_CONCURRENCY})...`);
        await runPool(ocrTasks, EXT_OCR_CONCURRENCY, async (task) => {
          const txt = await runExternalTesseractAsync(task.outPath);
          extOcrTextsByKey.set(task.key, txt);
          fs.rmSync(task.outPath, { force: true });
        });
      }

      paddingReport[ds.key] = { label: ds.label, hasExtOcr: ds.runExtOcrSweep, policies: {} };

      for (const pol of PADDING_POLICIES) {
        const entityBoxCovs = [];
        const entityInk210Covs = [];
        const entityInkAdaptCovs = [];
        let entBox95 = 0;
        let entInkAdapt95 = 0;
        let docBox95 = 0;
        let docInkAdapt95 = 0;
        let docCombinedPass = 0;
        let docZeroLeak = 0;
        let totalFullLeaks = 0;
        let totalPartialLeaks = 0;
        let totalPosDocs = 0;

        const redAreas = [];
        const nonGt0Areas = [];
        const over6Areas = [];
        const nonPiiInkLosses = [];

        for (let i = 0; i < docs.length; i += 1) {
          const doc = docs[i];
          const pre = precomputed[i];
          const scaledBoxes = v22ScaledBoxesByDoc[i];
          const { mask: redMask } = buildMaskWithPolicy(doc.workW, doc.workH, scaledBoxes, pol.padFn);
          const ev = evalCoverageFromPrecomputed(pre, redMask);

          redAreas.push(ev.redactedAreaPct);
          nonGt0Areas.push(ev.nonGtRedactedAreaMargin0Pct);
          over6Areas.push(ev.overRedactedAreaMargin6Pct);
          nonPiiInkLosses.push(ev.nonPiiInkLossPct);

          let fullLeaks = null;
          let partialLeaks = null;
          let docPassCombined = null;

          if (pre.entities.length > 0) {
            totalPosDocs += 1;
            let allBox95 = true;
            let allInkAdapt95 = true;
            for (const e of ev.entityScores) {
              entityBoxCovs.push(e.boxCov);
              entityInk210Covs.push(e.ink210Cov);
              entityInkAdaptCovs.push(e.inkAdaptCov);
              if (e.boxCov >= 95) entBox95 += 1;
              else allBox95 = false;
              if (e.inkAdaptCov >= 95) entInkAdapt95 += 1;
              else allInkAdapt95 = false;
            }
            if (allBox95) docBox95 += 1;
            if (allInkAdapt95) docInkAdapt95 += 1;

            if (ds.runExtOcrSweep) {
              const extText = extOcrTextsByKey.get(`${doc.id}__${pol.id}`) || '';
              fullLeaks = 0;
              partialLeaks = 0;
              for (const ent of pre.entities) {
                const leak = checkExternalOcrEntityLeak(
                  extText,
                  { category: ent.category, value: ent.value },
                  { hardNegatives: doc.hardNegatives || [] }
                );
                if (leak.status === 'full') fullLeaks += 1;
                else if (leak.status === 'partial') partialLeaks += 1;
              }
              totalFullLeaks += fullLeaks;
              totalPartialLeaks += partialLeaks;
              if (fullLeaks === 0 && partialLeaks === 0) docZeroLeak += 1;
              docPassCombined = allBox95 && fullLeaks === 0 && partialLeaks === 0 ? 1 : 0;
              if (docPassCombined === 1) docCombinedPass += 1;
            }
          }

          paddingPerDocRows.push({
            dataset: ds.key,
            policyId: pol.id,
            group: pol.group,
            id: doc.id,
            docType: doc.docType,
            stratum: doc.stratum,
            gtCount: pre.entities.length,
            meanBoxCovPct:
              ev.entityScores.length > 0
                ? Number((ev.entityScores.reduce((s, e) => s + e.boxCov, 0) / ev.entityScores.length).toFixed(2))
                : 100,
            meanInkAdaptCovPct:
              ev.entityScores.length > 0
                ? Number((ev.entityScores.reduce((s, e) => s + e.inkAdaptCov, 0) / ev.entityScores.length).toFixed(2))
                : 100,
            redactedAreaPct: ev.redactedAreaPct,
            nonGtRedactedAreaMargin0Pct: ev.nonGtRedactedAreaMargin0Pct,
            overRedactedAreaMargin6Pct: ev.overRedactedAreaMargin6Pct,
            nonPiiInkLossPct: ev.nonPiiInkLossPct,
            extOcrFullLeaks: fullLeaks ?? '',
            extOcrPartialLeaks: partialLeaks ?? '',
            docCombinedPass: docPassCombined ?? '',
          });
        }

        const totalEnt = entityBoxCovs.length;
        const mean = (arr) => Number((arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length)).toFixed(4));

        const summaryObj = {
          policyId: pol.id,
          group: pol.group,
          label: pol.label,
          totalEntities: totalEnt,
          totalPosDocs,
          meanBoxCovPct: Number((entityBoxCovs.reduce((a, b) => a + b, 0) / Math.max(1, totalEnt)).toFixed(2)),
          meanInk210CovPct: Number((entityInk210Covs.reduce((a, b) => a + b, 0) / Math.max(1, totalEnt)).toFixed(2)),
          meanInkAdaptCovPct: Number((entityInkAdaptCovs.reduce((a, b) => a + b, 0) / Math.max(1, totalEnt)).toFixed(2)),
          entityBox95RatePct: Number(((entBox95 / Math.max(1, totalEnt)) * 100).toFixed(2)),
          entityInkAdapt95RatePct: Number(((entInkAdapt95 / Math.max(1, totalEnt)) * 100).toFixed(2)),
          docBox95Count: docBox95,
          docBox95RatePct: Number(((docBox95 / Math.max(1, totalPosDocs)) * 100).toFixed(2)),
          docInkAdapt95Count: docInkAdapt95,
          docInkAdapt95RatePct: Number(((docInkAdapt95 / Math.max(1, totalPosDocs)) * 100).toFixed(2)),
          meanRedactedAreaPct: mean(redAreas),
          meanNonGtRedactedMargin0Pct: mean(nonGt0Areas),
          meanOverRedactedMargin6Pct: mean(over6Areas),
          meanNonPiiInkLossPct: mean(nonPiiInkLosses),
          extOcrFullLeaks: ds.runExtOcrSweep ? totalFullLeaks : null,
          extOcrPartialLeaks: ds.runExtOcrSweep ? totalPartialLeaks : null,
          extOcrTotalLeaks: ds.runExtOcrSweep ? totalFullLeaks + totalPartialLeaks : null,
          docZeroLeakCount: ds.runExtOcrSweep ? docZeroLeak : null,
          docZeroLeakRatePct: ds.runExtOcrSweep ? Number(((docZeroLeak / Math.max(1, totalPosDocs)) * 100).toFixed(2)) : null,
          docCombinedPassCount: ds.runExtOcrSweep ? docCombinedPass : null,
          docCombinedPassRatePct: ds.runExtOcrSweep
            ? Number(((docCombinedPass / Math.max(1, totalPosDocs)) * 100).toFixed(2))
            : null,
        };

        paddingReport[ds.key].policies[pol.id] = summaryObj;
        paddingSummaryRows.push({ dataset: ds.key, ...summaryObj });
      }
    }

    const report = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      frozenVersions: FROZEN_VERSIONS,
      thresholdsPct: THRESHOLDS,
      inkParityVerified,
      thresholdSensitivity: thresholdReport,
      paddingPrivacyUtility: paddingReport,
    };

    fs.writeFileSync(
      path.join(OUT_DIR, 'privacy_utility_sensitivity_results.json'),
      JSON.stringify(report, null, 2),
      'utf8'
    );

    writeCsv(
      path.join(OUT_DIR, 'threshold_sensitivity_per_document.csv'),
      [
        'dataset', 'version', 'id', 'docType', 'stratum', 'gtCount',
        'meanBoxCovPct', 'meanInk210CovPct', 'meanInkAdaptCovPct',
        'minBoxCovPct', 'minInkAdaptCovPct', 'overRedactedAreaMargin6Pct', 'nonPiiInkLossPct',
        ...THRESHOLDS.flatMap((t) => [`docPassBox_${t}`, `docPassInkAdapt_${t}`]),
      ],
      thresholdPerDocRows
    );

    writeCsv(
      path.join(OUT_DIR, 'threshold_sensitivity_summary.csv'),
      [
        'dataset', 'version', 'commit', 'thresholdPct', 'totalEntities', 'totalPosDocs',
        'entityBoxPassRatePct', 'entityInk210PassRatePct', 'entityInkAdaptPassRatePct',
        'docBoxPassCount', 'docBoxPassRatePct', 'docInk210PassCount', 'docInk210PassRatePct',
        'docInkAdaptPassCount', 'docInkAdaptPassRatePct',
      ],
      thresholdSummaryRows
    );

    writeCsv(
      path.join(OUT_DIR, 'padding_sweep_per_document.csv'),
      [
        'dataset', 'policyId', 'group', 'id', 'docType', 'stratum', 'gtCount',
        'meanBoxCovPct', 'meanInkAdaptCovPct', 'redactedAreaPct',
        'nonGtRedactedAreaMargin0Pct', 'overRedactedAreaMargin6Pct', 'nonPiiInkLossPct',
        'extOcrFullLeaks', 'extOcrPartialLeaks', 'docCombinedPass',
      ],
      paddingPerDocRows
    );

    writeCsv(
      path.join(OUT_DIR, 'padding_sweep_summary.csv'),
      [
        'dataset', 'policyId', 'group', 'label', 'totalEntities', 'totalPosDocs',
        'meanBoxCovPct', 'meanInk210CovPct', 'meanInkAdaptCovPct',
        'entityBox95RatePct', 'entityInkAdapt95RatePct',
        'docBox95Count', 'docBox95RatePct', 'docInkAdapt95Count', 'docInkAdapt95RatePct',
        'meanRedactedAreaPct', 'meanNonGtRedactedMargin0Pct', 'meanOverRedactedMargin6Pct',
        'meanNonPiiInkLossPct', 'extOcrFullLeaks', 'extOcrPartialLeaks', 'extOcrTotalLeaks',
        'docZeroLeakCount', 'docZeroLeakRatePct', 'docCombinedPassCount', 'docCombinedPassRatePct',
      ],
      paddingSummaryRows
    );

    // Markdown raporu olustur
    const md = [];
    md.push('# WP5: Gizlilik–Kullanılabilirlik Ödünleşimi ve Görsel Kapsam Eşiği Duyarlılık Analizi');
    md.push('');
    md.push(`- **Dondurulmuş Sürümler:** \`v2\` (\`56dfac3\`), \`v2.1\` (\`9d7e2bd\`), \`v2.2\` (\`c203c24\`)`);
    md.push(`- **Mürekkep Ağırlıklı Kapsam Paritesi:** \`computeInkWeightedVisualCoverage\` doğrulandı (\`${inkParityVerified}\`). S2 gölge artefaktlarına karşı yerel-adaptif 64×64 arka plan mürekkep maskesi (\`InkAdapt\`) de paralel hesaplandı.`);
    md.push(`- **Ham Çıktılar:** \`padding_sweep_per_document.csv\`, \`padding_sweep_summary.csv\`, \`threshold_sensitivity_per_document.csv\`, \`threshold_sensitivity_summary.csv\`, \`privacy_utility_sensitivity_results.json\`.`);
    md.push('');

    md.push('## Bölüm 5A — Güvenlik Payı (Padding) Gizlilik–Kullanılabilirlik Taraması (`v2.2` `c203c24`)');
    md.push('');
    for (const ds of VISUAL_DATASETS) {
      const pRep = paddingReport[ds.key];
      md.push(`### ${pRep.label}`);
      md.push('');
      if (pRep.hasExtOcr) {
        md.push('| Politika | Kutu Kapsam (%) | Mürekkep Kapsam (Adaptif %) | Varlık ≥%95 (Kutu / Mür.) | Belge ≥%95 (Kutu / Mür.) | Harici OCR Sızıntı (Tam+Kısmi) | Belge Birleşik Başarı | Toplam Karartılan Alan (%) | GT-Dışı Alan m=0 (%) | Gereksiz Alan m=6 (%) | PII-Dışı Mürekkep Kaybı (%) |');
        md.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
      } else {
        md.push('| Politika | Kutu Kapsam (%) | Mürekkep Kapsam (Adaptif %) | Varlık ≥%95 (Kutu / Mür.) | Belge ≥%95 (Kutu / Mür.) | Toplam Karartılan Alan (%) | GT-Dışı Alan m=0 (%) | Gereksiz Alan m=6 (%) | PII-Dışı Mürekkep Kaybı (%) |');
        md.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
      }
      for (const pol of PADDING_POLICIES) {
        const s = pRep.policies[pol.id];
        const name = pol.id === 'v2_2_default' ? `**${pol.label}**` : pol.label;
        if (pRep.hasExtOcr) {
          md.push(
            `| ${name} | ${s.meanBoxCovPct} | ${s.meanInkAdaptCovPct} | ${s.entityBox95RatePct} / ${s.entityInkAdapt95RatePct} | ${s.docBox95Count}/${s.totalPosDocs} (%${s.docBox95RatePct}) / %${s.docInkAdapt95RatePct} | ${s.extOcrTotalLeaks} (${s.extOcrFullLeaks}+${s.extOcrPartialLeaks}) | ${s.docCombinedPassCount}/${s.totalPosDocs} (%${s.docCombinedPassRatePct}) | ${s.meanRedactedAreaPct} | ${s.meanNonGtRedactedMargin0Pct} | ${s.meanOverRedactedMargin6Pct} | ${s.meanNonPiiInkLossPct} |`
          );
        } else {
          md.push(
            `| ${name} | ${s.meanBoxCovPct} | ${s.meanInkAdaptCovPct} | ${s.entityBox95RatePct} / ${s.entityInkAdapt95RatePct} | ${s.docBox95Count}/${s.totalPosDocs} (%${s.docBox95RatePct}) / %${s.docInkAdapt95RatePct} | ${s.meanRedactedAreaPct} | ${s.meanNonGtRedactedMargin0Pct} | ${s.meanOverRedactedMargin6Pct} | ${s.meanNonPiiInkLossPct} |`
          );
        }
      }
      md.push('');
    }

    md.push('## Bölüm 5B — Görsel Kapsam Eşiği Duyarlılık Analizi (`v2` vs `v2.1` vs `v2.2`)');
    md.push('');
    for (const ds of VISUAL_DATASETS) {
      const tRep = thresholdReport[ds.key];
      md.push(`### ${tRep.label}`);
      md.push('');
      md.push('| Eşik (τ) | v2 Varlık (Kutu / Mür.A) | v2.1 Varlık (Kutu / Mür.A) | v2.2 Varlık (Kutu / Mür.A) | v2 Belge (Kutu / Mür.A) | v2.1 Belge (Kutu / Mür.A) | v2.2 Belge (Kutu / Mür.A) |');
      md.push('|---:|---:|---:|---:|---:|---:|---:|');
      for (const tau of THRESHOLDS) {
        const r2 = tRep.versions.v2.byThreshold[tau];
        const r21 = tRep.versions.v2_1.byThreshold[tau];
        const r22 = tRep.versions.v2_2.byThreshold[tau];
        md.push(
          `| ≥%${tau} | ${r2.entityBoxPassRatePct} / ${r2.entityInkAdaptPassRatePct} | ${r21.entityBoxPassRatePct} / ${r21.entityInkAdaptPassRatePct} | **${r22.entityBoxPassRatePct} / ${r22.entityInkAdaptPassRatePct}** | ${r2.docBoxPassRatePct} / ${r2.docInkAdaptPassRatePct} | ${r21.docBoxPassRatePct} / ${r21.docInkAdaptPassRatePct} | **${r22.docBoxPassRatePct} / ${r22.docInkAdaptPassRatePct}** |`
        );
      }
      md.push('');
      md.push('| Sürüm | Ort. Kutu Kapsam (%) | Ort. Sabit-210 Mürekkep (%) | Ort. Adaptif Mürekkep (%) | Belge Kutu Kapsam %95 GA | Belge Adaptif Mürekkep %95 GA | Gereksiz Alan m=6 (%) | PII-Dışı Mürekkep Kaybı (%) |');
      md.push('|---|---:|---:|---:|---|---|---:|---:|');
      for (const ver of FROZEN_VERSIONS) {
        const v = tRep.versions[ver.key];
        md.push(
          `| ${v.label} | ${v.meanEntityBoxCovPct} | ${v.meanEntityInk210CovPct} | ${v.meanEntityInkAdaptCovPct} | ${v.docMeanBoxCovBoot.mean} [${v.docMeanBoxCovBoot.ci95[0]}, ${v.docMeanBoxCovBoot.ci95[1]}] | ${v.docMeanInkAdaptCovBoot.mean} [${v.docMeanInkAdaptCovBoot.ci95[0]}, ${v.docMeanInkAdaptCovBoot.ci95[1]}] | ${v.meanOverRedactedMargin6Pct} | ${v.meanNonPiiInkLossPct} |`
        );
      }
      md.push('');
    }

    fs.writeFileSync(path.join(OUT_DIR, 'summary.md'), `${md.join('\n')}\n`, 'utf8');
    console.log(`\nWP5 complete -> ${OUT_DIR}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
