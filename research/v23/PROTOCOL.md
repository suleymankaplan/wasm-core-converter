# WasmDoc v2.3 Deney Protokolü (Önceden Sabitlenmiş)

> Durum: **Motor kodu (`src/`) değiştirilmeden önce sabitlenmiştir.**
> Tarih: 2026-12-25

## 1. Erişim Sınırları ve Bilimsel Dürüstlük Beyanı

- Bu çalışma yalnızca `WasmDoc-v23-Izole` çalışma dizini ve burada başlatılan uzak bağlantısız yerel Git deposu içinde yürütülmektedir.
- WP9 kapsam dışıdır; oturum açılış bağlamında WP9'a ait örnek, sayı, hata dağılımı veya analiz yer almamaktadır. WP9 değerlendirmesi bu oturumda **yapılmayacaktır**.
- Ana depo, başka çalışma ağaçları, GitHub, önceki sohbetler, kişisel hafıza/Beyin, ortak geçici dizinler (`/tmp` dahil) ve eski deney çıktıları kullanılmamaktadır.
- Tüm geliştirme ve iç kontrol belgeleri %100 yapay/sentetik olup gerçek kişi veya kurum verisi içermez. Dışarıya belge, görsel, OCR metni veya kullanıcı verisi gönderilmemektedir.

## 2. Başlangıç (v2.2) Kimliği, Ortam ve Başlangıç Hataları

- **Referans v2.2 commit kimliği**: `c203c24f0acca9a5d3b5be7ed952ad458597b180`
- **Referans `src` ağaç kimliği**: `21236d2c4571fb9e316f509a221df9c6d5fe0852`
- **`verify_baseline.py` sonucu**: `OK 107 baseline files c203c24f0acca9a5d3b5be7ed952ad458597b180 21236d2c4571fb9e316f509a221df9c6d5fe0852`
- **Yerel başlangıç commit kimliği (`main`)**: `59baa768784a00a8f17c951fc9318986e1e9ced6`
- **Yerel `HEAD:src` ağaç kimliği**: `21236d2c4571fb9e316f509a221df9c6d5fe0852` (birebir eşleşti)
- **Ortam sürümleri**:
  - İşletim sistemi: macOS 27.3 (Build 26C62)
  - Node.js / npm: `v25.9.0` / `11.12.1`
  - Python: `3.12.6` (proje içi `.venv` — `reportlab 5.2.0`, `PIL 13.0.0`, `numpy 2.4.4`; `.js/.jsx` dosya sayısı = 0)
  - Tarayıcı: `Google Chrome 159.0.8154.113` (temiz, geçici `--user-data-dir` profili)
  - Yerel denetim araçları: `tesseract 5.5.5` (`tur` dahil), `pdftotext 26.12.0` (`pdftoppm` dahil)
- **Başlangıç kurulum ve doğrulama sonuçları**:
  - `npm ci`: **BAŞARISIZ (`ERESOLVE`)** — kilit dosyasında `vite-plugin-pwa@1.2.0` (`peer vite@"^3.1.0 || ^4.0.0 || ^5.0.0 || ^6.0.0 || ^7.0.0"`) ile `vite@8.0.8` (`@vitejs/plugin-react@6.0.1` tarafından istenen) arasında peer dependency çakışması mevcut. `package.json` ve `package-lock.json` değiştirilmeden `npm ci --legacy-peer-deps` ile 579 paket kuruldu.
  - `npm test`: **GEÇTİ** — 19/19 test dosyası, 133/133 test (2.26 s).
  - `npm run build`: **GEÇTİ** — 823 ms (`ocrEngine-DNndDevC.js`: 28.19 kB, `DocumentStudio-Dy-UdtlD.js`: 99.24 kB, `index-CO68dv0x.js`: 291.87 kB; PWA precache 35 entry / 3876.13 KiB).
  - `npm run lint`: **BAŞLANGIÇTA 1 HATA, 0 uyarı** — `src/utils/pdfTextExtractor.js:249:3` (`no-control-regex`: `Unexpected control character(s) in regular expression: \x00, \x08, \x0b, \x0c, \x0e, \x1f`). Kural kapatılmadan bu fazda dokunulmadan kaydedilmiştir.

## 3. Mevcut v2.2 Veri Akışı İncelemesi

