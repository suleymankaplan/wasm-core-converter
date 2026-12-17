import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT, ensureDir, importRepoModule } from '../../step1/common.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const {
  isValidTckn,
  isValidTurkishVkn,
  isValidIban,
  isValidCreditCard,
} = await importRepoModule('src/engines/piiDetector.js');

export const HOLDOUT_SEED = 20261220;
export const HOLDOUT_IMG_DIR = '/tmp/wasmdoc_synth_kvkk_holdout';
export const HOLDOUT_RESULTS_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/holdout_kvkk');
export const HOLDOUT_MANIFEST_PATH = path.join(HOLDOUT_RESULTS_DIR, 'ground_truth_manifest.json');
export const HOLDOUT_FULL_CORPUS_PATH = path.join(HOLDOUT_IMG_DIR, 'corpus_ground_truth_full.json');

const POSITIVE_DOC_TYPES = [
  'banka_ekstre',
  'hastane_basvuru',
  'kargo_tutanagi',
  'ogrenci_kayit',
  'sigorta_policesi',
  'abonelik_formu',
];
const STRATA = ['S1', 'S2', 'S3', 'S4'];
const FONT_FAMILIES = ['georgia', 'verdana', 'trebuchet', 'tahoma'];

// Mulberry32 deterministik PRNG
function createRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function asciiFold(str) {
  const map = {
    ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', İ: 'i', I: 'i',
    ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',
  };
  return String(str)
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');
}

// Gelistirme setinden (Synth-KVKK-160) FARKLI yeni sentetik Turkce havuzlar
const FIRST_NAMES = [
  'Alper', 'Baran', 'Cem', 'Doruk', 'Ege', 'Furkan', 'Güney', 'Halil',
  'İlker', 'Koray', 'Levent', 'Mert', 'Nihat', 'Oğuz', 'Polat', 'Rıza',
  'Sarp', 'Taner', 'Umut', 'Yasin', 'Aslı', 'Beril', 'Cansu', 'Damla',
  'Ece', 'Funda', 'Gizem', 'Hande', 'Ilgın', 'Jale', 'Lale', 'Mine',
  'Nehir', 'Oya', 'Pelin', 'Rüya', 'Seda', 'Tuğba', 'Yasemin', 'Zehra',
];

const LAST_NAMES = [
  'Acar', 'Başar', 'Ceylan', 'Duran', 'Ekinci', 'Fırat', 'Gündüz', 'Işık',
  'Kalkan', 'Keleş', 'Mert', 'Mutlu', 'Oral', 'Özer', 'Parlak', 'Sağlam',
  'Sezer', 'Soylu', 'Şen', 'Tamer', 'Toprak', 'Tuncer', 'Uslu', 'Varol',
  'Yaman', 'Yavuz', 'Yüksel', 'Zengin', 'Bayrak', 'Bilgin', 'Coşkun', 'Dağ',
];

const EMAIL_DOMAINS = [
  'holdout-posta.com.tr',
  'bagimsiz-mail.org.tr',
  'yeni-ornek.net.tr',
  'kurum-deneme.com',
  'test-alan.org',
  'ornek-iletisim.com.tr',
  'dijital-posta.net',
  'sentetik-kurum.org',
];

const CITIES = [
  { il: 'Tekirdağ', ilceler: ['Süleymanpaşa', 'Çorlu', 'Çerkezköy'] },
  { il: 'Mersin', ilceler: ['Yenişehir', 'Mezitli', 'Toroslar'] },
  { il: 'Gaziantep', ilceler: ['Şahinbey', 'Şehitkamil'] },
  { il: 'Trabzon', ilceler: ['Ortahisar', 'Akçaabat'] },
  { il: 'Denizli', ilceler: ['Pamukkale', 'Merkezefendi'] },
  { il: 'Sakarya', ilceler: ['Serdivan', 'Adapazarı'] },
  { il: 'Balıkesir', ilceler: ['Altıeylül', 'Karesi', 'Bandırma'] },
  { il: 'Manisa', ilceler: ['Yunusemre', 'Şehzadeler'] },
  { il: 'Aydın', ilceler: ['Efeler', 'Kuşadası'] },
  { il: 'Çanakkale', ilceler: ['Merkez', 'Biga'] },
];

const MAHALLELER = [
  'İstasyon', 'Esentepe', 'Yeşiltepe', 'Güzelyalı', 'Bahçeşehir', 'Çamlıca',
  'Altınkum', 'Pınarbaşı', 'Bağlarbaşı', 'Tepebaşı', 'Adalet', 'Kocatepe',
];

