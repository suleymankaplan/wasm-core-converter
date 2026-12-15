# WasmDoc — Gerçek Veri Üzerinde Karşılaştırmalı Performans, Doğruluk ve Gizlilik Test Raporu

**Proje:** wasm-core-converter / WasmDoc  
**Deney tarihi:** 15 Aralık 2026  
**Temel sürüm (v1):** `1905266`  
**İyileştirilmiş sürüm (v2):** `5c056c4`  
**Deney platformu:** Apple M2, 8 GB RAM, macOS (Darwin ARM64)  
**Rapor kapsamı:** Gerçek veri üzerinde doğruluk, performans, kişisel veri güvenliği, adli denetim ve istatistiksel güvenirlik değerlendirmesi

---

## 1. Yönetici Özeti ve Deney Düzeneği

### 1.1. Araştırmanın amacı

Bu çalışmanın amacı, WebAssembly tabanlı WasmDoc belge işleme sisteminin gerçek dünya koşullarındaki başarımını değerlendirmek, gerçekleştirilen algoritmik iyileştirmelerin etkisini ölçmek ve istemci tarafında çalışan mimarinin geleneksel sunucu tabanlı belge işleme yaklaşımları karşısındaki avantaj ve sınırlılıklarını belirlemektir.

Deneysel değerlendirme aşağıdaki araştırma sorularına odaklanmaktadır.

- Belge sınırları ve köşeleri farklı çekim koşullarında ne ölçüde doğru tespit edilebilmektedir?
- Görüntü ön işleme iyileştirmeleri OCR doğruluğunu nasıl etkilemektedir?
- Gerçek telefon fotoğraflarında kişisel veriler ne ölçüde doğru tespit edilmekte ve güvenli biçimde maskelenmektedir?
- Üretilen çıktı dosyalarında hassas üstveriler veya geri okunabilir kişisel bilgiler kalmakta mıdır?
- Tarayıcı tabanlı yerel işleme hangi ağ ve iş yükü koşullarında sunucu tabanlı işlemeye göre daha hızlıdır?
- Sistem, harici veri aktarımı gerçekleştirmeden ve çevrimdışı ortamda çalışabilmekte midir?

### 1.2. Temel bulgular

| Performans göstergesi | v1 | v2 | Değişim |
|---|---:|---:|---:|
| FUNSD düz tarama tespiti | 42/50 | 48/50 | +6 belge |
| FUNSD aşırı kırpma | 7/50 | 2/50 | −5 belge |
| MIDV-500 ortalama IoU | 0.7185 | 0.7567 | +0.0382 |
| DocScanner medyan IoU | 0.9664 | 0.9739 | +0.0075 |
| FUNSD OCR WER | %57.18 | %40.34 | −16.84 yüzde puan |
| SROIE OCR WER | %70.62 | %62.83 | −7.79 yüzde puan |
| iPhone 13 OCR CER | %21.54 | %15.45 | −6.09 yüzde puan |
| iPhone 13 OCR WER | %36.81 | %21.98 | −14.83 yüzde puan |
| iPhone 13 PII Precision | %100 | %100 | Değişmedi |
| iPhone 13 PII Recall | %85.25 | %91.8 | +6.55 yüzde puan |
| iPhone 13 PII F1 | %92.04 | %95.73 | +3.69 yüzde puan |
| Bağımsız adli denetim | 41/43 (%95.35) | 43/43 (%100) | +4.65 yüzde puan |

Deney sonuçları, v2 sürümünde özellikle OCR kelime hata oranı, düz taranmış belgelerin korunması, kimlik belgesi geometrisi ve kişisel veri tespiti alanlarında iyileşme sağlandığını göstermektedir.

Bağımsız adli denetim kapsamında v1 sürümünde başarısız olan iki test vakası v2 sürümünde başarıyla tamamlanmıştır. Bununla birlikte, uçtan uca kişisel veri tespitinde 10 yanlış negatif bulunması, sistemin tüm kişisel verileri eksiksiz kaldırdığı yönünde bir genelleme yapılmasını engellemektedir.

### 1.3. Donanım ve yazılım altyapısı

| Bileşen | Deney konfigürasyonu |
|---|---|
| İşlemci | Apple M2 |
| Bellek | 8 GB RAM |
| İşletim sistemi ve mimari | Darwin ARM64 |
| İstemci mimarisi | Tarayıcı tabanlı WebAssembly |
| Yerel karşılaştırma | Native C++ |
| Sunucu karşılaştırması | Ağ kısıtlamalı HTTP işlem hattı |
| Ağ emülasyonu | Chrome DevTools Protocol (CDP) |
| OCR dil modeli | Tesseract `tur` |
| Temel motor sürümü | `1905266` |
| İyileştirilmiş motor sürümü | `5c056c4` |
| İstatistiksel yöntem | Student-t %95 güven aralığı |
| Tekrar sayısı | Her ölçüm koşulu için N=5 (Adım 5) |

### 1.4. Kullanılan gerçek veri setleri

Değerlendirme, gerçek kamera görüntüleri ve açık veri setleri üzerinde gerçekleştirilmiştir. Mimari karşılaştırma sonuç dosyasında sentetik PDF kullanılmadığı açıkça belirtilmektedir.

| Veri seti | Örneklem | Kullanım amacı |
|---|---:|---|
| DocScanner | 48 görüntü | Belge sınırı ve köşe tespiti |
| MIDV-500 | 60 görüntü | Kimlik belgesi geometrisi ve kısmi kadraj |
| FUNSD | 50 belge | Düz tarama koruması ve OCR |
| SROIE | 30 makbuz | OCR ve yapılandırılmış alan geri çağırma |
| Gerçek iPhone 13 | 22 fotoğraf | Uçtan uca geometri, OCR, PII ve üstveri temizliği |
| TAB – ECHR | 127 belge | İngilizce hukuki metinlerde anonimleştirme kapsamı |
| IBM DocLayNet-v1.2 | 24 PDF | PDF metin çıkarımı ve belge işleme |
| T.C. Resmî Gazete 2026 | 15 PDF, 39 sayfa | Türkçe dijital ve taranmış PDF işleme |

Adli denetim ve performans deneylerinde bu veri kaynaklarından seçilen alt kümeler kullanılmıştır. Alt kümeler bağımsız yeni veri setleri olarak toplam örneklem büyüklüğüne eklenmemiştir.

### 1.5. Bağımsız doğrulama araçları

| Araç | Sürüm | Doğrulama amacı |
|---|---|---|
| ExifTool | 13.68 | EXIF, GPS, XMP ve hassas üstveri denetimi |
| qpdf | 12.4.3 | PDF yapısal bütünlüğü ve geçerlilik kontrolü |
| Poppler | JSON'da belirtilmemiş | Bağımsız PDF metin çıkarımı ve metin karşılaştırması |
| Harici Tesseract | 5.5.5 | Maskelenmiş görüntülerde yeniden okunabilir kişisel veri denetimi |

### 1.6. Raporlama ve karşılaştırma yöntemi

Rapor, belirtilen 10 JSON sonuç dosyasının doğrudan okunmasıyla hazırlanmıştır. Sayısal gösterimlerde kaynak dosyalardaki ondalık hassasiyet korunmuş, eksik sonuçlar tahmin edilmemiştir.

Adım 1 sonuç dosyalarında `gitCommit` alanı `46d7585` olarak kayıtlıdır. Sürümler arası karşılaştırmada, ablasyon dosyasındaki `v1BaselineCommit=1905266` ve `v2Commit=5c056c4` eşleştirmesi esas alınmıştır. Adım 2–5 dosyalarında dondurulmuş motor sürümü `1905266` olarak belirtilmektedir.

Tablolarda kullanılan **—** işareti, ilgili ölçümün kaynak JSON dosyalarında raporlanmadığını veya söz konusu veri seti açısından uygulanabilir olmadığını ifade etmektedir.

---

## 2. Geometri ve Belge Köşesi Tespiti

Belge geometrisi başarımı, tahmin edilen belge alanı ile referans belge alanı arasındaki örtüşme ve köşe konumlarının doğruluğu üzerinden değerlendirilmiştir.

- **IoU (Intersection over Union):** Tahmin edilen alan ile referans alanın kesişiminin birleşimine oranıdır. Yüksek değer daha iyi örtüşmeyi gösterir.
- **NCE (Normalized Corner Error):** Normalize edilmiş köşe konumlandırma hatasıdır. Düşük değer daha iyi köşe doğruluğunu gösterir.
- **Pass@80/85/90:** Belirtilen IoU eşiğini karşılayan örneklerin yüzdesidir.

### Tablo 1 — Geometri ve köşe tespiti karşılaştırması

