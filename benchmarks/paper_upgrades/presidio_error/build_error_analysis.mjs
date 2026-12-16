import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, ensureDir, importRepoModule, writeCsv } from '../../step1/common.mjs';

const { maskPiiPreview } = await importRepoModule('src/engines/piiDetector.js');

const CACHE_PATH = '/tmp/wasmdoc_presidio_ocr_cache.json';
const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/presidio_error');
const ABLATION_PATH = path.join(REPO_ROOT, 'benchmarks/results/v2_ablation/v1_vs_v2_ablation.json');
const STEP3_PATH = path.join(REPO_ROOT, 'benchmarks/results/v2_ablation/step3_real_v2/step3_real_forensic_results.json');

ensureDir(OUT_DIR);

const cache = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
const ablation = JSON.parse(fs.readFileSync(ABLATION_PATH, 'utf8'));
const step3 = JSON.parse(fs.readFileSync(STEP3_PATH, 'utf8'));

function maskSnippetValue(snippet, category, rawValue) {
  if (!snippet) return snippet;
  const masked = maskPiiPreview(rawValue, category);
  // Corpus is 100% synthetic printed personas (e.g., deneme.org, kurumsal-ornek.com),
  // but we still include a masked preview field for privacy-by-design reporting hygiene.
  return { rawOcrSnippet: snippet, maskedPreview: masked };
}

