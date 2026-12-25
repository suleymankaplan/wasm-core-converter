#!/usr/bin/env node
/**
 * Tek komutla yerel Türkçe NER modelini ve ONNX Runtime Web WASM varlıklarını hazırlar:
 *   npm run prepare:ner-model
 *
 * Özellikler:
 * - Tüm kaynak dosyaları sabit Hugging Face revizyonundan indirir ve SHA-256 doğrular.
 * - Yerel .venv/bin/python ile deterministik INT8 dinamik nicemleme (QUInt8) uygular.
 * - Geçici konumda SHA-256 doğrulamasından sonra atomik olarak public/ner/<modelId>/ içine taşır.
 * - onnxruntime-web WASM/MJS dosyalarını node_modules/onnxruntime-web/dist/ -> public/ort/ kopyalar.
 * - İkinci çalıştırmada doğrulanmış dosyaları tekrar indirmez veya yeniden nicemlemez.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(__dirname, 'ner-model-manifest.json');
const QUANT_SCRIPT = path.join(__dirname, 'quantize_ner_model.py');

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function fileMatches(filePath, expectedBytes, expectedSha) {
  if (!fs.existsSync(filePath)) return false;
  const stat = fs.statSync(filePath);
  if (expectedBytes && stat.size !== expectedBytes) return false;
  return sha256File(filePath) === expectedSha;
}

async function downloadFileVerified(url, destPath, expectedBytes, expectedSha) {
  const tmpPath = `${destPath}.tmp-${process.pid}`;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`İndirme başarısız: ${url} (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (expectedBytes && buf.length !== expectedBytes) {
      throw new Error(`Boyut uyuşmazlığı (${path.basename(destPath)}): beklenen=${expectedBytes}, gelen=${buf.length}`);
    }
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    if (actualSha !== expectedSha) {
      throw new Error(`SHA-256 uyuşmazlığı (${path.basename(destPath)}): beklenen=${expectedSha}, gelen=${actualSha}`);
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    throw err;
  }
}

function copyOrtRuntime(manifest) {
  const ortDist = path.join(REPO_ROOT, 'node_modules/onnxruntime-web/dist');
  const ortOut = path.join(REPO_ROOT, 'public/ort');
  if (!fs.existsSync(ortDist)) {
    throw new Error('node_modules/onnxruntime-web/dist bulunamadı. Önce npm ci --legacy-peer-deps çalıştırın.');
  }
  fs.mkdirSync(ortOut, { recursive: true });
  const ortAssets = {};
  for (const name of manifest.ortRuntimeFiles) {
    const src = path.join(ortDist, name);
    const dst = path.join(ortOut, name);
    if (!fs.existsSync(src)) {
      throw new Error(`ORT çalışma zamanı dosyası eksik: ${src}`);
    }
    const srcSha = sha256File(src);
    const srcSize = fs.statSync(src).size;
    if (!fileMatches(dst, srcSize, srcSha)) {
      const tmp = `${dst}.tmp-${process.pid}`;
      fs.copyFileSync(src, tmp);
      if (sha256File(tmp) !== srcSha) {
        fs.unlinkSync(tmp);
        throw new Error(`ORT kopyalama SHA-256 hatası: ${name}`);
      }
      fs.renameSync(tmp, dst);
      console.log(`[prepare-ner-model] Kopyalandı: public/ort/${name} (${srcSize} bayt)`);
    } else {
      console.log(`[prepare-ner-model] Doğrulandı (önbellekten): public/ort/${name}`);
    }
    ortAssets[name] = { bytes: srcSize, sha256: srcSha };
  }
  return ortAssets;
}

function resolvePythonBin() {
  const venvPy = path.join(REPO_ROOT, '.venv/bin/python');
  if (fs.existsSync(venvPy)) return venvPy;
  return 'python3';
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const targetDir = path.join(REPO_ROOT, 'public/ner', manifest.modelId);
  const cacheDir = path.join(REPO_ROOT, 'research/v24/work/model_cache', manifest.modelId);
  const runtimeFiles = ['config.json', 'vocab.txt', 'tokenizer_config.json', 'special_tokens_map.json', 'README.md'];

  fs.mkdirSync(targetDir, { recursive: true });
  const ortAssets = copyOrtRuntime(manifest);

  // 1) Check if target bundle is already complete and verified
  let allTargetReady = true;
  for (const fn of runtimeFiles) {
    const spec = manifest.sourceFiles[fn];
    if (!fileMatches(path.join(targetDir, fn), spec.bytes, spec.sha256)) {
      allTargetReady = false;
      break;
    }
  }
  const targetModelPath = path.join(targetDir, manifest.quantizedModel.fileName);
  if (!fileMatches(targetModelPath, manifest.quantizedModel.bytes, manifest.quantizedModel.sha256)) {
    allTargetReady = false;
  }

  const runtimeManifestPath = path.join(targetDir, 'manifest.json');
  const writeRuntimeManifest = () => {
    const files = {};
    for (const fn of runtimeFiles) {
      const spec = manifest.sourceFiles[fn];
      files[fn] = { bytes: spec.bytes, sha256: spec.sha256 };
    }
    files[manifest.quantizedModel.fileName] = {
      bytes: manifest.quantizedModel.bytes,
      sha256: manifest.quantizedModel.sha256,
    };
    const payload = {
      modelId: manifest.modelId,
      displayName: manifest.displayName,
      sourceRepo: manifest.sourceRepo,
      sourceRevision: manifest.sourceRevision,
      baseModel: manifest.baseModel,
      license: manifest.license,
      quantization: manifest.quantization,
      runtime: manifest.runtime,
      id2label: manifest.id2label,
      specialTokens: manifest.specialTokens,
      files,
      ortAssets,
    };
    const tmp = `${runtimeManifestPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
    fs.renameSync(tmp, runtimeManifestPath);
  };

  if (allTargetReady) {
    writeRuntimeManifest();
    console.log(`[prepare-ner-model] Hazır: public/ner/${manifest.modelId}/ tüm dosyaları SHA-256 ile doğrulandı; yeniden indirme yapılmadı.`);
    return;
  }

  // 2) Ensure source files exist in local cache (check legacy akdeniz27-99995f7d cache too)
  const altCacheDir = path.join(REPO_ROOT, 'research/v24/work/model_cache/akdeniz27-99995f7d');
  fs.mkdirSync(cacheDir, { recursive: true });
  for (const [fn, spec] of Object.entries(manifest.sourceFiles)) {
    const cached = path.join(cacheDir, fn);
    const alt = path.join(altCacheDir, fn);
    if (fileMatches(cached, spec.bytes, spec.sha256)) {
      continue;
    }
    if (fileMatches(alt, spec.bytes, spec.sha256)) {
      fs.copyFileSync(alt, cached);
      console.log(`[prepare-ner-model] Yerel önbellekten kopyalandı: ${fn}`);
      continue;
    }
    console.log(`[prepare-ner-model] İndiriliyor: ${fn} (${spec.bytes} bayt)...`);
    await downloadFileVerified(spec.url, cached, spec.bytes, spec.sha256);
    console.log(`[prepare-ner-model] Doğrulandı: ${fn}`);
  }

  // 3) Copy verified metadata/vocab files into targetDir atomically
  for (const fn of runtimeFiles) {
    const src = path.join(cacheDir, fn);
    const dst = path.join(targetDir, fn);
    const spec = manifest.sourceFiles[fn];
    if (!fileMatches(dst, spec.bytes, spec.sha256)) {
      const tmp = `${dst}.tmp-${process.pid}`;
      fs.copyFileSync(src, tmp);
      if (sha256File(tmp) !== spec.sha256) {
        fs.unlinkSync(tmp);
        throw new Error(`Kopyalama SHA-256 uyuşmazlığı: ${fn}`);
      }
      fs.renameSync(tmp, dst);
    }
  }

  // 4) Quantize (or reuse verified pre-quantized file in local quant_bench)
  const preQuant = path.join(REPO_ROOT, 'research/v24/work/quant_bench/model_q_full.onnx');
  const tmpModel = `${targetModelPath}.tmp-${process.pid}`;
  try {
    if (fileMatches(preQuant, manifest.quantizedModel.bytes, manifest.quantizedModel.sha256)) {
      console.log('[prepare-ner-model] Doğrulanmış nicemlenmiş model kopyalanıyor...');
      fs.copyFileSync(preQuant, tmpModel);
    } else {
      console.log('[prepare-ner-model] INT8 dinamik nicemleme çalıştırılıyor...');
      const py = resolvePythonBin();
      execFileSync(
        py,
        [QUANT_SCRIPT, '--src-dir', cacheDir, '--out-dir', path.dirname(tmpModel), '--mode', 'q_full', '--single-out', tmpModel],
        { stdio: 'inherit', env: { ...process.env, PYTHONHASHSEED: '0' } }
      );
    }
    const actualSha = sha256File(tmpModel);
    const actualSize = fs.statSync(tmpModel).size;
    if (actualSize !== manifest.quantizedModel.bytes || actualSha !== manifest.quantizedModel.sha256) {
      throw new Error(
        `Nicemlenmiş model SHA-256/boyut uyuşmazlığı! beklenen=(${manifest.quantizedModel.bytes}, ${manifest.quantizedModel.sha256}), gelen=(${actualSize}, ${actualSha})`
      );
    }
    fs.renameSync(tmpModel, targetModelPath);
  } catch (err) {
    if (fs.existsSync(tmpModel)) fs.unlinkSync(tmpModel);
    throw err;
  }

  writeRuntimeManifest();
  console.log(`[prepare-ner-model] TAMAM: public/ner/${manifest.modelId}/ (${manifest.quantizedModel.bytes} bayt, sha256=${manifest.quantizedModel.sha256})`);
}

main().catch((err) => {
  console.error('[prepare-ner-model] HATA:', err.message);
  process.exit(1);
});
