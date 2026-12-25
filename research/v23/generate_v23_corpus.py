#!/usr/bin/env python3
"""
Independent 14-family synthetic corpus generator for WasmDoc v2.3 (WasmDoc-V23-Synth).

Key guarantees:
- Zero imports from src/ (completely independent checksum generators and layout renderers).
- Exact draw-time ground truth recorded as physical occurrences (occurrenceId, entityId,
  category, value, page, boxes, polys) for BOTH digital PDF (ReportLab TTF, A4 595.28x841.89 pt,
  projected to pdfScale=2.0 -> 1191x1684 px) and clean PNG (PIL, 1240x1754 px).
- Strict template-family, vocabulary, font, and identity-value disjointness between DEV (9 families)
  and INTERNAL_LOCKED (5 families).
- Degraded image copies (S2 lighting/shadow PNG, S4 micro-rotation+blur+noise+JPEG q=70) are
  created for the first 2 documents of each family, explicitly flagged as `isDegradedCopy=True`
  so they are never counted as independent documents.
"""

import hashlib
import io
import json
import math
import os
import random
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as rl_canvas

REPO_ROOT = Path(__file__).resolve().parents[2]
WORK_DIR = REPO_ROOT / "research/v23/work"
CORPUS_DIR = WORK_DIR / "v23_corpus"
SPOTCHECK_DIR = WORK_DIR / "gt_spotcheck"

DEV_SEED = 20262301
LOCKED_SEED = 20262302

# PNG pixel page dimensions (A4 ratio)
IMG_W = 1240
IMG_H = 1754

# PDF point page dimensions (ISO A4) and 2.0x raster dimensions (144 DPI)
PDF_W = 595.28
PDF_H = 841.89
PDF_SCALE = 2.0
PDF_RASTER_W = round(PDF_W * PDF_SCALE)   # 1191
PDF_RASTER_H = round(PDF_H * PDF_SCALE)   # 1684

# Scale factor between IMG coordinate design space and PDF point space
DESIGN_TO_PDF = PDF_W / IMG_W

FONTS = {
    "arial": (
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    ),
    "times": (
        "/System/Library/Fonts/Supplemental/Times New Roman.ttf",
        "/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf",
    ),
    "tahoma": (
        "/System/Library/Fonts/Supplemental/Tahoma.ttf",
        "/System/Library/Fonts/Supplemental/Tahoma Bold.ttf",
    ),
    "courier": (
        "/System/Library/Fonts/Supplemental/Courier New.ttf",
        "/System/Library/Fonts/Supplemental/Courier New Bold.ttf",
    ),
    "georgia": (
        "/System/Library/Fonts/Supplemental/Georgia.ttf",
        "/System/Library/Fonts/Supplemental/Georgia Bold.ttf",
    ),
    "verdana": (
        "/System/Library/Fonts/Supplemental/Verdana.ttf",
        "/System/Library/Fonts/Supplemental/Verdana Bold.ttf",
    ),
    "trebuchet": (
        "/System/Library/Fonts/Supplemental/Trebuchet MS.ttf",
        "/System/Library/Fonts/Supplemental/Trebuchet MS Bold.ttf",
    ),
}

_REGISTERED_RL_FONTS = {}


def register_rl_font(family: str, bold: bool = False) -> str:
    key = (family, bold)
    if key in _REGISTERED_RL_FONTS:
        return _REGISTERED_RL_FONTS[key]
    reg_path, bold_path = FONTS[family]
    rl_name = f"WD_{family}_{'B' if bold else 'R'}"
    pdfmetrics.registerFont(TTFont(rl_name, bold_path if bold else reg_path))
    _REGISTERED_RL_FONTS[key] = rl_name
    return rl_name


def ascii_fold(s: str) -> str:
    table = str.maketrans("çÇğĞıİIöÖşŞüÜ", "ccggiiioossuu")
    out = []
    for ch in s.translate(table).lower():
        if ch.isalnum():
            out.append(ch)
        else:
            out.append(".")
    folded = "".join(out)
    while ".." in folded:
        folded = folded.replace("..", ".")
    return folded.strip(".")


def tr_upper(s: str) -> str:
    return s.replace("i", "İ").replace("ı", "I").upper()


# ---------------------------------------------------------------------------
# Strictly disjoint vocabulary pools for DEV vs INTERNAL_LOCKED
# ---------------------------------------------------------------------------
POOLS = {
    "dev": {
        "fonts": ["arial", "times", "tahoma", "courier"],
        "first_m": [
            "Adem", "Ahmet", "Batuhan", "Cemal", "Deniz", "Emrah", "Ferhat",
            "Gökdeniz", "Harun", "İsmail", "Kadir", "Lokman", "Mahmut",
            "Necati", "Orhan", "Özgür", "Recep", "Sami", "Tarik", "Utku",
            "Vedat", "Yalçın", "Zafer", "Burak", "Cihan", "Engin",
        ],
        "first_f": [
            "Aylin", "Betül", "Ceyda", "Dilek", "Eda", "Filiz", "Gonca",
            "Hatice", "İnci", "Kader", "Leyla", "Meryem", "Nazan", "Özlem",
            "Perihan", "Reyhan", "Sinem", "Şule", "Tülay", "Ülkü", "Vildan",
            "Yeliz", "Zümrüt", "Berna", "Çiğdem", "Duygu",
        ],
        "last": [
            "Akbaş", "Balkan", "Çoban", "Demirel", "Erdem", "Gökçe", "Halıcı",
            "Irmak", "Karaca", "Köse", "Mete", "Nacar", "Ocak", "Özcan",
            "Pektaş", "Sarıkaya", "Şeker", "Taşkın", "Uysal", "Vural",
            "Yılmazer", "Akar", "Bayram", "Çiftçi", "Dönmez", "Erol",
            "Güçlü", "İnce", "Kızıl", "Önder",
        ],
        "domains": [
            "dev-ornek.com.tr",
            "deneme-posta.org.tr",
            "sentetik-iletisim.net.tr",
            "ornek-katalog.com",
            "test-hizmet.org",
            "lab-posta.net",
        ],
        "cities": [
            ("Ankara", ["Çankaya", "Yenimahalle", "Etimesgut", "Mamak"]),
            ("İstanbul", ["Kadıköy", "Şişli", "Maltepe", "Kartal"]),
            ("İzmir", ["Bornova", "Karşıyaka", "Bayraklı", "Buca"]),
            ("Bursa", ["Nilüfer", "Osmangazi", "Yıldırım"]),
            ("Konya", ["Selçuklu", "Meram", "Karatay"]),
            ("Eskişehir", ["Odunpazarı", "Tepebaşı"]),
        ],
        "mahalle": [
            "Barbaros", "Bahçelievler", "Cumhuriyet", "Fener", "Göztepe",
            "Hürriyet", "İnönü", "Kültür", "Meşrutiyet", "Zafer", "Çınar",
            "Gülbahar",
        ],
        "sokak": [
            "Begonya Sokak", "Ihlamur Caddesi", "Karanfil Sokak", "Lale Caddesi",
            "Menekşe Sokak", "Papatya Caddesi", "Söğüt Sokak", "Defne Caddesi",
            "Mithatpaşa Caddesi", "Çınar Bulvarı",
        ],
        "companies": [
            "Kuzey Anadolu Yazılım A.Ş.",
            "Boğaziçi Teknoloji Sistemleri Ltd. Şti.",
            "Marmara Ekipman San. Tic. A.Ş.",
            "İç Anadolu Danışmanlık A.Ş.",
            "Karadeniz Lojistik Hizmetleri Ltd. Şti.",
            "Toros Otomasyon Sanayi A.Ş.",
        ],
        "institutions": [
            "ANKARA BÖLGE İDARİ İNCELEME KURULU",
            "İZMİR İL SAĞLIK HİZMETLERİ MÜDÜRLÜĞÜ",
            "BURSA TEKNİK STANDARDİZASYON MERKEZİ",
            "KONYA BİLGİ İŞLEM DAİRE BAŞKANLIĞI",
        ],
        "trap_domains": [
            "BILGIsistemleri.com",
            "OpenPortal.org",
            "ABCTeknoloji.com.tr",
            "www.ornek-platform.com",
            "https://destek.sentetik-kurum.org",
        ],
        "phone_prefixes": ["530", "531", "532", "533", "534", "535", "536"],
        "bank_codes": ["00010", "00012", "00015", "00032"],
        "card_prefixes": ["4532", "5412", "9792"],
    },
    "internal_locked": {
        "fonts": ["georgia", "verdana", "trebuchet"],
        "first_m": [
            "Alparslan", "Bora", "Can", "Doruk", "Efe", "Fırat", "Gürkan",
            "Haluk", "İlhan", "Kerim", "Mert", "Nihat", "Oğuzhan", "Poyraz",
            "Rıdvan", "Selçuk", "Tayfun", "Uğur", "Volkan", "Yavuz",
        ],
        "first_f": [
            "Aslıhan", "Berfin", "Cansu", "Defne", "Eylül", "Funda", "Gizem",
            "Handan", "Ilgın", "Jale", "Kübra", "Melike", "Nihal", "Oya",
            "Pelin", "Rüya", "Selin", "Tuğçe", "Yasemin", "Zeynep",
        ],
        "last": [
            "Akıncı", "Bilgin", "Ceylan", "Dağlı", "Ekinci", "Göktürk", "İleri",
            "Kalkan", "Mutlu", "Noyan", "Oral", "Parlak", "Sağlam", "Soylu",
            "Şanlı", "Tuncer", "Ünlü", "Varol", "Yalın", "Zengin",
        ],
        "domains": [
            "kilit-posta.com.tr",
            "arsiv-deneme.org.tr",
            "kurum-kilit.net.tr",
            "sentez-adres.org",
            "test-eposta.com",
        ],
        "cities": [
            ("Antalya", ["Muratpaşa", "Konyaaltı", "Kepez"]),
            ("Adana", ["Seyhan", "Çukurova", "Yüreğir"]),
            ("Trabzon", ["Ortahisar", "Akçaabat", "Yomra"]),
            ("Gaziantep", ["Şahinbey", "Şehitkamil"]),
            ("Mersin", ["Yenişehir", "Mezitli", "Toroslar"]),
            ("Samsun", ["Atakum", "İlkadım"]),
        ],
        "mahalle": [
            "Adalet", "Altınkum", "Bağlarbaşı", "Çamlıca", "Esentepe",
            "Güzelyalı", "İstasyon", "Kocatepe", "Pınarbaşı", "Yeşiltepe",
        ],
        "sokak": [
            "Akasya Sokak", "Badem Caddesi", "Erguvan Sokak", "Kavak Caddesi",
            "Manolya Sokak", "Nergis Caddesi", "Orkide Sokak", "Sedir Bulvarı",
            "Yasemin Sokak", "Zambak Caddesi",
        ],
        "companies": [
            "Körfez Enerji ve Dağıtım A.Ş.",
            "Poyraz İletişim Sistemleri Ltd. Şti.",
            "Doğu Bilişim ve Güvenlik A.Ş.",
            "Akdeniz Mühendislik Hizmetleri A.Ş.",
            "Ege Akademi Eğitim ve Danışmanlık A.Ş.",
        ],
        "institutions": [
            "ANTALYA TİCARET VE ARŞİV MÜDÜRLÜĞÜ",
            "TRABZON BÖLGE DENETİM KURULU BAŞKANLIĞI",
            "ADANA KURUMSAL İŞLEMLER DAİRESİ",
            "MERSİN LOJİSTİK KOORDİNASYON MERKEZİ",
        ],
        "trap_domains": [
            "VERImerkezi.com",
            "GlobalSistem.org",
            "KatalogPortal.net.tr",
            "www.deneme-arsiv.org",
            "https://bilgi.kilit-ornek.com",
        ],
        "phone_prefixes": ["541", "542", "543", "544", "545", "553", "555"],
        "bank_codes": ["00046", "00062", "00064", "00111"],
        "card_prefixes": ["4916", "5218", "9792"],
    },
}

