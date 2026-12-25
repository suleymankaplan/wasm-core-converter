#!/usr/bin/env python3
"""
Deterministic INT8 dynamic quantization & FP32-vs-INT8 parity benchmark
for akdeniz27/bert-base-turkish-cased-ner.

Generates two candidate quantized ONNX models:
  - Q_full:   QUInt8 dynamic quantization on ['MatMul', 'Gemm', 'Gather'] (~111 MB)
  - Q_matmul: QUInt8 dynamic quantization on ['MatMul', 'Gemm'] (~185 MB)

Compares token-level argmax agreement, B-PER/I-PER span agreement, file sizes,
and CPU latency against FP32 model.onnx on 24 diverse Turkish sentences.
"""
import argparse
import hashlib
import json
import os
import sys
import time
from pathlib import Path

os.environ["PYTHONHASHSEED"] = "0"

import numpy as np
import onnx
import onnxruntime as ort
from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoTokenizer

TEST_SENTENCES = [
    "Mustafa Kemal Atatürk 19 Mayıs 1919'da Samsun'a çıktı.",
    "Sayın Ahmet Yılmaz, yarın sabah Ankara şubesinde toplantıya katılacak.",
    "Bu raporu Doç. Dr. Zeynep Kaya ile Prof. Dr. Mehmet Demir birlikte hazırladı.",
    "Sözleşme imzaları Kerem'in ofisinde, Ayşe'ye teslim edilecek şekilde atıldı.",
    "İzmir'deki şube müdürü İsmail Özdemir, Fatma-Nur Çelik'e bilgi verdi.",
    "Toplantı katılımcıları: Elif Arslan, Murat Şahin, Deniz Aksoy, Tarık Güneş.",
    "A. R. Korkmaz tarafından gönderilen belge M. Ali Aydın'a ulaştı.",
    "YILMAZ KAYA VE İNCİ ÖZKAN DÜN İSTANBUL'DAN DÖNDÜ.",
    "Hastanın yakını Selin Yılmazer'den telefon numarası talep edildi.",
    "Bursa Büyükşehir Belediyesi ile Kuzey Anadolu Yazılım A.Ş. protokol imzaladı.",
    "Atatürk Bulvarı No: 42 Çankaya / Ankara adresindeki mağaza açıldı.",
    "Demir ve çelik fiyatları bu ay %12 arttı; çiçek siparişi yarın teslim edilecek.",
    "Güneş enerjisi panelleri, yıldız şeklindeki çatı üzerine yerleştirildi.",
    "Deniz manzaralı daire için barış ve güven içinde yaşanabilir yorumu yapıldı.",
    "Başak, toprak ve yağmur temalı fotoğraf sergisi bahar ayında açılacak.",
    "Kartal ve şahin gibi yırtıcı kuşlar bulutların üstünde süzülüyordu.",
    "İpek kumaş üretimi için zafer kazanıldı; umut verici sonuçlar elde edildi.",
    "Uzm. Dr. Hakan Yıldırım'ın muayenesi 14.05.2026 tarihine ertelendi.",
    "Dilekçe sahibi: Gülsüm Tekin\nVekil: Av. Burak Çetin",
    "E-posta: leyla.demir@ornek.com.tr — İletişim: 0532 111 22 33",
    "T.C. Kimlik No: ........................................\nAdı Soyadı: Belirtilmedi",
    "Örnek Lojistik Ltd. Şti. deposu Adana Organize Sanayi Bölgesi'nde yer alıyor.",
    "Sinemaya Canan-Gül Erdoğan ile gideceğini söyleyen Oğuz Karaca geç kaldı.",
    "Türkiye Cumhuriyet Merkez Bankası faiz kararını İstanbul Finans Merkezi'nde açıkladı.",
]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def extract_per_spans(logits, attention_mask, offset_mapping, id2label):
    preds = np.argmax(logits, axis=-1)[0]
    mask = attention_mask[0]
    offsets = offset_mapping[0]
    spans = []
    cur = None
    for idx in range(len(preds)):
        if mask[idx] == 0:
            continue
        start, end = int(offsets[idx][0]), int(offsets[idx][1])
        if end <= start:
            continue
        label = id2label[str(int(preds[idx]))]
        if label == "B-PER":
            if cur is not None:
                spans.append(cur)
            cur = [start, end]
        elif label == "I-PER":
            if cur is not None and start <= cur[1] + 1:
                cur[1] = max(cur[1], end)
            else:
                if cur is not None:
                    spans.append(cur)
                cur = [start, end]
        else:
            if cur is not None:
                spans.append(cur)
                cur = None
    if cur is not None:
        spans.append(cur)
    return [tuple(s) for s in spans]


def inspect_onnx(model_path: Path):
    model = onnx.load(str(model_path))
    inputs = [
        {
            "name": inp.name,
            "elem_type": onnx.TensorProto.DataType.Name(inp.type.tensor_type.elem_type),
            "shape": [d.dim_param or d.dim_value for d in inp.type.tensor_type.shape.dim],
        }
        for inp in model.graph.input
    ]
    outputs = [
        {
            "name": out.name,
            "elem_type": onnx.TensorProto.DataType.Name(out.type.tensor_type.elem_type),
            "shape": [d.dim_param or d.dim_value for d in out.type.tensor_type.shape.dim],
        }
        for out in model.graph.output
    ]
    return {"opset": [(o.domain, o.version) for o in model.opset_import], "inputs": inputs, "outputs": outputs}


