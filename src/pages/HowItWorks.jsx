import './Pages.css';

const HowItWorks = () => {
  return (
    <div className="page-container">
      <header className="page-header">
        <h1 className="page-title">WasmDoc Nasıl Çalışır? ⚙️</h1>
        <p className="page-subtitle">
          Çevrimdışı Gizlilik Korumalı Belge İşleme ve Dönüştürme Mimarisi: Bulut bağımlılığından
          yerel WebAssembly uç bilişim temeline.
        </p>
      </header>

      <section className="page-section">
        <h2 className="page-section-title">
          1. Sıfır Veri Çıkışlı WebAssembly (WASM) Mimarisi
        </h2>
        <p>
          Geleneksel çevrimiçi belge ve medya araçları, kimlik fotokopisi, sözleşme veya kişisel
          fotoğraf gibi hassas dosyalarınızı uzak sunuculara yüklemenizi gerektirir.{' '}
          <strong>WasmDoc</strong> ise <strong>WebAssembly (WASM)</strong> ve tarayıcı içi yerel
          API&apos;leri kullanarak tüm dönüştürme ve üst veri temizleme işlemlerini doğrudan kendi
          cihazınızın belleğinde gerçekleştirir.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">
          2. Harici CDN Olmadan Yerel Çoklu Çekirdek (MT) ve Tek Çekirdek (ST) Çalışma
        </h2>
        <p>
          Sistem, <code>Cross-Origin-Opener-Policy</code>, <code>Cross-Origin-Embedder-Policy</code>{' '}
          ve <code>Cross-Origin-Resource-Policy: same-origin</code> güvenlik başlıklarıyla{' '}
          <code>SharedArrayBuffer</code> destekleyen ortamlarda çoklu çekirdekli FFmpeg.wasm
          motorunu çalıştırır. İzolasyonun veya <code>SharedArrayBuffer</code> desteğinin bulunmadığı
          ortamlarda ise harici bir CDN&apos;e bağlanmadan aynı kaynak üzerinden sunulan yerel tek
          çekirdekli (<code>ffmpeg/st/</code>) motora otomatik geçiş yapar.
        </p>
        <p>
          İlk açılışta yalnızca hafif uygulama kabuğu önbelleğe alınır; ağır Wasm motorları talep
          üzerine veya üstteki çevrimdışı durum çubuğundan tek tıkla <code>CacheFirst</code>{' '}
          stratejisiyle yerel önbelleğe kaydedilerek tamamen çevrimdışı (Uçak Modu) çalışır.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">
          3. Tasarım Gereği Gizlilik (Privacy by Design) ve Üst Veri Temizliği
        </h2>
        <ul className="page-list">
          <li>
            <strong>Otomatik Üst Veri (Metadata / EXIF / PDF %%EOF) Temizliği ve Doğrulama:</strong>{' '}
            FFmpeg dönüşümlerinde varsayılan olarak <code>-map_metadata -1</code> uygulanarak GPS
            konumu, cihaz modeli, oluşturma tarihi ve ID3 etiketleri temizlenir. Görsel
            (Canvas/HEIC) çıktıları yeniden piksellenirken, <strong>PDF → PDF Arındırıcı</strong>{' '}
            <code>/Info</code>, <code>XMP</code> ve artımlı güncelleme (<code>%%EOF</code>)
            katmanlarını temizler. İstemci taraflı ikili analizör işlem öncesi ve sonrası risk
            seviyesini (<code>R0–R3</code>) yerel olarak doğrular.
          </li>
          <li>
            <strong>Aynı Formatta Arındırma:</strong> Dosya biçimini değiştirmeden (ör.{' '}
            <code>PDF → PDF</code>, <code>JPG → JPG</code> veya <code>MP4 → MP4</code>) yalnızca
            üst verileri ve artımlı katmanları temizlenmiş kopyalar (<code>cleaned_...</code>)
            üretebilirsiniz.
          </li>
          <li>
            <strong>Varsayılan Kapalı ve Anonim IndexedDB Geçmişi:</strong> Hassas belgelerin yerel
            iz bırakmaması için işlem geçmişi varsayılan olarak kapalıdır. Yalnızca kullanıcı açıkça
            etkinleştirirse maskelenmiş dosya adlarıyla yerel <code>IndexedDB</code> içinde saklanır.
          </li>
          <li>
            <strong>KVKK ve GDPR Veri Minimizasyonu:</strong> Dosya içeriği hiçbir sunucuya
            aktarılmadığı için üçüncü parti sunucu sızıntısı riski ortadan kalkar.
          </li>
        </ul>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">4. Mevcut Doğrulanmış İşleme Motorları</h2>
        <p>
          WasmDoc, dosya türüne göre en hafif ve verimli yerel motoru otomatik olarak seçer; tüm
          motorlar işlem iptali (<code>AbortSignal</code> / <code>terminate</code>) ve bellek
          temizliğini destekler:
        </p>
        <div className="engine-cards">
          <div className="engine-card engine-card-ffmpeg">
            <strong>🎥 Yerel Medya Motoru (FFmpeg.wasm MT/ST):</strong> Video, ses ve GIF
            dosyalarını harici CDN kullanmadan tamamen yerel Wasm çekirdekleriyle dönüştürür ve
            varsayılan olarak üst verileri (<code>-map_metadata -1</code>) arındırır.
          </div>
          <div className="engine-card engine-card-canvas">
            <strong>🖼️ Görsel &amp; PDF Oluşturma Motoru (OffscreenCanvas / HTML5 Canvas):</strong>{' '}
            PNG, JPG, WebP, BMP, AVIF ve GIF görsellerini ek Wasm indirmesi olmadan yerel olarak
            dönüştürür, tek veya birden fazla görseli PDF belgesinde birleştirir ve EXIF üst
            verilerini temizler.
          </div>
          <div className="engine-card engine-card-heic">
            <strong>🍏 Apple HEIC/HEIF Motoru (heic2any):</strong> iOS cihazlardan gelen HEIC/HEIF
            fotoğraflarını yerel WASM çözücü ile JPG, PNG, WebP veya PDF&apos;e çevirir.
          </div>
          <div className="engine-card engine-card-pdf">
            <strong>📄 Belge &amp; PDF Arındırma Motoru (PDF.js + pdf-lib + JSZip):</strong> PDF
            sayfalarını görsellere dönüştürür veya <strong>PDF → PDF</strong> modunda{' '}
            <code>/Info</code>, <code>XMP</code> ve artımlı güncelleme (<code>%%EOF</code>)
            katmanlarını Yapısal Yeniden Yazım ya da Tam Düzleştirme seçenekleriyle temizler; her
            sayfa sonrası bellek kaynaklarını (<code>page.cleanup()</code>,{' '}
            <code>pdf.destroy()</code>) serbest bırakır.
          </div>
          <div className="engine-card engine-card-canvas">
            <strong>📐 Akıllı Belge Tarama Motoru (OpenCV.wasm 4.12 — Web Worker):</strong> Ağır
            derin öğrenme modeli gerektirmeden <code>Canny + Douglas-Peucker</code> ve yedek{' '}
            <code>HSV</code> segmentasyonuyla belge kenarlarını doğrusal zamanda <em>O(N)</em>{' '}
            algılar; <code>DLT Homografi + Lanczos</code> perspektif doğrultma,{' '}
            <code>Safety Shrink</code> ve Retinex benzeri gölge normalizasyonu uygular.
          </div>
        </div>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">
          5. Modüler Boru Hattı ve Yol Haritası (Sonraki Fazlar)
        </h2>
        <p>
          Şu an çalışan bu sıfır veri çıkışlı çevrimdışı WebAssembly çekirdeği ve Akıllı Tarama
          stüdyosu, bitirme çalışması kapsamında aşağıdaki modüllerle genişletilmek üzere modüler
          olarak kurgulanmıştır:
        </p>
        <div className="roadmap-cards">
          <div className="roadmap-card">
            <span className="roadmap-badge">Planlanan Faz</span>
            <strong>🔍 İstemci Taraflı Wasm OCR:</strong> İnternet bağlantısı olmadan taranmış
            belge ve PDF sayfalarından yerel optik karakter tanıma ile metin çıkarımı.
          </div>
          <div className="roadmap-card">
            <span className="roadmap-badge">Planlanan Faz</span>
            <strong>🕶️ Yerel PII Maskeleme:</strong> TCKN, IBAN, telefon ve e-posta gibi kişisel
            verilerin paylaşım öncesinde cihaz üzerinde tespit edilip maskelenmesi.
          </div>
        </div>
      </section>

      <footer className="page-footer-note">
        🌱 <strong>Yeşil ve Güvenli Bilişim:</strong> Uzak sunucu transferini ve bulut taraflı
        yeniden işleme yükünü ortadan kaldırarak hem gizliliği güçlendirir hem de ağ/enerji
        maliyetini azaltır.
      </footer>
    </div>
  );
};

export default HowItWorks;
