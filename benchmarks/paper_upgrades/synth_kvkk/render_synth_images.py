#!/usr/bin/env python3
"""
Deterministic PIL + NumPy document renderer and stratified degradation engine
for WasmDoc-Synth-KVKK-160 (S1, S2, S3, S4).
"""

import hashlib
import io
import json
import math
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

PAGE_W = 1240
PAGE_H = 1754
MARGIN_X = 92

FONT_PATHS = {
    "sans_regular": "/System/Library/Fonts/Supplemental/Arial.ttf",
    "sans_bold": "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "serif_regular": "/System/Library/Fonts/Supplemental/Times New Roman.ttf",
    "serif_bold": "/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf",
}

ACCENT_PALETTES = [
    ((22, 52, 92), (235, 242, 250)),     # Lacivert
    ((24, 78, 74), (234, 246, 244)),     # Petrol yesili
    ((52, 58, 72), (240, 242, 246)),     # Kurumsal antrasit
    ((96, 38, 46), (249, 239, 241)),     # Bordo
]


def load_fonts(font_style: str):
    key = "serif" if font_style == "serif" else "sans"
    reg_path = FONT_PATHS[f"{key}_regular"]
    bold_path = FONT_PATHS[f"{key}_bold"]
    return {
        "banner_title": ImageFont.truetype(bold_path, 34),
        "banner_sub": ImageFont.truetype(reg_path, 22),
        "section": ImageFont.truetype(bold_path, 24),
        "body": ImageFont.truetype(reg_path, 23),
        "body_bold": ImageFont.truetype(bold_path, 23),
        "meta": ImageFont.truetype(reg_path, 20),
        "table_head": ImageFont.truetype(bold_path, 21),
        "table_cell": ImageFont.truetype(reg_path, 20),
        "muted": ImageFont.truetype(reg_path, 19),
        "petition_head": ImageFont.truetype(bold_path, 25),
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


def render_clean_document(doc: dict) -> Image.Image:
    font_style = doc.get("degradation", {}).get("fontStyle", "sans")
    fonts = load_fonts(font_style)

    # Hafif kagit tonu (gercekci tarama)
    img = Image.new("RGB", (PAGE_W, PAGE_H), (252, 252, 250))
    draw = ImageDraw.Draw(img)

    # Ince sayfa cercevesi
    draw.rectangle([42, 42, PAGE_W - 42, PAGE_H - 42], outline=(215, 218, 224), width=2)

    y = 74
    content_w = PAGE_W - 2 * MARGIN_X

    for blk in doc["blocks"]:
        kind = blk["kind"]

        if kind == "banner":
            accent_fg, accent_bg = ACCENT_PALETTES[blk.get("accent", 0) % len(ACCENT_PALETTES)]
            box_h = 116
            draw.rounded_rectangle(
                [MARGIN_X - 14, y, PAGE_W - MARGIN_X + 14, y + box_h],
                radius=8,
                fill=accent_bg,
                outline=accent_fg,
                width=2,
            )
            draw.rectangle([MARGIN_X - 14, y, MARGIN_X - 4, y + box_h], fill=accent_fg)
            draw.text((MARGIN_X + 14, y + 18), blk["title"], fill=accent_fg, font=fonts["banner_title"])
            draw.text((MARGIN_X + 14, y + 66), blk["subtitle"], fill=(45, 50, 58), font=fonts["banner_sub"])
            y += box_h + 26

        elif kind == "petition_header":
            inst_lines = wrap_text(draw, blk["institution"], fonts["petition_head"], content_w - 40)
            for line in inst_lines:
                bbox = draw.textbbox((0, 0), line, font=fonts["petition_head"])
                lw = bbox[2] - bbox[0]
                draw.text(((PAGE_W - lw) // 2, y), line, fill=(20, 22, 28), font=fonts["petition_head"])
                y += 38
            date_str = f"Tarih: {blk['date']}"
            db = draw.textbbox((0, 0), date_str, font=fonts["body"])
            draw.text((PAGE_W - MARGIN_X - (db[2] - db[0]), y + 8), date_str, fill=(35, 38, 44), font=fonts["body"])
            y += 50

        elif kind == "divider":
            y += 8
            draw.line([(MARGIN_X, y), (PAGE_W - MARGIN_X, y)], fill=(190, 196, 205), width=2)
            y += 18

        elif kind == "spacer":
            y += int(blk.get("h", 14))

        elif kind == "table":
            rows = blk["rows"]
            n_cols = len(rows[0])
            if n_cols == 4:
                col_ws = [120, 580, 110, content_w - 810]
            else:
                col_ws = [480, 240, content_w - 720]
            row_h = 42
            for r_idx, row in enumerate(rows):
                x = MARGIN_X
                is_head = r_idx == 0
                is_total = r_idx == len(rows) - 1 and row[0] == "TOPLAM"
                bg = (232, 237, 244) if is_head else ((245, 247, 250) if is_total else (255, 255, 255))
                draw.rectangle([MARGIN_X, y, MARGIN_X + content_w, y + row_h], fill=bg, outline=(180, 186, 195), width=1)
                for c_idx, cell in enumerate(row):
                    cw = col_ws[c_idx]
                    if c_idx > 0:
                        draw.line([(x, y), (x, y + row_h)], fill=(195, 200, 208), width=1)
                    fnt = fonts["table_head"] if (is_head or is_total) else fonts["table_cell"]
                    draw.text((x + 12, y + 10), str(cell), fill=(22, 26, 32), font=fnt)
                    x += cw
                y += row_h
            y += 16

        elif kind == "line":
            style = blk.get("style", "body")
            text = blk["text"]
            if style == "section":
                draw.text((MARGIN_X, y), text, fill=(24, 48, 82), font=fonts["section"])
                y += 38
            elif style == "meta":
                lines = wrap_text(draw, text, fonts["meta"], content_w)
                for line in lines:
                    draw.text((MARGIN_X, y), line, fill=(50, 56, 66), font=fonts["meta"])
                    y += 31
            elif style == "muted":
                lines = wrap_text(draw, text, fonts["muted"], content_w)
                for line in lines:
                    draw.text((MARGIN_X, y), line, fill=(80, 86, 96), font=fonts["muted"])
                    y += 30
            elif style == "paragraph":
                lines = wrap_text(draw, text, fonts["body"], content_w)
                for line in lines:
                    draw.text((MARGIN_X, y), line, fill=(22, 24, 28), font=fonts["body"])
                    y += 36
                y += 6
            else:
                lines = wrap_text(draw, text, fonts["body"], content_w)
                for line in lines:
                    draw.text((MARGIN_X, y), line, fill=(20, 22, 26), font=fonts["body"])
                    y += 35

    # Alt bilgi satiri (sentetik dogrulama damgasi degil, sayfa no)
    footer_txt = f"Sayfa 1 / 1   -   Ref: {doc['id']}"
    fb = draw.textbbox((0, 0), footer_txt, font=fonts["muted"])
    draw.text(((PAGE_W - (fb[2] - fb[0])) // 2, PAGE_H - 82), footer_txt, fill=(115, 120, 130), font=fonts["muted"])

    return img


def apply_s2_lighting_shadow(img: Image.Image, deg: dict) -> Image.Image:
    arr = np.asarray(img, dtype=np.float32)
    h, w, _ = arr.shape
    rng = np.random.default_rng(int(deg["shadowSeed"]))

    # 1. Yonlu aydinlatma gradyani
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx / max(1, w - 1)) - 0.5
    ny = (yy / max(1, h - 1)) - 0.5
    theta = math.radians(float(deg["gradAngleDeg"]))
    proj = nx * math.cos(theta) + ny * math.sin(theta)  # [-0.71, 0.71]
    proj_01 = np.clip((proj + 0.71) / 1.42, 0.0, 1.0)
    min_f = float(deg["gradMinFactor"])
    illum = min_f + (1.03 - min_f) * proj_01

    # 2. Yumusak dusen golge poligonu (telefon/el golgesi benzetimi)
    mask_im = Image.new("L", (w, h), 0)
    mdraw = ImageDraw.Draw(mask_im)
    corner_choice = int(rng.integers(0, 4))
    if corner_choice == 0:
        poly = [(0, 0), (int(w * rng.uniform(0.45, 0.75)), 0), (int(w * rng.uniform(0.20, 0.45)), int(h * rng.uniform(0.45, 0.75))), (0, int(h * rng.uniform(0.55, 0.85)))]
    elif corner_choice == 1:
        poly = [(w, 0), (int(w * rng.uniform(0.30, 0.55)), 0), (int(w * rng.uniform(0.55, 0.80)), int(h * rng.uniform(0.45, 0.78))), (w, int(h * rng.uniform(0.55, 0.88)))]
    elif corner_choice == 2:
        poly = [(0, h), (0, int(h * rng.uniform(0.25, 0.52))), (int(w * rng.uniform(0.42, 0.72)), int(h * rng.uniform(0.50, 0.76))), (int(w * rng.uniform(0.55, 0.82)), h)]
    else:
        poly = [(w, h), (w, int(h * rng.uniform(0.28, 0.54))), (int(w * rng.uniform(0.30, 0.58)), int(h * rng.uniform(0.52, 0.78))), (int(w * rng.uniform(0.22, 0.48)), h)]
    mdraw.polygon(poly, fill=255)
    mask_im = mask_im.filter(ImageFilter.GaussianBlur(radius=int(deg["shadowBlurPx"])))
    shadow_mask = np.asarray(mask_im, dtype=np.float32) / 255.0

    alpha = float(deg["shadowAlpha"])
    factor = illum * (1.0 - alpha * shadow_mask)
    out = arr * factor[:, :, None]

    # Hafif dogal doku gurultusu
    noise = rng.normal(0.0, 1.8, size=arr.shape).astype(np.float32)
    out = np.clip(out + noise, 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGB")


def generate_desk_background(cw: int, ch: int, style: str, seed: int) -> Image.Image:
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:ch, 0:cw].astype(np.float32)

    if style == "walnut":
        base = np.array([92.0, 62.0, 42.0], dtype=np.float32)
        grain = np.sin(xx * 0.045 + np.sin(yy * 0.008) * 3.5) * 9.0 + np.sin(xx * 0.14) * 4.0
    elif style == "oak":
        base = np.array([154.0, 118.0, 78.0], dtype=np.float32)
        grain = np.sin(yy * 0.038 + np.sin(xx * 0.009) * 3.0) * 8.0 + np.sin(yy * 0.11) * 3.5
    elif style == "slate":
        base = np.array([56.0, 68.0, 82.0], dtype=np.float32)
        grain = np.sin(xx * 0.02 + yy * 0.02) * 3.0
    else:  # charcoal
        base = np.array([44.0, 46.0, 50.0], dtype=np.float32)
        grain = np.sin(xx * 0.015 - yy * 0.015) * 3.0

    # Yumusak masa vinyeti
    cx, cy = cw * 0.5, ch * 0.5
    dist = np.sqrt(((xx - cx) / cw) ** 2 + ((yy - cy) / ch) ** 2)
    vignette = 1.06 - 0.28 * dist

    tex = base[None, None, :] + grain[:, :, None]
    tex = tex * vignette[:, :, None]
    noise = rng.normal(0.0, 3.2, size=(ch, cw, 3)).astype(np.float32)
    arr = np.clip(tex + noise, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, mode="RGB")


def find_perspective_coeffs(dst_pts, src_pts):
    """
    PIL Image.transform(PERSPECTIVE) output->input (dst -> src) 8 katsayisini cozer.
    """
    matrix = []
    rhs = []
    for (x, y), (u, v) in zip(dst_pts, src_pts):
        matrix.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        rhs.append(u)
        matrix.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        rhs.append(v)
    A = np.asarray(matrix, dtype=np.float64)
    b = np.asarray(rhs, dtype=np.float64)
    coeffs = np.linalg.solve(A, b)
    return coeffs.tolist()


def apply_s3_perspective_desk(img: Image.Image, deg: dict):
    cw, ch = 1560, 2100
    desk = generate_desk_background(cw, ch, deg["deskStyle"], int(deg["deskSeed"]))

    # Belgeyi masa ortasina ~0.78 olcekle yerlestir, 4-11 derece dondur ve perspektif yamult
    scale = 0.77
    pw = PAGE_W * scale
    ph = PAGE_H * scale
    ks = float(deg["keystoneRatio"])

    # Temel dikdortgen merkezde (0,0) etrafinda + perspektif daralma (ust kenar hafif dar)
    local_pts = np.array([
        [-pw / 2 * (1.0 - ks), -ph / 2],          # TL
        [+pw / 2 * (1.0 - ks), -ph / 2 * 0.985],  # TR
        [+pw / 2 * (1.0 + ks * 0.35), +ph / 2],   # BR
        [-pw / 2 * (1.0 + ks * 0.35), +ph / 2 * 0.99],  # BL
    ], dtype=np.float64)

    rad = math.radians(float(deg["rotationDeg"]))
    rot = np.array([
        [math.cos(rad), -math.sin(rad)],
        [math.sin(rad), math.cos(rad)],
    ], dtype=np.float64)

    rotated = local_pts @ rot.T
    dst_pts = rotated + np.array([cw * 0.5, ch * 0.5])

    # Tum koselerin guvenli sekilde cerceve icinde kalmasini garanti et
    margin_min = 60.0
    xs = dst_pts[:, 0]
    ys = dst_pts[:, 1]
    if xs.min() < margin_min or xs.max() > cw - margin_min or ys.min() < margin_min or ys.max() > ch - margin_min:
        sx = (cw * 0.5 - margin_min) / max(abs(xs - cw * 0.5).max(), 1.0)
        sy = (ch * 0.5 - margin_min) / max(abs(ys - ch * 0.5).max(), 1.0)
        shrink = min(sx, sy, 1.0)
        dst_pts = (dst_pts - np.array([cw * 0.5, ch * 0.5])) * shrink + np.array([cw * 0.5, ch * 0.5])

    dst_list = [(float(p[0]), float(p[1])) for p in dst_pts]
    src_list = [(0.0, 0.0), (float(PAGE_W), 0.0), (float(PAGE_W), float(PAGE_H)), (0.0, float(PAGE_H))]
    coeffs = find_perspective_coeffs(dst_list, src_list)

    # Belge + alfa maskesini ayni perspektifle donustur
    warped_doc = img.transform((cw, ch), Image.Transform.PERSPECTIVE, coeffs, resample=Image.Resampling.BICUBIC)
    mask_src = Image.new("L", (PAGE_W, PAGE_H), 255)
    warped_mask = mask_src.transform((cw, ch), Image.Transform.PERSPECTIVE, coeffs, resample=Image.Resampling.BILINEAR)

    # Masa ustunde yumusak kagit alt golgesi
    shadow_layer = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow_layer)
    shifted_poly = [(x + 12, y + 16) for (x, y) in dst_list]
    sdraw.polygon(shifted_poly, fill=(0, 0, 0, 95))
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=18))

    comp = Image.alpha_composite(desk.convert("RGBA"), shadow_layer).convert("RGB")
    comp.paste(warped_doc, (0, 0), warped_mask)

    gt_corners = [{"x": round(p[0], 2), "y": round(p[1], 2)} for p in dst_list]
    return comp, gt_corners


def apply_s4_mobile_combined(img: Image.Image, deg: dict) -> bytes:
    rng = np.random.default_rng(int(deg["noiseSeed"]))

    # 1. Hafif elde cekim acisi (1.2-3.0 derece)
    rot_deg = float(deg["microRotationDeg"])
    rotated = img.rotate(
        rot_deg,
        resample=Image.Resampling.BICUBIC,
        expand=False,
        fillcolor=(238, 234, 224),
    )

    # 2. Hafif odak bulanikligi (defocus blur)
    blurred = rotated.filter(ImageFilter.GaussianBlur(radius=float(deg["blurRadius"])))

    # 3. Sicak ic mekan renk kaymasi + hafif vinyet + sensor gurultusu
    arr = np.asarray(blurred, dtype=np.float32)
    h, w, _ = arr.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.sqrt(((xx - w * 0.5) / w) ** 2 + ((yy - h * 0.5) / h) ** 2)
    vignette = 1.02 - 0.16 * dist

    color_gains = np.array([float(deg["warmR"]), float(deg["warmG"]), float(deg["warmB"])], dtype=np.float32)
    arr = arr * vignette[:, :, None] * color_gains[None, None, :]

    noise = rng.normal(0.0, float(deg["noiseSigma"]), size=arr.shape).astype(np.float32)
    arr = np.clip(arr + noise, 0, 255).astype(np.uint8)

    # 4. JPEG sikistirma (q=65-75)
    out_img = Image.fromarray(arr, mode="RGB")
    buf = io.BytesIO()
    out_img.save(buf, format="JPEG", quality=int(deg["jpegQuality"]), subsampling=2, optimize=True)
    return buf.getvalue()


def main():
    if len(sys.argv) < 3:
        print("Usage: render_synth_images.py <corpus_json> <out_dir>", file=sys.stderr)
        sys.exit(1)

    corpus_path = Path(sys.argv[1])
    out_dir = Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)

    corpus = json.loads(corpus_path.read_text(encoding="utf-8"))
    results = []

    for doc in corpus["documents"]:
        stratum = doc["stratum"]
        deg = doc["degradation"]
        clean_img = render_clean_document(doc)
        out_path = out_dir / doc["imageFile"]

        gt_corners = None
        if stratum == "S1":
            clean_img.save(out_path, format="PNG", compress_level=6)
            w, h = clean_img.size
        elif stratum == "S2":
            im2 = apply_s2_lighting_shadow(clean_img, deg)
            im2.save(out_path, format="PNG", compress_level=6)
            w, h = im2.size
        elif stratum == "S3":
            im3, gt_corners = apply_s3_perspective_desk(clean_img, deg)
            im3.save(out_path, format="PNG", compress_level=6)
            w, h = im3.size
        elif stratum == "S4":
            jpg_bytes = apply_s4_mobile_combined(clean_img, deg)
            out_path.write_bytes(jpg_bytes)
            w, h = clean_img.size
        else:
            raise ValueError(f"Unknown stratum: {stratum}")

        raw = out_path.read_bytes()
        sha = hashlib.sha256(raw).hexdigest()[:16]
        item = {
            "id": doc["id"],
            "width": w,
            "height": h,
            "fileSizeBytes": len(raw),
            "sha256": sha,
        }
        if gt_corners is not None:
            item["gtCorners"] = gt_corners
        results.append(item)

    print(json.dumps({"rendered": len(results), "images": results}))


if __name__ == "__main__":
    main()
