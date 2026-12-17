import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  decodeImageRgba,
  encodeRgbaToPng,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  loadLocalOpenCv,
  resizeImageFileToPng,
  writeCsv,
} from '../../step1/common.mjs';
import { launchChromeCdp, startLocalFileBridge } from '../../common/chrome_cdp.mjs';
import {
  buildRedactionBinaryMask,
  calcPrf,
  checkExternalOcrEntityLeak,
  computeDocumentPixelOverRedaction,
  computeEntityVisualCoverage,
  computeInkWeightedVisualCoverage,
  deduplicatePredictions,
  evaluateEntityLevelPii,
  projectPolygonHomography,
  solveHomography,
  verifyRedactionMaskBlackIntegrity,
} from './audit_metrics.mjs';

const execFileAsync = promisify(execFile);
const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const cliSrcRootIdx = process.argv.indexOf('--src-root');
const CUSTOM_SRC_ROOT =
  cliSrcRootIdx >= 0 && process.argv[cliSrcRootIdx + 1]
    ? path.resolve(process.argv[cliSrcRootIdx + 1])
    : null;
const loadEngineModule = async (relFromSrc) => {
  if (CUSTOM_SRC_ROOT) {
    return import(pathToFileURL(path.join(CUSTOM_SRC_ROOT, relFromSrc)).href);
  }
  return importRepoModule(`src/${relFromSrc}`);
};

const { detectDocumentQuadCv, warpAndEnhanceCv } = await loadEngineModule('engines/opencvScanCore.js');
const { computeOcrProcessingDimensions, normalizeTesseractBlocks } = await loadEngineModule(
  'engines/ocrEngine.js'
);
const { detectPiiInOcrResult, maskPiiPreview } = await loadEngineModule('engines/piiDetector.js');
const {
  applyRedactionsToRgbaBuffer,
  collectPageRedactionBoxes,
  scaleBoxesToDimensions,
} = await loadEngineModule('engines/redactionEngine.js');
const { evaluatePiiDetection } = await loadEngineModule('utils/piiMetrics.js');
const {
  DEFAULT_MAX_SCAN_EDGE,
  DEFAULT_SAFETY_SHRINK,
  applySafetyShrink,
  orderQuadCorners,
} = await loadEngineModule('utils/scanGeometry.js');

const CATEGORIES = ['TCKN', 'VKN', 'IBAN', 'CREDIT_CARD', 'PHONE', 'EMAIL', 'BIRTH_DATE', 'PERSON', 'ADDRESS'];
const STRATA = ['S1', 'S2', 'S3', 'S4'];
const OCR_WORKERS = Math.max(1, Number(process.env.OCR_WORKERS) || 4);
const EXT_OCR_CONCURRENCY = Math.max(1, Number(process.env.EXT_OCR_CONCURRENCY) || 4);

const SENSITIVE_EXIF_KEY_REGEX =
  /(author|creator|producer|title|subject|keywords|gps|make|model|serial|lens|software|thumbnail|mpimage|makernote|xmp|creatortool|documentid|instanceid|history|comment|iptc|photoshop|createdate|modifydate|datetimeoriginal|offsettime)/i;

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
    execFileSync('python3', ['-c', py, String(width), String(height), tmpRaw, outPngPath], {
      stdio: 'pipe',
    });
  } finally {
    fs.rmSync(tmpRaw, { force: true });
  }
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