const SOKAKLAR = [
  'Akasya Sokak', 'Zambak Caddesi', 'Orkide Sokak', 'Erguvan Caddesi',
  'Vatan Bulvarı', 'Cumhuriyet Caddesi', 'Badem Sokak', 'Manolya Caddesi',
  'Yasemin Sokak', 'Sedir Bulvarı', 'Nergis Sokak', 'Kavak Caddesi',
];

const COMPANIES = [
  'Vadi Bilişim ve Sistem A.Ş.',
  'Körfez Lojistik Dağıtım Ltd. Şti.',
  'Poyraz Sigorta Aracılık Hizmetleri A.Ş.',
  'Doruk Sağlık Hizmetleri A.Ş.',
  'Güneş Telekomünikasyon ve İletişim A.Ş.',
  'Yıldırım Kargo Taşımacılık A.Ş.',
  'Çınar Finans ve Bankacılık A.Ş.',
  'Ege Akademi Eğitim Kurumları A.Ş.',
];

const CAMELCASE_TRAP_DOMAINS = [
  'BILGIsistemleri.com',
  'ABCGlobal.com',
  'OpenData.org',
  'TeknolojiGrubu.com.tr',
  'www.ornek-kurum.com',
  'https://portal.ornek-veri.org',
];

// --- Checksum-valid PII ureticiler ---
function generateValidTckn(rng) {
  while (true) {
    const d = [randInt(rng, 1, 9)];
    for (let i = 1; i < 9; i += 1) d.push(randInt(rng, 0, 9));
    const odd = d[0] + d[2] + d[4] + d[6] + d[8];
    const even = d[1] + d[3] + d[5] + d[7];
    const d10 = (((odd * 7 - even) % 10) + 10) % 10;
    const d11 = (d.reduce((a, b) => a + b, 0) + d10) % 10;
    const cand = `${d.join('')}${d10}${d11}`;
    if (isValidTckn(cand)) return cand;
  }
}

function generateInvalid11Digit(rng) {
  while (true) {
    const d = [randInt(rng, 1, 9)];
    for (let i = 1; i < 11; i += 1) d.push(randInt(rng, 0, 9));
    const cand = d.join('');
    if (!isValidTckn(cand)) return cand;
  }
}

function generateValidVkn(rng) {
  const d = [];
  for (let i = 0; i < 9; i += 1) d.push(randInt(rng, i === 0 ? 1 : 0, 9));
  let total = 0;
  for (let i = 0; i < 9; i += 1) {
    const tmp = (d[i] + (9 - i)) % 10;
    const pow = (tmp * Math.pow(2, 9 - i)) % 9;
    total += tmp !== 0 && pow === 0 ? 9 : pow;
  }
  const check = (10 - (total % 10)) % 10;
  const cand = `${d.join('')}${check}`;
  if (!isValidTurkishVkn(cand)) throw new Error(`VKN hatasi: ${cand}`);
  return cand;
}

function generateInvalid10Digit(rng) {
  while (true) {
    let s = String(randInt(rng, 1, 9));
    for (let i = 1; i < 10; i += 1) s += String(randInt(rng, 0, 9));
    if (!isValidTurkishVkn(s)) return s;
  }
}

function generateValidTrIban(rng) {
  const bank = pick(rng, ['00010', '00062', '00064', '00046', '00111', '00015']);
  let bban = `${bank}0`;
  for (let i = 0; i < 16; i += 1) bban += String(randInt(rng, 0, 9));
  const rearranged = `${bban}292700`; // TR00 -> T=29, R=27
  let rem = 0;
  for (let i = 0; i < rearranged.length; i += 1) {
    rem = (rem * 10 + Number(rearranged[i])) % 97;
  }
  const check = String(98 - rem).padStart(2, '0');
  const compact = `TR${check}${bban}`;
  if (!isValidIban(compact)) throw new Error(`IBAN hatasi: ${compact}`);
  return compact.match(/.{1,4}/g).join(' ');
}

function generateValidCard(rng) {
  const prefix = pick(rng, ['4532', '5412', '9792', '4916']);
  const digits = Array.from(prefix, Number);
  while (digits.length < 15) digits.push(randInt(rng, 0, 9));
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
  digits.push(check);
  const raw = digits.join('');
  if (!isValidCreditCard(raw)) throw new Error(`Card hatasi: ${raw}`);
  return raw.match(/.{1,4}/g).join(' ');
}

function generateInvalid16Digit(rng) {
  while (true) {
    let s = String(randInt(rng, 6, 8));
    for (let i = 1; i < 16; i += 1) s += String(randInt(rng, 0, 9));
    if (!isValidCreditCard(s)) return s.match(/.{1,4}/g).join(' ');
  }
}

