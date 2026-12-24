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
  buildRedactionBinaryMask,
  calcPrf,
  checkExternalOcrEntityLeak,
  computeEntityVisualCoverage,
  computeInkWeightedVisualCoverage,
  deduplicatePredictions,
  evaluateEntityLevelPii,
} from '../redaction_audit/audit_metrics.mjs';

const normalizeTrLower = (s) => String(s || '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
const normalizeAlnum = (s) => normalizeTrLower(s).replace(/[^a-z0-9çğıöşü]/g, '');
const normalizeDigits = (s) => String(s || '').replace(/\D/g, '');
import {
  PII_ABLATION_VARIANTS,
  detectPiiInOcrResultAblated,
} from '../pii_ablation/pii_ablation_engine.mjs';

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
const { DEFAULT_MAX_SCAN_EDGE, DEFAULT_SAFETY_SHRINK, orderQuadCorners } = await importRepoModule(
  'src/utils/scanGeometry.js'
);

const PROTOCOL_FREEZE = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/paper_upgrades/PROTOCOL_FREEZE.json'), 'utf8')
);
const FROZEN_SRC_TREE_SHA = PROTOCOL_FREEZE.engines['v2.2'].srcTreeSha;
const DATA_DIR = path.join(EXTERNAL_DIR, 'external_institutional_v2_2');
const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/external_validation');
// Only local review copies, never part of the public evidence package.
const reviewDir = path.join(DATA_DIR, 'private_review');
const SEED = 20261217;
const BOOTSTRAP_B = 5000;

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
im.save(out_path := sys.argv[4], format="PNG", compress_level=1)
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

function logFact(n) {
  let s = 0;
  for (let i = 2; i <= n; i += 1) s += Math.log(i);
  return s;
}

function exactMcNemar(binA, binB) {
  let n00 = 0, n01 = 0, n10 = 0, n11 = 0;
  for (let i = 0; i < binA.length; i += 1) {
    const a = binA[i] ? 1 : 0;
    const b = binB[i] ? 1 : 0;
    if (a === 0 && b === 0) n00 += 1;
    else if (a === 0 && b === 1) n01 += 1;
    else if (a === 1 && b === 0) n10 += 1;
    else n11 += 1;
  }
  const disc = n01 + n10;
  let p = 1.0;
  if (disc > 0) {
    const k = Math.min(n01, n10);
    const lfN = logFact(disc);
    let tail = 0;
    for (let i = 0; i <= k; i += 1) {
      tail += Math.exp(lfN - logFact(i) - logFact(disc - i) - disc * Math.LN2);
    }
    p = Math.min(1, 2 * tail);
  }
  return { n: binA.length, n00, improved: n01, worsened: n10, n11, pExact: Number(p.toFixed(8)) };
}

function checkValueInWasmOcr(ocrText, category, value) {
  const txtNorm = normalizeTrLower(ocrText || '');
  const txtAlnum = normalizeAlnum(ocrText || '');
  const txtDigits = normalizeDigits(ocrText || '');
  const valNorm = normalizeTrLower(value || '');
  const valAlnum = normalizeAlnum(value || '');
  const valDigits = normalizeDigits(value || '');

  if (['TCKN', 'VKN', 'PHONE', 'CREDIT_CARD', 'BIRTH_DATE'].includes(category)) {
    if (valDigits.length >= 6 && txtDigits.includes(valDigits)) return 'exact_digits';
    if (category === 'PHONE' && valDigits.length >= 10 && txtDigits.includes(valDigits.slice(-10))) return 'exact_digits';
    if (category === 'CREDIT_CARD' && valDigits.length >= 12) {
      // Check if digits appear separated with spaces/boxes
      const chunks = [valDigits.slice(0, 4), valDigits.slice(4, 8), valDigits.slice(8, 12), valDigits.slice(12, 16)];
      const hits = chunks.filter((c) => c && txtDigits.includes(c)).length;
      if (hits >= 3) return 'fragmented_digits';
    }
    return 'missing_or_corrupt';
  }
  if (category === 'IBAN') {
    if (valAlnum.length >= 20 && txtAlnum.includes(valAlnum)) return 'exact_alnum';
    const digitsOnly = valDigits;
    if (digitsOnly.length >= 20 && txtDigits.includes(digitsOnly)) return 'missing_tr_prefix';
    return 'missing_or_corrupt';
  }
  if (category === 'EMAIL') {
    if (txtNorm.includes(valNorm)) return 'exact_text';
    const [user, dom] = valNorm.split('@');
    if (user && dom && txtNorm.includes(user) && txtNorm.includes(dom)) return 'split_at_or_space';
    if (user && txtNorm.includes(user)) return 'partial_email';
    return 'missing_or_corrupt';
  }
  if (category === 'PERSON') {
    if (txtNorm.includes(valNorm)) return 'exact_text';
    const parts = valNorm.split(/\s+/).filter((p) => p.length >= 2);
    const hits = parts.filter((p) => txtNorm.includes(p)).length;
    if (parts.length >= 2 && hits === parts.length) return 'split_across_lines';
    if (hits >= 1) return 'partial_name';
    return 'missing_or_corrupt';
  }
  if (category === 'ADDRESS') {
    const tokens = valNorm.split(/[\s,.:/;-]+/).filter((t) => t.length >= 3);
    const hits = tokens.filter((t) => txtNorm.includes(t)).length;
    const ratio = tokens.length ? hits / tokens.length : 0;
    if (ratio >= 0.75) return 'exact_or_high_overlap';
    if (ratio >= 0.4) return 'partial_address';
    return 'missing_or_corrupt';
  }
  return txtNorm.includes(valNorm) ? 'exact_text' : 'missing_or_corrupt';
}

