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

function renderHtmlTable(headers, rows, numericCols = new Set()) {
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
  return `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
}

function renderMdTable(headers, rows) {
  const stripHtml = (s) =>
    String(s ?? '')
      .replace(/<strong>(.*?)<\/strong>/g, '**$1**')
      .replace(/<code>(.*?)<\/code>/g, '`$1`')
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
  const wp5 = readJson(path.join(RESULTS_ROOT, 'privacy_utility_sensitivity/privacy_utility_sensitivity_results.json'));
  const cross = readJson(path.join(RESULTS_ROOT, 'network_crossover/crossover_results.json'));
  const presidio = readJson(path.join(RESULTS_ROOT, 'presidio_error/presidio_tr_comparison.json'));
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

  const readSvg = (fname) => fs.readFileSync(path.join(FIG_DIR, fname), 'utf8').replace(/^<\?xml[^>]*\?>\s*/i, '');

  // =========================================================================
  // TABLO 1: Veri Setleri, Roller ve Dondurulmuş Sürüm Protokolü
  // =========================================================================
  const t1Headers = ['Veri Kümesi / Sürüm', 'Örneklem & Küme Birimi', 'Etiketli PII / İçerik', 'Bilimsel Rol ve Kapsam'];
  const t1Rows = [
    ['<strong>WasmDoc v1</strong> (<code>1905266</code>)', '<code>src</code> ağaç: <code>9b1adaf478</code>', '—', 'Eski taban referans (geometri/OCR v1→v2 ablasyonu)'],
    ['<strong>WasmDoc v2</strong> (<code>56dfac3</code>)', '<code>src</code> ağaç: <code>82ae00ed1b</code>', '—', 'Başlangıç referansı (<code>5c056c4</code> ile özdeş)'],
    ['<strong>WasmDoc v2.1</strong> (<code>9d7e2bd</code>)', '<code>src</code> ağaç: <code>2f7b94b5b1</code>', '—', 'Görülmemiş Holdout-120 doğrulaması + Native Hybrid CMap eşitliği'],
    ['<strong>WasmDoc v2.2</strong> (<code>c203c24</code>)', '<code>src</code> ağaç: <code>21236d2c45</code>', '—', '<strong>Nihai dondurulmuş motor</strong> (WP3–WP11 tüm yeni deneyler)'],
    ['iPhone 13 Kamera (22 Foto)', '22 çekim = 11 temel belge × 2 (9 poz + 2 neg)', '122 sentetik PII (9 kat.)', 'Sentetik içerikli gerçek fiziksel kamera fotoğrafları; temel belge kümeli'],
    ['Türkçe PDF Korpusu (16 PDF)', '8 dijital + 4 taranmış + 4 negatif kontrol', '112 sentetik PII', 'Dijital/taranmış PDF karartma ve qpdf yapısal temizlik denetimi'],
    ['WasmDoc-Synth-KVKK-160', '160 belge (4 tür × 4 katman S1–S4)', '1.040 PII + 1.000 tuzak', 'Sentetik geliştirme/eski doğrulama kümesi (piksel-kesin GT kutuları)'],
    ['WasmDoc-Synth-KVKK-Holdout/Reg.', '120 belge (96 poz + 24 neg; 6 yeni şablon)', '624 PII (9 kat.)', 'v2.1 için görülmemiş Holdout; v2.2 için Regresyon kümesi'],
    ['WasmDoc-Pilot-48', '48 belge (40 poz + 8 neg; 4 yeni şablon)', '80 PII (PERSON/EMAIL)', 'Kontrollü pilot doğrulaması (görülmemiş etiket sınırı testi)'],
    ['DocScanner / MIDV-500 / FUNSD / SROIE', '48 / 60 (K=11 video) / 50 / 30 gerçek görsel', 'Maske/Köşe & OCR GT', 'Kamuya açık dış benchmarklarda geometri ve OCR ablasyonu'],
    ['Bant Genişliği İş Yükleri (8 Belge)', '4 kalibrasyon + 4 ayrı doğrulama (66 KB–4,2 MB)', '11 ağ profili × N=5 (480 koşu)', 'Kontrollü tek etkenli geçiş eşiği ve analitik M1 model doğrulaması'],
  ];

  // =========================================================================
  // TABLO 2: Geometri ve OCR Ablasyonu (Bootstrap + McNemar + Holm)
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
  const ocrSroieWer = findBoot(boot.ocrNoiseFilter.sroie30.wer_pct, 'no_filter', 'full_v2_2');
  const ocrSroieCerReg = findBoot(boot.ocrNoiseFilter.sroie30.cer_pct, 'full_v2', 'full_v2_2');
  const ocrFunsdCerReg = findBoot(boot.ocrNoiseFilter.funsd50.cer_pct, 'full_v2', 'full_v2_2');
  const ocrIphoneWer = findBoot(boot.ocrNoiseFilter.iphone13_22.wer_pct, 'no_filter', 'full_v2_2');

  const t2Headers = ['Veri Kümesi & Metrik', 'Karşılaştırma (A → B)', 'A → B', 'Δ (%95 Bootstrap GA)', 'İkili / Ek Kanıt', 'p_Holm'];
  const t2Rows = [
    ['DocScanner-48 (IoU)', 'Vanilla OpenCV → Tam v2', `${dsVan.meanA} → ${dsVan.meanB}`, `<strong>+${dsVan.deltaMean}</strong> [${dsVan.deltaMeanCi95[0]}, ${dsVan.deltaMeanCi95[1]}]`, `Pass@80: +${dsPass80Mcn.deltaPctPt} p (${dsPass80Mcn.improvedAtoB}/${dsPass80Mcn.worsenedAtoB})`, `${dsVan.pHolm} (McN: ${dsPass80Mcn.pHolm})`],
    ['DocScanner-48 (IoU)', 'WasmDoc v1 → Tam v2', `${dsV1.meanA} → ${dsV1.meanB}`, `${dsV1.deltaMean} [${dsV1.deltaMeanCi95[0]}, ${dsV1.deltaMeanCi95[1]}]`, 'Pratik/istatistiksel fark yok', `${dsV1.pHolm}`],
    ['MIDV-500-60 (IoU, N=60)', 'Vanilla OpenCV → Tam v2', `${midvVanFrame.meanA} → ${midvVanFrame.meanB}`, `<strong>+${midvVanFrame.deltaMean}</strong> [${midvVanFrame.deltaMeanCi95[0]}, ${midvVanFrame.deltaMeanCi95[1]}]`, `Pass@80: +${midvPass80Mcn.deltaPctPt} p (${midvPass80Mcn.improvedAtoB}/${midvPass80Mcn.worsenedAtoB})`, `${midvVanFrame.pHolm} (McN: ${midvPass80Mcn.pHolm})`],
    ['MIDV-500-60 (IoU, N=60)', 'v2 − Kromatiklik → Tam v2', `${midvChromaFrame.meanA} → ${midvChromaFrame.meanB}`, `<strong>+${midvChromaFrame.deltaMean}</strong> [${midvChromaFrame.deltaMeanCi95[0]}, ${midvChromaFrame.deltaMeanCi95[1]}]`, 'Kare düzeyi anlamlı', `${midvChromaFrame.pHolm}`],
    ['MIDV-500-60 (IoU, K=11)', 'v2 − Kromatiklik → Tam v2', `${midvChromaCl.meanA} → ${midvChromaCl.meanB}`, `+${midvChromaCl.deltaMean} [${midvChromaCl.deltaMeanCi95[0]}, ${midvChromaCl.deltaMeanCi95[1]}]`, `Video küme (p_boot=${midvChromaCl.pRaw})`, `${midvChromaCl.pHolm}`],
    ['MIDV-500-60 (IoU, K=11)', 'v2 − ConvexHull → Tam v2', `${midvHullCl.meanA} → ${midvHullCl.meanB}`, `${midvHullCl.deltaMean} [${midvHullCl.deltaMeanCi95[0]}, ${midvHullCl.deltaMeanCi95[1]}]`, 'Gürültü içinde (anlamsız)', `${midvHullCl.pHolm}`],
    ['FUNSD-50 (Düz Tarama)', 'v2 − Düz Tarama Kor. → Tam v2', `${funsdFlat.meanA} → ${funsdFlat.meanB}`, `<strong>+${funsdFlat.deltaMean}</strong> [${funsdFlat.deltaMeanCi95[0]}, ${funsdFlat.deltaMeanCi95[1]}]`, `Hatalı kırpma %98→%4 (0/47)`, `${funsdFlat.pHolm} (McN: ${funsdFlatMcn.pHolm})`],
    ['FUNSD-50 (OCR WER)', 'Ham OCR → Tam v2.2 (+Token)', `%${ocrFunsdWer.meanA} → %${ocrFunsdWer.meanB}`, `<strong>${ocrFunsdWer.deltaMean} p</strong> [${ocrFunsdWer.deltaMeanCi95[0]}, ${ocrFunsdWer.deltaMeanCi95[1]}]`, 'BoW-F1 +4,21 p', `${ocrFunsdWer.pHolm}`],
    ['SROIE-30 (OCR WER)', 'Ham OCR → Tam v2.2 (+Token)', `%${ocrSroieWer.meanA} → %${ocrSroieWer.meanB}`, `<strong>${ocrSroieWer.deltaMean} p</strong> [${ocrSroieWer.deltaMeanCi95[0]}, ${ocrSroieWer.deltaMeanCi95[1]}]`, 'BoW-F1 +1,99 p · Alan −2,5 p (NS)', `${ocrSroieWer.pHolm}`],
    ['iPhone-22 (OCR WER, K=11)', 'Ham OCR → Tam v2.2 (+Token)', `%${ocrIphoneWer.meanA} → %${ocrIphoneWer.meanB}`, `<strong>${ocrIphoneWer.deltaMean} p</strong> [${ocrIphoneWer.deltaMeanCi95[0]}, ${ocrIphoneWer.deltaMeanCi95[1]}]`, 'BoW-F1 +4,08 p', `${ocrIphoneWer.pHolm}`],
    ['SROIE / FUNSD (Regresyon)', 'Tam v2 → Tam v2.2 (CER)', `S: %${ocrSroieCerReg.meanA}→%${ocrSroieCerReg.meanB} · F: %${ocrFunsdCerReg.meanA}→%${ocrFunsdCerReg.meanB}`, `S: <strong>${ocrSroieCerReg.deltaMean} p</strong> · F: +${ocrFunsdCerReg.deltaMean} p`, 'Token koruması regresyonsuz', `S:${ocrSroieCerReg.pHolm} / F:${ocrFunsdCerReg.pHolm}`],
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
    const lbl = vid === 'A5_full_v2_2' ? `<strong>${rg.label}</strong>` : rg.label;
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
  // TABLO 4: Presidio vs WasmDoc (Aynı OCR Girdisi, Sürümler Ayrı Etiketli)
  // =========================================================================
  const t4Headers = ['Sistem ve Yapılandırma', 'Çalışma Ortamı & Egress', 'TP / FP / FN', 'Prec (%)', 'Rec (%)', 'Esnek F1 (%)', 'Neg. Kontrol FP'];
  const ipV22 = piiAbl.datasets.iphone22.variants.A5_full_v2_2;
  const t4Rows = [
    ...presidio.comparisonTable.map((r) => [
      r.system.replace('WasmDoc v2 (Browser Wasm, Full Checksum + OCR Tolerance)', '<strong>WasmDoc v2</strong> (56dfac3 · Tam Kurallar)'),
      r.zeroUpload ? 'Tarayıcı Wasm/JS · <strong>0 B</strong>' : 'Python Sunucu + spaCy (~401 MB)',
      `${r.tp} / ${r.fp} / ${r.fn}`,
      `${r.precisionPct}`,
      `${r.recallPct}`,
      r.zeroUpload ? `<strong>${r.f1Pct}</strong>` : `${r.f1Pct}`,
      `${r.negCtrlFp}`,
    ]),
    [
      '<strong>WasmDoc v2.2</strong> (c203c24 · Dondurulmuş Motor)',
      'Tarayıcı Wasm/JS · <strong>0 B</strong>',
      `${ipV22.entityLevel.tp} / ${ipV22.entityLevel.fp} / ${ipV22.entityLevel.fn}`,
      `${ipV22.entityLevel.precisionPct}`,
      `${ipV22.entityLevel.recallPct}`,
      `<strong>${ipV22.entityLevel.f1Pct}</strong> (Katı: ${ipV22.strictLevel.f1Pct})`,
      `${ipV22.negativeControl.totalFp} (0/4)`,
    ],
  ];

  // =========================================================================
  // TABLO 5: Bağımsız Görsel Karartma Denetimi + Eşik/Mürekkep Duyarlılığı
  // =========================================================================
  const t5Headers = ['Veri Kümesi & Motor Sürümü', 'Katı / Esnek F1 (%)', 'Ort. Kutu / Adaptif Mür. (%)', 'Belge ≥%95 (Kutu / Mür.)', 'Belge =%100 (Kutu / Mür.)', 'Harici OCR Sızıntı (T+K)', 'Neg. FP / Gereksiz Alan'];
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
      `%${wp5.thresholdSensitivity.synth160.versions.v2_2.byThreshold[100].docBoxPassRatePct} / <strong>%${wp5.thresholdSensitivity.synth160.versions.v2_2.byThreshold[100].docInkAdaptPassRatePct}</strong>`,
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
      `<strong>%${wp5.thresholdSensitivity.regression120.versions.v2_2.byThreshold[95].docBoxPassRatePct}</strong> (66/96)`,
      `%${wp5.thresholdSensitivity.regression120.versions.v2_2.byThreshold[100].docBoxPassRatePct} / <strong>%${wp5.thresholdSensitivity.regression120.versions.v2_2.byThreshold[100].docInkAdaptPassRatePct}</strong>`,
      `<strong>${raRegV22.suites.synth.overall.externalOcrAudit.gtAnyLeaks}</strong> (${raRegV22.suites.synth.overall.externalOcrAudit.gtFullLeaks}+${raRegV22.suites.synth.overall.externalOcrAudit.gtPartialLeaks})`,
      `0/24 / %${wp5.thresholdSensitivity.regression120.versions.v2_2.meanOverRedactedMargin6Pct}`,
    ],
    [
      'Pilot-48 · <strong><code>v2.2</code></strong> (Yeni Pilot)',
      `${raPilotV22.suites.synth.overall.strictLevel.f1Pct} / ${raPilotV22.suites.synth.overall.entityLevel.f1Pct}`,
      `${wp5.thresholdSensitivity.pilot48.versions.v2_2.meanEntityBoxCovPct} / ${wp5.thresholdSensitivity.pilot48.versions.v2_2.meanEntityInkAdaptCovPct}`,
      `<strong>%${wp5.thresholdSensitivity.pilot48.versions.v2_2.byThreshold[95].docBoxPassRatePct}</strong> (28/40)`,
      `%${wp5.thresholdSensitivity.pilot48.versions.v2_2.byThreshold[100].docBoxPassRatePct} / <strong>%${wp5.thresholdSensitivity.pilot48.versions.v2_2.byThreshold[100].docInkAdaptPassRatePct}</strong>`,
      `${raPilotV22.suites.synth.overall.externalOcrAudit.gtAnyLeaks} (${raPilotV22.suites.synth.overall.externalOcrAudit.gtFullLeaks}+${raPilotV22.suites.synth.overall.externalOcrAudit.gtPartialLeaks})`,
      `0/8 / %${wp5.thresholdSensitivity.pilot48.versions.v2_2.meanOverRedactedMargin6Pct}`,
    ],
    [
      'iPhone-22 (Gerçek Kamera) · <strong><code>v2.2</code></strong>',
      `${raCamPdfV22.suites.iphone.strictLevel.f1Pct} / <strong>${raCamPdfV22.suites.iphone.entityLevel.f1Pct}</strong>`,
      'Piksel #000000: 22/22',
      'EXIF Temiz: 22/22',
      'Tam Tespit: 15/18 (7/9 baz)',
      `${raCamPdfV22.suites.iphone.externalOcrAudit.postRedactionGtAnyLeaks} (${raCamPdfV22.suites.iphone.externalOcrAudit.postRedactionGtFullLeaks}+${raCamPdfV22.suites.iphone.externalOcrAudit.postRedactionGtPartialLeaks})`,
      '0/4 / —',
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
  ];

  // =========================================================================
  // TABLO 6: Kontrollü Bant Genişliği Geçiş Eşiği & Analitik Model (WP7-WP8)
  // =========================================================================
  const t6Headers = ['Belge (Rol)', 'Girdi / Çıktı (KB)', 'WasmDoc Med. [IQR]', 'Native Med.', 'Ölçülen Eşik', 'Teorik M1 (Hata)', 'Fiber / Fast 4G / Slow 4G'];
  const t6Rows = cross.workloads.map((w) => {
    const m1 = w.analyticalModel.m1_calibrated;
    const errStr = m1.crossoverRelErrorPct !== null ? ` (${m1.crossoverRelErrorPct > 0 ? '+' : ''}${m1.crossoverRelErrorPct}%)` : '';
    const f = w.profiles.fiber;
    const f4 = w.profiles.fast_4g;
    const s4 = w.profiles.slow_4g;
    const tag = (p) => `${p.speedupVsServer}×${p.winner === 'wasmdoc' ? 'W' : p.winner === 'tie' ? '≈' : 'S'}`;
    return [
      `${w.category}<br/><code>${w.id}</code> (${w.role === 'calibration' ? 'Kal.' : '<strong>Doğr.</strong>'})`,
      `${(w.inputBytes / 1024).toFixed(1)} / ${(w.serverOutputBytes / 1024).toFixed(1)}`,
      `<strong>${w.clientStats.median} ms</strong> [${w.clientStats.iqr}]`,
      `${w.nativeComputeStats.median} ms`,
      `<strong>${w.measuredCrossoverExpA.mbps ? `${w.measuredCrossoverExpA.mbps} Mbps` : '>100 Mbps'}</strong>`,
      `${m1.bCritical.mbps ? `${m1.bCritical.mbps} Mbps` : '∞'}${errStr}`,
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
      `JSHeap ${ram.pdfStressTests[0].peak.jsHeapUsedMb} MB · Tab RSS ${ram.pdfStressTests[0].peak.tabRendererRssMb} MB (0 OOM)`,
    ],
    [
      '<strong>Stres 2:</strong> 50 Sayfa Hibrit PDF (5,94 MB)',
      'MacBook Air M2 · Chrome CDP',
      '—',
      '—',
      `${ram.pdfStressTests[1].totalMs}`,
      `JSHeap ${ram.pdfStressTests[1].peak.jsHeapUsedMb} MB · Tab RSS ${ram.pdfStressTests[1].peak.tabRendererRssMb} MB (0 OOM)`,
    ],
    [
      '<strong>Stres 3:</strong> 10 Ardışık 12 MP Fotoğraf',
      'MacBook Air M2 · Chrome CDP',
      `Kararlı eğim: JS ${ram.photoStressTest.leakAnalysis.steadyState2to10.postResetJsHeap.slope} MB/f`,
      'RSS eğimi: −6,29 MB/f',
      'Sızıntı yok',
      `Worker temizliği: −${ram.photoStressTest.workerReleaseDropMb} MB RSS · 0 B dış yükleme`,
    ],
  ];

  // =========================================================================
  // EK A: 8 Rakip Ürün Matrisi (Ana metinden Ek bölümüne taşınmış)
  // =========================================================================
  const trimCell = (s, max = 92) => {
    const str = String(s || '—').trim();
    return str.length > max ? `${str.slice(0, max - 1)}…` : str;
  };
  const appAHeaders = ['Araç / Platform', 'Çalışma Modeli', 'Sıfır Yükleme (0 B)', 'Çevrimdışı PWA', 'Tarayıcı OCR (TR)', 'Türkçe PII & Karartma', 'Lisans / Model'];
  const appARows = (competitors.competitors || []).map((c) => {
    const isWasmDoc = c.id === 'wasmdoc_v2';
    return [
      `<strong>${isWasmDoc ? 'WasmDoc (v2.2 — Bu Çalışma)' : c.name}</strong>`,
      trimCell(c.executionModel, 64),
      trimCell(c.zeroUploadZeroEgress, 58),
      trimCell(c.offlinePwa, 58),
      trimCell(c.localBrowserOcrTr, 64),
      isWasmDoc
        ? 'Evet — 9 kategori TR PII + Checksum + OCR toleransı + piksel karartma (Reg-120 %96,45; iPhone-22 %98,76)'
        : trimCell(c.turkishKvkkPiiAndIrreversibleRedaction, 76),
      trimCell(c.licensePricing, 52),
    ];
  });
  const nativeV21Geomean = nativeV21.summary.groups.all8Workloads.pureWasmOverheadGeomeanX;

  // =========================================================================
  // MARKDOWN ÇIKTISI
  // =========================================================================
  const md = [];
  md.push('# WasmDoc: İstemci Taraflı Belge İşleme ve Türkçe Kişisel Veri Karartma İçin Gizlilik Odaklı, Çevrimdışı Öncelikli Bir WebAssembly Mimarisi — Birleşik Bilimsel Deney Paketi');
  md.push('');
  md.push('> **İngilizce Önerilen Başlık:** *WasmDoc: A Privacy-Preserving, Offline-First WebAssembly Architecture for Client-Side Document Processing and Turkish PII Redaction*');
  md.push('');
  md.push(`- **Dondurulmuş Nihai Motor:** WasmDoc \`v2.2\` (\`c203c24\`, \`src\` ağaç özeti \`${freeze.engines['v2.2'].srcTreeSha}\`) · **Rapor Derleme Commit:** \`${getGitCommitHash()}\``);
  md.push(`- **Çalışma Soruları:** **RQ1** (Ağ geçiş eşiği ve analitik model) · **RQ2** (Geometri, OCR ve PII bileşen ablasyonu) · **RQ3** (Metinsel PII F1 vs gerçek görsel karartma ve gizlilik–kullanılabilirlik ödünleşimi) · **RQ4** (Çoklu cihaz, bellek kararlılığı, çevrimdışı gizlilik ve dış doğrulama).`);
  md.push(`- **Ana Yapı:** 7 Ana Tablo + 5 Yayın Kalitesinde Vektörel Şekil ([figures/](figures/)) + 3 Ek Bölüm (Rakip Matrisi, İddia Disiplini/Sınırlılıklar, Tekrarlanabilirlik).`);
  md.push('');

  md.push('## Araştırma Soruları ve Temel Bilimsel Bulgular');
  md.push('');
  md.push("1. **RQ1 — Performans ve Mimari Sınır:** Yalnızca 4 kalibrasyon belgesinde fit edilen analitik model ($T_{\\text{server}} = T_{\\text{native}} + 8 S_{\\text{in}}/B_{\\text{up}} + 8 S_{\\text{out}}/B_{\\text{down}} + T_{\\text{network}}$), **4 ayrı örneklem-dışı doğrulama belgesinde** `T_server` için **`%1,41` MAPE** ve geçiş eşiği ($B_{\\text{critical}}$) için **`%0,00`–`%-1,79`** bağıl hata elde etti. WasmDoc, 12 MP mobil fotoğraflarda (`4,2 MB`) **`55,15 Mbps`** yükleme hızına kadar (Fiber'de `1,88×`, Fast 4G'de `6,39×`, Slow 4G'de `39,65×`), dijital PDF'lerde ise **`>100 Mbps`** hızlarında bile sunucudan hızlıdır; buna karşılık küçük boyutlu, çok sayfalı OCR ağırlıklı PDF'lerde (`rg_14`: `1,17 Mbps`, `rg_18`: `2,37 Mbps`) sunucu paralelliği öne geçer.");
  md.push("2. **RQ2 — Bileşen Katkıları ve İstatistiksel Güvenilirlik:** 12 varyantlı PII ablasyonunda (`0/350` parite farkı) `Regresyon-120` üzerinde Esnek F1 `A0 %49,63 → A5 %96,45`, Görsel Kapsam `%44,53 → %93,44` yükselmiştir. Checksum çıkarıldığında negatif kontrol yanlış pozitifleri `0/24 → 24/24` sıçramaktadır. Geometri ablasyonunda düz tarama koruması FUNSD hatalı kırpmasını `%98 → %4` düşürür (`p_Holm = 9,95e-14`); `v2.2` PII token koruması SROIE CER'i `-0,52` puan iyileştirip (`p_Holm = 0,0042`) genel OCR'da regresyon oluşturmamıştır.");
  md.push("3. **RQ3 — Metinsel F1 vs Gerçek Görsel Karartma:** `Tam v2.2 − Kişi Yayılımı` çıkarıldığında metin Esnek F1 hiç değişmezken (`%96,45`), Belge Görsel ≥%95 başarısı **`-17,71` puan** (`%68,75 → %51,04`) düşmektedir. Güvenlik payı taramasında `v2.2` varsayılanı Pareto dizindedir (`8–12 px`'de gereksiz alan `4,3×–40×` büyürken harici OCR sızıntısı kaçırılan varlıklar nedeniyle azalmamaktadır). `=%100` eşiğindeki kutu-alanı düşüşü (`-14,58` ila `-18,75` puan), adaptif mürekkep ağırlıklı kapsamda büyük ölçüde kaybolmaktadır (`%65,63` / `%69,38` / `%70,00`).");
  md.push("4. **RQ4 — Taşınabilirlik, Bellek ve Sınır Koşulları:** 5 fiziksel cihaz ve 8 tarayıcı ortamında 12 MP belge `1,38–3,59 sn` aralığında, 30 ve 50 sayfalık hibrit PDF'ler `0 OOM` ile (`JSHeap 19,1–23,0 MB`) işlenmiştir. Harici belge yüklemesi `0 B`, mekanizma piksel bütünlüğü `%100 #000000` olmakla birlikte belge-düzeyi eksiksiz otomatik karartma `%66,7–%70` aralığında kaldığından sistem **insan onaylı çevrimdışı karartma yardımcısı** olarak konumlandırılmıştır.");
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
  md.push('*Not: MIDV-500 alt kümesi (`N = 60`, `44` tam kadraj) ham `video_id` etiketi içermediğinden ardışık RGB histogram benzerliği ≥ 0,90 (medyan `0,992`) ile `K = 11` video sekans kümesi oluşturulmuştur. MIDV-500 literatür çalışmaları (OctHU-PageScan, CS-NUST-2, Tropin vd.) farklı kare sayısı (15.000 kareye kadar) ve protokol kullandığından doğrudan üstünlük iddiası kurulmaz.*');
  md.push('');

  md.push('## Tablo 3 — 12 Varyantlı PII Bileşen Ablasyonu (`v2.2 c203c24`, 4 Veri Kümesi Ayrı)');
  md.push(renderMdTable(t3Headers, t3Rows));
  md.push('');

  md.push('## Şekil 5 — PII Bileşen Ablasyonu ve Kategori Bazlı Görsel Kapsam İlerlemesi');
  md.push('![Şekil 5](figures/fig5_pii_ablation_and_categories.svg)');
  md.push('');

  md.push('## Tablo 4 — Microsoft Presidio ve WasmDoc Karşılaştırması (iPhone 13, 22 Foto, Aynı OCR Girdisi)');
  md.push(renderMdTable(t4Headers, t4Rows));
  md.push('');

  md.push('## Tablo 5 — Bağımsız Görsel Karartma Denetimi, Harici OCR Sızıntıları ve Eşik/Mürekkep Duyarlılığı');
  md.push(renderMdTable(t5Headers, t5Rows));
  md.push('');

  md.push('## Şekil 3 ve Şekil 4 — Gizlilik–Kullanılabilirlik Pareto Dizi ve Eşik Duyarlılığı');
  md.push('![Şekil 3](figures/fig3_privacy_utility_pareto.svg)');
  md.push('');
  md.push('![Şekil 4](figures/fig4_threshold_sensitivity.svg)');
  md.push('');

  md.push('## Tablo 6 — Kontrollü Bant Genişliği Geçiş Eşiği (Exp A/B, N = 5) ve Analitik Model Doğrulaması');
  md.push(renderMdTable(t6Headers, t6Rows));
  md.push('');
  md.push(`*Not: Analitik kalibrasyon (yalnızca 4 kalibrasyon belgesi): \`T_network(RTT) = ${cross.analyticalCalibration.alpha.toFixed(3)}·RTT + ${cross.analyticalCalibration.betaMs.toFixed(1)} ms\` (sabit terim yerel HTTP sunucusunun Python alt-süreç başlatma yükünü kapsar). Örneklem-dışı 4 doğrulama belgesinde \`T_server\` MAPE: M0 \`%${cross.analyticalCalibration.validationOutOfSampleMeanMapePct.m0_zeroParam}\`, M1 **\`%${cross.analyticalCalibration.validationOutOfSampleMeanMapePct.m1_calibrated}\`**. Eşdeğer \`v2.1\` CMap yönlendirmeli 8-belgelik Native Hybrid karşılaştırmasında uçtan uca geometrik ortalama süre oranı: \`${nativeV21Geomean}×\` (PDF yönlendirme uyumu \`4/4\`, \`rg_05\` \`1,04×\`).*`);
  md.push('');

  md.push('## Şekil 2 — Kontrollü Bant Genişliği Geçiş Eğrileri ve Analitik Model (M1)');
  md.push('![Şekil 2](figures/fig2_bandwidth_crossover.svg)');
  md.push('');

  md.push('## Tablo 7 — Çoklu Cihaz Taşınabilirliği (5 Cihaz / 8 Ortam) ve Bellek Stres Kararlılığı');
  md.push(renderMdTable(t7Headers, t7Rows));
  md.push('');
  md.push('*Yapısal ve Üstveri Denetimi (`step3_real`): 43/43 test (18 PDF Rewrite + 18 PDF Flatten + 5 iPhone fotoğraf karartma + 2 DocScanner üstveri temizliği) dosya yapısı, gömülü metin katmanı ve EXIF/XMP temizliğini doğrular; tüm etiketli PII öğelerinin eksiksiz yakalandığına dair kanıt ise yukarıdaki Tablo 5 bağımsız GT denetimiyle sunulmuştur.*');
  md.push('');

  md.push('## Ek A — Ticari ve Açık Kaynak Rakip Ürün Matrisi');
  md.push(renderMdTable(appAHeaders, appARows));
  md.push('');

  md.push('## Ek B — Bilinen Sınırlılıklar ve Geçerlilik Tehditleri (Threats to Validity)');
  md.push("1. **Kapalı Sözlüklü Etiket Sınırı:** `Pilot-48` içindeki `Atölye kaydı` şablonunda (`0/10`) görülmemiş `\"Katılımcı Adı:\"` etiketi, kural tabanlı Türkçe bağlam katmanının açık sözlük sınırını gösterir; `v2.2` dondurulduğu için kural eklenmeden sınırlılık olarak raporlanmıştır.");
  md.push("2. **Gerçek Kurumsal Çeşitlilik ve WP9:** Mevcut kamera verileri sentetik içerikli 11 temel belgenin 22 fiziksel çekimidir. Dış genelleme için 30–50 kamuya açık boş kurum şablonunu kapsayan [WP9 Dış Doğrulama Protokolü](../EXTERNAL_VALIDATION_PROTOCOL.md) ve dondurulmuş koşucu ([run_external_validation.mjs](../../../paper_upgrades/external_validation/run_external_validation.mjs)) hazırlanmıştır.");
  md.push("3. **Karma Dijital-Başlık / Taranmış-Gövde PDF Sayfaları:** `rg_18` 1. sayfası gibi az sayıda dijital başlık kelimesinin yanında taranmış gövde içeren sayfalarda CMap koruması tek başına karma gövdeyi OCR'a yönlendirmez.");
  md.push('4. **Cihazlar Arası Güç/Tarayıcı Etkenleri:** Dizüstü Windows (Ryzen 9 9955HX3D, `2,45 sn`) ile masaüstü (Ryzen 5 7500F, `1,41 sn`) arasındaki fark; güç profili, termal kısıtlama, tarayıcı sürümü ve tek çekirdek zamanlayıcısından etkilenebilir.');
  md.push('5. **Hukuki Kapsam:** Deneyler teknik olarak Türkçe kişisel verilerin tespiti ve piksel-düzeyi karartmasını kanıtlar; hukuki KVKK uyumluluğu kurumsal süreç ve idari tedbirleri de gerektirir.');
  md.push('');

  md.push('## Ek C — Tek Komutla Tekrarlanabilirlik');
  md.push('- Hızlı doğrulama ve yeniden derleme: `npm run paper:verify` (`node benchmarks/paper_upgrades/run_paper_package.mjs --mode verify`)');
  md.push('- Önbellekten deterministik yeniden hesaplama: `node benchmarks/paper_upgrades/run_paper_package.mjs --mode fast-recompute`');
  md.push('- Sıfırdan tam deney paketi: `node benchmarks/paper_upgrades/run_paper_package.mjs --mode full`');
  md.push('- WP9 kurumsal dış doğrulama koşusu: `node --import ./benchmarks/step1/esm_loader.mjs benchmarks/paper_upgrades/external_validation/run_external_validation.mjs --data-dir <KLASOR>`');

  const mdPath = path.join(PKG_DIR, 'MANUSCRIPT_EVIDENCE_PACKAGE.md');
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`, 'utf8');

  // =========================================================================
  // YAYIN KALİTESİNDE HTML -> PDF (Chrome Headless)
  // =========================================================================
  const html = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8"/>
<title>WasmDoc — Birleşik Bilimsel Makale Deney Paketi</title>
  <style>
  @page { size: A4; margin: 11mm 11mm 12mm 11mm; }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    color: #0f172a;
    font-size: 8.6pt;
    line-height: 1.36;
    margin: 0;
  }
  .header-banner {
    background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
    color: #ffffff;
    padding: 11px 14px;
    border-radius: 7px;
    margin-bottom: 9px;
  }
  .header-banner h1 { font-size: 12.6pt; margin: 0 0 3px 0; line-height: 1.22; }
  .header-banner .en { font-size: 8.6pt; color: #bfdbfe; font-style: italic; margin-bottom: 5px; }
  .header-banner .meta { font-size: 7.8pt; color: #e2e8f0; }
  h2 {
    font-size: 10.3pt;
    color: #1e3a8a;
    border-bottom: 1.4px solid #cbd5e1;
    padding-bottom: 2px;
    margin: 10px 0 5px 0;
    page-break-after: avoid;
  }
  .rq-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    margin-bottom: 8px;
  }
  .rq-card {
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-left: 3.5px solid #1d4ed8;
    border-radius: 5px;
    padding: 5.5px 8px;
    font-size: 7.9pt;
  }
  .rq-card strong { color: #0f172a; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 4px 0 7px 0;
    font-size: 7.1pt;
    page-break-inside: auto;
  }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th {
    background: #f1f5f9;
    color: #0f172a;
    font-weight: 700;
    text-align: left;
    padding: 3.5px 4.5px;
    border: 1px solid #cbd5e1;
  }
  td {
    padding: 3px 4.5px;
    border: 1px solid #e2e8f0;
    vertical-align: top;
  }
  tbody tr:nth-child(even) { background: #fafcff; }
  th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 6.9pt;
    background: #f1f5f9;
    padding: 0.5px 2.5px;
    border-radius: 3px;
  }
  .note {
    font-size: 7.4pt;
    color: #475569;
    background: #f8fafc;
    border-left: 3px solid #94a3b8;
    padding: 4.5px 7px;
    margin: 3px 0 8px 0;
  }
  .fig-box {
    margin: 6px 0 8px 0;
    padding: 5px;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    background: #ffffff;
    page-break-inside: avoid;
    text-align: center;
  }
  .fig-box svg { width: 100%; height: auto; display: block; margin: 0 auto; }
  .page-break { page-break-before: always; }
  ul.compact { margin: 3px 0 6px 15px; padding: 0; font-size: 7.8pt; }
  ul.compact li { margin-bottom: 3px; }
</style>
</head>
<body>
  <div class="header-banner">
    <h1>WasmDoc: İstemci Taraflı Belge İşleme ve Türkçe Kişisel Veri Karartma İçin Gizlilik Odaklı, Çevrimdışı Öncelikli WebAssembly Mimarisi</h1>
    <div class="en">WasmDoc: A Privacy-Preserving, Offline-First WebAssembly Architecture for Client-Side Document Processing and Turkish PII Redaction</div>
    <div class="meta">Dondurulmuş Nihai Motor: <strong>WasmDoc v2.2 (c203c24)</strong> · src Ağaç Özeti: ${esc(freeze.engines['v2.2'].srcTreeSha.slice(0, 12))} · 4 Araştırma Sorusu (RQ1–RQ4) · 7 Ana Tablo · 5 Vektörel Şekil · Ek A–C</div>
  </div>

  <div class="rq-grid">
    <div class="rq-card"><strong>RQ1 (Performans &amp; Geçiş Eşiği):</strong> 4 kalibrasyon belgesinde fit edilen analitik model, 4 ayrı doğrulama belgesinde <strong>%1,41 MAPE</strong> ve <strong>%0,00–%-1,79</strong> B<sub>critical</sub> hatası verdi. 12 MP fotoğrafta <strong>55,15 Mbps</strong>'e, dijital PDF'lerde <strong>&gt;100 Mbps</strong>'e kadar WasmDoc önde; küçük çok sayfalı OCR PDF'lerinde (1,17–2,37 Mbps) sunucu avantajlı.</div>
    <div class="rq-card"><strong>RQ2 (Bileşen Ablasyonu):</strong> 12 varyantlı PII ablasyonunda (0/350 parite) A0 %49,63 → A5 <strong>%96,45</strong>; Checksum negatif FP'yi 24/24→0/24 indirir. Düz tarama koruması FUNSD hatalı kırpmayı %98→%4 (p<sub>Holm</sub>=9,95e-14) düşürür; v2.2 token koruması SROIE CER'i −0,52 p iyileştirir.</div>
    <div class="rq-card"><strong>RQ3 (Metin F1 vs Görsel Karartma):</strong> Kişi Yayılımı çıkarıldığında metin F1 sabit (%96,45) kalırken Belge Görsel ≥%95 <strong>−17,71 puan</strong> çöker. v2.2 güvenlik payı Pareto dizindedir; =%100 kutu düşüşü adaptif mürekkep ölçümünde kaybolur (%65,6–%70,0).</div>
    <div class="rq-card"><strong>RQ4 (Uygulanabilirlik &amp; Gizlilik):</strong> 5 fiziksel cihaz / 8 ortamda 12 MP belge 1,38–3,59 sn; 30/50s PDF 0 OOM (JSHeap 19–23 MB); 0 B harici yükleme. Belge-düzeyi eksiksiz otomatik koruma %66,7–%70 olduğundan <strong>insan onaylı yardımcı</strong> olarak konumlandırılır.</div>
  </div>

  <div class="fig-box">${readSvg('fig1_system_architecture.svg')}</div>

  <h2>Tablo 1. Veri Setleri, Bilimsel Roller ve Dondurulmuş Motor Sürümleri</h2>
  ${renderHtmlTable(t1Headers, t1Rows)}

  <div class="page-break"></div>
  <h2>Tablo 2. Belge Geometrisi ve OCR Gürültü Filtresi Ablasyonu (Bootstrap %95 GA, Kesin McNemar, Holm)</h2>
  ${renderHtmlTable(t2Headers, t2Rows)}
  <div class="note">MIDV-500 alt kümesi (N=60) ham video_id içermediğinden ardışık RGB histogram kosinüs benzerliği ≥0,90 (medyan 0,992) ile K=11 ardışık video kümesi kurulmuştur. Literatürdeki MIDV-500 çalışmaları farklı kare sayısı ve protokol kullandığından doğrudan üstünlük iddiası kurulmamıştır.</div>

  <h2>Tablo 3. 12 Varyantlı PII Bileşen Ablasyonu (Donmuş v2.2 c203c24 · 4 Veri Kümesi Ayrı · Parite Farkı 0/350)</h2>
  ${renderHtmlTable(t3Headers, t3Rows, new Set([1, 2, 3, 4, 5, 6]))}

  <div class="fig-box">${readSvg('fig5_pii_ablation_and_categories.svg')}</div>

  <div class="page-break"></div>
  <h2>Tablo 4. Microsoft Presidio ve WasmDoc Karşılaştırması (iPhone 13, 22 Fotoğraf, Aynı OCR Girdisi)</h2>
  ${renderHtmlTable(t4Headers, t4Rows, new Set([2, 3, 4, 5, 6]))}

  <h2>Tablo 5. Bağımsız Görsel Karartma Denetimi, Harici OCR Kalıntı Sızıntıları ve Eşik/Mürekkep Duyarlılığı</h2>
  ${renderHtmlTable(t5Headers, t5Rows, new Set([1, 2, 3, 4, 5, 6]))}

  <div class="fig-box">${readSvg('fig3_privacy_utility_pareto.svg')}</div>
  <div class="fig-box">${readSvg('fig4_threshold_sensitivity.svg')}</div>

  <div class="page-break"></div>
  <h2>Tablo 6. Kontrollü Bant Genişliği Geçiş Eşiği (Exp A/B, N=5) ve Analitik Model Örneklem-Dışı Doğrulaması</h2>
  ${renderHtmlTable(t6Headers, t6Rows, new Set([1, 2, 3, 4, 5, 6]))}
  <div class="note">Kalibrasyon (yalnızca 4 kalibrasyon belgesi): T<sub>network</sub>(RTT) = ${cross.analyticalCalibration.alpha.toFixed(3)}·RTT + ${cross.analyticalCalibration.betaMs.toFixed(1)} ms (sabit terim sunucu Python alt-süreç başlatma yükünü kapsar). Örneklem-dışı 4 doğrulama belgesinde T<sub>server</sub> MAPE: M0 %${cross.analyticalCalibration.validationOutOfSampleMeanMapePct.m0_zeroParam} → M1 <strong>%${cross.analyticalCalibration.validationOutOfSampleMeanMapePct.m1_calibrated}</strong>. Eşdeğer v2.1 CMap yönlendirmeli 8-belgelik Native Hybrid karşılaştırmasında uçtan uca geometrik ortalama oran: <strong>${nativeV21Geomean}×</strong> (PDF yönlendirme paritesi 4/4).</div>

  <div class="fig-box">${readSvg('fig2_bandwidth_crossover.svg')}</div>

  <div class="page-break"></div>
  <h2>Tablo 7. Çoklu Cihaz Taşınabilirliği (5 Fiziksel Cihaz / 8 Ortam) ve Bellek Stres Kararlılığı</h2>
  ${renderHtmlTable(t7Headers, t7Rows, new Set([2, 3, 4]))}
  <div class="note">Yapısal ve Üstveri Denetimi (step3_real): 43/43 test (18 PDF Rewrite + 18 PDF Flatten + 5 iPhone fotoğraf karartma + 2 DocScanner üstveri temizliği) dosya yapısı ve EXIF/XMP temizliğini doğrular; tüm etiketli PII öğelerinin görsel kapsamı ve harici OCR kalıntıları Tablo 5'teki bağımsız GT denetimiyle raporlanmıştır.</div>

  <h2>Ek A. Ticari ve Açık Kaynak Rakip Ürün Matrisi</h2>
  ${renderHtmlTable(appAHeaders, appARows)}

  <h2>Ek B. Bilinen Sınırlılıklar, Geçerlilik Tehditleri ve Ek C Tekrarlanabilirlik</h2>
  <ul class="compact">
    <li><strong>Kapalı Sözlüklü Etiket Sınırı:</strong> Pilot-48'deki <code>Atölye kaydı</code> şablonunda (0/10) görülmemiş <code>"Katılımcı Adı:"</code> etiketi, kural tabanlı Türkçe bağlam katmanının açık sözlük sınırını gösterir; motor dondurulduğu için sınırlılık olarak korunmuştur.</li>
    <li><strong>Dış Kurum Genellemesi (WP9):</strong> Kamera kümesi 11 temel belgenin 22 çekimidir. 30–50 kamuya açık boş kurum formu için dondurulmuş <code>v2.2</code> koşucusu (<code>run_external_validation.mjs</code>) hazırlanmış ve <code>--self-test</code> ile doğrulanmıştır.</li>
    <li><strong>Karma Sayfa Yönlendirmesi &amp; Cihaz Etkenleri:</strong> <code>rg_18</code> 1. sayfası gibi dijital başlık + taranmış gövde karma sayfalarında CMap filtresi gövdeyi OCR'a geçirmez; Windows dizüstü vs masaüstü farkı güç/termal/tarayıcı sürümü etkenlerine duyarlıdır.</li>
    <li><strong>Hukuki Konumlandırma:</strong> Deneyler Türkçe PII tespiti ve piksel-düzeyi karartmayı kanıtlar; hukuki KVKK uyumluluğu idari ve süreçsel önlemleri de gerektirir.</li>
    <li><strong>Tek Komutla Tekrarlanabilirlik (WP10):</strong> <code>npm run paper:verify</code> (dondurulmuş src ağaç özeti, 133/133 birim testi, parite denetimleri, istatistikler, 5 vektörel şekil ve bu PDF'in tek komutla doğrulanması).</li>
  </ul>
</body>
</html>`;

  const htmlPath = path.join(PKG_DIR, 'manuscript_package.html');
  const pdfPath = path.join(PKG_DIR, 'WasmDoc_Bilimsel_Makale_Deney_Paketi.pdf');
  fs.writeFileSync(htmlPath, html, 'utf8');
  htmlToPdfWithChrome(html, pdfPath);

  console.log(`WP11 birleşik makale paketi üretildi:`);
  console.log(` - ${mdPath}`);
  console.log(` - ${pdfPath} (${fs.statSync(pdfPath).size} B)`);
}

main();
