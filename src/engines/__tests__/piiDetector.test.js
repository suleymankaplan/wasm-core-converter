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
});
