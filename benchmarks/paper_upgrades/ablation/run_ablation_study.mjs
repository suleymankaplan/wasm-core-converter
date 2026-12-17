import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import {
  EXTERNAL_DIR,
  REPO_ROOT,
  computeBowMetrics,
  computeNormalizedCornerError,
  computeQuadIoU,
  computeStats,
  decodeImageRgba,
  encodeRgbaToPng,
  ensureDir,
  getGitCommitHash,
  getImageDimensions,
  importRepoModule,
  loadLocalOpenCv,
  resizeImageFileToPng,
  writeCsv,
} from '../../step1/common.mjs';
import { detectDocumentQuadAblated } from './corner_ablation_engine.mjs';
import { normalizeTesseractBlocksAblated } from './ocr_filter_ablation_engine.mjs';

const require = createRequire(path.join(REPO_ROOT, 'package.json'));
const { createWorker } = require('tesseract.js');

const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { computeOcrProcessingDimensions, normalizeTesseractBlocks } = await importRepoModule(
  'src/engines/ocrEngine.js'
);
const { detectPiiInText } = await importRepoModule('src/engines/piiDetector.js');
const { evaluateOcrAccuracy } = await importRepoModule('src/utils/ocrMetrics.js');
const { DEFAULT_MAX_SCAN_EDGE, DEFAULT_SAFETY_SHRINK, orderQuadCorners } = await importRepoModule(
  'src/utils/scanGeometry.js'
);

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/ablation');
const NATIVE_PY = fs.existsSync('/tmp/wasmdoc-bench-venv/bin/python')
  ? '/tmp/wasmdoc-bench-venv/bin/python'
  : 'python3';

function computeMidvSequenceClusters(midvDir, midvAnn) {
  const py = `
import json, os, sys
import numpy as np
from PIL import Image

midv_dir, ids = sys.argv[1], json.loads(sys.argv[2])
hists = []
for mid in ids:
    im = Image.open(os.path.join(midv_dir, "images", f"{mid}.jpg")).convert("RGB").resize((64, 64))
    arr = np.asarray(im, dtype=np.float32)
    h = np.concatenate([np.histogram(arr[:, :, c], bins=16, range=(0, 256))[0] for c in range(3)])
    h = h / (np.linalg.norm(h) + 1e-9)
    hists.append(h)

cluster_map = {}
cid = 1
for i, mid in enumerate(ids):
    if i > 0 and float(np.dot(hists[i - 1], hists[i])) < 0.90:
        cid += 1
    cluster_map[mid] = f"C{cid:02d}"
print(json.dumps(cluster_map))
`;
  const ids = midvAnn.map((x) => x.id);
  return JSON.parse(execFileSync(NATIVE_PY, ['-c', py, midvDir, JSON.stringify(ids)], { encoding: 'utf8' }));
}

async function safeTerminateWorker(worker) {
  if (!worker) return;
  await Promise.race([
    worker.terminate().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
}

// === 1. KÖŞE TESPİTİ ABLASYON KONFİGÜRASYONLARI ===
const CORNER_VARIANTS = [
  {
    id: 'vanilla_opencv',
    group: 'baseline',
    label: 'Vanilla OpenCV (Taban)',
    description: 'GaussianBlur(5x5) + Canny(75/200) + RETR_LIST + top-5 approxPolyDP(0.02*peri), yedek=tam çerçeve',
    flags: {
      mode: 'vanilla_opencv',
      flatScanMode: 'none',
      useChromaticity: false,
      useConvexHull: false,
      useAreaCenterPrior: false,
    },
  },
  {
    id: 'v1_base',
    group: 'stepwise',
    label: 'WasmDoc v1 Taban',
    description: 'v2 eklemeleri öncesi orijinal WasmDoc v1 (commit 1905266): Canny + BorderContrast + HSV + Görsel Kanıt + v1 Flat-Scan',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'v1',
      useChromaticity: false,
      useConvexHull: false,
      useAreaCenterPrior: false,
    },
  },
  {
    id: 'v1_plus_flat_v2',
    group: 'stepwise',
    label: 'v1 + v2 Düz Tarama Koruması',
    description: 'Adım +1: v1 tabanına yalnızca v2 düz tarama koruması (%1 kenar atlama + monokrom kolu) ekli',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'v2',
      useChromaticity: false,
      useConvexHull: false,
      useAreaCenterPrior: false,
    },
  },
  {
    id: 'v1_plus_flat_v2_chroma',
    group: 'stepwise',
    label: 'v1 + v2 Düz Tarama + Kromatiklik',
    description: 'Adım +2: v1 + v2 düz tarama koruması + gölge-değişmez kromatiklik kanalı',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'v2',
      useChromaticity: true,
      useConvexHull: false,
      useAreaCenterPrior: false,
    },
  },
  {
    id: 'v2_no_area_center_prior',
    group: 'stepwise_and_loo',
    label: 'v2 − Alan/Merkez Önseli (Adım +3)',
    description: 'Adım +3 / Bırak-Bir-Çıkar: v1 + v2 düz tarama + kromatiklik + convexHull (v2 alan üssü 0.30 ve küçük kenar-dışı cezası kapalı)',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'v2',
      useChromaticity: true,
      useConvexHull: true,
      useAreaCenterPrior: false,
    },
  },
  {
    id: 'v2_no_chromaticity',
    group: 'leave_one_out',
    label: 'v2 − Gölge-Değişmez Kromatiklik',
    description: 'Bırak-Bir-Çıkar: Tam WasmDoc v2 boru hattından gölge-değişmez kromatiklik kanalı çıkarılmış',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'v2',
      useChromaticity: false,
      useConvexHull: true,
      useAreaCenterPrior: true,
    },
  },
  {
    id: 'v2_no_convex_hull',
    group: 'leave_one_out',
    label: 'v2 − ConvexHull Köşe Tamamlama',
    description: 'Bırak-Bir-Çıkar: Tam WasmDoc v2 boru hattından convexHull köşe tamamlama çıkarılmış',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'v2',
      useChromaticity: true,
      useConvexHull: false,
      useAreaCenterPrior: true,
    },
  },
  {
    id: 'v2_no_flat_scan_guard',
    group: 'leave_one_out',
    label: 'v2 − Düz Tarama Koruması (Kapalı)',
    description: 'Bırak-Bir-Çıkar: Tam WasmDoc v2 boru hattından düz tarama koruması tamamen kapatılmış',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'none',
      useChromaticity: true,
      useConvexHull: true,
      useAreaCenterPrior: true,
    },
  },
  {
    id: 'v2_flat_scan_v1_only',
    group: 'leave_one_out',
    label: 'v2 (Yalnızca v1 Düz Tarama Koruması)',
    description: 'Bırak-Bir-Çıkar: Tam WasmDoc v2 ancak düz tarama koruması v1 eşiklerine (monokrom kolsuz) geri alınmış',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'v1',
      useChromaticity: true,
      useConvexHull: true,
      useAreaCenterPrior: true,
    },
  },
  {
    id: 'full_v2',
    group: 'full',
    label: 'Tam WasmDoc v2',
    description: 'Tüm bileşenler etkin (v2 düz tarama + kromatiklik + convexHull + alan/merkez önseli)',
    flags: {
      mode: 'wasmdoc',
      flatScanMode: 'v2',
      useChromaticity: true,
      useConvexHull: true,
      useAreaCenterPrior: true,
    },
  },
];

