# WasmDoc v2.3 Geliştirme ve Doğrulama Raporu

> **Sürüm Adayı Kimliği**: `7f6c8c33080aadf67838abe51629556a8e5bdcc2`  
> **Dondurulmuş `src` Ağaç Kimliği**: `d108711ea6f0368701ca9a84625969ef5a18e762`  
> **Referans v2.2 Commit / `src` Ağaç**: `c203c24f0acca9a5d3b5be7ed952ad458597b180` / `21236d2c4571fb9e316f509a221df9c6d5fe0852`  
> **Yerel Başlangıç Commit (`main`)**: `59baa768784a00a8f17c951fc9318986e1e9ced6`  
> **Tarih**: 2026-12-25  
> **Ürün Yaması**: [engine.patch](engine.patch) (`85 941` bayt, yalnızca `src/`)  
> **Dondurma Manifesti**: [FREEZE.json](FREEZE.json)  
> **Deney Protokolü**: [PROTOCOL.md](PROTOCOL.md)

---

## 1. Yönetici Özeti ve Nesnel Hazırlık Değerlendirmesi

WasmDoc v2.3 sürüm adayı, sıfır harici API ve tamamen tarayıcı içi çalışma ilkesini koruyarak Türkçe belgelerde (dijital metin katmanlı PDF ve temiz/taranmış görüntü) kişisel veri tespiti ve gerçek piksel karartma kapsamını büyük ölçüde artırmış, negatif kontrol yanlış pozitiflerini hem geliştirme (**DEV**) hem de tek seferlik iç kontrol (**INTERNAL_LOCKED**) bölümlerinde **`%0` (0/20 ve 0/10)** düzeyine indirmiştir.

**Nesnel Hazırlık Hükmü — `KOŞULLU ADAY` (İlerleme Doğrulandı, Açık Bilinen Sınırlamalar Var)**:
- **Güçlü kazanımlar (Track B, uçtan uca gerçek Chrome)**:
  - **DEV (90 temiz belge, 790 fiziksel geçiş)**: `DocCov95` `%22.86 → %77.14` (`+54.28 yp`, aile-düzeyi eşli bootstrap %95 GA: `[+28.57, +80.00]`), `OccCov95` `%71.27 → %94.56`, `OverRedactAreaPct` `%0.0399 → %0.0048`, `NegFP` `5/20 → 0/20`, `RelaxedMicro` **TP=762 / FP=0 / FN=28 (`P=%100.00`, `F1=%98.20`)**.
  - **INTERNAL_LOCKED (50 temiz belge, 360 fiziksel geçiş — tek seferlik, hiç görülmemiş 5 şablon ailesi)**: `DocCov95` `%15.00 → %57.50` (`+42.50 yp`, %95 GA: `[-10.00, +80.00]`, `n=4` pozitif aile), `OccCov95` `%75.83 → %93.89` (aile ort. `+19.81 yp`, %95 GA: `[+0.68, +42.93]`), `OverRedactAreaPct` `%0.0459 → %0.0103`, `NegFP` `3/10 → 0/10`, `RelaxedMicro` **TP=344 / FP=0 / FN=16 (`P=%100.00`, `F1=%97.73`)**.
- **Açık eksiklikler ve neden "kesin hazır" ilan edilmediği**:
  1. `INTERNAL_LOCKED` tek seferlik koşusu, dondurulmuş kodda iki genel hata ortaya çıkarmıştır (sonuca bakılarak kod **değiştirilmemiştir**): (a) `NON_PERSON_TERM_FOLDED_REGEX` içinde kelime sınırsız `bilgi` alt dizgesi **`Bilgin`** soyadını (`Tuğçe Bilgin`, `Defne Bilgin`) eledi; (b) `lock_prose_petition_correspondence` ailesinde 4 `ADDRESS` geçişi kaçırıldı/kesildi (`%60 → %20`, PDF `%80 → %20`).
  2. `EMAIL` kategorisinde Tesseract OCR kaynaklı `@` glif bozulmaları (`©`, `(D`, `(Ö`, `€`) literal eşitlik arayan **Katı (Strict)** eşleştirmede FP sayıldığı için Katı F1 her iki bölümde düşmüştür (DEV `-5.91 yp`, LOCKED `-5.05 yp`); oysa **Esnek (Relaxed)** Kesinlik her iki bölümde **`%100.00`**'dir (DEV F1 `%97.54`, LOCKED F1 `%98.99`).
  3. `INTERNAL_LOCKED` yalnızca **sentetik** bir iç kontroldür ve `n=4` pozitif şablon ailesi içerir; **dış doğrulama yerine geçmez**. WP9 bu oturumda **hiçbir koşulda çalıştırılmamıştır**.
  4. Ölçütler teknik göstergelerdir; tek başına **hukuki anonimlik garantisi değildir**.

