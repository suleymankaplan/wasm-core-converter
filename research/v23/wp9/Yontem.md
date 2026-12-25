# WasmDoc v2.3 · WP9 karşılaştırma yöntemi

25 Aralık 2026. Bu klasör kayıtlı sayılardan analiz üretir. İçerdiği dosyalar arasında ham fotoğraf, kurum adı, OCR metni veya kişisel değer bulunmaz.

## Kapsam ve kaynaklar

- v2.2 için 02862cf sürümünde kayıtlı WP9 sonuçları kullanıldı. Motor c203c24. Karşılaştırmanın iki tarafında da 32 kurumun 50 şablonuna eklenen sentetik alanlar var. 40 dolu ve 10 boş formun ikişer çekimi değerlendirilmiştir. 304 hedef gözlemi, 370 fiziksel görünüm vardır.
- v2.3 adayı 7f6c8c3. FREEZE.json içindeki kaynaklar geliştirme dizinine göredir. engine.patch temiz v2.2 başlangıcına ayrı bir dizinde uygulandı. Kaynak ağacı d108711ea6f0368701ca9a84625969ef5a18e762 ile eşleşti. Çalıştırıcıdaki yerel Git kimliği 3c25c59 bu geçici değerlendirme kopyasını gösterir. Ana depoya yama uygulanmadı.
- 100 girdi, ground_truth.json ve registration.json SHA-256 ile doğrulandı. WP9 görüntüleri üç ayrık grupta işlendi. Her çekim v2.3 motoruna bir kez verildi. Her grupta tek başına hesaplanan F1 değerleri genel sonuç yerine kullanılmamalıdır.
- Eski WP9 betiği tarayıcının OCR başlatıcısını kullanmıyor. Ayrı kopyada dondurulmuş v2.3 varsayılanı PSM 3 açıkça ayarlandı. İki sürümün aynı görüntülerde kendi OCR davranışlarıyla sonuçları karşılaştırılıyor. Tek bir bileşenin nedensel katkısı buradan çıkarılamaz. Bu koşu WP9'un Node tabanlı görüntü hattını ölçer. Tarayıcı kullanıcı deneyi değildir.
- Ölçütler orijinal WP9 işlevlerini kullanır. Katı ve esnek F1 sayfa içindeki tekilleştirilmiş varlık değerlerini karşılaştırır. Sentetik iç kontrolde kullanılan fiziksel konum eşleşmesi farklıdır. Görsel ölçütte her görünümün referans çokgenindeki alanın en az %95'i karartma maskesiyle örtüşmeli, kapatılan hedef pikseller siyah olmalıdır. Birleşik ölçüt ayrıca Tesseract 5.5.5 Türkçe PSM 3 ve 6 taramalarında hiçbir hedef için tam veya kısmi eşleşme sinyali kalmamasını ister. Bu ölçüt insan gözüyle okunamazlığı kanıtlamaz.
- Daha önce v2.2 sonuçları incelendi. Geliştirme oturumu WP9 erişimi olmadığını bildiriyor. İşletim sistemi erişim günlüğü yoktur. WP9 bu sürüm için geriye dönük eşleştirilmiş karşılaştırmadır.
- İç kontrolde görülen e-posta katı F1 gerilemesi ve geliştirme aşamasındaki seçim kuralı sapması nedeniyle bu adayı keşifsel kabul etmek gerekir. Bozulmuş sentetik görüntülerin ham kayıtlarında dış OCR kontrolü yoktur. Rapordaki 0/0 ölçülmüş sıfır olarak yorumlanamaz.

## Yeniden hesaplama

Bu klasörde Python 3 ve NumPy ile `python3 compare.py` çalıştırmak yeterlidir. Görüntü işlenmez. summary.json içindeki baseTemplateId ve institutionId bölümlerinde diziler sırasıyla v2.2 yüzdesi, v2.3 yüzdesi, puan farkı, farkın %95 aralığının alt ve üst sınırıdır. Aynı şablonun iki çekimi birlikte örneklenir. İkinci analiz kurumları birlikte örnekler. Tohum 20261217, 20.000 tekrar. Belge başarısı sadece 80 dolu çekimde hesaplanır. F1 yanlış pozitifler için boş kontrolleri de içerir. categories dizileri doğru tespit, yanlış tespit ve kaçırma sayılarıdır. neg dizisi yanlış bulgu içeren boş çekim ve toplam yanlış bulgu sayısıdır. transitions dizileri kazanan ve kaybeden çekim sayılarıdır.

method altındaki betikler yöntemi belgelemek için saklandı. launch.sh yalnız özgün değerlendirme dizini yapısı ve özel girdilerle çalışır. Ham koşuyu tekrar başlatmak gerekmez. Node 25.9.0, tesseract.js 7.0.0, NumPy 2.4.4.

exploratory bölümündeki otherF1, otherStrict ve otherDoc, adı verilen grubu dışarıda bırakır. groupCounts ise yalnızca o grupta v2.2 ve v2.3 için sırasıyla görsel başarı, birleşik başarı, doğru, yanlış, kaçan ve doğru kişi adı sayısını verir. Bu bölüm sonuçlar görüldükten sonra eklendi.
