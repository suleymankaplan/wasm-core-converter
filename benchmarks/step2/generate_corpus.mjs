import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import { EXTERNAL_DIR, ensureDir } from '../step1/common.mjs';
import { htmlToPdfWithChrome } from '../common/chrome_cdp.mjs';

export const STEP2_CORPUS_DIR = path.join(EXTERNAL_DIR, 'step2_pdf_corpus');

// Deterministik matematiksel olarak geçerli sentetik kimlik üreticileri (gerçek kişi verisi içermez)
function makeValidTckn(first9) {
  const d = Array.from(String(first9), Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = (d.reduce((a, b) => a + b, 0) + d10) % 10;
  return `${first9}${d10}${d11}`;
}

function makeValidVkn(first9) {
  const d = Array.from(String(first9), Number);
  let total = 0;
  for (let i = 0; i < 9; i += 1) {
    const tmp = (d[i] + (9 - i)) % 10;
    const pow = (tmp * 2 ** (9 - i)) % 9;
    total += tmp !== 0 && pow === 0 ? 9 : pow;
  }
  const check = (10 - (total % 10)) % 10;
  return `${first9}${check}`;
}

function makeValidTrIban(bban22) {
  const rearranged = `${bban22}292700`; // T=29, R=27, 00
  let rem = 0;
  for (const ch of rearranged) {
    rem = (rem * 10 + Number(ch)) % 97;
  }
  const check = String(98 - rem).padStart(2, '0');
  const full = `TR${check}${bban22}`;
  return `${full.slice(0, 4)} ${full.slice(4, 8)} ${full.slice(8, 12)} ${full.slice(12, 16)} ${full.slice(16, 20)} ${full.slice(20, 24)} ${full.slice(24)}`;
}

function makeValidLuhnCard(prefix15) {
  const digits = Array.from(String(prefix15), Number);
  let sum = 0;
  let dbl = true;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits[i];
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  const check = (10 - (sum % 10)) % 10;
  const full = `${prefix15}${check}`;
  return `${full.slice(0, 4)} ${full.slice(4, 8)} ${full.slice(8, 12)} ${full.slice(12)}`;
}

const CSS_BASE = `
  @page { size: A4; margin: 16mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif; color: #1a1a1a; font-size: 11pt; line-height: 1.5; margin: 0; }
  .page { page-break-after: always; min-height: 245mm; box-sizing: border-box; position: relative; }
  .page:last-child { page-break-after: auto; }
  h1 { font-size: 15pt; border-bottom: 2px solid #223044; padding-bottom: 6px; margin-top: 0; color: #162436; }
  h2 { font-size: 12pt; color: #243b55; margin-top: 16px; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 10.2pt; }
  th, td { border: 1px solid #8895a7; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #eef2f7; }
  .cols { display: flex; gap: 16px; }
  .col { flex: 1; border: 1px solid #cbd5e1; padding: 10px; }
  .small { font-size: 9.2pt; color: #334155; }
  .footer { margin-top: 22px; font-size: 8.5pt; color: #64748b; border-top: 1px solid #cbd5e1; padding-top: 6px; }
`;

function wrapHtml(title, pagesHtml) {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${title}</title><style>${CSS_BASE}</style></head><body>${pagesHtml
    .map((p) => `<section class="page">${p}</section>`)
    .join('\n')}</body></html>`;
}

async function convertPdfToScannedPdf(srcPdfPath, dstPdfPath, { dpi = 150, angleDeg = 1.5, noiseStd = 7, shade = 0.08, seed = 42 } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wasmdoc-scan-'));
  try {
    execFileSync('pdftoppm', ['-png', '-r', String(dpi), srcPdfPath, path.join(tmpDir, 'page')], {
      stdio: 'pipe',
    });
    const pngs = fs
      .readdirSync(tmpDir)
      .filter((f) => f.endsWith('.png'))
      .sort();

    const py = `
import sys, json, os
import numpy as np
from PIL import Image, ImageFilter

cfg = json.loads(sys.argv[1])
rng = np.random.default_rng(cfg["seed"])
out_files = []
for idx, p in enumerate(cfg["pngs"]):
    im = Image.open(p).convert("RGB")
    angle = cfg["angleDeg"] * (1 if idx % 2 == 0 else -0.85)
    im = im.rotate(angle, resample=Image.Resampling.BICUBIC, expand=False, fillcolor=(236, 234, 228))
    arr = np.array(im, dtype=np.float32)
    h, w, _ = arr.shape
    # Hafif tarayıcı aydınlatma gradyanı + kağıt tonu
    grad_x = np.linspace(1.0 - cfg["shade"], 1.0, w, dtype=np.float32)[None, :, None]
    grad_y = np.linspace(1.0, 1.0 - cfg["shade"] * 0.7, h, dtype=np.float32)[:, None, None]
    arr = arr * grad_x * grad_y
    arr = arr + rng.normal(0.0, cfg["noiseStd"], arr.shape).astype(np.float32)
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    out_im = Image.fromarray(arr).filter(ImageFilter.GaussianBlur(radius=0.35))
    out_jpg = p.replace(".png", "_scan.jpg")
    out_im.save(out_jpg, format="JPEG", quality=84)
    out_files.append(out_jpg)
print(json.dumps(out_files))
`;
    const jpgPaths = JSON.parse(
      execFileSync(
        'python3',
        [
          '-c',
          py,
          JSON.stringify({
            pngs: pngs.map((f) => path.join(tmpDir, f)),
            angleDeg,
            noiseStd,
            shade,
            seed,
          }),
        ],
        { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
      )
    );

    const outDoc = await PDFDocument.create({ updateMetadata: false });
    for (const jpgPath of jpgPaths) {
      const jpgBytes = fs.readFileSync(jpgPath);
      const embedded = await outDoc.embedJpg(jpgBytes);
      const page = outDoc.addPage([595.28, 841.89]); // A4 pt
      page.drawImage(embedded, { x: 0, y: 0, width: 595.28, height: 841.89 });
    }
    const saved = await outDoc.save({ useObjectStreams: false });
    fs.writeFileSync(dstPdfPath, saved);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function buildDatasetSpecs() {
  // Geçerli sentetik değerler
  const tckn1 = makeValidTckn('194827361');
  const tckn2 = makeValidTckn('285719463');
  const tckn3 = makeValidTckn('374628195');
  const tckn4 = makeValidTckn('463819274');
  const tckn5 = makeValidTckn('519283746');
  const tckn6 = makeValidTckn('628374915');
  const tckn7 = makeValidTckn('739182645');
  const tckn8 = makeValidTckn('841927365');
  const tckn9 = makeValidTckn('246813579');
  const tckn10 = makeValidTckn('357924681');
  const tckn11 = makeValidTckn('468135792');
  const tckn12 = makeValidTckn('579246813');
  const tckn13 = makeValidTckn('681357924');
  const tckn14 = makeValidTckn('792468135');

  const vkn1 = makeValidVkn('412089351');
  const vkn2 = makeValidVkn('735194286');
  const vkn3 = makeValidVkn('589234176');

  const iban1 = makeValidTrIban('0001001234567890123456');
  const iban2 = makeValidTrIban('0006200048192736451029');
  const iban3 = makeValidTrIban('0004600123450987654321');
  const iban4 = makeValidTrIban('0001500158007294816352');
  const iban5 = makeValidTrIban('0006400000112233445566');
  const iban6 = makeValidTrIban('0001200987654321098765');
  const iban7 = makeValidTrIban('0011100000000456789123');
  const iban8 = makeValidTrIban('0003200000000918273645');

  const card1 = makeValidLuhnCard('453214880343646');
  const card2 = makeValidLuhnCard('541275123412345');
  const card3 = makeValidLuhnCard('979200123456789');

  return [
    // ================= TIER 1: DİJİTAL ETİKETLİ ÇOK SAYFALI PDF =================
    {
      id: 'T1_01_personel_ozluk_2s',
      tier: 'T1_dijital_etiketli',
      isScanned: false,
      expectedPages: 2,
      title: 'Personel Özlük Dosyası',
      pages: [
        `<h1>İNSAN KAYNAKLARI PERSONEL ÖZLÜK DOSYASI (1/2)</h1>
         <p>Kurum: Marmara Bilişim Sistemleri A.Ş. | Vergi Kimlik No: ${vkn1}</p>
         <h2>1. Çalışan Kimlik ve İletişim Bilgileri</h2>
         <table>
           <tr><th>Alan</th><th>Değer</th></tr>
           <tr><td>Adı Soyadı:</td><td>Selin Karaca</td></tr>
           <tr><td>T.C. Kimlik No:</td><td>${tckn1}</td></tr>
           <tr><td>Doğum Tarihi:</td><td>14.05.1993</td></tr>
           <tr><td>Telefon:</td><td>0532 418 72 95</td></tr>
           <tr><td>E-posta:</td><td>selin.karaca@marmara-ornek.com.tr</td></tr>
           <tr><td>İkametgah Adresi:</td><td>Koşuyolu Mahallesi Muhittin Üstündağ Caddesi No: 34/5 Kadıköy, İstanbul</td></tr>
         </table>`,
        `<h1>İNSAN KAYNAKLARI PERSONEL ÖZLÜK DOSYASI (2/2)</h1>
         <h2>2. Maaş Hesabı ve Acil Durum İletişimi</h2>
         <p>Maaş Ödeme IBAN: ${iban1}</p>
         <p>Acil Durum İlgili Kişi: Mert Karaca</p>
         <p>GSM: +90 541 609 33 18</p>
         <p>E-posta: mert.karaca@ornekposta.net</p>
         <div class="footer">Belge Kodu: IK-2026-8841 | Gizli Özlük Kaydı</div>`,
      ],
      pii: [
        { category: 'VKN', value: vkn1 },
        { category: 'PERSON', value: 'Selin Karaca' },
        { category: 'TCKN', value: tckn1 },
        { category: 'BIRTH_DATE', value: '14.05.1993' },
        { category: 'PHONE', value: '0532 418 72 95' },
        { category: 'EMAIL', value: 'selin.karaca@marmara-ornek.com.tr' },
        { category: 'ADDRESS', value: 'Koşuyolu Mahallesi Muhittin Üstündağ Caddesi No: 34/5 Kadıköy, İstanbul' },
        { category: 'IBAN', value: iban1 },
        { category: 'PERSON', value: 'Mert Karaca' },
        { category: 'PHONE', value: '+90 541 609 33 18' },
        { category: 'EMAIL', value: 'mert.karaca@ornekposta.net' },
      ],
    },
    {
      id: 'T1_02_hasta_epikriz_2s',
      tier: 'T1_dijital_etiketli',
      isScanned: false,
      expectedPages: 2,
      title: 'Hasta Epikriz ve Aydınlatma Formu',
      pages: [
        `<h1>ÖZEL ANKARA SAĞLIK MERKEZİ — HASTA EPİKRİZ RAPORU (1/2)</h1>
         <p>Hasta Adı Soyadı: Barış Öztürk</p>
         <p>T.C. Kimlik No: ${tckn2}</p>
         <p>Doğum Tarihi: 23.09.1985</p>
         <p>Telefon: 0505 834 19 60</p>
         <p>E-posta: baris.ozturk@saglik-deneme.org</p>
         <p>Adres: Yıldız Mahallesi Turan Güneş Bulvarı No: 72/11 Çankaya, Ankara</p>
         <h2>Klinik Özet</h2>
         <p>Hasta 11.11.2026 tarihinde ayaktan poliklinik kontrolü amacıyla başvurmuş, rutin kan değerleri ve EKG bulguları normal sınırlar içerisinde izlenmiştir.</p>`,
        `<h1>HASTA ONAM VE TABURCULUK BİLGİLENDİRMESİ (2/2)</h1>
         <p>Sorumlu Hekim: Dr. Ayşe Nur Yıldız</p>
         <p>Veli Adı: Kemal Öztürk</p>
         <p>Telefon: 0533 912 45 08</p>
         <p>Fatura İade IBAN: ${iban2}</p>
         <div class="footer">Protokol No: PRT-904512 | Düzenleme Tarihi: 12.11.2026</div>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Barış Öztürk' },
        { category: 'TCKN', value: tckn2 },
        { category: 'BIRTH_DATE', value: '23.09.1985' },
        { category: 'PHONE', value: '0505 834 19 60' },
        { category: 'EMAIL', value: 'baris.ozturk@saglik-deneme.org' },
        { category: 'ADDRESS', value: 'Yıldız Mahallesi Turan Güneş Bulvarı No: 72/11 Çankaya, Ankara' },
        { category: 'PERSON', value: 'Ayşe Nur Yıldız' },
        { category: 'PERSON', value: 'Kemal Öztürk' },
        { category: 'PHONE', value: '0533 912 45 08' },
        { category: 'IBAN', value: iban2 },
      ],
    },
    {
      id: 'T1_03_kira_sozlesmesi_3s',
      tier: 'T1_dijital_etiketli',
      isScanned: false,
      expectedPages: 3,
      title: 'Konut Kira Sözleşmesi',
      pages: [
        `<h1>KONUT KİRA SÖZLEŞMESİ (1/3)</h1>
         <h2>1. Kiraya Veren Bilgileri</h2>
         <p>Kiraya Veren: Hakan Demirci</p>
         <p>T.C. Kimlik No: ${tckn3}</p>
         <p>Telefon: 0535 274 88 12</p>
         <p>E-posta: hakan.demirci@emlak-ornek.com</p>
         <p>Tebligat Adresi: Bostanlı Mahallesi Cemal Gürsel Caddesi No: 145/6 Karşıyaka, İzmir</p>
         <p>Kira Ödeme IBAN: ${iban3}</p>`,
        `<h1>KONUT KİRA SÖZLEŞMESİ (2/3)</h1>
         <h2>2. Kiracı Bilgileri</h2>
         <p>Kiracı: Gamze Aydın</p>
         <p>T.C. Kimlik No: ${tckn4}</p>
         <p>Doğum Tarihi: 07.03.1996</p>
         <p>GSM: +90 544 712 63 90</p>
         <p>E-posta: gamze.aydin@posta-test.com.tr</p>
         <p>Açık Adres: Alsancak Mahallesi Kıbrıs Şehitleri Caddesi No: 28/3 Konak, İzmir</p>`,
        `<h1>KONUT KİRA SÖZLEŞMESİ (3/3)</h1>
         <h2>3. Müteselsil Kefil ve İmza</h2>
         <p>Borçlu: Okan Aydın</p>
         <p>T.C. Kimlik No: ${tckn5}</p>
         <p>Telefon: 0536 490 21 77</p>
         <p>Taraflar işbu 3 sayfalık sözleşmeyi 01.12.2026 tarihinde iki nüsha halinde imza altına almışlardır.</p>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Hakan Demirci' },
        { category: 'TCKN', value: tckn3 },
        { category: 'PHONE', value: '0535 274 88 12' },
        { category: 'EMAIL', value: 'hakan.demirci@emlak-ornek.com' },
        { category: 'ADDRESS', value: 'Bostanlı Mahallesi Cemal Gürsel Caddesi No: 145/6 Karşıyaka, İzmir' },
        { category: 'IBAN', value: iban3 },
        { category: 'PERSON', value: 'Gamze Aydın' },
        { category: 'TCKN', value: tckn4 },
        { category: 'BIRTH_DATE', value: '07.03.1996' },
        { category: 'PHONE', value: '+90 544 712 63 90' },
        { category: 'EMAIL', value: 'gamze.aydin@posta-test.com.tr' },
        { category: 'ADDRESS', value: 'Alsancak Mahallesi Kıbrıs Şehitleri Caddesi No: 28/3 Konak, İzmir' },
        { category: 'PERSON', value: 'Okan Aydın' },
        { category: 'TCKN', value: tckn5 },
        { category: 'PHONE', value: '0536 490 21 77' },
      ],
    },
    {
      id: 'T1_04_banka_basvuru_2s',
      tier: 'T1_dijital_etiketli',
      isScanned: false,
      expectedPages: 2,
      title: 'Ticari Banka Hesap ve Kart Başvuru Formu',
      pages: [
        `<h1>ANADOLU FİNANS BANKACILIK A.Ş. — BAŞVURU FORMU (1/2)</h1>
         <p>Müşteri Adı: Burak Şentürk</p>
         <p>T.C. Kimlik No: ${tckn6}</p>
         <p>Vergi Kimlik No (VKN): ${vkn2}</p>
         <p>Doğum Tarihi: 19.11.1989</p>
         <p>Telefon: 0530 615 44 29</p>
         <p>Mail: burak.senturk@finans-ornek.com</p>`,
        `<h1>ÖDEME VE KART TALİMATI (2/2)</h1>
         <p>Hesap IBAN: ${iban4}</p>
         <p>Tanımlı Kredi Kartı: ${card1}</p>
         <p>Yedek Kart: ${card2}</p>
         <p>Fatura Adresi: Nilüferköy Mahallesi Akasya Sokak No: 19/2 Nilüfer, Bursa</p>
         <div class="footer">Müşteri İletişim Merkezi: 0850 222 00 00 | Başvuru No: BSV-772109</div>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Burak Şentürk' },
        { category: 'TCKN', value: tckn6 },
        { category: 'VKN', value: vkn2 },
        { category: 'BIRTH_DATE', value: '19.11.1989' },
        { category: 'PHONE', value: '0530 615 44 29' },
        { category: 'EMAIL', value: 'burak.senturk@finans-ornek.com' },
        { category: 'IBAN', value: iban4 },
        { category: 'CREDIT_CARD', value: card1 },
        { category: 'CREDIT_CARD', value: card2 },
        { category: 'ADDRESS', value: 'Nilüferköy Mahallesi Akasya Sokak No: 19/2 Nilüfer, Bursa' },
      ],
    },

    // ================= TIER 2: ORTA / ETİKETSİZ SERBEST METİN DİJİTAL PDF =================
    {
      id: 'T2_01_dava_dilekcesi_2s',
      tier: 'T2_dijital_etiketsiz',
      isScanned: false,
      expectedPages: 2,
      title: 'Tüketici Mahkemesi Serbest Metin Dilekçesi',
      pages: [
        `<h1>İSTANBUL TÜKETİCİ MAHKEMESİ BAŞKANLIĞINA</h1>
         <p>04.10.2026 tarihinde internet üzerinden satın alınan taşınabilir bilgisayarın ayıplı çıkması üzerine, müvekkil Emre Kılıç adına bedel iadesi talepli işbu dava dilekçesi sunulmaktadır.</p>
         <p>Ben Emre Kılıç, ${tckn7} kimlik numaralı tüketici olarak, satıcı firmaya defalarca başvuruda bulundum. Ödemeyi ${card3} numaralı Troy kartım üzerinden gerçekleştirdim ve iade tutarının ${iban5} numaralı hesabıma aktarılmasını talep ettim.</p>
         <p>Yazışmalarda tarafıma 0539 204 51 83 numarasından veya emre.kilic@hukuk-ornek.org adresinden ulaşılabileceği bildirilmiştir.</p>`,
        `<h1>HUKUKİ NEDENLER VE SONUÇ (2/2)</h1>
         <p>Duruşma tebligatlarının Fenerbahçe Mahallesi Bağdat Caddesi No: 214/9 Kadıköy, İstanbul adresine yapılmasını, yargılama giderlerinin karşı tarafa yükletilmesini vekil Av. Deniz Aksoy ile birlikte arz ederim.</p>
         <p>Saygılarımla,</p>
         <p>10.12.2026</p>
         <p>Emre Kılıç</p>
         <p>(İmza)</p>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Emre Kılıç' },
        { category: 'TCKN', value: tckn7 },
        { category: 'CREDIT_CARD', value: card3 },
        { category: 'IBAN', value: iban5 },
        { category: 'PHONE', value: '0539 204 51 83' },
        { category: 'EMAIL', value: 'emre.kilic@hukuk-ornek.org' },
        { category: 'ADDRESS', value: 'Fenerbahçe Mahallesi Bağdat Caddesi No: 214/9 Kadıköy, İstanbul' },
        { category: 'PERSON', value: 'Deniz Aksoy' },
      ],
    },
    {
      id: 'T2_02_eposta_yazismasi_2s',
      tier: 'T2_dijital_etiketsiz',
      isScanned: false,
      expectedPages: 2,
      title: 'Kurumsal E-posta Yazışma Zinciri',
      pages: [
        `<h1>KURUMSAL YAZIŞMA ARŞİVİ — E-POSTA ZİNCİRİ (1/2)</h1>
         <p>Kimden: Ceren Yalçın &lt;ceren.yalcin@kuzey-ornek.com.tr&gt;<br>
         Kime: Tarık Polat &lt;tarik.polat@guney-ornek.com&gt;<br>
         Tarih: 18.11.2026 14:22<br>
         Konu: Danışmanlık Faturası ve Ödeme Bilgileri</p>
         <p>Sayın Tarık Polat,</p>
         <p>Kasım ayı teknik danışmanlık hizmetine ilişkin ödeme için şahıs firmamızın ${vkn3} numaralı vergi kaydını ve ${iban6} hesabını kullanabilirsiniz. Teyit gerektiğinde 0537 884 12 06 numarasından bana doğrudan ulaşabilirsiniz.</p>`,
        `<h1>YANIT VE İMZA BLOĞU (2/2)</h1>
         <p>Merhaba Ceren Hanım,</p>
         <p>Bilgileri finans ekibinden Sinan Doğan ile paylaştım; kargo evraklarını Çukurambar Mahallesi Muhsin Yazıcıoğlu Caddesi No: 51/8 Çankaya, Ankara adresine yönlendiriyoruz. Acil durumda +90 506 319 47 82 üzerinden görüşebiliriz.</p>
         <p>İyi çalışmalar,</p>
         <p>Tarık Polat</p>
         <p>Proje Direktörü</p>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Ceren Yalçın' },
        { category: 'EMAIL', value: 'ceren.yalcin@kuzey-ornek.com.tr' },
        { category: 'PERSON', value: 'Tarık Polat' },
        { category: 'EMAIL', value: 'tarik.polat@guney-ornek.com' },
        { category: 'VKN', value: vkn3 },
        { category: 'IBAN', value: iban6 },
        { category: 'PHONE', value: '0537 884 12 06' },
        { category: 'PERSON', value: 'Sinan Doğan' },
        { category: 'ADDRESS', value: 'Çukurambar Mahallesi Muhsin Yazıcıoğlu Caddesi No: 51/8 Çankaya, Ankara' },
        { category: 'PHONE', value: '+90 506 319 47 82' },
      ],
    },
    {
      id: 'T2_03_noter_vekaletname_3s',
      tier: 'T2_dijital_etiketsiz',
      isScanned: false,
      expectedPages: 3,
      title: 'Noter Vekaletname Metni (Eklemeli Türkçe)',
      pages: [
        `<h1>DÜZENLEME ŞEKLİNDE GENEL VEKALETNAME (1/3)</h1>
         <p>Yevmiye No: 24918 | Tarih: 02.12.2026</p>
         <p>Bana başvurarak kimliğini ibraz eden ${tckn8} T.C. kimlik numaralı, 12.04.1981 doğumlu ve Bahçelievler Mahallesi 7. Cadde No: 63/4 Çankaya, Ankara adresinde mukim Ahmet Kaya, aşağıdaki hususlarda vekil tayin etmek istediğini beyan etmiştir.</p>`,
        `<h1>YETKİ KAPSAMI VE VEKİL BİLGİLERİ (2/3)</h1>
         <p>Türkiye Cumhuriyeti sınırları içerisindeki tüm mahkemelerde ve tapu müdürlüklerinde beni temsil etmek üzere ${tckn9} kimlik numaralı Av. Merve Demir yetkili kılınmıştır. Vekilin 0532 761 90 44 numaralı hattı ile merve.demir@baro-ornek.org.tr e-posta adresi resmi tebligat iletişim kanalıdır.</p>
         <p>Ayrıca Ahmet Kaya'nın ${iban7} numaralı banka hesabına ilişkin tahsilat ve mahsup işlemleri de işbu vekaletname kapsamındadır.</p>`,
        `<h1>ONAY VE TUTANAK (3/3)</h1>
         <p>İşbu vekaletname ilgilisi tarafından okunarak imza altına alınmış, Merve Demir'e bir sureti teslim edilmiştir. Dosya Referans: NTR-06-88120.</p>
         <p>Bilgilerinize,</p>
         <p>Ahmet Kaya</p>`,
      ],
      pii: [
        { category: 'TCKN', value: tckn8 },
        { category: 'BIRTH_DATE', value: '12.04.1981' },
        { category: 'ADDRESS', value: 'Bahçelievler Mahallesi 7. Cadde No: 63/4 Çankaya, Ankara' },
        { category: 'PERSON', value: 'Ahmet Kaya' },
        { category: 'TCKN', value: tckn9 },
        { category: 'PERSON', value: 'Merve Demir' },
        { category: 'PHONE', value: '0532 761 90 44' },
        { category: 'EMAIL', value: 'merve.demir@baro-ornek.org.tr' },
        { category: 'IBAN', value: iban7 },
      ],
    },
    {
      id: 'T2_04_ozgecmis_referans_2s',
      tier: 'T2_dijital_etiketsiz',
      isScanned: false,
      expectedPages: 2,
      title: 'Özgeçmiş ve Referans Dosyası',
      pages: [
        `<h1>ÖZGEÇMİŞ (CV)</h1>
         <p><strong>Elif Nazlı Korkmaz</strong><br>Veri Güvenliği Mühendisi</p>
         <p>Doğum Tarihi: 30.08.1995 | Telefon: 0545 312 88 49 | E-posta: elif.korkmaz@cv-ornek.io</p>
         <p>Adres: Göztepe Mahallesi Tütüncü Mehmet Efendi Caddesi No: 18/7 Kadıköy, İstanbul</p>
         <h2>Eğitim Bilgileri</h2>
         <p>İstanbul Teknik Üniversitesi — Bilgisayar Mühendisliği (2013 - 2018)</p>
         <h2>İş Deneyimi</h2>
         <p>Kuzey Güvenlik Teknolojileri A.Ş. — Kıdemli Güvenlik Uzmanı (2019 - 2026)</p>`,
        `<h1>PROJELER VE REFERANSLAR (2/2)</h1>
         <h2>Teknik Beceriler</h2>
         <p>C++, Rust, WebAssembly, Python, OpenCV, Kriptografi ve KVKK uyum mimarisi.</p>
         <h2>Referanslar</h2>
         <p>Kaan Yılmazer (Mühendislik Direktörü, Kuzey Güvenlik A.Ş.) — İletişim: 0533 640 19 22</p>
         <p>Prof. Dr. Leyla Arıkan (Bölüm Öğretim Üyesi, İTÜ) — İletişim: leyla.arikan@uni-ornek.edu.tr</p>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Elif Nazlı Korkmaz' },
        { category: 'BIRTH_DATE', value: '30.08.1995' },
        { category: 'PHONE', value: '0545 312 88 49' },
        { category: 'EMAIL', value: 'elif.korkmaz@cv-ornek.io' },
        { category: 'ADDRESS', value: 'Göztepe Mahallesi Tütüncü Mehmet Efendi Caddesi No: 18/7 Kadıköy, İstanbul' },
        { category: 'PERSON', value: 'Kaan Yılmazer' },
        { category: 'PHONE', value: '0533 640 19 22' },
        { category: 'PERSON', value: 'Leyla Arıkan' },
        { category: 'EMAIL', value: 'leyla.arikan@uni-ornek.edu.tr' },
      ],
    },

    // ================= TIER 3: ZOR / TARANMIŞ ÇOK SAYFALI PDF (OCR ZORUNLU) =================
    {
      id: 'T3_01_tarali_sozlesme_2s',
      tier: 'T3_tarali_pdf_ocr',
      isScanned: true,
      scanOpts: { dpi: 150, angleDeg: 1.5, noiseStd: 7, shade: 0.08, seed: 101 },
      expectedPages: 2,
      title: 'Taranmış Hizmet Sözleşmesi',
      pages: [
        `<h1>HİZMET VE GİZLİLİK SÖZLEŞMESİ (TARANMIŞ NÜSHA 1/2)</h1>
         <p>Yetkili Kişi: Onur Çetin</p>
         <p>T.C. Kimlik No: ${tckn10}</p>
         <p>Doğum Tarihi: 16.07.1991</p>
         <p>Telefon: 0532 519 64 28</p>
         <p>E-posta: onur.cetin@tarama-ornek.com</p>
         <p>Adres: Moda Mahallesi Caferağa Sokak No: 12/3 Kadıköy, İstanbul</p>`,
        `<h1>ÖDEME KOŞULLARI VE HESAP BİLGİLERİ (2/2)</h1>
         <p>Ödeme IBAN: ${iban8}</p>
         <p>Alıcı: Zeynep Aktaş</p>
         <p>T.C. Kimlik No: ${tckn11}</p>
         <p>GSM: 0542 781 30 94</p>
         <p>Bu sözleşme taraflarca okunarak 05.12.2026 tarihinde imzalanmıştır.</p>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Onur Çetin' },
        { category: 'TCKN', value: tckn10 },
        { category: 'BIRTH_DATE', value: '16.07.1991' },
        { category: 'PHONE', value: '0532 519 64 28' },
        { category: 'EMAIL', value: 'onur.cetin@tarama-ornek.com' },
        { category: 'ADDRESS', value: 'Moda Mahallesi Caferağa Sokak No: 12/3 Kadıköy, İstanbul' },
        { category: 'IBAN', value: iban8 },
        { category: 'PERSON', value: 'Zeynep Aktaş' },
        { category: 'TCKN', value: tckn11 },
        { category: 'PHONE', value: '0542 781 30 94' },
      ],
    },
    {
      id: 'T3_02_tarali_dilekce_2s',
      tier: 'T3_tarali_pdf_ocr',
      isScanned: true,
      scanOpts: { dpi: 150, angleDeg: -1.8, noiseStd: 9, shade: 0.11, seed: 102 },
      expectedPages: 2,
      title: 'Taranmış Serbest Metin Dilekçe',
      pages: [
        `<h1>ANKARA VALİLİĞİ İL TİCARET MÜDÜRLÜĞÜNE</h1>
         <p>Ben Tolga Eren, ${tckn12} kimlik numarası ile kayıtlı başvuru sahibi olarak 14.11.2026 tarihinde teslim edilen ürünün ayıplı çıkması nedeniyle iade talebimi sunuyorum.</p>
         <p>İnceleme sürecinde tarafıma 0538 920 41 16 numarasından veya tolga.eren@dilekce-test.org adresinden ulaşabilirsiniz.</p>`,
        `<h1>ADRES VE İMZA (2/2)</h1>
         <p>Resmi yanıtların Emek Mahallesi Bişkek Caddesi No: 88/5 Çankaya, Ankara adresine gönderilmesini saygılarımla arz ederim.</p>
         <p>09.12.2026</p>
         <p>Tolga Eren</p>
         <p>(İmza)</p>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Tolga Eren' },
        { category: 'TCKN', value: tckn12 },
        { category: 'PHONE', value: '0538 920 41 16' },
        { category: 'EMAIL', value: 'tolga.eren@dilekce-test.org' },
        { category: 'ADDRESS', value: 'Emek Mahallesi Bişkek Caddesi No: 88/5 Çankaya, Ankara' },
      ],
    },
    {
      id: 'T3_03_tarali_fatura_banka_2s',
      tier: 'T3_tarali_pdf_ocr',
      isScanned: true,
      scanOpts: { dpi: 150, angleDeg: 1.4, noiseStd: 8, shade: 0.09, seed: 103 },
      expectedPages: 2,
      title: 'Taranmış İki Sütunlu Banka Formu',
      pages: [
        `<h1>EGE FİNANS — MÜŞTERİ HESAP ÖZETİ (1/2)</h1>
         <div class="cols">
           <div class="col">
             <p>Müşteri Adı: Pelin Yılmaz</p>
             <p>TCKN: ${tckn13}</p>
             <p>Doğum Tarihi: 03.02.1990</p>
             <p>Telefon: 0507 345 82 19</p>
           </div>
           <div class="col">
             <p>Ekstre No: 884512009</p>
             <p>Dönem: 01.11.2026 - 30.11.2026</p>
             <p>Kart No: ${card1}</p>
             <p>Mail: pelin.yilmaz@banka-test.net</p>
           </div>
         </div>`,
        `<h1>HESAP BİLGİLERİ VE ADRES (2/2)</h1>
         <p>IBAN: ${iban1}</p>
         <p>İkametgah: Mavişehir Mahallesi Caher Dudayev Bulvarı No: 102/14 Karşıyaka, İzmir</p>
         <table>
           <tr><th>Tarih</th><th>Açıklama</th><th>Tutar</th></tr>
           <tr><td>05.11.2026</td><td>Market Harcaması</td><td>1.420,50 TL</td></tr>
           <tr><td>12.11.2026</td><td>Elektrik Faturası</td><td>890,00 TL</td></tr>
         </table>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Pelin Yılmaz' },
        { category: 'TCKN', value: tckn13 },
        { category: 'BIRTH_DATE', value: '03.02.1990' },
        { category: 'PHONE', value: '0507 345 82 19' },
        { category: 'CREDIT_CARD', value: card1 },
        { category: 'EMAIL', value: 'pelin.yilmaz@banka-test.net' },
        { category: 'IBAN', value: iban1 },
        { category: 'ADDRESS', value: 'Mavişehir Mahallesi Caher Dudayev Bulvarı No: 102/14 Karşıyaka, İzmir' },
      ],
    },
    {
      id: 'T3_04_tarali_hasta_formu_2s',
      tier: 'T3_tarali_pdf_ocr',
      isScanned: true,
      scanOpts: { dpi: 150, angleDeg: -1.3, noiseStd: 8, shade: 0.1, seed: 104 },
      expectedPages: 2,
      title: 'Taranmış Sigorta ve Hasta Kayıt Formu',
      pages: [
        `<h1>ANADOLU SİGORTA — SAĞLIK KAYIT FORMU (1/2)</h1>
         <div class="small">
           <p>Sigortalı: Yusuf Koçak</p>
           <p>T.C. Kimlik No: ${tckn14}</p>
           <p>Doğum Tarihi: 21.06.1984</p>
           <p>Telefon: 0531 482 77 35</p>
           <p>E-posta: yusuf.kocak@sigorta-deneme.com</p>
         </div>`,
        `<h1>TAZMİNAT ÖDEME BİLGİLERİ (2/2)</h1>
         <div class="small">
           <p>Adres: Ataşehir Mahallesi Atatürk Bulvarı No: 45/9 Ataşehir, İstanbul</p>
           <p>Hasar Ödeme IBAN: ${iban2}</p>
           <p>Poliçe No: POL-2026-441908 | Geçerlilik: 01.01.2026 - 31.12.2026</p>
         </div>`,
      ],
      pii: [
        { category: 'PERSON', value: 'Yusuf Koçak' },
        { category: 'TCKN', value: tckn14 },
        { category: 'BIRTH_DATE', value: '21.06.1984' },
        { category: 'PHONE', value: '0531 482 77 35' },
        { category: 'EMAIL', value: 'yusuf.kocak@sigorta-deneme.com' },
        { category: 'ADDRESS', value: 'Ataşehir Mahallesi Atatürk Bulvarı No: 45/9 Ataşehir, İstanbul' },
        { category: 'IBAN', value: iban2 },
      ],
    },

    // ================= TIER 4: ZOR NEGATİF / SIFIR-PII ÇOK SAYFALI PDF =================
    {
      id: 'T4_01_teknik_katalog_2s',
      tier: 'T4_zor_negatif_sifir_pii',
      isScanned: false,
      expectedPages: 2,
      title: 'Endüstriyel Teknik Ürün Kataloğu (Sıfır PII)',
      pages: [
        `<h1>KUZEY ENDÜSTRİ A.Ş. — 2026 ÜRÜN KATALOĞU (1/2)</h1>
         <p>Şirket: Anadolu Makina San. Tic. Ltd. Şti. | Yayın Tarihi: 01.12.2026</p>
         <table>
           <tr><th>Ürün Kodu</th><th>Barkod (11 Hane)</th><th>Seri No (16 Hane)</th><th>Standart</th></tr>
           <tr><td>PRD-104</td><td>12345678901</td><td>4111 2222 3333 4444</td><td>ISO 9001</td></tr>
           <tr><td>PRD-208</td><td>98765432100</td><td>5500 1111 2222 3331</td><td>ISO 27001</td></tr>
           <tr><td>PRD-315</td><td>55544433321</td><td>6011 9999 8888 7771</td><td>TS EN 1090</td></tr>
         </table>`,
        `<h1>TEKNİK ŞARTNAME VE GARANTİ KAPSAMI (2/2)</h1>
         <p>Tüm ürünlerimiz 24 ay üretici garantisi altındadır. Güncel veri sayfalarına https://www.ornek-katalog.com.tr adresinden erişilebilir. Çalışma sıcaklığı -20 °C ile +65 °C aralığındadır.</p>
         <p>Sipariş Referansları: 2026-884120, 2026-991042, 2026-773155. Tarihler: 15.01.2026, 30.06.2026, 31.12.2026.</p>`,
      ],
      pii: [],
    },
    {
      id: 'T4_02_kvkk_politika_metni_2s',
      tier: 'T4_zor_negatif_sifir_pii',
      isScanned: false,
      expectedPages: 2,
      title: 'KVKK Kurumsal Gizlilik Politikası (Kavram Tuzaklı, Sıfır PII)',
      pages: [
        `<h1>6698 SAYILI KVKK KAPSAMINDA KİŞİSEL VERİ İŞLEME POLİTİKASI (1/2)</h1>
         <p>Bu politika belgesi, kurum içi bilgi güvenliği standartlarını belirler ve hiçbir gerçek kişiye ait veri içermez.</p>
         <h2>İşlenen Veri Kategorileri</h2>
         <p>Kimlik Kategorisi: Adı Soyadı, T.C. Kimlik No ve Doğum Tarihi alanları yalnızca yasal zorunluluk halinde şifreli sistemlerde saklanır.</p>
         <p>İletişim Kategorisi: Telefon, E-posta Adresi ve Açık Adres bilgileri üçüncü taraflarla açık rıza olmaksızın paylaşılmaz.</p>`,
        `<h1>FİNANSAL VERİLER VE SAKLAMA SÜRELERİ (2/2)</h1>
         <p>Finans Kategorisi: IBAN, Vergi Kimlik No ve Kredi Kartı numarası gibi finansal veriler uçtan uca yerel ortamda maskelenir.</p>
         <p>Müşteri, Çalışan, Hasta ve Yetkili Kişi kayıtları saklama süresi dolduğunda geri döndürülemez biçimde anonimleştirilir. Yürürlük Tarihi: 01.01.2026.</p>`,
      ],
      pii: [],
    },
    {
      id: 'T4_03_finansal_tablo_2s',
      tier: 'T4_zor_negatif_sifir_pii',
      isScanned: false,
      expectedPages: 2,
      title: 'Kurumsal Bilanço ve Gelir Tablosu (Sıfır PII)',
      pages: [
        `<h1>DOĞU LOJİSTİK TAŞIMACILIK A.Ş. — 2026 MALİ TABLOLAR (1/2)</h1>
         <p>Dönem: 01.01.2026 - 30.09.2026 | Rapor Kodu: FIN-2026-0930</p>
         <table>
           <tr><th>Hesap Kodu</th><th>Kalem</th><th>Tutar (TL)</th></tr>
           <tr><td>1000000001</td><td>Kasa ve Nakit Benzerleri</td><td>14.250.800,00</td></tr>
           <tr><td>1200000045</td><td>Ticari Alacaklar</td><td>32.910.450,00</td></tr>
           <tr><td>3200000089</td><td>Ticari Borçlar</td><td>18.640.120,00</td></tr>
         </table>`,
        `<h1>DENETİM NOTLARI VE ŞABLON KODLARI (2/2)</h1>
         <p>Örnek Geçersiz IBAN Şablonu: TR99 0000 0000 0000 0000 0000 00 (Checksum geçersiz).</p>
         <p>Bağımsız Denetim Kuruluşu: Marmara Denetim ve Danışmanlık A.Ş. | Fiş Referans: 7741289034.</p>
         <p>Yönetim Kurulu Karar Tarihi: 15.10.2026 | Karar Sayısı: 2026/48.</p>`,
      ],
      pii: [],
    },
    {
      id: 'T4_04_tarali_sifir_pii_2s',
      tier: 'T4_zor_negatif_sifir_pii',
      isScanned: true,
      scanOpts: { dpi: 150, angleDeg: 1.5, noiseStd: 7, shade: 0.08, seed: 105 },
      expectedPages: 2,
      title: 'Taranmış Kurumsal Duyuru ve Bakım Planı (Sıfır PII)',
      pages: [
        `<h1>BİLGİ İŞLEM DAİRE BAŞKANLIĞI — SİSTEM BAKIM DUYURUSU (1/2)</h1>
         <p>Tarih: 10.12.2026 | Duyuru No: BT-2026-114</p>
         <p>Veri merkezindeki depolama ünitelerinde planlı yazılım güncellemesi 19.12.2026 Cumartesi günü saat 02:00 ile 06:00 arasında gerçekleştirilecektir.</p>`,
        `<h1>ETKİLENEN SERVİSLER VE KONTROL LİSTESİ (2/2)</h1>
         <p>Belge Arşiv Sunucusu (Kod: SRV-11223344556), İç Ağ Portalı ve Yedekleme Kümesi bakım süresince salt okunur modda çalışacaktır. Sorun halinde kurum içi destek masası kullanılmalıdır.</p>`,
      ],
      pii: [],
    },
  ];
}

