import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, ensureDir } from '../../step1/common.mjs';

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/presidio_error');
ensureDir(OUT_DIR);

const tools = [
  {
    id: 'wasmdoc_v2',
    name: 'WasmDoc (v2 — Bu Çalışma)',
    category: 'Client-Side Browser Wasm',
    executionModel: 'Tarayıcı İçi WebAssembly + JS (OpenCV.wasm, Tesseract.wasm, PDF.js, pdf-lib)',
    zeroUploadZeroEgress: 'Evet (0 bayt ağ çıkışı; HAR ile doğrulandı)',
    offlinePwa: 'Evet (Vite PWA + önbellekli Wasm/OCR dil dosyaları)',
    forensicMetadataStructuralPdfCleaning:
      'Evet — Rewrite + Flatten modları: /Info, XMP, çoklu %%EOF artımlı geçmiş, /ObjStm, /Annots ve JPEG EXIF/GPS/MakerNote kayıpsız temizleme (43/43 gerçek belgede %100 adli geçiş)',
    localBrowserOcrTr: 'Evet — Tarayıcı içi Tesseract.wasm (tur + eng) + v2 gürültü filtresi + OpenCV perspektif düzeltme',
    turkishKvkkPiiAndIrreversibleRedaction:
      'Evet — Yerleşik Türkçe KVKK motoru (TCKN mod-10/11, VKN mod-10, TR IBAN Mod-97, Luhn+TROY, OCR-dayanıklı tel/e-posta, Türkçe bağlamsal ad/adres) + alt-kelime piksel/raster kalıcı karartma (F1=%95.73, %0 FP)',
    licensePricing: 'Açık kaynak akademik/uygulama prototipi; ücretsiz, aboneliksiz, sunucu maliyeti $0',
    sources: [
      { label: 'WasmDoc Repo & Adli Denetim Doğrulaması (step3_real_v2)', url: 'https://github.com/suleymankaplan/wasm-core-converter' },
    ],
  },
  {
    id: 'stirling_pdf',
    name: 'Stirling-PDF',
    category: 'Self-Hosted Server',
    executionModel: 'Öz-barındırılan Sunucu (Docker / Java Spring Boot + OCRmyPDF/Tesseract arka ucu; masaüstü sarmalayıcı mevcut)',
    zeroUploadZeroEgress: 'Kısmi — Üçüncü taraf buluta yüklemez ancak belgeler yerel/kurumsal sunucuya (HTTP) gönderilir; tarayıcı-içi 0-upload değildir',
    offlinePwa: 'Hayır (Yerel sunucu/Docker veya masaüstü kurulumu gerekir)',
    forensicMetadataStructuralPdfCleaning:
      'Evet — Metadata düzenleme/silme ve Sanitize aracı (gömülü link/script/metadata temizliği); JPEG kayıpsız EXIF/MakerNote ve çift-mod PDF %%EOF adli denetim paketi odağında değil',
    localBrowserOcrTr: 'Hayır — OCR sunucu tarafında OCRmyPDF/Tesseract ile çalışır (tarayıcı içi Wasm değil)',
    turkishKvkkPiiAndIrreversibleRedaction:
      'Kısmi — Manuel veya kullanıcı tanımlı regex ile otomatik karartma + düzleştirme destekler; yerleşik Türkçe KVKK checksum (TCKN/VKN/TR IBAN) ve OCR-bozulma toleranslı PII motoru yoktur',
    licensePricing: 'Open-Core (MIT/Apache tabanlı çekirdek ücretsiz öz-barındırma; kurumsal SSO/kümeleme özellikleri ücretli planlarda)',
    sources: [
      { label: 'Stirling-PDF GitHub Repository', url: 'https://github.com/Stirling-Tools/Stirling-PDF' },
      { label: 'Stirling-PDF Documentation', url: 'https://docs.stirlingpdf.com/' },
    ],
  },
  {
    id: 'pdf24',
    name: 'PDF24 (Web Tools / Creator Desktop)',
    category: 'Cloud Server (Web) / Windows Desktop',
    executionModel: 'Web Tools: Bulut Sunucu (Almanya/AB sunucuları); PDF24 Creator: Yalnızca Windows Yerel Masaüstü',
    zeroUploadZeroEgress: 'Web: Hayır (Dosyalar SSL ile Almanya sunucularına yüklenir, ~1 saat içinde silinir); Masaüstü Creator: Evet (yalnızca Windows)',
    offlinePwa: 'Hayır (Web çevrimiçi gerektirir; çevrimdışı kullanım yalnızca Windows Creator kurulumuyla mümkündür)',
    forensicMetadataStructuralPdfCleaning:
      'Kısmi — "Remove PDF Metadata" aracı standart metadata alanlarını siler; artımlı %%EOF / ObjStm / JPEG MakerNote bütünleşik adli temizlik doğrulaması sunmaz',
    localBrowserOcrTr: 'Hayır — Web OCR sunucuda çalışır; yerel OCR yalnızca Windows masaüstü kurulumunda mevcuttur',
    turkishKvkkPiiAndIrreversibleRedaction:
      'Kısmi — Manuel "Redact PDF" rasterizasyonla kalıcı karartma yapar; otomatik Türkçe KVKK PII tespiti (TCKN/VKN/IBAN/bağlamsal NER) yoktur',
    licensePricing: 'Ücretsiz (Reklam destekli web araçları ve ücretsiz Windows Creator; ticari kullanıma açık, kapalı kaynak)',
    sources: [
      { label: 'PDF24 Tools Web', url: 'https://tools.pdf24.org/en/' },
      { label: 'PDF24 Creator Desktop', url: 'https://www.pdf24.org/en/creator' },
      { label: 'PDF24 Privacy Policy', url: 'https://www.pdf24.org/en/privacy' },
      { label: 'PDF24 Redact / OCR / Metadata Tools', url: 'https://tools.pdf24.org/en/redact-pdf' },
    ],
  },
  {
    id: 'ilovepdf',
    name: 'iLovePDF (Web)',
    category: 'Cloud Server SaaS',
    executionModel: 'Bulut Sunucu (AET/Avrupa Ekonomik Alanı sunucuları, HTTPS aktarımı)',
    zeroUploadZeroEgress: 'Hayır — Dosyalar işlenmek üzere bulut sunucularına yüklenir (otomatik silme: 2 saat içinde; ISO 27001/GDPR beyanlı)',
    offlinePwa: 'Hayır (Web uygulaması çevrimiçi sunucu bağlantısı gerektirir; ayrı masaüstü uygulaması ücretlidir)',
    forensicMetadataStructuralPdfCleaning:
      'Sınırlı — Genel amaçlı PDF dönüştürme/düzenleme sunar; adli düzeyde yapısal %%EOF/ObjStm/XMP + görsel EXIF/MakerNote temizleme aracı odak dışı',
    localBrowserOcrTr: 'Hayır — OCR bulut sunucularında çalışır ve gelişmiş OCR PDF/Office dönüştürmeleri Premium abonelik gerektirir',
    turkishKvkkPiiAndIrreversibleRedaction:
      'Kısmi — Bulut üzerinde manuel karartma ve genel desen (e-posta/telefon/kart) araması sunar; ancak belge sunucuya çıkar ve yerleşik Türkçe KVKK (TCKN/VKN) doğrulaması yoktur',
    licensePricing: 'Freemium — Ücretsiz katman sınırlı ve reklamlı; Premium ~$9/ay (yıllık ~$60/yıl ≈ $5/ay); Kurumsal özel fiyat',
    sources: [
      { label: 'iLovePDF Security & Privacy', url: 'https://www.ilovepdf.com/help/security' },
      { label: 'iLovePDF Redact PDF', url: 'https://www.ilovepdf.com/redact-pdf' },
      { label: 'iLovePDF OCR PDF', url: 'https://www.ilovepdf.com/ocr-pdf' },
      { label: 'iLovePDF Pricing', url: 'https://www.ilovepdf.com/pricing' },
    ],
  },
  {
    id: 'smallpdf',
    name: 'Smallpdf (Web)',
    category: 'Cloud Server SaaS',
    executionModel: 'Bulut Sunucu (İsviçre merkezli SaaS, TLS ile aktarım)',
    zeroUploadZeroEgress: 'Hayır — Dosyalar bulut sunucularına yüklenerek işlenir ve kısa süre sonra silinir (ISO 27001/GDPR/nFADP beyanlı)',
    offlinePwa: 'Hayır (Web araçları çevrimiçi sunucu gerektirir)',
    forensicMetadataStructuralPdfCleaning:
      'Hayır / Sınırlı — Adanmış adli yapısal PDF temizleme (XMP/%%EOF/ObjStm) ve kayıpsız JPEG EXIF temizleme paketi sunmaz',
    localBrowserOcrTr: 'Hayır — OCR bulut sunucularında çalışır ve Pro abonelik gerektirir',
    turkishKvkkPiiAndIrreversibleRedaction:
      'Kısmi — Kalıcı manuel "Redact PDF" aracı mevcuttur; ancak otomatik PII/KVKK tespiti yoktur ve dosya karartma öncesi bulut sunucuya yüklenir',
    licensePricing: 'Freemium — Ücretsiz katman günlük görev sınırlı; Pro ~$15/ay (yıllık ~$9-$10/ay); 7 gün deneme',
    sources: [
      { label: 'Smallpdf Privacy Policy', url: 'https://smallpdf.com/privacy' },
      { label: 'Smallpdf Redact PDF', url: 'https://smallpdf.com/redact-pdf' },
      { label: 'Smallpdf PDF OCR', url: 'https://smallpdf.com/pdf-ocr' },
      { label: 'Smallpdf Pricing', url: 'https://smallpdf.com/pricing' },
    ],
  },
  {
    id: 'adobe_acrobat_web',
    name: 'Adobe Acrobat Web (Online / Pro)',
    category: 'Cloud Server SaaS (+ Commercial Desktop)',
    executionModel: 'Acrobat Web: Bulut Sunucu (Adobe Document Cloud); Kalıcı Redaksiyon/Sanitize ağırlıklı olarak Acrobat Pro Masaüstü',
    zeroUploadZeroEgress: 'Web: Hayır (Belgeler Adobe bulut sunucularında işlenir); Yerel işlem için ücretli Acrobat Pro masaüstü gerekir',
    offlinePwa: 'Hayır (Acrobat Web çevrimiçidir; çevrimdışı işlem masaüstü kurulumu gerektirir)',
    forensicMetadataStructuralPdfCleaning:
      'Evet (Acrobat Pro) — "Sanitize Document" gizli metadata, katman, ek ve betikleri temizler; ancak Acrobat Pro ücretli masaüstü lisansına bağlıdır',
    localBrowserOcrTr: 'Hayır — Acrobat Online OCR bulutta çalışır; yerel OCR ücretli masaüstü Pro uygulamasındadır',
    turkishKvkkPiiAndIrreversibleRedaction:
      'Kısmi (Pro) — Kalıcı redaksiyon ve temel desen (kart/e-posta/ABD SSN) araması sunar; yerleşik Türkçe KVKK TCKN/VKN/TR bağlamsal tespit motoru yoktur ve Web sürümü bulut bağımlıdır',
    licensePricing: 'Ticari Abonelik — Temel web araçları kısıtlı ücretsiz; Acrobat Pro ~$19.99-$22.99/ay (yıllık taahhütlü ~$239.88/yıl)',
    sources: [
      { label: 'Adobe Acrobat Online', url: 'https://www.adobe.com/acrobat/online.html' },
      { label: 'Adobe Acrobat Online OCR', url: 'https://www.adobe.com/acrobat/online/ocr-pdf.html' },
      { label: 'Adobe Removing Sensitive Content & Sanitize Help', url: 'https://helpx.adobe.com/acrobat/using/removing-sensitive-content-pdfs.html' },
      { label: 'Adobe Acrobat Pricing', url: 'https://www.adobe.com/acrobat/pricing.html' },
    ],
  },
  {
    id: 'bentopdf',
    name: 'BentoPDF',
    category: 'Client-Side Browser Wasm',
    executionModel: 'Tarayıcı İçi WebAssembly (PyMuPDF/Ghostscript/CoherentPDF/Tesseract Wasm modülleri)',
    zeroUploadZeroEgress: 'Evet — İstemci tarafı tarayıcı belleğinde işleme; sunucuya dosya yüklenmez',
    offlinePwa: 'Evet — PWA desteği ile çevrimdışı tarayıcı kullanımı desteklenir',
    forensicMetadataStructuralPdfCleaning:
      'Kısmi/Evet — Metadata düzenleme/silme ve PDF Sanitize (metadata/ek/betik temizleme) araçları vardır; kamera belgesi perspektif tarama + kayıpsız JPEG EXIF/MakerNote temizleme hattı bulunmaz',
    localBrowserOcrTr: 'Evet — Tarayıcı içi Tesseract tabanlı OCR PDF (aranabilir PDF üretimi) sunar; ancak mobil fotoğraf kırpma/gölge düzeltme + OCR gürültü filtresi hattı yoktur',
    turkishKvkkPiiAndIrreversibleRedaction:
      'Hayır (Otomatik KVKK yok) — Manuel/etkileşimli PDF karartma sunar; yerleşik Türkçe KVKK checksum (TCKN/VKN/TR IBAN) ve OCR-dayanıklı otomatik PII tespiti yoktur',
    licensePricing: 'Açık kaynak (AGPL-3.0-only; ağ üzerinden değiştirilmiş hizmet sunumunda kaynak kodu paylaşım zorunluluğu)',
    sources: [
      { label: 'BentoPDF GitHub Repository', url: 'https://github.com/alam00000/bentopdf' },
      { label: 'BentoPDF Official Website', url: 'https://bentopdf.com/' },
    ],
  },
  {
    id: 'simplepdf',
    name: 'SimplePDF',
    category: 'Client-Side Browser JS',
    executionModel: 'Tarayıcı İçi JavaScript (ücretsiz düzenleyici istemci tarafında çalışır; kurumsal entegrasyonda BYOS)',
    zeroUploadZeroEgress: 'Evet (Ücretsiz Web Düzenleyici) — Belgeler sunucuya yüklenmez veya depolanmaz',
    offlinePwa: 'Kısmi / Hayır — Çevrimdışı PWA + yerel OCR/Wasm belge işleme paketi yerine çevrimiçi yüklenen form/PDF düzenleyici odaklıdır',
    forensicMetadataStructuralPdfCleaning:
      'Hayır — Form doldurma, imza, birleştirme/bölme odaklıdır; adli PDF metadata/%%EOF/ObjStm veya görsel EXIF temizleme aracı sunmaz',
    localBrowserOcrTr: 'Hayır — Yerleşik yerel tarayıcı OCR motoru bulunmaz',
    turkishKvkkPiiAndIrreversibleRedaction:
      'Hayır — Otomatik PII/KVKK tespiti yoktur; görsel beyazlatma/şekil kapatma adli kalıcı piksel/katman redaksiyonu garantisi vermez',
    licensePricing: 'Freemium (Tescilli SaaS; bireysel tarayıcı düzenleyici ücretsiz, kurumsal gömme/API ücretli; bazı embed kitleri MIT)',
    sources: [
      { label: 'SimplePDF Website', url: 'https://simplepdf.com/' },
      { label: 'SimplePDF Privacy Policy', url: 'https://simplepdf.com/privacy-policy' },
    ],
  },
];

