import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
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
import { calcPrf, deduplicatePredictions, evaluateEntityLevelPii } from '../redaction_audit/audit_metrics.mjs';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { computeOcrProcessingDimensions, normalizeTesseractBlocks } = await importRepoModule('src/engines/ocrEngine.js');
const { detectPiiInOcrResult, detectPiiInText } = await importRepoModule('src/engines/piiDetector.js');
const { evaluatePiiDetection } = await importRepoModule('src/utils/piiMetrics.js');
const { DEFAULT_MAX_SCAN_EDGE, DEFAULT_SAFETY_SHRINK, orderQuadCorners } = await importRepoModule(
  'src/utils/scanGeometry.js'
);

const PROTOCOL_FREEZE = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/paper_upgrades/PROTOCOL_FREEZE.json'), 'utf8')
);
const FROZEN_SRC_TREE_SHA = PROTOCOL_FREEZE.engines['v2.2'].srcTreeSha;
const DATA_DIR = path.join(EXTERNAL_DIR, 'external_institutional_v2_2');
const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/external_validation');
const PRESIDIO_SCRIPT_DIR = path.join(REPO_ROOT, 'benchmarks/paper_upgrades/presidio_error');
const PRESIDIO_PY =
  process.env.WASMDOC_PRESIDIO_PY ||
  (fs.existsSync('/tmp/wasmdoc_presidio_venv/bin/python') ? '/tmp/wasmdoc_presidio_venv/bin/python' : 'python3');
const BOOTSTRAP_B = 20000;
const SEED = 20261217;

