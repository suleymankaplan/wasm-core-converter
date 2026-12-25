#!/usr/bin/env python3
"""
Verifies strict disjointness of families, individual name tokens (first/last),
person values, companies, domains, streets, IDs, trap words, and degraded-copy
grouping across dev, cal, and locked_control.
Does NOT inspect locked_control image/PDF content.
"""
import importlib.util
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CORPUS_ROOT = REPO_ROOT / "research/v24/work/v24_corpus"
AUDIT_OUT = CORPUS_ROOT / "split_audit.json"
GEN_PATH = Path(__file__).resolve().parent / "generate_v24_corpus.py"


def norm(s: str) -> str:
    return " ".join(str(s or "").strip().lower().split())


def load_gen():
    spec = importlib.util.spec_from_file_location("gen_v24", GEN_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    gen = load_gen()
    splits = ["dev", "cal", "locked_control"]
    manifests = {
        sp: json.loads((CORPUS_ROOT / f"{sp}_manifest.json").read_text(encoding="utf-8"))
        for sp in splits
    }

    family_sets = {}
    value_sets = {}
    token_sets = {}
    pool_checks = {}
    doc_id_sets = {}
    degraded_grouping_ok = True

    trap_words = {norm(w) for w, _ in gen.ORDINARY_TR_WORD_TRAPS}

    for sp, m in manifests.items():
        family_sets[sp] = set(m["positiveFamilies"]) | set(m["negativeFamilies"])
        vals = {"PERSON": set(), "TCKN": set(), "VKN": set(), "IBAN": set(), "ADDRESS": set()}
        doc_ids = set()
        for doc in m["documents"]:
            doc_ids.add(doc["id"])
            for pg in doc["pages"]:
                for occ in pg["imageOccurrences"]:
                    cat = occ["category"]
                    if cat in vals:
                        vals[cat].add(norm(occ["value"]))
        doc_id_sets[sp] = doc_ids
        value_sets[sp] = vals
        p = gen.POOLS[sp]
        token_sets[sp] = {norm(w) for w in p["first_m"] + p["first_f"] + p["last"]}
        pool_checks[sp] = {
            "companies": {norm(x) for x in p["companies"]},
            "domains": {norm(x) for x in p["domains"]},
            "streets": {norm(x) for x in p["streets"]},
            "mahalle": {norm(x) for x in p["mahalle"]},
        }
        for deg in m.get("degradedCopies", []):
            if deg.get("baseDocId") not in doc_ids or not deg.get("isDegradedCopy"):
                degraded_grouping_ok = False

    overlaps = {}
    pairs = [("dev", "cal"), ("dev", "locked_control"), ("cal", "locked_control")]
    all_ok = degraded_grouping_ok

    for a, b in pairs:
        key = f"{a}_vs_{b}"
        fam_ov = sorted(family_sets[a] & family_sets[b])
        doc_ov = sorted(doc_id_sets[a] & doc_id_sets[b])
        val_ov = {cat: sorted(value_sets[a][cat] & value_sets[b][cat]) for cat in value_sets[a]}
        tok_ov = sorted(token_sets[a] & token_sets[b])
        comp_ov = sorted(pool_checks[a]["companies"] & pool_checks[b]["companies"])
        dom_ov = sorted(pool_checks[a]["domains"] & pool_checks[b]["domains"])
        str_ov = sorted(pool_checks[a]["streets"] & pool_checks[b]["streets"])
        mah_ov = sorted(pool_checks[a]["mahalle"] & pool_checks[b]["mahalle"])
        has_any = bool(fam_ov or doc_ov or tok_ov or comp_ov or dom_ov or str_ov or mah_ov or any(val_ov.values()))
        if has_any:
            all_ok = False
        overlaps[key] = {
            "familyOverlapCount": len(fam_ov),
            "docIdOverlapCount": len(doc_ov),
            "nameTokenOverlap": tok_ov,
            "companyOverlap": comp_ov,
            "domainOverlap": dom_ov,
            "streetOverlap": str_ov,
            "mahalleOverlap": mah_ov,
            "entityOverlapCounts": {k: len(v) for k, v in val_ov.items()},
        }

    trap_overlaps = {sp: sorted(token_sets[sp] & trap_words) for sp in splits}
    if any(trap_overlaps.values()):
        all_ok = False

    report = {
        "allDisjoint": all_ok,
        "degradedCopiesGroupedSameSplit": degraded_grouping_ok,
        "splitCounts": {
            sp: {
                "positiveFamilies": len(m["positiveFamilies"]),
                "negativeFamilies": len(m["negativeFamilies"]),
                "baseDocs": m["totalBaseDocs"],
                "degradedCopies": m["totalDegradedCopies"],
                "uniquePersonValues": len(value_sets[sp]["PERSON"]),
                "uniqueAddressValues": len(value_sets[sp]["ADDRESS"]),
            }
            for sp, m in manifests.items()
        },
        "pairwiseOverlaps": overlaps,
        "trapWordOverlaps": trap_overlaps,
    }
    AUDIT_OUT.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if not all_ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
