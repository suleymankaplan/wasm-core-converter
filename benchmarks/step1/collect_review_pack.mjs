import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  STEP1_RESULTS_DIR,
  decodeImageRgba,
  encodeRgbaToPng,
  ensureDir,
  getImageDimensions,
  importRepoModule,
  loadLocalOpenCv,
  resizeImageFileToPng,
} from './common.mjs';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { computeOcrProcessingDimensions } = await importRepoModule('src/engines/ocrEngine.js');
const { detectPiiInText } = await importRepoModule('src/engines/piiDetector.js');
const { DEFAULT_MAX_SCAN_EDGE, orderQuadCorners } = await importRepoModule('src/utils/scanGeometry.js');

const REVIEW_DIR = path.join(REPO_ROOT, 'benchmarks/step1_review');
const DIR_REPORTS = path.join(REVIEW_DIR, '01_sonuc_dosyalari');
const DIR_GEO = path.join(REVIEW_DIR, '02_geometri_hatalari');
const DIR_OCR = path.join(REVIEW_DIR, '03_ocr_hatalari');
const DIR_CAM = path.join(REVIEW_DIR, '04_kamera_ve_pii_hatalari');

function readCsvViaPython(csvPath) {
  const out = execFileSync(
    'python3',
    [
      '-c',
      'import csv, json, sys; print(json.dumps(list(csv.DictReader(open(sys.argv[1], encoding="utf-8")))))',
      csvPath,
    ],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  );
  return JSON.parse(out);
}

function renderGeometryOverlaysBatch(jobs) {
  if (!jobs.length) return;
  const py = `
import sys, json
import numpy as np
from PIL import Image, ImageOps, ImageDraw

jobs = json.loads(sys.stdin.read())
for j in jobs:
    im = ImageOps.exif_transpose(Image.open(j["imgPath"])).convert("RGB")
    tw, th = int(j["width"]), int(j["height"])
    if im.size != (tw, th):
        im = im.resize((tw, th), Image.Resampling.BILINEAR)
    draw = ImageDraw.Draw(im)

    # GT maskesi varsa yeşil kenar çiz
    if j.get("maskPath"):
        mask = (np.array(Image.open(j["maskPath"]).convert("L")) > 127).astype(np.uint8)
        if mask.shape != (th, tw):
            mask_im = Image.fromarray(mask * 255).resize((tw, th), Image.Resampling.NEAREST)
            mask = (np.array(mask_im) > 127).astype(np.uint8)
        gy, gx = np.gradient(mask.astype(np.float32))
        edge = (np.abs(gy) + np.abs(gx)) > 0
        arr = np.array(im)
        arr[edge] = [30, 220, 80]
        im = Image.fromarray(arr)
        draw = ImageDraw.Draw(im)
    elif j.get("gtCorners"):
        pts = [(float(p["x"]), float(p["y"])) for p in j["gtCorners"]]
        for i in range(4):
            draw.line([pts[i], pts[(i + 1) % 4]], fill=(30, 220, 80), width=6)

    if j.get("predCorners"):
        pts = [(float(p["x"]), float(p["y"])) for p in j["predCorners"]]
        for i in range(4):
            draw.line([pts[i], pts[(i + 1) % 4]], fill=(245, 45, 45), width=5)
            x, y = pts[i]
            draw.ellipse([x - 8, y - 8, x + 8, y + 8], fill=(255, 220, 0), outline=(0, 0, 0), width=2)

    # Üst şerit özet etiketi
    draw.rectangle([0, 0, tw, 34], fill=(15, 18, 24))
    draw.text((10, 10), j["label"], fill=(255, 255, 255))
    im.thumbnail((1100, 1400))
    im.save(j["outPath"], quality=88)
`;
  execFileSync('python3', ['-c', py], {
    input: JSON.stringify(jobs),
    maxBuffer: 64 * 1024 * 1024,
  });
}

