#!/usr/bin/env python3
"""
Independent synthetic Turkish corpus generator for WasmDoc v2.4 (WasmDoc-V24-Synth).

Splits (strictly disjoint families, names, companies, domains, streets, IDs):
  - dev:            6 positive + 3 negative families × 4 docs = 36 base docs
  - cal:            4 positive + 2 negative families × 4 docs = 24 base docs
  - locked_control: 8 positive + 4 negative families × 5 docs = 60 base docs

Each base document is rendered into:
  1. Digital PDF with text layer (`pdfs/<id>.pdf`, A4 595.28×841.89 pt, pdfScale=2.0 -> 1191×1684 px)
  2. Clean PNG image (`images/<id>_p<n>.png`, 1240×1754 px)
  3. Scanned image-only PDF (`scanned_pdfs/<id>.pdf`, zero text layer, embeds clean PNGs)
  4. Degraded image copy (`degraded/<id>_deg_p<n>.jpg`, first doc per family, flagged isDegradedCopy=True)

Draw-time ground truth records:
  - Every physical PII occurrence (category, value, page, boxes, polys)
  - Neighbor non-PII text spans (`neighborSpans`: nearby harmless text boxes used to measure
    collateral masking cost separately from general OverRedactAreaPct).

Zero imports from src/.
"""

import hashlib
import io
import json
import math
import os
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as rl_canvas

REPO_ROOT = Path(__file__).resolve().parents[2]
CORPUS_ROOT = REPO_ROOT / "research/v24/work/v24_corpus"

SEEDS = {
    "dev": 20262411,
    "cal": 20262412,
    "locked_control": 20262413,
}

IMG_W, IMG_H = 1240, 1754
PDF_W, PDF_H = 595.28, 841.89
PDF_SCALE = 2.0
DESIGN_TO_PDF = PDF_W / IMG_W

