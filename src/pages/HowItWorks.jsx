import {
  BarChart3,
  EyeOff,
  FileText,
  Film,
  Image as ImageIcon,
  Leaf,
  Package,
  ScanLine,
  Search,
  Settings,
  Smartphone,
} from 'lucide-react';
import './Pages.css';

const HowItWorks = () => {
  return (
    <div className="page-container">
      <header className="page-header">
        <h1 className="page-title inline-icon-text">
          <Settings size={26} strokeWidth={2} className="ui-icon" aria-hidden="true" />
          <span>WasmDoc Nasıl Çalışır?</span>
        </h1>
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
          İlk açılışta yalnızca hafif uygulama kabuğu önbelleğe alınır; ağır Wasm motorları
          (<strong>PDF ~1,4 MB</strong>, <strong>OpenCV ~10,4 MB</strong>,{' '}
          <strong>Wasm SIMD OCR ~16 MB</strong> ve <strong>FFmpeg ~62 MB</strong>) modüler
          çevrimdışı paket yöneticisinden motor bazlı olarak <code>CacheFirst</code> stratejisiyle
          yerel önbelleğe alınabilir veya silinebilir. <code>StorageManager</code> API ile tarayıcı
          depolama kotası izlenir, <code>navigator.storage.persist()</code> ile kalıcı önbellek
          koruması istenebilir ve cihaz tamamen çevrimdışı (Uçak Modu) çalışır.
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
            <strong>
              <Film size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Yerel Medya
              Motoru (FFmpeg.wasm MT/ST):
            </strong>{' '}
            Video, ses ve GIF dosyalarını harici CDN kullanmadan tamamen yerel Wasm çekirdekleriyle
            dönüştürür ve varsayılan olarak üst verileri (<code>-map_metadata -1</code>) arındırır.
          </div>
          <div className="engine-card engine-card-canvas">
            <strong>
              <ImageIcon size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Görsel
              &amp; PDF Oluşturma Motoru (OffscreenCanvas / HTML5 Canvas):
            </strong>{' '}
            PNG, JPG, WebP, BMP, AVIF ve GIF görsellerini ek Wasm indirmesi olmadan yerel olarak
            dönüştürür, tek veya birden fazla görseli PDF belgesinde birleştirir ve EXIF üst
            verilerini temizler.
          </div>
          <div className="engine-card engine-card-heic">
            <strong>
              <Smartphone size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Apple
              HEIC/HEIF Motoru (heic2any):
            </strong>{' '}
            iOS cihazlardan gelen HEIC/HEIF fotoğraflarını yerel WASM çözücü ile JPG, PNG, WebP veya
            PDF&apos;e çevirir.
          </div>
          <div className="engine-card engine-card-pdf">
            <strong>
              <FileText size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Belge
              &amp; PDF Arındırma Motoru (PDF.js + pdf-lib + JSZip):
            </strong>{' '}
            PDF sayfalarını görsellere dönüştürür veya <strong>PDF → PDF</strong> modunda{' '}
            <code>/Info</code>, <code>XMP</code> ve artımlı güncelleme (<code>%%EOF</code>)
            katmanlarını Yapısal Yeniden Yazım ya da Tam Düzleştirme seçenekleriyle temizler; her
            sayfa sonrası bellek kaynaklarını (<code>page.cleanup()</code>,{' '}
            <code>pdf.destroy()</code>) serbest bırakır.
          </div>
          <div className="engine-card engine-card-canvas">
            <strong>
              <ScanLine size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Akıllı
              Belge Tarama Motoru (OpenCV.wasm 4.12 — Web Worker):
            </strong>{' '}
            Ağır derin öğrenme modeli gerektirmeden <code>Canny + Douglas-Peucker</code> ve yedek{' '}
            <code>HSV</code> segmentasyonuyla belge kenarlarını doğrusal zamanda <em>O(N)</em>{' '}
            algılar; <code>DLT Homografi + Lanczos</code> perspektif doğrultma,{' '}
            <code>Safety Shrink</code> ve CIE Lab parlaklık tabanlı gölge normalizasyonu uygular.
          </div>
          <div className="engine-card engine-card-ffmpeg">
            <strong>
              <Search size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> İstemci
              Taraflı Wasm SIMD OCR (Tesseract.js + Hibrit PDF):
            </strong>{' '}
            Harici CDN veya bulut API kullanmadan yerel <code>tesseract-core-simd-lstm.wasm</code> ve{' '}
            <code>tur/eng</code> dil modelleriyle kelime bazlı metin + koordinat kutusu (
            <code>bbox</code>) çıkarır; dijital PDF sayfalarında <code>PDF.js</code> metin
            katmanından milisaniyelik hibrit çıkarım yapar ve <code>CER/WER</code> ölçümü sunar.
          </div>
          <div className="engine-card engine-card-heic">
            <strong>
              <EyeOff size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Yerel PII
              Tespiti &amp; Kalıcı Redaksiyon:
            </strong>{' '}
            Harici LLM API&apos;si olmadan <strong>TCKN (mod 10/11)</strong>,{' '}
            <strong>IBAN (Mod-97)</strong>, <strong>Kredi Kartı (Luhn)</strong>, telefon, e-posta,
            VKN ve Türkçe bağlamsal kişi adı/adres tespiti yapar. İnsan onaylı arayüz ve manuel kutu
            çizimiyle onaylanan bölgeler piksellere kalıcı işlenir; PDF çıktısında altta
            kopyalanabilir metin ve artımlı <code>%%EOF</code> katmanı bırakılmaz.
          </div>
          <div className="engine-card engine-card-pdf">
            <strong>
              <Package size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Modüler
              Çevrimdışı Paket Yöneticisi &amp; Tek Tıkla Boru Hattı:
            </strong>{' '}
            Üst çubuktaki çevrimdışı rozetinden motor bazlı önbellekleme/silme,{' '}
            <code>StorageManager</code> kota ve kalıcı depolama yönetimi ile tek tıkla aktif Wasm
            worker bellek temizliği yapılabilir. Belge Stüdyosu, sekme geçişlerinde çalışma durumunu
            korur ve tek tıkla <code>Tara → OCR → PII Tespit Et</code> uçtan uca boru hattını tek
            bir telemetri oturumunda ölçer.
          </div>
        </div>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">
          5. Doğrulanmış Nicel Deneysel Değerlendirme (UBMK / ISDFS Kıyaslama Paketi)
        </h2>
        <p>
          WasmDoc mimarisi, <strong>25 sentetik KVKK belgesi</strong> (198 doğruluk etiketli PII
          varlığı + 4 sıfır-PII negatif kontrol + 1 üst verili medya dosyası) üzerinde{' '}
          <code>Playwright + Chrome DevTools Protocol (CDP)</code> ile gerçek{' '}
          <strong>Uçak Modu</strong> (<code>setOffline(true)</code>) altında nicel olarak
          değerlendirilmiştir (<code>npm run bench:all</code>):
        </p>
        <div className="roadmap-cards">
          <div className="roadmap-card">
            <span className="roadmap-badge">Doğrulandı</span>
            <strong>
              <BarChart3 size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Sıfır
              Veri Çıkışı, Doğruluk ve Performans Özeti (Apple M2 · Chrome CDP):
            </strong>{' '}
            <strong>0 harici/CDN isteği</strong> ve <strong>0 bayt dış veri aktarımı</strong> ile
            24/24 belge tam çevrimdışı işlenmiştir. Dijital PDF&apos;lerde{' '}
            <strong>%0,00 CER</strong>, eğik/gölgeli fotoğraflarda <strong>%0,35 ort. CER</strong>,
            taranmış 2 sayfalık PDF&apos;lerde <strong>%0,95 ort. CER</strong>; 9 PII kategorisinde{' '}
            <strong>%100 varlık-düzeyi F1</strong> (<code>%89,9</code> katı metin eşleşmesi,{' '}
            <strong>%0</strong> aşırı redaksiyon) ve riskli belgelerde{' '}
            <strong>%100 EXIF/GPS, /ObjStm ve %%EOF arındırma</strong> (<code>R3 → R0</code>)
            elde edilmiştir. Ayrıntılı Markdown, CSV, JSON ve LaTeX (<code>booktabs</code>)
            tabloları <code>benchmarks/results/</code> klasöründe üretilir.
          </div>
        </div>
      </section>

      <footer className="page-footer-note">
        <Leaf size={16} strokeWidth={2} className="ui-icon" aria-hidden="true" />{' '}
        <strong>Yeşil ve Güvenli Bilişim:</strong> Uzak sunucu transferini ve bulut taraflı
        yeniden işleme yükünü ortadan kaldırarak hem gizliliği güçlendirir hem de ağ/enerji
        maliyetini azaltır.
      </footer>
    </div>
  );
};

export default HowItWorks;
