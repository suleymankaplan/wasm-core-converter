#!/usr/bin/env python3
"""
Independent actual-output pixel redaction verifier for WasmDoc v2.4 (zero imports from src/).

In addition to solid-black coverage of every PII occurrence (cov95, cov100, AreaCov, InkCov)
and overall OverRedactAreaPct, computes collateral masking cost on draw-time recorded
non-PII neighbor text spans (`neighbors`).
"""
import json
import sys
import numpy as np
from PIL import Image, ImageDraw


def solid_black_mask(rgb: np.ndarray, threshold: int) -> np.ndarray:
    black = (rgb.max(axis=2) <= threshold).astype(np.int32)
    h, w = black.shape
    pad = 2
    padded = np.pad(black, pad, mode="constant", constant_values=0)
    valid = np.pad(np.ones((h, w), dtype=np.int32), pad, mode="constant", constant_values=0)

    def box_sum(arr):
        cs = np.zeros((arr.shape[0] + 1, arr.shape[1] + 1), dtype=np.int32)
        cs[1:, 1:] = arr.cumsum(axis=0).cumsum(axis=1)
        return cs[5:, 5:] - cs[:-5, 5:] - cs[5:, :-5] + cs[:-5, :-5]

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
            "page": occ.get("page", 1),
            "styleTag": occ.get("styleTag", "default"),
            "gtPixels": gt_pixels,
            "coveredPixels": cov_pixels,
            "areaCov": round(area_cov, 4),
            "inkCov": round(ink_cov, 4) if ink_cov is not None else None,
            "cov95": area_cov >= 0.95,
            "cov100": area_cov >= 0.999,
            "inkCov95": (ink_cov >= 0.95) if ink_cov is not None else (area_cov >= 0.95),
        })

    # Neighbor non-PII collateral masking measurement
    neighbor_total_count = 0
    neighbor_hit25_count = 0
    neighbor_total_pixels = 0
    neighbor_redacted_pixels = 0
    for nb in job.get("neighbors", []):
        boxes = nb.get("boxes", [])
        if not boxes:
            continue
        polys = [
            [[b["x0"], b["y0"]], [b["x1"], b["y0"]], [b["x1"], b["y1"]], [b["x0"], b["y1"]]]
            for b in boxes
        ]
        nb_mask = rasterize_polys(polys, w, h, dilate_px=0)
        nb_px = int(nb_mask.sum())
        if nb_px <= 0:
            continue
        nb_red = int((nb_mask & redacted).sum())
        neighbor_total_count += 1
        neighbor_total_pixels += nb_px
        neighbor_redacted_pixels += nb_red
        if (nb_red / nb_px) >= 0.25:
            neighbor_hit25_count += 1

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
        "neighborTotalCount": neighbor_total_count,
        "neighborHit25Count": neighbor_hit25_count,
        "neighborTotalPixels": neighbor_total_pixels,
        "neighborRedactedPixels": neighbor_redacted_pixels,
        "occurrences": occ_results,
    }


def main():
    jobs = json.loads(sys.stdin.read())
    print(json.dumps([evaluate_page(j) for j in jobs], ensure_ascii=False))


if __name__ == "__main__":
    main()