def eval_session(model_path: Path, tokenizer, id2label, encs):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    t0 = time.perf_counter()
    sess = ort.InferenceSession(str(model_path), sess_options=opts, providers=["CPUExecutionProvider"])
    load_ms = (time.perf_counter() - t0) * 1000.0
    input_names = {i.name for i in sess.get_inputs()}

    all_preds = []
    all_per_spans = []
    times = []
    for enc in encs:
        feeds = {k: v for k, v in enc["feeds"].items() if k in input_names}
        t1 = time.perf_counter()
        logits = sess.run(None, feeds)[0]
        times.append((time.perf_counter() - t1) * 1000.0)
        preds = np.argmax(logits, axis=-1)[0]
        mask = enc["feeds"]["attention_mask"][0].astype(bool)
        all_preds.append(preds[mask])
        all_per_spans.append(extract_per_spans(logits, enc["feeds"]["attention_mask"], enc["offsets"], id2label))

    return {
        "load_ms": round(load_ms, 2),
        "median_ms": round(float(np.median(times)), 2),
        "p95_ms": round(float(np.percentile(times, 95)), 2),
        "preds": all_preds,
        "per_spans": all_per_spans,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src-dir", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--mode", choices=["both", "q_full", "q_matmul"], default="both")
    ap.add_argument("--single-out", default="")
    args = ap.parse_args()

    src_dir = Path(args.src_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    fp32_path = src_dir / "model.onnx"
    cfg = json.loads((src_dir / "config.json").read_text(encoding="utf-8"))
    id2label = cfg["id2label"]

    if args.single_out:
        out_path = Path(args.single_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        ops = ["MatMul", "Gemm", "Gather"] if args.mode == "q_full" else ["MatMul", "Gemm"]
        quantize_dynamic(
            model_input=str(fp32_path),
            model_output=str(out_path),
            weight_type=QuantType.QUInt8,
            op_types_to_quantize=ops,
        )
        print(json.dumps({
            "mode": args.mode,
            "path": str(out_path),
            "bytes": out_path.stat().st_size,
            "sha256": sha256_file(out_path),
        }))
        return

    schema = inspect_onnx(fp32_path)
    tokenizer = AutoTokenizer.from_pretrained(str(src_dir), use_fast=True)

    encs = []
    for text in TEST_SENTENCES:
        tok = tokenizer(text, return_tensors="np", return_offsets_mapping=True, truncation=True, max_length=512)
        offsets = tok.pop("offset_mapping")
        feeds = {k: v.astype(np.int64) for k, v in tok.items()}
        encs.append({"text": text, "feeds": feeds, "offsets": offsets})

    report = {
        "schema": schema,
        "id2label": id2label,
        "max_position_embeddings": cfg.get("max_position_embeddings"),
        "fp32": {
            "bytes": fp32_path.stat().st_size,
            "sha256": sha256_file(fp32_path),
        },
        "candidates": {},
    }

    fp32_res = eval_session(fp32_path, tokenizer, id2label, encs)
    report["fp32"].update({
        "load_ms": fp32_res["load_ms"],
        "median_ms": fp32_res["median_ms"],
        "p95_ms": fp32_res["p95_ms"],
        "per_span_count": sum(len(s) for s in fp32_res["per_spans"]),
    })

    targets = []
    if args.mode in ("both", "q_full"):
        targets.append(("q_full", ["MatMul", "Gemm", "Gather"], out_dir / "model_q_full.onnx"))
    if args.mode in ("both", "q_matmul"):
        targets.append(("q_matmul", ["MatMul", "Gemm"], out_dir / "model_q_matmul.onnx"))

    for name, ops, q_path in targets:
        quantize_dynamic(
            model_input=str(fp32_path),
            model_output=str(q_path),
            weight_type=QuantType.QUInt8,
            op_types_to_quantize=ops,
        )
        q_res = eval_session(q_path, tokenizer, id2label, encs)

        total_tokens = sum(len(p) for p in fp32_res["preds"])
        match_tokens = sum(int((a == b).sum()) for a, b in zip(fp32_res["preds"], q_res["preds"]))
        tp = fp = fn = 0
        span_mismatches = []
        for idx, (ref_s, q_s) in enumerate(zip(fp32_res["per_spans"], q_res["per_spans"])):
            rs, qs = set(ref_s), set(q_s)
            tp += len(rs & qs)
            fp += len(qs - rs)
            fn += len(rs - qs)
            if rs != qs:
                span_mismatches.append({"sent_idx": idx, "fp32": sorted(rs), "q": sorted(qs)})

        prec = tp / (tp + fp) if (tp + fp) else 1.0
        rec = tp / (tp + fn) if (tp + fn) else 1.0
        f1 = (2 * tp) / (2 * tp + fp + fn) if (2 * tp + fp + fn) else 1.0

        report["candidates"][name] = {
            "ops": ops,
            "path": str(q_path),
            "bytes": q_path.stat().st_size,
            "size_ratio_vs_fp32": round(q_path.stat().st_size / fp32_path.stat().st_size, 4),
            "sha256": sha256_file(q_path),
            "load_ms": q_res["load_ms"],
            "median_ms": q_res["median_ms"],
            "p95_ms": q_res["p95_ms"],
            "token_agreement_pct": round(100.0 * match_tokens / max(1, total_tokens), 4),
            "per_span_tp": tp,
            "per_span_fp": fp,
            "per_span_fn": fn,
            "per_span_precision_pct": round(100.0 * prec, 2),
            "per_span_recall_pct": round(100.0 * rec, 2),
            "per_span_f1_pct": round(100.0 * f1, 2),
            "span_mismatches": span_mismatches,
        }

    (out_dir / "quant_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
