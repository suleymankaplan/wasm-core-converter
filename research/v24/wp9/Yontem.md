# WasmDoc · Üç sürümün geriye dönük WP9 karşılaştırması

25 Aralık 2026

## Hangi soruyu ölçtük?

Aynı Türkçe form fotoğraflarında v2.3'ün kural motoruna Türkçe NER eklendiğinde daha önce açık kalan kaç ad kapanıyor? Bu sırada kaç ek yanlış bulgu üretiliyor ve belgenin tamamında koruma ne ölçüde değişiyor?

- **v2.2** · c203c24, kayıtlı ilk değerlendirme. **v2.3** · 7f6c8c3, ana depodaki d131a45 ile aynı motor. Sayısal karşılaştırma girdileri ana deponun d197a37 sürümündeki research/v23/wp9 paketinden alındı. İlk iki motor tekrar çalıştırılmadı.
- **v2.4** · 4ba216d, kaynak ağacı d3218391239b6c8fb28ef86d0a1b28ae88a6af77. Motorun yamadan ve doğrudan Git kaydından oluşturulan kopyaları eşleşti. Dondurma kayıtları, 36 dosya, 9 model bileşeni ve 3 sentetik veri manifesti doğrulandı. 157 birim testi, lint ve üretim derlemesi geçti.
- Yalnız değerlendirme kopyası kullanıldı. Geliştirme dizinine ve ana depoya WP9 çıktısı eklenmedi. Geliştiricinin WP9'a erişmediği yönündeki beyan işletim sistemi denetimiyle doğrulanmış değildir. Önceki puanları bildiğimiz için sonuçları yeni bir kör test olarak yorumlamıyoruz.

## Aynı görüntü, iki seçenek

32 kurumun 50 formuna ait 100 fotoğraf var. Hassas veriler sentetiktir. 40 dolu ve 10 boş formun her biri iki kez çekildi. 304 hedef gözlemi ve 370 fiziksel görünüm bulunur. Bu sayılar bağımsız örnek sayısı değildir. Her giriş fotoğrafının, referans etiketlerinin ve koordinat kayıtlarının SHA-256 özeti kontrol edildi.

Üç ayrık grupta her çekim bir kez işlendi. v2.3 ile aynı Node tabanlı OpenCV ve Tesseract.js (Türkçe, PSM 3) hattı kullanıldı. Ortak OCR kutuları ve metni yerel Chrome'a verildi. Gerçek ürün işlevi detectPiiInOcrResultWithNer aynı girdi için önce kapalı, sonra açık çağrıldı. Kapalı seçeneğin esnek ve katı TP/FP/FN sayıları v2.3 kayıtlarıyla çekim bazında karşılaştırıldı. Kapalı kolda ayrı bir çıktı resmi üretilmedi. Görsel karşılaştırma kayıtlı v2.3 çıktısına dayanır.

Açık kolda INT8 Türkçe BERT modeli Web Worker ve WASM ile çalıştı. Eşikler değişmedi. 0,90 ve üzeri otomatik seçim için aday, 0,50–0,90 aralığı kullanıcı incelemesi içindir. Kuralların seçtiği bulgular korunur. Yalnız etkin bulgular puanlandı ve karartıldı. Bu yüzden incelemeye kalan adların kullanıcı tarafından kabul edilmesinin etkisi ölçülmedi. Ortak OCR, tarayıcı algılayıcısı ve WP9 karartma işlevleri birlikte ölçüldü. Uygulama arayüzünde elle işlem süresi ölçülmedi.

## Ölçütler ve sınırlar

