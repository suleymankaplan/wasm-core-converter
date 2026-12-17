# WasmDoc v2 ve v2.1 | Bağımsız karartma denetimi

Motorlar `56dfac3` ve `9d7e2bd`. Her hücrede önce v2, sonra v2.1 yer alır. Yüzdeler ve farklar yuvarlanmadan önce hesaplandı.

## Doğruluk ve görsel kapsam

Parantez içindeki fark yüzde puanıdır. Köşeli ayraçlar %95 eşleştirilmiş bootstrap aralığını gösterir. 10.000 tekrar, tohum 20261217. Aynı iPhone belgesinin iki çekimi birlikte örneklendi. F1 değerleri havuzlanmış sayımlardan, kapsam ise öğe başına ortalama olarak hesaplandı.

| Küme | Esnek F1 | Katı F1 | Görsel kapsam | Gereksiz alan (%) | Negatif kontrol FP |
|---|---|---|---|---|---|
| WasmDoc-Synth-KVKK-Holdout (Bağımsız Görülmemiş) | 80.21 [77.76, 82.55] → **94.29** [92.01, 96.25] (+14.08, GA [11.68, 16.35]) | 73.98 [71.05, 76.81] → **69.15** [66.39, 71.81] (-4.83, GA [-6.76, -2.97]) | 73.42 [70.34, 76.05] → **92.14** [88.25, 95.25] (+18.71, GA [16.93, 20.41]) | 0.07 [0.04, 0.11] → **0.23** [0.12, 0.36] (+0.16, GA [0.04, 0.29]) | 0 → 0 (24 belge) |
| WasmDoc-Synth-KVKK-160 (Geliştirme/Eski) | 93.3 [91.5, 94.9] → **95.25** [93.45, 96.84] (+1.95, GA [1.34, 2.6]) | 86.14 [84.09, 88.02] → **84.16** [82.14, 86] (-1.98, GA [-2.47, -1.5]) | 88.22 [85.11, 91.07] → **92.32** [89.19, 95.12] (+4.1, GA [3.12, 5.16]) | 0.02 [0.01, 0.03] → **0.02** [0.01, 0.04] (+0.01, GA [0, 0.01]) | — |
| Gerçek iPhone 13 (22 Fotoğraf) | 95.28 [91.63, 98.44] → **98.76** [97.06, 100] (+3.48, GA [1.2, 6.2]) | 83.26 [79.02, 87.16] → **82.16** [79.49, 85] (-1.1, GA [-3.98, 1.97]) | — | — | 0 → 0 (4 belge) |
| Türkçe PDF Korpusu (16 PDF) | 97.25 [94.17, 99.5] → **98.64** [96.45, 100] (+1.39, GA [0, 4]) | 94.5 [89.3, 98.14] → **93.21** [88, 97.1] (-1.28, GA [-3.5, 0.12]) | — | — | 0 → 0 (4 belge) |

## Eşleştirilmiş belge sonuçları

Her ölçüt ayrı bir Holm ailesidir. İki yönlü kesin McNemar testi aynı ölçütü iki sürümde karşılaştırır. iPhone için bir temel belgenin iki çekimi de ölçütü sağlamalıdır. Negatif kontroller bu tabloda dışarıda tutuldu.

