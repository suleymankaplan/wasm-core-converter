#!/usr/bin/env python3
"""
Deterministik sentetik KVKK belge görüntüleri ve ikili EXIF+GPS üst veri blokları üretir.
Gerçek kişisel veri içermez; tüm kimlik/IBAN/kart/VKN değerleri JS tarafından algoritmik üretilir.
"""
import json
import math
import os
import struct
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/System/Library/Fonts/Supplemental/Verdana.ttf",
    "/Library/Fonts/Arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
BOLD_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Verdana Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]

FONT_PATH = next((p for p in FONT_CANDIDATES if os.path.exists(p)), None)
BOLD_PATH = next((p for p in BOLD_CANDIDATES if os.path.exists(p)), FONT_PATH)


def get_font(size, bold=False):
    path = BOLD_PATH if bold else FONT_PATH
    if path:
        return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def build_exif_with_gps(make, model, software, dt, lat_deg, lon_deg):
    """Saf Python ile standart uyumlu APP1 Exif + GPS IFD (little-endian TIFF) üretir."""
    def deg_to_dms(deg):
        d = int(abs(deg))
        m_f = (abs(deg) - d) * 60.0
        m = int(m_f)
        s = int(round((m_f - m) * 60.0 * 100))
        return [(d, 1), (m, 1), (s, 100)]

    lat_ref = b"N\x00" if lat_deg >= 0 else b"S\x00"
    lon_ref = b"E\x00" if lon_deg >= 0 else b"W\x00"
    lat_dms = deg_to_dms(lat_deg)
    lon_dms = deg_to_dms(lon_deg)

    make_b = make.encode("ascii", "ignore") + b"\x00"
    model_b = model.encode("ascii", "ignore") + b"\x00"
    sw_b = software.encode("ascii", "ignore") + b"\x00"
    dt_b = dt.encode("ascii", "ignore") + b"\x00"

    # TIFF layout:
    # 0..8: Header (II, 42, ifd0_offset=8)
    # 8..: IFD0 (5 entries: 2 + 5*12 + 4 = 66 bytes -> ends at 74)
    # 74..: IFD0 string values
    # Next: GPS IFD (4 entries: 2 + 4*12 + 4 = 54 bytes) + rational values (48 bytes)
    ifd0_count = 5
    data_start = 8 + 2 + ifd0_count * 12 + 4

    val_chunks = []
    offsets = {}
    cursor = data_start
    for key, raw in [("make", make_b), ("model", model_b), ("sw", sw_b), ("dt", dt_b)]:
        offsets[key] = cursor
        val_chunks.append(raw)
        cursor += len(raw)

    # Align cursor to 2 bytes
    if cursor % 2 == 1:
        val_chunks.append(b"\x00")
        cursor += 1

    gps_ifd_offset = cursor
    gps_count = 4
    gps_data_start = gps_ifd_offset + 2 + gps_count * 12 + 4
    lat_offset = gps_data_start
    lon_offset = gps_data_start + 24

    ifd0_entries = [
        (0x010F, 2, len(make_b), offsets["make"]),     # Make
        (0x0110, 2, len(model_b), offsets["model"]),   # Model
        (0x0131, 2, len(sw_b), offsets["sw"]),         # Software
        (0x0132, 2, len(dt_b), offsets["dt"]),         # DateTime
        (0x8825, 4, 1, gps_ifd_offset),                # GPSInfoIFDPointer
    ]
    ifd0_entries.sort(key=lambda e: e[0])

    tiff = bytearray(b"II" + struct.pack("<HI", 42, 8))
    tiff += struct.pack("<H", len(ifd0_entries))
    for tag, typ, cnt, val in ifd0_entries:
        tiff += struct.pack("<HHII", tag, typ, cnt, val)
    tiff += struct.pack("<I", 0)  # next IFD offset = 0
    for chunk in val_chunks:
        tiff += chunk

    # GPS IFD: LatRef (1), Lat (2), LonRef (3), Lon (4)
    tiff += struct.pack("<H", gps_count)
    # Inline 2-byte ASCII values padded to 4 bytes
    tiff += struct.pack("<HHI", 0x0001, 2, 2) + lat_ref.ljust(4, b"\x00")
    tiff += struct.pack("<HHII", 0x0002, 5, 3, lat_offset)
    tiff += struct.pack("<HHI", 0x0003, 2, 2) + lon_ref.ljust(4, b"\x00")
    tiff += struct.pack("<HHII", 0x0004, 5, 3, lon_offset)
    tiff += struct.pack("<I", 0)

    for num, den in lat_dms:
        tiff += struct.pack("<II", num, den)
    for num, den in lon_dms:
        tiff += struct.pack("<II", num, den)

    return b"Exif\x00\x00" + bytes(tiff)