const payload = {
  generatedAt: new Date().toISOString(),
  verifiedDate: '2026-12-16',
  dimensions: [
    'executionModel',
    'zeroUploadZeroEgress',
    'offlinePwa',
    'forensicMetadataStructuralPdfCleaning',
    'localBrowserOcrTr',
    'turkishKvkkPiiAndIrreversibleRedaction',
    'licensePricing',
  ],
  keyDifferentiationSummary:
    'Bulut SaaS araçları (iLovePDF, Smallpdf, Adobe Acrobat Web, PDF24 Web) dosya yükleme gerektirdiğinden KVKK açısından sıfır-çıkış garantisi veremez; öz-barındırılan sunucular (Stirling-PDF) kurum içi sunucu kurulumu ve HTTP dosya aktarımı gerektirir. Mevcut tarayıcı-içi Wasm/JS araçları (BentoPDF, SimplePDF) sıfır-yükleme gizliliğini sağlasa da mobil belge perspektif düzeltme + Türkçe OCR gürültü filtresi + yerleşik KVKK checksum/bağlamsal otomatik PII tespiti + geri döndürülemez alt-kelime karartma + ExifTool/qpdf doğrulamalı adli PDF/JPEG temizliğini tek bir çevrimdışı PWA içinde bütünleştiren tek çözüm WasmDoc v2 olmuştur.',
  competitors: tools,
};

