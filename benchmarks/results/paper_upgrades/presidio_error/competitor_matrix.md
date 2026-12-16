# Rakip Web / PDF / OCR Özellik ve Gizlilik Matrisi

Doğrulama tarihi: 2026-12-16. Tüm rakip yetkinlikleri resmi dokümantasyon, güvenlik/gizlilik sayfaları ve canlı kaynak bağlantıları üzerinden doğrulanmıştır.

## 1. Karşılaştırma Özeti Tablosu

| Araç / Platform | Çalışma Modeli | Sıfır-Yükleme (0-Egress) | Çevrimdışı PWA | Adli Metadata & Yapısal PDF Temizleme | Yerel Tarayıcı OCR (TR) | Türkçe KVKK PII Tespiti & Kalıcı Karartma | Lisans / Fiyatlandırma |
|---|---|---|---|---|---|---|---|
| **WasmDoc (v2 — Bu Çalışma)** | Tarayıcı Wasm/JS | **Evet (0 B)** | **Evet** | **Evet** (Rewrite+Flatten, XMP/%%EOF/ObjStm + EXIF) | **Evet** (Tesseract.wasm TR + OpenCV) | **Evet** (Otomatik KVKK checksum+bağlam + kalıcı raster/piksel) | Ücretsiz / Açık kaynak prototip ($0) |
| **Stirling-PDF** | Öz-barındırılan Sunucu (Docker/Java) | Kısmi (Yerel sunucuya HTTP yükleme) | Hayır (Sunucu/masaüstü kurulum) | Evet (Metadata silme + Sanitize) | Hayır (Sunucu tarafı OCRmyPDF) | Kısmi (Manuel / kullanıcı regex; yerleşik TR KVKK yok) | Open-Core (Çekirdek ücretsiz; kurumsal ücretli) |
| **PDF24 (Web Tools / Creator Desktop)** | Bulut Sunucu (Web) / Windows Masaüstü | Web: Hayır (DE sunucu, 1s silme); Masaüstü: Evet (Win) | Hayır (Yalnızca Win Creator çevrimdışı) | Kısmi (Standart metadata silme) | Hayır (Web: sunucu; Yerel: yalnızca Win) | Kısmi (Manuel raster karartma; otomatik KVKK yok) | Ücretsiz (Reklam destekli, kapalı kaynak) |
| **iLovePDF (Web)** | Bulut Sunucu SaaS (AET) | Hayır (Bulut yükleme; 2s silme) | Hayır | Sınırlı (Adli yapısal temizleme odağı yok) | Hayır (Bulut OCR; Premium) | Kısmi (Bulut karartma; temel kalıp, TR KVKK yok) | Freemium (Premium ~$9/ay veya ~$60/yıl) |
| **Smallpdf (Web)** | Bulut Sunucu SaaS (CH) | Hayır (Bulut yükleme) | Hayır | Hayır / Sınırlı | Hayır (Bulut OCR; Pro) | Kısmi (Bulutta manuel karartma; otomatik PII yok) | Freemium (Pro ~$15/ay; yıllık ~$9-$10/ay) |
| **Adobe Acrobat Web (Online / Pro)** | Bulut Sunucu (Web) + Masaüstü Pro | Web: Hayır (Adobe Cloud); Pro masaüstü yerel | Hayır | Evet (Yalnızca ücretli Pro masaüstü Sanitize) | Hayır (Web: bulut; Yerel: Pro masaüstü) | Kısmi (Pro: kalıcı karartma + genel desen; TR KVKK yok) | Ticari (Acrobat Pro ~$19.99-$22.99/ay) |
| **BentoPDF** | Tarayıcı Wasm (PyMuPDF/GS/Tesseract) | **Evet (0 B)** | **Evet** | Kısmi/Evet (PDF metadata/Sanitize; JPEG/kamera hattı yok) | **Evet** (Tarayıcı Tesseract OCR; kamera kırpma yok) | Hayır (Manuel karartma; otomatik TR KVKK PII yok) | Açık kaynak (AGPL-3.0-only) |
| **SimplePDF** | Tarayıcı JS (Ücretsiz editör) | **Evet** (Ücretsiz editör) | Hayır | Hayır | Hayır | Hayır (Yalnızca form/editör kapatma; otomatik PII yok) | Freemium (Tescilli; bireysel ücretsiz, kurumsal ücretli) |

