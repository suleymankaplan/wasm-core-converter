# WasmDoc: İstemci Taraflı Belge İşleme ve Türkçe Kişisel Veri Karartma İçin Gizlilik Odaklı, Çevrimdışı Öncelikli Bir WebAssembly Mimarisi — Birleşik Bilimsel Deney Paketi

> **İngilizce Önerilen Başlık:** *WasmDoc: A Privacy-Preserving, Offline-First WebAssembly Architecture for Client-Side Document Processing and Turkish PII Redaction*

- **Dondurulmuş Nihai Motor:** WasmDoc `v2.2` (`c203c24`, `src` ağaç özeti `21236d2c4571fb9e316f509a221df9c6d5fe0852`) · **Rapor Derleme Commit:** `51185be`
- **Çalışma Soruları:** **RQ1** (Ağ geçiş eşiği ve analitik model) · **RQ2** (Geometri, OCR ve PII bileşen ablasyonu) · **RQ3** (Metinsel PII F1 vs gerçek görsel karartma ve gizlilik–kullanılabilirlik ödünleşimi) · **RQ4** (Çoklu cihaz, bellek kararlılığı, çevrimdışı gizlilik ve dış doğrulama).
- **Ana Yapı:** 7 Ana Tablo + 5 Yayın Kalitesinde Vektörel Şekil ([figures/](figures/)) + 3 Ek Bölüm (Rakip Matrisi, İddia Disiplini/Sınırlılıklar, Tekrarlanabilirlik).

## Araştırma Soruları ve Temel Bilimsel Bulgular

