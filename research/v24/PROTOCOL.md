# WasmDoc v2.4 · Deney Protokolü (`PROTOCOL.md`)

**Tarih:** 2026-12-25  
**Durum:** Motor (`src/`) kodunda herhangi bir değişiklik yapılmadan önce kilitlenmiştir.  
**Başlangıç Commit (`BASE`):** `452d2367b157080fe96c1e9861c67226ac8abcf3`  
**Kaynak v2.3 Ağacı:** `src=d108711ea6f0368701ca9a84625969ef5a18e762`, `public=2f6c42ffdb1552e6f7bbad996f570d7f9f8f0f3a`

---

## 1. Araştırma Sorusu

Sabit bir OCR / dijital PDF metin çıktısı üzerinde, tarayıcıda tamamen yerel ve çevrimdışı (WASM CPU) çalışan öğrenilmiş Türkçe kişi adı tanıma (NER) bileşeni:
1. Kural tabanlı v2.3 motora kıyasla yanlış karartmayı ve komşu hassas olmayan alanların kapanma bedelini ne ölçüde değiştirerek kaç ek fiziksel kişi adı (`PERSON`) görünümünü eksiksiz (`>= %95` alan) kapatmaktadır?
2. Uçtan uca kullanıcı akışında (görüntü, taranmış PDF, metin katmanlı PDF, çok sayfalı PDF) gecikme, paket boyutu, bellek ve ağ gizliliği açısından maliyeti nedir?

---

## 2. Veri Bölümleri ve Ayrıklık Kuralları

| Bölüm | Pozitif Aile | Negatif Aile | Belge/Aile | Temel Belge | Amaç |
|---|---:|---:|---:|---:|---|
| `dev` | 6 | 3 | 4 | 36 | Hata analizi, tokenizer/pencere/birleştirme tasarımı ve gözle GT kontrolü |
| `cal` | 4 | 2 | 4 | 24 | Yalnızca eşik (`autoSelectThreshold`, `reviewThreshold`), nicemleme (FP32 vs INT8) ve birleştirme seçimi |
| `locked_control` | **8** | **4** | **5** | **60** | `CANDIDATE_FREEZE` commit'inden sonra **yalnızca bir kez** açılacak ayrılmış iç kontrol |

- `research/v23` altındaki üretici ve veri kümesi yalnızca sentetik regresyon kontrolü içindir; v2.4 için yeni test kümesi olarak **sayılmaz**.
- **Ayrıklık garantileri:**
  - Şablon aile kimlikleri, kişi ad/soyad havuzları, tam adlar, kurum adları, e-posta alan adları, sokak/mahalle adları ve kimlik değerleri `dev`, `cal` ve `locked_control` arasında tamamen ayrıktır.
  - Aynı temel belgenin metin katmanlı dijital PDF (`pdfs/`), temiz PNG (`images/`), görüntü gömülü taranmış PDF (`scanned_pdfs/`) ve bozulmuş görüntü kopyaları (`degraded/`) aynı bölümde kalır.
  - Bozulmuş görüntü kopyaları ayrı katman olarak raporlanır (`isDegradedCopy: true`) ve bağımsız belge sayısına **eklenmez**.
  - Ayrıklık `research/v24/check_splits.py` betiğiyle otomatik doğrulanır ve `split_audit.json` dosyasına yazılır.
  - Gerçek kişilere ait veri veya harici veri kümesi kullanılmaz; tüm girdiler yerel tohumlu sentetik üreticiyle (`DEV_SEED=20262411`, `CAL_SEED=20262412`, `LOCKED_SEED=20262413`) çizim anında kaydedilmiş kesin çokgenlerle üretilir.
  - `locked_control` belgeleri ve çıktıları `CANDIDATE_FREEZE` öncesinde **incelenmez**.

### Şablon Ailesi Kapsamı

