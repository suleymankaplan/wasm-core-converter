# WebAssembly (WASM) Core Converter 🚀

WASM Core Converter, tarayıcı üzerinde çalışan, %100 gizlilik odaklı, sunucusuz ve çevrimdışı (offline-first) evrensel bir dosya dönüştürme aracıdır. Tüm işlemler uzak sunucular yerine doğrudan cihazınızın donanımı kullanılarak istemci tarafında gerçekleştirilir.

## ✨ Öne Çıkan Özellikler

* 🔒 **Tam Gizlilik:** Dosyalarınız hiçbir sunucuya yüklenmez. Tüm veri işleme süreci yerel tarayıcınızda başlar ve biter.
* ⚡ **Hibrit Motor Mimarisi:** Dosya türüne göre en uygun motor otomatik seçilir (`HTML5 Canvas`, `heic2any`, `PDF.js + JSZip`, `FFmpeg.wasm`).
* 🍏 **Apple HEIC/HEIF Desteği:** `heic2any` (WASM) ile iOS fotoğraflarını saniyeler içinde yerel olarak JPG, PNG veya WebP'ye dönüştürür.
* 📄 **Gelişmiş PDF İşleme:** Çok sayfalı PDF'leri seçilebilir ölçekle (1x / 1.5x / 2x) görsellere çevirip tek bir ZIP paketi olarak sunar; tek sayfalı PDF'leri doğrudan görsel olarak indirir.
* 🎛️ **Dönüşüm Ayarları & Önizleme:** Sürükle-bırak yükleme, görsel kalitesi, ses bitrate, GIF FPS/genişlik ayarları, işlem iptali ve indirme öncesi çıktı önizleme.
* 🕒 **Yerel Dönüşüm Geçmişi:** Yalnızca işlem özetlerini (dosya içeriği hariç) tarayıcının `localStorage` alanında saklar.
* 🌙 **Açık / Koyu Tema & Mobil Uyum:** Responsive tasarım, karanlık mod, Web Share API ve Capacitor native paylaşım desteği.
* 📶 **Çevrimdışı Çalışma (PWA):** Workbox + Service Worker önbelleklemesi ve kontrollü güncelleme bildirimi.

## 🛠️ Kullanılan Teknolojiler

* **Frontend:** React 19, Vite 8, React Router 7, CSS3 (Light/Dark CSS Variables)
* **WebAssembly Motorları:** `@ffmpeg/ffmpeg` (çoklu çekirdek + otomatik tek çekirdek fallback), `heic2any`
* **Native / Edge Kütüphaneler:** HTML5 Canvas, `pdf.js`, `jszip`, Capacitor (`Filesystem`, `Share`)
* **PWA & Test:** `vite-plugin-pwa`, Workbox, Vitest, ESLint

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

## 📦 GitHub Pages Dağıtımı

Projede `.github/workflows/deploy.yml` ile otomatik lint, test, build ve GitHub Pages dağıtımı tanımlıdır. GitHub depo ayarlarından **Settings → Pages → Build and deployment → Source** seçeneğini **GitHub Actions** olarak ayarlamanız yeterlidir.

## 📄 Lisans

Bu proje [MIT Lisansı](./LICENSE) ile lisanslanmıştır.

## 👨‍💻 Geliştirici

Süleyman Kaplan — Computer Engineering
