#!/usr/bin/env python3
"""
Apples-to-apples Native C++ Full-Pipeline Baseline (Step 4):
Aynı donanımda (Apple M2) OpenCV (C++ cv2) + Native Tesseract 5.5.5 CLI (-l tur) +
PII tespiti + kalıcı piksel redaksiyonu + temiz PNG/PDF kodlaması.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import cv2
import numpy as np
from PIL import Image, ImageOps


def order_quad(pts):
    pts = np.array(pts, dtype=np.float32)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).reshape(-1)
    return np.array([
        pts[np.argmin(s)],
        pts[np.argmin(d)],
        pts[np.argmax(s)],
        pts[np.argmax(d)],
    ], dtype=np.float32)


def detect_and_warp_native(img_bgr, max_edge=2048):
    h, w = img_bgr.shape[:2]
    if max(h, w) > max_edge:
        scale = max_edge / max(h, w)
        img_bgr = cv2.resize(img_bgr, (int(round(w * scale)), int(round(h * scale))), interpolation=cv2.INTER_AREA)
        h, w = img_bgr.shape[:2]

    t0 = time.perf_counter()
    det_edge = 720
    det_scale = min(1.0, det_edge / max(h, w))
    det = cv2.resize(img_bgr, (int(round(w * det_scale)), int(round(h * det_scale))), interpolation=cv2.INTER_AREA)
    dh, dw = det.shape[:2]

    gray = cv2.cvtColor(det, cv2.COLOR_BGR2GRAY)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    morph = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, kernel)
    smooth = cv2.medianBlur(morph, 5)
    edges = cv2.Canny(smooth, 35, 110)
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)))
    cnts, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    quad = None
    best_area = 0.0
    for c in sorted(cnts, key=cv2.contourArea, reverse=True)[:10]:
        area = cv2.contourArea(c)
        if area < dh * dw * 0.08:
            continue
        peri = cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, 0.02 * peri, True)
        if len(approx) == 4 and cv2.isContourConvex(approx) and area > best_area:
            best_area = area
            quad = approx.reshape(4, 2)
            break

    if quad is None:
        hsv = cv2.cvtColor(det, cv2.COLOR_BGR2HSV)
        mask = cv2.inRange(hsv, np.array([0, 0, 120]), np.array([180, 50, 255]))
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
        cnts2, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if cnts2:
            largest = max(cnts2, key=cv2.contourArea)
            if cv2.contourArea(largest) >= dh * dw * 0.08:
                rect = cv2.minAreaRect(largest)
                quad = cv2.boxPoints(rect)

    if quad is None:
        quad = np.array([[0, 0], [dw - 1, 0], [dw - 1, dh - 1], [0, dh - 1]], dtype=np.float32)

    quad = order_quad(quad) / det_scale
    detect_ms = (time.perf_counter() - t0) * 1000.0

    t1 = time.perf_counter()
    tl, tr, br, bl = quad
    dst_w = max(64, int(round(max(np.linalg.norm(tr - tl), np.linalg.norm(br - bl)))))
    dst_h = max(64, int(round(max(np.linalg.norm(bl - tl), np.linalg.norm(br - tr)))))
    if max(dst_w, dst_h) > max_edge:
        s = max_edge / max(dst_w, dst_h)
        dst_w, dst_h = int(round(dst_w * s)), int(round(dst_h * s))
    dst_pts = np.array([[0, 0], [dst_w - 1, 0], [dst_w - 1, dst_h - 1], [0, dst_h - 1]], dtype=np.float32)
    H = cv2.getPerspectiveTransform(quad, dst_pts)
    warped = cv2.warpPerspective(img_bgr, H, (dst_w, dst_h), flags=cv2.INTER_LANCZOS4)

    # Lab aydınlatma normalizasyonu + unsharp mask (WasmDoc scan_color eşdeğeri)
    lab = cv2.cvtColor(warped, cv2.COLOR_BGR2Lab)
    l_ch, a_ch, b_ch = cv2.split(lab)
    small_l = cv2.resize(l_ch, (max(32, dst_w // 4), max(32, dst_h // 4)), interpolation=cv2.INTER_AREA)
    bg_l = cv2.GaussianBlur(cv2.dilate(small_l, np.ones((7, 7), np.uint8)), (21, 21), 0)
    bg_full = cv2.resize(bg_l, (dst_w, dst_h), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    norm_l = np.clip((l_ch.astype(np.float32) / np.maximum(bg_full, 8.0)) * 242.0, 0, 255).astype(np.uint8)
    merged = cv2.cvtColor(cv2.merge([norm_l, a_ch, b_ch]), cv2.COLOR_Lab2BGR)
    blur = cv2.GaussianBlur(merged, (0, 0), 1.3)
    enhanced = cv2.addWeighted(merged, 1.45, blur, -0.45, 0)
    warp_ms = (time.perf_counter() - t1) * 1000.0

    return enhanced, detect_ms, warp_ms


PII_PATTERNS = [
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b")),
    ("IBAN", re.compile(r"\bTR(?:\s?-?\s?\d){24}\b", re.I)),
    ("TCKN", re.compile(r"(?<!\d)[1-9](?:[\s-]?\d){10}(?!\d)")),
    ("PHONE", re.compile(r"(?<!\d)(?:(?:\+|00)?90[\s.-]?)?0?[2-5]\d{2}[\s.-]\d{3}[\s.-]\d{2}[\s.-]\d{2}(?!\d)")),
    ("CARD", re.compile(r"(?<!\d)(?:\d[ -]?){16}(?!\d)")),
    ("DATE", re.compile(r"\b(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\d{2}\b")),
]


def parse_tsv_and_redact(img_bgr, tsv_text):
    t_pii0 = time.perf_counter()
    words = []
    for line in tsv_text.splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) < 12:
            continue
        txt = parts[11].strip()
        if not txt:
            continue
        words.append({
            "text": txt,
            "x0": int(parts[6]),
            "y0": int(parts[7]),
            "x1": int(parts[6]) + int(parts[8]),
            "y1": int(parts[7]) + int(parts[9]),
        })

    joined = " ".join(w["text"] for w in words)
    boxes = []
    cursor = 0
    spans = []
    for w in words:
        s = cursor
        e = s + len(w["text"])
        spans.append((s, e, w))
        cursor = e + 1

    match_count = 0
    for _, pat in PII_PATTERNS:
        for m in pat.finditer(joined):
            match_count += 1
            ms, me = m.start(), m.end()
            for ws, we, w in spans:
                if we > ms and ws < me:
                    boxes.append((w["x0"], w["y0"], w["x1"], w["y1"]))
    pii_ms = (time.perf_counter() - t_pii0) * 1000.0

    t_red0 = time.perf_counter()
    out = img_bgr.copy()
    for x0, y0, x1, y1 in boxes:
        cv2.rectangle(out, (max(0, x0 - 4), max(0, y0 - 3)), (x1 + 4, y1 + 3), (0, 0, 0), -1)
    ok, buf = cv2.imencode(".png", out)
    if not ok:
        raise RuntimeError("PNG encode failed")
    redact_ms = (time.perf_counter() - t_red0) * 1000.0
    return buf.tobytes(), match_count, len(boxes), pii_ms, redact_ms


def run_image_pipeline(in_path, out_path):
    t_total0 = time.perf_counter()
    pil_im = ImageOps.exif_transpose(Image.open(in_path)).convert("RGB")
    img_bgr = cv2.cvtColor(np.array(pil_im), cv2.COLOR_RGB2BGR)
    enhanced, detect_ms, warp_ms = detect_and_warp_native(img_bgr)

    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tmp_png = tf.name
    try:
        cv2.imwrite(tmp_png, enhanced)
        t_ocr0 = time.perf_counter()
        tsv = subprocess.check_output(
            ["tesseract", tmp_png, "stdout", "-l", "tur", "--psm", "3", "tsv"],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        ocr_ms = (time.perf_counter() - t_ocr0) * 1000.0
    finally:
        if os.path.exists(tmp_png):
            os.remove(tmp_png)

    out_bytes, match_count, box_count, pii_ms, redact_ms = parse_tsv_and_redact(enhanced, tsv)
    with open(out_path, "wb") as f:
        f.write(out_bytes)
    total_ms = (time.perf_counter() - t_total0) * 1000.0
    return {
        "kind": "image",
        "inputBytes": os.path.getsize(in_path),
        "outputBytes": len(out_bytes),
        "detectMs": round(detect_ms, 2),
        "warpMs": round(warp_ms, 2),
        "ocrMs": round(ocr_ms, 2),
        "piiMs": round(pii_ms, 2),
        "redactMs": round(redact_ms, 2),
        "totalMs": round(total_ms, 2),
        "matchCount": match_count,
        "boxCount": box_count,
    }


def run_pdf_pipeline(in_path, out_path):
    t_total0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as td:
        t_render0 = time.perf_counter()
        subprocess.check_call(
            ["pdftoppm", "-png", "-r", "144", in_path, os.path.join(td, "page")],
            stderr=subprocess.DEVNULL,
        )
        pngs = sorted(os.path.join(td, f) for f in os.listdir(td) if f.endswith(".png"))
        render_ms = (time.perf_counter() - t_render0) * 1000.0

        # Dijital metin var mı kontrol et
        txt = subprocess.check_output(["pdftotext", in_path, "-"], text=True, stderr=subprocess.DEVNULL).strip()
        is_digital = len(txt) >= 30

        ocr_ms = 0.0
        pii_ms = 0.0
        redact_ms = 0.0
        total_matches = 0
        total_boxes = 0
        redacted_imgs = []

        for p in pngs:
            img_bgr = cv2.imread(p)
            t_ocr0 = time.perf_counter()
            tsv = subprocess.check_output(
                ["tesseract", p, "stdout", "-l", "tur", "--psm", "3", "tsv"],
                stderr=subprocess.DEVNULL,
                text=True,
            )
            ocr_ms += (time.perf_counter() - t_ocr0) * 1000.0
            out_png_bytes, mc, bc, pm, rm = parse_tsv_and_redact(img_bgr, tsv)
            pii_ms += pm
            redact_ms += rm
            total_matches += mc
            total_boxes += bc
            arr = cv2.imdecode(np.frombuffer(out_png_bytes, np.uint8), cv2.IMREAD_COLOR)
            redacted_imgs.append(Image.fromarray(cv2.cvtColor(arr, cv2.COLOR_BGR2RGB)))

        t_save0 = time.perf_counter()
        redacted_imgs[0].save(out_path, "PDF", save_all=True, append_images=redacted_imgs[1:], resolution=144.0)
        redact_ms += (time.perf_counter() - t_save0) * 1000.0

    total_ms = (time.perf_counter() - t_total0) * 1000.0
    return {
        "kind": "pdf",
        "isDigital": is_digital,
        "pages": len(pngs),
        "inputBytes": os.path.getsize(in_path),
        "outputBytes": os.path.getsize(out_path),
        "renderMs": round(render_ms, 2),
        "ocrMs": round(ocr_ms, 2),
        "piiMs": round(pii_ms, 2),
        "redactMs": round(redact_ms, 2),
        "totalMs": round(total_ms, 2),
        "matchCount": total_matches,
        "boxCount": total_boxes,
    }


if __name__ == "__main__":
    mode = sys.argv[1]
    in_path = sys.argv[2]
    out_path = sys.argv[3]
    if mode == "image":
        res = run_image_pipeline(in_path, out_path)
    else:
        res = run_pdf_pipeline(in_path, out_path)
    print(json.dumps(res))
