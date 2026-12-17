import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, ensureDir, getGitCommitHash, writeCsv } from '../../step1/common.mjs';
import { calcPrf, deduplicatePredictions, evaluateEntityLevelPii } from '../redaction_audit/audit_metrics.mjs';

const CACHE_PATH = process.env.WASMDOC_IPHONE_CACHE || '/tmp/wasmdoc_raw_ocr_cache/iphone22.json';
const PRESIDIO_PY =
  process.env.WASMDOC_PRESIDIO_PY ||
  (fs.existsSync('/tmp/wasmdoc_presidio_venv/bin/python') ? '/tmp/wasmdoc_presidio_venv/bin/python' : 'python3');
const PRESIDIO_SCRIPT_DIR = path.join(REPO_ROOT, 'benchmarks/paper_upgrades/presidio_error');
const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/presidio_error');
const BOOTSTRAP_B = 20000;
const SEED = 20261217;

function sha256Text(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantileSorted(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function clusteredBootstrapF1(perDocRows) {
  const map = new Map();
  for (const r of perDocRows) {
    if (!map.has(r.baseDocId)) map.set(r.baseDocId, []);
    map.get(r.baseDocId).push(r);
  }
  const clusters = Array.from(map.values());
  const k = clusters.length;
  const rng = createRng(SEED);
  const f1s = new Float64Array(BOOTSTRAP_B);
  for (let b = 0; b < BOOTSTRAP_B; b += 1) {
    let tp = 0, fp = 0, fn = 0;
    for (let i = 0; i < k; i += 1) {
      for (const r of clusters[Math.floor(rng() * k)]) {
        tp += r.tp; fp += r.fp; fn += r.fn;
      }
    }
    f1s[b] = calcPrf(tp, fp, fn).f1Pct;
  }
  f1s.sort();
  return [Number(quantileSorted(f1s, 0.025).toFixed(2)), Number(quantileSorted(f1s, 0.975).toFixed(2))];
}

function pairedClusteredBootstrapDiff(perDocA, perDocB, tpKey, fpKey, fnKey) {
  const mapA = new Map();
  const mapB = new Map();
  for (const r of perDocA) {
    if (!mapA.has(r.baseDocId)) mapA.set(r.baseDocId, []);
    mapA.get(r.baseDocId).push(r);
  }
  for (const r of perDocB) {
    if (!mapB.has(r.baseDocId)) mapB.set(r.baseDocId, []);
    mapB.get(r.baseDocId).push(r);
  }
  const keys = Array.from(mapA.keys()).filter((k) => mapB.has(k));
  const k = keys.length;
  const clA = keys.map((key) => mapA.get(key));
  const clB = keys.map((key) => mapB.get(key));

  const calc = (rows) => {
    let tp = 0, fp = 0, fn = 0;
    for (const r of rows) { tp += r[tpKey]; fp += r[fpKey]; fn += r[fnKey]; }
    return calcPrf(tp, fp, fn).f1Pct;
  };
  const obsA = calc(perDocA);
  const obsB = calc(perDocB);
  const obsDelta = Number((obsA - obsB).toFixed(2));

  const rng = createRng(SEED);
  const deltas = new Float64Array(BOOTSTRAP_B);
  for (let b = 0; b < BOOTSTRAP_B; b += 1) {
    let tpA = 0, fpA = 0, fnA = 0;
    let tpB = 0, fpB = 0, fnB = 0;
    for (let i = 0; i < k; i += 1) {
      const idx = Math.floor(rng() * k);
      for (const r of clA[idx]) { tpA += r[tpKey]; fpA += r[fpKey]; fnA += r[fnKey]; }
      for (const r of clB[idx]) { tpB += r[tpKey]; fpB += r[fpKey]; fnB += r[fnKey]; }
    }
    deltas[b] = calcPrf(tpA, fpA, fnA).f1Pct - calcPrf(tpB, fpB, fnB).f1Pct;
  }
  deltas.sort();
  return {
    f1A: obsA,
    f1B: obsB,
    deltaPctPt: obsDelta,
    ci95: [Number(quantileSorted(deltas, 0.025).toFixed(2)), Number(quantileSorted(deltas, 0.975).toFixed(2))],
    includesZero: quantileSorted(deltas, 0.025) <= 0 && quantileSorted(deltas, 0.975) >= 0,
  };
}

function extractFrozenSrc(commit, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  ensureDir(destDir);
  execFileSync('sh', ['-c', `git archive ${commit} src | tar -x -C "${destDir}"`], {
    cwd: REPO_ROOT,
    stdio: 'pipe',
  });
}

function runPresidioOnSharedTexts(docsPayload, tmpDir) {
  const inJson = path.join(tmpDir, `presidio_in_${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(inJson, JSON.stringify(docsPayload), 'utf8');
  const py = `
import json, sys, time
sys.path.insert(0, sys.argv[1])
import eval_presidio_tr as ep

docs = json.loads(open(sys.argv[2], encoding="utf-8").read())

default_ae = ep.build_default_analyzer()
tr_regex_ae = ep.build_tr_custom_analyzer(with_checksum=False)
tr_checksum_ae = ep.build_tr_custom_analyzer(with_checksum=True)
tr_only_ents = [k for k in ep.TR_CUSTOM_ENTITY_MAP.keys() if k != "PERSON"]

configs = [
    ("presidio_default_all", "Presidio Default (Tüm Yerleşik)", default_ae, None, ep.DEFAULT_ENTITY_MAP),
    ("presidio_default_kvkk", "Presidio Default (Yalnız KVKK Eşleşen)", default_ae, list(ep.DEFAULT_ENTITY_MAP.keys()), ep.DEFAULT_ENTITY_MAP),
    ("presidio_tr_regex_spacy", "Presidio + TR Regex + spaCy NER", tr_regex_ae, list(ep.TR_CUSTOM_ENTITY_MAP.keys()), ep.TR_CUSTOM_ENTITY_MAP),
    ("presidio_tr_regex_only", "Presidio + Yalnız TR Regex (Checksum Yok)", tr_regex_ae, tr_only_ents, ep.TR_CUSTOM_ENTITY_MAP),
    ("presidio_tr_regex_checksum", "Presidio + TR Regex + Checksum (OCR Tol. Yok)", tr_checksum_ae, tr_only_ents, ep.TR_CUSTOM_ENTITY_MAP),
]

out = {}
for cid, label, ae, ents, emap in configs:
    # Warmup
    ae.analyze(text=docs[0]["ocrText"], language="en", entities=ents, score_threshold=0.5)
    per_doc = []
    for d in docs:
        text = d["ocrText"]
        t0 = time.perf_counter()
        raw = ae.analyze(text=text, language="en", entities=ents, score_threshold=0.5)
        dt_ms = (time.perf_counter() - t0) * 1000.0
        cands = []
        for r in raw:
            mapped = emap.get(r.entity_type, f"OTHER:{r.entity_type}")
            cands.append({
                "category": mapped,
                "rawEntityType": r.entity_type,
                "value": text[r.start:r.end].strip(),
                "start": r.start,
                "end": r.end,
                "score": round(float(r.score), 3),
            })
        resolved = ep.resolve_overlaps_presidio(cands)
        per_doc.append({
            "id": d["id"],
            "baseDocId": d["baseDocId"],
            "latencyMs": round(dt_ms, 3),
            "preds": [{"category": p["category"], "value": p["value"]} for p in resolved],
        })
    out[cid] = {"id": cid, "label": label, "perDoc": per_doc}
print(json.dumps(out))
`;
  const stdout = execFileSync(PRESIDIO_PY, ['-c', py, PRESIDIO_SCRIPT_DIR, inJson], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  fs.rmSync(inJson, { force: true });
  return JSON.parse(stdout);
}

function scoreSystemPreds(docs, predsByDocId, latenciesByDocId, evaluatePiiDetection) {
  let entTp = 0, entFp = 0, entFn = 0;
  let strTp = 0, strFp = 0, strFn = 0;
  let negCtrlFp = 0;
  let negDocsWithFp = 0;
  let negDocs = 0;
  const perDoc = [];

  for (const doc of docs) {
    const rawPreds = predsByDocId.get(doc.id) || [];
    const dedup = deduplicatePredictions(rawPreds);
    const ent = evaluateEntityLevelPii(doc.gtPii, dedup);
    const strict = evaluatePiiDetection(doc.gtPii, dedup, {
      totalNonPiiTokens: Math.max(1, (doc.wordCount || 100) - doc.gtPii.length),
    });

    entTp += ent.tp; entFp += ent.fp; entFn += ent.fn;
    strTp += strict.tp; strFp += strict.fp; strFn += strict.fn;
    if (doc.gtPii.length === 0) {
      negDocs += 1;
      negCtrlFp += dedup.length;
      if (dedup.length > 0) negDocsWithFp += 1;
    }
    perDoc.push({
      id: doc.id,
      baseDocId: doc.baseDocId,
      gt: doc.gtPii.length,
      tp: ent.tp,
      fp: ent.fp,
      fn: ent.fn,
      strictTp: strict.tp,
      strictFp: strict.fp,
      strictFn: strict.fn,
      latencyMs: latenciesByDocId.get(doc.id) || 0,
    });
  }

  const lats = perDoc.map((d) => d.latencyMs);
  const meanLat = Number((lats.reduce((a, b) => a + b, 0) / Math.max(1, lats.length)).toFixed(4));
  const entityPrf = calcPrf(entTp, entFp, entFn);
  const strictPrf = calcPrf(strTp, strFp, strFn);
  const entityF1Ci95 = clusteredBootstrapF1(perDoc);
  const strictF1Ci95 = clusteredBootstrapF1(
    perDoc.map((r) => ({ ...r, tp: r.strictTp, fp: r.strictFp, fn: r.strictFn }))
  );

  return {
    entityLevel: { ...entityPrf, f1Ci95: entityF1Ci95 },
    strictLevel: { ...strictPrf, f1Ci95: strictF1Ci95 },
    negativeControl: { docs: negDocs, docsWithFp: negDocsWithFp, totalFp: negCtrlFp },
    meanLatencyMs: meanLat,
    perDoc,
  };
}

async function main() {
  ensureDir(OUT_DIR);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-presidio-fair-'));

  try {
    const cached = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
    const docs = cached.documents;

    // Donmus v2 (56dfac3) ve v2.2 (c203c24) motorlarini yukle
    const dirV2 = path.join(tmpDir, 'src_v2');
    const dirV22 = path.join(tmpDir, 'src_v2_2');
    extractFrozenSrc('56dfac3', dirV2);
    extractFrozenSrc('c203c24', dirV22);

    const ocrV2 = await import(pathToFileURL(path.join(dirV2, 'src/engines/ocrEngine.js')).href);
    const piiV2 = await import(pathToFileURL(path.join(dirV2, 'src/engines/piiDetector.js')).href);
    const ocrV22 = await import(pathToFileURL(path.join(dirV22, 'src/engines/ocrEngine.js')).href);
    const piiV22 = await import(pathToFileURL(path.join(dirV22, 'src/engines/piiDetector.js')).href);
    const { evaluatePiiDetection } = await import(pathToFileURL(path.join(dirV22, 'src/utils/piiMetrics.js')).href);

    // Iki ortak dondurulmus OCR metin akisi olustur:
    //   1) ocr_v2 (56dfac3, token korumasiz)
    //   2) ocr_v2_2 (c203c24, PII token korumali)
    const tracks = [
      {
        key: 'common_ocr_v2_2',
        label: 'Ortak Dondurulmuş OCR Girdisi — WasmDoc v2.2 (c203c24, PII Token Korumalı)',
        ocrMod: ocrV22,
      },
      {
        key: 'common_ocr_v2',
        label: 'Ortak Dondurulmuş OCR Girdisi — WasmDoc v2 (56dfac3, Token Korumasız)',
        ocrMod: ocrV2,
      },
    ];

    const trackResults = {};
    const csvRows = [];

    // Ayrica iki OCR akisi arasinda kac fotografta metin farki oldugunu belgeleyelim
    const textByTrack = {};

    for (const tr of tracks) {
      const prepared = docs.map((doc) => {
        const norm = tr.ocrMod.normalizeTesseractBlocks(doc.rawOcrData, doc.ocrW, doc.ocrH, { filterNoise: true });
        return {
          doc,
          ocrText: norm.text,
          ocrObj: {
            pages: [{ pageNumber: 1, width: doc.ocrW, height: doc.ocrH, text: norm.text, words: norm.words, lines: norm.lines }],
          },
        };
      });

      textByTrack[tr.key] = prepared.map((p) => p.ocrText);
      const corpusSha256 = sha256Text(
        JSON.stringify(prepared.map((p) => ({ id: p.doc.id, ocrText: p.ocrText })))
      );

      // 1) Presidio (5 konfigurasyon) — birebir ayni ocrText uzerinde
      const presidioPayload = prepared.map((p) => ({
        id: p.doc.id,
        baseDocId: p.doc.baseDocId,
        ocrText: p.ocrText,
      }));
      const presidioOut = runPresidioOnSharedTexts(presidioPayload, tmpDir);

      const systems = [];
      for (const pCfg of Object.values(presidioOut)) {
        const predMap = new Map(pCfg.perDoc.map((d) => [d.id, d.preds]));
        const latMap = new Map(pCfg.perDoc.map((d) => [d.id, d.latencyMs]));
        const scored = scoreSystemPreds(docs, predMap, latMap, evaluatePiiDetection);
        systems.push({
          id: pCfg.id,
          label: pCfg.label,
          runtime: 'Python Sunucu + spaCy (~401 MB)',
          zeroUpload: false,
          ...scored,
        });
      }

      // 2) WasmDoc v2 PII motoru — birebir ayni OCR girdisi uzerinde (detectPiiInText + detectPiiInOcrResult)
      for (const [wid, wLabel, piiMod] of [
        ['wasmdoc_v2_pii', 'WasmDoc v2 PII Motoru (56dfac3)', piiV2],
        ['wasmdoc_v2_2_pii', 'WasmDoc v2.2 PII Motoru (c203c24)', piiV22],
      ]) {
        const predMap = new Map();
        const latMap = new Map();
        for (const item of prepared) {
          const t0 = performance.now();
          const res = piiMod.detectPiiInOcrResult(item.ocrObj, { includeContextual: true });
          const dt = performance.now() - t0;
          predMap.set(
            item.doc.id,
            (res.findings || []).map((f) => ({ category: f.category, value: f.value }))
          );
          latMap.set(item.doc.id, Number(dt.toFixed(4)));
        }
        const scored = scoreSystemPreds(docs, predMap, latMap, evaluatePiiDetection);
        systems.push({
          id: wid,
          label: wLabel,
          runtime: 'Tarayıcı Wasm/JS (0 B Yükleme)',
          zeroUpload: true,
          ...scored,
        });
      }

      // Yalnizca OCR metni (geometri olmadan) esitlik kontrolu (v2.2)
      const textOnlyPredMap = new Map();
      const textOnlyLatMap = new Map();
      for (const item of prepared) {
        const t0 = performance.now();
        const findings = piiV22.detectPiiInText(item.ocrText, { includeContextual: true }) || [];
        textOnlyLatMap.set(item.doc.id, Number((performance.now() - t0).toFixed(4)));
        textOnlyPredMap.set(
          item.doc.id,
          findings.map((f) => ({ category: f.category, value: f.value }))
        );
      }
      const textOnlyScored = scoreSystemPreds(docs, textOnlyPredMap, textOnlyLatMap, evaluatePiiDetection);

      // Eslestirilmis F1 farki %95 GA (v2.2 vs Presidio TR+Checksum ve v2.2 vs v2)
      const sysV22 = systems.find((s) => s.id === 'wasmdoc_v2_2_pii');
      const sysV2 = systems.find((s) => s.id === 'wasmdoc_v2_pii');
      const sysPresChk = systems.find((s) => s.id === 'presidio_tr_regex_checksum');
      const pairedDiffs = {
        v22_minus_presidio_tr_checksum: {
          entityF1: pairedClusteredBootstrapDiff(sysV22.perDoc, sysPresChk.perDoc, 'tp', 'fp', 'fn'),
          strictF1: pairedClusteredBootstrapDiff(sysV22.perDoc, sysPresChk.perDoc, 'strictTp', 'strictFp', 'strictFn'),
        },
        v22_minus_v2: {
          entityF1: pairedClusteredBootstrapDiff(sysV22.perDoc, sysV2.perDoc, 'tp', 'fp', 'fn'),
          strictF1: pairedClusteredBootstrapDiff(sysV22.perDoc, sysV2.perDoc, 'strictTp', 'strictFp', 'strictFn'),
        },
      };

      trackResults[tr.key] = {
        label: tr.label,
        sharedOcrCorpusSha256: corpusSha256,
        totalPhotos: docs.length,
        positivePhotos: docs.filter((d) => d.gtPii.length > 0).length,
        negativePhotos: docs.filter((d) => d.gtPii.length === 0).length,
        totalGtEntities: docs.reduce((s, d) => s + d.gtPii.length, 0),
        v22TextOnlyParity: {
          textOnlyEntity: textOnlyScored.entityLevel,
          matchesWithGeometry:
            textOnlyScored.entityLevel.tp === sysV22.entityLevel.tp &&
            textOnlyScored.entityLevel.fp === sysV22.entityLevel.fp &&
            textOnlyScored.entityLevel.fn === sysV22.entityLevel.fn,
        },
        pairedDiffs,
        systems,
      };

      for (const s of systems) {
        csvRows.push({
          track: tr.key,
          sharedOcrSha256: corpusSha256.slice(0, 16),
          systemId: s.id,
          label: s.label,
          zeroUpload: s.zeroUpload,
          tp: s.entityLevel.tp,
          fp: s.entityLevel.fp,
          fn: s.entityLevel.fn,
          precisionPct: s.entityLevel.precisionPct,
          recallPct: s.entityLevel.recallPct,
          entityF1Pct: s.entityLevel.f1Pct,
          entityF1CiLow: s.entityLevel.f1Ci95[0],
          entityF1CiHigh: s.entityLevel.f1Ci95[1],
          strictF1Pct: s.strictLevel.f1Pct,
          negCtrlFp: s.negativeControl.totalFp,
          meanLatencyMs: s.meanLatencyMs,
        });
      }
    }

    // Iki OCR akisi arasindaki tam metin fark sayisi
    let differingPhotosV2vsV22 = 0;
    for (let i = 0; i < docs.length; i += 1) {
      if (textByTrack.common_ocr_v2[i] !== textByTrack.common_ocr_v2_2[i]) {
        differingPhotosV2vsV22 += 1;
      }
    }

    // Deney 4B: Uctan uca ayristirma (OCR katkisi vs PII motoru katkisi)
    const getSys = (trackKey, sysId) => trackResults[trackKey].systems.find((s) => s.id === sysId);
    const endToEndDecomposition = {
      v2_ocr_plus_v2_pii: getSys('common_ocr_v2', 'wasmdoc_v2_pii').entityLevel,
      v2_ocr_plus_v22_pii: getSys('common_ocr_v2', 'wasmdoc_v2_2_pii').entityLevel,
      v22_ocr_plus_v2_pii: getSys('common_ocr_v2_2', 'wasmdoc_v2_pii').entityLevel,
      v22_ocr_plus_v22_pii: getSys('common_ocr_v2_2', 'wasmdoc_v2_2_pii').entityLevel,
      v2_ocr_presidio_tr_checksum: getSys('common_ocr_v2', 'presidio_tr_regex_checksum').entityLevel,
      v22_ocr_presidio_tr_checksum: getSys('common_ocr_v2_2', 'presidio_tr_regex_checksum').entityLevel,
      differingPhotosBetweenV2AndV22Ocr: differingPhotosV2vsV22,
    };

    const report = {
      generatedAt: new Date().toISOString(),
      gitCommit: getGitCommitHash(),
      frozenCommits: { v2: '56dfac3', v2_2: 'c203c24' },
      bootstrap: { iterations: BOOTSTRAP_B, seed: SEED, clusterUnit: 'baseDocId (11 temel belge)' },
      tracks: trackResults,
      endToEndDecomposition,
    };

    fs.writeFileSync(path.join(OUT_DIR, 'presidio_fair_common_ocr.json'), JSON.stringify(report, null, 2), 'utf8');
    writeCsv(path.join(OUT_DIR, 'presidio_fair_common_ocr.csv'), Object.keys(csvRows[0]), csvRows);

    const md = [];
    md.push('# Adil Presidio vs WasmDoc Karşılaştırması (Ortak Dondurulmuş OCR Girdisi + Uçtan Uca Ayrıştırma)');
    md.push('');
    md.push(`- **Veri Kümesi:** iPhone 13 — 22 Fiziksel Fotoğraf (11 temel belge kümeli bootstrap %95 GA, \`B = ${BOOTSTRAP_B}\`, \`122\` sentetik PII, \`4\` negatif kontrol).`);
    md.push(`- **Metodolojik Ayrım:** \`v2\` (\`56dfac3\`) ve \`v2.2\` (\`c203c24\`) OCR çıktıları \`${differingPhotosV2vsV22}/22\` fotoğrafta PII token koruması nedeniyle farklılaştığından, tüm sistemler **her iki dondurulmuş ortak OCR metin kümesi üzerinde ayrı ayrı** değerlendirilmiştir.`);
    md.push('');

    for (const tr of tracks) {
      const t = trackResults[tr.key];
      md.push(`## ${t.label}`);
      md.push(`- **Ortak OCR Metinleri SHA-256:** \`${t.sharedOcrCorpusSha256}\``);
      md.push('');
      md.push('| Sistem | TP / FP / FN | Prec (%) | Rec (%) | Esnek F1 (%95 GA) | Katı F1 (%) | Neg. Kontrol FP | Ort. Süre (ms) |');
      md.push('|---|---:|---:|---:|---|---:|---:|---:|');
      for (const s of t.systems) {
        md.push(
          `| ${s.label} | ${s.entityLevel.tp}/${s.entityLevel.fp}/${s.entityLevel.fn} | ${s.entityLevel.precisionPct} | ${s.entityLevel.recallPct} | **${s.entityLevel.f1Pct}** [${s.entityLevel.f1Ci95[0]}, ${s.entityLevel.f1Ci95[1]}] | ${s.strictLevel.f1Pct} | ${s.negativeControl.totalFp} (${s.negativeControl.docsWithFp}/${s.negativeControl.docs}) | ${s.meanLatencyMs} |`
        );
      }
      md.push('');
      const pd = t.pairedDiffs;
      md.push(`**Eşleştirilmiş F1 Farkı (%95 GA, 11 temel belge kümeli, B = ${BOOTSTRAP_B}):**`);
      md.push(`- \`v2.2 − Presidio TR+Checksum\`: Esnek F1 **${pd.v22_minus_presidio_tr_checksum.entityF1.deltaPctPt > 0 ? '+' : ''}${pd.v22_minus_presidio_tr_checksum.entityF1.deltaPctPt} p** \`[${pd.v22_minus_presidio_tr_checksum.entityF1.ci95[0]}, ${pd.v22_minus_presidio_tr_checksum.entityF1.ci95[1]}]\` · Katı F1 **${pd.v22_minus_presidio_tr_checksum.strictF1.deltaPctPt > 0 ? '+' : ''}${pd.v22_minus_presidio_tr_checksum.strictF1.deltaPctPt} p** \`[${pd.v22_minus_presidio_tr_checksum.strictF1.ci95[0]}, ${pd.v22_minus_presidio_tr_checksum.strictF1.ci95[1]}]\` (sıfırı içerir: ${pd.v22_minus_presidio_tr_checksum.strictF1.includesZero})`);
      md.push(`- \`v2.2 − v2\`: Esnek F1 **${pd.v22_minus_v2.entityF1.deltaPctPt > 0 ? '+' : ''}${pd.v22_minus_v2.entityF1.deltaPctPt} p** \`[${pd.v22_minus_v2.entityF1.ci95[0]}, ${pd.v22_minus_v2.entityF1.ci95[1]}]\` · Katı F1 **${pd.v22_minus_v2.strictF1.deltaPctPt > 0 ? '+' : ''}${pd.v22_minus_v2.strictF1.deltaPctPt} p** \`[${pd.v22_minus_v2.strictF1.ci95[0]}, ${pd.v22_minus_v2.strictF1.ci95[1]}]\` (sıfırı içerir: ${pd.v22_minus_v2.strictF1.includesZero})`);
      md.push(`- \`v2.2\` Yalnızca OCR metni (geometrisiz) paritesi: \`${t.v22TextOnlyParity.textOnlyEntity.tp}/${t.v22TextOnlyParity.textOnlyEntity.fp}/${t.v22TextOnlyParity.textOnlyEntity.fn}\` (geometrili sonuçla birebir eşleşme: \`${t.v22TextOnlyParity.matchesWithGeometry}\`)`);
      md.push('');
    }

    md.push('## Deney 4B — OCR Token Koruması vs PII Motoru Katkı Ayrıştırması');
    md.push('');
    md.push('| İşlem Hattı (OCR + PII) | TP / FP / FN | Esnek F1 (%) |');
    md.push('|---|---:|---:|');
    md.push(`| v2 OCR + Presidio (TR Regex + Checksum) | ${endToEndDecomposition.v2_ocr_presidio_tr_checksum.tp}/${endToEndDecomposition.v2_ocr_presidio_tr_checksum.fp}/${endToEndDecomposition.v2_ocr_presidio_tr_checksum.fn} | ${endToEndDecomposition.v2_ocr_presidio_tr_checksum.f1Pct} |`);
    md.push(`| v2.2 OCR + Presidio (TR Regex + Checksum) | ${endToEndDecomposition.v22_ocr_presidio_tr_checksum.tp}/${endToEndDecomposition.v22_ocr_presidio_tr_checksum.fp}/${endToEndDecomposition.v22_ocr_presidio_tr_checksum.fn} | ${endToEndDecomposition.v22_ocr_presidio_tr_checksum.f1Pct} |`);
    md.push(`| v2 OCR + WasmDoc v2 PII (Tam v2) | ${endToEndDecomposition.v2_ocr_plus_v2_pii.tp}/${endToEndDecomposition.v2_ocr_plus_v2_pii.fp}/${endToEndDecomposition.v2_ocr_plus_v2_pii.fn} | ${endToEndDecomposition.v2_ocr_plus_v2_pii.f1Pct} |`);
    md.push(`| v2 OCR + WasmDoc v2.2 PII (Yalnız PII Yükseltmesi) | ${endToEndDecomposition.v2_ocr_plus_v22_pii.tp}/${endToEndDecomposition.v2_ocr_plus_v22_pii.fp}/${endToEndDecomposition.v2_ocr_plus_v22_pii.fn} | ${endToEndDecomposition.v2_ocr_plus_v22_pii.f1Pct} |`);
    md.push(`| v2.2 OCR + WasmDoc v2 PII (Yalnız OCR Token Koruması) | ${endToEndDecomposition.v22_ocr_plus_v2_pii.tp}/${endToEndDecomposition.v22_ocr_plus_v2_pii.fp}/${endToEndDecomposition.v22_ocr_plus_v2_pii.fn} | ${endToEndDecomposition.v22_ocr_plus_v2_pii.f1Pct} |`);
    md.push(`| **v2.2 OCR + WasmDoc v2.2 PII (Tam v2.2)** | ${endToEndDecomposition.v22_ocr_plus_v22_pii.tp}/${endToEndDecomposition.v22_ocr_plus_v22_pii.fp}/${endToEndDecomposition.v22_ocr_plus_v22_pii.fn} | **${endToEndDecomposition.v22_ocr_plus_v22_pii.f1Pct}** |`);
    md.push('');

    fs.writeFileSync(path.join(OUT_DIR, 'presidio_fair_common_ocr.md'), `${md.join('\n')}\n`, 'utf8');
    console.log(`Adil ortak-OCR Presidio karşılaştırması tamamlandı -> ${OUT_DIR}/presidio_fair_common_ocr.md`);
    console.log('Ayrıştırma özeti:', JSON.stringify(endToEndDecomposition, null, 2));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
