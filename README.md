# WasmDoc — Çevrimdışı Gizlilik Korumalı Belge İşleme ve Dönüştürme Mimarisi

**WasmDoc**, hassas belgelerin ve medya dosyalarının uzak sunuculara yüklenmeden doğrudan kullanıcının tarayıcısında işlenmesini sağlayan, sıfır veri çıkışlı (zero-upload), harici CDN bağımlılığı olmayan ve çevrimdışı (offline-first) WebAssembly uygulamasıdır.

## 🌐 Canlı Kullanım

Uygulamayı kurulum yapmadan doğrudan tarayıcınızda kullanabilirsiniz:

👉 **[https://suleymankaplan.github.io/wasm-core-converter/](https://suleymankaplan.github.io/wasm-core-converter/)**

> Üst çubuktaki **Çevrimdışı** yöneticisinden ihtiyacınız olan WebAssembly motor paketlerini (Belge/OpenCV/OCR veya Medya/FFmpeg) cihazınıza önbelleğe alarak uygulamayı uçak modunda ve internet bağlantısı olmadan da kullanabilirsiniz.

## ✨ Öne Çıkan Özellikler

* **Sıfır Veri Çıkışı ve Sıfır Harici CDN:** Dosyalar hiçbir sunucuya gönderilmez. Çoklu/tek çekirdekli `FFmpeg.wasm`, `OpenCV 4.12 WASM`, `Tesseract.js` SIMD/LSTM çekirdekleri + Türkçe/İngilizce dil modelleri, `PDF.js`, `JSZip`, `pdf-lib` ve `heic2any` tamamen aynı kaynaktan yerel olarak sunulur.
* **Gizlilik Korumalı Belge İşleme Stüdyosu (`/belge-isleme`):**
  * **Akıllı Belge Tarama (`OpenCV.wasm` Web Worker):** Canny/HSV otomatik köşe tespiti, fotoğraf sınırları dışına taşabilen 4 köşe tutamacı, 3B perspektif en-boy oranı geri kazanımlı DLT homografi, CIE Lab / Retinex gölge giderme ve tarama iyileştirme.
  * **Hibrit Metin Çıkarımı ve Çevrimdışı Wasm SIMD OCR (`Tesseract.js v7`):** Dijital PDF'lerden doğrudan metin katmanı çıkarımı, taranmış görsel/PDF'ler için yerel `tur`, `eng` ve `tur+eng` Wasm OCR desteği ile Web Worker tabanlı donmasız CER/WER kalite ölçümü.
  * **Otomatik PII Tespiti ve Kalıcı Redaksiyon (İnsan Denetimli):** TCKN, IBAN, kredi kartı, telefon, e-posta gibi kişisel verilerin cihaz üzerinde tespiti, etkileşimli çok sayfalı redaksiyon önizlemesi ve metin katmanı izi bırakmayan piksel düzeyinde kalıcı karartma.
* **Çoklu Format Dönüştürücü (`/`):**
  * **Video, Ses ve GIF (`FFmpeg.wasm` MT/ST):** COOP/COEP/CORP destekli çoklu çekirdek ve yerel tek çekirdek yedeği; `MP4 ↔ MKV ↔ MOV` için kayıpsız hızlı kap dönüşümü, kararlı WebM/AVI kodlaması, çok çekirdekli cihazlar için güvenli thread sınırlaması ve otomatik WASM kurtarma.
  * **Görsel ve PDF Motorları:** `OffscreenCanvas` / `HTML5 Canvas`, Apple HEIC/HEIF (`heic2any`), tekli/çoklu görselden yerel PDF oluşturma ve `PDF.js + JSZip` ile 1x / 1.5x / 2x ölçekte PDF görselleştirme.
  * **Sekmeler Arası İşlem Sürekliliği:** Dönüştürme veya Belge Stüdyosu işlemi sürerken diğer sekmelere geçildiğinde işlem kesilmez ve üst durum kartından canlı takip edilir.
* **Üst Veri Denetimi ve Otomatik Arındırma (Sanitization):**
  * EXIF, GPS, XMP, IPTC, ID3, PDF `/Info`, sıkıştırılmış `/ObjStm` ve artımlı `%%EOF` katmanları için ikili dosya düzeyinde denetim.
  * Aynı formatta arındırma (`JPG → JPG`, `PNG → PNG`, `PDF → PDF` yapısal yeniden yazım veya tam düzleştirme, `MP4 → MP4`, `MP3 → MP3`).
* **Modüler Çevrimdışı PWA & Depolama Yönetimi:**
  * Paket bazlı (PDF, OpenCV, OCR, FFmpeg) indirme/silme, gerçek `Cache Storage` boyut ölçümü, `StorageManager` kalıcı depolama isteği, Wasm worker bellek temizliği ve onay pencereli **Tüm Önbelleği Sil** özelliği.
* **Privacy-by-Design `IndexedDB` Geçmişi (Varsayılan Kapalı):** Hassas belgelerin yerel iz bırakmaması için işlem geçmişi varsayılan olarak kapalıdır (opt-in); açıldığında dosya adları maskelenerek (`Ah***KN.pdf`) yerel `IndexedDB` (`wasm_doc_privacy_db`) içinde saklanır.
* **Açık / Koyu Tema & Mobil Uyum:** Responsive arayüz, yerel `lucide-react` ikonları, Web Share API ve Capacitor (`Filesystem`, `Share`) paylaşım desteği.

## 🛠️ Kullanılan Teknolojiler

* **Arayüz:** React 19, Vite 8, React Router 7, `lucide-react`, CSS3 (Light/Dark CSS Variables)
* **WebAssembly Motorları:** `@ffmpeg/ffmpeg`, `@ffmpeg/core-mt` (yerel MT), `@ffmpeg/core` (yerel ST fallback), `OpenCV 4.12 WASM`, `tesseract.js` v7 (yerel SIMD/LSTM + `tur`/`eng`), `heic2any`
* **Belge & Tarayıcı API'leri:** `pdf-lib`, `PDF.js`, `JSZip`, `OffscreenCanvas` / HTML5 Canvas, `IndexedDB`, `Cache Storage`, `StorageManager`, Capacitor (`Filesystem`, `Share`)
* **PWA & Test:** `vite-plugin-pwa`, Workbox (`injectManifest`), Vitest, ESLint

## 🚀 Yerel Kurulum ve Çalıştırma

### 1. Bağımlılıkları Yükleyin

*(Vite 8 ile `vite-plugin-pwa` eş bağımlılık uyarısını aşmak için `--legacy-peer-deps` kullanılır.)*

```bash
npm install --legacy-peer-deps
```

### 2. Geliştirme Sunucusunu Başlatın

```bash
npm run dev
```

### 3. Lint, Test ve Üretim Derlemesi

```bash
npm run lint
npm test
npm run build
npm run preview
```

## 📦 Dağıtım (GitHub Pages / Cloudflare / Netlify)

* Canlı sürüm `.github/workflows/deploy.yml` iş akışıyla otomatik lint, test ve derleme sonrası GitHub Pages üzerinden yayınlanır: [https://suleymankaplan.github.io/wasm-core-converter/](https://suleymankaplan.github.io/wasm-core-converter/)
* `public/_headers` dosyası Cloudflare Pages ve Netlify üzerinde `COOP`, `COEP` ve `Cross-Origin-Resource-Policy: same-origin` başlıklarını uygular; GitHub Pages üzerinde bu başlıklar `src/sw.js` Service Worker katmanı tarafından sağlanır.

## 📄 Lisans

Bu proje [MIT Lisansı](./LICENSE) ile lisanslanmıştır.

## 👨‍💻 Geliştirici

Süleyman Kaplan — Computer Engineering
