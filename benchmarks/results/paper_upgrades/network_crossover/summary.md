# WP7–WP8: Kontrollü Bant Genişliği Geçiş Eşiği ve Analitik Performans Modeli

- **Motor:** Dondurulmuş WasmDoc `v2.2` (`c203c24`) vs Yerel C++ Hibrit Sunucu (`pdftotext` + `pdftoppm` + OpenCV + Tesseract)
- **Protokol:** Her belge × profil için `1` ısınma + `N = 5` ölçüm, her turda deterministik rastgeleleştirilmiş profil sırası (`seed = 20261217`), SI birim standardı (`1 Mbps = 1.000.000 bit/s`), beraberlik eşiği `±%1`. CORS ön-kontrol (`OPTIONS`) sayısı: `0`.
- **Analitik Model Kalibrasyonu (yalnızca 4 kalibrasyon belgesi):** `T_network(RTT) = 0.460 · RTT + 115.1 ms` (40 ms RTT için `133.5 ms`).
- **Genelleme Doğruluğu (T_server MAPE):** Kalibrasyon (4 belge): M0 `%7.71` / M1 `%1.98`; **Örneklem-Dışı Doğrulama (4 ayrı belge):** M0 `%6.91` / M1 `%1.41`.

## 1. Analitik Eşik (`B_critical`) vs Ölçülen Geçiş Eşiği (Exp A: Sabit 100 Mbps ↓, 40 ms RTT)

| Belge | Rol | Boyut (Girdi / Çıktı KB) | WasmDoc Med. (IQR) ms | Native Med. ms | Ölçülen Eşik | Teorik M0 (1·RTT) | Hata M0 | Teorik M1 (Kalibre) | Hata M1 | M1 MAPE (%) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 12 MP Fotoğraf (iPhone 13) (`P01_normal`) | calibration | 4343.3 / 2164.6 | 1498.9 (3.7) | 532.6 | **55.15 Mbps** | 47.50 Mbps | -13.87% | 54.28 Mbps | -1.58% | 0.43 |
| Dijital PDF (1 Sayfa) (`doclaynet_01_financial_reports_off0`) | calibration | 66.3 / 219.9 | 127.2 (14.1) | 169.1 | **>100 Mbps (İstemci her hızda hızlı)** | ∞ (Payda ≤ 0) | — | ∞ (Payda ≤ 0) | — | 5.8 |
| Taranmış / Bozuk CMap PDF (3 Sayfa) (`rg_05_20260108-7`) | calibration | 189.3 / 260.5 | 1135.1 (15.4) | 1116.6 | **>100 Mbps (İstemci her hızda hızlı)** | ∞ (Payda ≤ 0) | — | ∞ (Payda ≤ 0) | — | 0.94 |
| Hibrit PDF (2 Sayfa) (`rg_18_20260122-9`) | calibration | 1067.1 / 305.2 | 4248.9 (3.7) | 394.1 | **2.37 Mbps** | 2.31 Mbps | -2.53% | 2.36 Mbps | -0.42% | 0.76 |
| Kamera Fotoğrafı — Basılı A4 (Doğrulama) (`docscan_17_printed_a4_S1`) | validation | 132.9 / 1037.1 | 1266 (2.3) | 387.8 | **1.68 Mbps** | 1.44 Mbps | -14.29% | 1.65 Mbps | -1.79% | 2.56 |
| Perspektifli Fotoğraf — S3 (Doğrulama) (`docscan_03_handwritten_S3`) | validation | 647.4 / 3186.5 | 671.2 (1.6) | 664.7 | **>100 Mbps (İstemci her hızda hızlı)** | ∞ (Payda ≤ 0) | — | ∞ (Payda ≤ 0) | — | 0.49 |
| Büyük Dijital PDF — 398 KB (Doğrulama) (`doclaynet_04_financial_reports_off550`) | validation | 398.3 / 404.0 | 116 (1.6) | 116.4 | **>100 Mbps (İstemci her hızda hızlı)** | ∞ (Payda ≤ 0) | — | ∞ (Payda ≤ 0) | — | 2.27 |
| Çok Sayfalı Taranmış PDF — 5 Sayfa (Doğrulama) (`rg_14_20260119-15`) | validation | 522.6 / 1009.7 | 7482.4 (39.7) | 3594.5 | **1.17 Mbps** | 1.14 Mbps | -2.56% | 1.17 Mbps | 0% | 0.3 |

## 2. Deney A — Kontrollü Tek Etkenli Yükleme Hızı Taraması (Medyan Toplam Süre, ms)

