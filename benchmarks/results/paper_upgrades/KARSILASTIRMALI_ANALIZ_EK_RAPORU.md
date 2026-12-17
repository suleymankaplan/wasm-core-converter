# WasmDoc v2 (`56dfac3`) — Karşılaştırmalı Analiz Ek Raporu (Arşiv ve Güncel Protokol Notlu)

> **Sürüm Ayrımı ve Güncel Referans Notu:** Bu ek rapor temel olarak dondurulmuş **WasmDoc v2 (`56dfac3`)** sürümünün ablasyon, mimari performans, Presidio, RAM stres, sentetik doğrulama, MIDV-500 konumlandırma ve çoklu cihaz ölçümlerini arşivler. **v2.1 (`9d7e2bd`) ve v2.2 (`c203c24`)** sürümlerine ait bağımsız GT görsel karartma denetimleri, görülmemiş `Holdout-120` / `Regresyon-120` / `Pilot-48` sonuçları ve CMap-düzeltilmiş `v2.1` yerel/tarayıcı performans ölçümleri ayrı olarak [`redaction_audit/V2_VS_V2_1_REPORT.md`](redaction_audit/V2_VS_V2_1_REPORT.md) ve [`WasmDoc_v2_1_v2_2_Deney_Raporu.pdf`](WasmDoc_v2_1_v2_2_Deney_Raporu.pdf) belgelerinde raporlanır; farklı sürümlerin doğruluk ve süre sonuçları aynı satırda birleştirilmez.

**Test Donanımı ve Ortamı:** `darwin arm64 (Apple M2, 8 GB RAM)` · Node `v25.9.0` · Poppler `pdftotext version 26.12.0` · Tesseract `tesseract 5.5.5` · Headless Chrome CDP (COOP/COEP izole, `crossOriginIsolated: true`)
**Kapsam:** Bu rapor, WasmDoc v2 gerçek veri kıyaslamalarını tamamlayan 8 doğrulanmış teknik incelemeyi bir araya getirir. Tüm sayısal değerler doğrudan ilgili JSON çıktı dosyalarından üretilmiştir; harici ağ veri çıkışı tüm WasmDoc oturumlarında **0 bayt**tır.

---

## Bölüm 1: Modül Bazlı Bileşen Analizi (Ablation — Köşe Tespiti + OCR Gürültü Filtresi)

**Kaynak veriler:** `benchmarks/results/paper_upgrades/ablation/ablation_results.json`, `corner_ablation.csv`, `ocr_ablation.csv`
**Doğrulama:** Kaynak kod (`src/engines/opencvScanCore.js`, `src/engines/ocrEngine.js`) ile **0 köşe / 0 OCR tutarsızlığı** ve mevcut referans tabanlarla **12/12 birebir doğrulama** sağlanmıştır.

### 1.1 Belge Köşesi Tespiti Modül Ablasyonu (158 Gerçek Görsel, 10 Varyant)

| Varyant | Grup | DocScanner 48 Ort. IoU | DocScanner 48 Med. IoU | DocScanner 48 Pass@80 | MIDV-500 60 Ort. IoU | MIDV-500 60 Med. IoU | MIDV-500 60 Pass@80 | FUNSD 50 Düz Tarama | FUNSD 50 Aşırı Kırpma (<0.85) | FUNSD 50 Ort. IoU |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Vanilla OpenCV (Taban) | baseline | 0.5722 | 0.6197 | %31.3 | 0.3846 | 0.2586 | %21.7 | 0/50 | 21/50 | 0.6910 |
| WasmDoc v1 Taban | stepwise | 0.8702 | 0.9664 | %87.5 | 0.7185 | 0.8339 | %55.0 | 42/50 | 7/50 | 0.9666 |
| v1 + v2 Düz Tarama Koruması | stepwise | 0.8702 | 0.9664 | %87.5 | 0.7185 | 0.8339 | %55.0 | 48/50 | 2/50 | 0.9924 |
| v1 + v2 Düz Tarama + Kromatiklik | stepwise | 0.8687 | 0.9667 | %87.5 | 0.7535 | 0.8470 | %61.7 | 48/50 | 2/50 | 0.9924 |
| v2 − Alan/Merkez Önseli (Adım +3) | stepwise_and_loo | 0.8698 | 0.9739 | %87.5 | 0.7441 | 0.8468 | %60.0 | 48/50 | 2/50 | 0.9924 |
| v2 − Gölge-Değişmez Kromatiklik | leave_one_out | 0.8700 | 0.9739 | %87.5 | 0.7180 | 0.8270 | %53.3 | 48/50 | 2/50 | 0.9924 |
| v2 − ConvexHull Köşe Tamamlama | leave_one_out | 0.8688 | 0.9667 | %87.5 | 0.7611 | 0.8561 | %63.3 | 48/50 | 2/50 | 0.9924 |
| v2 − Düz Tarama Koruması (Kapalı) | leave_one_out | 0.8699 | 0.9739 | %87.5 | 0.7567 | 0.8561 | %61.7 | 0/50 | 49/50 | 0.5727 |
| v2 (Yalnızca v1 Düz Tarama Koruması) | leave_one_out | 0.8699 | 0.9739 | %87.5 | 0.7567 | 0.8561 | %61.7 | 42/50 | 7/50 | 0.9631 |
| **Tam WasmDoc v2** | full | **0.8699** | **0.9739** | **%87.5** | **0.7567** | **0.8561** | **%61.7** | **48/50** | **2/50** | **0.9924** |

**Temel Köşe Ablasyon Bulguları:**
- **Gölge-Değişmez Kromatiklik Kanalı:** Tam v2'den çıkarıldığında (`v2_no_chromaticity`), MIDV-500 60 Ort. IoU `0.7567 → 0.7180` (`-0.0387`), Pass@80 `%61.7 → %53.3` (`-8.4` puan) ve Full-in-Frame Ort. IoU `0.8146 → 0.7716` düşmektedir. DocScanner ve FUNSD üzerinde gerileme oluşturmaz.
- **Düz Tarama Koruması (`detectFlatScannedPage`):** Tamamen kapatıldığında (`v2_no_flat_scan_guard`) FUNSD 50'de aşırı kırpma `2/50 → 49/50`'ye sıçramakta, Ort. IoU `0.9924 → 0.5727` düzeyine düşmekte ve ortalama çalışma süresi `18.10 ms → 166.89 ms` (9.2×) artmaktadır. Yalnızca v1 eşiğine dönüldüğünde aşırı kırpma `7/50`'ye çıkmaktadır. Kamera setlerinde (48 DocScanner + 60 MIDV-500) yanlış tetikleme **0/108**'dir.
- **ConvexHull Köşe Tamamlama:** Çıkarıldığında (`v2_no_convex_hull`) DocScanner 48'de Medyan IoU `0.9739 → 0.9667`, Pass@90 `%75.0 → %72.9` ve Medyan NCE `%0.39 → %0.45` gerilemektedir. Karmaşık arka planlı MIDV-500'de ise Ort. IoU marjinal biçimde `0.7567 → 0.7611` artarak tam sayfa köşe onarımı ile kısmi-kadraj küçük kartlar arasındaki dengeli ödünleşimi göstermektedir.
- **Alan/Merkez Geometri Önseli:** Çıkarıldığında (`v2_no_area_center_prior`) MIDV-500 60 Ort. IoU `0.7567 → 0.7441` ve Pass@80 `%61.7 → %60.0` gerilemektedir.

