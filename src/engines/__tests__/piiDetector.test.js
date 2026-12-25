import { describe, expect, it } from 'vitest';
import {
  detectPiiInOcrResult,
  detectPiiInText,
  isValidCreditCard,
  isValidIban,
  isValidTckn,
  isValidTurkishVkn,
  maskPiiPreview,
} from '../piiDetector';

// Geçerli sentetik test verileri (gerçek kişiye ait değildir)
const VALID_TCKN = '10000000146';
const INVALID_TCKN_CHECKSUM = '10000000147';
const VALID_IBAN = 'TR33 0006 1005 1978 6457 8413 26';
const INVALID_IBAN = 'TR34 0006 1005 1978 6457 8413 26';
const VALID_VISA = '4242 4242 4242 4242';
const VALID_VKN = '1234567890';

// Geçerli VKN üretici (testin deterministik olması için)
function makeValidVkn(first9) {
  const d = Array.from(first9, Number);
  let total = 0;
  for (let i = 0; i < 9; i += 1) {
    const tmp = (d[i] + (9 - i)) % 10;
    const pow = (tmp * Math.pow(2, 9 - i)) % 9;
    total += tmp !== 0 && pow === 0 ? 9 : pow;
  }
  return `${first9}${(10 - (total % 10)) % 10}`;
}