| Ölçüt | Küme | v2 | v2.1 | Yalnız v2 / yalnız v2.1 | p | Holm p | Aile boyutu |
|---|---|---|---|---|---|---|---|
| Eksiksiz esnek tespit | WasmDoc-Synth-KVKK-Holdout (Bağımsız Görülmemiş) | 1/96 | 61/96 | 0 / 60 | < 0.0001 | < 0.0001 | 4 |
| Eksiksiz esnek tespit | WasmDoc-Synth-KVKK-160 (Geliştirme/Eski) | 79/160 | 115/160 | 0 / 36 | < 0.0001 | < 0.0001 | 4 |
| Eksiksiz esnek tespit | Gerçek iPhone 13 (22 Fotoğraf) | 4/9 | 7/9 | 0 / 3 | 0.2500 | 0.5000 | 4 |
| Eksiksiz esnek tespit | Türkçe PDF Korpusu (16 PDF) | 8/12 | 10/12 | 0 / 2 | 0.5000 | 0.5000 | 4 |
| Her öğede ≥%95 kapsam | WasmDoc-Synth-KVKK-Holdout (Bağımsız Görülmemiş) | 0/96 | 54/96 | 0 / 54 | < 0.0001 | < 0.0001 | 2 |
| Her öğede ≥%95 kapsam | WasmDoc-Synth-KVKK-160 (Geliştirme/Eski) | 78/160 | 114/160 | 0 / 36 | < 0.0001 | < 0.0001 | 2 |
| Tam OCR eşleşmesi yok | WasmDoc-Synth-KVKK-Holdout (Bağımsız Görülmemiş) | 7/96 | 77/96 | 0 / 70 | < 0.0001 | < 0.0001 | 4 |
| Tam OCR eşleşmesi yok | WasmDoc-Synth-KVKK-160 (Geliştirme/Eski) | 99/160 | 134/160 | 0 / 35 | < 0.0001 | < 0.0001 | 4 |
| Tam OCR eşleşmesi yok | Gerçek iPhone 13 (22 Fotoğraf) | 4/9 | 7/9 | 0 / 3 | 0.2500 | 0.5000 | 4 |
| Tam OCR eşleşmesi yok | Türkçe PDF Korpusu (16 PDF) | 7/12 | 10/12 | 0 / 3 | 0.2500 | 0.5000 | 4 |
| Tam veya kısmi OCR eşleşmesi yok | WasmDoc-Synth-KVKK-Holdout (Bağımsız Görülmemiş) | 6/96 | 65/96 | 0 / 59 | < 0.0001 | < 0.0001 | 4 |
| Tam veya kısmi OCR eşleşmesi yok | WasmDoc-Synth-KVKK-160 (Geliştirme/Eski) | 88/160 | 125/160 | 0 / 37 | < 0.0001 | < 0.0001 | 4 |
| Tam veya kısmi OCR eşleşmesi yok | Gerçek iPhone 13 (22 Fotoğraf) | 3/9 | 6/9 | 0 / 3 | 0.2500 | 0.5000 | 4 |
| Tam veya kısmi OCR eşleşmesi yok | Türkçe PDF Korpusu (16 PDF) | 7/12 | 10/12 | 0 / 3 | 0.2500 | 0.5000 | 4 |
| ≥%95 kapsam ve OCR bulgusu yok | WasmDoc-Synth-KVKK-Holdout (Bağımsız Görülmemiş) | 0/96 | 52/96 | 0 / 52 | < 0.0001 | < 0.0001 | 2 |
| ≥%95 kapsam ve OCR bulgusu yok | WasmDoc-Synth-KVKK-160 (Geliştirme/Eski) | 76/160 | 111/160 | 0 / 35 | < 0.0001 | < 0.0001 | 2 |

## Yorum ve sınırlar

Katı eşleşme temiz referans metniyle uyumu ölçer. Daha geniş kutular ve OCR bozulmaları katı eşleşmeyi azaltabilir. Bu iki etkinin ayrı payları ölçülmedi. Gereksiz alan, referans kutularının altı piksel dışına taşan karartmanın toplam sayfa alanına oranıdır. Negatif kontrollerdeki sonuçlar tüm belgeler için yanlış pozitif garantisi vermez.

Görsel eşik karakterlerin tamamının gizlendiğini garanti etmez. Harici Tesseract bir eşleşmeyi kaçırabilir veya yanlış işaretleyebilir. Birleşik ölçüt her iki koşulu birlikte gerektirir. İnsan incelemesi önerilir.

v2.1’de her öğesi eşiği geçen ancak harici OCR bulgusu olan belgeler

- HO_075_sigorta_policesi_S3, HO_082_abonelik_formu_S1
- SK_011_fatura_S2, SK_102_sozlesme_S3, SK_129_bordro_basvuru_S1

Holdout, v2.1 dondurulduktan sonra oluşturulan sentetik bir kümedir. Sonraki sürümler için regresyon kümesi olarak kullanılmalıdır. Aynı şablonu kullanan belgeler ilişkili olabileceğinden aralıklar yeni şablonlara koşulsuz genellenemez.