def find_perspective_coeffs(src_pts, dst_pts):
    matrix = []
    for (x, y), (u, v) in zip(dst_pts, src_pts):
        matrix.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        matrix.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    rhs = []
    for (u, v) in src_pts:
        rhs.extend([u, v])
    n = 8
    A = [row[:] + [rhs[i]] for i, row in enumerate(matrix)]
    for i in range(n):
        piv = max(range(i, n), key=lambda r: abs(A[r][i]))
        A[i], A[piv] = A[piv], A[i]
        div = A[i][i]
        for j in range(i, n + 1):
            A[i][j] /= div
        for r in range(n):
            if r != i:
                f = A[r][i]
                for j in range(i, n + 1):
                    A[r][j] -= f * A[i][j]
    return tuple(A[i][n] for i in range(n))


def render_page_image(spec):
    w = spec.get("pageWidth", 1240)
    h = spec.get("pageHeight", 1754)
    paper_rgb = tuple(spec.get("paperRgb", [250, 250, 247]))
    header_rgb = tuple(spec.get("headerRgb", [235, 242, 252]))
    header_text_rgb = tuple(spec.get("headerTextRgb", [15, 23, 42]))

    img = Image.new("RGB", (w, h), paper_rgb)
    d = ImageDraw.Draw(img)
    d.rectangle([38, 38, w - 38, h - 38], outline=(182, 188, 198), width=3)
    d.rectangle([58, 58, w - 58, 168], fill=header_rgb)
    d.text((88, 92), spec["title"], fill=header_text_rgb, font=get_font(30, True))

    y = 216
    for line in spec["lines"]:
        text = line.get("text", "")
        bold = bool(line.get("bold", False))
        size = line.get("size", 31 if bold else 29)
        if text:
            d.text((88, y), text, fill=(17, 24, 39), font=get_font(size, bold))
        y += 64 if bold else 56
    return img


