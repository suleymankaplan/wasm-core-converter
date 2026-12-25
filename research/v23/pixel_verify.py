#!/usr/bin/env python3
"""
Independent actual-output pixel redaction verifier (zero imports from src/).

For each page job passed via JSON on stdin:
  { origPath, outPath, isLossless, occurrences: [{occurrenceId, category, value, polys}], marginPx }

Computes:
- Solid-black mask on output vs original:
    isBlack: max(R,G,B) <= (4 if isLossless else 24)
    isSolidBlack: pixel isBlack AND >= ceil(0.88 * N_5x5) neighbors in 5x5 window are isBlack
    verifiedRedacted = isSolidBlack(out) & (~isSolidBlack(orig))
- Per-occurrence AreaCov, InkCov (orig luminance < 185), cov95, cov100, inkCov95, inkCov100
- OverRedactAreaPct: % of page pixels in verifiedRedacted outside union(dilate(GT_poly, marginPx))
- Mechanism note: counts total newly solid-black pixels.
"""

import json
import math
import sys
import numpy as np
from PIL import Image, ImageDraw


def solid_black_mask(rgb: np.ndarray, threshold: int) -> np.ndarray:
    """Vectorized 5x5 neighborhood solid-black check using integral image."""
    black = (rgb.max(axis=2) <= threshold).astype(np.int32)
    h, w = black.shape
    pad = 2
    padded = np.pad(black, pad, mode="constant", constant_values=0)
    # Count valid window pixels using padded ones mask
    valid = np.pad(np.ones((h, w), dtype=np.int32), pad, mode="constant", constant_values=0)

    def box_sum(arr):
        cs = np.zeros((arr.shape[0] + 1, arr.shape[1] + 1), dtype=np.int32)
        cs[1:, 1:] = arr.cumsum(axis=0).cumsum(axis=1)
        return (
            cs[5:, 5:]
            - cs[:-5, 5:]
            - cs[5:, :-5]
            + cs[:-5, :-5]
        )

    b_sum = box_sum(padded)
    v_sum = box_sum(valid)
    min_needed = np.ceil(0.88 * v_sum).astype(np.int32)
    return (black == 1) & (b_sum >= min_needed)


def rasterize_polys(polys, w: int, h: int, dilate_px: int = 0) -> np.ndarray:
    im = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(im)
    for poly in polys:
        if not poly or len(poly) < 3:
            continue
        if dilate_px > 0:
            xs = [p[0] for p in poly]
            ys = [p[1] for p in poly]
            d.rectangle(
                [min(xs) - dilate_px, min(ys) - dilate_px, max(xs) + dilate_px, max(ys) + dilate_px],
                fill=255,
            )
        else:
            d.polygon([(float(p[0]), float(p[1])) for p in poly], fill=255)
    return np.asarray(im, dtype=np.uint8) > 0


def evaluate_page(job: dict) -> dict:
    orig_im = Image.open(job["origPath"]).convert("RGB")
    out_im = Image.open(job["outPath"]).convert("RGB")
    if out_im.size != orig_im.size:
        out_im = out_im.resize(orig_im.size, Image.Resampling.NEAREST)

    w, h = orig_im.size
    orig = np.asarray(orig_im, dtype=np.uint8)
    out = np.asarray(out_im, dtype=np.uint8)
    is_lossless = bool(job.get("isLossless", True))
    thr = 4 if is_lossless else 24
    margin_px = int(job.get("marginPx", 6))

    # For JPEG/PDF outputs, original is lossless PNG or pdftoppm PNG; use matching threshold
    # on original (4 if clean) or `thr` for fair subtraction of pre-existing solid black areas.
    out_solid = solid_black_mask(out, thr)
    orig_solid = solid_black_mask(orig, thr)
    redacted = out_solid & (~orig_solid)

    lum = 0.299 * orig[:, :, 0] + 0.587 * orig[:, :, 1] + 0.114 * orig[:, :, 2]
    orig_ink = lum < 185.0

    all_gt_polys = []
    occ_results = []
    for occ in job.get("occurrences", []):
        polys = occ.get("polys", [])
        all_gt_polys.extend(polys)
        gt_mask = rasterize_polys(polys, w, h, dilate_px=0)
        gt_pixels = int(gt_mask.sum())
        cov_pixels = int((gt_mask & redacted).sum())
        area_cov = (cov_pixels / gt_pixels) if gt_pixels > 0 else 0.0

        ink_mask = gt_mask & orig_ink
        ink_pixels = int(ink_mask.sum())
        ink_cov_pixels = int((ink_mask & redacted).sum())
        ink_cov = (ink_cov_pixels / ink_pixels) if ink_pixels > 0 else None

        occ_results.append({
            "occurrenceId": occ["occurrenceId"],
            "category": occ["category"],
            "value": occ["value"],
            "page": occ.get("page", 1),
            "gtPixels": gt_pixels,
            "coveredPixels": cov_pixels,
            "areaCov": round(area_cov, 4),
            "inkPixels": ink_pixels,
            "inkCoveredPixels": ink_cov_pixels,
            "inkCov": round(ink_cov, 4) if ink_cov is not None else None,
            "cov95": area_cov >= 0.95,
            "cov100": area_cov >= 0.999,
            "inkCov95": (ink_cov >= 0.95) if ink_cov is not None else (area_cov >= 0.95),
            "inkCov100": (ink_cov >= 0.999) if ink_cov is not None else (area_cov >= 0.999),
        })

    allowed = rasterize_polys(all_gt_polys, w, h, dilate_px=margin_px) if all_gt_polys else np.zeros((h, w), dtype=bool)
    total_redacted = int(redacted.sum())
    outside_redacted = int((redacted & (~allowed)).sum())
    total_pixels = max(1, w * h)

    return {
        "width": w,
        "height": h,
        "totalRedactedPixels": total_redacted,
        "outsideGtPixels": outside_redacted,
        "redactedAreaPct": round((total_redacted / total_pixels) * 100.0, 4),
        "overRedactAreaPct": round((outside_redacted / total_pixels) * 100.0, 4),
        "occurrences": occ_results,
    }


def main():
    jobs = json.loads(sys.stdin.read())
    results = [evaluate_page(j) for j in jobs]
    print(json.dumps(results, ensure_ascii=False))


if __name__ == "__main__":
    main()