---

## 2. Ana Karşılaştırma Tabloları (v2.2 vs Dondurulmuş v2.3)

### 2.1 DEV Bölümü (9 Aile: 7 Pozitif, 2 Negatif; 45 PDF + 45 Temiz PNG + 18 Bozulmuş Kopya)

| Koşu / Modalite | `DocCov95` | `DocCov100` | `DocInkCov95` | `OccCov95` | `OverRedact` (%) | `NegFP` (belge) | Strict P / R / F1 (%) | Relaxed P / R / F1 (%) | CLI Sızıntı (Tam/Kısmi) | PDF Artık (krk) | Soğuk / Sıcak Med / p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| v2.2 B — PDF | 34.29% | 22.86% | 34.29% | 83.04% | 0.0632 | 5/10 | 95.59 / 82.28 / 88.44 | 98.53 / 84.81 / 91.16 | 23 / 10 | 0 | 197.16 / 117.09 / 128.92 |
| v2.3 A — PDF (sabit OCR) | 97.14% | 68.57% | — | — | — | 0/10 | — | — | — | 0 | — |
| **v2.3 B — PDF** | **97.14%** | **71.43%** | **97.14%** | **99.49%** | **0.0005** | **0/10** | **100 / 100 / 100** | **100 / 100 / 100** | **0 / 0** | **0** | 196.28 / 115.57 / 126.65 |
| v2.2 B — Temiz PNG | 11.43% | 0.00% | 14.29% | 59.49% | 0.0166 | 0/10 | 84.34 / 53.16 / 65.22 | 99.60 / 62.78 / 77.02 | 90 / 10 | 0 | 806.57 / 504.98 / 894.07 |
| v2.3 A — Temiz PNG (sabit OCR) | 42.86% | 0.00% | — | — | — | 0/10 | — | — | — | 0 | — |
| **v2.3 B — Temiz PNG** | **57.14%** | 0.00% | **74.29%** | **89.62%** | **0.0090** | **0/10** | 83.82 / 77.97 / 80.84 | **100 / 92.91 / 96.33** | **29 / 2** | 0 | 777.13 / 531.52 / 928.93 |
| v2.2 B — **Birleşik Temiz** | 22.86% | 11.43% | 24.29% | 71.27% | 0.0399 | 5/20 | 90.83 / 67.72 / 77.59 | 98.98 / 73.80 / 84.55 | 113 / 20 | 0 | 197.16 / 201.52* / 838.41 |
| v2.3 A — **Birleşik Temiz** | 70.00% | 34.29% | — | 84.30% | 0.0091 | 0/20 | 92.65 / 79.75 / 85.71 | 99.56 / 85.70 / 92.11 | — | 0 | — |
| **v2.3 B — Birleşik Temiz** | **77.14%** | **34.29%** | **85.71%** | **94.56%** | **0.0048** | **0/20** | **92.26 / 88.99 / 90.59** | **100 / 96.46 / 98.20** | **29 / 2** | **0** | 196.28 / 385.72* / — |
| v2.2 B — Bozulmuş (18, ayrı) | 0.00% | 0.00% | 0.00% | 46.54% | 0.0329 | 1/4 | F1: 57.14 | F1: 65.55 | Ölçülmedi | — | 798.34 / 453.93 / 1007.03 |
| **v2.3 B — Bozulmuş (18, ayrı)** | **7.14%** | 0.00% | — | **54.72%** | 0.1228 | **0/4** | F1: **61.29** | F1: **71.77** | Ölçülmedi | — | 736.15 / 502.03 / 978.07 |

