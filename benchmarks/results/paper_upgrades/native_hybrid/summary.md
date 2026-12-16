# Native C++ Hibrit Karşılaştırma ve Tablo 4 Ayrıştırma Raporu

## 1. Amaç ve Deney Protokolü

Bu çalışma, önceki Adım 4 (`step4_real`) mimari karşılaştırmasındaki **elma-armut (apples-to-oranges)** eleştirisini tamamen gidermek amacıyla yürütülmüştür. Adım 4'te WasmDoc dijital PDF sayfalarında gömülü metin katmanını doğrudan okurken, yerel C++ referans boru hattı (`native_pipeline.py`) tüm PDF sayfalarını `pdftoppm -png` ile rasterleştirip Tesseract OCR'a sokmaktaydı.

Adil ve ayrıştırılmış bir değerlendirme için **aynı 8 gerçek iş yükü** (3 iPhone 13 12 MP fotoğraf, 1 DocScanner A4 taraması, 2 IBM DocLayNet v1.2 PDF, 2 T.C. Resmî Gazete 2026 PDF; toplam `14.20 MB`) üzerinde, aynı donanım ve makine durumunda (`darwin arm64`, Apple M2, 8 GB RAM) üç yerel hesaplama boru hattı **1 ön-ısıtma + 5 ölçümlü tekrar (`N=5`)** ile yeniden ölçülmüştür:

1. **Native C++ (Saf Raster + Tesseract):** PDF'ler `/opt/homebrew/bin/pdftoppm -r 144` (kayıpsız sıkıştırmasız PPM) ile tüm sayfalarda rasterleştirilir ve her sayfada `/opt/homebrew/bin/tesseract -l tur --psm 3 tsv` çalıştırılır; ardından PII tespiti ve kalıcı siyah piksel redaksiyonu uygulanır. *(Adım 4'te `pdftoppm -png` bayrağının yol açtığı 1–3 sn'lik Poppler `libpng` sıkıştırma darboğazı giderilerek yerel C++ lehine adil taban oluşturulmuştur.)*
2. **Native C++ (Hibrit: `pdftotext` + `Tesseract`):** Önce `/opt/homebrew/bin/pdftotext -tsv` ile sayfa bazlı metin katmanı incelenir. WasmDoc'un `src/utils/pdfTextExtractor.js` modülündeki **birebir aynı yönlendirme eşiği** uygulanır:
   `hasUsableTextLayer = (nonSpaceChars >= 4 && hasReadableToken(/[\p{L}\d]{3,}/u)) || wordCount >= 3`.
   Kullanılabilir metin katmanı olan sayfalarda kelime ve koordinatlar doğrudan alınır (`Tesseract` atlanır); yalnızca taranmış/görüntü sayfalarında o sayfa rasterleştirilip `/opt/homebrew/bin/tesseract` çalıştırılır. Ham JPEG fotoğraflarda PDF metin katmanı bulunmadığından yerel boru hattı saf görüntü hattıyla özdeştir (`1.00×`). PDF çalıştırmalarında termal sapmayı engellemek için `raster_ocr` ve `hybrid` tekrarları dönüşümlü (*interleaved*) yürütülmüştür.
3. **WasmDoc (Tarayıcı Wasm Hibrit):** Gerçek Headless Chrome CDP + yerel Vite sunucusu üzerinden aynı oturumda yeniden ölçülmüştür (`0 B` harici ağ yüklemesi). Ek olarak, **Native Hibrit arka uçlu yerel HTTP sunucusu** gerçek Chromium CDP ağ profilleri (Fiber/Wi-Fi, Fast 4G, Slow 4G) altında ölçülmüştür.

- **Araç Sürümleri:** `pdftotext version 26.12.0`, `pdftoppm version 26.12.0`, `tesseract 5.5.5`, Node `v25.9.0`.
- **Ham Veri ve Tablolar:** `benchmarks/results/paper_upgrades/native_hybrid/native_hybrid_results.json`, `benchmarks/results/paper_upgrades/native_hybrid/native_hybrid_comparison.csv`, çalıştırma betiği `benchmarks/paper_upgrades/native_hybrid/eval_native_hybrid.mjs`.

---