- **Ad görünümü** · Aynı isim aynı sayfada iki yerde geçerse iki ayrı fiziksel hedef sayılır. Referans çokgenin en az %95'i karartma maskesiyle örtüşmeli. Örtüşen bütün piksellerin çıktıda siyah olduğu doğrulanır. Tüm alanları geçen çekimde her türün her görünümü bu koşulu sağlar.
- **Birleşik başarı** · Tüm alanlar görsel ölçütü geçer ve dış Tesseract Türkçe PSM 3 ile 6 denetiminde hiçbir hedef için tam veya kısmi sinyal kalmaz. Dış kontrol aynı OCR ailesindendir. Sinyalin yokluğu anonimlik, varlığı ise insan gözüyle doğrulanmış sızıntı garantisi vermez.
- **Varlık ölçümleri** · Esnek ve katı F1 eski WP9 değerlendirme kodunu kullanır. Bir çekimde yinelenen aynı değerler tekilleştirilir. Esnek kişi eşleşmesi, referans sözcüklerinin en az %65'ini arar. Katı ölçüm normalize değer eşitliğini esas alır. Yanlış pozitif, referans hedefleriyle eşleşmeyen bir tahmindir. Basılı gerçek bilgiler de bu grupta olabilir. Bağımsız insan doğrulaması yapılmadı.
- **Belirsizlik** · Aynı şablonun çekimleri birlikte örneklenir. Aynı örnekler üç sürüm için kullanılır. Yüzdelik yöntem, 20.000 tekrar, tohum 20261217. İkinci hesap kurumları birlikte örnekler. Örneklem amaçlı seçilmiştir. Alt grup ve tek grup çıkarma hesapları keşifseldir. Çoklu sınama düzeltmesi yapılmadı.
- **Süre** · Üç yerel koşucu eşzamanlı çalıştı. Sayfa süresi veya tek kullanıcı gecikmesi hakkında sonuca varmak için bu koşunun zamanları kullanılamaz.

## Dosyalar

Aynı dizinde Python 3 ve NumPy ile `python3 compare.py` çalıştırıldığında görüntü veya model kullanılmadan summary.json ve paired.csv yeniden hesaplanır. Ham fotoğraflar ve ad metinleri pakete eklenmedi. `shasum -a 256 -c SHA256SUMS` dağıtılan dosyaları denetler. Çıktıları yeniden üretirken farklı Python veya NumPy sürümlerinde biçim farkları olabilir.

- summary.json içindeki pct dizileri v2.2, v2.3, v2.4 açık sırasındadır. 24-23 gibi fark dizilerinde sırasıyla yüzde puan farkı, %95 aralığının alt ve üst sınırı vardır. categories dizileri doğru, yanlış, kaçan sırasındadır. sensitivity bölümünde her defasında adı verilen grup dışarıda bırakılır.
- paired.csv çekim bazlı sayıları içerir. v23 klasörü önceki iki sürümün sayısal kayıtlarıdır. shard0, shard1, shard2 v2.4 kayıtlarıdır. Grupların ayrı F1 puanlarının ortalaması genel F1 yerine kullanılmamalıdır.
- FREEZE.json v2.4 geliştirme oturumunun manifestidir. plan.txt koşu öncesi değerlendirme notudur. compare_v24.mjs ve run.sh yöntem kaydıdır. Tam koşu için özel WP9 girdileri gerekir. Betik ayrı değerlendirme kopyasında benchmarks/paper_upgrades/external_validation altında, v2.3 karşılaştırmasındaki aynı yardımcı dosyalarla çalıştırıldı. Çalıştırıcıdaki geçici Git kimliği yalnız doğrulama kopyasına aittir.

Tesseract işlem günlüğündeki yedi kutu uyarısı çifti ve diğer OCR tanı satırları üç grupta da v2.3 ile birebir aynıydı. Hiçbir çekim çıkarılmadı. Bu gözlem OCR'ın kusursuz olduğunu göstermez. Her çekimde karartma öncesi dış OCR ile okunabilen hedef sayısı, geometri yöntemi ve NER kapalı tespit sayıları kayıtlı v2.3 değerleriyle aynıydı. Yüzde puan farkları yuvarlama öncesi hesaplanır.