### 1.2 OCR Gürültü / Halüsinasyon Son-Filtresi Ablasyonu (102 Gerçek Görsel, 7 Varyant)

Tüm varyantlar her görselde birebir aynı ham Tesseract.wasm blok çıktısı üzerinde ölçülmüştür (iPhone 13 setinde v2 perspektif düzeltmesi sabit tutulmuştur).

| Varyant | FUNSD 50 CER Ort./Med. | FUNSD 50 WER Ort./Med. | SROIE 30 CER Ort./Med. | SROIE 30 WER Ort./Med. | iPhone 13 (22) CER Ort./Med. | iPhone 13 (22) WER Ort./Med. | iPhone 13 PII F1 |
|---|---:|---:|---:|---:|---:|---:|---:|
| OCR Filtresi Yok (Ham Tesseract) | %24.46 / %19.45 | %57.18 / %53.05 | %42.33 / %41.30 | %70.62 / %71.80 | %20.42 / %17.77 | %34.19 / %29.13 | %95.73 |
| v2 − Saf Sembol/Çizgi Filtresi | %20.59 / %18.48 | %43.09 / %39.23 | %42.12 / %43.53 | %62.45 / %66.39 | %15.31 / %15.82 | %22.17 / %18.76 | %95.73 |
| v2 − İnce Çizgi BBox Filtresi | %20.39 / %18.40 | %40.47 / %38.03 | %42.66 / %44.57 | %62.91 / %66.26 | %15.45 / %16.51 | %21.98 / %20.14 | %95.73 |
| v2 − Kısa Yazıcı Beneği Filtresi | %20.02 / %16.91 | %40.54 / %38.30 | %42.50 / %44.08 | %63.05 / %66.26 | %15.41 / %16.51 | %22.01 / %20.14 | %95.73 |
| v2 − Düşük Güven Halüsinasyon Filtresi | %18.43 / %15.50 | %40.55 / %38.01 | %40.86 / %42.02 | %63.04 / %66.87 | %15.26 / %14.56 | %22.11 / %20.14 | %95.73 |
| v2 − Gürültü Satırı Filtresi | %19.67 / %17.67 | %40.62 / %38.95 | %42.03 / %42.58 | %63.35 / %67.20 | %15.82 / %16.62 | %22.77 / %21.62 | %95.73 |
| **Tam WasmDoc v2 OCR Filtresi** | **%20.09 / %17.02** | **%40.34 / %38.03** | **%42.65 / %44.57** | **%62.83 / %66.26** | **%15.45 / %16.51** | **%21.98 / %20.14** | **%95.73** |

**Temel OCR Filtre Bulguları:**
- **Toplam Filtre Etkisi (Filtresiz → Tam v2):** FUNSD 50 Ort. WER `%57.18 → %40.34` (**-16.84 puan**), SROIE 30 Ort. WER `%70.62 → %62.83` (**-7.79 puan**) ve iPhone 13 (22) Ort. WER `%34.19 → %21.98` (**-12.21 puan**; CER `%20.42 → %15.45`) iyileşmektedir.
- **Sıfır PII Kaybı:** Tüm 7 varyantta iPhone 13 üzerindeki 122 PII varlığı için Precision **%100.00**, Recall **%91.80** (112 TP, 0 FP, 10 FN) ve F1 **%95.73** değişmeden korunmuştur.
- **Bireysel Alt-Filtre Rolleri:** FUNSD'da en büyük tekil bırak-bir-çıkar WER kaybı **Kural 1 (Saf Sembol/Çizgi)** çıkarıldığında (**+2.75 puan**), iPhone 13 ve SROIE'de ise **Kural 5 (Gürültü Satırı)** çıkarıldığında (**+0.79** ve **+0.52 puan**) oluşmaktadır. **Kural 4 (Düşük Güven Halüsinasyon)** üç veri kümesinde de WER'i iyileştirirken CER üzerinde belirgin bir ödünleşim (ör. FUNSD CER `%18.43 → %20.09`) oluşturmaktadır.

---

## Bölüm 2: Adil Native C++ Hibrit (`pdftotext` + Tesseract) Kıyaslaması

**Kaynak veriler:** `benchmarks/results/paper_upgrades/native_hybrid/native_hybrid_results.json`, `native_hybrid_comparison.csv`
**Protokol:** Adım 4'teki 8 gerçek iş yükünün tamamı (toplam `14.20 MB` / `14.200.049 B`) üzerinde **1 ön-ısıtma + N=5 ölçümlü tekrar** (PDF'lerde dönüşümlü çalışma). Yerel C++ hibrit hattı `pdftotext -tsv` üzerinde WasmDoc'un `src/utils/pdfTextExtractor.js` yönlendirme kriterini birebir uygular; taranmış sayfalarda kayıpsız PPM (`pdftoppm -r 144`) + yerel Tesseract 5.5.5 çalıştırır.

### 2.1 İki Etkili Ayrıştırma ve Ağ Profilleri (N=5 Medyanlar, ms)

$$\frac{T_{\text{WasmDoc Hibrit}}}{T_{\text{Native Saf Raster+OCR}}} = \frac{T_{\text{WasmDoc Hibrit}} / T_{\text{Native Hibrit}}}{T_{\text{Native Saf Raster+OCR}} / T_{\text{Native Hibrit}}} = \frac{\text{Uçtan Uca Uygulama Süre Oranı}}{\text{Mimari Yönlendirme Kazancı}}$$

| Gerçek İş Yükü | Boyut | Native Saf Raster+OCR (ms) | Native Hibrit (ms) | WasmDoc Hibrit (ms, 0 B) | Uçtan Uca Oran (Wasm/NatHib)* | Yönlendirme Kazancı (Raster/NatHib) | HTTP NatHib Fiber/Wi-Fi | HTTP NatHib Fast 4G | HTTP NatHib Slow 4G |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `P01_normal` (iPhone 13) | 4343.3 KB | 567.4 | 567.4 | 1547.7 | **2.73×** | **1.00×** | 2960.4 (1.91×) | 9320.8 (6.02×) | 56718.2 (36.65×) |
| `P02_egik` (iPhone 13) | 3980.6 KB | 659.6 | 659.6 | 2264.4 | **3.43×** | **1.00×** | 2999.8 (1.32×) | 9435.0 (4.17×) | — |
| `P04_golge` (iPhone 13) | 3960.1 KB | 597.3 | 597.3 | 1792.9 | **3.00×** | **1.00×** | 2949.2 (1.64×) | 9431.1 (5.26×) | — |
| `docscan_17` (DocScanner A4) | 132.9 KB | 381.4 | 381.4 | 1347.5 | **3.53×** | **1.00×** | 900.6 (0.67×) | 1604.3 (1.19×) | 7009.3 (5.20×) |
| `doclaynet_01` (Dijital PDF, 1s) | 66.3 KB | 663.1 | 172.2 | 132.6 | **0.77×** | **3.85×** | 440.7 (3.32×) | 592.9 (4.47×) | 2103.8 (15.87×) |
| `doclaynet_02` (Taranmış PDF, 1s) | 127.7 KB | 427.8 | 440.1 | 703.4 | **1.60×** | **0.97×** | 690.1 (0.98×) | 930.4 (1.32×) | 2876.5 (4.09×) |
| `rg_05` (Resmî Gazete, 3s) | 189.3 KB | 1123.1 | 497.6 | 918.4 | **1.85×** | **2.26×** | 921.6 (1.00×, −3.2 ms) | 1378.7 (1.50×) | 4027.2 (4.39×) |
| `rg_18` (Resmî Gazete, 2s) | 1067.1 KB | 667.7 | 410.3 | 4960.1 | **12.09×** | **1.63×** | 1069.2 (0.22×) | 2451.1 (0.49×) | 13189.9 (2.66×) |
| **Tüm 8 İş Yükü (Geomean)** | **14.20 MB** | Med: 628.5 | Med: 468.9 | Med: 1447.6 | **2.69×** | **1.39×** | 5/8 sayısal (4/8 net, 1 beraberlik ±%1) | **7/8 WasmDoc önde** | **6/6 WasmDoc önde** |
| **4 Görsel / 3 iPhone 13 (Geomean)** | — | Med: 582.3 | Med: 582.3 | Med: 1670.3 | **3.16×** / **3.04×** | **1.00×** | 3/3 iPhone önde | 4/4 görsel önde | 2/2 ölçülen önde |
| **Dijital Sayfalı 3 PDF / Tüm 4 PDF (Geomean)** | — | Med: 667.7 / 665.4 | Med: 410.3 / 425.2 | Med: 918.4 / 810.9 | **2.58×** / **2.29×** | **2.42×** (Çık: **5.32×**) / **1.93×** | 2/4 PDF sayısal (1 net, 1 beraberlik) | 3/4 PDF önde | 4/4 PDF önde |

