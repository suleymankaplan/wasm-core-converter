"""Check v2.4 and recompute WP9 from numeric records in a temporary directory."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
root = here.parents[1]
freeze = json.loads((here / "FREEZE.json").read_text())


def check(path, digest):
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise SystemExit(f"Özet uyuşmazlığı: {path.name}")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=root, text=True).strip()


if git("rev-parse", "HEAD:src") != freeze["publishedSrcTree"] or git("status", "--porcelain", "--", "src"):
    raise SystemExit("Dondurulmuş v2.4 kaynak ağacı gerekli.")
for key in ("files", "modelAssets"):
    for name, spec in freeze[key].items():
        check(root / name, spec["sha256"])
with tempfile.TemporaryDirectory() as tmp:
    wp = Path(tmp) / "wp9"
    shutil.copytree(here / "wp9", wp)
    for line in (wp / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split(maxsplit=1)
        check(wp / name, digest)
    for name in ("summary.json", "paired.csv"):
        (wp / name).unlink()
    subprocess.run([sys.executable, "-I", "compare.py"], cwd=wp, check=True)
    for name in ("summary.json", "paired.csv"):
        if (wp / name).read_bytes() != (here / "wp9" / name).read_bytes():
            raise SystemExit(f"Tekrar hesaplama uyuşmazlığı: {name}")
print("v2.4 kaynakları, model ve WP9 hesapları doğrulandı.")
