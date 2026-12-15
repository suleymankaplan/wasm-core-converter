import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EXTERNAL_DIR, ensureDir } from '../step1/common.mjs';

const REAL_DIR = path.join(EXTERNAL_DIR, 'real_datasets');
const TAB_DIR = path.join(REAL_DIR, 'tab');
const DOCLAYNET_DIR = path.join(REAL_DIR, 'doclaynet');
const RG_DIR = path.join(REAL_DIR, 'resmigazete');

const HEADERS = { 'User-Agent': 'WasmDoc-Benchmark/1.0' };

async function fetchJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} -> ${url}`);
  return res.json();
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, { headers: HEADERS, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} -> ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return buf.byteLength;
}

async function downloadTab() {
  ensureDir(TAB_DIR);
  const dest = path.join(TAB_DIR, 'echr_test.json');
  if (!fs.existsSync(dest)) {
    console.log('1) TAB (Pilán vd., Computational Linguistics 2022) resmi echr_test.json indiriliyor...');
    const bytes = await downloadFile(
      'https://raw.githubusercontent.com/NorskRegnesentral/text-anonymization-benchmark/master/echr_test.json',
      dest
    );
    console.log(`   -> echr_test.json kaydedildi (${(bytes / 1024 / 1024).toFixed(2)} MB)`);
  } else {
    console.log('1) TAB echr_test.json zaten mevcut.');
  }
  const parsed = JSON.parse(fs.readFileSync(dest, 'utf8'));
  return { count: parsed.length, file: 'tab/echr_test.json' };
}

async function downloadDocLayNet() {
  ensureDir(DOCLAYNET_DIR);
  console.log('2) DocLayNet-v1.2 (Pfitzmann vd., KDD 2022) gerçek PDF örnekleri indiriliyor...');
  // Farklı belge kategorilerini kapsamak için test split boyunca 24 sabit ofsetten gerçek PDF çek
  const offsets = [
    0, 150, 350, 550, 750, 950, 1150, 1350, 1550, 1750, 1950, 2150,
    2350, 2550, 2750, 2950, 3150, 3350, 3550, 3750, 3950, 4150, 4350, 4550,
  ];
  const records = [];
  const seenCats = {};

  for (let i = 0; i < offsets.length; i += 1) {
    const off = offsets[i];
    const url = `https://datasets-server.huggingface.co/rows?dataset=docling-project%2FDocLayNet-v1.2&config=default&split=test&offset=${off}&length=1`;
    try {
      const data = await fetchJson(url);
      const row = data.rows?.[0]?.row;
      if (!row || !row.pdf) continue;
      const meta = row.metadata || {};
      const cat = meta.doc_category || 'unknown';
      const id = `doclaynet_${String(i + 1).padStart(2, '0')}_${cat}_off${off}`;
      const pdfPath = path.join(DOCLAYNET_DIR, `${id}.pdf`);
      const pdfBuf = Buffer.from(row.pdf, 'base64');
      fs.writeFileSync(pdfPath, pdfBuf);

      // GT metin hücrelerini (pdf_cells) ayrıca JSON olarak sakla
      const cells = Array.isArray(row.pdf_cells) ? row.pdf_cells : [];
      const gtText = cells
        .map((c) => (typeof c === 'string' ? c : c?.text || ''))
        .filter(Boolean)
        .join(' ')
        .trim();
      fs.writeFileSync(path.join(DOCLAYNET_DIR, `${id}.gt.txt`), gtText, 'utf8');

      seenCats[cat] = (seenCats[cat] || 0) + 1;
      records.push({
        id,
        fileName: `${id}.pdf`,
        category: cat,
        originalFilename: meta.original_filename || '',
        offset: off,
        bytes: pdfBuf.byteLength,
        gtCellCount: cells.length,
        gtTextChars: gtText.length,
      });
      process.stdout.write(`\r   DocLayNet: ${records.length}/${offsets.length} (${cat})`);
    } catch (err) {
      console.warn(`\n   Offset ${off} atlandı: ${err.message}`);
    }
  }
  console.log(`\n   -> ${records.length} gerçek DocLayNet-v1.2 PDF indirildi. Kategoriler:`, seenCats);
  fs.writeFileSync(path.join(DOCLAYNET_DIR, 'manifest.json'), JSON.stringify(records, null, 2), 'utf8');
  return { count: records.length, categories: seenCats };
}