*\*Not: Birleşik temiz `warmMedianMs` çift modlu (bimodal) dağılımdır (~116 ms PDF vs ~532 ms PNG). Gerçek modalite bazlı farklar: PDF **`-1.30%`**, temiz PNG **`+5.26%`**, bozulmuş kopyalar **`+10.60%`**. DEV `v23_dev_A` koşusunda `--skip-cli-ocr` kullanılmıştır.*

### 2.2 `INTERNAL_LOCKED` Bölümü — Tek Seferlik (5 Görülmemiş Aile: 4 Pozitif, 1 Negatif; 25 PDF + 25 Temiz PNG + 10 Bozulmuş Kopya)

| Koşu / Modalite | `DocCov95` | `DocCov100` | `DocInkCov95` | `OccCov95` | `OverRedact` (%) | `NegFP` (belge / adet) | Strict P / R / F1 (%) | Relaxed P / R / F1 (%) | CLI Sızıntı (Tam/Kısmi) | PDF Artık (krk) | Soğuk / Sıcak Med / p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| v2.2 B — PDF | 20.00% | 0.00% | 15.00% | 88.33% | 0.0864 | 3/5 (3) | 95.09 / 86.11 / 90.38 | 98.16 / 88.89 / 93.29 | 20 / 0 | 0 | 192.72 / 118.98 / 130.14 |
| v2.3 A — PDF (sabit OCR) | 70.00% | 25.00% | 65.00% | 96.11% | 0.0014 | 0/5 (0) | 99.43 / 96.67 / 98.03 | 100.00 / 97.22 / 98.59 | 5 / 0 | 0 | 149.65 / 84.56 / 96.10 |
| **v2.3 B — PDF** | **70.00%** | **25.00%** | **65.00%** | **96.11%** | **0.0014** | **0/5 (0)** | **99.43 / 96.67 / 98.03** | **100.00 / 97.22 / 98.59** | **5 / 0** | **0** | 179.43 / 114.12 / 130.58 |
| v2.2 B — Temiz PNG | 10.00% | 0.00% | 10.00% | 63.33% | 0.0054 | 0/5 (0) | 80.70 / 51.11 / 62.59 | 100.00 / 63.33 / 77.55 | 24 / 2 | 0 | 772.56 / 448.39 / 650.78 |
| v2.3 A — Temiz PNG (sabit OCR) | 25.00% | 0.00% | 25.00% | 66.67% | 0.0054 | 0/5 (0) | 81.15 / 55.00 / 65.56 | 100.00 / 67.78 / 80.79 | 20 / 2 | 0 | 48.59† / 17.41† / 33.23† |
| **v2.3 B — Temiz PNG** | **45.00%** | 0.00% | **45.00%** | **91.67%** | 0.0192 | **0/5 (0)** | 81.07 / 76.11 / 78.51 | **100.00 / 93.89 / 96.85** | **10 / 0** | 0 | 665.30 / 452.93 / 650.98 |
| v2.2 B — **Birleşik Temiz** | 15.00% | 0.00% | 12.50% | 75.83% | 0.0459 | 3/10 (3) | 89.17 / 68.61 / 77.55 | 98.92 / 76.11 / 86.03 | 44 / 2 | 0 | 192.72 / 195.44* / 640.42 |
| v2.3 A — **Birleşik Temiz** | 47.50% | 12.50% | 45.00% | 81.39% | 0.0034 | 0/10 (0) | 91.92 / 75.83 / 83.11 | 100.00 / 82.50 / 90.41 | 25 / 2 | 0 | 149.65 / 68.67† / 92.51† |
| **v2.3 B — Birleşik Temiz** | **57.50%** | **12.50%** | **55.00%** | **93.89%** | **0.0103** | **0/10 (0)** | **90.41 / 86.39 / 88.35** | **100.00 / 95.56 / 97.73** | **15 / 0** | **0** | 179.43 / 222.52* / 641.14 |
| v2.2 B — Bozulmuş (10, ayrı) | 12.50% | 0.00% | 12.50% | 44.44% | 0.1151 | 0/2 (0) | 78.79 / 36.11 / 49.52 | 100.00 / 45.83 / 62.86 | Ölçülmedi | — | 274.36 / 531.41 / 644.80 |
| **v2.3 B — Bozulmuş (10, ayrı)** | 12.50% | 0.00% | 12.50% | **45.83%** | **0.0051** | **0/2 (0)** | 77.78 / 38.89 / 51.85 | **100.00 / 50.00 / 66.67** | Ölçülmedi | — | 280.21 / **494.84** / 634.00 |

