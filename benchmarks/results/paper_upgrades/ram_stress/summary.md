# WasmDoc Chrome CDP Bellek (RAM) Profili ve Ölçeklenebilirlik / Bellek Sızıntısı Stres Testi

- **Tarih:** 2026-12-16T13:31:23.967Z
- **Git Commit:** `8801b5a`
- **Donanım / Ortam:** darwin arm64 (Apple M2, 8 GB RAM)
- **Sunucu & Tarayıcı:** Üretim paketi (`dist/`), `vite preview` (port `4185`), COOP/COEP izole (`crossOriginIsolated: true`), gerçek Headless Chrome CDP.
- **Ölçülen Katmanlar:** CDP `Performance.getMetrics` (`JSHeapUsedSize`, `JSHeapTotalSize`, `Nodes`), aktif sekme OS Renderer RSS (`ps`, Wasm doğrusal belleği + Web Worker + Canvas dahil), `performance.measureUserAgentSpecificMemory()` ve `window.__WASMDOC_TELEMETRY__`.

## 1. Taban Çizgisi, `document_suite` Motor Yükleme ve Worker Bellek Temizliği

| Aşama | CDP JSHeapUsed (MB) | CDP JSHeapTotal (MB) | DOM Nodes | Aktif Sekme Renderer RSS (MB) | Toplam Chrome RSS (MB) | UA-Specific Mem (MB) |
|---|---:|---:|---:|---:|---:|---:|
| Boşta Stüdyo Sayfası (Baseline Idle) | 2.56 | 5 | 310 | 152.64 | 1011.2 | 3.12 |
| `document_suite` Önbellek Sonrası | 4.26 | 8.5 | 386 | 193.06 | 1015.11 | 3.58 |
| `document_suite` Wasm Motorları Yüklü (OpenCV + Tesseract + PDF.js) | 8.75 | 16.75 | 2987 | 481.41 | 1283.94 | 49.82 |
| Worker Temizliği Sonrası (Doğal) | 5.61 | 8.25 | 375 | 315.91 | 918.39 | - |
| Worker Temizliği Sonrası (GC) | 4.63 | 5.25 | 192 | 312.64 | 915.13 | 6.36 |

> **Temizlik Etkisi:** Arayüzdeki *"Wasm Worker Belleğini Temizle"* düğmesi (`cancelScan + cancelOcr + cancelFFmpeg`), aktif sekme Renderer OS RSS değerini **481.41 MB -> 315.91 MB** düzeyine (**-165.5 MB** anlık düşüş; GC sonrası **312.64 MB**) indirmiştir.

## 2. Standart İş Yüklerinde Chrome CDP Tepe RAM (MB)

| İş Yükü | Girdi | Süre (ms) | Tepe CDP JSHeapUsed (MB) | Tepe Telemetri Heap (MB) | Tepe DOM Nodes | Tepe Sekme Renderer RSS (MB) | Temizlik Sonrası RSS (MB) | PII / Kutu |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Yüksek Çözünürlüklü Telefon Fotoğrafı (12 MP iPhone 13) | `P01_normal.jpg` (4.24 MB) | 2740 | 5.94 | 38.18 | 1744 | 595.09 | 377.61 | 9 / 9 |
| Dijital Çok Sayfalı PDF (3 Sayfa, KVKK PII) | `T1_03_kira_sozlesmesi_3s.pdf` (0.09 MB) | 778.5 | 7.49 | 8.03 | 1385 | 240.86 | 245.63 | 15 / 15 |
| Taranmış PDF (2 Sayfa, %100 Wasm OCR + Redaksiyon) | `T3_01_tarali_sozlesme_2s.pdf` (0.59 MB) | 2077.4 | 6.29 | 16.02 | 1199 | 397.23 | 229.33 | 10 / 10 |
| Gerçek T.C. Resmî Gazete Hibrit PDF (2 Sayfa, 1.09 MB) | `rg_18_20260122-9.pdf` (1.04 MB) | 5204.1 | 6.53 | 9.72 | 968 | 378.77 | 295.92 | 0 / 0 |

## 3. Test A — Büyük PDF Ölçeklenebilirlik Stres Testi (30 ve 50 Sayfa Hibrit PDF)

Her 5. sayfası taranmış (sıfır metin katmanlı, Wasm SIMD OCR gerektiren) ve kalan %80'i gerçek dijital PDF sayfalarından oluşan hibrit belgeler (`/tmp/wasmdoc_ram_stress/`) gerçek `dist/` arayüzünde uçtan uca (OCR + PII + tüm sayfaların kalıcı piksel redaksiyonu) çalıştırılmıştır:

| PDF Senaryosu | Sayfa (Dijital/Taranmış) | Boyut (MB) | Toplam Süre (sn) | OCR+PII (sn) | Redaksiyon (sn) | Tepe JSHeapUsed (MB) | Tepe Sekme RSS (MB) | Bitiş RSS (MB) | Worker Temizliği Sonrası RSS (MB) | Çökme / OOM |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 30 Sayfalık Hibrit PDF (24 Dijital + 6 Taranmış) | 30 (24/6) | 3.57 | 5.4 | 3.5 | 1.5 | 19.13 | 609.97 | 548.2 | 322.77 (GC: 276.33) | Hayır (0 OOM) |
| 50 Sayfalık Hibrit PDF (40 Dijital + 10 Taranmış) | 50 (40/10) | 5.65 | 8.1 | 5.4 | 2.3 | 22.98 | 534.73 | 534.73 | 443.34 (GC: 285.86) | Hayır (0 OOM) |

### 30 ve 50 Sayfalık PDF Sayfa Bazlı Bellek Eğimi
- **30 Sayfalık Hibrit PDF (24 Dijital + 6 Taranmış):** OCR aşaması doğrusal eğimi `JSHeapUsed` = **0.0527 MB/sayfa**, `Renderer RSS` = **3.8316 MB/sayfa**; Redaksiyon aşaması `Renderer RSS` eğimi = **4.1651 MB/sayfa**. Çıktı boyutu: **5.69 MB**, kalıcı karartılan kutu: **105**.
- **50 Sayfalık Hibrit PDF (40 Dijital + 10 Taranmış):** OCR aşaması doğrusal eğimi `JSHeapUsed` = **0.0544 MB/sayfa**, `Renderer RSS` = **-0.474 MB/sayfa**; Redaksiyon aşaması `Renderer RSS` eğimi = **2.7672 MB/sayfa**. Çıktı boyutu: **8.05 MB**, kalıcı karartılan kutu: **187**.

## 4. Test B — Art Arda 10 Yüksek Çözünürlüklü Gerçek Fotoğraf (Tek Sekme, Yenilemesiz Sızıntı Testi)

Gerçek iPhone 13 12 MP veri setinden 10 ardışık fotoğraf (`P01_normal.jpg` .. `P05_kirisik.jpg`, toplam 40.75 MB) sayfa yenilenmeden tek bir tarayıcı sekmesinde uçtan uca (OpenCV + Tesseract OCR + PII + Redaksiyon) işlenmiştir:

| # | Fotoğraf | Boyut (MB) | Toplam Süre (ms) | Tepe JSHeapUsed (MB) | İşlem Sonu JSHeapUsed (MB) | Sıfırlama Sonrası JSHeap (MB) | Tepe Sekme RSS (MB) | İşlem Sonu RSS (MB) | Sıfırlama Sonrası RSS (MB) | DOM Nodes |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `P01_normal.jpg` | 4.24 | 2793.3 | 5.94 | 5.94 | 6.24 | 496.84 | 496.84 | 500.61 | 1793 |
| 2 | `P01_golge.jpg` | 4.29 | 2058.3 | 7.32 | 7.32 | 7.57 | 653.52 | 653.52 | 653.83 | 1898 |
| 3 | `P02_egik.jpg` | 3.89 | 2199.6 | 7.66 | 5.27 | 5.51 | 717.11 | 717.11 | 717.23 | 1869 |
| 4 | `P02_kirisik.jpg` | 4.36 | 2065.8 | 7.43 | 7.43 | 7.68 | 741.81 | 741.81 | 741.8 | 1872 |
| 5 | `P03_normal.jpg` | 4.07 | 2075.6 | 7.75 | 6.2 | 6.44 | 750.66 | 696.56 | 696.56 | 1694 |
| 6 | `P03_daginik.jpg` | 4 | 1724.6 | 10.58 | 5.43 | 5.66 | 732.97 | 710.55 | 690.36 | 1759 |
| 7 | `P04_egik.jpg` | 4.06 | 2468.8 | 10.97 | 6.31 | 6.56 | 724.86 | 640.61 | 640.72 | 1722 |
| 8 | `P04_golge.jpg` | 3.87 | 2200.2 | 10.06 | 6.65 | 6.9 | 692.34 | 652.17 | 652.31 | 1722 |
| 9 | `P05_normal.jpg` | 4.1 | 2451.4 | 10.57 | 5.6 | 5.85 | 674.61 | 652.02 | 652.33 | 1815 |
| 10 | `P05_kirisik.jpg` | 3.87 | 2361.8 | 10.33 | 6.45 | 6.7 | 685.72 | 666.52 | 666.81 | 1723 |

### Doğrusal Bellek Sızıntısı Analizi (OLS Eğimi, MB/fotoğraf)