async function main() {
  ensureDir(STEP2_CORPUS_DIR);
  const specs = buildDatasetSpecs();
  const manifest = [];

  for (let i = 0; i < specs.length; i += 1) {
    const spec = specs[i];
    const html = wrapHtml(spec.title, spec.pages);
    const pdfPath = path.join(STEP2_CORPUS_DIR, `${spec.id}.pdf`);

    if (spec.isScanned) {
      const tmpDigital = path.join(STEP2_CORPUS_DIR, `_tmp_${spec.id}.pdf`);
      htmlToPdfWithChrome(html, tmpDigital);
      await convertPdfToScannedPdf(tmpDigital, pdfPath, spec.scanOpts);
      fs.rmSync(tmpDigital, { force: true });
    } else {
      htmlToPdfWithChrome(html, pdfPath);
    }

    const loaded = await PDFDocument.load(fs.readFileSync(pdfPath));
    const pageCount = loaded.getPageCount();
    manifest.push({
      id: spec.id,
      tier: spec.tier,
      isScanned: spec.isScanned,
      fileName: `${spec.id}.pdf`,
      pageCount,
      expectedPages: spec.expectedPages,
      piiCount: spec.pii.length,
      pii: spec.pii,
    });
    console.log(
      `[${i + 1}/${specs.length}] ${spec.id}.pdf (${spec.tier}, ${pageCount} sayfa, ${spec.pii.length} GT PII, scanned=${spec.isScanned})`
    );
  }

  const gtPath = path.join(STEP2_CORPUS_DIR, 'ground_truth.json');
  fs.writeFileSync(
    gtPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        totalDocuments: manifest.length,
        totalPages: manifest.reduce((s, d) => s + d.pageCount, 0),
        totalPiiEntities: manifest.reduce((s, d) => s + d.piiCount, 0),
        documents: manifest,
      },
      null,
      2
    ),
    'utf8'
  );
  console.log('\nAdım 2 derlemi hazır:', gtPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
