"""Recompute exploratory WP9 statistics from de-identified tables, without raw images."""
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'benchmarks/results/paper_upgrades/external_validation'
SEED, B = 20261217, 20000
W, P = 'wasmdoc_v2_2', 'presidio_tr_regex_checksum'
COLS = ('tp', 'fp', 'fn', 'strictTp', 'strictFp', 'strictFn')


def read_csv(name):
    with (OUT / name).open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def save_csv(name, records):
    with (OUT / name).open('w', encoding='utf-8', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=records[0].keys(), lineterminator='\n')
        writer.writeheader()
        writer.writerows(records)


def grouped(rows, key):
    result = defaultdict(list)
    for r in rows:
        result[r[key]].append(r)
    return dict(result)


def f1(a):
    tp, fp, fn = a[..., :3].T
    return 200 * tp / (2 * tp + fp + fn)


def paired(left, right, units):
    """Paired percentile bootstrap. Whole institutions/templates sampled with replacement."""
    assert left.keys() == right.keys() == units.keys()
    keys = sorted(set(units.values()))

    def clusters(data):
        return np.array([sum(data[i] for i in units if units[i] == k) for k in keys])

    idx = np.random.default_rng(SEED).integers(len(keys), size=(B, len(keys)))
    a, b = clusters(left), clusters(right)
    out = {'clusters': len(keys)}
    for metric, offset in [('entity', 0), ('strict', 3)]:
        x, y = a[:, offset:], b[:, offset:]
        lo, hi = np.percentile(f1(x[idx].sum(1)) - f1(y[idx].sum(1)), [2.5, 97.5])
        fa, fb = f1(x.sum(0)), f1(y.sum(0))
        out[metric] = {k: round(float(v), 2) for k, v in
                       zip(('a', 'b', 'diff', 'low', 'high'), (fa, fb, fa-fb, lo, hi))}
    return out


def compare(ref):
    counts = defaultdict(lambda: defaultdict(dict))
    for r in read_csv('wp9_counts_by_capture.csv'):
        d = counts[r['system']][r['id']]
        assert r['category'] not in d
        d[r['category']] = np.array([int(r[c]) for c in COLS])
    pres = json.loads((OUT / 'wp9_presidio_common_ocr.json').read_text())
    classes = sorted({c for system in (W, P) for d in counts[system].values() for c in d if c})

    def totals(system, drop=()):
        return {i: sum((v for c, v in d.items() if c not in drop), np.zeros(6, dtype=int))
                for i, d in counts[system].items()}

    for system in pres['systems']:
        v = totals(system['id'])
        assert v.keys() == ref.keys()
        assert sum(v.values()).tolist() == [system[m][k] for m in ('entityLevel', 'strictLevel')
                                           for k in ('tp', 'fp', 'fn')]
    a, b = totals(W), totals(P)
    for i, row in ref.items():
        assert a[i].tolist() == [row[k] for k in ('entTp','entFp','entFn',*COLS[3:])]
        x, y = counts[W][i], counts[W+'_text_only'][i]
        assert x.keys() == y.keys() and all(np.array_equal(x[k], y[k]) for k in x)

    def category(system, cat):
        return sum(d.get(cat, np.zeros(6, int)) for d in counts[system].values()).tolist()

    breakdown = {c: {'wasm': category(W, c), 'presidio': category(P, c)} for c in classes}
    sensitivity = {}
    for drop in [(), ('EMAIL',), ('ADDRESS',), ('EMAIL', 'ADDRESS'), ('PERSON',)]:
        sensitivity['+'.join(drop) or 'all'] = paired(totals(W, drop), totals(P, drop),
                                                       {i: r['baseTemplateId'] for i, r in ref.items()})
    sensitivity['institution'] = paired(a, b, {i: r['institutionId'] for i, r in ref.items()})
    normal = {r['baseTemplateId']: i for i, r in ref.items() if r['condition'] == 'normal'}
    assert len(normal) == 50
    conditions = {}
    for condition in ('all', 'egik', 'golge', 'kirisik'):
        other = {r['baseTemplateId']: i for i, r in ref.items() if r['condition'] != 'normal'
                 and condition in ('all', r['condition'])}
        assert all(ref[normal[k]]['device'] != ref[i]['device'] for k, i in other.items())
        conditions[condition] = paired({k: a[i] for k, i in other.items()},
                                       {k: a[normal[k]] for k in other}, {k:k for k in other})
    return dict(classes=breakdown, sensitivity=sensitivity, conditions=conditions)


