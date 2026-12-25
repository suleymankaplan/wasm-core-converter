# WasmDoc v2.4 · Tarayıcıda Türkçe Kişi Adı Tanıma (NER) Bilimsel Raporu

**Tarih:** 2026-12-25  
**Başlangıç Commit (`BASE`):** `452d2367b157080fe96c1e9861c67226ac8abcf3` (v2.3 kaynak ağacı: `src=d108711ea6f0368701ca9a84625969ef5a18e762`, `public=2f6c42ffdb1552e6f7bbad996f570d7f9f8f0f3a`)  
**Protokol Commit:** `21aa1e7` (`research/v24/PROTOCOL.md`, motor kodundan önce kilitlenmiştir)  
**Aday Dondurma Commit (`CANDIDATE_FREEZE`):** `4ba216d3d35890264564b767d3f92190d5a1cef5`  
**Model:** `akdeniz27/bert-base-turkish-cased-ner@99995f7d2be4b3a28c74f0d36ee97f8c04ee0571` (MIT, dinamik INT8 `Q_full`, `110.843.381` bayt, SHA-256: `aec84ec5d4c5ab17da1ace91523309d8c13e9fdf10cd2a00035c661a22a7bd81`)  
**Çalışma Zamanı:** `onnxruntime-web 1.31.1` (`ort.wasm.bundle.min.mjs`, WASM CPU SIMD, `numThreads=1`, Web Worker)  
**Karar Eşikleri (`cal` üzerinden sabitlendi):** `autoSelectThreshold = 0.90`, `reviewThreshold = 0.50`  
**Varsayılan Durum:** Deneysel seçenek **başlangıçta kapalıdır** (`enableTurkishNer = false`).

---

## 1. Yönetici Özeti ve Üç Ayrı Karar

1. **Entegrasyon çalışıyor:** **Evet.** Gerçek öğrenilmiş Türkçe BERT NER modeli (`Q_full` INT8) harici CDN/API ve Python sunucusu olmadan tarayıcıda Web Worker içinde WASM CPU ile yüklenmekte, SHA-256 bütünlük doğrulamasından geçmekte, `buildPageTokenIndex` → `mapSpanToWordBoxes` hattıyla koordinatlı kişi adı bulguları üretmekte ve dışa aktarılan PDF/PNG dosyalarını kalıcı olarak karartmaktadır (`0` dış ağ isteği, `5/5` üretim E2E senaryosu geçti).
2. **Ölçülen fayda var:** **Evet.** `CANDIDATE_FREEZE` sonrasında **yalnızca bir kez** açılan ayrılmış iç kontrol (`locked_control`, 60 temel belge: 40 pozitif, 20 negatif + ayrı katmanda 12 bozulmuş kopya) üzerinde hibrit **D** kolu, kural tabanlı **B** koluna kıyasla:
   - Dijital PDF: `PersonOccCov95` `%0,00` → **`%92,31`** (**`+92,31` pp**, eşleştirilmiş `%95` aile GA `[88,75, 96,25]`)
   - Taranmış PDF (görüntü gömülü): `PersonOccCov95` `%0,00` → **`%93,85`** (**`+93,85` pp**, `%95` aile GA `[90,42, 97,71]`)
   - Temiz PNG görüntü: `PersonOccCov95` `%0,00` → **`%93,85`** (**`+93,85` pp**, `%95` aile GA `[90,42, 97,71]`)
   - Bozulmuş görüntü kopyaları (ayrı katman): `PersonOccCov95` `%0,00` → **`%100,00`** (`26/26`)
   - Tüm modalitelerde `PERSON` Strict Kesinlik **`%100,00`**, negatif kontrol `PERSON` FP **`0/20 (%0,00)`**, kişi dışı kategorilerde gerileme **`0,00` pp**, `NeighborCollateralRate25` **`0/280 (%0,00)`**, `OverRedactAreaPct` artışı **`<= +0,0024` pp**.
   - İkinci geçiş CLI `tesseract` tam sızıntıları PDF'te **`119 → 8`**, taranmış PDF'te **`125 → 8`**, PNG'de **`121 → 8`** seviyesine indi; tüm PDF çıktılarında `pdftotext` artık karakter sayısı **`0`** oldu.
