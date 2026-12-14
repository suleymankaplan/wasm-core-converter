#!/usr/bin/env node
/**
 * Faz 6 — Yerel (Native) ve Bulut (Cloud) Taban Çizgisi Kıyaslama Koşucusu.
 *
 * 1. Native Yerel Taban Çizgisi (Apple M2 üzerinde gerçek ölçüm):
 *    - Python + Pillow: Sınıf A & B görüntülerde perspektif işleme / EXIF temizlik süresi + RSS bellek
 *    - Node.js + pdf-lib: Sınıf C & D PDF'lerde yapısal üst veri arındırma süresi + RSS bellek
 *    - Yerel FFmpeg CLI: F01 MP4 üzerinde `-map_metadata -1` kopyalama ve yeniden kodlama süresi + RSS
 * 2. Bulut Taban Çizgisi (Kontrollü Yerel HTTP Multipart Sunucu + Gerçekçi Ağ Profilleri):
 *    - Gerçek HTTP multipart upload/download çerçeveleme maliyetini ölçer.
 *    - 4 ağ profili için toplam uçtan uca gecikme ve sunucuya gönderilen ham hassas veri baytlarını hesaplar:
 *      Fiber (100 Mbps, 15 ms RTT), Wi-Fi (20 Mbps up / 50 Mbps down, 35 ms RTT),
 *      4G/LTE (10 Mbps up / 25 Mbps down, 65 ms RTT) ve Çevrimdışı / Uçak Modu (0 Mbps — erişilemez).
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATASET_DIR = path.join(__dirname, 'dataset');
const RESULTS_DIR = path.join(__dirname, 'results');

function round2(v) {
  return Math.round(v * 100) / 100;
}

async function runNativePdfBaseline(pdfDocs) {
  const results = [];
  for (const doc of pdfDocs) {
    const filePath = path.join(DATASET_DIR, doc.fileName);
    const inputBytes = fs.readFileSync(filePath);
    const t0 = performance.now();
    const src = await PDFDocument.load(inputBytes, { ignoreEncryption: true });
    const clean = await PDFDocument.create();
    const copied = await clean.copyPages(src, src.getPageIndices());
    for (const p of copied) clean.addPage(p);
    clean.setTitle('');
    clean.setAuthor('');
    clean.setSubject('');
    clean.setKeywords([]);
    clean.setCreator('');
    clean.setProducer('');
    const outBytes = await clean.save({ useObjectStreams: false });
    const durationMs = round2(performance.now() - t0);
    const rssMb = round2(process.memoryUsage().rss / (1024 * 1024));
    results.push({
      id: doc.id,
      fileName: doc.fileName,
      docClass: doc.docClass,
      inputBytes: inputBytes.length,
      outputBytes: outBytes.length,
      durationMs,
      rssMb,
    });
  }
  return results;
}

function runNativeImageBaseline(imageDocs) {
  const pyCode = `
import io, json, os, resource, sys, time
from PIL import Image, ImageOps, ImageFilter

data = json.load(sys.stdin)
out = []
for item in data["docs"]:
    p = item["path"]
    t0 = time.perf_counter()
    with Image.open(p) as im:
        rgb = im.convert("RGB")
        # Baseline native processing: resize/autocontrast/unsharp + EXIF-free JPEG encode
        proc = ImageOps.autocontrast(rgb, cutoff=1)
        proc = proc.filter(ImageFilter.UnsharpMask(radius=1.3, percent=120, threshold=2))
        buf = io.BytesIO()
        proc.save(buf, format="JPEG", quality=92)
        out_bytes = buf.tell()
    dur_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    rss_bytes = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # macOS ru_maxrss is bytes; Linux is KB
    rss_mb = round((rss_bytes / (1024 * 1024)) if sys.platform == "darwin" else (rss_bytes / 1024.0), 2)
    out.append({
        "id": item["id"],
        "fileName": item["fileName"],
        "docClass": item["docClass"],
        "inputBytes": os.path.getsize(p),
        "outputBytes": out_bytes,
        "durationMs": dur_ms,
        "rssMb": rss_mb,
    })
print(json.dumps(out))
`;
  const payload = {
    docs: imageDocs.map((d) => ({
      id: d.id,
      fileName: d.fileName,
      docClass: d.docClass,
      path: path.join(DATASET_DIR, d.fileName),
    })),
  };
  const res = spawnSync('python3', ['-c', pyCode], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`Native Pillow baseline failed: ${res.stderr}`);
  }
  return JSON.parse(res.stdout);
}

function runNativeFfmpegBaseline(mediaDoc) {
  if (!mediaDoc) return null;
  const inPath = path.join(DATASET_DIR, mediaDoc.fileName);
  const outCopy = path.join(RESULTS_DIR, '_tmp_native_copy.mp4');
  const outTranscode = path.join(RESULTS_DIR, '_tmp_native_transcode.mp4');

  const runCmd = (args) => {
    const t0 = performance.now();
    const res = spawnSync('/usr/bin/time', ['-l', 'ffmpeg', ...args], { encoding: 'utf8' });
    const durationMs = round2(performance.now() - t0);
    // macOS `/usr/bin/time -l` reports maximum resident set size in bytes
    const rssMatch = (res.stderr || '').match(/(\d+)\s+maximum resident set size/);
    const rssMb = rssMatch ? round2(Number(rssMatch[1]) / (1024 * 1024)) : null;
    return { ok: res.status === 0, durationMs, rssMb };
  };

  const remux = runCmd(['-y', '-i', inPath, '-map_metadata', '-1', '-c', 'copy', outCopy]);
  const reencode = runCmd([
    '-y',
    '-i',
    inPath,
    '-map_metadata',
    '-1',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    outTranscode,
  ]);

  const remuxBytes = fs.existsSync(outCopy) ? fs.statSync(outCopy).size : 0;
  const reencodeBytes = fs.existsSync(outTranscode) ? fs.statSync(outTranscode).size : 0;
  if (fs.existsSync(outCopy)) fs.unlinkSync(outCopy);
  if (fs.existsSync(outTranscode)) fs.unlinkSync(outTranscode);

  return {
    id: mediaDoc.id,
    fileName: mediaDoc.fileName,
    inputBytes: mediaDoc.sizeBytes,
    remuxCopy: { ...remux, outputBytes: remuxBytes },
    reencodeH264: { ...reencode, outputBytes: reencodeBytes },
  };
}

async function runCloudBaselineModel(docs) {
  // Gerçek HTTP multipart upload + response çerçeveleme maliyetini yerel loopback üzerinden ölç
  const server = http.createServer((req, res) => {
    let bytes = 0;
    req.on('data', (chunk) => {
      bytes += chunk.length;
    });
    req.on('end', () => {
      const payload = JSON.stringify({ ok: true, receivedBytes: bytes });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(payload);
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const endpoint = `http://127.0.0.1:${port}/upload`;

  const profiles = [
    { id: 'fiber_100m', label: 'Fiber (100/100 Mbps, 15 ms RTT)', upMbps: 100, downMbps: 100, rttMs: 15, serverOcrLlmMs: 1100 },
    { id: 'wifi_50m', label: 'Wi-Fi (20 Up / 50 Down Mbps, 35 ms RTT)', upMbps: 20, downMbps: 50, rttMs: 35, serverOcrLlmMs: 1250 },
    { id: 'lte_4g', label: 'Mobil 4G/LTE (10 Up / 25 Down Mbps, 65 ms RTT)', upMbps: 10, downMbps: 25, rttMs: 65, serverOcrLlmMs: 1400 },
    { id: 'offline', label: 'Çevrimdışı / Uçak Modu (0 Mbps)', upMbps: 0, downMbps: 0, rttMs: null, serverOcrLlmMs: null },
  ];

  const perDocLoopback = [];
  try {
    for (const doc of docs) {
      const buf = fs.readFileSync(path.join(DATASET_DIR, doc.fileName));
      const t0 = performance.now();
      const form = new FormData();
      form.append('file', new Blob([buf], { type: doc.mimeType }), doc.fileName);
      const res = await fetch(endpoint, { method: 'POST', body: form });
      await res.json();
      const loopbackMs = round2(performance.now() - t0);
      perDocLoopback.push({
        id: doc.id,
        docClass: doc.docClass,
        sizeBytes: buf.length,
        loopbackHttpMs: loopbackMs,
      });
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  const totalUploadedBytes = perDocLoopback.reduce((s, d) => s + d.sizeBytes, 0);
  const avgFileBytes = totalUploadedBytes / Math.max(1, perDocLoopback.length);
  const avgLoopbackMs =
    perDocLoopback.reduce((s, d) => s + d.loopbackHttpMs, 0) / Math.max(1, perDocLoopback.length);

  const profileSummaries = profiles.map((p) => {
    if (p.upMbps === 0) {
      return {
        ...p,
        available: false,
        avgTransferMs: null,
        avgEstimatedEndToEndMs: null,
        avgBytesUploadedPerDoc: Math.round(avgFileBytes),
        totalBytesUploadedCorpus: totalUploadedBytes,
      };
    }
    // Upload + Download (~0.8x output size) + TLS/HTTP handshake (2*RTT) + measured HTTP framing
    const upMs = (avgFileBytes * 8) / (p.upMbps * 1000);
    const downMs = (avgFileBytes * 0.8 * 8) / (p.downMbps * 1000);
    const transferMs = round2(upMs + downMs + p.rttMs * 2 + avgLoopbackMs);
    return {
      ...p,
      available: true,
      avgTransferMs: transferMs,
      avgEstimatedEndToEndMs: round2(transferMs + p.serverOcrLlmMs),
      avgBytesUploadedPerDoc: Math.round(avgFileBytes),
      totalBytesUploadedCorpus: totalUploadedBytes,
    };
  });

  return {
    methodologyNote:
      'Local HTTP multipart framing measured directly via Node loopback; WAN transfer & server-side OCR/LLM API latency modeled across standard bandwidth/RTT profiles (ref: Chen et al. 2025, Thetbanthad et al. 2025).',
    avgFileBytes: Math.round(avgFileBytes),
    totalCorpusBytesUploaded: totalUploadedBytes,
    avgLoopbackHttpMs: round2(avgLoopbackMs),
    profiles: profileSummaries,
  };
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(DATASET_DIR, 'manifest.json'), 'utf8'));
  fs.mkdirSync(RESULTS_DIR, { recursive: true });

  const imageDocs = manifest.documents.filter((d) =>
    ['A_skewed_doc', 'B_id_card'].includes(d.docClass)
  );
  const pdfDocs = manifest.documents.filter((d) =>
    ['C_digital_pdf', 'D_scanned_pdf'].includes(d.docClass)
  );
  const allDocFiles = manifest.documents.filter((d) => d.docClass !== 'F_media_mp4');
  const mediaDoc = manifest.documents.find((d) => d.id === 'F01');

  const nativeImages = runNativeImageBaseline(imageDocs);
  const nativePdfs = await runNativePdfBaseline(pdfDocs);
  const nativeFfmpeg = runNativeFfmpegBaseline(mediaDoc);
  const cloudBaseline = await runCloudBaselineModel(allDocFiles);

  const avg = (arr, key) =>
    arr.length ? round2(arr.reduce((s, x) => s + (x[key] || 0), 0) / arr.length) : 0;

  const output = {
    timestamp: new Date().toISOString(),
    nativeImages: {
      count: nativeImages.length,
      meanDurationMs: avg(nativeImages, 'durationMs'),
      maxRssMb: Math.max(...nativeImages.map((x) => x.rssMb || 0)),
      items: nativeImages,
    },
    nativePdfs: {
      count: nativePdfs.length,
      meanDurationMs: avg(nativePdfs, 'durationMs'),
      maxRssMb: Math.max(...nativePdfs.map((x) => x.rssMb || 0)),
      items: nativePdfs,
    },
    nativeFfmpeg,
    cloudBaseline,
  };

  const outPath = path.join(RESULTS_DIR, 'baseline_results.json');
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2));
  console.log(`Baseline benchmark complete! Saved -> ${outPath}`);
  console.log(
    JSON.stringify(
      {
        nativeImageMeanMs: output.nativeImages.meanDurationMs,
        nativePdfMeanMs: output.nativePdfs.meanDurationMs,
        nativeFfmpegRemuxMs: nativeFfmpeg?.remuxCopy?.durationMs,
        nativeFfmpegReencodeMs: nativeFfmpeg?.reencodeH264?.durationMs,
        cloud4gEstMs: cloudBaseline.profiles.find((p) => p.id === 'lte_4g')?.avgEstimatedEndToEndMs,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