*†Hat A dondurulmuş OCR JSON okuduğundan Tesseract süresini içermez; uçtan uca gecikme karşılaştırması yalnızca Hat B üzerinden yapılmalıdır.*

### 2.3 Eski Sentetik Metin Regresyon Setleri (Geliştirme İçi)

| Veri Seti | Belge (Negatif) | v2.2 TP/FP/FN (F1) | v2.3 TP/FP/FN (F1) | v2.3 NegFP |
|---|---|---|---|---|
| `legacy_synth_kvkk` (`seed=20261216`) | 160 (0) | 1040 / 0 / 0 (100.00%) | 1040 / 0 / 0 (100.00%) | N/A |
| `legacy_holdout_kvkk` (`seed=20261220`) | 120 (24) | 590 / 32 / 34 (94.70%) | **606 / 16 / 18 (97.27%, +2.57 yp)** | **0/24** |

---

## 3. Kategori Bazında Katı (Strict) ve Esnek (Relaxed) Sonuçlar (Track B, Birleşik Temiz)

### 3.1 DEV Bölümü (`N_gt = 790`)

| Kategori | `N_gt` | v2.2 Strict TP/FP/FN (P/R/F1) | v2.3 Strict TP/FP/FN (P/R/F1) | v2.2→v2.3 Relaxed F1 (v2.3 `P_rel`) |
|---|---|---|---|---|
| `TCKN` | 124 | 119/0/5 (100 / 95.97 / 97.94) | **124/0/0 (100 / 100 / 100)** | 97.94 → **100.00** (100.00) |
| `IBAN` | 60 | 52/2/8 (96.30 / 86.67 / 91.23) | **58/2/2 (96.67 / 96.67 / 96.67)** | 94.74 → **100.00** (100.00) |
| `CREDIT_CARD` | 40 | 35/0/5 (100 / 87.50 / 93.33) | **40/0/0 (100 / 100 / 100)** | 93.33 → **100.00** (100.00) |
| `PHONE` | 114 | 104/0/10 (100 / 91.23 / 95.41) | **114/0/0 (100 / 100 / 100)** | 95.41 → **100.00** (100.00) |
| `EMAIL` | 104 | 52/26/52 (66.67 / 50.00 / 57.14) | 52/47/52 (52.53 / 50.00 / 51.23)* | 85.71 → **97.54** (100.00) |
| `VKN` | 40 | 31/0/9 (100 / 77.50 / 87.32) | **39/0/1 (100 / 97.50 / 98.73)** | 87.32 → **98.73** (100.00) |
| `PERSON` | 174 | 92/1/82 (98.92 / 52.87 / 68.91) | **153/0/21 (100 / 87.93 / 93.58)** | 68.91 → **93.58** (100.00) |
| `ADDRESS` | 60 | 35/25/25 (58.33 / 58.33 / 58.33) | **50/10/10 (83.33 / 83.33 / 83.33)** | 91.67 → **100.00** (100.00) |
| `BIRTH_DATE` | 74 | 15/0/59 (100 / 20.27 / 33.71) | **73/0/1 (100 / 98.65 / 99.32)** | 33.71 → **99.32** (100.00) |

### 3.2 `INTERNAL_LOCKED` Bölümü (`N_gt = 360`)

