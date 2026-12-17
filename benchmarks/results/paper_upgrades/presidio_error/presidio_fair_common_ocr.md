# Adil Presidio vs WasmDoc Karşılaştırması (Ortak Dondurulmuş OCR Girdisi + Uçtan Uca Ayrıştırma)

- **Veri Kümesi:** iPhone 13 — 22 Fiziksel Fotoğraf (11 temel belge kümeli bootstrap %95 GA, `B = 5000`, `122` sentetik PII, `4` negatif kontrol).
- **Metodolojik Ayrım:** `v2` (`56dfac3`) ve `v2.2` (`c203c24`) OCR çıktıları `3/22` fotoğrafta PII token koruması nedeniyle farklılaştığından, tüm sistemler **her iki dondurulmuş ortak OCR metin kümesi üzerinde ayrı ayrı** değerlendirilmiştir.

## Ortak Dondurulmuş OCR Girdisi — WasmDoc v2.2 (c203c24, PII Token Korumalı)
- **Ortak OCR Metinleri SHA-256:** `5ac1060a45040c44b44336cebe101c0dd5191d2f94b9cb2250b10967e6b9d9c8`

| Sistem | TP / FP / FN | Prec (%) | Rec (%) | Esnek F1 (%95 GA) | Katı F1 (%) | Neg. Kontrol FP | Ort. Süre (ms) |
|---|---:|---:|---:|---|---:|---:|---:|
| Presidio Default (Tüm Yerleşik) | 33/467/89 | 6.6 | 27.05 | **10.61** [5.72, 16.11] | 9.97 | 124 (4/4) | 15.8451 |
| Presidio Default (Yalnız KVKK Eşleşen) | 33/308/89 | 9.68 | 27.05 | **14.25** [7.84, 21.51] | 13.39 | 75 (4/4) | 13.7305 |
| Presidio + TR Regex + spaCy NER | 81/193/41 | 29.56 | 66.39 | **40.91** [27.73, 52.03] | 39.9 | 62 (4/4) | 10.6823 |
| Presidio + Yalnız TR Regex (Checksum Yok) | 77/12/45 | 86.52 | 63.11 | **72.99** [64, 80.42] | 72.99 | 5 (2/4) | 10.2669 |
| Presidio + TR Regex + Checksum (OCR Tol. Yok) | 77/0/45 | 100 | 63.11 | **77.39** [69.68, 83.87] | 77.39 | 0 (0/4) | 10.5995 |
| WasmDoc v2 PII Motoru (56dfac3) | 112/0/10 | 100 | 91.8 | **95.73** [91.95, 98.99] | 82.91 | 0 (0/4) | 1.1404 |
| WasmDoc v2.2 PII Motoru (c203c24) | 119/0/3 | 100 | 97.54 | **98.76** [97.06, 100] | 82.16 | 0 (0/4) | 1.2017 |

## Ortak Dondurulmuş OCR Girdisi — WasmDoc v2 (56dfac3, Token Korumasız)
- **Ortak OCR Metinleri SHA-256:** `eaada779752aaca1ca5346f60b859c9d2700cd369da88a92ffe211e73d022cfc`

| Sistem | TP / FP / FN | Prec (%) | Rec (%) | Esnek F1 (%95 GA) | Katı F1 (%) | Neg. Kontrol FP | Ort. Süre (ms) |
|---|---:|---:|---:|---|---:|---:|---:|
| Presidio Default (Tüm Yerleşik) | 33/466/89 | 6.61 | 27.05 | **10.63** [5.73, 16.11] | 9.98 | 124 (4/4) | 15.2262 |
| Presidio Default (Yalnız KVKK Eşleşen) | 33/308/89 | 9.68 | 27.05 | **14.25** [7.84, 21.51] | 13.39 | 75 (4/4) | 13.5682 |
| Presidio + TR Regex + spaCy NER | 81/193/41 | 29.56 | 66.39 | **40.91** [27.73, 52.03] | 39.9 | 62 (4/4) | 11.1798 |
| Presidio + Yalnız TR Regex (Checksum Yok) | 77/12/45 | 86.52 | 63.11 | **72.99** [64, 80.42] | 72.99 | 5 (2/4) | 10.2194 |
| Presidio + TR Regex + Checksum (OCR Tol. Yok) | 77/0/45 | 100 | 63.11 | **77.39** [69.68, 83.87] | 77.39 | 0 (0/4) | 10.7161 |
| WasmDoc v2 PII Motoru (56dfac3) | 111/0/11 | 100 | 90.98 | **95.28** [91.61, 98.41] | 83.26 | 0 (0/4) | 0.1223 |
| WasmDoc v2.2 PII Motoru (c203c24) | 118/0/4 | 100 | 96.72 | **98.33** [96.58, 100] | 82.5 | 0 (0/4) | 0.1769 |

## Deney 4B — OCR Token Koruması vs PII Motoru Katkı Ayrıştırması

| İşlem Hattı (OCR + PII) | TP / FP / FN | Esnek F1 (%) |
|---|---:|---:|
| v2 OCR + Presidio (TR Regex + Checksum) | 77/0/45 | 77.39 |
| v2.2 OCR + Presidio (TR Regex + Checksum) | 77/0/45 | 77.39 |
| v2 OCR + WasmDoc v2 PII (Tam v2) | 111/0/11 | 95.28 |
| v2 OCR + WasmDoc v2.2 PII (Yalnız PII Yükseltmesi) | 118/0/4 | 98.33 |
| v2.2 OCR + WasmDoc v2 PII (Yalnız OCR Token Koruması) | 112/0/10 | 95.73 |
| **v2.2 OCR + WasmDoc v2.2 PII (Tam v2.2)** | 119/0/3 | **98.76** |