function findOcrContextLine(lines, text) {
  const needle = normalizeTrLower(text || '');
  const needleDigits = normalizeDigits(text || '');
  for (let i = 0; i < (lines || []).length; i += 1) {
    const lt = lines[i].text || '';
    const ln = normalizeTrLower(lt);
    if ((needle.length >= 3 && ln.includes(needle)) || (needleDigits.length >= 6 && normalizeDigits(lt).includes(needleDigits))) {
      const prev = i > 0 ? lines[i - 1].text : '';
      return `${prev ? `[prev] ${prev} | ` : ''}${lt}`.slice(0, 220);
    }
  }
  // Try first word
  const firstWord = needle.split(/\s+/).find((w) => w.length >= 3);
  if (firstWord) {
    for (let i = 0; i < (lines || []).length; i += 1) {
      const lt = lines[i].text || '';
      if (normalizeTrLower(lt).includes(firstWord)) {
        const prev = i > 0 ? lines[i - 1].text : '';
        return `${prev ? `[prev] ${prev} | ` : ''}${lt}`.slice(0, 220);
      }
    }
  }
  return '';
}

function classifyFpSource(fp, docSpec, contextLine) {
  const ctx = normalizeTrLower(contextLine || '');
  const val = normalizeTrLower(fp.value || '');
  const digits = normalizeDigits(fp.value || '');

  // 1. Real GT entity caught under wrong category or partial span
  if (val.includes('example.org') || val.includes('bulut mah.')) {
    return 'gt_category_or_span_mismatch';
  }
  for (const gt of docSpec.pii || []) {
    const gtNorm = normalizeTrLower(gt.value);
    const gtDig = normalizeDigits(gt.value);
    if ((val.length >= 4 && (gtNorm.includes(val) || val.includes(gtNorm))) ||
        (digits.length >= 6 && gtDig.length >= 6 && (gtDig.includes(digits) || digits.includes(gtDig)))) {
      return 'gt_category_or_span_mismatch';
    }
  }
  // 2. Pre-printed institutional contact/tax/address/street metadata
  if (fp.category === 'PHONE' && !digits.includes('500000')) {
    return 'institutional_printed_metadata';
  }
  if (fp.category === 'VKN') {
    return 'institutional_printed_metadata';
  }
  if (/(fibabanka|anb\.com\.tr|peple\.com\.tr|anbsigorta|albaraka|bakanlığı|valikonağı|geynun ali kamu|büyükdeniz)/.test(val)) {
    return 'institutional_printed_metadata';
  }
  if (fp.category === 'EMAIL' && !val.includes('example.org') && /@(?!example\.org)/.test(val)) {
    return 'institutional_printed_metadata';
  }
  // 3. Form labels / bilingual headers / empty template labels
  if (/(surname|sumame|abone sahibi|anne ad|görev yaptığı|is adresi|iş adresi)/.test(val) || val.includes('mah.\nsok.')) {
    return 'form_label_or_bilingual_header';
  }
  if (fp.category === 'BIRTH_DATE' && /(yayın|revizyon|tarih|yürürlük|form|doküman|onay|belge|dönem)/.test(ctx)) {
    return 'form_label_or_bilingual_header';
  }
  return 'other_false_positive';
}