# ---------------------------------------------------------------------------
# Independent checksum validators & generators (ZERO imports from src/)
# ---------------------------------------------------------------------------
def is_valid_tckn(val: str) -> bool:
    d = [int(c) for c in val if c.isdigit()]
    if len(d) != 11 or d[0] == 0:
        return False
    odd = d[0] + d[2] + d[4] + d[6] + d[8]
    even = d[1] + d[3] + d[5] + d[7]
    if ((odd * 7 - even) % 10) != d[9]:
        return False
    return (sum(d[:10]) % 10) == d[10]


def gen_tckn(rng: random.Random, used: set) -> str:
    while True:
        d = [rng.randint(1, 9)] + [rng.randint(0, 9) for _ in range(8)]
        odd = d[0] + d[2] + d[4] + d[6] + d[8]
        even = d[1] + d[3] + d[5] + d[7]
        d10 = (odd * 7 - even) % 10
        d.append(d10)
        d.append(sum(d) % 10)
        s = "".join(str(x) for x in d)
        if is_valid_tckn(s) and s not in used:
            used.add(s)
            return s


def gen_invalid_11(rng: random.Random) -> str:
    while True:
        s = str(rng.randint(1, 9)) + "".join(str(rng.randint(0, 9)) for _ in range(10))
        if not is_valid_tckn(s):
            return s


def is_valid_vkn(val: str) -> bool:
    d = [int(c) for c in val if c.isdigit()]
    if len(d) != 10:
        return False
    total = 0
    for i in range(9):
        tmp = (d[i] + (9 - i)) % 10
        p = (tmp * (2 ** (9 - i))) % 9
        total += 9 if (tmp != 0 and p == 0) else p
    check = (10 - (total % 10)) % 10
    return check == d[9]


def gen_vkn(rng: random.Random, used: set) -> str:
    while True:
        d = [rng.randint(1, 9)] + [rng.randint(0, 9) for _ in range(8)]
        total = 0
        for i in range(9):
            tmp = (d[i] + (9 - i)) % 10
            p = (tmp * (2 ** (9 - i))) % 9
            total += 9 if (tmp != 0 and p == 0) else p
        d.append((10 - (total % 10)) % 10)
        s = "".join(str(x) for x in d)
        if is_valid_vkn(s) and s not in used:
            used.add(s)
            return s


def gen_invalid_10(rng: random.Random) -> str:
    while True:
        s = str(rng.randint(6, 9)) + "".join(str(rng.randint(0, 9)) for _ in range(9))
        if not is_valid_vkn(s):
            return s


def mod97(num_str: str) -> int:
    rem = 0
    for ch in num_str:
        rem = (rem * 10 + (ord(ch) - 48)) % 97
    return rem


def is_valid_tr_iban(val: str) -> bool:
    clean = val.replace(" ", "").replace("-", "").upper()
    if len(clean) != 26 or not clean.startswith("TR"):
        return False
    rearr = clean[4:] + clean[:4]
    num = "".join(str(ord(c) - 55) if c.isalpha() else c for c in rearr)
    return mod97(num) == 1


def gen_iban(rng: random.Random, bank_codes: list, used: set, grouped: bool = True) -> str:
    while True:
        bank = rng.choice(bank_codes)
        acct = "".join(str(rng.randint(0, 9)) for _ in range(16))
        bban = f"{bank}0{acct}"
        check = 98 - mod97(f"{bban}292700")
        compact = f"TR{check:02d}{bban}"
        if is_valid_tr_iban(compact) and compact not in used:
            used.add(compact)
            if grouped:
                return " ".join(compact[i:i + 4] for i in range(0, 26, 4))
            return compact


def luhn_valid(digits: str) -> bool:
    if not digits.isdigit() or not (13 <= len(digits) <= 19):
        return False
    total = 0
    dbl = False
    for ch in reversed(digits):
        n = ord(ch) - 48
        if dbl:
            n *= 2
            if n > 9:
                n -= 9
        total += n
        dbl = not dbl
    return total % 10 == 0


def gen_card(rng: random.Random, prefixes: list, used: set, sep: str = " ") -> str:
    while True:
        pref = rng.choice(prefixes)
        body = [int(c) for c in pref]
        while len(body) < 15:
            body.append(rng.randint(0, 9))
        # compute luhn check digit
        total = 0
        dbl = True
        for n in reversed(body):
            v = n * 2 if dbl else n
            if v > 9:
                v -= 9
            total += v
            dbl = not dbl
        check = (10 - (total % 10)) % 10
        raw = "".join(str(x) for x in body) + str(check)
        if luhn_valid(raw) and raw not in used:
            used.add(raw)
            return sep.join(raw[i:i + 4] for i in range(0, 16, 4))


def gen_invalid_16(rng: random.Random) -> str:
    while True:
        raw = str(rng.choice([7, 8])) + "".join(str(rng.randint(0, 9)) for _ in range(15))
        if not luhn_valid(raw):
            return "-".join(raw[i:i + 4] for i in range(0, 16, 4))


def gen_phone(rng: random.Random, prefixes: list, used: set, fmt: int = 0) -> str:
    while True:
        op = rng.choice(prefixes)
        a = f"{rng.randint(100, 999)}"
        b = f"{rng.randint(10, 99)}"
        c = f"{rng.randint(10, 99)}"
        digits = f"{op}{a}{b}{c}"
        if digits in used:
            continue
        used.add(digits)
        if fmt % 4 == 0:
            return f"+90 {op} {a} {b} {c}"
        if fmt % 4 == 1:
            return f"0{op} {a} {b} {c}"
        if fmt % 4 == 2:
            return f"0 ({op}) {a} {b} {c}"
        return f"0{op}-{a}-{b}-{c}"


def gen_date(rng: random.Random, y0: int, y1: int) -> str:
    return f"{rng.randint(1, 28):02d}.{rng.randint(1, 12):02d}.{rng.randint(y0, y1)}"


def gen_identity(rng: random.Random, pool: dict, used: dict, seq: int) -> dict:
    # Ensure disjoint full names across splits
    for _ in range(200):
        first = rng.choice(pool["first_m"] if seq % 2 == 0 else pool["first_f"])
        last = rng.choice(pool["last"])
        full = f"{first} {last}"
        if full not in used["PERSON"]:
            used["PERSON"].add(full)
            break
    else:
        raise RuntimeError("Exhausted unique names")

    while True:
        sfx = str(rng.randint(10, 99)) if seq % 3 == 0 else ""
        email = f"{ascii_fold(first)}.{ascii_fold(last)}{sfx}@{rng.choice(pool['domains'])}"
        if email not in used["EMAIL"]:
            used["EMAIL"].add(email)
            break

    while True:
        city, districts = rng.choice(pool["cities"])
        dist = rng.choice(districts)
        mah = rng.choice(pool["mahalle"])
        sok = rng.choice(pool["sokak"])
        no = rng.randint(2, 165)
        kat = rng.randint(1, 8)
        daire = rng.randint(1, 24)
        pk = f"{rng.randint(10, 81)}{rng.randint(100, 999)}"
        addr_line1 = f"{mah} Mahallesi {sok} No: {no}"
        addr_line2 = f"Kat: {kat} Daire: {daire} {pk} {dist} / {city}"
        single_addr = f"{mah} Mah. {sok} No: {no}/{daire} {dist}, {city}"
        if single_addr not in used["ADDRESS"] and f"{addr_line1} {addr_line2}" not in used["ADDRESS"]:
            used["ADDRESS"].add(single_addr)
            used["ADDRESS"].add(f"{addr_line1} {addr_line2}")
            break

    return {
        "id": f"ent_{seq}",
        "name": full,
        "name_upper": tr_upper(full),
        "tckn": gen_tckn(rng, used["TCKN"]),
        "vkn": gen_vkn(rng, used["VKN"]),
        "iban": gen_iban(rng, pool["bank_codes"], used["IBAN"], grouped=(seq % 4 != 3)),
        "card": gen_card(rng, pool["card_prefixes"], used["CREDIT_CARD"], sep=("-" if seq % 3 == 0 else " ")),
        "phone": gen_phone(rng, pool["phone_prefixes"], used["PHONE"], fmt=seq),
        "email": email,
        "birth_date": gen_date(rng, 1962, 2003),
        "addr_line1": addr_line1,
        "addr_line2": addr_line2,
        "addr_multi": f"{addr_line1}\n{addr_line2}",
        "addr_single": single_addr,
    }