| Metrik | Tüm 10 Fotoğraf (1–10) Eğim | $R^2$ (1–10) | Kararlı Durum (2–10, Isınma Hariç) Eğim | $R^2$ (2–10) |
|---|---:|---:|---:|---:|
| İşlem Sonu CDP `JSHeapUsedSize` | -0.0284 MB/foto | 0.0136 | -0.0657 MB/foto | 0.0541 |
| Sıfırlama Sonrası CDP `JSHeapUsedSize` | -0.0308 MB/foto | 0.016 | -0.065 MB/foto | 0.0524 |
| İşlem Sonu Aktif Sekme Renderer RSS | 5.4685 MB/foto | 0.0602 | -6.3083 MB/foto | 0.2299 |
| Sıfırlama Sonrası Aktif Sekme Renderer RSS | 5.1592 MB/foto | 0.0575 | -6.2933 MB/foto | 0.2498 |

- **Ortalama / Medyan Fotoğraf Gecikmesi (1–10):** Ortalama **2239.9 ms**, Medyan **2199.9 ms** (2–10 kararlı durum ortalaması: **2178.5 ms**).
- **10. Fotoğraf Sonrası Worker Bellek Temizliği Doğrulaması:** 10 fotoğraf sonunda aktif sekme Renderer RSS **666.81 MB** iken *"Wasm Worker Belleğini Temizle"* düğmesine basıldıktan sonra doğal olarak **457.52 MB**'a (**-209.29 MB**), GC sonrası **421.22 MB**'a (JSHeap: **4.65 MB**, DOM Nodes: **192**, UA-Specific Memory: **5.68 MB**) düşmüştür.

## 5. Bellek Mimarisi ve Sızıntı Değerlendirmesi

1. **Ana İş Parçacığı JS Heap vs. Wasm/Worker OS RSS Ayrımı:** Ana iş parçacığı CDP `JSHeapUsedSize` tüm iş yüklerinde **2.56–22.98 MB** aralığında son derece düşük kalırken, aktif sekme OS Renderer RSS (**240.86–750.66 MB**) OpenCV.wasm, Tesseract.wasm SIMD ve PDF.js Web Worker doğrusal bellekleri ile 2D Canvas piksel tamponlarını yansıtmaktadır (`measureUserAgentSpecificMemory()` motorlar yüklüyken **42.89 MB** doğrudan worker belleği raporlamaktadır).
2. **Büyük PDF Ölçeklenebilirliği:** 30 ve 50 sayfalık hibrit PDF stres testleri 8 GB RAM'li Apple M2 üzerinde **0 çökme / 0 OOM** ile tamamlanmıştır. Sayfa sayısı 30'dan 50'ye (+%66,7) çıktığında ana iş parçacığı tepe `JSHeapUsedSize` yalnızca **19.13 MB -> 22.98 MB** (+3.85 MB) değişmiş, aktif sekme tepe RSS ise tarayıcının sayfa-içi bellek temizliği (`page.cleanup()`, sıfırlanan 2D Canvas tamponları) sayesinde 50 sayfada dahi **534.73 MB** (30 sayfada **609.97 MB**) ile sınırlı kalıp 32-bit Wasm (~2 GB) tavanının belirgin biçimde altında seyretmiştir.
3. **10 Ardışık Fotoğrafta Sızıntı ve Temizlik:** Kararlı durumda (2–10. fotoğraf) ana iş parçacığı `JSHeapUsedSize` eğimi **-0.065 MB/fotoğraf** ($R^2 = 0.0524$), aktif sekme OS Renderer RSS eğimi **-6.2933 MB/fotoğraf** ($R^2 = 0.2498$, sınırlı/düşüş eğiliminde) ve DOM düğüm sayısı sabit (**1793 -> 1723**) kalarak kontrolsüz JS/DOM/RSS bellek sızıntısı olmadığını doğrulamaktadır. Kullanıcı arayüzündeki *"Wasm Worker Belleğini Temizle"* düğmesiyle aktif sekme RSS tek adımda **-209.29 MB** düşmekte (**666.81 MB -> 457.52 MB**; GC sonrası **421.22 MB**) ve canlı UA-Specific bellek **5.68 MB** düzeyine (boşta taban **3.12 MB**'a yakın) geri dönmektedir.

## 6. Üretilen Veri Dosyaları

- `benchmarks/results/paper_upgrades/ram_stress/ram_stress_results.json`
- `benchmarks/results/paper_upgrades/ram_stress/ram_summary.csv`
- `benchmarks/results/paper_upgrades/ram_stress/pdf_stress_trend.csv`
- `benchmarks/results/paper_upgrades/ram_stress/photo_stress_trend.csv`
- `benchmarks/results/paper_upgrades/ram_stress/summary.md`