function generatePhone(rng) {
  const op = pick(rng, ['530', '532', '533', '535', '536', '542', '544', '553', '555']);
  const a = String(randInt(rng, 100, 999));
  const b = String(randInt(rng, 10, 99));
  const c = String(randInt(rng, 10, 99));
  return rng() < 0.5 ? `+90 ${op} ${a} ${b} ${c}` : `0${op} ${a} ${b} ${c}`;
}

function generateBirthDate(rng) {
  const dd = String(randInt(rng, 1, 28)).padStart(2, '0');
  const mm = String(randInt(rng, 1, 12)).padStart(2, '0');
  const yyyy = String(randInt(rng, 1962, 2004));
  return `${dd}.${mm}.${yyyy}`;
}

function generatePersonIdentity(rng) {
  const first = pick(rng, FIRST_NAMES);
  const last = pick(rng, LAST_NAMES);
  const fullName = `${first} ${last}`;
  const suffix = rng() < 0.25 ? String(randInt(rng, 11, 98)) : '';
  const email = `${asciiFold(first)}.${asciiFold(last)}${suffix}@${pick(rng, EMAIL_DOMAINS)}`;
  const cityObj = pick(rng, CITIES);
  const ilce = pick(rng, cityObj.ilceler);
  const mah = pick(rng, MAHALLELER);
  const sok = pick(rng, SOKAKLAR);
  const no = randInt(rng, 4, 185);
  const kat = randInt(rng, 1, 9);
  const daire = randInt(rng, 1, 24);
  const pk = `${randInt(rng, 10, 81)}${randInt(rng, 100, 999)}`;
  const addrLine1 = `${mah} Mahallesi ${sok} No: ${no}`;
  const addrLine2 = `Kat: ${kat} Daire: ${daire} ${pk} ${ilce} / ${cityObj.il}`;
  const singleLineAddr = `${addrLine1} Daire: ${daire} ${ilce}, ${cityObj.il}`;

  return {
    fullName,
    email,
    tckn: generateValidTckn(rng),
    vkn: generateValidVkn(rng),
    iban: generateValidTrIban(rng),
    card: generateValidCard(rng),
    phone: generatePhone(rng),
    birthDate: generateBirthDate(rng),
    addrLine1,
    addrLine2,
    multilineAddr: `${addrLine1}\n${addrLine2}`,
    singleLineAddr,
  };
}

function makeDegradation(stratum, idx, rng) {
  const fontFamily = FONT_FAMILIES[idx % FONT_FAMILIES.length];
  const base = { fontFamily, stratum };
  if (stratum === 'S1') return base;
  if (stratum === 'S2') {
    return {
      ...base,
      shadowSeed: randInt(rng, 10000, 999999),
      gradAngleDeg: randInt(rng, 15, 345),
      gradMinFactor: Number((0.62 + rng() * 0.16).toFixed(3)),
      shadowAlpha: Number((0.18 + rng() * 0.14).toFixed(3)),
      shadowBlurPx: randInt(rng, 22, 42),
    };
  }
  if (stratum === 'S3') {
    return {
      ...base,
      deskStyle: pick(rng, ['walnut', 'oak', 'slate', 'charcoal']),
      deskSeed: randInt(rng, 10000, 999999),
      rotationDeg: Number(((rng() < 0.5 ? -1 : 1) * (4.0 + rng() * 6.5)).toFixed(2)),
      keystoneRatio: Number((0.03 + rng() * 0.05).toFixed(3)),
    };
  }
  // S4
  return {
    ...base,
    noiseSeed: randInt(rng, 10000, 999999),
    microRotationDeg: Number(((rng() < 0.5 ? -1 : 1) * (1.2 + rng() * 1.8)).toFixed(2)),
    blurRadius: Number((0.55 + rng() * 0.45).toFixed(2)),
    warmR: Number((1.01 + rng() * 0.04).toFixed(3)),
    warmG: Number((0.97 + rng() * 0.03).toFixed(3)),
    warmB: Number((0.91 + rng() * 0.05).toFixed(3)),
    noiseSigma: Number((3.0 + rng() * 3.0).toFixed(2)),
    jpegQuality: randInt(rng, 65, 76),
  };
}