| Veri seti | N | Metrik | v1 | v2 |
|---|---:|---|---:|---:|
| DocScanner | 48 | Ortalama IoU ↑ | 0.8702 | 0.8699 |
| DocScanner | 48 | Medyan IoU ↑ | 0.9664 | **0.9739** |
| DocScanner | 48 | Pass@80 ↑ | %87.5 | %87.5 |
| DocScanner | 48 | Pass@85 ↑ | %81.3 | %81.3 |
| DocScanner | 48 | Pass@90 ↑ | %75 | %75 |
| DocScanner | 48 | Ortalama NCE ↓ | %4.86 | %4.86 |
| DocScanner | 48 | Medyan NCE ↓ | %0.45 | **%0.39** |
| MIDV-500 – Tümü | 60 | Ortalama IoU ↑ | 0.7185 | **0.7567** |
| MIDV-500 – Tümü | 60 | Medyan IoU ↑ | 0.8339 | **0.8561** |
| MIDV-500 – Tümü | 60 | Pass@80 ↑ | %55 | **%61.7** |
| MIDV-500 – Tümü | 60 | Pass@85 ↑ | %41.7 | **%50** |
| MIDV-500 – Tümü | 60 | Pass@90 ↑ | %33.3 | **%43.3** |
| MIDV-500 – Tam kadraj | 44 | Ortalama IoU ↑ | 0.7679 | **0.8146** |
| MIDV-500 – Tam kadraj | 44 | Medyan IoU ↑ | 0.8765 | **0.9157** |
| MIDV-500 – Tam kadraj | 44 | Pass@80 ↑ | %68.2 | **%72.7** |
| MIDV-500 – Tam kadraj | 44 | Pass@85 ↑ | %56.8 | **%63.6** |
| MIDV-500 – Tam kadraj | 44 | Pass@90 ↑ | %45.5 | **%56.8** |
| MIDV-500 – Kısmi kadraj | 16 | Ortalama IoU ↑ | 0.5828 | — |
| MIDV-500 – Kısmi kadraj | 16 | Medyan IoU ↑ | 0.6599 | — |
| MIDV-500 – Kısmi kadraj | 16 | Pass@80 ↑ | %18.8 | — |
| MIDV-500 – Kısmi kadraj | 16 | Pass@85 ↑ | %0 | — |
| MIDV-500 – Kısmi kadraj | 16 | Pass@90 ↑ | %0 | — |
| FUNSD | 50 | Düz tarama tespiti ↑ | 42/50 | **48/50** |
| FUNSD | 50 | Aşırı kırpma (IoU < 0.85) ↓ | 7/50 | **2/50** |
| FUNSD | 50 | Ortalama IoU ↑ | 0.9666 | **0.9924** |
| Gerçek iPhone 13 | 22 | Belge tespiti | 22/22 | 22/22¹ |
| Gerçek iPhone 13 | 22 | Ortalama tespit güveni | 0.923 | — |

¹ v2 sonuçlarında 22 dosyanın tamamında geometri yöntemi ve pozitif alan oranı kayıtlıdır. Ayrı bir `detectedCount` alanı bulunmamaktadır. Telefon görüntüleri için referans köşe koordinatlarına dayalı IoU sonucu raporlanmamıştır.

### 2.1. DocScanner kategori bazlı hata analizi

DocScanner veri setinin v1 sonuçları, belge türünün ve çekim zorluğunun geometri başarımı üzerindeki etkisini göstermektedir.

| Belge kategorisi | N | Ortalama IoU | Medyan IoU | Minimum IoU | Pass@80 |
|---|---:|---:|---:|---:|---:|
| El yazısı belgeler | 12 | 0.9707 | 0.9833 | 0.9114 | %100 |
| Basılı A4 belgeler | 12 | 0.9683 | 0.9862 | 0.8436 | %100 |
| Makbuzlar | 12 | 0.7391 | 0.9537 | 0.0275 | %75 |
| Ders kitabı sayfaları | 12 | 0.8029 | 0.8753 | 0 | %75 |

| Zorluk seviyesi | N | Ortalama IoU | Medyan IoU | Minimum IoU | Pass@80 |
|---|---:|---:|---:|---:|---:|
| S1 | 12 | 0.9708 | 0.9855 | 0.879 | %100 |
| S2 | 12 | 0.9359 | 0.9553 | 0.7989 | %91.7 |
| S3 | 12 | 0.7801 | 0.9738 | 0 | %75 |
| S4 | 12 | 0.7942 | 0.9489 | 0.0565 | %83.3 |

### 2.2. Bulguların değerlendirilmesi

MIDV-500 veri setinde v2 sürümü, hem genel örneklemde hem de belgenin tamamen kadraj içerisinde bulunduğu örneklerde bütün raporlanan geometri ölçütlerinde iyileşme sağlamıştır.

FUNSD sonuçlarında düz tarama korumasının güçlendirilmesiyle aşırı kırpılan belge sayısı 7'den 2'ye düşmüş, ortalama IoU 0.9924'e yükselmiştir.

DocScanner üzerinde ise sonuçlar daha sınırlıdır. Medyan IoU iyileşmesine rağmen ortalama IoU 0.8702'den 0.8699'a gerilemiş, eşik bazlı başarı oranları değişmemiştir. Bu durum, tipik örneklerde köşe doğruluğunun iyileştiğini ancak yüksek hatalı örneklerin etkisinin devam ettiğini göstermektedir.

Özellikle S3 seviyesindeki bir kitap sayfasında IoU değerinin 0, bir makbuzda 0.0275 ve S4 seviyesindeki bir makbuzda 0.0565 olması, sistemin bazı örneklerde yanlış belge bölgesini seçebildiğini ortaya koymaktadır.

**Veri kaynakları:** `geometry_results.json`, `real_camera_results.json`, `v1_vs_v2_ablation.json`, `vanilla_opencv_baseline.json`

### 2.3. Aynı sınıf (eğitimsiz klasik) karşılaştırma: Yalın OpenCV vs WasmDoc

Derin öğrenme modelleriyle (GPU + büyük eğitim verisi + model ağırlığı) doğrudan kıyaslamanın yarattığı sınıf farkını gidermek amacıyla, aynı 158 gerçek görüntü üzerinde standart ders kitabı **yalın OpenCV** (`GaussianBlur 5×5 → Canny 75/200 → findContours → en büyük 5 konturda approxPolyDP 0.02×çevre`, dörtgen bulunamazsa tam çerçeve) taban çizgisi doğrudan ölçülmüştür.

| Veri seti ve metrik (Eğitimsiz klasik sınıf) | Yalın OpenCV | WasmDoc v1 | WasmDoc v2 | v2 − Yalın OpenCV |
|---|---:|---:|---:|---:|
| DocScanner 48 — Dörtgen tespit edilen / 48 | 13/48 | 48/48 | **48/48** | +35 belge |
| DocScanner 48 — Ortalama IoU ↑ | 0.5722 | 0.8702 | **0.8699** | **+0.2977** |
| DocScanner 48 — Medyan IoU ↑ | 0.6197 | 0.9664 | **0.9739** | **+0.3542** |
| DocScanner 48 — Pass@80 ↑ | %31.3 | %87.5 | **%87.5** | **+56.2 puan** |
| DocScanner 48 — Pass@85 ↑ | %29.2 | %81.3 | **%81.3** | **+52.1 puan** |
| DocScanner 48 — Medyan NCE ↓ | %12.46 | %0.45 | **%0.39** | **−12.07 puan** |
| MIDV-500 60 — Dörtgen tespit edilen / 60 | 14/60 | 60/60 | **60/60** | +46 kare |
| MIDV-500 60 — Ortalama IoU ↑ | 0.3846 | 0.7185 | **0.7567** | **+0.3721** |
| MIDV-500 60 — Pass@80 ↑ | %21.7 | %55 | **%61.7** | **+40.0 puan** |
| MIDV-500 60 — Pass@85 ↑ | %21.7 | %41.7 | **%50** | **+28.3 puan** |
| MIDV-500 44 Tam kadraj — Ortalama IoU ↑ | 0.4444 | 0.7679 | **0.8146** | **+0.3702** |
| FUNSD 50 — Ortalama IoU ↑ | 0.691 | 0.9666 | **0.9924** | **+0.3014** |
| FUNSD 50 — Yanlış iç kırpma (`IoU < 0.85`) ↓ | 21/50 | 7/50 | **2/50** | **−19 belge** |