| Belge | WasmDoc | 0.5 Mbps | 1.6 Mbps | 5 Mbps | 10 Mbps | 15 Mbps | 25 Mbps | 50 Mbps | 100 Mbps |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `P01_normal` | **1498.9** | 72060.4 (**W**) | 23092.4 (**W**) | 7985.3 (**W**) | 4417.1 (**W**) | 3231.4 (**W**) | 2279.1 (**W**) | 1565.2 (**W**) | 1210.4 (S) |
| `doclaynet_01_financial_reports_off0` | **127.2** | 1427 (**W**) | 669.2 (**W**) | 422.1 (**W**) | 345.6 (**W**) | 324.9 (**W**) | 310.6 (**W**) | 297.5 (**W**) | 291 (**W**) |
| `rg_05_20260108-7` | **1135.1** | 4397.2 (**W**) | 2251.2 (**W**) | 1591.1 (**W**) | 1420.8 (**W**) | 1361.8 (**W**) | 1309.6 (**W**) | 1279.2 (**W**) | 1259.2 (**W**) |
| `rg_18_20260122-9` | **4248.9** | 18094.4 (**W**) | 6033.5 (**W**) | 2310.2 (S) | 1429.4 (S) | 1146.4 (S) | 907.7 (S) | 719.2 (S) | 621 (S) |
| `docscan_17_printed_a4_S1` | **1266** | 2793.9 (**W**) | 1297.6 (**W**) | 821.8 (S) | 701.5 (S) | 654.4 (S) | 617.9 (S) | 595.7 (S) | 579.5 (S) |
| `docscan_03_handwritten_S3` | **671.2** | 11674 (**W**) | 4380.1 (**W**) | 2124.8 (**W**) | 1589.3 (**W**) | 1418 (**W**) | 1268.4 (**W**) | 1148.6 (**W**) | 1092.1 (**W**) |
| `doclaynet_04_financial_reports_off550` | **116** | 6817.6 (**W**) | 2333.2 (**W**) | 937.8 (**W**) | 613.1 (**W**) | 501.3 (**W**) | 400.1 (**W**) | 321.8 (**W**) | 285.2 (**W**) |
| `rg_14_20260119-15` | **7482.4** | 12374.2 (**W**) | 6492.6 (S) | 4685.6 (S) | 4239.2 (S) | 4114.4 (S) | 3977.1 (S) | 3871.4 (S) | 3823.2 (S) |

*Not: `(W)` = WasmDoc istemci daha hızlı, `(S)` = Sunucu daha hızlı, `(≈)` = ±%1 beraberlik bandı.*

## 3. Deney B — Gerçekçi Ağ Profilleri (Medyan [IQR] ms, N = 5)

| Belge | Rol | WasmDoc Med. [IQR] | Fiber (20↑/50↓/20ms) | Fast 4G (5↑/10↓/60ms) | Slow 4G (0.75↑/1.6↓/150ms) |
|---|---|---:|---:|---:|---:|
| `P01_normal` | calibration | **1498.9** [3.7] | 2813.4 [1.4] (1.88×, W) | 9579.3 [6] (6.39×, W) | 59434.2 [177] (39.65×, W) |
| `doclaynet_01_financial_reports_off0` | calibration | **127.2** [14.1] | 353.3 [24.2] (2.78×, W) | 572.8 [3.6] (4.5×, W) | 2169.7 [6.9] (17.06×, W) |
| `rg_05_20260108-7` | calibration | **1135.1** [15.4] | 1345.5 [2.9] (1.19×, W) | 1783.9 [10.2] (1.57×, W) | 4689.7 [6.5] (4.13×, W) |
| `rg_18_20260122-9` | calibration | **4248.9** [3.7] | 1016.5 [7.6] (0.24×, S) | 2537.8 [21.7] (0.6×, S) | 13765.1 [7.4] (3.24×, W) |
| `docscan_17_printed_a4_S1` | validation | **1266** [2.3] | 716.2 [4.1] (0.57×, S) | 1588.4 [3.3] (1.25×, W) | 7300.6 [14] (5.77×, W) |
| `docscan_03_handwritten_S3` | validation | **671.2** [1.6] | 1589.1 [6] (2.37×, W) | 4473 [3.8] (6.66×, W) | 24200.6 [9.9] (36.06×, W) |
| `doclaynet_04_financial_reports_off550` | validation | **116** [1.6] | 472.1 [13.6] (4.07×, W) | 1239.1 [3.8] (10.68×, W) | 6693.5 [12.8] (57.7×, W) |
| `rg_14_20260119-15` | validation | **7482.4** [39.7] | 4112 [3.1] (0.55×, S) | 5428.7 [25.1] (0.73×, S) | 14607.9 [7.9] (1.95×, W) |

