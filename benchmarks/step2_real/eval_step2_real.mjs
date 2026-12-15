import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeBowMetrics,
  computeStats,
  ensureDir,
  getGitCommitHash,
  importRepoModule,
  writeCsv,
} from '../step1/common.mjs';
import { launchChromeCdp, startLocalFileBridge } from '../common/chrome_cdp.mjs';

const { detectPiiInText } = await importRepoModule('src/engines/piiDetector.js');

const REAL_DIR = path.join(EXTERNAL_DIR, 'real_datasets');
const TAB_PATH = path.join(REAL_DIR, 'tab/echr_test.json');
const DOCLAYNET_DIR = path.join(REAL_DIR, 'doclaynet');
const RG_DIR = path.join(REAL_DIR, 'resmigazete');
const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/step2_real');

function evalTabCorpus(tabDocs, { includeAllDates }) {
  let totalMaskedGt = 0;
  let totalDirectGt = 0;
  let totalQuasiGt = 0;
  let totalNoMaskGt = 0;
  let hitMasked = 0;
  let hitDirect = 0;
  let hitQuasi = 0;
  let hitNoMaskFp = 0;
  let totalPreds = 0;
  let matchedPreds = 0;

  const byEntityType = {};
  const byPredCategory = {};
  const times = [];

  for (const doc of tabDocs) {
    const text = doc.text || '';
    const annKeys = Object.keys(doc.annotations || {});
    if (!annKeys.length) continue;
    // Birincil etiketleyici (veya çoklu etiketleyici birleşimi: herhangi biri DIRECT/QUASI dediyse)
    const mentions = doc.annotations[annKeys[0]]?.entity_mentions || [];

    const t0 = performance.now();
    const preds = detectPiiInText(text, { includeContextual: true, includeAllDates });
    times.push(Number((performance.now() - t0).toFixed(2)));

    totalPreds += preds.length;
    for (const p of preds) {
      byPredCategory[p.category] = (byPredCategory[p.category] || 0) + 1;
    }

    const predMatched = new Set();
    for (const m of mentions) {
      const idType = m.identifier_type;
      const eType = m.entity_type || 'UNKNOWN';
      const overlapIdx = preds.findIndex((p) => p.start < m.end_offset && p.end > m.start_offset);
      const isHit = overlapIdx >= 0;

      if (idType === 'DIRECT' || idType === 'QUASI') {
        totalMaskedGt += 1;
        if (idType === 'DIRECT') totalDirectGt += 1;
        else totalQuasiGt += 1;

        if (!byEntityType[eType]) byEntityType[eType] = { gt: 0, hit: 0 };
        byEntityType[eType].gt += 1;

        if (isHit) {
          hitMasked += 1;
          if (idType === 'DIRECT') hitDirect += 1;
          else hitQuasi += 1;
          byEntityType[eType].hit += 1;
          // Örtüşen tüm tahminleri TP olarak işaretle
          preds.forEach((p, idx) => {
            if (p.start < m.end_offset && p.end > m.start_offset) predMatched.add(idx);
          });
        }
      } else if (idType === 'NO_MASK') {
        totalNoMaskGt += 1;
        if (isHit) hitNoMaskFp += 1;
      }
    }
    matchedPreds += predMatched.size;
  }

  const precision = totalPreds > 0 ? matchedPreds / totalPreds : 1;
  const recall = totalMaskedGt > 0 ? hitMasked / totalMaskedGt : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  const entityRecallByType = {};
  for (const [k, v] of Object.entries(byEntityType)) {
    entityRecallByType[k] = {
      gt: v.gt,
      hit: v.hit,
      recallPct: v.gt ? Number(((v.hit / v.gt) * 100).toFixed(2)) : 0,
    };
  }

  return {
    docs: tabDocs.length,
    includeAllDates,
    gtCounts: {
      totalMasked: totalMaskedGt,
      direct: totalDirectGt,
      quasi: totalQuasiGt,
      noMask: totalNoMaskGt,
    },
    predictions: {
      total: totalPreds,
      matchedToMaskedGt: matchedPreds,
      byCategory: byPredCategory,
    },
    spanOverlapMetrics: {
      precisionPct: Number((precision * 100).toFixed(2)),
      recallMaskedAllPct: Number((recall * 100).toFixed(2)),
      f1MaskedAllPct: Number((f1 * 100).toFixed(2)),
      recallDirectPct: totalDirectGt ? Number(((hitDirect / totalDirectGt) * 100).toFixed(2)) : 0,
      recallQuasiPct: totalQuasiGt ? Number(((hitQuasi / totalQuasiGt) * 100).toFixed(2)) : 0,
      noMaskOverRedactionPct: totalNoMaskGt ? Number(((hitNoMaskFp / totalNoMaskGt) * 100).toFixed(2)) : 0,
    },
    entityRecallByType,
    elapsedMs: computeStats(times, 2),
  };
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

function extractPopplerText(pdfPath) {
  try {
    return execFileSync('pdftotext', [pdfPath, '-'], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }).trim();
  } catch {
    return '';
  }
}