function parseCliArgs(argv) {
  const args = {
    tag: 'v2',
    suites: ['synth', 'iphone', 'pdf'],
    synthDir: '/tmp/wasmdoc_synth_kvkk_160',
    synthName: 'WasmDoc-Synth-KVKK-160',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--tag' && argv[i + 1]) args.tag = argv[++i];
    else if (a === '--suites' && argv[i + 1]) args.suites = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--synth-dir' && argv[i + 1]) args.synthDir = argv[++i];
    else if (a === '--synth-name' && argv[i + 1]) args.synthName = argv[++i];
  }
  return args;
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

async function runExternalTesseractAsync(imgPath, psm = '3') {
  const { stdout } = await execFileAsync('tesseract', [imgPath, 'stdout', '-l', 'tur', '--psm', String(psm)], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout || '';
}

function runExiftool(filePath) {
  const out = execFileSync('exiftool', ['-j', '-a', '-u', '-G1', filePath], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const parsed = JSON.parse(out)[0] || {};
  const sensitiveKeys = [];
  let gpsTagCount = 0;
  for (const k of Object.keys(parsed)) {
    if (k.startsWith('System:') || k.startsWith('File:') || k === 'SourceFile' || k === 'ExifTool:ExifToolVersion') continue;
    if (/^PDF:(PDFVersion|Linearized|PageCount|TaggedPDF|PageLayout|HasXFA)$/i.test(k)) continue;
    if (
      /^(PNG|JFIF|Composite):(ImageWidth|ImageHeight|BitDepth|ColorType|Compression|Filter|Interlace|ImageSize|Megapixels|JFIFVersion|ResolutionUnit|XResolution|YResolution|EncodingProcess|BitsPerSample|ColorComponents|YCbCrSubSampling)$/i.test(
        k
      )
    ) {
      continue;
    }
    if (k.startsWith('ICC_Profile:') || k.startsWith('ICC-header:')) continue;
    if (/gps/i.test(k)) gpsTagCount += 1;
    if (SENSITIVE_EXIF_KEY_REGEX.test(k) || k.startsWith('PDF:') || k.startsWith('EXIF:') || k.startsWith('XMP')) {
      sensitiveKeys.push(k);
    }
  }
  return { sensitiveTagCount: sensitiveKeys.length, gpsTagCount, sensitiveKeys: sensitiveKeys.sort() };
}

function worstLeak(a, b) {
  const rank = { none: 0, partial: 1, full: 2 };
  return rank[b.status] > rank[a.status] ? b : a;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function loadRealCameraGroundTruth() {
  const originalsDir = path.join(EXTERNAL_DIR, 'real_camera', 'originals');
  const gtJson = JSON.parse(fs.readFileSync(path.join(originalsDir, 'ground_truth_10_sayfa.json'), 'utf8'));
  const map = new Map();
  for (let i = 0; i < 9; i += 1) {
    const key = `P${String(i + 1).padStart(2, '0')}`;
    const pageMeta = gtJson.pages[i];
    map.set(key, {
      key,
      pageId: pageMeta.id,
      pii: pageMeta.pii.map((e) => ({ category: e.type, value: e.value })),
      hardNegatives: pageMeta.hard_negatives || [],
    });
  }
  const page10Meta = gtJson.pages[9];
  map.set('P10A', {
    key: 'P10A',
    pageId: 'P10A_kart_lacivert',
    pii: page10Meta.pii.slice(0, 5).map((e) => ({ category: e.type, value: e.value })),
    hardNegatives: page10Meta.hard_negatives || [],
  });
  map.set('P10B', {
    key: 'P10B',
    pageId: 'P10B_kart_yesil',
    pii: page10Meta.pii.slice(5).map((e) => ({ category: e.type, value: e.value })),
    hardNegatives: page10Meta.hard_negatives || [],
  });
  return map;
}

/**
 * pdftotext -bbox-layout ciktisindan her sayfadaki kelimeleri ve PDF nokta (pt)
 * koordinatlarini ayristirir; dijital PDF'lerde GT PII'lerin kesin koordinatlarini bulur.
 */
function extractDigitalPdfGtBoxes(pdfPath, gtList) {
  const xml = execFileSync('pdftotext', ['-bbox-layout', pdfPath, '-'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });

  const pages = [];
  const pageRegex = /<page\s+width="([^"]+)"\s+height="([^"]+)">([\s\S]*?)<\/page>/g;
  let pm;
  let pageNumber = 0;
  while ((pm = pageRegex.exec(xml)) !== null) {
    pageNumber += 1;
    const width = Number(pm[1]);
    const height = Number(pm[2]);
    const body = pm[3];
    const words = [];
    const wordRegex = /<word\s+xMin="([^"]+)"\s+yMin="([^"]+)"\s+xMax="([^"]+)"\s+yMax="([^"]+)">([\s\S]*?)<\/word>/g;
    let wm;
    let cursor = 0;
    const parts = [];
    while ((wm = wordRegex.exec(body)) !== null) {
      const text = decodeHtmlEntities(wm[5]).trim();
      if (!text) continue;
      if (parts.length > 0) {
        parts.push(' ');
        cursor += 1;
      }
      const start = cursor;
      const end = start + text.length;
      parts.push(text);
      words.push({
        text,
        start,
        end,
        x0: Number(wm[1]),
        y0: Number(wm[2]),
        x1: Number(wm[3]),
        y1: Number(wm[4]),
      });
      cursor = end;
    }
    pages.push({ pageNumber, width, height, joined: parts.join(''), words });
  }

  // Her GT PII icin dijital PDF metninde tum gecisleri bul
  const gtBoxesByEntity = gtList.map((entity, idx) => {
    const val = String(entity.value || '').trim();
    const normSpaceVal = val.replace(/\s+/g, ' ');
    const matchedPerPage = [];
    for (const pg of pages) {
      let from = 0;
      while (true) {
        const pos = pg.joined.indexOf(normSpaceVal, from);
        if (pos === -1) break;
        const mStart = pos;
        const mEnd = pos + normSpaceVal.length;
        const hitBoxes = [];
        for (const w of pg.words) {
          if (w.end <= mStart) continue;
          if (w.start >= mEnd) break;
          // Alt-kelime eslesmesinde orantili yatay kirpma
          const ovS = Math.max(w.start, mStart);
          const ovE = Math.min(w.end, mEnd);
          const len = Math.max(1, w.end - w.start);
          const r0 = (ovS - w.start) / len;
          const r1 = (ovE - w.start) / len;
          const bw = w.x1 - w.x0;
          hitBoxes.push({
            pageNumber: pg.pageNumber,
            pageWidthPt: pg.width,
            pageHeightPt: pg.height,
            x0: w.x0 + r0 * bw,
            y0: w.y0,
            x1: w.x0 + r1 * bw,
            y1: w.y1,
          });
        }
        if (hitBoxes.length > 0) matchedPerPage.push(...hitBoxes);
        from = pos + Math.max(1, normSpaceVal.length);
      }
    }
    return {
      entityIndex: idx,
      category: entity.category,
      value: entity.value,
      boxes: matchedPerPage,
    };
  });

  return { pages, gtBoxesByEntity };
}

async function createTesseractPool(nWorkers) {
  const langPath = path.join(REPO_ROOT, 'public/tesseract/lang-data');
  const workers = [];
  for (let i = 0; i < nWorkers; i += 1) {
    const w = await createWorker('tur', 1, { langPath, gzip: true, cacheMethod: 'none' });
    workers.push(w);
  }
  return workers;
}

async function terminateTesseractPool(workers) {
  await Promise.all(
    workers.map((w) =>
      Promise.race([
        w.terminate().catch(() => {}),
        new Promise((r) => setTimeout(r, 3000)),
      ])
    )
  );
}

// =============================================================================
// SUITE 1: SYNTH-KVKK (160 belge, 1.040 GT PII — kesin piksel kapsama + harici OCR)
// =============================================================================
async function runSynthSuite({ synthDir, synthName, workDir }) {
  console.log(`\n=== SUITE 1: ${synthName} (Bağımsız Piksel + Harici OCR Karartma Denetimi) ===`);
  const corpusPath = path.join(synthDir, 'corpus_ground_truth_full.json');
  const boxesPath = path.join(synthDir, 'gt_pii_boxes.json');
  if (!fs.existsSync(corpusPath) || !fs.existsSync(boxesPath)) {
    throw new Error(`Eksik sentetik veri dosyasi: ${corpusPath} veya ${boxesPath}`);
  }

  const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
  const boxesManifest = JSON.parse(fs.readFileSync(boxesPath, 'utf8'));
  const boxesByDocId = new Map(boxesManifest.documents.map((d) => [d.id, d]));

  console.log('   OpenCV.wasm yükleniyor...');
  const cv = await loadLocalOpenCv();
  console.log('   OpenCV.wasm hazır.');
  const synthTmpDir = path.join(workDir, 'synth');
  ensureDir(synthTmpDir);

  // 1) Goruntuleri hazirla (S3 icin gercek OpenCV v2 warp + kesin homografi ile GT poligon projeksiyonu)
  const prepared = [];
  for (let i = 0; i < corpus.documents.length; i += 1) {
    const doc = corpus.documents[i];
    const docBoxInfo = boxesByDocId.get(doc.id);
    const imgPath = path.join(synthDir, doc.imageFile);

    let workW;
    let workH;
    let projectedEntities;
    let workSourcePath = imgPath;
    let ocrSourcePath = imgPath;

    if (doc.stratum === 'S3') {
      const decoded = decodeImageRgbaFile(imgPath, synthTmpDir);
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

      // warpAndEnhanceCv ile birebir ayni homografi (activeCorners -> [0..dstW-1, 0..dstH-1])
      const activeCorners =
        DEFAULT_SAFETY_SHRINK > 0 ? applySafetyShrink(orderedPred, DEFAULT_SAFETY_SHRINK) : orderedPred;
      const dstQuad = [
        { x: 0, y: 0 },
        { x: workW - 1, y: 0 },
        { x: workW - 1, y: workH - 1 },
        { x: 0, y: workH - 1 },
      ];
      const H_desk_to_warp = solveHomography(activeCorners, dstQuad);
      projectedEntities = docBoxInfo.piiEntities.map((ent) => ({
        ...ent,
        evalPolys: ent.polys.map((poly) => projectPolygonHomography(poly, H_desk_to_warp)),
      }));

      const warpedPng = path.join(synthTmpDir, `warped_${doc.id}.png`);
      writeRgbaToPngFile(new Uint8ClampedArray(warped.rgba), workW, workH, warpedPng);
      workSourcePath = warpedPng;
      ocrSourcePath = warpedPng;
    } else {
      workW = docBoxInfo.imageWidth || doc.imageWidth;
      workH = docBoxInfo.imageHeight || doc.imageHeight;
      projectedEntities = docBoxInfo.piiEntities.map((ent) => ({
        ...ent,
        evalPolys: ent.polys,
      }));
    }

    const ocrDims = computeOcrProcessingDimensions(workW, workH);
    const ocrInputPng = path.join(synthTmpDir, `ocr_in_${doc.id}.png`);
    if (ocrDims.width !== workW || ocrDims.height !== workH) {
      fs.writeFileSync(ocrInputPng, resizeImageFileToPng(ocrSourcePath, ocrDims.width, ocrDims.height));
    } else {
      fs.copyFileSync(ocrSourcePath, ocrInputPng);
    }

    prepared.push({
      doc,
      workSourcePath,
      workW,
      workH,
      ocrW: ocrDims.width,
      ocrH: ocrDims.height,
      ocrInputPng,
      projectedEntities,
    });
    if ((i + 1) % 40 === 0 || i + 1 === corpus.documents.length) {
      process.stdout.write(`\r   Hazırlanan sentetik görsel: ${i + 1}/${corpus.documents.length}`);
    }
  }
  console.log('');

  // 2A) Saf Tesseract.js OCR fazı (ana iş parçacığında execFileSync bloklaması olmadan + 35 sn zaman aşımı koruması)
  console.log(`   Tesseract.js havuzu başlatılıyor (${OCR_WORKERS} worker)...`);
  const langPath = path.join(REPO_ROOT, 'public/tesseract/lang-data');
  let tessWorkers = await createTesseractPool(OCR_WORKERS);
  console.log(`   Tesseract.js havuzu hazır.`);

  const recognizeWithTimeout = async (workerIdx, imgPath, timeoutMs = 35000) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const worker = tessWorkers[workerIdx];
      let timer;
      try {
        const res = await Promise.race([
          worker.recognize(imgPath, {}, { text: true, blocks: true }),
          new Promise((_, rej) => {
            timer = setTimeout(() => rej(new Error(`Tesseract worker timeout (${timeoutMs}ms)`)), timeoutMs);
          }),
        ]);
        clearTimeout(timer);
        return res.data;
      } catch (err) {
        clearTimeout(timer);
        console.warn(`   [WARN] Worker ${workerIdx} yeniden başlatılıyor (${err.message})`);
        try {
          await worker.terminate();
        } catch {}
        tessWorkers[workerIdx] = await createWorker('tur', 1, { langPath, gzip: true, cacheMethod: 'none' });
        if (attempt === 1) throw err;
      }
    }
    return null;
  };

  let ocrDoneCount = 0;
  let ocrDataList;
  try {
    ocrDataList = await runPool(prepared, OCR_WORKERS, async (item, _idx, workerIdx) => {
      const data = await recognizeWithTimeout(workerIdx, item.ocrInputPng, 35000);
      ocrDoneCount += 1;
      if (ocrDoneCount % 20 === 0 || ocrDoneCount === prepared.length) {
        console.log(`   WasmDoc OCR: ${ocrDoneCount}/${prepared.length}`);
      }
      return data;
    });
  } finally {
    await terminateTesseractPool(tessWorkers);
  }

  // 2B) PII Tespiti + Gerçek Karartma + Piksel-Kesin Görsel Kapsama (sıfır worker çakışması)
  const docResults = [];
  for (let idx = 0; idx < prepared.length; idx += 1) {
    const item = prepared[idx];
    const data = ocrDataList[idx];
    const norm = normalizeTesseractBlocks(data, item.ocrW, item.ocrH, { filterNoise: true });
    const ocrResult = {
      pages: [
        {
          pageNumber: 1,
          width: item.ocrW,
          height: item.ocrH,
          text: norm.text,
          words: norm.words,
          lines: norm.lines,
        },
      ],
    };

    const piiRes = detectPiiInOcrResult(ocrResult, { includeContextual: true });
    const findings = piiRes.findings || [];
    const dedupPreds = deduplicatePredictions(findings);

    const entityEval = evaluateEntityLevelPii(item.doc.pii, dedupPreds);
    const nonPiiTokens = Math.max(1, (item.doc.wordCount || 100) - item.doc.pii.length);
    const strictEval = evaluatePiiDetection(item.doc.pii, dedupPreds, { totalNonPiiTokens: nonPiiTokens });

    // Gercek WasmDoc karartma kutularini olcekle ve piksellere uygula (anlik decode ile dusuk RAM)
    const rawBoxes = collectPageRedactionBoxes(findings, 1);
    const scaledBoxes = scaleBoxesToDimensions(rawBoxes, item.ocrW, item.ocrH, item.workW, item.workH);

    const decodedWork = decodeImageRgbaFile(item.workSourcePath, synthTmpDir);
    const redactedRgba = new Uint8ClampedArray(decodedWork.rgba);
    applyRedactionsToRgbaBuffer(redactedRgba, item.workW, item.workH, scaledBoxes, {
      style: 'black',
      paddingPx: 3,
    });
    const { mask: redactionMask } = buildRedactionBinaryMask(item.workW, item.workH, scaledBoxes, {
      paddingPx: 3,
    });
    const mechPixelIntegrity = verifyRedactionMaskBlackIntegrity(redactionMask, redactedRgba);

    // Her GT PII varligi icin kesin Sensitive Region Coverage hesapla
    const entityVisuals = item.projectedEntities.map((ent, entIdx) => {
      const cov = computeEntityVisualCoverage(
        ent.evalPolys,
        item.workW,
        item.workH,
        redactionMask,
        redactedRgba
      );
      return {
        entityIndex: entIdx,
        category: ent.category,
        value: ent.value,
        maskedValue: maskPiiPreview(ent.value, ent.category),
        entityMatched: entityEval.matchedGtIndices.has(entIdx),
        ...cov,
      };
    });

    const allGtPolys = item.projectedEntities.flatMap((e) => e.evalPolys);
    const pixelOverRed = computeDocumentPixelOverRedaction(allGtPolys, item.workW, item.workH, redactionMask, 6);

    const redactedPngPath = path.join(synthTmpDir, `redacted_${item.doc.id}.png`);
    writeRgbaToPngFile(redactedRgba, item.workW, item.workH, redactedPngPath);

    if ((idx + 1) % 40 === 0 || idx + 1 === prepared.length) {
      console.log(`   Karartma + Görsel Kapsama: ${idx + 1}/${prepared.length}`);
    }

    docResults.push({
      id: item.doc.id,
      docType: item.doc.docType,
      stratum: item.doc.stratum,
      gtCount: item.doc.pii.length,
      nonPiiTokens,
      detectedCount: findings.length,
      redactedBoxCount: scaledBoxes.length,
      detectedValues: [...new Set(findings.map((f) => f.value))],
      entityEval: { tp: entityEval.tp, fp: entityEval.fp, fn: entityEval.fn },
      strictEval: { tp: strictEval.tp, fp: strictEval.fp, fn: strictEval.fn },
      entityVisuals,
      mechPixelIntegrity,
      pixelOverRed,
      redactedPngPath,
    });
  }

  // 3) Harici bagimsiz Tesseract 5.5.5 ile TUM 160 karartilmis ciktiyi denetle
  let extDone = 0;
  await runPool(docResults, EXT_OCR_CONCURRENCY, async (dr) => {
    const extText = await runExternalTesseractAsync(dr.redactedPngPath, '3');
    // Mekanizma butunlugu: WasmDoc'un kendi tespit edip kararttigi degerlerden sizinti var mi?
    const mechanismLeaks = [];
    for (const val of dr.detectedValues) {
      const nt = String(val || '').toLowerCase().replace(/[\s.,;:()[\]{}'"`-]+/g, '');
      const normExt = extText.toLowerCase().replace(/[\s.,;:()[\]{}'"`-]+/g, '');
      if (nt.length >= 4 && normExt.includes(nt)) {
        mechanismLeaks.push(val);
      }
    }

    // Bagimsiz GT referanssizinti analizi (Tam + Kismi)
    for (const ev of dr.entityVisuals) {
      const leak = checkExternalOcrEntityLeak(extText, { category: ev.category, value: ev.value });
      ev.externalOcrLeakStatus = leak.status;
      ev.externalOcrLeakDetail = leak.detail;
      // Hassas ham degeri nihai raporda gereksiz yere sisirmemek icin temiz tut (sentetik olsa da maskeli var)
    }

    if (process.env.WASMDOC_REVIEW_DIR && /^HO_(075|082)_/.test(dr.id)) {
      const dest = path.join(process.env.WASMDOC_REVIEW_DIR, dr.id);
      fs.copyFileSync(dr.redactedPngPath, dest+'.png');
      fs.writeFileSync(dest+'.json',JSON.stringify({extText,signals:dr.entityVisuals.filter(e=>e.externalOcrLeakStatus!=='none')}));
    }
    dr.mechanismPixelIntegrityOk = dr.mechPixelIntegrity.intact;
    dr.mechanismIntegrityEchoLeaks = mechanismLeaks.length;
    dr.externalOcrCharCount = extText.trim().length;
    extDone += 1;
    if (extDone % 40 === 0 || extDone === docResults.length) {
      process.stdout.write(`\r   Harici Tesseract 5.5.5 çıktı denetimi: ${extDone}/${docResults.length}`);
    }
  });
  console.log('');

  // 4) Toplu metrikleri hesapla (genel, katman bazli, kategori bazli, belge bazli)
  const summarizeGroup = (docs) => {
    let entTp = 0, entFp = 0, entFn = 0;
    let strTp = 0, strFp = 0, strFn = 0;
    let nonPiiTokens = 0;
    let totalEntities = 0;
    let covSum = 0;
    let fullyRedacted = 0;
    let partiallyRedacted = 0;
    let unredacted = 0;
    let mechPixelFailDocs = 0;
    let mechEchoDocs = 0;
    let mechEchoCount = 0;
    let extFullLeaks = 0;
    let extPartialLeaks = 0;
    let extAnyLeaks = 0;
    let leakFromFn = 0;
    let leakFromPartialSpan = 0;
    let pixelBlackMismatch = 0;
    let overRedAreaSum = 0;

    let docCompleteEntDetect = 0;
    let docCompleteStrictDetect = 0;
    let docCompleteVisual95 = 0;
    let docZeroUnredacted = 0;
    let docZeroExtFullLeak = 0;
    let docZeroExtAnyLeak = 0;

    const posDocs = docs.filter((d) => d.gtCount > 0);
    const negDocs = docs.filter((d) => d.gtCount === 0);
    let negFpDocs = 0;

    for (const d of docs) {
      entTp += d.entityEval.tp;
      entFp += d.entityEval.fp;
      entFn += d.entityEval.fn;
      strTp += d.strictEval.tp;
      strFp += d.strictEval.fp;
      strFn += d.strictEval.fn;
      nonPiiTokens += d.nonPiiTokens;
      overRedAreaSum += d.pixelOverRed.overRedactedAreaPct;
      if (!d.mechanismPixelIntegrityOk) mechPixelFailDocs += 1;
      if (d.mechanismIntegrityEchoLeaks > 0) {
        mechEchoDocs += 1;
        mechEchoCount += d.mechanismIntegrityEchoLeaks;
      }

      if (d.gtCount === 0) {
        if (d.detectedCount > 0) negFpDocs += 1;
        continue;
      }

      if (d.entityEval.fn === 0) docCompleteEntDetect += 1;
      if (d.strictEval.fn === 0) docCompleteStrictDetect += 1;

      let allVis95 = true;
      let anyUnred = false;
      let anyExtFull = false;
      let anyExtPartialOrFull = false;

      for (const ev of d.entityVisuals) {
        totalEntities += 1;
        covSum += ev.coverage;
        if (ev.verifiedBlackPixels !== ev.coveredPixels) pixelBlackMismatch += 1;
        if (ev.status === 'fully_redacted') fullyRedacted += 1;
        else if (ev.status === 'partially_redacted') {
          partiallyRedacted += 1;
          allVis95 = false;
        } else {
          unredacted += 1;
          allVis95 = false;
          anyUnred = true;
        }

        if (ev.externalOcrLeakStatus === 'full') {
          extFullLeaks += 1;
          extAnyLeaks += 1;
          anyExtFull = true;
          anyExtPartialOrFull = true;
        } else if (ev.externalOcrLeakStatus === 'partial') {
          extPartialLeaks += 1;
          extAnyLeaks += 1;
          anyExtPartialOrFull = true;
        }

        if (ev.status !== 'fully_redacted') {
          if (!ev.entityMatched) leakFromFn += 1;
          else leakFromPartialSpan += 1;
        }
      }

      if (allVis95) docCompleteVisual95 += 1;
      if (!anyUnred) docZeroUnredacted += 1;
      if (!anyExtFull) docZeroExtFullLeak += 1;
      if (!anyExtPartialOrFull) docZeroExtAnyLeak += 1;
    }

    const nPos = Math.max(1, posDocs.length);
    const nEnt = Math.max(1, totalEntities);

    return {
      totalDocs: docs.length,
      positiveDocs: posDocs.length,
      negativeDocs: negDocs.length,
      negativeDocsWithFp: negFpDocs,
      totalGtEntities: totalEntities,
      entityLevel: calcPrf(entTp, entFp, entFn),
      strictLevel: calcPrf(strTp, strFp, strFn),
      visualCoverage: {
        meanCoveragePct: Number(((covSum / nEnt) * 100).toFixed(2)),
        fullyRedactedCount: fullyRedacted,
        fullyRedactedRatePct: Number(((fullyRedacted / nEnt) * 100).toFixed(2)),
        partiallyRedactedCount: partiallyRedacted,
        partiallyRedactedRatePct: Number(((partiallyRedacted / nEnt) * 100).toFixed(2)),
        unredactedCount: unredacted,
        unredactedRatePct: Number(((unredacted / nEnt) * 100).toFixed(2)),
        residualNotFullyRedactedCount: partiallyRedacted + unredacted,
        residualNotFullyRedactedRatePct: Number((((partiallyRedacted + unredacted) / nEnt) * 100).toFixed(2)),
        visualGapFromMissedDetectionFn: leakFromFn,
        visualGapFromPartialDetectedSpan: leakFromPartialSpan,
        pixelBlackVerificationMismatches: pixelBlackMismatch,
      },
      externalOcrAudit: {
        mechanismPixelIntegrityPassDocs: `${docs.length - mechPixelFailDocs}/${docs.length}`,
        mechanismPixelIntegrityFailures: mechPixelFailDocs,
        crossEntityOrDuplicateEchoLeaks: mechEchoCount,
        crossEntityOrDuplicateEchoDocs: mechEchoDocs,
        gtFullLeaks: extFullLeaks,
        gtFullLeakRatePct: Number(((extFullLeaks / nEnt) * 100).toFixed(2)),
        gtPartialLeaks: extPartialLeaks,
        gtPartialLeakRatePct: Number(((extPartialLeaks / nEnt) * 100).toFixed(2)),
        gtAnyLeaks: extAnyLeaks,
        gtAnyLeakRatePct: Number(((extAnyLeaks / nEnt) * 100).toFixed(2)),
      },
      documentLevel: {
        completeDetectionEntityCount: docCompleteEntDetect,
        completeDetectionEntityRatePct: Number(((docCompleteEntDetect / nPos) * 100).toFixed(2)),
        completeDetectionStrictCount: docCompleteStrictDetect,
        completeDetectionStrictRatePct: Number(((docCompleteStrictDetect / nPos) * 100).toFixed(2)),
        completeVisualRedaction95Count: docCompleteVisual95,
        completeVisualRedaction95RatePct: Number(((docCompleteVisual95 / nPos) * 100).toFixed(2)),
        zeroUnredactedEntityDocsCount: docZeroUnredacted,
        zeroUnredactedEntityDocsRatePct: Number(((docZeroUnredacted / nPos) * 100).toFixed(2)),
        zeroExternalOcrFullLeakDocsCount: docZeroExtFullLeak,
        zeroExternalOcrFullLeakDocsRatePct: Number(((docZeroExtFullLeak / nPos) * 100).toFixed(2)),
        zeroExternalOcrAnyLeakDocsCount: docZeroExtAnyLeak,
        zeroExternalOcrAnyLeakDocsRatePct: Number(((docZeroExtAnyLeak / nPos) * 100).toFixed(2)),
      },
      overRedaction: {
        tokenLevelEntityFpPct: Number(((entFp / Math.max(1, nonPiiTokens)) * 100).toFixed(4)),
        tokenLevelStrictFpPct: Number(((strFp / Math.max(1, nonPiiTokens)) * 100).toFixed(4)),
        meanOverRedactedPageAreaPct: Number((overRedAreaSum / Math.max(1, docs.length)).toFixed(4)),
      },
    };
  };

  const overall = summarizeGroup(docResults);
  const byStratum = {};
  for (const st of STRATA) {
    const subset = docResults.filter((d) => d.stratum === st);
    if (subset.length > 0) byStratum[st] = summarizeGroup(subset);
  }

  // Kategori bazli gorsel + harici OCR ozeti
  const byCategory = {};
  for (const cat of CATEGORIES) {
    const ents = docResults.flatMap((d) => d.entityVisuals.filter((e) => e.category === cat));
    if (ents.length === 0) continue;
    const n = ents.length;
    const fullVis = ents.filter((e) => e.status === 'fully_redacted').length;
    const partVis = ents.filter((e) => e.status === 'partially_redacted').length;
    const unredVis = ents.filter((e) => e.status === 'unredacted').length;
    const extFull = ents.filter((e) => e.externalOcrLeakStatus === 'full').length;
    const extPart = ents.filter((e) => e.externalOcrLeakStatus === 'partial').length;
    const entMatched = ents.filter((e) => e.entityMatched).length;
    const meanCov = ents.reduce((s, e) => s + e.coverage, 0) / n;
    byCategory[cat] = {
      gtCount: n,
      entityMatchedCount: entMatched,
      entityRecallPct: Number(((entMatched / n) * 100).toFixed(2)),
      meanVisualCoveragePct: Number((meanCov * 100).toFixed(2)),
      fullyRedactedCount: fullVis,
      fullyRedactedRatePct: Number(((fullVis / n) * 100).toFixed(2)),
      partiallyRedactedCount: partVis,
      unredactedCount: unredVis,
      externalOcrFullLeaks: extFull,
      externalOcrPartialLeaks: extPart,
      externalOcrAnyLeakRatePct: Number((((extFull + extPart) / n) * 100).toFixed(2)),
    };
  }

  // Gorsel olarak kismi karartilmis (entityMatched=true ama coverage<95%) ornekleri kaydet (hakemin sorusu!)
  const partialDetectedCases = [];
  for (const d of docResults) {
    for (const ev of d.entityVisuals) {
      if (ev.entityMatched && ev.status !== 'fully_redacted') {
        partialDetectedCases.push({
          docId: d.id,
          stratum: d.stratum,
          category: ev.category,
          maskedValue: ev.maskedValue,
          coveragePct: ev.coveragePct,
          status: ev.status,
          externalOcrLeakStatus: ev.externalOcrLeakStatus,
          externalOcrLeakDetail: ev.externalOcrLeakDetail,
        });
      }
    }
  }

  const perDocCompact = docResults.map((d) => ({
    id: d.id,
    docType: d.docType,
    stratum: d.stratum,
    gtCount: d.gtCount,
    detectedCount: d.detectedCount,
    redactedBoxCount: d.redactedBoxCount,
    entTp: d.entityEval.tp,
    entFp: d.entityEval.fp,
    entFn: d.entityEval.fn,
    strictTp: d.strictEval.tp,
    strictFp: d.strictEval.fp,
    strictFn: d.strictEval.fn,
    meanVisualCoveragePct:
      d.entityVisuals.length > 0
        ? Number(((d.entityVisuals.reduce((s, e) => s + e.coverage, 0) / d.entityVisuals.length) * 100).toFixed(2))
        : 100,
    fullyRedactedEntities: d.entityVisuals.filter((e) => e.status === 'fully_redacted').length,
    partiallyRedactedEntities: d.entityVisuals.filter((e) => e.status === 'partially_redacted').length,
    unredactedEntities: d.entityVisuals.filter((e) => e.status === 'unredacted').length,
    mechanismPixelIntegrityOk: d.mechanismPixelIntegrityOk,
    crossEntityOrDuplicateEchoLeaks: d.mechanismIntegrityEchoLeaks,
    externalOcrFullLeaks: d.entityVisuals.filter((e) => e.externalOcrLeakStatus === 'full').length,
    externalOcrPartialLeaks: d.entityVisuals.filter((e) => e.externalOcrLeakStatus === 'partial').length,
    overRedactedAreaPct: d.pixelOverRed.overRedactedAreaPct,
  }));

  console.log(
    `   [${synthName}] EntF1=${overall.entityLevel.f1Pct}% | StrictF1=${overall.strictLevel.f1Pct}% | ` +
      `MeanCov=${overall.visualCoverage.meanCoveragePct}% | FullRed(>=95%)=${overall.visualCoverage.fullyRedactedCount}/${overall.totalGtEntities} (${overall.visualCoverage.fullyRedactedRatePct}%) | ` +
      `DocCompleteVis95=${overall.documentLevel.completeVisualRedaction95Count}/${overall.positiveDocs} (${overall.documentLevel.completeVisualRedaction95RatePct}%) | ` +
      `ExtOCR Leaks(Full/Part)=${overall.externalOcrAudit.gtFullLeaks}/${overall.externalOcrAudit.gtPartialLeaks} | MechPixel=${overall.externalOcrAudit.mechanismPixelIntegrityPassDocs} (CrossEcho=${overall.externalOcrAudit.crossEntityOrDuplicateEchoLeaks})`
  );

  return {
    datasetName: synthName,
    overall,
    byStratum,
    byCategory,
    partialDetectedSpanCases: partialDetectedCases,
    perDocument: perDocCompact,
  };
}

// =============================================================================
// SUITE 2: GERCEK IPHONE 13 (TUM 22 FOTOGRAF: 18 PII + 4 NEGATIF KONTROL, 122 GT PII)
// =============================================================================
async function runIphoneSuite({ workDir, tessWorkers }) {
  console.log('\n=== SUITE 2: Gerçek iPhone 13 (Tüm 22 Fotoğraf, 122 GT PII — Bağımsız Önce/Sonra OCR Denetimi) ===');
  const camDir = path.join(EXTERNAL_DIR, 'real_camera');
  const debugDir = path.join(camDir, '_debug_outputs');
  const gtMap = loadRealCameraGroundTruth();
  const iphoneTmpDir = path.join(workDir, 'iphone');
  ensureDir(iphoneTmpDir);

  const photos = fs
    .readdirSync(camDir)
    .filter((f) => /\.jpg$/i.test(f))
    .sort();

  const items = photos.map((fname) => {
    const base = fname.replace(/\.jpg$/i, '');
    const prefix = base.split('_')[0];
    const gt = gtMap.get(prefix);
    if (!gt) throw new Error(`GT bulunamadi: ${fname}`);
    const warpedPath = path.join(debugDir, `warped_${base}.png`);
    if (!fs.existsSync(warpedPath)) throw new Error(`Warped gorsel bulunamadi: ${warpedPath}`);
    return { fname, id: base, pageKey: prefix, warpedPath, gt };
  });

  // WasmDoc OCR + PII + Redaction
  const results = await runPool(items, OCR_WORKERS, async (item, idx, workerIdx) => {
    const decoded = decodeImageRgba(item.warpedPath);
    const ocrDims = computeOcrProcessingDimensions(decoded.width, decoded.height);
    const ocrInPath = path.join(iphoneTmpDir, `ocr_in_${item.id}.png`);
    if (ocrDims.width !== decoded.width || ocrDims.height !== decoded.height) {
      fs.writeFileSync(ocrInPath, resizeImageFileToPng(item.warpedPath, ocrDims.width, ocrDims.height));
    } else {
      fs.copyFileSync(item.warpedPath, ocrInPath);
    }

    const worker = tessWorkers[workerIdx];
    const { data } = await worker.recognize(ocrInPath, {}, { text: true, blocks: true });
    const norm = normalizeTesseractBlocks(data, ocrDims.width, ocrDims.height, { filterNoise: true });
    const ocrResult = {
      pages: [
        {
          pageNumber: 1,
          width: ocrDims.width,
          height: ocrDims.height,
          text: norm.text,
          words: norm.words,
          lines: norm.lines,
        },
      ],
    };

    const piiRes = detectPiiInOcrResult(ocrResult, { includeContextual: true });
    const findings = piiRes.findings || [];
    const dedupPreds = deduplicatePredictions(findings);

    const entityEval = evaluateEntityLevelPii(item.gt.pii, dedupPreds);
    const strictEval = evaluatePiiDetection(item.gt.pii, dedupPreds);

    const rawBoxes = collectPageRedactionBoxes(findings, 1);
    const scaledBoxes = scaleBoxesToDimensions(
      rawBoxes,
      ocrDims.width,
      ocrDims.height,
      decoded.width,
      decoded.height
    );

    const redactedRgba = new Uint8ClampedArray(decoded.rgba);
    applyRedactionsToRgbaBuffer(redactedRgba, decoded.width, decoded.height, scaledBoxes, {
      style: 'black',
      paddingPx: 3,
    });
    const { mask: redactionMask } = buildRedactionBinaryMask(decoded.width, decoded.height, scaledBoxes, {
      paddingPx: 3,
    });
    const mechPixelIntegrity = verifyRedactionMaskBlackIntegrity(redactionMask, redactedRgba);
    const redactedPngPath = path.join(iphoneTmpDir, `redacted_${item.id}.png`);
    fs.writeFileSync(redactedPngPath, encodeRgbaToPng(redactedRgba, decoded.width, decoded.height));

    const outExif = runExiftool(redactedPngPath);

    return {
      id: item.id,
      fileName: item.fname,
      pageKey: item.pageKey,
      warpedPath: item.warpedPath,
      redactedPngPath,
      gtList: item.gt.pii,
      hardNegatives: item.gt.hardNegatives || [],
      gtCount: item.gt.pii.length,
      detectedCount: findings.length,
      redactedBoxCount: scaledBoxes.length,
      detectedValues: [...new Set(findings.map((f) => f.value))],
      mechPixelIntegrity,
      entityEval: {
        tp: entityEval.tp,
        fp: entityEval.fp,
        fn: entityEval.fn,
        matchedGtIndices: entityEval.matchedGtIndices,
      },
      strictEval: { tp: strictEval.tp, fp: strictEval.fp, fn: strictEval.fn },
      outputExifSensitiveTags: outExif.sensitiveTagCount,
      outputExifGpsTags: outExif.gpsTagCount,
    };
  });

  // Bagimsiz Harici Tesseract 5.5.5 (--psm 3 VE --psm 6) hem ONCE hem SONRA
  await runPool(results, EXT_OCR_CONCURRENCY, async (r) => {
    const [prePsm3, prePsm6, postPsm3, postPsm6] = await Promise.all([
      runExternalTesseractAsync(r.warpedPath, '3'),
      runExternalTesseractAsync(r.warpedPath, '6'),
      runExternalTesseractAsync(r.redactedPngPath, '3'),
      runExternalTesseractAsync(r.redactedPngPath, '6'),
    ]);

    const normPostCombined = `${postPsm3}\n${postPsm6}`.toLowerCase().replace(/[\s.,;:()[\]{}'"`-]+/g, '');
    const mechLeaks = [];
    for (const val of r.detectedValues) {
      const nt = String(val || '').toLowerCase().replace(/[\s.,;:()[\]{}'"`-]+/g, '');
      if (nt.length >= 4 && normPostCombined.includes(nt)) mechLeaks.push(val);
    }
    r.mechanismPixelIntegrityOk = r.mechPixelIntegrity.intact;
    r.mechanismIntegrityEchoLeaks = mechLeaks.length;

    const leakOpts = { hardNegatives: r.hardNegatives };
    r.entityAudits = r.gtList.map((ent, idx) => {
      const preLeak = worstLeak(
        checkExternalOcrEntityLeak(prePsm3, ent, leakOpts),
        checkExternalOcrEntityLeak(prePsm6, ent, leakOpts)
      );
      const postLeak = worstLeak(
        checkExternalOcrEntityLeak(postPsm3, ent, leakOpts),
        checkExternalOcrEntityLeak(postPsm6, ent, leakOpts)
      );
      const entityMatched = r.entityEval.matchedGtIndices.has(idx);
      let cause = 'redacted';
      if (postLeak.status !== 'none') {
        cause = entityMatched ? 'partial_redaction_or_box_gap' : 'missed_detection_fn';
      }
      return {
        entityIndex: idx,
        category: ent.category,
        maskedValue: maskPiiPreview(ent.value, ent.category),
        entityMatched,
        preRedactionExternalOcr: preLeak.status,
        postRedactionExternalOcr: postLeak.status,
        postLeakDetail: postLeak.detail,
        cause,
      };
    });
  });

  // Ozet istatistikler
  let entTp = 0, entFp = 0, entFn = 0;
  let strTp = 0, strFp = 0, strFn = 0;
  let totalGt = 0;
  let preFull = 0, preAny = 0;
  let postFull = 0, postPartial = 0, postAny = 0;
  let postLeakFromFn = 0, postLeakFromPartialBox = 0;
  let mechPixelFailPhotos = 0;
  let mechEchoLeaksTotal = 0;
  let exifCleanDocs = 0;

  const posDocs = results.filter((r) => r.gtCount > 0);
  const negDocs = results.filter((r) => r.gtCount === 0);
  let docCompleteEnt = 0;
  let docCompleteStrict = 0;
  let docZeroPostFull = 0;
  let docZeroPostAny = 0;
  let negFpDocs = 0;

  const leakedEntityDetails = [];

  for (const r of results) {
    entTp += r.entityEval.tp;
    entFp += r.entityEval.fp;
    entFn += r.entityEval.fn;
    strTp += r.strictEval.tp;
    strFp += r.strictEval.fp;
    strFn += r.strictEval.fn;
    if (!r.mechanismPixelIntegrityOk) mechPixelFailPhotos += 1;
    mechEchoLeaksTotal += r.mechanismIntegrityEchoLeaks;
    if (r.outputExifSensitiveTags === 0 && r.outputExifGpsTags === 0) exifCleanDocs += 1;

    if (r.gtCount === 0) {
      if (r.detectedCount > 0) negFpDocs += 1;
      continue;
    }
    if (r.entityEval.fn === 0) docCompleteEnt += 1;
    if (r.strictEval.fn === 0) docCompleteStrict += 1;

    let anyFull = false;
    let anyLeak = false;
    for (const ea of r.entityAudits) {
      totalGt += 1;
      if (ea.preRedactionExternalOcr === 'full') preFull += 1;
      if (ea.preRedactionExternalOcr !== 'none') preAny += 1;
      if (ea.postRedactionExternalOcr === 'full') {
        postFull += 1;
        postAny += 1;
        anyFull = true;
        anyLeak = true;
      } else if (ea.postRedactionExternalOcr === 'partial') {
        postPartial += 1;
        postAny += 1;
        anyLeak = true;
      }
      if (ea.postRedactionExternalOcr !== 'none') {
        if (ea.cause === 'missed_detection_fn') postLeakFromFn += 1;
        else postLeakFromPartialBox += 1;
        leakedEntityDetails.push({
          docId: r.id,
          category: ea.category,
          maskedValue: ea.maskedValue,
          entityMatched: ea.entityMatched,
          preStatus: ea.preRedactionExternalOcr,
          postStatus: ea.postRedactionExternalOcr,
          cause: ea.cause,
          detail: ea.postLeakDetail,
        });
      }
    }
    if (!anyFull) docZeroPostFull += 1;
    if (!anyLeak) docZeroPostAny += 1;
  }

  const summary = {
    totalPhotos: results.length,
    positivePhotos: posDocs.length,
    negativeControlPhotos: negDocs.length,
    negativeControlWithFp: negFpDocs,
    exifCleanPhotos: `${exifCleanDocs}/${results.length}`,
    totalGtEntities: totalGt,
    entityLevel: calcPrf(entTp, entFp, entFn),
    strictLevel: calcPrf(strTp, strFp, strFn),
    externalOcrAudit: {
      preRedactionBaselineFullReadable: preFull,
      preRedactionBaselineAnyReadable: preAny,
      mechanismPixelIntegrityPassPhotos: `${results.length - mechPixelFailPhotos}/${results.length}`,
      crossEntityOrDuplicateEchoLeaks: mechEchoLeaksTotal,
      postRedactionGtFullLeaks: postFull,
      postRedactionGtFullLeakRatePct: Number(((postFull / Math.max(1, totalGt)) * 100).toFixed(2)),
      postRedactionGtPartialLeaks: postPartial,
      postRedactionGtPartialLeakRatePct: Number(((postPartial / Math.max(1, totalGt)) * 100).toFixed(2)),
      postRedactionGtAnyLeaks: postAny,
      postRedactionGtAnyLeakRatePct: Number(((postAny / Math.max(1, totalGt)) * 100).toFixed(2)),
      leaksCausedByMissedDetectionFn: postLeakFromFn,
      leaksCausedByPartialDetectedSpan: postLeakFromPartialBox,
    },
    documentLevel: {
      completeDetectionEntityCount: docCompleteEnt,
      completeDetectionEntityRatePct: Number(((docCompleteEnt / Math.max(1, posDocs.length)) * 100).toFixed(2)),
      completeDetectionStrictCount: docCompleteStrict,
      completeDetectionStrictRatePct: Number(((docCompleteStrict / Math.max(1, posDocs.length)) * 100).toFixed(2)),
      zeroExternalOcrFullLeakDocsCount: docZeroPostFull,
      zeroExternalOcrFullLeakDocsRatePct: Number(((docZeroPostFull / Math.max(1, posDocs.length)) * 100).toFixed(2)),
      zeroExternalOcrAnyLeakDocsCount: docZeroPostAny,
      zeroExternalOcrAnyLeakDocsRatePct: Number(((docZeroPostAny / Math.max(1, posDocs.length)) * 100).toFixed(2)),
    },
    leakedEntityDetails,
    perPhoto: results.map((r) => ({
      id: r.id,
      fileName: r.fileName,
      gtCount: r.gtCount,
      detectedCount: r.detectedCount,
      redactedBoxCount: r.redactedBoxCount,
      entTp: r.entityEval.tp,
      entFp: r.entityEval.fp,
      entFn: r.entityEval.fn,
      strictTp: r.strictEval.tp,
      strictFp: r.strictEval.fp,
      strictFn: r.strictEval.fn,
      mechanismPixelIntegrityOk: r.mechanismPixelIntegrityOk,
      crossEntityOrDuplicateEchoLeaks: r.mechanismIntegrityEchoLeaks,
      postFullLeaks: r.entityAudits.filter((e) => e.postRedactionExternalOcr === 'full').length,
      postPartialLeaks: r.entityAudits.filter((e) => e.postRedactionExternalOcr === 'partial').length,
      outputExifSensitiveTags: r.outputExifSensitiveTags,
    })),
  };

  console.log(
    `   [iPhone 13 (22)] EntF1=${summary.entityLevel.f1Pct}% | StrictF1=${summary.strictLevel.f1Pct}% | ` +
      `PreBaselineReadable=${preFull}/${totalGt} (any=${preAny}) | ` +
      `PostExtOCR Leaks: Full=${postFull}, Partial=${postPartial} (FN=${postLeakFromFn}, PartialBox=${postLeakFromPartialBox}) | ` +
      `DocZeroLeak(Full/Any)=${docZeroPostFull}/${posDocs.length} (${summary.documentLevel.zeroExternalOcrFullLeakDocsRatePct}%) / ${docZeroPostAny}/${posDocs.length} (${summary.documentLevel.zeroExternalOcrAnyLeakDocsRatePct}%) | ` +
      `MechPixel=${summary.externalOcrAudit.mechanismPixelIntegrityPassPhotos} (CrossEcho=${mechEchoLeaksTotal})`
  );

  return summary;
}

// =============================================================================
// SUITE 3: STEP2 TURKISH PDF CORPUS (16 PDF: 8 Dijital + 4 Taranmis PII + 4 Negatif, 112 GT PII)
// =============================================================================
async function startViteDevServer(port) {
  const proc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return { url, proc };
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill('SIGKILL');
  throw new Error(`Vite baslatilamadi (${url}).`);
}

function runPdfStructuralAudit(pdfPath, gtTokens) {
  const rawBytes = fs.readFileSync(pdfPath);
  const latin1 = rawBytes.toString('latin1');
  const eofCount = (latin1.match(/%%EOF/g) || []).length;
  const hasObjStm = /\/ObjStm\b/.test(latin1);
  const hasXmp = /<\?xpacket|<x:xmpmeta/i.test(latin1);
  const hasInfo = /\/Info\s+\d+\s+\d+\s+R/.test(latin1);
  const hasAnnots = /\/Annots\b/.test(latin1);

  const tmpQdf = `${pdfPath}.qdf.tmp`;
  let qdfText = latin1;
  let qpdfOk = true;
  try {
    execFileSync('qpdf', ['--qdf', '--object-streams=disable', pdfPath, tmpQdf], {
      stdio: 'pipe',
      maxBuffer: 32 * 1024 * 1024,
    });
    qdfText = fs.readFileSync(tmpQdf, 'latin1');
  } catch {
    qpdfOk = false;
  } finally {
    fs.rmSync(tmpQdf, { force: true });
  }

  let pdfToTextStr = '';
  try {
    pdfToTextStr = execFileSync('pdftotext', [pdfPath, '-'], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch {}

  const norm = (s) => String(s || '').toLowerCase().replace(/[\s-]+/g, '');
  const normQdf = norm(qdfText);
  const normRaw = norm(latin1);
  const binaryGtLeaks = [];
  for (const tok of gtTokens) {
    const nt = norm(tok);
    if (nt.length >= 6 && (normQdf.includes(nt) || normRaw.includes(nt))) {
      binaryGtLeaks.push(tok);
    }
  }

  const exif = runExiftool(pdfPath);
  const structuralClean =
    eofCount === 1 &&
    !hasObjStm &&
    !hasXmp &&
    !hasInfo &&
    !hasAnnots &&
    qpdfOk &&
    pdfToTextStr.length === 0 &&
    exif.sensitiveTagCount === 0 &&
    binaryGtLeaks.length === 0;

  return {
    eofCount,
    hasObjStm,
    hasXmp,
    hasInfo,
    hasAnnots,
    qpdfOk,
    pdfToTextChars: pdfToTextStr.length,
    exifSensitiveTags: exif.sensitiveTagCount,
    binaryGtLeaksCount: binaryGtLeaks.length,
    structuralClean,
  };
}

async function runPdfCorpusSuite({ workDir }) {
  console.log('\n=== SUITE 3: Step2 Türkçe PDF Korpusu (16 PDF, 112 GT PII — Yapısal + Dijital Piksel Kapsama + Harici OCR) ===');
  const corpusDir = path.join(EXTERNAL_DIR, 'step2_pdf_corpus');
  const gtManifest = JSON.parse(fs.readFileSync(path.join(corpusDir, 'ground_truth.json'), 'utf8'));
  const pdfTmpDir = path.join(workDir, 'pdf_corpus');
  ensureDir(pdfTmpDir);

  const vitePort = 4455 + Math.floor(Math.random() * 150);
  const vite = await startViteDevServer(vitePort);
  const bridge = await startLocalFileBridge();
  const chrome = await launchChromeCdp();

  const perDoc = [];
  const leakedEntityDetails = [];

  try {
    await chrome.navigate(`${vite.url}/wasm-core-converter/`, 600);
    await chrome.evaluate(`(async () => {
      window.__ocr = await import('/wasm-core-converter/src/engines/ocrEngine.js');
      window.__pii = await import('/wasm-core-converter/src/engines/piiDetector.js');
      window.__red = await import('/wasm-core-converter/src/engines/redactionEngine.js');
      return true;
    })()`);

    for (let i = 0; i < gtManifest.documents.length; i += 1) {
      const docSpec = gtManifest.documents[i];
      const srcPath = path.join(corpusDir, docSpec.fileName);
      const inKey = `pdf_in_${docSpec.id}`;
      const outKey = `pdf_out_${docSpec.id}`;
      bridge.registerFile(inKey, srcPath);

      const res = await chrome.evaluate(`(async () => {
        const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${inKey}`)});
        const buf = await resp.arrayBuffer();
        const f = new File([buf], ${JSON.stringify(docSpec.fileName)}, { type: 'application/pdf' });
        const ocrRes = await window.__ocr.recognizePdfOcr(f, {
          lang: 'tur',
          pdfScale: 2.0,
          forceOcr: false,
          renderFirstPagePreview: false,
        });
        const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const out = await window.__red.redactPdfDocument(f, ocrRes.pages, piiRes.findings, {
          style: 'black',
          paddingPx: 3,
          pdfScale: 2.0,
        });
        const ab = await out.blob.arrayBuffer();
        await fetch(${JSON.stringify(`${bridge.baseUrl}/put/${outKey}`)}, { method: 'POST', body: ab });
        return {
          pages: ocrRes.pages.map((p) => ({
            pageNumber: p.pageNumber,
            width: p.width,
            height: p.height,
            method: p.method || p.source || null,
          })),
          findings: piiRes.findings.map((x) => ({
            category: x.category,
            value: x.value,
            pageNumber: x.pageNumber,
            boxes: x.boxes,
          })),
          redactedBoxCount: out.redactedBoxCount,
        };
      })()`);

      const outPdfPath = path.join(pdfTmpDir, `${docSpec.id}_redacted.pdf`);
      fs.writeFileSync(outPdfPath, bridge.getSavedOutput(outKey));

      const gtList = docSpec.pii || [];
      const dedupPreds = deduplicatePredictions(res.findings);
      const entityEval = evaluateEntityLevelPii(gtList, dedupPreds);
      const strictEval = evaluatePiiDetection(gtList, dedupPreds);

      // 1) Yapisal / ikili / EXIF / pdftotext adli denetim
      const structural = runPdfStructuralAudit(
        outPdfPath,
        gtList.map((p) => p.value)
      );

      // 2) Harici Tesseract 5.5.5 ile her redakte PDF sayfasini tara
      const renderDir = path.join(pdfTmpDir, `pages_${docSpec.id}`);
      ensureDir(renderDir);
      execFileSync('pdftoppm', ['-png', '-r', '200', outPdfPath, path.join(renderDir, 'p')], { stdio: 'pipe' });
      const pngs = fs.readdirSync(renderDir).filter((f) => f.endsWith('.png')).sort();
      let combinedExtOcr = '';
      for (const png of pngs) {
        const txt = await runExternalTesseractAsync(path.join(renderDir, png), '3');
        combinedExtOcr += `\n${txt}`;
      }

      const normExt = combinedExtOcr.toLowerCase().replace(/[\s.,;:()[\]{}'"`-]+/g, '');
      const mechLeaks = [...new Set(res.findings.map((f) => f.value))].filter((val) => {
        const nt = String(val || '').toLowerCase().replace(/[\s.,;:()[\]{}'"`-]+/g, '');
        return nt.length >= 4 && normExt.includes(nt);
      });

      // 3) Dijital PDF'lerde (isScanned === false) murekkep-agirlikli kesin pdftotext -bbox-layout gorsel kapsama olcumu
      let digitalVisualMap = null;
      if (!docSpec.isScanned && gtList.length > 0) {
        const { gtBoxesByEntity } = extractDigitalPdfGtBoxes(srcPath, gtList);
        // Orijinal PDF sayfalarini 144 DPI'da render ederek gercek glif murekkebi uzerinden kapsama olc
        const origRenderDir = path.join(pdfTmpDir, `orig_pages_${docSpec.id}`);
        ensureDir(origRenderDir);
        execFileSync('pdftoppm', ['-png', '-r', '144', srcPath, path.join(origRenderDir, 'p')], { stdio: 'pipe' });
        const origPngs = fs.readdirSync(origRenderDir).filter((f) => f.endsWith('.png')).sort();

        const pageMasks = new Map();
        for (const pg of res.pages) {
          const origPngPath = origPngs[pg.pageNumber - 1]
            ? path.join(origRenderDir, origPngs[pg.pageNumber - 1])
            : null;
          const origDecoded = origPngPath ? decodeImageRgba(origPngPath) : null;
          const w = origDecoded ? origDecoded.width : Math.max(1, Math.round(pg.width));
          const h = origDecoded ? origDecoded.height : Math.max(1, Math.round(pg.height));
          const rawPageBoxes = collectPageRedactionBoxes(res.findings, pg.pageNumber);
          const scaledPageBoxes = scaleBoxesToDimensions(rawPageBoxes, pg.width || w, pg.height || h, w, h);
          const { mask } = buildRedactionBinaryMask(w, h, scaledPageBoxes, { paddingPx: 3 });
          pageMasks.set(pg.pageNumber, { w, h, mask, unredactedRgba: origDecoded ? origDecoded.rgba : null });
        }

        digitalVisualMap = new Map();
        for (const item of gtBoxesByEntity) {
          if (item.boxes.length === 0) continue;
          let totalGtPx = 0;
          let totalCovPx = 0;
          const byPg = new Map();
          for (const b of item.boxes) {
            if (!byPg.has(b.pageNumber)) byPg.set(b.pageNumber, []);
            byPg.get(b.pageNumber).push(b);
          }
          for (const [pgNo, bList] of byPg.entries()) {
            const pm = pageMasks.get(pgNo);
            if (!pm) continue;
            const polys = bList.map((b) => {
              const sx = pm.w / b.pageWidthPt;
              const sy = pm.h / b.pageHeightPt;
              return [
                [b.x0 * sx, b.y0 * sy],
                [b.x1 * sx, b.y0 * sy],
                [b.x1 * sx, b.y1 * sy],
                [b.x0 * sx, b.y1 * sy],
              ];
            });
            const cov = pm.unredactedRgba
              ? computeInkWeightedVisualCoverage(polys, pm.w, pm.h, pm.mask, pm.unredactedRgba, { inkThreshold: 210 })
              : computeEntityVisualCoverage(polys, pm.w, pm.h, pm.mask);
            totalGtPx += cov.gtPixels;
            totalCovPx += cov.coveredPixels;
          }
          const coverage = totalGtPx > 0 ? totalCovPx / totalGtPx : 0;
          let status = 'unredacted';
          if (coverage >= 0.95) status = 'fully_redacted';
          else if (coverage >= 0.05) status = 'partially_redacted';
          digitalVisualMap.set(item.entityIndex, {
            coverage: Number(coverage.toFixed(4)),
            coveragePct: Number((coverage * 100).toFixed(2)),
            status,
          });
        }
      }

      const entityAudits = gtList.map((ent, idx) => {
        const leak = checkExternalOcrEntityLeak(combinedExtOcr, ent);
        const vis = digitalVisualMap ? digitalVisualMap.get(idx) || null : null;
        const entityMatched = entityEval.matchedGtIndices.has(idx);
        if (leak.status !== 'none') {
          leakedEntityDetails.push({
            docId: docSpec.id,
            tier: docSpec.tier,
            isScanned: docSpec.isScanned,
            category: ent.category,
            maskedValue: maskPiiPreview(ent.value, ent.category),
            entityMatched,
            postStatus: leak.status,
            detail: leak.detail,
            visualCoveragePct: vis ? vis.coveragePct : null,
          });
        }
        return {
          entityIndex: idx,
          category: ent.category,
          entityMatched,
          externalOcrLeakStatus: leak.status,
          visualCoverage: vis,
        };
      });

      perDoc.push({
        id: docSpec.id,
        tier: docSpec.tier,
        isScanned: docSpec.isScanned,
        pageCount: docSpec.pageCount,
        gtCount: gtList.length,
        detectedCount: res.findings.length,
        redactedBoxCount: res.redactedBoxCount,
        entTp: entityEval.tp,
        entFp: entityEval.fp,
        entFn: entityEval.fn,
        strictTp: strictEval.tp,
        strictFp: strictEval.fp,
        strictFn: strictEval.fn,
        structural,
        mechanismIntegrityLeaks: mechLeaks.length,
        externalOcrFullLeaks: entityAudits.filter((e) => e.externalOcrLeakStatus === 'full').length,
        externalOcrPartialLeaks: entityAudits.filter((e) => e.externalOcrLeakStatus === 'partial').length,
        entityAudits,
      });

      process.stdout.write(`\r   PDF Karartma Denetimi: ${i + 1}/${gtManifest.documents.length} (${docSpec.id})`);
    }
    console.log('');
  } finally {
    await chrome.close();
    await bridge.close();
    vite.proc.kill('SIGTERM');
  }

  // Ozetle
  const posDocs = perDoc.filter((d) => d.gtCount > 0);
  const negDocs = perDoc.filter((d) => d.gtCount === 0);
  const digitalPosDocs = posDocs.filter((d) => !d.isScanned);
  const scannedPosDocs = posDocs.filter((d) => d.isScanned);

  let entTp = 0, entFp = 0, entFn = 0;
  let strTp = 0, strFp = 0, strFn = 0;
  let totalGt = 0, extFull = 0, extPartial = 0, mechLeaks = 0;
  let structuralCleanCount = 0;
  let docCompleteEnt = 0, docCompleteStrict = 0, docZeroExtFull = 0, docZeroExtAny = 0;

  let digVisTotal = 0, digVisFull = 0, digVisPartial = 0, digVisUnred = 0, digVisCovSum = 0;
  let digDocCompleteVis95 = 0;

  for (const d of perDoc) {
    entTp += d.entTp; entFp += d.entFp; entFn += d.entFn;
    strTp += d.strictTp; strFp += d.strictFp; strFn += d.strictFn;
    mechLeaks += d.mechanismIntegrityLeaks;
    if (d.structural.structuralClean) structuralCleanCount += 1;

    if (d.gtCount === 0) continue;
    totalGt += d.gtCount;
    extFull += d.externalOcrFullLeaks;
    extPartial += d.externalOcrPartialLeaks;
    if (d.entFn === 0) docCompleteEnt += 1;
    if (d.strictFn === 0) docCompleteStrict += 1;
    if (d.externalOcrFullLeaks === 0) docZeroExtFull += 1;
    if (d.externalOcrFullLeaks === 0 && d.externalOcrPartialLeaks === 0) docZeroExtAny += 1;

    if (!d.isScanned) {
      let allVis95 = true;
      let hasAnyVis = false;
      for (const ea of d.entityAudits) {
        if (!ea.visualCoverage) continue;
        hasAnyVis = true;
        digVisTotal += 1;
        digVisCovSum += ea.visualCoverage.coverage;
        if (ea.visualCoverage.status === 'fully_redacted') digVisFull += 1;
        else if (ea.visualCoverage.status === 'partially_redacted') {
          digVisPartial += 1;
          allVis95 = false;
        } else {
          digVisUnred += 1;
          allVis95 = false;
        }
      }
      if (hasAnyVis && allVis95) digDocCompleteVis95 += 1;
    }
  }

  const summary = {
    totalPdfs: perDoc.length,
    positivePdfs: posDocs.length,
    digitalPositivePdfs: digitalPosDocs.length,
    scannedPositivePdfs: scannedPosDocs.length,
    negativeControlPdfs: negDocs.length,
    negativeControlWithFp: negDocs.filter((d) => d.detectedCount > 0).length,
    structuralCleanPdfs: `${structuralCleanCount}/${perDoc.length}`,
    totalGtEntities: totalGt,
    entityLevel: calcPrf(entTp, entFp, entFn),
    strictLevel: calcPrf(strTp, strFp, strFn),
    digitalPdfVisualCoverage: {
      alignedGtEntities: digVisTotal,
      meanCoveragePct: Number(((digVisCovSum / Math.max(1, digVisTotal)) * 100).toFixed(2)),
      fullyRedactedCount: digVisFull,
      fullyRedactedRatePct: Number(((digVisFull / Math.max(1, digVisTotal)) * 100).toFixed(2)),
      partiallyRedactedCount: digVisPartial,
      unredactedCount: digVisUnred,
      digitalDocsCompleteVisual95: `${digDocCompleteVis95}/${digitalPosDocs.length}`,
    },
    externalOcrAudit: {
      mechanismIntegrityLeaks: mechLeaks,
      gtFullLeaks: extFull,
      gtFullLeakRatePct: Number(((extFull / Math.max(1, totalGt)) * 100).toFixed(2)),
      gtPartialLeaks: extPartial,
      gtPartialLeakRatePct: Number(((extPartial / Math.max(1, totalGt)) * 100).toFixed(2)),
      gtAnyLeaks: extFull + extPartial,
      gtAnyLeakRatePct: Number((((extFull + extPartial) / Math.max(1, totalGt)) * 100).toFixed(2)),
    },
    documentLevel: {
      completeDetectionEntityCount: docCompleteEnt,
      completeDetectionEntityRatePct: Number(((docCompleteEnt / Math.max(1, posDocs.length)) * 100).toFixed(2)),
      completeDetectionStrictCount: docCompleteStrict,
      completeDetectionStrictRatePct: Number(((docCompleteStrict / Math.max(1, posDocs.length)) * 100).toFixed(2)),
      zeroExternalOcrFullLeakDocsCount: docZeroExtFull,
      zeroExternalOcrFullLeakDocsRatePct: Number(((docZeroExtFull / Math.max(1, posDocs.length)) * 100).toFixed(2)),
      zeroExternalOcrAnyLeakDocsCount: docZeroExtAny,
      zeroExternalOcrAnyLeakDocsRatePct: Number(((docZeroExtAny / Math.max(1, posDocs.length)) * 100).toFixed(2)),
    },
    leakedEntityDetails,
    perDocument: perDoc.map(({ entityAudits, ...rest }) => rest),
  };

  console.log(
    `   [Step2 PDF (16)] Structural=${summary.structuralCleanPdfs} | EntF1=${summary.entityLevel.f1Pct}% | StrictF1=${summary.strictLevel.f1Pct}% | ` +
      `DigitalVisCov=${summary.digitalPdfVisualCoverage.meanCoveragePct}% (Full=${digVisFull}/${digVisTotal}) | ` +
      `ExtOCR Leaks(Full/Part)=${extFull}/${extPartial} | DocZeroLeak(Full/Any)=${docZeroExtFull}/${posDocs.length} / ${docZeroExtAny}/${posDocs.length} | MechLeaks=${mechLeaks}`
  );

  return summary;
}

function buildMarkdownSummary(report) {
  const lines = [];
  lines.push(`# Bağımsız Karartma Doğrulama Raporu (${report.tag})`);
  lines.push('');
  lines.push(`- **Oluşturulma:** \`${report.generatedAt}\``);
  lines.push(`- **Git Commit:** \`${report.gitCommit}\``);
  lines.push(`- **Bağımsız Doğrulama Araçları:** \`${report.independentTools.tesseract}\`, \`exiftool ${report.independentTools.exiftool}\`, \`${report.independentTools.qpdf}\``);
  lines.push(`- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \\cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.`);
  lines.push('');

  lines.push('## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)');
  lines.push('');
  lines.push('| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');

  if (report.suites.synth) {
    const s = report.suites.synth.overall;
    lines.push(
      `| **${report.suites.synth.datasetName}** | ${s.positiveDocs} / ${s.negativeDocs} | ${s.totalGtEntities} | ${s.strictLevel.f1Pct} | ${s.entityLevel.f1Pct} | **${s.visualCoverage.meanCoveragePct}** | ${s.visualCoverage.fullyRedactedCount}/${s.totalGtEntities} (%${s.visualCoverage.fullyRedactedRatePct}) | ${s.externalOcrAudit.gtFullLeaks} / ${s.externalOcrAudit.gtPartialLeaks} (%${s.externalOcrAudit.gtAnyLeakRatePct}) | Piksel: ${s.externalOcrAudit.mechanismPixelIntegrityPassDocs} (Yankı: ${s.externalOcrAudit.crossEntityOrDuplicateEchoLeaks}) | ${s.documentLevel.completeDetectionEntityCount}/${s.positiveDocs} (%${s.documentLevel.completeDetectionEntityRatePct}) | Görsel ≥%95: ${s.documentLevel.completeVisualRedaction95Count}/${s.positiveDocs} (%${s.documentLevel.completeVisualRedaction95RatePct}) |`
    );
  }
  if (report.suites.iphone) {
    const p = report.suites.iphone;
    lines.push(
      `| **Gerçek iPhone 13 (22 Foto)** | ${p.positivePhotos} / ${p.negativeControlPhotos} | ${p.totalGtEntities} | ${p.strictLevel.f1Pct} | ${p.entityLevel.f1Pct} | — *(harici OCR önce/sonra)* | Önce okunabilen: ${p.externalOcrAudit.preRedactionBaselineFullReadable}→Sonra: ${p.externalOcrAudit.postRedactionGtFullLeaks} | ${p.externalOcrAudit.postRedactionGtFullLeaks} / ${p.externalOcrAudit.postRedactionGtPartialLeaks} (%${p.externalOcrAudit.postRedactionGtAnyLeakRatePct}) | Piksel: ${p.externalOcrAudit.mechanismPixelIntegrityPassPhotos} (Yankı: ${p.externalOcrAudit.crossEntityOrDuplicateEchoLeaks}) | ${p.documentLevel.completeDetectionEntityCount}/${p.positivePhotos} (%${p.documentLevel.completeDetectionEntityRatePct}) | Sıfır Tam/Herhangi Sızıntı: ${p.documentLevel.zeroExternalOcrFullLeakDocsCount}/${p.positivePhotos} (%${p.documentLevel.zeroExternalOcrFullLeakDocsRatePct}) / ${p.documentLevel.zeroExternalOcrAnyLeakDocsCount}/${p.positivePhotos} (%${p.documentLevel.zeroExternalOcrAnyLeakDocsRatePct}) |`
    );
  }
  if (report.suites.pdf) {
    const d = report.suites.pdf;
    lines.push(
      `| **Türkçe PDF Korpusu (16 PDF)** | ${d.positivePdfs} / ${d.negativeControlPdfs} | ${d.totalGtEntities} | ${d.strictLevel.f1Pct} | ${d.entityLevel.f1Pct} | **${d.digitalPdfVisualCoverage.meanCoveragePct}** *(8 dijital PDF)* | Dijital: ${d.digitalPdfVisualCoverage.fullyRedactedCount}/${d.digitalPdfVisualCoverage.alignedGtEntities} (%${d.digitalPdfVisualCoverage.fullyRedactedRatePct}) | ${d.externalOcrAudit.gtFullLeaks} / ${d.externalOcrAudit.gtPartialLeaks} (%${d.externalOcrAudit.gtAnyLeakRatePct}) | ${d.externalOcrAudit.mechanismIntegrityLeaks} (Yapısal: ${d.structuralCleanPdfs}) | ${d.documentLevel.completeDetectionEntityCount}/${d.positivePdfs} (%${d.documentLevel.completeDetectionEntityRatePct}) | Sıfır Tam/Herhangi Sızıntı: ${d.documentLevel.zeroExternalOcrFullLeakDocsCount}/${d.positivePdfs} (%${d.documentLevel.zeroExternalOcrFullLeakDocsRatePct}) / ${d.documentLevel.zeroExternalOcrAnyLeakDocsCount}/${d.positivePdfs} (%${d.documentLevel.zeroExternalOcrAnyLeakDocsRatePct}) |`
    );
  }

  if (report.suites.synth) {
    lines.push('');
    lines.push(`## 2. ${report.suites.synth.datasetName} — Katman ve Kategori Bazlı Görsel Karartma Kapsamı`);
    lines.push('');
    lines.push('| Katman | Belge | Katı F1 (%) | Esnek F1 (%) | Ort. Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi (%5–95) | Açıkta (<%5) | Belge Tam Karartma (≥%95) | Harici OCR Sızıntı (Tam/Kısmi) |');
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const [st, g] of Object.entries(report.suites.synth.byStratum)) {
      lines.push(
        `| **${st}** | ${g.positiveDocs} | ${g.strictLevel.f1Pct} | ${g.entityLevel.f1Pct} | ${g.visualCoverage.meanCoveragePct} | ${g.visualCoverage.fullyRedactedCount}/${g.totalGtEntities} (%${g.visualCoverage.fullyRedactedRatePct}) | ${g.visualCoverage.partiallyRedactedCount} | ${g.visualCoverage.unredactedCount} | ${g.documentLevel.completeVisualRedaction95Count}/${g.positiveDocs} (%${g.documentLevel.completeVisualRedaction95RatePct}) | ${g.externalOcrAudit.gtFullLeaks} / ${g.externalOcrAudit.gtPartialLeaks} |`
      );
    }

    lines.push('');
    lines.push('| Kategori | GT | Varlık Recall (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi | Açıkta | Harici OCR Sızıntı (Tam/Kısmi) |');
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const [cat, c] of Object.entries(report.suites.synth.byCategory)) {
      lines.push(
        `| \`${cat}\` | ${c.gtCount} | ${c.entityRecallPct} | ${c.meanVisualCoveragePct} | ${c.fullyRedactedCount}/${c.gtCount} (%${c.fullyRedactedRatePct}) | ${c.partiallyRedactedCount} | ${c.unredactedCount} | ${c.externalOcrFullLeaks} / ${c.externalOcrPartialLeaks} |`
      );
    }

    lines.push('');
    lines.push(`- **Tespit edilip kısmi kapsanan (entityMatched=true, coverage<%95) öğe sayısı:** \`${report.suites.synth.partialDetectedSpanCases.length}\` (toplam açıkta/kısmi: \`${report.suites.synth.overall.visualCoverage.residualNotFullyRedactedCount}\`; bunun \`${report.suites.synth.overall.visualCoverage.visualGapFromMissedDetectionFn}\` adedi kaçırılan tespit FN, \`${report.suites.synth.overall.visualCoverage.visualGapFromPartialDetectedSpan}\` adedi kısmi eşleşen kutu kaynaklı).`);
  }

  if (report.suites.iphone) {
    lines.push('');
    lines.push('## 3. Gerçek iPhone 13 (22 Fotoğraf) — Harici OCR Sızıntı Dökümü');
    lines.push('');
    if (report.suites.iphone.leakedEntityDetails.length === 0) {
      lines.push('Harici OCR (PSM 3 + PSM 6) altında hiçbir GT PII sızıntısı tespit edilmedi.');
    } else {
      lines.push('| Belge | Kategori | Maskeli Değer | Varlık Tespit Edildi mi? | Önce OCR | Sonra OCR | Kök Neden | Ayrıntı |');
      lines.push('|---|---|---|---|---|---|---|---|');
      for (const l of report.suites.iphone.leakedEntityDetails) {
        lines.push(
          `| \`${l.docId}\` | \`${l.category}\` | \`${l.maskedValue}\` | ${l.entityMatched ? 'Evet' : 'Hayır (FN)'} | ${l.preStatus} | **${l.postStatus}** | \`${l.cause}\` | ${l.detail} |`
        );
      }
    }
  }

  if (report.suites.pdf) {
    lines.push('');
    lines.push('## 4. Türkçe PDF Korpusu (16 PDF) — Harici OCR Sızıntı Dökümü');
    lines.push('');
    if (report.suites.pdf.leakedEntityDetails.length === 0) {
      lines.push('Harici OCR altında hiçbir GT PII sızıntısı tespit edilmedi.');
    } else {
      lines.push('| Belge | Katman | Kategori | Maskeli Değer | Varlık Tespit | Sonra OCR | Dijital Kapsama (%) | Ayrıntı |');
      lines.push('|---|---|---|---|---|---|---:|---|');
      for (const l of report.suites.pdf.leakedEntityDetails) {
        lines.push(
          `| \`${l.docId}\` | \`${l.tier}\` | \`${l.category}\` | \`${l.maskedValue}\` | ${l.entityMatched ? 'Evet' : 'Hayır (FN)'} | **${l.postStatus}** | ${l.visualCoveragePct ?? '—'} | ${l.detail} |`
        );
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

function provenance(args) {
  const engine = CUSTOM_SRC_ROOT || path.join(REPO_ROOT, 'src');
  const git = (...params) => execFileSync('git', params, {cwd: REPO_ROOT, encoding:'utf8'}).trim();
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const digest = (root, files) => sha(JSON.stringify(files.sort().map(f => [f,sha(fs.readFileSync(path.join(root,f)))])));
  const commit = git('rev-parse', '--verify', (process.env.WASMDOC_ENGINE || 'HEAD')+'^{commit}');
  const files = fs.readdirSync(engine,{recursive:true}).filter(f=>path.basename(f) !== '.DS_Store' && fs.statSync(path.join(engine,f)).isFile());
  const expected = git('ls-tree','-r',commit+':src').split('\n');
  const blobs = new Map(expected.map(row=>{const [meta,name]=row.split('\t');return [name,meta.split(' ')[2]];}));
  if (files.length !== blobs.size || files.some(f=>{
    const b = fs.readFileSync(path.join(engine,f));
    return createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex') !== blobs.get(f);
  })) throw Error('Motor dosyaları belirtilen commit ile uyuşmuyor');
  const inputs = {};
  if(args.suites.includes('synth')){
    const docs=JSON.parse(fs.readFileSync(path.join(args.synthDir,'corpus_ground_truth_full.json'))).documents;
    inputs.synth=digest(args.synthDir,['corpus_ground_truth_full.json','gt_pii_boxes.json',...docs.map(d=>d.imageFile)]);
  }
  if(args.suites.includes('iphone')){
    const root=path.join(EXTERNAL_DIR,'real_camera');
    inputs.iphone=digest(root,['originals/ground_truth_10_sayfa.json',...fs.readdirSync(root).filter(f=>/\.jpg$/i.test(f)).map(f=>'_debug_outputs/warped_'+path.parse(f).name+'.png')]);
  }
  if(args.suites.includes('pdf')){
    if(CUSTOM_SRC_ROOT) throw Error('PDF tarayıcı testi yalnızca etkin çalışma ağacını kullanabilir');
    const root=path.join(EXTERNAL_DIR,'step2_pdf_corpus');
    inputs.pdf=digest(root,fs.readdirSync(root).filter(f=>/\.pdf$|^ground_truth.json$/i.test(f)));
  }
  return {engineCommit:commit,engineSourceSha256:digest(engine,files),datasetSha256:inputs,
    protocolVersion:'1.1',benchmarkCommit:git('rev-parse','HEAD'),benchmarkSha256:digest(path.join(REPO_ROOT,'benchmarks/paper_upgrades/redaction_audit'),['audit_metrics.mjs','eval_independent_redaction_audit.mjs'])};
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const source = provenance(args);
  const outDir = path.join(process.env.WASMDOC_AUDIT_OUT || path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/redaction_audit'), args.tag);
  ensureDir(outDir);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `wasmdoc-redaudit-${args.tag}-`));

  const t0 = Date.now();
  const suites = {};
  try {
    if (args.suites.includes('synth')) {
      suites.synth = await runSynthSuite({
        synthDir: args.synthDir,
        synthName: args.synthName,
        workDir,
      });
    }
    if (args.suites.includes('iphone')) {
      const tessWorkers = await createTesseractPool(OCR_WORKERS);
      try {
        suites.iphone = await runIphoneSuite({ workDir, tessWorkers });
      } finally {
        await terminateTesseractPool(tessWorkers);
      }
    }
    if (args.suites.includes('pdf')) {
      suites.pdf = await runPdfCorpusSuite({ workDir });
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  const report = {
    provenance: source,
    tag: args.tag,
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
    independentTools: {
      exiftool: execFileSync('exiftool', ['-ver'], { encoding: 'utf8' }).trim(),
      qpdf: execFileSync('qpdf', ['--version'], { encoding: 'utf8' }).split('\n')[0].trim(),
      tesseract: execFileSync('tesseract', ['--version'], { encoding: 'utf8' }).split('\n')[0].trim(),
    },
    suites,
  };

  const jsonPath = path.join(outDir, 'independent_redaction_audit.json');
  const mdPath = path.join(outDir, 'summary.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(mdPath, buildMarkdownSummary(report), 'utf8');

  if (suites.synth) {
    writeCsv(
      path.join(outDir, 'synth_per_document.csv'),
      [
        'id',
        'docType',
        'stratum',
        'gtCount',
        'detectedCount',
        'redactedBoxCount',
        'entTp',
        'entFp',
        'entFn',
        'strictTp',
        'strictFp',
        'strictFn',
        'meanVisualCoveragePct',
        'fullyRedactedEntities',
        'partiallyRedactedEntities',
        'unredactedEntities',
        'mechanismPixelIntegrityOk',
        'crossEntityOrDuplicateEchoLeaks',
        'externalOcrFullLeaks',
        'externalOcrPartialLeaks',
        'overRedactedAreaPct',
      ],
      suites.synth.perDocument
    );
  }
  if (suites.iphone) {
    writeCsv(
      path.join(outDir, 'iphone_per_photo.csv'),
      [
        'id',
        'fileName',
        'gtCount',
        'detectedCount',
        'redactedBoxCount',
        'entTp',
        'entFp',
        'entFn',
        'strictTp',
        'strictFp',
        'strictFn',
        'mechanismPixelIntegrityOk',
        'crossEntityOrDuplicateEchoLeaks',
        'postFullLeaks',
        'postPartialLeaks',
        'outputExifSensitiveTags',
      ],
      suites.iphone.perPhoto
    );
  }
  if (suites.pdf) {
    writeCsv(
      path.join(outDir, 'pdf_per_document.csv'),
      [
        'id',
        'tier',
        'isScanned',
        'pageCount',
        'gtCount',
        'detectedCount',
        'redactedBoxCount',
        'entTp',
        'entFp',
        'entFn',
        'strictTp',
        'strictFp',
        'strictFn',
        'mechanismIntegrityLeaks',
        'externalOcrFullLeaks',
        'externalOcrPartialLeaks',
      ],
      suites.pdf.perDocument
    );
  }

  console.log(`\nTamamlandi (${report.elapsedSec} sn) -> ${outDir}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
