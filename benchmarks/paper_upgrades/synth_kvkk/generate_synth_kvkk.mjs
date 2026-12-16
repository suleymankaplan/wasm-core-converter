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

export const SEED = 20261216;
export const IMG_OUT_DIR = '/tmp/wasmdoc_synth_kvkk_160';
export const RESULTS_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/synth_kvkk');
export const MANIFEST_PATH = path.join(RESULTS_DIR, 'ground_truth_manifest.json');
export const FULL_CORPUS_TMP_PATH = path.join(IMG_OUT_DIR, 'corpus_ground_truth_full.json');

const DOC_TYPES = ['fatura', 'dilekce', 'sozlesme', 'bordro_basvuru'];
const STRATA = ['S1', 'S2', 'S3', 'S4'];

const DOC_TYPE_LABELS = {
  fatura: 'Fatura',
  dilekce: 'Dilekçe',
  sozlesme: 'Sözleşme',
  bordro_basvuru: 'Bordro / Başvuru Formu',
};

const STRATUM_DESCRIPTIONS = {
  S1: 'Temiz dijital tarama (referans taban, 1240x1754 PNG)',
  S2: 'Dengesiz aydınlatma gradyanı + yumuşak düşen gölge (PNG)',
  S3: 'Perspektif eğimi / döndürme (4°-11°) + masa arka plan kenarlığı (PNG)',
  S4: 'Birleşik mobil fotoğraf bozulması (hafif bulanıklık + sensör gürültüsü + sıcak renk kayması + JPEG q=65-75)',
};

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

// --- Sentetik Türkçe Havuzlar (100% yapay, gerçek kişi/kurum içermez) ---
const FIRST_NAMES = [
  'Ahmet', 'Mehmet', 'Mustafa', 'Emre', 'Caner', 'Burak', 'Kerem', 'Serkan',
  'Onur', 'Tolga', 'Murat', 'Hakan', 'Yusuf', 'İbrahim', 'Ömer', 'Kaan',
  'Sinan', 'Uğur', 'Gökhan', 'Volkan', 'Ayşe', 'Fatma', 'Zeynep', 'Elif',
  'Selin', 'Merve', 'Büşra', 'Esra', 'Gamze', 'Özge', 'Derya', 'Pınar',
  'Ceren', 'Nazlı', 'Melis', 'Ebru', 'İrem', 'Kübra', 'Şeyma', 'Gülşah',
];

const LAST_NAMES = [
  'Yılmaz', 'Kaya', 'Demir', 'Şahin', 'Çelik', 'Yıldız', 'Yıldırım', 'Öztürk',
  'Aydın', 'Özdemir', 'Arslan', 'Doğan', 'Kılıç', 'Aslan', 'Çetin', 'Kara',
  'Koç', 'Kurt', 'Özkan', 'Şimşek', 'Polat', 'Korkmaz', 'Çakır', 'Erdoğan',
  'Güneş', 'Aksoy', 'Karahan', 'Yalçın', 'Taş', 'Bulut', 'Keskin', 'Ünal',
  'Avcı', 'Güler', 'Tekin', 'Sarı', 'Kaplan', 'Turan', 'Bozkurt', 'Demirtaş',
];

const EMAIL_DOMAINS = [
  'ornek-posta.com.tr',
  'test-iletisim.org.tr',
  'deneme-veri.net.tr',
  'sentez-mail.com',
  'kurumsal-ornek.com.tr',
  'ornek-adres.org',
  'testposta.net',
  'ornek-hesap.com',
];

const CITIES = [
  { il: 'İstanbul', ilceler: ['Kadıköy', 'Ataşehir', 'Beşiktaş', 'Üsküdar', 'Bakırköy'] },
  { il: 'Ankara', ilceler: ['Çankaya', 'Yenimahalle', 'Keçiören', 'Etimesgut'] },
  { il: 'İzmir', ilceler: ['Konak', 'Karşıyaka', 'Bornova', 'Buca'] },
  { il: 'Bursa', ilceler: ['Nilüfer', 'Osmangazi', 'Yıldırım'] },
  { il: 'Antalya', ilceler: ['Muratpaşa', 'Konyaaltı', 'Kepez'] },
  { il: 'Konya', ilceler: ['Selçuklu', 'Meram', 'Karatay'] },
  { il: 'Eskişehir', ilceler: ['Odunpazarı', 'Tepebaşı'] },
  { il: 'Adana', ilceler: ['Seyhan', 'Çukurova'] },
  { il: 'Kayseri', ilceler: ['Melikgazi', 'Kocasinan'] },
  { il: 'Samsun', ilceler: ['Atakum', 'İlkadım'] },
  { il: 'Kocaeli', ilceler: ['İzmit', 'Gebze'] },
  { il: 'Muğla', ilceler: ['Menteşe', 'Bodrum'] },
];

const MAHALLELER = [
  'Barbaros', 'Caferağa', 'Bahçelievler', 'Fener', 'Yıldız', 'Kültür',
  'Cumhuriyet', 'Atatürk', 'İnönü', 'Çınar', 'Gülbahar', 'Göztepe',
  'Karşıyaka', 'Mimar Sinan', 'Meşrutiyet', 'Zafer', 'Hürriyet', 'Fatih',
];

