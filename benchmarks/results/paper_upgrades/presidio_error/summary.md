# WasmDoc v2 Hakem-Kritik Analizleri: Adil Presidio Karşılaştırması, Kök Neden Hata Analizi ve Rakip Matrisi

Bu özet, WasmDoc v2 makalesi için yürütülen üç bağımsız değerlendirmenin doğrulanmış sonuçlarını bir araya getirir:
1. **Adil Microsoft Presidio Karşılaştırması** (`presidio_tr_comparison.json`, `presidio_tr_comparison.csv`)
2. **Kök Neden Hata Analizi** — 10/10 kaçırılan PII + 2/2 aşırı kırpılan FUNSD belgesi (`error_analysis.json`, `error_analysis.csv`)
3. **Rakip Web / PDF / OCR Özellik ve Gizlilik Matrisi** (`competitor_matrix.json`, `competitor_matrix.md`)

---

## 1. Adil Presidio Karşılaştırması (22 Gerçek iPhone 13 Fotoğrafı, 122 PII Varlığı)

Tüm sistemler **birebir aynı 22 gerçek iPhone 13 OCR çıktısı** (WasmDoc v2 `Tesseract.wasm tur + filterNoise=true`; 18 pozitif belge + 4 sıfır-PII negatif kontrol belgesi, 9 KVKK kategorisinde toplam 122 gerçek PII varlığı) ve **birebir aynı varlık-düzeyi eşleme/tekilleştirme protokolü** ile değerlendirilmiştir. Presidio tarafı izole `/tmp/wasmdoc_presidio_venv` ortamında `presidio-analyzer 2.2.366`, `spacy 3.8.21` ve `en_core_web_lg 3.8.0` (~400.7 MB; soğuk başlatma 764.6 ms) ile çalıştırılmıştır.

| Sistem / Yapılandırma | Çalışma Modeli | 0-Yükleme | TP | FP | FN | Precision (%) | Recall (%) | F1 (%) | Aşırı Karartma (%) | Zor-Negatif FP | Negatif Kontrol FP (4 belge) | Ort. Gecikme (ms) |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Presidio Varsayılan (Kutudan Çıktığı Gibi, Tüm Tanıyıcılar) | Python Sunucu + spaCy `en_core_web_lg` | Hayır | 34 | 465 | 88 | 6.81 | 27.87 | 10.95 | 93.19 | 23 | 127 | 18.67 |
| Presidio Varsayılan (Yalnızca KVKK Eşlenebilir Varlıklar) | Python Sunucu + spaCy `en_core_web_lg` | Hayır | 34 | 309 | 88 | 9.91 | 27.87 | 14.62 | 90.09 | 19 | 77 | 16.17 |
| Presidio + TR Regex + spaCy NER (Checksum Yok) | Python Sunucu + spaCy + TR `PatternRecognizer` | Hayır | 81 | 195 | 41 | 29.35 | 66.39 | 40.70 | 70.65 | 7 | 65 | 13.02 |
| Presidio + TR Regex (spaCy PERSON Kapalı, Checksum Yok) | Python Sunucu + TR `PatternRecognizer` | Hayır | 77 | 12 | 45 | 86.52 | 63.11 | 72.99 | 13.48 | 5 | 5 | 11.81 |
| Presidio + TR Regex + Checksum (OCR Toleransı Yok) | Python Sunucu + TR Checksum Tanıyıcılar | Hayır | 77 | 0 | 45 | 100.00 | 63.11 | 77.39 | 0.00 | 0 | 0 | 12.23 |
| **WasmDoc v2 (Tarayıcı Wasm, Tam Checksum + OCR Toleransı)** | **%100 İstemci Tarayıcı Wasm/JS (0 MB Sunucu)** | **Evet** | **112** | **0** | **10** | **100.00** | **91.80** | **95.73** | **0.00** | **0** | **0** | **0.1004** |

