#!/usr/bin/env python3
"""
Deterministic PIL + NumPy document renderer for WasmDoc-Synth-KVKK-Holdout (120 docs).
Uses distinct font families (Georgia, Verdana, Trebuchet MS, Tahoma), true two-column layouts,
multiline addresses, and exports pixel-exact GT PII bounding boxes/polygons across S1-S4.
"""

import hashlib
import io
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

PAGE_W = 1240
PAGE_H = 1754
MARGIN_X = 86

FONT_FAMILIES = {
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
    "tahoma": (
        "/System/Library/Fonts/Supplemental/Tahoma.ttf",
        "/System/Library/Fonts/Supplemental/Tahoma Bold.ttf",
    ),
}

ACCENT_PALETTES = [
    ((28, 62, 108), (236, 243, 252)),
    ((32, 86, 62), (236, 248, 241)),
    ((78, 44, 92), (246, 240, 250)),
    ((112, 54, 34), (252, 242, 236)),
]


def load_fonts(family: str):
    reg_path, bold_path = FONT_FAMILIES.get(family, FONT_FAMILIES["georgia"])
    return {
        "banner_title": ImageFont.truetype(bold_path, 30),
        "banner_sub": ImageFont.truetype(reg_path, 20),
        "section": ImageFont.truetype(bold_path, 22),
        "body": ImageFont.truetype(reg_path, 21),
        "table_head": ImageFont.truetype(bold_path, 19),
        "table_cell": ImageFont.truetype(reg_path, 18),
        "muted": ImageFont.truetype(reg_path, 17),
    }


def wrap_text(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_width: int):
    words = text.split(" ")
    lines = []
    curr = ""
    for w in words:
        cand = f"{curr} {w}".strip() if curr else w
        bbox = draw.textbbox((0, 0), cand, font=font)
        if (bbox[2] - bbox[0]) <= max_width or not curr:
            curr = cand
        else:
            lines.append(curr)
            curr = w
    if curr:
        lines.append(curr)
    return lines


