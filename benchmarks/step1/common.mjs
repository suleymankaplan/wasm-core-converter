import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, '../..');
export const EXTERNAL_DIR = path.join(REPO_ROOT, 'benchmarks/external');
export const STEP1_RESULTS_DIR = path.join(REPO_ROOT, 'benchmarks/results/step1');

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function getGitCommitHash() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
}

export async function importRepoModule(relPath) {
  return import(pathToFileURL(path.join(REPO_ROOT, relPath)).href);
}

export async function loadLocalOpenCv() {
  const sourceText = fs.readFileSync(path.join(REPO_ROOT, 'public/opencv/opencv.js'), 'utf8');
  const host = {};
  const runner = new Function(
    'window',
    'module',
    'exports',
    'define',
    'importScripts',
    'process',
    'self',
    sourceText
  );
  runner.call(host, undefined, undefined, undefined, undefined, undefined, undefined, host);

  return new Promise((resolve, reject) => {
    host.cv.then((instance) => {
      if (typeof instance.then === 'function') {
        delete instance.then;
      }
      resolve(instance);
    }, reject);
  });
}

export function decodeImageRgba(imgPath, maxEdge = 0) {
  const py = `
import sys
from PIL import Image, ImageOps
im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGBA")
w, h = im.size
max_edge = int(sys.argv[2])
if max_edge > 0 and max(w, h) > max_edge:
    scale = max_edge / max(w, h)
    w, h = max(1, round(w * scale)), max(1, round(h * scale))
    im = im.resize((w, h), Image.Resampling.BILINEAR)
sys.stdout.buffer.write(w.to_bytes(4, "little") + h.to_bytes(4, "little") + im.tobytes())
`;
  const buf = execFileSync('python3', ['-c', py, imgPath, String(maxEdge || 0)], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const width = buf.readUInt32LE(0);
  const height = buf.readUInt32LE(4);
  const rgba = new Uint8ClampedArray(buf.buffer, buf.byteOffset + 8, width * height * 4);
  return { width, height, rgba };
}

export function getImageDimensions(imgPath) {
  const py = `
import sys
from PIL import Image, ImageOps
im = ImageOps.exif_transpose(Image.open(sys.argv[1]))
w, h = im.size
sys.stdout.buffer.write(w.to_bytes(4, "little") + h.to_bytes(4, "little"))
`;
  const buf = execFileSync('python3', ['-c', py, imgPath]);
  return { width: buf.readUInt32LE(0), height: buf.readUInt32LE(4) };
}

export function encodeRgbaToPng(rgba, width, height, targetW = width, targetH = height) {
  const py = `
import sys, io
from PIL import Image
w, h, tw, th = map(int, sys.argv[1:5])
im = Image.frombytes("RGBA", (w, h), sys.stdin.buffer.read()).convert("RGB")
if (tw, th) != (w, h):
    im = im.resize((tw, th), Image.Resampling.BICUBIC)
out = io.BytesIO()
im.save(out, format="PNG")
sys.stdout.buffer.write(out.getvalue())
`;
  return execFileSync(
    'python3',
    ['-c', py, String(width), String(height), String(targetW), String(targetH)],
    {
      input: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength),
      maxBuffer: 64 * 1024 * 1024,
    }
  );
}

export function resizeImageFileToPng(imgPath, targetW, targetH) {
  const py = `
import sys, io
from PIL import Image, ImageOps
im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGB")
tw, th = int(sys.argv[2]), int(sys.argv[3])
if im.size != (tw, th):
    im = im.resize((tw, th), Image.Resampling.BICUBIC)
out = io.BytesIO()
im.save(out, format="PNG")
sys.stdout.buffer.write(out.getvalue())
`;
  return execFileSync('python3', ['-c', py, imgPath, String(targetW), String(targetH)], {
    maxBuffer: 64 * 1024 * 1024,
  });
}

