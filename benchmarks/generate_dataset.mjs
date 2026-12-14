#!/usr/bin/env node
/**
 * Faz 6 — Deterministik Sentetik KVKK Kıyaslama Veri Seti Üreticisi.
 *
 * 6 sınıfta toplam 25 sentetik test dosyası + tam doğruluk (ground-truth) manifesti üretir:
 *  - Class A (8 JPG): Perspektif eğik, gölgeli, gerçek ikili EXIF+GPS (R3) KVKK belgeleri
 *  - Class B (4 PNG): Yatay eğik kimlik kartı (1,586:1 oran, koyu renkli başlık şeritli)
 *  - Class C (4 PDF): Çok sayfalı dijital PDF (/Info + XMP + 2-3x %%EOF artımlı katman)
 *  - Class D (4 PDF): Çok sayfalı görsel-tabanlı (metin katmansız) PDF (/ObjStm sıkıştırılmış /Info)
 *  - Class E (4 doc): Sıfır-PII negatif kontrol belgeleri (2 WebP + 2 dijital PDF)
 *  - Class F (1 MP4): Üst verili sentetik video (Native FFmpeg vs FFmpeg.wasm kıyaslaması için)
 *
 * Hiçbir gerçek kişisel veri içermez; tüm TCKN/IBAN/VKN/Luhn değerleri algoritmik olarak üretilir.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  isValidCreditCard,
  isValidIban,
  isValidTckn,
  isValidTurkishVkn,
} from '../src/engines/piiDetector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUT_DIR = path.join(__dirname, 'dataset');

// Deterministik algoritmik üreticiler (gerçek kişi/kurum verisi içermez)
function makeValidTckn(seed9) {
  const s = String(seed9).padStart(9, '1').slice(0, 9);
  const d = Array.from(s, Number);
  if (d[0] === 0) d[0] = 1;
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = (d.reduce((a, b) => a + b, 0) + d10) % 10;
  const tckn = [...d, d10, d11].join('');
  if (!isValidTckn(tckn)) throw new Error(`Invalid TCKN generated: ${tckn}`);
  return tckn;
}

function makeValidVkn(seed9) {
  const s = String(seed9).padStart(9, '1').slice(0, 9);
  const d = Array.from(s, Number);
  let total = 0;
  for (let i = 0; i < 9; i += 1) {
    const tmp = (d[i] + (9 - i)) % 10;
    const pow = (tmp * Math.pow(2, 9 - i)) % 9;
    total += tmp !== 0 && pow === 0 ? 9 : pow;
  }
  const check = (10 - (total % 10)) % 10;
  const vkn = [...d, check].join('');
  if (!isValidTurkishVkn(vkn)) throw new Error(`Invalid VKN generated: ${vkn}`);
  return vkn;
}

function makeValidTrIban(bban22) {
  const bban = String(bban22).replace(/\D/g, '').padEnd(22, '0').slice(0, 22);
  // TR00 + bban -> rearranged: bban + 2927 + 00
  const rearranged = `${bban}292700`;
  let rem = 0;
  for (const ch of rearranged) {
    rem = (rem * 10 + Number(ch)) % 97;
  }
  const check = String(98 - rem).padStart(2, '0');
  const raw = `TR${check}${bban}`;
  if (!isValidIban(raw)) throw new Error(`Invalid IBAN generated: ${raw}`);
  return `${raw.slice(0, 4)} ${raw.slice(4, 8)} ${raw.slice(8, 12)} ${raw.slice(12, 16)} ${raw.slice(16, 20)} ${raw.slice(20, 24)} ${raw.slice(24)}`;
}

function makeValidLuhnCard(prefix15) {
  const base = String(prefix15).replace(/\D/g, '').slice(0, 15);
  let sum = 0;
  let shouldDouble = true; // last digit (check) will be non-doubled
  for (let i = base.length - 1; i >= 0; i -= 1) {
    let n = Number(base[i]);
    if (shouldDouble) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    shouldDouble = !shouldDouble;
  }
  const check = (10 - (sum % 10)) % 10;
  const raw = `${base}${check}`;
  if (!isValidCreditCard(raw)) throw new Error(`Invalid card generated: ${raw}`);
  return `${raw.slice(0, 4)} ${raw.slice(4, 8)} ${raw.slice(8, 12)} ${raw.slice(12, 16)}`;
}

const SYNTHETIC_PROFILES = [
  {
    name: 'Ayşe Demir',
    asciiName: 'Ayse Demir',
    tckn: makeValidTckn('100000001'),
    vkn: makeValidVkn('123456789'),
    phone: '+90 532 456 78 90',
    email: 'ayse.demir@ornek.com.tr',
    iban: makeValidTrIban('0006100519786457841326'),
    card: makeValidLuhnCard('424242424242424'),
    birthDate: '14.05.1992',
    address: 'Atatürk Mah. Cumhuriyet Cad. No: 42 Çankaya / Ankara',
    asciiAddress: 'Ataturk Mah. Cumhuriyet Cad. No: 42 Cankaya / Ankara',
  },
  {
    name: 'Mehmet Kaya',
    asciiName: 'Mehmet Kaya',
    tckn: makeValidTckn('214365879'),
    vkn: makeValidVkn('234567891'),
    phone: '+90 533 987 65 43',
    email: 'mehmet.kaya@kurum.org.tr',
    iban: makeValidTrIban('0006200044123456789012'),
    card: makeValidLuhnCard('512345678901234'),
    birthDate: '22.11.1987',
    address: 'İnönü Mah. Bağdat Cad. No: 18 Kadıköy / İstanbul',
    asciiAddress: 'Inonu Mah. Bagdat Cad. No: 18 Kadikoy / Istanbul',
  },
  {
    name: 'Zeynep Öztürk',
    asciiName: 'Zeynep Ozturk',
    tckn: makeValidTckn('345678912'),
    vkn: makeValidVkn('345678912'),
    phone: '+90 542 321 98 76',
    email: 'zeynep.ozturk@test.com.tr',
    iban: makeValidTrIban('0001000234567890123456'),
    card: makeValidLuhnCard('453914880343646'),
    birthDate: '15.04.1996',
    address: 'Kültür Mah. Plevne Bulv. No: 9 Konak / İzmir',
    asciiAddress: 'Kultur Mah. Plevne Bulv. No: 9 Konak / Izmir',
  },
  {
    name: 'Ahmet Çelik',
    asciiName: 'Ahmet Celik',
    tckn: makeValidTckn('456789123'),
    vkn: makeValidVkn('456789123'),
    phone: '0555 612 34 89',
    email: 'ahmet.celik@sirket.net.tr',
    iban: makeValidTrIban('0001500158007294183210'),
    card: makeValidLuhnCard('521098765432109'),
    birthDate: '03.09.1984',
    address: 'Nilüfer Mah. Fatih Sultan Mehmet Bulv. No: 75 Nilüfer / Bursa',
    asciiAddress: 'Nilufer Mah. Fatih Sultan Mehmet Bulv. No: 75 Nilufer / Bursa',
  },
  {
    name: 'Fatma Şahin',
    asciiName: 'Fatma Sahin',
    tckn: makeValidTckn('567891234'),
    vkn: makeValidVkn('567891234'),
    phone: '+90 505 741 23 56',
    email: 'fatma.sahin@saglik.org.tr',
    iban: makeValidTrIban('0004600721888000112233'),
    card: makeValidLuhnCard('979212345678901'),
    birthDate: '19.02.1990',
    address: 'Fener Mah. Lara Cad. No: 114 Muratpaşa / Antalya',
    asciiAddress: 'Fener Mah. Lara Cad. No: 114 Muratpasa / Antalya',
  },
  {
    name: 'Mustafa Yıldız',
    asciiName: 'Mustafa Yildiz',
    tckn: makeValidTckn('678912345'),
    vkn: makeValidVkn('678912345'),
    phone: '0530 222 88 11',
    email: 'mustafa.yildiz@finans.com.tr',
    iban: makeValidTrIban('0006400000111222333444'),
    card: makeValidLuhnCard('411111111111111'),
    birthDate: '28.07.1981',
    address: 'Bahçelievler Mah. 7. Cad. No: 55 Çankaya / Ankara',
    asciiAddress: 'Bahcelievler Mah. 7. Cad. No: 55 Cankaya / Ankara',
  },
  {
    name: 'Elif Arslan',
    asciiName: 'Elif Arslan',
    tckn: makeValidTckn('789123456'),
    vkn: makeValidVkn('789123456'),
    phone: '+90 544 890 12 34',
    email: 'elif.arslan@universite.edu.tr',
    iban: makeValidTrIban('0003200000004567890123'),
    card: makeValidLuhnCard('542523343010990'),
    birthDate: '07.12.1998',
    address: 'Moda Mah. Bahariye Cad. No: 23 Kadıköy / İstanbul',
    asciiAddress: 'Moda Mah. Bahariye Cad. No: 23 Kadikoy / Istanbul',
  },
  {
    name: 'Emre Koç',
    asciiName: 'Emre Koc',
    tckn: makeValidTckn('891234567'),
    vkn: makeValidVkn('891234567'),
    phone: '+90 536 410 55 20',
    email: 'emre.koc@lojistik.com.tr',
    iban: makeValidTrIban('0001200919400005001234'),
    card: makeValidLuhnCard('401288888888188'),
    birthDate: '11.01.1994',
    address: 'Kızılay Mah. Gazi Mustafa Kemal Bulv. No: 31 Çankaya / Ankara',
    asciiAddress: 'Kizilay Mah. Gazi Mustafa Kemal Bulv. No: 31 Cankaya / Ankara',
  },
];

const DOC_TITLES_A = [
  'KVKK HİZMET SÖZLEŞMESİ VE KİŞİSEL VERİ FORMU',
  'BANKA HAVALE VE ÖDEME TALİMAT FORMU',
  'ÖZEL KLİNİK HASTA KAYIT VE AYDINLATMA METNİ',
  'İNSAN KAYNAKLARI İŞ BAŞVURU FORMU',
  'KONUT KİRA SÖZLEŞMESİ ÖZET SAYFASI',
  'KURUMSAL FATURA VE TESLİMAT BİLGİ FORMU',
  'SAĞLIK SİGORTASI POLİÇE BİLGİLENDİRME FORMU',
  'VEKALETNAME VE YETKİLİ KİŞİ BEYAN FORMU',
];

const EXIF_CAMERAS = [
  { make: 'Apple', model: 'iPhone 15 Pro', software: 'iOS 18.2', dateTime: '2026:11:12 14:22:10', lat: 39.92077, lon: 32.85411 },
  { make: 'Samsung', model: 'Galaxy S24 Ultra', software: 'S928BXXU2', dateTime: '2026:11:15 09:45:31', lat: 41.00824, lon: 28.97836 },
  { make: 'NIKON', model: 'COOLPIX P6000', software: 'Nikon Transfer 1.1 W', dateTime: '2026:11:18 16:08:44', lat: 38.42373, lon: 27.14283 },
  { make: 'Google', model: 'Pixel 9 Pro', software: 'HDR+ 1.0', dateTime: '2026:11:20 11:30:05', lat: 40.18853, lon: 29.06096 },
  { make: 'Xiaomi', model: '14 Ultra', software: 'HyperOS 2.0', dateTime: '2026:11:22 17:19:52', lat: 36.89689, lon: 30.71332 },
  { make: 'Apple', model: 'iPhone 14', software: 'iOS 18.1', dateTime: '2026:11:25 08:12:40', lat: 39.90355, lon: 32.85974 },
  { make: 'Canon', model: 'EOS R10', software: 'Digital Photo Pro 4', dateTime: '2026:12:01 13:55:19', lat: 40.98765, lon: 29.02891 },
  { make: 'Samsung', model: 'Galaxy A55', software: 'OneUI 7.0', dateTime: '2026:12:04 10:05:12', lat: 39.93336, lon: 32.85974 },
];

const SHADOW_MODES = ['diagonal', 'corner', 'side', 'diagonal', 'corner', 'side', 'diagonal', 'corner'];
const DESK_COLORS = [
  [48, 36, 28],
  [36, 42, 54],
  [58, 44, 34],
  [30, 38, 46],
  [52, 40, 32],
  [40, 48, 56],
  [45, 35, 30],
  [34, 40, 50],
];

async function appendValidIncrementalEof(baseBytes, revCount, hiddenAuthor) {
  let current = Buffer.from(baseBytes);
  for (let r = 1; r <= revCount; r += 1) {
    const str = current.toString('latin1');
    const prevMatches = [...str.matchAll(/startxref\s+(\d+)\s+%%EOF/g)];
    const prevXref = prevMatches.length > 0 ? prevMatches[prevMatches.length - 1][1] : '0';
    const trailerMatches = [...str.matchAll(/trailer\s*<<([\s\S]*?)>>/g)];
    let trailerInner =
      trailerMatches.length > 0 ? trailerMatches[trailerMatches.length - 1][1].trim() : '/Size 1 /Root 1 0 R';
    trailerInner = trailerInner.replace(/\/Prev\s+\d+/g, '').trim();

    const xmpComment =
      r === 1
        ? `\n% <x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><dc:creator>${hiddenAuthor}</dc:creator></rdf:RDF></x:xmpmeta>\n`
        : `\n% Incremental audit revision #${r}\n`;
    const xrefOffset = current.length + Buffer.byteLength(xmpComment, 'latin1');
    const tail =
      'xref\n0 0\n' +
      `trailer\n<< ${trailerInner} /Prev ${prevXref} >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`;
    current = Buffer.concat([current, Buffer.from(xmpComment + tail, 'latin1')]);
  }
  return current;
}

async function main() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const renderJobs = [];
  const manifestDocs = [];

  // =========================================================================
  // CLASS A: 8 Photographed Skewed & Shadowed KVKK Paper Documents (JPG + EXIF/GPS)
  // =========================================================================
  for (let i = 0; i < 8; i += 1) {
    const p = SYNTHETIC_PROFILES[i];
    const id = `A${String(i + 1).padStart(2, '0')}`;
    const fileName = `${id}_kvkk_skewed_exif.jpg`;
    const includeCard = i % 2 === 0;
    const includeVkn = i % 2 === 0 || i === 1 || i === 5;
    const includeBirthDate = i % 2 === 1;

    const lines = [
      { text: `Tarih: 0${(i % 8) + 1}.12.2026   Belge No: WSM-2026-0${i + 10}`, bold: false },
      { text: '', bold: false },
      { text: '1. KİŞİSEL VE İLETİŞİM BİLGİLERİ', bold: true },
      { text: `Adı Soyadı: ${p.name}`, bold: false },
      { text: `T.C. Kimlik No: ${p.tckn}`, bold: false },
    ];
    const pii = [
      { category: 'PERSON', value: p.name, pageNumber: 1 },
      { category: 'TCKN', value: p.tckn, pageNumber: 1 },
    ];

    if (includeBirthDate) {
      lines.push({ text: `Doğum Tarihi: ${p.birthDate}`, bold: false });
      pii.push({ category: 'BIRTH_DATE', value: p.birthDate, pageNumber: 1 });
    }
    if (includeVkn) {
      lines.push({ text: `Vergi Kimlik No (VKN): ${p.vkn}`, bold: false });
      pii.push({ category: 'VKN', value: p.vkn, pageNumber: 1 });
    }

    lines.push({ text: `Telefon: ${p.phone}`, bold: false });
    lines.push({ text: `E-posta: ${p.email}`, bold: false });
    lines.push({ text: `Adres: ${p.address}`, bold: false });
    pii.push({ category: 'PHONE', value: p.phone, pageNumber: 1 });
    pii.push({ category: 'EMAIL', value: p.email, pageNumber: 1 });
    pii.push({ category: 'ADDRESS', value: p.address, pageNumber: 1 });

    lines.push({ text: '', bold: false });
    lines.push({ text: '2. ÖDEME VE HESAP BİLGİLERİ', bold: true });
    lines.push({ text: `IBAN: ${p.iban}`, bold: false });
    pii.push({ category: 'IBAN', value: p.iban, pageNumber: 1 });

    if (includeCard) {
      lines.push({ text: `Kredi Kartı: ${p.card}`, bold: false });
      pii.push({ category: 'CREDIT_CARD', value: p.card, pageNumber: 1 });
    }

    lines.push({ text: '', bold: false });
    lines.push({ text: '3. GİZLİLİK VE KVKK NOTU', bold: true });
    lines.push({
      text: 'Bu sentetik belge 6698 sayılı KVKK kıyaslaması için yerel ortamda',
      bold: false,
    });
    lines.push({
      text: 'üretilmiştir. Tüm işlemler cihaz belleğinde çevrimdışı yürütülür.',
      bold: false,
    });

    // Vary resolution & perspective skew across the 8 photos
    const resProfiles = [
      { cw: 1600, ch: 2050, q: [[210, 190], [1390, 145], [1455, 1875], [165, 1830]] },
      { cw: 1800, ch: 2200, q: [[260, 230], [1540, 170], [1620, 1980], [190, 1920]] },
      { cw: 1700, ch: 2150, q: [[190, 165], [1480, 220], [1525, 1950], [235, 1985]] },
      { cw: 2000, ch: 2500, q: [[280, 240], [1730, 190], [1810, 2260], [220, 2210]] },
    ];
    const rp = resProfiles[i % resProfiles.length];

    renderJobs.push({
      kind: 'skewed_page',
      fileName,
      format: 'JPEG',
      quality: 92,
      title: DOC_TITLES_A[i],
      lines,
      canvasWidth: rp.cw,
      canvasHeight: rp.ch,
      dstQuad: rp.q,
      deskRgb: DESK_COLORS[i],
      shadowMode: SHADOW_MODES[i],
      shadowStrength: 0.28 + (i % 3) * 0.05,
      exif: EXIF_CAMERAS[i],
    });

    const groundTruthText = [DOC_TITLES_A[i], ...lines.map((l) => l.text).filter(Boolean)].join('\n');
    manifestDocs.push({
      id,
      fileName,
      docClass: 'A_skewed_doc',
      mimeType: 'image/jpeg',
      pageCount: 1,
      expectedInputRisk: 'R3',
      expectedHasGps: true,
      expectedIncrementalEof: 0,
      aspectMode: 'auto',
      ocrLang: 'tur',
      groundTruthText,
      groundTruthPii: pii,
    });
  }

  // =========================================================================
  // CLASS B: 4 Horizontal Tilted ID Cards (PNG, 1.586:1 ratio, dark banners)
  // =========================================================================
  const ID_BANNERS = [
    [30, 58, 138],  // Navy
    [15, 118, 110], // Teal
    [136, 19, 55],  // Burgundy
    [51, 65, 85],   // Slate
  ];
  for (let i = 0; i < 4; i += 1) {
    const p = SYNTHETIC_PROFILES[i + 2];
    const id = `B${String(i + 1).padStart(2, '0')}`;
    const fileName = `${id}_id_card_tilted.png`;
    const title = 'TÜRKİYE CUMHURİYETİ SENTETİK KİMLİK KARTI';
    const lines = [
      { text: `T.C. Kimlik No: ${p.tckn}` },
      { text: `Adı Soyadı: ${p.name}` },
      { text: `Doğum Tarihi: ${p.birthDate}` },
      { text: `Telefon: ${p.phone}` },
      { text: `E-posta: ${p.email}` },
    ];
    const pii = [
      { category: 'TCKN', value: p.tckn, pageNumber: 1 },
      { category: 'PERSON', value: p.name, pageNumber: 1 },
      { category: 'BIRTH_DATE', value: p.birthDate, pageNumber: 1 },
      { category: 'PHONE', value: p.phone, pageNumber: 1 },
      { category: 'EMAIL', value: p.email, pageNumber: 1 },
    ];

    renderJobs.push({
      kind: 'id_card',
      fileName,
      title,
      lines,
      bannerRgb: ID_BANNERS[i],
      canvasWidth: 1500,
      canvasHeight: 1050,
      dstQuad:
        i % 2 === 0
          ? [[210, 200], [1265, 155], [1305, 845], [185, 880]]
          : [[195, 165], [1280, 210], [1255, 875], [225, 840]],
      deskRgb: [30, 41, 59],
      shadowMode: i % 2 === 0 ? 'none' : 'diagonal',
      shadowStrength: 0.22,
    });

    manifestDocs.push({
      id,
      fileName,
      docClass: 'B_id_card',
      mimeType: 'image/png',
      pageCount: 1,
      expectedInputRisk: 'R0',
      expectedHasGps: false,
      expectedIncrementalEof: 0,
      aspectMode: 'id_card',
      ocrLang: 'tur',
      groundTruthText: [title, 'FOTO', ...lines.map((l) => l.text)].join('\n'),
      groundTruthPii: pii,
    });
  }

  // =========================================================================
  // CLASS D helper: Rasterize 2 pages x 4 Image-Only Scanned PDFs
  // =========================================================================
  const classDTempImages = [];
  for (let i = 0; i < 4; i += 1) {
    const p1 = SYNTHETIC_PROFILES[i];
    const p2 = SYNTHETIC_PROFILES[(i + 4) % 8];
    const id = `D${String(i + 1).padStart(2, '0')}`;

    const page1Lines = [
      { text: `Tarih: 0${i + 2}.12.2026   Dosya No: TAR-2026-0${i + 1}`, bold: false },
      { text: '', bold: false },
      { text: '1. BİRİNCİ TARAF BİLGİLERİ', bold: true },
      { text: `Adı Soyadı: ${p1.name}`, bold: false },
      { text: `T.C. Kimlik No: ${p1.tckn}`, bold: false },
      { text: `Vergi Kimlik No (VKN): ${p1.vkn}`, bold: false },
      { text: `Telefon: ${p1.phone}`, bold: false },
      { text: `E-posta: ${p1.email}`, bold: false },
      { text: `IBAN: ${p1.iban}`, bold: false },
      { text: `Adres: ${p1.address}`, bold: false },
    ];
    const page2Lines = [
      { text: '2. İKİNCİ TARAF VE ÖDEME BİLGİLERİ', bold: true },
      { text: `Yetkili Adı Soyadı: ${p2.name}`, bold: false },
      { text: `T.C. Kimlik No: ${p2.tckn}`, bold: false },
      { text: `Telefon: ${p2.phone}`, bold: false },
      { text: `E-posta: ${p2.email}`, bold: false },
      { text: `IBAN: ${p2.iban}`, bold: false },
      { text: `Kredi Kartı: ${p2.card}`, bold: false },
      { text: `Adres: ${p2.address}`, bold: false },
    ];

    const tmp1 = `_tmp_${id}_p1.jpg`;
    const tmp2 = `_tmp_${id}_p2.jpg`;
    renderJobs.push({
      kind: 'flat_page',
      fileName: tmp1,
      title: `TARANMIŞ KVKK SÖZLEŞMESİ — SAYFA 1 (${id})`,
      lines: page1Lines,
    });
    renderJobs.push({
      kind: 'flat_page',
      fileName: tmp2,
      title: `TARANMIŞ KVKK SÖZLEŞMESİ — SAYFA 2 (${id})`,
      lines: page2Lines,
    });

    classDTempImages.push({
      id,
      fileName: `${id}_scanned_image_only_objstm.pdf`,
      tmp1,
      tmp2,
      author: `Tarayici Cihaz Model-${4100 + i * 100}`,
      title: `Taranmis Goruntu Tabanli KVKK Belgesi ${id}`,
      groundTruthText: [
        `TARANMIŞ KVKK SÖZLEŞMESİ — SAYFA 1 (${id})`,
        ...page1Lines.map((l) => l.text).filter(Boolean),
        `TARANMIŞ KVKK SÖZLEŞMESİ — SAYFA 2 (${id})`,
        ...page2Lines.map((l) => l.text).filter(Boolean),
      ].join('\n'),
      groundTruthPii: [
        { category: 'PERSON', value: p1.name, pageNumber: 1 },
        { category: 'TCKN', value: p1.tckn, pageNumber: 1 },
        { category: 'VKN', value: p1.vkn, pageNumber: 1 },
        { category: 'PHONE', value: p1.phone, pageNumber: 1 },
        { category: 'EMAIL', value: p1.email, pageNumber: 1 },
        { category: 'IBAN', value: p1.iban, pageNumber: 1 },
        { category: 'ADDRESS', value: p1.address, pageNumber: 1 },
        { category: 'PERSON', value: p2.name, pageNumber: 2 },
        { category: 'TCKN', value: p2.tckn, pageNumber: 2 },
        { category: 'PHONE', value: p2.phone, pageNumber: 2 },
        { category: 'EMAIL', value: p2.email, pageNumber: 2 },
        { category: 'IBAN', value: p2.iban, pageNumber: 2 },
        { category: 'CREDIT_CARD', value: p2.card, pageNumber: 2 },
        { category: 'ADDRESS', value: p2.address, pageNumber: 2 },
      ],
    });
  }

  // =========================================================================
  // CLASS E (Images): 2 Zero-PII Negative Control WebP Documents
  // =========================================================================
  const CLEAN_IMG_SPECS = [
    {
      id: 'E01',
      fileName: 'E01_clean_control_technical.webp',
      title: 'WEBASSEMBLY MİMARİSİ TEKNİK ÖZETİ',
      lines: [
        { text: 'Bu doküman kişisel veri içermeyen teknik kontrol belgesidir.', bold: false },
        { text: 'WebAssembly modülleri tarayıcı belleğinde izole olarak çalışır.', bold: false },
        { text: 'Service Worker CacheFirst stratejisi çevrimdışı erişim sağlar.', bold: false },
        { text: 'Sürüm: 4.12.0   Mimari: SIMD-128   Tarih: 14.12.2026', bold: false },
        { text: 'Referans Kodu: REF-2026-88412   Protokol: COOP/COEP', bold: false },
      ],
    },
    {
      id: 'E02',
      fileName: 'E02_clean_control_catalog.webp',
      title: 'SİSTEM DONANIM VE AĞ RAPORU',
      lines: [
        { text: 'İstemci taraflı belge işleme boru hattı ağ aktarımı gerektirmez.', bold: false },
        { text: 'Çekirdek Sayısı: 8   Bellek Kotası: 2048 MB   Durum: Aktif', bold: false },
        { text: 'Standartlar: ISO/IEC 32000-2, WebAssembly 2.0, PWA Manifest', bold: false },
        { text: 'Paket Boyutu: 27,8 MB   Önbellek İsabet Oranı: %100', bold: false },
        { text: 'Belge No: DOC-991042   Revizyon: 3   Bölüm: Performans', bold: false },
      ],
    },
  ];

  for (let i = 0; i < CLEAN_IMG_SPECS.length; i += 1) {
    const c = CLEAN_IMG_SPECS[i];
    renderJobs.push({
      kind: 'skewed_page',
      fileName: c.fileName,
      format: 'WEBP',
      quality: 90,
      title: c.title,
      lines: c.lines,
      canvasWidth: 1500,
      canvasHeight: 1850,
      dstQuad: [[190, 180], [1310, 205], [1295, 1650], [205, 1630]],
      deskRgb: i === 0 ? [190, 194, 198] : [62, 68, 76],
      shadowMode: 'none',
    });
    manifestDocs.push({
      id: c.id,
      fileName: c.fileName,
      docClass: 'E_clean_control',
      mimeType: 'image/webp',
      pageCount: 1,
      expectedInputRisk: 'R0',
      expectedHasGps: false,
      expectedIncrementalEof: 0,
      aspectMode: 'auto',
      ocrLang: 'tur',
      groundTruthText: [c.title, ...c.lines.map((l) => l.text)].join('\n'),
      groundTruthPii: [],
    });
  }

  // Run Python Pillow renderer once for all image jobs
  const pyRes = spawnSync('python3', [path.join(__dirname, 'render_fixtures.py')], {
    input: JSON.stringify({ outDir: OUT_DIR, jobs: renderJobs }),
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (pyRes.status !== 0) {
    throw new Error(`render_fixtures.py failed: ${pyRes.stderr || pyRes.stdout}`);
  }

  // =========================================================================
  // CLASS C: 4 Multi-Page Digital KVKK PDFs (/Info + XMP + 2-3x %%EOF)
  // =========================================================================
  for (let i = 0; i < 4; i += 1) {
    const p1 = SYNTHETIC_PROFILES[i];
    const p2 = SYNTHETIC_PROFILES[(i + 3) % 8];
    const id = `C${String(i + 1).padStart(2, '0')}`;
    const fileName = `${id}_digital_multipage_incremental.pdf`;
    const revCount = i % 2 === 0 ? 1 : 2; // 2x or 3x %%EOF

    const doc = await PDFDocument.create();
    doc.setTitle(`KVKK Dijital Sozlesme ${id}`);
    doc.setAuthor(`Kurum Yazar ${i + 1} (Gizli)`);
    doc.setSubject('Hassas Musteri Sozlesmesi');
    doc.setKeywords(['KVKK', 'TCKN', 'IBAN', id]);
    doc.setCreator('Office Writer 2026');
    doc.setProducer('Internal PDF Engine 4.2');
    doc.setCreationDate(new Date(`2026-11-1${i}T09:00:00Z`));
    doc.setModificationDate(new Date(`2026-12-0${i + 1}T14:30:00Z`));

    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fontReg = await doc.embedFont(StandardFonts.Helvetica);

    const page1 = doc.addPage([595, 842]);
    const h1 = `KVKK MUSTERI SOZLESMESI (${id}) - SAYFA 1`;
    page1.drawText(h1, { x: 50, y: 780, size: 15, font: fontBold, color: rgb(0.1, 0.15, 0.3) });
    const l1 = [
      `Belge Tarihi: 1${i}.12.2026   Ref: WSM-PDF-${id}`,
      `Adi Soyadi: ${p1.asciiName}`,
      `T.C. Kimlik No: ${p1.tckn}`,
      `Vergi No (VKN): ${p1.vkn}`,
      `Dogum Tarihi: ${p1.birthDate}`,
      `Telefon: ${p1.phone}`,
      `E-posta: ${p1.email}`,
      `IBAN: ${p1.iban}`,
      `Kredi Karti: ${p1.card}`,
      `Adres: ${p1.asciiAddress}`,
    ];
    let y = 735;
    for (const ln of l1) {
      page1.drawText(ln, { x: 50, y, size: 12, font: fontReg, color: rgb(0.08, 0.08, 0.08) });
      y -= 28;
    }

    const page2 = doc.addPage([595, 842]);
    const h2 = `IKINCI TARAF VE EK BILGILER (${id}) - SAYFA 2`;
    page2.drawText(h2, { x: 50, y: 780, size: 15, font: fontBold, color: rgb(0.1, 0.15, 0.3) });
    const l2 = [
      `Yetkili Adi Soyadi: ${p2.asciiName}`,
      `T.C. Kimlik No: ${p2.tckn}`,
      `Telefon: ${p2.phone}`,
      `E-posta: ${p2.email}`,
      `IBAN: ${p2.iban}`,
      `Adres: ${p2.asciiAddress}`,
    ];
    y = 735;
    for (const ln of l2) {
      page2.drawText(ln, { x: 50, y, size: 12, font: fontReg, color: rgb(0.08, 0.08, 0.08) });
      y -= 28;
    }

    const baseBytes = await doc.save({ useObjectStreams: false });
    const finalBytes = await appendValidIncrementalEof(baseBytes, revCount, `Hidden Editor ${i + 1}`);
    fs.writeFileSync(path.join(OUT_DIR, fileName), finalBytes);

    manifestDocs.push({
      id,
      fileName,
      docClass: 'C_digital_pdf',
      mimeType: 'application/pdf',
      pageCount: 2,
      expectedInputRisk: 'R3',
      expectedHasGps: false,
      expectedIncrementalEof: revCount,
      ocrLang: 'tur',
      groundTruthText: [h1, ...l1, h2, ...l2].join('\n'),
      groundTruthPii: [
        { category: 'PERSON', value: p1.asciiName, pageNumber: 1 },
        { category: 'TCKN', value: p1.tckn, pageNumber: 1 },
        { category: 'VKN', value: p1.vkn, pageNumber: 1 },
        { category: 'BIRTH_DATE', value: p1.birthDate, pageNumber: 1 },
        { category: 'PHONE', value: p1.phone, pageNumber: 1 },
        { category: 'EMAIL', value: p1.email, pageNumber: 1 },
        { category: 'IBAN', value: p1.iban, pageNumber: 1 },
        { category: 'CREDIT_CARD', value: p1.card, pageNumber: 1 },
        { category: 'ADDRESS', value: p1.asciiAddress, pageNumber: 1 },
        { category: 'PERSON', value: p2.asciiName, pageNumber: 2 },
        { category: 'TCKN', value: p2.tckn, pageNumber: 2 },
        { category: 'PHONE', value: p2.phone, pageNumber: 2 },
        { category: 'EMAIL', value: p2.email, pageNumber: 2 },
        { category: 'IBAN', value: p2.iban, pageNumber: 2 },
        { category: 'ADDRESS', value: p2.asciiAddress, pageNumber: 2 },
      ],
    });
  }

  // =========================================================================
  // CLASS D: Assemble 4 Image-Only Scanned PDFs (default useObjectStreams: true!)
  // =========================================================================
  for (const item of classDTempImages) {
    const doc = await PDFDocument.create();
    doc.setTitle(item.title);
    doc.setAuthor(item.author);
    doc.setCreator('Kurumsal Tarayici Yazilimi 3.1');
    doc.setProducer('ScanPDF Driver');

    const img1Path = path.join(OUT_DIR, item.tmp1);
    const img2Path = path.join(OUT_DIR, item.tmp2);
    const emb1 = await doc.embedJpg(fs.readFileSync(img1Path));
    const emb2 = await doc.embedJpg(fs.readFileSync(img2Path));
    doc.addPage([595, 842]).drawImage(emb1, { x: 0, y: 0, width: 595, height: 842 });
    doc.addPage([595, 842]).drawImage(emb2, { x: 0, y: 0, width: 595, height: 842 });

    // Varsayılan useObjectStreams: true -> /ObjStm sıkıştırılmış /Info testi!
    const bytes = await doc.save();
    fs.writeFileSync(path.join(OUT_DIR, item.fileName), bytes);
    fs.unlinkSync(img1Path);
    fs.unlinkSync(img2Path);

    manifestDocs.push({
      id: item.id,
      fileName: item.fileName,
      docClass: 'D_scanned_pdf',
      mimeType: 'application/pdf',
      pageCount: 2,
      expectedInputRisk: 'R3',
      expectedHasGps: false,
      expectedIncrementalEof: 0,
      ocrLang: 'tur',
      groundTruthText: item.groundTruthText,
      groundTruthPii: item.groundTruthPii,
    });
  }

  // =========================================================================
  // CLASS E (PDFs): 2 Zero-PII Negative Control Digital PDFs
  // =========================================================================
  const CLEAN_PDF_SPECS = [
    {
      id: 'E03',
      fileName: 'E03_clean_control_architecture.pdf',
      header: 'WASMDOC MIMARI TEKNIK OZET',
      lines: [
        'Bu PDF belgesi kisisel veri icermeyen negatif kontrol testidir.',
        'WebAssembly SIMD ve Service Worker CacheFirst birlikte calisir.',
        'Surum: 2.4.1   Paket Boyutu: 27.8 MB   Tarih: 14.12.2026',
        'Kaynak URL: https://example.org/wasmdoc/architecture',
        'Islem Kodu: ARC-2026-55019   Durum: Dogrulandi',
      ],
    },
    {
      id: 'E04',
      fileName: 'E04_clean_control_benchmark.pdf',
      header: 'PERFORMANS OLCUM METODOLOJISI',
      lines: [
        'Gecikme, JS Heap bellek ve CPU metrikleri CDP ile toplanir.',
        'Sifir veri cikisi prensibi geregi harici sunucu kullanilmaz.',
        'Donanim: Apple M2   Cekirdek: 8   RAM: 8192 MB',
        'Orneklem: 25 sentetik belge   Hata Orani Hedefi: < %5',
        'Dokuman No: MET-882011   Bolum: Deneysel Degerlendirme',
      ],
    },
  ];

  for (const cp of CLEAN_PDF_SPECS) {
    const doc = await PDFDocument.create();
    doc.setProducer('');
    doc.setCreator('');
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fontReg = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    page.drawText(cp.header, { x: 50, y: 780, size: 15, font: fontBold, color: rgb(0.1, 0.15, 0.3) });
    let y = 735;
    for (const ln of cp.lines) {
      page.drawText(ln, { x: 50, y, size: 12, font: fontReg, color: rgb(0.1, 0.1, 0.1) });
      y -= 28;
    }
    const bytes = await doc.save({ useObjectStreams: false });
    fs.writeFileSync(path.join(OUT_DIR, cp.fileName), bytes);

    manifestDocs.push({
      id: cp.id,
      fileName: cp.fileName,
      docClass: 'E_clean_control',
      mimeType: 'application/pdf',
      pageCount: 1,
      expectedInputRisk: 'R0',
      expectedHasGps: false,
      expectedIncrementalEof: 0,
      ocrLang: 'tur',
      groundTruthText: [cp.header, ...cp.lines].join('\n'),
      groundTruthPii: [],
    });
  }

  // =========================================================================
  // CLASS F: 1 Synthetic MP4 Media Fixture with Metadata (Native vs FFmpeg.wasm)
  // =========================================================================
  const mediaFileName = 'F01_sample_media_metadata.mp4';
  const mediaPath = path.join(OUT_DIR, mediaFileName);
  const ffRes = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k',
      '-metadata', 'title=WasmDoc Gizli Video Testi',
      '-metadata', 'artist=Test Kullanici (Gizli)',
      '-metadata', 'comment=Konum: 39.9208, 32.8541',
      '-movflags', '+faststart',
      mediaPath,
    ],
    { encoding: 'utf8' }
  );
  const hasMediaFixture = ffRes.status === 0 && fs.existsSync(mediaPath);
  if (hasMediaFixture) {
    manifestDocs.push({
      id: 'F01',
      fileName: mediaFileName,
      docClass: 'F_media_mp4',
      mimeType: 'video/mp4',
      pageCount: 0,
      expectedInputRisk: 'R2',
      expectedHasGps: false,
      expectedIncrementalEof: 0,
      groundTruthText: '',
      groundTruthPii: [],
    });
  }

  // Attach file sizes
  for (const doc of manifestDocs) {
    doc.sizeBytes = fs.statSync(path.join(OUT_DIR, doc.fileName)).size;
  }

  const classCounts = {};
  let totalGroundTruthPii = 0;
  for (const d of manifestDocs) {
    classCounts[d.docClass] = (classCounts[d.docClass] || 0) + 1;
    totalGroundTruthPii += d.groundTruthPii.length;
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    generator: 'benchmarks/generate_dataset.mjs',
    totalDocuments: manifestDocs.length,
    totalGroundTruthPii,
    classCounts,
    documents: manifestDocs,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(
    JSON.stringify(
      {
        status: 'ok',
        totalDocuments: manifest.totalDocuments,
        totalGroundTruthPii: manifest.totalGroundTruthPii,
        classCounts: manifest.classCounts,
        totalDatasetBytes: manifestDocs.reduce((s, d) => s + d.sizeBytes, 0),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
