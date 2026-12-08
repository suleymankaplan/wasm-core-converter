import { Lock, ShieldCheck } from 'lucide-react';
import './Pages.css';

const PrivacyPolicy = () => {
  return (
    <div className="page-container">
      <header className="page-header">
        <h1 className="page-title inline-icon-text">
          <ShieldCheck size={26} strokeWidth={2} className="ui-icon" aria-hidden="true" />
          <span>Gizlilik ve Veri Güvenliği</span>
        </h1>
        <p className="page-subtitle">
          WasmDoc — Sıfır Veri Transferi, Sıfır Harici CDN, Maksimum Şeffaflık.
        </p>
      </header>

      <section className="highlight-box">
        <h2>Özet (TL;DR)</h2>
        <p>
          Dosyalarınız <strong>asla</strong> bir sunucuya yüklenmez ve çalışma zamanında hiçbir
          harici CDN&apos;e istek gönderilmez. Tüm belge işleme, üst veri temizleme ve format
          dönüştürme adımları cihazınızın yerel belleğinde (RAM) gerçekleşir; işlem geçmişi
          varsayılan olarak kapalıdır.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">1. Tasarım Gereği Gizlilik (Privacy by Design)</h2>
        <p>
          WasmDoc, hassas belgeleri uzak sunucularda şifreleyerek saklamak yerine{' '}
          <strong>hiç toplamama ve cihaz dışına çıkarmama</strong> ilkesini benimser. KVKK ve GDPR
          veri minimizasyonu hedefleri doğrultusunda cihazınızdan herhangi bir dosya akışı yapılmaz.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">2. Sıfır Harici CDN ve Aynı Kaynak İzolasyonu</h2>
        <p>
          Çoklu çekirdekli FFmpeg.wasm (<code>ffmpeg/</code>), tek çekirdekli yedek FFmpeg.wasm (
          <code>ffmpeg/st/</code>), <code>PDF.js</code> ve <code>JSZip</code> dahil tüm işleme
          motorları uygulamanın kendi kaynağından sunulur. Çalışma zamanında jsDelivr, unpkg veya
          benzeri üçüncü parti CDN adreslerine bağlanılmaz; <code>Cross-Origin-Resource-Policy: same-origin</code>{' '}
          ve <code>COOP/COEP</code> politikalarıyla izole çalışma sağlanır.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">3. Otomatik Üst Veri (Metadata / EXIF) Temizliği</h2>
        <ul className="page-list">
          <li>
            <strong>Görsel ve PDF İşlemleri:</strong> HTML5/OffscreenCanvas, HEIC ve PDF.js
            motorları görüntüyü piksel düzeyinde yeniden oluşturduğu için EXIF, GPS koordinatları ve
            kamera bilgileri otomatik olarak çıktıdan kaldırılır.
          </li>
          <li>
            <strong>Medya İşlemleri (FFmpeg.wasm):</strong> Varsayılan olarak etkin olan üst veri
            temizleme seçeneği (<code>-map_metadata -1</code>) ile video/ses dosyalarındaki konum,
            cihaz, yazar, oluşturma tarihi ve ID3 etiketleri temizlenir. Aynı formatta çıktı seçerek
            (ör. <code>JPG → JPG</code>, <code>MP4 → MP4</code>) yalnızca üst verilerden arındırılmış
            temiz dosya oluşturabilirsiniz.
          </li>
        </ul>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">
          4. Geçici Bellek ve İsteğe Bağlı (Opt-In) IndexedDB Geçmişi
        </h2>
        <ul className="page-list">
          <li>
            <strong>Geçici Bellek (RAM) Temizliği:</strong> Seçilen dosyalar yalnızca işlem
            süresince tarayıcı belleğinde tutulur. İşlem tamamlandığında veya iptal edildiğinde
            FFmpeg sanal dosya sistemi kayıtları, PDF belge kaynakları (<code>page.cleanup()</code>,{' '}
            <code>pdf.destroy()</code>) ve geçici <code>Blob URL</code> nesneleri temizlenir.
          </li>
          <li>
            <strong>Varsayılan Olarak Kapalı IndexedDB Geçmişi:</strong> Kimlik, sözleşme ve fatura
            gibi belgelerin cihazda yerel üst veri izi bırakmaması için işlem geçmişi varsayılan
            olarak <strong>kapalıdır</strong>. Yalnızca &quot;Geçmiş&quot; sayfasından açıkça onay
            verirseniz, dosya adları otomatik olarak maskelenerek (ör. <code>Ah***KN.pdf</code>)
            format ve boyut özetleriyle birlikte tarayıcınızın yerel <code>IndexedDB</code>{' '}
            veritabanında (<code>wasm_doc_privacy_db</code>, en fazla 50 kayıt) saklanır. Dosya
            içeriği hiçbir zaman kaydedilmez ve &quot;Geçmişi Temizle&quot; işlemi mevcut tüm
            kayıtlarla birlikte eski <code>localStorage</code> anahtarını da siler.
          </li>
        </ul>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">5. Çerezler ve Takip</h2>
        <p>
          WasmDoc reklam çerezleri, üçüncü parti izleme pikselleri, telemetri veya davranışsal
          analitik araçları kullanmaz. Yalnızca açık/koyu tema seçiminiz ve isteğe bağlı geçmiş
          tercihiniz cihazınızda yerel olarak tutulur.
        </p>
      </section>

      <footer className="page-footer-note">
        <Lock size={15} strokeWidth={2} className="ui-icon" aria-hidden="true" /> Çevrimdışı
        motorları önbelleğe aldıktan sonra internet bağlantınızı keserek (Uçak Modu) veya tarayıcı
        Geliştirici Araçları &quot;Ağ (Network)&quot; sekmesini izleyerek sıfır veri transferini
        kendiniz doğrulayabilirsiniz.
      </footer>
    </div>
  );
};

export default PrivacyPolicy;
