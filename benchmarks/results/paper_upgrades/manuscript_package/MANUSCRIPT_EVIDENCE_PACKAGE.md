# WasmDoc: İstemci Taraflı Belge İşleme ve Türkçe Kişisel Veri Karartma İçin Gizlilik Odaklı, Çevrimdışı Öncelikli Bir WebAssembly Mimarisi — Birleşik Bilimsel Deney Paketi

> **İngilizce Önerilen Başlık:** *WasmDoc: A Privacy-Preserving, Offline-First WebAssembly Architecture for Client-Side Document Processing and Turkish PII Redaction*

- **Dondurulmuş Nihai Motor:** WasmDoc `v2.2` (`c203c24`, `src` ağaç özeti `21236d2c4571fb9e316f509a221df9c6d5fe0852`) · **Derleme Commit:** `856c4a3`
- **Ana Yapı:** 4 Araştırma Sorusu (`RQ1–RQ4`) · 8 Ana Tablo (`Tablo 1–8`, WP9 dış saha doğrulaması dâhil) · Sıralı 5 Vektörel Şekil (`Şekil 1–5`, [figures/](figures/)) · 4 Ek Bölüm (`Ek A–D`).

## Araştırma Soruları ve Temel Bilimsel Bulgular

1. **RQ1 — Performans ve Koşullu Geçiş Eşiği:** 4 kalibrasyon belgesinde fit edilen koşullu ağ gecikme modeli, belgeye özgü işlem süreleri ve çıktı boyutu bilindiğinde 4 ayrı doğrulama belgesinde sunucu gecikmesini **%1.41 MAPE** ile tahmin etti (sayısal geçiş eşiği 2/4 doğrulama belgesinde: `docscan_17` 1.68 vs 1.65 Mbps, `rg_14` 1.17 vs 1.17 Mbps; diğer 2 belge 100 Mbps'e kadar geçişsiz). İncelenen 4,2 MB 12 MP fotoğrafta (`P01_normal`) geçiş eşiği **55.15 [54.41, 56.22] Mbps** olup küçük/çok sayfalı OCR PDF'lerinde (1.17–2.37 Mbps) sunucu avantajlıdır.
2. **RQ2 — Bileşen Katkıları ve Ödünleşimler:** 12 varyantlı PII ablasyonunda (parite farkı `0/350`) Regresyon-120 Esnek F1 `A0 %49.63 → A5 %96.45` yükseldi; Checksum çıkarıldığında negatif FP `0/24 → 24/24` sıçradı. Düz tarama koruması FUNSD hatalı kırpmasını %98→%4 (`p_Holm=9.95e-14`) düşürdü. PII token koruması SROIE CER'i **-0.52 p** (`p_Holm=0.0042`) iyileştirirken FUNSD WER'i **+0.31 p** (`p_Holm=0.0016`) artırarak belge türüne bağlı bir ödünleşim oluşturdu.
3. **RQ3 — Metin F1 vs Görsel Karartma Ayrışması:** `Tam v2.2 − Kişi Yayılımı` çıkarıldığında metin Esnek F1 sabit (**%96.45**) kalırken, tekrar bazlı PERSON görsel yakalama `%68.75 → %91.41` (+29 tekrar) ve Belge Görsel ≥%95 **+17.71 p** [10.42, 25] (kesin McNemar 17/0, `p=0.00001526`) değişti. Pay taramasında Sabit 3 px (%0.2275) ile v2.2 varsayılanı (%0.2334) benzer düşük maliyetli bölgededir; =%100 kutu düşüşü adaptif mürekkepte büyük ölçüde kaybolur (%65.63 / %69.38 / %70).
4. **RQ4 — Taşınabilirlik, Bellek ve Dış Geçerlilik:** 5 cihaz ve 8 ortamda 12 MP belge 1.38–3.59 sn sürdü. 30/50 sayfalık hibrit PDF’de bellek tükenmedi. Ağ testinde dış yükleme 0 B. WP9’da 32 kurumun 50 formunda esnek F1 %61.02, katı F1 %45.28. **4/80** pozitif çekimde tüm görünümler ≥%95 kapandı ve dış OCR sinyali kalmadı. H4b ile uyumlu bulgular için Ek D’ye bakın.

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
| **WP9 Dış Kurum (100 Foto)** | 50 şablon (32 kurum: 40 poz + 10 neg) × 2 · 3 telefon | 304 PII (370 geçiş; 26 çoklu PERSON) | **Sentetik içerikli dış doğrulama** (donmuş v2.2; H4b sınaması) |
| DocScanner / MIDV-500 / FUNSD / SROIE | 48 / 60 (K=11 tahmini) / 50 / 30 gerçek görsel | Maske/Köşe & OCR GT | Kamuya açık dış benchmarklarda geometri ve OCR ablasyonu |
| Bant Genişliği İş Yükleri (8 Belge) | 4 kalibrasyon + 4 doğrulama (66 KB–4,2 MB) | 11 ağ profili × N=5 (480 koşu) | Kontrollü tek etkenli geçiş eşiği ve koşullu M1 model doğrulaması |

## Tablo 2 — Belge Geometrisi ve OCR Gürültü Filtresi Ablasyonu (Bootstrap, Kesin McNemar, Holm)
| Veri Kümesi & Metrik | Karşılaştırma (A → B) | A → B | Δ (%95 Bootstrap GA) | İkili / Ödünleşim Kanıtı | p_Holm |
| --- | --- | --- | --- | --- | --- |
| DocScanner-48 (IoU) | Vanilla OpenCV → Tam v2 | 0.5722 → 0.8699 | **+0.2978** [0.2028, 0.3923] | Pass@80: +56.25 p (28/1) | 0.0014 (McN: 7.82e-7) |
| DocScanner-48 (IoU) | WasmDoc v1 → Tam v2 | 0.8702 → 0.8699 | -0.0003 [-0.0021, 0.0013] | Pratik/istatistiksel fark yok | 1 |
| MIDV-500-60 (IoU, N=60) | Vanilla OpenCV → Tam v2 | 0.3846 → 0.7567 | **+0.372** [0.2989, 0.4462] | Pass@80: +40 p (24/0) | 0.0014 (McN: 8.34e-7) |
| MIDV-500-60 (IoU, N=60) | v2 − Kromatiklik → Tam v2 | 0.718 → 0.7567 | **+0.0386** [0.0141, 0.0688] | Kare düzeyinde anlamlı | 0.0014 |
| MIDV-500-60 (IoU, K=11*) | v2 − Kromatiklik → Tam v2 | 0.718 → 0.7567 | +0.0386 [0.0001, 0.0858] | Tahmini video küme (p_boot=0.0366) | 0.2196 |
| MIDV-500-60 (IoU, K=11*) | v2 − ConvexHull → Tam v2 | 0.7611 → 0.7567 | -0.0045 [-0.033, 0.0334] | Gürültü içinde (anlamsız) | 1 |
| FUNSD-50 (Düz Tarama) | v2 − Düz Tarama Kor. → Tam v2 | 0.5727 → 0.9924 | **+0.4197** [0.3372, 0.5096] | Hatalı kırpma %98→%4 (0/47) | 0.0014 (McN: 9.95e-14) |
| FUNSD-50 (OCR WER) | Ham OCR → Tam v2.2 (+Token) | %57.18 → %40.65 | **-16.53 p** [-22.39, -11.89] | Genel gürültü filtresi kazancı | 0.0016 |
| SROIE-30 (OCR WER) | Ham OCR → Tam v2.2 (+Token) | %70.62 → %62.86 | **-7.77 p** [-11.44, -4.57] | BoW-F1 +1,99 p · Alan −2,5 p (NS) | 0.0016 |
| iPhone-22 (OCR WER, K=11) | Ham OCR → Tam v2.2 (+Token) | %34.19 → %21.95 | **-12.24 p** [-22.99, -3.38] | 11 temel belge kümeli | 0.0144 |
| SROIE-30 (Token Ödünleşimi) | Tam v2 → Tam v2.2 (CER) | %42.65 → %42.12 | **-0.52 p** [-0.97, -0.15] | Token korumasıyla CER iyileşmesi | 0.0042 |
| FUNSD-50 (Token Ödünleşimi) | Tam v2 → Tam v2.2 (WER) | %40.34 → %40.65 | **+0.31 p** [0.09, 0.63] | Küçük ama anlamlı WER artışı | 0.0016 |

*Notlar: (*) MIDV-500 alt kümesi (`N = 60`) gerçek `video_id` meta verisi içermediğinden `K = 11` küme ardışık kare RGB histogram kosinüs benzerliğinden (≥0,90; medyan 0,992) tahmin edilmiştir; kare bağımlılığı hesaba katıldığında kromatiklik katkısının Holm düzeltmeli anlamlılığı kaybolmaktadır (`p_Holm = 0.2196`). Literatürdeki MIDV-500 çalışmaları farklı kare sayısı ve protokol kullandığından doğrudan üstünlük iddiası kurulmaz. PII adaylarının korunması SROIE CER'i `-0.52` puan azaltırken (`p_Holm = 0.0042`) FUNSD WER'i `+0.31` puan (`[0.09, 0.63]`, `p_Holm = 0.0016`) artırmıştır; bu bulgu belge türüne bağlı bir doğruluk ödünleşimini gösterir.*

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
| **Tam v2.2 − Kişi Yayılımı** | %98.76 (0) | **%96.45** [94.34, 98.13] | %91.12 / **%51.04** | 0 (0/24) | %95.25 / %92.29 | %80 / %86.34 |

*Kişi Adı Yayılımı Eşleştirilmiş Analizi (`Regresyon-120`): Tekilleştirilmiş Esnek F1 sabit (`%96.45`) kalırken, belge-düzeyi ≥%95 görsel başarı `49/96 (%51.04) → 66/96 (%68.75)` yükselmiştir (`+17.71` puan, %95 GA `[10.42, 25]`, kesin McNemar `17/0`, `p = 0.00001526`); tekrar bazlı PERSON yakalama oranı `88/128 (%68.75) → 117/128 (%91.41)` olmuştur. Sınırlılık: `Synth-160` ve `Pilot-48` kümelerinde çoklu PERSON tekrarı bulunmadığından bu katkı yalnızca `Regresyon-120` üzerinde gözlenebilmiştir.*

## Şekil 2 — 12 Varyantlı PII Bileşen Ablasyonu ve Kategori Bazlı Görsel Kapsam İlerlemesi
![Şekil 2](figures/fig2_pii_ablation_and_categories.svg)

## Tablo 4 — Microsoft Presidio ve WasmDoc Karşılaştırması (Deney 4A/4B: iPhone-22 + Deney 4C: WP9 100 Foto)
| Sistem (Deney 4A: Ortak v2.2 OCR Metni) | Ortam & Egress | TP / FP / FN | Prec / Rec (%) | Esnek F1 (%95 GA) | Katı F1 (%) | Neg. FP |
| --- | --- | --- | --- | --- | --- | --- |
| Presidio Default (Tüm Yerleşik) | Python + spaCy (~401 MB) | 33/467/89 | 6.6 / 27.05 | **10.61** [5.71, 16.05] | 9.97 | 124 (4/4) |
| Presidio Default (Yalnız KVKK Eşleşen) | Python + spaCy (~401 MB) | 33/308/89 | 9.68 / 27.05 | **14.25** [7.83, 21.4] | 13.39 | 75 (4/4) |
| Presidio + TR Regex + spaCy NER | Python + spaCy (~401 MB) | 81/193/41 | 29.56 / 66.39 | **40.91** [27.73, 52.13] | 39.9 | 62 (4/4) |
| Presidio + Yalnız TR Regex (Checksum Yok) | Python + spaCy (~401 MB) | 77/12/45 | 86.52 / 63.11 | **72.99** [63.91, 80.4] | 72.99 | 5 (2/4) |
| Presidio + TR Regex + Checksum (OCR Tol. Yok) | Python + spaCy (~401 MB) | 77/0/45 | 100 / 63.11 | **77.39** [69.57, 83.74] | 77.39 | 0 (0/4) |
| **WasmDoc v2 PII Motoru (56dfac3)** | Tarayıcı Wasm · **0 B** | 112/0/10 | 100 / 91.8 | **95.73** [91.95, 99.03] | 82.91 | 0 (0/4) |
| **WasmDoc v2.2 PII Motoru (c203c24)** | Tarayıcı Wasm · **0 B** | 119/0/3 | 100 / 97.54 | **98.76** [97.05, 100] | 82.16 | 0 (0/4) |

*Deney 4A Ortak OCR SHA-256 (`v2.2` token-korumalı): `5ac1060a45040c44b44336cebe101c0dd5191d2f94b9cb2250b10967e6b9d9c8` · `v2.2` geometrisiz salt-metin paritesi: `119/0/3` (birebir eşit). Eşleştirilmiş F1 Farkı (%95 GA, 11 temel belge, `B = 20000`): `v2.2 − Presidio TR+Checksum` Esnek F1 **`+21.37 p`** `[15.17, 29.6]`, Katı F1 `+4.77 p` `[-1.51, 12.99]` (sıfırı içerir); `v2.2 − v2` Esnek F1 **`+3.03 p`** `[0.78, 5.87]`, Katı F1 `-0.75 p` `[-3.68, 2.26]` (sıfırı içerir). Deney 4B Ayrıştırması (`v2` OCR SHA-256: `eaada779752aaca1ca5346f60b859c9d2700cd369da88a92ffe211e73d022cfc`, `3/22` foto farkı): `v2+v2=%95.28`, `v2+v2.2=%98.33` (yalnız PII), `v2.2+v2=%95.73` (yalnız OCR), `v2.2+v2.2=%98.76`, `Presidio TR+Checksum=%77.39`.*

### Tablo 4B — Deney 4C: WP9 Dış Kurum (100 Foto · 50 Şablon) Ortak-OCR Presidio vs WasmDoc `v2.2`
| Sistem (Deney 4C: WP9 100 Foto · Ortak v2.2 OCR) | TP / FP / FN | Prec / Rec (%) | Esnek F1 (%95 GA) | Katı F1 (%) | PERSON R / P (%) | Boş Kontrol FP |
| --- | --- | --- | --- | --- | --- | --- |
| Presidio Default (Tüm Yerleşik) | 67/3022/237 | 2.17 / 22.04 | **3.95** [2.89, 5.03] | 3.48 | 44.57 / 2.59 | 528 (20/20) |
| Presidio Default (Yalnız KVKK Eşleşen) | 67/1902/237 | 3.4 / 22.04 | **5.9** [4.35, 7.45] | 5.19 | 44.57 / 2.59 | 339 (20/20) |
| Presidio + TR Regex + spaCy NER (Checksum Yok) | 146/1580/158 | 8.46 / 48.03 | **14.38** [11.4, 17.67] | 13.5 | 51.09 / 2.94 | 286 (20/20) |
| Presidio + TR Regex + Checksum + spaCy NER | 146/1560/158 | 8.56 / 48.03 | **14.53** [11.53, 17.83] | 13.63 | 51.09 / 2.94 | 282 (20/20) |
| Presidio + Yalnız TR Regex (Checksum Yok) | 112/39/192 | 74.17 / 36.84 | **49.23** [41.18, 56.43] | 47.91 | 14.13 / 65 | 11 (8/20) |
| Presidio + TR Regex + Checksum (OCR Tol. Yok) | 112/19/192 | 85.5 / 36.84 | **51.49** [43.44, 58.67] | 50.11 | 14.13 / 65 | 7 (6/20) |
| **WasmDoc v2.2 PII Motoru (c203c24)** | 155/49/149 | 75.98 / 50.99 | **61.02** [51.91, 68.81] | 45.28 | 16.3 / 46.88 | 6 (6/20) |

*Deney 4C Ortak WP9 OCR SHA-256: `6018b4b9287022e36d25579842b981c084b0c2170918412d9928221012faa327` (parite farkı `0/100`, `B = 20000`, 50 şablon kümeli). Eşleştirilmiş Fark: `v2.2 − Presidio TR+Checksum` Esnek F1 **`+9.53 p`** `[5.24, 13.77]` , Katı F1 `-4.83 p` `[-8.77, -0.6]`; `v2.2 − Presidio TR+Checksum+spaCy NER` Esnek F1 **`+46.49 p`** `[38.99, 53.2]`. Hazır `en_core_web_lg` spaCy NER `PERSON` duyarlılığını `%51.09`'e yükseltse de `1560` yanlış pozitif (`PERSON` kesinliği `%2.94`, boş kontrollerde `282` FP) üretti. Bu sonuç İngilizce modelle sınırlıdır.*

## Tablo 5 — Bağımsız Görsel Karartma Denetimi, Harici OCR İçerik Sinyalleri ve Eşik/Mürekkep Duyarlılığı
| Veri Kümesi & Motor Sürümü | Katı / Esnek F1 (%) | Ort. Kutu / Adaptif Mür. (%) | Belge ≥%95 (Kutu / Mür.) | Belge =%100 (Kutu / Mür.) | Harici OCR Sinyali (T+K) | Neg. FP / Gereksiz Alan |
| --- | --- | --- | --- | --- | --- | --- |
| Synth-160 · `v2` (56dfac3) | 86.14 / 93.3 | 88.22 / 88.22 | %48.75 / %48.75 | %36.25 / %48.75 | 128 (93+35) | — / %0.0152 |
| Synth-160 · `v2.1` / `v2.2` | 84.16 / 95.25 | **92.32 / 92.34** | **%71.25** / %71.25 | %52.5 / **%69.38** | 50 (38+12) | — / %0.0204 |
| Holdout-120 · `v2` (Referans) | 73.98 / 80.21 | 73.42 / 73.59 | %0 / %0 | %0 / %0 | 197 (145+52) | 0/24 / %0.0744 |
| Holdout-120 · `v2.1` (Görülmemiş) | 69.15 / 94.29 | 92.14 / 92.21 | %56.25 / %56.25 | %44.79 / %55.21 | 38 (24+14) | 0/24 / %0.2334 |
| Regresyon-120 · **`v2.2`** (c203c24) | 71.35 / **96.45** | **93.44 / 93.5** | **%68.75** (66/96) | %54.17 / **%65.63** | **26** (21+5) | 0/24 / %0.2334 |
| Pilot-48 · **`v2.2`** (Yeni Pilot) | 37.33 / 80 | 86.34 / 86.44 | **%70** (28/40) | %60 / **%70** | 11 (10+1) | 0/8 / %0.0408 |
| iPhone-22 (Gerçek Kamera) · **`v2.2`** | 82.16 / **98.76** | — | — | — | 5 (3+2) | 0/4 / — |
| PDF-16 (Türkçe PDF) · **`v2.2`** | 93.21 / **98.64** | Dijital PDF: %91.13 | Dijital 4/8 | — | 5 (3+2) | 0/4 / — |
| **WP9 Dış Kurum (100 Foto · 3 Tel)** · **`v2.2`** | 45.28 / **61.02** | 52.53 / 52.86 (tekr. %46.44) | 6/80 · 6/80 | 6/80 · 6/80 | 141 (128+13; ön:294/304) | 6/20 (6 FP) / — |

iPhone-22’de siyah piksel denetimi 22/22, EXIF denetimi 22/22, tam tespit 15/18. PDF yapısal denetimi 16/16. WP9 birleşik sonuç 4/80. Ana koşunun esnek F1 aralığı [52.12, 68.74] (5.000 tekrar). Ayrıntılar Ek D1’de.

*Gizlilik–Kullanılabilirlik Pay Notu (`Regresyon-120`): Sabit `3 px` (gereksiz alan `%0.2275`, PII-dışı mürekkep kaybı `%2.1477`, birleşik `64/96`) ile `v2.2` varsayılanı (`%0.2334`, `%2.1783`, `64/96`) benzer düşük maliyetli bölgededir; bu nedenle `v2.2` varsayılanı evrensel tek optimum olarak sunulmaz. `12 px`'de gereksiz alan `%0.9962`'ye büyürken yeniden okunabilen harici OCR içerik sinyalleri kaçırılan varlıklar nedeniyle sıfırlanmamaktadır (`26 → 25`).*

## Şekil 3 ve Şekil 4 — Güvenlik Payı Gizlilik–Kullanılabilirlik Ödünleşimi ve Eşik Duyarlılığı
![Şekil 3](figures/fig3_privacy_utility_pareto.svg)

![Şekil 4](figures/fig4_threshold_sensitivity.svg)

## Tablo 6 — Kontrollü Bant Genişliği Geçiş Eşiği (Exp A/B, N = 5) ve Koşullu Analitik Model Doğrulaması
| Belge (Rol) | Girdi / Çıktı (KB) | WasmDoc Med. [IQR] | Native Med. | Ölçülen Eşik (%95 GA) | Koşullu M1 (%95 GA, Hata) | Fiber / Fast 4G / Slow 4G |
| --- | --- | --- | --- | --- | --- | --- |
| 12 MP Fotoğraf (iPhone 13) `P01_normal` (Kal.) | 4343.3 / 2164.6 | **1498.9 ms** [3.7] | 532.6 ms | **55.15 Mbps** [54.41, 56.22] | 54.28 Mbps (-1.58%) [53.7, 55.25] | 1.88×W · 6.39×W · 39.65×W |
| Dijital PDF (1 Sayfa) `doclaynet_01_financial_reports_off0` (Kal.) | 66.3 / 219.9 | **127.2 ms** [14.1] | 169.1 ms | **100 Mbps'e kadar WasmDoc** | Geçiş yok (payda ≤ 0) | 2.78×W · 4.5×W · 17.06×W |
| Taranmış / Bozuk CMap PDF (3 Sayfa) `rg_05_20260108-7` (Kal.) | 189.3 / 260.5 | **1135.1 ms** [15.4] | 1116.6 ms | **100 Mbps'e kadar WasmDoc** | Geçiş yok (payda ≤ 0) | 1.19×W · 1.57×W · 4.13×W |
| Hibrit PDF (2 Sayfa) `rg_18_20260122-9` (Kal.) | 1067.1 / 305.2 | **4248.9 ms** [3.7] | 394.1 ms | **2.37 Mbps** [2.36, 2.38] | 2.36 Mbps (-0.42%) [2.35, 2.37] | 0.24×S · 0.6×S · 3.24×W |
| Kamera Fotoğrafı — Basılı A4 (Doğrulama) `docscan_17_printed_a4_S1` (**Doğr.**) | 132.9 / 1037.1 | **1266 ms** [2.3] | 387.8 ms | **1.68 Mbps** [1.66, 1.69] | 1.65 Mbps (-1.79%) [1.64, 1.66] | 0.57×S · 1.25×W · 5.77×W |
| Perspektifli Fotoğraf — S3 (Doğrulama) `docscan_03_handwritten_S3` (**Doğr.**) | 647.4 / 3186.5 | **671.2 ms** [1.6] | 664.7 ms | **100 Mbps'e kadar WasmDoc** | Geçiş yok (payda ≤ 0) | 2.37×W · 6.66×W · 36.06×W |
| Büyük Dijital PDF — 398 KB (Doğrulama) `doclaynet_04_financial_reports_off550` (**Doğr.**) | 398.3 / 404.0 | **116 ms** [1.6] | 116.4 ms | **100 Mbps'e kadar WasmDoc** | Geçiş yok (payda ≤ 0) | 4.07×W · 10.68×W · 57.7×W |
| Çok Sayfalı Taranmış PDF — 5 Sayfa (Doğrulama) `rg_14_20260119-15` (**Doğr.**) | 522.6 / 1009.7 | **7482.4 ms** [39.7] | 3594.5 ms | **1.17 Mbps** [1.16, 1.18] | 1.17 Mbps (0%) [1.16, 1.18] | 0.55×S · 0.73×S · 1.95×W |

*Koşullu Model Kapsamı ve Güven Aralığı Notu: Yalnızca 4 kalibrasyon belgesinde fit edilen ağ katsayıları (`T_network(RTT) = 0.460·RTT + 115.1 ms`, sabit terim HTTP sunucusunun Python alt-süreç başlatma yükünü kapsar) belgeye özgü işlem süreleri ve çıktı boyutu bilindiğinde 4 ayrı doğrulama belgesinde sunucu gecikmesini M0 `%6.91` → M1 `%1.41` MAPE (kalibrasyon `%1.98`) ile tahmin etmektedir. Sayısal geçiş eşiği 2/4 doğrulama belgesinde (`docscan_17`, `rg_14`) sınanabilmiş; diğer 2 belge test edilen `100 Mbps` hızına kadar geçişsiz kalmıştır. Tablo 6'daki %95 bootstrap güven aralıkları her belge için `N = 5` tekrar üzerinden belge içi ölçüm değişkenliğini yansıtır (belge popülasyonu çeşitliliğini değil) ve M1 güven aralıkları fit edilen kalibrasyon katsayılarını sabit tutar. Eşdeğer `v2.1` CMap yönlendirmeli 8-belgelik Native Hybrid karşılaştırmasında uçtan uca geometrik ortalama oran `2.48×` (PDF yönlendirme uyumu `4/4`) olmuştur.*

## Şekil 5 — Kontrollü Bant Genişliği Geçiş Eğrileri ve Koşullu Analitik Model (M1)
![Şekil 5](figures/fig5_bandwidth_crossover.svg)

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
| **Stres 3:** 10 Ardışık 12 MP Fotoğraf | MacBook Air M2 · Chrome CDP | Kararlı eğim: JS -0.065 MB/f | RSS eğimi: -6.2933 MB/f | Sızıntı yok | Worker temizliği: −209.29 MB RSS · 0 B dış yükleme |

*Yapısal ve Üstveri Denetimi (`step3_real`): 43/43 test (18 PDF Rewrite + 18 PDF Flatten + 5 iPhone fotoğraf karartma + 2 DocScanner üstveri temizliği) dosya yapısı, gömülü metin katmanı ve EXIF/XMP temizliğini doğrular; tüm etiketli PII öğelerinin görsel kapsamı ve harici OCR içerik sinyalleri Tablo 5 bağımsız GT denetimiyle sunulmuştur.*

## Tablo 8 — WP9 Dış Kurum Doğrulaması (32 Kurum · 50 Şablon · 3 Telefon · 100 Fotoğraf · Dondurulmuş `v2.2`)
| WP9 Kategori / Katman | Farklı / gözlem / geçiş | TP / FP / FN | Prec / Rec (%) | Esnek F1 (%) | Kutu / Mür. (%) | Olası açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| **IBAN** | 4 / 8 / 8 | 7/0/1 | 100 / 87.5 | **93.33** | 87.5 / 87.5 | OCR:1 |
| **TCKN** | 25 / 50 / 52 | 35/0/15 | 100 / 70 | **82.35** | 67.91 / 68 | OCR:14 · Kutu/Tablo:1 |
| PHONE | 28 / 56 / 58 | 44/9/12 | 83.02 / 78.57 | **80.73** | 79.82 / 80.3 | OCR:10 · Kutu/Tablo:2 |
| ADDRESS | 17 / 34 / 34 | 24/13/10 | 64.86 / 70.59 | **67.61** | 73.27 / 73.18 | Etiket:4 · OCR:6 |
| EMAIL | 18 / 36 / 38 | 21/9/15 | 70 / 58.33 | **63.64** | 70.6 / 70.8 | OCR:5 · Kutu/Tablo:10 |
| BIRTH_DATE | 10 / 20 / 20 | 8/0/12 | 100 / 40 | **57.14** | 39.9 / 40 | Etiket:4 · OCR:6 · Kutu/Tablo:2 |
| CREDIT_CARD | 3 / 6 / 6 | 1/0/5 | 100 / 16.67 | **28.57** | 16.67 / 16.67 | Kutu/Tablo:5 |
| **PERSON** | 46 / 92 / 152 | 15/17/77 | 46.88 / 16.3 | **24.19** | 15.99 / 16.68 | Etiket:56 · OCR:15 · Kutu/Tablo:6 |
| VKN | 1 / 2 / 2 | 0/1/2 | 0 / 0 | **0** | 0 / 0 | Etiket:2 |
| **Telefonlar** (POCO / LG / iPhone) | 34 / 33 / 33 | — | — | **62.2 / 61.62 / 59.12** | 51.29 / 53.35 / 47.56 | Betimsel dağılım |
| **Koşullar** (Normal/Eğik/Gölge/Kır.) | 50 / 20 / 20 / 10 | — | — | **61.85 / 61.54 / 64.58 / 50.85** | 49.29 / 59.3 / 51.55 / 41.31 | Eşleştirme için Ek D3 |

149 kaçırma için otomatik sınıflandırma 66 bağlam veya etiket, 57 OCR ve 26 yerleşim adayı verdi. 77 ad hatasının 56’sında ad normalize edilmiş OCR metninde tam olarak vardı. Tanı betiği gerçek alan etiketini sözlükle karşılaştırmıyor. Bu bulgu H4b ile uyumlu. Hatanın kesin nedeni belirlenmedi. 49 fazla tahminin 30’u kurumsal baskı, 13’ü başlık, altısı tür veya kapsam uyuşmazlığı adayıdır. Bağımsız inceleme bekleniyor. Ek D’de eşleştirilmiş analizler ve sınırlılıklar yer alıyor.

## Ek A — Ticari ve Açık Kaynak Rakip Ürün Matrisi
| Araç | Çalışma Modeli | 0 B Yükleme | Çevrimdışı PWA | Tarayıcı OCR | Türkçe PII & Karartma | Lisans |
| --- | --- | --- | --- | --- | --- | --- |
| **WasmDoc (v2.2)** | Tarayıcı İçi WebAssembly + JS (OpenCV.wasm, Tes… | Evet (0 B; CDP doğrulamalı) | Evet (Vite PWA + önbellekli Wasm/OCR dil do… | Evet — Tarayıcı içi Tesseract.wasm (tur + eng… | Evet (9 kat. TR PII + piksel karartma; Reg-120 %96.45) | Açık kaynak akademik/uygulama prototi… |
| **Stirling-PDF** | Öz-barındırılan Sunucu (Docker / Java Spring Bo… | Kısmi — Üçüncü taraf buluta yüklemez ancak … | Hayır (Yerel sunucu/Docker veya masaüstü ku… | Hayır — OCR sunucu tarafında OCRmyPDF/Tessera… | Kısmi — Manuel veya kullanıcı tanımlı regex ile otomati… | Open-Core (MIT/Apache tabanlı çekirde… |
| **PDF24 (Web Tools / Creator Desktop)** | Web Tools: Bulut Sunucu (Almanya/AB sunucuları)… | Web: Hayır (Dosyalar SSL ile Almanya sunucu… | Hayır (Web çevrimiçi gerektirir; çevrimdışı… | Hayır — Web OCR sunucuda çalışır; yerel OCR y… | Kısmi — Manuel "Redact PDF" rasterizasyonla kalıcı kara… | Ücretsiz (Reklam destekli web araçlar… |
| **iLovePDF (Web)** | Bulut Sunucu (AET/Avrupa Ekonomik Alanı sunucul… | Hayır — Dosyalar işlenmek üzere bulut sunuc… | Hayır (Web uygulaması çevrimiçi sunucu bağl… | Hayır — OCR bulut sunucularında çalışır ve ge… | Kısmi — Bulut üzerinde manuel karartma ve genel desen (… | Freemium — Ücretsiz katman sınırlı ve… |
| **Smallpdf (Web)** | Bulut Sunucu (İsviçre merkezli SaaS, TLS ile ak… | Hayır — Dosyalar bulut sunucularına yüklene… | Hayır (Web araçları çevrimiçi sunucu gerekt… | Hayır — OCR bulut sunucularında çalışır ve Pr… | Kısmi — Kalıcı manuel "Redact PDF" aracı mevcuttur; anc… | Freemium — Ücretsiz katman günlük gör… |
| **Adobe Acrobat Web (Online / Pro)** | Acrobat Web: Bulut Sunucu (Adobe Document Cloud… | Web: Hayır (Belgeler Adobe bulut sunucuları… | Hayır (Acrobat Web çevrimiçidir; çevrimdışı… | Hayır — Acrobat Online OCR bulutta çalışır; y… | Kısmi (Pro) — Kalıcı redaksiyon ve temel desen (kart/e-… | Ticari Abonelik — Temel web araçları … |
| **BentoPDF** | Tarayıcı İçi WebAssembly (PyMuPDF/Ghostscript/C… | Evet — İstemci tarafı tarayıcı belleğinde i… | Evet — PWA desteği ile çevrimdışı tarayıcı … | Evet — Tarayıcı içi Tesseract tabanlı OCR PDF… | Hayır (Otomatik KVKK yok) — Manuel/etkileşimli PDF kara… | Açık kaynak (AGPL-3.0-only; ağ üzerin… |
| **SimplePDF** | Tarayıcı İçi JavaScript (ücretsiz düzenleyici i… | Evet (Ücretsiz Web Düzenleyici) — Belgeler … | Kısmi / Hayır — Çevrimdışı PWA + yerel OCR/… | Hayır — Yerleşik yerel tarayıcı OCR motoru bu… | Hayır — Otomatik PII/KVKK tespiti yoktur; görsel beyazl… | Freemium (Tescilli SaaS; bireysel tar… |

## Ek B — Bilinen Sınırlılıklar ve Geçerlilik Tehditleri (Threats to Validity)
1. WP9, dondurulmuş motorun sentetik içerikli kurum formlarındaki dış doğrulamasıdır. Kurumların yürüttüğü bağımsız bir sınama değildir. İki bağımsız değerlendiricinin kararları henüz yoktur.
2. Pilot-48 ve WP9 ad tespitinde yerleşim sorunlarına işaret ediyor. 112 tekrarda ek geçiş görülmedi. Kişi adını ilk kez bulma ile sonraki konumlara yayma ayrı değerlendirilmelidir.
3. **Koşullu Analitik Model ve Güven Aralığı Kapsamı:** `P01_normal` üzerindeki `55.15 Mbps` eşiği tek 4,2 MB fotoğrafa aittir; `%1.41` MAPE işlem maliyetleri bilindiğinde koşullu gecikme tahminidir; `N = 5` bootstrap aralıkları belge içi tekrar değişkenliğini ölçer ve kalibrasyon katsayı belirsizliğini yaymaz.
4. **Karma Dijital-Başlık / Taranmış-Gövde Sayfaları & Cihaz Etkenleri:** `rg_18` 1. sayfası gibi karma sayfalarda CMap filtresi taranmış gövdeyi OCR'a yönlendirmez; dizüstü vs masaüstü hız farkı güç profili, termal durum ve tarayıcı sürümüne duyarlıdır.
5. **Hukuki Kapsam:** Deneyler teknik olarak Türkçe kişisel veri tespiti ve piksel karartmasını ölçer; hukuki KVKK uyumluluğu kurumsal idari tedbirleri de gerektirir.

## Ek C — Tek Komutla Tekrarlanabilirlik
- Motor, test, deney ve dosya özetlerini doğrulamak için `npm run paper:verify` kullanılır.
- Kayıtlı sayılardan ek analizler ve rapor için `node benchmarks/paper_upgrades/run_paper_package.mjs --mode wp9-report` kullanılır.
- Yerel WP9 girdileri gerektiren tam saha koşusu ve insan değerlendirmesi [deney notunda](../../../paper_upgrades/external_validation/WP9_REVISION.md) açıklanır.
- Diğer deneyleri de yeniden hesaplamak için `npm run paper:reproduce` kullanılır.

## Ek D1 · Tespit edilen her tekrar kapanıyor mu?

**4/80 çekim (%5) iki koşulu birlikte sağladı**

Her fiziksel görünümün kutusu en az %95 kapalı olmalı ve harici OCR sayfada tam veya kısmi eşleşme bulmamalı. İki koşulu geçen 2/40 şablon (EXT_012, EXT_029) iki çekimde de başarılıydı. Bu ölçüm insan değerlendirmesi içermez.

### D1.1 · Esnek eşleşme ve fiziksel kapsam

| Varlık gözlemi | Tüm konumlar ≥%95 | En az biri <%95 | Toplam |
| --- | --- | --- | --- |
| Tespit edildi | 146 | 9 | 155 |
| Kaçırıldı | 6 | 143 | 149 |

EXT_017’de iki çekimde de TCKN’nin bir görünümü %100, diğeri %0 kapandı. Aynı durum EXT_028’de ad, EXT_006 normal çekiminde e-posta için görüldü. Beşinde de dış OCR tam sinyal verdi. Beş e-posta ve bir telefon metin eşleşmesini geçemediği hâlde tamamen kapandı.

### D1.2 · Kutu kapsamı ve dış OCR

| Tüm görünümler | Sinyal var | Sinyal yok | Toplam |
| --- | --- | --- | --- |
| ≥%95 | 6 | 146 | 152 |
| En az biri <%95 | 135 | 17 | 152 |

23 çelişki bağımsız incelemeye ayrıldı. EXT_049’un iki çekiminde “Şahsın” sözcüğü “Şahin” ile yaklaşık eşleşti. EXT_041’de adresin ili kurum başlığında da geçiyor. EXT_022’de ad, e-postadan okunabiliyor. Yalnız EXT_049 alarmları kaldırılırsa sonuç 6/80 olur. Bu varsayım ana puana uygulanmadı.

### D1.3 · Kapsama eşiğine duyarlılık

| Eşik | Kutu / 370 | Mürekkep / 370 | Tümü, kutu / 80 | Tümü, mürekkep / 80 |
| --- | --- | --- | --- | --- |
| %80 | 170 | 171 | 6 | 6 |
| %90 | 169 | 169 | 6 | 6 |
| %95 | 167 | 169 | 6 | 6 |
| %99 | 161 | 168 | 6 | 6 |
| %100 | 156 | 168 | 6 | 6 |

CSV’deki yuvarlanmış değerler kullanıldı. PSM 3 ve 6 metinlerinde önceden okunabilen 294 hedefin 127 tam ve 13 kısmi sinyali kaldı. 154 sinyal kayboldu. Önceden okunamayan 10 hedefin biri sonradan tam eşleşti. Hiç kapanmayan dört hedefte ilk sinyal kayboldu. OCR sessizliği tek başına güvence vermez.

### D1.4 · Yalnız hedef alanlarını okuyan ek denetim

Seçilen 23 çelişkide, kayıtlı çokgenlerin dışını beyaz bırakarak her görünümü ayrı okuduk (Tesseract, Türkçe, PSM 7). Karartmadan önce 17, sonra 8 hedef sinyal verdi. Sayfa taramasında sinyal kalmayan 17 hedefin 8’inde alan taraması eşleşti. Sayfada sinyal veren 6 hedefin hiçbirinde alan taraması eşleşmedi. Yerleşim modu da değiştiği için fark yalnız kırpmaya bağlanamaz. Bu seçilmiş örnekler için insan kararı bekleniyor.

### D1.5 · Siyahlık ve üstveri ayrı kontrollerdir

Hedef piksellerin siyahlığı 66/66 uygun çekimde doğrulandı. 14 çekimde payda sıfırdı. Bunların 11’inde hiç bulgu yoktu. EXIF taşıyan giriş PNG’si sayısı 0/100 idi. Çıktılarda aranan hassas anahtarlar yoktu. Kamera üstverisi kayıt sırasında çıkarıldı. Ayrı bir sentetik JPEG’de 6 bilinen etiket (sanatçı, marka, model, tarih ve iki GPS koordinatı) uygulamanın redactImageDocument işlevinden geçen PNG, JPEG ve PDF çıktılarında bulunmadı. Merkez siyah, köşe beyazdı. Denetim bu etiketlerle sınırlıdır.

## Ek D2 · Ortak OCR üzerinde hangi sınıflar fark yaratıyor?

**Esnek F1 farkı +9,53, katı F1 farkı -4,83 puan**

WasmDoc (W) ve Presidio TR + Checksum (P) aynı metinle karşılaştırıldı. Esnek ölçütte 22 ek adres ve 21 ek e-posta tespiti net farkın tamamını açıklıyor. Diğer sınıfların net farkı sıfır. Presidio için görsel karartma ve ağ aktarımı ölçülmedi.

### D2.1 · İki çekimdeki doğru tespit sayıları

| Sınıf | Farklı değer | W esnek | P esnek | W katı | P katı |
| --- | --- | --- | --- | --- | --- |
| ADDRESS | 17 | 24 | 2 | 10 | 2 |
| BIRTH_DATE | 10 | 8 | 10 | 8 | 10 |
| CREDIT_CARD | 3 | 1 | 1 | 1 | 1 |
| EMAIL | 18 | 21 | 0 | 0 | 0 |
| IBAN | 4 | 7 | 5 | 5 | 5 |
| PERSON | 46 | 15 | 13 | 12 | 10 |
| PHONE | 28 | 44 | 44 | 44 | 44 |
| TCKN | 25 | 35 | 35 | 35 | 35 |
| VKN | 1 | 0 | 2 | 0 | 2 |

Esnek ölçüt, adreste hedef sözcüklerin en az %65’ini ve e-postada kullanıcı adının ilk beş karakteri ile alan adını içeren tahminleri kabul edebilir. Katı ölçüt normalize edilmiş değeri arar. W için e-postadaki doğru sayısı esnek ölçütte 21, katı ölçütte 0 oldu. IBAN, kart ve VKN için bağımsız örnek azdır.

### D2.2 · Eşleştirilmiş mikro F1 farkları ve %95 güven aralıkları

| Kapsam | W esnek | P esnek | Esnek fark | Katı fark |
| --- | --- | --- | --- | --- |
| 50 şablon | 61,02 | 51,49 | +9,53 [5,23 ile 13,65] | -4,84 [-8,82 ile -0,67] |
| 32 kurum | 61,02 | 51,49 | +9,53 [4,41 ile 14,73] | -4,84 [-8,22 ile -1,27] |
| E-posta hariç | 60,63 | 56,14 | +4,49 [0,13 ile 8,82] | -2,60 [-6,90 ile 1,96] |
| Adres hariç | 59,95 | 55,56 | +4,40 [0,53 ile 8,05] | -5,99 [-9,42 ile -2,44] |
| İkisi hariç | 59,30 | 61,11 | -1,81 [-5,26 ile 1,55] | -2,84 [-6,58 ile 1,02] |
| Ad hariç | 72,92 | 61,30 | +11,62 [6,19 ile 16,75] | -7,65 [-11,80 ile -3,19] |

Keşifsel analizde her iki sistemin ilgili hedef ve tahminleri birlikte çıkarıldı. Kurum satırı hariç birim şablondur. NumPy default_rng, tohum 20261217, 20000 tekrar, %2,5 ve %97,5 yüzdelikleri kullanıldı. Burada fark son aşamada yuvarlanır. Tablo 4B’nin özgün JavaScript örnekleyicisi F1’leri çıkarmadan önce yuvarlar. Ana koşu 5.000, karşılaştırma 20.000 tekrardır. Alt gruplar için çoklu sınama düzeltmesi yapılmadı.

### D2.3 · Karşılaştırma sınırları

Düzeltilen metin kolu ile konum bilgisi kullanan kolun sınıf sayıları 100 çekimde eşleşti. Bu sınama kutuları karşılaştırmıyor. İngilizce en_core_web_lg eklenen ayarda 1560 fazla tahminin 1549 tanesi kişi adıydı. Bu sonuç Türkçe varlık tanıma modellerine genellenemez. Yalnız WasmDoc’ta kurumsal baskı adayı 30 tahmin sayılmazsa kesinlik %89,08, esnek F1 %64,85 olur. Beş aday kişi türündedir. Bu tek taraflı senaryo sistem sıralamasına katılmadı.

## Ek D3 · Kişi adları, çekim koşulları ve geçerlilik

**34 çekimde yalnızca kişi adı görünümü yetersiz kaldı**

152 belge içi benzersiz varlık ve 185 fiziksel görünüm iki kez fotoğraflandı. Beş grupta sekizer doldurulmuş ve ikişer boş şablon var. Kontrollerde 3/10 şablonun iki çekiminde de fazla tahmin görüldü. Bu sayfalara araştırmacı hedef veri eklemedi. Basılı kurumsal bilgiler korunmuş olabilir.

### D3.1 · Pozitif çekimlerde %95 kutu eşiği

| Yetersiz alan | Yalnız ad | Ad ve diğerleri | Yalnız diğerleri | Hiçbiri |
| --- | --- | --- | --- | --- |
| Çekim | 34 | 38 | 2 | 6 |

Adların tamamı eksiksiz kapansa ve diğer alanlar aynı kalsa 40/80 çekim görsel eşiği geçerdi. Bunların 12’sinde tek hedef türü addır. Bu bir üst sınırdır. 38 ad iki kez kaçırıldı, 1 ad bir, 7 ad iki kez bulundu. 152 görünümün 22 tanesi geçti. Tekrarlı ad bulunan çekimlerin 43’ünde hiçbir tekrar geçmedi. 3 çekimde bazıları, 6 çekimde tamamı geçti. Yayılım açık ve kapalıyken 15/112 eşik geçişi görüldü. Değişen karar olmaması eşdeğerlik kanıtı sağlamaz.

### D3.2 · Aynı şablonun zorlu ve normal çekimi

| Koşul | Şablon | Normal F1 | Zorlu F1 | Esnek fark ve %95 GA | Katı fark ve %95 GA |
| --- | --- | --- | --- | --- | --- |
| Tümü | 50 | 61,85 | 60,23 | -1,62 [-6,70 ile 3,82] | -2,57 [-7,31 ile 2,44] |
| Eğik | 20 | 61,70 | 61,54 | -0,16 [-9,37 ile 10,59] | -2,17 [-11,00 ile 8,59] |
| Gölge | 20 | 63,92 | 64,58 | +0,67 [-6,47 ile 7,53] | +0,52 [-4,75 ile 4,83] |
| Kırışık | 10 | 58,62 | 50,85 | -7,77 [-18,18 ile 3,23] | -7,60 [-18,22 ile 3,43] |

Fark zorlu çekimden eşleştirilmiş normal çekim çıkarılarak hesaplandı. Her çiftte telefon değişti. Cihaz ve koşul etkileri ayrıştırılamıyor. 10 kırışık sayfada yerel deformasyon uyarısı, bir boş kontrolde ek kayıt uyarıları vardı. Tek homografi yerel kıvrımları eksik temsil edebilir. Kayıt sonrası dışlanan çekim sayısı 0.

### D3.3 · Örnekleme ve bağımsız denetim

Kurumların formları kullanıldı. Araştırmacılar seçili sayfalara sentetik içerik ekledi. Bazı imza alanlarına tekrar amacıyla ad yazıldı. EXT_047’de iki basılı ad değiştirildi. Doğal başvuru ve el yazısı dağılımı temsil edilmiyor. Referans dosyasında bağımsız etiketleyici sayısı 0. İki değerlendiricinin 23 çelişki, 56 ad hatası, 30 kurumsal baskı adayı ve 10 kayıt uyarısına ilişkin kararları bekleniyor. İnsan destekli iş akışının etkisi ölçülmedi. Tüm sayfanın gözden geçirilmesi, elle alan ekleme ve son çıktı denetimi önerilir.

### D3.4 · Tekrar üretim

Tablolar çekim başına sınıf sayılarından ve fiziksel görünüm kayıtlarından yeniden üretilebilir. Yerel kaynakların özetleri wp9_source_hashes.json içinde, motor girişlerinin özetleri external_validation_results.json içindedir. Ham görüntüler ve değerlendirici kararları depoya girmez. Protokol ve komutlar için external_validation/WP9_REVISION.md dosyasına bakın.