Standart yalın OpenCV, gerçek kamera belgelerinde (`DocScanner` 13/48, `MIDV-500` 14/60) çoğu karede kapalı dörtgen bulamamakta; düz taramalarda (`FUNSD`) ise 50 formun 21'inde iç tablo/kutu kenarlarını yanlışlıkla belge sınırı sanarak aşırı kırpma yapmaktadır. WasmDoc'un çoklu görsel kanıt havuzu (`canny_dp` + `border_contrast` + `chroma_contrast` + `hsv_fallback` + `convexHull` + düz tarama koruması), aynı sıfır-eğitimli klasik sınıfta ortalama IoU'yu **+0.30 ile +0.37**, `Pass@80`'i ise **+40 ile +56 puan** artırmaktadır.

---

## 3. OCR Kalitesi ve Metin Tanıma Başarımı

OCR performansı karakter, kelime ve kelime kümesi düzeylerinde değerlendirilmiştir.

- **CER (Character Error Rate):** Karakter düzeyindeki hata oranı.
- **WER (Word Error Rate):** Kelime düzeyindeki hata oranı.
- **BoW-F1 (Bag-of-Words F1):** Kelime sırasından bağımsız metin benzerliği.
- **Alan Recall:** Referans yapılandırılmış alanların OCR çıktısında geri elde edilebilme oranı.

CER ve WER için düşük; BoW-F1 ve alan Recall için yüksek değerler tercih edilmektedir.

### Tablo 2 — OCR kalitesi karşılaştırması

Tüm değerler yüzde cinsinden örneklem ortalamalarıdır.

| Veri seti | N | İşleme yöntemi | CER v1 ↓ | CER v2 ↓ | WER v1 ↓ | WER v2 ↓ | BoW-F1 v1 ↑ | BoW-F1 v2 ↑ | Alan Recall v1 ↑ | Alan Recall v2 ↑ |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| FUNSD | 50 | Belge OCR | 24.46 | **20.09** | 57.18 | **40.34** | 76.8 | **81.1** | — | — |
| SROIE | 30 | `rawUpscaled` | **42.33** | 42.65 | 70.62 | **62.83** | 76.93 | **78.72** | **67.5** | 65 |
| SROIE | 30 | `scanBwUpscaled` | 41.71 | — | 69.09 | — | 76.41 | — | 62.5 | — |
| Gerçek iPhone 13 | 22 | Uçtan uca OCR | 21.54 | **15.45** | 36.81 | **21.98** | 87.4 | **92.26** | — | — |

### 3.1. Medyan OCR sonuçları

| Veri seti | Metrik | v1 | v2 |
|---|---|---:|---:|
| FUNSD | Medyan CER ↓ | %19.45 | **%17.02** |
| FUNSD | Medyan WER ↓ | %53.05 | **%38.03** |
| FUNSD | Medyan BoW-F1 ↑ | %81.85 | **%84** |
| Gerçek iPhone 13 | Medyan CER ↓ | %17.53 | **%16.51** |
| Gerçek iPhone 13 | Medyan WER ↓ | %23.36 | **%20.14** |
| Gerçek iPhone 13 | Medyan BoW-F1 ↑ | %89.28 | **%91.93** |

### 3.2. SROIE ön işleme ve gürültü filtresi değerlendirmesi

SROIE veri setinde ham görüntünün büyütülerek işlenmesi ile siyah-beyaz tarama dönüşümünün etkisi ayrıca incelenmiştir.

| SROIE ön işleme karşılaştırması | Sonuç |
|---|---:|
| `scan_bw` ile CER iyileşen makbuz | 13/30 |
| `scan_bw` ile CER kötüleşen makbuz | 17/30 |
| `scan_bw` ile BoW-F1 iyileşen makbuz | 14/30 |
| Ham görüntü ortalama OCR süresi | 752.7 ms |
| Siyah-beyaz görüntü ortalama OCR süresi | 700.9 ms |

Siyah-beyaz ön işleme, ortalama CER ve WER değerlerini düşürmüş ancak BoW-F1 ve yapılandırılmış alan geri çağırma başarımını azaltmıştır. Dolayısıyla bütün makbuzlara aynı ön işleme yönteminin uygulanması her örnekte yarar sağlamamaktadır.

v2 gürültü filtresini içeren sürümün ham görüntü sonuçlarında WER %70.62'den %62.83'e düşerken BoW-F1 %76.93'ten %78.72'ye yükselmiştir. Bununla birlikte CER %42.33'ten %42.65'e yükselmiş, alan Recall %67.5'ten %65'e gerilemiştir.

Ablasyon dosyasında v2 için ayrı bir `scanBwUpscaled` sonucu ve gürültü filtresinin tek başına devre dışı bırakıldığı kontrol koşulu bulunmamaktadır. Bu nedenle iyileşmenin tamamının yalnızca gürültü filtresinden kaynaklandığı sonucuna ulaşılamamaktadır.

### 3.3. Genel OCR değerlendirmesi

En belirgin OCR kazanımları FUNSD ve gerçek telefon görüntülerinde gözlemlenmiştir.

FUNSD üzerinde WER değerinin 16.84 yüzde puan, gerçek telefon fotoğraflarında ise 14.83 yüzde puan azalması, sürüm iyileştirmelerinin kelime düzeyinde önemli bir etkisi olduğunu göstermektedir.

Bununla birlikte SROIE sonuçları, makbuz tanımanın sistem açısından hâlen zorlayıcı olduğunu ortaya koymaktadır. Özellikle yapılandırılmış alanların eksiksiz elde edilmesini gerektiren finansal belge uygulamalarında ek doğrulama mekanizmalarına ihtiyaç bulunmaktadır.

**Veri kaynakları:** `ocr_external_results.json`, `real_camera_results.json`, `v1_vs_v2_ablation.json`

---

## 4. Kişisel Veri Tespiti ve Redaksiyon Başarımı

Gerçek telefon fotoğraflarında kişisel veri tespiti, görüntünün işlenmesinden OCR çıktısının elde edilmesine ve kişisel veri sınıflandırmasına kadar bütün işlem hattı üzerinden değerlendirilmiştir.

İki farklı eşleştirme yaklaşımı raporlanmıştır.

- **Varlık düzeyi (Entity-Level):** Referans kişisel veri varlığının tespit edilmesini esas alan değerlendirme.
- **Katı eşleştirme (Strict-Level):** Eşleştirme bakımından daha sıkı koşullar uygulayan değerlendirme.

### Tablo 3 — Gerçek telefon fotoğraflarında PII tespiti ve literatür veri setleri

| Veri seti / Değerlendirme | v1 Precision | v2 Precision | v1 Recall | v2 Recall | v1 F1 | v2 F1 |
|---|---:|---:|---:|---:|---:|---:|
| iPhone 13 – Varlık düzeyi | %100 | %100 | %85.25 | **%91.8** | %92.04 | **%95.73** |
| iPhone 13 – Katı eşleştirme | **%90.38** | %86.61 | %77.05 | **%79.51** | **%83.19** | %82.91 |
| TAB – ECHR, varsayılan | %100¹ | — | %0 | %0² | %0 | %0² |
| TAB – ECHR, tüm tarihler | %100¹ | — | %0 | — | %0 | — |
| DocLayNet-v1.2 | — | — | — | — | — | — |
| T.C. Resmî Gazete 2026 | — | — | — | — | — | — |

¹ TAB veri setinde sistem hiçbir tahmin üretmediğinden JSON'da raporlanan %100 Precision, sıfır tahmin durumuna ilişkin uygulama konvansiyonudur. Başarılı anonimleştirme göstergesi olarak yorumlanmamalıdır.

² v2 için doğrudan raporlanan sonuç 127 belgede 0 tahmindir. Aynı referans kümesi esas alındığında hiçbir maskelenmesi gereken varlık yakalanmadığından Recall ve F1 sıfırdır. v2 ablasyon dosyasında ayrıca bir Precision/Recall/F1 özeti bulunmamaktadır.

### 4.1. Gerçek iPhone 13 uçtan uca hata matrisi

| Değerlendirme ölçütü | v1 | v2 |
|---|---:|---:|
| Toplam fotoğraf | 22 | 22 |
| Varlık düzeyi doğru pozitif (TP) | 104 | **112** |
| Varlık düzeyi yanlış pozitif (FP) | 0 | 0 |
| Varlık düzeyi yanlış negatif (FN) | 18 | **10** |
| Katı eşleştirme TP | 94 | **97** |
| Katı eşleştirme FP | **10** | 15 |
| Katı eşleştirme FN | 28 | **25** |
| Kişisel veri içermeyen zor negatif fotoğraf | 4 | 4 |
| Zor negatif örneklerde toplam FP | 0 | 0 |

v2 sürümü varlık düzeyinde tespit edilen kişisel veri sayısını artırmış ve yanlış pozitif sayısını sıfırda korumuştur. Katı eşleştirmede ise yanlış pozitif sayısının artması nedeniyle F1 değerinde sınırlı bir gerileme görülmektedir.