def apply_desk_and_shadow(page_img, spec):
    cw = spec["canvasWidth"]
    ch = spec["canvasHeight"]
    desk_rgb = tuple(spec.get("deskRgb", [44, 34, 27]))
    desk = Image.new("RGB", (cw, ch), desk_rgb)
    dd = ImageDraw.Draw(desk)
    # Subtle grain texture
    for y in range(0, ch, 16):
        delta = int(5 * math.sin(y * 0.025))
        col = tuple(max(8, min(245, c + delta)) for c in desk_rgb)
        dd.line([(0, y), (cw, y)], fill=col, width=4)

    dst_quad = [tuple(pt) for pt in spec["dstQuad"]]
    src_quad = [(0, 0), (page_img.width, 0), (page_img.width, page_img.height), (0, page_img.height)]
    coeffs = find_perspective_coeffs(src_quad, dst_quad)

    warped = page_img.transform((cw, ch), Image.Transform.PERSPECTIVE, coeffs, Image.Resampling.BICUBIC)
    mask = Image.new("L", (cw, ch), 0)
    ImageDraw.Draw(mask).polygon(dst_quad, fill=255)
    desk.paste(warped, (0, 0), mask)

    shadow_mode = spec.get("shadowMode", "none")
    if shadow_mode != "none":
        shadow = Image.new("L", (cw, ch), 255)
        s_px = shadow.load()
        strength = float(spec.get("shadowStrength", 0.32))
        for y in range(0, ch, 4):
            ny = y / ch
            for x in range(0, cw, 4):
                nx = x / cw
                if shadow_mode == "diagonal":
                    v = nx * 0.65 + ny * 0.55
                    factor = max(1.0 - strength, 1.0 - max(0.0, v - 0.68) * 0.95)
                elif shadow_mode == "corner":
                    dist = math.hypot(nx - 0.88, ny - 0.88)
                    factor = min(1.0, (1.0 - strength) + dist * 0.55)
                elif shadow_mode == "side":
                    factor = max(1.0 - strength, 1.0 - max(0.0, nx - 0.45) * 0.72)
                else:
                    factor = 1.0
                g = int(255 * factor)
                for dy in range(4):
                    for dx in range(4):
                        if x + dx < cw and y + dy < ch:
                            s_px[x + dx, y + dy] = g
        shadow = shadow.filter(ImageFilter.GaussianBlur(radius=16))
        d_px = desk.load()
        sh_px = shadow.load()
        for y in range(ch):
            for x in range(cw):
                f = sh_px[x, y] / 255.0
                if f < 0.998:
                    r, g, b = d_px[x, y]
                    d_px[x, y] = (int(r * f), int(g * f), int(b * f))
    return desk


def render_id_card(spec):
    cw, ch = 1040, 656  # ~1.585:1 ISO ID-1
    card = Image.new("RGB", (cw, ch), (238, 245, 253))
    cd = ImageDraw.Draw(card)
    banner_rgb = tuple(spec.get("bannerRgb", [30, 58, 138]))
    cd.rectangle([12, 12, cw - 12, ch - 12], outline=banner_rgb, width=6)
    cd.rectangle([16, 16, cw - 16, 122], fill=banner_rgb)
    cd.text((38, 46), spec["title"], fill=(255, 255, 255), font=get_font(27, True))
    cd.rectangle([42, 158, 258, 434], fill=(203, 213, 225), outline=(100, 116, 139), width=3)
    cd.text((90, 276), "FOTO", fill=(71, 85, 105), font=get_font(34, True))

    cy = 166
    for line in spec["lines"]:
        cd.text((292, cy), line["text"], fill=(15, 23, 42), font=get_font(29, False))
        cy += 76

    return apply_desk_and_shadow(card, spec)


def main():
    payload = json.load(sys.stdin)
    out_dir = payload["outDir"]
    os.makedirs(out_dir, exist_ok=True)

    for job in payload["jobs"]:
        kind = job["kind"]
        out_path = os.path.join(out_dir, job["fileName"])
        if kind == "skewed_page":
            page = render_page_image(job)
            img = apply_desk_and_shadow(page, job)
            fmt = job.get("format", "JPEG")
            if fmt == "JPEG" and job.get("exif"):
                ex = job["exif"]
                exif_bytes = build_exif_with_gps(
                    ex["make"], ex["model"], ex["software"], ex["dateTime"], ex["lat"], ex["lon"]
                )
                img.save(out_path, "JPEG", quality=job.get("quality", 92), exif=exif_bytes)
            elif fmt == "WEBP":
                img.save(out_path, "WEBP", quality=job.get("quality", 90))
            else:
                img.save(out_path, fmt)
        elif kind == "id_card":
            img = render_id_card(job)
            img.save(out_path, "PNG")
        elif kind == "flat_page":
            page = render_page_image(job)
            page.save(out_path, "JPEG", quality=92)
        else:
            raise ValueError(f"Unknown kind: {kind}")

    print(json.dumps({"ok": True, "count": len(payload["jobs"]), "font": FONT_PATH}))


if __name__ == "__main__":
    main()