| Kategori | `N_gt` | v2.2 Strict TP/FP/FN (F1) | v2.3 Strict TP/FP/FN (F1) | v2.2→v2.3 Relaxed F1 (v2.3 `P_rel`) |
|---|---|---|---|---|
| `TCKN` | 50 | 45/0/5 (94.74) | **50/0/0 (100.00)** | 94.74 → **100.00** (100.00) |
| `IBAN` | 40 | 30/2/10 (83.33) | **38/2/2 (95.00)** | 88.89 → **100.00** (100.00) |
| `CREDIT_CARD` | 20 | 20/0/0 (100.00) | **20/0/0 (100.00)** | 100.00 → **100.00** (100.00) |
| `PHONE` | 50 | 38/0/12 (86.36) | **50/0/0 (100.00)** | 86.36 → **100.00** (100.00) |
| `EMAIL` | 50 | 25/15/25 (55.56) | 25/24/25 (50.51)* | 88.89 → **98.99** (100.00) |
| `VKN` | 20 | 15/0/5 (85.71) | **20/0/0 (100.00)** | 85.71 → **100.00** (100.00) |
| `PERSON` | 80 | 40/0/40 (66.67) | **71/0/9 (94.04)** | 66.67 → **94.04** (100.00) |
| `ADDRESS` | 30 | 15/13/15 (51.72) | 17/7/13 (62.96) | 86.21 → 88.89 (100.00) |
| `BIRTH_DATE` | 20 | 19/0/1 (97.44) | **20/0/0 (100.00)** | 97.44 → **100.00** (100.00) |

*\*`EMAIL` Strict F1 düşüşü, görüntü OCR çıktısındaki bozulmuş `@` gliflerinin M4 tarafından gerçekçi biçimde yakalanmasından kaynaklanmaktadır (literal `'@'` eşitliği yok → Strict FP, ancak `P_rel = %100.00` ve gerçek piksel sızıntısı önleniyor). Dijital PDF'te `EMAIL` Strict F1 her iki bölümde `%100.00`'dür.*

---

## 4. Şablon Ailesi Bazında Eşleştirilmiş Farklar ve Bootstrap %95 Güven Aralıkları

Aile düzeyinde eşleştirilmiş bootstrap: `seed = 20261225`, `B = 5000`. **Sonlu örneklem uyarısı**: DEV'de yalnızca `n = 7`, `INTERNAL_LOCKED`'da yalnızca `n = 4` pozitif aile vardır; güven aralıkları bu küçük aile sayısına bağlı belirsizliği yansıtır.

### 4.1 DEV Pozitif ve Negatif Aileler (Track B, Birleşik Temiz)

| Aile | v2.2 `DocCov95` | v2.3 `DocCov95` | Δ (yp) | v2.2→v2.3 `OccCov95` | NegFP |
|---|---|---|---|---|---|
| `dev_form_stacked_kv` | 0.00% | 70.00% | +70.00 | 57.50% → 96.25% | — |
| `dev_form_twocol_dense` | 80.00% | 90.00% | +10.00 | 97.78% → 98.89% | — |
| `dev_invoice_mixed` | 60.00% | 80.00% | +20.00 | 92.50% → 97.50% | — |
| `dev_prose_contract_mp` | 20.00% | 40.00% | +20.00 | 80.00% → 85.50% | — |
| `dev_prose_medical_letter` | 0.00% | 100.00% | +100.00 | 85.00% → 100.00% | — |
| `dev_table_kv_grid` | 0.00% | 100.00% | +100.00 | 44.44% → 100.00% | — |
| `dev_table_roster` | 0.00% | 60.00% | +60.00 | 51.18% → 95.29% | — |
| `dev_form_empty_control` (neg) | — | — | — | — | 5/10 → **0/10** |
| `dev_prose_decoy_control` (neg) | — | — | — | — | 0/10 → **0/10** |

**DEV Bootstrap %95 GA (`n=7`)**:
- Track B Birleşik: `DocCov95` ort. `+54.29 yp` `[+28.57, +80.00]`, `OccCov95` `+23.58 yp` `[+9.10, +38.70]`, `OverRedact` `-0.04 yp` `[-0.09, 0.00]`.
- Track B PDF: `DocCov95` `+62.86 yp` `[+28.57, +91.43]`. Track B Temiz PNG: `DocCov95` `+45.71 yp` `[+20.00, +74.29]`.
- Track A Birleşik: `DocCov95` `+47.14 yp` `[+28.57, +68.57]`.