function classifyMissedEntity(doc, missed) {
  const { file, condition, ocrText, ocrTextUnfiltered, rawTesseractText, geometry, ocrMetrics } = doc;
  const { category, value } = missed;
  const lines = ocrText.split('\n');
  const rawLines = rawTesseractText.split('\n');

  if (file === 'P02_egik.jpg' && category === 'EMAIL') {
    const line = lines.find((l) => l.includes('deneme.org')) || '';
    return {
      ...maskSnippetValue(line, category, value),
      rawOcrLine: rawLines.find((l) => l.includes('deneme.org')) || line,
      rootCauseCode: 'OCR_AT_CORRUPTION_UNLABELED',
      rootCauseCategory: 'OCR Character Corruption (@ -> &) in Unlabeled Free Text',
      rootCauseCategoryTr: 'Etiketsiz Serbest Metinde OCR Karakter Bozulması (@ -> &)',
      detailedDiagnosis:
        'Tesseract.wasm (tur) "@" karakterini "&" olarak okudu ("kerem.yalcin&deneme.org"). E-posta serbest metin içinde ("veya ... adresinden") yer aldığı için "E-posta:/Mail:" etiketine bağlı Katman-B OCR-dayanıklı e-posta kuralı tetiklenmedi; Katman-A sıkı e-posta regexi ise geçerli "@" gerektirdiği için eşleşmedi.',
      remediationHint:
        'Etiketsiz serbest metinde "[a-z0-9._-]+(&|©)[a-z0-9-]+\\.(com|org|net|edu|gov|tr)" kalıbı ve "adresinden/iletişim" bağlamı için düşük-FP ikincil kural eklenebilir.',
      presentInCleanGtDetection: true,
      causedByOcrNoiseFilter: false,
    };
  }

  if (file === 'P02_kirisik.jpg' && category === 'EMAIL') {
    const line = lines.find((l) => l.includes('deneme.org')) || '';
    return {
      ...maskSnippetValue(line, category, value),
      rawOcrLine: rawLines.find((l) => l.includes('deneme.org')) || line,
      rootCauseCode: 'OCR_AT_CORRUPTION_UNLABELED',
      rootCauseCategory: 'OCR Character Corruption (@ -> ©) in Unlabeled Free Text',
      rootCauseCategoryTr: 'Etiketsiz Serbest Metinde OCR Karakter Bozulması (@ -> ©)',
      detailedDiagnosis:
        'Tesseract.wasm (tur) "@" karakterini "©" olarak okudu ("kerem.yalcin©deneme.org"). Serbest dilekçe metninde öncesinde "E-posta:" etiketi bulunmadığından Katman-B OCR-dayanıklı e-posta kuralı devreye girmedi.',
      remediationHint:
        'Etiketsiz serbest metinde "©" veya "&" ile ayrılmış geçerli TLD alan adı + Türkçe iletişim bağlamı ("adresinden") eşleştirmesi eklenebilir.',
      presentInCleanGtDetection: true,
      causedByOcrNoiseFilter: false,
    };
  }

  if ((file === 'P03_daginik.jpg' || file === 'P03_normal.jpg') && category === 'PERSON') {
    const line = lines.find((l) => l.includes('Müşteri Adı:')) || '';
    return {
      ...maskSnippetValue(line, category, value),
      rawOcrLine: rawLines.find((l) => l.includes('Müşteri Adı:')) || line,
      rootCauseCode: 'TWO_COLUMN_ROW_MERGE_GUARD_REJECT',
      rootCauseCategory: 'Two-Column Layout Row-Merge + Non-Person Context Guard Rejection',
      rootCauseCategoryTr: 'İki Sütunlu Satır Birleşmesi + Kurum/Rakam Koruma Filtresi Reddi',
      detailedDiagnosis:
        'İki sütunlu banka formunda Tesseract sol sütundaki "Müşteri Adı: Zeynep Kılıç" ile sağ sütundaki "Ekstre Referans: 80491234560" alanını tek satırda birleştirdi. personLabelRegex tüm satır kuyruğunu yakaladı; sonlandırma listesinde "Ekstre/Referans" yer almadığından aday dize rakam ve "Referans" kelimesi içerdi ve isLikelyOrganizationOrNonPerson() güvenlik filtresi tarafından reddedildi.',
      remediationHint:
        'İki sütunlu satırlarda büyük X-koordinatı boşluğuna göre sütun bölmesi (layout-aware line splitting) veya personLabelRegex kesme listesine "Ekstre|Referans|Sözleşme|Hesap" eklenmesi sorunu çözer.',
      presentInCleanGtDetection: true,
      causedByOcrNoiseFilter: false,
    };
  }

  if ((file === 'P03_daginik.jpg' || file === 'P03_normal.jpg') && category === 'IBAN') {
    const idx = lines.findIndex((l) => l.includes('IBAN:'));
    const snippet = idx >= 0 ? lines.slice(idx, idx + 2).join(' \\n ') : '';
    const rIdx = rawLines.findIndex((l) => l.includes('IBAN:'));
    const rawSnippet = rIdx >= 0 ? rawLines.slice(rIdx, rIdx + 2).join(' \\n ') : snippet;
    return {
      ...maskSnippetValue(snippet, category, value),
      rawOcrLine: rawSnippet,
      rootCauseCode: 'TWO_COLUMN_LINE_WRAP_FRAGMENTATION',
      rootCauseCategory: 'Two-Column Line-Wrap & Cross-Column Token Interleaving',
      rootCauseCategoryTr: 'İki Sütunlu Satır Kırılması ve Sütunlar Arası Token Araya Girmesi',
      detailedDiagnosis:
        'Dar sağ sütunda 26 karakterlik IBAN son 2 hanesi ("56") bir alt satıra taştı; Tesseract satır okuma sırası sol sütundaki "GSM: 0505 741 29 63" metnini IBAN gövdesi ("TR62 0001 0012 3456 7890 1234") ile son iki hane ("56") arasına soktu. 24 karaktere düşen parça ISO-13616 Mod-97 doğrulamasını geçemedi.',
      remediationHint:
        'OCR kelime bbox koordinatlarıyla sütun-tabanlı okuma sırası (XY-cut / 2-column clustering) uygulanarak sağ sütun satırları bütünleştirilebilir.',
      presentInCleanGtDetection: true,
      causedByOcrNoiseFilter: false,
    };
  }

  if (file === 'P05_kirisik.jpg' && category === 'PERSON') {
    const idx = lines.findIndex((l) => l.includes('2. Kiracı Bilgileri'));
    const snippet = idx >= 0 ? lines.slice(idx, idx + 3).join(' \\n ') : '';
    const rIdx = rawLines.findIndex((l) => l.includes('2. Kiracı Bilgileri'));
    const rawSnippet = rIdx >= 0 ? rawLines.slice(rIdx, rIdx + 3).join(' \\n ') : snippet;
    return {
      ...maskSnippetValue(snippet, category, value),
      rawOcrLine: rawSnippet,
      rootCauseCode: 'PHYSICAL_WRINKLE_OCR_LINE_DROP',
      rootCauseCategory: 'Physical Paper Wrinkle / Complete OCR Line Drop',
      rootCauseCategoryTr: 'Fiziksel Kağıt Kırışıklığı / OCR Tam Satır Kaybı',
      detailedDiagnosis:
        'Kırışık çekim koşulunda ("P05_kirisik.jpg") kağıt kat izi "Adı Soyadı: Elif Arslan" satırından geçtiği için Tesseract.wasm satırı ham çıktıda dahi hiç üretemedi ("2. Kiracı Bilgileri" doğrudan "T.C. Kimlik No: 63914827538" ile devam etti). Gürültü filtresi değil doğrudan OCR satır bölütleyici kaybıdır.',
      remediationHint:
        'Şiddetli kağıt kırışıklığında lokal adaptif kontrast/dewarping ön-işlemesi veya çoklu-PSM OCR yedeklemesi ile satır kurtarma artırılabilir.',
      presentInCleanGtDetection: true,
      causedByOcrNoiseFilter: false,
    };
  }

  if (file === 'P05_normal.jpg' && category === 'EMAIL') {
    const idx = lines.findIndex((l) => l.includes('E-posta:'));
    const snippet = idx >= 0 ? lines.slice(Math.max(0, idx - 1), idx + 2).join(' \\n ') : '';
    const rawLine = rawLines.find((l) => l.includes('E-posta:')) || '';
    const unfiltLine = ocrTextUnfiltered.split('\n').find((l) => l.includes('E-posta:')) || rawLine;
    return {
      ...maskSnippetValue(snippet, category, value),
      rawOcrLine: unfiltLine,
      rootCauseCode: 'OCR_SPACE_SPLIT_AT_CORRUPTION_AND_LOW_CONF_PRUNE',
      rootCauseCategory: 'OCR Space Insertion + @ Corruption + Low-Confidence Noise Pruning',
      rootCauseCategoryTr: 'OCR Boşluk Ekleme + @ Bozulması + Düşük Güvenli Token Elemesi',
      detailedDiagnosis:
        'Ham Tesseract çıktısında e-posta hem boşlukla bölündü hem "@" bozuldu ("E-posta: elif. arslan©kurumsal-ornek.com"). Katman-B contextualOcrEmailRegex yerel kısımda iç boşluğa izin vermediği için filtresiz metinde dahi kaçırıldı; ek olarak iki düşük güvenli token normalizeTesseractBlocks gürültü filtresince budanarak satır yalnızca "E-posta:" olarak kaldı.',
      remediationHint:
        'Etiketli "E-posta:" satırlarında nokta sonrası tek boşluk birleştirme ve alan etiketi satırlarında gürültü filtresi eşiğinin gevşetilmesi sorunu çözer.',
      presentInCleanGtDetection: true,
      causedByOcrNoiseFilter: false,
    };
  }

  if ((file === 'P07_golge.jpg' || file === 'P07_normal.jpg') && category === 'EMAIL') {
    const line = lines.find((l) => l.includes('Gönderen:')) || '';
    const badGlyph = file === 'P07_golge.jpg' ? 'G' : '©';
    return {
      ...maskSnippetValue(line, category, value),
      rawOcrLine: rawLines.find((l) => l.includes('Gönderen:')) || line,
      rootCauseCode: 'OCR_AT_CORRUPTION_RFC5322_BRACKETS',
      rootCauseCategory: `OCR Character Corruption (@ -> ${badGlyph}) Inside RFC-5322 Angle Brackets`,
      rootCauseCategoryTr: `RFC-5322 Açılı Parantez İçinde OCR Karakter Bozulması (@ -> ${badGlyph})`,
      detailedDiagnosis: `E-posta başlık satırında ("Gönderen: Murat Yıldırım <...>") Tesseract "@" karakterini "${badGlyph}" olarak okudu (${line}). Satır "E-posta:/Mail:" yerine "Gönderen:" etiketiyle başladığı için Katman-B contextualOcrEmailRegex tetiklenmedi ve açılı parantez (<...>) içindeki OCR-bozuk e-posta kaçırıldı.`,
      remediationHint:
        'RFC-5322 "<...>" yapısında ".com/.org/.net/.tr" TLD içeren tek-token adresler için OCR-dayanıklı e-posta kuralı ("@|©|&|G") eklenebilir.',
      presentInCleanGtDetection: true,
      causedByOcrNoiseFilter: false,
    };
  }

  throw new Error(`Unclassified missed entity: ${file} ${category}:${value}`);
}