const SOKAKLAR = [
  'Begonya Sokak', 'Moda Caddesi', 'Lale Sokak', 'Çınar Caddesi', 'Atatürk Bulvarı',
  'Mithatpaşa Caddesi', 'İstiklal Caddesi', 'Karanfil Sokak', 'Papatya Sokak',
  'Gazi Bulvarı', 'Menekşe Sokak', 'Defne Caddesi', 'Ihlamur Sokak', 'Söğüt Caddesi',
];

// Yasaklı kelimelerden arındırılmış sentetik kurum adları (NON_PERSON_TERM_REGEX ile uyumlu)
const COMPANIES = [
  'Marmara Teknoloji Yazılım A.Ş.',
  'Anadolu Lojistik Taşımacılık Ltd. Şti.',
  'Ege Endüstriyel Ekipman San. Tic. A.Ş.',
  'Kuzey Bilişim Sistemleri A.Ş.',
  'Akdeniz Finans Hizmetleri A.Ş.',
  'Boğaziçi Mühendislik ve Teknoloji Ltd. Şti.',
  'Trakya Gıda ve Dağıtım Tic. A.Ş.',
  'Karadeniz Enerji Ekipman San. A.Ş.',
  'İç Anadolu Otomasyon Yazılım Ltd. Şti.',
  'Toros Yapı Malzemeleri San. Tic. A.Ş.',
];

const INSTITUTIONS = [
  'T.C. ANKARA İL TÜKETİCİ HAKEM HEYETİ BAŞKANLIĞINA',
  'T.C. İSTANBUL BÜYÜKŞEHİR BELEDİYESİ BAŞKANLIĞINA',
  'T.C. İZMİR VALİLİĞİ İL NÜFUS MÜDÜRLÜĞÜNE',
  'T.C. BURSA İL SAĞLIK MÜDÜRLÜĞÜ BAŞKANLIĞINA',
  'T.C. ANTALYA TİCARET İL MÜDÜRLÜĞÜNE',
  'T.C. KONYA SOSYAL GÜVENLİK İL MÜDÜRLÜĞÜNE',
];

const TAX_OFFICES = [
  'Kadıköy Vergi Dairesi',
  'Çankaya Vergi Dairesi',
  'Konak Vergi Dairesi',
  'Nilüfer Vergi Dairesi',
  'Muratpaşa Vergi Dairesi',
  'Selçuklu Vergi Dairesi',
];

const BANK_CODES = ['00010', '00015', '00046', '00062', '00064', '00111', '00134', '00205'];
const GSM_PREFIXES = [
  '530', '531', '532', '533', '534', '535', '536', '537', '538', '539',
  '541', '542', '543', '544', '545', '546', '505', '506', '507', '552', '553', '554', '555',
];

// --- Matematiksel Checksum Üreticileri ---
function genValidTckn(rng) {
  while (true) {
    const d = [randInt(rng, 1, 9)];
    for (let i = 1; i < 9; i += 1) d.push(randInt(rng, 0, 9));
    const oddSum = d[0] + d[2] + d[4] + d[6] + d[8];
    const evenSum = d[1] + d[3] + d[5] + d[7];
    const d9 = (((oddSum * 7 - evenSum) % 10) + 10) % 10;
    d.push(d9);
    const d10 = d.reduce((a, b) => a + b, 0) % 10;
    d.push(d10);
    const val = d.join('');
    if (isValidTckn(val)) return val;
  }
}

function genInvalidTcknDecoy(rng) {
  while (true) {
    const d = [randInt(rng, 1, 9)];
    for (let i = 1; i < 11; i += 1) d.push(randInt(rng, 0, 9));
    const val = d.join('');
    // Ne geçerli TCKN ne geçerli telefon (0 ile başlamaz zaten) olmalı
    if (!isValidTckn(val)) return val;
  }
}

function genValidVkn(rng) {
  while (true) {
    const d = [randInt(rng, 1, 9)];
    for (let i = 1; i < 9; i += 1) d.push(randInt(rng, 0, 9));
    let total = 0;
    for (let i = 0; i < 9; i += 1) {
      const tmp = (d[i] + (9 - i)) % 10;
      const pow = (tmp * Math.pow(2, 9 - i)) % 9;
      total += tmp !== 0 && pow === 0 ? 9 : pow;
    }
    const check = (10 - (total % 10)) % 10;
    d.push(check);
    const val = d.join('');
    if (isValidTurkishVkn(val)) return val;
  }
}

function genInvalidVknDecoy(rng) {
  while (true) {
    // 6-9 ile başlat ki 5xx GSM numarası gibi görünmesin
    const d = [pick(rng, [6, 7, 8, 9])];
    for (let i = 1; i < 10; i += 1) d.push(randInt(rng, 0, 9));
    const val = d.join('');
    if (!isValidTurkishVkn(val)) return val;
  }
}

