"""Independent checks for the archived paired tests and repeat runs."""
from hashlib import sha256
from math import comb, isclose
from pathlib import Path
import json

ROOT = Path(__file__).resolve().parents[2] / 'results/paper_upgrades/redaction_audit'


def load(name):
    return json.loads((ROOT / name).read_text(encoding='utf8'))


def exact(t):
    a, b = t['v2OnlyPass_n10'], t['v2_1OnlyPass_n01']
    return min(1, 2 * sum(comb(a+b, j) for j in range(min(a,b)+1)) / 2**(a+b))


datasets = load('v2_vs_v2_1_comparison.json')['datasets']
for key in datasets[0]['mcnemar']:
    tests = [d['mcnemar'][key] for d in datasets if key in d['mcnemar']]
    previous = 0
    for i, test in enumerate(sorted(tests, key=exact)):
        p = exact(test)
        previous = min(1, max(previous, p * (len(tests)-i)))
        assert test['familySize'] == len(tests)
        assert isclose(p, test['pExact'])
        assert isclose(previous, test['pHolm'])
    print(key, len(tests), 'OK')

assert datasets[2]['mcnemar']['docZeroAny']['n'] == 9
replay = load('holdout_replay.json')
for tag, result in replay.items():
    raw = (ROOT/tag/'synth_per_document.csv').read_bytes()
    assert sha256(raw).hexdigest() == result['csvSha256']
assert replay['holdout_v2']['provenance']['datasetSha256'] == replay['holdout_v2_1']['provenance']['datasetSha256']
for i, tags in enumerate([['holdout_v2','holdout_v2_1'],['v2','v2_1']]):
    for tag, col in zip(tags, ['v2Pass','v2_1Pass']):
        rows = load(tag+'/independent_redaction_audit.json')['suites']['synth']['perDocument']
        passed = sum(1 for r in rows if r['gtCount'] and r['gtCount']==r['fullyRedactedEntities']
                     and not (r['externalOcrFullLeaks'] or r['externalOcrPartialLeaks']))
        assert passed == datasets[i]['mcnemar']['combined'][col]
print('Combined counts and replay hashes OK')
