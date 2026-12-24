"""Verify private WP9 inputs. Export only content hashes and counts, no paths or OCR."""
import hashlib
import json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / 'benchmarks/external'
DATA = BASE / 'external_institutional_v2_2'
OUT = ROOT / 'benchmarks/results/paper_upgrades/external_validation'


def sha(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def main():
    gt = json.loads((DATA / 'ground_truth.json').read_text())
    reg = json.loads((DATA / 'registration.json').read_text())
    run = json.loads((OUT / 'external_validation_results.json').read_text())
    print_hash = sha(BASE / 'WP9_Baski/WP9_Baski_50.pdf')
    assert gt['printPdfSha256'] == reg['printPdfSha256'] == print_hash
    photos, sources, refs, flags, exif = {}, {}, {}, {}, []
    registered = {r['id']:r for r in reg['rows']}
    for d in gt['documents']:
        template = d['baseTemplateId']
        sources[template] = sha(BASE / 'WP9_Form_Havuzu' / d['sourcePdf'])
        assert sources[template] == d['sourceSha256']
        refs[template] = {'institutionId': d['institutionId'], 'page': d['sourcePage'],
                          'negative':d['isNegativeControl'], 'stratum':d['institutionCategory']}
        assert d['isNegativeControl'] == (len(d['pii']) == 0)
        assert len(d['captures']) == 2 and sum(r['condition']=='normal' for r in d['captures']) == 1
        expected = {f['fieldId'] for e in d['pii'] for f in e['occurrences']}
        for c in d['captures']:
            i = c['id']
            r = registered[i]
            assert r['baseTemplateId'] == template and r['device'] == c['device'] and r['condition']==c['condition']
            assert expected == {f['fieldId'] for f in r['work']['fields']}
            photos[i] = sha(BASE / 'WP9_Saha_Gelen' / r['source'])
            assert photos[i] == r['sourceSha256']
            png = DATA / c['imageFile']
            assert sha(png) == c['sha256'] == r['sha256'] == run['inputSha256'][i]
            with Image.open(png) as image:
                if image.getexif():
                    exif.append(i)
            if r['flags']:
                flags[i] = r['flags']
    assert len(set(sources.values())) == 50 and len(set(photos.values())) == 100
    assert set(registered) == set(photos) == set(run['inputSha256'])
    assert not reg['unpaired'] and not reg['missingNormal'] and not reg['missingChallenge']
    out = dict(groundTruth=sha(DATA/'ground_truth.json'), registration=sha(DATA/'registration.json'),
               printPdf=print_hash, sourcePdf=sources, original=photos, flags=flags, inputPngWithExif=exif,
               sample=refs, stage=gt['stage'], annotators=gt['annotators'],
               agreement=gt['interAnnotatorAgreement'], excludedAfterRegistration=0)
    (OUT / 'wp9_source_hashes.json').write_text(json.dumps(out,indent=2,ensure_ascii=False)+'\n')
    print(len(sources), 'PDF,', len(photos), 'çekim,', len(flags), 'uyarı,',len(exif),'EXIF girdisi')


if __name__ == '__main__':
    main()