function mod97NumericString(numStr) {
  let rem = 0;
  for (let i = 0; i < numStr.length; i += 1) {
    rem = (rem * 10 + (numStr.charCodeAt(i) - 48)) % 97;
  }
  return rem;
}

function genValidTrIban(rng) {
  const bank = pick(rng, BANK_CODES);
  let acct = '';
  for (let i = 0; i < 16; i += 1) acct += String(randInt(rng, 0, 9));
  const bban = `${bank}0${acct}`; // 22 hane
  // T=29, R=27, 00
  const rearranged = `${bban}292700`;
  const check = 98 - mod97NumericString(rearranged);
  const compact = `TR${String(check).padStart(2, '0')}${bban}`;
  if (!isValidIban(compact)) {
    throw new Error(`Üretilen IBAN geçersiz: ${compact}`);
  }
  // 4'lü gruplu TR IBAN gösterimi
  return `${compact.slice(0, 4)} ${compact.slice(4, 8)} ${compact.slice(8, 12)} ${compact.slice(12, 16)} ${compact.slice(16, 20)} ${compact.slice(20, 24)} ${compact.slice(24, 26)}`;
}

function computeLuhnCheckDigit(partialDigits) {
  let sum = 0;
  let shouldDouble = true;
  for (let i = partialDigits.length - 1; i >= 0; i -= 1) {
    let n = partialDigits.charCodeAt(i) - 48;
    if (shouldDouble) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    shouldDouble = !shouldDouble;
  }
  return (10 - (sum % 10)) % 10;
}

function genValidCreditCard(rng, idx) {
  const networkCycle = ['VISA', 'MASTERCARD', 'TROY'];
  const network = networkCycle[idx % networkCycle.length];
  let prefix = '';
  if (network === 'VISA') {
    prefix = `4${randInt(rng, 100, 999)}`;
  } else if (network === 'MASTERCARD') {
    prefix = `${randInt(rng, 51, 55)}${randInt(rng, 10, 99)}`;
  } else {
    prefix = '9792';
  }
  let body = prefix;
  while (body.length < 15) {
    body += String(randInt(rng, 0, 9));
  }
  const full = `${body}${computeLuhnCheckDigit(body)}`;
  if (!isValidCreditCard(full)) {
    throw new Error(`Üretilen kart geçersiz: ${full}`);
  }
  const sep = idx % 3 === 0 ? '-' : ' ';
  const formatted = `${full.slice(0, 4)}${sep}${full.slice(4, 8)}${sep}${full.slice(8, 12)}${sep}${full.slice(12, 16)}`;
  return { formatted, network };
}

function genInvalidCardDecoy(rng) {
  while (true) {
    // 7 veya 8 ile başlayan 16 haneli seri no (geçersiz kart öneki + geçersiz Luhn)
    let digits = String(pick(rng, [7, 8]));
    for (let i = 1; i < 16; i += 1) digits += String(randInt(rng, 0, 9));
    const formatted = `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}`;
    if (!isValidCreditCard(formatted)) return formatted;
  }
}

function genTrPhone(rng, variantIdx) {
  const op = pick(rng, GSM_PREFIXES);
  const p1 = String(randInt(rng, 100, 999));
  const p2 = String(randInt(rng, 10, 99));
  const p3 = String(randInt(rng, 10, 99));
  const mode = variantIdx % 4;
  if (mode === 0) return `+90 ${op} ${p1} ${p2} ${p3}`;
  if (mode === 1) return `0${op} ${p1} ${p2} ${p3}`;
  if (mode === 2) return `0 (${op}) ${p1} ${p2} ${p3}`;
  return `0${op}-${p1}-${p2}-${p3}`;
}

function genDate(rng, minYear, maxYear) {
  const day = String(randInt(rng, 1, 28)).padStart(2, '0');
  const month = String(randInt(rng, 1, 12)).padStart(2, '0');
  const year = randInt(rng, minYear, maxYear);
  return `${day}.${month}.${year}`;
}

function genPerson(rng) {
  const first = pick(rng, FIRST_NAMES);
  const last = pick(rng, LAST_NAMES);
  return `${first} ${last}`;
}

function genEmail(rng, personName, docIndex) {
  const parts = personName.split(' ');
  const local = `${asciiFold(parts[0])}.${asciiFold(parts[1])}${docIndex % 5 === 0 ? randInt(rng, 11, 98) : ''}`;
  const domain = pick(rng, EMAIL_DOMAINS);
  return `${local}@${domain}`;
}

function genAddress(rng) {
  const city = pick(rng, CITIES);
  const ilce = pick(rng, city.ilceler);
  const mah = pick(rng, MAHALLELER);
  const sok = pick(rng, SOKAKLAR);
  const no = randInt(rng, 2, 148);
  const daire = randInt(rng, 1, 24);
  if (rng() < 0.5) {
    return `${mah} Mahallesi ${sok} No: ${no} Daire: ${daire} ${ilce}, ${city.il}`;
  }
  return `${mah} Mah. ${sok} No: ${no}/${daire} ${ilce}, ${city.il}`;
}

