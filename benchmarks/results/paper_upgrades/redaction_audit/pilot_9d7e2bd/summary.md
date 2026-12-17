# Bağımsız Karartma Doğrulama Raporu (pilot_9d7e2bd)

- **Oluşturulma:** `2026-12-17T08:30:54.609Z`
- **Git Commit:** `06b4e84`
- **Bağımsız Doğrulama Araçları:** `tesseract 5.5.5`, `exiftool 13.68`, `qpdf version 12.4.3`
- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.

## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)

| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **WasmDoc-Pilot-48** | 40 / 8 | 80 | 0 | 43.71 | **68.09** | 40/80 (%50) | 13 / 15 (%35) | Piksel: 48/48 (Yankı: 0) | 2/40 (%5) | Görsel ≥%95: 0/40 (%0) |

## 2. WasmDoc-Pilot-48 — Katman ve Kategori Bazlı Görsel Karartma Kapsamı

| Katman | Belge | Katı F1 (%) | Esnek F1 (%) | Ort. Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi (%5–95) | Açıkta (<%5) | Belge Tam Karartma (≥%95) | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **S1** | 40 | 0 | 43.71 | 68.09 | 40/80 (%50) | 27 | 13 | 0/40 (%0) | 13 / 15 |

| Kategori | GT | Varlık Recall (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi | Açıkta | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `EMAIL` | 40 | 75 | 99.88 | 40/40 (%100) | 0 | 0 | 0 / 0 |
| `PERSON` | 40 | 7.5 | 36.3 | 0/40 (%0) | 27 | 13 | 13 / 15 |

- **Tespit edilip kısmi kapsanan (entityMatched=true, coverage<%95) öğe sayısı:** `3` (toplam açıkta/kısmi: `40`; bunun `37` adedi kaçırılan tespit FN, `3` adedi kısmi eşleşen kutu kaynaklı).