3. **Varsayılan olarak açılabilir:** **Hayır (isteğe bağlı / deneysel olarak kapalı kalması önerilir).** `PROTOCOL.md` içinde önceden tanımlanan varsayılan açılma ek koşullarından ikisi sağlanmamıştır:
   - Model boyutu **`105,7 MiB`** (`110,84 MB`, sınır `<= 50 MB`; ek olarak `14,85 MB` ORT WASM).
   - Sıcak ortanca yalnız NER süresi **`412–459 ms/sayfa`** (sınır `<= 400 ms/sayfa`; p95 `739–1.190 ms`).
   *(Diğer üç ek koşul — negatif FP `%0 <= %5`, Strict Kesinlik `%100 >= %90` ve `PersonOccCov95` artışı `>= +10` pp — sağlanmıştır. Ayrıca geliştirme ve kalibrasyon kümelerindeki tek kelimelik sıradan sözcük tuzaklarında `t=0.90` öncesi FP gözlemlenmiştir; bu nedenle özelliğin kullanıcı tarafından isteğe bağlı indirilip etkinleştirilmesi en güvenli üründür.)*

---

## 2. Veri Bölümleri ve Ayrıklık Denetimi

Tüm veriler yerel `research/v24/generate_v24_corpus.py` ile sabit tohumlarla (`dev=20262411`, `cal=20262412`, `locked_control=20262413`) çizim anında kaydedilmiş çokgenlerle üretilmiştir. `research/v24/check_splits.py` çıktısı (`split_audit.json`):

- `allDisjoint: true`, `degradedCopiesGroupedSameSplit: true`
- Bölümler arası aile kimliği, belge kimliği, **tekil ad/soyad belirteçleri**, kurum adları, alan adları, sokak/mahalle adları, kimlik numaraları (`TCKN`/`VKN`/`IBAN`) ve sıradan sözcük tuzaklarında **sıfır (`0`) örtüşme**.
- `dev`: 6 pozitif + 3 negatif aile × 4 = **36 temel belge** (+ 9 bozulmuş kopya)
- `cal`: 4 pozitif + 2 negatif aile × 4 = **24 temel belge** (+ 6 bozulmuş kopya)
- `locked_control`: 8 pozitif + 4 negatif aile × 5 = **60 temel belge** (+ 12 bozulmuş kopya; 122 tekil kişi adı, 15 tekil adres)
- `research/v23` sentetik `dev` kümesi (45 PDF belge) yalnızca gerileme kontrolü için kullanılmıştır.

---

## 3. A–D Karşılaştırması (`locked_control`, Tek Seferlik)

**`A == B` Eşitliği (NER Kapalı):** Tüm 4 modalitede toplam **`192 / 192`** belge imzası birebir eşleşmiştir (`0` fark: `pdf 60/60`, `scanned_pdf 60/60`, `image 60/60`, `degraded 12/12`).

