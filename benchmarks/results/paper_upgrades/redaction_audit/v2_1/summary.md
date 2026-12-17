# Bağımsız Karartma Doğrulama Raporu (v2_1)

- **Oluşturulma:** `2026-12-17T07:28:17.654Z`
- **Git Commit:** `9d7e2bd`
- **Bağımsız Doğrulama Araçları:** `tesseract 5.5.5`, `exiftool 13.68`, `qpdf version 12.4.3`
- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.

## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)

| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **WasmDoc-Synth-KVKK-160** | 160 / 0 | 1040 | 84.16 | 95.25 | **92.32** | 950/1040 (%91.35) | 38 / 12 (%4.81) | Piksel: 160/160 (Yankı: 3) | 115/160 (%71.88) | Görsel ≥%95: 114/160 (%71.25) |
| **Gerçek iPhone 13 (22 Foto)** | 18 / 4 | 122 | 82.16 | 98.76 | — *(harici OCR önce/sonra)* | Önce okunabilen: 122→Sonra: 3 | 3 / 2 (%4.1) | Piksel: 22/22 (Yankı: 0) | 15/18 (%83.33) | Sıfır Tam/Herhangi Sızıntı: 15/18 (%83.33) / 13/18 (%72.22) |
| **Türkçe PDF Korpusu (16 PDF)** | 12 / 4 | 112 | 93.21 | 98.64 | **91.13** *(8 dijital PDF)* | Dijital: 61/82 (%74.39) | 3 / 2 (%4.46) | 0 (Yapısal: 16/16) | 10/12 (%83.33) | Sıfır Tam/Herhangi Sızıntı: 10/12 (%83.33) / 10/12 (%83.33) |

## 2. WasmDoc-Synth-KVKK-160 — Katman ve Kategori Bazlı Görsel Karartma Kapsamı

| Katman | Belge | Katı F1 (%) | Esnek F1 (%) | Ort. Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi (%5–95) | Açıkta (<%5) | Belge Tam Karartma (≥%95) | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **S1** | 40 | 88.33 | 98.83 | 97.61 | 253/260 (%97.31) | 1 | 6 | 33/40 (%82.5) | 9 / 1 |
| **S2** | 40 | 75.8 | 87.79 | 79.15 | 201/260 (%77.31) | 6 | 53 | 21/40 (%52.5) | 9 / 6 |
| **S3** | 40 | 86.87 | 99.61 | 99.17 | 256/260 (%98.46) | 2 | 2 | 36/40 (%90) | 3 / 2 |
| **S4** | 40 | 84.86 | 94.02 | 93.36 | 240/260 (%92.31) | 5 | 15 | 24/40 (%60) | 17 / 3 |

| Kategori | GT | Varlık Recall (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi | Açıkta | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `TCKN` | 160 | 96.25 | 96.14 | 152/160 (%95) | 2 | 6 | 0 / 0 |
| `VKN` | 80 | 95 | 94.81 | 75/80 (%93.75) | 1 | 4 | 1 / 0 |
| `IBAN` | 120 | 86.67 | 86.67 | 104/120 (%86.67) | 0 | 16 | 4 / 3 |
| `CREDIT_CARD` | 40 | 95 | 94.97 | 38/40 (%95) | 0 | 2 | 1 / 0 |
| `PHONE` | 160 | 91.88 | 91.96 | 147/160 (%91.88) | 1 | 12 | 5 / 1 |
| `EMAIL` | 120 | 77.5 | 83.69 | 97/120 (%80.83) | 5 | 18 | 10 / 1 |
| `BIRTH_DATE` | 80 | 91.25 | 91.12 | 73/80 (%91.25) | 0 | 7 | 4 / 0 |
| `PERSON` | 160 | 95.63 | 95.62 | 153/160 (%95.63) | 0 | 7 | 13 / 5 |
| `ADDRESS` | 120 | 95.83 | 95.87 | 111/120 (%92.5) | 5 | 4 | 0 / 2 |

- **Tespit edilip kısmi kapsanan (entityMatched=true, coverage<%95) öğe sayısı:** `7` (toplam açıkta/kısmi: `90`; bunun `83` adedi kaçırılan tespit FN, `7` adedi kısmi eşleşen kutu kaynaklı).

## 3. Gerçek iPhone 13 (22 Fotoğraf) — Harici OCR Sızıntı Dökümü

| Belge | Kategori | Maskeli Değer | Varlık Tespit Edildi mi? | Önce OCR | Sonra OCR | Kök Neden | Ayrıntı |
|---|---|---|---|---|---|---|---|
| `P03_daginik` | `IBAN` | `TR6*** 56` | Hayır (FN) | full | **full** | `missed_detection_fn` | full IBAN readable (<=2 char diff) |
| `P03_normal` | `IBAN` | `TR6*** 56` | Hayır (FN) | full | **full** | `missed_detection_fn` | full IBAN readable (<=2 char diff) |
| `P05_kirisik` | `PERSON` | `Mus***hin` | Hayır (FN) | full | **full** | `missed_detection_fn` | all 2 name tokens readable |
| `P05_normal` | `PERSON` | `Eli***lan` | Evet | full | **partial** | `partial_redaction_or_box_gap` | partial name token(s) readable: elif |
| `P10A_elde` | `TCKN` | `100***146` | Evet | full | **partial** | `partial_redaction_or_box_gap` | 6/11 consecutive TCKN digits readable |

## 4. Türkçe PDF Korpusu (16 PDF) — Harici OCR Sızıntı Dökümü

| Belge | Katman | Kategori | Maskeli Değer | Varlık Tespit | Sonra OCR | Dijital Kapsama (%) | Ayrıntı |
|---|---|---|---|---|---|---:|---|
| `T2_02_eposta_yazismasi_2s` | `T2_dijital_etiketsiz` | `PERSON` | `Cer***çın` | Evet | **partial** | 100 | partial name token(s) readable: ceren |
| `T2_02_eposta_yazismasi_2s` | `T2_dijital_etiketsiz` | `PERSON` | `Tar***lat` | Evet | **partial** | 97.54 | partial name token(s) readable: tarik |
| `T2_02_eposta_yazismasi_2s` | `T2_dijital_etiketsiz` | `VKN` | `589***763` | Hayır (FN) | **full** | 0 | 10-digit VKN readable (<=1 char diff) |
| `T2_02_eposta_yazismasi_2s` | `T2_dijital_etiketsiz` | `PERSON` | `Sin***ğan` | Hayır (FN) | **full** | 0 | all 2 name tokens readable |
| `T2_03_noter_vekaletname_3s` | `T2_dijital_etiketsiz` | `BIRTH_DATE` | `12.***981` | Hayır (FN) | **full** | 0 | full birth date readable |
