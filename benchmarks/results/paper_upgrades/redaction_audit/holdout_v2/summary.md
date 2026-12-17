# Bağımsız Karartma Doğrulama Raporu (holdout_v2)

- **Oluşturulma:** `2026-12-17T08:11:12.305Z`
- **Git Commit:** `135f7b9`
- **Bağımsız Doğrulama Araçları:** `tesseract 5.5.5`, `exiftool 13.68`, `qpdf version 12.4.3`
- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.

## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)

| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **WasmDoc-Synth-KVKK-Holdout** | 96 / 24 | 624 | 73.98 | 80.21 | **73.42** | 407/624 (%65.22) | 145 / 52 (%31.57) | Piksel: 120/120 (Yankı: 40) | 1/96 (%1.04) | Görsel ≥%95: 0/96 (%0) |

## 2. WasmDoc-Synth-KVKK-Holdout — Katman ve Kategori Bazlı Görsel Karartma Kapsamı

| Katman | Belge | Katı F1 (%) | Esnek F1 (%) | Ort. Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi (%5–95) | Açıkta (<%5) | Belge Tam Karartma (≥%95) | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **S1** | 24 | 76.92 | 82.52 | 76.61 | 107/156 (%68.59) | 23 | 26 | 0/24 (%0) | 38 / 15 |
| **S2** | 24 | 67.91 | 76.12 | 64.85 | 86/156 (%55.13) | 26 | 44 | 0/24 (%0) | 36 / 11 |
| **S3** | 24 | 73.94 | 80.99 | 76.02 | 107/156 (%68.59) | 21 | 28 | 0/24 (%0) | 38 / 16 |
| **S4** | 24 | 76.76 | 80.99 | 76.21 | 107/156 (%68.59) | 24 | 25 | 0/24 (%0) | 33 / 10 |

| Kategori | GT | Varlık Recall (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi | Açıkta | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `TCKN` | 96 | 96.88 | 96.88 | 93/96 (%96.88) | 0 | 3 | 0 / 0 |
| `VKN` | 32 | 90.63 | 90.63 | 29/32 (%90.63) | 0 | 3 | 2 / 0 |
| `IBAN` | 48 | 93.75 | 93.74 | 45/48 (%93.75) | 0 | 3 | 2 / 0 |
| `CREDIT_CARD` | 32 | 96.88 | 96.88 | 31/32 (%96.88) | 0 | 1 | 0 / 0 |
| `PHONE` | 96 | 93.75 | 93.12 | 80/96 (%83.33) | 12 | 4 | 1 / 0 |
| `EMAIL` | 96 | 26.04 | 26.93 | 25/96 (%26.04) | 3 | 68 | 61 / 0 |
| `BIRTH_DATE` | 48 | 97.92 | 97.88 | 47/48 (%97.92) | 0 | 1 | 0 / 0 |
| `PERSON` | 96 | 60.42 | 45.34 | 29/96 (%30.21) | 29 | 38 | 79 / 10 |
| `ADDRESS` | 80 | 40 | 68 | 28/80 (%35) | 50 | 2 | 0 / 42 |

- **Tespit edilip kısmi kapsanan (entityMatched=true, coverage<%95) öğe sayısı:** `45` (toplam açıkta/kısmi: `217`; bunun `172` adedi kaçırılan tespit FN, `45` adedi kısmi eşleşen kutu kaynaklı).
