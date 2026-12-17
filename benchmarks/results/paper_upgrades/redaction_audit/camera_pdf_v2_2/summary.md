# Bağımsız Karartma Doğrulama Raporu (camera_pdf_v2_2)

- **Oluşturulma:** `2026-12-17T08:36:10.789Z`
- **Git Commit:** `06b4e84`
- **Bağımsız Doğrulama Araçları:** `tesseract 5.5.5`, `exiftool 13.68`, `qpdf version 12.4.3`
- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.

## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)

| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Gerçek iPhone 13 (22 Foto)** | 18 / 4 | 122 | 82.16 | 98.76 | — *(harici OCR önce/sonra)* | Önce okunabilen: 122→Sonra: 3 | 3 / 2 (%4.1) | Piksel: 22/22 (Yankı: 0) | 15/18 (%83.33) | Sıfır Tam/Herhangi Sızıntı: 15/18 (%83.33) / 13/18 (%72.22) |
| **Türkçe PDF Korpusu (16 PDF)** | 12 / 4 | 112 | 93.21 | 98.64 | **91.13** *(8 dijital PDF)* | Dijital: 61/82 (%74.39) | 3 / 2 (%4.46) | 0 (Yapısal: 16/16) | 10/12 (%83.33) | Sıfır Tam/Herhangi Sızıntı: 10/12 (%83.33) / 10/12 (%83.33) |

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
