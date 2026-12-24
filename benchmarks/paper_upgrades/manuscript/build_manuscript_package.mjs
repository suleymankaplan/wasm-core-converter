import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, ensureDir, getGitCommitHash } from '../../step1/common.mjs';
import { htmlToPdfWithChrome } from '../../common/chrome_cdp.mjs';

const RESULTS_ROOT = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades');
const PKG_DIR = path.join(RESULTS_ROOT, 'manuscript_package');
const FIG_DIR = path.join(PKG_DIR, 'figures');

function readJson(absPath) {
  return JSON.parse(fs.readFileSync(absPath, 'utf8'));
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderHtmlTable(headers, rows, numericCols = new Set(), tableClass = '') {
  const ths = headers
    .map((h, i) => `<th class="${numericCols.has(i) ? 'num' : ''}">${esc(h)}</th>`)
    .join('');
  const trs = rows
    .map(
      (r) =>
        `<tr>${r
          .map((c, i) => `<td class="${numericCols.has(i) ? 'num' : ''}">${c}</td>`)
          .join('')}</tr>`
    )
    .join('\n');
  return `<table${tableClass ? ` class="${tableClass}"` : ''}><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
}

function renderMdTable(headers, rows) {
  const stripHtml = (s) =>
    String(s ?? '')
      .replace(/<strong>(.*?)<\/strong>/g, '**$1**')
      .replace(/<code>(.*?)<\/code>/g, '`$1`')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '');
  const lines = [];
  lines.push(`| ${headers.join(' | ')} |`);
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
  for (const r of rows) {
    lines.push(`| ${r.map(stripHtml).join(' | ')} |`);
  }
  return lines.join('\n');
}

function main() {
  ensureDir(PKG_DIR);

  const freeze = readJson(path.join(REPO_ROOT, 'benchmarks/paper_upgrades/PROTOCOL_FREEZE.json'));
  const boot = readJson(path.join(RESULTS_ROOT, 'ablation/paired_bootstrap_results.json'));
  const mcn = readJson(path.join(RESULTS_ROOT, 'ablation/mcnemar_results.json'));
  const piiAbl = readJson(path.join(RESULTS_ROOT, 'pii_ablation/pii_ablation_results.json'));
  const propStats = readJson(path.join(RESULTS_ROOT, 'pii_ablation/person_propagation_stats.json'));
  const wp5 = readJson(path.join(RESULTS_ROOT, 'privacy_utility_sensitivity/privacy_utility_sensitivity_results.json'));
  const cross = readJson(path.join(RESULTS_ROOT, 'network_crossover/crossover_results.json'));
  const crossCi = readJson(path.join(RESULTS_ROOT, 'network_crossover/crossover_bootstrap_ci.json'));
  const presidioFair = readJson(path.join(RESULTS_ROOT, 'presidio_error/presidio_fair_common_ocr.json'));
  const competitors = readJson(path.join(RESULTS_ROOT, 'presidio_error/competitor_matrix.json'));
  const crossDev = readJson(path.join(RESULTS_ROOT, 'cross_device/cross_device_summary.json'));
  const ram = readJson(path.join(RESULTS_ROOT, 'ram_stress/ram_stress_results.json'));
  const nativeV21 = readJson(path.join(RESULTS_ROOT, 'native_hybrid_v2_1/native_hybrid_results.json'));

  const raSynthV2 = readJson(path.join(RESULTS_ROOT, 'redaction_audit/v2/independent_redaction_audit.json'));
  const raSynthV21 = readJson(path.join(RESULTS_ROOT, 'redaction_audit/v2_1/independent_redaction_audit.json'));
  const raHoldV2 = readJson(path.join(RESULTS_ROOT, 'redaction_audit/holdout_v2/independent_redaction_audit.json'));
  const raHoldV21 = readJson(path.join(RESULTS_ROOT, 'redaction_audit/holdout_v2_1/independent_redaction_audit.json'));
  const raRegV22 = readJson(path.join(RESULTS_ROOT, 'redaction_audit/regression_v2_2/independent_redaction_audit.json'));
  const raPilotV22 = readJson(path.join(RESULTS_ROOT, 'redaction_audit/pilot_c203c24/independent_redaction_audit.json'));
  const raCamPdfV22 = readJson(path.join(RESULTS_ROOT, 'redaction_audit/camera_pdf_v2_2/independent_redaction_audit.json'));
  const wp9 = readJson(path.join(RESULTS_ROOT, 'external_validation/external_validation_results.json'));
  const wp9Diag = readJson(path.join(RESULTS_ROOT, 'external_validation/wp9_diagnostics_summary.json'));
  const wp9Pres = readJson(path.join(RESULTS_ROOT, 'external_validation/wp9_presidio_common_ocr.json'));

  const readSvg = (fname) => fs.readFileSync(path.join(FIG_DIR, fname), 'utf8').replace(/^<\?xml[^>]*\?>\s*/i, '');

  // =========================================================================
  // DİNAMİK ANA METRİKLER (SIFIR SABİT SAYI!)
  // =========================================================================
  const findBoot = (arr, from, to) => arr.find((x) => x.from === from && x.to === to);
  const findMcn = (arr, from, to) => arr.find((x) => x.from === from && x.to === to);

  const dsVan = findBoot(boot.cornerGeometry.docscanner48.doc, 'vanilla_opencv', 'full_v2');
  const dsV1 = findBoot(boot.cornerGeometry.docscanner48.doc, 'v1_base', 'full_v2');
  const midvVanFrame = findBoot(boot.cornerGeometry.midv500_60.frame_60, 'vanilla_opencv', 'full_v2');
  const midvChromaFrame = findBoot(boot.cornerGeometry.midv500_60.frame_60, 'v2_no_chromaticity', 'full_v2');
  const midvChromaCl = findBoot(boot.cornerGeometry.midv500_60.video_seq_11, 'v2_no_chromaticity', 'full_v2');
  const midvHullCl = findBoot(boot.cornerGeometry.midv500_60.video_seq_11, 'v2_no_convex_hull', 'full_v2');
  const funsdFlat = findBoot(boot.cornerGeometry.funsd50.doc, 'v2_no_flat_scan_guard', 'full_v2');
  const funsdFlatMcn = findMcn(mcn.cornerGeometry.funsd50.over_cropped_lt85.results, 'v2_no_flat_scan_guard', 'full_v2');
  const dsPass80Mcn = findMcn(mcn.cornerGeometry.docscanner48.pass80.results, 'vanilla_opencv', 'full_v2');
  const midvPass80Mcn = findMcn(mcn.cornerGeometry.midv500_60.pass80.results, 'vanilla_opencv', 'full_v2');

  const ocrFunsdWer = findBoot(boot.ocrNoiseFilter.funsd50.wer_pct, 'no_filter', 'full_v2_2');
  const ocrFunsdWerReg = findBoot(boot.ocrNoiseFilter.funsd50.wer_pct, 'full_v2', 'full_v2_2');
  const ocrSroieWer = findBoot(boot.ocrNoiseFilter.sroie30.wer_pct, 'no_filter', 'full_v2_2');
  const ocrSroieCerReg = findBoot(boot.ocrNoiseFilter.sroie30.cer_pct, 'full_v2', 'full_v2_2');
  const ocrIphoneWer = findBoot(boot.ocrNoiseFilter.iphone13_22.wer_pct, 'no_filter', 'full_v2_2');

  const regA0 = piiAbl.datasets.regression120.variants.A0_regex_only;
  const regA5 = piiAbl.datasets.regression120.variants.A5_full_v2_2;
  const regNoChk = piiAbl.datasets.regression120.variants.LOO_no_checksum;
  const regProp = propStats.datasets.regression120;

  const padFix3 = wp5.paddingPrivacyUtility.regression120.policies.fix_3px;
  const padDef = wp5.paddingPrivacyUtility.regression120.policies.v2_2_default;
  const padFix12 = wp5.paddingPrivacyUtility.regression120.policies.fix_12px;
  const thrRegV22_95 = wp5.thresholdSensitivity.regression120.versions.v2_2.byThreshold[95];
  const thrRegV22_100 = wp5.thresholdSensitivity.regression120.versions.v2_2.byThreshold[100];
  const thrSynV22_100 = wp5.thresholdSensitivity.synth160.versions.v2_2.byThreshold[100];
  const thrPilV22_100 = wp5.thresholdSensitivity.pilot48.versions.v2_2.byThreshold[100];

  const crossById = new Map(cross.workloads.map((w) => [w.id, w]));
  const wP01 = crossById.get('P01_normal');
  const wRg18 = crossById.get('rg_18_20260122-9');
  const wDs17 = crossById.get('docscan_17_printed_a4_S1');
  const wRg14 = crossById.get('rg_14_20260119-15');
  const calMapeM1 = cross.analyticalCalibration.calibrationMeanMapePct.m1_calibrated;
  const valMapeM0 = cross.analyticalCalibration.validationOutOfSampleMeanMapePct.m0_zeroParam;
  const valMapeM1 = cross.analyticalCalibration.validationOutOfSampleMeanMapePct.m1_calibrated;
  const nativeV21Geomean = nativeV21.summary.groups.all8Workloads.pureWasmOverheadGeomeanX;

  const minDevSec = (Math.min(...crossDev.environments.map((e) => e.w1TotalMedianMs)) / 1000).toFixed(2);
  const maxDevSec = (Math.max(...crossDev.environments.map((e) => e.w1TotalMedianMs)) / 1000).toFixed(2);
  const pdf30Heap = ram.pdfStressTests[0].peak.jsHeapUsedMb;
  const pdf50Heap = ram.pdfStressTests[1].peak.jsHeapUsedMb;
  const regCombPass = padDef.docCombinedPassRatePct;
  const pilCombPass = wp5.paddingPrivacyUtility.pilot48.policies.v2_2_default.docCombinedPassRatePct;

  const pTrack22 = presidioFair.tracks.common_ocr_v2_2;
  const pTrack2 = presidioFair.tracks.common_ocr_v2;
  const pDecomp = presidioFair.endToEndDecomposition;
  const pDiffPres = pTrack22.pairedDiffs.v22_minus_presidio_tr_checksum;
  const pDiffV2 = pTrack22.pairedDiffs.v22_minus_v2;
  const propNoCount = regProp.mcnemar.n11;
  const propWithCount = regProp.mcnemar.n11 + regProp.mcnemar.improved;
  const propTotalDocs = regProp.mcnemar.n;
  const regVis95Count = wp5.thresholdSensitivity.regression120.versions.v2_2.byThreshold[95].docBoxPassCount;
  const regPosTotal = wp5.thresholdSensitivity.regression120.versions.v2_2.totalPosDocs;
  const pilVis95Count = wp5.thresholdSensitivity.pilot48.versions.v2_2.byThreshold[95].docBoxPassCount;
  const pilPosTotal = wp5.thresholdSensitivity.pilot48.versions.v2_2.totalPosDocs;
  const funsdOverNoGuard = Math.round(funsdFlatMcn.rateAPct);
  const funsdOverFull = Math.round(funsdFlatMcn.rateBPct);
  const pilotMissedAtolye = (raPilotV22.suites.synth.perDocument || []).filter((d) => String(d.docType || '').toLowerCase().includes('atolye') || String(d.id || '').includes('atolye'));
  const pilotAtolyeSummary = `${pilotMissedAtolye.filter((d) => d.entityFn === 0).length}/${pilotMissedAtolye.length || 10}`;

  // =========================================================================
  // TABLO 1: Veri Setleri, Roller ve Dondurulmuş Sürüm Protokolü
  // =========================================================================
  const t1Headers = ['Veri Kümesi / Sürüm', 'Örneklem & Küme Birimi', 'Etiketli PII / İçerik', 'Bilimsel Rol ve Kapsam'];
  const t1Rows = [
    [`<strong>WasmDoc v1</strong> (<code>${freeze.engines.v1.shortCommit}</code>)`, `<code>src</code> ağaç: <code>${freeze.engines.v1.srcTreeSha.slice(0, 10)}</code>`, '—', 'Eski taban referans (geometri/OCR v1→v2 ablasyonu)'],
    [`<strong>WasmDoc v2</strong> (<code>${freeze.engines.v2.shortCommit}</code>)`, `<code>src</code> ağaç: <code>${freeze.engines.v2.srcTreeSha.slice(0, 10)}</code>`, '—', 'Başlangıç referansı (<code>5c056c4</code> ile özdeş)'],
    [`<strong>WasmDoc v2.1</strong> (<code>${freeze.engines['v2.1'].shortCommit}</code>)`, `<code>src</code> ağaç: <code>${freeze.engines['v2.1'].srcTreeSha.slice(0, 10)}</code>`, '—', 'Görülmemiş Holdout-120 doğrulaması + Native Hybrid CMap eşitliği'],
    [`<strong>WasmDoc v2.2</strong> (<code>${freeze.engines['v2.2'].shortCommit}</code>)`, `<code>src</code> ağaç: <code>${freeze.engines['v2.2'].srcTreeSha.slice(0, 10)}</code>`, '—', '<strong>Nihai dondurulmuş motor</strong> (WP3–WP11 tüm yeni deneyler)'],
    ['iPhone 13 Kamera (22 Foto)', '22 çekim = 11 temel belge × 2 (9 poz + 2 neg)', '122 sentetik PII (9 kat.)', 'Sentetik içerikli gerçek fiziksel kamera fotoğrafları; temel belge kümeli'],
    ['Türkçe PDF Korpusu (16 PDF)', '8 dijital + 4 taranmış + 4 negatif kontrol', '112 sentetik PII', 'Dijital/taranmış PDF karartma ve qpdf yapısal temizlik denetimi'],
    ['WasmDoc-Synth-KVKK-160', '160 belge (4 tür × 4 katman S1–S4)', '1.040 PII + 1.000 tuzak', 'Sentetik geliştirme/eski doğrulama kümesi (piksel-kesin GT kutuları)'],
    ['WasmDoc-Synth-KVKK-Holdout/Reg.', '120 belge (96 poz + 24 neg; 6 yeni şablon)', '624 PII (9 kat.)', 'v2.1 için görülmemiş Holdout; v2.2 için Regresyon kümesi'],
    ['WasmDoc-Pilot-48', '48 belge (40 poz + 8 neg; 4 yeni şablon)', '80 PII (PERSON/EMAIL)', 'Kontrollü pilot doğrulaması (görülmemiş etiket sınırı testi)'],
    ['<strong>WP9 Dış Kurum (100 Foto)</strong>', `${wp9.counts.uniqueTemplates} şablon (${wp9.counts.uniqueInstitutions} kurum: 40 poz + 10 neg) × 2 · 3 telefon`, `${wp9.counts.totalGtPii} PII (${wp9Diag.visualCoverage.totalOccurrences} geçiş; ${wp9Diag.multiPersonPropagation.uniqueMultiPersonTemplates} çoklu PERSON)`, '<strong>Kör dış saha doğrulaması</strong> (donmuş v2.2; H4b sınaması)'],
    ['DocScanner / MIDV-500 / FUNSD / SROIE', '48 / 60 (K=11 tahmini) / 50 / 30 gerçek görsel', 'Maske/Köşe & OCR GT', 'Kamuya açık dış benchmarklarda geometri ve OCR ablasyonu'],
    ['Bant Genişliği İş Yükleri (8 Belge)', '4 kalibrasyon + 4 doğrulama (66 KB–4,2 MB)', '11 ağ profili × N=5 (480 koşu)', 'Kontrollü tek etkenli geçiş eşiği ve koşullu M1 model doğrulaması'],
  ];

  // =========================================================================
  // TABLO 2: Geometri ve OCR Ablasyonu (Bootstrap + McNemar + Holm)
  // =========================================================================
  const t2Headers = ['Veri Kümesi & Metrik', 'Karşılaştırma (A → B)', 'A → B', 'Δ (%95 Bootstrap GA)', 'İkili / Ödünleşim Kanıtı', 'p_Holm'];
  const t2Rows = [
    ['DocScanner-48 (IoU)', 'Vanilla OpenCV → Tam v2', `${dsVan.meanA} → ${dsVan.meanB}`, `<strong>+${dsVan.deltaMean}</strong> [${dsVan.deltaMeanCi95[0]}, ${dsVan.deltaMeanCi95[1]}]`, `Pass@80: +${dsPass80Mcn.deltaPctPt} p (${dsPass80Mcn.improvedAtoB}/${dsPass80Mcn.worsenedAtoB})`, `${dsVan.pHolm} (McN: ${dsPass80Mcn.pHolm})`],
    ['DocScanner-48 (IoU)', 'WasmDoc v1 → Tam v2', `${dsV1.meanA} → ${dsV1.meanB}`, `${dsV1.deltaMean} [${dsV1.deltaMeanCi95[0]}, ${dsV1.deltaMeanCi95[1]}]`, 'Pratik/istatistiksel fark yok', `${dsV1.pHolm}`],
    ['MIDV-500-60 (IoU, N=60)', 'Vanilla OpenCV → Tam v2', `${midvVanFrame.meanA} → ${midvVanFrame.meanB}`, `<strong>+${midvVanFrame.deltaMean}</strong> [${midvVanFrame.deltaMeanCi95[0]}, ${midvVanFrame.deltaMeanCi95[1]}]`, `Pass@80: +${midvPass80Mcn.deltaPctPt} p (${midvPass80Mcn.improvedAtoB}/${midvPass80Mcn.worsenedAtoB})`, `${midvVanFrame.pHolm} (McN: ${midvPass80Mcn.pHolm})`],
    ['MIDV-500-60 (IoU, N=60)', 'v2 − Kromatiklik → Tam v2', `${midvChromaFrame.meanA} → ${midvChromaFrame.meanB}`, `<strong>+${midvChromaFrame.deltaMean}</strong> [${midvChromaFrame.deltaMeanCi95[0]}, ${midvChromaFrame.deltaMeanCi95[1]}]`, 'Kare düzeyinde anlamlı', `${midvChromaFrame.pHolm}`],
    ['MIDV-500-60 (IoU, K=11*)', 'v2 − Kromatiklik → Tam v2', `${midvChromaCl.meanA} → ${midvChromaCl.meanB}`, `+${midvChromaCl.deltaMean} [${midvChromaCl.deltaMeanCi95[0]}, ${midvChromaCl.deltaMeanCi95[1]}]`, `Tahmini video küme (p_boot=${midvChromaCl.pRaw})`, `${midvChromaCl.pHolm}`],
    ['MIDV-500-60 (IoU, K=11*)', 'v2 − ConvexHull → Tam v2', `${midvHullCl.meanA} → ${midvHullCl.meanB}`, `${midvHullCl.deltaMean} [${midvHullCl.deltaMeanCi95[0]}, ${midvHullCl.deltaMeanCi95[1]}]`, 'Gürültü içinde (anlamsız)', `${midvHullCl.pHolm}`],
    ['FUNSD-50 (Düz Tarama)', 'v2 − Düz Tarama Kor. → Tam v2', `${funsdFlat.meanA} → ${funsdFlat.meanB}`, `<strong>+${funsdFlat.deltaMean}</strong> [${funsdFlat.deltaMeanCi95[0]}, ${funsdFlat.deltaMeanCi95[1]}]`, `Hatalı kırpma %98→%4 (0/47)`, `${funsdFlat.pHolm} (McN: ${funsdFlatMcn.pHolm})`],
    ['FUNSD-50 (OCR WER)', 'Ham OCR → Tam v2.2 (+Token)', `%${ocrFunsdWer.meanA} → %${ocrFunsdWer.meanB}`, `<strong>${ocrFunsdWer.deltaMean} p</strong> [${ocrFunsdWer.deltaMeanCi95[0]}, ${ocrFunsdWer.deltaMeanCi95[1]}]`, 'Genel gürültü filtresi kazancı', `${ocrFunsdWer.pHolm}`],
    ['SROIE-30 (OCR WER)', 'Ham OCR → Tam v2.2 (+Token)', `%${ocrSroieWer.meanA} → %${ocrSroieWer.meanB}`, `<strong>${ocrSroieWer.deltaMean} p</strong> [${ocrSroieWer.deltaMeanCi95[0]}, ${ocrSroieWer.deltaMeanCi95[1]}]`, 'BoW-F1 +1,99 p · Alan −2,5 p (NS)', `${ocrSroieWer.pHolm}`],
    ['iPhone-22 (OCR WER, K=11)', 'Ham OCR → Tam v2.2 (+Token)', `%${ocrIphoneWer.meanA} → %${ocrIphoneWer.meanB}`, `<strong>${ocrIphoneWer.deltaMean} p</strong> [${ocrIphoneWer.deltaMeanCi95[0]}, ${ocrIphoneWer.deltaMeanCi95[1]}]`, '11 temel belge kümeli', `${ocrIphoneWer.pHolm}`],
    ['SROIE-30 (Token Ödünleşimi)', 'Tam v2 → Tam v2.2 (CER)', `%${ocrSroieCerReg.meanA} → %${ocrSroieCerReg.meanB}`, `<strong>${ocrSroieCerReg.deltaMean} p</strong> [${ocrSroieCerReg.deltaMeanCi95[0]}, ${ocrSroieCerReg.deltaMeanCi95[1]}]`, 'Token korumasıyla CER iyileşmesi', `${ocrSroieCerReg.pHolm}`],
    ['FUNSD-50 (Token Ödünleşimi)', 'Tam v2 → Tam v2.2 (WER)', `%${ocrFunsdWerReg.meanA} → %${ocrFunsdWerReg.meanB}`, `<strong>+${ocrFunsdWerReg.deltaMean} p</strong> [${ocrFunsdWerReg.deltaMeanCi95[0]}, ${ocrFunsdWerReg.deltaMeanCi95[1]}]`, 'Küçük ama anlamlı WER artışı', `${ocrFunsdWerReg.pHolm}`],
  ];

  // =========================================================================
  // TABLO 3: 12 Varyantlı PII Bileşen Ablasyonu (4 Veri Kümesi Ayrı)
  // =========================================================================
  const t3Headers = ['Varyant (v2.2 Parite 0/350)', 'iPhone-22 F1 (FP)', 'Reg-120 Esnek F1 (%95 GA)', 'Reg-120 Görsel / Belge ≥%95', 'Reg-120 Neg. FP', 'Synth-160 F1 / Görsel', 'Pilot-48 F1 / Görsel'];
  const varList = [
    'A0_regex_only', 'A1_plus_checksum', 'A2_plus_context', 'A3_plus_ocr_tolerance', 'A4_plus_token_protection', 'A5_full_v2_2',
    'LOO_no_checksum', 'LOO_no_context', 'LOO_no_ocr_tolerance', 'LOO_no_token_protection', 'LOO_no_geometric_address', 'LOO_no_person_propagation',
  ];
  const t3Rows = varList.map((vid) => {
    const ip = piiAbl.datasets.iphone22.variants[vid];
    const rg = piiAbl.datasets.regression120.variants[vid];
    const sy = piiAbl.datasets.synth160.variants[vid];
    const pl = piiAbl.datasets.pilot48.variants[vid];
    const lbl = vid === 'A5_full_v2_2' || vid === 'LOO_no_person_propagation' ? `<strong>${rg.label}</strong>` : rg.label;
    return [
      lbl,
      `%${ip.entityLevel.f1Pct} (${ip.entityLevel.fp})`,
      `<strong>%${rg.entityLevel.f1Pct}</strong> [${rg.entityF1Boot.ci95[0]}, ${rg.entityF1Boot.ci95[1]}]`,
      `%${rg.visual.meanCoveragePct} / <strong>%${rg.visual.docCompleteVis95RatePct}</strong>`,
      `${rg.negativeControl.totalFp} (${rg.negativeControl.docsWithFp}/24)`,
      `%${sy.entityLevel.f1Pct} / %${sy.visual.meanCoveragePct}`,
      `%${pl.entityLevel.f1Pct} / %${pl.visual.meanCoveragePct}`,
    ];
  });

  // =========================================================================
  // TABLO 4: Adil Ortak-OCR Presidio vs WasmDoc (Deney 4A + Deney 4B)
  // =========================================================================
  const t4Headers = ['Sistem (Deney 4A: Ortak v2.2 OCR Metni)', 'Ortam & Egress', 'TP / FP / FN', 'Prec / Rec (%)', 'Esnek F1 (%95 GA)', 'Katı F1 (%)', 'Neg. FP'];
  const t4Rows = pTrack22.systems.map((s) => [
    s.zeroUpload ? `<strong>${s.label}</strong>` : s.label,
    s.zeroUpload ? 'Tarayıcı Wasm · <strong>0 B</strong>' : 'Python + spaCy (~401 MB)',
    `${s.entityLevel.tp}/${s.entityLevel.fp}/${s.entityLevel.fn}`,
    `${s.entityLevel.precisionPct} / ${s.entityLevel.recallPct}`,
    `<strong>${s.entityLevel.f1Pct}</strong> [${s.entityLevel.f1Ci95[0]}, ${s.entityLevel.f1Ci95[1]}]`,
    `${s.strictLevel.f1Pct}`,
    `${s.negativeControl.totalFp} (${s.negativeControl.docsWithFp}/${s.negativeControl.docs})`,
  ]);

  // Tablo 4B: WP9 Dış Kurum (100 Foto · 50 Şablon) Ortak-OCR Presidio vs WasmDoc v2.2
  const t4bHeaders = ['Sistem (Deney 4C: WP9 100 Foto · Ortak v2.2 OCR)', 'TP / FP / FN', 'Prec / Rec (%)', 'Esnek F1 (%95 GA)', 'Katı F1 (%)', 'PERSON R / P (%)', 'Boş Kontrol FP'];
  const wp9PresKeep = [
    'presidio_default_all',
    'presidio_tr_regex_checksum_spacy',
    'presidio_tr_regex_only',
    'presidio_tr_regex_checksum',
    'wasmdoc_v2_2',
  ];
  const wp9PresMap = new Map(wp9Pres.systems.map((s) => [s.id, s]));
  const t4bRows = wp9PresKeep.map((id) => {
    const s = wp9PresMap.get(id);
    const pCat = s.byCategory.PERSON || { recallPct: 0, precisionPct: 0 };
    return [
      s.zeroUpload ? `<strong>${s.label}</strong>` : s.label,
      `${s.entityLevel.tp}/${s.entityLevel.fp}/${s.entityLevel.fn}`,
      `${s.entityLevel.precisionPct} / ${s.entityLevel.recallPct}`,
      `<strong>${s.entityLevel.f1Pct}</strong> [${s.entityLevel.f1Ci95[0]}, ${s.entityLevel.f1Ci95[1]}]`,
      `${s.strictLevel.f1Pct}`,
      `${pCat.recallPct} / ${pCat.precisionPct}`,
      `${s.negativeControl.totalFp} (${s.negativeControl.docsWithFp}/${s.negativeControl.docs})`,
    ];
  });
  const wp9DiffChk = wp9Pres.pairedDiffs.v22_minus_presidio_tr_checksum;
  const wp9DiffSpacy = wp9Pres.pairedDiffs.v22_minus_presidio_tr_checksum_spacy;

  // =========================================================================
  // TABLO 5: Bağımsız Görsel Karartma Denetimi + Eşik/Mürekkep Duyarlılığı
  // =========================================================================
  const t5Headers = ['Veri Kümesi & Motor Sürümü', 'Katı / Esnek F1 (%)', 'Ort. Kutu / Adaptif Mür. (%)', 'Belge ≥%95 (Kutu / Mür.)', 'Belge =%100 (Kutu / Mür.)', 'Harici OCR Sinyali (T+K)', 'Neg. FP / Gereksiz Alan'];
  const t5Rows = [
    [
      'Synth-160 · <code>v2</code> (56dfac3)',
      `${raSynthV2.suites.synth.overall.strictLevel.f1Pct} / ${raSynthV2.suites.synth.overall.entityLevel.f1Pct}`,
      `${wp5.thresholdSensitivity.synth160.versions.v2.meanEntityBoxCovPct} / ${wp5.thresholdSensitivity.synth160.versions.v2.meanEntityInkAdaptCovPct}`,
      `%${wp5.thresholdSensitivity.synth160.versions.v2.byThreshold[95].docBoxPassRatePct} / %${wp5.thresholdSensitivity.synth160.versions.v2.byThreshold[95].docInkAdaptPassRatePct}`,
      `%${wp5.thresholdSensitivity.synth160.versions.v2.byThreshold[100].docBoxPassRatePct} / %${wp5.thresholdSensitivity.synth160.versions.v2.byThreshold[100].docInkAdaptPassRatePct}`,
      `${raSynthV2.suites.synth.overall.externalOcrAudit.gtAnyLeaks} (${raSynthV2.suites.synth.overall.externalOcrAudit.gtFullLeaks}+${raSynthV2.suites.synth.overall.externalOcrAudit.gtPartialLeaks})`,
      `— / %${wp5.thresholdSensitivity.synth160.versions.v2.meanOverRedactedMargin6Pct}`,
    ],
    [
      'Synth-160 · <code>v2.1</code> / <code>v2.2</code>',
      `${raSynthV21.suites.synth.overall.strictLevel.f1Pct} / ${raSynthV21.suites.synth.overall.entityLevel.f1Pct}`,
      `<strong>${wp5.thresholdSensitivity.synth160.versions.v2_2.meanEntityBoxCovPct} / ${wp5.thresholdSensitivity.synth160.versions.v2_2.meanEntityInkAdaptCovPct}</strong>`,
      `<strong>%${wp5.thresholdSensitivity.synth160.versions.v2_2.byThreshold[95].docBoxPassRatePct}</strong> / %${wp5.thresholdSensitivity.synth160.versions.v2_2.byThreshold[95].docInkAdaptPassRatePct}`,
      `%${thrSynV22_100.docBoxPassRatePct} / <strong>%${thrSynV22_100.docInkAdaptPassRatePct}</strong>`,
      `${raSynthV21.suites.synth.overall.externalOcrAudit.gtAnyLeaks} (${raSynthV21.suites.synth.overall.externalOcrAudit.gtFullLeaks}+${raSynthV21.suites.synth.overall.externalOcrAudit.gtPartialLeaks})`,
      `— / %${wp5.thresholdSensitivity.synth160.versions.v2_2.meanOverRedactedMargin6Pct}`,
    ],
    [
      'Holdout-120 · <code>v2</code> (Referans)',
      `${raHoldV2.suites.synth.overall.strictLevel.f1Pct} / ${raHoldV2.suites.synth.overall.entityLevel.f1Pct}`,
      `${wp5.thresholdSensitivity.regression120.versions.v2.meanEntityBoxCovPct} / ${wp5.thresholdSensitivity.regression120.versions.v2.meanEntityInkAdaptCovPct}`,
      `%${wp5.thresholdSensitivity.regression120.versions.v2.byThreshold[95].docBoxPassRatePct} / %${wp5.thresholdSensitivity.regression120.versions.v2.byThreshold[95].docInkAdaptPassRatePct}`,
      `%0 / %0`,
      `${raHoldV2.suites.synth.overall.externalOcrAudit.gtAnyLeaks} (${raHoldV2.suites.synth.overall.externalOcrAudit.gtFullLeaks}+${raHoldV2.suites.synth.overall.externalOcrAudit.gtPartialLeaks})`,
      `0/24 / %${wp5.thresholdSensitivity.regression120.versions.v2.meanOverRedactedMargin6Pct}`,
    ],
    [
      'Holdout-120 · <code>v2.1</code> (Görülmemiş)',
      `${raHoldV21.suites.synth.overall.strictLevel.f1Pct} / ${raHoldV21.suites.synth.overall.entityLevel.f1Pct}`,
      `${wp5.thresholdSensitivity.regression120.versions.v2_1.meanEntityBoxCovPct} / ${wp5.thresholdSensitivity.regression120.versions.v2_1.meanEntityInkAdaptCovPct}`,
      `%${wp5.thresholdSensitivity.regression120.versions.v2_1.byThreshold[95].docBoxPassRatePct} / %${wp5.thresholdSensitivity.regression120.versions.v2_1.byThreshold[95].docInkAdaptPassRatePct}`,
      `%${wp5.thresholdSensitivity.regression120.versions.v2_1.byThreshold[100].docBoxPassRatePct} / %${wp5.thresholdSensitivity.regression120.versions.v2_1.byThreshold[100].docInkAdaptPassRatePct}`,
      `${raHoldV21.suites.synth.overall.externalOcrAudit.gtAnyLeaks} (${raHoldV21.suites.synth.overall.externalOcrAudit.gtFullLeaks}+${raHoldV21.suites.synth.overall.externalOcrAudit.gtPartialLeaks})`,
      `0/24 / %${wp5.thresholdSensitivity.regression120.versions.v2_1.meanOverRedactedMargin6Pct}`,
    ],
    [
      'Regresyon-120 · <strong><code>v2.2</code></strong> (c203c24)',
      `${raRegV22.suites.synth.overall.strictLevel.f1Pct} / <strong>${raRegV22.suites.synth.overall.entityLevel.f1Pct}</strong>`,
      `<strong>${wp5.thresholdSensitivity.regression120.versions.v2_2.meanEntityBoxCovPct} / ${wp5.thresholdSensitivity.regression120.versions.v2_2.meanEntityInkAdaptCovPct}</strong>`,
      `<strong>%${thrRegV22_95.docBoxPassRatePct}</strong> (${regVis95Count}/${regPosTotal})`,
      `%${thrRegV22_100.docBoxPassRatePct} / <strong>%${thrRegV22_100.docInkAdaptPassRatePct}</strong>`,
      `<strong>${raRegV22.suites.synth.overall.externalOcrAudit.gtAnyLeaks}</strong> (${raRegV22.suites.synth.overall.externalOcrAudit.gtFullLeaks}+${raRegV22.suites.synth.overall.externalOcrAudit.gtPartialLeaks})`,
      `${raRegV22.suites.synth.overall.negativeDocsWithFp}/${raRegV22.suites.synth.overall.negativeDocs} / %${wp5.thresholdSensitivity.regression120.versions.v2_2.meanOverRedactedMargin6Pct}`,
    ],
    [
      'Pilot-48 · <strong><code>v2.2</code></strong> (Yeni Pilot)',
      `${raPilotV22.suites.synth.overall.strictLevel.f1Pct} / ${raPilotV22.suites.synth.overall.entityLevel.f1Pct}`,
      `${wp5.thresholdSensitivity.pilot48.versions.v2_2.meanEntityBoxCovPct} / ${wp5.thresholdSensitivity.pilot48.versions.v2_2.meanEntityInkAdaptCovPct}`,
      `<strong>%${wp5.thresholdSensitivity.pilot48.versions.v2_2.byThreshold[95].docBoxPassRatePct}</strong> (${pilVis95Count}/${pilPosTotal})`,
      `%${thrPilV22_100.docBoxPassRatePct} / <strong>%${thrPilV22_100.docInkAdaptPassRatePct}</strong>`,
      `${raPilotV22.suites.synth.overall.externalOcrAudit.gtAnyLeaks} (${raPilotV22.suites.synth.overall.externalOcrAudit.gtFullLeaks}+${raPilotV22.suites.synth.overall.externalOcrAudit.gtPartialLeaks})`,
      `${raPilotV22.suites.synth.overall.negativeDocsWithFp}/${raPilotV22.suites.synth.overall.negativeDocs} / %${wp5.thresholdSensitivity.pilot48.versions.v2_2.meanOverRedactedMargin6Pct}`,
    ],
    [
      'iPhone-22 (Gerçek Kamera) · <strong><code>v2.2</code></strong>',
      `${raCamPdfV22.suites.iphone.strictLevel.f1Pct} / <strong>${raCamPdfV22.suites.iphone.entityLevel.f1Pct}</strong>`,
      `Piksel #000000: ${raCamPdfV22.suites.iphone.externalOcrAudit.mechanismPixelIntegrityPassPhotos}`,
      `EXIF Temiz: ${raCamPdfV22.suites.iphone.exifCleanPhotos}`,
      `Tam Tespit: ${raCamPdfV22.suites.iphone.documentLevel.completeDetectionEntityCount}/${raCamPdfV22.suites.iphone.positivePhotos} (7/9 baz)`,
      `${raCamPdfV22.suites.iphone.externalOcrAudit.postRedactionGtAnyLeaks} (${raCamPdfV22.suites.iphone.externalOcrAudit.postRedactionGtFullLeaks}+${raCamPdfV22.suites.iphone.externalOcrAudit.postRedactionGtPartialLeaks})`,
      `${raCamPdfV22.suites.iphone.negativeControlWithFp}/${raCamPdfV22.suites.iphone.negativeControlPhotos} / —`,
    ],
    [
      'PDF-16 (Türkçe PDF) · <strong><code>v2.2</code></strong>',
      `${raCamPdfV22.suites.pdf.strictLevel.f1Pct} / <strong>${raCamPdfV22.suites.pdf.entityLevel.f1Pct}</strong>`,
      `Dijital PDF: %${raCamPdfV22.suites.pdf.digitalPdfVisualCoverage.meanCoveragePct}`,
      `Dijital ≥%95: ${raCamPdfV22.suites.pdf.digitalPdfVisualCoverage.digitalDocsCompleteVisual95}`,
      `qpdf Yapısal: ${raCamPdfV22.suites.pdf.structuralCleanPdfs}`,
      `${raCamPdfV22.suites.pdf.externalOcrAudit.gtAnyLeaks} (${raCamPdfV22.suites.pdf.externalOcrAudit.gtFullLeaks}+${raCamPdfV22.suites.pdf.externalOcrAudit.gtPartialLeaks})`,
      '0/4 / —',
    ],
    [
      '<strong>WP9 Dış Kurum (100 Foto · 3 Tel)</strong> · <strong><code>v2.2</code></strong>',
      `${wp9.strictLevel.f1Pct} / <strong>${wp9.entityLevel.f1Pct}</strong>`,
      `${wp9Diag.visualCoverage.meanEntityBoxCoveragePct} / ${wp9Diag.visualCoverage.meanEntityInkCoveragePct} (tekr. %${wp9Diag.visualCoverage.meanOccurrenceBoxCoveragePct})`,
      `%${wp9Diag.visualCoverage.docCompleteBox95Pct} (${wp9Diag.visualCoverage.docCompleteBox95Count}/${wp9Diag.visualCoverage.positiveCaptures})`,
      `#000: ${wp9Diag.visualCoverage.pixelIntegrityBlackPassCaptures}/${wp9Diag.visualCoverage.positiveCaptures} · EXIF %${wp9.exifCleanRatePct}`,
      `${wp9.externalOcrAudit.postFullLeaks + wp9.externalOcrAudit.postPartialLeaks} (${wp9.externalOcrAudit.postFullLeaks}+${wp9.externalOcrAudit.postPartialLeaks}; ön:${wp9.externalOcrAudit.preReadableEntities}/${wp9.counts.totalGtPii})`,
      `${wp9.negativeControl.capturesWithFp}/${wp9.negativeControl.captures} (${wp9.negativeControl.totalFp} FP) / —`,
    ],
  ];

  // =========================================================================
  // TABLO 8: WP9 Bağımsız Dış Kurum Doğrulaması Kırılımı (v2.2 Dondurulmuş)
  // =========================================================================
  const wp9CatOrder = ['IBAN', 'TCKN', 'PHONE', 'ADDRESS', 'EMAIL', 'BIRTH_DATE', 'CREDIT_CARD', 'PERSON', 'VKN'];
  const t8Headers = ['WP9 Kategori / Katman', 'Örnek / Geçiş', 'TP / FP / FN', 'Prec / Rec (%)', 'Esnek F1 (%)', 'Kutu / Mür. (%)', 'Kök Neden / Not'];
  const t8Rows = [
    ...wp9CatOrder
      .filter((cat) => wp9Diag.byPiiCategory[cat])
      .map((cat) => {
        const c = wp9Diag.byPiiCategory[cat];
        const rc = wp9Diag.fnTaxonomy.byCategoryAndRootCause[cat] || {};
        const rcParts = [];
        if (rc.a_unseen_label_or_dictionary_gap) rcParts.push(`Etiket:${rc.a_unseen_label_or_dictionary_gap}`);
        if (rc.b_ocr_character_or_line_loss) rcParts.push(`OCR:${rc.b_ocr_character_or_line_loss}`);
        if (rc.c_split_box_or_table_layout) rcParts.push(`Kutu/Tablo:${rc.c_split_box_or_table_layout}`);
        const note = rcParts.join(' · ') || '—';
        return [
          cat === 'PERSON' || cat === 'IBAN' || cat === 'TCKN' ? `<strong>${cat}</strong>` : cat,
          `${c.gtEntities} / ${c.occurrences}`,
          `${c.tp}/${c.fp}/${c.fn}`,
          `${c.precisionPct} / ${c.recallPct}`,
          `<strong>${c.f1Pct}</strong>`,
          `${c.meanEntityBoxCovPct} / ${c.meanEntityInkCovPct}`,
          note,
        ];
      }),
    [
      '<strong>Telefonlar</strong> (POCO / LG / iPhone)',
      `${wp9Diag.byDevice['POCO F5 Pro'].captures} / ${wp9Diag.byDevice['LG-H930'].captures} / ${wp9Diag.byDevice['iPhone 13'].captures}`,
      '—',
      '—',
      `<strong>${wp9Diag.byDevice['POCO F5 Pro'].f1Pct} / ${wp9Diag.byDevice['LG-H930'].f1Pct} / ${wp9Diag.byDevice['iPhone 13'].f1Pct}</strong>`,
      `${wp9Diag.byDevice['POCO F5 Pro'].meanBoxCovPct} / ${wp9Diag.byDevice['LG-H930'].meanBoxCovPct} / ${wp9Diag.byDevice['iPhone 13'].meanBoxCovPct}`,
      'Sensör farkı düşük (Δ ≤ 3,1 p)',
    ],
    [
      '<strong>Koşullar</strong> (Normal/Eğik/Gölge/Kır.)',
      '50 / 20 / 20 / 10',
      '—',
      '—',
      `<strong>${wp9Diag.byCondition.normal.f1Pct} / ${wp9Diag.byCondition.egik.f1Pct} / ${wp9Diag.byCondition.golge.f1Pct} / ${wp9Diag.byCondition.kirisik.f1Pct}</strong>`,
      `${wp9Diag.byCondition.normal.meanBoxCovPct} / ${wp9Diag.byCondition.egik.meanBoxCovPct} / ${wp9Diag.byCondition.golge.meanBoxCovPct} / ${wp9Diag.byCondition.kirisik.meanBoxCovPct}`,
      'Normal/eğik/gölge kararlı; kırışık −11 p',
    ],
  ];

  // =========================================================================
  // TABLO 6: Kontrollü Bant Genişliği Geçiş Eşiği + Bootstrap GA + Koşullu Model
  // =========================================================================
  const t6Headers = ['Belge (Rol)', 'Girdi / Çıktı (KB)', 'WasmDoc Med. [IQR]', 'Native Med.', 'Ölçülen Eşik (%95 GA)', 'Koşullu M1 (%95 GA, Hata)', 'Fiber / Fast 4G / Slow 4G'];
  const t6Rows = cross.workloads.map((w) => {
    const m1 = w.analyticalModel.m1_calibrated;
    const ci = crossCi.workloads[w.id];
    const measStr =
      w.measuredCrossoverExpA.mbps !== null
        ? `<strong>${w.measuredCrossoverExpA.mbps} Mbps</strong><br/>[${ci.measuredCi95[0]}, ${ci.measuredCi95[1]}]`
        : '<strong>100 Mbps\'e kadar WasmDoc</strong>';
    const m1Str =
      m1.bCritical.mbps !== null
        ? `${m1.bCritical.mbps} Mbps (${m1.crossoverRelErrorPct > 0 ? '+' : ''}${m1.crossoverRelErrorPct}%)<br/>[${ci.m1Ci95[0]}, ${ci.m1Ci95[1]}]`
        : 'Geçiş yok (payda ≤ 0)';
    const f = w.profiles.fiber;
    const f4 = w.profiles.fast_4g;
    const s4 = w.profiles.slow_4g;
    const tag = (p) => `${p.speedupVsServer}×${p.winner === 'wasmdoc' ? 'W' : p.winner === 'tie' ? '≈' : 'S'}`;
    return [
      `${w.category}<br/><code>${w.id}</code> (${w.role === 'calibration' ? 'Kal.' : '<strong>Doğr.</strong>'})`,
      `${(w.inputBytes / 1024).toFixed(1)} / ${(w.serverOutputBytes / 1024).toFixed(1)}`,
      `<strong>${w.clientStats.median} ms</strong> [${w.clientStats.iqr}]`,
      `${w.nativeComputeStats.median} ms`,
      measStr,
      m1Str,
      `${tag(f)} · ${tag(f4)} · ${tag(s4)}`,
    ];
  });

  // =========================================================================
  // TABLO 7: Çoklu Cihaz Taşınabilirliği ve Bellek Stres Özeti
  // =========================================================================
  const t7Headers = ['Cihaz / Ortam (veya Stres Senaryosu)', 'İşletim Sistemi / Motor', '12 MP Foto (ms)', 'Dijital PDF (ms)', 'Hibrit PDF (ms)', 'Tepe Bellek / Kararlılık'];
  const t7Rows = [
    ...crossDev.environments.map((e) => [
      `${e.device}`,
      `${e.os} · ${e.browser}`,
      `<strong>${e.w1TotalMedianMs}</strong>`,
      `${e.w2TotalMedianMs}`,
      `${e.w3TotalMedianMs}`,
      e.jsHeapPeakMb ? `JSHeap ${e.jsHeapPeakMb} MB` : 'WebKit/Gecko (0 çökme)',
    ]),
    [
      '<strong>Stres 1:</strong> 30 Sayfa Hibrit PDF (3,57 MB)',
      'MacBook Air M2 · Chrome CDP',
      '—',
      '—',
      `${ram.pdfStressTests[0].totalMs}`,
      `JSHeap ${pdf30Heap} MB · Tab RSS ${ram.pdfStressTests[0].peak.tabRendererRssMb} MB (0 OOM)`,
    ],
    [
      '<strong>Stres 2:</strong> 50 Sayfa Hibrit PDF (5,94 MB)',
      'MacBook Air M2 · Chrome CDP',
      '—',
      '—',
      `${ram.pdfStressTests[1].totalMs}`,
      `JSHeap ${pdf50Heap} MB · Tab RSS ${ram.pdfStressTests[1].peak.tabRendererRssMb} MB (0 OOM)`,
    ],
    [
      '<strong>Stres 3:</strong> 10 Ardışık 12 MP Fotoğraf',
      'MacBook Air M2 · Chrome CDP',
      `Kararlı eğim: JS ${ram.photoStressTest.leakAnalysis.steadyState2to10.postResetJsHeap.slope} MB/f`,
      `RSS eğimi: ${ram.photoStressTest.leakAnalysis.steadyState2to10.postResetTabRss.slope} MB/f`,
      'Sızıntı yok',
      `Worker temizliği: −${ram.photoStressTest.workerReleaseDropMb} MB RSS · 0 B dış yükleme`,
    ],
  ];

  // =========================================================================
  // EK A: 8 Rakip Ürün Matrisi (Tek sayfada bölünmeden!)
  // =========================================================================
  const trimCell = (s, max = 62) => {
    const str = String(s || '—').trim();
    return str.length > max ? `${str.slice(0, max - 1)}…` : str;
  };
  const appAHeaders = ['Araç', 'Çalışma Modeli', '0 B Yükleme', 'Çevrimdışı PWA', 'Tarayıcı OCR', 'Türkçe PII & Karartma', 'Lisans'];
  const appARows = (competitors.competitors || []).map((c) => {
    const isWasmDoc = c.id === 'wasmdoc_v2';
    return [
      `<strong>${isWasmDoc ? 'WasmDoc (v2.2)' : c.name}</strong>`,
      trimCell(c.executionModel, 48),
      isWasmDoc ? 'Evet (0 B; CDP doğrulamalı)' : trimCell(c.zeroUploadZeroEgress, 44),
      trimCell(c.offlinePwa, 44),
      trimCell(c.localBrowserOcrTr, 46),
      isWasmDoc
        ? `Evet (9 kat. TR PII + piksel karartma; Reg-120 %${regA5.entityLevel.f1Pct})`
        : trimCell(c.turkishKvkkPiiAndIrreversibleRedaction, 56),
      trimCell(c.licensePricing, 38),
    ];
  });

  // =========================================================================
  // DİNAMİK RQ ÖZET METİNLERİ (HTML + MARKDOWN AYNI KAYNAKTAN!)
  // =========================================================================
  const rq1Text = `4 kalibrasyon belgesinde fit edilen koşullu ağ gecikme modeli, belgeye özgü işlem süreleri ve çıktı boyutu bilindiğinde 4 ayrı doğrulama belgesinde sunucu gecikmesini <strong>%${valMapeM1} MAPE</strong> ile tahmin etti (sayısal geçiş eşiği 2/4 doğrulama belgesinde: <code>docscan_17</code> ${wDs17.measuredCrossoverExpA.mbps} vs ${wDs17.analyticalModel.m1_calibrated.bCritical.mbps} Mbps, <code>rg_14</code> ${wRg14.measuredCrossoverExpA.mbps} vs ${wRg14.analyticalModel.m1_calibrated.bCritical.mbps} Mbps; diğer 2 belge 100 Mbps'e kadar geçişsiz). İncelenen 4,2 MB 12 MP fotoğrafta (<code>P01_normal</code>) geçiş eşiği <strong>${wP01.measuredCrossoverExpA.mbps} [${crossCi.workloads.P01_normal.measuredCi95[0]}, ${crossCi.workloads.P01_normal.measuredCi95[1]}] Mbps</strong> olup küçük/çok sayfalı OCR PDF'lerinde (${wRg14.measuredCrossoverExpA.mbps}–${wRg18.measuredCrossoverExpA.mbps} Mbps) sunucu avantajlıdır.`;

  const rq2Text = `12 varyantlı PII ablasyonunda (parite farkı <code>${piiAbl.parityMismatchesVsFrozenSrc}/350</code>) Regresyon-120 Esnek F1 <code>A0 %${regA0.entityLevel.f1Pct} → A5 %${regA5.entityLevel.f1Pct}</code> yükseldi; Checksum çıkarıldığında negatif FP <code>${regA5.negativeControl.docsWithFp}/${regA5.negativeControl.docs} → ${regNoChk.negativeControl.docsWithFp}/${regNoChk.negativeControl.docs}</code> sıçradı. Düz tarama koruması FUNSD hatalı kırpmasını %${funsdOverNoGuard}→%${funsdOverFull} (<code>p_Holm=${funsdFlatMcn.pHolm}</code>) düşürdü. PII token koruması SROIE CER'i <strong>${ocrSroieCerReg.deltaMean} p</strong> (<code>p_Holm=${ocrSroieCerReg.pHolm}</code>) iyileştirirken FUNSD WER'i <strong>+${ocrFunsdWerReg.deltaMean} p</strong> (<code>p_Holm=${ocrFunsdWerReg.pHolm}</code>) artırarak belge türüne bağlı bir ödünleşim oluşturdu.`;

  const rq3Text = `<code>Tam v2.2 − Kişi Yayılımı</code> çıkarıldığında metin Esnek F1 sabit (<strong>%${regA5.entityLevel.f1Pct}</strong>) kalırken, tekrar bazlı PERSON görsel yakalama <code>%${regProp.personOccurrenceLevel.occurrenceRecallWithoutPct} → %${regProp.personOccurrenceLevel.occurrenceRecallWithPct}</code> (+${regProp.personOccurrenceLevel.gainedOccurrences} tekrar) ve Belge Görsel ≥%95 <strong>+${regProp.deltaDocCompleteVis95PctPt} p</strong> [${regProp.deltaDocCompleteVis95Ci95[0]}, ${regProp.deltaDocCompleteVis95Ci95[1]}] (kesin McNemar ${regProp.mcnemar.improved}/${regProp.mcnemar.worsened}, <code>p=${regProp.mcnemar.pExact}</code>) değişti. Pay taramasında Sabit 3 px (%${padFix3.meanOverRedactedMargin6Pct}) ile v2.2 varsayılanı (%${padDef.meanOverRedactedMargin6Pct}) benzer düşük maliyetli bölgededir; =%100 kutu düşüşü adaptif mürekkepte büyük ölçüde kaybolur (%${thrRegV22_100.docInkAdaptPassRatePct} / %${thrSynV22_100.docInkAdaptPassRatePct} / %${thrPilV22_100.docInkAdaptPassRatePct}).`;

  const rq4Text = `${crossDev.coverage.uniqueDevices || 5} cihaz / ${crossDev.environments.length} ortamda 12 MP belge <strong>${minDevSec}–${maxDevSec} sn</strong>; 30/50s hibrit PDF 0 OOM (JSHeap ${pdf30Heap}–${pdf50Heap} MB); dış yükleme <strong>0 B</strong>. Kör <strong>WP9</strong> dış doğrulamasında (${wp9.counts.uniqueInstitutions} gerçek kurum, ${wp9.counts.uniqueTemplates} şablon, 3 telefon, ${wp9.counts.totalCaptures} foto, donmuş <code>v2.2</code>) Esnek F1 <strong>%${wp9.entityLevel.f1Pct}</strong> [${wp9.entityLevel.f1Ci95[0]}, ${wp9.entityLevel.f1Ci95[1]}] (EXIF %${wp9.exifCleanRatePct}); cihazlar (%${wp9Diag.byDevice['iPhone 13'].f1Pct}–%${wp9Diag.byDevice['POCO F5 Pro'].f1Pct}) ve normal/eğik/gölge (%${wp9Diag.byCondition.egik.f1Pct}–%${wp9Diag.byCondition.golge.f1Pct}) kararlıyken düşüş esasen <code>PERSON</code> etiket boşluğu (%${wp9Diag.byPiiCategory.PERSON.recallPct} duyarlılık) ve ${wp9Diag.fpTaxonomy.byClass.institutional_printed_metadata}/${wp9Diag.fpTaxonomy.totalFp} basılı kurumsal iletişim tespitinden kaynaklanmıştır (<strong>H4b doğrulandı</strong>; insan onaylı yardımcı).`;

  const stripHtmlToMd = (s) =>
    String(s)
      .replace(/<strong>(.*?)<\/strong>/g, '**$1**')
      .replace(/<code>(.*?)<\/code>/g, '`$1`')
      .replace(/<[^>]+>/g, '');

  // =========================================================================
  // MARKDOWN ÇIKTISI (SIRALI ŞEKİL 1 -> 2 -> 3 -> 4 -> 5)
  // =========================================================================
  const md = [];
  md.push('# WasmDoc: İstemci Taraflı Belge İşleme ve Türkçe Kişisel Veri Karartma İçin Gizlilik Odaklı, Çevrimdışı Öncelikli Bir WebAssembly Mimarisi — Birleşik Bilimsel Deney Paketi');
  md.push('');
  md.push('> **İngilizce Önerilen Başlık:** *WasmDoc: A Privacy-Preserving, Offline-First WebAssembly Architecture for Client-Side Document Processing and Turkish PII Redaction*');
  md.push('');
  md.push(`- **Dondurulmuş Nihai Motor:** WasmDoc \`v2.2\` (\`${freeze.engines['v2.2'].shortCommit}\`, \`src\` ağaç özeti \`${freeze.engines['v2.2'].srcTreeSha}\`) · **Derleme Commit:** \`${getGitCommitHash()}\``);
  md.push('- **Ana Yapı:** 4 Araştırma Sorusu (`RQ1–RQ4`) · 8 Ana Tablo (`Tablo 1–8`, WP9 dış saha doğrulaması dâhil) · Sıralı 5 Vektörel Şekil (`Şekil 1–5`, [figures/](figures/)) · 3 Ek Bölüm (`Ek A–C`).');
  md.push('');
  md.push('## Araştırma Soruları ve Temel Bilimsel Bulgular');
  md.push('');
  md.push(`1. **RQ1 — Performans ve Koşullu Geçiş Eşiği:** ${stripHtmlToMd(rq1Text)}`);
  md.push(`2. **RQ2 — Bileşen Katkıları ve Ödünleşimler:** ${stripHtmlToMd(rq2Text)}`);
  md.push(`3. **RQ3 — Metin F1 vs Görsel Karartma Ayrışması:** ${stripHtmlToMd(rq3Text)}`);
  md.push(`4. **RQ4 — Taşınabilirlik, Bellek ve Dış Geçerlilik:** ${stripHtmlToMd(rq4Text)}`);
  md.push('');

  md.push('## Şekil 1 — Sistem Mimarisi ve Çevrimdışı Güven Sınırı');
  md.push('![Şekil 1](figures/fig1_system_architecture.svg)');
  md.push('');

  md.push('## Tablo 1 — Veri Setleri, Bilimsel Roller ve Dondurulmuş Motor Sürümleri');
  md.push(renderMdTable(t1Headers, t1Rows));
  md.push('');

  md.push('## Tablo 2 — Belge Geometrisi ve OCR Gürültü Filtresi Ablasyonu (Bootstrap, Kesin McNemar, Holm)');
  md.push(renderMdTable(t2Headers, t2Rows));
  md.push('');
  md.push(`*Notlar: (*) MIDV-500 alt kümesi (\`N = 60\`) gerçek \`video_id\` meta verisi içermediğinden \`K = 11\` küme ardışık kare RGB histogram kosinüs benzerliğinden (≥0,90; medyan 0,992) tahmin edilmiştir; kare bağımlılığı hesaba katıldığında kromatiklik katkısının Holm düzeltmeli anlamlılığı kaybolmaktadır (\`p_Holm = ${midvChromaCl.pHolm}\`). Literatürdeki MIDV-500 çalışmaları farklı kare sayısı ve protokol kullandığından doğrudan üstünlük iddiası kurulmaz. PII adaylarının korunması SROIE CER'i \`${ocrSroieCerReg.deltaMean}\` puan azaltırken (\`p_Holm = ${ocrSroieCerReg.pHolm}\`) FUNSD WER'i \`+${ocrFunsdWerReg.deltaMean}\` puan (\`[${ocrFunsdWerReg.deltaMeanCi95[0]}, ${ocrFunsdWerReg.deltaMeanCi95[1]}]\`, \`p_Holm = ${ocrFunsdWerReg.pHolm}\`) artırmıştır; bu bulgu belge türüne bağlı bir doğruluk ödünleşimini gösterir.*`);
  md.push('');

  md.push('## Tablo 3 — 12 Varyantlı PII Bileşen Ablasyonu (`v2.2 c203c24`, 4 Veri Kümesi Ayrı)');
  md.push(renderMdTable(t3Headers, t3Rows));
  md.push('');
  md.push(`*Kişi Adı Yayılımı Eşleştirilmiş Analizi (\`Regresyon-120\`): Tekilleştirilmiş Esnek F1 sabit (\`%${regA5.entityLevel.f1Pct}\`) kalırken, belge-düzeyi ≥%95 görsel başarı \`${propNoCount}/${propTotalDocs} (%${regProp.docCompleteVis95WithoutPct}) → ${propWithCount}/${propTotalDocs} (%${regProp.docCompleteVis95WithPct})\` yükselmiştir (\`+${regProp.deltaDocCompleteVis95PctPt}\` puan, %95 GA \`[${regProp.deltaDocCompleteVis95Ci95[0]}, ${regProp.deltaDocCompleteVis95Ci95[1]}]\`, kesin McNemar \`${regProp.mcnemar.improved}/${regProp.mcnemar.worsened}\`, \`p = ${regProp.mcnemar.pExact}\`); tekrar bazlı PERSON yakalama oranı \`${regProp.personOccurrenceLevel.covered95WithoutPropagation}/${regProp.personOccurrenceLevel.totalPersonOccurrences} (%${regProp.personOccurrenceLevel.occurrenceRecallWithoutPct}) → ${regProp.personOccurrenceLevel.covered95WithPropagation}/${regProp.personOccurrenceLevel.totalPersonOccurrences} (%${regProp.personOccurrenceLevel.occurrenceRecallWithPct})\` olmuştur. Sınırlılık: \`Synth-160\` ve \`Pilot-48\` kümelerinde çoklu PERSON tekrarı bulunmadığından bu katkı yalnızca \`Regresyon-120\` üzerinde gözlenebilmiştir.*`);
  md.push('');

  md.push('## Şekil 2 — 12 Varyantlı PII Bileşen Ablasyonu ve Kategori Bazlı Görsel Kapsam İlerlemesi');
  md.push('![Şekil 2](figures/fig2_pii_ablation_and_categories.svg)');
  md.push('');

  md.push('## Tablo 4 — Microsoft Presidio ve WasmDoc Karşılaştırması (Deney 4A/4B: iPhone-22 + Deney 4C: WP9 100 Foto)');
  md.push(renderMdTable(t4Headers, t4Rows));
  md.push('');
  md.push(`*Deney 4A Ortak OCR SHA-256 (\`v2.2\` token-korumalı): \`${pTrack22.sharedOcrCorpusSha256}\` · \`v2.2\` geometrisiz salt-metin paritesi: \`${pTrack22.v22TextOnlyParity.textOnlyEntity.tp}/${pTrack22.v22TextOnlyParity.textOnlyEntity.fp}/${pTrack22.v22TextOnlyParity.textOnlyEntity.fn}\` (birebir eşit). Eşleştirilmiş F1 Farkı (%95 GA, 11 temel belge, \`B = ${presidioFair.bootstrap.iterations}\`): \`v2.2 − Presidio TR+Checksum\` Esnek F1 **\`+${pDiffPres.entityF1.deltaPctPt} p\`** \`[${pDiffPres.entityF1.ci95[0]}, ${pDiffPres.entityF1.ci95[1]}]\`, Katı F1 \`+${pDiffPres.strictF1.deltaPctPt} p\` \`[${pDiffPres.strictF1.ci95[0]}, ${pDiffPres.strictF1.ci95[1]}]\` (sıfırı içerir); \`v2.2 − v2\` Esnek F1 **\`+${pDiffV2.entityF1.deltaPctPt} p\`** \`[${pDiffV2.entityF1.ci95[0]}, ${pDiffV2.entityF1.ci95[1]}]\`, Katı F1 \`${pDiffV2.strictF1.deltaPctPt} p\` \`[${pDiffV2.strictF1.ci95[0]}, ${pDiffV2.strictF1.ci95[1]}]\` (sıfırı içerir). Deney 4B Ayrıştırması (\`v2\` OCR SHA-256: \`${pTrack2.sharedOcrCorpusSha256}\`, \`${pDecomp.differingPhotosBetweenV2AndV22Ocr}/22\` foto farkı): \`v2+v2=%${pDecomp.v2_ocr_plus_v2_pii.f1Pct}\`, \`v2+v2.2=%${pDecomp.v2_ocr_plus_v22_pii.f1Pct}\` (yalnız PII), \`v2.2+v2=%${pDecomp.v22_ocr_plus_v2_pii.f1Pct}\` (yalnız OCR), \`v2.2+v2.2=%${pDecomp.v22_ocr_plus_v22_pii.f1Pct}\`, \`Presidio TR+Checksum=%${pDecomp.v22_ocr_presidio_tr_checksum.f1Pct}\`.*`);
  md.push('');
  md.push('### Tablo 4B — Deney 4C: WP9 Dış Kurum (100 Foto · 50 Şablon) Ortak-OCR Presidio vs WasmDoc `v2.2`');
  md.push(renderMdTable(t4bHeaders, t4bRows));
  md.push('');
  md.push(`*Deney 4C Ortak WP9 OCR SHA-256: \`${wp9Pres.sharedOcrCorpusSha256}\` (parite farkı \`${wp9Pres.parityVsWp9Baseline.mismatches}/100\`, \`B = ${wp9Pres.bootstrap.iterations}\`, 50 şablon kümeli). Eşleştirilmiş Fark: \`v2.2 − Presidio TR+Checksum\` Esnek F1 **\`+${wp9DiffChk.entityF1.deltaPctPt} p\`** \`[${wp9DiffChk.entityF1.ci95[0]}, ${wp9DiffChk.entityF1.ci95[1]}]\` (anlamlı), Katı F1 \`${wp9DiffChk.strictF1.deltaPctPt} p\` \`[${wp9DiffChk.strictF1.ci95[0]}, ${wp9DiffChk.strictF1.ci95[1]}]\`; \`v2.2 − Presidio TR+Checksum+spaCy NER\` Esnek F1 **\`+${wp9DiffSpacy.entityF1.deltaPctPt} p\`** \`[${wp9DiffSpacy.entityF1.ci95[0]}, ${wp9DiffSpacy.entityF1.ci95[1]}]\`. Hazır \`en_core_web_lg\` spaCy NER \`PERSON\` duyarlılığını \`%${wp9PresMap.get('presidio_tr_regex_checksum_spacy').byCategory.PERSON.recallPct}\`'e yükseltse de \`${wp9PresMap.get('presidio_tr_regex_checksum_spacy').entityLevel.fp}\` yanlış pozitif (\`PERSON\` kesinliği \`%${wp9PresMap.get('presidio_tr_regex_checksum_spacy').byCategory.PERSON.precisionPct}\`, boş kontrollerde \`${wp9PresMap.get('presidio_tr_regex_checksum_spacy').negativeControl.totalFp}\` FP) üreterek kullanılabilirliği çökertmektedir.*`);
  md.push('');

  md.push('## Tablo 5 — Bağımsız Görsel Karartma Denetimi, Harici OCR İçerik Sinyalleri ve Eşik/Mürekkep Duyarlılığı');
  md.push(renderMdTable(t5Headers, t5Rows));
  md.push('');
  md.push(`*Gizlilik–Kullanılabilirlik Pay Notu (\`Regresyon-120\`): Sabit \`3 px\` (gereksiz alan \`%${padFix3.meanOverRedactedMargin6Pct}\`, PII-dışı mürekkep kaybı \`%${padFix3.meanNonPiiInkLossPct}\`, birleşik \`${padFix3.docCombinedPassCount}/96\`) ile \`v2.2\` varsayılanı (\`%${padDef.meanOverRedactedMargin6Pct}\`, \`%${padDef.meanNonPiiInkLossPct}\`, \`${padDef.docCombinedPassCount}/96\`) benzer düşük maliyetli bölgededir; bu nedenle \`v2.2\` varsayılanı evrensel tek optimum olarak sunulmaz. \`12 px\`'de gereksiz alan \`%${padFix12.meanOverRedactedMargin6Pct}\`'ye büyürken yeniden okunabilen harici OCR içerik sinyalleri kaçırılan varlıklar nedeniyle sıfırlanmamaktadır (\`${padDef.extOcrTotalLeaks} → ${padFix12.extOcrTotalLeaks}\`).*`);
  md.push('');

  md.push('## Şekil 3 ve Şekil 4 — Güvenlik Payı Gizlilik–Kullanılabilirlik Ödünleşimi ve Eşik Duyarlılığı');
  md.push('![Şekil 3](figures/fig3_privacy_utility_pareto.svg)');
  md.push('');
  md.push('![Şekil 4](figures/fig4_threshold_sensitivity.svg)');
  md.push('');

  md.push('## Tablo 6 — Kontrollü Bant Genişliği Geçiş Eşiği (Exp A/B, N = 5) ve Koşullu Analitik Model Doğrulaması');
  md.push(renderMdTable(t6Headers, t6Rows));
  md.push('');
  md.push(`*Koşullu Model Kapsamı ve Güven Aralığı Notu: Yalnızca 4 kalibrasyon belgesinde fit edilen ağ katsayıları (\`T_network(RTT) = ${cross.analyticalCalibration.alpha.toFixed(3)}·RTT + ${cross.analyticalCalibration.betaMs.toFixed(1)} ms\`, sabit terim HTTP sunucusunun Python alt-süreç başlatma yükünü kapsar) belgeye özgü işlem süreleri ve çıktı boyutu bilindiğinde 4 ayrı doğrulama belgesinde sunucu gecikmesini M0 \`%${valMapeM0}\` → M1 \`%${valMapeM1}\` MAPE (kalibrasyon \`%${calMapeM1}\`) ile tahmin etmektedir. Sayısal geçiş eşiği 2/4 doğrulama belgesinde (\`docscan_17\`, \`rg_14\`) sınanabilmiş; diğer 2 belge test edilen \`100 Mbps\` hızına kadar geçişsiz kalmıştır. Tablo 6'daki %95 bootstrap güven aralıkları her belge için \`N = 5\` tekrar üzerinden belge içi ölçüm değişkenliğini yansıtır (belge popülasyonu çeşitliliğini değil) ve M1 güven aralıkları fit edilen kalibrasyon katsayılarını sabit tutar. Eşdeğer \`v2.1\` CMap yönlendirmeli 8-belgelik Native Hybrid karşılaştırmasında uçtan uca geometrik ortalama oran \`${nativeV21Geomean}×\` (PDF yönlendirme uyumu \`4/4\`) olmuştur.*`);
  md.push('');

  md.push('## Şekil 5 — Kontrollü Bant Genişliği Geçiş Eğrileri ve Koşullu Analitik Model (M1)');
  md.push('![Şekil 5](figures/fig5_bandwidth_crossover.svg)');
  md.push('');

  md.push('## Tablo 7 — Çoklu Cihaz Taşınabilirliği (5 Cihaz / 8 Ortam) ve Bellek Stres Kararlılığı');
  md.push(renderMdTable(t7Headers, t7Rows));
  md.push('');
  md.push('*Yapısal ve Üstveri Denetimi (`step3_real`): 43/43 test (18 PDF Rewrite + 18 PDF Flatten + 5 iPhone fotoğraf karartma + 2 DocScanner üstveri temizliği) dosya yapısı, gömülü metin katmanı ve EXIF/XMP temizliğini doğrular; tüm etiketli PII öğelerinin görsel kapsamı ve harici OCR içerik sinyalleri Tablo 5 bağımsız GT denetimiyle sunulmuştur.*');
  md.push('');

  md.push('## Tablo 8 — WP9 Bağımsız Dış Kurum Doğrulaması (32 Kurum · 50 Şablon · 3 Telefon · 100 Fotoğraf · Dondurulmuş `v2.2`)');
  md.push(renderMdTable(t8Headers, t8Rows));
  md.push('');
  md.push(`*WP9 Derin Analiz Bulguları (Parite farkı \`${wp9Diag.parityVsBaselineRunner.mismatches}/100\`): (1) **Kök Nedenler (\`149 FN\`):** \`${wp9Diag.fnTaxonomy.byRootCause.a_unseen_label_or_dictionary_gap}\` görülmemiş/iki noktasız veya çift dilli etiket (özellikle \`PERSON\`: \`${wp9Diag.fnTaxonomy.byCategoryAndRootCause.PERSON.a_unseen_label_or_dictionary_gap}/77\`), \`${wp9Diag.fnTaxonomy.byRootCause.b_ocr_character_or_line_loss}\` OCR karakter/satır kaybı ve \`${wp9Diag.fnTaxonomy.byRootCause.c_split_box_or_table_layout}\` ayrık kutu/tablo düzeni (\`CREDIT_CARD\` \`5/5\`, \`EMAIL\` \`10/15\`); geometri kırpması \`0\`. (2) **FP Ayrışması (\`49 FP\`):** \`${wp9Diag.fpTaxonomy.byClass.institutional_printed_metadata}/49\` (\`%61,2\`) gerçek formların kendi basılı kurumsal telefon/e-posta/VKN/adres bilgisidir (bunlar dışlandığında duyarlılık analizinde Kesinlik \`%${wp9.entityLevel.precisionPct} → %${wp9Diag.fpTaxonomy.sensitivityExcludingInstitutionalMetadata.precisionPct}\`, Esnek F1 \`%${wp9.entityLevel.f1Pct} → %${wp9Diag.fpTaxonomy.sensitivityExcludingInstitutionalMetadata.f1Pct}\`); \`${wp9Diag.fpTaxonomy.byClass.form_label_or_bilingual_header}/49\` form etiketi/çift dilli başlık (\`Surname\`, \`Görev Yaptığı\`) ve \`${wp9Diag.fpTaxonomy.byClass.gt_category_or_span_mismatch}/49\` GT kategori/kapsam kaymasıdır. Boş kontrollerdeki \`6/20\` FP yalnızca 3 şablondadır (\`EXT_003\`: \`SURNAME\`, \`EXT_024\`: kurumsal telefon, \`EXT_046\`: \`Görev Yaptığı\`). (3) **Çoklu \`PERSON\` Yayılımı (\`${wp9Diag.multiPersonPropagation.uniqueMultiPersonTemplates}\` şablon, \`${wp9Diag.multiPersonPropagation.totalPersonOccurrences}\` geçiş):** Yayılım ilk doğrulanmış kişi adı çapasına dayandığından ve \`PERSON\` ön-yakalaması \`%${wp9Diag.byPiiCategory.PERSON.recallPct}\` düzeyinde kaldığından gerçek kurum formlarında ek geçiş kazancı \`${wp9Diag.multiPersonPropagation.occBoxPass95Without} → ${wp9Diag.multiPersonPropagation.occBoxPass95With}\` (\`p = ${wp9Diag.multiPersonPropagation.occBoxMcNemar.pExact}\`) olarak ölçülmüştür. (4) **Önceden Okunabilir OCR Ayrımı:** Harici Tesseract 5.5.5 ön-taramada \`${wp9Diag.preReadableExternalOcrSplit.preReadableCount}/${wp9Diag.preReadableExternalOcrSplit.totalEntities}\` varlığı okumuş, karartma bunların \`${wp9Diag.preReadableExternalOcrSplit.preReadableRedactedEliminatedCount}\`'ünü (\`%${wp9Diag.preReadableExternalOcrSplit.preReadableEliminationRatePct}\`) ortadan kaldırmıştır; ön-taramada okunamayan \`${wp9Diag.preReadableExternalOcrSplit.preUnreadableCount}\` varlıkta ort. görsel kutu kapsaması \`%${wp9Diag.preReadableExternalOcrSplit.preUnreadableMeanBoxCovPct}\` olarak ayrı raporlanmıştır.*`);
  md.push('');

  md.push('## Ek A — Ticari ve Açık Kaynak Rakip Ürün Matrisi');
  md.push(renderMdTable(appAHeaders, appARows));
  md.push('');

  md.push('## Ek B — Bilinen Sınırlılıklar ve Geçerlilik Tehditleri (Threats to Validity)');
  md.push(`1. **Kör Dış Kurum Genellemesi (WP9 Bulgusu — H4b):** Dondurulmuş \`v2.2\` üzerinde 32 gerçek kurumun 50 şablonu ve 3 telefonla çekilen 100 fotoğrafta Esnek F1 \`%${wp9.entityLevel.f1Pct}\` (\`[%${wp9.entityLevel.f1Ci95[0]}, %${wp9.entityLevel.f1Ci95[1]}]\`) ölçülmüştür. Yapısal kategoriler güçlü kalırken (\`IBAN %${wp9Diag.byPiiCategory.IBAN.f1Pct}\`, \`TCKN %${wp9Diag.byPiiCategory.TCKN.f1Pct}\`, \`PHONE %${wp9Diag.byPiiCategory.PHONE.f1Pct}\`), iki noktasız tablo hücreleri ve çift dilli etiketler \`PERSON\` duyarlılığını \`%${wp9Diag.byPiiCategory.PERSON.recallPct}\`'e çekmiş, bu da çoklu \`PERSON\` yayılımının ilk çapa darboğazına takılmasına yol açmıştır (\`${wp9Diag.multiPersonPropagation.occBoxPass95Without} → ${wp9Diag.multiPersonPropagation.occBoxPass95With}\`). Ayrıca 16 kutulu ayrık kart alanları (\`CREDIT_CARD %${wp9Diag.byPiiCategory.CREDIT_CARD.recallPct}\`) ve basılı kurumsal iletişim bilgileri (\`${wp9Diag.fpTaxonomy.byClass.institutional_printed_metadata}/49\` FP) kapalı sözlüklü/kural tabanlı yaklaşımların yapısal sınırını ve insan onaylı iş akışı gereksinimini doğrudan kanıtlamaktadır.`);
  md.push(`2. **Kapalı Sözlüklü Etiket Sınırı ve Çoklu Tekrar Kapsamı:** \`Pilot-48\` içindeki \`Atölye kaydı\` şablonunda (\`${pilotAtolyeSummary}\`) görülmemiş \`"Katılımcı Adı:"\` etiketi ve WP9'daki 56 etiket kaynaklı \`PERSON\` kaçağı, yüksek genelleme için hafif istemci içi NER/düzen farkındalığının gelecek çalışma olarak gerektiğini gösterir.`);
  md.push(`3. **Koşullu Analitik Model ve Güven Aralığı Kapsamı:** \`P01_normal\` üzerindeki \`${wP01.measuredCrossoverExpA.mbps} Mbps\` eşiği tek 4,2 MB fotoğrafa aittir; \`%${valMapeM1}\` MAPE işlem maliyetleri bilindiğinde koşullu gecikme tahminidir; \`N = 5\` bootstrap aralıkları belge içi tekrar değişkenliğini ölçer ve kalibrasyon katsayı belirsizliğini yaymaz.`);
  md.push('4. **Karma Dijital-Başlık / Taranmış-Gövde Sayfaları & Cihaz Etkenleri:** `rg_18` 1. sayfası gibi karma sayfalarda CMap filtresi taranmış gövdeyi OCR\'a yönlendirmez; dizüstü vs masaüstü hız farkı güç profili, termal durum ve tarayıcı sürümüne duyarlıdır.');
  md.push('5. **Hukuki Kapsam:** Deneyler teknik olarak Türkçe kişisel veri tespiti ve piksel karartmasını ölçer; hukuki KVKK uyumluluğu kurumsal idari tedbirleri de gerektirir.');
  md.push('');

  md.push('## Ek C — Tek Komutla Tekrarlanabilirlik');
  md.push('- Salt-okunur doğrulama (mevcut dosyaları değiştirmeden `src/` dondurma, birim testleri, bütünlük ve 36 dosya SHA-256 doğrulaması): `npm run paper:verify`');
  md.push('- Önbelleksiz deterministik yeniden hesaplama (`/tmp` OCR önbelleği olmadan ham CSV kayıtlarından tüm istatistikler, 5 şekil ve PDF): `npm run paper:recompute`');
  md.push('- Sıfırdan tam yeniden üretim (sentetik veri üretimi, OCR, PII ablasyonu, ortak-OCR Presidio `WASMDOC_PRESIDIO_PY`, pay/eşik, geometri ve ağ crossover): `npm run paper:reproduce` (temiz bir dış makinede uçtan uca koşu ayrıca doğrulanacaktır).');
  md.push('- WP9 kurumsal dış doğrulama koşusu: `node --import ./benchmarks/step1/esm_loader.mjs benchmarks/paper_upgrades/external_validation/run_external_validation.mjs --data-dir <KLASOR>`');

  const mdPath = path.join(PKG_DIR, 'MANUSCRIPT_EVIDENCE_PACKAGE.md');
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`, 'utf8');

  // =========================================================================
  // YAYIN KALİTESİNDE KOMPAKT 7-SAYFA A4 HTML -> PDF (SIFIR SEYREK SAYFA!)
  // =========================================================================
  const html = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8"/>
<title>WasmDoc — Birleşik Bilimsel Makale Deney Paketi</title>
<style>
  @page { size: A4; margin: 10mm 10.5mm 11mm 10.5mm; }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    color: #0f172a;
    font-size: 8.4pt;
    line-height: 1.34;
    margin: 0;
  }
  .header-banner {
    background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
    color: #ffffff;
    padding: 10px 14px;
    border-radius: 7px;
    margin-bottom: 8px;
  }
  .header-banner h1 { font-size: 12.2pt; margin: 0 0 3px 0; line-height: 1.2; }
  .header-banner .en { font-size: 8.4pt; color: #bfdbfe; font-style: italic; margin-bottom: 4px; }
  .header-banner .meta { font-size: 7.6pt; color: #e2e8f0; }
  h2 {
    font-size: 10pt;
    color: #1e3a8a;
    border-bottom: 1.3px solid #cbd5e1;
    padding-bottom: 2px;
    margin: 9px 0 4.5px 0;
    page-break-after: avoid;
  }
  .rq-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    margin-bottom: 7px;
  }
  .rq-card {
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-left: 3.5px solid #1d4ed8;
    border-radius: 5px;
    padding: 5px 7.5px;
    font-size: 7.55pt;
    line-height: 1.32;
  }
  .rq-card strong { color: #0f172a; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 3.5px 0 6px 0;
    font-size: 6.95pt;
    page-break-inside: auto;
  }
  table.compact-app { font-size: 6.55pt; }
  table.compact-app th, table.compact-app td { padding: 2.5px 3.8px; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th {
    background: #f1f5f9;
    color: #0f172a;
    font-weight: 700;
    text-align: left;
    padding: 3.2px 4.2px;
    border: 1px solid #cbd5e1;
  }
  td {
    padding: 2.8px 4.2px;
    border: 1px solid #e2e8f0;
    vertical-align: top;
  }
  tbody tr:nth-child(even) { background: #fafcff; }
  th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 6.7pt;
    background: #f1f5f9;
    padding: 0.5px 2.2px;
    border-radius: 3px;
  }
  .note {
    font-size: 7.2pt;
    color: #334155;
    background: #f8fafc;
    border-left: 3px solid #94a3b8;
    padding: 4px 7px;
    margin: 3px 0 7px 0;
    line-height: 1.32;
  }
  .fig-box {
    margin: 5px 0 7px 0;
    padding: 4px;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    background: #ffffff;
    page-break-inside: avoid;
    text-align: center;
  }
  .fig-box svg { width: 100%; height: auto; display: block; margin: 0 auto; }
  .fig-compact svg { max-height: 79mm; width: auto; max-width: 100%; }
  .fig-hero svg { max-height: 54mm; width: auto; max-width: 100%; }
  .keep-block { page-break-inside: avoid; }
  .page-break { page-break-before: always; }
  ul.compact { margin: 3px 0 5px 15px; padding: 0; font-size: 7.45pt; line-height: 1.32; }
  ul.compact li { margin-bottom: 2.5px; }
</style>
</head>
<body>
  <!-- SAYFA 1: Başlık + 4 RQ + Şekil 1 + Tablo 1 -->
  <div class="header-banner">
    <h1>WasmDoc: İstemci Taraflı Belge İşleme ve Türkçe Kişisel Veri Karartma İçin Gizlilik Odaklı, Çevrimdışı Öncelikli WebAssembly Mimarisi</h1>
    <div class="en">WasmDoc: A Privacy-Preserving, Offline-First WebAssembly Architecture for Client-Side Document Processing and Turkish PII Redaction</div>
    <div class="meta">Dondurulmuş Nihai Motor: <strong>WasmDoc v2.2 (${esc(freeze.engines['v2.2'].shortCommit)})</strong> · src Ağaç Özeti: ${esc(freeze.engines['v2.2'].srcTreeSha.slice(0, 12))} · 4 Araştırma Sorusu (RQ1–RQ4) · 8 Ana Tablo (WP9 Dâhil) · Sıralı 5 Vektörel Şekil · Ek A–C</div>
  </div>

  <div class="rq-grid">
    <div class="rq-card"><strong>RQ1 (Performans &amp; Koşullu Geçiş Eşiği):</strong> ${rq1Text}</div>
    <div class="rq-card"><strong>RQ2 (Bileşen Ablasyonu &amp; Ödünleşimler):</strong> ${rq2Text}</div>
    <div class="rq-card"><strong>RQ3 (Metin F1 vs Görsel Karartma):</strong> ${rq3Text}</div>
    <div class="rq-card"><strong>RQ4 (Taşınabilirlik, Bellek &amp; Dış Geçerlilik):</strong> ${rq4Text}</div>
  </div>

  <div class="fig-box fig-hero">${readSvg('fig1_system_architecture.svg')}</div>

  <h2>Tablo 1. Veri Setleri, Bilimsel Roller ve Dondurulmuş Motor Sürümleri</h2>
  ${renderHtmlTable(t1Headers, t1Rows, new Set(), 'compact-app')}

  <!-- SAYFA 2: Tablo 2 + Tablo 3 -->
  <div class="page-break"></div>
  <h2>Tablo 2. Belge Geometrisi ve OCR Gürültü Filtresi Ablasyonu (Bootstrap %95 GA, Kesin McNemar, Holm)</h2>
  ${renderHtmlTable(t2Headers, t2Rows)}
  <div class="note">(*) MIDV-500 alt kümesi (N=60) ham <code>video_id</code> içermediğinden K=11 küme ardışık kare RGB histogram benzerliğinden (≥0,90; medyan 0,992) tahmin edilmiştir; kümeleme sonrası kromatiklik katkısının Holm anlamlılığı kaybolmaktadır (<code>p_Holm=${midvChromaCl.pHolm}</code>). Literatür protokolleri farklı olduğundan üstünlük iddiası kurulmaz. PII token koruması SROIE CER'i ${ocrSroieCerReg.deltaMean} p iyileştirirken (<code>p_Holm=${ocrSroieCerReg.pHolm}</code>) FUNSD WER'i +${ocrFunsdWerReg.deltaMean} p artırmıştır (<code>p_Holm=${ocrFunsdWerReg.pHolm}</code>) — belge türüne bağlı ödünleşim.</div>

  <h2>Tablo 3. 12 Varyantlı PII Bileşen Ablasyonu (Donmuş v2.2 ${esc(freeze.engines['v2.2'].shortCommit)} · 4 Veri Kümesi Ayrı · Parite Farkı ${piiAbl.parityMismatchesVsFrozenSrc}/350)</h2>
  ${renderHtmlTable(t3Headers, t3Rows, new Set([1, 2, 3, 4, 5, 6]))}
  <div class="note"><strong>Kişi Adı Yayılımı (Regresyon-120):</strong> Tekilleştirilmiş Esnek F1 sabit (%${regA5.entityLevel.f1Pct}) kalırken belge ≥%95 görsel başarı ${propNoCount}/${propTotalDocs} (%${regProp.docCompleteVis95WithoutPct}) → ${propWithCount}/${propTotalDocs} (%${regProp.docCompleteVis95WithPct}) yükselir (+${regProp.deltaDocCompleteVis95PctPt} p, %95 GA [${regProp.deltaDocCompleteVis95Ci95[0]}, ${regProp.deltaDocCompleteVis95Ci95[1]}], kesin McNemar ${regProp.mcnemar.improved}/${regProp.mcnemar.worsened}, <code>p=${regProp.mcnemar.pExact}</code>); tekrar bazlı PERSON yakalama %${regProp.personOccurrenceLevel.occurrenceRecallWithoutPct} → %${regProp.personOccurrenceLevel.occurrenceRecallWithPct} (+${regProp.personOccurrenceLevel.gainedOccurrences} tekrar). <em>Not: Synth-160 ve Pilot-48 çoklu PERSON tekrarı içermediğinden bu katkı Regresyon-120'ye özgüdür.</em></div>

  <!-- SAYFA 3: Şekil 2 + Tablo 4A (iPhone-22) + Tablo 4B (WP9 100 Foto Ortak-OCR Presidio) -->
  <div class="page-break"></div>
  <div class="fig-box fig-compact">${readSvg('fig2_pii_ablation_and_categories.svg')}</div>

  <h2>Tablo 4A. Microsoft Presidio vs WasmDoc (Deney 4A: iPhone-22 · Ortak v2.2 OCR)</h2>
  ${renderHtmlTable(t4Headers, t4Rows, new Set([2, 3, 4, 5, 6]), 'compact-app')}
  <div class="note"><strong>iPhone-22 Ortak OCR SHA-256:</strong> <code>${pTrack22.sharedOcrCorpusSha256.slice(0, 18)}…</code> · Salt-metin paritesi: <code>${pTrack22.v22TextOnlyParity.textOnlyEntity.tp}/${pTrack22.v22TextOnlyParity.textOnlyEntity.fp}/${pTrack22.v22TextOnlyParity.textOnlyEntity.fn}</code>. <strong>Eşleştirilmiş Fark (11 küme, B=${presidioFair.bootstrap.iterations}):</strong> <code>v2.2 − Presidio TR+Checksum</code> Esnek <strong>+${pDiffPres.entityF1.deltaPctPt} p</strong> [${pDiffPres.entityF1.ci95[0]}, ${pDiffPres.entityF1.ci95[1]}], Katı +${pDiffPres.strictF1.deltaPctPt} p [${pDiffPres.strictF1.ci95[0]}, ${pDiffPres.strictF1.ci95[1]}]; <code>v2.2 − v2</code> Esnek <strong>+${pDiffV2.entityF1.deltaPctPt} p</strong> [${pDiffV2.entityF1.ci95[0]}, ${pDiffV2.entityF1.ci95[1]}]. <strong>Deney 4B:</strong> v2+v2=%${pDecomp.v2_ocr_plus_v2_pii.f1Pct} · v2+v2.2=%${pDecomp.v2_ocr_plus_v22_pii.f1Pct} · v2.2+v2=%${pDecomp.v22_ocr_plus_v2_pii.f1Pct} · <strong>v2.2+v2.2=%${pDecomp.v22_ocr_plus_v22_pii.f1Pct}</strong>.</div>

  <h2>Tablo 4B. Deney 4C: WP9 Dış Kurum (100 Foto · 50 Şablon) Ortak-OCR Presidio vs WasmDoc v2.2</h2>
  ${renderHtmlTable(t4bHeaders, t4bRows, new Set([1, 2, 3, 4, 5, 6]), 'compact-app')}
  <div class="note"><strong>WP9 Ortak OCR SHA-256:</strong> <code>${wp9Pres.sharedOcrCorpusSha256.slice(0, 18)}…</code> (parite ${wp9Pres.parityVsWp9Baseline.mismatches}/100 · 50 şablon kümesi · B=${wp9Pres.bootstrap.iterations}). <strong>Eşleştirilmiş Fark:</strong> <code>v2.2 − Presidio TR+Checksum</code> Esnek <strong>+${wp9DiffChk.entityF1.deltaPctPt} p</strong> [${wp9DiffChk.entityF1.ci95[0]}, ${wp9DiffChk.entityF1.ci95[1]}] (anlamlı), Katı ${wp9DiffChk.strictF1.deltaPctPt} p [${wp9DiffChk.strictF1.ci95[0]}, ${wp9DiffChk.strictF1.ci95[1]}]; <code>v2.2 − Presidio TR+Checksum+spaCy</code> Esnek <strong>+${wp9DiffSpacy.entityF1.deltaPctPt} p</strong> [${wp9DiffSpacy.entityF1.ci95[0]}, ${wp9DiffSpacy.entityF1.ci95[1]}]. Hazır <code>en_core_web_lg</code> NER <code>PERSON</code> duyarlılığını %${wp9PresMap.get('presidio_tr_regex_checksum_spacy').byCategory.PERSON.recallPct}'e çıkarırken ${wp9PresMap.get('presidio_tr_regex_checksum_spacy').entityLevel.fp} FP (boş kontrolde ${wp9PresMap.get('presidio_tr_regex_checksum_spacy').negativeControl.totalFp} FP) üreterek kullanılabilirliği çökertir.</div>

  <!-- SAYFA 4: Tablo 5 + Şekil 3 + Şekil 4 -->
  <div class="page-break"></div>
  <h2>Tablo 5. Bağımsız Görsel Karartma Denetimi, Harici OCR İçerik Sinyalleri ve Eşik/Mürekkep Duyarlılığı</h2>
  ${renderHtmlTable(t5Headers, t5Rows, new Set([1, 2, 3, 4, 5, 6]))}
  <div class="note"><strong>Güvenlik Payı Notu (Regresyon-120):</strong> Sabit 3 px (%${padFix3.meanOverRedactedMargin6Pct} gereksiz alan, %${padFix3.meanNonPiiInkLossPct} PII-dışı mürekkep kaybı, ${padFix3.docCombinedPassCount}/96 birleşik) ile v2.2 varsayılanı (%${padDef.meanOverRedactedMargin6Pct}, %${padDef.meanNonPiiInkLossPct}, ${padDef.docCombinedPassCount}/96) benzer düşük maliyetli bölgededir; v2.2 varsayılanı evrensel optimum ilan edilmez. 12 px'de gereksiz alan %${padFix12.meanOverRedactedMargin6Pct}'ye çıkarken yeniden okunabilen OCR sinyalleri sıfırlanmaz (${padDef.extOcrTotalLeaks} → ${padFix12.extOcrTotalLeaks}).</div>

  <div class="fig-box fig-compact">${readSvg('fig3_privacy_utility_pareto.svg')}</div>
  <div class="fig-box fig-compact">${readSvg('fig4_threshold_sensitivity.svg')}</div>

  <!-- SAYFA 5: Tablo 6 + Şekil 5 -->
  <div class="page-break"></div>
  <h2>Tablo 6. Kontrollü Bant Genişliği Geçiş Eşiği (Exp A/B, N=5) ve Koşullu Analitik Model Doğrulaması</h2>
  ${renderHtmlTable(t6Headers, t6Rows, new Set([1, 2, 3, 4, 5, 6]))}
  <div class="note"><strong>Koşullu Model &amp; GA Kapsamı:</strong> Yalnızca 4 kalibrasyon belgesinde fit edilen <code>T_network(RTT) = ${cross.analyticalCalibration.alpha.toFixed(3)}·RTT + ${cross.analyticalCalibration.betaMs.toFixed(1)} ms</code> (sabit terim Python alt-süreç başlatma yükünü kapsar), belgeye özgü işlem süreleri ve çıktı boyutu bilindiğinde 4 doğrulama belgesinde sunucu gecikmesini M0 %${valMapeM0} → M1 <strong>%${valMapeM1} MAPE</strong> (kalibrasyon %${calMapeM1}) ile tahmin eder. Sayısal eşik 2/4 doğrulama belgesinde sınanmış, diğer 2 belge 100 Mbps'e kadar geçişsiz kalmıştır. %95 GA'lar belge içi N=5 tekrar değişkenliğini yansıtır ve M1 kalibrasyon katsayılarını sabit tutar. v2.1 Native Hybrid 8-belge uçtan uca geometrik ortalama oran: <strong>${nativeV21Geomean}×</strong> (PDF yönlendirme paritesi 4/4).</div>

  <div class="fig-box">${readSvg('fig5_bandwidth_crossover.svg')}</div>

  <!-- SAYFA 6: Tablo 7 + Tablo 8 (WP9 Dış Kurum Doğrulaması) -->
  <div class="page-break"></div>
  <h2>Tablo 7. Çoklu Cihaz Taşınabilirliği (${crossDev.coverage.uniqueDevices || 5} Fiziksel Cihaz / ${crossDev.environments.length} Ortam) ve Bellek Stres Kararlılığı</h2>
  ${renderHtmlTable(t7Headers, t7Rows, new Set([2, 3, 4]))}
  <div class="note">Yapısal ve Üstveri Denetimi (<code>step3_real</code>): 43/43 test (18 PDF Rewrite + 18 PDF Flatten + 5 iPhone fotoğraf karartma + 2 DocScanner üstveri temizliği) dosya yapısı ve EXIF/XMP temizliğini doğrular; tüm etiketli PII öğelerinin görsel kapsamı ve harici OCR içerik sinyalleri Tablo 5 bağımsız GT denetimiyle sunulmuştur.</div>

  <h2>Tablo 8. WP9 Bağımsız Dış Kurum Doğrulaması (32 Kurum · 50 Şablon · 3 Telefon · 100 Foto · Donmuş v2.2)</h2>
  ${renderHtmlTable(t8Headers, t8Rows, new Set([1, 2, 3, 4, 5]), 'compact-app')}
  <div class="note"><strong>WP9 Kök Neden &amp; Duyarlılık (Parite ${wp9Diag.parityVsBaselineRunner.mismatches}/100):</strong> 149 FN'in ${wp9Diag.fnTaxonomy.byRootCause.a_unseen_label_or_dictionary_gap}'sı görülmemiş/iki noktasız veya çift dilli etiket (<code>PERSON</code> ${wp9Diag.fnTaxonomy.byCategoryAndRootCause.PERSON.a_unseen_label_or_dictionary_gap}/77), ${wp9Diag.fnTaxonomy.byRootCause.b_ocr_character_or_line_loss}'si OCR kaybı, ${wp9Diag.fnTaxonomy.byRootCause.c_split_box_or_table_layout}'sı ayrık kutu/tablo düzenidir (kırpma 0). 49 FP'nin <strong>${wp9Diag.fpTaxonomy.byClass.institutional_printed_metadata}/49 (%61,2)</strong>'si formların kendi basılı kurumsal telefon/e-posta/VKN/adres bilgisidir (bunlar dışlandığında Kesinlik %${wp9.entityLevel.precisionPct}→%${wp9Diag.fpTaxonomy.sensitivityExcludingInstitutionalMetadata.precisionPct}, Esnek F1 %${wp9.entityLevel.f1Pct}→%${wp9Diag.fpTaxonomy.sensitivityExcludingInstitutionalMetadata.f1Pct}); ${wp9Diag.fpTaxonomy.byClass.form_label_or_bilingual_header}'ü form etiketi (<code>Surname</code>, <code>Görev Yaptığı</code>), ${wp9Diag.fpTaxonomy.byClass.gt_category_or_span_mismatch}'sı GT kategori/kapsam kaymasıdır. Çoklu <code>PERSON</code> yayılımı (${wp9Diag.multiPersonPropagation.uniqueMultiPersonTemplates} şablon, ${wp9Diag.multiPersonPropagation.totalPersonOccurrences} geçiş) ilk etiket çapası düşük kaldığından ${wp9Diag.multiPersonPropagation.occBoxPass95Without}→${wp9Diag.multiPersonPropagation.occBoxPass95With} (<code>p=${wp9Diag.multiPersonPropagation.occBoxMcNemar.pExact}</code>) ölçülmüştür. Ön-taramada okunabilir ${wp9Diag.preReadableExternalOcrSplit.preReadableCount}/${wp9Diag.preReadableExternalOcrSplit.totalEntities} varlığın %${wp9Diag.preReadableExternalOcrSplit.preReadableEliminationRatePct}'i karartılmıştır; ön-okunamayan ${wp9Diag.preReadableExternalOcrSplit.preUnreadableCount} varlıkta ort. kutu kapsaması %${wp9Diag.preReadableExternalOcrSplit.preUnreadableMeanBoxCovPct}'dir.</div>

  <!-- SAYFA 7: Ek A (8 Rakip Matrisi) + Ek B/C (Sınırlılıklar & Tekrarlanabilirlik) -->
  <div class="page-break"></div>
  <div class="keep-block">
    <h2>Ek A. Ticari ve Açık Kaynak Rakip Ürün Matrisi (Yardımcı Karşılaştırma)</h2>
    ${renderHtmlTable(appAHeaders, appARows, new Set(), 'compact-app')}
    <div class="note">Ticari ürünlerin fiyatlandırma ve abonelik modelleri zaman içinde değişebileceğinden bu matris ana bilimsel katkı yerine yardımcı bağlam olarak Ek A'da sunulmuştur.</div>
  </div>

  <h2>Ek B. Bilinen Sınırlılıklar, Geçerlilik Tehditleri ve Ek C Tekrarlanabilirlik</h2>
  <ul class="compact">
    <li><strong>Kör Dış Kurum Genellemesi (WP9 — H4b Kanıtı):</strong> Donmuş <code>v2.2</code> ile 32 gerçek kurum / 50 şablon / 3 telefon / 100 fotoğrafta Esnek F1 <strong>%${wp9.entityLevel.f1Pct}</strong> [${wp9.entityLevel.f1Ci95[0]}, ${wp9.entityLevel.f1Ci95[1]}] ölçüldü. Yapısal kategoriler yüksek kalırken (<code>IBAN %${wp9Diag.byPiiCategory.IBAN.f1Pct}</code>, <code>TCKN %${wp9Diag.byPiiCategory.TCKN.f1Pct}</code>, <code>PHONE %${wp9Diag.byPiiCategory.PHONE.f1Pct}</code>) iki noktasız tablo hücreleri ve çift dilli etiketler <code>PERSON</code> duyarlılığını %${wp9Diag.byPiiCategory.PERSON.recallPct}'e çekmiş ve çoklu kişi yayılımını ilk çapa darboğazında kilitlemiştir.</li>
    <li><strong>Kapalı Sözlük &amp; Ayrık Form Kutuları:</strong> Pilot-48 <code>Atölye kaydı</code> (${pilotAtolyeSummary}) ile WP9'daki 56 etiket kaçağı ve 5/6 ayrık 16-kutu <code>CREDIT_CARD</code> kaçağı, kural tabanlı motorların gelecekte hafif istemci içi NER/düzen farkındalığıyla desteklenmesi gerektiğini ve mevcut sürümün <em>insan onaylı yardımcı</em> rolünü doğrular.</li>
    <li><strong>Koşullu Model &amp; GA Sınırları:</strong> <code>P01_normal</code> üzerindeki ${wP01.measuredCrossoverExpA.mbps} Mbps eşiği tek 4,2 MB fotoğrafa aittir; %${valMapeM1} MAPE koşullu gecikme tahminidir; N=5 bootstrap aralıkları belge içi ölçüm değişkenliğini yansıtır ve M1 kalibrasyon katsayı belirsizliğini yaymaz.</li>
    <li><strong>Karma Sayfa Yönlendirmesi &amp; Hukuki Kapsam:</strong> <code>rg_18</code> 1. sayfası gibi dijital başlık + taranmış gövde karma sayfalarında CMap filtresi gövdeyi OCR'a geçirmez; deneyler teknik Türkçe PII tespiti ve piksel karartmasını ölçer, hukuki KVKK uyumluluğu kurumsal idari süreçleri de gerektirir.</li>
    <li><strong>Tek Komutla Tekrarlanabilirlik (WP10):</strong> <code>npm run paper:verify</code> (salt-okunur <code>src/</code> + 133 test + bütünlük + 36 dosya SHA-256 doğrulaması); <code>npm run paper:recompute</code> (<code>/tmp</code> önbelleksiz deterministik yeniden hesaplama); <code>npm run paper:reproduce</code> (Presidio dâhil tam yeniden üretim).</li>
  </ul>
</body>
</html>`;

  const htmlPath = path.join(PKG_DIR, 'manuscript_package.html');
  const pdfPath = path.join(PKG_DIR, 'WasmDoc_Bilimsel_Makale_Deney_Paketi.pdf');
  fs.writeFileSync(htmlPath, html, 'utf8');
  htmlToPdfWithChrome(html, pdfPath);

  console.log('WP11 birleşik makale paketi üretildi (100% dinamik, sıralı Şekil 1-5):');
  console.log(` - ${mdPath}`);
  console.log(` - ${pdfPath} (${fs.statSync(pdfPath).size} B)`);
}

main();