### 4.2 `INTERNAL_LOCKED` Aileler (Track B, Birleşik Temiz)

| Aile | v2.2 `DocCov95` | v2.3 `DocCov95` | Δ (yp) | PDF v2.2→v2.3 | PNG v2.2→v2.3 | `OccCov95` | NegFP |
|---|---|---|---|---|---|---|---|
| `lock_form_boxed_application` | 0.00% | **80.00%** | +80.00 | 0% → 80% | 0% → 80% | 88.89% → 97.78% | — |
| `lock_prose_petition_correspondence` | 60.00% | **20.00%** | **-40.00** | 80% → 20% | 40% → 20% | 95.56% → 88.89% | — |
| `lock_table_kv_delivery` | 0.00% | **80.00%** | +80.00 | 0% → 80% | 0% → 80% | 42.86% → 97.14% | — |
| `lock_table_payroll_mp` | 0.00% | **50.00%** | +50.00 | 0% → **100%** | 0% → 0% | 70.00% → 92.73% | — |
| `lock_negative_controls` (neg) | — | — | — | — | — | — | 3/10 → **0/10** |

**`INTERNAL_LOCKED` Bootstrap %95 GA (`n=4`)**:
- Track B Birleşik: `DocCov95` ort. `+42.50 yp` `[-10.00, +80.00]`, `OccCov95` `+19.81 yp` `[+0.68, +42.93]`, `OverRedact` `-0.04 yp` `[-0.12, +0.01]`.
- Track B PDF: `DocCov95` `+50.00 yp` `[-25.00, +95.00]`. Track B Temiz PNG: `DocCov95` `+35.00 yp` `[-10.00, +80.00]`.
- Track A Birleşik: `DocCov95` `+32.50 yp` `[-17.50, +70.00]`, `OccCov95` `+5.17 yp` `[-2.78, +10.98]`.

---

## 5. Bileşen Katkıları (DEV Leave-One-Out Ablasyon)

Tüm farklar **`FULL − DEVRE_DIŞI`** yönündedir (pozitif = bileşen iyileştirdi).

| Bileşen (Hat) | Δ `DocCov95` (Birleşik / PDF / PNG) | Δ `OccCov95` | Δ `NegFP` (belge / adet) | Δ `OverRedact` | Δ Strict F1 / TP | Δ `warmMed` (ms) | Karar |
|---|---|---|---|---|---|---|---|
| **M1** Boş form & adres sınırı (A) | **+10.00 / +14.28 / +5.72** | +1.14 | **-5 / -8** | **-0.0361** | +1.81 / +10 | +0.43 | **TUT** |
| **M2** Türkçe büyük/küçük harf yayılımı (A) | **+2.86 / +5.71 / 0.00** | +1.01 | 0 / 0 | 0.0000 | +0.62 / +8 | +10.55 | **TUT** |
| **M3** Mekânsal KV/çizelge/kutu çıkarımı (A) | **+38.57 / +57.14 / +20.00** | +8.86 | 0 / 0 | +0.0046 | +5.34 / +69 | +11.32 | **TUT** |
| **M4** OCR-dayanıklı e-posta/tel/VKN (A) | **+8.57 / 0.00 / +17.15** | +1.89 | 0 / 0 | +0.0006 | +0.27 / +8 (Rel PNG +2.46) | +9.82 | **TUT** |
| **M5 `psm='auto'`** (B, `-M5_all` vs `-M5_fallback`) | **+14.28 (PNG)** | **+20.25 (PNG)** | **-1 (Deg)** | -0.0086 (PNG) | **+11.53 / +72 (PNG)** | +8.73 (PNG) | **TUT** |
| **M5 `enableAdaptivePsmFallback`** (B, budama öncesi) | 0.00 (PNG) / 0.00 (Deg) | 0.00 / 0.00 | 0 / 0 | +0.0012 (Deg) | -0.25 (Deg, +1 FP) | **+65.66 (Deg)** | **ÇIKARILDI (`2a82ebf`)** |
| **M6 `enableM6FontMetrics`** (B, budama öncesi) | 0.00 (PDF) | 0.00 (PDF) | 0 / 0 | 0.0000 | 0.00 / 0 | +3.03 (PDF) | **ÇIKARILDI (`2a82ebf`)** |