function buildFunsdGroundTruth(annPath) {
  const j = JSON.parse(fs.readFileSync(annPath, 'utf8'));
  const items = [];
  for (const block of j.form || []) {
    const words =
      Array.isArray(block.words) && block.words.length
        ? block.words
        : [{ text: block.text, box: block.box }];
    for (const w of words) {
      const txt = String(w.text || '').trim();
      if (!txt) continue;
      const box = w.box || block.box || [0, 0, 0, 0];
      items.push({
        text: txt,
        x0: box[0],
        y0: box[1],
        h: Math.max(8, (box[3] || box[1] + 10) - box[1]),
      });
    }
  }
  items.sort((a, b) => {
    const tol = Math.min(a.h, b.h) * 0.6;
    if (Math.abs(a.y0 - b.y0) > tol) return a.y0 - b.y0;
    return a.x0 - b.x0;
  });
  return items.map((i) => i.text).join(' ');
}

function buildSroieGroundTruth(entry) {
  const words = entry.words || [];
  const bboxes = entry.bboxes || [];
  const items = words
    .map((text, idx) => {
      const b = bboxes[idx] || [0, idx * 10, 0, idx * 10 + 10];
      return {
        text: String(text || '').trim(),
        x0: b[0],
        y0: b[1],
        h: Math.max(8, (b[3] || b[1] + 10) - b[1]),
      };
    })
    .filter((i) => i.text);
  items.sort((a, b) => {
    const tol = Math.min(a.h, b.h) * 0.6;
    if (Math.abs(a.y0 - b.y0) > tol) return a.y0 - b.y0;
    return a.x0 - b.x0;
  });
  return items.map((i) => i.text).join(' ');
}

function prepareUpscaledImageBuffer(imgPath) {
  const { width, height } = getImageDimensions(imgPath);
  const dims = computeOcrProcessingDimensions(width, height, DEFAULT_MAX_SCAN_EDGE);
  const buffer = dims.wasResized
    ? resizeImageFileToPng(imgPath, dims.width, dims.height)
    : fs.readFileSync(imgPath);
  return { buffer, dims };
}

console.log('İnceleme paketi hazırlanıyor:', REVIEW_DIR);
fs.rmSync(REVIEW_DIR, { recursive: true, force: true });
ensureDir(DIR_REPORTS);
ensureDir(path.join(DIR_GEO, 'docscanner_hatali'));
ensureDir(path.join(DIR_GEO, 'midv500_hatali'));
ensureDir(path.join(DIR_GEO, 'funsd_asiri_kirpilmis'));
ensureDir(path.join(DIR_OCR, 'funsd_en_kotu'));
ensureDir(path.join(DIR_OCR, 'sroie_en_kotu_ve_bw'));
ensureDir(path.join(DIR_CAM, 'tum_overlay'));
ensureDir(path.join(DIR_CAM, 'tum_warped_temiz'));
ensureDir(path.join(DIR_CAM, 'pii_hatali_ornekler'));

// 1) Sonuç JSON/CSV dosyalarını ve literatür raporunu kopyala
for (const fname of fs.readdirSync(STEP1_RESULTS_DIR)) {
  if (fname.endsWith('.json') || fname.endsWith('.csv')) {
    fs.copyFileSync(path.join(STEP1_RESULTS_DIR, fname), path.join(DIR_REPORTS, fname));
  }
}

const geoJson = JSON.parse(fs.readFileSync(path.join(STEP1_RESULTS_DIR, 'geometry_results.json'), 'utf8'));
const geoCsv = readCsvViaPython(path.join(STEP1_RESULTS_DIR, 'geometry_per_file.csv'));
const ocrJson = JSON.parse(fs.readFileSync(path.join(STEP1_RESULTS_DIR, 'ocr_external_results.json'), 'utf8'));
const ocrCsv = readCsvViaPython(path.join(STEP1_RESULTS_DIR, 'ocr_external_per_file.csv'));
const camJson = JSON.parse(fs.readFileSync(path.join(STEP1_RESULTS_DIR, 'real_camera_results.json'), 'utf8'));

// 2) Geometri hatalarını görselleştir (Yeşil=GT, Kırmızı=Tahmin)
console.log('OpenCV 4.12 WASM yükleniyor (geometri hata çizimleri)...');
const cv = await loadLocalOpenCv();

