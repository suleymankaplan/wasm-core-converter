import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  writeCsv,
} from '../step1/common.mjs';
import { launchChromeCdp, startLocalFileBridge } from '../common/chrome_cdp.mjs';

const { stripJpegMetadataLossless } = await importRepoModule('src/utils/jpegLosslessSanitizer.js');

const REAL_DIR = path.join(EXTERNAL_DIR, 'real_datasets');
const RG_DIR = path.join(REAL_DIR, 'resmigazete');
const DL_DIR = path.join(REAL_DIR, 'doclaynet');
const CAM_DIR = path.join(EXTERNAL_DIR, 'real_camera');
const DS_DIR = path.join(EXTERNAL_DIR, 'docscanner/images');
const OUT_DIR = process.env.STEP3_OUT_DIR
  ? path.resolve(REPO_ROOT, process.env.STEP3_OUT_DIR)
  : path.join(REPO_ROOT, 'benchmarks/results/step3_real');

const SENSITIVE_EXIF_KEY_REGEX =
  /(author|creator|producer|title|subject|keywords|gps|make|model|serial|lens|software|thumbnail|mpimage|makernote|xmp|creatortool|documentid|instanceid|history|comment|iptc|photoshop|createdate|modifydate|datetimeoriginal|offsettime)/i;