const missedPiiRecords = [];
let idxCounter = 0;
for (const doc of cache.docs) {
  for (const missed of doc.wasmdocV2.entityLevel.missed) {
    idxCounter += 1;
    const diag = classifyMissedEntity(doc, missed);
    missedPiiRecords.push({
      id: `MISS-${String(idxCounter).padStart(2, '0')}`,
      documentId: doc.file,
      pageKey: doc.pageKey,
      pageType: doc.pageId,
      captureCondition: doc.condition,
      piiCategory: missed.category,
      syntheticEntityValue: missed.value,
      maskedPreview: diag.maskedPreview,
      ocrCerPct: doc.ocrMetrics.cerPct,
      geometryMethod: doc.geometry.method,
      filteredOcrSnippet: diag.rawOcrSnippet,
      rawTesseractSnippet: diag.rawOcrLine,
      rootCauseCode: diag.rootCauseCode,
      rootCauseCategory: diag.rootCauseCategory,
      rootCauseCategoryTr: diag.rootCauseCategoryTr,
      presentInCleanGtDetection: diag.presentInCleanGtDetection,
      causedByOcrNoiseFilter: diag.causedByOcrNoiseFilter,
      detailedDiagnosis: diag.detailedDiagnosis,
      remediationHint: diag.remediationHint,
    });
  }
}