const dsAnnMap = new Map(
  JSON.parse(fs.readFileSync(path.join(EXTERNAL_DIR, 'docscanner/annotations.json'), 'utf8')).map((x) => [x.id, x])
);
const dsFails = geoCsv
  .filter((r) => r.dataset === 'docscanner' && Number(r.iou) < 0.85)
  .sort((a, b) => Number(a.iou) - Number(b.iou));

const geoJobs = [];
const geoMdLines = [
  '# Adım 1A — Geometri Hata Dökümü (Yeşil = Ground Truth, Kırmızı = WasmDoc Tahmini)',
  '',
  '## 1. DocScanner Hatalı / Düşük IoU Örnekleri (`IoU < 0.85`)',
  '',
  '| Sıra | Dosya ID | Kategori | Seviye | Yöntem | IoU | NCE (%) | Görsel |',
  '| :---: | :--- | :--- | :---: | :--- | :---: | :---: | :--- |',
];

dsFails.forEach((row, idx) => {
  const item = dsAnnMap.get(row.id);
  const imgPath = path.join(EXTERNAL_DIR, 'docscanner/images', `${row.id}.jpg`);
  const { width, height, rgba } = decodeImageRgba(imgPath, DEFAULT_MAX_SCAN_EDGE);
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const scaleX = width / item.width;
  const scaleY = height / item.height;
  const gtCorners = orderQuadCorners(item.corners.map(([x, y]) => ({ x: x * scaleX, y: y * scaleY })));
  const predCorners = orderQuadCorners(det.corners);
  const outName = `${String(idx + 1).padStart(2, '0')}_iou${Number(row.iou).toFixed(3)}_${row.id}.jpg`;
  const outPath = path.join(DIR_GEO, 'docscanner_hatali', outName);

  geoJobs.push({
    imgPath,
    width,
    height,
    gtCorners,
    predCorners,
    outPath,
    label: `DocScanner | ${row.id} | IoU=${row.iou} | method=${row.method}`,
  });
  geoMdLines.push(
    `| ${idx + 1} | \`${row.id}\` | ${row.group} | ${row.level} | \`${row.method}\` | \`${row.iou}\` | \`${row.ncePct}\` | \`docscanner_hatali/${outName}\` |`
  );
});

const midvFails = geoCsv
  .filter((r) => r.dataset === 'midv500' && Number(r.iou) < 0.8)
  .sort((a, b) => Number(a.iou) - Number(b.iou))
  .slice(0, 15);

geoMdLines.push(
  '',
  '## 2. MIDV-500 En Kötü 15 Örnek (`IoU < 0.80`)',
  '',
  '| Sıra | Kare ID | Kadraj Tipi | Yöntem | Maske IoU | Görsel |',
  '| :---: | :--- | :--- | :--- | :---: | :--- |'
);

midvFails.forEach((row, idx) => {
  const imgPath = path.join(EXTERNAL_DIR, 'midv500/images', `${row.id}.jpg`);
  const maskPath = path.join(EXTERNAL_DIR, 'midv500/masks', `${row.id}.png`);
  const { width, height, rgba } = decodeImageRgba(imgPath);
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const predCorners = orderQuadCorners(det.corners);
  const outName = `${String(idx + 1).padStart(2, '0')}_iou${Number(row.iou).toFixed(3)}_${row.group}_${row.id}.jpg`;
  const outPath = path.join(DIR_GEO, 'midv500_hatali', outName);

  geoJobs.push({
    imgPath,
    maskPath,
    width,
    height,
    predCorners,
    outPath,
    label: `MIDV-500 | ${row.id} (${row.group}) | Mask IoU=${row.iou} | ${row.method}`,
  });
  geoMdLines.push(
    `| ${idx + 1} | \`${row.id}\` | ${row.group} | \`${row.method}\` | \`${row.iou}\` | \`midv500_hatali/${outName}\` |`
  );
});