# ---------------------------------------------------------------------------
# Dual-backend Document Canvas (simultaneous PIL PNG + ReportLab PDF drawing)
# with exact draw-time physical occurrence recording!
# ---------------------------------------------------------------------------
class DualPage:
    def __init__(self, page_num: int, font_family: str, pdf_c):
        self.page_num = page_num
        self.font_family = font_family
        self.pdf_c = pdf_c
        self.img = Image.new("RGB", (IMG_W, IMG_H), (253, 253, 251))
        self.draw = ImageDraw.Draw(self.img)
        self.img_font_cache = {}
        self.img_occs = []   # list of {occId, entityId, category, value, page, boxes}
        self.pdf_occs = []   # list of {occId, entityId, category, value, page, boxes}
        self._img_occ_map = {}
        self._pdf_occ_map = {}

    def _pil_font(self, size_px: float, bold: bool = False):
        key = (round(size_px, 1), bold)
        if key not in self.img_font_cache:
            reg, bld = FONTS[self.font_family]
            self.img_font_cache[key] = ImageFont.truetype(bld if bold else reg, max(8, int(round(size_px))))
        return self.img_font_cache[key]

    def _record_box(self, store_list, store_map, meta: dict, box: dict):
        if not meta:
            return
        oid = meta["occId"]
        if oid not in store_map:
            entry = {
                "occurrenceId": oid,
                "entityId": meta["entityId"],
                "category": meta["category"],
                "value": meta["value"],
                "page": self.page_num,
                "boxes": [],
            }
            store_map[oid] = entry
            store_list.append(entry)
        store_map[oid]["boxes"].append(box)

    def rect(self, x0, y0, x1, y1, fill=None, stroke=None, stroke_w=1.5):
        # PIL
        fill_rgb = tuple(int(c * 255) for c in fill) if fill else None
        stroke_rgb = tuple(int(c * 255) for c in stroke) if stroke else None
        self.draw.rectangle([x0, y0, x1, y1], fill=fill_rgb, outline=stroke_rgb, width=max(1, int(round(stroke_w))))
        # PDF
        px0 = x0 * DESIGN_TO_PDF
        pw = (x1 - x0) * DESIGN_TO_PDF
        ph = (y1 - y0) * DESIGN_TO_PDF
        py0 = PDF_H - y1 * DESIGN_TO_PDF
        self.pdf_c.saveState()
        if stroke:
            self.pdf_c.setStrokeColorRGB(*stroke)
            self.pdf_c.setLineWidth(stroke_w * DESIGN_TO_PDF)
        if fill:
            self.pdf_c.setFillColorRGB(*fill)
        self.pdf_c.rect(px0, py0, pw, ph, stroke=1 if stroke else 0, fill=1 if fill else 0)
        self.pdf_c.restoreState()

    def line(self, x0, y0, x1, y1, stroke=(0.65, 0.68, 0.72), stroke_w=1.5):
        stroke_rgb = tuple(int(c * 255) for c in stroke)
        self.draw.line([(x0, y0), (x1, y1)], fill=stroke_rgb, width=max(1, int(round(stroke_w))))
        self.pdf_c.saveState()
        self.pdf_c.setStrokeColorRGB(*stroke)
        self.pdf_c.setLineWidth(stroke_w * DESIGN_TO_PDF)
        self.pdf_c.line(x0 * DESIGN_TO_PDF, PDF_H - y0 * DESIGN_TO_PDF, x1 * DESIGN_TO_PDF, PDF_H - y1 * DESIGN_TO_PDF)
        self.pdf_c.restoreState()

    def draw_text(self, x, y_top, text: str, size_px=21, bold=False, color=(0.08, 0.09, 0.11), spans=None):
        """
        Draws a single line at (x, y_top) in IMG design coordinates on BOTH PIL and PDF.
        `spans`: optional list of dicts {start, end, occId, entityId, category, value}.
        """
        if not text:
            return
        # --- PIL ---
        fnt = self._pil_font(size_px, bold=bold)
        rgb = tuple(int(c * 255) for c in color)
        self.draw.text((x, y_top), text, fill=rgb, font=fnt)

        if spans:
            for sp in spans:
                s, e = sp["start"], sp["end"]
                if e <= s:
                    continue
                sub = text[s:e]
                if not sub.strip():
                    continue
                lead = len(sub) - len(sub.lstrip())
                trimmed = sub.strip()
                prefix_w = self.draw.textlength(text[: s + lead], font=fnt)
                bx0, by0, bx1, by1 = self.draw.textbbox((x + prefix_w, y_top), trimmed, font=fnt)
                self._record_box(
                    self.img_occs,
                    self._img_occ_map,
                    sp,
                    {"x0": round(float(bx0), 2), "y0": round(float(by0), 2), "x1": round(float(bx1), 2), "y1": round(float(by1), 2)},
                )

        # --- PDF (ReportLab) ---
        rl_name = register_rl_font(self.font_family, bold=bold)
        font_pt = size_px * DESIGN_TO_PDF
        face = pdfmetrics.getFont(rl_name).face
        ascent_pt = (face.ascent / 1000.0) * font_pt
        descent_pt = (face.descent / 1000.0) * font_pt  # negative

        x_pt = x * DESIGN_TO_PDF
        # Align top of font box with y_top (scaled) so PIL and PDF lines align visually
        baseline_pt = PDF_H - y_top * DESIGN_TO_PDF - ascent_pt * 0.96

        self.pdf_c.saveState()
        self.pdf_c.setFillColorRGB(*color)
        self.pdf_c.setFont(rl_name, font_pt)
        self.pdf_c.drawString(x_pt, baseline_pt, text)
        self.pdf_c.restoreState()

        if spans:
            sx = PDF_RASTER_W / PDF_W
            sy = PDF_RASTER_H / PDF_H
            y_top_pt = baseline_pt + ascent_pt * 0.95
            y_bot_pt = baseline_pt + descent_pt * 0.90
            for sp in spans:
                s, e = sp["start"], sp["end"]
                if e <= s:
                    continue
                sub = text[s:e]
                if not sub.strip():
                    continue
                lead = len(sub) - len(sub.lstrip())
                trimmed = sub.strip()
                sub_x0_pt = x_pt + pdfmetrics.stringWidth(text[: s + lead], rl_name, font_pt)
                sub_x1_pt = sub_x0_pt + pdfmetrics.stringWidth(trimmed, rl_name, font_pt)
                self._record_box(
                    self.pdf_occs,
                    self._pdf_occ_map,
                    sp,
                    {
                        "x0": round(sub_x0_pt * sx, 2),
                        "y0": round((PDF_H - y_top_pt) * sy, 2),
                        "x1": round(sub_x1_pt * sx, 2),
                        "y1": round((PDF_H - y_bot_pt) * sy, 2),
                    },
                )

    def draw_labeled_value(self, x, y_top, label: str, value: str, occ_meta: dict, size_px=21, bold_label=False):
        full = f"{label}{value}"
        spans = None
        if occ_meta and value:
            start = len(label)
            spans = [{**occ_meta, "start": start, "end": start + len(value)}]
        self.draw_text(x, y_top, full, size_px=size_px, bold=bold_label, spans=spans)

    def wrap_rich_paragraph(self, x, y_top, max_w, segments, size_px=20, line_h=33, color=(0.09, 0.10, 0.12)):
        """
        Draws wrapped paragraph composed of `segments`: list of (text, occ_meta_or_None).
        Preserves exact character spans across wrapped lines; returns next y_top.
        """
        full_text = ""
        seg_spans = []
        for txt, meta in segments:
            start = len(full_text)
            full_text += txt
            end = len(full_text)
            if meta and txt.strip():
                seg_spans.append({**meta, "start": start, "end": end})

        fnt = self._pil_font(size_px, bold=False)
        rl_name = register_rl_font(self.font_family, bold=False)
        font_pt = size_px * DESIGN_TO_PDF
        max_w_pt = max_w * DESIGN_TO_PDF

        # Tokenize words with original [start, end) offsets
        tokens = []
        i = 0
        n = len(full_text)
        while i < n:
            while i < n and full_text[i].isspace():
                i += 1
            if i >= n:
                break
            j = i
            while j < n and not full_text[j].isspace():
                j += 1
            tokens.append((i, j, full_text[i:j]))
            i = j

        lines = []
        cur_start = None
        cur_end = None
        for ts, te, _tw in tokens:
            if cur_start is None:
                cur_start, cur_end = ts, te
            else:
                cand = full_text[cur_start:te]
                w_pil = self.draw.textlength(cand, font=fnt)
                w_pdf = pdfmetrics.stringWidth(cand, rl_name, font_pt)
                if w_pil <= max_w and w_pdf <= max_w_pt:
                    cur_end = te
                else:
                    lines.append((cur_start, cur_end))
                    cur_start, cur_end = ts, te
        if cur_start is not None:
            lines.append((cur_start, cur_end))

        y = y_top
        for ls, le in lines:
            line_txt = full_text[ls:le]
            line_spans = []
            for sp in seg_spans:
                ov_s = max(ls, sp["start"])
                ov_e = min(le, sp["end"])
                if ov_e > ov_s:
                    line_spans.append({**sp, "start": ov_s - ls, "end": ov_e - ls})
            self.draw_text(x, y, line_txt, size_px=size_px, color=color, spans=line_spans)
            y += line_h
        return y


class DualDocBuilder:
    def __init__(self, doc_id: str, family: str, split: str, font_family: str, pdf_path: Path):
        self.doc_id = doc_id
        self.family = family
        self.split = split
        self.font_family = font_family
        self.pdf_path = pdf_path
        pdf_path.parent.mkdir(parents=True, exist_ok=True)
        self.pdf_c = rl_canvas.Canvas(str(pdf_path), pagesize=(PDF_W, PDF_H))
        self.pdf_c.setTitle(doc_id)
        self.pages = []
        self._occ_seq = 0
        self.declared_entities = []

    def new_page(self) -> DualPage:
        if self.pages:
            self.pdf_c.showPage()
        p = DualPage(len(self.pages) + 1, self.font_family, self.pdf_c)
        # Subtle outer border
        p.rect(36, 36, IMG_W - 36, IMG_H - 36, fill=None, stroke=(0.82, 0.84, 0.87), stroke_w=1.5)
        self.pages.append(p)
        return p

    def occ(self, ent_id: str, category: str, value: str) -> dict:
        self._occ_seq += 1
        return {
            "occId": f"{self.doc_id}_occ_{self._occ_seq:03d}",
            "entityId": ent_id,
            "category": category,
            "value": value,
        }

    def footer(self, p: DualPage, total_pages: int):
        txt = f"Sayfa {p.page_num} / {total_pages}   |   Belge Ref: {self.doc_id}"
        p.draw_text(82, IMG_H - 76, txt, size_px=15, color=(0.45, 0.48, 0.53))

    def save(self, img_dir: Path):
        self.pdf_c.save()
        img_paths = []
        for p in self.pages:
            ip = img_dir / f"{self.doc_id}_p{p.page_num}.png"
            p.img.save(ip, format="PNG", compress_level=6)
            img_paths.append(ip)
        return img_paths


def box_to_poly(b: dict):
    return [
        [b["x0"], b["y0"]],
        [b["x1"], b["y0"]],
        [b["x1"], b["y1"]],
        [b["x0"], b["y1"]],
    ]


def attach_polys(occs: list) -> list:
    out = []
    for o in occs:
        polys = [box_to_poly(b) for b in o["boxes"]]
        out.append({**o, "polys": polys})
    return out


# ---------------------------------------------------------------------------
# Banner helper
# ---------------------------------------------------------------------------
ACCENTS = [
    ((0.10, 0.22, 0.40), (0.93, 0.96, 0.99)),
    ((0.10, 0.34, 0.28), (0.92, 0.97, 0.95)),
    ((0.25, 0.27, 0.35), (0.94, 0.95, 0.97)),
    ((0.39, 0.16, 0.22), (0.98, 0.94, 0.95)),
]