Bu sonuç, doğru kişisel veri varlığının bulunması ile varlığın sınırlarının eksiksiz ve doğru belirlenmesi arasındaki farkı ortaya koymaktadır.

### 4.2. Kategori bazlı kişisel veri hata analizi

v2 kategorik yanlış negatif sayıları, ablasyon dosyasındaki `perFile[].missed` kayıtlarından doğrudan sayılmıştır.

| Kişisel veri kategorisi | v1 TP | v1 FN | v1 Recall | v2 FN |
|---|---:|---:|---:|---:|
| Kişi adı (PERSON) | 18 | 4 | %81.82 | 3 |
| T.C. kimlik numarası (TCKN) | 16 | 0 | %100 | 0 |
| Vergi kimlik numarası (VKN) | 4 | 0 | %100 | 0 |
| Doğum tarihi | 12 | 0 | %100 | 0 |
| Telefon numarası | 22 | 0 | %100 | 0 |
| E-posta adresi | 8 | 10 | %44.44 | 5 |
| Adres | 16 | 0 | %100 | 0 |
| IBAN | 4 | 4 | %50 | 2 |
| Kredi kartı | 4 | 0 | %100 | 0 |
| **Toplam** | **104** | **18** | **%85.25** | **10** |

v2 sürümünde kalan 10 yanlış negatifin dağılımı şöyledir.

- **5 e-posta adresi**
- **3 kişi adı**
- **2 IBAN**

Bu bulgu, sonraki iyileştirme çalışmalarında özellikle e-posta, kişi adı ve IBAN tanıma mekanizmalarına öncelik verilmesi gerektiğini göstermektedir.

### 4.3. Gerçek telefon görüntülerinde üstveri temizliği

| Üstveri denetimi | v1 sonucu |
|---|---:|
| R3 risk sınıfındaki giriş görüntüsü | 22/22 |
| GPS bilgisi tespit edilen giriş görüntüsü | 22/22 |
| R0 temiz çıktı görüntüsü | 22/22 |

Gerçek telefon fotoğraflarının tamamında giriş aşamasında GPS bilgisi bulunmuş ve işlem sonrasında bütün çıktılar R0 temiz sınıfında raporlanmıştır.

### 4.4. TAB – İngilizce hukuki metinler üzerinde kapsam değerlendirmesi

TAB (Text Anonymization Benchmark) veri setinin ECHR test bölümü, kişisel veri anonimleştirme sistemlerinin İngilizce hukuki metinlerdeki başarımını değerlendirmek amacıyla kullanılmıştır.

**Kaynak:** Pilán ve diğerleri, *Computational Linguistics*, 2022, DOI: `10.1162/coli_a_00458`.

| TAB değerlendirme göstergesi | Sonuç |
|---|---:|
| Test belgesi | 127 |
| Maskelenmesi gereken toplam referans varlık | 5161 |
| Doğrudan tanımlayıcı | 365 |
| Dolaylı tanımlayıcı | 4796 |
| Maskelenmemesi gereken referans varlık | 2210 |
| v1 varsayılan tahmin sayısı | 0 |
| v1 tüm tarihler etkin tahmin sayısı | 0 |
| v2 tahmin sayısı | 0 |
| v1 doğrudan tanımlayıcı Recall | %0 |
| v1 dolaylı tanımlayıcı Recall | %0 |
| v1 gereksiz maskeleme oranı | %0 |

TAB sonuçları, mevcut sistemin İngilizce hukuki metinlerde bağlamsal ve dolaylı kişisel veri anonimleştirmesi bakımından yetersiz kaldığını göstermektedir.

Tahmin üretilmemesi yanlış pozitif oluşmasını engellemiş olsa da maskelenmesi gereken 5161 referans varlığın hiçbirinin tespit edilememesi önemli bir kapsam sınırlılığıdır.

### 4.5. DocLayNet ve Resmî Gazete PDF değerlendirmesi

| Metrik | DocLayNet-v1.2 | T.C. Resmî Gazete 2026 |
|---|---:|---:|
| PDF sayısı | 24 | 15 |
| Toplam sayfa | 24 | 39 |
| Doğrudan PDF metin katmanı kullanımı | 23 | 6 |
| Hibrit işleme | — | 9 |
| Tam Wasm OCR kullanımı | 1 | — |
| Poppler karşılaştırmasına giren belge | 23 | 11 |
| Ortalama BoW-F1 | %98.61 | %83.82 |
| Medyan BoW-F1 | %100 | %100 |
| Minimum BoW-F1 | %91.08 | %7.58 |
| Toplam PII bulgusu | 0 | 0 |

Resmî Gazete örneklemi 11 dijital ve 4 taranmış PDF içermektedir.

| PDF işleme koşulu | Ortalama süre | Medyan süre |
|---|---:|---:|
| DocLayNet – Tüm belgeler | 75.8 ms | 48.5 ms |
| Resmî Gazete – Dijital belgeler | 633.3 ms | 57.8 ms |
| Resmî Gazete – Taranmış belgeler | 6569.4 ms | 6435 ms |

DocLayNet üzerinde Poppler ile elde edilen %98.61 ortalama BoW-F1, dijital PDF metin çıkarımında yüksek uyum bulunduğunu göstermektedir. Resmî Gazete örnekleminde ise medyan %100 olmasına rağmen minimum değerin %7.58 olması, bazı belgelerde önemli farklılıkların meydana gelebildiğini göstermektedir.

Her iki veri setinde de 0 PII bulgusu raporlanmıştır. Ancak bu belgeler için doğrulanmış kişisel veri referans etiketleri bulunmadığından sonuçlar doğrudan %100 Precision veya sıfır yanlış pozitif başarısı olarak değerlendirilemez.

**Veri kaynakları:** `real_camera_results.json`, `step2_real_results.json`, `v1_vs_v2_ablation.json`

---

## 5. Bağımsız Üçüncü Taraf Adli Denetim

Bu deneyde, işlem sonrasında üretilen çıktıların bağımsız araçlarla incelenmesi amaçlanmıştır.

PDF dosyaları iki farklı yöntemle değerlendirilmiştir.

- **Rewrite:** PDF yapısının yeniden yazılması ve hassas üstveri bileşenlerinin temizlenmesi.
- **Flatten:** Belgenin düzleştirilerek yeniden oluşturulması ve önceki yapısal bileşenlerin ortadan kaldırılması.

Telefon görüntülerinde ise üstveri temizliği ile maskelenmiş alanların harici OCR üzerinden yeniden okunabilirliği incelenmiştir.

### Tablo 4 — Bağımsız üçüncü taraf adli denetim sonuçları

| Test grubu | Denetim yöntemi | Vaka sayısı | v1 geçen | v2 geçen |
|---|---|---:|---:|---:|
| T.C. Resmî Gazete 2026 | PDF Rewrite | 12 | 12/12 | 12/12 |
| T.C. Resmî Gazete 2026 | PDF Flatten | 12 | 12/12 | 12/12 |
| DocLayNet-v1.2 | PDF Rewrite | 6 | 5/6 | **6/6** |
| DocLayNet-v1.2 | PDF Flatten | 6 | 6/6 | 6/6 |
| Gerçek Telefonlar (5 iPhone 13 + 2 DocScanner) | EXIF/GPS ve harici OCR | 7 | 6/7 | **7/7** |
| **Toplam** | **Tüm denetimler** | **43** | **41/43** | **43/43** |
| **Başarı oranı** | | | **%95.35** | **%100** |
| **Başarısız vaka** | | | **2** | **0** |

### 5.1. Doğal PDF üstverilerinin temizlenmesi

Resmî Gazete belgelerinde işlem öncesinde doğal olarak bulunan PDF yapıları ve hassas üstveriler ayrıca incelenmiştir.

| Denetim göstergesi | v1 | v2 |
|---|---:|---:|
| XMP içeren giriş PDF sayısı | 12 | 12 |
| Birden fazla EOF içeren giriş PDF sayısı | 11 | 11 |
| Object Stream içeren giriş PDF sayısı | 1 | 1 |
| İşlem öncesi ortalama hassas etiket sayısı | 17 | 17 |
| Rewrite sonrası ortalama hassas etiket sayısı | 0 | 0 |
| Flatten sonrası ortalama hassas etiket sayısı | 0 | 0 |

### 5.2. v1 sürümünde başarısız olan vakaların incelenmesi

| Vaka | v1 bulgusu | v2 bulgusu |
|---|---|---|
| `doclaynet_09_scientific_articles_off1550` | Rewrite sonrasında PDF annotation yapısı korunmuş | Annotation yapısı kaldırılmış |
| `P02_egik` | Harici OCR ile bir kişi adı yeniden okunabilmiş | Harici OCR görsel sızıntı listesi boş |