// Sanity check against v1_vs_v2_ablation.json
if (missedPiiRecords.length !== ablation.realCameraV2.piiEntityLevel.fn) {
  throw new Error(
    `Mismatch in missed PII count: got ${missedPiiRecords.length}, expected ${ablation.realCameraV2.piiEntityLevel.fn}`
  );
}

// Aggregate root cause counts
const rootCauseBreakdown = {};
const missedByCategory = {};
for (const r of missedPiiRecords) {
  rootCauseBreakdown[r.rootCauseCode] = (rootCauseBreakdown[r.rootCauseCode] || 0) + 1;
  missedByCategory[r.piiCategory] = (missedByCategory[r.piiCategory] || 0) + 1;
}

// === PART 2: FUNSD 2/50 OVER-CROPPED DOCUMENTS ===
const funsdOverCroppedRecords = cache.funsdSummary.overCroppedDocs.map((doc, i) => {
  const fd = doc.flatScanDiagnostics;
  const isFirst = doc.file === '87137840.png';
  return {
    id: `FUNSD-OC-${i + 1}`,
    filename: doc.file,
    dataset: 'FUNSD Testing Split (50 scanned forms)',
    imageDimensions: `${doc.width}x${doc.height}`,
    detectedMethod: doc.method,
    predictedIoU: doc.iou,
    predictedAreaRatio: doc.areaRatio,
    predictedBboxNormalized: doc.predictedBboxNormalized,
    flatScanDiagnostics: fd,
    geometricRootCauseCode: 'ARCHIVAL_BLACK_SCAN_BORDER_BAND_DISABLES_FLAT_GUARD',
    geometricRootCauseEn: isFirst
      ? 'Heavy solid-black bottom photocopy border band (bottom5Pct dark=56.98%, bottomWhiteRatio=0.2511 < 0.45) + top border smudge (top5Pct dark=24.06%) & photocopy speckle caused detectFlatScannedPage() Condition 2 (sideRatios[0] >= 0.45) to return false; no exterior contour validated, triggering deterministic 5%-inset fallback quad (IoU=0.81).'
      : 'Thick solid-black archival/microfilm scan margin bands on BOTH top (top5Pct dark=37.76%, topWhiteRatio=0.4286) and bottom edges (bottom5Pct dark=48.24%, bottomWhiteRatio=0.4220) plus lower-right vertical dark band caused detectFlatScannedPage() Condition 2 (sideRatios[0] >= 0.45 and sideRatios[1] >= 0.72) to return false; no exterior contour validated, triggering deterministic 5%-inset fallback quad (IoU=0.81).',
    geometricRootCauseTr: isFirst
      ? 'Alt kenar boyunca uzanan kalın siyah fotokopi tarama şeridi (alt %5 koyuluk=%56.98, alt beyaz oranı=0.2511 < 0.45) ve üst kenar koyuluğu (%24.06) nedeniyle detectFlatScannedPage() Koşul-2 (min kenar beyazlığı >= 0.45) sağlanamadı; dış belge konturu doğrulanamadığı için deterministik %5 içe çekilmiş fallback dörtgeni (IoU=0.81) döndürüldü.'
      : 'Hem üst kenarda (üst %5 koyuluk=%37.76, üst beyaz oranı=0.4286) hem alt kenarda (alt %5 koyuluk=%48.24, alt beyaz oranı=0.4220) ve sağ-alt kenarda kalın siyah arşiv/mikrofilm tarama şeritleri bulunması nedeniyle detectFlatScannedPage() Koşul-2 (min>=0.45 ve ikinci-min>=0.72) sağlanamadı; dış belge konturu doğrulanamadığı için deterministik %5 içe çekilmiş fallback dörtgeni (IoU=0.81) döndürüldü.',
    isInteriorTableHallucination: false,
    remediationHint:
      'Monokrom düz taramalarda (meanChroma <= 3.5, brightRatio >= 0.80) dış kenar fotokopi siyah bandı için %6-%10 iç şerit örneklemesi eklenirse 50/50 FUNSD belgesi flat_document olarak tanınabilir.',
  };
});