## 2. Ayrıntılı Mimari ve Gizlilik Değerlendirmesi

### WasmDoc (v2 — Bu Çalışma)
- **Çalışma Modeli:** Tarayıcı İçi WebAssembly + JS (OpenCV.wasm, Tesseract.wasm, PDF.js, pdf-lib)
- **Sıfır-Yükleme (Zero-Egress):** Evet (0 bayt ağ çıkışı; HAR ile doğrulandı)
- **Çevrimdışı PWA:** Evet (Vite PWA + önbellekli Wasm/OCR dil dosyaları)
- **Adli Metadata & Yapısal PDF Temizleme:** Evet — Rewrite + Flatten modları: /Info, XMP, çoklu %%EOF artımlı geçmiş, /ObjStm, /Annots ve JPEG EXIF/GPS/MakerNote kayıpsız temizleme (43/43 gerçek belgede %100 adli geçiş)
- **Yerel Tarayıcı OCR (TR):** Evet — Tarayıcı içi Tesseract.wasm (tur + eng) + v2 gürültü filtresi + OpenCV perspektif düzeltme
- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** Evet — Yerleşik Türkçe KVKK motoru (TCKN mod-10/11, VKN mod-10, TR IBAN Mod-97, Luhn+TROY, OCR-dayanıklı tel/e-posta, Türkçe bağlamsal ad/adres) + alt-kelime piksel/raster kalıcı karartma (F1=%95.73, %0 FP)
- **Lisans / Fiyatlandırma:** Açık kaynak akademik/uygulama prototipi; ücretsiz, aboneliksiz, sunucu maliyeti $0
- **Doğrulanan Kaynaklar:** [WasmDoc Repo & Adli Denetim Doğrulaması (step3_real_v2)](https://github.com/suleymankaplan/wasm-core-converter)

### Stirling-PDF
- **Çalışma Modeli:** Öz-barındırılan Sunucu (Docker / Java Spring Boot + OCRmyPDF/Tesseract arka ucu; masaüstü sarmalayıcı mevcut)
- **Sıfır-Yükleme (Zero-Egress):** Kısmi — Üçüncü taraf buluta yüklemez ancak belgeler yerel/kurumsal sunucuya (HTTP) gönderilir; tarayıcı-içi 0-upload değildir
- **Çevrimdışı PWA:** Hayır (Yerel sunucu/Docker veya masaüstü kurulumu gerekir)
- **Adli Metadata & Yapısal PDF Temizleme:** Evet — Metadata düzenleme/silme ve Sanitize aracı (gömülü link/script/metadata temizliği); JPEG kayıpsız EXIF/MakerNote ve çift-mod PDF %%EOF adli denetim paketi odağında değil
- **Yerel Tarayıcı OCR (TR):** Hayır — OCR sunucu tarafında OCRmyPDF/Tesseract ile çalışır (tarayıcı içi Wasm değil)
- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** Kısmi — Manuel veya kullanıcı tanımlı regex ile otomatik karartma + düzleştirme destekler; yerleşik Türkçe KVKK checksum (TCKN/VKN/TR IBAN) ve OCR-bozulma toleranslı PII motoru yoktur
- **Lisans / Fiyatlandırma:** Open-Core (MIT/Apache tabanlı çekirdek ücretsiz öz-barındırma; kurumsal SSO/kümeleme özellikleri ücretli planlarda)
- **Doğrulanan Kaynaklar:** [Stirling-PDF GitHub Repository](https://github.com/Stirling-Tools/Stirling-PDF) · [Stirling-PDF Documentation](https://docs.stirlingpdf.com/)

### PDF24 (Web Tools / Creator Desktop)
- **Çalışma Modeli:** Web Tools: Bulut Sunucu (Almanya/AB sunucuları); PDF24 Creator: Yalnızca Windows Yerel Masaüstü
- **Sıfır-Yükleme (Zero-Egress):** Web: Hayır (Dosyalar SSL ile Almanya sunucularına yüklenir, ~1 saat içinde silinir); Masaüstü Creator: Evet (yalnızca Windows)
- **Çevrimdışı PWA:** Hayır (Web çevrimiçi gerektirir; çevrimdışı kullanım yalnızca Windows Creator kurulumuyla mümkündür)
- **Adli Metadata & Yapısal PDF Temizleme:** Kısmi — "Remove PDF Metadata" aracı standart metadata alanlarını siler; artımlı %%EOF / ObjStm / JPEG MakerNote bütünleşik adli temizlik doğrulaması sunmaz
- **Yerel Tarayıcı OCR (TR):** Hayır — Web OCR sunucuda çalışır; yerel OCR yalnızca Windows masaüstü kurulumunda mevcuttur
- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** Kısmi — Manuel "Redact PDF" rasterizasyonla kalıcı karartma yapar; otomatik Türkçe KVKK PII tespiti (TCKN/VKN/IBAN/bağlamsal NER) yoktur
- **Lisans / Fiyatlandırma:** Ücretsiz (Reklam destekli web araçları ve ücretsiz Windows Creator; ticari kullanıma açık, kapalı kaynak)
- **Doğrulanan Kaynaklar:** [PDF24 Tools Web](https://tools.pdf24.org/en/) · [PDF24 Creator Desktop](https://www.pdf24.org/en/creator) · [PDF24 Privacy Policy](https://www.pdf24.org/en/privacy) · [PDF24 Redact / OCR / Metadata Tools](https://tools.pdf24.org/en/redact-pdf)

### iLovePDF (Web)
- **Çalışma Modeli:** Bulut Sunucu (AET/Avrupa Ekonomik Alanı sunucuları, HTTPS aktarımı)
- **Sıfır-Yükleme (Zero-Egress):** Hayır — Dosyalar işlenmek üzere bulut sunucularına yüklenir (otomatik silme: 2 saat içinde; ISO 27001/GDPR beyanlı)
- **Çevrimdışı PWA:** Hayır (Web uygulaması çevrimiçi sunucu bağlantısı gerektirir; ayrı masaüstü uygulaması ücretlidir)
- **Adli Metadata & Yapısal PDF Temizleme:** Sınırlı — Genel amaçlı PDF dönüştürme/düzenleme sunar; adli düzeyde yapısal %%EOF/ObjStm/XMP + görsel EXIF/MakerNote temizleme aracı odak dışı
- **Yerel Tarayıcı OCR (TR):** Hayır — OCR bulut sunucularında çalışır ve gelişmiş OCR PDF/Office dönüştürmeleri Premium abonelik gerektirir
- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** Kısmi — Bulut üzerinde manuel karartma ve genel desen (e-posta/telefon/kart) araması sunar; ancak belge sunucuya çıkar ve yerleşik Türkçe KVKK (TCKN/VKN) doğrulaması yoktur
- **Lisans / Fiyatlandırma:** Freemium — Ücretsiz katman sınırlı ve reklamlı; Premium ~$9/ay (yıllık ~$60/yıl ≈ $5/ay); Kurumsal özel fiyat
- **Doğrulanan Kaynaklar:** [iLovePDF Security & Privacy](https://www.ilovepdf.com/help/security) · [iLovePDF Redact PDF](https://www.ilovepdf.com/redact-pdf) · [iLovePDF OCR PDF](https://www.ilovepdf.com/ocr-pdf) · [iLovePDF Pricing](https://www.ilovepdf.com/pricing)

### Smallpdf (Web)
- **Çalışma Modeli:** Bulut Sunucu (İsviçre merkezli SaaS, TLS ile aktarım)
- **Sıfır-Yükleme (Zero-Egress):** Hayır — Dosyalar bulut sunucularına yüklenerek işlenir ve kısa süre sonra silinir (ISO 27001/GDPR/nFADP beyanlı)
- **Çevrimdışı PWA:** Hayır (Web araçları çevrimiçi sunucu gerektirir)
- **Adli Metadata & Yapısal PDF Temizleme:** Hayır / Sınırlı — Adanmış adli yapısal PDF temizleme (XMP/%%EOF/ObjStm) ve kayıpsız JPEG EXIF temizleme paketi sunmaz
- **Yerel Tarayıcı OCR (TR):** Hayır — OCR bulut sunucularında çalışır ve Pro abonelik gerektirir
- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** Kısmi — Kalıcı manuel "Redact PDF" aracı mevcuttur; ancak otomatik PII/KVKK tespiti yoktur ve dosya karartma öncesi bulut sunucuya yüklenir
- **Lisans / Fiyatlandırma:** Freemium — Ücretsiz katman günlük görev sınırlı; Pro ~$15/ay (yıllık ~$9-$10/ay); 7 gün deneme
- **Doğrulanan Kaynaklar:** [Smallpdf Privacy Policy](https://smallpdf.com/privacy) · [Smallpdf Redact PDF](https://smallpdf.com/redact-pdf) · [Smallpdf PDF OCR](https://smallpdf.com/pdf-ocr) · [Smallpdf Pricing](https://smallpdf.com/pricing)

### Adobe Acrobat Web (Online / Pro)
- **Çalışma Modeli:** Acrobat Web: Bulut Sunucu (Adobe Document Cloud); Kalıcı Redaksiyon/Sanitize ağırlıklı olarak Acrobat Pro Masaüstü
- **Sıfır-Yükleme (Zero-Egress):** Web: Hayır (Belgeler Adobe bulut sunucularında işlenir); Yerel işlem için ücretli Acrobat Pro masaüstü gerekir
- **Çevrimdışı PWA:** Hayır (Acrobat Web çevrimiçidir; çevrimdışı işlem masaüstü kurulumu gerektirir)
- **Adli Metadata & Yapısal PDF Temizleme:** Evet (Acrobat Pro) — "Sanitize Document" gizli metadata, katman, ek ve betikleri temizler; ancak Acrobat Pro ücretli masaüstü lisansına bağlıdır
- **Yerel Tarayıcı OCR (TR):** Hayır — Acrobat Online OCR bulutta çalışır; yerel OCR ücretli masaüstü Pro uygulamasındadır
- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** Kısmi (Pro) — Kalıcı redaksiyon ve temel desen (kart/e-posta/ABD SSN) araması sunar; yerleşik Türkçe KVKK TCKN/VKN/TR bağlamsal tespit motoru yoktur ve Web sürümü bulut bağımlıdır
- **Lisans / Fiyatlandırma:** Ticari Abonelik — Temel web araçları kısıtlı ücretsiz; Acrobat Pro ~$19.99-$22.99/ay (yıllık taahhütlü ~$239.88/yıl)
- **Doğrulanan Kaynaklar:** [Adobe Acrobat Online](https://www.adobe.com/acrobat/online.html) · [Adobe Acrobat Online OCR](https://www.adobe.com/acrobat/online/ocr-pdf.html) · [Adobe Removing Sensitive Content & Sanitize Help](https://helpx.adobe.com/acrobat/using/removing-sensitive-content-pdfs.html) · [Adobe Acrobat Pricing](https://www.adobe.com/acrobat/pricing.html)

### BentoPDF
- **Çalışma Modeli:** Tarayıcı İçi WebAssembly (PyMuPDF/Ghostscript/CoherentPDF/Tesseract Wasm modülleri)
- **Sıfır-Yükleme (Zero-Egress):** Evet — İstemci tarafı tarayıcı belleğinde işleme; sunucuya dosya yüklenmez
- **Çevrimdışı PWA:** Evet — PWA desteği ile çevrimdışı tarayıcı kullanımı desteklenir
- **Adli Metadata & Yapısal PDF Temizleme:** Kısmi/Evet — Metadata düzenleme/silme ve PDF Sanitize (metadata/ek/betik temizleme) araçları vardır; kamera belgesi perspektif tarama + kayıpsız JPEG EXIF/MakerNote temizleme hattı bulunmaz
- **Yerel Tarayıcı OCR (TR):** Evet — Tarayıcı içi Tesseract tabanlı OCR PDF (aranabilir PDF üretimi) sunar; ancak mobil fotoğraf kırpma/gölge düzeltme + OCR gürültü filtresi hattı yoktur
- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** Hayır (Otomatik KVKK yok) — Manuel/etkileşimli PDF karartma sunar; yerleşik Türkçe KVKK checksum (TCKN/VKN/TR IBAN) ve OCR-dayanıklı otomatik PII tespiti yoktur
- **Lisans / Fiyatlandırma:** Açık kaynak (AGPL-3.0-only; ağ üzerinden değiştirilmiş hizmet sunumunda kaynak kodu paylaşım zorunluluğu)
- **Doğrulanan Kaynaklar:** [BentoPDF GitHub Repository](https://github.com/alam00000/bentopdf) · [BentoPDF Official Website](https://bentopdf.com/)

### SimplePDF
- **Çalışma Modeli:** Tarayıcı İçi JavaScript (ücretsiz düzenleyici istemci tarafında çalışır; kurumsal entegrasyonda BYOS)
- **Sıfır-Yükleme (Zero-Egress):** Evet (Ücretsiz Web Düzenleyici) — Belgeler sunucuya yüklenmez veya depolanmaz
- **Çevrimdışı PWA:** Kısmi / Hayır — Çevrimdışı PWA + yerel OCR/Wasm belge işleme paketi yerine çevrimiçi yüklenen form/PDF düzenleyici odaklıdır
- **Adli Metadata & Yapısal PDF Temizleme:** Hayır — Form doldurma, imza, birleştirme/bölme odaklıdır; adli PDF metadata/%%EOF/ObjStm veya görsel EXIF temizleme aracı sunmaz
- **Yerel Tarayıcı OCR (TR):** Hayır — Yerleşik yerel tarayıcı OCR motoru bulunmaz
- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** Hayır — Otomatik PII/KVKK tespiti yoktur; görsel beyazlatma/şekil kapatma adli kalıcı piksel/katman redaksiyonu garantisi vermez
- **Lisans / Fiyatlandırma:** Freemium (Tescilli SaaS; bireysel tarayıcı düzenleyici ücretsiz, kurumsal gömme/API ücretli; bazı embed kitleri MIT)
- **Doğrulanan Kaynaklar:** [SimplePDF Website](https://simplepdf.com/) · [SimplePDF Privacy Policy](https://simplepdf.com/privacy-policy)

## 3. Temel Farklılaşma Özeti

Bulut SaaS araçları (iLovePDF, Smallpdf, Adobe Acrobat Web, PDF24 Web) dosya yükleme gerektirdiğinden KVKK açısından sıfır-çıkış garantisi veremez; öz-barındırılan sunucular (Stirling-PDF) kurum içi sunucu kurulumu ve HTTP dosya aktarımı gerektirir. Mevcut tarayıcı-içi Wasm/JS araçları (BentoPDF, SimplePDF) sıfır-yükleme gizliliğini sağlasa da mobil belge perspektif düzeltme + Türkçe OCR gürültü filtresi + yerleşik KVKK checksum/bağlamsal otomatik PII tespiti + geri döndürülemez alt-kelime karartma + ExifTool/qpdf doğrulamalı adli PDF/JPEG temizliğini tek bir çevrimdışı PWA içinde bütünleştiren tek çözüm WasmDoc v2 olmuştur.
