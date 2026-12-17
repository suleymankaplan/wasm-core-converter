# Bağımsız Karartma Doğrulama Raporu (v2)

- **Oluşturulma:** `2026-12-17T07:17:15.137Z`
- **Git Commit:** `a476475`
- **Bağımsız Doğrulama Araçları:** `tesseract 5.5.5`, `exiftool 13.68`, `qpdf version 12.4.3`
- **Protokol:** Döngüsel olmayan, doğrudan bağımsız referans PII etiketleri (GT) ve piksel-kesin bölge kapsamı ($Coverage = |GT_{PII} \cap Mask_{redaction}| / |GT_{PII}|$) + harici OCR (tam + kısmi sızıntı) + yapısal/ikili adli denetim.

## 1. Üç Katmanlı Özet Tablo (Varlık + Görsel Kapsama + Belge Düzeyi)

| Veri Seti | Belge (+ / −) | GT PII | Katı F1 (%) | Esnek Varlık F1 (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Harici OCR Sızıntı (Tam / Kısmi) | Mekanizma Bütünlüğü Sızıntısı | Belge Tam Tespit (Esnek) | Belge Tam Karartma / Sıfır Sızıntı |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **WasmDoc-Synth-KVKK-160** | 160 / 0 | 1040 | 86.14 | 93.3 | **88.22** | 907/1040 (%87.21) | 93 / 35 (%12.31) | Piksel: 160/160 (Yankı: 12) | 79/160 (%49.38) | Görsel ≥%95: 78/160 (%48.75) |
| **Gerçek iPhone 13 (22 Foto)** | 18 / 4 | 122 | 83.26 | 95.28 | — *(harici OCR önce/sonra)* | Önce okunabilen: 122→Sonra: 17 | 17 / 1 (%14.75) | Piksel: 22/22 (Yankı: 1) | 9/18 (%50) | Sıfır Tam/Herhangi Sızıntı: 9/18 (%50) / 8/18 (%44.44) |
| **Türkçe PDF Korpusu (16 PDF)** | 12 / 4 | 112 | 94.5 | 97.25 | **89.75** *(8 dijital PDF)* | Dijital: 61/82 (%74.39) | 10 / 2 (%10.71) | 3 (Yapısal: 16/16) | 8/12 (%66.67) | Sıfır Tam/Herhangi Sızıntı: 7/12 (%58.33) / 7/12 (%58.33) |

## 2. WasmDoc-Synth-KVKK-160 — Katman ve Kategori Bazlı Görsel Karartma Kapsamı

| Katman | Belge | Katı F1 (%) | Esnek F1 (%) | Ort. Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi (%5–95) | Açıkta (<%5) | Belge Tam Karartma (≥%95) | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **S1** | 40 | 90.44 | 96.41 | 93 | 241/260 (%92.69) | 1 | 18 | 22/40 (%55) | 29 / 4 |
| **S2** | 40 | 77.46 | 85.78 | 75.37 | 192/260 (%73.85) | 5 | 63 | 16/40 (%40) | 22 / 11 |
| **S3** | 40 | 88.93 | 97.23 | 94.55 | 244/260 (%93.85) | 2 | 14 | 25/40 (%62.5) | 17 / 12 |
| **S4** | 40 | 86.94 | 93.06 | 89.95 | 230/260 (%88.46) | 10 | 20 | 15/40 (%37.5) | 25 / 8 |

| Kategori | GT | Varlık Recall (%) | Ort. Görsel Kapsama (%) | Tam Karartılmış (≥%95) | Kısmi | Açıkta | Harici OCR Sızıntı (Tam/Kısmi) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `TCKN` | 160 | 96.25 | 96.14 | 152/160 (%95) | 2 | 6 | 0 / 0 |
| `VKN` | 80 | 95 | 94.81 | 75/80 (%93.75) | 1 | 4 | 1 / 0 |
| `IBAN` | 120 | 86.67 | 86.67 | 104/120 (%86.67) | 0 | 16 | 5 / 3 |
| `CREDIT_CARD` | 40 | 95 | 94.97 | 38/40 (%95) | 0 | 2 | 1 / 0 |
| `PHONE` | 160 | 91.88 | 91.94 | 147/160 (%91.88) | 1 | 12 | 6 / 0 |
| `EMAIL` | 120 | 43.33 | 48.15 | 54/120 (%45) | 9 | 57 | 44 / 4 |
| `BIRTH_DATE` | 80 | 91.25 | 91.12 | 73/80 (%91.25) | 0 | 7 | 4 / 0 |
| `PERSON` | 160 | 95.63 | 95.62 | 153/160 (%95.63) | 0 | 7 | 32 / 26 |
| `ADDRESS` | 120 | 95.83 | 95.87 | 111/120 (%92.5) | 5 | 4 | 0 / 2 |

- **Tespit edilip kısmi kapsanan (entityMatched=true, coverage<%95) öğe sayısı:** `7` (toplam açıkta/kısmi: `133`; bunun `126` adedi kaçırılan tespit FN, `7` adedi kısmi eşleşen kutu kaynaklı).

## 3. Gerçek iPhone 13 (22 Fotoğraf) — Harici OCR Sızıntı Dökümü

| Belge | Kategori | Maskeli Değer | Varlık Tespit Edildi mi? | Önce OCR | Sonra OCR | Kök Neden | Ayrıntı |
|---|---|---|---|---|---|---|---|
| `P02_egik` | `PERSON` | `Ker***çın` | Evet | full | **full** | `partial_redaction_or_box_gap` | all 2 name tokens readable |
| `P02_egik` | `EMAIL` | `ke***@deneme.org` | Hayır (FN) | full | **full** | `missed_detection_fn` | full email (local+domain) readable |
| `P02_kirisik` | `PERSON` | `Ker***çın` | Evet | full | **full** | `partial_redaction_or_box_gap` | all 2 name tokens readable |
| `P02_kirisik` | `EMAIL` | `ke***@deneme.org` | Hayır (FN) | full | **full** | `missed_detection_fn` | full email (local+domain) readable |
| `P03_daginik` | `PERSON` | `Zey***lıç` | Hayır (FN) | full | **full** | `missed_detection_fn` | all 2 name tokens readable |
| `P03_daginik` | `IBAN` | `TR6*** 56` | Hayır (FN) | full | **full** | `missed_detection_fn` | full IBAN readable (<=2 char diff) |
| `P03_normal` | `PERSON` | `Zey***lıç` | Hayır (FN) | full | **full** | `missed_detection_fn` | all 2 name tokens readable |
| `P03_normal` | `IBAN` | `TR6*** 56` | Hayır (FN) | full | **full** | `missed_detection_fn` | full IBAN readable (<=2 char diff) |
| `P05_kirisik` | `PERSON` | `Mus***hin` | Hayır (FN) | full | **full** | `missed_detection_fn` | all 2 name tokens readable |
| `P05_normal` | `PERSON` | `Eli***lan` | Evet | full | **full** | `partial_redaction_or_box_gap` | all 2 name tokens readable |
| `P05_normal` | `EMAIL` | `el***@kurumsal-ornek.com` | Hayır (FN) | full | **full** | `missed_detection_fn` | full email (local+domain) readable |
| `P06_daginik` | `PERSON` | `Ayş***maz` | Evet | full | **full** | `partial_redaction_or_box_gap` | all 2 name tokens readable |
| `P06_daginik` | `EMAIL` | `ay***@saglik-test.org` | Hayır (FN) | full | **full** | `missed_detection_fn` | full email (local+domain) readable |
| `P07_golge` | `PERSON` | `Mur***rım` | Evet | full | **full** | `partial_redaction_or_box_gap` | all 2 name tokens readable |
| `P07_golge` | `EMAIL` | `mu***@ticaret-ornek.com.tr` | Hayır (FN) | full | **full** | `missed_detection_fn` | full email (local+domain) readable |
| `P07_normal` | `PERSON` | `Mur***rım` | Evet | full | **full** | `partial_redaction_or_box_gap` | all 2 name tokens readable |
| `P07_normal` | `EMAIL` | `mu***@ticaret-ornek.com.tr` | Hayır (FN) | full | **full** | `missed_detection_fn` | full email (local+domain) readable |
| `P10A_elde` | `TCKN` | `100***146` | Evet | full | **partial** | `partial_redaction_or_box_gap` | 6/11 consecutive TCKN digits readable |

## 4. Türkçe PDF Korpusu (16 PDF) — Harici OCR Sızıntı Dökümü

| Belge | Katman | Kategori | Maskeli Değer | Varlık Tespit | Sonra OCR | Dijital Kapsama (%) | Ayrıntı |
|---|---|---|---|---|---|---:|---|
| `T2_01_dava_dilekcesi_2s` | `T2_dijital_etiketsiz` | `PERSON` | `Emr***lıç` | Evet | **full** | 55.58 | all 2 name tokens readable |
| `T2_02_eposta_yazismasi_2s` | `T2_dijital_etiketsiz` | `PERSON` | `Cer***çın` | Evet | **partial** | 100 | partial name token(s) readable: ceren |
| `T2_02_eposta_yazismasi_2s` | `T2_dijital_etiketsiz` | `PERSON` | `Tar***lat` | Evet | **partial** | 97.54 | partial name token(s) readable: tarik |
| `T2_02_eposta_yazismasi_2s` | `T2_dijital_etiketsiz` | `VKN` | `589***763` | Hayır (FN) | **full** | 0 | 10-digit VKN readable (<=1 char diff) |
| `T2_02_eposta_yazismasi_2s` | `T2_dijital_etiketsiz` | `PERSON` | `Sin***ğan` | Hayır (FN) | **full** | 0 | all 2 name tokens readable |
| `T2_03_noter_vekaletname_3s` | `T2_dijital_etiketsiz` | `BIRTH_DATE` | `12.***981` | Hayır (FN) | **full** | 0 | full birth date readable |
| `T2_03_noter_vekaletname_3s` | `T2_dijital_etiketsiz` | `PERSON` | `Ahm***aya` | Evet | **full** | 29.86 | all 2 name tokens readable |
| `T2_03_noter_vekaletname_3s` | `T2_dijital_etiketsiz` | `PERSON` | `Mer***mir` | Evet | **full** | 41.07 | all 2 name tokens readable |
| `T3_02_tarali_dilekce_2s` | `T3_tarali_pdf_ocr` | `PERSON` | `Tol***ren` | Evet | **full** | — | all 2 name tokens readable |
| `T3_02_tarali_dilekce_2s` | `T3_tarali_pdf_ocr` | `EMAIL` | `to***@dilekce-test.org` | Hayır (FN) | **full** | — | full email (local+domain) readable |
| `T3_03_tarali_fatura_banka_2s` | `T3_tarali_pdf_ocr` | `PERSON` | `Pel***maz` | Hayır (FN) | **full** | — | all 2 name tokens readable |
| `T3_03_tarali_fatura_banka_2s` | `T3_tarali_pdf_ocr` | `EMAIL` | `pe***@banka-test.net` | Hayır (FN) | **full** | — | full email (local+domain) readable |