### Temel Bulgular
- **Adil Temel Doğrulaması (Temiz Metin Üst Sınırı):** Hazırlanan `Presidio + TR Regex + Checksum` yapılandırması temiz dijital HTML referans metninde **%91.80 Recall (112/122), %100.00 Precision (0 FP), %95.73 F1** elde ederek yapay/zayıf bir karşılaştırma olmadığını kanıtlar (`Presidio + TR Regex` temiz metinde %91.80 Recall, %88.89 Precision, 14 FP, %90.32 F1; `WasmDoc v2` %100.00 F1, 122/122).
- **Gerçek Kamera OCR Bozulmalarının Etkisi:** Aynı 22 fotoğrafın gerçek OCR çıktılarında `Presidio + TR Regex + Checksum` Recall değeri **-28.69 puan düşerek %63.11'e (77/122)**, F1 ise **%77.39'a** geriler:
  - **E-posta (`0/18` → `13/18`):** 18 e-postanın tamamında Tesseract `@` karakterini `&`, `©`, `G` veya `B` olarak bozduğu için standart e-posta regexi **%0.00** Recall verirken WasmDoc v2'nin etiketli OCR-dayanıklı e-posta katmanı **%72.22 (13/18)** kurtarma sağlar.
  - **Telefon (`12/22` → `22/22`):** `+90` önekli 10 telefonun tamamında OCR öneki `4-90`, `490`, `-90` biçiminde bozmuş veya düşürmüştür; WasmDoc v2 tümünü **%100.00 (22/22)** yakalar.
  - **IBAN (`4/8` → `6/8`):** `P05` fotoğraflarında `TR04` -> `TRO4` (`0`→`O`) bozulması standart TR IBAN regexinde kaçırılırken WasmDoc v2'nin `O/I→0/1` onarımı + Mod-97 kontrolü her ikisini kurtarır.
- **Checksum'ın Aşırı Karartmayı Önleme Rolü:** `Presidio + TR Regex (Checksum Yok)` modunda 11 haneli geçersiz referans/ürün kodları (ör. `80491234560`, `61928374650`, `55512345678`) ve IBAN içindeki 16 haneli bloklar **12 yanlış pozitif (%13.48 aşırı karartma; sıfır-PII P09 belgesinde 5 FP)** üretir; matematiksel checksum bu oranı **%0.00 (0 FP)** düzeyine indirir. İngilizce spaCy NER (`en_core_web_lg`) Türkçe belgelerde açık bırakıldığında 183–197 sahte `PERSON` üretir.
- **Mimari ve Gecikme Avantajı:** WasmDoc v2 PII motoru ~31 KB JS koduyla belge başına ortalama **0.1004 ms** (medyan **0.0893 ms**) sürede çalışır; Presidio Varsayılan'dan **186.0×**, `Presidio + TR Regex + Checksum`'dan **121.8×** daha hızlıdır ve belgeyi hiçbir Python/NLP sunucusuna çıkarmadan **0 bayt ağ çıkışı** ile işler.

---

## 2. Kök Neden Hata Analizi (10/10 Kaçırılan PII + 2/2 Aşırı Kırpılan FUNSD Belgesi)

> **Veri Gizliliği Notu:** 22 gerçek iPhone 13 fotoğrafının tamamı sentetik KVKK test belgelerinin (ör. `deneme.org`, `kurumsal-ornek.com`, `ticaret-ornek.com.tr`) gerçek kamera çekimleridir; hiçbir gerçek kişisel veri içermez. Raporlamada yine de gizlilik-tasarımı gereği maskeli önizlemeler verilmiştir.

### 2A. 22 Gerçek iPhone 13 Fotoğrafında Kaçırılan 10/122 PII Varlığının Tam Dökümü

Temiz referans metinde WasmDoc v2 **122/122 (%100 Recall, 0 FP)** yakalamakta ve OCR gürültü filtresi (`filterNoise=true`) bu 10 kaçırmanın **0/10**'unun tekil nedeni olmaktadır (filtresiz OCR çıktısında da aynı 10 varlık kaçırılmaktadır).