| Modalite | Kol | `PersonOccCov95` | `PersonOccCov100` | `NonPersonOccCov95` | `DocPass95` | `PERSON` Strict (TP/FP/FN · P/R/F1) | Neg. `PERSON` FP | Komşu `>=%25` (Piksel) | `OverRedact` | `CLI` Sızıntı (Tam/Kısmi) | `pdftotext` | Dış Ağ |
|---|---|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|
| **PDF** | A (v2.3) | `0/130 (%0,00)` | `%0,00` | `%100,00` | `%0,00` | `0/0/130 · -/0/0` | `0/20` | `0/280 (%0,03)` | `%0,0001` | `119 / 0` | `0` | `0` |
| **PDF** | B (v2.4 kapalı) | `0/130 (%0,00)` | `%0,00` | `%100,00` | `%0,00` | `0/0/130 · -/0/0` | `0/20` | `0/280 (%0,03)` | `%0,0001` | *ölçülmedi* | `0` | `0` |
| **PDF** | C (yalnız NER) | `120/130 (%92,31)` | `%63,85` | *puanlanmadı* | `%77,50` | `122/0/8 · 100/93,85/96,83` | `0/20` | `0/280 (%0,30)` | `%0,0023` | *ölçülmedi* | `0` | `0` |
| **PDF** | **D (sabit OCR)** | **`120/130 (%92,31)`** | `%63,85` | `%100,00` | `%77,50` | **`122/0/8 · 100/93,85/96,83`** | **`0/20`** | **`0/280 (%0,33)`** | `%0,0025` | **`8 / 1`** | **`0`** | **`0`** |
| **PDF** | **D (ham uçtan uca)** | **`120/130 (%92,31)`** | `%63,85` | `%100,00` | `%77,50` | **`122/0/8 · 100/93,85/96,83`** | **`0/20`** | **`0/280 (%0,33)`** | `%0,0025` | *ölçülmedi* | **`0`** | **`0`** |
| **Taranmış PDF** | A (v2.3) | `0/130 (%0,00)` | `%0,00` | `%100,00` | `%0,00` | `0/0/130 · -/0/0` | `0/20` | `0/280 (%0,00)` | `%0,0000` | `125 / 0` | `0` | `0` |
| **Taranmış PDF** | B (v2.4 kapalı) | `0/130 (%0,00)` | `%0,00` | `%100,00` | `%0,00` | `0/0/130 · -/0/0` | `0/20` | `0/280 (%0,00)` | `%0,0000` | *ölçülmedi* | `0` | `0` |
| **Taranmış PDF** | C (yalnız NER) | `122/130 (%93,85)` | `%34,62` | *puanlanmadı* | `%82,50` | `122/0/8 · 100/93,85/96,83` | `0/20` | `0/280 (%0,03)` | `%0,0000` | *ölçülmedi* | `0` | `0` |
| **Taranmış PDF** | **D (sabit OCR)** | **`122/130 (%93,85)`** | `%34,62` | `%100,00` | `%82,50` | **`122/0/8 · 100/93,85/96,83`** | **`0/20`** | **`0/280 (%0,03)`** | `%0,0000` | **`8 / 1`** | **`0`** | **`0`** |
| **Taranmış PDF** | **D (ham uçtan uca)** | **`122/130 (%93,85)`** | `%34,62` | `%100,00` | `%82,50` | **`122/0/8 · 100/93,85/96,83`** | **`0/20`** | **`0/280 (%0,03)`** | `%0,0000` | *ölçülmedi* | **`0`** | **`0`** |
| **Temiz PNG** | A (v2.3) | `0/130 (%0,00)` | `%0,00` | `%100,00` | `%0,00` | `0/0/130 · -/0/0` | `0/20` | `0/280 (%0,00)` | `%0,0000` | `121 / 0` | `0` | `0` |
| **Temiz PNG** | B (v2.4 kapalı) | `0/130 (%0,00)` | `%0,00` | `%100,00` | `%0,00` | `0/0/130 · -/0/0` | `0/20` | `0/280 (%0,00)` | `%0,0000` | *ölçülmedi* | `0` | `0` |
| **Temiz PNG** | C (yalnız NER) | `122/130 (%93,85)` | `%33,85` | *puanlanmadı* | `%82,50` | `122/0/8 · 100/93,85/96,83` | `0/20` | `0/280 (%0,02)` | `%0,0000` | *ölçülmedi* | `0` | `0` |
| **Temiz PNG** | **D (sabit OCR)** | **`122/130 (%93,85)`** | `%33,85` | `%100,00` | `%82,50` | **`122/0/8 · 100/93,85/96,83`** | **`0/20`** | **`0/280 (%0,02)`** | `%0,0000` | **`8 / 1`** | **`0`** | **`0`** |
| **Temiz PNG** | **D (ham uçtan uca)** | **`122/130 (%93,85)`** | `%33,85` | `%100,00` | `%82,50` | **`122/0/8 · 100/93,85/96,83`** | **`0/20`** | **`0/280 (%0,02)`** | `%0,0000` | *ölçülmedi* | **`0`** | **`0`** |
| **Bozulmuş*** | A / B | `0/26 (%0,00)` | `%0,00` | `%100,00` | `%0,00` | `0/0/26 · -/0/0` | `0/4` | `0/56 (%0,00)` | `%0,0000` | `24 / 0` (A) | `0` | `0` |
| **Bozulmuş*** | **D (sabit OCR)** | **`26/26 (%100,00)`** | `%46,15` | `%100,00` | `%100,00` | **`26/0/0 · 100/100/100`** | **`0/4`** | **`0/56 (%0,02)`** | `%0,0000` | **`0 / 0`** | **`0`** | **`0`** |

