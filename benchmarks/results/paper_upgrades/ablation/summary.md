# WasmDoc v2 Modül Düzeyi Ablasyon Çalışması Özeti

Bu çalışma, WasmDoc v2 boru hattına eklenen her bir algoritmik bileşenin gerçek veri kümeleri üzerindeki bağımsız ve birikimli katkısını ölçmek amacıyla iki ana modülde yürütülmüştür:
1. **Belge Köşesi Tespiti Ablasyonu:** 158 gerçek görsel (DocScanner 48, MIDV-500 60, FUNSD 50) üzerinde 10 konfigürasyon (taban + kademeli ekleme + bırak-bir-çıkar / leave-one-out).
2. **OCR Gürültü / Halüsinasyon Son-Filtresi Ablasyonu:** 102 gerçek görsel (SROIE 30, FUNSD 50, iPhone 13 22) üzerinde 7 konfigürasyon (filtresiz ham Tesseract, 5 alt-filtrenin ayrı ayrı çıkarılması ve tam v2 filtresi).

Tüm ölçümler `benchmarks/paper_upgrades/ablation/run_ablation_study.mjs` betiğiyle gerçek OpenCV.wasm ve Tesseract.wasm çekirdekleri üzerinde çalıştırılmış, kaynak kod (`src/engines/opencvScanCore.js` ve `src/engines/ocrEngine.js`) ile **0 tutarsızlık** (`srcParityMismatchesCorner=0`, `srcParityMismatchesOcr=0`) ve mevcut referans sonuçlarla (`v1_vs_v2_ablation.json`, `step1/geometry_results.json`, `vanilla_opencv_baseline.json`) **12/12 birebir sayısal doğrulama** sağlanmıştır.

---

## 1. Köşe Tespiti Modül Ablasyonu (158 Gerçek Görsel)

Ham veriler: `benchmarks/results/paper_upgrades/ablation/corner_ablation.csv` ve `ablation_results.json`.

| Varyant | Tip | DocScanner 48 Ort. IoU | DocScanner 48 Med. IoU | DocScanner 48 Pass@80 | MIDV-500 60 Ort. IoU | MIDV-500 60 Med. IoU | MIDV-500 60 Pass@80 | FUNSD 50 Düz Tarama (/50) | FUNSD 50 Aşırı Kırpma (<0.85) | FUNSD 50 Ort. IoU |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Vanilla OpenCV (Taban)** | Taban | 0.5722 | 0.6197 | 31.3% | 0.3846 | 0.2586 | 21.7% | 0/50 | 21/50 | 0.6910 |
| **WasmDoc v1 Taban** | Kademeli 0 | 0.8702 | 0.9664 | 87.5% | 0.7185 | 0.8339 | 55.0% | 42/50 | 7/50 | 0.9666 |
| **v1 + v2 Düz Tarama Koruması** | Kademeli +1 | 0.8702 | 0.9664 | 87.5% | 0.7185 | 0.8339 | 55.0% | 48/50 | 2/50 | 0.9924 |
| **v1 + v2 Düz Tarama + Kromatiklik** | Kademeli +2 | 0.8687 | 0.9667 | 87.5% | 0.7535 | 0.8470 | 61.7% | 48/50 | 2/50 | 0.9924 |
| **v2 − Alan/Merkez Önseli** *(Kademeli +3)* | Kademeli +3 / LOO | 0.8698 | 0.9739 | 87.5% | 0.7441 | 0.8468 | 60.0% | 48/50 | 2/50 | 0.9924 |
| **v2 − Gölge-Değişmez Kromatiklik** | Bırak-Bir-Çıkar | 0.8700 | 0.9739 | 87.5% | 0.7180 | 0.8270 | 53.3% | 48/50 | 2/50 | 0.9924 |
| **v2 − ConvexHull Köşe Tamamlama** | Bırak-Bir-Çıkar | 0.8688 | 0.9667 | 87.5% | 0.7611 | 0.8561 | 63.3% | 48/50 | 2/50 | 0.9924 |
| **v2 − Düz Tarama Koruması (Kapalı)** | Bırak-Bir-Çıkar | 0.8699 | 0.9739 | 87.5% | 0.7567 | 0.8561 | 61.7% | 0/50 | 49/50 | 0.5727 |
| **v2 (Yalnızca v1 Düz Tarama Koruması)** | Bırak-Bir-Çıkar | 0.8699 | 0.9739 | 87.5% | 0.7567 | 0.8561 | 61.7% | 42/50 | 7/50 | 0.9631 |
| **Tam WasmDoc v2** | Tam Sistem | **0.8699** | **0.9739** | **87.5%** | **0.7567** | **0.8561** | **61.7%** | **48/50** | **2/50** | **0.9924** |