**Temel Ayrıştırma Bulguları:**
- **Uçtan Uca Uygulama Süre Oranı (`WasmDoc Hibrit / Native Hibrit`, v2):** İki farklı uygulama yığını (tarayıcıda PDF.js/OpenCV.js/Tesseract.js/Canvas vs yerelde Poppler/Tesseract/Python) aynı yönlendirme eşiği altında karşılaştırıldığında tüm 8 iş yükünde geometrik ortalama oran **2.69×** (4 görselde **3.16×**, 4 PDF'te **2.29×**) olarak ölçülmüştür; bu değer saf WebAssembly derleme maliyetini değil uçtan uca tarayıcı/yerel uygulama oranını ifade eder. Saf dijital PDF'te (`doclaynet_01`) çıkarım aşamasında yerel `pdftotext` (23.1 ms), PDF.js'ten (50.1 ms) **2.17×** hızlıyken, süreç-içi Canvas JPEG redaksiyonu disk PPM+PIL yazımını dengelediği için uçtan uca süre **132.6 ms vs 172.2 ms (0.77×)** çıkmıştır. *(Not: `v2.1` CMap yönlendirme düzeltmesi sonrası `rg_05`'in tüm 3 sayfası her iki motorda da OCR'a yönlenmiş ve 4/4 PDF yönlendirme eşitliği sağlanmıştır; bkz. `native_hybrid_v2_1/`.)*
- **Mimari Yönlendirme Kazancı:** Aynı yerel C++ zincirinde hibrit yönlendirme saf dijital PDF'te uçtan uca **3.85×** (yalnızca metin çıkarımda **28.11×**), dijital sayfa içeren 3 PDF'te geometrik ortalama **2.42×** (çıkarımda **5.32×**) kazanç sağlamış; saf taranmış PDF'te (`doclaynet_02`) yönlendirme kontrolü yalnızca **20.2 ms** ek maliyet (`0.97×`) getirmiştir.
- **HTTP Native Hibrit Sunucu Karşısında Sıfır-Yükleme Üstünlüğü:** Sunucu Native Hibrit ile hızlandırılsa dahi WasmDoc; Fast 4G'de **7/8** iş yükünde (`1.19×–6.02×`), Slow 4G'de **6/6** iş yükünde (`2.66×–36.65×`) ve Fiber/Wi-Fi'da tüm iPhone 13 fotoğrafları ile saf dijital PDF'te (`1.32×–3.32×`) önde kalarak **0 B** veri yükler (HTTP: `14.20 MB`).

### 2.2 Sayfa Bazlı Dijital Metin Bütünlüğü ve Yönlendirme Denetimi (7 Sayfa)

| PDF / Sayfa | Rota | Kelime (NatHib / WasmDoc / Raster OCR) | Karakter (NatHib / WasmDoc) | `pdftotext` vs `PDF.js` BoW-F1 | CMap / Metin Bütünlüğü |
|---|---|---:|---:|---:|---|
| `doclaynet_01_financial_reports_off0` s.1 | `pdf_text` | 208 / 208 / 209 | 996 / 996 | %100.00 | Sağlıklı (%94.88 alfanüm.) |
| `doclaynet_02_financial_reports_off150` s.1 | `native_ocr` | 0 / 3 / 0 | 0 / 5 | — | Taranmış/OCR |
| `rg_05_20260108-7` s.1 | `pdf_text` | 24 / 21 / 68 | 132 / 165 | %100.00 | Bozuk ToUnicode (%0.00 alfanüm.) |
| `rg_05_20260108-7` s.2 | `native_ocr` | 45 / 33 / 45 | 264 / 219 | %80.00 | Taranmış/OCR |
| `rg_05_20260108-7` s.3 | `pdf_text` | 3 / 24 / 61 | 16 / 193 | %0.00 | Bozuk ToUnicode (%0.00 alfanüm.) |
| `rg_18_20260122-9` s.1 | `pdf_text` | 21 / 21 / 50 | 116 / 116 | %100.00 | Sağlıklı (%98.28 alfanüm.) |
| `rg_18_20260122-9` s.2 | `native_ocr` | 9 / 49 / 9 | 60 / 227 | %33.33 | Taranmış/OCR |

---

## Bölüm 3: Adil Presidio + Türkçe Regex Kıyaslaması ve Kök Neden Hata Analizi

**Kaynak veriler:** `benchmarks/results/paper_upgrades/presidio_error/presidio_tr_comparison.json`, `error_analysis.json`
**Ortam:** `presidio-analyzer 2.2.366`, `spacy 3.8.21`, `en_core_web_lg==3.8.0` (~400.7 MB; soğuk başlatma 764.6 ms). Tüm 6 yapılandırma **sentetik içerikli 22 gerçek iPhone 13 fotoğrafının birebir aynı OCR çıktısı** (11 temel belge × 2 çekim: 9 pozitif + 2 negatif temel belge, 122 PII varlığı) üzerinde değerlendirilmiştir. *(Not: Esnek varlık eşlemesine ek olarak aynı sette katı metinsel F1 ve bağımsız GT görsel karartma denetimi `redaction_audit/V2_VS_V2_1_REPORT.md` dosyasında ayrı raporlanır.)*

### 3.1 Adil Microsoft Presidio vs WasmDoc v2 Karşılaştırması

| Sistem / Yapılandırma | 0-Yükleme | TP | FP | FN | Precision | Recall | F1 | Aşırı Karartma | Zor-Neg. FP | Neg. Kont. FP | Ort. Süre (ms) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Presidio Varsayılan (Tüm Dahili Tanıyıcılar) | Hayır | 34 | 465 | 88 | %6.81 | %27.87 | %10.95 | %93.19 | 23 | 127 | 18.67 |
| Presidio Varsayılan (KVKK Eşlenebilir) | Hayır | 34 | 309 | 88 | %9.91 | %27.87 | %14.62 | %90.09 | 19 | 77 | 16.17 |
| Presidio + TR Regex + spaCy NER (Checksum Yok) | Hayır | 81 | 195 | 41 | %29.35 | %66.39 | %40.70 | %70.65 | 7 | 65 | 13.02 |
| Presidio + TR Regex (spaCy Kapalı, Checksum Yok) | Hayır | 77 | 12 | 45 | %86.52 | %63.11 | %72.99 | %13.48 | 5 | 5 | 11.81 |
| Presidio + TR Regex + Checksum (OCR Toleransı Yok) | Hayır | 77 | 0 | 45 | %100.00 | %63.11 | %77.39 | %0.00 | 0 | 0 | 12.23 |
| **WasmDoc v2 (Tarayıcı Wasm, Checksum + OCR Toleransı)** | **Evet (0 B)** | **112** | **0** | **10** | **%100.00** | **%91.80** | **%95.73** | **%0.00** | **0** | **0** | **0.1004** |

- **Adil Taban Kanıtı (Temiz Referans Metni):** `Presidio + TR Regex + Checksum` temiz dijital HTML metninde **%91.80 Recall (112/122), %100.00 Precision, %95.73 F1** üretirken gerçek kamera OCR çıktısında Recall **-28.69 puan** düşerek **%63.11**'e (F1 **%77.39**) gerilemektedir (`@ → ©/&/G/B`, `+90 → 4-90/490`, `TR04 → TRO4` bozulmaları).
- **Checksum ve Hız Etkisi:** Checksum olmadan `Presidio + TR Regex` 12 yanlış pozitif (%13.48 aşırı karartma; 5 zor-negatif FP) üretirken, checksum bunu 0 FP'ye indirir. WasmDoc v2 (31 KB JS, 0 sunucu) **0.1004 ms/belge** ile Presidio Varsayılan'dan **186.0×**, `Presidio + TR Regex + Checksum`'dan **121.8×** daha hızlıdır.

### 3.2 Kök Neden Hata Analizi — Kaçırılan 10/122 PII Varlığı

Temiz referans metinde WasmDoc v2 **122/122 (%100.00 Recall)** yakalamakta; OCR gürültü filtresi bu 10 kaçırmanın **0/10**'unun tekil nedenidir. Kategori dağılımı: **5 EMAIL**, **3 PERSON**, **2 IBAN** (diğer 6 KVKK kategorisinde **0 kaçırma / %100 Recall**).

| # | Belge | Tür | Maskeli Önizleme | Kök Neden Sınıfı | OCR Çıktı Kesiti |
|---:|---|---|---|---|---|
| 1 | `P02_egik.jpg` | `EMAIL` | `ke***@deneme.org` | Etiketsiz Serbest Metinde OCR Karakter Bozulması (@ -> &) | `...veya kerem.yalcin&deneme.org adresinden...` |
| 2 | `P02_kirisik.jpg` | `EMAIL` | `ke***@deneme.org` | Etiketsiz Serbest Metinde OCR Karakter Bozulması (@ -> ©) | `...veya kerem.yalcin©deneme.org adresinden...` |
| 3 | `P03_daginik.jpg` | `PERSON` | `Zey***lıç` | İki Sütunlu Satır Birleşmesi + Kurum/Rakam Koruma Filtresi Reddi | `Müşteri Adı: Zeynep Kılıç Ekstre Referans: 80491234560` |
| 4 | `P03_daginik.jpg` | `IBAN` | `TR6*** 56` | İki Sütunlu Satır Kırılması ve Sütunlar Arası Token Araya Girmesi | `...IBAN: TR62 0001 0012 3456 7890 1234 / GSM: 0505 741 29 63 56` |
| 5 | `P03_normal.jpg` | `PERSON` | `Zey***lıç` | İki Sütunlu Satır Birleşmesi + Kurum/Rakam Koruma Filtresi Reddi | `Müşteri Adı: Zeynep Kılıç Ekstre Referans: 80491234560` |
| 6 | `P03_normal.jpg` | `IBAN` | `TR6*** 56` | İki Sütunlu Satır Kırılması ve Sütunlar Arası Token Araya Girmesi | `...IBAN: TR62 0001 0012 3456 7890 1234 / GSM: 0505 741 29 63 56` |
| 7 | `P05_kirisik.jpg` | `PERSON` | `Eli***lan` | Fiziksel Kağıt Kırışıklığı / OCR Tam Satır Kaybı | `2. Kiracı Bilgileri / T.C. Kimlik No: 63914827538` |
| 8 | `P05_normal.jpg` | `EMAIL` | `el***@kurumsal-ornek.com` | OCR Boşluk Ekleme + @ Bozulması + Düşük Güvenli Token Elemesi | `Filtreli: E-posta: (Ham: elif. arslan©kurumsal-ornek.com)` |
| 9 | `P07_golge.jpg` | `EMAIL` | `mu***@ticaret-ornek.com.tr` | RFC-5322 Açılı Parantez İçinde OCR Karakter Bozulması (@ -> G) | `Gönderen: Murat Yıldırım <murat.yildirimGticaret-ornek.com.tr>` |
| 10 | `P07_normal.jpg` | `EMAIL` | `mu***@ticaret-ornek.com.tr` | RFC-5322 Açılı Parantez İçinde OCR Karakter Bozulması (@ -> ©) | `Gönderen: Murat Yıldırım <murat.yildirim©ticaret-ornek.com.tr>` |

### 3.3 Kök Neden Hata Analizi — FUNSD 50'de Aşırı Kırpılan 2/50 Belge

WasmDoc v2, FUNSD 50 setinde **48/50** düz taramayı doğrudan tanıyarak (Ort. IoU **0.9924**) iç tablo kutusu aşırı kırpmalarını tamamen ortadan kaldırmıştır. Kalan 2 belgenin ikisi de iç tablo halüsinasyonu değil, kalın siyah fotokopi kenar bandı nedeniyle düz-tarama eşiğini geçemeyip muhafazakâr `%5` içe çekilmiş `fallback` çerçevesine (`IoU=0.81`) düşen monokrom arşiv taramalarıdır.

| Belge | Boyut | Yöntem | IoU / Alan | Kenar Beyazlık (Ü/A/Sol/Sağ) | Dış %5 Koyuluk (Ü/A/Sol/Sağ) | İç Tablo Halüsinasyonu? |
|---|---|---|---:|---:|---:|---|
| `87137840.png` | 767x1000 | `fallback` | 0.81 / 0.81 | 0.7522 / 0.2511 / 0.8475 / 0.9672 | %24.1 / %57.0 / %8.2 / %2.1 | Hayır |
| `87594142_87594144.png` | 774x1000 | `fallback` | 0.81 / 0.81 | 0.4286 / 0.4220 / 0.9401 / 0.8395 | %37.8 / %48.2 / %1.6 / %12.9 | Hayır |

*(Yapısal ve üstveri adli denetimi `step3_real_v2`: **43/43 (%100)** geçiş — 18 PDF rewrite, 18 PDF flatten, 2 DocScanner üstveri temizliği ve 5 iPhone fotoğrafında tespit edilen kutuların mekanizma denetimi; bağımsız GT etiketli eksiksiz PII karartma denetimi ise ayrı olarak `redaction_audit/V2_VS_V2_1_REPORT.md` raporunda sunulur.)*

---

## Bölüm 4: Web / PDF / OCR Rakip Araçları Özellik ve Gizlilik Matrisi

**Kaynak veriler:** `benchmarks/results/paper_upgrades/presidio_error/competitor_matrix.json`, `competitor_matrix.md` (Doğrulama tarihi: 2026-12-16)

| Araç / Platform | Çalışma Modeli | 0-Yükleme | Çevrimdışı PWA | Adli Metadata / Yapısal PDF | Yerel Tarayıcı OCR (TR) | Türkçe PII Tespiti & Kalıcı Karartma | Lisans / Fiyatlandırma |
|---|---|---|---|---|---|---|---|
| **WasmDoc (v2 — Bu Çalışma)** | Tarayıcı Wasm/JS | **Evet (0 B)** | **Evet** | **Evet** (Rewrite+Flatten, XMP/%%EOF/ObjStm + EXIF) | **Evet** (Tesseract.wasm TR + OpenCV) | **Evet** (Türkçe checksum+bağlam + insan onaylı kalıcı karartma) | Açık kaynak / Ücretsiz ($0) |
| Stirling-PDF | Öz-barındırılan Sunucu (Docker/Java) | Kısmi (Yerel sunucuya HTTP) | Hayır | Evet (Metadata silme + Sanitize) | Hayır (Sunucu OCRmyPDF) | Kısmi (Manuel / kullanıcı regex; TR KVKK yok) | Open-Core (Çekirdek ücretsiz; kurumsal ücretli) |
| PDF24 (Web / Creator) | Bulut (Web) / Windows Masaüstü | Web: Hayır (DE); Masaüstü: Evet (Win) | Hayır (Yalnızca Win) | Kısmi (Standart metadata silme) | Hayır (Web: sunucu; Win yerel) | Kısmi (Manuel raster; otomatik KVKK yok) | Ücretsiz (Reklam destekli, kapalı kaynak) |
| iLovePDF (Web) | Bulut SaaS (AET) | Hayır (Bulut yükleme; 2s silme) | Hayır | Sınırlı | Hayır (Bulut OCR; Premium) | Kısmi (Bulut karartma; TR KVKK yok) | Freemium (Premium ~$9/ay; ~$60/yıl) |
| Smallpdf (Web) | Bulut SaaS (CH) | Hayır (Bulut yükleme) | Hayır | Hayır / Sınırlı | Hayır (Bulut OCR; Pro) | Kısmi (Bulut manuel; otomatik PII yok) | Freemium (Pro ~$15/ay; yıllık ~$9–10/ay) |
| Adobe Acrobat (Web / Pro) | Bulut (Web) + Masaüstü Pro | Web: Hayır; Pro masaüstü yerel | Hayır | Evet (Yalnızca ücretli Pro Sanitize) | Hayır (Web: bulut; Pro yerel) | Kısmi (Pro: genel desen; TR KVKK yok) | Ticari (Acrobat Pro ~$19.99–22.99/ay) |
| BentoPDF | Tarayıcı Wasm (PyMuPDF/GS/Tess.) | **Evet (0 B)** | **Evet** | Kısmi/Evet (PDF Sanitize; JPEG/kamera yok) | **Evet** (Tarayıcı Tesseract; kırpma yok) | Hayır (Manuel karartma; otomatik TR KVKK yok) | Açık kaynak (AGPL-3.0-only) |
| SimplePDF | Tarayıcı JS (Ücretsiz editör) | **Evet** (Ücretsiz editör) | Hayır | Hayır | Hayır | Hayır (Yalnızca editör kapatma; otomatik yok) | Freemium (Tescilli; bireysel ücretsiz) |

**Farklılaşma Özeti:** Bulut SaaS araçları (iLovePDF, Smallpdf, Adobe Acrobat Web, PDF24 Web) dosya yükleme gerektirdiğinden KVKK açısından sıfır-çıkış garantisi veremez; öz-barındırılan sunucular (Stirling-PDF) kurum içi sunucu kurulumu ve HTTP dosya aktarımı gerektirir. Mevcut tarayıcı-içi Wasm/JS araçları (BentoPDF, SimplePDF) sıfır-yükleme gizliliğini sağlasa da mobil belge perspektif düzeltme + Türkçe OCR gürültü filtresi + yerleşik KVKK checksum/bağlamsal otomatik PII tespiti + geri döndürülemez alt-kelime karartma + ExifTool/qpdf doğrulamalı adli PDF/JPEG temizliğini tek bir çevrimdışı PWA içinde bütünleştiren tek çözüm WasmDoc v2 olmuştur.

---

## Bölüm 5: Chrome CDP Tepe RAM ve Ölçeklenebilirlik / Bellek Sızıntısı Stres Testi

**Kaynak veriler:** `benchmarks/results/paper_upgrades/ram_stress/ram_stress_results.json`, `ram_summary.csv`, `pdf_stress_trend.csv`, `photo_stress_trend.csv`
**Ortam:** Üretim paketi (`dist/`, `vite preview`, port `4185`, `crossOriginIsolated: true`), gerçek Headless Chrome CDP + OS `ps` aktif sekme Renderer RSS + `measureUserAgentSpecificMemory()`.

### 5.1 Yaşam Döngüsü ve Standart İş Yükleri Tepe RAM Profili

- **Boşta Taban → Motorlar Yüklü → Worker Temizliği:** Boşta stüdyoda JSHeap **2.56 MB**, Sekme RSS **152.64 MB**, UA-Mem **3.12 MB**; `document_suite` önbellekte RSS **193.06 MB**; OpenCV + Tesseract `tur` + PDF.js yüklendiğinde JSHeap **8.75 MB**, Sekme RSS **481.41 MB**, UA-Mem **49.82 MB** (Worker payı: **42.89 MB**). *"Wasm Worker Belleğini Temizle"* düğmesiyle Sekme RSS anlık **481.41 → 315.91 MB (-165.50 MB)**; GC sonrası **312.64 MB** (JSHeap **4.63 MB**, DOM Nodes **192**, UA-Mem **6.36 MB**) düzeyine inmektedir.

| Standart İş Yükü | Dosya | Süre (ms) | Tepe JSHeap (MB) | Tepe Telemetri Heap (MB) | Tepe DOM Nodes | Tepe Sekme RSS (MB) | Temizlik Sonrası RSS (MB) | PII / Kutu |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Yüksek Çözünürlüklü Telefon Fotoğrafı (12 MP iPhone 13) | `P01_normal.jpg` (4.24 MB) | 2740.0 | 5.94 | 38.18 | 1744 | 595.09 | 377.61 | 9 / 9 |
| Dijital Çok Sayfalı PDF (3 Sayfa, KVKK PII) | `T1_03_kira_sozlesmesi_3s.pdf` (0.09 MB) | 778.5 | 7.49 | 8.03 | 1385 | 240.86 | 245.63 | 15 / 15 |
| Taranmış PDF (2 Sayfa, %100 Wasm OCR + Redaksiyon) | `T3_01_tarali_sozlesme_2s.pdf` (0.59 MB) | 2077.4 | 6.29 | 16.02 | 1199 | 397.23 | 229.33 | 10 / 10 |
| Gerçek T.C. Resmî Gazete Hibrit PDF (2 Sayfa, 1.09 MB) | `rg_18_20260122-9.pdf` (1.04 MB) | 5204.1 | 6.53 | 9.72 | 968 | 378.77 | 295.92 | 0 / 0 |

### 5.2 Test A — Büyük Hibrit PDF Stres Testi (30 ve 50 Sayfa, %80 Dijital + %20 Taranmış)

| PDF Senaryosu | Sayfa (Dij/Tar) | Boyut (MB) | Süre (OCR + Red.) | Tepe JSHeap (MB) | Tepe Sekme RSS (MB) | Bitiş RSS (MB) | Temizlik Sonrası RSS (MB) | Karartılan Kutu | Çökme / OOM |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 30 Sayfalık Hibrit PDF (24 Dijital + 6 Taranmış) | 30 (24/6) | 3.57 | 5.4 sn (3.5 + 1.5) | 19.13 | 609.97 | 548.20 | 322.77 (GC: 276.33) | 105 | Hayır (0 OOM) |
| 50 Sayfalık Hibrit PDF (40 Dijital + 10 Taranmış) | 50 (40/10) | 5.65 | 8.1 sn (5.4 + 2.3) | 22.98 | 534.73 | 534.73 | 443.34 (GC: 285.86) | 187 | Hayır (0 OOM) |

- **Sayfa Bazlı Eğimler:** 30 sayfalık PDF'te OCR `JSHeapUsed` eğimi **0.0527 MB/s**, `Renderer RSS` **3.8316 MB/s** (Redaksiyon RSS: **4.1651 MB/s**, çıktı **5.69 MB**). 50 sayfalık PDF'te OCR `JSHeapUsed` **0.0544 MB/s**, `Renderer RSS` **-0.4740 MB/s** (Redaksiyon RSS: **2.7672 MB/s**, çıktı **8.05 MB**). Sayfa sayısı +%66.7 artarken tepe JSHeap yalnızca +3.85 MB yükselmiş, 50 sayfada dahi Sekme RSS 32-bit Wasm tavanının (~2 GB) belirgin biçimde altında kalmıştır.

### 5.3 Test B — 10 Ardışık 12 MP Gerçek Fotoğraf Sızıntı Testi (Tek Sekme, Yenilemesiz)

- **İş Yükü ve Gecikme:** 10 gerçek iPhone 13 12 MP fotoğrafı (toplam **40.75 MB**) tek sekmede 0 çökme ile ortalama **2239.9 ms** (medyan **2199.9 ms**; kararlı durum 2–10 ort. **2178.5 ms**) sürede işlenmiştir.
- **Genel Tepe ve Sızıntı Eğimi (OLS):** Genel tepe JSHeap **10.97 MB**, genel tepe Sekme RSS **750.66 MB**. Kararlı durumda (2–10. fotoğraf) sıfırlama sonrası `JSHeapUsed` eğimi **-0.0650 MB/foto** ($R^2 = 0.0524$), sıfırlama sonrası Sekme RSS eğimi **-6.2933 MB/foto** ($R^2 = 0.2498$; tüm 1–10 eğim: `+5.1592 MB/foto`, $R^2 = 0.0575$) ve DOM düğümleri `1793 → 1723` olarak sabit kalarak kontrolsüz bellek sızıntısı olmadığını kanıtlamıştır.
- **10. Fotoğraf Sonrası Temizlik:** *"Wasm Worker Belleğini Temizle"* düğmesiyle Sekme RSS **666.81 → 457.52 MB (-209.29 MB)**; GC sonrası **421.22 MB** (JSHeap **4.65 MB**, Nodes **192**, UA-Mem **5.68 MB**) düzeyine dönmüştür.

---

## Bölüm 6: 160 Belgelik Sentetik-Gerçekçi Türkçe KVKK Ek Doğrulama Seti

> **Zorunlu Ayrım Bildirimi:** BU SONUÇLAR 100% SENTETİK-GERÇEKÇİ EK DOĞRULAMA SETİNE AİTTİR VE 22 GERÇEK iPHONE 13 FOTOĞRAFI (122 PII) SONUÇLARINDAN KESİN BİÇİMDE AYRI RAPORLANIR.

**Kaynak veriler:** `benchmarks/results/paper_upgrades/synth_kvkk/synth_kvkk_results.json`, `synth_kvkk_by_category.csv`, `synth_kvkk_by_stratum.csv`, `ground_truth_manifest.json`
**Tasarım:** `seed=20261216`, 4 belge türü × 4 yakalama bozulma katmanı × 10 belge = **160 belge**, tüm 9 KVKK kategorisinde **1040 geçerli sentetik PII** + **1000 geçersiz/tuzak öğe** + **19107 PII-dışı token**. Gerçek WasmDoc v2 hattı (S3'te OpenCV.wasm v2 köşe+warp+`scan_color`, tüm 160 belgede Tesseract.wasm `tur` + v2 filtre + `piiDetector.js`) toplam **72.51 sn** sürede çalıştırılmıştır.

### 6.1 Genel Özet ve Bozulma Katmanı Sonuçları (S1–S4)

- **Temiz Metin Üst Sınır:** Varlık F1 **%100.00** (P=%100.00, R=%100.00, TP=1040, FP=0, Tuzak FP=0/1000).
- **WasmDoc v2 Uçtan Uca (Varlık Düzeyi):** Precision **%99.67**, Recall **%87.69**, F1 **%93.30** (TP=912, FP=3, FN=128), Aşırı Redaksiyon **%0.0157**, Tuzak Reddi **%100.00 (0/1000 FP)**.
- **WasmDoc v2 Uçtan Uca (Katı / `piiMetrics`):** Precision **%92.02**, Recall **%80.96**, F1 **%86.14**; OCR (160 belge): CER Ort. **%8.80** (Med. **%3.63**), WER Ort. **%15.39** (Med. **%10.63**), BoW-F1 Ort. **%93.93**.

| Katman | Belge | GT | TP | FP | FN | Precision | Recall | Varlık F1 | Katı F1 | Tuzak FP | Ort. CER | Ort. WER | S3 OpenCV v2 IoU |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| S1 — Temiz dijital tarama | 40 | 260 | 242 | 0 | 18 | %100.00 | %93.08 | **%96.41** | %90.44 | 0/250 | %3.56 | %9.63 | — |
| S2 — Dengesiz ışık + gölge | 40 | 260 | 196 | 1 | 64 | %99.49 | %75.38 | **%85.78** | %77.46 | 0/250 | %24.23 | %30.60 | — |
| S3 — 4°–11° perspektif + masa (OpenCV v2) | 40 | 260 | 246 | 0 | 14 | %100.00 | %94.62 | **%97.23** | %88.93 | 0/250 | %3.65 | %9.51 | 0.9924 (%100.0 ≥0.90) |
| S4 — Bulanıklık + gürültü + JPEG q=65–75 | 40 | 260 | 228 | 2 | 32 | %99.13 | %87.69 | **%93.06** | %86.94 | 0/250 | %3.75 | %11.83 | — |

### 6.2 PII Kategorisine ve Belge Türüne Göre Sonuçlar

| PII Kategorisi | GT | Temiz F1 | TP | FP | FN | Precision | Recall | Varlık F1 | Aşırı Red. | Katı F1 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `TCKN` | 160 | %100.00 | 154 | 0 | 6 | %100.00 | %96.25 | **%98.09** | %0.0000 | %98.09 |
| `PERSON` | 160 | %100.00 | 153 | 0 | 7 | %100.00 | %95.63 | **%97.76** | %0.0000 | %97.76 |
| `ADDRESS` | 120 | %100.00 | 115 | 1 | 5 | %99.14 | %95.83 | **%97.46** | %0.0052 | %90.68 |
| `VKN` | 80 | %100.00 | 76 | 0 | 4 | %100.00 | %95.00 | **%97.44** | %0.0000 | %97.44 |
| `CREDIT_CARD` | 40 | %100.00 | 38 | 0 | 2 | %100.00 | %95.00 | **%97.44** | %0.0000 | %97.44 |
| `PHONE` | 160 | %100.00 | 147 | 0 | 13 | %100.00 | %91.88 | **%95.77** | %0.0000 | %95.77 |
| `BIRTH_DATE` | 80 | %100.00 | 73 | 0 | 7 | %100.00 | %91.25 | **%95.42** | %0.0000 | %95.42 |
| `IBAN` | 120 | %100.00 | 104 | 0 | 16 | %100.00 | %86.67 | **%92.86** | %0.0000 | %83.93 |
| `EMAIL` | 120 | %100.00 | 52 | 2 | 68 | %96.30 | %43.33 | **%59.77** | %0.0105 | %0.00 |
| **`EMAIL` Hariç 8 Kategori Toplamı** | **920** | **%100.00** | **860** | **1** | **60** | **%99.88** | **%93.48** | **%96.57** | — | — |

| Belge Türü | Belge | GT | TP | FP | FN | Precision | Recall | Varlık F1 | Aşırı Red. | Ort. CER | Ort. WER |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Sözleşme (`sozlesme`) | 40 | 240 | 229 | 1 | 11 | %99.57 | %95.42 | **%97.45** | %0.0181 | %6.13 | %12.63 |
| Bordro / Başvuru (`bordro_basvuru`) | 40 | 280 | 246 | 2 | 34 | %99.19 | %87.86 | **%93.18** | %0.0486 | %9.30 | %16.69 |
| Dilekçe (`dilekce`) | 40 | 240 | 204 | 0 | 36 | %100.00 | %85.00 | **%91.89** | %0.0000 | %8.09 | %13.72 |
| Fatura (`fatura`) | 40 | 280 | 233 | 0 | 47 | %100.00 | %83.21 | **%90.84** | %0.0000 | %11.66 | %18.52 |

**Temel Sentetik Doğrulama Bulguları:**
1. **İncelenen Negatif Tuzaklarda Gözlenen Reddetme:** 1.000 geçersiz sağlama toplamlı / tuzak öğenin hiçbiri bu kümede yanlış pozitif üretmemiş (**0/1.000**); 19.107 PII-dışı token üzerinden aşırı redaksiyon oranı **%0.0157** (3 parçalı OCR FP) düzeyinde kalmıştır. *(Bu sonuç incelenen tuzaklarla sınırlıdır; tüm belgeler için mutlak sıfır FP garantisi vermez.)*
2. **Perspektif + Aydınlatma Koşul Karşılaştırması (S3 vs S2):** S3'te OpenCV v2 40/40 belgede **0.9924** ortalama IoU (%100 Pass@90) elde edip `scan_color` sonrası **%97.23 F1**'e ulaşırken, doğrudan OCR'a verilen gölgeli S2'de CER **%24.23** ve F1 **%85.78** olmuştur. *(Not: S2 ve S3 farklı bozulma koşulları içerdiğinden bu fark tek başına `scan_color` nedenselliğini kanıtlamaz; gelecek çalışmada aynı S2 görüntüleri üzerinde kontrollü `scan_color` ablasyonu önerilir.)*
3. **E-posta `@` Glif Darboğazının Doğrulanması:** `EMAIL` dışındaki 8 kategoride (920 PII) **%96.57 Varlık F1** (P=%99.88, R=%93.48) yakalanırken, tek başına `EMAIL` tüm kaçırılan varlıkların **%53.1**'ini (`68/128` FN) oluşturmuş ve 22 gerçek iPhone 13 fotoğrafındaki kök neden analiziyle birebir örtüşmüştür.

---

## Bölüm 7: Tablo 1 Literatür Referans Konumlandırması (MIDV-500)

**Kaynak veri:** `benchmarks/results/paper_upgrades/literature_baselines/table1_literature_baselines.json`
**Birincil kaynak doğrulaması:** Tropin vd. (ICPR 2021, `arXiv:2008.02615`, Tablo II) ve Tropin vd. (*Computer Optics* 2021, `arXiv:2106.09987`, Tablo 2 & Bölüm 1) PDF metinlerinden doğrudan doğrulanmıştır.

> **Metodolojik Protokol Ayrımı:** Literatürdeki MIDV-500 skorları tam veri seti bölmeleri (`Tam=15.000`, `≥3 köşe=11.965`, `4 köşe=9.791`, `alan≥%90=13.586`) üzerinde doğrultulmuş şablon $\text{IoU}_{gt}$ (Denk. 5) veya önplan+arkaplan $\text{MeanIoU}$ (Denk. 6/7) ile raporlanır. Bu çalışmadaki Yalın OpenCV ve WasmDoc v2 sonuçları ise 60 karelik MIDV-500 doğrulama alt kümesi (`44` tam kadraj, `16` kısmi kırpma) üzerinde doğrudan görüntü-uzayı piksel maskesi IoU ile ölçülmüştür. Dolayısıyla aşağıdaki tablo birebir aynı alt küme yarışı değil, aynı veri setinde yöntem sınıflarına (eğitimsiz klasik, sıfır-atış CNN, alan-içi eğitimli hafif mobil CNN ve şablon üst sınırı) göre konumlandırma referansıdır.

| Yöntem / Çalışma | Sınıf | Eğitim / Ağırlık | Önsel Bilgi | Çalışma Platformu | MIDV-500 Protokolü | Tam Set Skoru | Kadraj İçi Skor | Ek Metrik / Not |
|---|---|---|---|---|---|---|---|---|
| Standart Yalın OpenCV (bu çalışma) | Eğitimsiz klasik (Canny + DP) | 0 ağırlık | Yok (genel) | OpenCV.wasm (tarayıcı) | 60 kare (44 tam) · Maske IoU | 0.3846 (P@80 %21.7) | 0.4444 (P@80 %29.5) | Medyan 0.2586 / 0.2637 |
| OctHU-PageScan (das Neves vd., 2020) | Hafif U-Net CNN (sıfır-atış) | Özel sentetik (MIDV dışı) | Yok | CNN çıkarım | Tam 15k / 4 köşe 9.791 · IoU_gt | 0.319 | 0.403 (≥3 köşe: 0.374) | Alan-dışı sıfır-atış düşüşü |
| CS-NUST-2 (Javed & Shafait, 2017) | Özyinelemeli CNN (sıfır-atış) | SmartDoc (MIDV dışı) | Yok | CNN (320 ms, Intel i5) | Tam 15k / 4 köşe 9.791 · IoU_gt | 0.626 | 0.739 (≥3 köşe: 0.705) | Alan-dışı sıfır-atış |
| **WasmDoc v2 (bu çalışma)** | **Eğitimsiz klasik (çoklu kanıt)** | **0 ağırlık** | **Yok (A4/fiş/kimlik)** | **OpenCV.wasm (tarayıcı, 0 B)** | **60 kare (44 tam) · Maske IoU** | **0.7567 (P@80 %61.7)** | **0.8146 (P@80 %72.7)** | **Medyan 0.8561 / 0.9157 (P@90 %56.8)** |
| Tropin vd. (ICPR 2021, arXiv:2008.02615) | Eğitimsiz klasik (Hough + kontrast) | 0 ağırlık | Bilinen en-boy oranı | Yerel C++ (88 ms, iPhone 6) | Tam 15k / 4 köşe 9.791 · IoU_gt | 0.8700 | 0.9720 (≥3 köşe: 0.9610) | MeanIoU (≥3): 0.974* |
| Tropin vd. (Comp. Opt. 2021, arXiv:2106.09987) | Eğitimsiz klasik (Hough + projektif) | 0 ağırlık | Bilinen en-boy oranı ($r$) | Yerel C++ (102 ms, iPhone 6) | Tam 15k / 4 köşe 9.791 · IoU_gt | 0.9056 | 0.9830 (≥3 köşe: 0.9788) | MeanIoU 0.9862 · IoU≥0.90: %93.99 |
| HoughEncoder (Sheshkus vd., ICIP 2020) | Hafif mobil CNN + FHT (eğitimli) | U-Net'ten ~100× az param. | MIDV-500 eğitimi | Hafif mobil CNN | ≥3 köşe (11.965) · MeanIoU | — | MeanIoU 0.9600 (≥3 köşe) | Alan-içi eğitimli hafif CNN |
| Chiron vd. (ICPR 2021, üst sınır) | İçerik/şablon eşlemeli | Belge iç yapı şablonları | Kimlik iç şablon bilgisi | Sunucu / yerel eşleme | Alan ≥%90 (13.586) · IoU≥0.90 | — | IoU≥0.90: %97.00 | İçerik-bağımlı üst sınır |

**Konumlandırma Bulguları:**
1. **Farklı Protokoller Altında Literatür Konumlandırması:** Yukarıdaki tablo, doğrudan bir üstünlük yarışı değil, farklı değerlendirme protokolleri ve kapsamlar altında yöntem sınıflarını konumlandırmak için verilmiştir. Alan-dışı ön-eğitimli hafif CNN'ler (`OctHU-PageScan` 0.319–0.403, `CS-NUST-2` 0.626–0.739) tam 15.000 karelik MIDV-500 üzerinde $\text{IoU}_{gt}$ ile ölçülürken, sıfır ağırlıklı WasmDoc v2 60 karelik doğrulama alt kümesinde görüntü-uzayı maske IoU ile `0.7567` (44 tam kadrajda `0.8146`, medyan `0.9157`) elde etmektedir; bu iki grup doğrudan eşdeğer protokol karşılaştırması sayılmaz.
2. **Tropin vd. (2021) ile Mimari Fark:** Tropin vd. (2021) yerel C++ Hough yaklaşımları (`0.8700–0.9056` tam / `0.9720–0.9830` 4 köşe) kimlik kartının **önceden bilinen en-boy oranını** ($r$) ve 3 görünür kenardan 4. kenar projektif tamamlamasını kullanır. WasmDoc ise A4 sözleşme, termal fiş, düz tarama ve kimlik kartı gibi belirsiz en-boy oranlı genel belgeleri tek bir en-boy-oranından bağımsız tarayıcı OpenCV.wasm hattında işler.
3. **Alan-İçi Eğitimli Hafif CNN ve İçerik Üst Sınırı:** `HoughEncoder` (MIDV-500 eğitimli, U-Net'ten ~100× az parametreli; MeanIoU `0.9600`) ve `Chiron vd.` (kimlik iç şablon eşlemesi; IoU≥0.90 `%97.00`), WasmDoc'un sıfır-ağırlık/sıfır-eğitim tasarımının takas ettiği doğruluk tavanını net biçimde tanımlamaktadır.

---

## Bölüm 8: Çoklu Cihaz, İşletim Sistemi ve Tarayıcı Motoru Karşılaştırması

**Kaynak veriler:** `benchmarks/results/paper_upgrades/cross_device/cross_device_summary.json`, `cross_device_comparison.csv`, `raw/*.json`
**Kapsam:** **5 gerçek cihaz × 8 tarayıcı ortamı** · **4 işletim sistemi** (Windows 11, macOS, iOS, Android) · **2 CPU mimarisi** (x86_64, ARM64) · **3 tarayıcı motoru** (Gecko/SpiderMonkey, Blink/V8, WebKit/JSC). Tüm test dosyaları ölçüm başlamadan önce tarayıcı belleğine alınmış, motor varlıkları ısınma turunda immutable HTTP önbelleğine yerleştirilmiş ve `N=3` sıcak medyan süreler ölçülmüştür.

| Cihaz | İS / Mimari | Tarayıcı (Motor) | COI / SAB | SIMD / Rel-SIMD | W1: 12 MP Foto (ms) | W1 PII | W2: Dijital PDF (ms) | W3: Hibrit PDF (ms) |
|---|---|---|---|---|---:|---:|---:|---:|
| Windows Desktop (R5 7500F, 16 GB) | Windows 11 (x86_64) | Firefox (Gecko / SpiderMonkey) | Evet / Evet | Evet / Evet | **1381.7** | 9/9 | **135.3** | **3950.7** |
| Windows Desktop (R5 7500F, 16 GB) | Windows 11 (x86_64) | Chrome (Blink / V8) | Evet / Evet | Evet / Evet | **1410.8** | 9/9 | **136.1** | **3346.8** |
| MacBook Air M2 (8 GB) | macOS (ARM64) | Chrome (Blink / V8) | Evet / Evet | Evet / Evet | **1501.9** | 9/9 | **127.1** | **3693.3** |
| MacBook Air M2 (8 GB) | macOS (ARM64) | Safari (WebKit / JSC) | Evet / Evet | Evet / Hayır | **1635.2** | 9/9 | **157.8** | **4171.8** |
| iPhone 13 (Apple A15 Bionic) | iOS (ARM64) | iOS Safari (WebKit / JSC) | Evet / Evet | Evet / Hayır | **1807.7** | 9/9 | **186.3** | **4655.3** |
| Windows Laptop (R9 9955HX3D, 32 GB) | Windows 11 (x86_64) | Chrome (Blink / V8) | Evet / Evet | Evet / Evet | **2446.4** | 9/9 | **218.9** | **6018.6** |
| Windows Laptop (R9 9955HX3D, 32 GB) | Windows 11 (x86_64) | Edge (Blink / V8) | Evet / Evet | Evet / Evet | **2475.7** | 9/9 | **281.4** | **6079.8** |
| POCO F5 Pro (Snapdragon 8+ Gen 1) | Android (ARM64) | Android Chrome (Blink / V8) | Evet / Evet | Evet / Evet | **3587.8** | 9/9 | **354.8** | **8562.1** |

**Temel Çapraz Platform Bulguları:**
1. **Tam Parite ve İzolasyon (8/8 Ortam):** 4 işletim sistemi, 2 CPU mimarisi ve 3 tarayıcı motorunun tamamında `crossOriginIsolated = true`, `SharedArrayBuffer = true`, `Wasm SIMD = true` ve gerçek 12 MP iPhone 13 fotoğrafında birebir **9/9 PII** doğrulaması sağlanmıştır.
2. **Aynı Donanımda Tarayıcı Motorları:** Windows Desktop (R5 7500F) üzerinde Firefox/Gecko (`1381.7 ms`) ile Chrome/Blink (`1410.8 ms`) neredeyse özdeş (`0.98×`) hız vermiş; MacBook Air M2 üzerinde WebKit/Safari (`1635.2 ms`), Relaxed-SIMD desteği olmamasına karşın Chrome'a (`1501.9 ms`) yalnızca `1.09×` mesafede kalmıştır.
3. **Mobil Uygulanabilirlik (iOS + Android):** iPhone 13 (iOS Safari) 12 MP tam boru hattını **1.81 sn**, dijital PDF'i **186 ms**, 2 sayfalık hibrit PDF'i **4.66 sn** sürede; POCO F5 Pro (Android Chrome) ise aynı iş yüklerini **3.59 sn**, **355 ms** ve **8.56 sn** içinde **9/9 PII** ile tamamlamıştır.
4. **Firefox Parmak İzi Koruması (RFP) Notu:** Firefox sıkı `privacy.resistFingerprinting` kalkanı aktifken `canvas.toBlob()`/`getImageData()` çıktısını gizlilik amaçlı boş/gürültülü döndürdüğünden yerel istemci OCR bozulmakta; site bazlı Canvas izni verildiğinde tam 9/9 PII paritesi ve en hızlı W1 süresi elde edilmektedir.