function classifyFnRootCause(ent, ocrStatus, docSpec, regOccs, contextLine) {
  const cat = ent.category;
  const maxParts = Math.max(1, ...((ent.occurrences || []).map((o) => (o.parts || []).length)));

  // (a) Geometry crop?
  if (regOccs.some((o) => o.parts.some((p) => p.clipped))) {
    return 'd_geometry_crop';
  }
  // (b) Split-box / multi-part printed field (e.g. 16-box card, split @ email, split GG/AA/YYYY)
  if (maxParts > 1 && ['missing_or_corrupt', 'fragmented_digits', 'split_at_or_space'].includes(ocrStatus)) {
    return 'c_split_box_or_table_layout';
  }
  if (ocrStatus === 'missing_tr_prefix') {
    return 'c_split_box_or_table_layout';
  }
  if (ocrStatus === 'split_at_or_space') {
    return 'c_split_box_or_table_layout';
  }
  // (c) OCR character/line loss (not present in WasmDoc Tesseract.js text)
  if (['missing_or_corrupt', 'partial_email', 'partial_name', 'partial_address'].includes(ocrStatus)) {
    return 'b_ocr_character_or_line_loss';
  }
  // (d) Text IS present in WasmDoc OCR output! Why did the detector miss it?
  if (['PERSON', 'ADDRESS', 'BIRTH_DATE', 'VKN'].includes(cat)) {
    if (ocrStatus === 'split_across_lines') return 'c_split_box_or_table_layout';
    return 'a_unseen_label_or_dictionary_gap';
  }
  if (cat === 'CREDIT_CARD' || cat === 'IBAN' || cat === 'TCKN' || cat === 'PHONE' || cat === 'EMAIL') {
    return 'c_split_box_or_table_layout';
  }
  return 'a_unseen_label_or_dictionary_gap';
}