*\*Bozulmuş görüntü kopyaları (`isDegradedCopy: true`) ayrı katmandır ve bağımsız 60 belge sayısına eklenmemiştir. Tüm koşularda `failedDocs = 0`, `fallbackDocs = 0`, `unmappedCount = 0`, boş form `any-FP = 0/5` (`0/1` bozulmuş).*

**Kişi dışı kategorilerde gerileme (`B` vs `D_frozen`):** `TCKN`, `IBAN`, `CREDIT_CARD`, `PHONE`, `EMAIL`, `VKN`, `ADDRESS`, `BIRTH_DATE` kategorilerinin tamamında `pdf`, `scanned_pdf` ve `image` üzerinde `B` ile `D` sonuçları **%100 birebir aynıdır** (`0,00` pp gerileme).

**Kaçan kişi adı bulunan belge sayısı (`docsWithMissedPerson`):**
- **PDF:** `A/B: 40/40` → `C/D_frozen/D_raw: 9/40` (`DocPass95 = %77,50`)
- **Taranmış PDF:** `A/B: 40/40` → `C/D_frozen/D_raw: 7/40` (`DocPass95 = %82,50`)
- **Temiz PNG:** `A/B: 40/40` → `C/D_frozen/D_raw: 7/40` (`DocPass95 = %82,50`)
- **Bozulmuş (ayrı katman):** `A/B: 8/8` → `C/D_frozen: 0/8` (`DocPass95 = %100,00`)

**Kategori bazında Strict `TP / FP / FN · P / R / F1` (`locked_control`, `B` vs `D_frozen`; PDF / Taranmış PDF / Temiz PNG aynı, bozulmuş katman parantezde):**

| Kategori | Kol B (NER kapalı) | Kol D (`D_frozen`, hibrit) | Bozulmuş (`B → D_frozen`) |
|---|---|---|---|
| `PERSON` | `0/0/130 · - / %0,00 / %0,00` | `122/0/8 · %100,00 / %93,85 / %96,83` | `0/0/26 → 26/0/0 (%100,00 / %100,00 / %100,00)` |
| `TCKN` | `10/0/0 · %100,00 / %100,00 / %100,00` | `10/0/0 · %100,00 / %100,00 / %100,00` | `2/0/0` (`B = D`) |
| `IBAN` | `15/0/0 · %100,00 / %100,00 / %100,00` | `15/0/0 · %100,00 / %100,00 / %100,00` | `3/0/0` (`B = D`) |
| `PHONE` | `50/0/0 · %100,00 / %100,00 / %100,00` | `50/0/0 · %100,00 / %100,00 / %100,00` | `10/0/0` (`B = D`) |
| `VKN` | `25/0/0 · %100,00 / %100,00 / %100,00` | `25/0/0 · %100,00 / %100,00 / %100,00` | `5/0/0` (`B = D`) |
| `ADDRESS` | `15/0/0 · %100,00 / %100,00 / %100,00` | `15/0/0 · %100,00 / %100,00 / %100,00` | `3/0/0` (`B = D`) |
| `CREDIT_CARD` | `0/0/0` (`0` GT / `0` tahmin) | `0/0/0` (`0` GT / `0` tahmin) | `0/0/0` |
| `EMAIL` | `0/0/0` (`0` GT / `0` tahmin) | `0/0/0` (`0` GT / `0` tahmin) | `0/0/0` |
| `BIRTH_DATE` | `0/0/0` (`0` GT / `0` tahmin) | `0/0/0` (`0` GT / `0` tahmin) | `0/0/0` |