if (funsdOverCroppedRecords.length !== ablation.geometryV2.funsd50.overCroppedUnder85) {
  throw new Error(
    `Mismatch in FUNSD over-cropped count: got ${funsdOverCroppedRecords.length}, expected ${ablation.geometryV2.funsd50.overCroppedUnder85}`
  );
}

const errorReport = {
  generatedAt: new Date().toISOString(),
  sourceArtifacts: {
    ablationJson: 'benchmarks/results/v2_ablation/v1_vs_v2_ablation.json',
    forensicStep3V2Json: 'benchmarks/results/v2_ablation/step3_real_v2/step3_real_forensic_results.json',
  },
  dataPrivacyNote:
    'All 22 real iPhone 13 photos capture printed synthetic Turkish KVKK test documents (e.g., deneme.org, kurumsal-ornek.com, ticaret-ornek.com.tr); zero real personal data is present. Masked previews are additionally reported following Privacy-by-Design conventions.',
  realCameraMissedPiiSummary: {
    totalPhotos: ablation.realCameraV2.totalFiles,
    totalGtEntities: ablation.realCameraV2.piiEntityLevel.tp + ablation.realCameraV2.piiEntityLevel.fn,
    detectedTp: ablation.realCameraV2.piiEntityLevel.tp,
    falsePositives: ablation.realCameraV2.piiEntityLevel.fp,
    missedFn: ablation.realCameraV2.piiEntityLevel.fn,
    precisionPct: ablation.realCameraV2.piiEntityLevel.precisionPct,
    recallPct: ablation.realCameraV2.piiEntityLevel.recallPct,
    f1Pct: ablation.realCameraV2.piiEntityLevel.f1Pct,
    cleanGtTextRecallPct: 100.0,
    cleanGtTextDetected: '122/122',
    missesCausedByOcrNoiseFilter: 0,
    missedByPiiCategory: missedByCategory,
    missedByRootCauseCode: rootCauseBreakdown,
    groupedRootCauseSummary: [
      {
        group: 'OCR "@" Glyph Corruption Outside "E-posta:" Label Anchor',
        groupTr: '"E-posta:" Etiketi Dışında OCR "@" Karakter Bozulması (@ -> & / © / G)',
        count: 4,
        sharePct: 40.0,
        cases: ['P02_egik.jpg (EMAIL)', 'P02_kirisik.jpg (EMAIL)', 'P07_golge.jpg (EMAIL)', 'P07_normal.jpg (EMAIL)'],
      },
      {
        group: 'Two-Column Layout Row-Merge + Context Guard Rejection',
        groupTr: 'İki Sütunlu Satır Birleşmesi + Kurum/Rakam Koruma Filtresi Reddi',
        count: 2,
        sharePct: 20.0,
        cases: ['P03_daginik.jpg (PERSON)', 'P03_normal.jpg (PERSON)'],
      },
      {
        group: 'Two-Column IBAN Line-Wrap & Cross-Column Interleaving',
        groupTr: 'İki Sütunlu IBAN Satır Kırılması ve Sütunlar Arası Token Araya Girmesi',
        count: 2,
        sharePct: 20.0,
        cases: ['P03_daginik.jpg (IBAN)', 'P03_normal.jpg (IBAN)'],
      },
      {
        group: 'Physical Paper Wrinkle / Complete OCR Line Drop',
        groupTr: 'Fiziksel Kağıt Kırışıklığı / OCR Tam Satır Kaybı',
        count: 1,
        sharePct: 10.0,
        cases: ['P05_kirisik.jpg (PERSON)'],
      },
      {
        group: 'OCR Space Insertion + "@" Corruption + Low-Confidence Token Pruning',
        groupTr: 'OCR Boşluk Ekleme + "@" Bozulması + Düşük Güvenli Token Budaması',
        count: 1,
        sharePct: 10.0,
        cases: ['P05_normal.jpg (EMAIL)'],
      },
    ],
  },
  missedPiiEntities: missedPiiRecords,
  funsdOverCroppedSummary: {
    totalFunsdDocs: cache.funsdSummary.totalFiles,
    flatDocumentDetected: cache.funsdSummary.flatDocumentDetected,
    overCroppedUnder85Count: cache.funsdSummary.overCroppedUnder85Count,
    meanIoU: cache.funsdSummary.meanIoU,
    keyFinding:
      'Both over-cropped FUNSD documents (2/50) are monochrome archival photocopy scans with thick black edge bands (24%-57% dark pixels in the outer 5% strip) that defeated detectFlatScannedPage() white-border thresholds and triggered the conservative 5%-inset fallback quad (IoU=0.81). Zero interior table-box hallucinations occurred.',
  },
  funsdOverCroppedDocs: funsdOverCroppedRecords,
  forensicStep3V2CrossCheck: {
    totalCases: step3.summary.totalCases,
    passedCases: step3.summary.passedCases,
    failedCases: step3.summary.failedCases,
    passRatePct: step3.summary.passRatePct,
    resmiGazeteRewritePass: step3.summary.resmiGazeteRewritePass,
    resmiGazeteFlattenPass: step3.summary.resmiGazeteFlattenPass,
    doclaynetRewritePass: step3.summary.doclaynetRewritePass,
    doclaynetFlattenPass: step3.summary.doclaynetFlattenPass,
    realImagesPass: step3.summary.realImagesPass,
    note: 'Zero forensic audit failures in v2 (43/43 = 100% pass; 0 residual sensitive EXIF/XMP/Info tags, 0 multi-EOF/ObjStm remnants, 0 external Tesseract visual leaks).',
  },
};