async function main() {
  const freezeInfo = verifyFrozenSrcTree();
  ensureDir(OUT_DIR);
  ensureDir(reviewDir);

  const gtManifest = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ground_truth.json'), 'utf8'));
  const regManifest = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'registration.json'), 'utf8'));
  const baselineRes = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'external_validation_results.json'), 'utf8'));
  const baselineById = new Map(baselineRes.captures.map((c) => [c.id, c]));
  const regById = new Map(regManifest.rows.map((r) => [r.id, r]));

  const varFull = PII_ABLATION_VARIANTS.find((v) => v.id === 'A5_full_v2_2');
  const varNoProp = PII_ABLATION_VARIANTS.find((v) => v.id === 'LOO_no_person_propagation');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-wp9-diag-'));
  const cv = await loadLocalOpenCv();
  const worker = await createWorker('tur', 1, {
    langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
    cacheMethod: 'none',
    gzip: true,
  });

  const parityMismatches = [];
  const warpSizeMismatches = [];
  const fpDetails = [];
  const fnDetails = [];
  const entityAuditRows = [];
  const occurrenceRows = [];
  const captureVisualRows = [];
  const multiPersonCapRows = [];

  try {
    let idx = 0;
    for (const docSpec of gtManifest.documents || []) {
      const gtPii = Array.isArray(docSpec.pii) ? docSpec.pii : [];
      const hardNegs = Array.isArray(docSpec.hardNegatives) ? docSpec.hardNegatives : [];
      const hasMultiPerson = gtPii.some((e) => e.category === 'PERSON' && (e.occurrences || []).length > 1);

      for (const cap of docSpec.captures || []) {
        idx += 1;
        const imgPath = path.join(DATA_DIR, cap.imageFile);
        const regRow = regById.get(cap.id);
        if (!regRow) throw new Error(`registration.json icinde kayit yok: ${cap.id}`);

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
        if (regRow.work.size[0] !== workW || regRow.work.size[1] !== workH) {
          warpSizeMismatches.push({ id: cap.id, regSize: regRow.work.size, runSize: [workW, workH] });
        }

        const unredactedRgba = new Uint8ClampedArray(warped.rgba);
        const unredactedPng = path.join(tmpDir, `${cap.id}_unredacted.png`);
        writeRgbaToPngFile(unredactedRgba, workW, workH, unredactedPng);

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

        const piiRes = detectPiiInOcrResult(ocrObj, { includeContextual: true });
        const findings = piiRes.findings || [];
        const dedupPreds = deduplicatePredictions(findings);
        const entEval = evaluateEntityLevelPii(gtPii, dedupPreds);

        // Verify exact parity with external_validation_results.json
        const base = baselineById.get(cap.id);
        if (!base || base.entTp !== entEval.tp || base.entFp !== entEval.fp || base.entFn !== entEval.fn) {
          parityMismatches.push({ id: cap.id, base: base ? [base.entTp, base.entFp, base.entFn] : null, diag: [entEval.tp, entEval.fp, entEval.fn] });
        }

        // Build full v2.2 redaction mask & pixel-verified redacted image
        const rawBoxes = collectPageRedactionBoxes(findings, 1);
        const scaledBoxes = scaleBoxesToDimensions(rawBoxes, ocrDims.width, ocrDims.height, workW, workH);
        const { mask: redMask } = buildRedactionBinaryMask(workW, workH, scaledBoxes, { paddingPx: 3 });
        const redactedRgba = new Uint8ClampedArray(unredactedRgba);
        applyRedactionsToRgbaBuffer(redactedRgba, workW, workH, scaledBoxes, { style: 'black', paddingPx: 3 });

        // Also run LOO_no_person_propagation on identical OCR for multi-PERSON templates
        let redMaskNoProp = null;
        if (hasMultiPerson) {
          const noPropFindings = detectPiiInOcrResultAblated(ocrObj, varNoProp.flags).findings || [];
          const noPropBoxes = scaleBoxesToDimensions(
            collectPageRedactionBoxes(noPropFindings, 1),
            ocrDims.width,
            ocrDims.height,
            workW,
            workH
          );
          redMaskNoProp = buildRedactionBinaryMask(workW, workH, noPropBoxes, { paddingPx: 3 }).mask;
        }

        // External Tesseract 5.5.5 pre/post per entity
        const redactedPng = path.join(tmpDir, `${cap.id}_redacted.png`);
        writeRgbaToPngFile(redactedRgba, workW, workH, redactedPng);
        for (const [label, src] of [['before', unredactedPng], ['after', redactedPng]]) {
          fs.copyFileSync(src, path.join(reviewDir, `${cap.id}_${label}.png`));
        }
        const [prePsm3, prePsm6, postPsm3, postPsm6] = await Promise.all([
          runExternalTesseract(unredactedPng, 3),
          runExternalTesseract(unredactedPng, 6),
          runExternalTesseract(redactedPng, 3),
          runExternalTesseract(redactedPng, 6),
        ]);
        const preCombined = `${prePsm3}\n${prePsm6}`;
        const postCombined = `${postPsm3}\n${postPsm6}`;

        // Group registered warped fields by entityId
        const regFieldsByEnt = new Map();
        for (const f of regRow.work.fields || []) {
          if (!regFieldsByEnt.has(f.entityId)) regFieldsByEnt.set(f.entityId, []);
          regFieldsByEnt.get(f.entityId).push(f);
        }

        // Record every FP directly from evaluateEntityLevelPii (exact parity)
        for (const fp of entEval.falsePositives) {
          const ctx = findOcrContextLine(norm.lines, fp.value);
          const fpClass = classifyFpSource(fp, docSpec, ctx);
          fpDetails.push({
            captureId: cap.id,
            baseTemplateId: docSpec.baseTemplateId,
            institutionCategory: docSpec.institutionCategory,
            device: cap.device,
            condition: cap.condition,
            isNegativeControl: docSpec.isNegativeControl ? 1 : 0,
            category: fp.category,
            matchedText: fp.value,
            fpClass,
            ocrContext: ctx,
          });
        }

        // Per-entity and per-occurrence visual coverage + FN root cause
        let capEntBoxCovSum = 0;
        let capEntInkCovSum = 0;
        let capEntBoxPass95 = 0;
        let capEntInkPass95 = 0;
        let capBlackVerified = 0;
        let capCoveredPxTotal = 0;

        let multiPersonOccsWith = 0;
        let multiPersonOccsWithout = 0;
        let multiPersonOccsTotal = 0;

        for (let gi = 0; gi < gtPii.length; gi += 1) {
          const ent = gtPii[gi];
          const isMatched = entEval.matchedGtIndices.has(gi);
          const regOccs = regFieldsByEnt.get(ent.entityId) || [];
          const allPolys = regOccs.flatMap((o) => (o.parts || []).map((p) => p.polygon));

          const boxCov = computeEntityVisualCoverage(allPolys, workW, workH, redMask, redactedRgba);
          const inkCov = computeInkWeightedVisualCoverage(allPolys, workW, workH, redMask, unredactedRgba);

          capEntBoxCovSum += boxCov.coveragePct;
          capEntInkCovSum += inkCov.coveragePct;
          if (boxCov.coveragePct >= 95) capEntBoxPass95 += 1;
          if (inkCov.coveragePct >= 95) capEntInkPass95 += 1;
          capBlackVerified += boxCov.verifiedBlackPixels;
          capCoveredPxTotal += boxCov.coveredPixels;

          const preL = checkExternalOcrEntityLeak(preCombined, ent, { hardNegatives: hardNegs });
          const postL = checkExternalOcrEntityLeak(postCombined, ent, { hardNegatives: hardNegs });
          const wasmOcrStatus = checkValueInWasmOcr(norm.text, ent.category, ent.value);

          entityAuditRows.push({
            captureId: cap.id,
            baseTemplateId: docSpec.baseTemplateId,
            institutionCategory: docSpec.institutionCategory,
            device: cap.device,
            condition: cap.condition,
            entityId: ent.entityId,
            category: ent.category,
            value: ent.value,
            numOccurrences: regOccs.length,
            detected: isMatched ? 1 : 0,
            boxCoveragePct: boxCov.coveragePct,
            inkCoveragePct: inkCov.coveragePct,
            boxPass95: boxCov.coveragePct >= 95 ? 1 : 0,
            inkPass95: inkCov.coveragePct >= 95 ? 1 : 0,
            preExtOcrStatus: preL.status,
            postExtOcrStatus: postL.status,
            wasmOcrStatus,
          });

          if (!isMatched) {
            const ctx = findOcrContextLine(norm.lines, ent.value);
            const rootCause = classifyFnRootCause(ent, wasmOcrStatus, docSpec, regOccs, ctx);
            fnDetails.push({
              captureId: cap.id,
              baseTemplateId: docSpec.baseTemplateId,
              institutionCategory: docSpec.institutionCategory,
              device: cap.device,
              condition: cap.condition,
              entityId: ent.entityId,
              category: ent.category,
              value: ent.value,
              preExtOcrStatus: preL.status,
              postExtOcrStatus: postL.status,
              wasmOcrStatus,
              boxCoveragePct: boxCov.coveragePct,
              rootCause,
              ocrContext: ctx,
            });
          }

          // Occurrence-level visual coverage
          for (const occ of regOccs) {
            const occPolys = (occ.parts || []).map((p) => p.polygon);
            const oBox = computeEntityVisualCoverage(occPolys, workW, workH, redMask, redactedRgba);
            const oInk = computeInkWeightedVisualCoverage(occPolys, workW, workH, redMask, unredactedRgba);
            let oBoxNoProp = null;
            let oInkNoProp = null;
            if (hasMultiPerson && ent.category === 'PERSON' && regOccs.length > 1 && redMaskNoProp) {
              oBoxNoProp = computeEntityVisualCoverage(occPolys, workW, workH, redMaskNoProp);
              oInkNoProp = computeInkWeightedVisualCoverage(occPolys, workW, workH, redMaskNoProp, unredactedRgba);
              multiPersonOccsTotal += 1;
              if (oBox.coveragePct >= 95) multiPersonOccsWith += 1;
              if (oBoxNoProp.coveragePct >= 95) multiPersonOccsWithout += 1;
            }
            occurrenceRows.push({
              captureId: cap.id,
              baseTemplateId: docSpec.baseTemplateId,
              institutionCategory: docSpec.institutionCategory,
              device: cap.device,
              condition: cap.condition,
              entityId: ent.entityId,
              fieldId: occ.fieldId,
              category: ent.category,
              isMultiPersonEntity: ent.category === 'PERSON' && regOccs.length > 1 ? 1 : 0,
              partsCount: (occ.parts || []).length,
              boxCoveragePct: oBox.coveragePct,
              inkCoveragePct: oInk.coveragePct,
              boxPass95: oBox.coveragePct >= 95 ? 1 : 0,
              inkPass95: oInk.coveragePct >= 95 ? 1 : 0,
              noPropBoxCoveragePct: oBoxNoProp ? oBoxNoProp.coveragePct : '',
              noPropBoxPass95: oBoxNoProp ? (oBoxNoProp.coveragePct >= 95 ? 1 : 0) : '',
              noPropInkCoveragePct: oInkNoProp ? oInkNoProp.coveragePct : '',
              noPropInkPass95: oInkNoProp ? (oInkNoProp.coveragePct >= 95 ? 1 : 0) : '',
            });
          }
        }

        if (gtPii.length > 0) {
          captureVisualRows.push({
            captureId: cap.id,
            baseTemplateId: docSpec.baseTemplateId,
            institutionCategory: docSpec.institutionCategory,
            device: cap.device,
            condition: cap.condition,
            gtEntities: gtPii.length,
            meanBoxCoveragePct: Number((capEntBoxCovSum / gtPii.length).toFixed(2)),
            meanInkCoveragePct: Number((capEntInkCovSum / gtPii.length).toFixed(2)),
            docCompleteBox95: capEntBoxPass95 === gtPii.length ? 1 : 0,
            docCompleteInk95: capEntInkPass95 === gtPii.length ? 1 : 0,
            coveredPixels: capCoveredPxTotal,
            verifiedBlackPixels: capBlackVerified,
            pixelIntegrityBlackOk: capCoveredPxTotal ? Number(capBlackVerified === capCoveredPxTotal) : null,
          });
        }

        if (hasMultiPerson && multiPersonOccsTotal > 0) {
          multiPersonCapRows.push({
            captureId: cap.id,
            baseTemplateId: docSpec.baseTemplateId,
            totalPersonOccs: multiPersonOccsTotal,
            coveredWithProp: multiPersonOccsWith,
            coveredWithoutProp: multiPersonOccsWithout,
            allCoveredWithProp: multiPersonOccsWith === multiPersonOccsTotal ? 1 : 0,
            allCoveredWithoutProp: multiPersonOccsWithout === multiPersonOccsTotal ? 1 : 0,
          });
        }

        fs.rmSync(unredactedPng, { force: true });
        fs.rmSync(ocrInPng, { force: true });
        fs.rmSync(redactedPng, { force: true });
        if (idx % 20 === 0) console.log(`  [${idx}/100] tamamlandı...`);
      }
    }
  } finally {
    await Promise.race([worker.terminate().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // =========================================================================
  // AGGREGATIONS
  // =========================================================================
  const mean = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : 0);

  // 1. Per-PII-category breakdown
  const allCats = Array.from(new Set([...entityAuditRows.map((r) => r.category), ...fpDetails.map((r) => r.category)])).sort();
  const byPiiCategory = {};
  for (const cat of allCats) {
    const ents = entityAuditRows.filter((r) => r.category === cat);
    const tp = ents.filter((r) => r.detected === 1).length;
    const fn = ents.filter((r) => r.detected === 0).length;
    const fp = fpDetails.filter((r) => r.category === cat).length;
    const prf = calcPrf(tp, fp, fn);
    const occs = occurrenceRows.filter((r) => r.category === cat);
    byPiiCategory[cat] = {
      gtEntities: ents.length,
      occurrences: occs.length,
      ...prf,
      meanEntityBoxCovPct: mean(ents.map((r) => r.boxCoveragePct)),
      meanEntityInkCovPct: mean(ents.map((r) => r.inkCoveragePct)),
      occBoxPass95Count: occs.filter((r) => r.boxPass95 === 1).length,
      occBoxPass95Pct: Number(((occs.filter((r) => r.boxPass95 === 1).length / Math.max(1, occs.length)) * 100).toFixed(2)),
      occInkPass95Pct: Number(((occs.filter((r) => r.inkPass95 === 1).length / Math.max(1, occs.length)) * 100).toFixed(2)),
      preReadable: ents.filter((r) => r.preExtOcrStatus !== 'none').length,
      postFullLeaks: ents.filter((r) => r.postExtOcrStatus === 'full').length,
      postPartialLeaks: ents.filter((r) => r.postExtOcrStatus === 'partial').length,
    };
  }

  // 2. Stratified breakdowns (device, condition, institutionCategory) with template-clustered bootstrap CIs
  const stratify = (field) => {
    const out = {};
    const keys = Array.from(new Set(baselineRes.captures.map((c) => c[field]))).sort();
    for (const k of keys) {
      const rows = baselineRes.captures.filter((c) => c[field] === k);
      const visRows = captureVisualRows.filter((c) => c[field] === k);
      const tp = rows.reduce((s, r) => s + r.entTp, 0);
      const fp = rows.reduce((s, r) => s + r.entFp, 0);
      const fn = rows.reduce((s, r) => s + r.entFn, 0);
      const prf = calcPrf(tp, fp, fn);
      const boot = clusteredBootstrapF1(rows, 'entTp', 'entFp', 'entFn');
      out[k] = {
        captures: rows.length,
        positiveCaptures: visRows.length,
        ...prf,
        f1Ci95: boot.ci95,
        meanBoxCovPct: mean(visRows.map((r) => r.meanBoxCoveragePct)),
        meanInkCovPct: mean(visRows.map((r) => r.meanInkCoveragePct)),
        docCompleteBox95Count: visRows.filter((r) => r.docCompleteBox95 === 1).length,
        docCompleteInk95Count: visRows.filter((r) => r.docCompleteInk95 === 1).length,
      };
    }
    return out;
  };

  // 3. FP taxonomy
  const fpByClass = {};
  for (const r of fpDetails) {
    fpByClass[r.fpClass] = (fpByClass[r.fpClass] || 0) + 1;
  }
  const negFpDetails = fpDetails.filter((r) => r.isNegativeControl === 1);
  // Sensitivity analysis: excluding pre-printed institutional metadata from FP count (reported transparently as secondary)
  const instMetaFpCount = fpDetails.filter((r) => r.fpClass === 'institutional_printed_metadata').length;
  const nonInstFpCount = fpDetails.length - instMetaFpCount;
  const adjustedPrfExcludingInstMeta = calcPrf(baselineRes.entityLevel.tp, nonInstFpCount, baselineRes.entityLevel.fn);

  // 4. FN root-cause taxonomy
  const fnByRootCause = {};
  const fnByCategoryAndRootCause = {};
  for (const r of fnDetails) {
    fnByRootCause[r.rootCause] = (fnByRootCause[r.rootCause] || 0) + 1;
    fnByCategoryAndRootCause[r.category] = fnByCategoryAndRootCause[r.category] || {};
    fnByCategoryAndRootCause[r.category][r.rootCause] = (fnByCategoryAndRootCause[r.category][r.rootCause] || 0) + 1;
  }

  // 5. Pre-readable vs pre-unreadable external OCR split
  const preReadableEnts = entityAuditRows.filter((r) => r.preExtOcrStatus !== 'none');
  const preUnreadableEnts = entityAuditRows.filter((r) => r.preExtOcrStatus === 'none');
  const preReadableAudit = {
    totalEntities: entityAuditRows.length,
    preReadableCount: preReadableEnts.length,
    preUnreadableCount: preUnreadableEnts.length,
    preReadablePostFullLeaks: preReadableEnts.filter((r) => r.postExtOcrStatus === 'full').length,
    preReadablePostPartialLeaks: preReadableEnts.filter((r) => r.postExtOcrStatus === 'partial').length,
    preReadableRedactedEliminatedCount: preReadableEnts.filter((r) => r.postExtOcrStatus === 'none').length,
    preReadableEliminationRatePct: Number(
      ((preReadableEnts.filter((r) => r.postExtOcrStatus === 'none').length / Math.max(1, preReadableEnts.length)) * 100).toFixed(2)
    ),
    preUnreadableBoxPass95Count: preUnreadableEnts.filter((r) => r.boxPass95 === 1).length,
    preUnreadableMeanBoxCovPct: mean(preUnreadableEnts.map((r) => r.boxCoveragePct)),
  };

  // 6. Multi-occurrence PERSON propagation on 26 real unseen templates
  const multiOccRows = occurrenceRows.filter((r) => r.isMultiPersonEntity === 1);
  const occMcNemarBox = exactMcNemar(
    multiOccRows.map((r) => r.noPropBoxPass95 === 1),
    multiOccRows.map((r) => r.boxPass95 === 1)
  );
  const occMcNemarInk = exactMcNemar(
    multiOccRows.map((r) => r.noPropInkPass95 === 1),
    multiOccRows.map((r) => r.inkPass95 === 1)
  );
  const capMcNemarBox = exactMcNemar(
    multiPersonCapRows.map((r) => r.allCoveredWithoutProp === 1),
    multiPersonCapRows.map((r) => r.allCoveredWithProp === 1)
  );
  const multiPersonPropagation = {
    uniqueMultiPersonTemplates: new Set(multiPersonCapRows.map((r) => r.baseTemplateId)).size,
    captures: multiPersonCapRows.length,
    totalPersonOccurrences: multiOccRows.length,
    occBoxPass95Without: multiOccRows.filter((r) => r.noPropBoxPass95 === 1).length,
    occBoxPass95With: multiOccRows.filter((r) => r.boxPass95 === 1).length,
    occBoxRecallWithoutPct: Number(((multiOccRows.filter((r) => r.noPropBoxPass95 === 1).length / Math.max(1, multiOccRows.length)) * 100).toFixed(2)),
    occBoxRecallWithPct: Number(((multiOccRows.filter((r) => r.boxPass95 === 1).length / Math.max(1, multiOccRows.length)) * 100).toFixed(2)),
    occInkPass95Without: multiOccRows.filter((r) => r.noPropInkPass95 === 1).length,
    occInkPass95With: multiOccRows.filter((r) => r.inkPass95 === 1).length,
    occInkRecallWithoutPct: Number(((multiOccRows.filter((r) => r.noPropInkPass95 === 1).length / Math.max(1, multiOccRows.length)) * 100).toFixed(2)),
    occInkRecallWithPct: Number(((multiOccRows.filter((r) => r.inkPass95 === 1).length / Math.max(1, multiOccRows.length)) * 100).toFixed(2)),
    occBoxMcNemar: occMcNemarBox,
    occInkMcNemar: occMcNemarInk,
    captureAllPersonBoxMcNemar: capMcNemarBox,
  };

  // 7. Overall pixel-precise visual coverage
  const visualSummary = {
    positiveCaptures: captureVisualRows.length,
    totalEntities: entityAuditRows.length,
    totalOccurrences: occurrenceRows.length,
    meanEntityBoxCoveragePct: mean(entityAuditRows.map((r) => r.boxCoveragePct)),
    meanEntityInkCoveragePct: mean(entityAuditRows.map((r) => r.inkCoveragePct)),
    meanOccurrenceBoxCoveragePct: mean(occurrenceRows.map((r) => r.boxCoveragePct)),
    meanOccurrenceInkCoveragePct: mean(occurrenceRows.map((r) => r.inkCoveragePct)),
    entityBoxPass95Count: entityAuditRows.filter((r) => r.boxPass95 === 1).length,
    entityBoxPass95Pct: Number(((entityAuditRows.filter((r) => r.boxPass95 === 1).length / Math.max(1, entityAuditRows.length)) * 100).toFixed(2)),
    entityInkPass95Count: entityAuditRows.filter((r) => r.inkPass95 === 1).length,
    entityInkPass95Pct: Number(((entityAuditRows.filter((r) => r.inkPass95 === 1).length / Math.max(1, entityAuditRows.length)) * 100).toFixed(2)),
    occBoxPass95Count: occurrenceRows.filter((r) => r.boxPass95 === 1).length,
    occBoxPass95Pct: Number(((occurrenceRows.filter((r) => r.boxPass95 === 1).length / Math.max(1, occurrenceRows.length)) * 100).toFixed(2)),
    occInkPass95Count: occurrenceRows.filter((r) => r.inkPass95 === 1).length,
    occInkPass95Pct: Number(((occurrenceRows.filter((r) => r.inkPass95 === 1).length / Math.max(1, occurrenceRows.length)) * 100).toFixed(2)),
    docCompleteBox95Count: captureVisualRows.filter((r) => r.docCompleteBox95 === 1).length,
    docCompleteBox95Pct: Number(((captureVisualRows.filter((r) => r.docCompleteBox95 === 1).length / Math.max(1, captureVisualRows.length)) * 100).toFixed(2)),
    docCompleteInk95Count: captureVisualRows.filter((r) => r.docCompleteInk95 === 1).length,
    docCompleteInk95Pct: Number(((captureVisualRows.filter((r) => r.docCompleteInk95 === 1).length / Math.max(1, captureVisualRows.length)) * 100).toFixed(2)),
    pixelIntegrityBlackEligible: captureVisualRows.filter(r => r.coveredPixels > 0).length,
    pixelIntegrityBlackNotApplicable: captureVisualRows.filter(r => r.pixelIntegrityBlackOk === null).length,
    pixelIntegrityBlackPassCaptures: captureVisualRows.filter((r) => r.pixelIntegrityBlackOk === 1).length,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    freezeVerification: freezeInfo,
    parityVsBaselineRunner: {
      mismatches: parityMismatches.length,
      warpSizeMismatches: warpSizeMismatches.length,
      details: parityMismatches,
    },
    overallBaseline: {
      counts: baselineRes.counts,
      entityLevel: baselineRes.entityLevel,
      strictLevel: baselineRes.strictLevel,
      externalOcrAudit: baselineRes.externalOcrAudit,
      negativeControl: baselineRes.negativeControl,
      exifCleanRatePct: baselineRes.exifCleanRatePct,
    },
    visualCoverage: visualSummary,
    preReadableExternalOcrSplit: preReadableAudit,
    multiPersonPropagation,
    byPiiCategory,
    byDevice: stratify('device'),
    byCondition: stratify('condition'),
    byInstitutionCategory: stratify('institutionCategory'),
    attribution: 'Heuristic candidates only. No independent adjudication. A name in OCR does not identify a causal label gap.',
    fpTaxonomy: {
      totalFp: fpDetails.length,
      byClass: fpByClass,
      negativeControlFpDetails: negFpDetails,
      sensitivityExcludingInstitutionalMetadata: {
        excludedInstitutionalFp: instMetaFpCount,
        remainingNonInstitutionalFp: nonInstFpCount,
        ...adjustedPrfExcludingInstMeta,
      },
    },
    fnTaxonomy: {
      totalFn: fnDetails.length,
      byRootCause: fnByRootCause,
      byCategoryAndRootCause: fnByCategoryAndRootCause,
    },
  };

  if (parityMismatches.length || warpSizeMismatches.length) throw new Error('WP9 motor/kayıt uyuşmazlığı');
  const audit = entityAuditRows.map(({ value, ...row }) => row);
  writeCsv(path.join(OUT_DIR, 'wp9_entity_audit.csv'), Object.keys(audit[0]), audit);
  writeCsv(path.join(OUT_DIR, 'wp9_capture_visual.csv'), Object.keys(captureVisualRows[0]), captureVisualRows);
  fs.writeFileSync(path.join(OUT_DIR, 'wp9_diagnostics_summary.json'), JSON.stringify(report, null, 2), 'utf8');
  writeCsv(path.join(OUT_DIR, 'wp9_fp_details.csv'), Object.keys(fpDetails[0] || { captureId: '' }), fpDetails);
  writeCsv(path.join(OUT_DIR, 'wp9_fn_details.csv'), Object.keys(fnDetails[0] || { captureId: '' }), fnDetails);
  writeCsv(path.join(OUT_DIR, 'wp9_occurrence_visual_audit.csv'), Object.keys(occurrenceRows[0] || { captureId: '' }), occurrenceRows);

  console.log('\n=== WP9 DERIN TANI VE PIKSEL DENETIMI TAMAMLANDI ===');
  console.log(`Parity mismatches vs run_external_validation: ${parityMismatches.length}/100 | warpSizeMismatches: ${warpSizeMismatches.length}/100`);
  console.log(`Visual Box Cov: entity=${visualSummary.meanEntityBoxCoveragePct}% (occ=${visualSummary.meanOccurrenceBoxCoveragePct}%), Ink Cov: entity=${visualSummary.meanEntityInkCoveragePct}% (occ=${visualSummary.meanOccurrenceInkCoveragePct}%)`);
  console.log(`Multi-PERSON Propagation (26 templates, ${multiPersonPropagation.totalPersonOccurrences} occs): Box>=95 ${multiPersonPropagation.occBoxPass95Without} -> ${multiPersonPropagation.occBoxPass95With} (p=${multiPersonPropagation.occBoxMcNemar.pExact}), Ink>=95 ${multiPersonPropagation.occInkPass95Without} -> ${multiPersonPropagation.occInkPass95With} (p=${multiPersonPropagation.occInkMcNemar.pExact})`);
  console.log(`FP classes:`, fpByClass);
  console.log(`FN root causes:`, fnByRootCause);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
