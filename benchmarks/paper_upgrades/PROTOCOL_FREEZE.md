# WasmDoc Deney Protokolü ve Sürüm Dondurma Kaydı (v2.0)

Bu belge, WasmDoc makalesi için yürütülen tüm deneylerin sürüm sınırlarını, araştırma sorularını, hipotezlerini, ölçüm kurallarını ve raporlama disiplinini dondurur. Makine-doğrulanabilir sürüm: [PROTOCOL_FREEZE.json](PROTOCOL_FREEZE.json).

---

## 1. Dondurulmuş Sürüm Rolleri (`src/` Dondurma Kuralı)

`src/` dizini **`v2.2` (`c203c24`)** noktasında dondurulmuştur. Yeni tespit kuralı veya ürün özelliği eklenmez; sonraki çalışmalar yalnızca deney altyapısı, istatistiksel doğrulama, analitik modelleme ve bağımsız dış doğrulama ile sınırlıdır.

| Sürüm | Commit | `src/` Ağaç SHA | Bilimsel Rolü |
|---|---|---|---|
| **v1** | `1905266` | `9b1adaf478` | Eski temel referans (yalnızca geometri/OCR v1→v2 ablasyonu) |
| **v2** | `56dfac3` | `82ae00ed1b` | Başlangıç referansı (`5c056c4` ile `src/` birebir özdeş) |
| **v2.1** | `9d7e2bd` | `2f7b94b5b1` | Bağımsız `Holdout-120` doğrulaması ve `Native Hybrid` CMap eşitliği |
| **v2.2** | `c203c24` | `21236d2c45` | Nihai dondurulmuş motor (bölünmüş e-posta/soyadı kutusu + gömülü URL reddi; `Regresyon-120`, `Kamera/PDF` ve `Pilot-48` doğrulaması) |

> **Sürüm Birleştirme Yasağı:** Farklı sürümlerden elde edilen performans ve doğruluk sonuçları (ör. `v2.1` süreleri ile `v2.2` doğrulukları) aynı satırda sürüm etiketi belirtilmeden birleştirilmez.

---

## 2. Ana Araştırma Soruları ve Sınanan Hipotezler

| RQ | Araştırma Sorusu | Test Edilen Hipotezler | Destekleyen Deneyler |
|---|---|---|---|
| **RQ1** | İstemci taraflı WebAssembly belge işleme hangi ağ ve belge koşullarında sunucu tabanlı çözümlerden avantajlıdır? | **H1a:** Yükleme bant genişliği analitik $B_{\text{critical}}$ eşiğinin altındayken WasmDoc uçtan uca daha hızlıdır. **H1b:** Sayfa-bazlı hibrit metin yönlendirmesi dijital PDF'lerde hesaplama süresini belirgin düşürür. | Kontrollü bant genişliği taraması (8 hız × `N=5`), gerçekçi ağ profilleri (`N=5`), analitik $B_{\text{critical}}$ modeli, Native Hybrid `v2.1` |
| **RQ2** | Önerilen belge geometrisi, OCR son-filtreleme ve Türkçe PII bileşenleri doğruluğa ne kadar katkı sağlar? | **H2a:** Kromatiklik ve düz-tarama koruması belge geometrisini anlamlı iyileştirir. **H2b:** Checksum, Türkçe bağlam, OCR toleransı, token koruması ve geometrik adres genişletme bileşenlerinin her biri ölçülebilir F1/kapsam katkısı sağlar. | 10 varyantlı geometri ablasyonu (belge×varyant), 7 varyantlı OCR ablasyonu, **12 varyantlı PII bileşen ablasyonu**, Presidio kıyaslaması |
| **RQ3** | Metinsel PII doğruluğu gerçek görsel karartma başarısını ne ölçüde temsil eder ve gizlilik–kullanılabilirlik dengesi nasıl kurulur? | **H3a:** Yüksek varlık F1, belge düzeyinde eksiksiz görsel karartmayı garanti etmez; OCR-bozuk öğelerde Katı F1 düşerken görsel kapsam artabilir. **H3b:** Karartma güvenlik payı (padding) ve kapsam eşiği (`%80–%100` / mürekkep-ağırlıklı) gizlilik ile gereksiz karartılan alan arasında ölçülebilir bir ödünleşim üretir. | Bağımsız GT karartma denetimi, padding taraması (`0–12 px` + oransal), eşik duyarlılığı (`%80–%100`) + mürekkep-ağırlıklı kapsama |
| **RQ4** | Sistem farklı cihazlarda, sınırlı bellek koşullarında ve görülmemiş belge dağılımlarında çevrimdışı uygulanabilirliğini koruyor mu? | **H4a:** 0 bayt harici aktarım korunarak çoklu cihaz/tarayıcıda etkileşimli sürelerde ve kararlı bellekte çalışır. **H4b:** Kapalı sözlüklü kurallar görülmemiş dış kurum şablonlarında etiket boşluğu gösterebilir; bu durum insan onaylı akışı zorunlu kılar. | 5 cihaz / 8 tarayıcı ortamı, Chrome CDP RAM stres testi, 0-egress HAR, `Pilot-48`, bağımsız dış kurum doğrulaması (`WP9`) |

