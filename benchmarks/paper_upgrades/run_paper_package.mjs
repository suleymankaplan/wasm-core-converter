import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const RESULTS_ROOT = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades');

function parseMode(argv) {
  let mode = 'verify';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--mode' && argv[i + 1]) mode = argv[++i];
  }
  if (!['verify', 'fast-recompute', 'full', 'wp9-report', 'wp9-full'].includes(mode)) {
    throw new Error(`Geçersiz --mode '${mode}'. Beklenen: verify | fast-recompute | full | wp9-report | wp9-full`);
  }
  return mode;
}

function runNodeScript(relScript, extraArgs = []) {
  console.log(`\n▶ Çalıştırılıyor: ${relScript} ${extraArgs.join(' ')}`);
  execFileSync(
    process.execPath,
    ['--import', './benchmarks/step1/esm_loader.mjs', relScript, ...extraArgs],
    { cwd: REPO_ROOT, stdio: 'inherit' }
  );
}

function sha256File(absPath) {
  const h = createHash('sha256');
  h.update(fs.readFileSync(absPath));
  return h.digest('hex');
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
}

function verifyFrozenSrc() {
  const freeze = readJson('benchmarks/paper_upgrades/PROTOCOL_FREEZE.json');
  const expected = freeze.engines['v2.2'].srcTreeSha;
  const actual = execFileSync('git', ['rev-parse', 'HEAD:src'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const dirtySrc = execFileSync('git', ['status', '--porcelain', '--', 'src/'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
  if (actual !== expected || dirtySrc) {
    throw new Error(`Dondurulmuş src/ doğrulaması başarısız! expected=${expected}, actual=${actual}, dirty='${dirtySrc}'`);
  }
  return { expected, actual, clean: true };
}

function runUnitTests() {
  console.log('\n▶ Birim testleri çalıştırılıyor (vitest run)...');
  const out = execFileSync('npx', ['vitest', 'run'], { cwd: REPO_ROOT, encoding: 'utf8' });
  const m = out.match(/Tests\s+(\d+)\s+passed/);
  const passedCount = m ? Number(m[1]) : null;
  console.log(`  ✔ Birim testleri geçti (${passedCount ?? '?'} test).`);
  return { passedCount };
}

function verifyArtifactInvariants() {
  const checks = [];
  const assertCheck = (name, ok, detail) => {
    checks.push({ name, pass: Boolean(ok), detail });
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}: ${detail}`);
    if (!ok) throw new Error(`Bütünlük denetimi başarısız: ${name} (${detail})`);
  };

  const piiAbl = readJson('benchmarks/results/paper_upgrades/pii_ablation/pii_ablation_results.json');
  assertCheck('WP4 PII Ablation Parite', piiAbl.parityMismatchesVsFrozenSrc === 0, `mismatches=${piiAbl.parityMismatchesVsFrozenSrc}/350`);

  const wp5 = readJson('benchmarks/results/paper_upgrades/privacy_utility_sensitivity/privacy_utility_sensitivity_results.json');
  assertCheck('WP5 Mürekkep Ağırlıklı Kapsam Parite', wp5.inkParityVerified === true, `inkParityVerified=${wp5.inkParityVerified}`);

  const abl = readJson('benchmarks/results/paper_upgrades/ablation/ablation_results.json');
  assertCheck(
    'WP6 Geometri & OCR Ablasyon Parite',
    abl.baselineVerification?.allPassed === true &&
      abl.baselineVerification?.srcParityMismatchesCorner === 0 &&
      abl.baselineVerification?.srcParityMismatchesOcr === 0,
    `corner=${abl.baselineVerification?.srcParityMismatchesCorner}, ocr=${abl.baselineVerification?.srcParityMismatchesOcr}, checks=${abl.baselineVerification?.checks?.length}`
  );

  const cross = readJson('benchmarks/results/paper_upgrades/network_crossover/crossover_results.json');
  const valMape = cross.analyticalCalibration?.validationOutOfSampleMeanMapePct?.m1_calibrated;
  assertCheck(
    'WP7–WP8 Crossover Deney Bütünlüğü (CORS & Sayısal Geçerlilik)',
    cross.protocol?.corsPreflightOptionsCount === 0 && Number.isFinite(valMape) && valMape >= 0,
    `CORS_OPTIONS=${cross.protocol?.corsPreflightOptionsCount}, outOfSampleM1Mape=${valMape}% (bilimsel metrik, eşik kısıtı yok)`
  );

  const presidioFair = readJson('benchmarks/results/paper_upgrades/presidio_error/presidio_fair_common_ocr.json');
  assertCheck(
    'Adil Ortak-OCR Presidio SHA-256 Kayıtları',
    Boolean(presidioFair.tracks?.common_ocr_v2_2?.sharedOcrCorpusSha256) &&
      Boolean(presidioFair.tracks?.common_ocr_v2?.sharedOcrCorpusSha256),
    `v2.2_ocr=${presidioFair.tracks?.common_ocr_v2_2?.sharedOcrCorpusSha256?.slice(0, 12)}, v2_ocr=${presidioFair.tracks?.common_ocr_v2?.sharedOcrCorpusSha256?.slice(0, 12)}`
  );

  const nat = readJson('benchmarks/results/paper_upgrades/native_hybrid_v2_1/native_hybrid_results.json');
  assertCheck('v2.1 Native Hybrid PDF Yönlendirme Paritesi', nat.summary?.allPdfRoutingExactMatch === true, `allPdfRoutingExactMatch=${nat.summary?.allPdfRoutingExactMatch}`);

  const verifyPy = path.join(REPO_ROOT, 'benchmarks/paper_upgrades/redaction_audit/verify_comparison.py');
  if (fs.existsSync(verifyPy)) {
    execFileSync('python3', [verifyPy], { cwd: REPO_ROOT, stdio: 'pipe' });
    assertCheck('v2/v2.1/v2.2 Redaction Audit Tutarlılık Betiği', true, 'verify_comparison.py exit=0');
  }

  const wp9 = readJson('benchmarks/results/paper_upgrades/external_validation/external_validation_results.json');
  const wp9Diag = readJson('benchmarks/results/paper_upgrades/external_validation/wp9_diagnostics_summary.json');
  assertCheck(
    'WP9 Dış Kurum Doğrulama & Piksel Parite',
    wp9.freezeVerification?.frozenVerified === true &&
      wp9.counts?.totalCaptures === 100 &&
      wp9.exifCleanRatePct === 100 &&
      wp9Diag.parityVsBaselineRunner?.mismatches === 0 &&
      wp9Diag.parityVsBaselineRunner?.warpSizeMismatches === 0,
    `captures=${wp9.counts?.totalCaptures}, entityF1=${wp9.entityLevel?.f1Pct}%, parity=${wp9Diag.parityVsBaselineRunner?.mismatches}/100, exif=${wp9.exifCleanRatePct}%`
  );

  const wp9Pres = readJson('benchmarks/results/paper_upgrades/external_validation/wp9_presidio_common_ocr.json');
  assertCheck(
    'WP9 Ortak-OCR Presidio Parite & SHA-256',
    wp9Pres.freezeVerification?.frozenVerified === true &&
      wp9Pres.parityVsWp9Baseline?.mismatches === 0 &&
      Boolean(wp9Pres.sharedOcrCorpusSha256) &&
      wp9Pres.systems?.length === 7,
    `sha=${wp9Pres.sharedOcrCorpusSha256?.slice(0, 12)}, parity=${wp9Pres.parityVsWp9Baseline?.mismatches}/100, deltaVsTrChk=+${wp9Pres.pairedDiffs?.v22_minus_presidio_tr_checksum?.entityF1?.deltaPctPt}p`
  );

  const wp9File = name => readJson('benchmarks/results/paper_upgrades/external_validation/'+name+'.json');
  const rev = wp9File('wp9_revision'), source = wp9File('wp9_source_hashes');
  const ctl = wp9File('wp9_export_control'), visual = wp9Diag.visualCoverage;
  const text = wp9Pres.v22TextOnlyParity;
  assertCheck('WP9 metin kolu', text.comparedCaptures === 100 && text.countMismatches.length === 0 &&
    text.textOnlyEntity.tp === wp9.entityLevel.tp && text.textOnlyStrict.tp === wp9.strictLevel.tp,
    '100 çekim, kategori ve iki ölçüt');
  assertCheck('WP9 görünüm ve dış OCR', visual.pixelIntegrityBlackEligible === 66 &&
    visual.pixelIntegrityBlackPassCaptures === 66 && visual.pixelIntegrityBlackNotApplicable === 14 &&
    rev.disagreementCount === 23 && rev.combined.length === 4 && rev.complete.length === 6 &&
    Object.values(rev.cross).reduce((a,b)=>a+b,0) === 304, '66 uygun, 14 uygulanamaz, 4/80 birleşik');
  assertCheck('WP9 kaynaklar ve dışa aktarma', Object.keys(source.original).length === 100 &&
    Object.keys(source.sourcePdf).length === 50 && source.inputPngWithExif.length === 0 &&
    ctl.inputTags.length === 6 && ['png','jpg','pdf'].every(k => ctl.results[k].centerBlack &&
      ctl.results[k].cornerWhite && !ctl.results[k].remainingTags.length), '50 PDF, 100 fotoğraf, 3 çıktı');
  assertCheck('WP9 eşleştirilmiş analizler',rev.iterations === 20000 && rev.conditions.all.clusters === 50 &&
    rev.sensitivity.institution.clusters === 32 && rev.sensitivity.institution.entity.low > 0 &&
    rev.sensitivity.institution.strict.high < 0, '50 şablon ve 32 kurum');
  const field = wp9File('wp9_field_ocr');
  assertCheck('WP9 alan OCR', field.n === rev.disagreementCount && field.fieldOnly === 8 &&
    field.pageOnly === 6 && field.post === 8, '23 seçilmiş kayıt, insan kararı bekleniyor');
  return checks;
}

function verifyManifestChecksums() {
  const manifestPath = path.join(RESULTS_ROOT, 'REPRODUCIBILITY_MANIFEST.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Tekrarlanabilirlik manifesti bulunamadı: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entries = Object.entries(manifest.artifacts || {});
  if (entries.length === 0) {
    throw new Error('REPRODUCIBILITY_MANIFEST.json içinde doğrulanan dosya yok.');
  }
  let matched = 0;
  for (const [rel, meta] of entries) {
    const abs = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Manifest dosyası eksik: ${rel}`);
    }
    const actualSha = sha256File(abs);
    if (actualSha !== meta.sha256) {
      throw new Error(`SHA-256 uyuşmazlığı (${rel}): beklenen=${meta.sha256.slice(0, 12)}, mevcut=${actualSha.slice(0, 12)}`);
    }
    matched += 1;
  }
  console.log(`  [PASS] SHA-256 Manifest Doğrulaması: ${matched}/${entries.length} dosya birebir eşleşti (salt-okunur).`);
  return { matched, total: entries.length };
}

function buildChecksumManifest(freezeCheck, testCheck, invariantChecks, mode) {
  const trackedRelPaths = [
    'benchmarks/paper_upgrades/external_validation/wp9_field_ocr.py',
    'benchmarks/results/paper_upgrades/external_validation/wp9_field_ocr.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_field_ocr.json',
    'benchmarks/paper_upgrades/external_validation/analyze_wp9_diagnostics.mjs',
    'benchmarks/paper_upgrades/external_validation/eval_wp9_presidio_common_ocr.mjs',
    'benchmarks/paper_upgrades/external_validation/run_external_validation.mjs',
    'benchmarks/paper_upgrades/external_validation/wp9_review.py',
    'benchmarks/paper_upgrades/external_validation/wp9_sources.py',
    'benchmarks/paper_upgrades/external_validation/wp9_revision.py',
    'benchmarks/paper_upgrades/external_validation/review_template.html',
    'benchmarks/paper_upgrades/external_validation/WP9_REVISION.md',
    'benchmarks/paper_upgrades/external_validation/check_wp9_export.mjs',
    'benchmarks/paper_upgrades/external_validation/registration/register.py',
    'benchmarks/paper_upgrades/external_validation/registration/warp.mjs',
    'benchmarks/paper_upgrades/manuscript/build_manuscript_package.mjs',
    'benchmarks/paper_upgrades/manuscript/wp9_appendix.mjs',
    'benchmarks/paper_upgrades/redaction_audit/audit_metrics.mjs',
    'benchmarks/paper_upgrades/presidio_error/eval_presidio_tr.py',
    'benchmarks/paper_upgrades/run_paper_package.mjs',
    'benchmarks/results/paper_upgrades/external_validation/wp9_capture_visual.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_counts_by_capture.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_disagreements.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_entity_audit.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_export_control.json',
    'benchmarks/results/paper_upgrades/external_validation/wp9_revision.json',
    'benchmarks/results/paper_upgrades/external_validation/wp9_source_hashes.json',
    'benchmarks/results/paper_upgrades/manuscript_package/manuscript_package.html',

    'benchmarks/paper_upgrades/PROTOCOL_FREEZE.json',
    'benchmarks/paper_upgrades/PROTOCOL_FREEZE.md',
    'benchmarks/paper_upgrades/EXTERNAL_VALIDATION_PROTOCOL.md',
    'benchmarks/results/paper_upgrades/pii_ablation/pii_ablation_per_document.csv',
    'benchmarks/results/paper_upgrades/pii_ablation/pii_ablation_summary.csv',
    'benchmarks/results/paper_upgrades/pii_ablation/pii_ablation_results.json',
    'benchmarks/results/paper_upgrades/pii_ablation/person_occurrence_per_entity.csv',
    'benchmarks/results/paper_upgrades/pii_ablation/person_propagation_stats.json',
    'benchmarks/results/paper_upgrades/presidio_error/presidio_fair_common_ocr.json',
    'benchmarks/results/paper_upgrades/presidio_error/presidio_fair_common_ocr.csv',
    'benchmarks/results/paper_upgrades/privacy_utility_sensitivity/padding_sweep_summary.csv',
    'benchmarks/results/paper_upgrades/privacy_utility_sensitivity/threshold_sensitivity_summary.csv',
    'benchmarks/results/paper_upgrades/privacy_utility_sensitivity/privacy_utility_sensitivity_results.json',
    'benchmarks/results/paper_upgrades/ablation/corner_ablation_per_document.csv',
    'benchmarks/results/paper_upgrades/ablation/ocr_ablation_per_document.csv',
    'benchmarks/results/paper_upgrades/ablation/paired_bootstrap_results.json',
    'benchmarks/results/paper_upgrades/ablation/mcnemar_results.json',
    'benchmarks/results/paper_upgrades/network_crossover/crossover_raw_runs.csv',
    'benchmarks/results/paper_upgrades/network_crossover/crossover_model_validation.csv',
    'benchmarks/results/paper_upgrades/network_crossover/crossover_results.json',
    'benchmarks/results/paper_upgrades/network_crossover/crossover_bootstrap_ci.json',
    'benchmarks/results/paper_upgrades/external_validation/external_validation_results.json',
    'benchmarks/results/paper_upgrades/external_validation/external_validation_per_capture.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_diagnostics_summary.json',
    'benchmarks/results/paper_upgrades/external_validation/wp9_fp_details.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_fn_details.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_occurrence_visual_audit.csv',
    'benchmarks/results/paper_upgrades/external_validation/wp9_presidio_common_ocr.json',
    'benchmarks/results/paper_upgrades/external_validation/wp9_presidio_common_ocr.csv',
    'benchmarks/results/paper_upgrades/manuscript_package/MANUSCRIPT_EVIDENCE_PACKAGE.md',
    'benchmarks/results/paper_upgrades/manuscript_package/WasmDoc_Bilimsel_Makale_Deney_Paketi.pdf',
    'benchmarks/results/paper_upgrades/manuscript_package/figures/fig1_system_architecture.svg',
    'benchmarks/results/paper_upgrades/manuscript_package/figures/fig2_pii_ablation_and_categories.svg',
    'benchmarks/results/paper_upgrades/manuscript_package/figures/fig3_privacy_utility_pareto.svg',
    'benchmarks/results/paper_upgrades/manuscript_package/figures/fig4_threshold_sensitivity.svg',
    'benchmarks/results/paper_upgrades/manuscript_package/figures/fig5_bandwidth_crossover.svg',
  ];

  const artifacts = {};
  for (const rel of trackedRelPaths) {
    const abs = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Beklenen makale çıktısı eksik: ${rel}`);
    }
    artifacts[rel] = {
      bytes: fs.statSync(abs).size,
      sha256: sha256File(abs),
    };
  }

  const gitCommit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const manifest = {
    generatedAt: new Date().toISOString(),
    mode,
    gitCommit,
    nodeVersion: process.version,
    srcFreeze: freezeCheck,
    unitTests: testCheck,
    invariantChecks,
    artifactCount: Object.keys(artifacts).length,
    artifacts,
  };

  const outPath = path.join(RESULTS_ROOT, 'REPRODUCIBILITY_MANIFEST.json');
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\n✔ Tekrarlanabilirlik manifesti yazıldı (${manifest.artifactCount} dosya SHA-256): ${outPath}`);
}

function main() {
  const mode = parseMode(process.argv.slice(2));
  console.log(`=== WasmDoc WP10 Tek Komutla Tekrarlanabilirlik Paketi (mode=${mode}) ===`);

  const freezeCheck = verifyFrozenSrc();
  console.log(`✔ Dondurulmuş src/ doğrulandı (v2.2 tree=${freezeCheck.actual.slice(0, 12)})`);

  const testCheck = runUnitTests();

  if (mode === 'verify') {
    console.log('\n▶ Salt-okunur bütünlük, parite ve SHA-256 doğrulaması (mevcut sonuçlar değiştirilmez):');
    verifyArtifactInvariants();
    verifyManifestChecksums();
    console.log('\n=== WP10 SALT-OKUNUR DOĞRULAMA BAŞARILI ===');
    return;
  }

  const wp9Root = 'benchmarks/paper_upgrades/external_validation/';
  const python = script => execFileSync('python3', [wp9Root+script], {cwd:REPO_ROOT, stdio:'inherit'});
  if (mode === 'wp9-full') {
    runNodeScript(wp9Root+'run_external_validation.mjs');
    python('wp9_sources.py');
    runNodeScript(wp9Root+'analyze_wp9_diagnostics.mjs');
    runNodeScript(wp9Root+'eval_wp9_presidio_common_ocr.mjs');
    runNodeScript(wp9Root+'check_wp9_export.mjs');
  }
  python('wp9_revision.py');
  if (mode === 'wp9-full') {
    python('wp9_field_ocr.py');
    python('wp9_review.py');
  }
  if (mode === 'full') {
    runNodeScript('benchmarks/paper_upgrades/pii_ablation/cache_raw_ocr.mjs');
    runNodeScript('benchmarks/paper_upgrades/pii_ablation/run_pii_ablation.mjs');
    runNodeScript('benchmarks/paper_upgrades/presidio_error/eval_presidio_fair_common_ocr.mjs');
    runNodeScript('benchmarks/paper_upgrades/redaction_audit/eval_privacy_utility_and_sensitivity.mjs');
    runNodeScript('benchmarks/paper_upgrades/ablation/run_ablation_study.mjs');
    runNodeScript('benchmarks/paper_upgrades/network_crossover/eval_bandwidth_crossover.mjs');
  } else if (mode === 'fast-recompute') {
    const cacheDir = process.env.WASMDOC_OCR_CACHE_DIR || '/tmp/wasmdoc_raw_ocr_cache';
    if (fs.existsSync(path.join(cacheDir, 'cache_manifest.json'))) {
      runNodeScript('benchmarks/paper_upgrades/pii_ablation/run_pii_ablation.mjs');
    } else {
      console.log('ℹ OCR önbelleği yok; depodaki ham CSV kayıtlarından önbelleksiz deterministik yeniden hesaplama yapılıyor.');
    }
  }

  // fast-recompute ve full modlarinda deterministik istatistik, 5 vektorel sekil ve birlesik makale PDF'ini yeniden derle
  if (!mode.startsWith('wp9-')) {
    runNodeScript('benchmarks/paper_upgrades/ablation/compute_geometry_ocr_stats.mjs');
    runNodeScript('benchmarks/paper_upgrades/pii_ablation/compute_propagation_stats.mjs');
    runNodeScript('benchmarks/paper_upgrades/network_crossover/compute_crossover_ci.mjs');
    runNodeScript('benchmarks/paper_upgrades/manuscript/generate_paper_figures.mjs');
  }
  runNodeScript('benchmarks/paper_upgrades/manuscript/build_manuscript_package.mjs');

  console.log('\n▶ Makale çıktı bütünlüğü ve parite denetimleri:');
  const invariantChecks = verifyArtifactInvariants();
  buildChecksumManifest(freezeCheck, testCheck, invariantChecks, mode);
  console.log(`\n=== WP10 ${mode.toUpperCase()} BAŞARILI ===`);
}

main();