FONTS = {
    "arial": ("/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
    "times": ("/System/Library/Fonts/Supplemental/Times New Roman.ttf", "/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf"),
    "tahoma": ("/System/Library/Fonts/Supplemental/Tahoma.ttf", "/System/Library/Fonts/Supplemental/Tahoma Bold.ttf"),
    "georgia": ("/System/Library/Fonts/Supplemental/Georgia.ttf", "/System/Library/Fonts/Supplemental/Georgia Bold.ttf"),
    "verdana": ("/System/Library/Fonts/Supplemental/Verdana.ttf", "/System/Library/Fonts/Supplemental/Verdana Bold.ttf"),
    "trebuchet": ("/System/Library/Fonts/Supplemental/Trebuchet MS.ttf", "/System/Library/Fonts/Supplemental/Trebuchet MS Bold.ttf"),
}

_RL_FONTS = {}


def rl_font(family: str, bold: bool = False) -> str:
    key = (family, bold)
    if key in _RL_FONTS:
        return _RL_FONTS[key]
    r_path, b_path = FONTS[family]
    name = f"V24_{family}_{'B' if bold else 'R'}"
    pdfmetrics.registerFont(TTFont(name, b_path if bold else r_path))
    _RL_FONTS[key] = name
    return name


def pil_font(family: str, size_px: int, bold: bool = False):
    r_path, b_path = FONTS[family]
    return ImageFont.truetype(b_path if bold else r_path, size_px)


def tr_upper(s: str) -> str:
    return s.replace("i", "İ").replace("ı", "I").upper()


def tr_suffix(word: str, kind: str) -> str:
    """Simple Turkish vowel-harmony suffix helper for synthetic inflectional names."""
    vowels = [ch for ch in word.lower() if ch in "aeıioöuü"]
    last_v = vowels[-1] if vowels else "e"
    ends_vowel = word[-1].lower() in "aeıioöuü"
    front = last_v in "eiöü"
    rounded = last_v in "oöuü"
    if kind == "gen":  # 'in/'ın/'ün/'un
        if not rounded:
            suf = "in" if front else "ın"
        else:
            suf = "ün" if front else "un"
        return f"{word}'{'n' if ends_vowel else ''}{suf}"
    if kind == "dat":  # 'e/'a
        return f"{word}'{'y' if ends_vowel else ''}{'e' if front else 'a'}"
    if kind == "abl":  # 'den/'dan/'ten/'tan
        hard = word[-1].lower() in "fstkçşhp"
        return f"{word}'{'t' if hard else 'd'}{'en' if front else 'an'}"
    if kind == "acc":  # 'i/'ı/'ü/'u
        if not rounded:
            suf = "i" if front else "ı"
        else:
            suf = "ü" if front else "u"
        return f"{word}'{'y' if ends_vowel else ''}{suf}"
    return word


def make_valid_tckn(rng: random.Random) -> str:
    d = [rng.randint(1, 9)] + [rng.randint(0, 9) for _ in range(8)]
    odd = d[0] + d[2] + d[4] + d[6] + d[8]
    even = d[1] + d[3] + d[5] + d[7]
    d10 = ((odd * 7 - even) % 10 + 10) % 10
    d11 = (sum(d) + d10) % 10
    return "".join(str(x) for x in d + [d10, d11])


def make_valid_vkn(rng: random.Random) -> str:
    d = [rng.randint(1, 9)] + [rng.randint(0, 9) for _ in range(8)]
    total = 0
    for i in range(9):
        tmp = (d[i] + (9 - i)) % 10
        pw = (tmp * (2 ** (9 - i))) % 9
        total += 9 if (tmp != 0 and pw == 0) else pw
    check = (10 - (total % 10)) % 10
    return "".join(str(x) for x in d + [check])


def make_valid_iban(rng: random.Random, bank: str) -> str:
    acct = "".join(str(rng.randint(0, 9)) for _ in range(16))
    bban = f"{bank}0{acct}"
    # TR=2927, check=00
    rearranged = bban + "292700"
    rem = 0
    for ch in rearranged:
        rem = (rem * 10 + int(ch)) % 97
    cd = 98 - rem
    raw = f"TR{cd:02d}{bban}"
    return " ".join(raw[i:i + 4] for i in range(0, len(raw), 4))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------------------
# Strictly disjoint vocabulary pools across dev / cal / locked_control
# ---------------------------------------------------------------------------
POOLS = {
    "dev": {
        "fonts": ["arial", "tahoma"],
        "first_m": ["Arda", "Berk", "Cem", "Doruk", "Emre", "Fırat", "Gürkan", "Halit", "İhsan", "Kaan", "Levent", "Murat", "Onur", "Selim", "Taner"],
        "first_f": ["Aslı", "Buse", "Ceren", "Derya", "Esra", "Funda", "Gamze", "Hande", "İrem", "Jale", "Kübra", "Merve", "Nehir", "Pınar", "Seda"],
        "last": ["Akın", "Balcı", "Çelik", "Dinç", "Erbil", "Gürbüz", "Hazar", "Işık", "Korkmaz", "Mert", "Özkan", "Peker", "Sarı", "Tekin", "Yılmaz"],
        "domains": ["devlab-iletisim.com.tr", "deneme-servis.org.tr"],
        "companies": ["Anka Teknoloji Sistemleri A.Ş.", "Kuzey Yazılım ve Veri Ltd. Şti.", "Boğaziçi Üretim Sanayi A.Ş."],
        "institutions": ["ANKARA TEKNİK İNCELEME KURULU", "İZMİR VERİ STANDARDİZASYON MERKEZİ"],
        "cities": [("Ankara", "Çankaya"), ("İzmir", "Bornova")],
        "streets": ["Kavak Sokak", "Çiğdem Caddesi", "Meşe Bulvarı"],
        "mahalle": ["Güzelyurt", "Aydınlık", "Kızılay"],
        "bank_codes": ["00010", "00012"],
    },
    "cal": {
        "fonts": ["times", "arial"],
        "first_m": ["Alper", "Berat", "Cüneyt", "Doğan", "Eren", "Gökhan", "Hakan", "İlker", "Koray", "Metin", "Nuri", "Ozan", "Rıza", "Sinan", "Tuncay"],
        "first_f": ["Ahu", "Berna", "Canan", "Didem", "Ebru", "Fulya", "Gizem", "Hilal", "Ilgın", "Lale", "Melis", "Nalan", "Özge", "Rüya", "Sevda"],
        "last": ["Alkan", "Bozkurt", "Coşkun", "Duru", "Ekici", "Gündüz", "İnan", "Koç", "Mutlu", "Oğuz", "Pamuk", "Sezer", "Şen", "Turan", "Yücel"],
        "domains": ["kalibre-posta.net.tr", "olcum-deneme.com"],
        "companies": ["Toros Enerji ve Mühendislik A.Ş.", "Marmara Lojistik Çözümleri Ltd. Şti.", "Ege Otomasyon Sistemleri A.Ş."],
        "institutions": ["BURSA PLANLAMA VE ARŞİV DAİRESİ", "ESKİŞEHİR İŞLEM KOORDİNASYON KURULU"],
        "cities": [("Bursa", "Nilüfer"), ("Eskişehir", "Odunpazarı")],
        "streets": ["Defne Sokak", "Lale Caddesi", "Badem Bulvarı"],
        "mahalle": ["Esentepe", "Yeşilırmak", "Altınova"],
        "bank_codes": ["00015", "00032"],
    },
    "locked_control": {
        "fonts": ["georgia", "verdana", "trebuchet"],
        "first_m": ["Adnan", "Batu", "Cihangir", "Devrim", "Eymen", "Ferdi", "Görkem", "Harun", "İsmet", "Kemal", "Mazhar", "Nihat", "Orkun", "Polat", "Recep", "Serdar", "Tolga", "Ulaş", "Volkan", "Yekta"],
        "first_f": ["Aybüke", "Bengü", "Ceylan", "Dilan", "Ekin", "Feyza", "Gülşen", "Hazal", "İlayda", "Kardelen", "Leman", "Mina", "Nurcan", "Öykü", "Pervin", "Sıla", "Tuğba", "Ülkü", "Yasemin", "Zümra"],
        "last": ["Aksoy", "Bayrak", "Cengiz", "Dindar", "Eroğlu", "Gökmen", "Irmak", "Kaplan", "Kurtuluş", "Noyan", "Özer", "Parlak", "Saygın", "Taşçı", "Uçak", "Vardar", "Yaman", "Zengin", "Aydemir", "Balkan"],
        "domains": ["kilit-kurum.com.tr", "ic-kontrol.org.tr", "arsiv-sentez.net"],
        "companies": ["Körfez Bilişim ve Güvenlik A.Ş.", "Poyraz Sanayi ve Ticaret Ltd. Şti.", "Akdeniz Danışmanlık Hizmetleri A.Ş.", "Karadeniz Dağıtım Grubu A.Ş."],
        "institutions": ["ANTALYA KURUMSAL DENETİM BAŞKANLIĞI", "TRABZON BÖLGE İDARİ İŞLER MÜDÜRLÜĞÜ", "ADANA LOJİSTİK KOORDİNASYON MERKEZİ"],
        "cities": [("Antalya", "Muratpaşa"), ("Trabzon", "Ortahisar"), ("Adana", "Seyhan")],
        "streets": ["Erguvan Sokak", "Manolya Caddesi", "Sedir Bulvarı", "Orkide Sokak"],
        "mahalle": ["Pınarbaşı", "Kocatepe", "Çamlıca", "Bağlar"],
        "bank_codes": ["00046", "00062", "00064"],
    },
}

# Family definitions per split
SPLIT_FAMILIES = {
    "dev": {
        "pos": ["narrative_memo", "suffixed_correspondence", "headerless_roster", "titled_initials", "compound_names", "multipage_minutes"],
        "neg": ["neg_corp_notice", "neg_ordinary_words_catalog", "neg_empty_placeholder_form"],
        "docs_per_family": 4,
    },
    "cal": {
        "pos": ["narrative_brief", "suffixed_report", "headerless_grid", "uppercase_mixed_memo"],
        "neg": ["neg_address_schedule", "neg_word_trap_spec"],
        "docs_per_family": 4,
    },
    "locked_control": {
        "pos": [
            "lc_narrative_audit",
            "lc_suffixed_letter",
            "lc_headerless_table",
            "lc_titled_initials",
            "lc_compound_hyphen",
            "lc_multipage_notes",
            "lc_line_wrapped_prose",
            "lc_mixed_case_dense",
        ],
        "neg": [
            "lc_neg_corp_bulletin",
            "lc_neg_ordinary_catalog",
            "lc_neg_empty_form",
            "lc_neg_logistics_schedule",
        ],
        "docs_per_family": 5,
    },
}

ORDINARY_TR_WORD_TRAPS = [
    ("Demir", "Alaşımlı Çelik Profil"),
    ("Kaya", "Granit Dış Cephe Kaplama"),
    ("Çiçek", "Seramik Saksı Seti"),
    ("Güneş", "Enerji Paneli 450W"),
    ("Yıldız", "Bağlantı Elemanı M8"),
    ("Deniz", "Suyu Arıtma Filtresi"),
    ("İpek", "Mat İç Cephe Boyası"),
    ("Kartal", "Endüstriyel Pres Kalıbı"),
    ("Şahin", "Yüksek Basınç Valfi"),
    ("Bulut", "Yedekleme Depolama Ünitesi"),
    ("Barış", "Serisi Ofis Koltuğu"),
    ("Güven", "Tipi Güvenlik Kilidi"),
    ("Başak", "Un Değirmeni Eleği"),
    ("Toprak", "Nem Ölçüm Sensörü"),
    ("Yağmur", "Suyu Tahliye Kanalı"),
    ("Bahar", "Dönemi Bakım Paketi"),
    ("Zafer", "Serisi LED Projektör"),
    ("Umut", "Modüler Raf Sistemi"),
    ("Özlem", "Ahşap Kaplama Paneli"),
    ("Arslan", "Ağır Hizmet Rulman"),
]


class DualPageRecorder:
    """Draws identical layouts into BOTH PIL PNG (1240×1754) and ReportLab PDF (A4 pt),
    recording exact draw-time bounding boxes & polygons for PII and neighbor non-PII spans."""

    def __init__(self, family_font: str, page_num: int):
        self.family_font = family_font
        self.page_num = page_num
        self.img = Image.new("RGB", (IMG_W, IMG_H), (255, 255, 255))
        self.draw = ImageDraw.Draw(self.img)
        self.ops = []  # queued for ReportLab PDF replay
        self.img_occs = []
        self.pdf_occs = []
        self.img_neighbors = []
        self.pdf_neighbors = []
        self._occ_seq = 0
        self._nb_seq = 0

    def _measure_px(self, text: str, size_px: int, bold: bool) -> tuple[float, float]:
        f = pil_font(self.family_font, size_px, bold)
        bbox = self.draw.textbbox((0, 0), text, font=f)
        return float(bbox[2] - bbox[0]), float(max(size_px, bbox[3] - bbox[1]))

    def _measure_pdf_raster(self, text: str, size_px: int, bold: bool) -> tuple[float, float]:
        font_name = rl_font(self.family_font, bold)
        size_pt = size_px * DESIGN_TO_PDF
        w_pt = pdfmetrics.stringWidth(text, font_name, size_pt)
        return w_pt * PDF_SCALE, size_pt * 1.12 * PDF_SCALE

    def draw_rect(self, x: float, y: float, w: float, h: float, fill=(241, 245, 249), stroke=(148, 163, 184)):
        if fill:
            self.draw.rectangle([x, y, x + w, y + h], fill=fill, outline=stroke, width=1)
        elif stroke:
            self.draw.rectangle([x, y, x + w, y + h], outline=stroke, width=1)
        self.ops.append(("rect", x, y, w, h, fill, stroke))

    def draw_line(self, x1: float, y1: float, x2: float, y2: float, color=(148, 163, 184), width: int = 1):
        self.draw.line([(x1, y1), (x2, y2)], fill=color, width=width)
        self.ops.append(("line", x1, y1, x2, y2, color, width))

    def draw_text(
        self,
        x: float,
        y: float,
        text: str,
        size_px: int = 24,
        bold: bool = False,
        color=(15, 23, 42),
        spans=None,
        neighbor_spans=None,
    ):
        """
        Draws `text` with top-left at (x, y) in 1240×1754 design coordinates.
        `spans`: list of dicts {category, value, start, end, entityId} using char indices in `text`.
        `neighbor_spans`: list of dicts {start, end, role} for harmless text adjacent to PII.
        """
        f = pil_font(self.family_font, size_px, bold)
        self.draw.text((x, y), text, font=f, fill=color)
        self.ops.append(("text", x, y, text, size_px, bold, color))

        size_pt = size_px * DESIGN_TO_PDF
        font_name = rl_font(self.family_font, bold)
        base_x_pt = x * DESIGN_TO_PDF
        # Align PDF baseline nicely with top-left PIL y
        baseline_y_pt = PDF_H - (y + size_px * 0.88) * DESIGN_TO_PDF
        py0_r = (PDF_H - (baseline_y_pt + size_pt * 0.86)) * PDF_SCALE
        py1_r = (PDF_H - (baseline_y_pt - size_pt * 0.24)) * PDF_SCALE

        for sp in (spans or []):
            s, e = sp["start"], sp["end"]
            prefix = text[:s]
            part = text[s:e]
            if not part:
                continue
            # Tight per-substring PIL bounding box (matches rendered ink without line ascender/descender padding)
            p_adv = self.draw.textlength(prefix, font=f)
            bx0, by0, bx1, by1 = self.draw.textbbox((x + p_adv, y), part, font=f)
            img_box = {
                "x0": round(max(0.0, float(bx0)), 1),
                "y0": round(max(0.0, float(by0)), 1),
                "x1": round(min(float(IMG_W), float(bx1)), 1),
                "y1": round(min(float(IMG_H), float(by1)), 1),
            }
            img_poly = [[img_box["x0"], img_box["y0"]], [img_box["x1"], img_box["y0"]], [img_box["x1"], img_box["y1"]], [img_box["x0"], img_box["y1"]]]

            # PDF exact raster width
            pw_pre = pdfmetrics.stringWidth(prefix, font_name, size_pt)
            pw_val = pdfmetrics.stringWidth(part, font_name, size_pt)
            px0_r = (base_x_pt + pw_pre) * PDF_SCALE
            px1_r = (base_x_pt + pw_pre + pw_val) * PDF_SCALE
            pdf_box = {"x0": round(px0_r, 1), "y0": round(py0_r, 1), "x1": round(px1_r, 1), "y1": round(py1_r, 1)}
            pdf_poly = [[pdf_box["x0"], pdf_box["y0"]], [pdf_box["x1"], pdf_box["y0"]], [pdf_box["x1"], pdf_box["y1"]], [pdf_box["x0"], pdf_box["y1"]]]

            self._occ_seq += 1
            occ_id = f"p{self.page_num}_o{self._occ_seq}"
            self.img_occs.append({
                "occurrenceId": occ_id,
                "entityId": sp.get("entityId", occ_id),
                "category": sp["category"],
                "value": sp["value"],
                "page": self.page_num,
                "boxes": [img_box],
                "polys": [img_poly],
                "styleTag": sp.get("styleTag", "default"),
            })
            self.pdf_occs.append({
                "occurrenceId": occ_id,
                "entityId": sp.get("entityId", occ_id),
                "category": sp["category"],
                "value": sp["value"],
                "page": self.page_num,
                "boxes": [pdf_box],
                "polys": [pdf_poly],
                "styleTag": sp.get("styleTag", "default"),
            })

        for nb in (neighbor_spans or []):
            s, e = nb["start"], nb["end"]
            prefix = text[:s]
            part = text[s:e]
            if not part.strip():
                continue
            p_adv = self.draw.textlength(prefix, font=f)
            bx0, by0, bx1, by1 = self.draw.textbbox((x + p_adv, y), part, font=f)
            ib = {
                "x0": round(max(0.0, float(bx0)), 1),
                "y0": round(max(0.0, float(by0)), 1),
                "x1": round(min(float(IMG_W), float(bx1)), 1),
                "y1": round(min(float(IMG_H), float(by1)), 1),
            }
            pw_pre = pdfmetrics.stringWidth(prefix, font_name, size_pt)
            pw_val = pdfmetrics.stringWidth(part, font_name, size_pt)
            pb = {
                "x0": round((base_x_pt + pw_pre) * PDF_SCALE, 1),
                "y0": round(py0_r, 1),
                "x1": round((base_x_pt + pw_pre + pw_val) * PDF_SCALE, 1),
                "y1": round(py1_r, 1),
            }
            self._nb_seq += 1
            nb_id = f"p{self.page_num}_nb{self._nb_seq}"
            self.img_neighbors.append({"id": nb_id, "role": nb.get("role", "neighbor"), "page": self.page_num, "boxes": [ib]})
            self.pdf_neighbors.append({"id": nb_id, "role": nb.get("role", "neighbor"), "page": self.page_num, "boxes": [pb]})

    def draw_text_with_entity(self, x: float, y: float, prefix: str, entity: str, suffix: str, category: str, size_px: int = 24, bold: bool = False, entity_id: str = "", style_tag: str = "default"):
        full = f"{prefix}{entity}{suffix}"
        spans = [{"category": category, "value": entity, "start": len(prefix), "end": len(prefix) + len(entity), "entityId": entity_id, "styleTag": style_tag}]
        nbs = []
        if len(prefix.strip()) >= 3:
            nbs.append({"start": 0, "end": len(prefix.rstrip()), "role": "prefix"})
        if len(suffix.strip()) >= 3:
            lead = len(suffix) - len(suffix.lstrip())
            nbs.append({"start": len(prefix) + len(entity) + lead, "end": len(full), "role": "suffix"})
        self.draw_text(x, y, full, size_px=size_px, bold=bold, spans=spans, neighbor_spans=nbs)

    def replay_to_pdf(self, c: rl_canvas.Canvas):
        for op in self.ops:
            kind = op[0]
            if kind == "rect":
                _, x, y, w, h, fill, stroke = op
                c.saveState()
                if fill:
                    c.setFillColorRGB(fill[0] / 255.0, fill[1] / 255.0, fill[2] / 255.0)
                if stroke:
                    c.setStrokeColorRGB(stroke[0] / 255.0, stroke[1] / 255.0, stroke[2] / 255.0)
                    c.setLineWidth(0.6)
                c.rect(x * DESIGN_TO_PDF, PDF_H - (y + h) * DESIGN_TO_PDF, w * DESIGN_TO_PDF, h * DESIGN_TO_PDF, stroke=1 if stroke else 0, fill=1 if fill else 0)
                c.restoreState()
            elif kind == "line":
                _, x1, y1, x2, y2, color, width = op
                c.saveState()
                c.setStrokeColorRGB(color[0] / 255.0, color[1] / 255.0, color[2] / 255.0)
                c.setLineWidth(width * DESIGN_TO_PDF)
                c.line(x1 * DESIGN_TO_PDF, PDF_H - y1 * DESIGN_TO_PDF, x2 * DESIGN_TO_PDF, PDF_H - y2 * DESIGN_TO_PDF)
                c.restoreState()
            elif kind == "text":
                _, x, y, text, size_px, bold, color = op
                c.saveState()
                c.setFont(rl_font(self.family_font, bold), size_px * DESIGN_TO_PDF)
                c.setFillColorRGB(color[0] / 255.0, color[1] / 255.0, color[2] / 255.0)
                baseline_y = PDF_H - (y + size_px * 0.88) * DESIGN_TO_PDF
                c.drawString(x * DESIGN_TO_PDF, baseline_y, text)
                c.restoreState()


def make_degraded_image(img: Image.Image, rng: random.Random) -> Image.Image:
    """Applies subtle synthetic lighting gradient, slight blur, and mild Gaussian noise."""
    arr = np.asarray(img, dtype=np.float32)
    h, w, _ = arr.shape
    gx = np.linspace(0.92, 1.0, w, dtype=np.float32)[None, :, None]
    gy = np.linspace(0.95, 1.0, h, dtype=np.float32)[:, None, None]
    noise = rng.random()  # consume deterministic state
    rng_np = np.random.default_rng(int(noise * 1e9))
    gauss = rng_np.normal(0.0, 2.2, size=arr.shape).astype(np.float32)
    out = np.clip(arr * gx * gy + gauss, 0, 255).astype(np.uint8)
    return Image.fromarray(out).filter(ImageFilter.GaussianBlur(radius=0.35))


def pick_person(pool: dict, rng: random.Random, compound: bool = False, initials: bool = False) -> str:
    firsts = pool["first_m"] + pool["first_f"]
    f1 = rng.choice(firsts)
    l1 = rng.choice(pool["last"])
    if initials:
        mode = rng.choice(["single", "double"])
        if mode == "single":
            return f"{f1[0]}. {rng.choice(firsts)} {l1}"
        f2 = rng.choice(firsts)
        return f"{f1[0]}. {f2[0]}. {l1}"
    if compound:
        f2 = rng.choice([x for x in firsts if x != f1])
        l2 = rng.choice([x for x in pool["last"] if x != l1])
        return f"{f1}-{f2} {l1}-{l2}" if rng.random() < 0.5 else f"{f1} {f2} {l1}"
    return f"{f1} {l1}"


def build_doc_pages(family: str, doc_idx: int, pool: dict, rng: random.Random) -> tuple[list[DualPageRecorder], bool]:
    font_fam = rng.choice(pool["fonts"])
    p1 = DualPageRecorder(font_fam, 1)
    pages = [p1]
    is_neg = family.startswith("neg_") or family.startswith("lc_neg_")

    city, district = rng.choice(pool["cities"])
    street = rng.choice(pool["streets"])
    mah = rng.choice(pool["mahalle"])
    company = rng.choice(pool["companies"])
    inst = rng.choice(pool["institutions"])
    domain = rng.choice(pool["domains"])
    tckn = make_valid_tckn(rng)
    vkn = make_valid_vkn(rng)
    iban = make_valid_iban(rng, rng.choice(pool["bank_codes"]))
    phone = f"053{rng.randint(0, 6)} {rng.randint(200, 899)} {rng.randint(10, 99)} {rng.randint(10, 99)}"
    addr = f"{mah} Mah. {street} No: {rng.randint(4, 98)} {district}, {city}"

    # Header bar (common safe visual anchor)
    p1.draw_rect(60, 50, IMG_W - 120, 74, fill=(241, 245, 249), stroke=(203, 213, 225))
    p1.draw_text(84, 70, inst, size_px=26, bold=True, color=(30, 41, 59))

    if is_neg:
        if "catalog" in family or "word_trap" in family:
            p1.draw_text(80, 160, "TEKNİK MALZEME VE ÜRÜN KATALOĞU", size_px=28, bold=True)
            p1.draw_text(80, 204, f"Tedarikçi Kurum: {company}", size_px=22)
            p1.draw_text_with_entity(80, 244, "Vergi Kimlik No: ", vkn, "", "VKN", size_px=22)
            p1.draw_text_with_entity(80, 282, "Ödeme IBAN: ", iban, "", "IBAN", size_px=22)
            p1.draw_line(80, 330, IMG_W - 80, 330, color=(100, 116, 139), width=2)
            traps = rng.sample(ORDINARY_TR_WORD_TRAPS, 10)
            y = 360
            p1.draw_text(80, y, "KOD", size_px=20, bold=True)
            p1.draw_text(240, y, "SERİ / GRUP", size_px=20, bold=True)
            p1.draw_text(490, y, "AÇIKLAMA", size_px=20, bold=True)
            y += 42
            for idx, (word, desc) in enumerate(traps):
                p1.draw_rect(80, y - 6, IMG_W - 160, 42, fill=(248, 250, 252) if idx % 2 == 0 else None, stroke=(226, 232, 240))
                p1.draw_text(90, y, f"UR-{100 + idx}", size_px=20)
                p1.draw_text(240, y, f"{word} Serisi", size_px=20, bold=True)
                p1.draw_text(490, y, desc, size_px=20)
                y += 50
            p1.draw_text(80, y + 30, f"Destek Hattı: {phone}", size_px=21, spans=[{"category": "PHONE", "value": phone, "start": 14, "end": 14 + len(phone)}])
        elif "empty" in family:
            p1.draw_text(80, 160, "BOŞ KAYIT VE BAŞVURU FORMU ŞABLONU", size_px=28, bold=True)
            fields = [
                "Adı Soyadı: ....................................................",
                "T.C. Kimlik No: ....................................................",
                "Doğum Tarihi: GG.AA.YYYY",
                "E-posta: Belirtilmedi",
                "Telefon: ________________________",
                "Açık Adres: Yok",
                "IBAN: TR__ ____ ____ ____ ____ ____ __",
                "Yetkili Kişi: ....................................................",
            ]
            y = 240
            for ln in fields:
                p1.draw_text(80, y, ln, size_px=22)
                y += 64
        elif "schedule" in family:
            p1.draw_text(80, 160, "BÖLGESEL DEPO VE SEVKİYAT ÇİZELGESİ", size_px=28, bold=True)
            p1.draw_text(80, 210, f"Kurum: {company}", size_px=22)
            p1.draw_text_with_entity(80, 250, "Adres: ", addr, "", "ADDRESS", size_px=21)
            p1.draw_text_with_entity(80, 290, "İrtibat Telefonu: ", phone, "", "PHONE", size_px=21)
            p1.draw_text_with_entity(80, 330, "VKN: ", vkn, "", "VKN", size_px=21)
            y = 410
            rows = [
                (f"{city} Merkez Depo", "08:30 - 17:30", "Aktif"),
                (f"{district} Dağıtım Noktası", "09:00 - 18:00", "Planlı"),
                ("Kuzey Transfer Merkezi", "07:00 - 16:00", "Bakımda"),
                ("Güney Lojistik Alanı", "10:00 - 19:00", "Aktif"),
            ]
            for r in rows:
                p1.draw_rect(80, y - 6, IMG_W - 160, 48, fill=(248, 250, 252), stroke=(203, 213, 225))
                p1.draw_text(94, y, r[0], size_px=21)
                p1.draw_text(580, y, r[1], size_px=21)
                p1.draw_text(860, y, r[2], size_px=21)
                y += 64
        else:  # corp bulletin
            p1.draw_text(80, 160, "KURUMSAL BİLGİLENDİRME VE POLİTİKA DUYURUSU", size_px=26, bold=True)
            p1.draw_text(80, 220, f"{company} tarafından yürütülen kalite denetimi kapsamında", size_px=22)
            p1.draw_text(80, 260, f"tüm şubeler {city} bölgesindeki standart prosedürleri uygulayacaktır.", size_px=22)
            p1.draw_text_with_entity(80, 320, "Kurumsal VKN: ", vkn, "", "VKN", size_px=22)
            p1.draw_text_with_entity(80, 360, "Tahsilat IBAN: ", iban, "", "IBAN", size_px=22)
            p1.draw_text_with_entity(80, 400, "Santral: ", phone, "", "PHONE", size_px=22)
            p1.draw_text(80, 460, "Bu belgede gerçek kişi adı yer almamaktadır.", size_px=21)
        return pages, True

    # ---------------- POSITIVE FAMILIES ----------------
    if "narrative" in family:
        n1 = pick_person(pool, rng)
        n2 = pick_person(pool, rng)
        n3 = pick_person(pool, rng)
        p1.draw_text(80, 160, "İÇ İNCELEME VE SAHA DEĞERLENDİRME NOTU", size_px=27, bold=True)
        p1.draw_text(80, 212, f"Tarih: 1{rng.randint(0,9)}.0{rng.randint(1,9)}.2026   Birim: {company}", size_px=21)
        p1.draw_text_with_entity(80, 280, "Saha görüşmesinde ", n1, " gerekli teknik tutanağı teslim etti.", "PERSON", size_px=22, entity_id="e1", style_tag="narrative")
        p1.draw_text_with_entity(80, 330, "Raporun ikinci bölümü ", n2, " tarafından incelenerek onaylandı.", "PERSON", size_px=22, entity_id="e2", style_tag="narrative")
        p1.draw_text_with_entity(80, 380, "Eşgüdüm toplantısına katılan ", n3, " ek ölçümleri paylaştı.", "PERSON", size_px=22, entity_id="e3", style_tag="narrative")
        p1.draw_text_with_entity(80, 450, "İletişim Telefonu: ", phone, "", "PHONE", size_px=21)
        p1.draw_text_with_entity(80, 490, "Vergi No: ", vkn, "", "VKN", size_px=21)
        p1.draw_text(80, 560, f"Bir sonraki değerlendirme {city} ofisinde yapılacaktır.", size_px=21)
    elif "suffixed" in family:
        n1 = pick_person(pool, rng)
        n2 = pick_person(pool, rng)
        n3 = pick_person(pool, rng)
        p1.draw_text(80, 160, "TESLİM VE İNCELEME YAZIŞMASI", size_px=27, bold=True)
        p1.draw_text(80, 212, f"Konu: {company} Proje Dosyası", size_px=22)
        p1.draw_text_with_entity(80, 280, "Dosyanın ilk nüshası ", n1, f"{tr_suffix(n1, 'gen')[len(n1):]} ofisinde muhafaza edildi.", "PERSON", size_px=22, entity_id="e1", style_tag="suffix_gen")
        p1.draw_text_with_entity(80, 330, "Onaylanan belgeler ", n2, f"{tr_suffix(n2, 'dat')[len(n2):]} aynı gün içinde ulaştırıldı.", "PERSON", size_px=22, entity_id="e2", style_tag="suffix_dat")
        p1.draw_text_with_entity(80, 380, "Kapanış onayı ", n3, f"{tr_suffix(n3, 'abl')[len(n3):]} e-posta yoluyla alındı.", "PERSON", size_px=22, entity_id="e3", style_tag="suffix_abl")
        p1.draw_text_with_entity(80, 450, "IBAN: ", iban, "", "IBAN", size_px=21)
        p1.draw_text_with_entity(80, 490, "Adres: ", addr, "", "ADDRESS", size_px=21)
    elif "headerless" in family:
        p1.draw_text(80, 160, "TOPLANTI YOKLAMA VE KATILIM ÇİZELGESİ", size_px=27, bold=True)
        p1.draw_text(80, 206, f"Kurum: {company} — {city}", size_px=21)
        y = 278
        for i in range(4):
            nm = pick_person(pool, rng)
            role = rng.choice(["Koordinatör", "Analist", "Uzman", "Danışman", "Raportör"])
            ph = f"053{rng.randint(0, 6)} {rng.randint(200, 899)} {rng.randint(10, 99)} {rng.randint(10, 99)}"
            p1.draw_rect(80, y - 8, IMG_W - 160, 52, fill=(248, 250, 252) if i % 2 == 0 else None, stroke=(203, 213, 225))
            p1.draw_text(94, y, str(i + 1), size_px=21)
            p1.draw_text(154, y, nm, size_px=21, spans=[{"category": "PERSON", "value": nm, "start": 0, "end": len(nm), "entityId": f"r{i}", "styleTag": "headerless_table"}])
            p1.draw_text(540, y, role, size_px=21, neighbor_spans=[{"start": 0, "end": len(role), "role": "neighbor_col"}])
            p1.draw_text(780, y, ph, size_px=21, spans=[{"category": "PHONE", "value": ph, "start": 0, "end": len(ph)}])
            y += 66
    elif "titled" in family:
        n1 = pick_person(pool, rng, initials=True)
        n2 = pick_person(pool, rng, initials=True)
        n3 = pick_person(pool, rng)
        p1.draw_text(80, 160, "UZMAN GÖRÜŞÜ VE KOMİSYON KAYDI", size_px=27, bold=True)
        p1.draw_text_with_entity(80, 240, "Görüş bildiren Doç. Dr. ", n1, " bulguları özetledi.", "PERSON", size_px=22, entity_id="e1", style_tag="initials")
        p1.draw_text_with_entity(80, 300, "Teknik inceleme Uzm. ", n2, " gözetiminde tamamlandı.", "PERSON", size_px=22, entity_id="e2", style_tag="initials")
        p1.draw_text_with_entity(80, 360, "Koordinasyon sorumlusu Yrd. ", n3, " raporun ekini sundu.", "PERSON", size_px=22, entity_id="e3", style_tag="titled")
        p1.draw_text_with_entity(80, 440, "T.C. Kimlik No: ", tckn, "", "TCKN", size_px=21)
    elif "compound" in family:
        n1 = pick_person(pool, rng, compound=True)
        n2 = pick_person(pool, rng, compound=True)
        n3 = pick_person(pool, rng)
        p1.draw_text(80, 160, "PROJE GÖREV DAĞILIMI", size_px=27, bold=True)
        p1.draw_text_with_entity(80, 240, "Veri mimarisi sorumlusu ", n1, " olarak belirlendi.", "PERSON", size_px=22, entity_id="e1", style_tag="compound")
        p1.draw_text_with_entity(80, 300, "Doğrulama sürecini ", n2, " yürütmektedir.", "PERSON", size_px=22, entity_id="e2", style_tag="compound")
        p1.draw_text_with_entity(80, 360, "Onay makamı temsilcisi ", n3, " toplantıya katıldı.", "PERSON", size_px=22, entity_id="e3", style_tag="plain")
        p1.draw_text_with_entity(80, 430, "Adres: ", addr, "", "ADDRESS", size_px=21)
    elif "uppercase" in family or "mixed_case" in family:
        n1 = pick_person(pool, rng)
        n2 = pick_person(pool, rng)
        n3 = pick_person(pool, rng)
        p1.draw_text(80, 160, "KURUMSAL VE KİŞİSEL KAYIT ÖZETİ", size_px=27, bold=True)
        p1.draw_text_with_entity(80, 240, "Yürütücü temsilci ", tr_upper(n1), f" dün {city} şubesini ziyaret etti.", "PERSON", size_px=22, entity_id="e1", style_tag="uppercase")
        p1.draw_text_with_entity(80, 300, "Bu görüşmede ", n2, f" ile {company} yetkilisi bir araya geldi.", "PERSON", size_px=22, entity_id="e2", style_tag="mixed_org")
        p1.draw_text_with_entity(80, 360, "Ayrıca ", tr_upper(n3), " tarafından ek çizelge gönderildi.", "PERSON", size_px=22, entity_id="e3", style_tag="uppercase")
        p1.draw_text_with_entity(80, 430, "Telefon: ", phone, "", "PHONE", size_px=21)
        p1.draw_text(80, 470, f"Konum: {district}, {city} — {company}", size_px=21)
    elif "line_wrapped" in family:
        n1 = pick_person(pool, rng)
        n2 = pick_person(pool, rng)
        n3 = pick_person(pool, rng)
        p1.draw_text(80, 160, "SATIR KIRILMALI TOPLANTI TUTANAĞI", size_px=27, bold=True)
        p1.draw_text_with_entity(80, 240, "Önceki oturumda görüş bildiren katılımcı ", n1, "", "PERSON", size_px=22, entity_id="e1", style_tag="line_end")
        p1.draw_text(80, 278, "tarafından iletilen ek notlar incelendi.", size_px=22)
        p1.draw_text_with_entity(80, 340, "Denetim sürecini devralan ", n2, " ile görüşüldü.", "PERSON", size_px=22, entity_id="e2", style_tag="narrative")
        p1.draw_text_with_entity(80, 400, "Sonuç tutanağı ", n3, "", "PERSON", size_px=22, entity_id="e3", style_tag="line_end")
        p1.draw_text(80, 438, f"onayıyla {city} arşivine kaldırıldı.", size_px=22)
        p1.draw_text_with_entity(80, 500, "VKN: ", vkn, "", "VKN", size_px=21)
    elif "multipage" in family:
        n1 = pick_person(pool, rng)
        n2 = pick_person(pool, rng)
        n3 = pick_person(pool, rng)
        p1.draw_text(80, 160, "ÇOK SAYFALI PROJE İZLEME RAPORU (1/2)", size_px=27, bold=True)
        p1.draw_text_with_entity(80, 240, "İlk aşama koordinasyonunu ", n1, " üstlendi.", "PERSON", size_px=22, entity_id="e1", style_tag="mp_p1")
        p1.draw_text_with_entity(80, 300, "Kalite kontrol çıktısı ", n2, " tarafından doğrulandı.", "PERSON", size_px=22, entity_id="e2", style_tag="mp_p1")
        p1.draw_text_with_entity(80, 370, "T.C. Kimlik No: ", tckn, "", "TCKN", size_px=21)

        p2 = DualPageRecorder(font_fam, 2)
        p2.draw_rect(60, 50, IMG_W - 120, 74, fill=(241, 245, 249), stroke=(203, 213, 225))
        p2.draw_text(84, 70, inst, size_px=26, bold=True, color=(30, 41, 59))
        p2.draw_text(80, 160, "ÇOK SAYFALI PROJE İZLEME RAPORU (2/2)", size_px=27, bold=True)
        p2.draw_text_with_entity(80, 240, "İkinci aşamada ", n1, " yeniden inceleme yaptı.", "PERSON", size_px=22, entity_id="e1", style_tag="mp_repeat")
        p2.draw_text_with_entity(80, 300, "Kapanış belgesi ", n3, " tarafından imzalandı.", "PERSON", size_px=22, entity_id="e3", style_tag="mp_p2")
        p2.draw_text_with_entity(80, 370, "İletişim Telefonu: ", phone, "", "PHONE", size_px=21)
        pages.append(p2)

    return pages, False


def save_pdf_from_recorders(pages: list[DualPageRecorder], out_path: Path):
    c = rl_canvas.Canvas(str(out_path), pagesize=(PDF_W, PDF_H))
    c.setAuthor("")
    c.setTitle("")
    c.setSubject("")
    for idx, p in enumerate(pages):
        if idx > 0:
            c.showPage()
        p.replay_to_pdf(c)
    c.save()


def save_scanned_pdf_from_images(img_paths: list[Path], out_path: Path):
    c = rl_canvas.Canvas(str(out_path), pagesize=(PDF_W, PDF_H))
    c.setAuthor("")
    c.setTitle("")
    for idx, img_p in enumerate(img_paths):
        if idx > 0:
            c.showPage()
        buf = io.BytesIO()
        Image.open(img_p).convert("RGB").save(buf, format="JPEG", quality=92)
        buf.seek(0)
        c.drawImage(ImageReader(buf), 0, 0, width=PDF_W, height=PDF_H)
    c.save()


def generate_split(split: str):
    rng = random.Random(SEEDS[split])
    pool = POOLS[split]
    cfg = SPLIT_FAMILIES[split]
    split_dir = CORPUS_ROOT / split
    for sub in ("pdfs", "images", "scanned_pdfs", "degraded"):
        (split_dir / sub).mkdir(parents=True, exist_ok=True)

    docs = []
    degraded = []
    all_families = cfg["pos"] + cfg["neg"]
    for fam in all_families:
        for i in range(1, cfg["docs_per_family"] + 1):
            doc_id = f"{split}_{fam}_{i:02d}"
            pages, is_neg = build_doc_pages(fam, i, pool, rng)

            pdf_file = f"{doc_id}.pdf"
            scanned_pdf_file = f"{doc_id}_scan.pdf"
            save_pdf_from_recorders(pages, split_dir / "pdfs" / pdf_file)

            img_paths = []
            page_records = []
            deg_page_records = []
            sx = round(PDF_W * PDF_SCALE) / IMG_W
            sy = round(PDF_H * PDF_SCALE) / IMG_H

            def scale_occs(occs):
                out = []
                for o in occs:
                    out.append({
                        **o,
                        "boxes": [
                            {"x0": round(b["x0"] * sx, 1), "y0": round(b["y0"] * sy, 1), "x1": round(b["x1"] * sx, 1), "y1": round(b["y1"] * sy, 1)}
                            for b in o["boxes"]
                        ],
                        "polys": [
                            [[round(pt[0] * sx, 1), round(pt[1] * sy, 1)] for pt in poly]
                            for poly in o["polys"]
                        ],
                    })
                return out

            def scale_neighbors(nbs):
                return [
                    {
                        **nb,
                        "boxes": [
                            {"x0": round(b["x0"] * sx, 1), "y0": round(b["y0"] * sy, 1), "x1": round(b["x1"] * sx, 1), "y1": round(b["y1"] * sy, 1)}
                            for b in nb["boxes"]
                        ],
                    }
                    for nb in nbs
                ]

            for p in pages:
                img_file = f"{doc_id}_p{p.page_num}.png"
                img_path = split_dir / "images" / img_file
                p.img.save(img_path, format="PNG")
                img_paths.append(img_path)
                page_records.append({
                    "page": p.page_num,
                    "imageFile": img_file,
                    "imageSha256": sha256_file(img_path),
                    "imageOccurrences": p.img_occs,
                    "pdfOccurrences": p.pdf_occs,
                    "scannedPdfOccurrences": scale_occs(p.img_occs),
                    "imageNeighbors": p.img_neighbors,
                    "pdfNeighbors": p.pdf_neighbors,
                    "scannedPdfNeighbors": scale_neighbors(p.img_neighbors),
                })

                if i == 1:
                    deg_file = f"{doc_id}_deg_p{p.page_num}.jpg"
                    deg_path = split_dir / "degraded" / deg_file
                    make_degraded_image(p.img, rng).save(deg_path, format="JPEG", quality=76)
                    deg_page_records.append({
                        "page": p.page_num,
                        "imageFile": deg_file,
                        "imageSha256": sha256_file(deg_path),
                        "imageOccurrences": p.img_occs,
                        "imageNeighbors": p.img_neighbors,
                    })

            save_scanned_pdf_from_images(img_paths, split_dir / "scanned_pdfs" / scanned_pdf_file)

            docs.append({
                "id": doc_id,
                "split": split,
                "family": fam,
                "isNegativeControl": is_neg,
                "pageCount": len(pages),
                "pdfFile": pdf_file,
                "pdfSha256": sha256_file(split_dir / "pdfs" / pdf_file),
                "scannedPdfFile": scanned_pdf_file,
                "scannedPdfSha256": sha256_file(split_dir / "scanned_pdfs" / scanned_pdf_file),
                "pages": page_records,
            })

            if i == 1:
                degraded.append({
                    "id": f"{doc_id}_deg",
                    "baseDocId": doc_id,
                    "split": split,
                    "family": fam,
                    "isNegativeControl": is_neg,
                    "isDegradedCopy": True,
                    "pageCount": len(pages),
                    "pages": deg_page_records,
                })

    manifest = {
        "split": split,
        "seed": SEEDS[split],
        "positiveFamilies": cfg["pos"],
        "negativeFamilies": cfg["neg"],
        "docsPerFamily": cfg["docs_per_family"],
        "totalBaseDocs": len(docs),
        "totalDegradedCopies": len(degraded),
        "documents": docs,
        "degradedCopies": degraded,
    }
    manifest_path = CORPUS_ROOT / f"{split}_manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return {
        "split": split,
        "baseDocs": len(docs),
        "posDocs": sum(1 for d in docs if not d["isNegativeControl"]),
        "negDocs": sum(1 for d in docs if d["isNegativeControl"]),
        "degradedCopies": len(degraded),
        "manifestSha256": sha256_file(manifest_path),
    }


def main():
    CORPUS_ROOT.mkdir(parents=True, exist_ok=True)
    summary = []
    for sp in ("dev", "cal", "locked_control"):
        summary.append(generate_split(sp))
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