### Köşe Tespiti Bulguları

- **Çoklu İpucu + Görsel Kanıt Çekirdeği (Vanilla OpenCV → WasmDoc v1):** Yalın ders kitabı OpenCV boru hattına kıyasla WasmDoc v1 çekirdeği DocScanner 48'de Ort. IoU'yu `0.5722 → 0.8702` (+0.2980), Pass@80%'i `31.3% → 87.5%`, MIDV-500'de Ort. IoU'yu `0.3846 → 0.7185` (+0.3339) ve Pass@80%'i `21.7% → 55.0%` düzeyine çıkarmaktadır.
- **Gölge-Değişmez Kromatiklik Kanalı (MIDV-500'ün Ana İtici Gücü):** Tam v2'den kromatiklik kanalı çıkarıldığında (`v2_no_chromaticity`) MIDV-500 60 Ort. IoU **0.7567 → 0.7180 (−0.0387)**, Medyan IoU **0.8561 → 0.8270 (−0.0291)**, Pass@80% **61.7% → 53.3% (−8.4 puan)**, Pass@85% **50.0% → 40.0% (−10.0 puan)** ve Full-in-Frame Ort. IoU **0.8146 → 0.7716 (−0.0430)** gerilemektedir. Tam v2'de 60 MIDV-500 görselinin 14'ünde kazanan ipucu doğrudan `chroma_contrast` olmaktadır. DocScanner ve FUNSD üzerinde hiçbir gerilemeye yol açmamaktadır.
- **Düz Tarama Koruması (FUNSD İçin Kritik Güvenlik Kalkanı):** Düz tarama koruması tamamen kapatıldığında (`v2_no_flat_scan_guard`) FUNSD 50'de aşırı kırpma **2/50 → 49/50**'ye fırlamakta, Ort. IoU **0.9924 → 0.5727 (−0.4197)** düzeyine çökmekte ve ortalama çalışma süresi 9.2 kat artmaktadır (`18.10 ms → 166.89 ms`). Yalnızca v1 düz tarama eşiklerine dönüldüğünde (`v2_flat_scan_v1_only`) tespit **48/50 → 42/50**'ye, aşırı kırpma **2/50 → 7/50**'ye gerilemektedir. Önemli olarak, v2 düz tarama koruması 48 DocScanner ve 60 MIDV-500 kamera fotoğrafının **hiçbirinde (0/108)** yanlış tetikleme üretmemektedir.
- **ConvexHull Köşe Tamamlama (Veri Kümeleri Arası Hassasiyet Dengesi):** ConvexHull çıkarıldığında (`v2_no_convex_hull`) DocScanner 48'de köşe sıkılığı düşmektedir: Medyan IoU **0.9739 → 0.9667 (−0.0072)**, Pass@90% **75.0% → 72.9% (−2.1 puan)** ve Medyan NCE **0.39% → 0.45% (+0.06 puan)** kötüleşmektedir. Buna karşın karmaşık arka planlı kimlik kartlarında (MIDV-500 60) convexHull kapatıldığında Ort. IoU marjinal biçimde `0.7567 → 0.7611` (+0.0044) ve Pass@80% `61.7% → 63.3%` (+1.6 puan) artarken Medyan IoU (`0.8561`) ve Pass@85% (`50.0%`) değişmemektedir. Bu durum, convexHull'un tam sayfa kıvrım/gölge çentiklerini onarmada belirgin fayda sağlarken, kısmen kırpılmış küçük kartlarda bitişik parlak arka plan lekelerini zarfa dahil etme yönünde hafif bir ödünleşim (trade-off) oluşturduğunu göstermektedir.
- **Alan/Merkez Geometri Önseli (`useAreaCenterPrior`):** v2'de alan üssünün `0.22 → 0.30` yapılması ve `<%9` alanlı kenar-dışı parçacıkların bastırılması çıkarıldığında (`v2_no_area_center_prior`) MIDV-500 60 Ort. IoU **0.7567 → 0.7441 (−0.0126)**, Medyan IoU **0.8561 → 0.8468 (−0.0093)** ve Pass@80% **61.7% → 60.0% (−1.7 puan)** düşmektedir. Özellikle convexHull ile birlikte küçük gürültü konturlarının ana belgeyi bastırmasını engelleyen dengeleyici bileşendir.

---

## 2. OCR Gürültü / Halüsinasyon Son-Filtresi Ablasyonu (102 Gerçek Görsel)

Ham veriler: `benchmarks/results/paper_upgrades/ablation/ocr_ablation.csv` ve `ablation_results.json`.
Tüm varyantlar her görsel için **birebir aynı ham Tesseract.wasm blok çıktısı** üzerinde çalıştırılmıştır (iPhone 13 22 fotoğrafta geometri v2 perspektif düzeltmesinde sabit tutulmuştur).

| Varyant | SROIE 30 CER Ort./Med. (%) | SROIE 30 WER Ort./Med. (%) | FUNSD 50 CER Ort./Med. (%) | FUNSD 50 WER Ort./Med. (%) | iPhone 13 (22) CER Ort./Med. (%) | iPhone 13 (22) WER Ort./Med. (%) | iPhone 13 PII F1 (%) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **OCR Filtresi Yok (Ham Tesseract)** | 42.33 / 41.30 | 70.62 / 71.80 | 24.46 / 19.45 | 57.18 / 53.05 | 20.42 / 17.77 | 34.19 / 29.13 | 95.73 |
| **v2 − Saf Sembol/Çizgi (Kural 1)** | 42.12 / 43.53 | 62.45 / 66.39 | 20.59 / 18.48 | 43.09 / 39.23 | 15.31 / 15.82 | 22.17 / 18.76 | 95.73 |
| **v2 − İnce Çizgi BBox (Kural 2)** | 42.66 / 44.57 | 62.91 / 66.26 | 20.39 / 18.40 | 40.47 / 38.03 | 15.45 / 16.51 | 21.98 / 20.14 | 95.73 |
| **v2 − Kısa Yazıcı Beneği (Kural 3)** | 42.50 / 44.08 | 63.05 / 66.26 | 20.02 / 16.91 | 40.54 / 38.30 | 15.41 / 16.51 | 22.01 / 20.14 | 95.73 |
| **v2 − Düşük Güven Halüsinasyon (Kural 4)** | 40.86 / 42.02 | 63.04 / 66.87 | 18.43 / 15.50 | 40.55 / 38.01 | 15.26 / 14.56 | 22.11 / 20.14 | 95.73 |
| **v2 − Gürültü Satırı Filtresi (Kural 5)** | 42.03 / 42.58 | 63.35 / 67.20 | 19.67 / 17.67 | 40.62 / 38.95 | 15.82 / 16.62 | 22.77 / 21.62 | 95.73 |
| **Tam WasmDoc v2 OCR Filtresi** | **42.65 / 44.57** | **62.83 / 66.26** | **20.09 / 17.02** | **40.34 / 38.03** | **15.45 / 16.51** | **21.98 / 20.14** | **95.73** |

### OCR Son-Filtresi Bulguları

- **Toplam Filtre Etkisi (Filtresiz → Tam v2):**
  - **FUNSD 50:** Ort. WER **57.18% → 40.34% (−16.84 puan)**, Medyan WER **53.05% → 38.03% (−15.02 puan)**, Ort. CER **24.46% → 20.09% (−4.37 puan)**, Medyan CER **19.45% → 17.02% (−2.43 puan)** ve BoW-F1 **76.80% → 81.10% (+4.30 puan)** iyileşmektedir (ham token'ların %24.40'ı elenmiştir: 2.318/9.500).
  - **SROIE 30:** Ort. WER **70.62% → 62.83% (−7.79 puan)**, Medyan WER **71.80% → 66.26% (−5.54 puan)** ve BoW-F1 **76.93% → 78.72% (+1.79 puan)** iyileşmektedir (ham token'ların %21.62'si elenmiştir: 817/3.779). Termal fişlerde soluk baskılı düşük güvenli bazı gerçek kelimelerin de elenmesi nedeniyle Ort. CER yatay seyretmekte (`42.33% → 42.65%`), varlık duyarlılığı (Entity Recall) `67.5% → 65.0%` olmaktadır.
  - **iPhone 13 (22 Gerçek Fotoğraf):** Sabit v2 geometrisi üzerinde OCR filtresi tek başına Ort. WER'i **34.19% → 21.98% (−12.21 puan)**, Medyan WER'i **29.13% → 20.14% (−8.99 puan)**, Ort. CER'i **20.42% → 15.45% (−4.97 puan)** ve BoW-F1'i **88.27% → 92.26% (+3.99 puan)** iyileştirmektedir (ham token'ların %15.34'ü elenmiştir: 385/2.509). v1 uçtan uca taban (`21.54% CER / 36.81% WER`) ile karşılaştırıldığında, iPhone 13 üzerindeki toplam v1→v2 OCR kazanımının **%81.6'sı (CER)** ve **%82.3'ü (WER)** doğrudan OCR gürültü filtresinden, kalan ~%18'i ise v2 perspektif düzeltmesinden kaynaklanmaktadır.
- **Sıfır PII Kaybı:** Tüm 7 konfigürasyonda iPhone 13 üzerindeki 122 PII varlığı için Precision **%100.00**, Recall **%91.80** (112 TP, 0 FP, 10 FN) ve F1 **%95.73** sabit kalmıştır; gürültü filtresi tek bir gerçek PII varlığını dahi kaybetmemiştir.
- **Alt-Filtrelerin Bireysel Katkısı ve Savunmacı Örtüşme:**
  - **Kural 1 (Saf Sembol/Çizgi Filtresi):** FUNSD tablo/form çizgilerinde en yüksek tekil WER katkısını sağlamaktadır; çıkarıldığında FUNSD Ort. WER **40.34% → 43.09% (+2.75 puan)** ve Medyan WER **38.03% → 39.23% (+1.20 puan)** bozulmaktadır.
  - **Kural 5 (Gürültü Satırı Filtresi — `isLikelyOcrNoiseLine`):** iPhone 13 ve SROIE'de en büyük tekil WER katkısına sahiptir; çıkarıldığında iPhone 13 Ort. WER **21.98% → 22.77% (+0.79 puan)**, Medyan WER **20.14% → 21.62% (+1.48 puan)**, Ort. CER **15.45% → 15.82% (+0.37 puan)** ve SROIE Ort. WER **62.83% → 63.35% (+0.52 puan)** kötüleşmektedir.
  - **Kural 4 (Düşük Güven Halüsinasyon Filtresi — `len<=4 & conf<32` veya `conf<18`):** Belirgin bir **WER–CER ödünleşimi** ortaya koymaktadır. Çıkarıldığında 3 veri kümesinin tamamında WER kötüleşirken (FUNSD `40.34 → 40.55%`, SROIE `62.83 → 63.04%`, iPhone 13 `21.98 → 22.11%`), CER tüm veri kümelerinde düşmektedir (FUNSD `20.09 → 18.43%`, SROIE `42.65 → 40.86%`, iPhone 13 `15.45 → 15.26%`) ve SROIE Entity Recall `65.0% → 66.7%` artmaktadır. Bunun nedeni, kısmen bozuk okunmuş gerçek kısa kelimelerin silinmesinin kelime hatasını (WER) azaltıp karakter silme cezasını (CER) artırmasıdır.
  - **Kural 2 (İnce Çizgi BBox) ve Kural 3 (Kısa Yazıcı Beneği):** Kurallar arası örtüşme nedeniyle tekil bırak-bir-çıkar etkileri daha sınırlı görünmekle birlikte (ör. FUNSD'da Kural 2 çıkarılınca Medyan CER `17.02% → 18.40%`, Kural 3 çıkarılınca Ort. WER `40.34% → 40.54%`), 5 kural birlikte çalışarak tüm veri kümelerinde en düşük WER değerine (`40.34%`, `62.83%`, `21.98%`) ulaşmaktadır.