def render_clean_holdout_document(doc: dict):
    family = doc.get("degradation", {}).get("fontFamily", "georgia")
    fonts = load_fonts(family)

    img = Image.new("RGB", (PAGE_W, PAGE_H), (251, 251, 249))
    draw = ImageDraw.Draw(img)
    draw.rectangle([38, 38, PAGE_W - 38, PAGE_H - 38], outline=(210, 214, 220), width=2)

    y = 72
    content_w = PAGE_W - 2 * MARGIN_X
    col2_x = MARGIN_X + int(content_w * 0.56)
    drawn_lines = []  # flat list of every drawn line segment in reading order

    def rec(text, tx, ty, font_obj):
        drawn_lines.append({"text": str(text), "x": float(tx), "y": float(ty), "font": font_obj})

    for blk in doc["blocks"]:
        kind = blk["kind"]

        if kind == "banner":
            fg, bg = ACCENT_PALETTES[blk.get("accent", 0) % len(ACCENT_PALETTES)]
            box_h = 112
            draw.rounded_rectangle([MARGIN_X - 10, y, PAGE_W - MARGIN_X + 10, y + box_h], radius=6, fill=bg, outline=fg, width=2)
            draw.text((MARGIN_X + 12, y + 18), blk["title"], fill=fg, font=fonts["banner_title"])
            rec(blk["title"], MARGIN_X + 12, y + 18, fonts["banner_title"])
            draw.text((MARGIN_X + 12, y + 64), blk["subtitle"], fill=(40, 44, 52), font=fonts["banner_sub"])
            rec(blk["subtitle"], MARGIN_X + 12, y + 64, fonts["banner_sub"])
            y += box_h + 26

        elif kind == "two_col":
            left_txt = blk["left"]
            right_txt = blk["right"]
            draw.text((MARGIN_X, y), left_txt, fill=(20, 22, 26), font=fonts["body"])
            rec(left_txt, MARGIN_X, y, fonts["body"])
            draw.text((col2_x, y), right_txt, fill=(32, 36, 44), font=fonts["body"])
            rec(right_txt, col2_x, y, fonts["body"])
            y += 38

        elif kind == "divider":
            y += 8
            draw.line([(MARGIN_X, y), (PAGE_W - MARGIN_X, y)], fill=(185, 192, 202), width=2)
            y += 18

        elif kind == "spacer":
            y += int(blk.get("h", 14))

        elif kind == "table":
            rows = blk["rows"]
            col_ws = [190, 390, 260, content_w - 840]
            row_h = 42
            for r_idx, row in enumerate(rows):
                x = MARGIN_X
                is_head = r_idx == 0
                is_total = r_idx == len(rows) - 1 and row[0] == "TOPLAM"
                bg = (232, 238, 246) if is_head else ((246, 248, 251) if is_total else (255, 255, 255))
                draw.rectangle([MARGIN_X, y, MARGIN_X + content_w, y + row_h], fill=bg, outline=(180, 186, 196), width=1)
                for c_idx, cell in enumerate(row):
                    cw = col_ws[c_idx]
                    if c_idx > 0:
                        draw.line([(x, y), (x, y + row_h)], fill=(195, 200, 210), width=1)
                    fnt = fonts["table_head"] if (is_head or is_total) else fonts["table_cell"]
                    draw.text((x + 10, y + 10), str(cell), fill=(22, 24, 28), font=fnt)
                    rec(str(cell), x + 10, y + 10, fnt)
                    x += cw
                y += row_h
            y += 16

        elif kind == "line":
            style = blk.get("style", "body")
            text = blk["text"]
            if style == "section":
                draw.text((MARGIN_X, y), text, fill=(24, 48, 86), font=fonts["section"])
                rec(text, MARGIN_X, y, fonts["section"])
                y += 38
            elif style == "muted":
                for ln in wrap_text(draw, text, fonts["muted"], content_w):
                    draw.text((MARGIN_X, y), ln, fill=(72, 78, 88), font=fonts["muted"])
                    rec(ln, MARGIN_X, y, fonts["muted"])
                    y += 30
            elif style == "paragraph":
                for ln in wrap_text(draw, text, fonts["body"], content_w):
                    draw.text((MARGIN_X, y), ln, fill=(22, 24, 28), font=fonts["body"])
                    rec(ln, MARGIN_X, y, fonts["body"])
                    y += 35
                y += 8
            else:
                for ln in wrap_text(draw, text, fonts["body"], content_w):
                    draw.text((MARGIN_X, y), ln, fill=(20, 22, 26), font=fonts["body"])
                    rec(ln, MARGIN_X, y, fonts["body"])
                    y += 36

    footer_txt = f"Sayfa 1 / 1  -  Ref: {doc['id']}"
    fb = draw.textbbox((0, 0), footer_txt, font=fonts["muted"])
    draw.text(((PAGE_W - (fb[2] - fb[0])) // 2, PAGE_H - 78), footer_txt, fill=(110, 116, 126), font=fonts["muted"])
    return img, draw, drawn_lines


def find_boxes_for_subtext(draw: ImageDraw.ImageDraw, drawn_lines: list, target_str: str):
    """
    Tek satirlik veya \n ile bolunmus cok satirli / paragraf sarilmis GT PII degerinin
    belgedeki TUM gorunurluklerinin piksel-kesin kutularini cikarir.
    """
    parts = [p.strip() for p in str(target_str).split("\n") if p.strip()]
    all_boxes = []

    # Yardimci: tek bir duz metin parcasini satirlar icinde (tek veya bitisik sarilmis satirlar) ara
    for part in parts:
        found_part = False
        # 1) Tek satir icinde tum gecisler
        for ln in drawn_lines:
            txt = ln["text"]
            start_from = 0
            while True:
                pos = txt.find(part, start_from)
                if pos == -1:
                    break
                found_part = True
                prefix_w = draw.textlength(txt[:pos], font=ln["font"])
                bx0, by0, bx1, by1 = draw.textbbox((ln["x"] + prefix_w, ln["y"]), part, font=ln["font"])
                all_boxes.append({
                    "x0": round(float(bx0), 2),
                    "y0": round(float(by0), 2),
                    "x1": round(float(bx1), 2),
                    "y1": round(float(by1), 2),
                })
                start_from = pos + max(1, len(part))

        # 2) Eger tek satirda bulunamadiysa (paragrafta satir sonuna sarildiysa), bitisik 2-3 satiri birlestir
        if not found_part:
            for i in range(len(drawn_lines)):
                joined = ""
                spans = []
                for j in range(i, min(len(drawn_lines), i + 3)):
                    if j > i:
                        joined += " "
                    s = len(joined)
                    t = drawn_lines[j]["text"]
                    joined += t
                    spans.append((s, s + len(t), drawn_lines[j]))
                pos = joined.find(part)
                if pos != -1:
                    m_s, m_e = pos, pos + len(part)
                    for ls, le, ln in spans:
                        os_, oe_ = max(ls, m_s), min(le, m_e)
                        if oe_ <= os_:
                            continue
                        rs, re_ = os_ - ls, oe_ - ls
                        sub = ln["text"][rs:re_].strip()
                        if not sub:
                            continue
                        lead = len(ln["text"][rs:re_]) - len(ln["text"][rs:re_].lstrip())
                        prefix_w = draw.textlength(ln["text"][:rs + lead], font=ln["font"])
                        bx0, by0, bx1, by1 = draw.textbbox((ln["x"] + prefix_w, ln["y"]), sub, font=ln["font"])
                        all_boxes.append({
                            "x0": round(float(bx0), 2),
                            "y0": round(float(by0), 2),
                            "x1": round(float(bx1), 2),
                            "y1": round(float(by1), 2),
                        })
                    break

    # Ayni koordinatli cift kutulari tekillestir
    unique = []
    seen = set()
    for b in all_boxes:
        key = (b["x0"], b["y0"], b["x1"], b["y1"])
        if key not in seen:
            seen.add(key)
            unique.append(b)
    return unique


def box_to_poly(box: dict):
    return [
        [box["x0"], box["y0"]],
        [box["x1"], box["y0"]],
        [box["x1"], box["y1"]],
        [box["x0"], box["y1"]],
    ]


def poly_to_bbox(poly: list):
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return {
        "x0": round(float(min(xs)), 2),
        "y0": round(float(min(ys)), 2),
        "x1": round(float(max(xs)), 2),
        "y1": round(float(max(ys)), 2),
    }


def find_perspective_coeffs(dst_pts, src_pts):
    matrix, rhs = [], []
    for (x, y), (u, v) in zip(dst_pts, src_pts):
        matrix.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        rhs.append(u)
        matrix.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        rhs.append(v)
    coeffs = np.linalg.solve(np.asarray(matrix, dtype=np.float64), np.asarray(rhs, dtype=np.float64))
    return coeffs.tolist()


def compute_homography(src_pts, dst_pts):
    c = find_perspective_coeffs(src_pts, dst_pts)
    return [[c[0], c[1], c[2]], [c[3], c[4], c[5]], [c[6], c[7], 1.0]]


def transform_poly_homography(poly, H):
    out = []
    for x, y in poly:
        d = H[2][0] * x + H[2][1] * y + H[2][2]
        out.append([
            round(float((H[0][0] * x + H[0][1] * y + H[0][2]) / d), 2),
            round(float((H[1][0] * x + H[1][1] * y + H[1][2]) / d), 2),
        ])
    return out


def transform_poly_s4(poly, rot_deg, w=PAGE_W, h=PAGE_H):
    cx, cy = w * 0.5, h * 0.5
    rad = math.radians(rot_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    return [
        [round(float(cx + (x - cx) * ca + (y - cy) * sa), 2), round(float(cy - (x - cx) * sa + (y - cy) * ca), 2)]
        for x, y in poly
    ]


def apply_s2(img: Image.Image, deg: dict) -> Image.Image:
    arr = np.asarray(img, dtype=np.float32)
    h, w, _ = arr.shape
    rng = np.random.default_rng(int(deg["shadowSeed"]))
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx / max(1, w - 1)) - 0.5
    ny = (yy / max(1, h - 1)) - 0.5
    theta = math.radians(float(deg["gradAngleDeg"]))
    proj_01 = np.clip((nx * math.cos(theta) + ny * math.sin(theta) + 0.71) / 1.42, 0.0, 1.0)
    min_f = float(deg["gradMinFactor"])
    illum = min_f + (1.03 - min_f) * proj_01

    mask_im = Image.new("L", (w, h), 0)
    mdraw = ImageDraw.Draw(mask_im)
    c = int(rng.integers(0, 4))
    if c == 0:
        poly = [(0, 0), (int(w * rng.uniform(0.45, 0.75)), 0), (int(w * rng.uniform(0.20, 0.45)), int(h * rng.uniform(0.45, 0.75))), (0, int(h * rng.uniform(0.55, 0.85)))]
    elif c == 1:
        poly = [(w, 0), (int(w * rng.uniform(0.30, 0.55)), 0), (int(w * rng.uniform(0.55, 0.80)), int(h * rng.uniform(0.45, 0.78))), (w, int(h * rng.uniform(0.55, 0.88)))]
    elif c == 2:
        poly = [(0, h), (0, int(h * rng.uniform(0.25, 0.52))), (int(w * rng.uniform(0.42, 0.72)), int(h * rng.uniform(0.50, 0.76))), (int(w * rng.uniform(0.55, 0.82)), h)]
    else:
        poly = [(w, h), (w, int(h * rng.uniform(0.28, 0.54))), (int(w * rng.uniform(0.30, 0.58)), int(h * rng.uniform(0.52, 0.78))), (int(w * rng.uniform(0.22, 0.48)), h)]
    mdraw.polygon(poly, fill=255)
    mask_im = mask_im.filter(ImageFilter.GaussianBlur(radius=int(deg["shadowBlurPx"])))
    shadow_mask = np.asarray(mask_im, dtype=np.float32) / 255.0
    out = arr * (illum * (1.0 - float(deg["shadowAlpha"]) * shadow_mask))[:, :, None]
    out = np.clip(out + rng.normal(0.0, 1.8, size=arr.shape).astype(np.float32), 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGB")


def generate_desk(cw, ch, style, seed):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:ch, 0:cw].astype(np.float32)
    if style == "walnut":
        base = np.array([92.0, 62.0, 42.0], dtype=np.float32)
        grain = np.sin(xx * 0.045 + np.sin(yy * 0.008) * 3.5) * 9.0
    elif style == "oak":
        base = np.array([154.0, 118.0, 78.0], dtype=np.float32)
        grain = np.sin(yy * 0.038 + np.sin(xx * 0.009) * 3.0) * 8.0
    elif style == "slate":
        base = np.array([56.0, 68.0, 82.0], dtype=np.float32)
        grain = np.sin(xx * 0.02 + yy * 0.02) * 3.0
    else:
        base = np.array([44.0, 46.0, 50.0], dtype=np.float32)
        grain = np.sin(xx * 0.015 - yy * 0.015) * 3.0
    dist = np.sqrt(((xx - cw * 0.5) / cw) ** 2 + ((yy - ch * 0.5) / ch) ** 2)
    tex = (base[None, None, :] + grain[:, :, None]) * (1.06 - 0.28 * dist)[:, :, None]
    arr = np.clip(tex + rng.normal(0.0, 3.2, size=(ch, cw, 3)).astype(np.float32), 0, 255).astype(np.uint8)
    return Image.fromarray(arr, mode="RGB")


def apply_s3(img: Image.Image, deg: dict):
    cw, ch = 1560, 2100
    scale = 0.77
    pw, ph = PAGE_W * scale, PAGE_H * scale
    ks = float(deg["keystoneRatio"])
    local_pts = np.array([
        [-pw / 2 * (1.0 - ks), -ph / 2],
        [+pw / 2 * (1.0 - ks), -ph / 2 * 0.985],
        [+pw / 2 * (1.0 + ks * 0.35), +ph / 2],
        [-pw / 2 * (1.0 + ks * 0.35), +ph / 2 * 0.99],
    ], dtype=np.float64)
    rad = math.radians(float(deg["rotationDeg"]))
    rot = np.array([[math.cos(rad), -math.sin(rad)], [math.sin(rad), math.cos(rad)]], dtype=np.float64)
    dst_pts = local_pts @ rot.T + np.array([cw * 0.5, ch * 0.5])
    dst_list = [(float(p[0]), float(p[1])) for p in dst_pts]
    src_list = [(0.0, 0.0), (float(PAGE_W), 0.0), (float(PAGE_W), float(PAGE_H)), (0.0, float(PAGE_H))]
    coeffs = find_perspective_coeffs(dst_list, src_list)
    H = compute_homography(src_list, dst_list)

    desk = generate_desk(cw, ch, deg["deskStyle"], int(deg["deskSeed"]))
    warped_doc = img.transform((cw, ch), Image.Transform.PERSPECTIVE, coeffs, resample=Image.Resampling.BICUBIC)
    mask_src = Image.new("L", (PAGE_W, PAGE_H), 255)
    warped_mask = mask_src.transform((cw, ch), Image.Transform.PERSPECTIVE, coeffs, resample=Image.Resampling.BILINEAR)

    shadow = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([(x + 12, y + 16) for x, y in dst_list], fill=(0, 0, 0, 95))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=18))
    comp = Image.alpha_composite(desk.convert("RGBA"), shadow).convert("RGB")
    comp.paste(warped_doc, (0, 0), warped_mask)

    gt_corners = [{"x": round(p[0], 2), "y": round(p[1], 2)} for p in dst_list]
    return comp, gt_corners, H


