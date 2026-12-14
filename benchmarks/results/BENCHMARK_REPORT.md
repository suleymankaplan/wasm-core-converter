# WasmDoc Nicel Deneysel Değerlendirme ve Kıyaslama Raporu (Faz 6 — UBMK / ISDFS)

**Üretim Tarihi:** 2026-12-14T09:53:21.413Z  
**Test Donanımı:** Apple M2 (arm64, 8 çekirdek, 8 GB RAM, darwin)  
**Tarayıcı & İzolasyon:** Google Chrome (Playwright + CDP) · `crossOriginIsolated=true` · `SharedArrayBuffer=true` · `ServiceWorker=true`

---

## 1. Sıfır Veri Çıkışı ve Çevrimdışı (Uçak Modu) Doğrulaması

| Doğrulama Ölçütü | Ölçülen Değer | Hedef / Durum |
| :--- | :--- | :--- |
| Soğuk Sayfa Yükleme Süresi (Cold Boot) | **577.1 ms** | — |
| Modüler `document_suite` Önbellekleme (~27 MB: PDF + OpenCV + OCR) | **1002.95 ms** | Tek seferlik önbellek |
| Uçak Modu (`setOffline(true)`) Yeniden Yükleme Süresi | **58.62 ms** | ✅ Geçti (100% Çevrimdışı) |
| Toplam Depolama Kullanımı (`StorageManager`) | **34.91 MB** | FFmpeg (~62 MB) hariç |
| Uçak Modunda İşlenen Belge Başarı Oranı | **24 / 24 (%100)** | ✅ Tam çevrimdışı |
| Harici / CDN Ağ İsteği Sayısı | **0** (75 yerel istek) | ✅ Sıfır CDN |
| Harici Sunucuya Aktarılan Ham Dosya Baytı | **0 Bayt** | ✅ Sıfır Veri Çıkışı |
| Konsol / Çalışma Zamanı Hatası | **0** konsol, **0** sayfa | ✅ Sıfır Hata |

---

## 2. Belge Sınıflarına Göre Uçtan Uca Gecikme, JS Heap Bellek ve CPU Kullanımı