## 2. Temel Bulgu: İki Etkili Ayrıştırma

Görünürdeki `WasmDoc Hibrit / Native Saf Raster+OCR` oranı iki bağımsız bileşene çarpımsal olarak ayrışır:

$$\frac{T_{\text{WasmDoc Hibrit}}}{T_{\text{Native Saf Raster+OCR}}} = \frac{T_{\text{WasmDoc Hibrit}} / T_{\text{Native Hibrit}}}{\;T_{\text{Native Saf Raster+OCR}} / T_{\text{Native Hibrit}}\;} = \frac{\text{Saf Wasm Hesaplama Yükü}}{\text{Mimari Yönlendirme Kazancı}}$$

- **Saf Wasm Hesaplama Yükü (aynı yönlendirme mantığı, `WasmDoc Hibrit / Native Hibrit`):**
  - Tüm 8 gerçek iş yükünde geometrik ortalama **`2.69×`** (4 ham görselde **`3.16×`**, 3 iPhone 13 fotoğrafında **`3.04×`**, 4 PDF'te **`2.29×`**).
  - Saf dijital PDF (`doclaynet_01`) çıkarım aşamasında yerel `pdftotext` (`23.1 ms`), WasmDoc PDF.js'ten (`50.1 ms`) **`2.17×`** daha hızlıdır. Uçtan uca kalıcı piksel redaksiyonunda ise WasmDoc'un süreç-içi Canvas 2D + JPEG PDF paketlemesi (`81.8 ms`) `pdftoppm` disk PPM + PIL PDF yazımını (`148.1 ms`) dengelediği için uçtan uca toplam süre yakın paritededir (`132.6 ms` vs `172.2 ms`, **`0.77×`**).
  - Saf taranmış PDF'te (`doclaynet_02`) saf Wasm yükü **`1.60×`** (`703.4 ms` vs `440.1 ms`) düzeyindedir.
  - Yoğun kartografik harita içeren `rg_18` 2. sayfasında tek iş parçacıklı `Tesseract.wasm` 49 harita etiketini işlerken `4721.4 ms` harcamış, yerel Tesseract 5.5.5 `354.4 ms`'de 9 başlık kelimesi üretmiştir (`12.09×` uçtan uca aykırı değer).
- **Mimari Yönlendirme Kazancı (aynı yerel C++ araç zinciri, `Native Saf Raster+OCR / Native Hibrit`):**
  - Saf dijital PDF'te (`doclaynet_01`) hibrit metin katmanı yönlendirmesi tek başına uçtan uca **`3.85×`** (`663.1 → 172.2 ms`), metin çıkarım aşamasında ise **`28.11×`** (`649.4 → 23.1 ms`) hızlanma sağlar.
  - Dijital sayfa içeren 3 gerçek PDF'te (`doclaynet_01`, `rg_05`, `rg_18`) geometrik ortalama uçtan uca **`2.42×`** (aritmetik ort. `2.58×`), çıkarım aşamasında **`5.32×`** hızlanma elde edilir.
  - Saf taranmış PDF'te (`doclaynet_02`) yönlendirme kontrol maliyeti yalnızca **`20.2 ms`** olup toplam gecikmeye etkisi ihmal edilebilir düzeydedir (`427.8 → 440.1 ms`, **`0.97×`**).
- **Adım 4 Poppler PNG Darboğazının Giderilmesi:** Adım 4'te `native_pipeline.py`'nin kullandığı `pdftoppm -png` çıktısı, `doclaynet_01` (`1030.9 ms` raster) ve `doclaynet_02` (`3182.7 ms` raster) üzerinde Poppler `libpng` sıkıştırması nedeniyle yerel süreyi yapay olarak yükseltmişti. Kayıpsız PPM (`pdftoppm -r 144`) kullanımıyla Saf Raster+OCR medyanı `1566.4 → 663.1 ms` ve `3485.7 → 427.8 ms` düzeyine düşmüştür.

---

## 3. Görünüm 1: Saf Hesaplama Yükü (`WasmDoc Hibrit` vs `Native C++ Hibrit`)

Her iki sistem aynı sayfa yönlendirme mantığını uygular (`N=5` ölçümlü tekrar, tüm süreler ms).

| İş Yükü (Veri Seti) | Tür / Rota | Native Hibrit Medyan (Ort ± SS, IQR) | WasmDoc Hibrit Medyan (Ort ± SS, IQR) | Saf Wasm Yükü (Uçtan Uca Medyan) | Native Hibrit Çıkarım Medyan | WasmDoc Çıkarım Medyan | Saf Wasm Yükü (Çıkarım Medyan) |
|---|---|---:|---:|---:|---:|---:|---:|
| `P01_normal` (iPhone 13) | Görsel (`image_ocr`) | **567.4** (571.4 ± 32.4, IQR 32.3) | **1547.7** (1540.7 ± 32.8, IQR 41.3) | **2.73×** | 327.3 | 685.2 | 2.09× |
| `P02_egik` (iPhone 13) | Görsel (`image_ocr`) | **659.6** (661.9 ± 23.9, IQR 17.6) | **2264.4** (2305.8 ± 68.4, IQR 124.7) | **3.43×** | 399.6 | 986.3 | 2.47× |
| `P04_golge` (iPhone 13) | Görsel (`image_ocr`) | **597.3** (599.3 ± 8.4, IQR 6.2) | **1792.9** (1800.8 ± 26.5, IQR 40.8) | **3.00×** | 338.7 | 801.0 | 2.36× |
| `docscan_17_printed_a4_S1` | Görsel (`image_ocr`) | **381.4** (383.5 ± 5.4, IQR 0.9) | **1347.5** (1356.5 ± 35.4, IQR 18.5) | **3.53×** | 301.9 | 966.4 | 3.20× |
| `doclaynet_01_financial_reports_off0` | PDF (`pdf_text`, 1/0) | **172.2** (170.6 ± 6.0, IQR 2.4) | **132.6** (134.5 ± 5.4, IQR 1.5) | **0.77×** | 23.1 | 50.1 | **2.17×** |
| `doclaynet_02_financial_reports_off150` | PDF (`ocr`, 0/1) | **440.1** (457.0 ± 29.0, IQR 25.7) | **703.4** (700.5 ± 8.4, IQR 8.7) | **1.60×** | 425.9 | 512.5 | 1.20× |
| `rg_05_20260108-7` (Resmî Gazete) | PDF (`hybrid`, 3s) | **497.6** (507.6 ± 27.7, IQR 17.9) | **918.4** (919.3 ± 12.6, IQR 11.9) | **1.85×** | 374.5 | 747.4 | 2.00× |
| `rg_18_20260122-9` (Resmî Gazete) | PDF (`hybrid`, 2s) | **410.3** (410.0 ± 3.2, IQR 5.2) | **4960.1** (4876.8 ± 260.8, IQR 79.4) | **12.09×** | 354.4 | 4721.4 | 13.32× |
| **Grup Özeti (Geometrik Ortalama)** | **8 iş yükü / 4 görsel / 4 PDF** | Medyan: 468.9 / 582.3 / 425.2 | Medyan: 1447.6 / 1670.3 / 810.9 | **2.69× / 3.16× / 2.29×** | — | — | — |

---

## 4. Görünüm 2: Mimari Yönlendirme Kazancı (`Native Saf Raster+OCR` vs `Native Hibrit`)

Her iki sistem aynı yerel C++ araç zincirini (`pdftoppm 26.12.0` + `tesseract 5.5.5`, artı hibrit modda `pdftotext 26.12.0`) çalıştırır; fark yalnızca sayfa bazlı hibrit metin katmanı yönlendirmesinden gelir.

| İş Yükü | Sayfa (Dijital / OCR) | Native Saf Raster+OCR Medyan (Ort ± SS, IQR) | Native Hibrit Medyan (Ort ± SS, IQR) | Yönlendirme Kazancı (Uçtan Uca) | Raster Çıkarım Medyan | Hibrit Çıkarım Medyan | Yönlendirme Kazancı (Çıkarım) | Adım 4 Eski PNG Raster Ref. |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `doclaynet_01_financial_reports_off0` | 1 (1 / 0) | **663.1** (670.4 ± 10.4, IQR 15.7) | **172.2** (170.6 ± 6.0, IQR 2.4) | **3.85×** | 649.4 | 23.1 | **28.11×** | 1566.4 ms |
| `rg_05_20260108-7` | 3 (2 / 1) | **1123.1** (1148.8 ± 64.0, IQR 7.2) | **497.6** (507.6 ± 27.7, IQR 17.9) | **2.26×** | 1093.9 | 374.5 | **2.92×** | 1215.9 ms |
| `rg_18_20260122-9` | 2 (1 / 1) | **667.7** (668.1 ± 2.3, IQR 2.4) | **410.3** (410.0 ± 3.2, IQR 5.2) | **1.63×** | 648.3 | 354.4 | **1.83×** | 819.6 ms |
| `doclaynet_02_financial_reports_off150` | 1 (0 / 1) | **427.8** (429.1 ± 10.2, IQR 14.8) | **440.1** (457.0 ± 29.0, IQR 25.7) | **0.97×** | 415.2 | 425.9 | **0.97×** | 3485.7 ms |
| **4 Ham Fotoğraf (`P01, P02, P04, docscan_17`)** | 1 (0 / 1) | 381.4 – 659.6 ms | 381.4 – 659.6 ms (özdeş) | **1.00×** | 301.9 – 399.6 | 301.9 – 399.6 | **1.00×** | 396.5 – 910.0 ms |
| **Dijital Sayfalı 3 PDF (Geomean)** | — | Medyan: 667.7 ms | Medyan: 410.3 ms | **2.42×** | — | — | **5.32×** | — |
| **Tüm 4 PDF (Geomean)** | — | Medyan: 665.4 ms | Medyan: 425.2 ms | **1.93×** | — | — | **3.47×** | — |

---

## 5. Gerçek Ağ Profillerinde Uçtan Uca Kıyaslama (`WasmDoc 0 B` vs `HTTP Native Hibrit Sunucu`)

Sunucu tarafı **Native C++ Hibrit** ile güçlendirildiğinde dahi, gerçek Chromium CDP ağ kısıtlaması altında WasmDoc'un sıfır ağ aktarımı (`0 B` yükleme vs toplam `14.20 MB` HTTP yükleme) çoğu gerçek ağ koşulunda daha düşük uçtan uca gecikme sunar:

| İş Yükü | Boyut (KB) | WasmDoc Medyan (0 B) | HTTP Hibrit Fiber/Wi-Fi (Hızlanma) | HTTP Hibrit Fast 4G (Hızlanma) | HTTP Hibrit Slow 4G (Hızlanma) |
|---|---:|---:|---:|---:|---:|
| `P01_normal` | 4343.3 | **1547.7 ms** | 2960.4 ms (**1.91×**) | 9320.8 ms (**6.02×**) | 56718.2 ms (**36.65×**) |
| `P02_egik` | 3980.6 | **2264.4 ms** | 2999.8 ms (**1.32×**) | 9435.0 ms (**4.17×**) | — |
| `P04_golge` | 3960.1 | **1792.9 ms** | 2949.2 ms (**1.64×**) | 9431.1 ms (**5.26×**) | — |
| `docscan_17_printed_a4_S1` | 132.9 | 1347.5 ms | 900.6 ms (0.67×) | 1604.3 ms (**1.19×**) | 7009.3 ms (**5.20×**) |
| `doclaynet_01_financial_reports_off0` | 66.3 | **132.6 ms** | 440.7 ms (**3.32×**) | 592.9 ms (**4.47×**) | 2103.8 ms (**15.87×**) |
| `doclaynet_02_financial_reports_off150` | 127.7 | 703.4 ms | 690.1 ms (0.98×) | 930.4 ms (**1.32×**) | 2876.5 ms (**4.09×**) |
| `rg_05_20260108-7` | 189.3 | **918.4 ms** | 921.6 ms (**1.00×**) | 1378.7 ms (**1.50×**) | 4027.2 ms (**4.39×**) |
| `rg_18_20260122-9` | 1067.1 | 4960.1 ms | 1069.2 ms (0.22×) | 2451.1 ms (0.49×) | 13189.9 ms (**2.66×**) |

Sonuç olarak, hızlı Native Hibrit arka uca rağmen WasmDoc; **Fast 4G'de 8 iş yükünün 7'sinde (`1.19×–6.02×`)**, **Slow 4G'de ölçülen 6 iş yükünün tamamında (`2.66×–36.65×`)** ve **Fiber/Wi-Fi'da tüm 12 MP iPhone fotoğrafları ile saf dijital PDF'te (`1.32×–3.32×`)** üstün kalırken harici sunucuya **sıfır bayt** kişisel veri aktarır.

---

## 6. Yönlendirme Tutarlılığı ve Dijital Metin Kalitesi Doğrulaması

Tüm 4 gerçek PDF'in 7 sayfası tek tek denetlenmiştir:

| PDF / Sayfa | Native Hibrit Rota | WasmDoc Rota | Kelime (Native Hib. / WasmDoc / Raster OCR) | `pdftotext` vs `PDF.js` BoW F1 | `ToUnicode` CMap / Metin Bütünlüğü Notu |
|---|---|---|---:|---:|---|
| `doclaynet_01` s.1 | `pdf_text` | `pdf_text` | 208 / 208 / 209 | **%100.00** | Sağlıklı Unicode (`%94.88` alfanümerik); iki dijital motor birebir özdeş (996 karakter); Tesseract OCR'a göre `%98.10` F1 (kayıpsız dijital çıkarım). |
| `doclaynet_02` s.1 | `native_ocr` | `wasm_ocr` | 0 / 3 / 0 | — | Saf taranmış/grafik sayfa; her iki sistem de OCR'a yönlendirir. |
| `rg_18` s.1 | `pdf_text` | `pdf_text` | 21 / 21 / 50 | **%100.00** | Sağlıklı Türkçe Unicode (`%98.28` alfanümerik, `"Resmî Gazete"`, `"CUMHURBAŞKANI KARARI"`, 116 karakter birebir eşleşme). Orta karar gövdesi gömülü görüntü olduğundan tam raster OCR 29 ek kelime okumuştur (sayfa düzeyli hibrit yönlendirmenin bilinen gerçek-dünya sınırı). |
| `rg_18` s.2 | `native_ocr` | `wasm_ocr` | 9 / 49 / 9 | %33.33 | Tam sayfa harita eki; her iki sistem OCR'a düşer. |
| `rg_05` s.1 | `pdf_text` | `pdf_text` | 24 / 21 / 68 | %100.00 | **Bozuk `ToUnicode` CMap** (`%0.0` alfanümerik, kontrol karakterleri); her iki motor `wordCount >= 3` koşuluyla dijital yola yönlenmiştir. |
| `rg_05` s.2 | `native_ocr` | `wasm_ocr` | 45 / 33 / 45 | %80.00 | Taranmış kroki/liste sayfası; her iki sistem OCR'a yönlendirir. |
| `rg_05` s.3 | `pdf_text` | `wasm_ocr` | 3 / 24 / 61 | %0.00 | **Sınır durumu farkı:** Bozuk CMap'li 3 kontrol token'ı `pdftotext`'te `wordCount=3` ile dijital yolda kalırken, PDF.js satır birleştirmesi bunu `<3` token'a indirip OCR'a düşmüş ve 24 Türkçe kelimeyi başarıyla okumuştur. |

- **Özet Doğrulama:** Sağlıklı Unicode metin katmanına sahip tüm dijital PDF sayfalarında (`doclaynet_01` s.1 ve `rg_18` s.1) `pdftotext` ve WasmDoc `PDF.js` arasında **%100.00 kelime eşleşmesi (BoW F1)** ve birebir karakter sayısı (`996/996` ve `116/116`) doğrulanmıştır.
- **Tasarım İçgörüsü:** `rg_05` s.1/s.3 (bozuk `ToUnicode` CMap) ve `rg_18` s.1 (karma dijital başlık + gömülü görüntü gövde) gerçek Resmî Gazete belgelerinden elde edilen değerli sınırlılık bulgularıdır; gelecek sürümlerde `wordCount >= 3` kısa devresinin kaldırılarak `hasReadableToken` ve alfanümerik oran eşiği aranması CMap bozuk sayfaları otomatik OCR'a düşürecektir.