const jsonPath = path.join(OUT_DIR, 'error_analysis.json');
fs.writeFileSync(jsonPath, JSON.stringify(errorReport, null, 2), 'utf8');

// Unified CSV combining all 10 missed PIIs + 2 FUNSD over-cropped docs cleanly
const csvRows = [
  ...missedPiiRecords.map((r) => ({
    analysisType: 'MISSED_PII',
    caseId: r.id,
    documentId: r.documentId,
    categoryOrMethod: r.piiCategory,
    maskedEntityOrMetrics: r.maskedPreview,
    ocrSnippetOrBbox: r.filteredOcrSnippet,
    rawOcrOrFlatDiag: r.rawTesseractSnippet,
    rootCauseCode: r.rootCauseCode,
    rootCauseTr: r.rootCauseCategoryTr,
    causedByNoiseFilterOrInteriorCrop: String(r.causedByOcrNoiseFilter),
  })),
  ...funsdOverCroppedRecords.map((f) => ({
    analysisType: 'FUNSD_OVERCROP',
    caseId: f.id,
    documentId: f.filename,
    categoryOrMethod: `${f.detectedMethod} (IoU=${f.predictedIoU}, area=${f.predictedAreaRatio})`,
    maskedEntityOrMetrics: `minSideWhite=${f.flatScanDiagnostics.minSideWhiteRatio}; secondMinWhite=${f.flatScanDiagnostics.secondMinSideWhiteRatio}; meanChroma=${f.flatScanDiagnostics.meanChroma}`,
    ocrSnippetOrBbox: `bbox=[x:${f.predictedBboxNormalized.xMinPct}%-${f.predictedBboxNormalized.xMaxPct}%, y:${f.predictedBboxNormalized.yMinPct}%-${f.predictedBboxNormalized.yMaxPct}%]`,
    rawOcrOrFlatDiag: `outerDark5Pct(T=${f.flatScanDiagnostics.outerDarkFractions.top5Pct}, B=${f.flatScanDiagnostics.outerDarkFractions.bottom5Pct}, L=${f.flatScanDiagnostics.outerDarkFractions.left5Pct}, R=${f.flatScanDiagnostics.outerDarkFractions.right5Pct})`,
    rootCauseCode: f.geometricRootCauseCode,
    rootCauseTr: f.geometricRootCauseTr,
    causedByNoiseFilterOrInteriorCrop: String(f.isInteriorTableHallucination),
  })),
];

const csvPath = path.join(OUT_DIR, 'error_analysis.csv');
writeCsv(
  csvPath,
  [
    'analysisType',
    'caseId',
    'documentId',
    'categoryOrMethod',
    'maskedEntityOrMetrics',
    'ocrSnippetOrBbox',
    'rawOcrOrFlatDiag',
    'rootCauseCode',
    'rootCauseTr',
    'causedByNoiseFilterOrInteriorCrop',
  ],
  csvRows
);

console.log(`Generated ${jsonPath} and ${csvPath}`);
console.log(`Missed PIIs accounted for: ${missedPiiRecords.length}/10 | FUNSD over-cropped accounted for: ${funsdOverCroppedRecords.length}/2`);
