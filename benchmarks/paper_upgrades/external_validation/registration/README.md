# WP9 · Basılı referanstan fotoğrafa aktarım

Baskı PDF’i ve ground_truth.json aynı paket olmalı. Kaynak kurum PDF'lerinden alınan sayfalar ölçeklenip sentetik metin eklendiği için koordinatlar WP9_Baski_50.pdf üzerindedir. SHA-256 doğrulanır. Bu araç kişisel veri algılama motorunu çalıştırmaz. Pilot sonuçlarını dış doğrulama sayısına katmayın.

## Yerel kullanım

Proje kökünde Node bağımlılıkları, Node 22+, Poppler pdftoppm ve Python 3.12 gereklidir. Bu Mac’te sanal ortam hazırdır. Başka bir makinede WP9_Baski paketini benchmarks/external altına yerleştirin ve şu komutları çalıştırın.

    R=benchmarks/paper_upgrades/external_validation/registration
    E=benchmarks/external
    python3 -m venv "$E/.wp9-reg"
    "$E/.wp9-reg/bin/python" -m pip install -r "$R/requirements.txt"

Pilot klasöründeki Esle.command ile veya aşağıdaki komutlarla çalıştırılabilir.

    R=benchmarks/paper_upgrades/external_validation/registration
    E=benchmarks/external
    "$E/.wp9-reg/bin/python" "$R/register.py" --input "$E/WP9_Pilot/gelen" --output "$E/WP9_Pilot/sonuc_$(date +%s)"

Koşulu normal, egik, golge, kirisik alt dizinlerinden veya dosya adından alır. Telefonun verdiği adlar yeterlidir. Cihaz modeli varsa EXIF'ten okunur. İlk çalıştırmada yerel özellik önbelleği oluşturulur. Yeni çıktı dizini gereklidir. Başarısız girdiler raporda kalır ve eşleştirilemeyen dosya varsa çıkış kodu 2 olur.

## Yöntem ve sınırlar

1. Poppler ile 144 dpi baskı referansları rasterleştirilir. 50 sayfanın SIFT özellikleri karekök normalizasyonundan sonra FLANN ile taranır. En güçlü altı aday geometrik eşleşme ve RANSAC ile sınanır. Ortak başlık ve alt şeritten bağımsız gövde korelasyonu puanlamaya katılır. Düşük güven veya düşük gövde benzerliğinde yumuşatılmış referanslar da denenir.
2. Fotoğraf EXIF yönü uygulanarak okunur. PDF punto koordinatları homografiyle bu görüntünün tam çözünürlüğüne taşınır. Eşleşme ölçüleri analiz görüntüsünün piksel birimindedir. Görüş alanı dışındaki kutular sınıra sıkıştırılmaz.
3. warp.mjs, c203c24 sürümündeki src ağacını doğrular. Mevcut WP9 çalıştırıcısının boyutlandırması, köşe sırası, güvenlik daraltması ve scan_color dönüşümü kullanılır. Fotoğraf eşleşmesi motorun kırpma kararını düzeltmez. Böylece yanlış kırpma da ölçülebilir.
4. registration.json içinde rows[].photo, work ve ocr sırasıyla EXIF yönlü tam fotoğrafı, motorun düzelttiği görüntüyü ve OCR girişini tanımlar. Her birinde size [genişlik,yükseklik], fromPrintPt 3×3 matrisi, fields[].parts[].polygon ve bbox bulunur. Piksel merkezleri tam sayıdır. entityId ve fieldId baskı referansıyla ortaktır. Tekrarlı alanlar ve parçalar ayrı tutulur. Çerçeve dışı alanlarda clipped değeri true olur. Görüntüleri incelemek için index.html kullanılır. Küçültülmüş önizlemenin piksel boyutunu asıl koordinat boyutuyla karıştırmayın.
5. Düşük kapsam, benzer aday, eksik koşul, kopya, ad çelişkisi, kırışıklık ve kırpma uyarıları kayıt altına alınır. Eşikler sentetik geliştirme kontrolleridir. Tek homografi kıvrılmış kâğıdı veya yerel lens bozulmalarını tam düzeltemez. Uyarı olmasa da referans kutularını bağımsız olarak kontrol edin. Motor tarafından kesilmiş bir alanı başarı saymayın.

## Tam veri kümesi

Ayrı bir giriş ve çıktı dizini ile --full ekleyin. İnceleme manifesti ground_truth.review.json ve EXIF bilgileri taşınmayan yönü düzeltilmiş PNG kopyalar üretilir. PNG kopyalar disk alanı gerektirir. Cihaz bilgisini, sayfa kimliklerini, koşulları, toplam 100 çekimi ve kutuları inceleyin. Eksik kayıtları çözmeden manifesti nihai hale getirmeyin. Doğrulamadan sonra aynı dizinde ground_truth.json olarak kopyalanabilir. Mevcut run_external_validation.mjs metin ve dış OCR denetimini yapar. Görsel koordinatlar registration.json içinde ayrı kalır. Bu adım kendiliğinden görsel karartma skoru veya PII başarısı üretmez.

## Geometri testleri

    T=$(mktemp -d)
    "$E/.wp9-reg/bin/python" "$R/test_registration.py" "$T"
    "$E/.wp9-reg/bin/python" "$R/test_blur.py" "$T"

Baskı önizlemelerinden üretilen 55 perspektif, dönüş ve gölge örneği ile 10 ek bulanıklık ve sıkıştırma örneğini kapsar. Boş sayfa reddi de sınanır. Gerçek piksel referansı için bilinen dönüşüm uygulanır. Kontrol sayfalarında alan bulunmadığından dört sabit nokta kullanılır. Bunlar bağımsız saha verisi değildir. Sonuçlar results.json ve blur.json içinde tutulur.