*Not: `M6` geometri dalı kaldırılırken başlangıçtaki ESLint `no-control-regex` hatasını `eslint-disable` olmadan düzelten `isCorruptedCmapCode(code)` kontrolü korunmuştur. Budama sonrası `no_M5_fallback_trackB` tam eşitlik (`0.00` fark) verdi; `no_M6_trackB` yalnızca `DocCov100` sınır yuvarlamasında `-2.86 yp` gösterdi (`DocCov95`, `OccCov95`, `Strict F1`, `OverRedact` farkı `0.00`).*

---

## 6. Paket Boyutu, Bellek, Ağ Denetimi ve Gerçek Tarayıcı UI Doğrulaması

- **Üretim Derleme Boyutu** (`vite build`, `521 ms` / temiz kurulum `835 ms`):
  - `ocrEngine`: `28.19 kB` → **`29.28 kB`** (gzip `10.77 kB`, `+1.09 kB`)
  - `DocumentStudio`: `99.24 kB` → **`114.40 kB`** (gzip `33.96 kB`, `+15.16 kB`)
  - Toplam ham JS artışı: **`+16.25 kB`** (`<= +50 KB` eşiği altında). PWA precache: 35 girdi (`3891.99 KiB`).
- **JS Heap Gözlemleri** (`INTERNAL_LOCKED`, `performance.memory.usedJSHeapSize`, mutlak RSS değildir):
  - PDF: v2.2 `16.38–23.89 MB` (final `23.85 MB`) vs v2.3 `16.78–24.21 MB` (final `24.21 MB`).
  - Temiz PNG: v2.2 `15.05–24.65 MB` (final `15.96 MB`) vs v2.3 `15.49–17.47 MB` (final `16.25 MB`).
- **CDP Ağ Denetimi**:
  - DEV Track B: `507` yerel `127.0.0.1` statik istek, **`0` harici istek**.
  - `INTERNAL_LOCKED` Track B: `323` yerel `127.0.0.1` statik istek, **`0` harici istek**.