**Yalnız NER Katkı İzi (Ham metin/ad olmadan sentetik doğrulama):**
- Belge: `locked_control_lc_narrative_audit_01` (aile: `lc_narrative_audit`, modalite: `pdf`, görünüm: `p1_o1`, stil: `narrative`)
- Kol B (`enableTurkishNer: false`): `areaCov = 0.0000`, `cov95 = false`
- Kol D (`enableTurkishNer: true`, `nerOnlyEnabledCountInDoc = 3`): **`areaCov = 0.9754`**, **`inkCov = 0.9741`**, **`cov95 = true`** (`2856 / 2928` piksel kalıcı siyah), `pdfTextLayerResidualChars = 0`.

---

## 4. Eşleştirilmiş Aile Bazlı `%95` Güven Aralığı (`pairedFamilyBootstrap`, `B=5000`, `seed=20262401`)

| Modalite | Aile Sayısı | Ortalama Fark (`D - B`) | `%95` GA Alt | `%95` GA Üst |
|---|---:|---:|---:|---:|
| **PDF** | `8` | **`+92,50` pp** | **`+88,75` pp** | **`+96,25` pp** |
| **Taranmış PDF** | `8` | **`+94,17` pp** | **`+90,42` pp** | **`+97,71` pp** |
| **Temiz PNG** | `8` | **`+94,17` pp** | **`+90,42` pp** | **`+97,71` pp** |
| **Bozulmuş Kopya*** | `8` | **`+100,00` pp** | **`+100,00` pp** | **`+100,00` pp** |

### 12 Aile Ham Sonuç Tablosu (`locked_control`, `D_frozen`, PDF)

| Aile | Tür | Belge | `PERSON` Görünüm | `cov95` | Oran | Neg. `PERSON` FP | Komşu `>=%25` |
|---|---|---:|---:|---:|---:|---:|---:|
| `lc_compound_hyphen` | pozitif | 5 | 15 | 14 | `%93,33` | 0 | `%0,00` |
| `lc_headerless_table` | pozitif | 5 | 20 | 19 | `%95,00` | 0 | `%0,00` |
| `lc_line_wrapped_prose` | pozitif | 5 | 15 | 15 | `%100,00` | 0 | `%0,00` |
| `lc_mixed_case_dense` | pozitif | 5 | 15 | 14 | `%93,33` | 0 | `%0,00` |
| `lc_multipage_notes` | pozitif | 5 | 20 | 17 | `%85,00` | 0 | `%0,00` |
| `lc_narrative_audit` | pozitif | 5 | 15 | 13 | `%86,67` | 0 | `%0,00` |
| `lc_suffixed_letter` | pozitif | 5 | 15 | 15 | `%100,00` | 0 | `%0,00` |
| `lc_titled_initials` | pozitif | 5 | 15 | 13 | `%86,67` | 0 | `%0,00` |
| `lc_neg_corp_bulletin` | negatif | 5 | 0 | — | — | **0** | — |
| `lc_neg_empty_form` | negatif | 5 | 0 | — | — | **0** | — |
| `lc_neg_logistics_schedule` | negatif | 5 | 0 | — | — | **0** | — |
| `lc_neg_ordinary_catalog` | negatif | 5 | 0 | — | — | **0** | — |

---

## 5. Geliştirme, Kalibrasyon ve v2.3 Regresyon Özeti