function buildPositiveDocument(docType, docId, idx, stratum, rng) {
  const idt = generatePersonIdentity(rng);
  const comp = pick(rng, COMPANIES);
  const docDate = `${String(randInt(rng, 1, 28)).padStart(2, '0')}.${String(randInt(rng, 1, 12)).padStart(2, '0')}.2026`;
  const fakeRef11 = generateInvalid11Digit(rng);
  const fakeOrder10 = generateInvalid10Digit(rng);
  const fakeSerial16 = generateInvalid16Digit(rng);
  const trapDomain = pick(rng, CAMELCASE_TRAP_DOMAINS);
  const accent = idx % 4;
  const blocks = [];
  const pii = [];
  const decoys = [
    { kind: 'invalid_tckn_ref', value: fakeRef11 },
    { kind: 'invalid_vkn_ref', value: fakeOrder10 },
    { kind: 'doc_date', value: docDate },
    { kind: 'company_name', value: comp },
    { kind: 'camelcase_domain', value: trapDomain },
  ];

  if (docType === 'banka_ekstre') {
    blocks.push({ kind: 'banner', accent, title: comp.toUpperCase(), subtitle: `Aylık Hesap Özeti — Portal: ${trapDomain}` });
    blocks.push({ kind: 'line', style: 'section', text: 'HESAP SAHİBİ VE EKSTRE BİLGİLERİ' });
    // Gercek 2 sutunlu satirlar (v2.1 alan siniri + geometrik cok satirli adres testi)
    blocks.push({
      kind: 'two_col',
      left: `Hesap Sahibi: ${idt.fullName}`,
      right: `Ekstre Referans: ${fakeRef11}`,
    });
    blocks.push({
      kind: 'two_col',
      left: `T.C. Kimlik No: ${idt.tckn}`,
      right: `Hesap Dönemi: ${docDate}`,
    });
    blocks.push({
      kind: 'two_col',
      left: `İletişim Mail: ${idt.email}`,
      right: `Şube Kodu: ${fakeOrder10}`,
    });
    blocks.push({
      kind: 'two_col',
      left: `Adres: ${idt.addrLine1}`,
      right: `Belge No: EKS-${randInt(rng, 10000, 99999)}`,
    });
    blocks.push({
      kind: 'two_col',
      left: idt.addrLine2,
      right: `Tarih: ${docDate}`,
    });
    blocks.push({ kind: 'divider' });
    blocks.push({ kind: 'line', style: 'body', text: `IBAN: ${idt.iban}` });
    blocks.push({ kind: 'line', style: 'body', text: `Kredi Kartı: ${idt.card}` });
    blocks.push({ kind: 'line', style: 'body', text: `Telefon: ${idt.phone}` });
    blocks.push({ kind: 'spacer', h: 12 });
    blocks.push({
      kind: 'table',
      rows: [
        ['Tarih', 'İşlem Açıklaması', 'Referans', 'Tutar (TL)'],
        [docDate, 'EFT Gelen Havale', fakeOrder10, '+14.250,00'],
        [docDate, 'Otomatik Fatura Ödemesi', fakeRef11.slice(0, 8), '-1.840,50'],
        ['TOPLAM', 'Dönem Sonu Bakiye', '—', '12.409,50'],
      ],
    });
    blocks.push({ kind: 'line', style: 'muted', text: `Müşteri destek hattı: 444 0 333 | Seri: ${fakeSerial16}` });

    pii.push(
      { category: 'PERSON', value: idt.fullName },
      { category: 'TCKN', value: idt.tckn },
      { category: 'EMAIL', value: idt.email },
      { category: 'ADDRESS', value: idt.multilineAddr },
      { category: 'IBAN', value: idt.iban },
      { category: 'CREDIT_CARD', value: idt.card },
      { category: 'PHONE', value: idt.phone }
    );
    decoys.push({ kind: 'invalid_card', value: fakeSerial16 });
  } else if (docType === 'hastane_basvuru') {
    blocks.push({ kind: 'banner', accent, title: comp.toUpperCase(), subtitle: `Hasta Kayıt ve Ön Değerlendirme Formu — ${docDate}` });
    blocks.push({ kind: 'line', style: 'section', text: 'HASTA KİMLİK VE İLETİŞİM BİLGİLERİ' });
    blocks.push({ kind: 'line', style: 'body', text: `Hasta Adı Soyadı: ${idt.fullName}` });
    blocks.push({ kind: 'line', style: 'body', text: `T.C. Kimlik Numarası: ${idt.tckn}` });
    blocks.push({ kind: 'line', style: 'body', text: `Doğum Tarihi: ${idt.birthDate}` });
    blocks.push({ kind: 'line', style: 'body', text: `Telefon: ${idt.phone}` });
    blocks.push({ kind: 'line', style: 'body', text: `Elektronik Posta: ${idt.email}` });
    blocks.push({ kind: 'line', style: 'body', text: `İkametgah Adresi: ${idt.addrLine1}` });
    blocks.push({ kind: 'line', style: 'body', text: idt.addrLine2 });
    blocks.push({ kind: 'divider' });
    blocks.push({ kind: 'line', style: 'section', text: 'KLİNİK ÖZET NOTU' });
    blocks.push({
      kind: 'line',
      style: 'paragraph',
      text: `Protokol numarası ${fakeRef11} ile kayıt altına alınan ${idt.fullName} için laboratuvar sonuçları ${docDate} tarihinde ${trapDomain} sistemi üzerinden paylaşılmıştır.`,
    });
    blocks.push({ kind: 'line', style: 'muted', text: `Kurum Kayıt Kodu: ${fakeOrder10} | Çağrı Merkezi: 0850 222 00 00` });

    pii.push(
      { category: 'PERSON', value: idt.fullName },
      { category: 'TCKN', value: idt.tckn },
      { category: 'BIRTH_DATE', value: idt.birthDate },
      { category: 'PHONE', value: idt.phone },
      { category: 'EMAIL', value: idt.email },
      { category: 'ADDRESS', value: idt.multilineAddr }
    );
  } else if (docType === 'kargo_tutanagi') {
    blocks.push({ kind: 'banner', accent, title: comp.toUpperCase(), subtitle: `Kargo Teslim ve Kabul Tutanağı — Takip No: ${fakeRef11}` });
    blocks.push({ kind: 'line', style: 'section', text: 'ALICI VE TESLİMAT BİLGİLERİ' });
    blocks.push({ kind: 'line', style: 'body', text: `Alıcı: ${idt.fullName} <${idt.email}>` });
    blocks.push({ kind: 'line', style: 'body', text: `T.C. Kimlik No: ${idt.tckn}` });
    blocks.push({ kind: 'line', style: 'body', text: `Telefon: ${idt.phone}` });
    blocks.push({ kind: 'line', style: 'body', text: `Vergi Kimlik No (VKN): ${idt.vkn}` });
    blocks.push({ kind: 'line', style: 'body', text: `Teslimat Adresi: ${idt.singleLineAddr}` });
    blocks.push({ kind: 'divider' });
    blocks.push({
      kind: 'table',
      rows: [
        ['Barkod / Seri', 'Gönderi Türü', 'Ağırlık', 'Durum'],
        [fakeOrder10, 'Standart Koli', '3,4 kg', 'Teslim Edildi'],
        [fakeSerial16, 'Sigortalı Paket', '1,2 kg', 'Onaylandı'],
      ],
    });
    blocks.push({
      kind: 'line',
      style: 'paragraph',
      text: `Yukarıdaki gönderiler ${docDate} tarihinde eksiksiz teslim alınmıştır. Detaylar ${trapDomain} adresindedir.`,
    });

    pii.push(
      { category: 'PERSON', value: idt.fullName },
      { category: 'EMAIL', value: idt.email },
      { category: 'TCKN', value: idt.tckn },
      { category: 'PHONE', value: idt.phone },
      { category: 'VKN', value: idt.vkn },
      { category: 'ADDRESS', value: idt.singleLineAddr }
    );
    decoys.push({ kind: 'invalid_card', value: fakeSerial16 });
  } else if (docType === 'ogrenci_kayit') {
    blocks.push({ kind: 'banner', accent, title: comp.toUpperCase(), subtitle: `Öğrenci Kesin Kayıt Belgesi — Dönem: 2026-2027` });
    blocks.push({ kind: 'line', style: 'section', text: 'ÖĞRENCİ BİLGİLERİ' });
    blocks.push({
      kind: 'two_col',
      left: `Öğrenci: ${idt.fullName}`,
      right: `Öğrenci No: ${fakeOrder10}`,
    });
    blocks.push({
      kind: 'two_col',
      left: `TCKN: ${idt.tckn}`,
      right: `Kayıt Tarihi: ${docDate}`,
    });
    blocks.push({
      kind: 'two_col',
      left: `Doğum Tarihi: ${idt.birthDate}`,
      right: `Referans No: ${fakeRef11}`,
    });
    blocks.push({ kind: 'line', style: 'body', text: `Telefon: ${idt.phone}` });
    blocks.push({ kind: 'line', style: 'body', text: `E-posta Adresi: ${idt.email}` });
    blocks.push({ kind: 'line', style: 'body', text: `Açık Adres: ${idt.singleLineAddr}` });
    blocks.push({ kind: 'divider' });
    blocks.push({
      kind: 'line',
      style: 'paragraph',
      text: `Öğrenci kayıt işlemleri ${comp} Merkez Kampüsü Öğrenci İşleri Daire Başkanlığı tarafından onaylanmıştır. Duyurular ${trapDomain} sayfasından takip edilir.`,
    });

    pii.push(
      { category: 'PERSON', value: idt.fullName },
      { category: 'TCKN', value: idt.tckn },
      { category: 'BIRTH_DATE', value: idt.birthDate },
      { category: 'PHONE', value: idt.phone },
      { category: 'EMAIL', value: idt.email },
      { category: 'ADDRESS', value: idt.singleLineAddr }
    );
  } else if (docType === 'sigorta_policesi') {
    blocks.push({ kind: 'banner', accent, title: comp.toUpperCase(), subtitle: `Bireysel Sağlık ve Ferdi Kaza Poliçesi — Poliçe No: ${fakeRef11}` });
    blocks.push({ kind: 'line', style: 'section', text: 'SİGORTALI VE ÖDEME BİLGİLERİ' });
    blocks.push({ kind: 'line', style: 'body', text: `Sigortalı: ${idt.fullName}` });
    blocks.push({ kind: 'line', style: 'body', text: `TCKN: ${idt.tckn}` });
    blocks.push({ kind: 'line', style: 'body', text: `VKN: ${idt.vkn}` });
    blocks.push({ kind: 'line', style: 'body', text: `Doğum Tarihi: ${idt.birthDate}` });
    blocks.push({ kind: 'line', style: 'body', text: `IBAN: ${idt.iban}` });
    blocks.push({ kind: 'line', style: 'body', text: `Telefon: ${idt.phone}` });
    blocks.push({ kind: 'divider' });
    blocks.push({
      kind: 'line',
      style: 'paragraph',
      text: `İşbu poliçe kapsamında ${idt.fullName} ile tüm hasar bildirimleri ${idt.email} üzerinden yürütülecektir. Poliçe başlangıç tarihi ${docDate}, dosya kodu ${fakeOrder10} olarak işlenmiştir.`,
    });
    blocks.push({ kind: 'line', style: 'muted', text: `Online poliçe doğrulama: ${trapDomain} | Destek: 444 0 888` });

    pii.push(
      { category: 'PERSON', value: idt.fullName },
      { category: 'TCKN', value: idt.tckn },
      { category: 'VKN', value: idt.vkn },
      { category: 'BIRTH_DATE', value: idt.birthDate },
      { category: 'IBAN', value: idt.iban },
      { category: 'PHONE', value: idt.phone },
      { category: 'EMAIL', value: idt.email }
    );
  } else {
    // abonelik_formu
    blocks.push({ kind: 'banner', accent, title: comp.toUpperCase(), subtitle: `Fiber İnternet Abonelik Başvuru Formu — ${docDate}` });
    blocks.push({ kind: 'line', style: 'section', text: 'ABONE BAŞVURU BİLGİLERİ' });
    blocks.push({ kind: 'line', style: 'body', text: `Başvuran: ${idt.fullName}` });
    blocks.push({ kind: 'line', style: 'body', text: `TCKN: ${idt.tckn}` });
    blocks.push({ kind: 'line', style: 'body', text: `Telefon: ${idt.phone}` });
    blocks.push({ kind: 'line', style: 'body', text: `Fatura Adresi: ${idt.addrLine1}` });
    blocks.push({ kind: 'line', style: 'body', text: idt.addrLine2 });
    blocks.push({ kind: 'line', style: 'body', text: `IBAN: ${idt.iban}` });
    blocks.push({ kind: 'line', style: 'body', text: `Kredi Kartı: ${idt.card}` });
    blocks.push({ kind: 'divider' });
    blocks.push({
      kind: 'line',
      style: 'paragraph',
      text: `Elektronik faturaların ${idt.email} adresine iletilmesini onaylıyorum. Başvuru takip numarası ${fakeRef11}, kampanya kodu ${fakeOrder10} olup genel koşullar ${trapDomain} adresinde yayımlanmaktadır.`,
    });

    pii.push(
      { category: 'PERSON', value: idt.fullName },
      { category: 'TCKN', value: idt.tckn },
      { category: 'PHONE', value: idt.phone },
      { category: 'ADDRESS', value: idt.multilineAddr },
      { category: 'IBAN', value: idt.iban },
      { category: 'CREDIT_CARD', value: idt.card },
      { category: 'EMAIL', value: idt.email }
    );
  }

  return { blocks, pii, decoys };
}