İlk vakada v1 çıktısı qpdf doğrulamasından geçmiş ve hassas üstveri sayısı sıfır olmasına rağmen `hasAnnots=true` olarak raporlanmıştır. v2 çıktısında bu alan `false` değerine dönmüştür. Çıkarılabilir metin uzunluğu her iki sürümde de 2036 karakter olarak korunmuştur.

İkinci vakada v1 sürümü 4 maskeleme kutusu üretmiş ve harici Tesseract bir kişi adını yeniden okuyabilmiştir. v2 sürümünde maskeleme kutusu sayısı 5'e yükselmiş ve harici OCR tarafından yeniden okunabilen hedef bilgi raporlanmamıştır.

### 5.3. Adli denetim sonuçlarının yorumu

v2 sürümünün 43/43 başarı göstermesi, seçilen test vakalarında uygulanan bağımsız denetim koşullarının tamamının karşılandığını göstermektedir.

Bununla birlikte bu sonuç, bütün olası PDF yapılarının, bütün kişisel veri türlerinin veya bütün geri kazanım yöntemlerinin kapsandığı anlamına gelmemektedir. Özellikle 22 fotoğraflık PII değerlendirmesinde kalan 10 yanlış negatif, adli denetim başarısının kapsamı yorumlanırken dikkate alınmalıdır.

**Veri kaynakları:** `step3_real_forensic_results.json`, `v2_ablation/step3_real_v2/step3_real_forensic_results.json`

---

## 6. Mimari ve Ağ Performansı Karşılaştırması

### 6.1. Deney yöntemi

Mimari performans deneyinde sekiz gerçek iş yükü üzerinde aşağıdaki yaklaşımlar karşılaştırılmıştır.

1. Tarayıcı içerisinde çalışan WasmDoc WebAssembly işlem hattı.
2. Aynı donanım üzerinde çalışan yerel Native C++ işlem hattı.
3. CDP üzerinden farklı ağ profilleri uygulanmış HTTP sunucu işlem hattı.

WasmDoc ve Native C++ aynı Apple M2 donanımında, aynı Tesseract Türkçe dil modeliyle değerlendirilmiştir.

PDF işleme stratejileri arasında önemli bir yöntem farkı bulunmaktadır. WasmDoc, uygun dijital PDF sayfalarında PDF.js metin katmanını otomatik kullanabilmektedir. Native karşılaştırma hattı ise her PDF sayfasını rasterleştirerek OCR işleminden geçirmektedir.

Bu nedenle PDF sonuçları bütün işlem hattının mimari performansını temsil etmektedir. Yalnızca WebAssembly ve C++ çalışma zamanı maliyetlerini izole etmemektedir.

### 6.2. Ağ koşulları

| Ağ profili | İndirme | Yükleme | RTT |
|---|---:|---:|---:|
| Fiber / Wi-Fi | 50 Mbps | 20 Mbps | 20 ms |
| Fast 4G / LTE | 10 Mbps | 5 Mbps | 60 ms |
| Slow 4G / Mobil | 1.6 Mbps | 0.75 Mbps | 150 ms |

### Tablo 5 — Sekiz gerçek iş yükünde uçtan uca mimari performans

Tüm süreler milisaniye (ms), dosya büyüklükleri bayt (B) cinsindendir. Her satırdaki en düşük toplam süre kalın gösterilmiştir.

| İş yükü | Girdi (B) | WasmDoc | Native C++ | HTTP Fiber | HTTP Fast 4G | HTTP Slow 4G |
|---|---:|---:|---:|---:|---:|---:|
| iPhone 13 – P01 normal | 4447489 | 1683.4 | **647.11** | 2730.6 | 9238.4 | 56697.7 |
| iPhone 13 – P02 eğik | 4076185 | 2240.5 | **910.01** | 2842.9 | 9339.2 | — |
| iPhone 13 – P04 gölge | 4055135 | 1710.5 | **628.81** | 2740.3 | 9283 | — |
| DocScanner – 17 A4 S1 | 136042 | 1272.4 | **396.52** | 694.6 | 1534.9 | 6983.4 |
| DocLayNet – 01 finansal rapor | 67924 | **221.7** | 1566.39 | 1682.5 | 1900.5 | 3434.6 |
| DocLayNet – 02 finansal rapor | 130735 | **684.4** | 3485.71 | 3719.1 | 3919.6 | 5773.6 |
| Resmî Gazete – 05 | 193879 | **860.1** | 1215.9 | 1427 | 1824 | 4586.3 |
| Resmî Gazete – 18 | 1092660 | 4240.8 | **819.55** | 1416.4 | 2860.4 | 13712.5 |

P02 ve P04 fotoğrafları için Slow 4G ölçümleri kaynak JSON dosyasında bulunmamaktadır.

### 6.3. İş yükü gruplarına göre özet performans

| İş yükü grubu | N | WasmDoc ort. | Native ort. | Fiber ort. | Fast 4G ort. | Slow 4G ort. |
|---|---:|---:|---:|---:|---:|---:|
| iPhone 13 görüntüleri | 3 | 1878.1 | 728.6 | 2771.3 | 9286.9 | — |
| Gerçek PDF belgeleri | 4 | 1501.8 | 1771.9 | 2061.3 | 2626.1 | 6876.8 |

| Ek performans göstergesi | Sonuç |
|---|---:|
| iPhone 13 ortalama Wasm/Native süre oranı | 2.59 |
| Tüm görüntülerde ortalama Wasm/Native süre oranı | 2.75 |
| PDF belgelerinde medyan WasmDoc süresi | 772.3 ms |
| PDF belgelerinde medyan Native süresi | 1391.1 ms |
| PDF belgelerinde medyan HTTP Fiber süresi | 1554.8 ms |
| PDF belgelerinde medyan HTTP Fast 4G süresi | 2380.4 ms |
| PDF belgelerinde medyan HTTP Slow 4G süresi | 5180 ms |

### 6.4. Ağ üzerinden veri aktarımı

| Mimari | Sekiz iş yükü için yüklenen toplam veri |
|---|---:|
| WasmDoc WebAssembly | **0 B** |
| Yerel Native C++ | **0 B** |
| HTTP sunucu mimarisi | 14200049 B |

WasmDoc, tarayıcı içerisindeki yerel işlem modeli sayesinde test edilen sekiz iş yükünün hiçbirinde belge verisini sunucuya yüklememiştir.

### 6.5. Geçiş noktası (Crossover) analizi

Sunucu tabanlı işlemenin toplam gecikmesi, sunucu hesaplama maliyeti ve ağ üzerinden veri aktarım maliyetinin birleşiminden oluşmaktadır.

\[
T_{\mathrm{HTTP}} =
T_{\mathrm{sunucu}} + T_{\mathrm{ağ}}
\]

WasmDoc'un gecikme bakımından avantaj sağladığı koşul aşağıdaki şekilde ifade edilebilir.

\[
T_{\mathrm{WasmDoc}} < T_{\mathrm{HTTP}}
\]

Ölçülen ağ profilleri, geçiş noktasının iş yüküne göre değiştiğini göstermektedir.

| İş yükü | Fiber karşılaştırması | Fast 4G karşılaştırması | Slow 4G karşılaştırması | Gözlemlenen geçiş |
|---|---|---|---|---|
| P01 normal | WasmDoc | WasmDoc | WasmDoc | Fiber koşulunda dahi WasmDoc önde |
| P02 eğik | WasmDoc | WasmDoc | — | Fiber koşulunda dahi WasmDoc önde |
| P04 gölge | WasmDoc | WasmDoc | — | Fiber koşulunda dahi WasmDoc önde |
| DocScanner A4 | HTTP | WasmDoc | WasmDoc | Fiber ile Fast 4G arasında |
| DocLayNet 01 | WasmDoc | WasmDoc | WasmDoc | Ölçülen tüm profillerde WasmDoc önde |
| DocLayNet 02 | WasmDoc | WasmDoc | WasmDoc | Ölçülen tüm profillerde WasmDoc önde |
| Resmî Gazete 05 | WasmDoc | WasmDoc | WasmDoc | Ölçülen tüm profillerde WasmDoc önde |
| Resmî Gazete 18 | HTTP | HTTP | WasmDoc | Fast 4G ile Slow 4G arasında |

#### Büyük telefon fotoğrafları

P01 normal görüntüsünde WasmDoc 1683.4 ms sürede işlemi tamamlamıştır. Aynı iş yükünün HTTP üzerinden işlenmesi Fiber bağlantıda 2730.6 ms, Fast 4G bağlantıda 9238.4 ms ve Slow 4G bağlantıda 56697.7 ms sürmüştür.

Kaynak dosyada bu iş yükü için raporlanan WasmDoc hızlanma katsayıları aşağıdaki gibidir.