- **`cal` eşik kalibrasyonu (24 temel belge, 8 negatif):**
  - `t = 0.75`: PDF `PersonOccCov95 = %88,46`, Strict Kesinlik `%89,47`, Neg. `PERSON` FP `2/8 (%25,0)` *(sınır `%15` aşıldı)*
  - `t = 0.85`: PDF `PersonOccCov95 = %84,62`, Strict Kesinlik `%90,74`, Neg. `PERSON` FP `2/8 (%25,0)` *(sınır `%15` aşıldı)*
  - **`t = 0.90` (Seçilen):** PDF `PersonOccCov95 = %80,77`, Strict Kesinlik **`%92,16`**, Neg. `PERSON` FP **`1/8 (%12,5 <= %15)`**; PNG Neg. `PERSON` FP **`0/8 (%0,0)`**, PNG Relaxed Kesinlik **`%100,00`**.
  - Tüm `cal` negatif FP'leri tek kelimelik sıradan sözcük tuzaklarından (`cal_neg_word_trap_spec`) kaynaklanmıştır; `[0.50, 0.90)` aralığındaki adaylar silinmeden `İnceleme Gerekli` kuyruğuna ayrılmıştır (`13`–`16` öneri).
- **`dev` (36 temel belge, son düzeltme + `t = 0.90`):** PDF `PersonOccCov95 = %76,25`, Taranmış PDF `%76,25`, PNG `%76,25`, Bozulmuş `%75,00`; tüm modalitelerde Neg. `PERSON` FP **`0/12`** (`0/3`).
- **v2.3 `dev` regresyon (45 dijital PDF):** `A == B` **`45/45`** birebir eşit; **A**, **B** ve **D** kollarının tamamında `PersonOccCov95 = %98,85`, `NonPersonOccCov95 = %99,68`, `PERSON` Strict `P/R/F1 = 100/100/100`, Neg. `PERSON` FP `0/10`, `OverRedact = %0,0006`.

---

## 6. Performans, Bellek ve Ağ Denetimi (`locked_control`, Tek Cihaz)