function buildNegativeControlDocument(docId, idx, stratum, rng) {
  const comp = pick(rng, COMPANIES);
  const docDate = `${String(randInt(rng, 1, 28)).padStart(2, '0')}.${String(randInt(rng, 1, 12)).padStart(2, '0')}.2026`;
  const fake11 = generateInvalid11Digit(rng);
  const fake10 = generateInvalid10Digit(rng);
  const fake16 = generateInvalid16Digit(rng);
  const accent = idx % 4;

  const blocks = [
    { kind: 'banner', accent, title: comp.toUpperCase(), subtitle: `Teknik Şartname ve Ürün Kataloğu — Yayın: ${docDate}` },
    { kind: 'line', style: 'section', text: '1. GENEL SİSTEM ÖZELLİKLERİ (KİŞİSEL VERİ İÇERMEZ)' },
    {
      kind: 'line',
      style: 'paragraph',
      text: `Bu belge yalnızca kurumsal donanım ve yazılım envanteri içindir. Teknik dokümantasyon BILGIsistemleri.com, ABCGlobal.com, OpenData.org ve TeknolojiGrubu.com.tr adreslerinde yayımlanmaktadır.`,
    },
    {
      kind: 'line',
      style: 'body',
      text: `Katalog Referans: ${fake11} | Sipariş Kodu: ${fake10} | Web: www.ornek-kurum.com`,
    },
    { kind: 'divider' },
    {
      kind: 'table',
      rows: [
        ['Ürün Kodu', 'Donanım / Modül Adı', 'Seri Numarası', 'Birim Fiyat'],
        ['PRD-104', 'Endüstriyel Belge Tarayıcı', fake16, '18.500 TL'],
        ['PRD-208', 'Optik Karakter Modülü', fake11, '9.200 TL'],
        ['TOPLAM', 'Standart Paket', '—', '27.700 TL'],
      ],
    },
    { kind: 'spacer', h: 12 },
    {
      kind: 'line',
      style: 'paragraph',
      text: `Kurumsal destek yalnızca 444 0 333 veya 0850 222 00 00 çağrı hatları üzerinden sağlanır. Son güncelleme tarihi ${docDate} olup Anadolu Üniversitesi Merkez Kampüsü ve Ankara İl Ticaret Müdürlüğü standartlarına uygundur.`,
    },
  ];

  const decoys = [
    { kind: 'invalid_tckn_ref', value: fake11 },
    { kind: 'invalid_vkn_ref', value: fake10 },
    { kind: 'invalid_card', value: fake16 },
    { kind: 'doc_date', value: docDate },
    { kind: 'camelcase_domain', value: 'BILGIsistemleri.com' },
    { kind: 'camelcase_domain', value: 'ABCGlobal.com' },
    { kind: 'camelcase_domain', value: 'OpenData.org' },
    { kind: 'camelcase_domain', value: 'TeknolojiGrubu.com.tr' },
  ];

  return { blocks, pii: [], decoys };
}

