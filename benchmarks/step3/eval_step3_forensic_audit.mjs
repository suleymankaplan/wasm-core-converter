import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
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

const STEP3_RESULTS_DIR = path.join(REPO_ROOT, 'benchmarks/results/step3');
const STEP2_CORPUS_DIR = path.join(EXTERNAL_DIR, 'step2_pdf_corpus');
const CAM_DIR = path.join(EXTERNAL_DIR, 'real_camera');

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
    if (/^PDF:(PDFVersion|Linearized|PageCount|TaggedPDF|PageLayout)$/i.test(k)) continue;
    if (/^(PNG|JFIF|Composite):(ImageWidth|ImageHeight|BitDepth|ColorType|Compression|Filter|Interlace|ImageSize|Megapixels|JFIFVersion|ResolutionUnit|XResolution|YResolution|EncodingProcess|BitsPerSample|ColorComponents|YCbCrSubSampling)$/i.test(k)) {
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

function runPdfForensicChecks(pdfPath, canaryTokens = []) {
  const rawBytes = fs.readFileSync(pdfPath);
  const latin1 = rawBytes.toString('latin1');
  const eofCount = (latin1.match(/%%EOF/g) || []).length;
  const hasObjStmRaw = /\/ObjStm\b/.test(latin1);
  const hasXmpRaw = /<\?xpacket|<x:xmpmeta/i.test(latin1);
  const hasInfoRaw = /\/Info\s+\d+\s+\d+\s+R/.test(latin1);
  const hasAnnotsRaw = /\/Annots\b/.test(latin1);

  // qpdf ile sıkıştırılmış akışları aç (QDF) ve tüm ham nesne içeriğini tara
  const tmpQdf = `${pdfPath}.qdf.tmp`;
  let qdfText = latin1;
  let qpdfValid = true;
  try {
    execFileSync('qpdf', ['--qdf', '--object-streams=disable', pdfPath, tmpQdf], {
      stdio: 'pipe',
      maxBuffer: 32 * 1024 * 1024,
    });
    qdfText = fs.readFileSync(tmpQdf, 'latin1');
  } catch {
    qpdfValid = false;
  } finally {
    fs.rmSync(tmpQdf, { force: true });
  }

  // pdftotext (Poppler) ile kopyalanabilir metin katmanı çıkar
  let pdfToTextStr = '';
  try {
    pdfToTextStr = execFileSync('pdftotext', [pdfPath, '-'], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch {
    pdfToTextStr = '';
  }

  const normalizeSearch = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[\s-]+/g, '');
  const normQdf = normalizeSearch(qdfText);
  const normRaw = normalizeSearch(latin1);
  const normText = normalizeSearch(pdfToTextStr);

  const leakedCanariesBinaryOrQdf = [];
  const leakedCanariesPdfToText = [];
  for (const token of canaryTokens) {
    const nt = normalizeSearch(token);
    if (!nt) continue;
    if (normQdf.includes(nt) || normRaw.includes(nt)) {
      leakedCanariesBinaryOrQdf.push(token);
    }
    if (normText.includes(nt)) {
      leakedCanariesPdfToText.push(token);
    }
  }

  const exif = runExiftool(pdfPath);

  return {
    fileSizeBytes: rawBytes.byteLength,
    eofCount,
    hasObjStmRaw,
    hasXmpRaw,
    hasInfoRaw,
    hasAnnotsRaw,
    qpdfValid,
    pdfToTextChars: pdfToTextStr.length,
    exif,
    leakedCanariesBinaryOrQdf,
    leakedCanariesPdfToText,
  };
}

function runExternalTesseractOnPdf(pdfPath, targetTokens = []) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-forensic-ocr-'));
  try {
    execFileSync('pdftoppm', ['-png', '-r', '200', pdfPath, path.join(tmpDir, 'p')], { stdio: 'pipe' });
    const pngs = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.png')).sort();
    let combinedText = '';
    for (const png of pngs) {
      const txt = execFileSync('tesseract', [path.join(tmpDir, png), 'stdout', '-l', 'tur', '--psm', '3'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 16 * 1024 * 1024,
      });
      combinedText += `\n${txt}`;
    }
    const normOcr = combinedText.toLowerCase().replace(/[\s.,;:()[\]{}'"`-]+/g, '');
    const visualLeaks = [];
    for (const token of targetTokens) {
      const nt = String(token || '')
        .toLowerCase()
        .replace(/[\s.,;:()[\]{}'"`-]+/g, '');
      if (nt.length >= 4 && normOcr.includes(nt)) {
        visualLeaks.push(token);
      }
    }
    return {
      renderedPages: pngs.length,
      ocrCharCount: combinedText.trim().length,
      visualLeaks,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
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
    if (nt.length >= 4 && normOcr.includes(nt)) {
      visualLeaks.push(token);
    }
  }
  return {
    ocrCharCount: txt.trim().length,
    visualLeaks,
  };
}

async function createHostilePdfWithMetaXmpAnnot(basePdfPath, outPath) {
  const doc = await PDFDocument.load(fs.readFileSync(basePdfPath));
  doc.setTitle('GIZLI_MAAS_LISTESI');
  doc.setAuthor('Suleyman_Secret_Author');
  doc.setSubject('SENSITIVE_SUBJECT');
  doc.setKeywords(['SECRET_KEYWORD_9911', 'INTERNAL_CONFIDENTIAL']);
  doc.setCreator('CorpSecretWord 2026');
  doc.setProducer('InternalHRServer 9.1');
  doc.setCreationDate(new Date('2026-06-15T10:20:30Z'));
  doc.setModificationDate(new Date('2026-12-10T14:00:00Z'));

  // XMP Metadata akışı enjekte et
  const xmpXml = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
   <dc:creator><rdf:Seq><rdf:li>XMP_SECRET_CREATOR_4422</rdf:li></rdf:Seq></dc:creator>
   <xmp:CreatorTool>SECRET_XMP_TOKEN_4422</xmp:CreatorTool>
   <pdf:Keywords>SECRET_XMP_KEYWORD_4422</pdf:Keywords>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const xmpStream = doc.context.stream(xmpXml, {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  const xmpRef = doc.context.register(xmpStream);
  doc.catalog.set(PDFName.of('Metadata'), xmpRef);

  // Gizli yorum/ek açıklama (/Annots /Text) ekle
  const page0 = doc.getPages()[0];
  const annotDict = doc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Text'),
    Rect: [20, 780, 44, 804],
    T: PDFString.of('Auditor_Hidden_Name'),
    Contents: PDFString.of('SECRET_ANNOT_NOTE_7733'),
  });
  const annotRef = doc.context.register(annotDict);
  page0.node.set(PDFName.of('Annots'), doc.context.obj([annotRef]));

  const bytes = await doc.save({ useObjectStreams: false });
  fs.writeFileSync(outPath, bytes);
}

function createHostileIncrementalAndObjStmPdf(srcPdfPath, outPath) {
  // Önce qpdf ile /ObjStm sıkıştırılmış PDF 1.5 üret
  const objStmPath = `${outPath}.objstm.tmp`;
  execFileSync('qpdf', ['--object-streams=generate', srcPdfPath, objStmPath], { stdio: 'pipe' });

  // Ardından sonuna gerçek bir artımlı güncelleme bloğu (2. %%EOF ve gizli eski taslak metni) ekle
  const baseBytes = fs.readFileSync(objStmPath);
  const incPayload = Buffer.from(
    `\n% Incremental update revision with deleted draft canary\n` +
      `999 0 obj\n<< /Type /Metadata /Author (OLD_REVISION_AUTHOR_8855) /DraftNote (SECRET_DELETED_DRAFT_8855 OLD_REVISION_CANARY_TCKN_19482736194) >>\nendobj\n` +
      `%%EOF\n`,
    'latin1'
  );
  fs.writeFileSync(outPath, Buffer.concat([baseBytes, incPayload]));
  fs.rmSync(objStmPath, { force: true });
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
    } catch {
      // bekliyor
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill('SIGKILL');
  throw new Error(`Vite sunucusu başlatılamadı (${url}).`);
}

async function main() {
  ensureDir(STEP3_RESULTS_DIR);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-step3-'));
  const vitePort = 4375 + Math.floor(Math.random() * 200);
  const vite = await startViteDevServer(vitePort);
  const bridge = await startLocalFileBridge();
  const chrome = await launchChromeCdp();

  const auditRows = [];
  const detailedResults = {
    pdfSanitization: [],
    pdfRedaction: [],
    imageSanitizationAndRedaction: [],
  };

  try {
    await chrome.navigate(`${vite.url}/wasm-core-converter/`, 600);
    await chrome.evaluate(`(async () => {
      window.__san = await import('/wasm-core-converter/src/engines/pdfSanitizeEngine.js');
      window.__ocr = await import('/wasm-core-converter/src/engines/ocrEngine.js');
      window.__pii = await import('/wasm-core-converter/src/engines/piiDetector.js');
      window.__red = await import('/wasm-core-converter/src/engines/redactionEngine.js');
      return true;
    })()`);

    const step2Gt = JSON.parse(fs.readFileSync(path.join(STEP2_CORPUS_DIR, 'ground_truth.json'), 'utf8'));
    const t1Doc = step2Gt.documents.find((d) => d.id === 'T1_01_personel_ozluk_2s');
    const t3Doc = step2Gt.documents.find((d) => d.id === 'T3_01_tarali_sozlesme_2s');

    // === 1. HOSTILE PDF METADATA / XMP / ANNOT / INCREMENTAL %%EOF / ObjStm ===
    const h1Path = path.join(workDir, 'H1_meta_xmp_annot.pdf');
    await createHostilePdfWithMetaXmpAnnot(path.join(STEP2_CORPUS_DIR, t1Doc.fileName), h1Path);

    const h2Path = path.join(workDir, 'H2_incremental_eof_objstm.pdf');
    createHostileIncrementalAndObjStmPdf(h1Path, h2Path);

    const metaCanaries = [
      'Suleyman_Secret_Author',
      'GIZLI_MAAS_LISTESI',
      'SECRET_KEYWORD_9911',
      'CorpSecretWord',
      'SECRET_XMP_TOKEN_4422',
      'XMP_SECRET_CREATOR_4422',
      'SECRET_ANNOT_NOTE_7733',
      'Auditor_Hidden_Name',
      'OLD_REVISION_AUTHOR_8855',
      'SECRET_DELETED_DRAFT_8855',
      'OLD_REVISION_CANARY_TCKN_19482736194',
    ];

    for (const [label, srcPath] of [
      ['H1_meta_xmp_annot', h1Path],
      ['H2_incremental_eof_objstm', h2Path],
    ]) {
      const inputAudit = runPdfForensicChecks(srcPath, metaCanaries);
      const srcB64 = fs.readFileSync(srcPath).toString('base64');

      for (const mode of ['rewrite', 'flatten']) {
        const outB64 = await chrome.evaluate(`(async () => {
          const bin = atob(${JSON.stringify(srcB64)});
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const f = new File([bytes], ${JSON.stringify(`${label}.pdf`)}, { type: 'application/pdf' });
          const res = await window.__san.sanitizePdfFile(f, { pdfSanitizeMode: ${JSON.stringify(mode)} });
          const ab = await res.blob.arrayBuffer();
          const u8 = new Uint8Array(ab);
          let str = '';
          for (let i = 0; i < u8.length; i += 8192) {
            str += String.fromCharCode(...u8.subarray(i, i + 8192));
          }
          return btoa(str);
        })()`);

        const outPath = path.join(workDir, `${label}_${mode}.pdf`);
        fs.writeFileSync(outPath, Buffer.from(outB64, 'base64'));
        const outputAudit = runPdfForensicChecks(outPath, metaCanaries);

        const passed =
          outputAudit.eofCount === 1 &&
          !outputAudit.hasObjStmRaw &&
          !outputAudit.hasXmpRaw &&
          !outputAudit.hasInfoRaw &&
          !outputAudit.hasAnnotsRaw &&
          outputAudit.exif.sensitiveTagCount === 0 &&
          outputAudit.leakedCanariesBinaryOrQdf.length === 0 &&
          outputAudit.leakedCanariesPdfToText.length === 0 &&
          (mode === 'flatten' ? outputAudit.pdfToTextChars === 0 : outputAudit.pdfToTextChars > 200);

        detailedResults.pdfSanitization.push({
          caseId: `${label}__${mode}`,
          mode,
          passed,
          input: inputAudit,
          output: outputAudit,
        });
        auditRows.push({
          category: 'pdf_sanitize',
          caseId: `${label}__${mode}`,
          inputSensitiveTags: inputAudit.exif.sensitiveTagCount,
          outputSensitiveTags: outputAudit.exif.sensitiveTagCount,
          inputEof: inputAudit.eofCount,
          outputEof: outputAudit.eofCount,
          inputObjStm: inputAudit.hasObjStmRaw,
          outputObjStm: outputAudit.hasObjStmRaw,
          binaryOrQdfLeaks: outputAudit.leakedCanariesBinaryOrQdf.length,
          pdfToTextLeaks: outputAudit.leakedCanariesPdfToText.length,
          externalOcrVisualLeaks: null,
          passed,
        });
        console.log(
          `[PDF Sanitize] ${label} (${mode}): passed=${passed} | tags ${inputAudit.exif.sensitiveTagCount}→${outputAudit.exif.sensitiveTagCount} | EOF ${inputAudit.eofCount}→${outputAudit.eofCount} | ObjStm ${inputAudit.hasObjStmRaw}→${outputAudit.hasObjStmRaw} | leaks=${outputAudit.leakedCanariesBinaryOrQdf.length}`
        );
      }
    }

    // === 2. PDF PII REDACTION FORENSIC AUDIT (Digital + Scanned) ===
    for (const [caseId, docSpec, srcPath] of [
      ['H3_redaction_digital_pii', t1Doc, h2Path], // H2'yi kullan: hem PII hem XMP/ObjStm/EOF var!
      ['H4_redaction_scanned_pii', t3Doc, path.join(STEP2_CORPUS_DIR, t3Doc.fileName)],
    ]) {
      const srcB64 = fs.readFileSync(srcPath).toString('base64');
      const redRes = await chrome.evaluate(`(async () => {
        const bin = atob(${JSON.stringify(srcB64)});
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const f = new File([bytes], ${JSON.stringify(`${caseId}.pdf`)}, { type: 'application/pdf' });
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
        const u8 = new Uint8Array(ab);
        let str = '';
        for (let i = 0; i < u8.length; i += 8192) {
          str += String.fromCharCode(...u8.subarray(i, i + 8192));
        }
        return {
          b64: btoa(str),
          detectedCount: piiRes.findings.length,
          redactedBoxCount: out.redactedBoxCount,
          detectedValues: piiRes.findings.map((x) => x.value),
        };
      })()`);

      const outPath = path.join(workDir, `${caseId}_redacted.pdf`);
      fs.writeFileSync(outPath, Buffer.from(redRes.b64, 'base64'));

      // Sadece tespit edilip karartılan değerler üzerinden görsel+ikili sızıntı denetimi (ek olarak tüm GT PII de raporlanır)
      const detectedTokens = [...new Set(redRes.detectedValues)];
      const gtTokens = docSpec.pii.map((p) => p.value);
      const outputPdfAudit = runPdfForensicChecks(outPath, [...metaCanaries, ...gtTokens]);
      const extOcrOnDetected = runExternalTesseractOnPdf(outPath, detectedTokens);
      const extOcrOnAllGt = runExternalTesseractOnPdf(outPath, gtTokens);

      const passed =
        outputPdfAudit.eofCount === 1 &&
        !outputPdfAudit.hasObjStmRaw &&
        !outputPdfAudit.hasInfoRaw &&
        !outputPdfAudit.hasXmpRaw &&
        outputPdfAudit.pdfToTextChars === 0 &&
        outputPdfAudit.exif.sensitiveTagCount === 0 &&
        outputPdfAudit.leakedCanariesBinaryOrQdf.length === 0 &&
        extOcrOnDetected.visualLeaks.length === 0;

      detailedResults.pdfRedaction.push({
        caseId,
        gtPiiCount: docSpec.pii.length,
        detectedCount: redRes.detectedCount,
        redactedBoxCount: redRes.redactedBoxCount,
        passed,
        outputPdfAudit,
        externalTesseractOnRedactedValues: extOcrOnDetected,
        externalTesseractOnAllGt: extOcrOnAllGt,
      });
      auditRows.push({
        category: 'pdf_redaction',
        caseId,
        inputSensitiveTags: null,
        outputSensitiveTags: outputPdfAudit.exif.sensitiveTagCount,
        inputEof: null,
        outputEof: outputPdfAudit.eofCount,
        inputObjStm: null,
        outputObjStm: outputPdfAudit.hasObjStmRaw,
        binaryOrQdfLeaks: outputPdfAudit.leakedCanariesBinaryOrQdf.length,
        pdfToTextLeaks: outputPdfAudit.pdfToTextChars,
        externalOcrVisualLeaks: extOcrOnDetected.visualLeaks.length,
        passed,
      });
      console.log(
        `[PDF Redaction] ${caseId}: passed=${passed} | boxes=${redRes.redactedBoxCount} | pdftotext=${outputPdfAudit.pdfToTextChars} chars | qdfLeaks=${outputPdfAudit.leakedCanariesBinaryOrQdf.length} | extOCR(redacted)Leaks=${extOcrOnDetected.visualLeaks.length} | extOCR(allGT)Leaks=${extOcrOnAllGt.visualLeaks.length}`
      );
    }

    // === 3. REAL IPHONE 13 CAMERA JPEG FORENSIC AUDIT (ExifTool + External Tesseract) ===
    const samplePhotos = ['P01_normal.jpg', 'P02_egik.jpg', 'P04_golge.jpg', 'P06_daginik.jpg', 'P08_egik.jpg'];
    for (const fname of samplePhotos) {
      const imgPath = path.join(CAM_DIR, fname);
      if (!fs.existsSync(imgPath)) continue;
      const inExif = runExiftool(imgPath);
      const rawBytes = new Uint8Array(fs.readFileSync(imgPath));

      // 3A) Kayıpsız JPEG temizleyici (orient=6 koruması testi dahil)
      const losslessRes = stripJpegMetadataLossless(rawBytes);
      let losslessAudit = null;
      if (losslessRes.bytes) {
        const llPath = path.join(workDir, `lossless_${fname}`);
        fs.writeFileSync(llPath, losslessRes.bytes);
        losslessAudit = runExiftool(llPath);
      }

      // 3B) Tam tarayıcı redaksiyon/yeniden-kodlama hattı (warped temiz PNG + PII siyah kutu -> PNG)
      const warpedPath = path.join(CAM_DIR, '_debug_outputs', `warped_${fname.replace(/\.jpg$/i, '.png')}`);
      const inKey = `in_${fname}`;
      const outKey = `out_${fname}`;
      bridge.registerFile(inKey, warpedPath);

      const imgRedRes = await chrome.evaluate(`(async () => {
        const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${inKey}`)});
        const buf = await resp.arrayBuffer();
        const f = new File([buf], ${JSON.stringify(fname.replace(/\.jpg$/i, '.png'))}, { type: 'image/png' });
        const ocrRes = await window.__ocr.recognizeImageOcr(f, { lang: 'tur' });
        const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const out = await window.__red.redactImageDocument(
          f,
          piiRes.findings,
          {
            sourceWidth: ocrRes.pages[0].width,
            sourceHeight: ocrRes.pages[0].height,
            fileName: ${JSON.stringify(fname)},
            style: 'black',
            outputFormat: 'png',
          }
        );
        const ab = await out.blob.arrayBuffer();
        await fetch(${JSON.stringify(`${bridge.baseUrl}/put/${outKey}`)}, { method: 'POST', body: ab });
        return {
          detectedValues: piiRes.findings.map((x) => x.value),
          redactedBoxCount: out.redactedBoxCount,
        };
      })()`);

      const outImgPath = path.join(workDir, `redacted_${fname.replace(/\.jpg$/i, '.png')}`);
      fs.writeFileSync(outImgPath, bridge.getSavedOutput(outKey));
      const outExif = runExiftool(outImgPath);
      const extImgOcr = runExternalTesseractOnImage(outImgPath, [...new Set(imgRedRes.detectedValues)]);

      const passed =
        outExif.sensitiveTagCount === 0 &&
        outExif.gpsTagCount === 0 &&
        outExif.makerOrMpoCount === 0 &&
        extImgOcr.visualLeaks.length === 0;

      detailedResults.imageSanitizationAndRedaction.push({
        fileName: fname,
        inputExif: inExif,
        losslessCheck: {
          losslessSafe: losslessRes.losslessSafe,
          orientation: losslessRes.orientation,
          outputSensitiveTagsIfStripped: losslessAudit ? losslessAudit.sensitiveTagCount : null,
          outputGpsTagsIfStripped: losslessAudit ? losslessAudit.gpsTagCount : null,
        },
        redactedOutputExif: outExif,
        redactedBoxCount: imgRedRes.redactedBoxCount,
        externalTesseractVisualLeaks: extImgOcr.visualLeaks,
        passed,
      });
      auditRows.push({
        category: 'image_forensic',
        caseId: fname,
        inputSensitiveTags: inExif.sensitiveTagCount,
        outputSensitiveTags: outExif.sensitiveTagCount,
        inputEof: null,
        outputEof: null,
        inputObjStm: null,
        outputObjStm: null,
        binaryOrQdfLeaks: outExif.gpsTagCount + outExif.makerOrMpoCount,
        pdfToTextLeaks: null,
        externalOcrVisualLeaks: extImgOcr.visualLeaks.length,
        passed,
      });
      console.log(
        `[Image Forensic] ${fname}: passed=${passed} | exifTags ${inExif.sensitiveTagCount}→${outExif.sensitiveTagCount} | GPS ${inExif.gpsTagCount}→${outExif.gpsTagCount} | boxes=${imgRedRes.redactedBoxCount} | extOCRLeaks=${extImgOcr.visualLeaks.length}`
      );
    }

    const totalCases = auditRows.length;
    const passedCases = auditRows.filter((r) => r.passed).length;

    const toolVersions = {
      exiftool: execFileSync('exiftool', ['-ver'], { encoding: 'utf8' }).trim(),
      qpdf: execFileSync('qpdf', ['--version'], { encoding: 'utf8' }).split('\n')[0].trim(),
      pdftotext: execFileSync('pdftotext', ['-v'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() || 'poppler',
      tesseract: execFileSync('tesseract', ['--version'], { encoding: 'utf8' }).split('\n')[0].trim(),
    };

    const report = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      independentTools: toolVersions,
      summary: {
        totalCases,
        passedCases,
        failedCases: totalCases - passedCases,
        passRatePct: Number(((passedCases / totalCases) * 100).toFixed(2)),
      },
      detailedResults,
    };

    const jsonPath = path.join(STEP3_RESULTS_DIR, 'forensic_audit_results.json');
    const csvPath = path.join(STEP3_RESULTS_DIR, 'forensic_per_file.csv');
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    writeCsv(
      csvPath,
      [
        'category',
        'caseId',
        'inputSensitiveTags',
        'outputSensitiveTags',
        'inputEof',
        'outputEof',
        'inputObjStm',
        'outputObjStm',
        'binaryOrQdfLeaks',
        'pdfToTextLeaks',
        'externalOcrVisualLeaks',
        'passed',
      ],
      auditRows
    );

    console.log('\n=== ADIM 3: BAĞIMSIZ 3. TARAF ADLİ SIZINTI DENETİMİ ÖZETİ ===');
    console.log(`Araçlar: ExifTool ${toolVersions.exiftool} | ${toolVersions.qpdf} | ${toolVersions.tesseract}`);
    console.log(`Geçen: ${passedCases}/${totalCases} (%${report.summary.passRatePct})`);
    console.log('Kaydedildi:', jsonPath);
  } finally {
    await chrome.close();
    await bridge.close();
    try {
      vite.proc.kill('SIGTERM');
    } catch {
      // yoksay
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