- **Ortam:** macOS 27.3 (arm64), Google Chrome `159.0.8154.113` headless, Node `v25.9.0`, `numThreads = 1`, WASM SIMD.
- **Model ve çalışma zamanı boyutu:** `model.onnx` `110.843.381` bayt (`105,7 MiB`) + `ort-wasm-simd-threaded.wasm` `14.848.852` bayt (`14,2 MiB`) + küçük meta/sözlük dosyaları (~`255 KB`). Workbox `precache` içinde **yer almaz**.
- **Çıkarım çağrısı sayısı ve tekrar düzeni (tek cihaz):** Her ana modalitede (`pdf`, `scanned_pdf`, `image`) `1` soğuk yükleme + `64` sıcak sayfa çıkarımı (`65` gerçek ONNX çıkarımı; `60` temel belgenin `5`'i 2 sayfalık); bozulmuş katmanda `13` çıkarım. `D_frozen` ve `D_raw` iki ayrı tam geçiş olarak ölçülmüştür.
- **Başlangıç v2.3 eş bağımlılık notu:** `vite 8.0.8` (`^8.0.4`) ile `vite-plugin-pwa 1.2.0` (`peerDependencies.vite: "^3.1.0 || ^4.0.0 || ^5.0.0 || ^6.0.0 || ^7.0.0"`) arasındaki eş bağımlılık uyuşmazlığı v2.3 tabanından devralınmıştır; kurulumlarda `npm ci --legacy-peer-deps` gerektirir, üretim derlemesi ve `dist/sw.js` üretimi hatasızdır.
- **Gecikme (`D_frozen` / `D_raw`):**

| Modalite | Soğuk Model Yükleme | Soğuk Toplam (`D_raw`) | Sıcak Ortanca NER | Sıcak p95 NER | Sıcak Ortanca Toplam (`D_raw`) | Sıcak p95 Toplam (`D_raw`) | Tepe JS Heap* |
|---|---:|---:|---:|---:|---:|---:|---:|
| **PDF** | `634–669 ms` | `1.374,66 ms` | `437,85–458,66 ms` | `1.169,87–1.190,15 ms` | `551,61 ms` | `1.287,01 ms` | `22,7–23,6 MB` |
| **Taranmış PDF** | `634–669 ms` | `1.399,38 ms` | `411,80–419,67 ms` | `738,85–745,42 ms` | `990,48 ms` | `1.588,97 ms` | `16,8–18,0 MB` |
| **Temiz PNG** | `634–669 ms` | `888,08 ms` | `416,53–417,64 ms` | `738,81–739,00 ms` | `765,34 ms` | `1.319,88 ms` | `16,5–17,6 MB` |
| **Bozulmuş*** | `669,19 ms` | — | `404,89 ms` | `649,29 ms` | `433,13 ms` (frozen) | `692,55 ms` | `16,2 MB` |

*\*Bellek gözlemlenebilirlik sınırı: Chromium `performance.memory.usedJSHeapSize` yalnızca ana sayfa JS heap'ini ölçer; ayrı Web Worker içindeki ~106 MB model tamponu ve WASM doğrusal bellek ayırmalarını içermez. Gerçek toplam süreç belleği (RSS) bu testte ölçülmemiştir.*

- **Ağ denetimi:** `lc_armA`, `lc_armB`, `lc_armC`, `lc_armD_frozen`, `lc_armD_raw`, `dev`, `cal`, `v2.3` regresyon ve `ui_smoke_v24` (5/5 paket) koşularının **tamamında dış ağ isteği sayısı `0`**.

---

## 7. Üretim Arayüz E2E Testi (`research/v24/ui_smoke_v24.mjs`)

`vite build` çıktısı (`dist/`) ve temiz Chrome profili üzerinde tüm 5 paket geçti (`allPassed: true`, `externalRequests: []`, `pageErrors: []`):
1. **`mainFlows`:** Deneysel anahtar varsayılan kapalı (`defaultOff: true`), açıldığında `2 → 5` bulgu (`3` `Türkçe NER` rozeti), reddedilen önerinin yeniden taramada kapalı kalması (`rejectedPersist: true`, `uncheckedAfter: 2`), dijital PDF ve 2 sayfalık PDF'de `pdftotext = 0`, PNG (`5` bulgu) ve taranmış PDF (`5` bulgu), boş form (`0` bulgu) + gerçek CDP fare sürüklemeyle manuel kutu (`1`), belge geçişinde eski belgeden sızıntı `0`.
2. **`offlineLifecycle`:** `OfflineManager` ile `ner_tr` indirme → `offline: true` → sayfa yenileme → çevrimdışı NER (`5` bulgu) → çevrimiçi dönüp yalnızca `ner_tr` kaldırma (`0/8`, kabuk/SW sağlam).
3. **`missingModelFallback`:** `404` simülasyonunda açık Türkçe uyarı ve kural bulgularının korunması (`2 → 2`).
4. **`corruptModelFallback`:** Bozuk `config.json` SHA-256 uyuşmazlığında açık Türkçe bütünlük uyarısı ve kural bulgularının korunması (`2 → 2`).
5. **`cancelAndExportLock`:** NER çalışırken dışa aktarma düğmesinin kilitli kalması (`exportLockedWhileBusy: true`) ve iptal düğmesinin temiz çalışması (`clickedCancel: true`).

---

## 8. Hata Analizi, Protokol Sapmaları ve Sınırlar

### Kalan Hatalar (`locked_control`)
- **`8 / 130` kaçan kişi adı (`FN=8`, `reviewQueueCount=13–16`):** `cal` üzerinde belirlenen `t=0.90` eşiği nedeniyle ham model skoru `[0.50, 0.90)` bandında kalan gerçek adlar otomatik karartma yerine `İnceleme Gerekli` kuyruğuna ayrılmıştır. Bu, `cal` üzerindeki sıradan sözcük FP'lerini (`2/8 → 1/8`) ve `locked_control` negatif FP'lerini (`0/20`) sıfırlamanın doğrudan kesinlik-duyarlılık bedelidir.
- **PDF `areaCov` vs `Strict` farkı (`120/130` vs `122/130`):** 2 dijital PDF görünümünde `Strict` eşleşme başarılı olmasına karşın ReportLab orantılı font genişliği kestirimindeki 1–2 piksellik kenar farkı nedeniyle `areaCov` `%95`'in hemen altında kalmıştır (taranmış PDF ve PNG'de `122/130 = 122/130`).

