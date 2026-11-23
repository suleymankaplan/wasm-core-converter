import './Pages.css';

const HowItWorks = () => {
  return (
    <div className="page-container">
      <header className="page-header">
        <h1 className="page-title">Sistem Nasıl Çalışır? ⚙️</h1>
        <p className="page-subtitle">
          Geleneksel Bulut (Cloud) mimarisinden, Modern Uç Bilişim (Edge Computing) mimarisine geçiş.
        </p>
      </header>

      <section className="page-section">
        <h2 className="page-section-title">1. Paradigmada Değişim: WebAssembly (WASM) Nedir?</h2>
        <p>
          Geleneksel çevrimiçi dosya dönüştürücüler, dosyalarınızı uzak bir sunucuya yüklemenizi gerektirir.
          Bu proje ise <strong>WebAssembly (WASM)</strong> teknolojisini kullanarak karmaşık C/C++
          kütüphanelerinin doğrudan tarayıcınızın içinde, neredeyse doğal (native) hızda çalışmasını sağlar.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">2. İstemci Taraflı İşleme ve Çoklu Çekirdek</h2>
        <p>
          Dönüştürmeyi başlattığınızda dosyanız internete gönderilmez; cihazınızın yerel işlemci gücü
          kullanılır. <code>Cross-Origin Isolation</code> ve <code>SharedArrayBuffer</code> destekleyen
          ortamlarda çoklu çekirdek (multi-threading) otomatik olarak devreye girer; desteklemeyen statik
          barındırma ortamlarında ise tek çekirdekli uyumlu moda sorunsuz şekilde geçiş yapılır.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">3. Tasarım Gereği Gizlilik (Privacy by Design)</h2>
        <p>
          Dosyalarınız cihazınızı asla terk etmez. Service Worker önbelleklemesi sayesinde uygulama
          çevrimdışı ortamda da çalışabilir:
        </p>
        <ul className="page-list">
          <li>KVKK ve GDPR ilkeleriyle uyumlu, sıfır sunucu veri transferi mimarisi.</li>
          <li>Yükleme (upload) bekleme süresi olmadan anında dönüşüm.</li>
          <li>Üçüncü parti sunucu veri sızıntısı riski olmadan güvenli işlem.</li>
        </ul>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">4. Hibrit İşleme Motorları</h2>
        <p>
          Uygulama dosya türüne göre en hafif ve verimli motoru otomatik olarak seçer:
        </p>
        <div className="engine-cards">
          <div className="engine-card engine-card-ffmpeg">
            <strong>🎥 Medya Motoru (FFmpeg.wasm):</strong> Video, ses ve GIF dosyalarını WebAssembly
            üzerinden derlenmiş FFmpeg ile dönüştürür.
          </div>
          <div className="engine-card engine-card-canvas">
            <strong>🖼️ Görsel Motoru (HTML5 Canvas):</strong> PNG, JPG, WebP, BMP ve AVIF görsellerini
            ek kütüphane indirmeden tarayıcının donanım hızlandırmalı Canvas API&apos;si ile işler.
          </div>
          <div className="engine-card engine-card-heic">
            <strong>🍏 Apple HEIC/HEIF Motoru (heic2any):</strong> iOS cihazlardan gelen HEIC/HEIF
            fotoğraflarını yerel WASM çözücü ile JPG, PNG veya WebP&apos;ye dönüştürür.
          </div>
          <div className="engine-card engine-card-pdf">
            <strong>📄 Doküman Motoru (PDF.js + JSZip):</strong> PDF sayfalarını seçilen ölçekte
            yüksek çözünürlüklü görsellere çevirir; çok sayfalı belgeleri ZIP olarak paketler.
          </div>
        </div>
      </section>

      <footer className="page-footer-note">
        🌱 <strong>Yeşil Bilişim (Green Computing):</strong> Uzak sunucu transferi ve sunucu taraflı
        dönüşüm yükünü ortadan kaldırarak enerji tüketimini azaltır.
      </footer>
    </div>
  );
};

export default HowItWorks;