describe('piiDetector (Zero-API Client-Side PII Detection)', () => {
  it('validates TCKN, IBAN, Credit Card (Luhn), and Turkish VKN checksums accurately', () => {
    expect(isValidTckn(VALID_TCKN)).toBe(true);
    expect(isValidTckn('100 000 001 46')).toBe(true);
    expect(isValidTckn(INVALID_TCKN_CHECKSUM)).toBe(false);
    expect(isValidTckn('01234567890')).toBe(false); // 0 ile başlayamaz

    expect(isValidIban(VALID_IBAN)).toBe(true);
    expect(isValidIban(INVALID_IBAN)).toBe(false);

    expect(isValidCreditCard(VALID_VISA)).toBe(true);
    expect(isValidCreditCard('4242 4242 4242 4243')).toBe(false); // Luhn hatalı
    expect(isValidCreditCard('8888 8888 8888 8880')).toBe(false); // Bilinmeyen kart öneki

    const validVkn = makeValidVkn('123456789');
    expect(isValidTurkishVkn(validVkn)).toBe(true);
    expect(isValidTurkishVkn(VALID_VKN)).toBe(validVkn === VALID_VKN);
  });

  it('detects structured Turkish PII while rejecting random product codes and invoice dates', () => {
    const validVkn = makeValidVkn('456789123');
    const docText = [
      'FATURA TARIHI: 06.12.2026',
      'URUN BARKODU: 86912345678', // Geçersiz TCKN checksum -> yakalanmamalı
      `Adı Soyadı: Ahmet Yılmaz`,
      `TCKN: ${VALID_TCKN}`,
      `Doğum Tarihi: 15.04.1995`,
      `VKN: ${validVkn}`,
      `IBAN: ${VALID_IBAN}`,
      `Telefon: +90 532 123 45 67`,
      `E-posta: ahmet.yilmaz@ornek.com.tr`,
      `Kart: ${VALID_VISA}`,
      `Adres: Atatürk Mah. 123. Sok. No:4 Çankaya/Ankara`,
    ].join('\n');

    const matches = detectPiiInText(docText, { includeContextual: true });
    const byCat = Object.fromEntries(matches.map((m) => [m.category, m]));

    expect(byCat.TCKN?.value).toBe(VALID_TCKN);
    expect(byCat.TCKN?.method).toBe('checksum');
    expect(byCat.IBAN?.value).toBe(VALID_IBAN);
    expect(byCat.CREDIT_CARD?.value).toBe(VALID_VISA);
    expect(byCat.PHONE?.value).toBe('+90 532 123 45 67');
    expect(byCat.EMAIL?.value).toBe('ahmet.yilmaz@ornek.com.tr');
    expect(byCat.VKN?.value).toBe(validVkn);
    expect(byCat.BIRTH_DATE?.value).toBe('15.04.1995');
    expect(byCat.PERSON?.value).toBe('Ahmet Yılmaz');
    expect(byCat.ADDRESS?.value).toContain('Atatürk Mah.');

    // Fatura tarihi (06.12.2026) ve ürün barkodu (86912345678) aşırı redaksiyon yaratmamalı
    expect(matches.some((m) => m.value.includes('06.12.2026'))).toBe(false);
    expect(matches.some((m) => m.value.includes('86912345678'))).toBe(false);

    // Katman B kapatıldığında yalnızca deterministik/regex katmanı çalışmalı
    const detOnly = detectPiiInText(docText, { includeContextual: false });
    expect(detOnly.some((m) => m.category === 'PERSON')).toBe(false);
    expect(detOnly.some((m) => m.category === 'ADDRESS')).toBe(false);
    expect(detOnly.some((m) => m.category === 'TCKN')).toBe(true);
    expect(detOnly.some((m) => m.category === 'IBAN')).toBe(true);
  });

  it('maps multi-token spaced IBAN and glued sub-word TCKN accurately to OCR bounding boxes', () => {
    const mockOcr = {
      pages: [
        {
          pageNumber: 1,
          width: 1000,
          height: 1400,
          lines: [
            {
              words: [
                // Yapışık token: "TCKN:10000000146" -> sadece sayısal kısım kırpılmalı
                { text: `TCKN:${VALID_TCKN}`, confidence: 95, bbox: { x0: 100, y0: 100, x1: 260, y1: 124 } },
              ],
            },
            {
              words: [
                // 7 ayrı OCR token'ına bölünmüş IBAN -> tek satır birleşik kutu olmalı
                { text: 'TR33', confidence: 96, bbox: { x0: 100, y0: 200, x1: 150, y1: 224 } },
                { text: '0006', confidence: 95, bbox: { x0: 160, y0: 200, x1: 210, y1: 224 } },
                { text: '1005', confidence: 94, bbox: { x0: 220, y0: 200, x1: 270, y1: 224 } },
                { text: '1978', confidence: 93, bbox: { x0: 280, y0: 200, x1: 330, y1: 224 } },
                { text: '6457', confidence: 95, bbox: { x0: 340, y0: 200, x1: 390, y1: 224 } },
                { text: '8413', confidence: 96, bbox: { x0: 400, y0: 200, x1: 450, y1: 224 } },
                { text: '26', confidence: 97, bbox: { x0: 460, y0: 200, x1: 490, y1: 224 } },
              ],
            },
          ],
        },
      ],
    };

    const res = detectPiiInOcrResult(mockOcr);
    expect(res.totalFindings).toBe(2);

    const tcknFinding = res.findings.find((f) => f.category === 'TCKN');
    expect(tcknFinding?.boxes).toHaveLength(1);
    // "TCKN:" (5/16 karakter) atlanarak x0 yaklaşık 150 civarından başlamalı, 100'den değil
    expect(tcknFinding.boxes[0].x0).toBeGreaterThan(140);
    expect(tcknFinding.boxes[0].x1).toBe(260);

    const ibanFinding = res.findings.find((f) => f.category === 'IBAN');
    expect(ibanFinding?.boxes).toHaveLength(1);
    expect(ibanFinding.boxes[0]).toEqual({ x0: 100, y0: 200, x1: 490, y1: 224 });

    expect(maskPiiPreview('ahmet@ornek.com', 'EMAIL')).toBe('ah***@ornek.com');
    expect(maskPiiPreview(VALID_TCKN, 'TCKN')).toBe('100***146');
  });

  it('detects parenthesized Turkish VKN labels while still validating checksum', () => {
    const text = [
      'Vergi Kimlik No (VKN): 1234567890',
      'Vergi No (VKN): 1234567890',
      '(V.K.N.): 1234567890',
      'Vergi Kimlik Numarası (VKN): 1234567890',
      'Vergi No (VKN): 1234567891', // geçersiz VKN checksum -> yakalanmamalı
    ].join('\n');

    const matches = detectPiiInText(text, { includeContextual: true });
    const vknMatches = matches.filter((m) => m.category === 'VKN');
    expect(vknMatches).toHaveLength(4);
    expect(vknMatches.every((m) => m.value === '1234567890')).toBe(true);
    expect(matches.some((m) => m.value === '1234567891')).toBe(false);
  });

  it('catches OCR-corrupted email @ symbols (contextual) and OCR-corrupted +90 phone prefixes', () => {
    const ocrText = [
      'E-posta: ayse.demir(Dornek.com.tr',
      'E-posta: zeynep.ozturkGtest.tr',
      'E-mail: mehmet.kaya(Okurum.org.tr',
      'Email: ali.veli©kurum.net',
      'Mail: fatma.canQdomain.io',
      'E-posta: Belirtilmedi',
      'E-posta: https://ornek.com',
      'Telefon: 4-90 532 456 78 90',
      'Tel: *90 542 321 98 76',
      'GSM: ±90 212 345 67 89',
      'Sabit: 490 532 111 22 33',
      'Test 90 532 999 88 77',
      'Barkod: 4901234567890',
    ].join('\n');

    const matches = detectPiiInText(ocrText, { includeContextual: true });
    const emails = matches.filter((m) => m.category === 'EMAIL').map((m) => m.value);
    const phones = matches.filter((m) => m.category === 'PHONE').map((m) => m.value);

    expect(emails).toEqual([
      'ayse.demir(Dornek.com.tr',
      'zeynep.ozturkGtest.tr',
      'mehmet.kaya(Okurum.org.tr',
      'ali.veli©kurum.net',
      'fatma.canQdomain.io',
    ]);

    expect(phones).toEqual([
      '4-90 532 456 78 90',
      '*90 542 321 98 76',
      '±90 212 345 67 89',
      '490 532 111 22 33',
      '90 532 999 88 77',
    ]);

    // Katman B kapatıldığında bağlamsal OCR e-posta kuralı devre dışı olmalı
    const detOnly = detectPiiInText(ocrText, { includeContextual: false });
    expect(detOnly.filter((m) => m.category === 'EMAIL')).toHaveLength(0);
    // OCR +90 telefon önekleri deterministik katmanda da tam kapsamalı
    expect(detOnly.filter((m) => m.category === 'PHONE')).toHaveLength(5);

    // '@' olmayan OCR e-postaları maskPiiPreview ile güvenli maskelenmeli
    expect(maskPiiPreview('ayse.demir(Dornek.com.tr', 'EMAIL')).toBe('ay***@ornek.com.tr');
    expect(maskPiiPreview('mehmet.kaya(Okurum.org.tr', 'EMAIL')).toBe('me***@kurum.org.tr');
    expect(maskPiiPreview('zeynep.ozturkGtest.tr', 'EMAIL')).toBe('ze***.tr');
  });

  it('produces zero false positives on clean Turkish technical documentation', () => {
    const cleanTechnicalText = [
      'WasmDoc — Projede Kullanılan Tüm Teknolojiler',
      'wasm-core-converter · Teknik Mimari ve Teknoloji Envanteri',
      'React (^19.2.4) & React DOM (^19.2.4) ile tarayıcı içi çevrimdışı belge işleme.',
      'OpenCV.js (Wasm SIMD), Tesseract.js v7 ve PDF.js v3 yerel olarak paketlenir.',
      'Sürüm 2.4.1 yayın tarihi: 08.12.2026. Örnek yapılandırma: 4-90 arası kalite değeri.',
      'Proje deposu: https://github.com/example/wasm-core-converter (MIT Lisansı).',
      'E-posta desteği sunucu gerektirmez; uygulama tamamen yerel çalışır.',
    ].join('\n');

    const matches = detectPiiInText(cleanTechnicalText, { includeContextual: true });
    expect(matches).toHaveLength(0);
  });

  it('detects Turkish role labels, unlabeled petition/email/signature persons, and Unicode street addresses without flagging organizations', () => {
    const text = [
      'Gönderen: Caner Aksoy <caner.aksoy@ornek.com>',
      'Alıcı: Kurumsal Destek Birimi (Örnek Lojistik A.Ş.)',
      'Hasta: Leyla Erdem',
      'Ben Tarık Güneş, 10000000146 kimlik numarası ile başvuruyorum.',
      'Yazışmaların Cumhuriyet Bulvarı No: 18/3 Konak, İzmir adresine iletilmesini rica ederim.',
      'Atatürk Üniversitesi Merkez Kampüsü yakınındaki şubeden teslim alınmıştır.',
      'Referans:',
      'Ozan Karaca (Proje Yöneticisi, Örnek Yazılım Ltd. Şti.) — İletişim: 0532 123 45 67',
      'Saygılarımla,',
      'Tarık Güneş',
    ].join('\n');

    const matches = detectPiiInText(text, { includeContextual: true });
    const persons = matches.filter((m) => m.category === 'PERSON').map((m) => m.value);
    const addresses = matches.filter((m) => m.category === 'ADDRESS').map((m) => m.value);

    expect(persons).toContain('Caner Aksoy');
    expect(persons).toContain('Leyla Erdem');
    expect(persons).toContain('Tarık Güneş');
    expect(persons).toContain('Ozan Karaca');
    expect(persons.some((p) => /Destek|Lojistik|Üniversite/i.test(p))).toBe(false);

    expect(addresses).toEqual(['Cumhuriyet Bulvarı No: 18/3 Konak, İzmir']);
  });

  it('handles lowercase petition sign-offs, heading-preceded reference lines, and OCR digit/symbol confusions with checksum guard', () => {
    const text = [
      'Gereğini bilgilerinize arz ederim.',
      '',
      '14.05.2026',
      'Deniz Karahan',
      '',
      'Referans',
      'Mert Yılmazer (Kıdemli Uzman, Örnek Teknoloji) — İletişim: 0533 222 33 44',
      'E-posta: deniz.karahan&kurum.com.tr',
      'IBAN: TR33 OOO6 1005 1978 6457 8413 26',
      'IBAN Hatali: TR34 OOO6 1005 1978 6457 8413 26',
      'TCKN: 10000000l46',
      'TCKN Hatali: 10000000l47',
    ].join('\n');

    const matches = detectPiiInText(text, { includeContextual: true });
    const persons = matches.filter((m) => m.category === 'PERSON').map((m) => m.value);
    const emails = matches.filter((m) => m.category === 'EMAIL').map((m) => m.value);
    const ibans = matches.filter((m) => m.category === 'IBAN').map((m) => m.value);
    const tckns = matches.filter((m) => m.category === 'TCKN').map((m) => m.value);

    expect(persons).toContain('Deniz Karahan');
    expect(persons).toContain('Mert Yılmazer');
    expect(emails).toEqual(['deniz.karahan&kurum.com.tr']);
    expect(maskPiiPreview('deniz.karahan&kurum.com.tr', 'EMAIL')).toBe('de***@kurum.com.tr');
    expect(ibans).toEqual(['TR33 OOO6 1005 1978 6457 8413 26']);
    expect(tckns).toEqual(['10000000l46']);
  });

  it('catches unlabeled, angle-bracket, and OCR-spaced emails with exact offsets while rejecting CamelCase domains', () => {
    const text = [
      'Bize kerem.yalcin&deneme.org veya kerem.yalcin©deneme.org adresinden ulaşabilirsiniz.',
      'Gönderen: Murat Yıldırım <murat.yildirimGticaret-ornek.com.tr>',
      'E-posta: elif. arslan©kurumsal-ornek.com',
      'İletişim için ahmet.yilmazQornek-posta.com.tr kullanılabilir.',
      'Web siteleri: BILGIsistemleri.com, ABCGlobal.com, OpenData.org, TeknolojiGrubu.com.tr, www.ornek.com, https://ornek.org',
    ].join('\n');

    const matches = detectPiiInText(text, { includeContextual: true });
    const emails = matches.filter((m) => m.category === 'EMAIL');

    expect(emails.map((e) => e.value)).toEqual([
      'kerem.yalcin&deneme.org',
      'kerem.yalcin©deneme.org',
      'murat.yildirimGticaret-ornek.com.tr',
      'elif. arslan©kurumsal-ornek.com',
      'ahmet.yilmazQornek-posta.com.tr',
    ]);

    // Her eşleşmede start/end ofsetleri özgün dizgeyle birebir örtüşmeli
    for (const em of emails) {
      expect(text.slice(em.start, em.end)).toBe(em.value);
    }

    // CamelCase kurum/alan adları ve web URL'leri yanlış pozitif üretmemeli
    const fpDomains = ['BILGIsistemleri.com', 'ABCGlobal.com', 'OpenData.org', 'TeknolojiGrubu.com.tr', 'www.ornek.com'];
    for (const dom of fpDomains) {
      expect(emails.some((e) => e.value.includes(dom))).toBe(false);
    }

    // Parçalanmış OCR token'larında tüm kutular baştan sona (.com dahil) kapsanmalı
    const splitOcr = {
      pages: [
        {
          pageNumber: 1,
          width: 800,
          height: 600,
          lines: [
            {
              words: [
                { text: 'E-posta:', confidence: 92, bbox: { x0: 20, y0: 50, x1: 95, y1: 74 } },
                { text: 'elif.', confidence: 70, bbox: { x0: 100, y0: 50, x1: 140, y1: 74 } },
                { text: 'arslan', confidence: 65, bbox: { x0: 145, y0: 50, x1: 205, y1: 74 } },
                { text: '©', confidence: 40, bbox: { x0: 210, y0: 50, x1: 226, y1: 74 } },
                { text: 'kurumsal-ornek', confidence: 60, bbox: { x0: 230, y0: 50, x1: 380, y1: 74 } },
                { text: '.com', confidence: 68, bbox: { x0: 384, y0: 50, x1: 430, y1: 74 } },
              ],
            },
          ],
        },
      ],
    };
    const res = detectPiiInOcrResult(splitOcr, { includeContextual: true });
    const emailFinding = res.findings.find((f) => f.category === 'EMAIL');
    expect(emailFinding).toBeTruthy();
    expect(emailFinding.boxes).toHaveLength(1);
    expect(emailFinding.boxes[0]).toEqual({ x0: 100, y0: 50, x1: 430, y1: 74 });
  });

  it('handles two-column person boundaries, preserves address sub-labels, extends multiline addresses geometrically, and propagates confirmed persons', () => {
    // B1: Kişi adında iki sütunlu satır birleşmesi ("Ekstre Referans:") kesilmeli
    const personText = 'Müşteri Adı: Zeynep Kılıç Ekstre Referans: 80491234560';
    const personMatches = detectPiiInText(personText, { includeContextual: true });
    expect(personMatches.filter((m) => m.category === 'PERSON').map((m) => m.value)).toEqual([
      'Zeynep Kılıç',
    ]);

    // B1: Adres alt-etiketleri (No:, Kat:, Daire:) korunmalı, adres dışı alan ("Müşteri No:") kesilmeli
    const addrSubLabelText = 'Adres: Atatürk Mahallesi No: 12 Kat: 3 Daire: 5';
    const addrSubMatches = detectPiiInText(addrSubLabelText, { includeContextual: true });
    expect(addrSubMatches.filter((m) => m.category === 'ADDRESS').map((m) => m.value)).toEqual([
      'Atatürk Mahallesi No: 12 Kat: 3 Daire: 5',
    ]);

    // B2 (metin): Tek sütunlu 2 satırlı adresin 2. satırı da kapsanmalı
    const multiLineAddr = 'Adres: Gül Sokak No: 12\nKat: 3 Daire: 6 Çankaya/Ankara\nTelefon: 0532 111 22 33';
    const mlMatches = detectPiiInText(multiLineAddr, { includeContextual: true });
    const mlAddr = mlMatches.find((m) => m.category === 'ADDRESS');
    expect(mlAddr?.value).toBe('Gül Sokak No: 12\nKat: 3 Daire: 6 Çankaya/Ankara');
    expect(multiLineAddr.slice(mlAddr.start, mlAddr.end)).toBe(mlAddr.value);

    // B2 (geometrik bbox): İki sütunlu formda sol sütundaki 3 adres satırı yakalanmalı, sağ sütun dokunulmamalı
    const twoColOcr = {
      pages: [
        {
          pageNumber: 1,
          width: 1000,
          height: 800,
          lines: [
            {
              words: [
                { text: 'Müşteri', confidence: 95, bbox: { x0: 40, y0: 40, x1: 110, y1: 60 } },
                { text: 'Adı:', confidence: 95, bbox: { x0: 115, y0: 40, x1: 155, y1: 60 } },
                { text: 'Emre', confidence: 95, bbox: { x0: 165, y0: 40, x1: 215, y1: 60 } },
                { text: 'Kılıç', confidence: 95, bbox: { x0: 222, y0: 40, x1: 270, y1: 60 } },
              ],
            },
            {
              words: [
                { text: 'Adres:', confidence: 95, bbox: { x0: 40, y0: 100, x1: 95, y1: 120 } },
                { text: 'Atatürk', confidence: 95, bbox: { x0: 105, y0: 100, x1: 175, y1: 120 } },
                { text: 'Mahallesi', confidence: 95, bbox: { x0: 182, y0: 100, x1: 270, y1: 120 } },
                { text: 'Müşteri', confidence: 95, bbox: { x0: 560, y0: 100, x1: 630, y1: 120 } },
                { text: 'No:', confidence: 95, bbox: { x0: 636, y0: 100, x1: 668, y1: 120 } },
                { text: '58241', confidence: 95, bbox: { x0: 675, y0: 100, x1: 735, y1: 120 } },
              ],
            },
            {
              words: [
                { text: 'Gül', confidence: 95, bbox: { x0: 105, y0: 128, x1: 140, y1: 148 } },
                { text: 'Sokak', confidence: 95, bbox: { x0: 148, y0: 128, x1: 205, y1: 148 } },
                { text: 'No:', confidence: 95, bbox: { x0: 212, y0: 128, x1: 242, y1: 148 } },
                { text: '12', confidence: 95, bbox: { x0: 248, y0: 128, x1: 272, y1: 148 } },
                { text: 'Ekstre', confidence: 95, bbox: { x0: 560, y0: 128, x1: 620, y1: 148 } },
                { text: 'No:', confidence: 95, bbox: { x0: 626, y0: 128, x1: 658, y1: 148 } },
                { text: '123456', confidence: 95, bbox: { x0: 665, y0: 128, x1: 735, y1: 148 } },
              ],
            },
            {
              words: [
                { text: 'Çankaya', confidence: 95, bbox: { x0: 105, y0: 156, x1: 185, y1: 176 } },
                { text: '/', confidence: 95, bbox: { x0: 190, y0: 156, x1: 200, y1: 176 } },
                { text: 'Ankara', confidence: 95, bbox: { x0: 206, y0: 156, x1: 275, y1: 176 } },
                { text: 'Tarih:', confidence: 95, bbox: { x0: 560, y0: 156, x1: 615, y1: 176 } },
                { text: '12.05.2026', confidence: 95, bbox: { x0: 622, y0: 156, x1: 730, y1: 176 } },
              ],
            },
          ],
        },
        {
          pageNumber: 2,
          width: 1000,
          height: 800,
          lines: [
            {
              words: [
                // Etiketsiz 2. geçiş -> belge-geneli doğrulanan PERSON yayılımı ile yakalanmalı
                { text: 'İşbu', confidence: 95, bbox: { x0: 40, y0: 80, x1: 80, y1: 100 } },
                { text: 'dilekçe', confidence: 95, bbox: { x0: 88, y0: 80, x1: 150, y1: 100 } },
                { text: 'Emre', confidence: 95, bbox: { x0: 158, y0: 80, x1: 210, y1: 100 } },
                { text: 'Kılıç', confidence: 95, bbox: { x0: 218, y0: 80, x1: 266, y1: 100 } },
                { text: 'tarafından', confidence: 95, bbox: { x0: 274, y0: 80, x1: 365, y1: 100 } },
                { text: 'sunulmuştur.', confidence: 95, bbox: { x0: 372, y0: 80, x1: 490, y1: 100 } },
              ],
            },
          ],
        },
      ],
    };

    const ocrRes = detectPiiInOcrResult(twoColOcr, { includeContextual: true });
    const addrFinding = ocrRes.findings.find((f) => f.category === 'ADDRESS');
    expect(addrFinding).toBeTruthy();
    expect(addrFinding.boxes).toHaveLength(3);
    // Sağ sütun (x >= 560) kesinlikle karartma kutularına girmemeli
    expect(addrFinding.boxes.every((b) => b.x1 < 400)).toBe(true);
    expect(addrFinding.value).toContain('Atatürk Mahallesi');
    expect(addrFinding.value).toContain('Gül Sokak No: 12');
    expect(addrFinding.value).toContain('Çankaya / Ankara');

    // Sayfa 1 ve Sayfa 2'deki her iki "Emre Kılıç" geçişi de yakalanmalı
    const personFindings = ocrRes.findings.filter((f) => f.category === 'PERSON');
    expect(personFindings).toHaveLength(2);
    expect(personFindings.map((p) => p.pageNumber).sort()).toEqual([1, 2]);
  });

  it.each([
    ['E-posta: elif. arslan@example.com', 'EMAIL', 'elif. arslan@example.com'],
    ['Mail: ada. deniz. kaya@ornek.com.tr', 'EMAIL', 'ada. deniz. kaya@ornek.com.tr'],
    ['Müşteri Adı: Zeynep Kılıç Ödeme Tarihi: 12.03.2026', 'PERSON', 'Zeynep Kılıç'],
    ['Müşteri Adı: Ali Veli Ödeme Tarihi: 12.03.2026', 'PERSON', 'Ali Veli'],
    ['Ad Soyad: Ali Can Aksoy Başvuru Tarihi: 01.01.2026', 'PERSON', 'Ali Can Aksoy'],
    ['Ad Soyad: Seda Akın Evrak Kodu: 12', 'PERSON', 'Seda Akın'],
  ])('preserves full text and both edges of OCR boxes for %s', (text, category, value) => {
    const words = text.split(' ').map((text, i) => ({
      text, bbox: { x0: i * 100, x1: i * 100 + 96, y0: 10, y1: 30 },
    }));
    const first = text.slice(0, text.indexOf(value)).trim().split(' ').length;
    const last = first + value.split(' ').length - 1;
    const match = detectPiiInOcrResult({pages:[{words}]}).findings.find(f => f.category === category);
    expect(match?.value).toBe(value);
    expect(match.boxes[0].x0).toBe(words[first].bbox.x0);
    expect(match.boxes.at(-1).x1).toBe(words[last].bbox.x1);
  });

  it('rejects embedded web addresses without absorbing adjacent sentences', () => {
    const text = 'Mail: Bilgi için www.ornek.com\nBitti. arslan@example.com';
    expect(detectPiiInText(text).filter(f=>f.category==='EMAIL').map(f=>f.value))
      .toEqual(['arslan@example.com']);
  });

  it('M1: rejects empty-form placeholders and extracts newline-safe full addresses without absorbing labels', () => {
    const emptyForm = [
      'Adı Soyadı: ............................................................',
      'T.C. Kimlik No: ............................................................',
      'Açık Adres: ............................................................',
      'Adı Soyadı: ____________________________',
      'E-posta: Belirtilmedi',
      'Adres: Yok',
      'Doğum Tarihi: GG.AA.YYYY',
      'IBAN: TR__ ____ ____ ____ ____ ____ __',
    ].join('\n');
    expect(detectPiiInText(emptyForm, { includeContextual: true })).toHaveLength(0);

    const stackedAddr = [
      'AÇIK ADRES',
      'Cumhuriyet Mahallesi Mithatpaşa Caddesi No: 112',
      'Kat: 4 Daire: 12 13248 Tepebaşı / Eskişehir',
      '2. ÖDEME VE REFERANS BİLGİLERİ',
    ].join('\n');
    const stackedMatches = detectPiiInText(stackedAddr, { includeContextual: true });
    const sAddr = stackedMatches.filter((m) => m.category === 'ADDRESS').map((m) => m.value);
    expect(sAddr).toEqual([
      'Cumhuriyet Mahallesi Mithatpaşa Caddesi No: 112\nKat: 4 Daire: 12 13248 Tepebaşı / Eskişehir',
    ]);

    const tableAddr = 'Tebligat Adresi Göztepe Mah. Lale Caddesi No: 97/20 Şişli, İstanbul';
    const tMatches = detectPiiInText(tableAddr, { includeContextual: true });
    expect(tMatches.filter((m) => m.category === 'ADDRESS').map((m) => m.value)).toEqual([
      'Göztepe Mah. Lale Caddesi No: 97/20 Şişli, İstanbul',
    ]);

    // Karşı örnekler
    const decoyText = 'Atatürk Üniversitesi Merkez Kampüsü\nE-posta: https://ornek.com';
    expect(detectPiiInText(decoyText, { includeContextual: true })).toHaveLength(0);
  });

  it('M2: propagates Turkish ALL-CAPS/mixed-case PERSON across pages without stealing lowercase email fragments', () => {
    const mkLine = (text, y) => ({
      words: text.split(' ').map((w, i) => ({
        text: w,
        confidence: 95,
        bbox: { x0: 40 + i * 110, y0: y, x1: 40 + i * 110 + 100, y1: y + 20 },
      })),
    });

    const doc = {
      pages: [
        {
          pageNumber: 1,
          width: 1200,
          height: 800,
          lines: [
            mkLine('1. Taraf Adı Soyadı: İNCİ OCAK', 40),
            mkLine('2. Taraf Adı Soyadı: HATİCE UYSAL', 80),
            mkLine('3. Taraf Adı Soyadı: IŞIK DEMİR', 120),
            mkLine('Aylık bedel İnci Ocak tarafından ödenir.', 160),
            mkLine('Alıcı: Meryem Ocak', 200),
            mkLine('E-posta: meryem ocak test-hizmet org', 240),
            mkLine('Müşteri: Örnek Yazılım A.Ş.', 280),
          ],
        },
        {
          pageNumber: 2,
          width: 1200,
          height: 800,
          lines: [
            mkLine('İmza: Hatice Uysal ve Işık Demir', 40),
            mkLine('Bildirim için İnci Ocak onay verdi.', 80),
          ],
        },
      ],
    };

    const res = detectPiiInOcrResult(doc, { includeContextual: true });
    const persons = res.findings.filter((f) => f.category === 'PERSON').map((f) => f.value);

    expect(persons).toContain('İNCİ OCAK');
    expect(persons).toContain('HATİCE UYSAL');
    expect(persons).toContain('IŞIK DEMİR');
    expect(persons.filter((p) => p === 'İnci Ocak')).toHaveLength(2);
    expect(persons).toContain('Hatice Uysal');
    expect(persons).toContain('Işık Demir');
    expect(persons).toContain('Meryem Ocak');
    // Küçük harfli e-posta yerel parçası PERSON olarak çalınmamalı
    expect(persons).not.toContain('meryem ocak');
    // Kurum adı yayılmamalı
    expect(persons.some((p) => /Yazılım|Örnek/i.test(p))).toBe(false);
  });

  it('M3: detects post-value birth date and spatial KV tables, stacked forms, and multi-row roster columns without flagging decoys', () => {
    // 1) Değer-sonrası doğum tarihi
    const letter = 'Sayın Şule Akbaş, 15.06.1963 doğum tarihli hasta olarak 01.07.2025 tarihinde değerlendirildi.';
    const letterMatches = detectPiiInText(letter, { includeContextual: true });
    expect(letterMatches.filter((m) => m.category === 'BIRTH_DATE').map((m) => m.value)).toEqual(['15.06.1963']);

    const w = (text, x0, y0, x1, y1) => ({ text, confidence: 95, bbox: { x0, y0, x1, y1 } });

    // 2) İki noktasız 2 sütunlu KV tablo
    const kvTable = {
      pages: [
        {
          pageNumber: 1,
          width: 1200,
          height: 800,
          lines: [
            { words: [w('Başvuran', 90, 100, 170, 120), w('Adı', 176, 100, 206, 120), w('Soyadı', 212, 100, 276, 120), w('Meryem', 450, 100, 520, 120), w('Akbaş', 526, 100, 586, 120)] },
            { words: [w('Poliçe', 90, 150, 150, 170), w('Referans', 156, 150, 236, 170), w('Kodu', 242, 150, 292, 170), w('10159632658', 450, 150, 570, 170)] },
            { words: [w('Düzenleme', 90, 200, 185, 220), w('Tarihi', 191, 200, 245, 220), w('20.05.2025', 450, 200, 560, 220)] },
          ],
        },
      ],
    };
    const kvRes = detectPiiInOcrResult(kvTable, { includeContextual: true });
    expect(kvRes.findings.filter((f) => f.category === 'PERSON').map((f) => f.value)).toEqual(['Meryem Akbaş']);
    expect(kvRes.findings.filter((f) => f.category === 'BIRTH_DATE')).toHaveLength(0);
    expect(kvRes.findings.filter((f) => f.category === 'TCKN')).toHaveLength(0);

    // 3) Üst-etiket / alt-değer 2 sütunlu kutulu form + boş yer tutucu karşı örneği
    const stackedForm = {
      pages: [
        {
          pageNumber: 1,
          width: 1200,
          height: 800,
          lines: [
            { words: [w('AD', 90, 100, 118, 116), w('SOYAD', 124, 100, 184, 116), w('T.C.', 640, 100, 672, 116), w('KİMLİK', 678, 100, 740, 116), w('NUMARASI', 746, 100, 840, 116)] },
            { words: [w('Leyla', 90, 128, 145, 148), w('Demirel', 151, 128, 225, 148), w('10000000146', 640, 128, 770, 148)] },
            { words: [w('DOĞUM', 90, 190, 160, 206), w('TARİHİ', 166, 190, 228, 206), w('BAŞVURU', 640, 190, 725, 206), w('TARİHİ', 731, 190, 795, 206)] },
            { words: [w('15.09.1985', 90, 218, 195, 238), w('10.06.2025', 640, 218, 745, 238)] },
            { words: [w('AD', 90, 280, 118, 296), w('SOYAD', 124, 280, 184, 296)] },
            { words: [w('....................', 90, 308, 250, 326)] },
          ],
        },
      ],
    };
    const stRes = detectPiiInOcrResult(stackedForm, { includeContextual: true });
    expect(stRes.findings.filter((f) => f.category === 'PERSON').map((f) => f.value)).toEqual(['Leyla Demirel']);
    expect(stRes.findings.filter((f) => f.category === 'BIRTH_DATE').map((f) => f.value)).toEqual(['15.09.1985']);

    // 4) Çok satırlı sütun başlıklı çizelge
    const rosterTable = {
      pages: [
        {
          pageNumber: 1,
          width: 1200,
          height: 800,
          lines: [
            { words: [w('Ad', 80, 100, 104, 118), w('Soyad', 110, 100, 165, 118), w('T.C.', 310, 100, 342, 118), w('Kimlik', 348, 100, 405, 118), w('No', 411, 100, 436, 118), w('D.', 1020, 100, 1038, 118), w('Tarihi', 1044, 100, 1100, 118)] },
            { words: [w('Çiğdem', 80, 150, 150, 168), w('Özcan', 156, 150, 214, 168), w('10000000146', 310, 150, 430, 168), w('04.10.1968', 1020, 150, 1120, 168)] },
            { words: [w('Tarik', 80, 200, 128, 218), w('İnce', 134, 200, 174, 218), w('10000000146', 310, 200, 430, 218), w('03.11.1969', 1020, 200, 1120, 218)] },
            { words: [w('TOPLAM', 80, 250, 155, 268), w('—', 310, 250, 330, 268), w('20.05.2026', 1020, 250, 1120, 268)] },
          ],
        },
      ],
    };
    const rRes = detectPiiInOcrResult(rosterTable, { includeContextual: true });
    expect(rRes.findings.filter((f) => f.category === 'PERSON').map((f) => f.value)).toEqual(['Çiğdem Özcan', 'Tarik İnce']);
    expect(rRes.findings.filter((f) => f.category === 'BIRTH_DATE').map((f) => f.value)).toEqual(['04.10.1968', '03.11.1969']);
  });

  it('M4: catches OCR-corrupted Turkish email @ glyphs, phone formats, and checksum-guarded VKN while rejecting decoys', () => {
    const validVkn = makeValidVkn('415152192');
    const invalidVkn = '4151521924';
    const text = [
      'leyla.demirelÖdev-ornek.com.tr',
      'sule.akbas(Ödev-ornek.com.tr',
      'sami. bayram (İsentetik-iletisim.net.tr',
      'zumrut erol(2ornek-katalog.com',
      'cigdem ozcan(ornek-katalog.com',
      'nazan. vural26€)deneme-posta.org.tr',
      'E-posta: betul vural(Ddev-ornek.comtr',
      'E-posta: meryem ocak test-hizmet org',
      'Tel1: O (532) 992 51 65',
      'Tel2: (532) 348 43 34',
      'Tel3: 0 (532)466 5211',
      'Tel4: 490 534 82047 76',
      `VEN: ${validVkn}`,
      `VEN: ${invalidVkn}`,
      // Karşı örnekler
      'Web: BILGIsistemleri.com, OpenPortal.org, ABCTeknoloji.com.tr',
      'Link: www.ornek-platform.com https://destek.sentetik-kurum.org',
      'E-posta: Belirtilmedi',
      'E-posta: Bilgi için portal.org',
      'Sipariş No: 7615398860 | Çağrı Merkezi: 0850 245 00 11 | Kısa Hat: 444 0 512',
    ].join('\n');

    const matches = detectPiiInText(text, { includeContextual: true });
    const emails = matches.filter((m) => m.category === 'EMAIL').map((m) => m.value);
    const phones = matches.filter((m) => m.category === 'PHONE').map((m) => m.value);
    const vkns = matches.filter((m) => m.category === 'VKN').map((m) => m.value);

    expect(emails).toContain('leyla.demirelÖdev-ornek.com.tr');
    expect(emails).toContain('sule.akbas(Ödev-ornek.com.tr');
    expect(emails.some((e) => e.includes('sami.') && e.includes('sentetik-iletisim.net.tr'))).toBe(true);
    expect(emails.some((e) => e.includes('zumrut') && e.includes('ornek-katalog.com'))).toBe(true);
    expect(emails.some((e) => e.includes('cigdem') && e.includes('ornek-katalog.com'))).toBe(true);
    expect(emails.some((e) => e.includes('vural26') && e.includes('deneme-posta.org.tr'))).toBe(true);
    expect(emails.some((e) => e.includes('betul') && e.includes('dev-ornek.comtr'))).toBe(true);
    expect(emails.some((e) => e.includes('meryem') && e.includes('test-hizmet org'))).toBe(true);
    expect(emails.some((e) => /BILGIsistemleri|OpenPortal|ABCTeknoloji|www\.|https:|Belirtilmedi|Bilgi/i.test(e))).toBe(false);

    expect(phones).toEqual([
      'O (532) 992 51 65',
      '(532) 348 43 34',
      '0 (532)466 5211',
      '490 534 82047 76',
    ]);
    expect(vkns).toEqual([validVkn]);
  });

  it('2b-1: does not cross newline on empty address or person labels', () => {
    const emptyForm = [
      'Açık Adres:',
      'IBAN (TR',
      'Kredi Kartı Son 4 Hane:',
      'Adı Soyadı:',
      'T.C. Kimlik No:',
    ].join('\n');

    expect(detectPiiInText(emptyForm, { includeContextual: true })).toHaveLength(0);
  });

  it('2b-2: does not treat next horizontal KV row label as stacked ADDRESS value', () => {
    const w = (text, x0, y0, x1, y1) => ({ text, confidence: 95, bbox: { x0, y0, x1, y1 } });
    const kvDoc = {
      pages: [
        {
          pageNumber: 1,
          width: 1200,
          height: 800,
          lines: [
            {
              words: [
                w('Tebligat', 90, 100, 165, 120),
                w('Adresi', 171, 100, 232, 120),
                w('Göztepe', 420, 100, 495, 120),
                w('Mah.', 501, 100, 545, 120),
                w('Lale', 551, 100, 592, 120),
                w('Caddesi', 598, 100, 670, 120),
                w('No:', 676, 100, 708, 120),
                w('97/20', 714, 100, 768, 120),
                w('Şişli,', 774, 100, 822, 120),
                w('İstanbul', 828, 100, 902, 120),
              ],
            },
            {
              words: [
                w('Poliçe', 90, 140, 148, 160),
                w('Referans', 154, 140, 234, 160),
                w('Kodu', 240, 140, 290, 160),
                w('10159632658', 420, 140, 540, 160),
              ],
            },
          ],
        },
      ],
    };

    const res = detectPiiInOcrResult(kvDoc, { includeContextual: true });
    const addresses = res.findings.filter((f) => f.category === 'ADDRESS').map((f) => f.value);
    expect(addresses).toEqual(['Göztepe Mah. Lale Caddesi No: 97/20 Şişli, İstanbul']);
    expect(addresses.some((a) => /Poliçe|Referans|Kodu/i.test(a))).toBe(false);
  });

  it('2b-3: captures wrapped neighborhood word before Mah. and stops before Protokol/Laboratuvar continuation', () => {
    const text =
      'Sayın Hasta, ikamet ettiği Göztepe\nMah. Menekşe Sokak No: 68/11 Yıldırım, Bursa\nProtokol No: 30675300060 — Laboratuvar Barkod: 9294606502. Sistem bilgisi: OpenPortal.org.';
    const matches = detectPiiInText(text, { includeContextual: true });
    const addresses = matches.filter((m) => m.category === 'ADDRESS').map((m) => m.value);
    expect(addresses).toEqual(['Göztepe\nMah. Menekşe Sokak No: 68/11 Yıldırım, Bursa']);
  });

  it('2b-4: filters Turkish uppercase heading/institution phrases via Turkish-folded non-person check', () => {
    const w = (text, x0, y0, x1, y1) => ({ text, confidence: 95, bbox: { x0, y0, x1, y1 } });
    const doc = {
      pages: [
        {
          pageNumber: 1,
          width: 1200,
          height: 800,
          lines: [
            { words: [w('Ad', 90, 100, 114, 118), w('Soyad', 120, 100, 175, 118), w('T.C.', 360, 100, 392, 118), w('Kimlik', 398, 100, 456, 118), w('No', 462, 100, 488, 118)] },
            { words: [w('Necati', 90, 130, 150, 148), w('Nacar', 156, 130, 212, 148), w('10000000146', 360, 130, 480, 148)] },
            { words: [w('PERSONEL', 90, 160, 190, 178), w('LİSTESİ', 196, 160, 270, 178), w('TABLOSU', 276, 160, 360, 178)] },
            { words: [w('İZMİR', 90, 190, 148, 208), w('İL', 154, 190, 176, 208), w('SAĞLIK', 182, 190, 256, 208)] },
          ],
        },
      ],
    };

    const res = detectPiiInOcrResult(doc, { includeContextual: true });
    const persons = res.findings.filter((f) => f.category === 'PERSON').map((f) => f.value);
    expect(persons).toEqual(['Necati Nacar']);

    // Also test direct label path
    expect(
      detectPiiInText('Kurum: İZMİR İL SAĞLIK\nPersonel: PERSONEL LİSTESİ TABLOSU', { includeContextual: true })
        .filter((m) => m.category === 'PERSON')
    ).toHaveLength(0);
  });

  it('2b-5: does not treat empty parenthesized field label prompt like "IBAN (TR" as stacked ADDRESS value', () => {
    const w = (text, x0, y0, x1, y1) => ({ text, confidence: 95, bbox: { x0, y0, x1, y1 } });
    const doc = {
      pages: [
        {
          pageNumber: 1,
          width: 1200,
          height: 800,
          lines: [
            { words: [w('Açık', 90, 100, 130, 118), w('Adres', 136, 100, 188, 118)] },
            { words: [w('IBAN', 90, 130, 140, 148), w('(TR', 146, 130, 180, 148)] },
            { words: [w('Telefon', 90, 170, 160, 188)] },
            { words: [w('E-posta', 90, 200, 160, 218), w('(kurumsal)', 166, 200, 260, 218)] },
          ],
        },
      ],
    };

    const res = detectPiiInOcrResult(doc, { includeContextual: true });
    expect(res.findings).toHaveLength(0);
  });
});