const jsonPath = path.join(OUT_DIR, 'competitor_matrix.json');
fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf8');

const mdLines = [
  '# Rakip Web / PDF / OCR Özellik ve Gizlilik Matrisi',
  '',
  'Doğrulama tarihi: 2026-12-16. Tüm rakip yetkinlikleri resmi dokümantasyon, güvenlik/gizlilik sayfaları ve canlı kaynak bağlantıları üzerinden doğrulanmıştır.',
  '',
  '## 1. Karşılaştırma Özeti Tablosu',
  '',
  '| Araç / Platform | Çalışma Modeli | Sıfır-Yükleme (0-Egress) | Çevrimdışı PWA | Adli Metadata & Yapısal PDF Temizleme | Yerel Tarayıcı OCR (TR) | Türkçe KVKK PII Tespiti & Kalıcı Karartma | Lisans / Fiyatlandırma |',
  '|---|---|---|---|---|---|---|---|',
];

const shortCell = {
  wasmdoc_v2: [
    'Tarayıcı Wasm/JS',
    '**Evet (0 B)**',
    '**Evet**',
    '**Evet** (Rewrite+Flatten, XMP/%%EOF/ObjStm + EXIF)',
    '**Evet** (Tesseract.wasm TR + OpenCV)',
    '**Evet** (Otomatik KVKK checksum+bağlam + kalıcı raster/piksel)',
    'Ücretsiz / Açık kaynak prototip ($0)',
  ],
  stirling_pdf: [
    'Öz-barındırılan Sunucu (Docker/Java)',
    'Kısmi (Yerel sunucuya HTTP yükleme)',
    'Hayır (Sunucu/masaüstü kurulum)',
    'Evet (Metadata silme + Sanitize)',
    'Hayır (Sunucu tarafı OCRmyPDF)',
    'Kısmi (Manuel / kullanıcı regex; yerleşik TR KVKK yok)',
    'Open-Core (Çekirdek ücretsiz; kurumsal ücretli)',
  ],
  pdf24: [
    'Bulut Sunucu (Web) / Windows Masaüstü',
    'Web: Hayır (DE sunucu, 1s silme); Masaüstü: Evet (Win)',
    'Hayır (Yalnızca Win Creator çevrimdışı)',
    'Kısmi (Standart metadata silme)',
    'Hayır (Web: sunucu; Yerel: yalnızca Win)',
    'Kısmi (Manuel raster karartma; otomatik KVKK yok)',
    'Ücretsiz (Reklam destekli, kapalı kaynak)',
  ],
  ilovepdf: [
    'Bulut Sunucu SaaS (AET)',
    'Hayır (Bulut yükleme; 2s silme)',
    'Hayır',
    'Sınırlı (Adli yapısal temizleme odağı yok)',
    'Hayır (Bulut OCR; Premium)',
    'Kısmi (Bulut karartma; temel kalıp, TR KVKK yok)',
    'Freemium (Premium ~$9/ay veya ~$60/yıl)',
  ],
  smallpdf: [
    'Bulut Sunucu SaaS (CH)',
    'Hayır (Bulut yükleme)',
    'Hayır',
    'Hayır / Sınırlı',
    'Hayır (Bulut OCR; Pro)',
    'Kısmi (Bulutta manuel karartma; otomatik PII yok)',
    'Freemium (Pro ~$15/ay; yıllık ~$9-$10/ay)',
  ],
  adobe_acrobat_web: [
    'Bulut Sunucu (Web) + Masaüstü Pro',
    'Web: Hayır (Adobe Cloud); Pro masaüstü yerel',
    'Hayır',
    'Evet (Yalnızca ücretli Pro masaüstü Sanitize)',
    'Hayır (Web: bulut; Yerel: Pro masaüstü)',
    'Kısmi (Pro: kalıcı karartma + genel desen; TR KVKK yok)',
    'Ticari (Acrobat Pro ~$19.99-$22.99/ay)',
  ],
  bentopdf: [
    'Tarayıcı Wasm (PyMuPDF/GS/Tesseract)',
    '**Evet (0 B)**',
    '**Evet**',
    'Kısmi/Evet (PDF metadata/Sanitize; JPEG/kamera hattı yok)',
    '**Evet** (Tarayıcı Tesseract OCR; kamera kırpma yok)',
    'Hayır (Manuel karartma; otomatik TR KVKK PII yok)',
    'Açık kaynak (AGPL-3.0-only)',
  ],
  simplepdf: [
    'Tarayıcı JS (Ücretsiz editör)',
    '**Evet** (Ücretsiz editör)',
    'Hayır',
    'Hayır',
    'Hayır',
    'Hayır (Yalnızca form/editör kapatma; otomatik PII yok)',
    'Freemium (Tescilli; bireysel ücretsiz, kurumsal ücretli)',
  ],
};