| Ağ profili | WasmDoc'un HTTP'ye göre hızlanması |
|---|---:|
| Fiber | 1.62× |
| Fast 4G | 5.49× |
| Slow 4G | 33.68× |

Büyük görüntülerde yükleme ve çıktı aktarım maliyetlerinin artması, yerel işlemenin gecikme avantajını belirginleştirmektedir.

#### Küçük belge görüntüleri

136042 B büyüklüğündeki DocScanner görüntüsünde Fiber üzerinden HTTP işlemi 694.6 ms sürerken WasmDoc 1272.4 ms sürmüştür.

Fast 4G koşulunda HTTP süresinin 1534.9 ms'ye yükselmesiyle üstünlük WasmDoc'a geçmektedir.

#### Yoğun hibrit PDF işleme

Resmî Gazete 18 belgesinde WasmDoc'un toplam süresi 4240.8 ms, OCR bileşeninin süresi ise 4012.5 ms'dir.

Bu iş yükünde HTTP sunucusu hem Fiber hem de Fast 4G koşulunda daha hızlıdır. Slow 4G koşulunda HTTP toplam süresi 13712.5 ms'ye yükseldiğinde WasmDoc avantaj sağlamaktadır.

Bu sonuçlar geçişin gerçekleştiği ağ profili aralığını göstermektedir. Kesin Mbps veya dosya boyutu eşiğinin belirlenmesi için daha sık aralıklı ağ ölçümlerine ihtiyaç bulunmaktadır.

### 6.6. Mimari sonuçların yorumu

Yerel Native C++ uygulaması dört görüntü iş yükünün tamamında en düşük işlem süresini sağlamıştır. Özellikle ham görüntü işleme ve OCR ağırlıklı görevlerde yerel native uygulamanın hesaplama avantajı açıkça görülmektedir.

WasmDoc ise büyük telefon görüntülerinde sunucuya aktarım maliyetini ortadan kaldırması ve bazı PDF belgelerinde doğrudan metin katmanından yararlanabilmesi sayesinde avantaj sağlamıştır.

PDF karşılaştırmasında işlem yollarının ve bazı çıktı özelliklerinin farklı olması, sonuçların yorumlanmasında dikkate alınmalıdır. Örneğin Resmî Gazete 05 ve 18 belgelerinde Native hattı birer eşleşme raporlarken WasmDoc sıfır bulgu raporlamıştır. Dolayısıyla süre karşılaştırması tek başına eşdeğer çıktı doğruluğunu kanıtlamamaktadır.

**Veri kaynağı:** `step4_real_architecture_results.json`

---

## 7. İstatistiksel Güvenirlik ve Zero-Egress Doğrulaması

### 7.1. İstatistiksel yöntem

Adım 5 deneylerinde her koşul için beş tekrar gerçekleştirilmiştir. Ortalama işlem sürelerinin belirsizliği Student-t dağılımı kullanılarak değerlendirilmiştir.

| İstatistiksel parametre | Değer |
|---|---:|
| Tekrar sayısı (N) | 5 |
| Güven düzeyi | %95 |
| Serbestlik derecesi | 4 |
| Kritik t değeri | 2.7764 |

Güven aralığı aşağıdaki yöntemle hesaplanmıştır.

\[
GA_{95}=\bar{x}\pm t_{0.975,4}\frac{s}{\sqrt{5}}
\]

Burada \(\bar{x}\) örneklem ortalamasını, \(s\) örneklem standart sapmasını ifade etmektedir.

### Tablo 6 — Soğuk ve sıcak çalıştırma süreleri, Student-t %95 güven aralıkları

Tüm değerler milisaniye (ms) cinsindendir. Güven aralığı sınırları sonuç dosyasından doğrudan alınmıştır.

| Çalışma koşulu | Ölçüm | N | Ortalama | Örneklem SS | Medyan | %95 GA alt | %95 GA üst |
|---|---|---:|---:|---:|---:|---:|---:|
| Soğuk | Üretim uygulaması sayfa yükleme | 5 | 544.5 | 5.3 | 547.8 | 537.9 | 551.2 |
| Soğuk | OpenCV başlatma ve ilk tespit | 5 | 341.7 | 5.2 | 342.3 | 335.2 | 348.2 |
| Soğuk | Tesseract Türkçe model başlatma | 5 | 93.7 | 5.5 | 91 | 86.8 | 100.6 |
| Soğuk | İlk 12 MP çıkarım işlemi | 5 | 831.4 | 12.6 | 827.9 | 815.8 | 847 |
| Soğuk | **12 MP motor toplam süresi** | 5 | **1980.7** | 20.8 | 1981.7 | **1954.8** | **2006.6** |
| Sıcak | **iPhone 13 – 12 MP uçtan uca** | 5 | **1523.8** | 96.7 | 1493.6 | **1403.8** | **1643.9** |
| Sıcak | **DocLayNet dijital PDF** | 5 | **128.7** | 9.2 | 126.7 | **117.2** | **140.1** |
| Sıcak | **Resmî Gazete hibrit PDF, 2 sayfa** | 5 | **4292.2** | 51.3 | 4274.5 | **4228.6** | **4355.9** |

### 7.2. Tekrarlı deneylerde gözlemlenen süreler

| İş yükü | 1. tekrar | 2. tekrar | 3. tekrar | 4. tekrar | 5. tekrar |
|---|---:|---:|---:|---:|---:|
| Soğuk 12 MP toplam | 1981.7 | 2011 | 1955.4 | 1986.6 | 1968.8 |
| Sıcak iPhone 13 | 1687.8 | 1528.2 | 1493.6 | 1457.7 | 1451.8 |
| Sıcak DocLayNet PDF | 126.7 | 142.4 | 121.1 | 133 | 120.2 |
| Sıcak Resmî Gazete PDF | 4323.5 | 4365.2 | 4274.5 | 4240 | 4258 |

Soğuk ve sıcak 12 MP işlem sürelerinin güven aralıkları örtüşmemektedir. Bu bulgu, incelenen çalışma ortamında motorun hazır olmasının gecikme bakımından avantaj sağladığına işaret etmektedir.

Sıcak telefon görüntüsü deneyinde ilk tekrardan son tekrara doğru azalan süreler gözlemlenmektedir. Bu eğilim, önbellek ve çalışma zamanı ısınması gibi etkilerin daha kapsamlı deneylerde ayrıca incelenmesini gerektirmektedir.

### 7.3. Zero-Egress ağ denetimi

Sistemin harici sunuculara veri aktarmadan çalışabildiğini değerlendirmek amacıyla ağ hareketleri HAR kayıtları üzerinden denetlenmiştir.

Sonuç JSON'unda aşağıdaki HAR dosyaları kanıt kaydı olarak belirtilmektedir.

- `benchmarks/results/step5_real/wasmdoc_real_zero_egress.har`
- `benchmarks/results/step5_real/wasmdoc_real_full_pipeline.har`

| Ağ ve çalışma ortamı göstergesi | Sonuç |
|---|---:|
| Tüm oturumlardaki harici origin istekleri | **0** |
| Harici sunuculara yüklenen toplam veri | **0 B** |
| Zero-Egress doğrulaması | Başarılı |
| Cross-Origin Isolation | Doğrulandı |
| SharedArrayBuffer desteği | Doğrulandı |
| Soğuk üretim açılışlarının her birindeki harici istek | 0 |
| Soğuk motor çalıştırmalarının her birindeki harici istek | 0 |
| Soğuk motor çalıştırmalarının her birindeki harici yükleme | 0 B |

Zero-Egress sonuçları, istatistiksel deney dosyasındaki gömülü denetim kaydı ile bağımsız ağ denetimi JSON dosyasında tutarlıdır.

### 7.4. Hava boşluklu çalışma deneyi

CDP üzerinden çevrimdışı çalışma koşulu etkinleştirilerek ağ erişimi olmadan tam görüntü işleme hattı sınanmıştır.

| Çevrimdışı doğrulama ölçütü | Sonuç |
|---|---:|
| CDP çevrimdışı modu | `true` |
| `navigator.onLine` | `false` |
| Çevrimdışı işlem | Başarılı |
| Toplam işlem süresi | 1471.5 ms |
| Tespit edilen kişisel veri | 8 |
| Maskelenen kutu | 8 |
| Üretilen çıktı | 3707082 B |
| Çevrimdışı işlem sırasındaki ağ isteği | 0 |
| Sıcak oturum boyunca harici istek | 0 |

Bu deney, gerekli bileşenler hazır olduğunda sistemin ağ erişimi kesilmiş tarayıcı ortamında belge işleyebildiğini göstermektedir. Deney CDP ağ emülasyonu üzerinden gerçekleştirildiği için fiziksel ağ bağlantısı tamamen sökülmüş bir cihaz üzerinde yapılmış bağımsız bir doğrulama olarak değerlendirilmemelidir.