const funsdGeoFails = geoCsv
  .filter((r) => r.dataset === 'funsd_flat_guard' && Number(r.iou) < 0.85)
  .sort((a, b) => Number(a.iou) - Number(b.iou));

geoMdLines.push(
  '',
  '## 3. FUNSD Düz-Tarama Koruması Aşırı Kırpılanlar (`IoU < 0.85`, 7 vaka)',
  '',
  '| Sıra | Form ID | Yöntem | IoU | Görsel |',
  '| :---: | :--- | :--- | :---: | :--- |'
);

funsdGeoFails.forEach((row, idx) => {
  const imgPath = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/images', `${row.id}.png`);
  const { width, height, rgba } = decodeImageRgba(imgPath, DEFAULT_MAX_SCAN_EDGE);
  const det = detectDocumentQuadCv(cv, { rgba, width, height });
  const predCorners = orderQuadCorners(det.corners);
  const gtCorners = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const outName = `${String(idx + 1).padStart(2, '0')}_iou${Number(row.iou).toFixed(3)}_${row.id}.jpg`;
  const outPath = path.join(DIR_GEO, 'funsd_asiri_kirpilmis', outName);

  geoJobs.push({
    imgPath,
    width,
    height,
    gtCorners,
    predCorners,
    outPath,
    label: `FUNSD Flat Guard | ${row.id} | IoU=${row.iou} | ${row.method}`,
  });
  geoMdLines.push(
    `| ${idx + 1} | \`${row.id}\` | \`${row.method}\` | \`${row.iou}\` | \`funsd_asiri_kirpilmis/${outName}\` |`
  );
});

renderGeometryOverlaysBatch(geoJobs);
fs.writeFileSync(path.join(DIR_GEO, 'geometri_hata_listesi.md'), `${geoMdLines.join('\n')}\n`, 'utf8');
console.log(`Geometri hata görselleri oluşturuldu: ${geoJobs.length} dosya.`);

// 3) OCR hata dökümü (FUNSD en kötü 8 + SROIE en kötü 6 ve scan_bw bozulmaları)
console.log('Tesseract.wasm (eng) ile en kötü OCR örnekleri dökümleniyor...');
const engWorker = await createWorker('eng', 1, {
  langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
  cacheMethod: 'none',
  gzip: true,
});

const ocrMdLines = [
  '# Adım 1B — En Kötü OCR Örnekleri ve Siyah-Beyaz (`scan_bw`) Ablasyon Hataları',
  '',
  '## 1. FUNSD En Kötü 8 Form (CER Sıralı)',
  '',
  '| Sıra | Form ID | CER (%) | WER (%) | BoW-F1 (%) | Güven | Metin Dosyası |',
  '| :---: | :--- | :---: | :---: | :---: | :---: | :--- |',
];