### Protokol Sapmaları (Zaman Damgalı)
1. **2026-12-25 · Sentetik üretici geometri düzeltmesi (`CANDIDATE_FREEZE` öncesi):** İlk `dev` koşusunda PIL `textbbox` işlevinin tüm satırın ascender/descender boşluğunu döndürmesi ve `scanned_pdf` modalitesinin ReportLab `pdfOccurrences` koordinatlarıyla kıyaslanması nedeniyle oluşan GT kayması `locked_control` hiç açılmadan `generate_v24_corpus.py` ve `cdp_runner_v24.mjs` içinde düzeltilmiştir. Değerlendirme ölçütü (`areaCov >= 0.95`) değiştirilmemiştir.
2. **2026-12-25 · `ort.wasm.bundle.min.mjs` seçimi:** `ort.bundle.min.mjs` varsayılan olarak JSEP backend dosyasını dinamik import etmeye çalıştığından WASM-only `onnxruntime-web/wasm` giriş noktası seçilmiştir.
3. **2026-12-25 · `cal` eşik tarama kapsamı:** `cal` üzerinde `t ∈ {0.75, 0.85, 0.90}` koşturulduğunda `0.90` protokol sınırını sağladığı için daha yüksek eşiklere çıkılmamıştır.

### Sınırlar
- Deneyler sentetik Türkçe belgeler üzerinde yürütülmüştür; gerçek dünya el yazısı, ağır perspektif bozulması, karmaşık gazete/dergi mizanpajı, düşük DPI faks ve çok dilli karma belgelerdeki başarım bu ölçümle garanti edilmez.
- Model ham softmax skoru **kalibre edilmiş olasılık değildir**.
- `akdeniz27/bert-base-turkish-cased-ner` çoklu `B-PER` üreten bazı tireli veya olağandışı soyadlarında duyarlılık kaybı yaşayabilir; düşük skorlu adaylar için insan incelemesi gereklidir.
- Web Worker içindeki WASM doğrusal bellek tüketimi (RSS) `performance.memory` ile ölçülemediğinden düşük RAM'li mobil cihazlarda bellek testi ayrıca yapılmalıdır.
- İkinci geçiş CLI `tesseract`, bağımsız insan incelemesi yerine geçmez.
- Teknik erişim günlüğü bulunmadığından veri izolasyonu işletim sistemi garantisi olarak değil, oturum ve kod denetimi ilkesi olarak uygulanmıştır.

---

## 9. Yeniden Üretim Komutları

```bash
# 0. Bağımlılık kurulumu (vite 8 / vite-plugin-pwa 1.2 eş bağımlılık uyuşmazlığı nedeniyle)
npm ci --legacy-peer-deps

# 1. Model ve ORT WASM varlıklarını hazırla (SHA-256 doğrulamalı, idempotent)
npm run prepare:ner-model

# 2. Birim testleri, lint ve üretim derlemesi
npm test && npm run lint && npm run build

# 3. Üretim arayüz E2E testi (5 paket)
node research/v24/ui_smoke_v24.mjs

# 4. Sentetik veri kümelerini üret ve ayrıklığı doğrula
.venv/bin/python research/v24/generate_v24_corpus.py
.venv/bin/python research/v24/check_splits.py

# 5. Tokenizer çapraz doğrulaması
.venv/bin/python research/v24/verify_tokenizer_parity.py

# 6. Sonuç derleme
node research/v24/compile_results.mjs
```