// --- 4 Belge Türü Şablonları (Zengin Layout Blokları + Düz Metin GT) ---
function buildDocumentSpec(rng, docType, stratum, globalIdx, typeIdx) {
  const docId = `SK_${String(globalIdx + 1).padStart(3, '0')}_${docType}_${stratum}`;
  const person = genPerson(rng);
  const tckn = genValidTckn(rng);
  const phone = genTrPhone(rng, globalIdx);
  const email = genEmail(rng, person, globalIdx);
  const address = genAddress(rng);
  const birthDate = genDate(rng, 1968, 2002);
  const company = pick(rng, COMPANIES);
  const taxOffice = pick(rng, TAX_OFFICES);
  const docDate = genDate(rng, 2025, 2026);
  const dueDate = genDate(rng, 2026, 2027);

  const decoyTckn = genInvalidTcknDecoy(rng);
  const decoyVkn = genInvalidVknDecoy(rng);
  const decoyCard = genInvalidCardDecoy(rng);
  const callCenter = `0850 ${randInt(rng, 200, 299)} ${randInt(rng, 10, 99)} ${randInt(rng, 10, 99)}`;
  const shortLine = `444 ${randInt(rng, 0, 9)} ${randInt(rng, 100, 999)}`;

  const pii = [];
  const decoys = [];
  const blocks = [];
  const linesForGt = [];

  const pushTextLine = (txt, style = 'body') => {
    linesForGt.push(txt);
    blocks.push({ kind: 'line', style, text: txt });
  };

  if (docType === 'fatura') {
    const vkn = genValidVkn(rng);
    const iban = genValidTrIban(rng);
    const invoiceNo = `GIB2026${String(randInt(rng, 100000, 999999))}`;
    const amount1 = `${randInt(rng, 1200, 9800)},00 TL`;
    const amount2 = `${randInt(rng, 450, 3200)},00 TL`;
    const totalAmt = `${randInt(rng, 2400, 15900)},00 TL`;

    pii.push(
      { category: 'VKN', value: vkn },
      { category: 'PERSON', value: person },
      { category: 'TCKN', value: tckn },
      { category: 'PHONE', value: phone },
      { category: 'EMAIL', value: email },
      { category: 'ADDRESS', value: address },
      { category: 'IBAN', value: iban }
    );
    decoys.push(
      { kind: 'ORG_NAME', value: company },
      { kind: 'INVOICE_NO', value: invoiceNo },
      { kind: 'NON_BIRTH_DATE', value: docDate },
      { kind: 'NON_BIRTH_DATE', value: dueDate },
      { kind: 'INVALID_VKN_10D', value: decoyVkn },
      { kind: 'INVALID_TCKN_11D', value: decoyTckn },
      { kind: 'CALL_CENTER', value: callCenter }
    );

    blocks.push({ kind: 'banner', title: 'E-ARŞİV SATIŞ FATURASI', subtitle: company, accent: typeIdx % 4 });
    linesForGt.push('E-ARŞİV SATIŞ FATURASI');
    linesForGt.push(company);

    pushTextLine(`Fatura No: ${invoiceNo}`, 'meta');
    pushTextLine(`Fatura Tarihi: ${docDate}   |   Son Ödeme Tarihi: ${dueDate}`, 'meta');
    pushTextLine(`Sipariş Kodu: ${decoyVkn}   |   Belge Takip No: ${decoyTckn}`, 'meta');
    blocks.push({ kind: 'divider' });

    pushTextLine('SATICI BİLGİLERİ', 'section');
    pushTextLine(`Ünvan: ${company}`);
    pushTextLine(`Vergi Dairesi: ${taxOffice}`);
    pushTextLine(`Vergi Kimlik No (VKN): ${vkn}`);
    pushTextLine(`Çağrı Merkezi: ${callCenter}`);
    blocks.push({ kind: 'divider' });

    pushTextLine('ALICI / MÜŞTERİ BİLGİLERİ', 'section');
    pushTextLine(`Alıcı: ${person}`);
    pushTextLine(`T.C. Kimlik No: ${tckn}`);
    pushTextLine(`Telefon: ${phone}`);
    pushTextLine(`E-posta: ${email}`);
    pushTextLine(`Fatura Adresi: ${address}`);
    blocks.push({ kind: 'divider' });

    pushTextLine('HİZMET VE ÜRÜN KALEMLERİ', 'section');
    const tableRows = [
      ['Kalem No', 'Açıklama', 'KDV', 'Tutar'],
      ['01', 'Kurumsal Yazılım Lisans Bakım Hizmeti', '%20', amount1],
      ['02', 'Teknik Destek ve Altyapı Kurulum Bedeli', '%20', amount2],
      ['TOPLAM', 'Vergiler Dahil Ödenecek Genel Toplam', '-', totalAmt],
    ];
    blocks.push({ kind: 'table', rows: tableRows });
    for (const r of tableRows) linesForGt.push(r.join('  '));

    blocks.push({ kind: 'divider' });
    pushTextLine('ÖDEME VE BANKA BİLGİLERİ', 'section');
    pushTextLine(`IBAN: ${iban}`);
    pushTextLine('Not: Ödeme açıklamasında Fatura No bilgisini belirtiniz.', 'muted');
  } else if (docType === 'dilekce') {
    const institution = pick(rng, INSTITUTIONS);
    const eventDate = genDate(rng, 2024, 2025);
    const subjects = [
      'Arşiv Kayıt Örneği ve İşlem İnceleme Talebi',
      'Hatalı Tahakkuk Düzeltme ve İade Başvurusu',
      'Kişisel Veri Bilgi Edinme ve Güncelleme Talebi',
      'Hizmet Sözleşmesi İptal ve Bildirim Dilekçesi',
    ];
    const subject = subjects[typeIdx % subjects.length];

    pii.push(
      { category: 'PERSON', value: person },
      { category: 'TCKN', value: tckn },
      { category: 'BIRTH_DATE', value: birthDate },
      { category: 'PHONE', value: phone },
      { category: 'EMAIL', value: email },
      { category: 'ADDRESS', value: address }
    );
    decoys.push(
      { kind: 'INSTITUTION', value: institution },
      { kind: 'NON_BIRTH_DATE', value: docDate },
      { kind: 'NON_BIRTH_DATE', value: eventDate },
      { kind: 'INVALID_TCKN_11D', value: decoyTckn },
      { kind: 'INVALID_VKN_10D', value: decoyVkn }
    );

    blocks.push({ kind: 'petition_header', institution, date: docDate });
    linesForGt.push(institution);
    linesForGt.push(`Tarih: ${docDate}`);
    blocks.push({ kind: 'spacer', h: 16 });

    pushTextLine(`Konu: ${subject}`, 'section');
    blocks.push({ kind: 'spacer', h: 10 });

    const p1 = `${eventDate} tarihinde kurumunuz kayıtlarına giren ${decoyTckn} takip numaralı işlemimle ilgili belgelerin incelenmesini ve tarafıma yazılı bilgi verilmesini talep ediyorum.`;
    const p2 = `İnceleme dosyasına ait ${decoyVkn} referans kodlu evrak kapsamında gerekli kontrollerin tamamlanarak sonucun aşağıda yer alan açık adresime veya e-posta adresime bildirilmesini arz ederim.`;
    pushTextLine(p1, 'paragraph');
    blocks.push({ kind: 'spacer', h: 8 });
    pushTextLine(p2, 'paragraph');
    blocks.push({ kind: 'spacer', h: 18 });

    pushTextLine('Gereğini saygılarımla arz ederim.', 'body');
    blocks.push({ kind: 'divider' });

    pushTextLine('BAŞVURAN BİLGİLERİ', 'section');
    pushTextLine(`Başvuran: ${person}`);
    pushTextLine(`T.C. Kimlik No: ${tckn}`);
    pushTextLine(`Doğum Tarihi: ${birthDate}`);
    pushTextLine(`Telefon: ${phone}`);
    pushTextLine(`E-posta: ${email}`);
    pushTextLine(`Adres: ${address}`);
    blocks.push({ kind: 'spacer', h: 14 });
    pushTextLine(`Dosya Referans No: ${decoyVkn}   |   Kayıt Takip No: ${decoyTckn}`, 'muted');
  } else if (docType === 'sozlesme') {
    const vkn = genValidVkn(rng);
    const iban = genValidTrIban(rng);
    const contractNo = `SZL-2026-${String(randInt(rng, 1000, 9999))}`;
    const monthlyFee = `${randInt(rng, 12, 48)}.500 TL`;
    const titles = [
      'HİZMET VE TEDARİK SÖZLEŞMESİ',
      'KONUT KİRA VE KULLANIM SÖZLEŞMESİ',
      'TEKNİK BAKIM VE DESTEK SÖZLEŞMESİ',
    ];
    const title = titles[typeIdx % titles.length];

    pii.push(
      { category: 'VKN', value: vkn },
      { category: 'PERSON', value: person },
      { category: 'TCKN', value: tckn },
      { category: 'PHONE', value: phone },
      { category: 'ADDRESS', value: address },
      { category: 'IBAN', value: iban }
    );
    decoys.push(
      { kind: 'ORG_NAME', value: company },
      { kind: 'CONTRACT_NO', value: contractNo },
      { kind: 'NON_BIRTH_DATE', value: docDate },
      { kind: 'NON_BIRTH_DATE', value: dueDate },
      { kind: 'INVALID_TCKN_11D', value: decoyTckn },
      { kind: 'INVALID_VKN_10D', value: decoyVkn },
      { kind: 'SHORT_LINE', value: shortLine }
    );

    blocks.push({ kind: 'banner', title, subtitle: `Sözleşme No: ${contractNo}`, accent: (typeIdx + 1) % 4 });
    linesForGt.push(title);
    linesForGt.push(`Sözleşme No: ${contractNo}`);

    pushTextLine(`Düzenleme Tarihi: ${docDate}   |   Yürürlük Bitiş Tarihi: ${dueDate}`, 'meta');
    pushTextLine(`Arşiv Takip No: ${decoyTckn}   |   İşlem Referans No: ${decoyVkn}`, 'meta');
    blocks.push({ kind: 'divider' });

    pushTextLine('MADDE 1 - TARAFLAR', 'section');
    pushTextLine(`Kurum Ünvanı: ${company}`);
    pushTextLine(`Vergi Kimlik No: ${vkn}`);
    pushTextLine(`Destek Hattı: ${shortLine}`);
    blocks.push({ kind: 'spacer', h: 10 });

    pushTextLine(`Müşteri Adı Soyadı: ${person}`);
    pushTextLine(`T.C. Kimlik No: ${tckn}`);
    pushTextLine(`Telefon: ${phone}`);
    pushTextLine(`Tebligat Adresi: ${address}`);
    blocks.push({ kind: 'divider' });

    pushTextLine('MADDE 2 - BEDEL VE ÖDEME KOŞULLARI', 'section');
    pushTextLine(`Aylık sözleşme bedeli ${monthlyFee} olup her ayın ilk beş iş günü içinde aşağıda belirtilen banka hesabına havale edilir.`, 'paragraph');
    pushTextLine(`IBAN: ${iban}`);
    blocks.push({ kind: 'divider' });

    pushTextLine('MADDE 3 - GİZLİLİK VE VERİ GÜVENLİĞİ', 'section');
    pushTextLine('Taraflar, 6698 sayılı Kişisel Verilerin Korunması Kanunu kapsamında paylaşılan tüm kayıtları yalnızca sözleşme amacı doğrultusunda işleyeceğini kabul ve taahhüt eder.', 'paragraph');
    blocks.push({ kind: 'spacer', h: 18 });
    pushTextLine('Kurum Yetkilisi İmza / Kaşe                         Taraf İmza', 'muted');
  } else {
    // bordro_basvuru (20 Bordro + 20 Başvuru Formu)
    const isBordro = typeIdx % 2 === 0;
    const iban = genValidTrIban(rng);
    const cardObj = genValidCreditCard(rng, typeIdx);
    const grossPay = `${randInt(rng, 38, 86)}.000,00 TL`;
    const netPay = `${randInt(rng, 29, 64)}.450,00 TL`;
    const formNo = `${isBordro ? 'BRD' : 'BSV'}-2026-${String(randInt(rng, 1000, 9999))}`;
    const title = isBordro
      ? 'AYLIK ÜCRET BORDROSU VE ÖDEME ÖZETİ'
      : 'BİREYSEL BAŞVURU VE ÖDEME FORMU';

    pii.push(
      { category: 'PERSON', value: person },
      { category: 'TCKN', value: tckn },
      { category: 'BIRTH_DATE', value: birthDate },
      { category: 'PHONE', value: phone },
      { category: 'EMAIL', value: email },
      { category: 'IBAN', value: iban },
      { category: 'CREDIT_CARD', value: cardObj.formatted }
    );
    decoys.push(
      { kind: 'ORG_NAME', value: company },
      { kind: 'FORM_NO', value: formNo },
      { kind: 'NON_BIRTH_DATE', value: docDate },
      { kind: 'INVALID_CARD_16D', value: decoyCard },
      { kind: 'INVALID_TCKN_11D', value: decoyTckn },
      { kind: 'INVALID_VKN_10D', value: decoyVkn }
    );

    blocks.push({ kind: 'banner', title, subtitle: company, accent: (typeIdx + 2) % 4 });
    linesForGt.push(title);
    linesForGt.push(company);

    pushTextLine(`Belge No: ${formNo}   |   Düzenleme Tarihi: ${docDate}`, 'meta');
    pushTextLine(`Form Seri No: ${decoyCard}`, 'meta');
    pushTextLine(`Sicil / Arşiv Kodu: ${decoyTckn}   |   İşlem Onay No: ${decoyVkn}`, 'meta');
    blocks.push({ kind: 'divider' });

    pushTextLine(isBordro ? 'PERSONEL KİMLİK VE İLETİŞİM BİLGİLERİ' : 'BAŞVURAN KİMLİK VE İLETİŞİM BİLGİLERİ', 'section');
    pushTextLine(`${isBordro ? 'Personel' : 'Başvuran'}: ${person}`);
    pushTextLine(`T.C. Kimlik No: ${tckn}`);
    pushTextLine(`Doğum Tarihi: ${birthDate}`);
    pushTextLine(`Telefon: ${phone}`);
    pushTextLine(`E-posta: ${email}`);
    blocks.push({ kind: 'divider' });

    pushTextLine('ÖDEME VE HESAP BİLGİLERİ', 'section');
    if (isBordro) {
      const payRows = [
        ['Ödeme Kalemi', 'Dönem', 'Tutar'],
        ['Brüt Aylık Ücret', docDate.slice(3), grossPay],
        ['Net Ödenecek Tutar', docDate.slice(3), netPay],
      ];
      blocks.push({ kind: 'table', rows: payRows });
      for (const r of payRows) linesForGt.push(r.join('  '));
    } else {
      const appRows = [
        ['Başvuru Kalemi', 'Kapsam', 'Durum'],
        ['Bireysel Üyelik ve Kart Tanımlama', 'Standart Paket', 'Onay Bekliyor'],
        ['Otomatik Ödeme Talimatı', 'Aylık Dönem', 'Aktif'],
      ];
      blocks.push({ kind: 'table', rows: appRows });
      for (const r of appRows) linesForGt.push(r.join('  '));
    }

    blocks.push({ kind: 'spacer', h: 10 });
    pushTextLine(`IBAN: ${iban}`);
    pushTextLine(`Kredi / Banka Kartı (${cardObj.network}): ${cardObj.formatted}`);
    pushTextLine('Bilgi: Bu belge 6698 sayılı KVKK uyarınca yalnızca yetkili işlemler için düzenlenmiştir.', 'muted');
  }

  const ext = stratum === 'S4' ? 'jpg' : 'png';
  const imageFile = `${docId}.${ext}`;

  // Deterministik bozulma parametreleri
  const degradation = { stratum };
  if (stratum === 'S1') {
    degradation.fontStyle = typeIdx % 3 === 0 ? 'serif' : 'sans';
  } else if (stratum === 'S2') {
    degradation.fontStyle = typeIdx % 3 === 0 ? 'serif' : 'sans';
    degradation.gradAngleDeg = Number((rng() * 360).toFixed(1));
    degradation.gradMinFactor = Number((0.70 + rng() * 0.08).toFixed(3));
    degradation.shadowAlpha = Number((0.24 + rng() * 0.12).toFixed(3));
    degradation.shadowBlurPx = randInt(rng, 32, 52);
    degradation.shadowSeed = randInt(rng, 1, 999999);
  } else if (stratum === 'S3') {
    degradation.fontStyle = typeIdx % 3 === 0 ? 'serif' : 'sans';
    const sign = globalIdx % 2 === 0 ? 1 : -1;
    degradation.rotationDeg = Number((sign * (4.0 + rng() * 7.0)).toFixed(2)); // 4°–11°
    degradation.keystoneRatio = Number((0.04 + rng() * 0.05).toFixed(3));
    degradation.deskStyle = pick(rng, ['walnut', 'oak', 'slate', 'charcoal']);
    degradation.deskSeed = randInt(rng, 1, 999999);
  } else if (stratum === 'S4') {
    degradation.fontStyle = typeIdx % 3 === 0 ? 'serif' : 'sans';
    const sign = globalIdx % 2 === 0 ? 1 : -1;
    degradation.microRotationDeg = Number((sign * (1.2 + rng() * 1.8)).toFixed(2));
    degradation.blurRadius = Number((0.85 + rng() * 0.45).toFixed(2));
    degradation.noiseSigma = Number((5.5 + rng() * 4.0).toFixed(2));
    degradation.warmR = Number((1.04 + rng() * 0.04).toFixed(3));
    degradation.warmG = Number((0.99 + rng() * 0.02).toFixed(3));
    degradation.warmB = Number((0.86 + rng() * 0.06).toFixed(3));
    degradation.jpegQuality = randInt(rng, 65, 75);
    degradation.noiseSeed = randInt(rng, 1, 999999);
  }

  linesForGt.push(`Sayfa 1 / 1 - Ref: ${docId}`);
  const groundTruthText = linesForGt.join('\n');
  const textSha256 = crypto.createHash('sha256').update(groundTruthText, 'utf8').digest('hex').slice(0, 16);

  return {
    id: docId,
    index: globalIdx + 1,
    docType,
    docTypeLabel: DOC_TYPE_LABELS[docType],
    stratum,
    imageFile,
    imagePath: path.join(IMG_OUT_DIR, imageFile),
    degradation,
    textSha256,
    charCount: groundTruthText.length,
    wordCount: groundTruthText.trim().split(/\s+/).filter(Boolean).length,
    pii,
    decoys,
    groundTruthText,
    blocks,
  };
}