try {
  for (let i = 0; i < ocrJson.funsd50.worst8.length; i += 1) {
    const r = ocrJson.funsd50.worst8[i];
    const imgPath = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/images', `${r.id}.png`);
    const annPath = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/annotations', `${r.id}.json`);
    const gtText = buildFunsdGroundTruth(annPath);
    const { buffer } = prepareUpscaledImageBuffer(imgPath);
    const { data } = await engWorker.recognize(buffer);
    const hypText = (data.text || '').trim();

    const baseName = `${String(i + 1).padStart(2, '0')}_cer${r.cerPct}_${r.id}`;
    fs.copyFileSync(imgPath, path.join(DIR_OCR, 'funsd_en_kotu', `${baseName}.png`));
    fs.writeFileSync(
      path.join(DIR_OCR, 'funsd_en_kotu', `${baseName}.txt`),
      `=== FORM: ${r.id} | CER=%${r.cerPct} | WER=%${r.werPct} | BoW-F1=%${r.bowF1Pct} | Conf=${r.confidence} ===\n\n--- GROUND TRUTH ---\n${gtText}\n\n--- WASMDOC TESSERACT.WASM ÇIKTISI ---\n${hypText}\n`,
      'utf8'
    );
    ocrMdLines.push(
      `| ${i + 1} | \`${r.id}\` | %${r.cerPct} | %${r.werPct} | %${r.bowF1Pct} | ${r.confidence} | \`funsd_en_kotu/${baseName}.txt\` |`
    );
  }

  // SROIE: en kötü 6 Raw + scan_bw'nin en çok bozduğu 5 fiş
  const sroieAnnMap = new Map(
    JSON.parse(fs.readFileSync(path.join(EXTERNAL_DIR, 'sroie/annotations.json'), 'utf8')).map((x) => [x.id, x])
  );
  const sroieRawRows = ocrCsv.filter((r) => r.dataset === 'sroie_30' && r.mode === 'raw_upscaled');
  const sroieBwMap = new Map(
    ocrCsv.filter((r) => r.dataset === 'sroie_30' && r.mode === 'scan_bw_upscaled').map((r) => [r.id, r])
  );

  const sroieMerged = sroieRawRows.map((raw) => {
    const bw = sroieBwMap.get(raw.id);
    return {
      id: raw.id,
      rawCer: Number(raw.cerPct),
      bwCer: Number(bw.cerPct),
      rawEnt: Number(raw.entityRecallPct),
      bwEnt: Number(bw.entityRecallPct),
      cerDeltaBwMinusRaw: Number((Number(bw.cerPct) - Number(raw.cerPct)).toFixed(2)),
    };
  });

  const targetIds = new Set([
    ...ocrJson.sroie30.rawUpscaled.worst6.map((x) => x.id),
    ...[...sroieMerged].sort((a, b) => b.cerDeltaBwMinusRaw - a.cerDeltaBwMinusRaw).slice(0, 6).map((x) => x.id),
  ]);

  ocrMdLines.push(
    '',
    '## 2. SROIE En Kötü ve `scan_bw` Ablasyon Hata Örnekleri',
    '',
    '| Fiş ID | Raw-2x CER (%) | `scan_bw`-2x CER (%) | CER Fark (`BW - Raw`) | Raw Alan Recall (%) | `scan_bw` Alan Recall (%) | Detay Dosyası |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :--- |'
  );

  const selectedSroie = sroieMerged
    .filter((x) => targetIds.has(x.id))
    .sort((a, b) => b.rawCer - a.rawCer);

  for (const s of selectedSroie) {
    const entry = sroieAnnMap.get(s.id);
    const imgPath = path.join(EXTERNAL_DIR, 'sroie/images', `${s.id}.jpg`);
    const gtText = buildSroieGroundTruth(entry);

    const { buffer: rawBuf } = prepareUpscaledImageBuffer(imgPath);
    const resRaw = await engWorker.recognize(rawBuf);

    const { width, height, rgba } = decodeImageRgba(imgPath, DEFAULT_MAX_SCAN_EDGE);
    const bw = warpAndEnhanceCv(
      cv,
      { rgba, width, height },
      [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ],
      { enhanceMode: 'scan_bw', aspectMode: 'free', safetyShrink: 0 }
    );
    const bwDims = computeOcrProcessingDimensions(bw.width, bw.height, DEFAULT_MAX_SCAN_EDGE);
    const bwBuf = encodeRgbaToPng(bw.rgba, bw.width, bw.height, bwDims.width, bwDims.height);
    const resBw = await engWorker.recognize(bwBuf);

    const baseName = `cer${s.rawCer}_${s.id}`;
    fs.copyFileSync(imgPath, path.join(DIR_OCR, 'sroie_en_kotu_ve_bw', `${baseName}_raw.jpg`));
    fs.writeFileSync(path.join(DIR_OCR, 'sroie_en_kotu_ve_bw', `${baseName}_bw.png`), bwBuf);
    fs.writeFileSync(
      path.join(DIR_OCR, 'sroie_en_kotu_ve_bw', `${baseName}.txt`),
      `=== SROIE FİŞ: ${s.id} ===
Raw-2x CER=%${s.rawCer} | BW-2x CER=%${s.bwCer} (Fark: ${s.cerDeltaBwMinusRaw})
Raw Entity Recall=%${s.rawEnt} | BW Entity Recall=%${s.bwEnt}

--- GT ENTITIES ---
${JSON.stringify(entry.entities, null, 2)}

--- GROUND TRUTH TEXT ---
${gtText}

--- RAW-2X OCR ÇIKTISI ---
${(resRaw.data.text || '').trim()}

--- SCAN_BW-2X OCR ÇIKTISI ---
${(resBw.data.text || '').trim()}
`,
      'utf8'
    );
    ocrMdLines.push(
      `| \`${s.id}\` | %${s.rawCer} | %${s.bwCer} | ${s.cerDeltaBwMinusRaw > 0 ? '+' : ''}${s.cerDeltaBwMinusRaw} | %${s.rawEnt} | %${s.bwEnt} | \`sroie_en_kotu_ve_bw/${baseName}.txt\` |`
    );
  }
} finally {
  await engWorker.terminate();
}
fs.writeFileSync(path.join(DIR_OCR, 'ocr_hata_raporu.md'), `${ocrMdLines.join('\n')}\n`, 'utf8');

