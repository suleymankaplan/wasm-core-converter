# WasmDoc-Synth-KVKK-160: Ek Sentetik-Gerçekçi Türkçe KVKK Doğrulama Özeti

> **Ayrım Bildirimi:** Bu çalışma, **100% sentetik-gerçekçi ek doğrulama veri seti** (`WasmDoc-Synth-KVKK-160`, `seed=20261216`) üzerinde yürütülmüştür ve **22 gerçek iPhone 13 fotoğrafı (122 PII)** sonuçlarından **kesin biçimde ayrı** raporlanır. Hiçbir gerçek kişi veya kuruma ait veri içermez.

## 1. Veri Seti Tasarımı ve Tekrarlanabilirlik

- **Üretici betik:** `benchmarks/paper_upgrades/synth_kvkk/generate_synth_kvkk.mjs` + `render_synth_images.py` (`seed=20261216`)
- **Değerlendirme betiği:** `benchmarks/paper_upgrades/synth_kvkk/eval_synth_kvkk.mjs` (çalışma süresi: `72.51 sn`)
- **Görüntü depolama:** 160 görüntü `/tmp/wasmdoc_synth_kvkk_160/` altında üretilir (git deposuna eklenmez); kompakt `ground_truth_manifest.json` ile 100% deterministik olarak yeniden üretilebilir.
- **Dengeli 4×4 faktöriyel kapsam:** 4 Türkçe belge türü (`fatura`, `dilekce`, `sozlesme`, `bordro_basvuru`; her biri 40 belge) × 4 yakalama bozulma katmanı (`S1–S4`; her biri 40 belge) = **160 belge**.
- **Sentetik kimlikler ve tuzaklar (decoys):**
  - **1.040 geçerli sentetik PII** (tüm 9 KVKK kategorisi): mod-10/11 doğrulamalı TCKN (160), mod-10 doğrulamalı VKN (80), ISO-13616 Mod-97 doğrulamalı TR IBAN (120), Luhn + Visa/Mastercard/TROY önekli kredi kartı (40), TR GSM telefonu (160), e-posta (120), doğum tarihi (80), kişi adı-soyadı (160), açık adres (120).
  - **1.000 doğrulanmış negatif/tuzak öğe:** geçersiz sağlama toplamlı 11 haneli takip kodları (`!isValidTckn`), geçersiz 10 haneli sipariş/referans kodları (`!isValidTurkishVkn`), geçersiz 16 haneli seri numaraları (`!isValidCreditCard`), doğum dışı belge/vade tarihleri, kurum ünvanları, fatura/sözleşme kodları ve 0850/444 çağrı hatları.

## 2. Değerlendirilen Gerçek WasmDoc v2 Hattı

- **Temiz Metin Üst Sınır:** Ham ground-truth metni doğrudan `src/engines/piiDetector.js::detectPiiInText(..., { includeContextual: true })` + tekilleştirme üzerinden geçirilir.
- **Uçtan Uca WasmDoc v2 (Görüntü → OCR → PII):**
  - **S1, S2, S4 (tam çerçeve, masa kenarlıksız belgeler):** `computeOcrProcessingDimensions` → yerel `tesseract.js` Wasm (`tur`, `public/tesseract/lang-data/tur.traineddata.gz`) → `normalizeTesseractBlocks(..., { filterNoise: true })` → `detectPiiInText`.
  - **S3 (4°–11° perspektif eğimli + masa arka planlı belgeler):** `src/engines/opencvScanCore.js::detectDocumentQuadCv` + `warpAndEnhanceCv(enhanceMode='scan_color', aspectMode='auto', safetyShrink=DEFAULT_SAFETY_SHRINK)` → `tesseract.js` Wasm (`tur`) → `normalizeTesseractBlocks(filterNoise: true)` → `detectPiiInText`.
- **Metrik uyumu:** `benchmarks/v2_ablation/run_v2_ablation.mjs` varlık düzeyi (entity-level) eşleme, `src/utils/piiMetrics.js` katı (strict) değerlendirme + aşırı redaksiyon oranı (`FP / nonPiiTokens`, toplam `19.107` PII-dışı token) ve `src/utils/ocrMetrics.js` CER/WER ile birebir uyumludur.

