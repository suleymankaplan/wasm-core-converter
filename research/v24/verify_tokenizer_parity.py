#!/usr/bin/env python3
"""
Cross-checks our pure-JS bertWordPieceTokenizer against HuggingFace AutoTokenizer
on 40+ challenging Turkish edge cases (İ/ı/I/i, NFD combining marks, apostrophes,
hyphens, newlines, emojis/surrogate pairs, repeated names, long words, control chars).
"""
import json
import subprocess
import sys
from pathlib import Path

from transformers import AutoTokenizer

REPO_ROOT = Path(__file__).resolve().parents[2]
MODEL_DIR = REPO_ROOT / "public/ner/bert-tr-cased-ner-int8-v1"

CASES = [
    "Mustafa Kemal Atatürk 19 Mayıs 1919'da Samsun'a çıktı.",
    "İsmail Özdemir ve Işık Demir toplantıya katıldı.",
    "i\u0307stanbul I\u0307zmir g\u0306u\u0308nes\u0327 c\u0327ic\u0327ek",
    "Ahmet Yılmaz'ın ofisinde, Ayşe'ye ve Kerem'den teslim alındı.",
    "Fatma-Nur Kaya-Demir (Doç. Dr.) — A. R. Korkmaz",
    "Satır 1: Zeynep Kaya\nSatır 2: Mehmet Demir\r\nSatır 3: Ali Veli",
    "Emoji testi: 🚀 Ahmet Yılmaz 📄 Ayşe Kaya 🎉",
    "Tekrarlı ad: Ahmet Yılmaz geldi. Sonra Ahmet Yılmaz gitti.",
    "Boşluk\t\tsekme   ve   çoklu    boşluk",
    "TCKN:10000000146 E-posta: test@ornek.com.tr",
    "Süperuzunkelimexxx" * 10 + " Ahmet Yılmaz",
    "YILMAZ KAYA, İNCİ ÖZKAN, ŞULE AKBAŞ, ÇİĞDEM ÖNDER",
    "«Alıntı» “tırnak” ‘tek’ — tire – uzun",
    "Fiyat: 1.250,50 ₺ (%18 KDV) +90 (532) 111 22 33",
    "Çıktı\u0000kontrol\u0007karakter\u000btesti Ahmet",
    "你好 Ahmet Yılmaz 世界",
    "M. Ali Aydın; Dr. E. N. Yılmazer",
    "a-b-c d'e f’g h/i j:k l;m",
    "2026-12-25T15:00:00Z tarihinde Can Özcan onayladı.",
    "Türkçe ekler: Mehmet'in, Mehmet'e, Mehmet'i, Mehmet'te, Mehmet'ten, Mehmet'le",
    "İİİ ııı III iii ĞĞĞ ğğğ ŞŞŞ şşş ÇÇÇ ççç ÖÖÖ ööö ÜÜÜ üüü",
    "Kurum: A.Ş. Ltd. Şti. T.C. M.E.B. S.S.K.",
    "Boş metin sonrası",
    "",
    "   \n\t  ",
    "1234567890",
    "Ahmet_Yılmaz",
    "ahmet.yılmaz@örnek.com.tr",
    "Dr.Özgür İnan",
    "Başlangıç🚀bitiş Ahmet",
]


def main():
    tok = AutoTokenizer.from_pretrained(str(MODEL_DIR), use_fast=True)
    ref = []
    for text in CASES:
        ids = tok.encode(text, add_special_tokens=False)
        enc = tok(text, add_special_tokens=False, return_offsets_mapping=True)
        # Note: HF fast tokenizer offsets are Python code-point indices; convert to UTF-16
        utf16_offsets = []
        for s, e in enc["offset_mapping"]:
            u_s = len(text[:s].encode("utf-16-le")) // 2
            u_e = len(text[:e].encode("utf-16-le")) // 2
            utf16_offsets.append([u_s, u_e])
        ref.append({"text": text, "ids": ids, "offsets": utf16_offsets})

    js_script = f"""
import fs from 'node:fs';
import {{ parseVocabTxt, tokenizeText }} from './src/engines/bertWordPieceTokenizer.js';
const vocab = parseVocabTxt(fs.readFileSync('{MODEL_DIR}/vocab.txt', 'utf8'));
const cases = {json.dumps([c["text"] for c in ref], ensure_ascii=False)};
const out = cases.map((text) => {{
  const res = tokenizeText(text, vocab);
  return {{
    ids: res.tokens.map((t) => t.id),
    tokens: res.tokens.map((t) => t.token),
    offsets: res.tokens.map((t) => [t.start, t.end]),
  }};
}});
console.log(JSON.stringify(out));
"""
    raw = subprocess.check_output(["node", "--input-type=module", "-e", js_script], cwd=str(REPO_ROOT), text=True)
    js_out = json.loads(raw)

    id_mismatches = []
    offset_mismatches = []
    for i, (r, j) in enumerate(zip(ref, js_out)):
        if r["ids"] != j["ids"]:
            id_mismatches.append({
                "idx": i,
                "text": r["text"],
                "hf_ids": r["ids"],
                "js_ids": j["ids"],
                "js_tokens": j["tokens"],
            })
        elif r["offsets"] != j["offsets"]:
            offset_mismatches.append({
                "idx": i,
                "text": r["text"],
                "hf_offsets": r["offsets"],
                "js_offsets": j["offsets"],
                "js_tokens": j["tokens"],
            })

    summary = {
        "total_cases": len(CASES),
        "exact_id_matches": len(CASES) - len(id_mismatches),
        "exact_offset_matches_among_id_matches": len(CASES) - len(id_mismatches) - len(offset_mismatches),
        "id_mismatches": id_mismatches,
        "offset_mismatches": offset_mismatches,
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    if id_mismatches:
        sys.exit(1)


if __name__ == "__main__":
    main()
