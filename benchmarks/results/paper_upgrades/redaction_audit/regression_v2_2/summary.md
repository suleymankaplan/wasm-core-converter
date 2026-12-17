# Bağımsız Karartma Doğrulama Raporu (regression_v2_2)

- **Oluşturulma:** `2026-12-17T08:34:47.803Z`
- **Git Commit:** `06b4e84`
- **Bağımsız Doğrulama Araçları:** `tesseract 5.5.5`, `exiftool 13.68`, `qpdf version 12.4.3`
- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.

## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)

| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **WasmDoc-Synth-KVKK-Regression** | 96 / 24 | 624 | 71.35 | 96.45 | **93.44** | 571/624 (%91.51) | 21 / 5 (%4.17) | Piksel: 120/120 (Yankı: 4) | 73/96 (%76.04) | Görsel ≥%95: 66/96 (%68.75) |

## 2. WasmDoc-Synth-KVKK-Regression — Katman ve Kategori Bazlı Görsel Karartma Kapsamı

| Katman | Belge | Katı F1 (%) | Esnek F1 (%) | Ort. Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi (%5–95) | Açıkta (<%5) | Belge Tam Karartma (≥%95) | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **S1** | 24 | 74.19 | 98.71 | 98.21 | 151/156 (%96.79) | 3 | 2 | 19/24 (%79.17) | 2 / 3 |
| **S2** | 24 | 66.9 | 90.14 | 80.57 | 119/156 (%76.28) | 9 | 28 | 9/24 (%37.5) | 12 / 1 |
| **S3** | 24 | 71.01 | 97.72 | 96.43 | 148/156 (%94.87) | 3 | 5 | 17/24 (%70.83) | 6 / 1 |
| **S4** | 24 | 72.9 | 98.71 | 98.54 | 153/156 (%98.08) | 1 | 2 | 21/24 (%87.5) | 1 / 0 |

| Kategori | GT | Varlık Recall (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi | Açıkta | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `TCKN` | 96 | 96.88 | 96.88 | 93/96 (%96.88) | 0 | 3 | 0 / 0 |
| `VKN` | 32 | 90.63 | 90.63 | 29/32 (%90.63) | 0 | 3 | 2 / 0 |
| `IBAN` | 48 | 93.75 | 93.74 | 45/48 (%93.75) | 0 | 3 | 2 / 0 |
| `CREDIT_CARD` | 32 | 96.88 | 96.88 | 31/32 (%96.88) | 0 | 1 | 0 / 0 |
| `PHONE` | 96 | 93.75 | 93.12 | 80/96 (%83.33) | 12 | 4 | 1 / 0 |
| `EMAIL` | 96 | 86.46 | 87.45 | 84/96 (%87.5) | 0 | 12 | 7 / 0 |
| `BIRTH_DATE` | 48 | 97.92 | 97.88 | 47/48 (%97.92) | 0 | 1 | 0 / 0 |
| `PERSON` | 96 | 91.67 | 91.67 | 88/96 (%91.67) | 0 | 8 | 9 / 5 |
| `ADDRESS` | 80 | 97.5 | 95.89 | 74/80 (%92.5) | 4 | 2 | 0 / 0 |

- **Tespit edilip kısmi kapsanan (entityMatched=true, coverage<%95) öğe sayısı:** `16` (toplam açıkta/kısmi: `53`; bunun `37` adedi kaçırılan tespit FN, `16` adedi kısmi eşleşen kutu kaynaklı).
