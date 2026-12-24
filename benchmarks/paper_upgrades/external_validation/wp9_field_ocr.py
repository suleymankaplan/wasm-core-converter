"""Post-hoc field-only signal check. No raw cropped images or OCR are persisted."""
import io
import json
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps
from wp9_revision import ROOT, OUT, read_csv, save_csv

DATA = ROOT/'benchmarks/external/external_institutional_v2_2'


def read_field(image, field):
    # Preserve the spacing between split fields but mask out every non-target pixel.
    mask = Image.new('L', image.size)
    for part in field['parts']:
        ImageDraw.Draw(mask).polygon([tuple(p) for p in part['polygon']], fill=255)
    rect = mask.getbbox()
    if not rect:
        raise ValueError(field['fieldId'])
    crop = image.crop(rect).convert('L')
    shown = Image.composite(crop, Image.new('L', crop.size, 255), mask.crop(rect))
    buf = io.BytesIO()
    ImageOps.expand(shown, border=12, fill=255).save(buf, format='PNG')
    return subprocess.check_output(['tesseract','stdin','stdout','-l','tur','--psm','7'],
                                   input=buf.getvalue(), stderr=subprocess.PIPE).decode()


def main():
    rows = read_csv('wp9_disagreements.csv')
    reg = {r['id']:r for r in json.loads((DATA/'registration.json').read_text())['rows']}
    targets = {e['entityId']:{k:e[k] for k in ('category','value')}
               for d in json.loads((DATA/'ground_truth.json').read_text())['documents'] for e in d['pii']}
    fields = []
    for row in rows:
        cap, key = row['captureId'], row['entityId']
        selected = [f for f in reg[cap]['work']['fields'] if f['entityId']==key]
        assert selected
        item = {'target':targets[key]}
        for phase in ('before','after'):
            with Image.open(DATA/'private_review'/f'{cap}_{phase}.png') as im:
                assert list(im.size) == reg[cap]['work']['size']
                item[phase] = [read_field(im, f) for f in selected]
        fields.append(item)
    scorer = """
import fs from 'node:fs';
import {checkExternalOcrEntityLeak} from './benchmarks/paper_upgrades/redaction_audit/audit_metrics.mjs';
const score = (texts, target) => {
  const signals = texts.map(t => checkExternalOcrEntityLeak(t,target).status);
  return signals.includes('full') ? 'full' : signals.includes('partial') ? 'partial' : 'none';
};
console.log(JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8')).map(r => ({
  fieldPre:score(r.before,r.target),fieldPost:score(r.after,r.target)
}))));
"""
    results = json.loads(subprocess.check_output(
        ['node','--import','./benchmarks/step1/esm_loader.mjs','--input-type=module','-e',scorer],
        input=json.dumps(fields).encode(),cwd=ROOT))
    assert len(rows)==len(results)==23
    save_csv('wp9_field_ocr.csv', [dict(**row, **res, humanReview='pending')
                                  for row,res in zip(rows,results)])
    summary = dict(n=len(rows), tesseract=subprocess.check_output(['tesseract','--version']).decode().splitlines()[0],
                   pre=sum(x['fieldPre']!='none' for x in results),
                   post=sum(x['fieldPost']!='none' for x in results),
                   fieldOnly=sum(r['post']=='none' and x['fieldPost']!='none' for r,x in zip(rows,results)),
                   pageOnly=sum(r['post']!='none' and x['fieldPost']=='none' for r,x in zip(rows,results)))
    (OUT/'wp9_field_ocr.json').write_text(json.dumps(summary,indent=2)+'\n')
    print(summary)


if __name__ == '__main__':
    main()
