# WasmDoc — Çevrimdışı Gizlilik Korumalı Belge İşleme ve Dönüştürme Mimarisi 🛡️

**WasmDoc**, hassas belgelerin ve medya dosyalarının uzak sunuculara yüklenmeden doğrudan kullanıcının tarayıcısında işlenmesini hedefleyen, sıfır veri çıkışlı (zero-upload) ve çevrimdışı (offline-first) WebAssembly mimarisidir.

Bu depo, projenin **doğrulanmış çekirdek temelini** içerir: harici CDN bağımlılığı olmadan çalışan yerel çoklu/tek çekirdekli WebAssembly motorları, otomatik üst veri (Metadata/EXIF/GPS/ID3) temizliği, aynı formatta arındırma, iptal edilebilir hibrit dönüştürme motorları ve tasarım gereği gizlilik (Privacy-by-Design) uyumlu isteğe bağlı `IndexedDB` geçmişi.

## ✨ Mevcut Doğrulanmış Özellikler

* 🔒 **Sıfır Veri Çıkışı ve Sıfır Harici CDN:** Dosyalar hiçbir sunucuya yüklenmez; hem çoklu çekirdek (`public/ffmpeg/`) hem de tek çekirdek yedek (`public/ffmpeg/st/`) FFmpeg.wasm çekirdekleri, `PDF.js` ve `JSZip` tamamen aynı kaynaktan yerel olarak sunulur.
* 🧹 **Otomatik Üst Veri (Metadata / EXIF) Temizliği:** FFmpeg dönüşümlerinde varsayılan olarak `-map_metadata -1` uygulanır; Canvas, HEIC ve PDF.js motorları piksel yeniden çizimiyle EXIF/GPS bilgilerini otomatik arındırır.
* ♻️ **Aynı Formatta Arındırma (Sanitization):** Format değiştirmeden (`JPG → JPG`, `PNG → PNG`, `MP4 → MP4`, `MP3 → MP3`) yalnızca üst verileri temizlenmiş `cleaned_` çıktıları üretilebilir.
* 🗄️ **Privacy-by-Design IndexedDB Geçmişi (Varsayılan Kapalı):** Kimlik, sözleşme ve fatura gibi belgelerin cihazda yerel üst veri izi bırakmaması için işlem geçmişi varsayılan olarak **kapalıdır (opt-in)**. Etkinleştirildiğinde dosya adları otomatik anonimleştirilerek (`Ah***KN.pdf`) yerel `IndexedDB` (`wasm_doc_privacy_db`) alanında saklanır.
* ⚡ **Hibrit İşleme Motorları ve Güvenli RAM Yönetimi:**
  * `FFmpeg.wasm` (COOP/COEP/CORP destekli çoklu çekirdek + yerel tek çekirdek fallback, akışta çift bellek kopyası olmadan yükleme ve derleme sonrası `wasmURL` serbest bırakma)
  * `OffscreenCanvas` / `HTML5 Canvas` (görsel dönüştürme, EXIF temizleme ve `AbortSignal` iptal desteği)
  * `heic2any` (Apple HEIC/HEIF yerel WASM çözümü ve `AbortSignal` desteği)
  * `PDF.js + JSZip` (1x / 1.5x / 2x ölçekte PDF görselleştirme, çok sayfalı ZIP paketleme ve `finally` bloğunda `page.cleanup()` / `pdf.destroy()`)
* 📶 **Hafif Uygulama Kabuğu ve İsteğe Bağlı Çevrimdışı Motor Önbelleği (PWA):** İlk açılışta 31+ MB Wasm dosyası zorunlu olarak ön-önbelleğe alınmaz; `src/sw.js` üzerinden `CacheFirst` (`wasm-engines-v1`) ve `Cross-Origin-Resource-Policy: same-origin` başlıklarıyla talep üzerine veya tek tıkla çevrimdışı kullanım hazırlanır.
* 🌙 **Açık / Koyu Tema & Mobil Uyum:** Responsive arayüz, karanlık mod, Web Share API ve Capacitor (`Filesystem`, `Share`) paylaşım desteği.

## 🗺️ Yol Haritası (Sonraki Fazlar)

Bu modüler çekirdek mimari, bitirme projesi sonraki fazlarında aşağıdaki istemci taraflı belge işleme yetenekleriyle genişletilmek üzere tasarlanmıştır *(henüz bu depoda uygulanmamıştır)*:

* **Akıllı Belge Tarama:** `OpenCV.wasm` ile otomatik kenar tespiti, perspektif düzeltme ve belge tarama iyileştirmesi.
* **İstemci Taraflı Wasm OCR:** Çevrimdışı optik karakter tanıma ile taranmış belge ve PDF sayfalarından metin çıkarımı.
* **Yerel PII Maskeleme:** TCKN, IBAN, telefon ve e-posta gibi kişisel verilerin paylaşım öncesinde cihaz üzerinde tespiti ve karartılması.

## 🛠️ Kullanılan Teknolojiler

* **Arayüz:** React 19, Vite 8, React Router 7, CSS3 (Light/Dark CSS Variables)
* **WebAssembly Motorları:** `@ffmpeg/ffmpeg`, `@ffmpeg/core-mt` (yerel MT), `@ffmpeg/core` (yerel ST fallback), `heic2any`
* **Yerel Tarayıcı / Belge API'leri:** `OffscreenCanvas` / HTML5 Canvas, `PDF.js`, `JSZip`, `IndexedDB`, Capacitor (`Filesystem`, `Share`)
* **PWA & Doğrulama:** `vite-plugin-pwa`, Workbox (`injectManifest`), Vitest, ESLint

## 🚀 Kurulum ve Çalıştırma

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

* Projede `.github/workflows/deploy.yml` ile otomatik lint, test, build ve GitHub Pages dağıtımı tanımlıdır.
* `public/_headers` dosyası Cloudflare Pages ve Netlify üzerinde `COOP`, `COEP` ve `Cross-Origin-Resource-Policy: same-origin` başlıklarını uygular; GitHub Pages üzerinde ise bu başlıklar `src/sw.js` Service Worker katmanı tarafından sağlanır.

## 📄 Lisans

Bu proje [MIT Lisansı](./LICENSE) ile lisanslanmıştır.

## 👨‍💻 Geliştirici

Süleyman Kaplan — Computer Engineering