## 3. Genel Sonuçlar (160 Sentetik Belge, 1.040 PII, 1.000 Tuzak)

| Değerlendirme Aşaması | TP | FP | FN | Precision (%) | Recall (%) | F1 (%) | Aşırı Redaksiyon (%) | Tuzak FP (/1.000) | Ort. CER / Med. (%) | Ort. WER / Med. (%) | Ort. BoW-F1 (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Temiz Metin Üst Sınır (`piiDetector`) | 1040 | 0 | 0 | 100.00 | 100.00 | 100.00 | 0.0000 | 0 (100% ret) | — | — | — |
| WasmDoc v2 Uçtan Uca (Varlık Düzeyi) | 912 | 3 | 128 | 99.67 | 87.69 | 93.30 | 0.0157 | 0 (100% ret) | 8.80 / 3.63 | 15.39 / 10.63 | 93.93 |
| WasmDoc v2 Uçtan Uca (Katı / `piiMetrics`) | 842 | 73 | 198 | 92.02 | 80.96 | 86.14 | 0.3821 | 0 (100% ret) | 8.80 / 3.63 | 15.39 / 10.63 | 93.93 |

## 4. Yakalama Bozulma Katmanına Göre Sonuçlar (`S1–S4`)

| Katman | Belge | GT PII | TP | FP | FN | Precision (%) | Recall (%) | Varlık F1 (%) | Katı F1 (%) | Aşırı Red. (%) | Tuzak FP (/250) | Ort. CER (%) | Ort. WER (%) | Ort. BoW-F1 (%) | OpenCV v2 S3 IoU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **S1** (Temiz dijital tarama) | 40 | 260 | 242 | 0 | 18 | 100.00 | 93.08 | 96.41 | 90.44 | 0.0000 | 0 | 3.56 | 9.63 | 97.89 | — |
| **S2** (Dengesiz ışık + gölge) | 40 | 260 | 196 | 1 | 64 | 99.49 | 75.38 | 85.78 | 77.46 | 0.0209 | 0 | 24.23 | 30.60 | 82.24 | — |
| **S3** (4°–11° perspektif + masa, OpenCV v2 warp) | 40 | 260 | 246 | 0 | 14 | 100.00 | 94.62 | 97.23 | 88.93 | 0.0000 | 0 | 3.65 | 9.51 | 98.14 | 0.9924 (40/40 ≥0.90) |
| **S4** (Bulanıklık + gürültü + sıcak ton + JPEG q=65–75) | 40 | 260 | 228 | 2 | 32 | 99.13 | 87.69 | 93.06 | 86.94 | 0.0418 | 0 | 3.75 | 11.83 | 97.47 | — |

## 5. PII Kategorisine Göre Sonuçlar

| Kategori | GT | Temiz F1 (%) | Uçtan Uca TP | FP | FN | Precision (%) | Recall (%) | Varlık F1 (%) | Aşırı Red. (%) | Katı F1 (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `TCKN` | 160 | 100.00 | 154 | 0 | 6 | 100.00 | 96.25 | 98.09 | 0.0000 | 98.09 |
| `PERSON` | 160 | 100.00 | 153 | 0 | 7 | 100.00 | 95.63 | 97.76 | 0.0000 | 97.76 |
| `ADDRESS` | 120 | 100.00 | 115 | 1 | 5 | 99.14 | 95.83 | 97.46 | 0.0052 | 90.68 |
| `VKN` | 80 | 100.00 | 76 | 0 | 4 | 100.00 | 95.00 | 97.44 | 0.0000 | 97.44 |
| `CREDIT_CARD` | 40 | 100.00 | 38 | 0 | 2 | 100.00 | 95.00 | 97.44 | 0.0000 | 97.44 |
| `PHONE` | 160 | 100.00 | 147 | 0 | 13 | 100.00 | 91.88 | 95.77 | 0.0000 | 95.77 |
| `BIRTH_DATE` | 80 | 100.00 | 73 | 0 | 7 | 100.00 | 91.25 | 95.42 | 0.0000 | 95.42 |
| `IBAN` | 120 | 100.00 | 104 | 0 | 16 | 100.00 | 86.67 | 92.86 | 0.0000 | 83.93 |
| `EMAIL` | 120 | 100.00 | 52 | 2 | 68 | 96.30 | 43.33 | 59.77 | 0.0105 | 0.00 |

## 6. Belge Türüne Göre Sonuçlar

| Belge Türü | Belge | GT PII | Temiz F1 (%) | TP | FP | FN | Precision (%) | Recall (%) | Varlık F1 (%) | Aşırı Red. (%) | Ort. CER (%) | Ort. WER (%) | Ort. BoW-F1 (%) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `sozlesme` (Sözleşme) | 40 | 240 | 100.00 | 229 | 1 | 11 | 99.57 | 95.42 | 97.45 | 0.0181 | 6.13 | 12.63 | 96.51 |
| `bordro_basvuru` (Bordro / Başvuru) | 40 | 280 | 100.00 | 246 | 2 | 34 | 99.19 | 87.86 | 93.18 | 0.0486 | 9.30 | 16.69 | 94.42 |
| `dilekce` (Dilekçe) | 40 | 240 | 100.00 | 204 | 0 | 36 | 100.00 | 85.00 | 91.89 | 0.0000 | 8.09 | 13.72 | 93.84 |
| `fatura` (Fatura) | 40 | 280 | 100.00 | 233 | 0 | 47 | 100.00 | 83.21 | 90.84 | 0.0000 | 11.66 | 18.52 | 90.96 |

## 7. Temel Teknik Bulgular

1. **Sıfır Tuzak Hatası ve Çok Düşük Aşırı Redaksiyon:** 160 belgede yerleştirilen **1.000 negatif/tuzak öğenin tamamı (%100.00)** hem temiz metinde hem OCR sonrası uçtan uca hatta reddedilmiştir (`0` tuzak FP). Toplam `19.107` PII-dışı token üzerinden aşırı redaksiyon oranı yalnızca **%0.0157** (`3` parçalı OCR FP: `2` EMAIL, `1` ADDRESS) düzeyindedir.
2. **OpenCV v2 Perspektif Düzeltme ve `scan_color` Etkisi (`S3` vs `S2`):** `S3` katmanındaki 4°–11° eğimli masa fotoğraflarının tamamında (40/40) OpenCV v2 dörtgen tespiti **0.9924 ortalama IoU** (`Pass@90 = %100.0`) elde etmiş; perspektif düzeltme + `scan_color` aydınlatma normalizasyonu sayesinde `S3` **%97.23 Varlık F1** ve **%3.65 CER** ile ham `S1` (%96.41 F1) seviyesini dahi yakalamıştır. Buna karşın doğrudan OCR'a verilen gölgeli `S2` katmanında CER **%24.23**'e yükselmiş, Recall **%75.38**'e düşmüştür; bu fark yerel aydınlatma normalizasyonunun gölge altında kritik rol oynadığını doğrulamaktadır.
3. **E-posta `@` Glif Darboğazı:** `EMAIL` dışındaki 8 kategoride (920 PII) WasmDoc v2 **%99.88 Precision**, **%93.48 Recall** ve **%96.57 Varlık F1** elde ederken, `EMAIL` kategorisi tek başına tüm kaçırılan varlıkların **%53.1**'ini (`68/128` FN) oluşturmuştur. Nedeni, `tesseract.js` `tur` modelinin `@` karakterini sıklıkla bozması veya düşük güvenle düşürmesidir; bu bulgu, 22 gerçek iPhone 13 fotoğrafındaki bağımsız hata analiziyle tutarlıdır.
4. **Kapsam Sınırı:** Bu 160 belgeli kıyaslama, gerçek kamera test setinin (22 fotoğraf / 122 PII) yerini almaz; yalnızca kategori, belge türü ve kontrollü yakalama bozulması eksenlerinde istatistiksel genelleme sağlayan **tamamlayıcı sentetik doğrulama katmanı** olarak kullanılmalıdır.
