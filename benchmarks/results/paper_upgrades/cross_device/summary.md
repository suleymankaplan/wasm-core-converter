# WasmDoc v2 — Çoklu Cihaz, İşletim Sistemi ve Tarayıcı Motoru Karşılaştırması

**Kapsam:** 5 gerçek cihaz × 8 tarayıcı ortamı · **4 işletim sistemi** (Windows 11, macOS, iOS, Android) · **2 CPU mimarisi** (x86_64, ARM64) · **3 tarayıcı motoru** (Gecko / SpiderMonkey, Blink / V8, WebKit / JSC).
**Doğrulama:** 8/8 ortamda `crossOriginIsolated = true`, `SharedArrayBuffer = true`, `Wasm SIMD = true` ve 12 MP gerçek iPhone 13 fotoğrafında birebir **9/9 PII** paritesi doğrulanmıştır (N=3 sıcak medyan, ısınma sonrası bellek-içi ölçüm).

| Cihaz | İS / Mimari | Tarayıcı (Motor) | COI / SAB | SIMD / Rel-SIMD | W1: 12 MP Foto (ms) | W1 PII | W2: Dijital PDF (ms) | W3: Hibrit PDF (ms) |
|---|---|---|---|---|---:|---:|---:|---:|
| Windows Desktop (R5 7500F, 16 GB) | Windows 11 (x86_64) | Firefox (Gecko / SpiderMonkey) | Evet / Evet | Evet / Evet | **1381.7** | 9/9 | **135.3** | **3950.7** |
| Windows Desktop (R5 7500F, 16 GB) | Windows 11 (x86_64) | Chrome (Blink / V8) | Evet / Evet | Evet / Evet | **1410.8** | 9/9 | **136.1** | **3346.8** |
| MacBook Air M2 (8 GB) | macOS (ARM64) | Chrome (Blink / V8) | Evet / Evet | Evet / Evet | **1501.9** | 9/9 | **127.1** | **3693.3** |
| MacBook Air M2 (8 GB) | macOS (ARM64) | Safari (WebKit / JSC) | Evet / Evet | Evet / Hayır | **1635.2** | 9/9 | **157.8** | **4171.8** |
| iPhone 13 (Apple A15 Bionic) | iOS (ARM64) | iOS Safari (WebKit / JSC) | Evet / Evet | Evet / Hayır | **1807.7** | 9/9 | **186.3** | **4655.3** |
| Windows Laptop (R9 9955HX3D, 32 GB) | Windows 11 (x86_64) | Chrome (Blink / V8) | Evet / Evet | Evet / Evet | **2446.4** | 9/9 | **218.9** | **6018.6** |
| Windows Laptop (R9 9955HX3D, 32 GB) | Windows 11 (x86_64) | Edge (Blink / V8) | Evet / Evet | Evet / Evet | **2475.7** | 9/9 | **281.4** | **6079.8** |
| POCO F5 Pro (Snapdragon 8+ Gen 1) | Android (ARM64) | Android Chrome (Blink / V8) | Evet / Evet | Evet / Evet | **3587.8** | 9/9 | **354.8** | **8562.1** |

## Temel Çapraz Platform Bulguları
1. **Tarayıcı Motoru Tutarlılığı (Aynı Donanımda):** Windows Desktop (R5 7500F) üzerinde Firefox/Gecko (**1381.7 ms**) ile Chrome/Blink (**1410.8 ms**) neredeyse özdeş (`0.98×`) performans vermiştir. MacBook Air M2 üzerinde WebKit/Safari (**1635.2 ms**), Relaxed-SIMD desteği bulunmamasına karşın Chrome'a (**1501.9 ms**) yalnızca `1.09×` mesafededir.
2. **Mobil Tarayıcı Uygulanabilirliği (iOS + Android):** iPhone 13 (iOS Safari) 12 MP tam boru hattını **1807.7 ms** (`1.2×` M2 Chrome), dijital PDF'i **186.3 ms**, 2 sayfalık hibrit PDF'i **4655.3 ms** sürede tamamlamıştır. POCO F5 Pro (Android Chrome) aynı iş yüklerini sırasıyla **3587.8 ms**, **354.8 ms** ve **8562.1 ms** içinde **9/9 PII** doğrulamasıyla işlemiştir.
3. **Firefox Parmak İzi Koruması (RFP) Bulgusu:** Firefox sıkı `privacy.resistFingerprinting` kalkanı aktifken `canvas.toBlob()`/`getImageData()` çıktısını gizlilik amaçlı boş/gürültülü döndürdüğü için yerel Canvas tabanlı OCR bozulmakta; site bazlı Canvas izni verildiğinde tam **9/9 PII** paritesi ve en hızlı W1 süresi elde edilmektedir.
