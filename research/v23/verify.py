"""Validate the published v2.3 snapshot without accessing private input files."""
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def check(path, expected):
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        raise SystemExit(f"Özet farklı: {path.name}")


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()


freeze = json.loads((HERE / 'FREEZE.json').read_text())
if git('rev-parse', 'HEAD:src') != freeze['candidate']['srcTree'] or git('status', '--porcelain', '--', 'src'):
    raise SystemExit('Dondurulmuş v2.3 kaynak ağacı gerekli.')
for name, digest in freeze['sha256'].items():
    check(ROOT / name, digest)
wp = HERE / 'wp9'
for line in (wp / 'SHA256SUMS').read_text().splitlines():
    digest, name = line.split(maxsplit=1)
    check(wp / name, digest)
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run([sys.executable, str(wp / 'compare.py')], cwd=tmp, check=True)
    if json.loads((Path(tmp) / 'summary.json').read_text()) != json.loads((wp / 'summary.json').read_text()):
        raise SystemExit('WP9 sayısal sonuçları eşleşmedi.')
print('v2.3 kaynak ağacı, dosya özetleri ve WP9 hesapları doğrulandı.')