// 4) Gerçek iPhone 13 kamera çıktıları ve kaçırılan PII dökümü
console.log('iPhone 13 kamera çıktıları ve PII hataları derleniyor...');
const DEBUG_OUT_DIR = path.join(EXTERNAL_DIR, 'real_camera/_debug_outputs');

const turWorker = await createWorker('tur', 1, {
  langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
  cacheMethod: 'none',
  gzip: true,
});

const camMdLines = [
  '# Adım 1C — Gerçek iPhone 13 Fotoğrafları Çıktı ve PII Hata Raporu',
  '',
  `| Dosya | Yöntem | CER (%) | BoW-F1 (%) | Varlık TP/FP/FN | Katı FP/FN | EXIF→Temiz | Kaçırılan / Hatalı PII |`,
  `| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |`,
];

try {
  for (const row of camJson.perFile) {
    const overlaySrc = path.join(DEBUG_OUT_DIR, `overlay_${row.id}.jpg`);
    const warpedSrc = path.join(DEBUG_OUT_DIR, `warped_${row.id}.png`);
    if (fs.existsSync(overlaySrc)) {
      fs.copyFileSync(overlaySrc, path.join(DIR_CAM, 'tum_overlay', `${row.id}_overlay.jpg`));
    }
    if (fs.existsSync(warpedSrc)) {
      fs.copyFileSync(warpedSrc, path.join(DIR_CAM, 'tum_warped_temiz', `${row.id}_warped.png`));
    }

    const hasIssue = (row.missedPii && row.missedPii.length > 0) || row.strictFp > 0;
    const issueSummary = [];
    if (row.missedPii?.length) {
      issueSummary.push(
        `Kaçan (${row.missedPii.length}): ` + row.missedPii.map((m) => `${m.category}="${m.value}"`).join('; ')
      );
    }
    if (row.falsePositivePii?.length) {
      issueSummary.push(
        `Katı FP (${row.falsePositivePii.length}): ` +
          row.falsePositivePii.map((f) => `${f.category}="${f.value}"`).join('; ')
      );
    }

    if (hasIssue) {
      if (fs.existsSync(overlaySrc)) {
        fs.copyFileSync(overlaySrc, path.join(DIR_CAM, 'pii_hatali_ornekler', `${row.id}_overlay.jpg`));
      }
      if (fs.existsSync(warpedSrc)) {
        fs.copyFileSync(warpedSrc, path.join(DIR_CAM, 'pii_hatali_ornekler', `${row.id}_warped.png`));
        const { data } = await turWorker.recognize(fs.readFileSync(warpedSrc));
        const hypText = (data.text || '').trim();
        const preds = detectPiiInText(hypText, { includeContextual: true });
        fs.writeFileSync(
          path.join(DIR_CAM, 'pii_hatali_ornekler', `${row.id}_ocr_ve_pii.txt`),
          `=== ${row.id} | Koşul=${row.condition} | CER=%${row.cerPct} | BoW-F1=%${row.bowF1Pct} ===\n\n` +
            `--- KAÇIRILAN GT VARLIKLARI (FN) ---\n${JSON.stringify(row.missedPii || [], null, 2)}\n\n` +
            `--- KATI SPAN YANLIŞ POZİTİFLERİ (Strict FP) ---\n${JSON.stringify(row.falsePositivePii || [], null, 2)}\n\n` +
            `--- BULUNAN TÜM PII TAHMİNLERİ ---\n${preds.map((p) => `[${p.category}/${p.method}] ${p.value}`).join('\n')}\n\n` +
            `--- TESSERACT.WASM (TUR) HAM OCR ÇIKTISI ---\n${hypText}\n`,
          'utf8'
        );
      }
    }

    camMdLines.push(
      `| \`${row.id}\` | \`${row.detectMethod}\` | %${row.cerPct} | %${row.bowF1Pct} | ${row.entityTp}/${row.entityFp}/${row.entityFn} | ${row.strictFp}/${row.strictFn} | ${row.inputRisk}→${row.outputRisk} | ${issueSummary.length ? issueSummary.join(' \\| ') : 'Hatasız (%100)'} |`
    );
  }
} finally {
  await turWorker.terminate();
}
fs.writeFileSync(path.join(DIR_CAM, 'pii_ve_kamera_raporu.md'), `${camMdLines.join('\n')}\n`, 'utf8');

