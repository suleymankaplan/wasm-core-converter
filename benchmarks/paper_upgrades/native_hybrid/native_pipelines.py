#!/usr/bin/env python3
"""
Fair Native C++ Pipeline Runner for Table 4 Decomposition:
- Mode 'raster_ocr': Native C++ (Saf Raster + Tesseract)
    PDF -> /opt/homebrew/bin/pdftoppm (-r 144 PPM) on ALL pages
        -> /opt/homebrew/bin/tesseract (-l tur --psm 3 tsv) on ALL pages
        -> PII detection -> irreversible black pixel redaction -> clean PDF
- Mode 'hybrid': Native C++ (Hibrit: pdftotext + Tesseract)
    PDF -> /opt/homebrew/bin/pdftotext (-tsv) text-layer inspection FIRST
        -> EXACT same page-level routing criterion as WasmDoc (src/utils/pdfTextExtractor.js):
           hasUsableTextLayer = (nonSpaceChars >= 4 and hasReadableToken) or (wordCount >= 3)
        -> Digital pages ('pdf_text'): extract words & bboxes directly (SKIP Tesseract!)
        -> Scanned pages ('native_ocr'): rasterize ONLY those pages + /opt/homebrew/bin/tesseract
        -> PII detection -> irreversible black pixel redaction (reusing rendered pages) -> clean PDF
- Images (JPEG photos):
    Identical OpenCV C++ detect+warp+enhance -> /opt/homebrew/bin/tesseract -> PII -> PNG redaction
    (no PDF text layer exists for raw camera images, so hybrid == raster_ocr).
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
from PIL import Image, ImageDraw, ImageOps

PDFTOTEXT_BIN = "/opt/homebrew/bin/pdftotext"
PDFTOPPM_BIN = "/opt/homebrew/bin/pdftoppm"
TESSERACT_BIN = "/opt/homebrew/bin/tesseract"

MIN_DIGITAL_TEXT_CHARS = 4
PDF_RENDER_DPI = 144
PDF_PT_TO_PX = PDF_RENDER_DPI / 72.0  # 2.0 (matches WasmDoc pdfScale = 2.0)

PII_PATTERNS = [
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b")),
    ("IBAN", re.compile(r"\bTR(?:\s?-?\s?\d){24}\b", re.I)),
    ("TCKN", re.compile(r"(?<!\d)[1-9](?:[\s-]?\d){10}(?!\d)")),
    ("PHONE", re.compile(r"(?<!\d)(?:(?:\+|00)?90[\s.-]?)?0?[2-5]\d{2}[\s.-]\d{3}[\s.-]\d{2}[\s.-]\d{2}(?!\d)")),
    ("CARD", re.compile(r"(?<!\d)(?:\d[ -]?){16}(?!\d)")),
    ("DATE", re.compile(r"\b(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\d{2}\b")),
]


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


def parse_tesseract_tsv(tsv_text):
    words = []
    for line in tsv_text.splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) < 12:
            continue
        txt = parts[11].strip()
        if not txt:
            continue
        x0 = int(parts[6])
        y0 = int(parts[7])
        x1 = x0 + int(parts[8])
        y1 = y0 + int(parts[9])
        words.append({"text": txt, "x0": x0, "y0": y0, "x1": x1, "y1": y1})
    return words


def detect_pii_boxes(words):
    t0 = time.perf_counter()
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
    pii_ms = (time.perf_counter() - t0) * 1000.0
    return boxes, match_count, pii_ms, joined


def has_readable_token(words):
    r"""Exact match to JS /[\p{L}\d]{3,}/u in src/utils/pdfTextExtractor.js."""
    for w in words:
        run = 0
        for ch in w["text"]:
            if ch.isalpha() or ch.isdigit():
                run += 1
                if run >= 3:
                    return True
            else:
                run = 0
    return False


CORRUPTED_CMAP_RE = re.compile(r"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd\ue000-\uf8ff]")
PAGE_NUMBER_ONLY_RE = re.compile(
    r"^[-–—|•.()\s]*(?:(?:sayfa|page|s\.|p\.)\s*)?\d{1,4}(?:\s*[/|-]\s*\d{1,4})?[-–—|•.()\s]*$",
    re.IGNORECASE,
)


def evaluate_text_layer_routing(words, rule_version=None):
    """Exact match to WasmDoc src/utils/pdfTextExtractor.js::evaluatePdfTextLayerQuality (v2.1) or legacy v2."""
    version = rule_version or os.environ.get("WASMDOC_ROUTING_RULE", "v2_1")
    full_text = " ".join(w["text"] for w in words)
    trimmed = full_text.strip()
    non_space_chars = len(re.sub(r"\s+", "", full_text))
    readable = has_readable_token(words)
    alnum_chars = sum(1 for ch in full_text if ch.isalnum())
    corrupted_chars = len(CORRUPTED_CMAP_RE.findall(full_text))
    alnum_ratio = (alnum_chars / non_space_chars) if non_space_chars > 0 else 0.0
    corrupted_ratio = (corrupted_chars / non_space_chars) if non_space_chars > 0 else 0.0
    is_page_num_only = bool(trimmed) and bool(PAGE_NUMBER_ONLY_RE.match(trimmed))

    if version == "v2":
        usable = (non_space_chars >= MIN_DIGITAL_TEXT_CHARS and readable) or (len(words) >= 3)
    else:
        usable = (
            non_space_chars >= MIN_DIGITAL_TEXT_CHARS
            and not is_page_num_only
            and readable
            and alnum_ratio >= 0.30
            and corrupted_ratio <= 0.15
        )
    return {
        "hasUsableTextLayer": usable,
        "routingRuleVersion": version,
        "nonSpaceChars": non_space_chars,
        "wordCount": len(words),
        "alnumRatio": round(alnum_ratio, 4),
        "corruptedRatio": round(corrupted_ratio, 4),
        "hasReadableToken": readable,
        "isPageNumberOnly": is_page_num_only,
    }


def parse_pdftotext_tsv(tsv_text):
    """Parse `/opt/homebrew/bin/pdftotext -tsv` output into per-page word lists at 144 DPI."""
    pages = {}
    for line in tsv_text.splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) < 12:
            continue
        try:
            level = int(parts[0])
            page_num = int(parts[1])
        except ValueError:
            continue

        if page_num not in pages:
            pages[page_num] = {"pageNumber": page_num, "widthPt": 0.0, "heightPt": 0.0, "words": []}

        if level == 1:
            try:
                pages[page_num]["widthPt"] = float(parts[8])
                pages[page_num]["heightPt"] = float(parts[9])
            except ValueError:
                pass
            continue

        if level != 5:
            continue

        raw_txt = parts[11].strip()
        if not raw_txt:
            continue

        try:
            left = float(parts[6])
            top = float(parts[7])
            width = float(parts[8])
            height = float(parts[9])
        except ValueError:
            continue

        tokens = raw_txt.split()
        if len(tokens) == 1:
            x0 = int(round(left * PDF_PT_TO_PX))
            y0 = int(round(top * PDF_PT_TO_PX))
            x1 = max(x0 + 1, int(round((left + width) * PDF_PT_TO_PX)))
            y1 = max(y0 + 1, int(round((top + height) * PDF_PT_TO_PX)))
            pages[page_num]["words"].append({
                "text": tokens[0],
                "x0": x0,
                "y0": y0,
                "x1": x1,
                "y1": y1,
            })
        else:
            total_len = max(1, len(raw_txt))
            cursor = 0
            for tok in tokens:
                idx = raw_txt.find(tok, cursor)
                if idx < 0:
                    idx = cursor
                end_idx = idx + len(tok)
                cursor = end_idx
                fx0 = left + (idx / total_len) * width
                fx1 = left + (end_idx / total_len) * width
                x0 = int(round(fx0 * PDF_PT_TO_PX))
                y0 = int(round(top * PDF_PT_TO_PX))
                x1 = max(x0 + 1, int(round(fx1 * PDF_PT_TO_PX)))
                y1 = max(y0 + 1, int(round((top + height) * PDF_PT_TO_PX)))
                pages[page_num]["words"].append({
                    "text": tok,
                    "x0": x0,
                    "y0": y0,
                    "x1": x1,
                    "y1": y1,
                })

    return [pages[k] for k in sorted(pages.keys())]


def render_pdf_page_ppm(in_path, page_num, td, tag="page"):
    prefix = os.path.join(td, f"{tag}_p{page_num}")
    subprocess.check_call(
        [PDFTOPPM_BIN, "-r", str(PDF_RENDER_DPI), "-f", str(page_num), "-l", str(page_num), in_path, prefix],
        stderr=subprocess.DEVNULL,
    )
    matches = sorted(
        os.path.join(td, f)
        for f in os.listdir(td)
        if f.startswith(f"{tag}_p{page_num}-") and f.endswith(".ppm")
    )
    if not matches:
        raise RuntimeError(f"pdftoppm produced no output for page {page_num}")
    return matches[0]


def run_image_pipeline(in_path, out_path, include_text=False):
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
            [TESSERACT_BIN, tmp_png, "stdout", "-l", "tur", "--psm", "3", "tsv"],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        ocr_ms = (time.perf_counter() - t_ocr0) * 1000.0
    finally:
        if os.path.exists(tmp_png):
            os.remove(tmp_png)

    words = parse_tesseract_tsv(tsv)
    boxes, match_count, pii_ms, joined_text = detect_pii_boxes(words)

    t_red0 = time.perf_counter()
    out = enhanced.copy()
    for x0, y0, x1, y1 in boxes:
        cv2.rectangle(out, (max(0, x0 - 4), max(0, y0 - 3)), (x1 + 4, y1 + 3), (0, 0, 0), -1)
    ok, buf = cv2.imencode(".png", out)
    if not ok:
        raise RuntimeError("PNG encode failed")
    out_bytes = buf.tobytes()
    with open(out_path, "wb") as f:
        f.write(out_bytes)
    redact_ms = (time.perf_counter() - t_red0) * 1000.0
    total_ms = (time.perf_counter() - t_total0) * 1000.0

    res = {
        "kind": "image",
        "sourceSummary": "native_ocr",
        "pages": 1,
        "inputBytes": os.path.getsize(in_path),
        "outputBytes": len(out_bytes),
        "detectMs": round(detect_ms, 2),
        "warpMs": round(warp_ms, 2),
        "textLayerInspectMs": 0.0,
        "ocrRenderMs": 0.0,
        "ocrMs": round(ocr_ms, 2),
        "extractStageMs": round(ocr_ms, 2),
        "piiMs": round(pii_ms, 2),
        "redactRenderMs": 0.0,
        "redactEncodeMs": round(redact_ms, 2),
        "redactMs": round(redact_ms, 2),
        "totalMs": round(total_ms, 2),
        "wordCount": len(words),
        "matchCount": match_count,
        "boxCount": len(boxes),
    }
    if include_text:
        res["extractedText"] = joined_text
    return res


def run_pdf_raster_ocr(in_path, out_path, include_text=False):
    """Native C++ (Saf Raster + Tesseract): rasterize every page (PPM) + Tesseract on every page."""
    t_total0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as td:
        t_render0 = time.perf_counter()
        subprocess.check_call(
            [PDFTOPPM_BIN, "-r", str(PDF_RENDER_DPI), in_path, os.path.join(td, "page")],
            stderr=subprocess.DEVNULL,
        )
        ppms = sorted(os.path.join(td, f) for f in os.listdir(td) if f.endswith(".ppm"))
        ocr_render_ms = (time.perf_counter() - t_render0) * 1000.0

        ocr_ms = 0.0
        pii_ms = 0.0
        redact_encode_ms = 0.0
        total_matches = 0
        total_boxes = 0
        total_words = 0
        page_routes = []
        page_texts = []
        redacted_imgs = []

        for idx, ppm_path in enumerate(ppms, start=1):
            t_ocr0 = time.perf_counter()
            tsv = subprocess.check_output(
                [TESSERACT_BIN, ppm_path, "stdout", "-l", "tur", "--psm", "3", "tsv"],
                stderr=subprocess.DEVNULL,
                text=True,
            )
            ocr_ms += (time.perf_counter() - t_ocr0) * 1000.0

            words = parse_tesseract_tsv(tsv)
            boxes, mc, pm, joined = detect_pii_boxes(words)
            pii_ms += pm
            total_matches += mc
            total_boxes += len(boxes)
            total_words += len(words)
            page_routes.append({
                "pageNumber": idx,
                "route": "native_ocr",
                "wordCount": len(words),
            })
            if include_text:
                page_texts.append(joined)

            t_red0 = time.perf_counter()
            im = Image.open(ppm_path).convert("RGB")
            if boxes:
                draw = ImageDraw.Draw(im)
                for x0, y0, x1, y1 in boxes:
                    draw.rectangle([max(0, x0 - 4), max(0, y0 - 3), x1 + 4, y1 + 3], fill=(0, 0, 0))
            redacted_imgs.append(im)
            redact_encode_ms += (time.perf_counter() - t_red0) * 1000.0

        t_save0 = time.perf_counter()
        redacted_imgs[0].save(
            out_path,
            "PDF",
            save_all=True,
            append_images=redacted_imgs[1:],
            resolution=float(PDF_RENDER_DPI),
        )
        redact_encode_ms += (time.perf_counter() - t_save0) * 1000.0

    total_ms = (time.perf_counter() - t_total0) * 1000.0
    extract_stage_ms = ocr_render_ms + ocr_ms
    res = {
        "kind": "pdf",
        "mode": "native_raster_ocr",
        "sourceSummary": "native_ocr",
        "pages": len(ppms),
        "digitalPages": 0,
        "ocrPages": len(ppms),
        "pageRoutes": page_routes,
        "inputBytes": os.path.getsize(in_path),
        "outputBytes": os.path.getsize(out_path),
        "textLayerInspectMs": 0.0,
        "ocrRenderMs": round(ocr_render_ms, 2),
        "ocrMs": round(ocr_ms, 2),
        "extractStageMs": round(extract_stage_ms, 2),
        "piiMs": round(pii_ms, 2),
        "redactRenderMs": 0.0,
        "redactEncodeMs": round(redact_encode_ms, 2),
        "redactMs": round(redact_encode_ms, 2),
        "totalMs": round(total_ms, 2),
        "wordCount": total_words,
        "matchCount": total_matches,
        "boxCount": total_boxes,
    }
    if include_text:
        res["pageTexts"] = page_texts
        res["extractedText"] = "\n\n".join(page_texts)
    return res


def run_pdf_hybrid(in_path, out_path, include_text=False):
    """Native C++ (Hibrit: pdftotext -tsv + Tesseract fallback) matching WasmDoc routing."""
    t_total0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as td:
        # 1) Inspect PDF text layer first via Poppler pdftotext -tsv
        t_txt0 = time.perf_counter()
        pdftotext_tsv = subprocess.check_output(
            [PDFTOTEXT_BIN, "-tsv", in_path, "-"],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        parsed_pages = parse_pdftotext_tsv(pdftotext_tsv)
        text_inspect_ms = (time.perf_counter() - t_txt0) * 1000.0

        ocr_render_ms = 0.0
        ocr_ms = 0.0
        pii_ms = 0.0
        redact_render_ms = 0.0
        redact_encode_ms = 0.0

        total_matches = 0
        total_boxes = 0
        total_words = 0
        digital_pages = 0
        ocr_pages = 0
        page_routes = []
        page_texts = []
        page_results = []
        rendered_ppm_cache = {}

        # 2) Route each page using WasmDoc's exact threshold
        for pinfo in parsed_pages:
            pnum = pinfo["pageNumber"]
            routing = evaluate_text_layer_routing(pinfo["words"])
            if routing["hasUsableTextLayer"]:
                digital_pages += 1
                words = pinfo["words"]
                route = "pdf_text"
            else:
                ocr_pages += 1
                route = "native_ocr"
                t_r0 = time.perf_counter()
                ppm_path = render_pdf_page_ppm(in_path, pnum, td, tag="ocr")
                ocr_render_ms += (time.perf_counter() - t_r0) * 1000.0
                rendered_ppm_cache[pnum] = ppm_path

                t_o0 = time.perf_counter()
                tsv = subprocess.check_output(
                    [TESSERACT_BIN, ppm_path, "stdout", "-l", "tur", "--psm", "3", "tsv"],
                    stderr=subprocess.DEVNULL,
                    text=True,
                )
                ocr_ms += (time.perf_counter() - t_o0) * 1000.0
                words = parse_tesseract_tsv(tsv)

            boxes, mc, pm, joined = detect_pii_boxes(words)
            pii_ms += pm
            total_matches += mc
            total_boxes += len(boxes)
            total_words += len(words)

            page_routes.append({
                "pageNumber": pnum,
                "route": route,
                "wordCount": len(words),
                "pdftotextWordCount": routing["wordCount"],
                "pdftotextNonSpaceChars": routing["nonSpaceChars"],
                "pdftotextHasReadableToken": routing["hasReadableToken"],
            })
            if include_text:
                page_texts.append(joined)
            page_results.append((pnum, boxes))

        # 3) Irreversible pixel redaction + clean metadata-free PDF export
        redacted_imgs = []
        for pnum, boxes in page_results:
            ppm_path = rendered_ppm_cache.get(pnum)
            if ppm_path is None:
                t_rr0 = time.perf_counter()
                ppm_path = render_pdf_page_ppm(in_path, pnum, td, tag="red")
                redact_render_ms += (time.perf_counter() - t_rr0) * 1000.0

            t_re0 = time.perf_counter()
            im = Image.open(ppm_path).convert("RGB")
            if boxes:
                draw = ImageDraw.Draw(im)
                for x0, y0, x1, y1 in boxes:
                    draw.rectangle([max(0, x0 - 4), max(0, y0 - 3), x1 + 4, y1 + 3], fill=(0, 0, 0))
            redacted_imgs.append(im)
            redact_encode_ms += (time.perf_counter() - t_re0) * 1000.0

        t_save0 = time.perf_counter()
        redacted_imgs[0].save(
            out_path,
            "PDF",
            save_all=True,
            append_images=redacted_imgs[1:],
            resolution=float(PDF_RENDER_DPI),
        )
        redact_encode_ms += (time.perf_counter() - t_save0) * 1000.0

    total_ms = (time.perf_counter() - t_total0) * 1000.0
    if digital_pages > 0 and ocr_pages > 0:
        source_summary = "hybrid"
    elif digital_pages > 0:
        source_summary = "pdf_text"
    else:
        source_summary = "native_ocr"

    extract_stage_ms = text_inspect_ms + ocr_render_ms + ocr_ms
    redact_ms = redact_render_ms + redact_encode_ms
    res = {
        "kind": "pdf",
        "mode": "native_hybrid",
        "sourceSummary": source_summary,
        "pages": len(parsed_pages),
        "digitalPages": digital_pages,
        "ocrPages": ocr_pages,
        "pageRoutes": page_routes,
        "inputBytes": os.path.getsize(in_path),
        "outputBytes": os.path.getsize(out_path),
        "textLayerInspectMs": round(text_inspect_ms, 2),
        "ocrRenderMs": round(ocr_render_ms, 2),
        "ocrMs": round(ocr_ms, 2),
        "extractStageMs": round(extract_stage_ms, 2),
        "piiMs": round(pii_ms, 2),
        "redactRenderMs": round(redact_render_ms, 2),
        "redactEncodeMs": round(redact_encode_ms, 2),
        "redactMs": round(redact_ms, 2),
        "totalMs": round(total_ms, 2),
        "wordCount": total_words,
        "matchCount": total_matches,
        "boxCount": total_boxes,
    }
    if include_text:
        res["pageTexts"] = page_texts
        res["extractedText"] = "\n\n".join(page_texts)
    return res


def run_once(pipeline_mode, kind, in_path, out_path, include_text=False):
    if kind == "image":
        res = run_image_pipeline(in_path, out_path, include_text=include_text)
        res["mode"] = pipeline_mode
        return res
    if pipeline_mode == "hybrid":
        return run_pdf_hybrid(in_path, out_path, include_text=include_text)
    if pipeline_mode == "raster_ocr":
        return run_pdf_raster_ocr(in_path, out_path, include_text=include_text)
    raise ValueError(f"Unknown mode: {pipeline_mode}")


def main():
    # Single mode: native_pipelines.py <raster_ocr|hybrid> <image|pdf> <in_path> <out_path> [--text]
    # Batch mode:  native_pipelines.py --batch <manifest.json>
    if len(sys.argv) >= 3 and sys.argv[1] == "--batch":
        with open(sys.argv[2], "r", encoding="utf-8") as f:
            spec = json.load(f)
        out_runs = []
        with tempfile.TemporaryDirectory() as td:
            for job in spec["jobs"]:
                kind = job["kind"]
                in_path = job["filePath"]
                warmup = int(job.get("warmup", 1))
                runs = int(job.get("runs", 5))
                out_ext = "pdf" if kind == "pdf" else "png"

                if kind == "pdf" and job.get("interleaved"):
                    out_r = os.path.join(td, f"out_{job['id']}_raster.pdf")
                    out_h = os.path.join(td, f"out_{job['id']}_hybrid.pdf")
                    for _ in range(warmup):
                        run_once("raster_ocr", "pdf", in_path, out_r, include_text=False)
                        run_once("hybrid", "pdf", in_path, out_h, include_text=False)
                    measured_r = []
                    measured_h = []
                    for r_idx in range(runs):
                        measured_r.append(run_once("raster_ocr", "pdf", in_path, out_r, include_text=(r_idx == 0)))
                        measured_h.append(run_once("hybrid", "pdf", in_path, out_h, include_text=(r_idx == 0)))
                    out_runs.append({"id": job["id"], "mode": "raster_ocr", "kind": kind, "runs": measured_r})
                    out_runs.append({"id": job["id"], "mode": "hybrid", "kind": kind, "runs": measured_h})
                else:
                    mode = job["mode"]
                    out_path = os.path.join(td, f"out_{job['id']}_{mode}.{out_ext}")
                    for _ in range(warmup):
                        run_once(mode, kind, in_path, out_path, include_text=False)
                    measured = []
                    for r_idx in range(runs):
                        res = run_once(mode, kind, in_path, out_path, include_text=(r_idx == 0))
                        measured.append(res)
                    out_runs.append({
                        "id": job["id"],
                        "mode": mode,
                        "kind": kind,
                        "runs": measured,
                    })
        print(json.dumps({"results": out_runs}, ensure_ascii=False))
        return

    mode = sys.argv[1]
    kind = sys.argv[2]
    in_path = sys.argv[3]
    out_path = sys.argv[4]
    include_text = "--text" in sys.argv[5:]
    res = run_once(mode, kind, in_path, out_path, include_text=include_text)
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