- **Gerçek Tarayıcı UI Smoke Testi** ([ui_smoke.mjs](ui_smoke.mjs), derlenmiş `dist/` üzerinde `vite preview` + temiz Chrome profili; **`allPassed: true`**, `externalRequests: 0`, `pageErrors: 0`):
  - `cleanPng` (`dev_form_stacked_kv_01_p1.png`): 8 bulgu, 9 SVG kutusu, checkbox aç/kapa başarılı, `111.39 KB` kayıpsız PNG çıktı, yeniden açılışta `0` bulgu.
  - `singlePdf` (`dev_table_kv_grid_01.pdf`): 9 bulgu, 9 SVG kutusu, 1 sayfa PDF, `pdftotext` artık `0`, yeniden açılışta `0` bulgu.
  - `multiPagePdf` (`dev_prose_contract_mp_01.pdf`): 20 bulgu (s.1: 11 SVG kutusu, s.2: 10 SVG kutusu), 2 sayfa PDF, `pdftotext` artık `0`. CLI Tesseract taramasında `0` bulgu ve her iki sayfanın PNG görsel denetiminde tüm PII alanları %100 katı siyah kapalıdır. *(Dürüst not: tarayıcı OCR'ı ile yeniden açılışta siyah kutu üzerinde `AD SOYAD ****` 4 karakterlik 1 halüsinasyon bulgu oluşmuştur; gerçek veri sızıntısı yoktur.)*
  - `emptyControls` (`dev_form_empty_control_01.{pdf,png}`): her ikisinde `0` bulgu ve karartma butonu devre dışı.
- **Yama Doğrulaması**: `research/v23/engine.patch` (`85 941` bayt) temiz yerel v2.2 başlangıcına (`59baa76`) `git apply --check` ile hatasız uygulandı; `npm test` (`19/19`, `144/144`), `npm run lint` (`0` hata / `0` uyarı), `npm run build` geçti ve `diff -rq src patched/src` tamamen boş çıktı.

---

## 7. Kalan Başarısızlıklar ve Sınırlılıklar (v2.4 İçin Öneriler)

1. **`Bilgin` soyadı yanlış elemesi (`INTERNAL_LOCKED`)**: `NON_PERSON_TERM_FOLDED_REGEX` içindeki kelime sınırsız `bilgi(?:ler)?i?` terimi `Tuğçe Bilgin` ve `Defne Bilgin` adlarını elemiştir. Gelecek sürümde kelime sınırı (`(?<![\p{L}])bilgi(?:ler)?i?(?![\p{L}])`) eklenmelidir.
2. **`lock_prose_petition_correspondence` `ADDRESS` gerilemesi (`INTERNAL_LOCKED`)**: PDF'te 4 `ADDRESS` geçişi (`Çamlıca Mah. ...`) kaçırılmış veya `Sedir Bulvarı...` şeklinde önden kırpılmıştır (`%80 → %20`). Kök neden dondurma kuralı gereği düzeltilmemiştir; v2.4'te dilekçe satır içi etiket/sınır analiziyle ele alınmalıdır.
3. **Çok sayfalı tekil görsel modu**: `dev_prose_contract_mp` PNG ve `lock_table_payroll_mp` PNG koşularında `p2` tek başına yüklendiğinden `p1`'deki etiket/başlık bağlamı kullanılamamıştır (PDF modunda `lock_table_payroll_mp` `%100`'dür).
4. **Siyah kutu OCR halüsinasyonu**: Yeniden açılan redakte PDF üzerinde Tesseract bazen siyah kutu kenarlarından kısa anlamsız token üretmektedir.
5. **Bozulmuş (S2/S4) görüntüler**: Eğik/gölgeli/JPEG gürültülü görüntülerde `DocCov95` hâlâ düşüktür (DEV `%7.14`, LOCKED `%12.50`); perspektif düzeltme/deskew ve görüntü iyileştirme entegrasyonu ayrı araştırma konusudur.
6. **Deneysel sınırlamalar**:
   - Çıkış CLI OCR sızıntı kontrolü aynı Tesseract ailesini kullandığından bağımsız insan denetimi değildir.
   - `INTERNAL_LOCKED` sentetik ve küçük aile sayılıdır (`n=4`); dış doğrulama değildir.
   - `npm ci` kilit dosyasındaki mevcut `vite-plugin-pwa@1.2.0` / `vite@8.0.8` peer çakışması nedeniyle `--legacy-peer-deps` gerektirmiştir.

---

## 8. Yeniden Üretim Komutları

```bash
python3 research/v23/verify.py
npm ci --legacy-peer-deps && npm test && npm run lint && npm run build
.venv/bin/python research/v23/generate_v23_corpus.py
node research/v23/cdp_runner.mjs --split dev --label v23_cand --track B --include-degraded --out-dir research/v23/work/v23_dev_B
node research/v23/cdp_runner.mjs --split internal_locked --label v23 --track B --include-degraded --out-dir research/v23/work/v23_locked_B
node research/v23/ui_smoke.mjs
```

---

## 9. Veri Kaynakları ve Erişim Sınırları Beyanı

- Tüm çalışma yalnızca `WasmDoc-v23-Izole` klasöründe ve uzak bağlantısız yerel Git deposunda yürütülmüştür (`git remote -v` boştur).
- Kullanılan tüm geliştirme ve iç kontrol belgeleri %100 yapay/sentetiktir (`generate_v23_corpus.py` ve mevcut yerel `synth_kvkk` / `holdout_kvkk` üreticileri); gerçek kişi veya kurum belgesi kullanılmamıştır.
- **WP9** bu oturumda açılmamış, aranmamış, çalıştırılmamış ve sonuçları istenmemiştir. *(Not: Bu beyan oturum içi davranış beyanıdır; işletim sistemi düzeyinde teknik bir erişim denetim günlüğü bu rapor kapsamında mevcut değildir.)*
