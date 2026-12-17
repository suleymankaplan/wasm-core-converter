# Bağımsız Karartma Doğrulama Raporu (holdout_v2_1)

- **Oluşturulma:** `2026-12-17T07:33:39.181Z`
- **Git Commit:** `135f7b9`
- **Bağımsız Doğrulama Araçları:** `tesseract 5.5.5`, `exiftool 13.68`, `qpdf version 12.4.3`
- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.

## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)

| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **WasmDoc-Synth-KVKK-Holdout** | 96 / 24 | 624 | 69.15 | 94.29 | **92.14** | 557/624 (%89.26) | 24 / 14 (%6.09) | Piksel: 120/120 (Yankı: 5) | 61/96 (%63.54) | Görsel ≥%95: 54/96 (%56.25) |

## 2. WasmDoc-Synth-KVKK-Holdout — Katman ve Kategori Bazlı Görsel Karartma Kapsamı

| Katman | Belge | Katı F1 (%) | Esnek F1 (%) | Ort. Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi (%5–95) | Açıkta (<%5) | Belge Tam Karartma (≥%95) | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **S1** | 24 | 71.84 | 96.44 | 96.53 | 147/156 (%94.23) | 6 | 3 | 16/24 (%66.67) | 4 / 4 |
| **S2** | 24 | 65.49 | 88.73 | 80.06 | 117/156 (%75) | 11 | 28 | 8/24 (%33.33) | 12 / 2 |
| **S3** | 24 | 68.63 | 95.42 | 94.8 | 144/156 (%92.31) | 6 | 6 | 13/24 (%54.17) | 7 / 4 |
| **S4** | 24 | 70.32 | 96.13 | 97.15 | 149/156 (%95.51) | 5 | 2 | 17/24 (%70.83) | 1 / 4 |

| Kategori | GT | Varlık Recall (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi | Açıkta | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `TCKN` | 96 | 96.88 | 96.88 | 93/96 (%96.88) | 0 | 3 | 0 / 0 |
| `VKN` | 32 | 90.63 | 90.63 | 29/32 (%90.63) | 0 | 3 | 2 / 0 |
| `IBAN` | 48 | 93.75 | 93.74 | 45/48 (%93.75) | 0 | 3 | 2 / 0 |
| `CREDIT_CARD` | 32 | 96.88 | 96.88 | 31/32 (%96.88) | 0 | 1 | 0 / 0 |
| `PHONE` | 96 | 93.75 | 93.12 | 80/96 (%83.33) | 12 | 4 | 1 / 0 |
| `EMAIL` | 96 | 86.46 | 87.45 | 84/96 (%87.5) | 0 | 12 | 7 / 0 |
| `BIRTH_DATE` | 48 | 97.92 | 97.88 | 47/48 (%97.92) | 0 | 1 | 0 / 0 |
| `PERSON` | 96 | 77.08 | 83.22 | 74/96 (%77.08) | 12 | 10 | 12 / 14 |
| `ADDRESS` | 80 | 97.5 | 95.89 | 74/80 (%92.5) | 4 | 2 | 0 / 0 |

- **Tespit edilip kısmi kapsanan (entityMatched=true, coverage<%95) öğe sayısı:** `16` (toplam açıkta/kısmi: `67`; bunun `51` adedi kaçırılan tespit FN, `16` adedi kısmi eşleşen kutu kaynaklı).
