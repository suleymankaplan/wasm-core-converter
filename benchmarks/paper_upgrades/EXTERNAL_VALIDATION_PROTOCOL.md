# WP9 — Bağımsız Dış Kurum Belge Doğrulama Protokolü (v2.2 Dondurulmuş Motor)

Bu protokol, dondurulmuş **WasmDoc `v2.2` (`c203c24`)** motorunun geliştirme sırasında hiç görülmemiş gerçek kurumsal belge yerleşimleri üzerindeki genelleme başarısını ölçmek için hazırlanmıştır.

> **Temel Kural:** Bu veri seti üzerinde elde edilen sonuçlar incelendikten sonra `src/` içine yeni kural eklenmez. Beklenmedik etiket veya yerleşim hataları gizlenmeden makalenin bulgu/sınırlılık bölümünde raporlanır.

---

## 1. Örnekleme Hedefleri ve Kaynak Çeşitliliği

| Boyut | Hedef | Önerilen Dağılım |
|---|---|---|
| **Bağımsız kurum sayısı** | ≥ 10 kurum | Üniversiteler, belediyeler, bakanlık/kamu kurumları, hastane/klinik, sigorta/banka, kargo/telekom |
| **Farklı boş belge şablonu** | 50 şablon (en az 30) | 5 kategori × 10 şablon: Üniversite/Eğitim (10), Kamu (10), Bankacılık/Finans (10), Sağlık/Sigorta (10), İK/Başvuru (10) |
| **Çoklu `PERSON` tekrarı** | ≥ 15 şablon | Aynı kişi adının başlık + imza/gövde içinde 2–3 kez geçtiği şablonlar (kişi adı yayılımı bulgusunun bağımsız sınaması için) |
| **Fiziksel çekim sayısı** | 60 – 100 fotoğraf | Her şablonun sentetik doldurulup yazdırılması sonrası en az 2 koşul (normal + eğik/gölge/kırışık) |
| **Akıllı telefon modeli** | 2 – 3 farklı telefon | Örn. iPhone + Android orta/üst segment (farklı kamera sensörü ve JPEG işleme) |
| **Negatif kontrol belgesi** | ≥ %20 (6 – 10 şablon) | Boş form, teknik şartname, kamuya açık duyuru veya yalnızca kurum bilgisi içeren belge |
| **Etiketleme güvenirliği** | Mümkünse 2 bağımsız etiketleyici | Etiketler bağımsız doldurulur, uyuşmazlıklar ortak karara bağlanır ve Cohen's κ / uyuşma oranı kaydedilir |

---

## 2. Sentetik Doldurma ve Etik Kurallar

1. **Sıfır Gerçek Kişisel Veri:** Doldurulan tüm TCKN, VKN, IBAN, kredi kartı, telefon, e-posta, ad-soyad, doğum tarihi ve adresler %100 sentetik üretilir (geçerli Mod-10/11 TCKN, Mod-10 VKN, Mod-97 TR IBAN ve Luhn kart numaraları için mevcut üretici yardımcı işlevleri kullanılabilir).
2. **Özgün Yerleşimi Koruma:** Kurumun özgün başlığı, sütun yapısı, yazı tipi, tablo çizgileri ve **özgün alan etiketleri** (ör. `"Başvuru Sahibi"`, `"Katılımcı Adı"`, `"Müracaat Eden"`, `"Fatura Unvanı"`, `"İletişim Adresi"`) kesinlikle WasmDoc kurallarına uydurulmak için değiştirilmez.
3. **Çekim Çeşitliliği:** Her şablon farklı arka planlarda (ahşap masa, koyu kumaş, düz yüzey) ve doğal iç mekan aydınlatmasında (doğrudan ışık, yan gölge, 5°–15° perspektif açısı) çekilir.

---

## 3. Klasör ve Referans Etiket (`ground_truth.json`) Biçimi

Toplanan görüntüler yerel olarak `benchmarks/external/external_institutional_v2_2/` altına (git deposuna ham fotoğrafları yüklemeden yalnızca özet sonuçlar ve SHA-256 manifesti commitlenecek biçimde) şu yapıda yerleştirilir:

```text
benchmarks/external/external_institutional_v2_2/
├── ground_truth.json
└── images/
    ├── EXT_001_uni_basvuru_iphone_normal.jpg
    ├── EXT_001_uni_basvuru_android_golge.jpg
    └── ...
```

`ground_truth.json` şeması:

```json
{
  "datasetName": "WasmDoc-External-Institutional-v2.2",
  "frozenEngineCommit": "c203c24",
  "annotators": 2,
  "interAnnotatorAgreement": null,
  "documents": [
    {
      "baseTemplateId": "EXT_001_uni_basvuru",
      "institutionCategory": "universite",
      "institutionId": "INST_01",
      "isNegativeControl": false,
      "captures": [
        {
          "id": "EXT_001_iphone_normal",
          "imageFile": "images/EXT_001_uni_basvuru_iphone_normal.jpg",
          "device": "iPhone 13",
          "condition": "normal"
        },
        {
          "id": "EXT_001_android_golge",
          "imageFile": "images/EXT_001_uni_basvuru_android_golge.jpg",
          "device": "POCO F5 Pro",
          "condition": "golge_egik"
        }
      ],
      "pii": [
        { "category": "PERSON", "value": "Örnek Ad Soyad" },
        { "category": "TCKN", "value": "10000000146" }
      ],
      "hardNegatives": [
        "Örnek Üniversitesi Öğrenci İşleri Daire Başkanlığı",
        "Form Kodu: FR-2026-041"
      ]
    }
  ]
}
```

---

## 4. Değerlendirme Metrikleri (Dondurulmuş `v2.2` Üzerinde)

Toplanan veri hazır olduğunda dondurulmuş `v2.2` (`c203c24`) üzerinde tek komutla şunlar ölçülecektir:
- **Kümeleme birimi:** `baseTemplateId` (aynı şablonun farklı telefon/koşul çekimleri temel belge düzeyinde kümelenir; eşleştirilmiş bootstrap %95 GA).
- **Üç katmanlı raporlama:** Katı Metin F1, Esnek Varlık F1, harici Tesseract 5.5.5 (PSM 3 + PSM 6) **önce/sonra** tam + kısmi sızıntı oranı, belge-düzeyi sıfır-sızıntı oranı, negatif kontrol FP oranı ve ExifTool üstveri temizliği.
- **Hata sınıflandırması:** Kaçırılan her varlık (a) görünmeyen alan etiketi (sözlük sınırı), (b) OCR karakter/satır kaybı, (c) sütun/yerleşim karmaşıklığı veya (d) geometri kırpması olarak sınıflandırılır.