for (const t of tools) {
  const c = shortCell[t.id];
  mdLines.push(`| **${t.name}** | ${c.join(' | ')} |`);
}

mdLines.push('', '## 2. Ayrıntılı Mimari ve Gizlilik Değerlendirmesi', '');
for (const t of tools) {
  mdLines.push(`### ${t.name}`);
  mdLines.push(`- **Çalışma Modeli:** ${t.executionModel}`);
  mdLines.push(`- **Sıfır-Yükleme (Zero-Egress):** ${t.zeroUploadZeroEgress}`);
  mdLines.push(`- **Çevrimdışı PWA:** ${t.offlinePwa}`);
  mdLines.push(`- **Adli Metadata & Yapısal PDF Temizleme:** ${t.forensicMetadataStructuralPdfCleaning}`);
  mdLines.push(`- **Yerel Tarayıcı OCR (TR):** ${t.localBrowserOcrTr}`);
  mdLines.push(`- **Türkçe KVKK PII Tespiti & Kalıcı Karartma:** ${t.turkishKvkkPiiAndIrreversibleRedaction}`);
  mdLines.push(`- **Lisans / Fiyatlandırma:** ${t.licensePricing}`);
  mdLines.push(
    `- **Doğrulanan Kaynaklar:** ${t.sources.map((s) => `[${s.label}](${s.url})`).join(' · ')}`
  );
  mdLines.push('');
}

mdLines.push('## 3. Temel Farklılaşma Özeti', '', payload.keyDifferentiationSummary, '');

const mdPath = path.join(OUT_DIR, 'competitor_matrix.md');
fs.writeFileSync(mdPath, mdLines.join('\n'), 'utf8');
console.log(`Generated ${jsonPath} and ${mdPath}`);
