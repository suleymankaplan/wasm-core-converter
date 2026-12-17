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
});