export function generateSynthKvkkCorpus({ renderImages = true } = {}) {
  ensureDir(IMG_OUT_DIR);
  ensureDir(RESULTS_DIR);

  const rng = createRng(SEED);
  const docs = [];
  let globalIdx = 0;

  // 4 belge türü × 4 bozulma katmanı × 10 belge = 160 belge (tam dengeli faktöriyel tasarım)
  for (const docType of DOC_TYPES) {
    let typeIdx = 0;
    for (const stratum of STRATA) {
      for (let k = 0; k < 10; k += 1) {
        docs.push(buildDocumentSpec(rng, docType, stratum, globalIdx, typeIdx));
        globalIdx += 1;
        typeIdx += 1;
      }
    }
  }

  // Tüm üretilen PII ve tuzak checksum doğrulama özeti
  const categoryCounts = {};
  const docTypeCounts = {};
  const stratumCounts = {};
  const decoyKindCounts = {};
  let totalPii = 0;
  let totalDecoys = 0;

  for (const d of docs) {
    docTypeCounts[d.docType] = (docTypeCounts[d.docType] || 0) + 1;
    stratumCounts[d.stratum] = (stratumCounts[d.stratum] || 0) + 1;
    for (const e of d.pii) {
      categoryCounts[e.category] = (categoryCounts[e.category] || 0) + 1;
      totalPii += 1;
      if (e.category === 'TCKN' && !isValidTckn(e.value)) throw new Error(`Invalid TCKN in ${d.id}`);
      if (e.category === 'VKN' && !isValidTurkishVkn(e.value)) throw new Error(`Invalid VKN in ${d.id}`);
      if (e.category === 'IBAN' && !isValidIban(e.value)) throw new Error(`Invalid IBAN in ${d.id}`);
      if (e.category === 'CREDIT_CARD' && !isValidCreditCard(e.value)) throw new Error(`Invalid CC in ${d.id}`);
    }
    for (const dec of d.decoys) {
      decoyKindCounts[dec.kind] = (decoyKindCounts[dec.kind] || 0) + 1;
      totalDecoys += 1;
      if (dec.kind === 'INVALID_TCKN_11D' && isValidTckn(dec.value)) {
        throw new Error(`Decoy TCKN unexpectedly valid in ${d.id}`);
      }
      if (dec.kind === 'INVALID_VKN_10D' && isValidTurkishVkn(dec.value)) {
        throw new Error(`Decoy VKN unexpectedly valid in ${d.id}`);
      }
      if (dec.kind === 'INVALID_CARD_16D' && isValidCreditCard(dec.value)) {
        throw new Error(`Decoy CC unexpectedly valid in ${d.id}`);
      }
    }
  }

  // Tam gövde (yalnızca /tmp içinde tutulur, git'i şişirmez)
  fs.writeFileSync(
    FULL_CORPUS_TMP_PATH,
    JSON.stringify({ seed: SEED, totalDocuments: docs.length, documents: docs }, null, 2),
    'utf8'
  );

  // Görüntüleri Python PIL+NumPy ile üret
  let renderMeta = null;
  if (renderImages) {
    const pyScript = path.join(__dirname, 'render_synth_images.py');
    const stdout = execFileSync('python3', [pyScript, FULL_CORPUS_TMP_PATH, IMG_OUT_DIR], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    renderMeta = JSON.parse(stdout);

    // S3 ground-truth köşelerini ve boyutları /tmp tam gövdeye ekle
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
      FULL_CORPUS_TMP_PATH,
      JSON.stringify({ seed: SEED, totalDocuments: docs.length, documents: docs }, null, 2),
      'utf8'
    );
  }

  // Repoda saklanacak kompakt ground_truth_manifest.json (ham metin blobu yok)
  const manifest = {
    benchmarkName: 'WasmDoc-Synth-KVKK-160',
    datasetType: 'supplementary_synthetic_realistic_validation',
    separationNotice:
      'Bu veri seti 100% sentetik-gerçekçi ek doğrulama kıyaslamasıdır; 22 gerçek iPhone 13 fotoğrafı (122 PII) sonuçlarından tamamen ayrı raporlanır.',
    generatedAt: new Date().toISOString(),
    seed: SEED,
    imageStoragePath: IMG_OUT_DIR,
    reproducibilityCommand:
      'node --import ./benchmarks/step1/esm_loader.mjs benchmarks/paper_upgrades/synth_kvkk/generate_synth_kvkk.mjs',
    totalDocuments: docs.length,
    totalPiiEntities: totalPii,
    totalDecoyEntities: totalDecoys,
    checksumVerification: {
      allTcknValidMod10_11: true,
      allVknValidTurkishMod10: true,
      allIbanValidIso13616Mod97: true,
      allCreditCardsValidLuhnWithKnownPrefix: true,
      allDecoyNumbersVerifiedInvalidChecksum: true,
    },
    countsByDocType: docTypeCounts,
    countsByStratum: stratumCounts,
    stratumDescriptions: STRATUM_DESCRIPTIONS,
    countsByPiiCategory: categoryCounts,
    countsByDecoyKind: decoyKindCounts,
    documents: docs.map((d) => ({
      id: d.id,
      index: d.index,
      docType: d.docType,
      stratum: d.stratum,
      imageFile: d.imageFile,
      imageWidth: d.imageWidth || null,
      imageHeight: d.imageHeight || null,
      fileSizeBytes: d.fileSizeBytes || null,
      textSha256: d.textSha256,
      imageSha256: d.imageSha256 || null,
      charCount: d.charCount,
      wordCount: d.wordCount,
      piiCount: d.pii.length,
      piiCategories: d.pii.map((x) => x.category),
      decoyCount: d.decoys.length,
      degradation: d.degradation,
    })),
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  return { manifest, docs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const skipRender = process.argv.includes('--no-render');
  const { manifest } = generateSynthKvkkCorpus({ renderImages: !skipRender });
  console.log(
    JSON.stringify(
      {
        status: 'ok',
        seed: manifest.seed,
        totalDocuments: manifest.totalDocuments,
        totalPiiEntities: manifest.totalPiiEntities,
        totalDecoyEntities: manifest.totalDecoyEntities,
        countsByDocType: manifest.countsByDocType,
        countsByStratum: manifest.countsByStratum,
        countsByPiiCategory: manifest.countsByPiiCategory,
        manifestPath: MANIFEST_PATH,
        imageStoragePath: IMG_OUT_DIR,
      },
      null,
      2
    )
  );
}
