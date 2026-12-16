import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { EXTERNAL_DIR, ensureDir } from '../../step1/common.mjs';

export const STRESS_TMP_DIR = '/tmp/wasmdoc_ram_stress';

const DIGITAL_SOURCES = [
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T1_01_personel_ozluk_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T1_02_hasta_epikriz_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T1_03_kira_sozlesmesi_3s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T1_04_banka_basvuru_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T2_01_dava_dilekcesi_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T2_02_eposta_yazismasi_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T2_03_noter_vekaletname_3s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T2_04_ozgecmis_referans_2s.pdf'),
  path.join(EXTERNAL_DIR, 'real_datasets/doclaynet/doclaynet_01_financial_reports_off0.pdf'),
  path.join(EXTERNAL_DIR, 'real_datasets/doclaynet/doclaynet_03_financial_reports_off350.pdf'),
  path.join(EXTERNAL_DIR, 'real_datasets/doclaynet/doclaynet_04_financial_reports_off550.pdf'),
  path.join(EXTERNAL_DIR, 'real_datasets/doclaynet/doclaynet_09_scientific_articles_off1550.pdf'),
  path.join(EXTERNAL_DIR, 'real_datasets/doclaynet/doclaynet_14_government_tenders_off2550.pdf'),
  path.join(EXTERNAL_DIR, 'real_datasets/doclaynet/doclaynet_16_laws_and_regulations_off2950.pdf'),
];

const SCANNED_SOURCES = [
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T3_01_tarali_sozlesme_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T3_02_tarali_dilekce_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T3_03_tarali_fatura_banka_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T3_04_tarali_hasta_formu_2s.pdf'),
  path.join(EXTERNAL_DIR, 'step2_pdf_corpus/T4_04_tarali_sifir_pii_2s.pdf'),
];

async function loadPagePool(filePaths) {
  const pool = [];
  for (const fp of filePaths) {
    if (!fs.existsSync(fp)) {
      throw new Error(`Kaynak PDF bulunamadı: ${fp}`);
    }
    const bytes = fs.readFileSync(fp);
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const count = doc.getPageCount();
    for (let idx = 0; idx < count; idx += 1) {
      pool.push({ doc, pageIndex: idx, sourceName: path.basename(fp) });
    }
  }
  return pool;
}

/**
 * Her 5. sayfayı taranmış (görsel tabanlı, metin katmansız) ve kalan %80 sayfayı
 * gerçek dijital metin + PII/DocLayNet sayfalarından seçerek deterministik hibrit PDF üretir.
 */
async function buildHybridStressPdf(totalPages, outPath, digitalPool, scannedPool) {
  const outDoc = await PDFDocument.create();
  let digIdx = 0;
  let scanIdx = 0;
  const composition = [];

  for (let pageNo = 1; pageNo <= totalPages; pageNo += 1) {
    const isScannedSlot = pageNo % 5 === 0;
    const item = isScannedSlot
      ? scannedPool[scanIdx++ % scannedPool.length]
      : digitalPool[digIdx++ % digitalPool.length];
    const [copied] = await outDoc.copyPages(item.doc, [item.pageIndex]);
    outDoc.addPage(copied);
    composition.push({
      pageNumber: pageNo,
      kind: isScannedSlot ? 'scanned' : 'digital',
      source: item.sourceName,
      sourcePageIndex: item.pageIndex + 1,
    });
  }

  const savedBytes = await outDoc.save({ useObjectStreams: true });
  fs.writeFileSync(outPath, savedBytes);

  return {
    outPath,
    totalPages,
    digitalPages: composition.filter((c) => c.kind === 'digital').length,
    scannedPages: composition.filter((c) => c.kind === 'scanned').length,
    scannedPageNumbers: composition.filter((c) => c.kind === 'scanned').map((c) => c.pageNumber),
    sizeBytes: savedBytes.byteLength,
    sizeMb: Number((savedBytes.byteLength / (1024 * 1024)).toFixed(2)),
  };
}

export async function ensureStressPdfs() {
  ensureDir(STRESS_TMP_DIR);
  const digitalPool = await loadPagePool(DIGITAL_SOURCES);
  const scannedPool = await loadPagePool(SCANNED_SOURCES);

  const pdf30 = await buildHybridStressPdf(
    30,
    path.join(STRESS_TMP_DIR, 'stress_30p_hybrid.pdf'),
    digitalPool,
    scannedPool
  );
  const pdf50 = await buildHybridStressPdf(
    50,
    path.join(STRESS_TMP_DIR, 'stress_50p_hybrid.pdf'),
    digitalPool,
    scannedPool
  );

  return { pdf30, pdf50 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  ensureStressPdfs()
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