// === 2. OCR GÜRÜLTÜ / HALÜSİNASYON FİLTRESİ ABLASYON KONFİGÜRASYONLARI ===
const OCR_FILTER_VARIANTS = [
  {
    id: 'no_filter',
    group: 'baseline',
    label: 'OCR Filtresi Yok (Ham Tesseract)',
    description: 'Tüm v2 OCR son-filtre kuralları kapalı (v1 davranışı)',
    flags: {
      symbolFilter: false,
      lineBboxFilter: false,
      shortSpeckleFilter: false,
      lowConfHallucinationFilter: false,
      noiseLineFilter: false,
    },
  },
  {
    id: 'v2_no_symbol_filter',
    group: 'leave_one_out',
    label: 'v2 − Saf Sembol/Çizgi Filtresi',
    description: 'Kural 1 (saf noktalama/tablo çizgisi token filtresi) çıkarılmış',
    flags: {
      symbolFilter: false,
      lineBboxFilter: true,
      shortSpeckleFilter: true,
      lowConfHallucinationFilter: true,
      noiseLineFilter: true,
    },
  },
  {
    id: 'v2_no_line_bbox_filter',
    group: 'leave_one_out',
    label: 'v2 − İnce Çizgi BBox Filtresi',
    description: 'Kural 2 (aşırı ince/uzun çizgi bbox oran filtresi) çıkarılmış',
    flags: {
      symbolFilter: true,
      lineBboxFilter: false,
      shortSpeckleFilter: true,
      lowConfHallucinationFilter: true,
      noiseLineFilter: true,
    },
  },
  {
    id: 'v2_no_short_speckle_filter',
    group: 'leave_one_out',
    label: 'v2 − Kısa Yazıcı Beneği Filtresi',
    description: 'Kural 3 (1-2 karakterli düşük güvenli benek filtresi) çıkarılmış',
    flags: {
      symbolFilter: true,
      lineBboxFilter: true,
      shortSpeckleFilter: false,
      lowConfHallucinationFilter: true,
      noiseLineFilter: true,
    },
  },
  {
    id: 'v2_no_low_conf_filter',
    group: 'leave_one_out',
    label: 'v2 − Düşük Güven Halüsinasyon Filtresi',
    description: 'Kural 4 (<=4 karakter conf<32 ve genel conf<18 halüsinasyon filtresi) çıkarılmış',
    flags: {
      symbolFilter: true,
      lineBboxFilter: true,
      shortSpeckleFilter: true,
      lowConfHallucinationFilter: false,
      noiseLineFilter: true,
    },
  },
  {
    id: 'v2_no_noise_line_filter',
    group: 'leave_one_out',
    label: 'v2 − Gürültü Satırı Filtresi',
    description: 'Kural 5 (isLikelyOcrNoiseLine — sağlam kelimesiz düşük güvenli satır filtresi) çıkarılmış',
    flags: {
      symbolFilter: true,
      lineBboxFilter: true,
      shortSpeckleFilter: true,
      lowConfHallucinationFilter: true,
      noiseLineFilter: false,
    },
  },
  {
    id: 'full_v2',
    group: 'full_legacy',
    label: 'Tam WasmDoc v2 OCR Filtresi (Token Korumasız)',
    description: 'Tüm 5 OCR gürültü/halüsinasyon alt-filtresi etkin (v2, commit 56dfac3 eşdeğeri)',
    flags: {
      symbolFilter: true,
      lineBboxFilter: true,
      shortSpeckleFilter: true,
      lowConfHallucinationFilter: true,
      noiseLineFilter: true,
      piiTokenProtection: false,
    },
  },
  {
    id: 'full_v2_2',
    group: 'full',
    label: 'Tam WasmDoc v2.2 OCR Filtresi (+ PII Token Koruması)',
    description: 'Tüm 5 OCR alt-filtresi + v2.1/v2.2 PII aday token koruması (donmuş c203c24 paritesi)',
    flags: {
      symbolFilter: true,
      lineBboxFilter: true,
      shortSpeckleFilter: true,
      lowConfHallucinationFilter: true,
      noiseLineFilter: true,
      piiTokenProtection: true,
    },
  },
];