---

## 3. Raporlama ve İddia Disiplini (Zorunlu Kontrol Listesi)

Tüm raporlarda, PDF'lerde ve makale taslaklarında aşağıdaki dil kısıtları geçerlidir:

| Kullanılmayacak İfade | Zorunlu Bilimsel İfade |
|---|---|
| "CNN yöntemlerinden daha başarılı" | "Farklı protokoller ve alt küme koşulları altında literatür konumlandırması" |
| "43/43 sıfır sızıntı" | "43/43 yapısal ve üstveri temizliği denetimi" (PII görsel karartma denetiminden ayrı raporlanır) |
| "Saf Wasm yükü" | "Tarayıcı ve yerel hibrit uygulamalar arası uçtan uca süre oranı" |
| "Sıfır yanlış pozitif (genel)" | "İncelenen negatif kontrol belgelerinde gözlenen yanlış pozitif sayısı" |
| "Gerçek kişisel veri seti" | "Sentetik içerikli gerçek kamera fotoğrafları" |
| "Eksiksiz karartma (genel)" | "Tanımlanmış ≥%95 görsel kapsam ve harici OCR eşleşmeme birleşik kriteri (insan incelemesi önerilir)" |
| "v2.2 Holdout başarısı" | "Daha önce incelenmiş 120 belgelik kümede regresyon başarısı" |
| "Tam KVKK uyumluluğu" | "Türkçe kişisel verilerin istemci tarafında tespiti ve kalıcı karartılması" |

---

## 4. Makale Ana Tablo ve Şekil Eşlemesi

- **Tablo 1:** Veri setleri ve deney protokolü · **Tablo 2:** Geometri ve OCR ablasyonu (bootstrap GA + McNemar/Holm) · **Tablo 3:** 12 varyantlı PII bileşen ablasyonu · **Tablo 4:** Presidio ve WasmDoc karşılaştırması · **Tablo 5:** Bağımsız görsel karartma ve dış doğrulama · **Tablo 6:** Yerel ve WebAssembly performansı + analitik $B_{\text{critical}}$ · **Tablo 7:** Çoklu cihaz ve bellek sonuçları.
- **Şekil 1:** Sistem mimarisi · **Şekil 2:** Kontrollü bant genişliği geçiş eğrisi · **Şekil 3:** Gizlilik–kullanılabilirlik (padding) ödünleşimi · **Şekil 4:** Görsel kapsam eşiği duyarlılık grafiği (`%80–%100` + mürekkep-ağırlıklı) · **Şekil 5:** Kök neden hata kategorileri.
- **Ek Materyal:** 8 ticari/açık kaynak rakip ürün matrisi, tam belge-bazlı CSV dökümleri ve ek katman kırılımları.