// 5) Ana INDEX dosyası
const indexMd = `# WasmDoc Adım 1 İnceleme ve Hata Kontrol Dizini

Bu dizin, dondurulmuş \`1905266\` motoruyla \`46d7585\` koşumunda üretilen **tüm Adım 1 test çıktılarını ve hatalı/düşük skorlu vakaları** görsel ve metinsel olarak tek yerden incelemen için derlenmiştir.

## Klasör Yapısı

1. **\`01_sonuc_dosyalari/\`**
   - Ham ölçüm tabloları ve özet JSON dosyaları (\`geometry_*\`, \`ocr_external_*\`, \`real_camera_*\`).
2. **\`02_geometri_hatalari/\`** *(Yeşil = Ground Truth, Kırmızı = WasmDoc Tahmini)*
   - \`geometri_hata_listesi.md\`
   - \`docscanner_hatali/\`: DocScanner'da \`IoU < 0.85\` olan tüm vakalar (${dsFails.length} görsel)
   - \`midv500_hatali/\`: MIDV-500'de \`IoU < 0.80\` olan en kötü ${midvFails.length} kare (yeşil maske sınırı vs kırmızı dörtgen)
   - \`funsd_asiri_kirpilmis/\`: FUNSD düz-tarama korumasında aşırı kırpılan ${funsdGeoFails.length} form
3. **\`03_ocr_hatalari/\`**
   - \`ocr_hata_raporu.md\`
   - \`funsd_en_kotu/\`: FUNSD'de en yüksek CER veren 8 form (\`.png\` + GT vs OCR \`.txt\`)
   - \`sroie_en_kotu_ve_bw/\`: SROIE'de en kötü fişler ve \`scan_bw\` ile bozulan örnekler (\`_raw.jpg\`, \`_bw.png\`, karşılaştırmalı \`.txt\`)
4. **\`04_kamera_ve_pii_hatalari/\`**
   - \`pii_ve_kamera_raporu.md\`
   - \`pii_hatali_ornekler/\`: Kaçırılan PII (FN) veya katı FP çıkan fotoğrafların \`_overlay.jpg\`, \`_warped.png\` ve ham \`tur\` OCR + PII \`.txt\` dosyaları
   - \`tum_overlay/\`: 22 iPhone 13 fotoğrafının tamamında tespit edilen köşeler
   - \`tum_warped_temiz/\`: 22 iPhone 13 fotoğrafının perspektif düzeltilmiş ve EXIF/GPS'ten arındırılmış PNG çıktıları
`;
fs.writeFileSync(path.join(REVIEW_DIR, 'README_INCELEME.md'), indexMd, 'utf8');
console.log('Tamamlandı! Ana rehber:', path.join(REVIEW_DIR, 'README_INCELEME.md'));