| # | Belge | PII Türü | Maskeli Önizleme | OCR Çıktı Kesiti | Kök Neden Sınıfı |
|---|---|---|---|---|---|
| 1 | `P02_egik.jpg` | `EMAIL` | `ke***@deneme.org` | `...veya kerem.yalcin&deneme.org adresinden...` | Etiketsiz serbest metinde OCR `@` → `&` bozulması |
| 2 | `P02_kirisik.jpg` | `EMAIL` | `ke***@deneme.org` | `...veya kerem.yalcin©deneme.org adresinden...` | Etiketsiz serbest metinde OCR `@` → `©` bozulması |
| 3 | `P03_daginik.jpg` | `PERSON` | `Zey***lıç` | `Müşteri Adı: Zeynep Kılıç Ekstre Referans: 80491234560` | İki sütunlu satır birleşmesi + rakam/`Referans` koruma filtresi reddi |
| 4 | `P03_daginik.jpg` | `IBAN` | `TR6*** 56` | `...IBAN: TR62 0001 0012 3456 7890 1234 \n GSM: 0505 741 29 63 56` | İki sütunlu satır kırılması + sütunlar arası token araya girmesi |
| 5 | `P03_normal.jpg` | `PERSON` | `Zey***lıç` | `Müşteri Adı: Zeynep Kılıç Ekstre Referans: 80491234560` | İki sütunlu satır birleşmesi + rakam/`Referans` koruma filtresi reddi |
| 6 | `P03_normal.jpg` | `IBAN` | `TR6*** 56` | `...IBAN: TR62 0001 0012 3456 7890 1234 \n GSM: 0505 741 29 63 56` | İki sütunlu satır kırılması + sütunlar arası token araya girmesi |
| 7 | `P05_kirisik.jpg` | `PERSON` | `Eli***lan` | `2. Kiracı Bilgileri \n T.C. Kimlik No: 63914827538` | Fiziksel kağıt kırışıklığı nedeniyle ham OCR tam satır kaybı |
| 8 | `P05_normal.jpg` | `EMAIL` | `el***@kurumsal-ornek.com` | Filtreli: `E-posta:` (Ham: `E-posta: elif. arslan©kurumsal-ornek.com`) | OCR boşluk ekleme + `@` → `©` bozulması + düşük güvenli token budaması |
| 9 | `P07_golge.jpg` | `EMAIL` | `mu***@ticaret-ornek.com.tr` | `Gönderen: Murat Yıldırım <murat.yildirimGticaret-ornek.com.tr>` | RFC-5322 `<...>` içinde OCR `@` → `G` bozulması (`E-posta:` etiketi dışı) |
| 10 | `P07_normal.jpg` | `EMAIL` | `mu***@ticaret-ornek.com.tr` | `Gönderen: Murat Yıldırım <murat.yildirim©ticaret-ornek.com.tr>` | RFC-5322 `<...>` içinde OCR `@` → `©` bozulması (`E-posta:` etiketi dışı) |

- **Kategori Dağılımı:** 5 `EMAIL` (%50), 3 `PERSON` (%30), 2 `IBAN` (%20). `TCKN`, `VKN`, `PHONE`, `BIRTH_DATE`, `ADDRESS`, `CREDIT_CARD` kategorilerinde **0 kaçırma (%100 Recall)**.
- **Adli Denetim (`step3_real_v2`) Çapraz Kontrolü:** 43/43 gerçek dosya (%100 geçiş; 12/12 Resmî Gazete rewrite+flatten, 6/6 DocLayNet rewrite+flatten, 7/7 gerçek akıllı telefon fotoğrafı; 0 artık hassas etiket, 0 görsel OCR sızıntısı).

### 2B. FUNSD 50 Tarama Setinde Aşırı Kırpılan 2/50 Belgenin Geometrik Kök Nedeni

WasmDoc v2, FUNSD 50 tarama belgesinin **48/50'sinde** düz taramayı doğrudan tanıyıp (`flat_document`, IoU=1.0000; 50 belge ort. IoU=**0.9924**) iç tablo kutularına aşırı kırpmayı tamamen önlemiştir. `<0.85` IoU altında kalan **2/50** belge aşağıdadır:

| Belge Dosya Adı | Yöntem | IoU / Alan Oranı | Tahmin Çerçevesi | Düz-Tarama Kenar Beyazlık Oranları (`T/B/L/R`) | Dış %5 Koyuluk (`T/B/L/R`) | Geometrik Kök Neden |
|---|---|---|---|---|---|---|
| `87137840.png` | `fallback` | `0.81` / `0.81` | `[%5–%95] × [%5–%95]` | `0.7522 / 0.2511 / 0.8475 / 0.9672` (`meanChroma=0`) | `%24.1 / %57.0 / %8.2 / %2.1` | Alt kenar boyunca uzanan kalın siyah fotokopi tarama şeridi (`bottomWhiteRatio=0.2511 < 0.45`) Koşul-2 eşiğini düşürdü; dış kontur doğrulanamayınca güvenli `%5` içe çekilmiş `fallback` dörtgeni (0.90×0.90=0.81) döndürüldü. |
| `87594142_87594144.png` | `fallback` | `0.81` / `0.81` | `[%5–%95] × [%5–%95]` | `0.4286 / 0.4220 / 0.9401 / 0.8395` (`meanChroma=0`) | `%37.8 / %48.2 / %1.6 / %12.9` | Hem üst hem alt kenardaki kalın siyah arşiv/mikrofilm şeritleri (`min=0.4220 < 0.45`, `ikinci-min=0.4286 < 0.72`) düz-tarama korumasını devre dışı bıraktı; aynı deterministik `%5` `fallback` dörtgeni (IoU=0.81) üretildi. |

Önemli bulgu: Bu 2 belgenin **hiçbiri** iç tablo/başlık kutusu yanlış kırpması değildir; her ikisi de kalın siyah fotokopi kenar bandı nedeniyle düz-tarama eşiğini geçemeyip muhafazakâr `%5` marjlı varsayılan çerçeveye (`IoU=0.81`) düşen monokrom arşiv taramalarıdır.

---

## 3. Rakip Web / PDF / OCR Özellik ve Gizlilik Matrisi Özeti

Ayrıntılı tablo ve doğrulanan tüm canlı kaynak URL'leri `competitor_matrix.md` ve `competitor_matrix.json` dosyalarındadır. Öne çıkan karşılaştırma bulguları:
- **Bulut SaaS araçları (`iLovePDF`, `Smallpdf`, `Adobe Acrobat Web`, `PDF24 Web`):** Dosyaları işlemek için uzak sunuculara yükler (0-egress garantisi yoktur; gelişmiş OCR ve kalıcı redaksiyon çoğunlukla ücretli abonelik veya masaüstü Pro lisansı gerektirir; yerleşik Türkçe KVKK TCKN/VKN/bağlamsal tespiti sunmazlar).
- **Öz-barındırılan sunucu (`Stirling-PDF`):** Üçüncü taraf bulutu ortadan kaldırır ancak Docker/Java sunucu kurulumu ve yerel sunucuya HTTP aktarımı gerektirir; tarayıcı-içi çevrimdışı PWA veya yerleşik Türkçe KVKK checksum motoru içermez.
- **İstemci tarafı tarayıcı araçları (`BentoPDF`, `SimplePDF`):** Sıfır-yükleme gizliliğini sağlar (`BentoPDF` Wasm + PWA + Tesseract OCR sunar; `SimplePDF` JS editördür). Ancak hiçbiri mobil kamera perspektif düzeltme + Türkçe OCR gürültü filtresi + yerleşik KVKK checksum/bağlamsal otomatik PII tespiti + geri döndürülemez alt-kelime karartma + ExifTool/qpdf doğrulamalı yapısal PDF (`%%EOF`/`ObjStm`/`XMP`) ve kayıpsız JPEG EXIF temizliğini tek bir çevrimdışı PWA içinde birleştirmez.
