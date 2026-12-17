# Bağımsız Karartma Doğrulama Raporu (pilot_c203c24)

- **Oluşturulma:** `2026-12-17T08:31:16.974Z`
- **Git Commit:** `06b4e84`
- **Bağımsız Doğrulama Araçları:** `tesseract 5.5.5`, `exiftool 13.68`, `qpdf version 12.4.3`
- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.

## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)

| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **WasmDoc-Pilot-48** | 40 / 8 | 80 | 37.33 | 80 | **86.34** | 68/80 (%85) | 10 / 1 (%13.75) | Piksel: 48/48 (Yankı: 0) | 23/40 (%57.5) | Görsel ≥%95: 28/40 (%70) |

## 2. WasmDoc-Pilot-48 — Katman ve Kategori Bazlı Görsel Karartma Kapsamı

| Katman | Belge | Katı F1 (%) | Esnek F1 (%) | Ort. Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi (%5–95) | Açıkta (<%5) | Belge Tam Karartma (≥%95) | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **S1** | 40 | 37.33 | 80 | 86.34 | 68/80 (%85) | 2 | 10 | 28/40 (%70) | 10 / 1 |

| Kategori | GT | Varlık Recall (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi | Açıkta | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `EMAIL` | 40 | 75 | 99.88 | 40/40 (%100) | 0 | 0 | 0 / 0 |
| `PERSON` | 40 | 75 | 72.8 | 28/40 (%70) | 2 | 10 | 10 / 1 |

- **Tespit edilip kısmi kapsanan (entityMatched=true, coverage<%95) öğe sayısı:** `2` (toplam açıkta/kısmi: `12`; bunun `10` adedi kaçırılan tespit FN, `2` adedi kısmi eşleşen kutu kaynaklı).