### 7.5. PWA ve Service Worker çevrimdışı doğrulaması

| PWA doğrulama ölçütü | Sonuç |
|---|---:|
| Service Worker desteği | `true` |
| Service Worker aktif | `true` |
| Sayfanın Service Worker kontrolünde olması | `true` |
| `navigator.onLine` | `false` |
| Çevrimdışı uygulama kabuğu HTTP durumu | 200 |
| Çevrimdışı PDF Worker HTTP durumu | 200 |
| Çevrimdışı PDF Worker boyutu | 1087212 B |
| PWA çevrimdışı kaynak doğrulaması | Başarılı |

Service Worker kapsamı sonuç dosyasında `http://127.0.0.1:4853/wasm-core-converter/` olarak kayıtlıdır.

Deney, uygulama kabuğunun ve PDF Worker bileşeninin çevrimdışı koşulda erişilebilir olduğunu göstermektedir. Özellikle internet bağlantısının sınırlı olduğu ortamlarda ve hassas belge işleme senaryolarında bu özellik önemli bir mimari avantaj sağlamaktadır.

**Veri kaynakları:** `step5_real_statistical_rigor.json`, `step5_real_zero_egress_audit.json`

---

## 8. Eleştirel Değerlendirme, Sınırlılıklar ve Akademik Tartışma

### 8.1. WasmDoc'un avantaj sağladığı senaryolar

| Senaryo | Deneysel bulgu |
|---|---|
| Büyük telefon fotoğrafları | Ölçülen üç telefon görüntüsünde Fiber ve Fast 4G üzerinden HTTP işleminden daha düşük gecikme |
| Düşük bant genişliği | P01 görüntüsünde Slow 4G HTTP işlemine göre 33.68× hızlanma |
| Dijital PDF metin çıkarımı | DocLayNet üzerinde Poppler ile %98.61 ortalama BoW-F1 |
| Düz taranmış belgeler | FUNSD üzerinde 0.9924 ortalama IoU |
| Yerel kişisel veri işleme | Ölçülen oturumlarda 0 B harici veri yükleme |
| Çevrimdışı kullanım | CDP çevrimdışı koşulunda başarılı tam işlem hattı |
| Üstveri temizliği | Gerçek telefon görüntülerinde 22/22 temiz çıktı |
| Bağımsız adli denetim | v2 sürümünde 43/43 başarılı vaka |

En güçlü mimari bulgu, özellikle büyük dosyalarda ağ aktarım maliyetinin ortadan kaldırılmasının toplam kullanıcı gecikmesini azaltabilmesidir. Bunun yanında belgelerin istemci üzerinde tutulması, harici veri aktarımını sınırlamak isteyen uygulamalar açısından önemli bir tasarım özelliğidir.

### 8.2. Native C++ ve sunucu mimarisinin avantaj sağladığı senaryolar

Yerel Native C++ uygulaması, dört görüntü iş yükünün tamamında WasmDoc'tan daha hızlı çalışmıştır. Tüm görüntülerde raporlanan ortalama Wasm/Native süre oranı 2.75'tir.

Küçük dosyalarda hızlı ağ bağlantısının bulunması ve sunucu hesaplama maliyetinin düşük olması durumunda HTTP mimarisi de avantaj sağlayabilmektedir. DocScanner A4 iş yükü bunun açık bir örneğidir.

Yoğun OCR gerektiren bazı hibrit PDF belgelerinde de sunucu tarafında işleme daha düşük gecikme sağlayabilmektedir. Resmî Gazete 18 iş yükünde bu avantaj Fiber ve Fast 4G koşullarında korunmuştur.

Dolayısıyla mimari tercih yapılırken dosya büyüklüğü, belge türü, işleme karmaşıklığı, istemci donanımı, ağ kapasitesi ve gizlilik gereksinimleri birlikte değerlendirilmelidir.

### 8.3. Kişisel veri tespitinde kalan riskler

v2 sürümünün gerçek telefon fotoğraflarında varlık düzeyinde %100 Precision ve %95.73 F1 elde etmesi olumlu bir sonuçtur. Bununla birlikte 10 yanlış negatif bulunması, otomatik anonimleştirme açısından önemli bir risk oluşturmaktadır.

Özellikle e-posta, kişi adı ve IBAN kategorilerindeki kaçırmalar, hassas belgelerin denetimsiz paylaşılması durumunda kişisel veri ifşasına neden olabilir.

Katı eşleştirme F1 değerinin %83.19'dan %82.91'e gerilemesi de sınır belirleme ve maskeleme hassasiyeti bakımından ek çalışmaya ihtiyaç bulunduğunu göstermektedir.

Yüksek hassasiyet gerektiren uygulamalarda otomatik tespit sonrasında kullanıcı doğrulaması ve maskeleme ön izlemesi önerilmektedir.

### 8.4. İngilizce ve bağlamsal anonimleştirme kapsamı

TAB-ECHR deneyinde 127 belge üzerinde hiçbir tahmin üretilmemiştir. Bu sonuç, mevcut Türkçe odaklı kişisel veri tespit yaklaşımının İngilizce hukuki metinlerdeki bağlamsal anonimleştirme gereksinimlerini karşılayamadığını göstermektedir.

Özellikle kişi adları, kurumlar, konumlar, tarih ifadeleri ve dolaylı tanımlayıcılar için dil ve bağlam bilgisi kullanan ek varlık tanıma yöntemlerinin değerlendirilmesi gerekmektedir.

TAB sonuçları dikkate alındığında WasmDoc'un mevcut sürümünün genel amaçlı, çok dilli hukuki anonimleştirme çözümü olarak tanımlanması bilimsel açıdan desteklenmemektedir.

### 8.5. Geometri ve OCR sınırlılıkları

DocScanner deneylerinde makbuz ve kitap sayfalarının diğer belge türlerine göre daha düşük ortalama IoU değerlerine sahip olması, belge geometrisi algoritmasının zorlayıcı örneklerde geliştirilmesi gerektiğini göstermektedir.

Özellikle aşağıdaki alanlar öncelikli iyileştirme konusu olarak değerlendirilebilir.

- Kısmen kadraj dışında kalan belgeler.
- S3 ve S4 zorluk seviyesindeki görüntüler.
- Makbuz ve kitap sayfalarında yanlış belge bölgesi seçimi.
- Düşük kaliteli OCR çıktılarında kişi adı ve e-posta tanıma.
- Makbuzlarda yapılandırılmış alanların korunması.
- Belge türüne göre uyarlanabilir görüntü ön işleme.

SROIE üzerinde WER iyileşmesine rağmen alan Recall değerinin düşmesi, genel OCR metrikleri ile uygulamaya özgü bilgi çıkarımı başarımının ayrı değerlendirilmesi gerektiğini göstermektedir.

### 8.6. İstatistiksel ve metodolojik sınırlılıklar

Çalışmanın sonuçları aşağıdaki sınırlar içerisinde yorumlanmalıdır.

1. **Donanım çeşitliliği sınırlıdır.** Performans deneyleri Apple M2 ve 8 GB RAM ortamında gerçekleştirilmiştir. iPhone 13 görüntü kaynağıdır. İşlem süreleri telefon üzerinde gerçekleştirilmiş ölçümleri temsil etmemektedir.

2. **Tekrar sayısı sınırlıdır.** N=5 tekrar, ortalama süreler için güven aralığı hesaplanmasına imkân vermektedir. Daha güçlü istatistiksel çıkarımlar için daha yüksek tekrar sayıları gereklidir.

3. **İstatistiksel güvenirlik deneyleri belirli iş yükleriyle sınırlıdır.** Adım 5'teki güven aralıkları, Adım 4'teki sekiz iş yükünün bütün mimari ve ağ kombinasyonlarına genellenemez.

4. **Sürümler arası karşılaştırma betimseldir.** Ablasyon sonuçlarında performans farkları raporlanmıştır. Eşleştirilmiş anlamlılık testleri veya doğruluk metrikleri için güven aralıkları verilmemiştir.

5. **PDF işlem yolları farklıdır.** Native ve WasmDoc uygulamalarının farklı metin çıkarım stratejileri kullanması, çalışma zamanı performansının tek başına karşılaştırılmasını sınırlandırmaktadır.

6. **Ağ koşulları emülasyonla oluşturulmuştur.** CDP profilleri kontrollü karşılaştırma sağlamaktadır. Gerçek mobil ağlardaki değişkenlik, paket kaybı ve anlık bağlantı sorunlarının tamamı bu deneylerle temsil edilmemektedir.

7. **Eksik karşılaştırma koşulları bulunmaktadır.** v2 kısmi kadraj, v2 `scan_bw`, iki telefon görüntüsünün Slow 4G sonuçları ve v2 için tekrarlanmış kapsamlı mimari ölçümler mevcut JSON dosyalarında bulunmamaktadır.