function runExiftool(filePath) {
  const out = execFileSync('exiftool', ['-j', '-a', '-u', '-G1', filePath], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const parsed = JSON.parse(out)[0] || {};
  const sensitiveTags = {};
  let gpsTagCount = 0;
  let xmpTagCount = 0;
  let makerOrMpoCount = 0;

  for (const [k, v] of Object.entries(parsed)) {
    if (k.startsWith('System:') || k.startsWith('File:') || k === 'SourceFile' || k === 'ExifTool:ExifToolVersion') {
      continue;
    }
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
    if (/xmp/i.test(k)) xmpTagCount += 1;
    if (/(makernote|mpf|mpimage|apple)/i.test(k)) makerOrMpoCount += 1;
    if (SENSITIVE_EXIF_KEY_REGEX.test(k) || k.startsWith('PDF:') || k.startsWith('EXIF:') || k.startsWith('XMP')) {
      sensitiveTags[k] = typeof v === 'string' && v.length > 80 ? `${v.slice(0, 80)}...` : v;
    }
  }
  return {
    sensitiveTagCount: Object.keys(sensitiveTags).length,
    gpsTagCount,
    xmpTagCount,
    makerOrMpoCount,
    sensitiveTagKeys: Object.keys(sensitiveTags).sort(),
  };
}

function runPdfAudit(pdfPath) {
  const rawBytes = fs.readFileSync(pdfPath);
  const latin1 = rawBytes.toString('latin1');
  const eofCount = (latin1.match(/%%EOF/g) || []).length;
  const hasObjStm = /\/ObjStm\b/.test(latin1);
  const hasXmp = /<\?xpacket|<x:xmpmeta/i.test(latin1);
  const hasInfo = /\/Info\s+\d+\s+\d+\s+R/.test(latin1);
  const hasAnnots = /\/Annots\b/.test(latin1);

  let qpdfOk = true;
  const tmpQdf = `${pdfPath}.qdf.tmp`;
  try {
    execFileSync('qpdf', ['--qdf', '--object-streams=disable', pdfPath, tmpQdf], {
      stdio: 'pipe',
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch {
    qpdfOk = false;
  } finally {
    fs.rmSync(tmpQdf, { force: true });
  }

  let pdfToTextChars = 0;
  try {
    pdfToTextChars = execFileSync('pdftotext', [pdfPath, '-'], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }).trim().length;
  } catch {}

  const exif = runExiftool(pdfPath);
  return {
    bytes: rawBytes.byteLength,
    eofCount,
    hasObjStm,
    hasXmp,
    hasInfo,
    hasAnnots,
    qpdfOk,
    pdfToTextChars,
    exif,
  };
}

function runExternalTesseractOnImage(imgPath, targetTokens = []) {
  const txt = execFileSync('tesseract', [imgPath, 'stdout', '-l', 'tur', '--psm', '3'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
  const normOcr = txt.toLowerCase().replace(/[\s.,;:()[\]{}'"`-]+/g, '');
  const visualLeaks = [];
  for (const token of targetTokens) {
    const nt = String(token || '')
      .toLowerCase()
      .replace(/[\s.,;:()[\]{}'"`-]+/g, '');
    if (nt.length >= 4 && normOcr.includes(nt)) visualLeaks.push(token);
  }
  return { ocrCharCount: txt.trim().length, visualLeaks };
}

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
  throw new Error(`Vite başlatılamadı (${url}).`);
}

async function main() {
  ensureDir(OUT_DIR);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-step3-real-'));
  const vitePort = 4425 + Math.floor(Math.random() * 150);
  const vite = await startViteDevServer(vitePort);
  const bridge = await startLocalFileBridge();
  const chrome = await launchChromeCdp();

  const csvRows = [];
  const pdfAuditResults = [];
  const imageAuditResults = [];

  try {
    await chrome.navigate(`${vite.url}/wasm-core-converter/`, 600);
    await chrome.evaluate(`(async () => {
      window.__san = await import('/wasm-core-converter/src/engines/pdfSanitizeEngine.js');
      window.__ocr = await import('/wasm-core-converter/src/engines/ocrEngine.js');
      window.__pii = await import('/wasm-core-converter/src/engines/piiDetector.js');
      window.__red = await import('/wasm-core-converter/src/engines/redactionEngine.js');
      return true;
    })()`);

    // 1) 12 Gerçek T.C. Resmî Gazete PDF (doğal olarak XMP + /Info + EOF=2 + /ObjStm içeren gerçek kamu belgeleri)
    const rgManifest = JSON.parse(fs.readFileSync(path.join(RG_DIR, 'manifest.json'), 'utf8'));
    const rgCases = rgManifest.filter((d) => d.pageCount <= 6).slice(0, 12);

    // 2) 6 Gerçek DocLayNet-v1.2 PDF (her 6 kategoriden 1'er gerçek IBM KDD '22 PDF)
    const dlManifest = JSON.parse(fs.readFileSync(path.join(DL_DIR, 'manifest.json'), 'utf8'));
    const seenCats = new Set();
    const dlCases = [];
    for (const d of dlManifest) {
      if (!seenCats.has(d.category)) {
        seenCats.add(d.category);
        dlCases.push(d);
      }
    }

    const allPdfTargets = [
      ...rgCases.map((d) => ({ dataset: 'resmigazete_pdf', id: d.id, fileName: d.fileName, fullPath: path.join(RG_DIR, d.fileName) })),
      ...dlCases.map((d) => ({ dataset: 'doclaynet_v1_2', id: d.id, fileName: d.fileName, fullPath: path.join(DL_DIR, d.fileName) })),
    ];

    console.log(`1) ${allPdfTargets.length} gerçek PDF (12 Resmî Gazete + 6 DocLayNet-v1.2) üzerinde rewrite & flatten adli denetimi...`);
    for (let i = 0; i < allPdfTargets.length; i += 1) {
      const target = allPdfTargets[i];
      const inAudit = runPdfAudit(target.fullPath);
      const inKey = `pdf_in_${target.id}`;
      bridge.registerFile(inKey, target.fullPath);

      for (const mode of ['rewrite', 'flatten']) {
        const outKey = `pdf_out_${target.id}_${mode}`;
        let errorMsg = null;
        try {
          await chrome.evaluate(`(async () => {
            const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${inKey}`)});
            const buf = await resp.arrayBuffer();
            const f = new File([buf], ${JSON.stringify(target.fileName)}, { type: 'application/pdf' });
            const res = await window.__san.sanitizePdfFile(f, { pdfSanitizeMode: ${JSON.stringify(mode)} });
            const ab = await res.blob.arrayBuffer();
            await fetch(${JSON.stringify(`${bridge.baseUrl}/put/${outKey}`)}, { method: 'POST', body: ab });
            return true;
          })()`);
        } catch (err) {
          errorMsg = err.message;
        }

        if (errorMsg) {
          pdfAuditResults.push({ dataset: target.dataset, id: target.id, mode, error: errorMsg, passed: false, input: inAudit });
          csvRows.push({
            dataset: target.dataset,
            caseId: `${target.id}__${mode}`,
            inputSensitiveTags: inAudit.exif.sensitiveTagCount,
            outputSensitiveTags: null,
            inputEof: inAudit.eofCount,
            outputEof: null,
            inputObjStm: inAudit.hasObjStm,
            outputObjStm: null,
            inputXmp: inAudit.hasXmp,
            outputXmp: null,
            outputPdfToTextChars: null,
            externalOcrVisualLeaks: null,
            passed: false,
          });
          console.log(`   [ERR] ${target.id} (${mode}): ${errorMsg}`);
          continue;
        }

        const outPath = path.join(workDir, `${target.id}_${mode}.pdf`);
        fs.writeFileSync(outPath, bridge.getSavedOutput(outKey));
        const outAudit = runPdfAudit(outPath);

        const passed =
          outAudit.eofCount === 1 &&
          !outAudit.hasObjStm &&
          !outAudit.hasXmp &&
          !outAudit.hasInfo &&
          !outAudit.hasAnnots &&
          outAudit.exif.sensitiveTagCount === 0 &&
          (mode === 'flatten' ? outAudit.pdfToTextChars === 0 : true);

        pdfAuditResults.push({
          dataset: target.dataset,
          id: target.id,
          mode,
          passed,
          input: inAudit,
          output: outAudit,
        });
        csvRows.push({
          dataset: target.dataset,
          caseId: `${target.id}__${mode}`,
          inputSensitiveTags: inAudit.exif.sensitiveTagCount,
          outputSensitiveTags: outAudit.exif.sensitiveTagCount,
          inputEof: inAudit.eofCount,
          outputEof: outAudit.eofCount,
          inputObjStm: inAudit.hasObjStm,
          outputObjStm: outAudit.hasObjStm,
          inputXmp: inAudit.hasXmp,
          outputXmp: outAudit.hasXmp,
          outputPdfToTextChars: outAudit.pdfToTextChars,
          externalOcrVisualLeaks: null,
          passed,
        });
      }
      process.stdout.write(`\r   PDF adli denetim: ${i + 1}/${allPdfTargets.length} (${target.id})`);
    }
    console.log('');

    // 3) 8 Gerçek Akıllı Telefon Fotoğrafı (5 gerçek iPhone 13 + 3 gerçek DocScanner)
    const camTargets = [
      ...['P01_normal.jpg', 'P02_egik.jpg', 'P04_golge.jpg', 'P06_daginik.jpg', 'P08_egik.jpg'].map((f) => ({
        dataset: 'real_iphone13',
        id: f.replace(/\.jpg$/i, ''),
        fileName: f,
        rawPath: path.join(CAM_DIR, f),
        warpedPath: path.join(CAM_DIR, '_debug_outputs', `warped_${f.replace(/\.jpg$/i, '.png')}`),
        runRedaction: true,
      })),
      ...['docscan_01_handwritten_S1.jpg', 'docscan_17_printed_a4_S1.jpg', 'docscan_31_receipts_S1.jpg'].map((f) => ({
        dataset: 'docscanner',
        id: f.replace(/\.jpg$/i, ''),
        fileName: f,
        rawPath: path.join(DS_DIR, f),
        warpedPath: path.join(DS_DIR, f),
        runRedaction: false,
      })),
    ];

    console.log(`2) ${camTargets.length} gerçek akıllı telefon fotoğrafı (ExifTool + harici Tesseract 5.5.5)...`);
    for (const ct of camTargets) {
      if (!fs.existsSync(ct.rawPath)) continue;
      const inExif = runExiftool(ct.rawPath);
      const rawBytes = new Uint8Array(fs.readFileSync(ct.rawPath));
      const losslessRes = stripJpegMetadataLossless(rawBytes);

      let losslessExif = null;
      if (losslessRes.ok && losslessRes.bytes) {
        const llPath = path.join(workDir, `ll_${ct.fileName}`);
        fs.writeFileSync(llPath, losslessRes.bytes);
        losslessExif = runExiftool(llPath);
      }

      const inKey = `img_in_${ct.id}`;
      const outKey = `img_out_${ct.id}`;
      bridge.registerFile(inKey, ct.warpedPath);

      const redRes = await chrome.evaluate(`(async () => {
        const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${inKey}`)});
        const buf = await resp.arrayBuffer();
        const mime = ${JSON.stringify(ct.warpedPath.endsWith('.png') ? 'image/png' : 'image/jpeg')};
        const f = new File([buf], ${JSON.stringify(ct.fileName)}, { type: mime });
        let findings = [];
        let srcW = 0, srcH = 0;
        if (${JSON.stringify(ct.runRedaction)}) {
          const ocrRes = await window.__ocr.recognizeImageOcr(f, { lang: 'tur' });
          const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
          findings = piiRes.findings;
          srcW = ocrRes.pages[0].width;
          srcH = ocrRes.pages[0].height;
        }
        const out = await window.__red.redactImageDocument(f, findings, {
          sourceWidth: srcW,
          sourceHeight: srcH,
          fileName: ${JSON.stringify(ct.fileName)},
          style: 'black',
          outputFormat: 'png',
        });
        const ab = await out.blob.arrayBuffer();
        await fetch(${JSON.stringify(`${bridge.baseUrl}/put/${outKey}`)}, { method: 'POST', body: ab });
        return {
          detectedValues: findings.map((x) => x.value),
          redactedBoxCount: out.redactedBoxCount,
        };
      })()`);

      const outPath = path.join(workDir, `out_${ct.id}.png`);
      fs.writeFileSync(outPath, bridge.getSavedOutput(outKey));
      const outExif = runExiftool(outPath);
      const extOcr = ct.runRedaction
        ? runExternalTesseractOnImage(outPath, [...new Set(redRes.detectedValues)])
        : { ocrCharCount: 0, visualLeaks: [] };

      const passed =
        outExif.sensitiveTagCount === 0 &&
        outExif.gpsTagCount === 0 &&
        outExif.makerOrMpoCount === 0 &&
        extOcr.visualLeaks.length === 0;

      imageAuditResults.push({
        dataset: ct.dataset,
        id: ct.id,
        inputExif: inExif,
        losslessStrip: {
          ok: losslessRes.ok,
          orientation: losslessRes.orientation,
          losslessSafe: losslessRes.losslessSafe,
          outputSensitiveTags: losslessExif ? losslessExif.sensitiveTagCount : null,
          outputGpsTags: losslessExif ? losslessExif.gpsTagCount : null,
        },
        outputExif: outExif,
        redactedBoxCount: redRes.redactedBoxCount,
        externalOcrVisualLeaks: extOcr.visualLeaks,
        passed,
      });
      csvRows.push({
        dataset: ct.dataset,
        caseId: ct.id,
        inputSensitiveTags: inExif.sensitiveTagCount,
        outputSensitiveTags: outExif.sensitiveTagCount,
        inputEof: null,
        outputEof: null,
        inputObjStm: null,
        outputObjStm: null,
        inputXmp: inExif.xmpTagCount > 0,
        outputXmp: outExif.xmpTagCount > 0,
        outputPdfToTextChars: null,
        externalOcrVisualLeaks: extOcr.visualLeaks.length,
        passed,
      });
      console.log(
        `   [${ct.dataset}] ${ct.id}: passed=${passed} | tags ${inExif.sensitiveTagCount}→${outExif.sensitiveTagCount} | GPS ${inExif.gpsTagCount}→${outExif.gpsTagCount} | extOCRLeaks=${extOcr.visualLeaks.length}`
      );
    }

    const rgRewrite = pdfAuditResults.filter((r) => r.dataset === 'resmigazete_pdf' && r.mode === 'rewrite');
    const rgFlatten = pdfAuditResults.filter((r) => r.dataset === 'resmigazete_pdf' && r.mode === 'flatten');
    const dlRewrite = pdfAuditResults.filter((r) => r.dataset === 'doclaynet_v1_2' && r.mode === 'rewrite');
    const dlFlatten = pdfAuditResults.filter((r) => r.dataset === 'doclaynet_v1_2' && r.mode === 'flatten');

    const totalCases = csvRows.length;
    const passedCases = csvRows.filter((r) => r.passed).length;

    const report = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      frozenEngineCommit: '1905266',
      independentTools: {
        exiftool: execFileSync('exiftool', ['-ver'], { encoding: 'utf8' }).trim(),
        qpdf: execFileSync('qpdf', ['--version'], { encoding: 'utf8' }).split('\n')[0].trim(),
        tesseract: execFileSync('tesseract', ['--version'], { encoding: 'utf8' }).split('\n')[0].trim(),
      },
      summary: {
        totalCases,
        passedCases,
        failedCases: totalCases - passedCases,
        passRatePct: Number(((passedCases / totalCases) * 100).toFixed(2)),
        resmiGazeteRewritePass: `${rgRewrite.filter((r) => r.passed).length}/${rgRewrite.length}`,
        resmiGazeteFlattenPass: `${rgFlatten.filter((r) => r.passed).length}/${rgFlatten.length}`,
        doclaynetRewritePass: `${dlRewrite.filter((r) => r.passed).length}/${dlRewrite.length}`,
        doclaynetFlattenPass: `${dlFlatten.filter((r) => r.passed).length}/${dlFlatten.length}`,
        realImagesPass: `${imageAuditResults.filter((r) => r.passed).length}/${imageAuditResults.length}`,
        resmiGazeteNaturalInputMetadata: {
          docsWithXmp: rgRewrite.filter((r) => r.input?.hasXmp).length,
          docsWithMultiEof: rgRewrite.filter((r) => (r.input?.eofCount || 0) > 1).length,
          docsWithObjStm: rgRewrite.filter((r) => r.input?.hasObjStm).length,
          avgSensitiveTagsBefore: Number(
            (rgRewrite.reduce((s, r) => s + (r.input?.exif?.sensitiveTagCount || 0), 0) / Math.max(1, rgRewrite.length)).toFixed(1)
          ),
          avgSensitiveTagsAfterRewrite: Number(
            (rgRewrite.reduce((s, r) => s + (r.output?.exif?.sensitiveTagCount || 0), 0) / Math.max(1, rgRewrite.length)).toFixed(1)
          ),
          avgSensitiveTagsAfterFlatten: Number(
            (rgFlatten.reduce((s, r) => s + (r.output?.exif?.sensitiveTagCount || 0), 0) / Math.max(1, rgFlatten.length)).toFixed(1)
          ),
        },
      },
      pdfAuditResults,
      imageAuditResults,
    };

    const jsonPath = path.join(OUT_DIR, 'step3_real_forensic_results.json');
    const csvPath = path.join(OUT_DIR, 'step3_real_forensic_per_file.csv');
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    writeCsv(
      csvPath,
      [
        'dataset',
        'caseId',
        'inputSensitiveTags',
        'outputSensitiveTags',
        'inputEof',
        'outputEof',
        'inputObjStm',
        'outputObjStm',
        'inputXmp',
        'outputXmp',
        'outputPdfToTextChars',
        'externalOcrVisualLeaks',
        'passed',
      ],
      csvRows
    );

    console.log('\n=== ADIM 3 (GERÇEK VERİLER) ADLİ DENETİM ÖZETİ ===');
    console.log(JSON.stringify(report.summary, null, 2));
    console.log('Kaydedildi:', jsonPath);
  } finally {
    await chrome.close();
    await bridge.close();
    try {
      vite.proc.kill('SIGTERM');
    } catch {}
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
