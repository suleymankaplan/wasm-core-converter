// Positive control independent of the camera dataset. No real documents leave disk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync as run } from 'node:child_process';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchChromeCdp } from '../../common/chrome_cdp.mjs';
import { REPO_ROOT } from '../../step1/common.mjs';

const tree = run('git', ['rev-parse', 'HEAD:src'], {cwd: REPO_ROOT, encoding:'utf8'}).trim();
assert.equal(tree, '21236d2c4571fb9e316f509a221df9c6d5fe0852');
assert.equal(run('git', ['status','--porcelain','--','src'], {cwd: REPO_ROOT}).length, 0);
const bundle = await build({
  absWorkingDir: REPO_ROOT,
  entryPoints: ['src/engines/redactionEngine.js'],
  bundle: true, write: false, format: 'iife', globalName: 'wp9Engine',
});
const tags = ['Artist','Make','Model','DateTimeOriginal','GPSLatitude','GPSLongitude'];
function inspect(file) {
  const [data] = JSON.parse(run('exiftool',['-j','-n',...tags.map(t => '-'+t),file]));
  return tags.filter(t => data[t] != null);
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'wp9-synthetic-'));
let chrome;
try {
  const input = path.join(temp, 'control.jpg');
  run('python3',['-c','import sys; from PIL import Image; Image.new("RGB",(240,160),"white").save(sys.argv[1])',input]);
  run('exiftool',['-overwrite_original','-Artist=WP9_control','-Make=WP9_make','-Model=WP9_model',
    '-DateTimeOriginal=2001:01:01 12:00:00','-GPSLatitude=1.23','-GPSLatitudeRef=N',
    '-GPSLongitude=2.34','-GPSLongitudeRef=E',input]);
  const inputTags = inspect(input);
  assert.deepEqual(inputTags, tags);
  chrome = await launchChromeCdp();
  await chrome.evaluate(bundle.outputFiles[0].text + '\ntrue');
  const results = {};
  for (const fmt of ['png','jpg','pdf']) {
    const data = await chrome.evaluate(`(async () => {
      const bytes = Uint8Array.from(atob('${fs.readFileSync(input,'base64')}'),c=>c.charCodeAt(0));
      const src = new Blob([bytes], {type:'image/jpeg'});
      const out = await wp9Engine.redactImageDocument(src, [{bbox:{x0:50,y0:25,x1:175,y1:125}}],
        {outputFormat:'${fmt}', fileName:'control.jpg'});
      return btoa(String.fromCharCode(...new Uint8Array(await out.blob.arrayBuffer())));
    })()`);
    const dest = path.join(temp,'out.'+fmt);
    const bytes = Buffer.from(data,'base64');
    fs.writeFileSync(dest,bytes);
    const found = inspect(dest);
    assert.deepEqual(found, []);
    assert(!bytes.includes('WP9_control'));
    if (fmt === 'pdf') run('pdftoppm',['-singlefile','-scale-to','480','-png',dest,dest]);
    run('python3',['-c',`from PIL import Image
import sys
im=Image.open(sys.argv[1]).convert("RGB")
assert max(im.getpixel((im.width//2,im.height//2)))<20
assert min(im.getpixel((3,3)))>230`,fmt==='pdf'?dest+'.png':dest]);
    results[fmt] = { remainingTags:found, centerBlack:true, cornerWhite:true };
  }
  const version = (await chrome.send('Browser.getVersion')).product;
  const report = { tree, version, exiftool:run('exiftool',['-ver'],{encoding:'utf8'}).trim(),
    scope:'One synthetic JPEG, six explicit input tags, redactImageDocument', inputTags, results };
  fs.writeFileSync(path.join(REPO_ROOT,'benchmarks/results/paper_upgrades/external_validation/wp9_export_control.json'),
    JSON.stringify(report,null,2)+'\n');
  console.log(report);
} finally {
  if (chrome) await chrome.close();
  fs.rmSync(temp,{recursive:true,force:true});
}