def apply_s4(img: Image.Image, deg: dict) -> bytes:
    rng = np.random.default_rng(int(deg["noiseSeed"]))
    rot = img.rotate(float(deg["microRotationDeg"]), resample=Image.Resampling.BICUBIC, expand=False, fillcolor=(238, 234, 224))
    blurred = rot.filter(ImageFilter.GaussianBlur(radius=float(deg["blurRadius"])))
    arr = np.asarray(blurred, dtype=np.float32)
    h, w, _ = arr.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.sqrt(((xx - w * 0.5) / w) ** 2 + ((yy - h * 0.5) / h) ** 2)
    gains = np.array([float(deg["warmR"]), float(deg["warmG"]), float(deg["warmB"])], dtype=np.float32)
    arr = arr * (1.02 - 0.16 * dist)[:, :, None] * gains[None, None, :]
    arr = np.clip(arr + rng.normal(0.0, float(deg["noiseSigma"]), size=arr.shape).astype(np.float32), 0, 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGB").save(buf, format="JPEG", quality=int(deg["jpegQuality"]), subsampling=2, optimize=True)
    return buf.getvalue()


def main():
    corpus_path = Path(sys.argv[1])
    out_dir = Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    corpus = json.loads(corpus_path.read_text(encoding="utf-8"))

    results = []
    boxes_manifest = {
        "seed": corpus.get("seed"),
        "totalDocuments": len(corpus["documents"]),
        "documents": [],
    }

    for doc in corpus["documents"]:
        stratum = doc["stratum"]
        deg = doc["degradation"]
        clean_img, draw, drawn_lines = render_clean_holdout_document(doc)
        out_path = out_dir / doc["imageFile"]

        gt_corners = None
        H = None
        if stratum == "S1":
            clean_img.save(out_path, format="PNG", compress_level=6)
            w, h = clean_img.size
        elif stratum == "S2":
            im2 = apply_s2(clean_img, deg)
            im2.save(out_path, format="PNG", compress_level=6)
            w, h = im2.size
        elif stratum == "S3":
            im3, gt_corners, H = apply_s3(clean_img, deg)
            im3.save(out_path, format="PNG", compress_level=6)
            w, h = im3.size
        else:
            out_path.write_bytes(apply_s4(clean_img, deg))
            w, h = clean_img.size

        raw = out_path.read_bytes()
        sha = hashlib.sha256(raw).hexdigest()[:16]

        projected = []
        for idx, ent in enumerate(doc.get("pii", [])):
            clean_boxes = find_boxes_for_subtext(draw, drawn_lines, ent["value"])
            image_polys, image_boxes = [], []
            for b in clean_boxes:
                p0 = box_to_poly(b)
                if stratum in ("S1", "S2"):
                    p1 = p0
                elif stratum == "S4":
                    p1 = transform_poly_s4(p0, float(deg["microRotationDeg"]), PAGE_W, PAGE_H)
                else:
                    p1 = transform_poly_homography(p0, H)
                image_polys.append(p1)
                image_boxes.append(poly_to_bbox(p1))
            projected.append({
                "entityIndex": idx,
                "category": ent["category"],
                "value": ent["value"],
                "page": 1,
                "cleanBoxes": clean_boxes,
                "boxes": image_boxes,
                "polys": image_polys,
            })

        item = {"id": doc["id"], "width": w, "height": h, "fileSizeBytes": len(raw), "sha256": sha}
        if gt_corners is not None:
            item["gtCorners"] = gt_corners
        results.append(item)

        doc_box_entry = {
            "id": doc["id"],
            "docType": doc["docType"],
            "stratum": stratum,
            "imageFile": doc["imageFile"],
            "cleanWidth": PAGE_W,
            "cleanHeight": PAGE_H,
            "imageWidth": w,
            "imageHeight": h,
            "piiEntities": projected,
        }
        if gt_corners is not None:
            doc_box_entry["gtCorners"] = gt_corners
        if H is not None:
            doc_box_entry["cleanToDeskHomography"] = H
        boxes_manifest["documents"].append(doc_box_entry)

    boxes_path = out_dir / "gt_pii_boxes.json"
    boxes_path.write_text(json.dumps(boxes_manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"rendered": len(results), "boxesPath": str(boxes_path), "images": results}))


if __name__ == "__main__":
    main()