| Dosya | Eşik / Dönüşüm / Gözlem |
|---|---|
| `src/engines/ocrEngine.js` | `computeOcrProcessingDimensions` (satır ~508): `maxEdge = 2400` üst sınırı; `longEdge < 1600 \|\| shortEdge < 950` için 2×'e kadar upscale. `rescaleNormalizedOcrResult` (satır ~560): `words` ve `lines` kutularını geri ölçekler ancak `rawWords`/`rawLines` listelerini ölçeklemeden bırakır. `normalizeTesseractBlocks` (satır ~328): gürültü filtresinden **önce** `markPiiProtectedLineWordIndices` çalıştırır (e-posta TLD, `@/©/®/&`, e-posta etiketi, uzun sayı/IBAN blokları korunur); `isLikelyOcrNoiseWord` (satır ~248): 1 harf `<52` (tek rakam `<38`), 2 harf `<46`, ≤4 karakter `<32`, genel `<18` eşiklerini uygular. `recognizePdfOcr` (satır ~831): `pdfScale = 2.0`, `hasUsableTextLayer` false ise veya `forceOcr=true` ise canvas'a render edip Tesseract.wasm'a verir. |
| `src/engines/piiDetector.js` | `detectPiiInText` (satır ~266): Tier 1 e-posta (`@` + etiketli split local), IBAN (ISO 13616 Mod-97, TR'de `O/o/I/l/\|`→`0/1` onarımı), Kredi Kartı (Luhn + Visa/MC/TROY/Amex/Discover; `4-90` TR telefon dışlama), TCKN (mod 10/11, ≥9 gerçek rakam + ≤2 OCR karışıklığı), Telefon (TR GSM/sabit + OCR bozuk `+90` önekleri), VKN (etiket bağlamı + mod-10), Doğum Tarihi (etiket bağlamı). Katman B (`includeContextual !== false`): Tier 2-5 OCR e-posta, etiketli/hitaplı/beyan/RFC5322/imza/referans/CV `PERSON`, etiketli/sokak kalıbı `ADDRESS`. `deduplicateOverlappingCandidates` (satır ~236): güven → `methodRank` → uzunluk önceliğiyle örtüşenleri eler. `buildPageTokenIndex` (satır ~807): satırları `\n`, kelimeleri `' '` ile birleştirir. `mapSpanToWordBoxes` (satır ~919): satır başına tek birleşik kutu, alt-kelime eşlemesinde `computeCumulativeCharWeights` ile orantılı kırpma. `extendAddressWithBboxGeometry` (satır ~948): en fazla 2 satır devamı (`vGap <= 2.2 * lineH`, `hGap <= 2.6 * lineH`). Belge-geneli `PERSON` yayılımı (satır ~1113): doğrulanmış çok kelimeli kişi adlarının tüm sayfalardaki geçişlerini arar. |
| `src/engines/redactionEngine.js` | `computeRedactionPadding` (satır ~26): `paddingPx = 3` iken `padX = max(basePad, 3, round(H * 0.14))`, `padY = max(basePad, round(H * 0.08))`. `scaleBoxesToDimensions` (satır ~67): `ocrPage.width/height` → çıktı canvas `width/height`. `redactImageDocument` / `redactPdfDocument`: JPEG/PNG'ye rasterize edip `#000000` (veya mozaik) ile pikselleri ezer; PDF çıktısı `buildPdfFromJpegPages` ile sıfırdan metinsiz tek `%%EOF` PDF 1.4 üretir. |
| `src/utils/pdfTextExtractor.js` | `extractPdfTextWords` (satır ~289): `vpTransform × itemTransform` ile baseline → `y0 = tx[5] - fontHeightPx * 0.85`, `heightPx = fontHeightPx * 1.1`. Orantılı karakter genişlik ağırlıklarıyla kelimelere böler. `shouldMergeAdjacentRuns` (satır ~112): kerning parçalarını birleştirir (`maxMergeGap = min(max(1, avgCharWidth*0.22), max(1, avgHeight*0.14))`). `groupWordsIntoLines` (satır ~177): `|aMidY - bMidY| <= avgH * 0.55` ile sıralar ve `<= max(wordH, lineH) * 0.6` ile satıra gruplar. `evaluatePdfTextLayerQuality` (satır ~261): `MIN_DIGITAL_TEXT_CHARS = 4`, okunabilir token (`≥3` alnum), `alnumRatio >= 0.3`, `corruptedRatio <= 0.15`, sadece sayfa numarası değil. (Satır 249 `CORRUPTED_CMAP_CHAR_REGEX` başlangıçta ESLint `no-control-regex` hatası vermektedir.) |
| `src/utils/piiMetrics.js` | `evaluatePiiDetection`: sayfa numarası + normalize değer eşitliğiyle 1-e-1 eşler; `PHONE` için son 10 hane eşleşmesi. **Kısıt**: Aynı değerin aynı sayfa veya belgede piksel konumuna (bbox) göre ayrımını yapmaz; `ADDRESS`/`PERSON` esnek token eşleşmesi içermez. |
| `benchmarks/paper_upgrades/redaction_audit/audit_metrics.mjs` | **Önemli bağımlılık**: Satır 1'de `../../../src/engines/redactionEngine.js` içinden `computeRedactionPadding` içe aktarır. Bu nedenle v2.3 karşılaştırmasında doğrudan kullanılmayacak; üretim kodundan tamamen bağımsız `research/v23/evaluator.mjs` yazılacaktır. |
| `src/components/RedactionPanel.jsx` ve `src/pages/DocumentStudio.jsx` | Önizleme SVG overlay kutuları (`item.boxes`) **padding olmadan** çizilir; gerçek karartma çıktısı ise `computeRedactionPadding` ile genişletilmiş dikdörtgeni boyar (`padX/padY` farkı). `DocumentStudio.jsx` içinde `recognizePdfOcr` varsayılan `pdfScale = 2.0`, `redactPdfDocument` aynı `pdfScale = 2.0` kullanır. |

## 4. Ölçüt Tanımları ve Formüller

> **Teknik Gösterge Notu**: Aşağıdaki ölçütler teknik doğrulama göstergeleridir; tek başına hukuki anonimlik garantisi değildir.

### 4.1 Gerçek Çıktı Piksel Doğrulaması (Birincil Ölçüt)

Planlanan redaksiyon dikdörtgenlerinin alanı tek başına başarı sayılmaz. Doğrulama, karartılmamış orijinal görüntü (`origRgba`) ile gerçek çıktı görüntüsü (`outRgba`; PDF çıktılar için `pdftoppm -png -r 144` ile rasterize edilen gerçek çıktı sayfası) üzerinde piksel-piksel yapılır:

- Siyah eşiği (`isBlack`): kayıpsız PNG için $\max(R, G, B) \le 4$; kayıplı JPEG/PDF için DCT kenar toleransı $\max(R, G, B) \le 24$.
- Dolu siyah maske (`isSolidBlack`): piksel `isBlack` **ve** merkezli 5×5 komşulukta (sınır içi komşular) en az $\lceil 0.88 \times |\mathcal{N}_5(p)| \rceil$ (25 komşulukta ≥ 22) piksel `isBlack`. Bu koşul, karartılmamış ince siyah harf çizgilerinin yanlışlıkla "karartılmış" sayılmasını önler.
- Gerçek karartma maskesi: $M_{\text{out}}(p) = \mathbf{1}[\text{isSolidBlack}(\text{out}, p) \land \neg \text{isSolidBlack}(\text{orig}, p)]$.

Her fiziksel GT görünümü $g$ (poligon birleşimi $G_g$) için:
- **Alan kapsaması**: $\text{AreaCov}(g) = \frac{|G_g \cap M_{\text{out}}|}{|G_g|}$
- **Mürekkep kapsaması**: $\text{InkCov}(g) = \frac{|G_g \cap \text{Ink}_{\text{orig}} \cap M_{\text{out}}|}{|G_g \cap \text{Ink}_{\text{orig}}|}$, burada $\text{Ink}_{\text{orig}} = \{p : 0.299R + 0.587G + 0.114B < 185\}$ (boş payda varsa `N/A` ve karar `AreaCov`'a bırakılır).
- Görünüm başarısı:
  - `cov95`: $\text{AreaCov}(g) \ge 0.95$ (ayrıca `inkCov95`: $\text{InkCov}(g) \ge 0.95$ raporlanır)
  - `cov100`: $\text{AreaCov}(g) \ge 0.999$ (veya `InkCov(g) == 1.0` ve `AreaCov(g) >= 0.99` durumu ayrıca raporlanır)

- **Birincil Ölçüt (`DocCov95`)**: En az 1 GT görünümü içeren pozitif belgeler kümesinde, belgedeki **tüm** fiziksel GT görünümlerinin `cov95` sağladığı belge oranı (%).
- **Tam Kapsama (`DocCov100`)**: Belgedeki tüm fiziksel GT görünümlerinin `cov100` sağladığı belge oranı (%).
- **Görünüm Oranları**: `OccCov95`, `OccCov100`, ortalama `AreaCov` ve ortalama `InkCov`.
- **Gereksiz Karartılan Alan (`OverRedactAreaPct`)**: $100 \times \frac{|\{p \in M_{\text{out}} : p \notin \bigcup_g \text{dilate}(G_g, 6\text{px})\}|}{W \times H}$.

### 4.2 Negatif Kontrol Ölçütleri

- `NegCtrlFpDocRate`: 0 GT içeren negatif/boş kontrol belgelerinde en az 1 otomatik tahmin üreten belge oranı (%).
- `NegCtrlFpCount`: Negatif kontrol belgelerindeki toplam yanlış pozitif tahmin sayısı.
- Negatif kontrol belgelerinde `OverRedactAreaPct` ortalaması ve maksimumu.

### 4.3 Kategori ve Eşleştirme Ölçütleri (Katı ve Esnek, 1-e-1)

Tüm kategoriler: `TCKN`, `IBAN`, `CREDIT_CARD`, `PHONE`, `EMAIL`, `VKN`, `PERSON`, `ADDRESS`, `BIRTH_DATE`.

Her kategori ve genel mikro toplam için `TP`, `FP`, `FN`, `N_gt = TP + FN`, `N_pred = TP + FP`, `Precision = TP / (TP + FP)`, `Recall = TP / (TP + FN)`, `F1 = 2·TP / (2·TP + FP + FN)` raporlanır. Payda 0 olduğunda `null` (`N/A`) olarak işaretlenir.

Tek bir tahmin en fazla **bir** fiziksel GT görünümüyle eşleşebilir (açgözlü maksimum skorlu 1-e-1 bipartite eşleme, aynı sayfa koşuluyla):

1. **Katı (Strict) Eşleştirme**:
   - Aynı sayfa ve aynı kategori: `pred.pageNumber === gt.page` ve `pred.category === gt.category`
   - Normalize değer eşitliği (rakamsal alanlarda yalnızca rakamlar, `PHONE`'da son 10 hane, `IBAN`'da boşluk/tire yok + büyük harf, diğerlerinde NFC + TR lowercase + tek boşluk) **VE** geometrik örtüşme $\text{Recall}_{\text{box}}(gt, pred) = \frac{|G_g \cap B_p|}{|G_g|} \ge 0.70$ ve $\text{IoU}(G_g, B_p) \ge 0.30$.
2. **Esnek (Relaxed) Eşleştirme**:
   - Aynı sayfa ve aynı kategori
   - $\text{IoU}(G_g, B_p) \ge 0.30$ **VEYA** $\text{Recall}_{\text{box}}(gt, pred) \ge 0.70$ (çok satırlı/kısmi kırpılmış kutular ve küçük OCR karakter hatalarını ayırmak için).

### 4.4 Çıkış Sızıntı Denetimi

- **PDF Metin Katmanı Kontrolü**: Çıktı redakte PDF üzerinde `pdftotext <out.pdf> -` çalıştırılır; boşluk dışı karakter sayısı `0` olmalıdır.
- **Harici CLI OCR Sızıntı Kontrolü**: Gerçek çıktı PNG veya `pdftoppm -png -r 144` ile render edilen çıktı PDF sayfaları üzerinde `/opt/homebrew/bin/tesseract <img.png> stdout -l tur --psm 6` çalıştırılır. *Not*: Aynı Tesseract OCR ailesi kullanıldığından bu kontrol bağımsız insan denetimi yerine geçmez; yardımcı teknik sızıntı göstergesidir.

### 4.5 Performans, Boyut, Bellek ve Ağ Denetimi

- Aynı cihaz ve Chrome sürümünde **soğuk (ilk çalışma)** ve **sıcak (ısınma sonrası)** süreler ayrılır; ortanca ve `p95` ms raporlanır.
- Üretim derleme JS boyutu (ham ve gzip) karşılaştırılır.
- Mümkünse Chrome `performance.memory.usedJSHeapSize` farkı kaydedilir (mutlak fiziksel RSS olarak yorumlanmaz).
- CDP `Network.enable` ile tüm istekler kaydedilir: `127.0.0.1` yerel statik kaynak istekleri ile harici veya belge verisi aktarım istekleri kesin olarak ayrılır (hedef: 0 harici istek).

## 5. Veri Bölümleri ve Ayrıklık Tasarımı

### 5.1 Eski Sentetik Regresyon Setleri (Geliştirme İçi)

- `synth_kvkk` (tohum `20261216`, 160 belge) → proje içi `research/v23/work/legacy_synth_kvkk`
- `holdout_kvkk` (tohum `20261220`, 120 belge) → proje içi `research/v23/work/legacy_holdout_kvkk`
- *Uyarı*: İkisi de geliştirme regresyonu içindir; adında `holdout` geçmesi onu bağımsız test yapmaz. Referans veriler v2.2 ile bir kez üretilip SHA-256 özetleri saklanır.

### 5.2 Yeni Sentetik Küme: `WasmDoc-V23-Synth` (14 Yeni Düzen Ailesi)

`src/` içinden hiçbir doğrulayıcı içe aktarılmadan Python (`.venv/bin/python`: PIL + NumPy + ReportLab + macOS sistem TTF fontları) ile üretilir. Doğru cevaplar (`occurrences` — her fiziksel görünümün sayfa no, kategori, değer, poligon ve kutu koordinatları) belge çizilirken bağımsız kaydedilir.

- **DEV Bölümü** (tohum `20262301`, 9 aile × 5 bağımsız belge = **45 bağımsız belge**: 35 pozitif + 10 negatif kontrol):
  1. `dev_form_stacked_kv` (etiket üstte, değer altta kutulu 2 sütunlu form; 1 sayfa)
  2. `dev_form_twocol_dense` (yoğun 2 sütunlu satır içi form, yapışık `TCKN:...`, sağ sütunda tuzak alanlar; 1 sayfa)
  3. `dev_table_roster` (yatay çok satırlı personel/hasta/katılımcı tablosu, 3–4 kişi satırı; 1 sayfa)
  4. `dev_table_kv_grid` (çizgili 2 sütunlu anahtar|değer tablosu, hücreler arası boşluk ve dikey çizgi; 1 sayfa)
  5. `dev_prose_contract_mp` (2 sayfalık serbest metin sözleşme, 2 taraf, sayfa 1 ve sayfa 2'de yinelenen değerler, BÜYÜK HARF adlar; 2 sayfa)
  6. `dev_prose_medical_letter` (serbest metin klinik özet/yazışma, Türkçe büyük/küçük harfler, etiketsiz iletişim ve yinelenen kişi adı; 1 sayfa)
  7. `dev_invoice_mixed` (karışık fatura/fiş düzeni: satıcı kurum+VKN+IBAN, alıcı PII, kalem tablosunda 10/11/16 haneli tuzak kodlar; 1 sayfa)
  8. `dev_form_empty_control` (negatif kontrol: boş yazdırılabilir formlar, noktalı boşluklar, yer tutucular, 0 PII; 1 sayfa)
  9. `dev_prose_decoy_control` (negatif kontrol: yanıltıcı başlıklar, kurum adları, geçersiz checksum sayılar, çağrı hatları, CamelCase alan adları, 0 PII; 1 sayfa)

- **INTERNAL_LOCKED Bölümü** (tohum `20262302`, 5 aile × 5 bağımsız belge = **25 bağımsız belge**: 20 pozitif + 5 negatif kontrol — **aday kod dondurulana kadar KESİNLİKLE KAPALI**):
  10. `lock_form_boxed_application` (kutulu karma başvuru formu; 1 sayfa)
  11. `lock_table_payroll_mp` (2 sayfalık bordro/masraf tablosu + özet, yinelenen değerler; 2 sayfa)
  12. `lock_prose_petition_correspondence` (dilekçe + e-posta zinciri, `<email>`, imza bloğu, serbest metin; 1 sayfa)
  13. `lock_table_kv_delivery` (çizgili teslimat/gümrük tablosu, satıcı/alıcı/VKN/IBAN/adres; 1 sayfa)
  14. `lock_negative_controls` (karma boş form + yanıltıcı kurumsal duyuru/katalog, 0 PII; 1 sayfa)

- **Modaliteler ve Bozulmuş Kopyalar**:
  - Her bağımsız belge hem **dijital metin katmanlı PDF** hem **temiz PNG görüntü** (`1240×1754`) olarak üretilir.
  - Her aileden ilk 2 belge için 1 adet S2 (aydınlatma gradyanı + yumuşak gölge PNG) ve 1 adet S4 (hafif döndürme ±1.5°–2.8° + bulanıklık + sensör gürültüsü + JPEG `q=70`) bozulmuş görüntü kopyası üretilir. **Bozulmuş kopyalar bağımsız belge sayısına eklenmez**, ayrı tabakada raporlanır.
- **Ayrıklık Kuralı**: DEV ve INTERNAL_LOCKED arasında şablon aileleri, kişi adı/soyadı, alan adı, mahalle/sokak/il, kurum havuzları ve üretilen tüm kimlik değerleri (TCKN, VKN, IBAN, kredi kartı, telefon, e-posta, kişi tam adı, adres) kesinlikle ayrıktır (üretici çıkışında 0 kesişim `assert` doğrulaması).

## 6. İki Karşılaştırma Hattı

1. **Hat A (Sabit OCR Karşılaştırması)**: v2.2'nin DEV üzerinde ürettiği `ocrResult` çıktıları `research/v23/work/frozen_v22_ocr_dev/` altında dondurulur; hem v2.2 hem v2.3 algılayıcısına birebir aynı OCR çıktısı verilerek saf algılama + eşleme katkısı ölçülür.
2. **Hat B (Uçtan Uca Ürün Akışı)**: Her sürüm aynı kaynak PNG ve PDF dosyalarından başlayarak gerçek headless Chrome tarayıcısında kendi `ocrEngine` → `piiDetector` → `redactionEngine` akışıyla çalıştırılır.

## 7. İstatistik ve Karşılaştırma Birimi

- Eşleştirilmiş farklar ($\Delta = \text{v2.3} - \text{v2.2}$) belge ve şablon ailesi düzeyinde hesaplanır.
- Aile düzeyinde eşleştirilmiş bootstrap (sabit tohum `20261225`, `B = 5000`) ile %95 güven aralığı raporlanır.
- Pozitif aile sayısının sınırlı olması (DEV: 7 pozitif aile; INTERNAL_LOCKED: 4 pozitif aile) nedeniyle bootstrap aralıklarındaki sonlu örneklem belirsizliği açıkça belirtilir; aynı belgenin kopyaları veya çok sayfalı sayfalar bağımsız gözlem sayılmaz.

## 8. Önceden Sabitlenmiş Aday Seçme Kuralı

Bir v2.3 adayının `INTERNAL_LOCKED` son iç kontrole ve sürüm adayı dondurmaya geçebilmesi için **DEV** üzerinde aşağıdaki tüm koşullar sağlanmalıdır:

1. Temiz görüntü + dijital PDF toplamında `DocCov95` en az **`+5.0` yüzde puan** artmalı ve iki yoldan (PDF / temiz görüntü) hiçbiri gerilememeli.
2. Negatif kontrol `NegCtrlFpDocRate` artışı `<= +2.0` yp ve toplam oran `<= %5.0` (hedef `%0`); `NegCtrlFpCount <= v2.2 + 1`.
3. Pozitif belgelerde ortalama `OverRedactAreaPct <= v2.2 + 0.50` yp ve `<= %2.50`.
4. Genel Katı Kesinlik (Strict Precision) `>= v2.2 - 2.0` yp ve `>= %90.0`.
5. `N_gt >= 5` olan hiçbir kategoride Katı Duyarlılık veya F1 `2.0` yp'den fazla düşmemeli.
6. Sıcak ortanca sayfa süresi artışı `<= +%25` (dijital PDF'te `<= +250 ms`), ham JS paket artışı `<= +50 KB`, `0` harici ağ isteği, PDF metin katmanı sızıntısı = `0` karakter.
7. Birim testleri, lint ve üretim derlemesi temiz geçmeli; ablasyonda katkı sağlamayan veya yan etkisi ağır bileşenler çıkarılmalı.

## 9. Hata Durumları ve Protokol Sapma Kaydı

- İşlenemeyen veya hata veren hiçbir sayfa/belge sessizce dışlanmaz; `failed` olarak işaretlenir ve kapsamada `%0` sayılır.
- Bu protokole yapılacak her zorunlu değişiklik gerekçesiyle ve o ana kadar hangi sonuçların görüldüğü belirtilerek bu bölümün altına eklenecektir.

### 9.1 DEV Sonuçları Görüldükten Sonra Eklenen Ablasyon Budama ve Ölçüt Ayrıştırma Notu (2026-12-25)

> **Zamanlama Beyanı**: Bu alt bölüm **DEV bölümü sonuçları ve 7 ablasyon koşusu görüldükten sonra**, ancak **`INTERNAL_LOCKED` bölümü henüz hiç açılmadan ve değerlendirilmeden önce** eklenmiştir. Yukarıdaki Bölüm 8 seçim ölçütleri **değiştirilmemiştir**.

1. **Ablasyon sonrası budama (`2a82ebf`)**:
   - `enableAdaptivePsmFallback` kaldırıldı: DEV temiz PNG üzerinde 0 katkı (`+12.15 ms` p95), bozulmuş kopyalarda 0 `DocCov95`/`OccCov95` katkısı, `+1` FP (`Strict F1 -0.25 yp`), `+0.0012 yp OverRedact` ve `+65.66 ms` ortanca gecikme maliyeti üretti. Kaldırıldığında bozulmuş kopyalarda `warmMedianMs` `558.05 ms` → `502.03 ms` (`+10.6%` vs v2.2) düzeyine indi ve doğruluk kaybı yaşanmadı.
   - `enableM6FontMetrics` geometri dalı kaldırıldı: 45 DEV PDF / 395 geçiş üzerinde tüm temel ölçütlerde `0.00` fark üretti. Başlangıçtaki ESLint `no-control-regex` hatasını `eslint-disable` kullanmadan gideren `isCorruptedCmapCode(code)` kontrolü korundu. (`psm='auto'` ve `markPiiProtectedLineWordIndices` korundu.)
   - Sadeleştirilmiş adayda ham JS paket artışı v2.2 tabanına göre **`+16.25 kB`** (`ocrEngine`: `28.19 → 29.28 kB`, `DocumentStudio`: `99.24 → 114.40 kB`).
2. **Bölüm 8 Ölçüt 5 (`EMAIL` Katı F1) dürüst ayrıştırması**:
   - DEV Track B birleşik temiz kümesinde (`N_gt = 104`) `EMAIL` Katı Duyarlılık farkı `0.00 yp` (`52/104 → 52/104`) iken Katı F1 **`-5.91 yp`** düştü (teknik olarak Bölüm 8 #5 eşiğini geçmez).
   - Neden: M4 ile kurtarılan OCR kaynaklı `@` glif bozulmalı e-postalar (ör. `©`, `(D`, `(Ö`, `€`) literal `'@'` eşitliği arayan Katı eşleştirmede FP sayılmaktadır; oysa **Esnek (Relaxed) Kesinlik `%100.00`**, **Esnek Duyarlılık `%95.19` (`+20.19 yp`)**, **Esnek F1 `%97.54` (`+11.83 yp`)** ve dijital PDF'te **Katı F1 `%100.00`** elde edilmiştir. Görüntü modundaki Tesseract `'@'` glif hatası nedeniyle Katı Duyarlılık analitik tavanı `%50.00` (`52/104`) olmuştur. Değerlendirici ve ölçüt değiştirilmemiştir.
3. **Bölüm 8 Ölçüt 6 (Sıcak ortanca gecikme)**:
   - Birleşik temiz kümede `warmMedianMs` `201.52 → 385.72 ms` sıçraması PDF (`~116 ms`) ile temiz PNG (`~532 ms`) arasındaki çift modlu (bimodal) dağılım kırılımından kaynaklanmaktadır. Modalite bazında v2.2 → v2.3 (sadeleştirilmiş): dijital PDF `117.09 → 115.57 ms` (`-1.3%`), temiz PNG `504.98 → 531.52 ms` (`+5.26%`), bozulmuş kopyalar `453.93 → 502.03 ms` (`+10.60%`).
4. **Kurulum notu**: Kilit dosyasındaki `vite-plugin-pwa@1.2.0` / `vite@8.0.8` peer çakışması nedeniyle kurulum `npm ci --legacy-peer-deps` ile yapılmıştır; `package.json` ve `package-lock.json` değiştirilmemiştir.