def draw_banner(p: DualPage, title: str, subtitle: str, accent_idx: int):
    fg, bg = ACCENTS[accent_idx % len(ACCENTS)]
    p.rect(72, 68, IMG_W - 72, 178, fill=bg, stroke=fg, stroke_w=2.0)
    p.rect(72, 68, 84, 178, fill=fg, stroke=None)
    p.draw_text(102, 86, title, size_px=28, bold=True, color=fg)
    p.draw_text(102, 134, subtitle, size_px=18, color=(0.20, 0.22, 0.26))
    return 206


# ---------------------------------------------------------------------------
# 9 DEV + 5 INTERNAL_LOCKED layout family builders
# ---------------------------------------------------------------------------
def build_document(doc_id: str, family: str, split: str, idx: int, rng: random.Random, pool: dict, used: dict, pdf_path: Path, img_dir: Path):
    font_family = pool["fonts"][idx % len(pool["fonts"])]
    # Keep Courier only on mixed/table families for readable prose diversity
    if family in ("dev_prose_contract_mp", "dev_prose_medical_letter", "dev_prose_decoy_control") and font_family == "courier":
        font_family = "arial"
    b = DualDocBuilder(doc_id, family, split, font_family, pdf_path)
    doc_date = gen_date(rng, 2025, 2026)
    company = rng.choice(pool["companies"])
    institution = rng.choice(pool["institutions"])
    trap_dom = rng.choice(pool["trap_domains"])
    decoy11 = gen_invalid_11(rng)
    decoy10 = gen_invalid_10(rng)
    decoy16 = gen_invalid_16(rng)
    is_neg = False
    seq_base = idx * 10

    if family == "dev_form_stacked_kv":
        e = gen_identity(rng, pool, used, seq_base + 1)
        p = b.new_page()
        y = draw_banner(p, "BİREYSEL ÜYELİK VE KAYIT FORMU", f"{company} — Form No: FRM-{rng.randint(1000,9999)}", idx)
        p.draw_text(78, y, "1. KİMLİK VE İLETİŞİM BİLGİLERİ", size_px=21, bold=True, color=(0.10, 0.22, 0.40))
        y += 40

        def stacked_cell(x0, y0, x1, y1, lbl, val, occ_meta=None):
            p.rect(x0, y0, x1, y1, fill=(1, 1, 1), stroke=(0.68, 0.72, 0.77), stroke_w=1.5)
            p.draw_text(x0 + 12, y0 + 10, lbl, size_px=15, bold=True, color=(0.35, 0.39, 0.45))
            spans = [{**occ_meta, "start": 0, "end": len(val)}] if occ_meta else None
            p.draw_text(x0 + 12, y0 + 38, val, size_px=20, spans=spans)

        mid = IMG_W // 2
        ch = 78
        stacked_cell(78, y, mid - 8, y + ch, "AD SOYAD", e["name"], b.occ(e["id"], "PERSON", e["name"]))
        stacked_cell(mid + 8, y, IMG_W - 78, y + ch, "T.C. KİMLİK NUMARASI", e["tckn"], b.occ(e["id"], "TCKN", e["tckn"]))
        y += ch + 14
        stacked_cell(78, y, mid - 8, y + ch, "DOĞUM TARİHİ", e["birth_date"], b.occ(e["id"], "BIRTH_DATE", e["birth_date"]))
        stacked_cell(mid + 8, y, IMG_W - 78, y + ch, "TELEFON NUMARASI", e["phone"], b.occ(e["id"], "PHONE", e["phone"]))
        y += ch + 14
        stacked_cell(78, y, mid - 8, y + ch, "E-POSTA ADRESİ", e["email"], b.occ(e["id"], "EMAIL", e["email"]))
        stacked_cell(mid + 8, y, IMG_W - 78, y + ch, "BAŞVURU TARİHİ", doc_date, None)
        y += ch + 14
        # Stacked multi-line address cell
        p.rect(78, y, IMG_W - 78, y + 110, fill=(1, 1, 1), stroke=(0.68, 0.72, 0.77), stroke_w=1.5)
        p.draw_text(90, y + 10, "AÇIK ADRES", size_px=15, bold=True, color=(0.35, 0.39, 0.45))
        addr_occ = b.occ(e["id"], "ADDRESS", e["addr_multi"])
        p.draw_text(90, y + 38, e["addr_line1"], size_px=20, spans=[{**addr_occ, "start": 0, "end": len(e["addr_line1"])}])
        p.draw_text(90, y + 68, e["addr_line2"], size_px=20, spans=[{**addr_occ, "start": 0, "end": len(e["addr_line2"])}])
        y += 130

        p.draw_text(78, y, "2. ÖDEME VE REFERANS BİLGİLERİ", size_px=21, bold=True, color=(0.10, 0.22, 0.40))
        y += 40
        stacked_cell(78, y, IMG_W - 78, y + ch, "IBAN", e["iban"], b.occ(e["id"], "IBAN", e["iban"]))
        y += ch + 14
        stacked_cell(78, y, mid - 8, y + ch, "KREDİ KARTI NO", e["card"], b.occ(e["id"], "CREDIT_CARD", e["card"]))
        stacked_cell(mid + 8, y, IMG_W - 78, y + ch, "TAKİP KODU (REF)", decoy11, None)
        y += ch + 30
        p.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [(f"İşbu form {doc_date} tarihinde {company} tarafından işleme alınmıştır. Sipariş kodu: {decoy10}. Portal: {trap_dom}.", None)],
            size_px=18,
        )
        b.footer(p, 1)

    elif family == "dev_form_twocol_dense":
        e = gen_identity(rng, pool, used, seq_base + 1)
        p = b.new_page()
        y = draw_banner(p, "MÜŞTERİ HESAP ÖZETİ FORMU", f"{company} — Dönem: {doc_date}", idx + 1)
        left_x, right_x = 80, 680
        rows = [
            (("Müşteri Adı: ", e["name"], b.occ(e["id"], "PERSON", e["name"])), ("Ekstre Referans: ", decoy11, None)),
            ((f"TCKN:", e["tckn"], b.occ(e["id"], "TCKN", e["tckn"])), ("Şube Kodu: ", decoy10, None)),
            (("VKN: ", e["vkn"], b.occ(e["id"], "VKN", e["vkn"])), ("Belge Tarihi: ", doc_date, None)),
            (("Tel: ", e["phone"], b.occ(e["id"], "PHONE", e["phone"])), ("Çağrı Hattı: ", "0850 212 00 00", None)),
            (("E-posta:", e["email"], b.occ(e["id"], "EMAIL", e["email"])), ("Web: ", trap_dom, None)),
            (("Doğum Tarihi: ", e["birth_date"], b.occ(e["id"], "BIRTH_DATE", e["birth_date"])), ("Seri No: ", decoy16, None)),
        ]
        for (ll, lv, lm), (rl, rv, rm) in rows:
            p.draw_labeled_value(left_x, y, ll, lv, lm, size_px=19)
            p.draw_labeled_value(right_x, y, rl, rv, rm, size_px=19)
            y += 40
            p.line(78, y - 6, IMG_W - 78, y - 6, stroke=(0.88, 0.90, 0.92), stroke_w=1.0)

        # Left-column 2-line address with unrelated right-column fields on same y-lines
        addr_occ = b.occ(e["id"], "ADDRESS", e["addr_multi"])
        p.draw_labeled_value(left_x, y, "Adres: ", e["addr_line1"], addr_occ, size_px=19)
        p.draw_labeled_value(right_x, y, "Dosya No: ", f"DOS-{rng.randint(10000,99999)}", None, size_px=19)
        y += 38
        p.draw_text(left_x + 62, y, e["addr_line2"], size_px=19, spans=[{**addr_occ, "start": 0, "end": len(e["addr_line2"])}])
        p.draw_labeled_value(right_x, y, "Müşteri No: ", decoy10, None, size_px=19)
        y += 52
        p.draw_labeled_value(left_x, y, "IBAN: ", e["iban"], b.occ(e["id"], "IBAN", e["iban"]), size_px=19)
        y += 44
        p.draw_labeled_value(left_x, y, "Kredi Kartı: ", e["card"], b.occ(e["id"], "CREDIT_CARD", e["card"]), size_px=19)
        b.footer(p, 1)

    elif family == "dev_table_roster":
        p = b.new_page()
        y = draw_banner(p, "KATILIMCI / PERSONEL LİSTESİ TABLOSU", f"{institution} — Tarih: {doc_date}", idx + 2)
        p.draw_text(78, y, "Aşağıdaki çizelgede kayıtlı katılımcıların iletişim bilgileri yer almaktadır.", size_px=19)
        y += 42
        col_xs = [76, 305, 495, 705, 1020, 1164]
        headers = ["Ad Soyad", "T.C. Kimlik No", "Telefon", "E-posta", "D. Tarihi"]
        row_h = 56
        p.rect(col_xs[0], y, col_xs[-1], y + 46, fill=(0.90, 0.93, 0.96), stroke=(0.55, 0.60, 0.66), stroke_w=1.5)
        for ci, htxt in enumerate(headers):
            if ci > 0:
                p.line(col_xs[ci], y, col_xs[ci], y + 46, stroke=(0.62, 0.67, 0.72), stroke_w=1.0)
            p.draw_text(col_xs[ci] + 8, y + 12, htxt, size_px=17, bold=True, color=(0.10, 0.20, 0.35))
        y += 46

        n_rows = 3 + (idx % 2)  # 3 or 4 rows
        for r in range(n_rows):
            e = gen_identity(rng, pool, used, seq_base + r + 1)
            bg = (1, 1, 1) if r % 2 == 0 else (0.97, 0.98, 0.99)
            p.rect(col_xs[0], y, col_xs[-1], y + row_h, fill=bg, stroke=(0.62, 0.67, 0.72), stroke_w=1.0)
            vals = [
                (e["name"], b.occ(e["id"], "PERSON", e["name"])),
                (e["tckn"], b.occ(e["id"], "TCKN", e["tckn"])),
                (e["phone"], b.occ(e["id"], "PHONE", e["phone"])),
                (e["email"], b.occ(e["id"], "EMAIL", e["email"])),
                (e["birth_date"], b.occ(e["id"], "BIRTH_DATE", e["birth_date"])),
            ]
            for ci, (vt, vm) in enumerate(vals):
                if ci > 0:
                    p.line(col_xs[ci], y, col_xs[ci], y + row_h, stroke=(0.72, 0.76, 0.80), stroke_w=1.0)
                fsize = 15 if ci == 3 else 16
                p.draw_text(col_xs[ci] + 8, y + 18, vt, size_px=fsize, spans=[{**vm, "start": 0, "end": len(vt)}])
            y += row_h

        y += 38
        p.draw_text(78, y, f"Liste Arşiv No: {decoy11}   |   İşlem Kodu: {decoy10}   |   Bilgi: {trap_dom}", size_px=17, color=(0.35, 0.38, 0.44))
        b.footer(p, 1)

    elif family == "dev_table_kv_grid":
        e = gen_identity(rng, pool, used, seq_base + 1)
        p = b.new_page()
        y = draw_banner(p, "SİGORTALI BİLGİ VE TALEP ÇİZELGESİ", f"{company} — Kayıt: {doc_date}", idx + 3)
        x0, x_mid, x1 = 78, 430, IMG_W - 78
        entries = [
            ("Başvuran Adı Soyadı", e["name"], b.occ(e["id"], "PERSON", e["name"])),
            ("T.C. Kimlik Numarası", e["tckn"], b.occ(e["id"], "TCKN", e["tckn"])),
            ("Doğum Tarihi", e["birth_date"], b.occ(e["id"], "BIRTH_DATE", e["birth_date"])),
            ("Vergi Kimlik No", e["vkn"], b.occ(e["id"], "VKN", e["vkn"])),
            ("Cep Telefonu", e["phone"], b.occ(e["id"], "PHONE", e["phone"])),
            ("E-posta Adresi", e["email"], b.occ(e["id"], "EMAIL", e["email"])),
            ("IBAN Hesap No", e["iban"], b.occ(e["id"], "IBAN", e["iban"])),
            ("Kredi / Banka Kartı", e["card"], b.occ(e["id"], "CREDIT_CARD", e["card"])),
            ("Tebligat Adresi", e["addr_single"], b.occ(e["id"], "ADDRESS", e["addr_single"])),
            ("Poliçe Referans Kodu", decoy11, None),
            ("Düzenleme Tarihi", doc_date, None),
        ]
        row_h = 54
        for ri, (k, v, vm) in enumerate(entries):
            bg = (0.96, 0.97, 0.99) if ri % 2 == 0 else (1, 1, 1)
            p.rect(x0, y, x1, y + row_h, fill=bg, stroke=(0.55, 0.60, 0.66), stroke_w=1.2)
            p.line(x_mid, y, x_mid, y + row_h, stroke=(0.55, 0.60, 0.66), stroke_w=1.2)
            p.draw_text(x0 + 16, y + 16, k, size_px=18, bold=True, color=(0.16, 0.22, 0.30))
            spans = [{**vm, "start": 0, "end": len(v)}] if vm else None
            p.draw_text(x_mid + 18, y + 16, v, size_px=18, spans=spans)
            y += row_h
        y += 30
        p.draw_text(78, y, f"Çağrı Merkezi: 444 0 512   |   Dokümantasyon: {trap_dom}", size_px=16, color=(0.4, 0.44, 0.5))
        b.footer(p, 1)

    elif family == "dev_prose_contract_mp":
        e1 = gen_identity(rng, pool, used, seq_base + 1)
        e2 = gen_identity(rng, pool, used, seq_base + 2)
        # PAGE 1
        p1 = b.new_page()
        y = draw_banner(p1, "HİZMET VE İŞBİRLİĞİ SÖZLEŞMESİ", f"Sözleşme No: SZL-2026-{rng.randint(1000,9999)} — Tarih: {doc_date}", idx)
        p1.draw_text(78, y, "MADDE 1 — TARAFLAR", size_px=21, bold=True, color=(0.10, 0.22, 0.40))
        y += 40
        p1.draw_labeled_value(78, y, "1. Taraf Adı Soyadı: ", e1["name_upper"], b.occ(e1["id"], "PERSON", e1["name_upper"]), size_px=19)
        y += 36
        p1.draw_labeled_value(78, y, "T.C. Kimlik No: ", e1["tckn"], b.occ(e1["id"], "TCKN", e1["tckn"]), size_px=19)
        y += 36
        p1.draw_labeled_value(78, y, "Adres: ", e1["addr_single"], b.occ(e1["id"], "ADDRESS", e1["addr_single"]), size_px=19)
        y += 36
        p1.draw_labeled_value(78, y, "Telefon: ", e1["phone"], b.occ(e1["id"], "PHONE", e1["phone"]), size_px=19)
        y += 36
        p1.draw_labeled_value(78, y, "E-posta: ", e1["email"], b.occ(e1["id"], "EMAIL", e1["email"]), size_px=19)
        y += 48
        p1.draw_labeled_value(78, y, "2. Taraf Adı Soyadı: ", e2["name"], b.occ(e2["id"], "PERSON", e2["name"]), size_px=19)
        y += 36
        p1.draw_labeled_value(78, y, "T.C. Kimlik No: ", e2["tckn"], b.occ(e2["id"], "TCKN", e2["tckn"]), size_px=19)
        y += 36
        p1.draw_labeled_value(78, y, "Vergi Kimlik No: ", e2["vkn"], b.occ(e2["id"], "VKN", e2["vkn"]), size_px=19)
        y += 36
        p1.draw_labeled_value(78, y, "Telefon: ", e2["phone"], b.occ(e2["id"], "PHONE", e2["phone"]), size_px=19)
        y += 48
        p1.draw_text(78, y, "MADDE 2 — ÖDEME VE HESAP BİLGİLERİ", size_px=21, bold=True, color=(0.10, 0.22, 0.40))
        y += 38
        y = p1.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [
                ("Aylık hizmet bedeli ", None),
                (e1["name"], b.occ(e1["id"], "PERSON", e1["name"])),
                (" tarafından ", None),
                (e2["iban"], b.occ(e2["id"], "IBAN", e2["iban"])),
                (" numaralı hesaba yatırılacaktır. Dosya takip kodu ", None),
                (f"{decoy11} olup kurumsal duyurular {trap_dom} üzerinden yayımlanır.", None),
            ],
            size_px=19,
        )
        b.footer(p1, 2)

        # PAGE 2 (repeated occurrences of BOTH parties!)
        p2 = b.new_page()
        y = 88
        p2.draw_text(78, y, "MADDE 3 — TEBLİGAT VE İLETİŞİM (DEVAM)", size_px=21, bold=True, color=(0.10, 0.22, 0.40))
        y += 44
        y = p2.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [
                ("İşbu sözleşme kapsamında ", None),
                (e1["name"], b.occ(e1["id"], "PERSON", e1["name"])),
                (" (", None),
                (e1["tckn"], b.occ(e1["id"], "TCKN", e1["tckn"])),
                (") ve ", None),
                (e2["name"], b.occ(e2["id"], "PERSON", e2["name"])),
                (" (", None),
                (e2["tckn"], b.occ(e2["id"], "TCKN", e2["tckn"])),
                (") aşağıdaki iletişim kanallarının doğruluğunu beyan eder.", None),
            ],
            size_px=19,
        )
        y += 28
        y = p2.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [
                ("Acil bildirimler ", None),
                (e1["phone"], b.occ(e1["id"], "PHONE", e1["phone"])),
                (" veya ", None),
                (e1["email"], b.occ(e1["id"], "EMAIL", e1["email"])),
                (" adresine, ödeme teyitleri ise ", None),
                (e2["iban"], b.occ(e2["id"], "IBAN", e2["iban"])),
                (" hesabına bağlı kayıtlarla eşleştirilecektir.", None),
            ],
            size_px=19,
        )
        y += 50
        p2.line(78, y, 420, y, stroke=(0.3, 0.3, 0.3), stroke_w=1.2)
        p2.line(760, y, 1100, y, stroke=(0.3, 0.3, 0.3), stroke_w=1.2)
        y += 14
        p2.draw_text(78, y, e1["name"], size_px=19, spans=[{**b.occ(e1["id"], "PERSON", e1["name"]), "start": 0, "end": len(e1["name"])}])
        p2.draw_text(760, y, e2["name"], size_px=19, spans=[{**b.occ(e2["id"], "PERSON", e2["name"]), "start": 0, "end": len(e2["name"])}])
        y += 56
        p2.draw_text(78, y, f"Arşiv Referans: {decoy10}   |   Düzenleme: {doc_date}", size_px=16, color=(0.45, 0.48, 0.52))
        b.footer(p2, 2)

    elif family == "dev_prose_medical_letter":
        e = gen_identity(rng, pool, used, seq_base + 1)
        doc = gen_identity(rng, pool, used, seq_base + 2)
        p = b.new_page()
        y = draw_banner(p, "KLİNİK DEĞERLENDİRME VE SEVK NOTU", f"{institution} — Tarih: {doc_date}", idx + 1)
        y = p.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [
                ("Sayın ", None),
                (e["name"], b.occ(e["id"], "PERSON", e["name"])),
                (", ", None),
                (e["birth_date"], b.occ(e["id"], "BIRTH_DATE", e["birth_date"])),
                (" doğum tarihli ve ", None),
                (e["tckn"], b.occ(e["id"], "TCKN", e["tckn"])),
                (" kimlik numaralı hasta olarak ", None),
                (f"{doc_date} tarihinde polikliniğimizde değerlendirilmiş bulunmaktasınız.", None),
            ],
            size_px=20, line_h=36,
        )
        y += 22
        y = p.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [
                ("Takip planı kapsamında ", None),
                (e["name"], b.occ(e["id"], "PERSON", e["name"])),
                (" isimli hastanın raporları ", None),
                (e["email"], b.occ(e["id"], "EMAIL", e["email"])),
                (" adresine ve ikamet ettiği ", None),
                (e["addr_single"], b.occ(e["id"], "ADDRESS", e["addr_single"])),
                (" adresine iletilecektir. Gerektiğinde ", None),
                (e["phone"], b.occ(e["id"], "PHONE", e["phone"])),
                (" numarasından ulaşılacaktır.", None),
            ],
            size_px=20, line_h=36,
        )
        y += 28
        y = p.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [
                (f"Protokol No: {decoy11} — Laboratuvar Barkod: {decoy10}. Sistem bilgisi: {trap_dom}.", None),
            ],
            size_px=18, color=(0.35, 0.38, 0.44),
        )
        y += 40
        p.draw_text(78, y, "Değerlendiren Hekim:", size_px=18, bold=True)
        y += 32
        p.draw_labeled_value(78, y, "Dr. ", doc["name"], b.occ(doc["id"], "PERSON", doc["name"]), size_px=20)
        b.footer(p, 1)

    elif family == "dev_invoice_mixed":
        e = gen_identity(rng, pool, used, seq_base + 1)
        p = b.new_page()
        y = draw_banner(p, "E-ARŞİV FATURA BELGESİ", f"{company} — Fatura No: GIB2026{rng.randint(100000,999999)}", idx + 2)
        # Seller left, Buyer right
        p.draw_text(78, y, "SATICI BİLGİLERİ", size_px=18, bold=True, color=(0.10, 0.22, 0.40))
        p.draw_text(640, y, "ALICI BİLGİLERİ", size_px=18, bold=True, color=(0.10, 0.22, 0.40))
        y += 32
        p.draw_text(78, y, company, size_px=17)
        p.draw_labeled_value(640, y, "Alıcı: ", e["name"], b.occ(e["id"], "PERSON", e["name"]), size_px=17)
        y += 30
        p.draw_labeled_value(78, y, "VKN: ", e["vkn"], b.occ(e["id"], "VKN", e["vkn"]), size_px=17)
        p.draw_labeled_value(640, y, "TCKN: ", e["tckn"], b.occ(e["id"], "TCKN", e["tckn"]), size_px=17)
        y += 30
        p.draw_text(78, y, "Çağrı Merkezi: 0850 245 00 11", size_px=17)
        p.draw_labeled_value(640, y, "Tel: ", e["phone"], b.occ(e["id"], "PHONE", e["phone"]), size_px=17)
        y += 30
        p.draw_text(78, y, f"Web: {trap_dom}", size_px=17)
        p.draw_labeled_value(640, y, "E-posta: ", e["email"], b.occ(e["id"], "EMAIL", e["email"]), size_px=17)
        y += 36
        p.draw_labeled_value(78, y, "Fatura Adresi: ", e["addr_single"], b.occ(e["id"], "ADDRESS", e["addr_single"]), size_px=17)
        y += 42
        # Item table with decoy 10/11/16 digit product codes
        col_xs = [78, 290, 740, 880, 1162]
        rows = [
            ["Ürün Barkod", "Açıklama", "Tarih", "Tutar (TL)"],
            [decoy11, "Yazılım Bakım ve Destek Paketi", doc_date, "8.400,00"],
            [decoy10, "Bulutsuz Yerel Lisans Yenileme", doc_date, "3.200,00"],
            [decoy16, "Donanım Seri / Garanti Kodu", doc_date, "1.150,00"],
            ["TOPLAM", "Genel Ödenecek Tutar", "—", "12.750,00"],
        ]
        for ri, row in enumerate(rows):
            rh = 44
            bg = (0.91, 0.93, 0.96) if ri == 0 else ((0.96, 0.97, 0.98) if ri == 4 else (1, 1, 1))
            p.rect(col_xs[0], y, col_xs[-1], y + rh, fill=bg, stroke=(0.6, 0.64, 0.7), stroke_w=1.0)
            for ci, cell in enumerate(row):
                if ci > 0:
                    p.line(col_xs[ci], y, col_xs[ci], y + rh, stroke=(0.72, 0.75, 0.8), stroke_w=1.0)
                p.draw_text(col_xs[ci] + 8, y + 12, cell, size_px=16, bold=(ri in (0, 4)))
            y += rh
        y += 32
        p.draw_labeled_value(78, y, "Ödeme IBAN: ", e["iban"], b.occ(e["id"], "IBAN", e["iban"]), size_px=19)
        y += 38
        p.draw_labeled_value(78, y, "Kayıtlı Kart: ", e["card"], b.occ(e["id"], "CREDIT_CARD", e["card"]), size_px=19)
        b.footer(p, 1)

    elif family == "dev_form_empty_control":
        is_neg = True
        p = b.new_page()
        y = draw_banner(p, "BOŞ BAŞVURU VE BEYAN FORMU (ŞABLON)", f"{company} — Yazdırılabilir Kopya", idx)
        p.draw_text(78, y, "Lütfen tüm alanları mavi veya siyah tükenmez kalemle doldurunuz.", size_px=18, color=(0.3, 0.34, 0.4))
        y += 42
        blank_fields = [
            "Adı Soyadı:", "T.C. Kimlik No:", "Doğum Tarihi (GG.AA.YYYY):",
            "Telefon Numarası:", "E-posta Adresi:", "Vergi Kimlik No (Varsa):",
            "Açık Adres:", "IBAN (TR__ ____ ____ ____ ____ ____ __):",
            "Kredi Kartı Son 4 Hane:", "İmza ve Tarih:",
        ]
        for lbl in blank_fields:
            p.rect(78, y, IMG_W - 78, y + 58, fill=(1, 1, 1), stroke=(0.68, 0.72, 0.77), stroke_w=1.2)
            p.draw_text(92, y + 18, lbl, size_px=18, bold=True, color=(0.25, 0.28, 0.34))
            p.draw_text(470, y + 18, "............................................................", size_px=18, color=(0.6, 0.63, 0.68))
            y += 72
        p.draw_text(78, y + 16, f"Form Kodu: BOS-{rng.randint(100,999)} | Tarih: {doc_date} | Web: {trap_dom}", size_px=16, color=(0.45, 0.48, 0.52))
        b.footer(p, 1)

    elif family == "dev_prose_decoy_control":
        is_neg = True
        p = b.new_page()
        y = draw_banner(p, "KURUMSAL TEKNİK DUYURU VE KATALOG", f"{company} — Yayın: {doc_date}", idx + 1)
        y = p.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [(f"Bu doküman kişisel veri içermez. {institution} bünyesindeki teknik envanter ve sistem gereksinimleri {trap_dom} ile BILGIsistemleri.com, OpenData.org ve TeknolojiGrubu.com.tr sayfalarında yayımlanır.", None)],
            size_px=19, line_h=34,
        )
        y += 26
        p.draw_text(78, y, "Örnek Biçim Açıklamaları (Gerçek Veri Değildir):", size_px=19, bold=True, color=(0.10, 0.22, 0.40))
        y += 38
        decoys_txt = [
            f"Sipariş Takip Kodu: {decoy11}",
            f"Envanter Referans No: {decoy10}",
            f"Donanım Seri Numarası: {decoy16}",
            "Kurumsal Çağrı Merkezi: 0850 222 11 00   |   Kısa Hat: 444 0 999",
            f"Yayın Tarihi: {doc_date}   |   Son Güncelleme: {gen_date(rng, 2025, 2026)}",
            "Yetkili Birim: Kurumsal Destek Merkezi (Ankara Bölge)",
            "E-posta: Belirtilmedi (yalnızca çevrimdışı dokümantasyon)",
        ]
        for dt in decoys_txt:
            p.draw_text(94, y, dt, size_px=19)
            y += 38
        y += 22
        p.draw_text(78, y, "Atatürk Üniversitesi Merkez Kampüsü teknik kılavuz standardına uygundur.", size_px=18, color=(0.35, 0.38, 0.44))
        b.footer(p, 1)

    # ---------------- INTERNAL_LOCKED (5 families) ----------------
    elif family == "lock_form_boxed_application":
        e = gen_identity(rng, pool, used, seq_base + 1)
        p = b.new_page()
        y = draw_banner(p, "SİGORTA VE ÜYELİK BAŞVURU DOSYASI", f"{company} — Dosya No: {decoy10}", idx)
        p.rect(76, y, 608, y + 76, fill=(1, 1, 1), stroke=(0.55, 0.60, 0.68), stroke_w=1.5)
        p.draw_text(88, y + 8, "BAŞVURAN", size_px=14, bold=True, color=(0.35, 0.40, 0.48))
        p.draw_text(88, y + 34, e["name"], size_px=20, spans=[{**b.occ(e["id"], "PERSON", e["name"]), "start": 0, "end": len(e["name"])}])
        p.rect(624, y, IMG_W - 76, y + 76, fill=(1, 1, 1), stroke=(0.55, 0.60, 0.68), stroke_w=1.5)
        p.draw_text(636, y + 8, "T.C. KİMLİK NO", size_px=14, bold=True, color=(0.35, 0.40, 0.48))
        p.draw_text(636, y + 34, e["tckn"], size_px=20, spans=[{**b.occ(e["id"], "TCKN", e["tckn"]), "start": 0, "end": len(e["tckn"])}])
        y += 96
        for lbl, val, cat in [
            ("Doğum Tarihi: ", e["birth_date"], "BIRTH_DATE"),
            ("Vergi Kimlik No: ", e["vkn"], "VKN"),
            ("Cep Telefonu: ", e["phone"], "PHONE"),
            ("E-posta: ", e["email"], "EMAIL"),
        ]:
            p.rect(76, y, IMG_W - 76, y + 48, fill=(0.98, 0.99, 1), stroke=(0.68, 0.72, 0.78), stroke_w=1.2)
            p.draw_labeled_value(92, y + 12, lbl, val, b.occ(e["id"], cat, val), size_px=19)
            y += 58
        p.rect(76, y, IMG_W - 76, y + 96, fill=(1, 1, 1), stroke=(0.68, 0.72, 0.78), stroke_w=1.2)
        p.draw_text(92, y + 10, "İkametgah Adresi:", size_px=16, bold=True, color=(0.3, 0.35, 0.42))
        ao = b.occ(e["id"], "ADDRESS", e["addr_multi"])
        p.draw_text(92, y + 36, e["addr_line1"], size_px=19, spans=[{**ao, "start": 0, "end": len(e["addr_line1"])}])
        p.draw_text(92, y + 64, e["addr_line2"], size_px=19, spans=[{**ao, "start": 0, "end": len(e["addr_line2"])}])
        y += 116
        p.rect(76, y, IMG_W - 76, y + 60, fill=(0.96, 0.97, 0.99), stroke=(0.55, 0.60, 0.68), stroke_w=1.2)
        p.draw_labeled_value(92, y + 18, "IBAN: ", e["iban"], b.occ(e["id"], "IBAN", e["iban"]), size_px=19)
        y += 72
        p.rect(76, y, IMG_W - 76, y + 60, fill=(0.96, 0.97, 0.99), stroke=(0.55, 0.60, 0.68), stroke_w=1.2)
        p.draw_labeled_value(92, y + 18, "Kart Numarası: ", e["card"], b.occ(e["id"], "CREDIT_CARD", e["card"]), size_px=19)
        y += 84
        p.draw_text(78, y, f"Başvuru Tarihi: {doc_date} | Takip No: {decoy11} | Seri: {decoy16}", size_px=16, color=(0.4, 0.44, 0.5))
        b.footer(p, 1)

    elif family == "lock_table_payroll_mp":
        e = gen_identity(rng, pool, used, seq_base + 1)
        p1 = b.new_page()
        y = draw_banner(p1, "AYLIK ÜCRET BORDROSU", f"{company} — Dönem: {doc_date[3:]}", idx + 1)
        x0, xm, x1 = 78, 410, IMG_W - 78
        for ri, (k, v, cat) in enumerate([
            ("Personel Adı Soyadı", e["name"], "PERSON"),
            ("T.C. Kimlik No", e["tckn"], "TCKN"),
            ("Doğum Tarihi", e["birth_date"], "BIRTH_DATE"),
            ("Telefon", e["phone"], "PHONE"),
            ("E-posta", e["email"], "EMAIL"),
            ("IBAN", e["iban"], "IBAN"),
        ]):
            rh = 50
            p1.rect(x0, y, x1, y + rh, fill=(0.97, 0.98, 1) if ri % 2 == 0 else (1, 1, 1), stroke=(0.6, 0.65, 0.7), stroke_w=1.2)
            p1.line(xm, y, xm, y + rh, stroke=(0.6, 0.65, 0.7), stroke_w=1.2)
            p1.draw_text(x0 + 14, y + 14, k, size_px=18, bold=True)
            p1.draw_text(xm + 16, y + 14, v, size_px=18, spans=[{**b.occ(e["id"], cat, v), "start": 0, "end": len(v)}])
            y += rh
        y += 30
        p1.draw_text(78, y, f"Bordro Referans: {decoy11}   |   Portal: {trap_dom}", size_px=17, color=(0.4, 0.44, 0.5))
        b.footer(p1, 2)

        p2 = b.new_page()
        y = 90
        p2.draw_text(78, y, "EK: ÖDEME VE MASRAF ÖZETİ", size_px=21, bold=True, color=(0.10, 0.22, 0.40))
        y += 42
        y = p2.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [
                ("Bu ek sayfa ", None),
                (e["name"], b.occ(e["id"], "PERSON", e["name"])),
                (" (", None),
                (e["tckn"], b.occ(e["id"], "TCKN", e["tckn"])),
                (") için düzenlenen net ödemenin ", None),
                (e["iban"], b.occ(e["id"], "IBAN", e["iban"])),
                (" hesabına aktarıldığını belgeler. Bordro teyidi ", None),
                (e["email"], b.occ(e["id"], "EMAIL", e["email"])),
                (" adresine gönderilir.", None),
            ],
            size_px=19,
        )
        y += 30
        p2.draw_labeled_value(78, y, "Masraf Kartı: ", e["card"], b.occ(e["id"], "CREDIT_CARD", e["card"]), size_px=19)
        y += 42
        p2.draw_text(78, y, f"İşlem Kodu: {decoy10}   |   Tarih: {doc_date}", size_px=17, color=(0.4, 0.44, 0.5))
        b.footer(p2, 2)

    elif family == "lock_prose_petition_correspondence":
        e = gen_identity(rng, pool, used, seq_base + 1)
        ref_p = gen_identity(rng, pool, used, seq_base + 2)
        p = b.new_page()
        y = draw_banner(p, "RESMİ DİLEKÇE VE YAZIŞMA KAYDI", f"{institution} — Tarih: {doc_date}", idx + 2)
        p.draw_text(78, y, f"Gönderen: {e['name']} <{e['email']}>", size_px=19, spans=[
            {**b.occ(e["id"], "PERSON", e["name"]), "start": 10, "end": 10 + len(e["name"])},
            {**b.occ(e["id"], "EMAIL", e["email"]), "start": 10 + len(e["name"]) + 2, "end": 10 + len(e["name"]) + 2 + len(e["email"])},
        ])
        y += 44
        y = p.wrap_rich_paragraph(
            78, y, IMG_W - 156,
            [
                ("Ben ", None),
                (e["name"], b.occ(e["id"], "PERSON", e["name"])),
                (", ", None),
                (e["tckn"], b.occ(e["id"], "TCKN", e["tckn"])),
                (" kimlik numarası ile kayıtlı başvurumun incelenmesini ve cevabın ", None),
                (e["addr_single"], b.occ(e["id"], "ADDRESS", e["addr_single"])),
                (" adresine veya ", None),
                (e["phone"], b.occ(e["id"], "PHONE", e["phone"])),
                (" numarama bildirilmesini arz ederim.", None),
            ],
            size_px=19, line_h=34,
        )
        y += 30
        p.draw_text(78, y, "Referans:", size_px=18, bold=True)
        y += 30
        ref_line = f"{ref_p['name']} (Birim Yöneticisi, {company}) — İletişim: {ref_p['phone']}"
        p.draw_text(78, y, ref_line, size_px=17, spans=[
            {**b.occ(ref_p["id"], "PERSON", ref_p["name"]), "start": 0, "end": len(ref_p["name"])},
            {**b.occ(ref_p["id"], "PHONE", ref_p["phone"]), "start": ref_line.rfind(ref_p["phone"]), "end": len(ref_line)},
        ])
        y += 48
        p.draw_text(78, y, "Saygılarımla,", size_px=19)
        y += 32
        p.draw_text(78, y, e["name"], size_px=19, spans=[{**b.occ(e["id"], "PERSON", e["name"]), "start": 0, "end": len(e["name"])}])
        y += 50
        p.draw_text(78, y, f"Evrak Kayıt No: {decoy11} | Bilgi: {trap_dom}", size_px=16, color=(0.45, 0.48, 0.52))
        b.footer(p, 1)

    elif family == "lock_table_kv_delivery":
        e1 = gen_identity(rng, pool, used, seq_base + 1)
        p = b.new_page()
        y = draw_banner(p, "TESLİMAT VE SEVKİYAT MANİFESTOSU", f"{company} — Sevk: {doc_date}", idx + 3)
        x0, xm, x1 = 78, 420, IMG_W - 78
        rows = [
            ("Alıcı", e1["name"], b.occ(e1["id"], "PERSON", e1["name"])),
            ("Alıcı TCKN", e1["tckn"], b.occ(e1["id"], "TCKN", e1["tckn"])),
            ("Gönderici VKN", e1["vkn"], b.occ(e1["id"], "VKN", e1["vkn"])),
            ("Teslimat Telefon", e1["phone"], b.occ(e1["id"], "PHONE", e1["phone"])),
            ("Bildirim E-posta", e1["email"], b.occ(e1["id"], "EMAIL", e1["email"])),
            ("Teslimat Adresi", e1["addr_single"], b.occ(e1["id"], "ADDRESS", e1["addr_single"])),
            ("Tahsilat IBAN", e1["iban"], b.occ(e1["id"], "IBAN", e1["iban"])),
            ("Barkod / Takip No", decoy11, None),
            ("Paket Seri No", decoy16, None),
            ("Sevk Tarihi", doc_date, None),
        ]
        for ri, (k, v, vm) in enumerate(rows):
            rh = 52
            p.rect(x0, y, x1, y + rh, fill=(1, 1, 1) if ri % 2 == 0 else (0.96, 0.97, 0.99), stroke=(0.55, 0.6, 0.66), stroke_w=1.2)
            p.line(xm, y, xm, y + rh, stroke=(0.55, 0.6, 0.66), stroke_w=1.2)
            p.draw_text(x0 + 14, y + 15, k, size_px=18, bold=True)
            p.draw_text(xm + 16, y + 15, v, size_px=18, spans=[{**vm, "start": 0, "end": len(v)}] if vm else None)
            y += rh
        y += 32
        p.draw_text(78, y, f"Lojistik Takip: {trap_dom}   |   Destek: 0850 310 00 20", size_px=16, color=(0.4, 0.44, 0.5))
        b.footer(p, 1)

    elif family == "lock_negative_controls":
        is_neg = True
        p = b.new_page()
        if idx % 2 == 0:
            y = draw_banner(p, "BOŞ TESLİMAT VE İADE FORMU", f"{company} — Şablon Kopya", idx)
            for lbl in ["Ad Soyad:", "T.C. Kimlik No:", "Telefon:", "E-posta:", "Adres:", "IBAN:", "İmza:"]:
                p.rect(78, y, IMG_W - 78, y + 60, fill=(1, 1, 1), stroke=(0.68, 0.72, 0.78), stroke_w=1.2)
                p.draw_text(94, y + 19, lbl, size_px=19, bold=True, color=(0.25, 0.28, 0.34))
                p.draw_text(380, y + 19, "________________________________________", size_px=18, color=(0.62, 0.65, 0.7))
                y += 76
            p.draw_text(78, y + 18, f"Form Seri: {decoy10} | Tarih: {doc_date}", size_px=16, color=(0.45, 0.48, 0.52))
        else:
            y = draw_banner(p, "KURUMSAL ÜRÜN VE STANDART KATALOĞU", f"{company} — {doc_date}", idx + 1)
            y = p.wrap_rich_paragraph(
                78, y, IMG_W - 156,
                [(f"Bu katalogda hiçbir gerçek kişisel veri bulunmaz. Referans adresler: {trap_dom}, VERImerkezi.com, GlobalSistem.org.", None)],
                size_px=19,
            )
            y += 28
            for ln in [
                f"Katalog Kodu: {decoy11}",
                f"Sipariş No: {decoy10}",
                f"Cihaz Seri No: {decoy16}",
                "Çağrı Merkezi: 444 0 777 | 0850 400 00 99",
                f"Yayın Tarihi: {doc_date}",
                "Kurum: Ege Akademi Eğitim ve Danışmanlık A.Ş.",
            ]:
                p.draw_text(90, y, ln, size_px=19)
                y += 40
        b.footer(p, 1)
    else:
        raise ValueError(f"Unknown family: {family}")

    img_paths = b.save(img_dir)
    pages_meta = []
    for i, p in enumerate(b.pages):
        pages_meta.append({
            "page": p.page_num,
            "imageFile": img_paths[i].name,
            "imageWidth": IMG_W,
            "imageHeight": IMG_H,
            "pdfRasterWidth": PDF_RASTER_W,
            "pdfRasterHeight": PDF_RASTER_H,
            "imageOccurrences": attach_polys(p.img_occs),
            "pdfOccurrences": attach_polys(p.pdf_occs),
        })

    return {
        "id": doc_id,
        "split": split,
        "family": family,
        "variantIndex": idx,
        "fontFamily": font_family,
        "isNegativeControl": is_neg,
        "isDegradedCopy": False,
        "pageCount": len(b.pages),
        "pdfFile": pdf_path.name,
        "pages": pages_meta,
    }