- **Pozitif aileler (kişi adı içerir):**
  1. Doğal cümle / anlatı paragrafları (etiketsiz, cümle ortası kişi adları)
  2. Türkçe çekim ekli adlar (`'in`, `'e`, `'den`, `'le`, `'i`, vb.)
  3. Başlıksız çok sütunlu tablo ve toplantı katılımcı tutanakları
  4. Unvanlı ve inisiyalli adlar (`Doç. Dr.`, `Uzm.`, `M. Ali`, `A. R. Korkmaz` vb.)
  5. Çok parçalı ve tireli birleşik ad/soyadlar (`Fatma-Nur`, `Kaya-Demir` vb.)
  6. Tekrarlı ve çok sayfalı (2 sayfa) belgeler
  7. Satır sonu kırılmaları (`\n`) olan ad/paragraf geçişleri
  8. `TAM BÜYÜK` ve karışık harf (`İ`/`ı`/`I`/`i`) ile yoğun kurum/yer/kişi karışık metinler
- **Negatif aileler (0 kişi adı):**
  1. Kurum / duyuru / politika metinleri + kişi dışı PII (IBAN, VKN, telefon)
  2. Kişi adı gibi görünen sıradan Türkçe sözcükler (*Demir, Kaya, Çiçek, Güneş, Yıldız, Deniz, İpek, Kartal, Şahin, Bulut, Barış, Güven, Başak, Toprak, Yağmur, Bahar, Zafer, Umut, Özlem, Arslan*) içeren ürün/teknik katalog + kişi dışı PII
  3. Boş / yer tutuculu formlar (`....`, `____`, `Belirtilmedi`, `GG.AA.YYYY`)
  4. Yer / adres / belediye / lojistik çizelgeleri + kişi dışı PII (TCKN, telefon, adres)

---

## 3. Deney Kolları

| Kol | Tanım | Girdi |
|---|---|---|
| **A** | İlk yerel commit'in (`BASE`) değişmez v2.3 motoru | Ham belgeler (ayrıca dondurulmuş OCR/PDF JSON üretir) |
| **B** | v2.4 ortak asenkron motoru, model kapalı (`enableTurkishNer: false`) | A'nın dondurulmuş OCR/PDF çıktıları |
| **C** | v2.4 yalnız öğrenilmiş Türkçe NER `PERSON` önerileri (`includeRules: false, enableTurkishNer: true`) | A'nın dondurulmuş OCR/PDF çıktıları |
| **D** | v2.4 hibrit motoru (Kurallar + Türkçe NER, ürün ayarlarıyla) | A'nın dondurulmuş OCR/PDF çıktıları + ayrıca ham belgelerden uçtan uca |

Aynı oturumda tüm kollar seçilmemiş (`enabled === false`) önerileri karartmaz ve `TP` olarak saymaz. Kişi dışı kategoriler (`TCKN`, `IBAN`, `CREDIT_CARD`, `PHONE`, `EMAIL`, `VKN`, `ADDRESS`, `BIRTH_DATE`) C koluna karşı puanlanmaz.

---

## 4. Ölçütler ve İstatistik

- **Birincil ölçüt:** `PersonOccCov95` — Gerçek çıktıda (piksel doğrulamasıyla) referans çokgen alanının en az `%95`'inin gerçekten karartıldığı fiziksel kişi adı görünümlerinin tüm kişi adı görünümlerine oranı.
- **İkincil ölçütler:**
  - `PersonOccCov100` (`>= %99.9` alan kapsamı)
  - `DocAllSensitivePass95` (tüm hassas alanların `>= %95` kapatıldığı pozitif belge oranı)
  - `DocsWithMissedPerson` (en az bir kişi adı görünümü `< %95` kalan pozitif belge sayısı)
  - **Komşu alan bedeli:** Üreticinin çizim sırasında kaydettiği hassas olmayan komşu metin kutularının (`neighborNonPiiPolys`) `>= %25` oranında karartıldığı alan oranı (`NeighborCollateralRate25`) ve komşu piksel kayıp oranı (`NeighborCollateralPixelPct`)
  - Genel `OverRedactAreaPct` (tüm GT çokgenleri `marginPx=6` genişletildikten sonra dışarıda kalan yeni siyah piksel yüzdesi)
  - Kategori bazında 1-e-1 eşleşmeli `Strict` (metin eşitliği + `recallBox >= 0.70` ve `iou >= 0.30`) ve `Relaxed` (`iou >= 0.30` veya `recallBox >= 0.70`) `TP`, `FP`, `FN`, Kesinlik, Duyarlılık ve F1
  - Negatif kontrol belgelerinde `PERSON` yanlış pozitif belge oranı (`NegCtrlPersonFpDocRatePct`) ve toplam FP sayısı
  - PDF metin katmanı artık karakter sayısı (`pdftotext == 0`) ve ikinci geçiş CLI `tesseract` sızıntı sayımı
  - Maliyet: model/paket boyutu, soğuk başlangıç süresi, sıcak ortanca ve p95 süreleri (yalnız NER ve toplam), ölçülebilen JS heap bellek kullanımı, gerçek çıkarım çağrısı sayısı, dış ağ isteği sayısı
  - İstatistik: Şablon aileleri düzeyinde eşleştirilmiş önyükleme (`pairedFamilyBootstrap`, `B = 5000`, `seed = 20262401`) ile `%95` güven aralığı ve her aile için ham sonuç tablosu.