function sha256Text(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

function verifyFrozenSrcTree() {
  const treeSha = execFileSync('git', ['rev-parse', 'HEAD:src'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const dirtySrc = execFileSync('git', ['status', '--porcelain', '--', 'src/'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
  if (treeSha !== FROZEN_SRC_TREE_SHA || dirtySrc) {
    throw new Error(`Frozen src ihlali: expected=${FROZEN_SRC_TREE_SHA}, actual=${treeSha}, dirty='${dirtySrc}'`);
  }
  return { treeSha, frozenVerified: true };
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

function clusteredBootstrapF1(perDocRows, tpKey = 'tp', fpKey = 'fp', fnKey = 'fn') {
  const map = new Map();
  for (const r of perDocRows) {
    if (!map.has(r.baseDocId)) map.set(r.baseDocId, []);
    map.get(r.baseDocId).push(r);
  }
  const clusters = Array.from(map.values());
  const k = clusters.length;
  const rng = createRng(SEED);
  const f1s = new Float64Array(BOOTSTRAP_B);
  for (let b = 0; b < BOOTSTRAP_B; b += 1) {
    let tp = 0, fp = 0, fn = 0;
    for (let i = 0; i < k; i += 1) {
      for (const r of clusters[Math.floor(rng() * k)]) {
        tp += r[tpKey]; fp += r[fpKey]; fn += r[fnKey];
      }
    }
    f1s[b] = calcPrf(tp, fp, fn).f1Pct;
  }
  f1s.sort();
  return [Number(quantileSorted(f1s, 0.025).toFixed(2)), Number(quantileSorted(f1s, 0.975).toFixed(2))];
}

function pairedClusteredBootstrapDiff(perDocA, perDocB, tpKey, fpKey, fnKey) {
  const mapA = new Map();
  const mapB = new Map();
  for (const r of perDocA) {
    if (!mapA.has(r.baseDocId)) mapA.set(r.baseDocId, []);
    mapA.get(r.baseDocId).push(r);
  }
  for (const r of perDocB) {
    if (!mapB.has(r.baseDocId)) mapB.set(r.baseDocId, []);
    mapB.get(r.baseDocId).push(r);
  }
  const keys = Array.from(mapA.keys()).filter((k) => mapB.has(k));
  const k = keys.length;
  const clA = keys.map((key) => mapA.get(key));
  const clB = keys.map((key) => mapB.get(key));

  const calc = (rows) => {
    let tp = 0, fp = 0, fn = 0;
    for (const r of rows) { tp += r[tpKey]; fp += r[fpKey]; fn += r[fnKey]; }
    return calcPrf(tp, fp, fn).f1Pct;
  };
  const obsA = calc(perDocA);
  const obsB = calc(perDocB);
  const obsDelta = Number((obsA - obsB).toFixed(2));

  const rng = createRng(SEED);
  const deltas = new Float64Array(BOOTSTRAP_B);
  for (let b = 0; b < BOOTSTRAP_B; b += 1) {
    let tpA = 0, fpA = 0, fnA = 0;
    let tpB = 0, fpB = 0, fnB = 0;
    for (let i = 0; i < k; i += 1) {
      const idx = Math.floor(rng() * k);
      for (const r of clA[idx]) { tpA += r[tpKey]; fpA += r[fpKey]; fnA += r[fnKey]; }
      for (const r of clB[idx]) { tpB += r[tpKey]; fpB += r[fpKey]; fnB += r[fnKey]; }
    }
    deltas[b] = calcPrf(tpA, fpA, fnA).f1Pct - calcPrf(tpB, fpB, fnB).f1Pct;
  }
  deltas.sort();
  return {
    f1A: obsA,
    f1B: obsB,
    deltaPctPt: obsDelta,
    ci95: [Number(quantileSorted(deltas, 0.025).toFixed(2)), Number(quantileSorted(deltas, 0.975).toFixed(2))],
    includesZero: quantileSorted(deltas, 0.025) <= 0 && quantileSorted(deltas, 0.975) >= 0,
  };
}

function runPresidioOnSharedTexts(docsPayload, tmpDir) {
  const inJson = path.join(tmpDir, 'wp9_presidio_in.json');
  fs.writeFileSync(inJson, JSON.stringify(docsPayload), 'utf8');
  const py = `
import importlib.metadata, json, sys, time
import presidio_analyzer, spacy
sys.path.insert(0, sys.argv[1])
import eval_presidio_tr as ep

docs = json.loads(open(sys.argv[2], encoding="utf-8").read())

default_ae = ep.build_default_analyzer()
tr_regex_ae = ep.build_tr_custom_analyzer(with_checksum=False)
tr_checksum_ae = ep.build_tr_custom_analyzer(with_checksum=True)
tr_only_ents = [k for k in ep.TR_CUSTOM_ENTITY_MAP.keys() if k != "PERSON"]
tr_all_ents = list(ep.TR_CUSTOM_ENTITY_MAP.keys())

configs = [
    ("presidio_default_all", "Presidio Default (Tüm Yerleşik)", default_ae, None, ep.DEFAULT_ENTITY_MAP),
    ("presidio_default_kvkk", "Presidio Default (Yalnız KVKK Eşleşen)", default_ae, list(ep.DEFAULT_ENTITY_MAP.keys()), ep.DEFAULT_ENTITY_MAP),
    ("presidio_tr_regex_spacy", "Presidio + TR Regex + spaCy NER (Checksum Yok)", tr_regex_ae, tr_all_ents, ep.TR_CUSTOM_ENTITY_MAP),
    ("presidio_tr_regex_only", "Presidio + Yalnız TR Regex (Checksum Yok)", tr_regex_ae, tr_only_ents, ep.TR_CUSTOM_ENTITY_MAP),
    ("presidio_tr_regex_checksum", "Presidio + TR Regex + Checksum (OCR Tol. Yok)", tr_checksum_ae, tr_only_ents, ep.TR_CUSTOM_ENTITY_MAP),
    ("presidio_tr_regex_checksum_spacy", "Presidio + TR Regex + Checksum + spaCy NER", tr_checksum_ae, tr_all_ents, ep.TR_CUSTOM_ENTITY_MAP),
]

out = {"versions": {"presidio": importlib.metadata.version("presidio-analyzer"), "spacy": spacy.__version__, "spacyModel": "en_core_web_lg"}, "systems": {}}
for cid, label, ae, ents, emap in configs:
    ae.analyze(text=docs[0]["ocrText"], language="en", entities=ents, score_threshold=0.5)
    per_doc = []
    for d in docs:
        text = d["ocrText"]
        t0 = time.perf_counter()
        raw = ae.analyze(text=text, language="en", entities=ents, score_threshold=0.5)
        dt_ms = (time.perf_counter() - t0) * 1000.0
        cands = []
        for r in raw:
            mapped = emap.get(r.entity_type, f"OTHER:{r.entity_type}")
            cands.append({
                "category": mapped,
                "rawEntityType": r.entity_type,
                "value": text[r.start:r.end].strip(),
                "start": r.start,
                "end": r.end,
                "score": round(float(r.score), 3),
            })
        resolved = ep.resolve_overlaps_presidio(cands)
        per_doc.append({
            "id": d["id"],
            "baseDocId": d["baseDocId"],
            "latencyMs": round(dt_ms, 3),
            "preds": [{"category": p["category"], "value": p["value"]} for p in resolved],
        })
    out["systems"][cid] = {"id": cid, "label": label, "perDoc": per_doc}
print(json.dumps(out))
`;
  const stdout = execFileSync(PRESIDIO_PY, ['-c', py, PRESIDIO_SCRIPT_DIR, inJson], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  fs.rmSync(inJson, { force: true });
  return JSON.parse(stdout);
}

function scoreSystemPreds(docs, predsByDocId, latenciesByDocId) {
  let entTp = 0, entFp = 0, entFn = 0;
  let strTp = 0, strFp = 0, strFn = 0;
  let negCtrlFp = 0;
  let negDocsWithFp = 0;
  let negDocs = 0;
  const perDoc = [];
  const catStats = new Map();
  const ensureCat = (c) => {
    if (!catStats.has(c)) catStats.set(c, { tp: 0, fp: 0, fn: 0 });
    return catStats.get(c);
  };

  for (const doc of docs) {
    const rawPreds = predsByDocId.get(doc.id) || [];
    const dedup = deduplicatePredictions(rawPreds);
    const ent = evaluateEntityLevelPii(doc.gtPii, dedup);
    const strict = evaluatePiiDetection(doc.gtPii, dedup, {
      totalNonPiiTokens: Math.max(1, (doc.wordCount || 100) - doc.gtPii.length),
    });

    entTp += ent.tp; entFp += ent.fp; entFn += ent.fn;
    strTp += strict.tp; strFp += strict.fp; strFn += strict.fn;
    if (doc.gtPii.length === 0) {
      negDocs += 1;
      negCtrlFp += dedup.length;
      if (dedup.length > 0) negDocsWithFp += 1;
    }

    doc.gtPii.forEach((g, idx) => {
      const s = ensureCat(g.category);
      if (ent.matchedGtIndices.has(idx)) s.tp += 1;
      else s.fn += 1;
    });
    for (const fp of ent.falsePositives) {
      ensureCat(fp.category).fp += 1;
    }

    perDoc.push({
      id: doc.id,
      baseDocId: doc.baseDocId,
      gt: doc.gtPii.length,
      categories: [...new Set([...doc.gtPii,...dedup].map(p => p.category))].sort().map(category => {
        const g = doc.gtPii.filter(p => p.category === category);
        const p = dedup.filter(p => p.category === category);
        const {tp,fp,fn} = evaluateEntityLevelPii(g, p);
        const st = evaluatePiiDetection(g, p);
        return {category, tp, fp, fn, strictTp: st.tp, strictFp: st.fp, strictFn: st.fn};
      }),
      tp: ent.tp,
      fp: ent.fp,
      fn: ent.fn,
      strictTp: strict.tp,
      strictFp: strict.fp,
      strictFn: strict.fn,
      latencyMs: latenciesByDocId.get(doc.id) || 0,
    });
  }

  const lats = perDoc.map((d) => d.latencyMs);
  const meanLat = Number((lats.reduce((a, b) => a + b, 0) / Math.max(1, lats.length)).toFixed(3));
  const entityPrf = calcPrf(entTp, entFp, entFn);
  const strictPrf = calcPrf(strTp, strFp, strFn);
  const entityF1Ci95 = clusteredBootstrapF1(perDoc, 'tp', 'fp', 'fn');
  const strictF1Ci95 = clusteredBootstrapF1(perDoc, 'strictTp', 'strictFp', 'strictFn');

  const byCategory = {};
  for (const [cat, c] of Array.from(catStats.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    byCategory[cat] = calcPrf(c.tp, c.fp, c.fn);
  }

  return {
    entityLevel: { ...entityPrf, f1Ci95: entityF1Ci95 },
    strictLevel: { ...strictPrf, f1Ci95: strictF1Ci95 },
    negativeControl: { docs: negDocs, docsWithFp: negDocsWithFp, totalFp: negCtrlFp },
    meanLatencyMs: meanLat,
    byCategory,
    perDoc,
  };
}

async function main() {
  const freezeInfo = verifyFrozenSrcTree();
  const probe = detectPiiInText('E-posta: deneme@example.org', { includeContextual: true });
  if (!Array.isArray(probe) || !probe.some(p => p.category === 'EMAIL' && p.value === 'deneme@example.org')) {
    throw new Error('Metin kolu bilinen e-postayı bulamadı');
  }
  ensureDir(OUT_DIR);

  const gtManifest = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ground_truth.json'), 'utf8'));
  const baselineRes = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'external_validation_results.json'), 'utf8'));
  const baselineById = new Map(baselineRes.captures.map((c) => [c.id, c]));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-wp9-presidio-'));
  const cv = await loadLocalOpenCv();
  const worker = await createWorker('tur', 1, {
    langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
    cacheMethod: 'none',
    gzip: true,
  });

  const sharedDocs = [];
  const wasmGeomPreds = new Map();
  const wasmGeomLats = new Map();
  const wasmTextPreds = new Map();
  const wasmTextLats = new Map();
  const parityMismatches = [];

  try {
    let idx = 0;
    for (const docSpec of gtManifest.documents || []) {
      const gtPii = Array.isArray(docSpec.pii) ? docSpec.pii : [];
      for (const cap of docSpec.captures || []) {
        idx += 1;
        const imgPath = path.join(DATA_DIR, cap.imageFile);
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

        const t0 = performance.now();
        const geomRes = detectPiiInOcrResult(ocrObj, { includeContextual: true });
        const dtGeom = performance.now() - t0;

        const t1 = performance.now();
        const txtRes = detectPiiInText(norm.text, { includeContextual: true });
        const dtTxt = performance.now() - t1;

        const gPreds = (geomRes.findings || []).map((f) => ({ category: f.category, value: f.value }));
        if (!Array.isArray(txtRes)) throw new TypeError('detectPiiInText bir dizi döndürmeli');
        const tPreds = txtRes.map((f) => ({ category: f.category, value: f.value }));
        wasmGeomPreds.set(cap.id, gPreds);
        wasmGeomLats.set(cap.id, dtGeom);
        wasmTextPreds.set(cap.id, tPreds);
        wasmTextLats.set(cap.id, dtTxt);

        const entCheck = evaluateEntityLevelPii(gtPii, deduplicatePredictions(gPreds));
        const base = baselineById.get(cap.id);
        if (!base || base.entTp !== entCheck.tp || base.entFp !== entCheck.fp || base.entFn !== entCheck.fn) {
          parityMismatches.push({ id: cap.id, base: [base?.entTp, base?.entFp, base?.entFn], run: [entCheck.tp, entCheck.fp, entCheck.fn] });
        }

        sharedDocs.push({
          id: cap.id,
          baseDocId: docSpec.baseTemplateId,
          gtPii,
          wordCount: norm.words.length,
          ocrText: norm.text,
        });

        fs.rmSync(unredactedPng, { force: true });
        fs.rmSync(ocrInPng, { force: true });
        if (idx % 25 === 0) console.log(`  [OCR ${idx}/100] tamamlandı...`);
      }
    }

    const sharedOcrSha256 = sha256Text(
      JSON.stringify(sharedDocs.map((d) => ({ id: d.id, ocrText: d.ocrText })))
    );

    console.log(`  Ortak WP9 v2.2 OCR SHA-256: ${sharedOcrSha256} (parite farkı=${parityMismatches.length}/100)`);
    console.log(`  Presidio (6 konfigürasyon) koşuluyor (${PRESIDIO_PY})...`);

    const presidioRaw = runPresidioOnSharedTexts(
      sharedDocs.map((d) => ({ id: d.id, baseDocId: d.baseDocId, ocrText: d.ocrText })),
      tmpDir
    );

    const systemOrder = [
      'presidio_default_all',
      'presidio_default_kvkk',
      'presidio_tr_regex_spacy',
      'presidio_tr_regex_only',
      'presidio_tr_regex_checksum',
      'presidio_tr_regex_checksum_spacy',
    ];

    const scoredSystems = [];
    const perDocBySys = new Map();

    for (const sid of systemOrder) {
      const sObj = presidioRaw.systems[sid];
      const pMap = new Map(sObj.perDoc.map((r) => [r.id, r.preds]));
      const lMap = new Map(sObj.perDoc.map((r) => [r.id, r.latencyMs]));
      const scored = scoreSystemPreds(sharedDocs, pMap, lMap);
      perDocBySys.set(sid, scored.perDoc);
      scoredSystems.push({
        id: sid,
        label: sObj.label,
        networkAudit: null,
        entityLevel: scored.entityLevel,
        strictLevel: scored.strictLevel,
        negativeControl: scored.negativeControl,
        meanLatencyMs: scored.meanLatencyMs,
        byCategory: scored.byCategory,
      });
    }

    const wasmGeomScored = scoreSystemPreds(sharedDocs, wasmGeomPreds, wasmGeomLats);
    const wasmTextScored = scoreSystemPreds(sharedDocs, wasmTextPreds, wasmTextLats);
    perDocBySys.set('wasmdoc_v2_2', wasmGeomScored.perDoc);
    perDocBySys.set('wasmdoc_v2_2_text_only', wasmTextScored.perDoc);

    scoredSystems.push({
      id: 'wasmdoc_v2_2',
      label: 'WasmDoc v2.2 PII Motoru (c203c24)',
      networkAudit: null,
      entityLevel: wasmGeomScored.entityLevel,
      strictLevel: wasmGeomScored.strictLevel,
      negativeControl: wasmGeomScored.negativeControl,
      meanLatencyMs: wasmGeomScored.meanLatencyMs,
      byCategory: wasmGeomScored.byCategory,
    });

    const pairedDiffs = {
      v22_minus_presidio_tr_checksum: {
        entityF1: pairedClusteredBootstrapDiff(perDocBySys.get('wasmdoc_v2_2'), perDocBySys.get('presidio_tr_regex_checksum'), 'tp', 'fp', 'fn'),
        strictF1: pairedClusteredBootstrapDiff(perDocBySys.get('wasmdoc_v2_2'), perDocBySys.get('presidio_tr_regex_checksum'), 'strictTp', 'strictFp', 'strictFn'),
      },
      v22_minus_presidio_tr_checksum_spacy: {
        entityF1: pairedClusteredBootstrapDiff(perDocBySys.get('wasmdoc_v2_2'), perDocBySys.get('presidio_tr_regex_checksum_spacy'), 'tp', 'fp', 'fn'),
        strictF1: pairedClusteredBootstrapDiff(perDocBySys.get('wasmdoc_v2_2'), perDocBySys.get('presidio_tr_regex_checksum_spacy'), 'strictTp', 'strictFp', 'strictFn'),
      },
      v22_minus_presidio_tr_spacy: {
        entityF1: pairedClusteredBootstrapDiff(perDocBySys.get('wasmdoc_v2_2'), perDocBySys.get('presidio_tr_regex_spacy'), 'tp', 'fp', 'fn'),
        strictF1: pairedClusteredBootstrapDiff(perDocBySys.get('wasmdoc_v2_2'), perDocBySys.get('presidio_tr_regex_spacy'), 'strictTp', 'strictFp', 'strictFn'),
      },
    };

    // Store counts, never the OCR corpus. Compare each class for each capture.
    const textDiff = wasmGeomScored.perDoc.filter(({id,categories}, i) => {
      const text = wasmTextScored.perDoc[i];
      return id !== text.id || JSON.stringify(categories) !== JSON.stringify(text.categories);
    }).map(r => r.id);
    if (parityMismatches.length || textDiff.length || !wasmTextScored.entityLevel.tp) {
      throw new Error('WP9 parite hatası: ' + JSON.stringify({parityMismatches, textDiff}));
    }
    const countRows = [...perDocBySys].flatMap(([system, rows]) => rows.flatMap(({id,categories}) =>
      (categories.length ? categories : [{category:'',tp:0,fp:0,fn:0,strictTp:0,strictFp:0,strictFn:0}])
        .map(row => ({system,id,...row}))));
    writeCsv(path.join(OUT_DIR, 'wp9_counts_by_capture.csv'), Object.keys(countRows[0]), countRows);
    const output = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      freezeVerification: freezeInfo,
      versions: presidioRaw.versions,
      dataset: {
        name: 'WasmDoc-External-Institutional-v2.2 (WP9)',
        captures: sharedDocs.length,
        uniqueTemplates: new Set(sharedDocs.map((d) => d.baseDocId)).size,
        totalGtPii: sharedDocs.reduce((s, d) => s + d.gtPii.length, 0),
      },
      sharedOcrCorpusSha256: sharedOcrSha256,
      parityVsWp9Baseline: { mismatches: parityMismatches.length, details: parityMismatches },
      v22TextOnlyParity: {
        comparedCaptures: sharedDocs.length,
        countMismatches: textDiff,
        textOnlyEntity: wasmTextScored.entityLevel,
        textOnlyStrict: wasmTextScored.strictLevel,
        textOnlyNegControl: wasmTextScored.negativeControl,
      },
      bootstrap: { iterations: BOOTSTRAP_B, seed: SEED, clusterUnit: 'baseTemplateId (50 templates)' },
      systems: scoredSystems,
      pairedDiffs,
    };

    fs.writeFileSync(path.join(OUT_DIR, 'wp9_presidio_common_ocr.json'), JSON.stringify(output, null, 2), 'utf8');

    const csvRows = scoredSystems.map((s) => ({
      systemId: s.id,
      label: s.label,
      networkAudit: "not_measured",
      entTp: s.entityLevel.tp,
      entFp: s.entityLevel.fp,
      entFn: s.entityLevel.fn,
      entPrecisionPct: s.entityLevel.precisionPct,
      entRecallPct: s.entityLevel.recallPct,
      entF1Pct: s.entityLevel.f1Pct,
      entF1CiLow: s.entityLevel.f1Ci95[0],
      entF1CiHigh: s.entityLevel.f1Ci95[1],
      strictF1Pct: s.strictLevel.f1Pct,
      negControlDocsWithFp: s.negativeControl.docsWithFp,
      negControlTotalFp: s.negativeControl.totalFp,
      personRecallPct: s.byCategory.PERSON?.recallPct ?? 0,
      personPrecisionPct: s.byCategory.PERSON?.precisionPct ?? 0,
      personF1Pct: s.byCategory.PERSON?.f1Pct ?? 0,
      meanLatencyMs: s.meanLatencyMs,
    }));
    writeCsv(path.join(OUT_DIR, 'wp9_presidio_common_ocr.csv'), Object.keys(csvRows[0]), csvRows);

    console.log('\n=== WP9 ORTAK-OCR PRESIDIO VS WASMDOC v2.2 SONUÇLARI (100 FOTO · 50 ŞABLON) ===');
    for (const s of scoredSystems) {
      const p = s.byCategory.PERSON || { precisionPct: 0, recallPct: 0, f1Pct: 0, tp: 0, fp: 0, fn: 0 };
      console.log(
        `${s.label.padEnd(48)} | TP=${String(s.entityLevel.tp).padStart(3)} FP=${String(s.entityLevel.fp).padStart(4)} FN=${String(s.entityLevel.fn).padStart(3)} | ` +
          `P=${String(s.entityLevel.precisionPct).padStart(5)}% R=${String(s.entityLevel.recallPct).padStart(5)}% F1=${String(s.entityLevel.f1Pct).padStart(5)}% [${s.entityLevel.f1Ci95[0]}, ${s.entityLevel.f1Ci95[1]}] | ` +
          `NegFP=${s.negativeControl.totalFp} (${s.negativeControl.docsWithFp}/20) | PERSON R=${p.recallPct}% P=${p.precisionPct}% F1=${p.f1Pct}%`
      );
    }
    console.log('\nPaired Diffs (v2.2 minus Presidio, B=20000, 50 clusters):');
    console.log(JSON.stringify(pairedDiffs, null, 2));
  } finally {
    await Promise.race([worker.terminate().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