1. **RQ1 — Performans ve Mimari Sınır:** Yalnızca 4 kalibrasyon belgesinde fit edilen analitik model ($T_{\text{server}} = T_{\text{native}} + 8 S_{\text{in}}/B_{\text{up}} + 8 S_{\text{out}}/B_{\text{down}} + T_{\text{network}}$), **4 ayrı örneklem-dışı doğrulama belgesinde** `T_server` için **`%1,41` MAPE** ve geçiş eşiği ($B_{\text{critical}}$) için **`%0,00`–`%-1,79`** bağıl hata elde etti. WasmDoc, 12 MP mobil fotoğraflarda (`4,2 MB`) **`55,15 Mbps`** yükleme hızına kadar (Fiber'de `1,88×`, Fast 4G'de `6,39×`, Slow 4G'de `39,65×`), dijital PDF'lerde ise **`>100 Mbps`** hızlarında bile sunucudan hızlıdır; buna karşılık küçük boyutlu, çok sayfalı OCR ağırlıklı PDF'lerde (`rg_14`: `1,17 Mbps`, `rg_18`: `2,37 Mbps`) sunucu paralelliği öne geçer.
2. **RQ2 — Bileşen Katkıları ve İstatistiksel Güvenilirlik:** 12 varyantlı PII ablasyonunda (`0/350` parite farkı) `Regresyon-120` üzerinde Esnek F1 `A0 %49,63 → A5 %96,45`, Görsel Kapsam `%44,53 → %93,44` yükselmiştir. Checksum çıkarıldığında negatif kontrol yanlış pozitifleri `0/24 → 24/24` sıçramaktadır. Geometri ablasyonunda düz tarama koruması FUNSD hatalı kırpmasını `%98 → %4` düşürür (`p_Holm = 9,95e-14`); `v2.2` PII token koruması SROIE CER'i `-0,52` puan iyileştirip (`p_Holm = 0,0042`) genel OCR'da regresyon oluşturmamıştır.
3. **RQ3 — Metinsel F1 vs Gerçek Görsel Karartma:** `Tam v2.2 − Kişi Yayılımı` çıkarıldığında metin Esnek F1 hiç değişmezken (`%96,45`), Belge Görsel ≥%95 başarısı **`-17,71` puan** (`%68,75 → %51,04`) düşmektedir. Güvenlik payı taramasında `v2.2` varsayılanı Pareto dizindedir (`8–12 px`'de gereksiz alan `4,3×–40×` büyürken harici OCR sızıntısı kaçırılan varlıklar nedeniyle azalmamaktadır). `=%100` eşiğindeki kutu-alanı düşüşü (`-14,58` ila `-18,75` puan), adaptif mürekkep ağırlıklı kapsamda büyük ölçüde kaybolmaktadır (`%65,63` / `%69,38` / `%70,00`).
4. **RQ4 — Taşınabilirlik, Bellek ve Sınır Koşulları:** 5 fiziksel cihaz ve 8 tarayıcı ortamında 12 MP belge `1,38–3,59 sn` aralığında, 30 ve 50 sayfalık hibrit PDF'ler `0 OOM` ile (`JSHeap 19,1–23,0 MB`) işlenmiştir. Harici belge yüklemesi `0 B`, mekanizma piksel bütünlüğü `%100 #000000` olmakla birlikte belge-düzeyi eksiksiz otomatik karartma `%66,7–%70` aralığında kaldığından sistem **insan onaylı çevrimdışı karartma yardımcısı** olarak konumlandırılmıştır.

## Şekil 1 — Sistem Mimarisi ve Çevrimdışı Güven Sınırı
![Şekil 1](figures/fig1_system_architecture.svg)

## Tablo 1 — Veri Setleri, Bilimsel Roller ve Dondurulmuş Motor Sürümleri
| Veri Kümesi / Sürüm | Örneklem & Küme Birimi | Etiketli PII / İçerik | Bilimsel Rol ve Kapsam |
| --- | --- | --- | --- |
| **WasmDoc v1** (`1905266`) | `src` ağaç: `9b1adaf478` | — | Eski taban referans (geometri/OCR v1→v2 ablasyonu) |
| **WasmDoc v2** (`56dfac3`) | `src` ağaç: `82ae00ed1b` | — | Başlangıç referansı (`5c056c4` ile özdeş) |
| **WasmDoc v2.1** (`9d7e2bd`) | `src` ağaç: `2f7b94b5b1` | — | Görülmemiş Holdout-120 doğrulaması + Native Hybrid CMap eşitliği |
| **WasmDoc v2.2** (`c203c24`) | `src` ağaç: `21236d2c45` | — | **Nihai dondurulmuş motor** (WP3–WP11 tüm yeni deneyler) |
| iPhone 13 Kamera (22 Foto) | 22 çekim = 11 temel belge × 2 (9 poz + 2 neg) | 122 sentetik PII (9 kat.) | Sentetik içerikli gerçek fiziksel kamera fotoğrafları; temel belge kümeli |
| Türkçe PDF Korpusu (16 PDF) | 8 dijital + 4 taranmış + 4 negatif kontrol | 112 sentetik PII | Dijital/taranmış PDF karartma ve qpdf yapısal temizlik denetimi |
| WasmDoc-Synth-KVKK-160 | 160 belge (4 tür × 4 katman S1–S4) | 1.040 PII + 1.000 tuzak | Sentetik geliştirme/eski doğrulama kümesi (piksel-kesin GT kutuları) |
| WasmDoc-Synth-KVKK-Holdout/Reg. | 120 belge (96 poz + 24 neg; 6 yeni şablon) | 624 PII (9 kat.) | v2.1 için görülmemiş Holdout; v2.2 için Regresyon kümesi |
| WasmDoc-Pilot-48 | 48 belge (40 poz + 8 neg; 4 yeni şablon) | 80 PII (PERSON/EMAIL) | Kontrollü pilot doğrulaması (görülmemiş etiket sınırı testi) |
| DocScanner / MIDV-500 / FUNSD / SROIE | 48 / 60 (K=11 video) / 50 / 30 gerçek görsel | Maske/Köşe & OCR GT | Kamuya açık dış benchmarklarda geometri ve OCR ablasyonu |
| Bant Genişliği İş Yükleri (8 Belge) | 4 kalibrasyon + 4 ayrı doğrulama (66 KB–4,2 MB) | 11 ağ profili × N=5 (480 koşu) | Kontrollü tek etkenli geçiş eşiği ve analitik M1 model doğrulaması |

## Tablo 2 — Belge Geometrisi ve OCR Gürültü Filtresi Ablasyonu (Bootstrap, Kesin McNemar, Holm)
| Veri Kümesi & Metrik | Karşılaştırma (A → B) | A → B | Δ (%95 Bootstrap GA) | İkili / Ek Kanıt | p_Holm |
| --- | --- | --- | --- | --- | --- |
| DocScanner-48 (IoU) | Vanilla OpenCV → Tam v2 | 0.5722 → 0.8699 | **+0.2978** [0.2028, 0.3923] | Pass@80: +56.25 p (28/1) | 0.0014 (McN: 7.82e-7) |
| DocScanner-48 (IoU) | WasmDoc v1 → Tam v2 | 0.8702 → 0.8699 | -0.0003 [-0.0021, 0.0013] | Pratik/istatistiksel fark yok | 1 |
| MIDV-500-60 (IoU, N=60) | Vanilla OpenCV → Tam v2 | 0.3846 → 0.7567 | **+0.372** [0.2989, 0.4462] | Pass@80: +40 p (24/0) | 0.0014 (McN: 8.34e-7) |
| MIDV-500-60 (IoU, N=60) | v2 − Kromatiklik → Tam v2 | 0.718 → 0.7567 | **+0.0386** [0.0141, 0.0688] | Kare düzeyi anlamlı | 0.0014 |
| MIDV-500-60 (IoU, K=11) | v2 − Kromatiklik → Tam v2 | 0.718 → 0.7567 | +0.0386 [0.0001, 0.0858] | Video küme (p_boot=0.0366) | 0.2196 |
| MIDV-500-60 (IoU, K=11) | v2 − ConvexHull → Tam v2 | 0.7611 → 0.7567 | -0.0045 [-0.033, 0.0334] | Gürültü içinde (anlamsız) | 1 |
| FUNSD-50 (Düz Tarama) | v2 − Düz Tarama Kor. → Tam v2 | 0.5727 → 0.9924 | **+0.4197** [0.3372, 0.5096] | Hatalı kırpma %98→%4 (0/47) | 0.0014 (McN: 9.95e-14) |
| FUNSD-50 (OCR WER) | Ham OCR → Tam v2.2 (+Token) | %57.18 → %40.65 | **-16.53 p** [-22.39, -11.89] | BoW-F1 +4,21 p | 0.0016 |
| SROIE-30 (OCR WER) | Ham OCR → Tam v2.2 (+Token) | %70.62 → %62.86 | **-7.77 p** [-11.44, -4.57] | BoW-F1 +1,99 p · Alan −2,5 p (NS) | 0.0016 |
| iPhone-22 (OCR WER, K=11) | Ham OCR → Tam v2.2 (+Token) | %34.19 → %21.95 | **-12.24 p** [-22.99, -3.38] | BoW-F1 +4,08 p | 0.0144 |
| SROIE / FUNSD (Regresyon) | Tam v2 → Tam v2.2 (CER) | S: %42.65→%42.12 · F: %20.09→%20.42 | S: **-0.52 p** · F: +0.32 p | Token koruması regresyonsuz | S:0.0042 / F:0.4937 |

*Not: MIDV-500 alt kümesi (`N = 60`, `44` tam kadraj) ham `video_id` etiketi içermediğinden ardışık RGB histogram benzerliği ≥ 0,90 (medyan `0,992`) ile `K = 11` video sekans kümesi oluşturulmuştur. MIDV-500 literatür çalışmaları (OctHU-PageScan, CS-NUST-2, Tropin vd.) farklı kare sayısı (15.000 kareye kadar) ve protokol kullandığından doğrudan üstünlük iddiası kurulmaz.*

## Tablo 3 — 12 Varyantlı PII Bileşen Ablasyonu (`v2.2 c203c24`, 4 Veri Kümesi Ayrı)
| Varyant (v2.2 Parite 0/350) | iPhone-22 F1 (FP) | Reg-120 Esnek F1 (%95 GA) | Reg-120 Görsel / Belge ≥%95 | Reg-120 Neg. FP | Synth-160 F1 / Görsel | Pilot-48 F1 / Görsel |
| --- | --- | --- | --- | --- | --- | --- |
| A0 — Yalnız Regex | %44.92 (23) | **%49.63** [46.59, 52.46] | %44.53 / **%0** | 65 (24/24) | %56.58 / %49.3 | %0 / %0 |
| A1 — + Checksum | %58.14 (0) | **%61.66** [58.84, 64.25] | %43.44 / **%0** | 0 (0/24) | %65.55 / %47.91 | %0 / %0 |
| A2 — + Türkçe Bağlam | %89.59 (0) | **%85.15** [82.87, 87.21] | %74.01 / **%0** | 0 (0/24) | %89.78 / %81.11 | %54.55 / %36.4 |
| A3 — + OCR Toleransı | %98.33 (0) | **%92.77** [90.52, 94.79] | %88.65 / **%31.25** | 0 (0/24) | %93.59 / %88.98 | %80.54 / %85.09 |
| A4 — + Token Koruması | %98.76 (0) | **%93.81** [91.59, 95.81] | %89.87 / **%36.46** | 0 (0/24) | %95.25 / %92.29 | %80 / %86.34 |
| **A5 — Tam WasmDoc v2.2** | %98.76 (0) | **%96.45** [94.34, 98.13] | %93.44 / **%68.75** | 0 (0/24) | %95.25 / %92.32 | %80 / %86.34 |
| Tam v2.2 − Checksum | %85.83 (23) | **%81.94** [79.46, 84.13] | %93.08 / **%57.29** | 65 (24/24) | %84.69 / %92.53 | %80 / %86.34 |
| Tam v2.2 − Türkçe Bağlam | %59.77 (0) | **%63.02** [60.24, 65.56] | %46.06 / **%0** | 0 (0/24) | %66.58 / %49.86 | %0 / %0 |
| Tam v2.2 − OCR Toleransı | %89.59 (0) | **%88.01** [85.93, 89.74] | %77.58 / **%0** | 0 (0/24) | %89.78 / %81.14 | %54.55 / %36.4 |
| Tam v2.2 − Token Koruması | %98.33 (0) | **%95.43** [93.26, 97.2] | %92.21 / **%59.38** | 0 (0/24) | %93.59 / %88.98 | %80.54 / %85.09 |
| Tam v2.2 − Geometrik Adres | %98.76 (0) | **%93.81** [91.59, 95.81] | %92.19 / **%54.17** | 0 (0/24) | %95.25 / %92.32 | %80 / %86.34 |
| Tam v2.2 − Kişi Yayılımı | %98.76 (0) | **%96.45** [94.34, 98.13] | %91.12 / **%51.04** | 0 (0/24) | %95.25 / %92.29 | %80 / %86.34 |

## Şekil 5 — PII Bileşen Ablasyonu ve Kategori Bazlı Görsel Kapsam İlerlemesi
![Şekil 5](figures/fig5_pii_ablation_and_categories.svg)

## Tablo 4 — Microsoft Presidio ve WasmDoc Karşılaştırması (iPhone 13, 22 Foto, Aynı OCR Girdisi)
| Sistem ve Yapılandırma | Çalışma Ortamı & Egress | TP / FP / FN | Prec (%) | Rec (%) | Esnek F1 (%) | Neg. Kontrol FP |
| --- | --- | --- | --- | --- | --- | --- |
| Presidio Default (Out-of-the-Box, All Built-in) | Python Sunucu + spaCy (~401 MB) | 34 / 465 / 88 | 6.81 | 27.87 | 10.95 | 127 |
| Presidio Default (KVKK-Mapped Entities Only) | Python Sunucu + spaCy (~401 MB) | 34 / 309 / 88 | 9.91 | 27.87 | 14.62 | 77 |
| Presidio + TR Regex + spaCy NER (No Checksum) | Python Sunucu + spaCy (~401 MB) | 81 / 195 / 41 | 29.35 | 66.39 | 40.7 | 65 |
| Presidio + TR Regex Only (No spaCy PERSON, No Checksum) | Python Sunucu + spaCy (~401 MB) | 77 / 12 / 45 | 86.52 | 63.11 | 72.99 | 5 |
| Presidio + TR Regex + Checksum (No OCR Tolerance) | Python Sunucu + spaCy (~401 MB) | 77 / 0 / 45 | 100 | 63.11 | 77.39 | 0 |
| **WasmDoc v2** (56dfac3 · Tam Kurallar) | Tarayıcı Wasm/JS · **0 B** | 112 / 0 / 10 | 100 | 91.8 | **95.73** | 0 |
| **WasmDoc v2.2** (c203c24 · Dondurulmuş Motor) | Tarayıcı Wasm/JS · **0 B** | 119 / 0 / 3 | 100 | 97.54 | **98.76** (Katı: 82.16) | 0 (0/4) |

## Tablo 5 — Bağımsız Görsel Karartma Denetimi, Harici OCR Sızıntıları ve Eşik/Mürekkep Duyarlılığı
| Veri Kümesi & Motor Sürümü | Katı / Esnek F1 (%) | Ort. Kutu / Adaptif Mür. (%) | Belge ≥%95 (Kutu / Mür.) | Belge =%100 (Kutu / Mür.) | Harici OCR Sızıntı (T+K) | Neg. FP / Gereksiz Alan |
| --- | --- | --- | --- | --- | --- | --- |
| Synth-160 · `v2` (56dfac3) | 86.14 / 93.3 | 88.22 / 88.22 | %48.75 / %48.75 | %36.25 / %48.75 | 128 (93+35) | — / %0.0152 |
| Synth-160 · `v2.1` / `v2.2` | 84.16 / 95.25 | **92.32 / 92.34** | **%71.25** / %71.25 | %52.5 / **%69.38** | 50 (38+12) | — / %0.0204 |
| Holdout-120 · `v2` (Referans) | 73.98 / 80.21 | 73.42 / 73.59 | %0 / %0 | %0 / %0 | 197 (145+52) | 0/24 / %0.0744 |
| Holdout-120 · `v2.1` (Görülmemiş) | 69.15 / 94.29 | 92.14 / 92.21 | %56.25 / %56.25 | %44.79 / %55.21 | 38 (24+14) | 0/24 / %0.2334 |
| Regresyon-120 · **`v2.2`** (c203c24) | 71.35 / **96.45** | **93.44 / 93.5** | **%68.75** (66/96) | %54.17 / **%65.63** | **26** (21+5) | 0/24 / %0.2334 |
| Pilot-48 · **`v2.2`** (Yeni Pilot) | 37.33 / 80 | 86.34 / 86.44 | **%70** (28/40) | %60 / **%70** | 11 (10+1) | 0/8 / %0.0408 |
| iPhone-22 (Gerçek Kamera) · **`v2.2`** | 82.16 / **98.76** | Piksel #000000: 22/22 | EXIF Temiz: 22/22 | Tam Tespit: 15/18 (7/9 baz) | 5 (3+2) | 0/4 / — |
| PDF-16 (Türkçe PDF) · **`v2.2`** | 93.21 / **98.64** | Dijital PDF: %91.13 | Dijital ≥%95: 4/8 | qpdf Yapısal: 16/16 | 5 (3+2) | 0/4 / — |

## Şekil 3 ve Şekil 4 — Gizlilik–Kullanılabilirlik Pareto Dizi ve Eşik Duyarlılığı
![Şekil 3](figures/fig3_privacy_utility_pareto.svg)

![Şekil 4](figures/fig4_threshold_sensitivity.svg)

## Tablo 6 — Kontrollü Bant Genişliği Geçiş Eşiği (Exp A/B, N = 5) ve Analitik Model Doğrulaması
| Belge (Rol) | Girdi / Çıktı (KB) | WasmDoc Med. [IQR] | Native Med. | Ölçülen Eşik | Teorik M1 (Hata) | Fiber / Fast 4G / Slow 4G |
| --- | --- | --- | --- | --- | --- | --- |
| 12 MP Fotoğraf (iPhone 13)`P01_normal` (Kal.) | 4343.3 / 2164.6 | **1498.9 ms** [3.7] | 532.6 ms | **55.15 Mbps** | 54.28 Mbps (-1.58%) | 1.88×W · 6.39×W · 39.65×W |
| Dijital PDF (1 Sayfa)`doclaynet_01_financial_reports_off0` (Kal.) | 66.3 / 219.9 | **127.2 ms** [14.1] | 169.1 ms | **>100 Mbps** | ∞ | 2.78×W · 4.5×W · 17.06×W |
| Taranmış / Bozuk CMap PDF (3 Sayfa)`rg_05_20260108-7` (Kal.) | 189.3 / 260.5 | **1135.1 ms** [15.4] | 1116.6 ms | **>100 Mbps** | ∞ | 1.19×W · 1.57×W · 4.13×W |
| Hibrit PDF (2 Sayfa)`rg_18_20260122-9` (Kal.) | 1067.1 / 305.2 | **4248.9 ms** [3.7] | 394.1 ms | **2.37 Mbps** | 2.36 Mbps (-0.42%) | 0.24×S · 0.6×S · 3.24×W |
| Kamera Fotoğrafı — Basılı A4 (Doğrulama)`docscan_17_printed_a4_S1` (**Doğr.**) | 132.9 / 1037.1 | **1266 ms** [2.3] | 387.8 ms | **1.68 Mbps** | 1.65 Mbps (-1.79%) | 0.57×S · 1.25×W · 5.77×W |
| Perspektifli Fotoğraf — S3 (Doğrulama)`docscan_03_handwritten_S3` (**Doğr.**) | 647.4 / 3186.5 | **671.2 ms** [1.6] | 664.7 ms | **>100 Mbps** | ∞ | 2.37×W · 6.66×W · 36.06×W |
| Büyük Dijital PDF — 398 KB (Doğrulama)`doclaynet_04_financial_reports_off550` (**Doğr.**) | 398.3 / 404.0 | **116 ms** [1.6] | 116.4 ms | **>100 Mbps** | ∞ | 4.07×W · 10.68×W · 57.7×W |
| Çok Sayfalı Taranmış PDF — 5 Sayfa (Doğrulama)`rg_14_20260119-15` (**Doğr.**) | 522.6 / 1009.7 | **7482.4 ms** [39.7] | 3594.5 ms | **1.17 Mbps** | 1.17 Mbps (0%) | 0.55×S · 0.73×S · 1.95×W |

*Not: Analitik kalibrasyon (yalnızca 4 kalibrasyon belgesi): `T_network(RTT) = 0.460·RTT + 115.1 ms` (sabit terim yerel HTTP sunucusunun Python alt-süreç başlatma yükünü kapsar). Örneklem-dışı 4 doğrulama belgesinde `T_server` MAPE: M0 `%6.91`, M1 **`%1.41`**. Eşdeğer `v2.1` CMap yönlendirmeli 8-belgelik Native Hybrid karşılaştırmasında uçtan uca geometrik ortalama süre oranı: `2.48×` (PDF yönlendirme uyumu `4/4`, `rg_05` `1,04×`).*

## Şekil 2 — Kontrollü Bant Genişliği Geçiş Eğrileri ve Analitik Model (M1)
![Şekil 2](figures/fig2_bandwidth_crossover.svg)

## Tablo 7 — Çoklu Cihaz Taşınabilirliği (5 Cihaz / 8 Ortam) ve Bellek Stres Kararlılığı
| Cihaz / Ortam (veya Stres Senaryosu) | İşletim Sistemi / Motor | 12 MP Foto (ms) | Dijital PDF (ms) | Hibrit PDF (ms) | Tepe Bellek / Kararlılık |
| --- | --- | --- | --- | --- | --- |
| Windows Desktop (R5 7500F, 16 GB) | Windows 11 · Firefox | **1381.7** | 135.3 | 3950.7 | WebKit/Gecko (0 çökme) |
| Windows Desktop (R5 7500F, 16 GB) | Windows 11 · Chrome | **1410.8** | 136.1 | 3346.8 | JSHeap 80.77 MB |
| MacBook Air M2 (8 GB) | macOS · Chrome | **1501.9** | 127.1 | 3693.3 | JSHeap 79.7 MB |
| MacBook Air M2 (8 GB) | macOS · Safari | **1635.2** | 157.8 | 4171.8 | WebKit/Gecko (0 çökme) |
| iPhone 13 (Apple A15 Bionic) | iOS · iOS Safari | **1807.7** | 186.3 | 4655.3 | WebKit/Gecko (0 çökme) |
| Windows Laptop (R9 9955HX3D, 32 GB) | Windows 11 · Chrome | **2446.4** | 218.9 | 6018.6 | JSHeap 44.55 MB |
| Windows Laptop (R9 9955HX3D, 32 GB) | Windows 11 · Edge | **2475.7** | 281.4 | 6079.8 | JSHeap 44.36 MB |
| POCO F5 Pro (Snapdragon 8+ Gen 1) | Android · Android Chrome | **3587.8** | 354.8 | 8562.1 | JSHeap 43.9 MB |
| **Stres 1:** 30 Sayfa Hibrit PDF (3,57 MB) | MacBook Air M2 · Chrome CDP | — | — | 5391 | JSHeap 19.13 MB · Tab RSS 609.97 MB (0 OOM) |
| **Stres 2:** 50 Sayfa Hibrit PDF (5,94 MB) | MacBook Air M2 · Chrome CDP | — | — | 8070.4 | JSHeap 22.98 MB · Tab RSS 534.73 MB (0 OOM) |
| **Stres 3:** 10 Ardışık 12 MP Fotoğraf | MacBook Air M2 · Chrome CDP | Kararlı eğim: JS -0.065 MB/f | RSS eğimi: −6,29 MB/f | Sızıntı yok | Worker temizliği: −209.29 MB RSS · 0 B dış yükleme |

*Yapısal ve Üstveri Denetimi (`step3_real`): 43/43 test (18 PDF Rewrite + 18 PDF Flatten + 5 iPhone fotoğraf karartma + 2 DocScanner üstveri temizliği) dosya yapısı, gömülü metin katmanı ve EXIF/XMP temizliğini doğrular; tüm etiketli PII öğelerinin eksiksiz yakalandığına dair kanıt ise yukarıdaki Tablo 5 bağımsız GT denetimiyle sunulmuştur.*

## Ek A — Ticari ve Açık Kaynak Rakip Ürün Matrisi
| Araç / Platform | Çalışma Modeli | Sıfır Yükleme (0 B) | Çevrimdışı PWA | Tarayıcı OCR (TR) | Türkçe PII & Karartma | Lisans / Model |
| --- | --- | --- | --- | --- | --- | --- |
| **WasmDoc (v2.2 — Bu Çalışma)** | Tarayıcı İçi WebAssembly + JS (OpenCV.wasm, Tesseract.wasm, PDF… | Evet (0 bayt ağ çıkışı; HAR ile doğrulandı) | Evet (Vite PWA + önbellekli Wasm/OCR dil dosyaları) | Evet — Tarayıcı içi Tesseract.wasm (tur + eng) + v2 gürültü fil… | Evet — 9 kategori TR PII + Checksum + OCR toleransı + piksel karartma (Reg-120 %96,45; iPhone-22 %98,76) | Açık kaynak akademik/uygulama prototipi; ücretsiz, … |
| **Stirling-PDF** | Öz-barındırılan Sunucu (Docker / Java Spring Boot + OCRmyPDF/Te… | Kısmi — Üçüncü taraf buluta yüklemez ancak belgeler yerel… | Hayır (Yerel sunucu/Docker veya masaüstü kurulumu gerekir) | Hayır — OCR sunucu tarafında OCRmyPDF/Tesseract ile çalışır (ta… | Kısmi — Manuel veya kullanıcı tanımlı regex ile otomatik karartma + düzleşt… | Open-Core (MIT/Apache tabanlı çekirdek ücretsiz öz-… |
| **PDF24 (Web Tools / Creator Desktop)** | Web Tools: Bulut Sunucu (Almanya/AB sunucuları); PDF24 Creator:… | Web: Hayır (Dosyalar SSL ile Almanya sunucularına yükleni… | Hayır (Web çevrimiçi gerektirir; çevrimdışı kullanım yaln… | Hayır — Web OCR sunucuda çalışır; yerel OCR yalnızca Windows ma… | Kısmi — Manuel "Redact PDF" rasterizasyonla kalıcı karartma yapar; otomatik… | Ücretsiz (Reklam destekli web araçları ve ücretsiz … |
| **iLovePDF (Web)** | Bulut Sunucu (AET/Avrupa Ekonomik Alanı sunucuları, HTTPS aktar… | Hayır — Dosyalar işlenmek üzere bulut sunucularına yüklen… | Hayır (Web uygulaması çevrimiçi sunucu bağlantısı gerekti… | Hayır — OCR bulut sunucularında çalışır ve gelişmiş OCR PDF/Off… | Kısmi — Bulut üzerinde manuel karartma ve genel desen (e-posta/telefon/kart… | Freemium — Ücretsiz katman sınırlı ve reklamlı; Pre… |
| **Smallpdf (Web)** | Bulut Sunucu (İsviçre merkezli SaaS, TLS ile aktarım) | Hayır — Dosyalar bulut sunucularına yüklenerek işlenir ve… | Hayır (Web araçları çevrimiçi sunucu gerektirir) | Hayır — OCR bulut sunucularında çalışır ve Pro abonelik gerekti… | Kısmi — Kalıcı manuel "Redact PDF" aracı mevcuttur; ancak otomatik PII/KVKK… | Freemium — Ücretsiz katman günlük görev sınırlı; Pr… |
| **Adobe Acrobat Web (Online / Pro)** | Acrobat Web: Bulut Sunucu (Adobe Document Cloud); Kalıcı Redaks… | Web: Hayır (Belgeler Adobe bulut sunucularında işlenir); … | Hayır (Acrobat Web çevrimiçidir; çevrimdışı işlem masaüst… | Hayır — Acrobat Online OCR bulutta çalışır; yerel OCR ücretli m… | Kısmi (Pro) — Kalıcı redaksiyon ve temel desen (kart/e-posta/ABD SSN) arama… | Ticari Abonelik — Temel web araçları kısıtlı ücrets… |
| **BentoPDF** | Tarayıcı İçi WebAssembly (PyMuPDF/Ghostscript/CoherentPDF/Tesse… | Evet — İstemci tarafı tarayıcı belleğinde işleme; sunucuy… | Evet — PWA desteği ile çevrimdışı tarayıcı kullanımı dest… | Evet — Tarayıcı içi Tesseract tabanlı OCR PDF (aranabilir PDF ü… | Hayır (Otomatik KVKK yok) — Manuel/etkileşimli PDF karartma sunar; yerleşik… | Açık kaynak (AGPL-3.0-only; ağ üzerinden değiştiril… |
| **SimplePDF** | Tarayıcı İçi JavaScript (ücretsiz düzenleyici istemci tarafında… | Evet (Ücretsiz Web Düzenleyici) — Belgeler sunucuya yükle… | Kısmi / Hayır — Çevrimdışı PWA + yerel OCR/Wasm belge işl… | Hayır — Yerleşik yerel tarayıcı OCR motoru bulunmaz | Hayır — Otomatik PII/KVKK tespiti yoktur; görsel beyazlatma/şekil kapatma a… | Freemium (Tescilli SaaS; bireysel tarayıcı düzenley… |

## Ek B — Bilinen Sınırlılıklar ve Geçerlilik Tehditleri (Threats to Validity)
1. **Kapalı Sözlüklü Etiket Sınırı:** `Pilot-48` içindeki `Atölye kaydı` şablonunda (`0/10`) görülmemiş `"Katılımcı Adı:"` etiketi, kural tabanlı Türkçe bağlam katmanının açık sözlük sınırını gösterir; `v2.2` dondurulduğu için kural eklenmeden sınırlılık olarak raporlanmıştır.
2. **Gerçek Kurumsal Çeşitlilik ve WP9:** Mevcut kamera verileri sentetik içerikli 11 temel belgenin 22 fiziksel çekimidir. Dış genelleme için 30–50 kamuya açık boş kurum şablonunu kapsayan [WP9 Dış Doğrulama Protokolü](../EXTERNAL_VALIDATION_PROTOCOL.md) ve dondurulmuş koşucu ([run_external_validation.mjs](../../../paper_upgrades/external_validation/run_external_validation.mjs)) hazırlanmıştır.
3. **Karma Dijital-Başlık / Taranmış-Gövde PDF Sayfaları:** `rg_18` 1. sayfası gibi az sayıda dijital başlık kelimesinin yanında taranmış gövde içeren sayfalarda CMap koruması tek başına karma gövdeyi OCR'a yönlendirmez.
4. **Cihazlar Arası Güç/Tarayıcı Etkenleri:** Dizüstü Windows (Ryzen 9 9955HX3D, `2,45 sn`) ile masaüstü (Ryzen 5 7500F, `1,41 sn`) arasındaki fark; güç profili, termal kısıtlama, tarayıcı sürümü ve tek çekirdek zamanlayıcısından etkilenebilir.
5. **Hukuki Kapsam:** Deneyler teknik olarak Türkçe kişisel verilerin tespiti ve piksel-düzeyi karartmasını kanıtlar; hukuki KVKK uyumluluğu kurumsal süreç ve idari tedbirleri de gerektirir.

## Ek C — Tek Komutla Tekrarlanabilirlik
- Hızlı doğrulama ve yeniden derleme: `npm run paper:verify` (`node benchmarks/paper_upgrades/run_paper_package.mjs --mode verify`)
- Önbellekten deterministik yeniden hesaplama: `node benchmarks/paper_upgrades/run_paper_package.mjs --mode fast-recompute`
- Sıfırdan tam deney paketi: `node benchmarks/paper_upgrades/run_paper_package.mjs --mode full`
- WP9 kurumsal dış doğrulama koşusu: `node --import ./benchmarks/step1/esm_loader.mjs benchmarks/paper_upgrades/external_validation/run_external_validation.mjs --data-dir <KLASOR>`