---

## 5. Önceden Sabitlenmiş Kabul Sınırları

Aşağıdaki sınırlar `dev`/`cal`/`locked_control` sonuçları görülmeden belirlenmiştir ve sonradan değiştirilmeyecektir:

| Ölçüt | Kabul Sınırı |
|---|---|
| `A == B` (NER kapalı eşitliği) | Bulgu ve kutularda `%100` birebir eşitlik (`0` fark) |
| `D - B` `PersonOccCov95` artışı (`locked_control`) | `>= +8.0` yüzde puan ve eşleştirilmiş `%95` aile GA alt sınırı `> 0` |
| `D` `PERSON` Strict Kesinlik (veya Relaxed) | Strict `>= %85.0` (veya Relaxed `>= %88.0`) |
| `D` Negatif kontrol `PERSON` FP belge oranı | `<= %15.0` |
| `D - B` `OverRedactAreaPct` artışı | `<= +0.50` yüzde puan |
| `D - B` `NeighborCollateralRate25` artışı | `<= +2.0` yüzde puan |
| Kişi dışı kategorilerde gerileme (`D - B`) | `OccCov95` ve Strict F1 farkı `>= -0.5` yüzde puan |
| Nicemlenmiş model boyutu | `<= 200 MB` |
| Soğuk model yükleme süresi (WASM CPU) | `<= 15.000 ms` |
| Sıcak ortanca yalnız NER süresi (WASM CPU) | `<= 1.500 ms / sayfa` |
| Çöken / başarısız belge sayısı | `0` |
| Belge işleme sırasında dış ağ isteği | `0` |

### Üç Ayrı Nihai Karar Ölçütü

1. **Entegrasyon çalışıyor:** Gerçek öğrenilmiş Türkçe NER modeli tarayıcıda yerel WASM ile yüklenir, gerçek çıkarım yapar, doğru koordinatlarla dışa aktarılan belgeye yansır, çevrimdışı/eksik/bozuk/iptal/hızlı geçiş/çok sayfalı senaryoları geçer ve dış ağ isteği `0` olur.
2. **Ölçülen fayda var:** Yukarıdaki kabul sınırlarının tamamı `locked_control` üzerinde karşılanır (`D - B` `PersonOccCov95 >= +8.0` pp ve `%95` GA alt sınırı `> 0`).
3. **Varsayılan olarak açılabilir:** Entegrasyon + fayda sağlandıktan sonra ayrıca:
   - Negatif kontrol `PERSON` FP belge oranı `<= %5.0`
   - Nicemlenmiş model boyutu `<= 50 MB`
   - Sıcak ortanca yalnız NER süresi `<= 400 ms / sayfa`
   - `D - B` `PersonOccCov95` artışı `>= +10.0` pp ve `PERSON` Strict Kesinlik `>= %90.0`

Bu ek koşullar sağlanmazsa deneysel seçenek **varsayılan olarak kapalı** kalır ve sonuç raporunda açıkça öneri gerekçesiyle belirtilir.

---

## 6. Sapma ve Durma Kuralı

- Herhangi bir teknik/ortam engeli nedeniyle protokolden sapma zorunlu olursa zaman damgası ve gerekçesiyle `REPORT.md` içindeki "Protokol Sapmaları" bölümüne kaydedilir.
- `locked_control` açıldıktan sonra model, eşik veya ürün kodu **değiştirilmez**.
- Başarı göstermek için ölçütler değiştirilmez, olumsuz sonuçlar gizlenmez.