*(Tüm 24 belge `context.setOffline(true)` altında baştan sona Belge Stüdyosu'ndan geçirilmiştir.)*

| Belge Sınıfı | Adet | Ortalama Süre (ms) | Medyan / IQR (ms) | Tepe JS Heap (MB) | Ana İş Parçacığı CPU (%) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Sınıf A · Eğik/Gölgeli EXIF+GPS Belge (JPG) | 8 | 2438.91 ± 75.24 | 2414 / 20.31 | 55.7 (maks 69.3) | %7.94 |
| Sınıf B · Yatay Eğik Kimlik Kartı (PNG) | 4 | 1875.14 ± 7.04 | 1872.04 / 4.87 | 38.8 (maks 48.11) | %6.93 |
| Sınıf C · Çok Sayfalı Dijital + Artımlı %%EOF PDF | 4 | 449.53 ± 15.15 | 441.28 / 9.37 | 20.33 (maks 28.75) | %18.75 |
| Sınıf D · Metin Katmansız Taranmış /ObjStm PDF | 4 | 1637.6 ± 9.03 | 1637.86 / 17.02 | 23.19 (maks 24.87) | %8.52 |
| Sınıf E · Sıfır-PII Negatif Kontrol (WebP + PDF) | 4 | 567.68 ± 342.62 | 561.78 / 678.8 | 35.9 (maks 47.48) | %10.93 |
| **Genel Ortalama (24 Belge)** | **24** | **1567.96 ± 816.17** | **1758.28 / 1611.94** | **38.27 (maks 69.3)** | **%10.17** |

---

## 3. Akıllı Tarama (OpenCV.wasm) ve Wasm SIMD OCR / Hibrit PDF Doğruluğu

| Belge Sınıfı | Kenar Tespit Başarısı | Ort. Kenar Süresi (ms) | OCR / Metin Kaynağı | Ort. CER (%) | Ort. WER (%) | Karakter Doğruluğu (%) | Ort. Güven (%) |
| :--- | :---: | :---: | :--- | :---: | :---: | :---: | :---: |
| Sınıf A · Eğik/Gölgeli EXIF+GPS Belge (JPG) | %100 | 42.5 ms | Tesseract.wasm (SIMD OCR) | %0.35 | %2.04 | %99.65 | %93.75 |
| Sınıf B · Yatay Eğik Kimlik Kartı (PNG) | %100 | 24.75 ms | Tesseract.wasm (SIMD OCR) | %6.33 | %14.25 | %93.67 | %91.75 |
| Sınıf C · Çok Sayfalı Dijital + Artımlı %%EOF PDF | N/A (PDF) | — | Dijital PDF Metin Katmanı | %0 | %0 | %100 | %100 |
| Sınıf D · Metin Katmansız Taranmış /ObjStm PDF | N/A (PDF) | — | Tesseract.wasm (SIMD OCR) | %0.95 | %5.49 | %99.05 | %92.75 |
| Sınıf E · Sıfır-PII Negatif Kontrol (WebP + PDF) | %100 | 35.5 ms | Hibrit (Tesseract.wasm (SIMD OCR) + Dijital PDF Metin Katmanı) | %0.08 | %0.56 | %99.92 | %96.5 |

- **Gagan vd. (2026) Kıyaslaması:** 14 görsel belgenin tamamında (**%100**) otomatik 4-köşe tespiti başarıyla sonuçlanmıştır.
- **Chen vd. (2025) Kıyaslaması:** Taranmış/fotoğraflanmış belgelerde (Sınıf A, B, D) Wasm SIMD OCR ortalama **CER %2** (medyan %0.63) ve **WER %5.95**; dijital PDF'lerde (Sınıf C) hibrit `PDF.js` katmanı **CER %0** ile milisaniyeler içinde çıkarım yapmıştır.

---

## 4. Otomatik PII Tespit Başarımı (Precision, Recall, F1, Over-Redaction)

### 4.1 Genel Başarım ve Literatür Kıyaslaması (198 Gerçek PII + 4 Sıfır-PII Kontrol Belgesi)

| Sistem / Değerlendirme Düzeyi | Çalışma Ortamı | Harici LLM API | Precision (%) | Recall (%) | F1-Skoru (%) | Aşırı Redaksiyon (%) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **WasmDoc (Redaksiyon / Varlık Düzeyi — 24 Belge)** | **Tarayıcı Wasm (Çevrimdışı)** | **Yok (0 Bayt)** | **%100** | **%100** | **%100** | **%0** |
| WasmDoc (Katı Birebir Metin Eşleşmesi) | Tarayıcı Wasm (Çevrimdışı) | Yok (0 Bayt) | %89.9 | %89.9 | %89.9 | %1.25 |
| Thetbanthad vd. (2025) *(100 ilaç etiketi)* | RTX 4090 + Bulut LLM API | Var (Qwen/API) | %92,5 | %83,2 | %87,6 | %3,1 |
| Mishra vd. (2025) *(İngilizce dijital metin)* | Masaüstü Python + spaCy | Yok (OCR yok) | %94,7 | %89,4 | %91,1 | — |

- **Negatif Kontrol (Sınıf E — 4 Sıfır-PII Belge):** Toplam **0** yanlış pozitif (False Positive) üretildi.

### 4.2 PII Kategorisine Göre Ayrıntılı Başarım (Redaksiyon / Varlık Düzeyi)

| PII Kategorisi | Doğrulama Katmanı | TP | FP | FN | Precision (%) | Recall (%) | F1 (%) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `ADDRESS` | Katman B (Bağlam NER) | 24 | 0 | 0 | %100 | %100 | %100 |
| `BIRTH_DATE` | Katman B (Bağlam NER) | 12 | 0 | 0 | %100 | %100 | %100 |
| `CREDIT_CARD` | Katman A (Checksum) | 12 | 0 | 0 | %100 | %100 | %100 |
| `EMAIL` | Katman A + B (OCR-Tolerans) | 28 | 0 | 0 | %100 | %100 | %100 |
| `IBAN` | Katman A (Checksum) | 24 | 0 | 0 | %100 | %100 | %100 |
| `PERSON` | Katman B (Bağlam NER) | 28 | 0 | 0 | %100 | %100 | %100 |
| `PHONE` | Katman A + B (OCR-Tolerans) | 28 | 0 | 0 | %100 | %100 | %100 |
| `TCKN` | Katman A (Checksum) | 28 | 0 | 0 | %100 | %100 | %100 |
| `VKN` | Katman A (Checksum) | 14 | 0 | 0 | %100 | %100 | %100 |

---

## 5. Üst Veri (EXIF / GPS / XMP / `/ObjStm`) ve PDF Artımlı Katman (`%%EOF`) Arındırma Doğrulaması

| Gizlilik / Adli Bilişim Denetim Ölçütü | Referans Literatür | WasmDoc Tespit Oranı | WasmDoc Arındırma (`R0`) Oranı |
| :--- | :--- | :---: | :---: |
| EXIF + GPS Konum Sızıntısı (Sınıf A — 8 JPG) | Soni (2025) — Belge modunda %100 korunur | **%100** (8/8) | **%100** |
| PDF Artımlı Güncelleme (`2–3 × %%EOF`, Sınıf C — 4 PDF) | Abo Hasan vd. (2026) — %41,6 artımlı sızıntı | **%100** (4/4) | **%100** (`1 %%EOF`) |
| PDF 1.5+ Sıkıştırılmış `/ObjStm` `/Info` (Sınıf D — 4 PDF) | Abo Hasan vd. (2026) — %48,4 üst veri sızıntısı | **%100** (4/4) | **%100** |
| **Toplam Riskli Belge (`R3 → R0`, 16 Belge)** | NIST SP 800-60 / FIPS 199 | **%100** | **%100** |

---

## 6. WasmDoc (Çevrimdışı Wasm/PWA) vs Yerel (Native) vs Bulut (Cloud) Kıyaslaması

### 6.1 Görev Bazlı Wasm vs Yerel (Native Apple M2) Performans ve Bellek

| Görev / İş Yükü | WasmDoc (Tarayıcı Wasm) | Yerel Native (Apple M2) | Gecikme Oranı (Wasm / Native) | Wasm Tepe JS Heap | Native Maks. RSS |
| :--- | :---: | :---: | :---: | :---: | :---: |
| PDF Üst Veri & `%%EOF` Arındırma (`rewrite`, C01) | **38.64 ms** (2557 B) | **1.73 ms** (Node `pdf-lib`) | 22.34× | 16.25 MB | 72.67 MB |
| PDF Tam Düzleştirme (`flatten`, C01) | **155.35 ms** (146370 B) | — (Rasterize güvenlik modu) | — | 17.45 MB | — |
| Görsel EXIF + GPS Temizleme (`JPG → JPG`, A01) | **62.51 ms** | **81.51 ms** (Python Pillow) | 0.77× | 18.01 MB | 311.67 MB |
| Medya Üst Veri Temizleme (`MP4 → MP4`, F01) | **50.53 ms** sıcak (soğuk motor: 278.57 ms) | **69.15 ms** (Copy) / **59 ms** (x264) | 0.73× (sıcak copy) | 49.68 MB | 17.44 / 53.09 MB |

### 6.2 WasmDoc (Çevrimdışı) vs Bulut Tabanlı Yaklaşım (Ağ Profilleri ve Gizlilik Maliyeti)

*(Bulut ağ çerçeveleme maliyeti yerel HTTP multipart sunucu üzerinden ölçülmüş, WAN aktarım ve sunucu OCR/LLM işleme gecikmesi standart bant genişliği profilleriyle modellenmiştir.)*

| Mimari / Ağ Profili | Ort. Ağ Aktarım Süresi | Ort. Uçtan Uca Süre | Belge Başı Dışa Çıkan Veri | 24 Belge Toplam Veri Sızıntı Yüzeyi | Çevrimdışı Erişilebilirlik |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **WasmDoc (Önerilen — Çevrimdışı Wasm/PWA)** | **0 ms** | **1567.96 ms** (medyan 1758.28 ms) | **0 Bayt** | **0 Bayt** | **%100 (Uçak Modu)** |
| Bulut API — Fiber (100/100 Mbps, 15 ms RTT) | 59.4 ms | ~1159.4 ms | 189.1 KB | 4.43 MB | %0 |
| Bulut API — Wi-Fi (20 Up / 50 Down Mbps, 35 ms RTT) | 173.77 ms | ~1423.77 ms | 189.1 KB | 4.43 MB | %0 |
| Bulut API — Mobil 4G/LTE (10 Up / 25 Down Mbps, 65 ms RTT) | 336.02 ms | ~1736.02 ms | 189.1 KB | 4.43 MB | %0 |
| Bulut API — Çevrimdışı / Uçak Modu (0 Mbps) | ∞ (Ağ Yok) | ∞ (Çalışmaz) | 189.1 KB | 4.43 MB | %0 (Başarısız) |