async function main() {
  ensureDir(OUT_DIR);

  // === 2A) TAB (Pilán vd., Computational Linguistics 2022) — 127 resmi ECHR test kararı ===
  console.log('2A) TAB (127 resmi AİHM kararı) değerlendiriliyor...');
  const tabDocs = JSON.parse(fs.readFileSync(TAB_PATH, 'utf8'));
  const tabDefault = evalTabCorpus(tabDocs, { includeAllDates: false });
  const tabWithDates = evalTabCorpus(tabDocs, { includeAllDates: true });
  console.log(
    `   TAB (varsayılan): P=%${tabDefault.spanOverlapMetrics.precisionPct}, R(all)=%${tabDefault.spanOverlapMetrics.recallMaskedAllPct}, F1=%${tabDefault.spanOverlapMetrics.f1MaskedAllPct}, NO_MASK FP=%${tabDefault.spanOverlapMetrics.noMaskOverRedactionPct}`
  );
  console.log(
    `   TAB (+tüm tarihler): P=%${tabWithDates.spanOverlapMetrics.precisionPct}, R(all)=%${tabWithDates.spanOverlapMetrics.recallMaskedAllPct}, F1=%${tabWithDates.spanOverlapMetrics.f1MaskedAllPct}, DATETIME R=%${tabWithDates.entityRecallByType.DATETIME?.recallPct ?? 0}`
  );

  // === 2B & 2C) Gerçek DocLayNet-v1.2 (24 PDF) & T.C. Resmî Gazete (15 PDF) — Gerçek Chrome WasmDoc ===
  const doclaynetList = JSON.parse(fs.readFileSync(path.join(DOCLAYNET_DIR, 'manifest.json'), 'utf8'));
  const rgAll = JSON.parse(fs.readFileSync(path.join(RG_DIR, 'manifest.json'), 'utf8'));
  // Makul sürede tüm çok sayfalı dijital + taramalı karışımı kapsamak için sayfa sayısı <= 6 olan 15 gerçek Resmî Gazete PDF'i
  const rgSelected = rgAll.filter((d) => d.pageCount >= 1 && d.pageCount <= 6).slice(0, 15);

  const vitePort = 4275 + Math.floor(Math.random() * 150);
  const vite = await startViteDevServer(vitePort);
  const bridge = await startLocalFileBridge();
  const chrome = await launchChromeCdp();

  const pdfRows = [];

  try {
    await chrome.navigate(`${vite.url}/wasm-core-converter/`, 600);
    await chrome.evaluate(`(async () => {
      window.__ocr = await import('/wasm-core-converter/src/engines/ocrEngine.js');
      window.__pii = await import('/wasm-core-converter/src/engines/piiDetector.js');
      return true;
    })()`);

    // 2B) DocLayNet-v1.2 (24 gerçek IBM KDD '22 PDF)
    console.log(`\n2B) DocLayNet-v1.2 (${doclaynetList.length} gerçek PDF) gerçek Chrome'da işleniyor...`);
    const dlResults = [];
    for (let i = 0; i < doclaynetList.length; i += 1) {
      const item = doclaynetList[i];
      const pdfPath = path.join(DOCLAYNET_DIR, item.fileName);
      const refText = extractPopplerText(pdfPath);
      bridge.registerFile(item.id, pdfPath);

      const res = await chrome.evaluate(`(async () => {
        const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${item.id}`)});
        const buf = await resp.arrayBuffer();
        const f = new File([buf], ${JSON.stringify(item.fileName)}, { type: 'application/pdf' });
        const t0 = performance.now();
        const ocrRes = await window.__ocr.recognizePdfOcr(f, {
          lang: 'eng',
          pdfScale: 2.0,
          forceOcr: false,
          renderFirstPagePreview: false,
        });
        const t1 = performance.now();
        const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const t2 = performance.now();
        return {
          totalPages: ocrRes.totalPages,
          sourceSummary: ocrRes.sourceSummary,
          totalWords: ocrRes.totalWords,
          fullText: ocrRes.fullText,
          averageConfidence: ocrRes.averageConfidence,
          ocrMs: Number((t1 - t0).toFixed(1)),
          piiMs: Number((t2 - t1).toFixed(2)),
          totalMs: Number((t2 - t0).toFixed(1)),
          findingCount: piiRes.totalFindings,
          categoryCounts: piiRes.categoryCounts,
          sampleFindings: piiRes.findings.slice(0, 5).map((x) => ({ category: x.category, value: x.value })),
        };
      })()`);

      const bowVsPoppler = refText.length >= 20 ? computeBowMetrics(refText, res.fullText) : null;
      const row = {
        dataset: 'doclaynet_v1_2',
        id: item.id,
        group: item.category,
        pageCount: res.totalPages,
        bytes: item.bytes,
        sourceSummary: res.sourceSummary,
        popplerChars: refText.length,
        wasmdocWords: res.totalWords,
        bowF1VsPopplerPct: bowVsPoppler ? bowVsPoppler.f1Pct : null,
        findingCount: res.findingCount,
        ocrMs: res.ocrMs,
        piiMs: res.piiMs,
        totalMs: res.totalMs,
        categoryCounts: res.categoryCounts,
        sampleFindings: res.sampleFindings,
      };
      dlResults.push(row);
      pdfRows.push(row);
      process.stdout.write(
        `\r   DocLayNet: ${i + 1}/${doclaynetList.length} (${item.category}, ${res.sourceSummary}, BoW vs Poppler=${row.bowF1VsPopplerPct ?? '-'}%, ${res.totalMs} ms)`
      );
    }
    console.log('');

    // 2C) Resmî Gazete PDF (15 gerçek Türkçe kamu PDF'i — dijital + taramalı)
    console.log(`\n2C) T.C. Resmî Gazete (${rgSelected.length} gerçek Türkçe PDF) gerçek Chrome'da işleniyor...`);
    const rgResults = [];
    for (let i = 0; i < rgSelected.length; i += 1) {
      const item = rgSelected[i];
      const pdfPath = path.join(RG_DIR, item.fileName);
      const refText = extractPopplerText(pdfPath);
      bridge.registerFile(item.id, pdfPath);

      const res = await chrome.evaluate(`(async () => {
        const resp = await fetch(${JSON.stringify(`${bridge.baseUrl}/get/${item.id}`)});
        const buf = await resp.arrayBuffer();
        const f = new File([buf], ${JSON.stringify(item.fileName)}, { type: 'application/pdf' });
        const t0 = performance.now();
        const ocrRes = await window.__ocr.recognizePdfOcr(f, {
          lang: 'tur',
          pdfScale: 2.0,
          forceOcr: false,
          renderFirstPagePreview: false,
        });
        const t1 = performance.now();
        const piiRes = window.__pii.detectPiiInOcrResult(ocrRes, { includeContextual: true });
        const t2 = performance.now();
        return {
          totalPages: ocrRes.totalPages,
          sourceSummary: ocrRes.sourceSummary,
          totalWords: ocrRes.totalWords,
          fullText: ocrRes.fullText,
          averageConfidence: ocrRes.averageConfidence,
          ocrMs: Number((t1 - t0).toFixed(1)),
          piiMs: Number((t2 - t1).toFixed(2)),
          totalMs: Number((t2 - t0).toFixed(1)),
          findingCount: piiRes.totalFindings,
          categoryCounts: piiRes.categoryCounts,
          sampleFindings: piiRes.findings.slice(0, 8).map((x) => ({ category: x.category, value: x.value })),
        };
      })()`);

      const bowVsPoppler =
        !item.likelyScanned && refText.length >= 20
          ? computeBowMetrics(refText, res.fullText, { unicodeTurkish: true })
          : null;
      const row = {
        dataset: 'resmigazete_pdf',
        id: item.id,
        group: item.likelyScanned ? 'scanned_turkish_public_pdf' : 'digital_turkish_public_pdf',
        pageCount: res.totalPages,
        bytes: item.bytes,
        sourceSummary: res.sourceSummary,
        popplerChars: refText.length,
        wasmdocWords: res.totalWords,
        bowF1VsPopplerPct: bowVsPoppler ? bowVsPoppler.f1Pct : null,
        findingCount: res.findingCount,
        ocrMs: res.ocrMs,
        piiMs: res.piiMs,
        totalMs: res.totalMs,
        categoryCounts: res.categoryCounts,
        sampleFindings: res.sampleFindings,
      };
      rgResults.push(row);
      pdfRows.push(row);
      console.log(
        `   [${i + 1}/${rgSelected.length}] ${item.id} (${res.totalPages}s, ${res.sourceSummary}, words=${res.totalWords}, findings=${res.findingCount}, ${res.totalMs} ms)`
      );
    }

    const dlWithBow = dlResults.filter((r) => r.bowF1VsPopplerPct !== null);
    const rgDigital = rgResults.filter((r) => r.group === 'digital_turkish_public_pdf');
    const rgScanned = rgResults.filter((r) => r.group === 'scanned_turkish_public_pdf');

    const report = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      frozenEngineCommit: '1905266',
      tabEchrTest127: {
        citation: 'Pilán et al., Computational Linguistics 2022 (DOI: 10.1162/coli_a_00458)',
        defaultConfig: tabDefault,
        includeAllDatesConfig: tabWithDates,
      },
      doclaynetV12: {
        citation: 'Pfitzmann et al., ACM SIGKDD 2022 (IBM Research)',
        totalDocs: dlResults.length,
        totalPages: dlResults.reduce((s, r) => s + r.pageCount, 0),
        sourceBreakdown: dlResults.reduce((a, r) => {
          a[r.sourceSummary] = (a[r.sourceSummary] || 0) + 1;
          return a;
        }, {}),
        bowF1VsPopplerPct: computeStats(dlWithBow.map((r) => r.bowF1VsPopplerPct), 2),
        totalMs: computeStats(dlResults.map((r) => r.totalMs), 1),
        piiMs: computeStats(dlResults.map((r) => r.piiMs), 2),
        totalPiiFindings: dlResults.reduce((s, r) => s + r.findingCount, 0),
        perDoc: dlResults,
      },
      resmiGazetePdf: {
        source: 'morfagen/ResmiGazete_PDF (T.C. Resmî Gazete 2026)',
        totalDocs: rgResults.length,
        totalPages: rgResults.reduce((s, r) => s + r.pageCount, 0),
        digitalDocs: rgDigital.length,
        scannedDocs: rgScanned.length,
        sourceBreakdown: rgResults.reduce((a, r) => {
          a[r.sourceSummary] = (a[r.sourceSummary] || 0) + 1;
          return a;
        }, {}),
        digitalTotalMs: computeStats(rgDigital.map((r) => r.totalMs), 1),
        scannedTotalMs: computeStats(rgScanned.map((r) => r.totalMs), 1),
        digitalBowVsPopplerPct: computeStats(
          rgDigital.filter((r) => r.bowF1VsPopplerPct !== null).map((r) => r.bowF1VsPopplerPct),
          2
        ),
        totalPiiFindings: rgResults.reduce((s, r) => s + r.findingCount, 0),
        perDoc: rgResults,
      },
    };

    const jsonPath = path.join(OUT_DIR, 'step2_real_results.json');
    const csvPath = path.join(OUT_DIR, 'step2_real_pdfs_per_file.csv');
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    writeCsv(
      csvPath,
      [
        'dataset',
        'id',
        'group',
        'pageCount',
        'bytes',
        'sourceSummary',
        'popplerChars',
        'wasmdocWords',
        'bowF1VsPopplerPct',
        'findingCount',
        'ocrMs',
        'piiMs',
        'totalMs',
      ],
      pdfRows
    );

    console.log('\n=== ADIM 2 (GERÇEK VERİLER) ÖZET ===');
    console.log(
      `TAB (127 AİHM):         Varsayılan P=%${tabDefault.spanOverlapMetrics.precisionPct} R=%${tabDefault.spanOverlapMetrics.recallMaskedAllPct} F1=%${tabDefault.spanOverlapMetrics.f1MaskedAllPct} | +Tarih P=%${tabWithDates.spanOverlapMetrics.precisionPct} R=%${tabWithDates.spanOverlapMetrics.recallMaskedAllPct} F1=%${tabWithDates.spanOverlapMetrics.f1MaskedAllPct}`
    );
    console.log(
      `DocLayNet-v1.2 (24 PDF): BoW vs Poppler Ort=%${report.doclaynetV12.bowF1VsPopplerPct.mean} (Med=%${report.doclaynetV12.bowF1VsPopplerPct.median}) | Ort=${report.doclaynetV12.totalMs.mean} ms`
    );
    console.log(
      `Resmî Gazete (15 PDF, ${report.resmiGazetePdf.totalPages}s): Dijital Ort=${report.resmiGazetePdf.digitalTotalMs.mean} ms | Taramalı Ort=${report.resmiGazetePdf.scannedTotalMs.mean} ms | Toplam bulgu=${report.resmiGazetePdf.totalPiiFindings}`
    );
    console.log('Kaydedildi:', jsonPath);
  } finally {
    await chrome.close();
    await bridge.close();
    try {
      vite.proc.kill('SIGTERM');
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