function blocksToPlainText(blocks) {
  const lines = [];
  for (const b of blocks) {
    if (b.kind === 'banner') {
      lines.push(b.title, b.subtitle);
    } else if (b.kind === 'two_col') {
      lines.push(`${b.left}   ${b.right}`);
    } else if (b.kind === 'line') {
      lines.push(b.text);
    } else if (b.kind === 'table') {
      for (const r of b.rows) lines.push(r.join('  '));
    }
  }
  return lines.join('\n');
}

export function generateHoldoutKvkkCorpus({ renderImages = true } = {}) {
  ensureDir(HOLDOUT_IMG_DIR);
  ensureDir(HOLDOUT_RESULTS_DIR);

  const rng = createRng(HOLDOUT_SEED);
  const docs = [];
  let seq = 0;

  // 96 pozitif belge: 6 yeni belge turu x 4 katman x 4 ornek
  for (const docType of POSITIVE_DOC_TYPES) {
    for (const stratum of STRATA) {
      for (let rep = 0; rep < 4; rep += 1) {
        seq += 1;
        const id = `HO_${String(seq).padStart(3, '0')}_${docType}_${stratum}`;
        const ext = stratum === 'S4' ? 'jpg' : 'png';
        const imageFile = `${id}.${ext}`;
        const built = buildPositiveDocument(docType, id, seq - 1, stratum, rng);
        const groundTruthText = blocksToPlainText(built.blocks);
        const wordCount = groundTruthText.split(/\s+/).filter(Boolean).length;
        docs.push({
          id,
          index: seq,
          docType,
          isNegativeControl: false,
          stratum,
          imageFile,
          degradation: makeDegradation(stratum, seq - 1, rng),
          blocks: built.blocks,
          groundTruthText,
          textSha256: crypto.createHash('sha256').update(groundTruthText).digest('hex').slice(0, 16),
          charCount: groundTruthText.length,
          wordCount,
          pii: built.pii,
          decoys: built.decoys,
        });
      }
    }
  }

  // 24 negatif kontrol (%20): 4 katman x 6 ornek
  for (const stratum of STRATA) {
    for (let rep = 0; rep < 6; rep += 1) {
      seq += 1;
      const id = `HO_${String(seq).padStart(3, '0')}_negatif_kontrol_${stratum}`;
      const ext = stratum === 'S4' ? 'jpg' : 'png';
      const imageFile = `${id}.${ext}`;
      const built = buildNegativeControlDocument(id, seq - 1, stratum, rng);
      const groundTruthText = blocksToPlainText(built.blocks);
      const wordCount = groundTruthText.split(/\s+/).filter(Boolean).length;
      docs.push({
        id,
        index: seq,
        docType: 'negatif_kontrol',
        isNegativeControl: true,
        stratum,
        imageFile,
        degradation: makeDegradation(stratum, seq - 1, rng),
        blocks: built.blocks,
        groundTruthText,
        textSha256: crypto.createHash('sha256').update(groundTruthText).digest('hex').slice(0, 16),
        charCount: groundTruthText.length,
        wordCount,
        pii: [],
        decoys: built.decoys,
      });
    }
  }

  fs.writeFileSync(
    HOLDOUT_FULL_CORPUS_PATH,
    JSON.stringify({ seed: HOLDOUT_SEED, totalDocuments: docs.length, documents: docs }, null, 2),
    'utf8'
  );

  let renderMeta = null;
  if (renderImages) {
    const pyScript = path.join(__dirname, 'render_holdout_images.py');
    const stdout = execFileSync('python3', [pyScript, HOLDOUT_FULL_CORPUS_PATH, HOLDOUT_IMG_DIR], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    renderMeta = JSON.parse(stdout);
    const metaById = new Map(renderMeta.images.map((m) => [m.id, m]));
    for (const d of docs) {
      const m = metaById.get(d.id);
      if (m) {
        d.imageWidth = m.width;
        d.imageHeight = m.height;
        d.fileSizeBytes = m.fileSizeBytes;
        d.imageSha256 = m.sha256;
        if (m.gtCorners) d.gtCorners = m.gtCorners;
      }
    }
    fs.writeFileSync(
      HOLDOUT_FULL_CORPUS_PATH,
      JSON.stringify({ seed: HOLDOUT_SEED, totalDocuments: docs.length, documents: docs }, null, 2),
      'utf8'
    );
  }

  const categoryCounts = {};
  const docTypeCounts = {};
  const stratumCounts = {};
  let totalPii = 0;
  let totalDecoys = 0;
  for (const d of docs) {
    docTypeCounts[d.docType] = (docTypeCounts[d.docType] || 0) + 1;
    stratumCounts[d.stratum] = (stratumCounts[d.stratum] || 0) + 1;
    totalPii += d.pii.length;
    totalDecoys += d.decoys.length;
    for (const p of d.pii) categoryCounts[p.category] = (categoryCounts[p.category] || 0) + 1;
  }

  const manifest = {
    benchmarkName: 'WasmDoc-Synth-KVKK-Holdout',
    datasetType: 'independent_unseen_holdout_validation',
    separationNotice:
      'Bu veri seti v2.1 dondurulduktan sonra olusturulmus, gelistirme asamasinda hic gorulmemis 6 yeni belge turu, 4 yeni yazi tipi ve %20 negatif kontrol iceren bagimsiz holdout setidir.',
    generatedAt: new Date().toISOString(),
    seed: HOLDOUT_SEED,
    fontFamilies: FONT_FAMILIES,
    imageStoragePath: HOLDOUT_IMG_DIR,
    totalDocuments: docs.length,
    positiveDocuments: docs.filter((d) => !d.isNegativeControl).length,
    negativeControlDocuments: docs.filter((d) => d.isNegativeControl).length,
    negativeControlRatioPct: Number(
      ((docs.filter((d) => d.isNegativeControl).length / docs.length) * 100).toFixed(2)
    ),
    totalPiiEntities: totalPii,
    totalDecoyEntities: totalDecoys,
    countsByDocType: docTypeCounts,
    countsByStratum: stratumCounts,
    countsByPiiCategory: categoryCounts,
    documents: docs.map((d) => ({
      id: d.id,
      docType: d.docType,
      isNegativeControl: d.isNegativeControl,
      stratum: d.stratum,
      fontFamily: d.degradation.fontFamily,
      imageFile: d.imageFile,
      imageWidth: d.imageWidth || null,
      imageHeight: d.imageHeight || null,
      textSha256: d.textSha256,
      imageSha256: d.imageSha256 || null,
      piiCount: d.pii.length,
      decoyCount: d.decoys.length,
    })),
  };

  fs.writeFileSync(HOLDOUT_MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  return { manifest, docs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { manifest } = generateHoldoutKvkkCorpus({ renderImages: true });
  console.log(JSON.stringify({
    status: 'ok',
    benchmarkName: manifest.benchmarkName,
    seed: manifest.seed,
    totalDocuments: manifest.totalDocuments,
    positiveDocuments: manifest.positiveDocuments,
    negativeControlDocuments: manifest.negativeControlDocuments,
    totalPiiEntities: manifest.totalPiiEntities,
    totalDecoyEntities: manifest.totalDecoyEntities,
    countsByPiiCategory: manifest.countsByPiiCategory,
  }, null, 2));
}