async function downloadResmiGazete() {
  ensureDir(RG_DIR);
  console.log('3) T.C. Resmî Gazete (morfagen/ResmiGazete_PDF) gerçek Türkçe kamu PDF örnekleri indiriliyor...');

  // A-2026 ve B-2025 dizinlerinden gerçek çok sayfalı PDF listesi al
  const candidateFiles = [];
  for (const yearDir of ['pdf/A-2026', 'pdf/B-2025']) {
    try {
      const months = await fetchJson(
        `https://huggingface.co/api/datasets/morfagen/ResmiGazete_PDF/tree/main/${yearDir}`
      );
      for (const item of months) {
        if (item.type === 'file' && item.path.endsWith('.pdf') && item.size >= 40_000 && item.size <= 3_500_000) {
          candidateFiles.push(item);
        } else if (item.type === 'directory' && candidateFiles.length < 80) {
          const sub = await fetchJson(
            `https://huggingface.co/api/datasets/morfagen/ResmiGazete_PDF/tree/main/${encodeURIComponent(item.path).replace(/%2F/g, '/')}`
          );
          for (const f of sub) {
            if (f.type === 'file' && f.path.endsWith('.pdf') && f.size >= 40_000 && f.size <= 3_500_000) {
              candidateFiles.push(f);
            }
          }
        }
        if (candidateFiles.length >= 80) break;
      }
    } catch (err) {
      console.warn(`   ${yearDir} listelenemedi:`, err.message);
    }
    if (candidateFiles.length >= 60) break;
  }

  // Dengeli aralıklarla 20 farklı gerçek Resmî Gazete PDF'i seç
  const targetCount = Math.min(20, candidateFiles.length);
  const step = Math.max(1, Math.floor(candidateFiles.length / Math.max(1, targetCount)));
  const selected = [];
  for (let i = 0; i < candidateFiles.length && selected.length < targetCount; i += step) {
    selected.push(candidateFiles[i]);
  }

  const records = [];
  for (let i = 0; i < selected.length; i += 1) {
    const f = selected[i];
    const base = path.basename(f.path).replace(/[^A-Za-z0-9._-]/g, '_');
    const id = `rg_${String(i + 1).padStart(2, '0')}_${base.replace(/\.pdf$/i, '')}`;
    const dest = path.join(RG_DIR, `${id}.pdf`);
    const rawUrl = `https://huggingface.co/datasets/morfagen/ResmiGazete_PDF/resolve/main/${encodeURIComponent(f.path).replace(/%2F/g, '/')}`;
    const bytes = await downloadFile(rawUrl, dest);

    // Gerçek sayfa sayısı, gömülü metin uzunluğu ve ExifTool tag sayısı ön taraması
    let pageCount = 0;
    let pdfToTextChars = 0;
    try {
      const info = execFileSync('pdfinfo', [dest], { encoding: 'utf8' });
      const m = info.match(/Pages:\s+(\d+)/);
      if (m) pageCount = Number(m[1]);
    } catch {}
    try {
      pdfToTextChars = execFileSync('pdftotext', [dest, '-'], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      }).trim().length;
    } catch {}

    records.push({
      id,
      fileName: `${id}.pdf`,
      sourcePath: f.path,
      bytes,
      pageCount,
      pdfToTextChars,
      likelyScanned: pageCount > 0 && pdfToTextChars / Math.max(1, pageCount) < 40,
    });
    process.stdout.write(`\r   Resmî Gazete: ${records.length}/${selected.length} (${pageCount}s, ${pdfToTextChars} ch)`);
  }
  console.log(`\n   -> ${records.length} gerçek T.C. Resmî Gazete PDF indirildi.`);
  fs.writeFileSync(path.join(RG_DIR, 'manifest.json'), JSON.stringify(records, null, 2), 'utf8');
  return { count: records.length, scannedCount: records.filter((r) => r.likelyScanned).length };
}

async function main() {
  ensureDir(REAL_DIR);
  const tab = await downloadTab();
  const doclaynet = await downloadDocLayNet();
  const rg = await downloadResmiGazete();

  const summary = {
    generatedAt: new Date().toISOString(),
    tab,
    doclaynet,
    resmigazete: rg,
  };
  fs.writeFileSync(path.join(REAL_DIR, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\nTüm gerçek veri setleri hazır:', JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
