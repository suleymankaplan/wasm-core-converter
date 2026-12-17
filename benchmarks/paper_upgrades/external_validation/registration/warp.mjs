// Same geometry as run_external_validation.mjs. No detection of personal data.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const [root, dir, w, h] = process.argv.slice(2);
const load = f => import(pathToFileURL(path.join(root, f)).href);
const { importRepoModule, loadLocalOpenCv } = await load('benchmarks/step1/common.mjs');
const { detectDocumentQuadCv, warpAndEnhanceCv } = await importRepoModule('src/engines/opencvScanCore.js');
const { applySafetyShrink, orderQuadCorners, DEFAULT_SAFETY_SHRINK, DEFAULT_MAX_SCAN_EDGE } =
  await importRepoModule('src/utils/scanGeometry.js');
const { computeOcrProcessingDimensions } = await importRepoModule('src/engines/ocrEngine.js');
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
const src = git('rev-parse','HEAD:src');
if (src !== git('rev-parse','c203c24:src') || git('status','--porcelain','--','src/')) {
  throw Error('Donmuş motor doğrulanamadı.');
}
const cv = await loadLocalOpenCv();
const decoded = { width:Number(w), height:Number(h),
  rgba:new Uint8ClampedArray(fs.readFileSync(path.join(dir,'in.raw'))) };
if (decoded.rgba.length !== decoded.width*decoded.height*4 ||
    Math.max(decoded.width,decoded.height)>DEFAULT_MAX_SCAN_EDGE) throw Error('Görüntü boyutu hatası');
const det = detectDocumentQuadCv(cv,decoded,{maxProcessEdge:1200});
const corners = orderQuadCorners(det.corners);
const warped = warpAndEnhanceCv(cv,decoded,corners,{
  enhanceMode:'scan_color', aspectMode:'auto', safetyShrink:DEFAULT_SAFETY_SHRINK, maxEdge:DEFAULT_MAX_SCAN_EDGE
});
const active = applySafetyShrink(orderQuadCorners(corners),DEFAULT_SAFETY_SHRINK);
const {width,height} = warped;
const ocr = computeOcrProcessingDimensions(width,height);
fs.writeFileSync(path.join(dir,'out.raw'),warped.rgba);
fs.writeFileSync(path.join(dir,'out.json'),JSON.stringify({
  width,height,ocr,src,method:det.method,active:active.map(p=>[p.x,p.y])
}));
process.exit(0);