8. **Zero-Egress doğrulamasının kapsamı sınırlıdır.** Sonuçlar test edilen oturumlarda harici veri aktarımı gerçekleşmediğini göstermektedir. HAR dosyalarının içerikleri bu rapor kapsamında ayrıca incelenmemiş, JSON denetim sonuçları esas alınmıştır.

9. **Adli denetim örneklemle sınırlıdır.** 43 başarılı test vakası bütün olası belge biçimlerinde mutlak veri güvenliği garantisi sağlamamaktadır.

### 8.7. Aynı sınıf (eğitimsiz / hazır motor / istemci tarafı) literatür konumlandırması

Eğitilmiş derin öğrenme ve bulut tabanlı sistemler üst tavan (upper bound) referansı olarak faydalı olmakla birlikte, WasmDoc'un gerçek bilimsel karşılaştırma sınıfı **sıfır-eğitimli, hazır motor veya istemci tarafı WebAssembly** çözümleridir:

| Katman | Aynı Sınıf Literatür Referansı | Referans Bulgusu | WasmDoc v2 Konumu |
| :--- | :--- | :--- | :--- |
| **Belge geometrisi (eğitimsiz)** | Standart yalın OpenCV (bu çalışma, Bölüm 2.3) & Tropin vd. (2021, *Computer Optics*, arXiv:2106.09987 — MIDV-500 cihaz içi derin öğrenmesiz Hough) | Yalın OpenCV: DocScanner ort. IoU `0.5722` (Pass@80 `%31.3`), MIDV-500 ort. IoU `0.3846`, FUNSD `21/50` aşırı kırpma | DocScanner ort. `0.8699` / medyan `0.9739` (Pass@80 `%87.5`), MIDV-500 ort. `0.7567` (Full `0.8146`), FUNSD `2/50` (`0.9924`) |
| **OCR (eğitimsiz hazır motor)** | Jaume, Ekenel & Thiran (ICDAR 2019, arXiv:1905.13538 — FUNSD yeniden eğitilmemiş ham Tesseract tabanı) & ham Tesseract.wasm (v1) | Orijinal FUNSD makalesinde eğitimsiz Tesseract kelime tespiti `F1 = 0.54` (`P=%45.4, R=%68.0`); ham `Tesseract.wasm` v1 `WER=%57.18` | Tarayıcı içi gürültü filtreli `Tesseract.wasm` v2 ile `FUNSD WER %40.34` (`-16.84` puan), `iPhone WER %21.98` (`-14.83` puan) |
| **PII tespiti (kural / hazır tanıyıcı)** | Microsoft Presidio (sunucu tarafı Python + kural/regex tabanı) | Kutudan çıktığı hâliyle Türkçe `TCKN/VKN/Plaka` Recall `%0`; yerel KVKK için özel checksum tanıyıcı ve sunucu kurulumu gerektirir | Sıfır sunucu, tarayıcı içi checksum + bağlamsal Türkçe kurallarla gerçek iPhone 13 görüntülerinde `P=%100`, `R=%91.80`, `F1=%95.73` (`0` FP) |
| **Wasm vs Native çalışma zamanı** | Jangda, Powers, Berger & Guha (USENIX ATC 2019 — *"Not So Fast: Analyzing the Performance of WebAssembly vs. Native Code"*) | Chrome'da WebAssembly Native koda göre ortalama `1.55×`, tepe `2.5×` yavaşlama gösterir | 12 MP gerçek fotoğraflarda `2.59×` Wasm/Native oranı Jangda vd. Chrome tepe bandıyla uyumludur; ağ aktarımı eklendiğinde Fiber/4G'de sunucuyu geçer |

---

## 9. Sonuç

Gerçek veri setleri üzerinde gerçekleştirilen deneyler, WasmDoc'un tarayıcı tabanlı belge işleme, OCR, kişisel veri tespiti ve üstveri temizliği alanlarında uygulanabilir bir mimari sunduğunu göstermektedir.

v1 ve v2 sürümleri arasındaki karşılaştırmada özellikle aşağıdaki sonuçlar öne çıkmaktadır.

- FUNSD düz tarama koruması 42/50'den 48/50'ye yükselmiştir.
- MIDV-500 ortalama IoU değeri 0.7185'ten 0.7567'ye yükselmiştir.
- Gerçek iPhone 13 görüntülerinde OCR WER değeri %36.81'den %21.98'e düşmüştür.
- Kişisel veri tespitinde varlık düzeyi F1 değeri %92.04'ten %95.73'e yükselmiştir.
- Bağımsız adli denetim başarısı 41/43'ten 43/43'e ulaşmıştır.
- Ağ denetimlerinde harici sunuculara yüklenen veri miktarı 0 B olarak ölçülmüştür.
- Çevrimdışı tam belge işleme ve PWA kaynak erişimi doğrulanmıştır.

Mimari performans açısından yerel Native C++ uygulaması görüntü işleme görevlerinde hesaplama avantajını korumaktadır. WasmDoc ise büyük dosyaların sunucuya aktarılmasını gerektiren senaryolarda, kısıtlı ağ koşullarında ve doğrudan metin katmanından yararlanılabilen PDF belgelerinde rekabetçi sonuçlar elde etmiştir.

**Çalışmanın temel bulgusu, istemci tarafında WebAssembly ile belge işlemenin, özellikle veri mahremiyeti ve ağ aktarım maliyetinin belirleyici olduğu senaryolarda uygulanabilir bir alternatif sunmasıdır.**

Bununla birlikte kalan kişisel veri kaçırmaları, İngilizce bağlamsal anonimleştirme eksikliği, zorlayıcı belge geometrileri ve makbuz OCR başarımı, sistemin sonraki geliştirme aşamalarında öncelikli olarak ele alınmalıdır.

---

## Ek A — Deney Sonuçlarının İzlenebilirliği

Raporun hazırlanmasında aşağıdaki 10 sonuç dosyası doğrudan okunmuştur.

| No. | Sonuç dosyası | Kullanılan değerlendirme |
|---|---|---|
| 1 | `benchmarks/results/step1/geometry_results.json` | Geometri, IoU, NCE ve düz tarama |
| 2 | `benchmarks/results/step1/ocr_external_results.json` | FUNSD ve SROIE OCR |
| 3 | `benchmarks/results/step1/real_camera_results.json` | Gerçek kamera, OCR, PII ve üstveri |
| 4 | `benchmarks/results/step2_real/step2_real_results.json` | TAB, DocLayNet ve Resmî Gazete |
| 5 | `benchmarks/results/step3_real/step3_real_forensic_results.json` | v1 bağımsız adli denetim |
| 6 | `benchmarks/results/step4_real/step4_real_architecture_results.json` | Mimari ve ağ performansı |
| 7 | `benchmarks/results/step5_real/step5_real_statistical_rigor.json` | Tekrarlı ölçümler ve güven aralıkları |
| 8 | `benchmarks/results/step5_real/step5_real_zero_egress_audit.json` | Zero-Egress, çevrimdışı çalışma ve PWA |
| 9 | `benchmarks/results/v2_ablation/v1_vs_v2_ablation.json` | Sürümler arası karşılaştırma |
| 10 | `benchmarks/results/v2_ablation/step3_real_v2/step3_real_forensic_results.json` | v2 bağımsız adli denetim |
| 11 | `benchmarks/results/v2_ablation/vanilla_opencv_baseline.json` | Aynı sınıf (eğitimsiz) yalın OpenCV taban karşılaştırması |

### Deney kayıtlarının sürüm bilgileri

| Deney grubu | JSON `gitCommit` | Dondurulmuş motor / karşılaştırma sürümü |
|---|---|---|
| Adım 1 – Geometri, OCR ve gerçek kamera | `46d7585` | Ablasyon temel sürümü `1905266` |
| Adım 2 – Literatür veri setleri | `26407cb` | `1905266` |
| Adım 3 – Adli denetim | `144a8b7` | `1905266` |
| Adım 4 – Mimari performans | `06febcd` | `1905266` |
| Adım 5 – İstatistik ve ağ denetimi | `67fb390` | `1905266` |
| v1–v2 ablasyon karşılaştırması | `5c056c4` (v2) | `1905266` (v1) |
| v2 adli denetim | `5c056c4` | `1905266` referans motor kaydı |

**Raporlama notu:** Sayısal sonuçlar kaynak JSON dosyalarındaki hassasiyetle aktarılmıştır. Dosya bazlı hata sayımları ilgili ham kayıtlardan elde edilmiştir. Raporlanmayan ölçümler için interpolasyon, tahmin veya yuvarlama yapılmamıştır.