// === YARDIMCI FONKSİYONLAR (run_v2_ablation.mjs ile birebir uyumlu) ===
function computeMidvMaskMetricsBatch(items) {
  const py = `
import sys, json
import numpy as np
from PIL import Image, ImageDraw
out = []
cache = {}
for it in json.loads(sys.stdin.read()):
    mp = it["maskPath"]
    if mp not in cache:
        gt = np.array(Image.open(mp).convert("L")) > 127
        border_touch = bool(gt[0, :].any() or gt[-1, :].any() or gt[:, 0].any() or gt[:, -1].any())
        cache[mp] = (gt, border_touch)
    gt, border_touch = cache[mp]
    h, w = gt.shape
    pred_im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(pred_im).polygon([(float(p["x"]), float(p["y"])) for p in it["corners"]], fill=255)
    pred = np.array(pred_im) > 127
    inter = int(np.logical_and(gt, pred).sum())
    union = int(np.logical_or(gt, pred).sum())
    iou = (inter / union) if union > 0 else 0.0
    out.append({"variantId": it["variantId"], "id": it["id"], "maskIoU": round(iou, 4), "partialBorderTouch": border_touch})
print(json.dumps(out))
`;
  const res = execFileSync(NATIVE_PY, ['-c', py], {
    input: JSON.stringify(items),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(res);
}

function summarizeIoU(vals) {
  return {
    count: vals.length,
    mean: computeStats(vals, 4).mean,
    median: computeStats(vals, 4).median,
    pass80Pct: Number(((vals.filter((v) => v >= 0.8).length / vals.length) * 100).toFixed(1)),
    pass85Pct: Number(((vals.filter((v) => v >= 0.85).length / vals.length) * 100).toFixed(1)),
    pass90Pct: Number(((vals.filter((v) => v >= 0.9).length / vals.length) * 100).toFixed(1)),
  };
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

function normalizeSub(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function computeSroieEntityRecall(entities, hypText) {
  const normHyp = normalizeSub(hypText);
  const fields = ['company', 'date', 'address', 'total'];
  let found = 0;
  let total = 0;
  for (const k of fields) {
    const v = entities?.[k];
    if (!v) continue;
    total += 1;
    if (normHyp.includes(normalizeSub(v))) found += 1;
  }
  return total ? Number(((found / total) * 100).toFixed(1)) : 100;
}

function decodeHtmlToPlainText(fragment) {
  return String(fragment || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|h1|h2|h3|tr|section)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, '  ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function loadRealCameraGroundTruth() {
  const originalsDir = path.join(EXTERNAL_DIR, 'real_camera/originals');
  const html = fs.readFileSync(path.join(originalsDir, 'wasmdoc_baski_10_sayfa.html'), 'utf8');
  const gtJson = JSON.parse(
    fs.readFileSync(path.join(originalsDir, 'ground_truth_10_sayfa.json'), 'utf8')
  );
  const sections = [...html.matchAll(/<section class="page">([\s\S]*?)<\/section>/g)].map((m) => m[1]);
  const map = new Map();
  for (let i = 0; i < 9; i += 1) {
    const key = `P${String(i + 1).padStart(2, '0')}`;
    const pageMeta = gtJson.pages[i];
    map.set(key, {
      key,
      pageId: pageMeta.id,
      text: decodeHtmlToPlainText(sections[i] || ''),
      pii: pageMeta.pii.map((e) => ({ category: e.type, value: e.value })),
      hardNegatives: pageMeta.hard_negatives || [],
    });
  }
  const page10Html = sections[9] || '';
  const cardsHtml = [...page10Html.matchAll(/<div class="id-card[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/g)].map(
    (m) => m[0]
  );
  const page10Meta = gtJson.pages[9];
  map.set('P10A', {
    key: 'P10A',
    pageId: 'P10A_kart_lacivert',
    text: decodeHtmlToPlainText(cardsHtml[0] || ''),
    pii: page10Meta.pii.slice(0, 5).map((e) => ({ category: e.type, value: e.value })),
    hardNegatives: page10Meta.hard_negatives || [],
  });
  map.set('P10B', {
    key: 'P10B',
    pageId: 'P10B_kart_yesil',
    text: decodeHtmlToPlainText(cardsHtml[1] || ''),
    pii: page10Meta.pii.slice(5).map((e) => ({ category: e.type, value: e.value })),
    hardNegatives: page10Meta.hard_negatives || [],
  });
  return map;
}

function normalizeForEntityMatch(category, value) {
  const s = String(value || '').toLocaleLowerCase('tr-TR').trim();
  if (['TCKN', 'VKN', 'CREDIT_CARD', 'IBAN'].includes(category)) {
    return s.replace(/[^a-z0-9]/g, '');
  }
  if (category === 'PHONE') {
    const digits = s.replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : digits;
  }
  if (category === 'EMAIL') {
    return s.replace(/[^a-z0-9.]/g, '');
  }
  return s.replace(/\s+/g, ' ');
}

function deduplicatePredictions(preds) {
  const seen = new Set();
  const unique = [];
  for (const p of preds) {
    const key = `${p.category}::${normalizeForEntityMatch(p.category, p.value)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(p);
    }
  }
  return unique;
}

function evaluateEntityLevelPii(gtList, predList) {
  const matchedGt = new Set();
  const matchedPred = new Set();

  const isEntityMatch = (g, p) => {
    if (g.category !== p.category) return false;
    const ng = normalizeForEntityMatch(g.category, g.value);
    const np = normalizeForEntityMatch(p.category, p.value);
    if (!ng || !np) return false;
    if (ng === np) return true;
    if (g.category === 'EMAIL') {
      const [gLocal, gDom] = String(g.value).toLowerCase().split('@');
      const pLower = String(p.value).toLowerCase();
      return Boolean(gLocal && gDom && pLower.includes(gLocal.slice(0, 5)) && pLower.includes(gDom));
    }
    if (g.category === 'ADDRESS' || g.category === 'PERSON') {
      const gToks = ng.split(' ').filter((t) => t.length >= 2);
      const pToks = np.split(' ').filter((t) => t.length >= 2);
      if (!gToks.length || !pToks.length) return false;
      const hit = gToks.filter((t) => pToks.includes(t)).length;
      return hit / gToks.length >= 0.65;
    }
    if (g.category === 'IBAN' || g.category === 'TCKN') {
      const normOcr = (x) => x.replace(/o/g, '0').replace(/[il|]/g, '1');
      if (normOcr(ng) === normOcr(np)) return true;
    }
    return ng.includes(np) || np.includes(ng);
  };

  for (let pi = 0; pi < predList.length; pi += 1) {
    for (let gi = 0; gi < gtList.length; gi += 1) {
      if (matchedGt.has(gi)) continue;
      if (isEntityMatch(gtList[gi], predList[pi])) {
        matchedGt.add(gi);
        matchedPred.add(pi);
        break;
      }
    }
  }

  const tp = matchedGt.size;
  const fp = predList.length - matchedPred.size;
  const fn = gtList.length - matchedGt.size;
  return { tp, fp, fn };
}

function calcPrf(tp, fp, fn) {
  const p = tp + fp > 0 ? tp / (tp + fp) : 1;
  const r = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
  return {
    tp,
    fp,
    fn,
    precisionPct: Number((p * 100).toFixed(2)),
    recallPct: Number((r * 100).toFixed(2)),
    f1Pct: Number((f1 * 100).toFixed(2)),
  };
}

// === ANA ÇALIŞTIRMA ===
ensureDir(OUT_DIR);
const cv = await loadLocalOpenCv();
const t0All = performance.now();

console.log('=== BÖLÜM 1: KÖŞE TESPİTİ MODÜL ABLASYONU (158 GERÇEK GÖRSEL × 10 KONFİGÜRASYON) ===');

const cornerState = new Map();
for (const v of CORNER_VARIANTS) {
  cornerState.set(v.id, {
    dsIous: [],
    dsNces: [],
    dsMethods: {},
    dsTimesMs: [],
    midvMethods: {},
    midvTimesMs: [],
    funsdIous: [],
    funsdFlat: 0,
    funsdOver85: 0,
    funsdMethods: {},
    funsdTimesMs: [],
  });
}

let srcParityMismatchesCorner = 0;
const cornerPerDocRows = [];

// 1A) DocScanner 48
console.log('  1A) DocScanner 48 görsel işleniyor...');
const dsDir = path.join(EXTERNAL_DIR, 'docscanner');
const dsAnn = JSON.parse(fs.readFileSync(path.join(dsDir, 'annotations.json'), 'utf8'));
for (const item of dsAnn) {
  const { width, height, rgba } = decodeImageRgba(
    path.join(dsDir, 'images', `${item.id}.jpg`),
    DEFAULT_MAX_SCAN_EDGE
  );
  const sx = width / item.width;
  const sy = height / item.height;
  const gt = orderQuadCorners(item.corners.map(([x, y]) => ({ x: x * sx, y: y * sy })));

  // Doğrudan src/engines/opencvScanCore.js referans kontrolü
  const srcRef = detectDocumentQuadCv(cv, { rgba, width, height });
  const srcRefIou = Number(computeQuadIoU(orderQuadCorners(srcRef.corners), gt).toFixed(4));

  for (const v of CORNER_VARIANTS) {
    const st = cornerState.get(v.id);
    const t0 = performance.now();
    const det = detectDocumentQuadAblated(cv, { rgba, width, height }, v.flags);
    const elapsed = performance.now() - t0;
    const pred = orderQuadCorners(det.corners);
    const iou = Number(computeQuadIoU(pred, gt).toFixed(4));
    const nce = Number(computeNormalizedCornerError(pred, gt, width, height).toFixed(2));
    st.dsIous.push(iou);
    st.dsNces.push(nce);
    st.dsMethods[det.method] = (st.dsMethods[det.method] || 0) + 1;
    st.dsTimesMs.push(elapsed);
    cornerPerDocRows.push({
      dataset: 'docscanner48',
      id: item.id,
      cluster_id: item.id,
      subset: 'all',
      variant_id: v.id,
      iou,
      nce_pct: nce,
      pass80: iou >= 0.8 ? 1 : 0,
      pass85: iou >= 0.85 ? 1 : 0,
      pass90: iou >= 0.9 ? 1 : 0,
      flat_detected: det.method === 'flat_document' ? 1 : 0,
      over_cropped_lt85: iou < 0.85 ? 1 : 0,
      method: det.method,
      latency_ms: Number(elapsed.toFixed(2)),
    });
    if (v.id === 'full_v2' && (Math.abs(iou - srcRefIou) > 1e-6 || det.method !== srcRef.method)) {
      srcParityMismatchesCorner += 1;
    }
  }
}

// 1B) MIDV-500 60
console.log('  1B) MIDV-500 60 görsel işleniyor...');
const midvDir = path.join(EXTERNAL_DIR, 'midv500');
const midvAnn = JSON.parse(fs.readFileSync(path.join(midvDir, 'annotations.json'), 'utf8'));
const midvClusterMap = computeMidvSequenceClusters(midvDir, midvAnn);
const midvBatchItems = [];
const midvMetaMap = new Map();

for (const item of midvAnn) {
  const { width, height, rgba } = decodeImageRgba(path.join(midvDir, 'images', `${item.id}.jpg`));
  const maskPath = path.join(midvDir, 'masks', `${item.id}.png`);
  const srcRef = detectDocumentQuadCv(cv, { rgba, width, height });

  for (const v of CORNER_VARIANTS) {
    const st = cornerState.get(v.id);
    const t0 = performance.now();
    const det = detectDocumentQuadAblated(cv, { rgba, width, height }, v.flags);
    const elapsed = performance.now() - t0;
    const pred = orderQuadCorners(det.corners);
    st.midvMethods[det.method] = (st.midvMethods[det.method] || 0) + 1;
    st.midvTimesMs.push(elapsed);
    midvMetaMap.set(`${v.id}::${item.id}`, { method: det.method, latencyMs: Number(elapsed.toFixed(2)) });
    midvBatchItems.push({
      variantId: v.id,
      id: item.id,
      maskPath,
      corners: pred,
    });
    if (v.id === 'full_v2' && det.method !== srcRef.method) {
      srcParityMismatchesCorner += 1;
    }
  }
}

console.log('      MIDV-500 maske IoU toplu hesaplanıyor...');
const midvBatchResults = computeMidvMaskMetricsBatch(midvBatchItems);
const midvByVariant = new Map();
for (const r of midvBatchResults) {
  if (!midvByVariant.has(r.variantId)) midvByVariant.set(r.variantId, []);
  midvByVariant.get(r.variantId).push(r);
  const meta = midvMetaMap.get(`${r.variantId}::${r.id}`) || { method: '', latencyMs: 0 };
  cornerPerDocRows.push({
    dataset: 'midv500_60',
    id: r.id,
    cluster_id: midvClusterMap[r.id] || r.id,
    subset: r.partialBorderTouch ? 'partial_border' : 'full_in_frame',
    variant_id: r.variantId,
    iou: r.maskIoU,
    nce_pct: '',
    pass80: r.maskIoU >= 0.8 ? 1 : 0,
    pass85: r.maskIoU >= 0.85 ? 1 : 0,
    pass90: r.maskIoU >= 0.9 ? 1 : 0,
    flat_detected: meta.method === 'flat_document' ? 1 : 0,
    over_cropped_lt85: r.maskIoU < 0.85 ? 1 : 0,
    method: meta.method,
    latency_ms: meta.latencyMs,
  });
}

// 1C) FUNSD 50
console.log('  1C) FUNSD 50 düz tarama görseli işleniyor...');
const funsdImgDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/images');
const funsdFiles = fs.readdirSync(funsdImgDir).filter((f) => f.endsWith('.png')).sort();

for (const fname of funsdFiles) {
  const docId = fname.replace(/\.png$/i, '');
  const { width, height, rgba } = decodeImageRgba(path.join(funsdImgDir, fname), DEFAULT_MAX_SCAN_EDGE);
  const gt = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const srcRef = detectDocumentQuadCv(cv, { rgba, width, height });

  for (const v of CORNER_VARIANTS) {
    const st = cornerState.get(v.id);
    const t0 = performance.now();
    const det = detectDocumentQuadAblated(cv, { rgba, width, height }, v.flags);
    const elapsed = performance.now() - t0;
    const pred = orderQuadCorners(det.corners);
    const iou = Number(computeQuadIoU(pred, gt).toFixed(4));
    st.funsdIous.push(iou);
    if (det.method === 'flat_document') st.funsdFlat += 1;
    if (iou < 0.85) st.funsdOver85 += 1;
    st.funsdMethods[det.method] = (st.funsdMethods[det.method] || 0) + 1;
    st.funsdTimesMs.push(elapsed);
    cornerPerDocRows.push({
      dataset: 'funsd50',
      id: docId,
      cluster_id: docId,
      subset: 'flat_scan',
      variant_id: v.id,
      iou,
      nce_pct: '',
      pass80: iou >= 0.8 ? 1 : 0,
      pass85: iou >= 0.85 ? 1 : 0,
      pass90: iou >= 0.9 ? 1 : 0,
      flat_detected: det.method === 'flat_document' ? 1 : 0,
      over_cropped_lt85: iou < 0.85 ? 1 : 0,
      method: det.method,
      latency_ms: Number(elapsed.toFixed(2)),
    });
    if (v.id === 'full_v2' && det.method !== srcRef.method) {
      srcParityMismatchesCorner += 1;
    }
  }
}

const cornerResults = CORNER_VARIANTS.map((v) => {
  const st = cornerState.get(v.id);
  const midvRows = midvByVariant.get(v.id) || [];
  const midvAllIous = midvRows.map((m) => m.maskIoU);
  const midvFullIous = midvRows.filter((m) => !m.partialBorderTouch).map((m) => m.maskIoU);

  return {
    id: v.id,
    group: v.group,
    label: v.label,
    description: v.description,
    flags: v.flags,
    docscanner48: {
      ...summarizeIoU(st.dsIous),
      nceMeanPct: computeStats(st.dsNces, 2).mean,
      nceMedianPct: computeStats(st.dsNces, 2).median,
      meanLatencyMs: computeStats(st.dsTimesMs, 2).mean,
      methods: st.dsMethods,
    },
    midv500_60: {
      overall: summarizeIoU(midvAllIous),
      fullInFrame: summarizeIoU(midvFullIous),
      meanLatencyMs: computeStats(st.midvTimesMs, 2).mean,
      methods: st.midvMethods,
    },
    funsd50: {
      total: funsdFiles.length,
      flatDocumentDetected: st.funsdFlat,
      overCroppedUnder85: st.funsdOver85,
      meanIoU: computeStats(st.funsdIous, 4).mean,
      medianIoU: computeStats(st.funsdIous, 4).median,
      meanLatencyMs: computeStats(st.funsdTimesMs, 2).mean,
      methods: st.funsdMethods,
    },
  };
});

console.log('\n--- Köşe Tespiti Ablasyon Özeti ---');
for (const r of cornerResults) {
  console.log(
    `${r.id.padEnd(26)} | DS48 mean=${r.docscanner48.mean.toFixed(4)} med=${r.docscanner48.median.toFixed(4)} P80=${r.docscanner48.pass80Pct}% | ` +
      `MIDV60 mean=${r.midv500_60.overall.mean.toFixed(4)} med=${r.midv500_60.overall.median.toFixed(4)} P80=${r.midv500_60.overall.pass80Pct}% | ` +
      `FUNSD50 flat=${r.funsd50.flatDocumentDetected}/50 over=${r.funsd50.overCroppedUnder85}/50 IoU=${r.funsd50.meanIoU.toFixed(4)}`
  );
}

// === BÖLÜM 2: OCR GÜRÜLTÜ / HALÜSİNASYON FİLTRESİ ABLASYONU ===
console.log('\n=== BÖLÜM 2: OCR GÜRÜLTÜ / HALÜSİNASYON FİLTRESİ ABLASYONU (102 GERÇEK GÖRSEL × 7 KONFİGÜRASYON) ===');

const ocrState = new Map();
for (const v of OCR_FILTER_VARIANTS) {
  ocrState.set(v.id, {
    funsd: { cers: [], wers: [], bowF1s: [], rawWords: 0, droppedWords: 0 },
    sroie: { cers: [], wers: [], bowF1s: [], entityRecalls: [], rawWords: 0, droppedWords: 0 },
    iphone13: { cers: [], wers: [], bowF1s: [], rawWords: 0, droppedWords: 0, piiTp: 0, piiFp: 0, piiFn: 0 },
  });
}

let srcParityMismatchesOcr = 0;
const ocrPerDocRows = [];

// 2A & 2B: FUNSD 50 + SROIE 30 (eng)
const engWorker = await createWorker('eng', 1, {
  langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
  cacheMethod: 'none',
  gzip: true,
});

try {
  console.log('  2A) FUNSD 50 OCR ham blokları çıkarılıyor ve 8 filtre varyantı ölçülüyor...');
  const funsdAnnDir = path.join(EXTERNAL_DIR, 'funsd/dataset/testing_data/annotations');
  for (const fname of funsdFiles) {
    const id = fname.replace(/\.png$/i, '');
    const imgPath = path.join(funsdImgDir, fname);
    const gt = buildFunsdGroundTruth(path.join(funsdAnnDir, `${id}.json`));
    const { width, height } = getImageDimensions(imgPath);
    const dims = computeOcrProcessingDimensions(width, height, DEFAULT_MAX_SCAN_EDGE);
    const buf = dims.wasResized ? resizeImageFileToPng(imgPath, dims.width, dims.height) : fs.readFileSync(imgPath);
    const { data } = await engWorker.recognize(buf, {}, { text: true, blocks: true });

    const srcRef = normalizeTesseractBlocks(data, dims.width, dims.height, { filterNoise: true });

    for (const v of OCR_FILTER_VARIANTS) {
      const parsed = normalizeTesseractBlocksAblated(data, dims.width, dims.height, v.flags);
      if (v.id === 'full_v2_2' && parsed.text !== srcRef.text) {
        srcParityMismatchesOcr += 1;
      }
      const acc = evaluateOcrAccuracy(gt, parsed.text);
      const bow = computeBowMetrics(gt, parsed.text);
      const cerPct = Number(acc.cerPercent.toFixed(2));
      const werPct = Number(acc.werPercent.toFixed(2));
      const st = ocrState.get(v.id).funsd;
      st.cers.push(cerPct);
      st.wers.push(werPct);
      st.bowF1s.push(bow.f1Pct);
      st.rawWords += parsed.stats.rawWordCount;
      st.droppedWords += parsed.stats.droppedWordCount;
      ocrPerDocRows.push({
        dataset: 'funsd50',
        id,
        base_doc_id: id,
        variant_id: v.id,
        cer_pct: cerPct,
        wer_pct: werPct,
        bow_f1_pct: bow.f1Pct,
        entity_recall_pct: '',
        raw_words: parsed.stats.rawWordCount,
        dropped_words: parsed.stats.droppedWordCount,
        protected_pii_words: parsed.stats.protectedPiiWordCount || 0,
        pii_tp: '',
        pii_fp: '',
        pii_fn: '',
      });
    }
  }

  console.log('  2B) SROIE 30 OCR ham blokları çıkarılıyor ve 8 filtre varyantı ölçülüyor...');
  const sroieAnn = JSON.parse(fs.readFileSync(path.join(EXTERNAL_DIR, 'sroie/annotations.json'), 'utf8'));
  for (const entry of sroieAnn) {
    const imgPath = path.join(EXTERNAL_DIR, 'sroie/images', `${entry.id}.jpg`);
    const gt = buildSroieGroundTruth(entry);
    const { width, height } = getImageDimensions(imgPath);
    const dims = computeOcrProcessingDimensions(width, height, DEFAULT_MAX_SCAN_EDGE);
    const buf = dims.wasResized ? resizeImageFileToPng(imgPath, dims.width, dims.height) : fs.readFileSync(imgPath);
    const { data } = await engWorker.recognize(buf, {}, { text: true, blocks: true });

    const srcRef = normalizeTesseractBlocks(data, dims.width, dims.height, { filterNoise: true });

    for (const v of OCR_FILTER_VARIANTS) {
      const parsed = normalizeTesseractBlocksAblated(data, dims.width, dims.height, v.flags);
      if (v.id === 'full_v2_2' && parsed.text !== srcRef.text) {
        srcParityMismatchesOcr += 1;
      }
      const acc = evaluateOcrAccuracy(gt, parsed.text);
      const bow = computeBowMetrics(gt, parsed.text);
      const cerPct = Number(acc.cerPercent.toFixed(2));
      const werPct = Number(acc.werPercent.toFixed(2));
      const entRec = computeSroieEntityRecall(entry.entities, parsed.text);
      const st = ocrState.get(v.id).sroie;
      st.cers.push(cerPct);
      st.wers.push(werPct);
      st.bowF1s.push(bow.f1Pct);
      st.entityRecalls.push(entRec);
      st.rawWords += parsed.stats.rawWordCount;
      st.droppedWords += parsed.stats.droppedWordCount;
      ocrPerDocRows.push({
        dataset: 'sroie30',
        id: entry.id,
        base_doc_id: entry.id,
        variant_id: v.id,
        cer_pct: cerPct,
        wer_pct: werPct,
        bow_f1_pct: bow.f1Pct,
        entity_recall_pct: entRec,
        raw_words: parsed.stats.rawWordCount,
        dropped_words: parsed.stats.droppedWordCount,
        protected_pii_words: parsed.stats.protectedPiiWordCount || 0,
        pii_tp: '',
        pii_fp: '',
        pii_fn: '',
      });
    }
  }
} finally {
  await safeTerminateWorker(engWorker);
}

// 2C: iPhone 13 22 Gerçek Fotoğraf (tur, v2 perspektif düzeltme sonrası sabit görsel üzerinde OCR filtre ablasyonu)
const turWorker = await createWorker('tur', 1, {
  langPath: path.join(REPO_ROOT, 'public/tesseract/lang-data'),
  cacheMethod: 'none',
  gzip: true,
});

try {
  console.log('  2C) iPhone 13 22 gerçek fotoğraf OCR ham blokları çıkarılıyor ve 8 filtre varyantı ölçülüyor...');
  const camDir = path.join(EXTERNAL_DIR, 'real_camera');
  const gtMap = loadRealCameraGroundTruth();
  const camFiles = fs
    .readdirSync(camDir)
    .filter((f) => /^P\d+[A-B]?_.*\.(jpg|jpeg|png)$/i.test(f))
    .sort();

  for (const fname of camFiles) {
    const stem = fname.replace(/\.[^.]+$/, '');
    const m = stem.match(/^(P\d+[A-B]?)_(.+)$/i);
    if (!m) continue;
    const baseDocId = m[1].toUpperCase();
    const gt = gtMap.get(baseDocId);
    if (!gt) continue;

    const imgPath = path.join(camDir, fname);
    const { width, height, rgba } = decodeImageRgba(imgPath, DEFAULT_MAX_SCAN_EDGE);
    const det = detectDocumentQuadCv(cv, { rgba, width, height });
    const warped = warpAndEnhanceCv(cv, { rgba, width, height }, det.corners, {
      enhanceMode: 'scan_color',
      aspectMode: 'auto',
      safetyShrink: DEFAULT_SAFETY_SHRINK,
    });
    const ocrDims = computeOcrProcessingDimensions(warped.width, warped.height, DEFAULT_MAX_SCAN_EDGE);
    const pngBuf = encodeRgbaToPng(warped.rgba, warped.width, warped.height, ocrDims.width, ocrDims.height);
    const { data } = await turWorker.recognize(pngBuf, {}, { text: true, blocks: true });

    const srcRef = normalizeTesseractBlocks(data, ocrDims.width, ocrDims.height, { filterNoise: true });

    for (const v of OCR_FILTER_VARIANTS) {
      const parsed = normalizeTesseractBlocksAblated(data, ocrDims.width, ocrDims.height, v.flags);
      if (v.id === 'full_v2_2' && parsed.text !== srcRef.text) {
        srcParityMismatchesOcr += 1;
      }
      const acc = evaluateOcrAccuracy(gt.text, parsed.text);
      const bow = computeBowMetrics(gt.text, parsed.text);
      const cerPct = Number(acc.cerPercent.toFixed(2));
      const werPct = Number(acc.werPercent.toFixed(2));
      const preds = deduplicatePredictions(detectPiiInText(parsed.text, { includeContextual: true }));
      const pii = evaluateEntityLevelPii(gt.pii, preds);

      const st = ocrState.get(v.id).iphone13;
      st.cers.push(cerPct);
      st.wers.push(werPct);
      st.bowF1s.push(bow.f1Pct);
      st.rawWords += parsed.stats.rawWordCount;
      st.droppedWords += parsed.stats.droppedWordCount;
      st.piiTp += pii.tp;
      st.piiFp += pii.fp;
      st.piiFn += pii.fn;
      ocrPerDocRows.push({
        dataset: 'iphone13_22',
        id: stem,
        base_doc_id: baseDocId,
        variant_id: v.id,
        cer_pct: cerPct,
        wer_pct: werPct,
        bow_f1_pct: bow.f1Pct,
        entity_recall_pct: '',
        raw_words: parsed.stats.rawWordCount,
        dropped_words: parsed.stats.droppedWordCount,
        protected_pii_words: parsed.stats.protectedPiiWordCount || 0,
        pii_tp: pii.tp,
        pii_fp: pii.fp,
        pii_fn: pii.fn,
      });
    }
  }
} finally {
  await safeTerminateWorker(turWorker);
}

const summarizeOcrBucket = (bucket, extra = {}) => ({
  count: bucket.cers.length,
  cerMeanPct: computeStats(bucket.cers, 2).mean,
  cerMedianPct: computeStats(bucket.cers, 2).median,
  werMeanPct: computeStats(bucket.wers, 2).mean,
  werMedianPct: computeStats(bucket.wers, 2).median,
  bowF1MeanPct: computeStats(bucket.bowF1s, 2).mean,
  bowF1MedianPct: computeStats(bucket.bowF1s, 2).median,
  rawWordCount: bucket.rawWords,
  droppedWordCount: bucket.droppedWords,
  droppedWordPct:
    bucket.rawWords > 0 ? Number(((bucket.droppedWords / bucket.rawWords) * 100).toFixed(2)) : 0,
  ...extra,
});

const ocrResults = OCR_FILTER_VARIANTS.map((v) => {
  const st = ocrState.get(v.id);
  return {
    id: v.id,
    group: v.group,
    label: v.label,
    description: v.description,
    flags: v.flags,
    funsd50: summarizeOcrBucket(st.funsd),
    sroie30: summarizeOcrBucket(st.sroie, {
      entityRecallMeanPct: computeStats(st.sroie.entityRecalls, 1).mean,
    }),
    iphone13_22: summarizeOcrBucket(st.iphone13, {
      piiEntityLevel: calcPrf(st.iphone13.piiTp, st.iphone13.piiFp, st.iphone13.piiFn),
    }),
  };
});

console.log('\n--- OCR Filtresi Ablasyon Özeti ---');
for (const r of ocrResults) {
  console.log(
    `${r.id.padEnd(28)} | FUNSD CER=${r.funsd50.cerMeanPct}/${r.funsd50.cerMedianPct} WER=${r.funsd50.werMeanPct}/${r.funsd50.werMedianPct} | ` +
      `SROIE CER=${r.sroie30.cerMeanPct}/${r.sroie30.cerMedianPct} WER=${r.sroie30.werMeanPct}/${r.sroie30.werMedianPct} | ` +
      `iPhone13 CER=${r.iphone13_22.cerMeanPct}/${r.iphone13_22.cerMedianPct} WER=${r.iphone13_22.werMeanPct}/${r.iphone13_22.werMedianPct} PII-F1=${r.iphone13_22.piiEntityLevel.f1Pct}%`
  );
}

// === BÖLÜM 3: REFERANS DOĞRULAMA (v1_vs_v2_ablation.json & geometry_results.json & vanilla_opencv_baseline.json) ===
const refV2 = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/results/v2_ablation/v1_vs_v2_ablation.json'), 'utf8')
);
const refV1Geom = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/results/step1/geometry_results.json'), 'utf8')
);
const refVanilla = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/results/v2_ablation/vanilla_opencv_baseline.json'), 'utf8')
);

const findCorner = (id) => cornerResults.find((x) => x.id === id);
const findOcr = (id) => ocrResults.find((x) => x.id === id);

const fullV2Corner = findCorner('full_v2');
const v1BaseCorner = findCorner('v1_base');
const vanillaCorner = findCorner('vanilla_opencv');
const fullV2Ocr = findOcr('full_v2');

const closeEnough = (a, b, tol = 1e-4) => Math.abs(Number(a) - Number(b)) <= tol;

const baselineVerification = {
  srcParityMismatchesCorner,
  srcParityMismatchesOcr,
  checks: [
    {
      name: 'full_v2 DocScanner48 Mean IoU vs v1_vs_v2_ablation.json',
      actual: fullV2Corner.docscanner48.mean,
      expected: refV2.geometryV2.docscanner48.mean,
      pass: closeEnough(fullV2Corner.docscanner48.mean, refV2.geometryV2.docscanner48.mean),
    },
    {
      name: 'full_v2 DocScanner48 Median IoU vs v1_vs_v2_ablation.json',
      actual: fullV2Corner.docscanner48.median,
      expected: refV2.geometryV2.docscanner48.median,
      pass: closeEnough(fullV2Corner.docscanner48.median, refV2.geometryV2.docscanner48.median),
    },
    {
      name: 'full_v2 MIDV500 Mean IoU vs v1_vs_v2_ablation.json',
      actual: fullV2Corner.midv500_60.overall.mean,
      expected: refV2.geometryV2.midv500_60.overall.mean,
      pass: closeEnough(fullV2Corner.midv500_60.overall.mean, refV2.geometryV2.midv500_60.overall.mean),
    },
    {
      name: 'full_v2 MIDV500 Pass@80 vs v1_vs_v2_ablation.json',
      actual: fullV2Corner.midv500_60.overall.pass80Pct,
      expected: refV2.geometryV2.midv500_60.overall.pass80Pct,
      pass: closeEnough(fullV2Corner.midv500_60.overall.pass80Pct, refV2.geometryV2.midv500_60.overall.pass80Pct, 0.1),
    },
    {
      name: 'full_v2 FUNSD50 Flat-Scan / Over-Cropped vs v1_vs_v2_ablation.json',
      actual: `${fullV2Corner.funsd50.flatDocumentDetected}/${fullV2Corner.funsd50.overCroppedUnder85}`,
      expected: `${refV2.geometryV2.funsd50.flatDocumentDetected}/${refV2.geometryV2.funsd50.overCroppedUnder85}`,
      pass:
        fullV2Corner.funsd50.flatDocumentDetected === refV2.geometryV2.funsd50.flatDocumentDetected &&
        fullV2Corner.funsd50.overCroppedUnder85 === refV2.geometryV2.funsd50.overCroppedUnder85,
    },
    {
      name: 'v1_base DocScanner48 Mean IoU vs step1/geometry_results.json',
      actual: v1BaseCorner.docscanner48.mean,
      expected: refV1Geom.docscanner.overall.iou.mean,
      pass: closeEnough(v1BaseCorner.docscanner48.mean, refV1Geom.docscanner.overall.iou.mean),
    },
    {
      name: 'v1_base MIDV500 Mean IoU vs step1/geometry_results.json',
      actual: v1BaseCorner.midv500_60.overall.mean,
      expected: refV1Geom.midv500.overall.iou.mean,
      pass: closeEnough(v1BaseCorner.midv500_60.overall.mean, refV1Geom.midv500.overall.iou.mean),
    },
    {
      name: 'v1_base FUNSD50 Flat-Scan / Over-Cropped vs step1/geometry_results.json',
      actual: `${v1BaseCorner.funsd50.flatDocumentDetected}/${v1BaseCorner.funsd50.overCroppedUnder85}`,
      expected: `${refV1Geom.funsdFlatGuard.flatDocumentDetected}/${refV1Geom.funsdFlatGuard.overCroppedUnder85}`,
      pass:
        v1BaseCorner.funsd50.flatDocumentDetected === refV1Geom.funsdFlatGuard.flatDocumentDetected &&
        v1BaseCorner.funsd50.overCroppedUnder85 === refV1Geom.funsdFlatGuard.overCroppedUnder85,
    },
    {
      name: 'vanilla_opencv DocScanner48 & MIDV500 Mean IoU vs vanilla_opencv_baseline.json',
      actual: `${vanillaCorner.docscanner48.mean}/${vanillaCorner.midv500_60.overall.mean}`,
      expected: `${refVanilla.vanillaSummary.docscanner48.mean}/${refVanilla.vanillaSummary.midv500_60.overall.mean}`,
      pass:
        closeEnough(vanillaCorner.docscanner48.mean, refVanilla.vanillaSummary.docscanner48.mean) &&
        closeEnough(vanillaCorner.midv500_60.overall.mean, refVanilla.vanillaSummary.midv500_60.overall.mean),
    },
    {
      name: 'full_v2 FUNSD50 OCR Mean CER/WER vs v1_vs_v2_ablation.json',
      actual: `${fullV2Ocr.funsd50.cerMeanPct}/${fullV2Ocr.funsd50.werMeanPct}`,
      expected: `${refV2.ocrV2.funsd50.cerMeanPct}/${refV2.ocrV2.funsd50.werMeanPct}`,
      pass:
        closeEnough(fullV2Ocr.funsd50.cerMeanPct, refV2.ocrV2.funsd50.cerMeanPct, 0.05) &&
        closeEnough(fullV2Ocr.funsd50.werMeanPct, refV2.ocrV2.funsd50.werMeanPct, 0.05),
    },
    {
      name: 'full_v2 SROIE30 OCR Mean CER/WER vs v1_vs_v2_ablation.json',
      actual: `${fullV2Ocr.sroie30.cerMeanPct}/${fullV2Ocr.sroie30.werMeanPct}`,
      expected: `${refV2.ocrV2.sroie30RawUpscaled.cerMeanPct}/${refV2.ocrV2.sroie30RawUpscaled.werMeanPct}`,
      pass:
        closeEnough(fullV2Ocr.sroie30.cerMeanPct, refV2.ocrV2.sroie30RawUpscaled.cerMeanPct, 0.05) &&
        closeEnough(fullV2Ocr.sroie30.werMeanPct, refV2.ocrV2.sroie30RawUpscaled.werMeanPct, 0.05),
    },
    {
      name: 'full_v2 iPhone13 OCR Mean CER/WER vs v1_vs_v2_ablation.json',
      actual: `${fullV2Ocr.iphone13_22.cerMeanPct}/${fullV2Ocr.iphone13_22.werMeanPct}`,
      expected: `${refV2.realCameraV2.ocr.cerMeanPct}/${refV2.realCameraV2.ocr.werMeanPct}`,
      pass:
        closeEnough(fullV2Ocr.iphone13_22.cerMeanPct, refV2.realCameraV2.ocr.cerMeanPct, 0.05) &&
        closeEnough(fullV2Ocr.iphone13_22.werMeanPct, refV2.realCameraV2.ocr.werMeanPct, 0.05),
    },
  ],
};
baselineVerification.allPassed =
  srcParityMismatchesCorner === 0 &&
  srcParityMismatchesOcr === 0 &&
  baselineVerification.checks.every((c) => c.pass);

console.log('\n=== REFERANS DOĞRULAMA SONUÇLARI ===');
for (const c of baselineVerification.checks) {
  console.log(`  [${c.pass ? 'PASS' : 'FAIL'}] ${c.name}: actual=${c.actual} expected=${c.expected}`);
}
console.log(
  `  src parity mismatches: corner=${srcParityMismatchesCorner}, ocr=${srcParityMismatchesOcr} -> allPassed=${baselineVerification.allPassed}`
);

// === BÖLÜM 4: JSON VE CSV ÇIKTILARINI YAZ ===
const cornerCsvRows = cornerResults.map((r) => ({
  variant_id: r.id,
  group: r.group,
  label: r.label,
  flat_scan_mode: r.flags.flatScanMode,
  use_chromaticity: r.flags.useChromaticity,
  use_convex_hull: r.flags.useConvexHull,
  use_area_center_prior: r.flags.useAreaCenterPrior,
  docscanner_mean_iou: r.docscanner48.mean,
  docscanner_median_iou: r.docscanner48.median,
  docscanner_pass80_pct: r.docscanner48.pass80Pct,
  docscanner_pass85_pct: r.docscanner48.pass85Pct,
  docscanner_nce_median_pct: r.docscanner48.nceMedianPct,
  midv500_mean_iou: r.midv500_60.overall.mean,
  midv500_median_iou: r.midv500_60.overall.median,
  midv500_pass80_pct: r.midv500_60.overall.pass80Pct,
  midv500_pass85_pct: r.midv500_60.overall.pass85Pct,
  midv500_full_mean_iou: r.midv500_60.fullInFrame.mean,
  funsd_flat_detected: r.funsd50.flatDocumentDetected,
  funsd_over_cropped_lt85: r.funsd50.overCroppedUnder85,
  funsd_mean_iou: r.funsd50.meanIoU,
  funsd_median_iou: r.funsd50.medianIoU,
}));

const ocrCsvRows = ocrResults.map((r) => ({
  variant_id: r.id,
  group: r.group,
  label: r.label,
  symbol_filter: r.flags.symbolFilter,
  line_bbox_filter: r.flags.lineBboxFilter,
  short_speckle_filter: r.flags.shortSpeckleFilter,
  low_conf_filter: r.flags.lowConfHallucinationFilter,
  noise_line_filter: r.flags.noiseLineFilter,
  pii_token_protection: Boolean(r.flags.piiTokenProtection),
  sroie_cer_mean_pct: r.sroie30.cerMeanPct,
  sroie_cer_median_pct: r.sroie30.cerMedianPct,
  sroie_wer_mean_pct: r.sroie30.werMeanPct,
  sroie_wer_median_pct: r.sroie30.werMedianPct,
  sroie_bow_f1_mean_pct: r.sroie30.bowF1MeanPct,
  sroie_entity_recall_pct: r.sroie30.entityRecallMeanPct,
  sroie_dropped_word_pct: r.sroie30.droppedWordPct,
  funsd_cer_mean_pct: r.funsd50.cerMeanPct,
  funsd_cer_median_pct: r.funsd50.cerMedianPct,
  funsd_wer_mean_pct: r.funsd50.werMeanPct,
  funsd_wer_median_pct: r.funsd50.werMedianPct,
  funsd_bow_f1_mean_pct: r.funsd50.bowF1MeanPct,
  funsd_dropped_word_pct: r.funsd50.droppedWordPct,
  iphone13_cer_mean_pct: r.iphone13_22.cerMeanPct,
  iphone13_cer_median_pct: r.iphone13_22.cerMedianPct,
  iphone13_wer_mean_pct: r.iphone13_22.werMeanPct,
  iphone13_wer_median_pct: r.iphone13_22.werMedianPct,
  iphone13_bow_f1_mean_pct: r.iphone13_22.bowF1MeanPct,
  iphone13_dropped_word_pct: r.iphone13_22.droppedWordPct,
  iphone13_pii_precision_pct: r.iphone13_22.piiEntityLevel.precisionPct,
  iphone13_pii_recall_pct: r.iphone13_22.piiEntityLevel.recallPct,
  iphone13_pii_f1_pct: r.iphone13_22.piiEntityLevel.f1Pct,
}));

const totalElapsedSec = Number(((performance.now() - t0All) / 1000).toFixed(2));

const fullReport = {
  generatedAt: new Date().toISOString(),
  gitCommit: getGitCommitHash(),
  v1ReferenceCommit: '1905266',
  totalElapsedSec,
  datasets: {
    cornerDetection: {
      totalImages: dsAnn.length + midvAnn.length + funsdFiles.length,
      docscanner: dsAnn.length,
      midv500: midvAnn.length,
      funsd: funsdFiles.length,
    },
    ocrNoiseFilter: {
      totalImages: funsdFiles.length + 30 + 22,
      funsd: funsdFiles.length,
      sroie: 30,
      iphone13Real: 22,
      note: 'iPhone 13 görselleri tüm OCR filtre varyantlarında sabit WasmDoc v2 perspektif düzeltmesi sonrası ham Tesseract.wasm çıktısı üzerinden değerlendirilmiştir.',
    },
  },
  baselineVerification,
  cornerAblation: cornerResults,
  ocrFilterAblation: ocrResults,
};

const jsonPath = path.join(OUT_DIR, 'ablation_results.json');
const cornerCsvPath = path.join(OUT_DIR, 'corner_ablation.csv');
const ocrCsvPath = path.join(OUT_DIR, 'ocr_ablation.csv');
const cornerPerDocPath = path.join(OUT_DIR, 'corner_ablation_per_document.csv');
const ocrPerDocPath = path.join(OUT_DIR, 'ocr_ablation_per_document.csv');

fs.writeFileSync(jsonPath, JSON.stringify(fullReport, null, 2), 'utf8');
writeCsv(cornerCsvPath, Object.keys(cornerCsvRows[0]), cornerCsvRows);
writeCsv(ocrCsvPath, Object.keys(ocrCsvRows[0]), ocrCsvRows);
writeCsv(cornerPerDocPath, Object.keys(cornerPerDocRows[0]), cornerPerDocRows);
writeCsv(ocrPerDocPath, Object.keys(ocrPerDocRows[0]), ocrPerDocRows);

console.log(`\nTamamlandı (${totalElapsedSec} sn).`);
console.log('Kaydedilen dosyalar:');
console.log(' -', jsonPath);
console.log(' -', cornerCsvPath);
console.log(' -', ocrCsvPath);
console.log(' -', cornerPerDocPath, `(${cornerPerDocRows.length} satır)`);
console.log(' -', ocrPerDocPath, `(${ocrPerDocRows.length} satır)`);
process.exit(0);
