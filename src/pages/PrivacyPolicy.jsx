import './Pages.css';

const PrivacyPolicy = () => {
  return (
    <div className="page-container">
      <header className="page-header">
        <h1 className="page-title">Gizlilik ve Veri Güvenliği 🛡️</h1>
        <p className="page-subtitle">Sıfır Veri Transferi, Maksimum Şeffaflık.</p>
      </header>

      <section className="highlight-box">
        <h2>Özet (TL;DR)</h2>
        <p>
          Dosyalarınız <strong>asla</strong> bir sunucuya yüklenmez. Tüm dönüştürme işlemleri cihazınızın
          belleği (RAM) içinde gerçekleşir ve sekme kapatıldığında geçici dosya verileri tamamen temizlenir.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">1. Tasarım Gereği Gizlilik (Privacy by Design)</h2>
        <p>
          Sistemimiz kullanıcı dosyalarını sunucuda şifrelemek yerine <strong>hiç toplamama</strong>
          ilkesini benimser. Cihazınızdan uzak bir sunucuya dosya akışı yapılmaz.
        </p>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">2. Geçici Bellek ve Yerel Geçmiş</h2>
        <ul className="page-list">
          <li>
            <strong>Geçici Bellek Kullanımı:</strong> Seçtiğiniz dosyalar yalnızca dönüşüm süresince
            tarayıcınızın geçici belleğinde işlenir ve işlem bitiminde sanal dosya sisteminden silinir.
          </li>
          <li>
            <strong>Yerel İşlem Geçmişi:</strong> &quot;Geçmiş&quot; sayfasında yalnızca dosya adı,
            format ve boyut gibi özet bilgiler tarayıcınızın <code>localStorage</code> alanında tutulur;
            dosya içeriği kaydedilmez ve geçmişi tek tıkla silebilirsiniz.
          </li>
        </ul>
      </section>

      <section className="page-section">
        <h2 className="page-section-title">3. Çerezler ve Takip</h2>
        <p>
          Uygulama reklam çerezleri, üçüncü parti izleme pikselleri veya davranışsal analitik araçları
          kullanmaz. Tema tercihiniz ve yerel dönüşüm geçmişiniz yalnızca sizin cihazınızda saklanır.
        </p>
      </section>

      <footer className="page-footer-note">
        🔒 Uygulamayı önbelleğe aldıktan sonra internet bağlantınızı keserek (Uçak Modu) tüm dönüşümlerin
        yerel olarak çalıştığını kendiniz doğrulayabilirsiniz.
      </footer>
    </div>
  );
};

export default PrivacyPolicy;
