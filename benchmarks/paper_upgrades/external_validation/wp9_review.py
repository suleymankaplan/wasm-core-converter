"""Create local-only inspection pages or compare two independently exported ratings."""
import csv
import json
import random
import sys
from collections import Counter
from pathlib import Path
from wp9_revision import OUT, ROOT, read_csv

DATA = ROOT / 'benchmarks/external/external_institutional_v2_2'
PRIVATE = DATA / 'private_review'
OPTIONS = {
    'Görsel': ['Kapalı', 'Okunabilir', 'Kısmen okunabilir', 'Belirsiz'],
    'İsim': ['Etiket tanınmıyor', 'Ayraç veya satır', 'Sütun veya kutu', 'Alan etiketsiz', 'Diğer', 'Belirsiz'],
    'Basılı alan': ['Kurumsal bilgi', 'Tür hatası', 'İlgisiz', 'Hedefin parçası', 'Belirsiz'],
    'Geometri': ['Hizalı', 'Kısmen kaymış', 'Yanlış eşleşme', 'Belirsiz'],
}
EXTRA = {'ipucu':['Var', 'Yok', 'Belirsiz'], 'kutu':['Okunabilir', 'Kısmen', 'Okunamıyor', 'Belirsiz']}


def tasks():
    reg = {r['id']:r['work']['fields'] for r in json.loads((DATA/'registration.json').read_text())['rows']}
    gt = {e['entityId']:e['value'] for d in json.loads((DATA/'ground_truth.json').read_text())['documents'] for e in d['pii']}
    rows = []

    def add(kind, cap, entity='', hint=''):
        fields = [f for f in reg[cap] if not entity or f['entityId']==entity]
        if entity:
            assert fields
        assert all((PRIVATE/f'{cap}_{s}.png').is_file() for s in ('before','after'))
        rows.append(dict(key=f'{kind}-{len(rows)+1:03d}', kind=kind, cap=cap,
                         hint=gt.get(entity,hint), entity=entity,
                         polygons=[p['polygon'] for f in fields for p in f['parts']]))

    for r in read_csv('wp9_disagreements.csv'):
        add('Görsel', r['captureId'], r['entityId'])
    for r in read_csv('wp9_fn_details.csv'):
        if r['category']=='PERSON' and r['wasmOcrStatus']=='exact_text':
            add('İsim',r['captureId'],r['entityId'])
    for r in read_csv('wp9_fp_details.csv'):
        if r['fpClass']=='institutional_printed_metadata':
            add('Basılı alan',r['captureId'],hint=r['category']+' · '+r['matchedText'])
    for i in sorted(json.loads((OUT/'wp9_source_hashes.json').read_text())['flags']):
        add('Geometri',i,hint='İşaretli alanları denetleyin. Boş kontrolde sayfa sınırını inceleyin.')
    assert Counter(r['kind'] for r in rows)=={'Görsel':23,'İsim':56,'Basılı alan':30,'Geometri':10}
    return rows


def compare(rows):
    a,b = [json.loads((PRIVATE/f'WP9-{who}.json').read_text()) for who in 'AB']
    summary = {}
    conflicts = []
    for kind, options in {**OPTIONS, **EXTRA}.items():
        items = [r for r in rows if r['kind']==('Görsel' if kind in EXTRA else kind)]
        rating = kind if kind in EXTRA else 'karar'
        pairs = [(a[r['key']][rating], b[r['key']][rating]) for r in items]
        if not all(x in options and y in options for x,y in pairs):
            raise ValueError('Eksik veya geçersiz karar')
        n = len(pairs)
        obs = sum(x==y for x,y in pairs)/n
        expected = sum(sum(x==o for x,y in pairs)*sum(y==o for x,y in pairs) for o in options)/n**2
        summary[kind] = dict(n=n, agreement=obs, kappa=(obs-expected)/(1-expected) if expected<1 else None)
        for r,(x,y) in zip(items,pairs):
            if x!=y or x=='Belirsiz':
                conflicts.append([r['key'],r['cap'],r['entity'],kind,x,y,'',''])
    (PRIVATE/'uyusma.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False))
    # Never overwrite a manually edited decision sheet.
    with (PRIVATE/'uzlasi.csv').open('x',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f)
        writer.writerow(['Kod','Çekim','Varlık','Ölçüt','A','B','Ortak karar','Gerekçe'])
        writer.writerows(conflicts)


if __name__ == '__main__':
    rows = tasks()
    if '--compare' in sys.argv:
        compare(rows)
    else:
        html = Path(__file__).with_name('review_template.html').read_text()
        for who in 'AB':
            random.Random('WP9'+who).shuffle(rows)
            payload = json.dumps([rows, OPTIONS, EXTRA],ensure_ascii=False).replace('<','\\u003c')
            (PRIVATE/f'Inceleme-{who}.html').write_text(html.replace('@@WHO@@',who).replace('@@DATA@@',payload))
        print('İki bağımsız yerel inceleme formu hazır',len(rows))