# ---------------------------------------------------------------------------
# Degradation helpers (S2 lighting+shadow, S4 rotation+blur+noise+JPEG)
# ---------------------------------------------------------------------------
def apply_s2(img: Image.Image, seed: int) -> Image.Image:
    arr = np.asarray(img, dtype=np.float32)
    h, w, _ = arr.shape
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    theta = math.radians(float(rng.uniform(0, 360)))
    proj = ((xx / max(1, w - 1)) - 0.5) * math.cos(theta) + ((yy / max(1, h - 1)) - 0.5) * math.sin(theta)
    proj_01 = np.clip((proj + 0.71) / 1.42, 0.0, 1.0)
    min_f = float(rng.uniform(0.68, 0.78))
    illum = min_f + (1.02 - min_f) * proj_01

    mask_im = Image.new("L", (w, h), 0)
    md = ImageDraw.Draw(mask_im)
    md.polygon([(0, 0), (int(w * 0.55), 0), (int(w * 0.25), int(h * 0.65)), (0, int(h * 0.72))], fill=255)
    mask_im = mask_im.filter(ImageFilter.GaussianBlur(radius=36))
    s_mask = np.asarray(mask_im, dtype=np.float32) / 255.0
    out = arr * (illum * (1.0 - float(rng.uniform(0.18, 0.28)) * s_mask))[:, :, None]
    out = np.clip(out + rng.normal(0.0, 1.6, size=arr.shape).astype(np.float32), 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGB")


def apply_s4(img: Image.Image, seed: int, rot_deg: float) -> bytes:
    rng = np.random.default_rng(seed)
    rot = img.rotate(rot_deg, resample=Image.Resampling.BICUBIC, expand=False, fillcolor=(240, 236, 228))
    blurred = rot.filter(ImageFilter.GaussianBlur(radius=float(rng.uniform(0.6, 0.9))))
    arr = np.asarray(blurred, dtype=np.float32)
    gains = np.array([1.03, 0.99, 0.91], dtype=np.float32)
    arr = np.clip(arr * gains[None, None, :] + rng.normal(0.0, float(rng.uniform(3.5, 5.5)), size=arr.shape), 0, 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=70, subsampling=2, optimize=True)
    return buf.getvalue()


def rotate_poly(poly: list, rot_deg: float, w=IMG_W, h=IMG_H):
    cx, cy = w * 0.5, h * 0.5
    rad = math.radians(rot_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    return [
        [round(cx + (x - cx) * ca + (y - cy) * sa, 2), round(cy - (x - cx) * sa + (y - cy) * ca, 2)]
        for x, y in poly
    ]


def poly_bbox(poly: list):
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return {"x0": round(min(xs), 2), "y0": round(min(ys), 2), "x1": round(max(xs), 2), "y1": round(max(ys), 2)}


def sha256_file(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def generate_split(split: str, families: list, seed: int):
    rng = random.Random(seed)
    pool = POOLS[split]
    split_dir = CORPUS_DIR / split
    pdf_dir = split_dir / "pdfs"
    img_dir = split_dir / "images"
    deg_dir = split_dir / "degraded"
    for d in (pdf_dir, img_dir, deg_dir):
        d.mkdir(parents=True, exist_ok=True)

    used = {k: set() for k in ("PERSON", "EMAIL", "ADDRESS", "TCKN", "VKN", "IBAN", "CREDIT_CARD", "PHONE")}
    docs = []
    degraded_copies = []

    for fam in families:
        for idx in range(5):
            doc_id = f"{fam}_{idx + 1:02d}"
            pdf_path = pdf_dir / f"{doc_id}.pdf"
            doc_meta = build_document(doc_id, fam, split, idx, rng, pool, used, pdf_path, img_dir)
            doc_meta["pdfSha256"] = sha256_file(pdf_path)
            for pm in doc_meta["pages"]:
                pm["imageSha256"] = sha256_file(img_dir / pm["imageFile"])
            docs.append(doc_meta)

            # Degraded copies for first 2 docs of each family (NOT counted as independent docs)
            if idx in (0, 1):
                stratum = "S2" if idx == 0 else "S4"
                rot_deg = 0.0 if stratum == "S2" else (1.7 if (int(hashlib.sha256(doc_id.encode()).hexdigest()[:8], 16) % 2 == 0) else -1.8)
                deg_pages = []
                for pm in doc_meta["pages"]:
                    src_im = Image.open(img_dir / pm["imageFile"]).convert("RGB")
                    if stratum == "S2":
                        out_name = f"{doc_id}_p{pm['page']}_S2.png"
                        out_im = apply_s2(src_im, seed + len(degraded_copies) * 17 + pm["page"])
                        out_im.save(deg_dir / out_name, format="PNG", compress_level=6)
                        occs = pm["imageOccurrences"]
                    else:
                        out_name = f"{doc_id}_p{pm['page']}_S4.jpg"
                        raw = apply_s4(src_im, seed + len(degraded_copies) * 31 + pm["page"], rot_deg)
                        (deg_dir / out_name).write_bytes(raw)
                        occs = []
                        for o in pm["imageOccurrences"]:
                            new_polys = [rotate_poly(pl, rot_deg) for pl in o["polys"]]
                            occs.append({**o, "polys": new_polys, "boxes": [poly_bbox(pl) for pl in new_polys]})
                    deg_pages.append({
                        "page": pm["page"],
                        "imageFile": out_name,
                        "imageWidth": IMG_W,
                        "imageHeight": IMG_H,
                        "imageSha256": sha256_file(deg_dir / out_name),
                        "imageOccurrences": occs,
                    })
                degraded_copies.append({
                    "id": f"{doc_id}_{stratum}",
                    "baseDocId": doc_id,
                    "split": split,
                    "family": fam,
                    "stratum": stratum,
                    "rotationDeg": rot_deg,
                    "isNegativeControl": doc_meta["isNegativeControl"],
                    "isDegradedCopy": True,
                    "pageCount": len(deg_pages),
                    "pages": deg_pages,
                })

    manifest = {
        "benchmarkName": "WasmDoc-V23-Synth",
        "split": split,
        "seed": seed,
        "independentDocCount": len(docs),
        "positiveDocCount": sum(1 for d in docs if not d["isNegativeControl"]),
        "negativeControlDocCount": sum(1 for d in docs if d["isNegativeControl"]),
        "degradedCopyCount": len(degraded_copies),
        "families": families,
        "documents": docs,
        "degradedCopies": degraded_copies,
    }
    manifest_path = CORPUS_DIR / f"{split}_manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest, used


def draw_spotcheck_overlays(dev_manifest: dict):
    SPOTCHECK_DIR.mkdir(parents=True, exist_ok=True)
    cat_colors = {
        "TCKN": (220, 38, 38),
        "IBAN": (37, 99, 235),
        "CREDIT_CARD": (147, 51, 234),
        "PHONE": (16, 185, 129),
        "EMAIL": (234, 88, 12),
        "VKN": (13, 148, 136),
        "PERSON": (219, 39, 119),
        "ADDRESS": (202, 138, 4),
        "BIRTH_DATE": (79, 70, 229),
    }
    fnt = ImageFont.truetype(FONTS["arial"][1], 13)
    saved = []

    # 1 clean PNG per DEV family (9 images)
    for fam in dev_manifest["families"]:
        doc = next(d for d in dev_manifest["documents"] if d["family"] == fam)
        pm = doc["pages"][0]
        im = Image.open(CORPUS_DIR / "dev/images" / pm["imageFile"]).convert("RGBA")
        ov = Image.new("RGBA", im.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        for o in pm["imageOccurrences"]:
            col = cat_colors.get(o["category"], (220, 38, 38))
            for bx in o["boxes"]:
                d.rectangle([bx["x0"], bx["y0"], bx["x1"], bx["y1"]], fill=(*col, 55), outline=(*col, 230), width=2)
            b0 = o["boxes"][0]
            d.text((b0["x0"], max(0, b0["y0"] - 14)), o["category"], fill=(*col, 255), font=fnt)
        out = SPOTCHECK_DIR / f"png_{doc['id']}_p1.png"
        Image.alpha_composite(im, ov).convert("RGB").save(out)
        saved.append(str(out.relative_to(REPO_ROOT)))

    # 3 rendered PDF pages via pdftoppm -r 144 (form, table, prose)
    for fam in ("dev_form_stacked_kv", "dev_table_kv_grid", "dev_prose_contract_mp"):
        doc = next(d for d in dev_manifest["documents"] if d["family"] == fam)
        pdf_path = CORPUS_DIR / "dev/pdfs" / doc["pdfFile"]
        prefix = SPOTCHECK_DIR / f"_tmp_{doc['id']}"
        subprocess.run(["pdftoppm", "-png", "-r", "144", "-f", "1", "-l", "1", str(pdf_path), str(prefix)], check=True)
        cand = sorted(SPOTCHECK_DIR.glob(f"_tmp_{doc['id']}-*.png"))[0]
        im = Image.open(cand).convert("RGBA")
        cand.unlink()
        pm = doc["pages"][0]
        ov = Image.new("RGBA", im.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        for o in pm["pdfOccurrences"]:
            col = cat_colors.get(o["category"], (220, 38, 38))
            for bx in o["boxes"]:
                d.rectangle([bx["x0"], bx["y0"], bx["x1"], bx["y1"]], fill=(*col, 55), outline=(*col, 230), width=2)
            b0 = o["boxes"][0]
            d.text((b0["x0"], max(0, b0["y0"] - 14)), o["category"], fill=(*col, 255), font=fnt)
        out = SPOTCHECK_DIR / f"pdf_{doc['id']}_p1.png"
        Image.alpha_composite(im, ov).convert("RGB").save(out)
        saved.append(str(out.relative_to(REPO_ROOT)))

    return saved


def main():
    dev_families = [
        "dev_form_stacked_kv",
        "dev_form_twocol_dense",
        "dev_table_roster",
        "dev_table_kv_grid",
        "dev_prose_contract_mp",
        "dev_prose_medical_letter",
        "dev_invoice_mixed",
        "dev_form_empty_control",
        "dev_prose_decoy_control",
    ]
    locked_families = [
        "lock_form_boxed_application",
        "lock_table_payroll_mp",
        "lock_prose_petition_correspondence",
        "lock_table_kv_delivery",
        "lock_negative_controls",
    ]

    dev_m, dev_used = generate_split("dev", dev_families, DEV_SEED)
    lock_m, lock_used = generate_split("internal_locked", locked_families, LOCKED_SEED)

    # Assert strict disjointness of ALL identity values between DEV and INTERNAL_LOCKED
    overlaps = {}
    for k in dev_used:
        inter = dev_used[k] & lock_used[k]
        if inter:
            overlaps[k] = sorted(inter)
    assert not overlaps, f"Disjointness violation between DEV and INTERNAL_LOCKED: {overlaps}"

    spotchecks = draw_spotcheck_overlays(dev_m)
    # Count category occurrences in DEV
    dev_cat = {}
    for d in dev_m["documents"]:
        for pm in d["pages"]:
            for o in pm["imageOccurrences"]:
                dev_cat[o["category"]] = dev_cat.get(o["category"], 0) + 1

    print(json.dumps({
        "status": "ok",
        "dev": {
            "docs": dev_m["independentDocCount"],
            "pos": dev_m["positiveDocCount"],
            "neg": dev_m["negativeControlDocCount"],
            "degradedCopies": dev_m["degradedCopyCount"],
            "pages": sum(d["pageCount"] for d in dev_m["documents"]),
            "occurrencesByCategory": dev_cat,
        },
        "internal_locked": {
            "docs": lock_m["independentDocCount"],
            "pos": lock_m["positiveDocCount"],
            "neg": lock_m["negativeControlDocCount"],
            "degradedCopies": lock_m["degradedCopyCount"],
            "pages": sum(d["pageCount"] for d in lock_m["documents"]),
        },
        "disjointnessVerified": True,
        "spotcheckImages": spotchecks,
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