def visual(ref):
    entities = read_csv('wp9_entity_audit.csv')
    occurrences = read_csv('wp9_occurrence_visual_audit.csv')
    by_doc = grouped(occurrences, 'captureId')
    pixels = {r['captureId']: r for r in read_csv('wp9_capture_visual.csv')}
    assert set(pixels) == set(by_doc) == {i for i, r in ref.items() if r['gtCount']}
    assert len(entities) == 304 and len(occurrences) == 370
    assert len({(e['captureId'], e['entityId']) for e in entities}) == len(entities)
    positives = grouped(entities, 'captureId')
    for i, rows in positives.items():
        assert len(rows) == ref[i]['gtCount']
        assert sum(int(e['detected']) for e in rows) == ref[i]['entTp']
        assert sum(e['preExtOcrStatus'] != 'none' for e in rows) == ref[i]['preExtOcrReadable']
        for signal, key in [('partial','postExtOcrPartialLeaks'), ('full','postExtOcrFullLeaks')]:
            assert sum(e['postExtOcrStatus'] == signal for e in rows) == ref[i][key]
        assert (pixels[i]['pixelIntegrityBlackOk'] == '') == (int(pixels[i]['coveredPixels']) == 0)

    thresholds = {}
    for t in (80,90,95,99,100):
        row = {}
        for mode in ('box','ink'):
            key = mode + 'CoveragePct'
            row[mode] = sum(float(x[key]) >= t for x in occurrences)
            row[mode+'Docs'] = sum(all(float(x[key]) >= t for x in group) for group in by_doc.values())
        thresholds[t] = row

    mismatch, cross, repeated = [], Counter(), Counter()
    for e in entities:
        i, entity = e['captureId'], e['entityId']
        fields = [x for x in by_doc[i] if x['entityId'] == entity]
        assert len(fields) == int(e['numOccurrences']) > 0
        covered = all(x['boxPass95'] == '1' for x in fields)
        signal = e['postExtOcrStatus'] != 'none'
        found = e['detected'] == '1'
        cross[('tp' if found else 'fn') + ('Pass' if covered else 'Miss') + ('Signal' if signal else 'Quiet')] += 1
        if e['category'] == 'PERSON' and len(fields) > 1:
            repeated['all' if covered else 'some' if any(int(x['boxPass95']) for x in fields) else 'none'] += 1
        if covered == signal:
            mismatch.append(dict(captureId=i, entityId=entity, category=e['category'],
                                 fields='|'.join(x['fieldId'] for x in fields),
                                 boxPct='|'.join(x['boxCoveragePct'] for x in fields),
                                 detected=int(found), pre=e['preExtOcrStatus'], post=e['postExtOcrStatus']))
    save_csv('wp9_disagreements.csv', mismatch)
    failures = Counter()
    complete, quiet = [], []
    for i, group in by_doc.items():
        missing = {x['category'] for x in group if x['boxPass95'] == '0'}
        failures['none' if not missing else 'personOnly' if missing == {'PERSON'}
                 else 'mixed' if 'PERSON' in missing else 'other'] += 1
        if not missing:
            complete.append(i)
        if ref[i]['zeroPostLeakDoc']:
            quiet.append(i)
    names = grouped([x for x in entities if x['category'] == 'PERSON'], 'entityId')
    hits = Counter(sum(int(r['detected']) for r in group) for group in names.values())
    both = sorted(set(complete) & set(quiet))
    return dict(thresholds=thresholds, cross=cross, repeated=repeated, failures=failures,
                distinct=len(grouped(entities, 'entityId')), names=hits, disagreementCount=len(mismatch),
                complete=complete, quiet=quiet, combined=both,
                combinedTemplates=sorted({ref[i]['baseTemplateId'] for i in both}),
                noPrediction=sum(not ref[i]['detectedCount'] for i in by_doc),
                controlsWithFp=len({r['baseTemplateId'] for r in ref.values() if not r['gtCount'] and r['entFp']}),
                differentTargets={cat:len(grouped(group,'entityId')) for cat,group in grouped(entities,'category').items()})


def main():
    base = json.loads((OUT / 'external_validation_results.json').read_text())
    ref = {r['id']:r for r in base['captures']}
    assert len(ref) == 100 and len({r['institutionId'] for r in ref.values()}) == 32
    result = dict(seed=SEED, iterations=B, numpy=np.__version__, exploratory=True,
                  **compare(ref), **visual(ref))
    (OUT / 'wp9_revision.json').write_text(json.dumps(result, indent=2, allow_nan=False)+'\n')
    print('WP9:', result['cross'], result['disagreementCount'], result['combinedTemplates'])


if __name__ == '__main__':
    main()