function polygonArea(pts) {
  if (!pts || pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function ensureCCW(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum < 0 ? [...pts].reverse() : [...pts];
}

function clipPolygon(subject, clip) {
  let output = ensureCCW(subject);
  const clipPoly = ensureCCW(clip);
  for (let i = 0; i < clipPoly.length; i += 1) {
    const cp1 = clipPoly[i];
    const cp2 = clipPoly[(i + 1) % clipPoly.length];
    const input = output;
    output = [];
    if (!input.length) break;
    const inside = (p) => (cp2.x - cp1.x) * (p.y - cp1.y) - (cp2.y - cp1.y) * (p.x - cp1.x) >= 0;
    const intersect = (s, e) => {
      const dc = { x: cp1.x - cp2.x, y: cp1.y - cp2.y };
      const dp = { x: s.x - e.x, y: s.y - e.y };
      const n1 = cp1.x * cp2.y - cp1.y * cp2.x;
      const n2 = s.x * e.y - s.y * e.x;
      const denom = dc.x * dp.y - dc.y * dp.x;
      if (Math.abs(denom) < 1e-9) return e;
      return {
        x: (n1 * dp.x - n2 * dc.x) / denom,
        y: (n1 * dp.y - n2 * dc.y) / denom,
      };
    };
    let s = input[input.length - 1];
    for (const e of input) {
      if (inside(e)) {
        if (!inside(s)) output.push(intersect(s, e));
        output.push(e);
      } else if (inside(s)) {
        output.push(intersect(s, e));
      }
      s = e;
    }
  }
  return output;
}

export function computeQuadIoU(predPts, gtPts) {
  const inter = clipPolygon(predPts, gtPts);
  const interArea = polygonArea(inter);
  const unionArea = polygonArea(predPts) + polygonArea(gtPts) - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

export function computeNormalizedCornerError(predOrdered, gtOrdered, width, height) {
  const diag = Math.hypot(width, height);
  if (diag <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < 4; i += 1) {
    sum += Math.hypot(predOrdered[i].x - gtOrdered[i].x, predOrdered[i].y - gtOrdered[i].y);
  }
  return (sum / 4 / diag) * 100;
}

export function tokenizeBow(text, { unicodeTurkish = false } = {}) {
  const lowered = unicodeTurkish ? String(text || '').toLocaleLowerCase('tr-TR') : String(text || '').toLowerCase();
  const cleaned = unicodeTurkish
    ? lowered.replace(/[^\p{L}\p{N}]+/gu, ' ')
    : lowered.replace(/[^a-z0-9]+/g, ' ');
  return cleaned.trim().split(/\s+/).filter(Boolean);
}

export function computeBowMetrics(refText, hypText, opts = {}) {
  const refTokens = tokenizeBow(refText, opts);
  const hypTokens = tokenizeBow(hypText, opts);
  if (!refTokens.length) return { precisionPct: 100, recallPct: 100, f1Pct: 100 };
  const refCounts = new Map();
  for (const t of refTokens) {
    refCounts.set(t, (refCounts.get(t) || 0) + 1);
  }
  let matched = 0;
  for (const t of hypTokens) {
    const c = refCounts.get(t) || 0;
    if (c > 0) {
      matched += 1;
      refCounts.set(t, c - 1);
    }
  }
  const precision = hypTokens.length ? matched / hypTokens.length : 0;
  const recall = matched / refTokens.length;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    precisionPct: Number((precision * 100).toFixed(2)),
    recallPct: Number((recall * 100).toFixed(2)),
    f1Pct: Number((f1 * 100).toFixed(2)),
  };
}

export function computeStats(values, decimals = 2) {
  if (!values || values.length === 0) {
    return { count: 0, mean: 0, std: 0, median: 0, p25: 0, p75: 0, iqr: 0, min: 0, max: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((acc, v) => acc + v, 0) / n;
  const variance = sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  const quantile = (q) => {
    const pos = (n - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return sorted[base + 1] !== undefined
      ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
      : sorted[base];
  };
  const p25 = quantile(0.25);
  const median = quantile(0.5);
  const p75 = quantile(0.75);
  const round = (x) => Number(x.toFixed(decimals));
  return {
    count: n,
    mean: round(mean),
    std: round(std),
    median: round(median),
    p25: round(p25),
    p75: round(p75),
    iqr: round(p75 - p25),
    min: round(sorted[0]),
    max: round(sorted[n - 1]),
  };
}

export function writeCsv(filePath, headers, rows) {
  const escape = (val) => {
    const s = val === null || val === undefined ? '' : String(val);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escape(row[h])).join(','));
  }
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8');
}
