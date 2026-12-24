# WP9 · Hakem düzeltmeleri ve tekrar üretim

Ana protokol ve motor dondurması değişmedi. Bu ek, sonuçlar görüldükten sonra yapılan keşifsel analizleri ve ölçüm düzeltmelerini açıklar. İlk yayımlanan durum `b3f5a90`, ortak OCR çalıştırıcısının önceki sürümü `a7ca84b`. Bu düzeltmeyi içeren kaynak sürümü için `REPRODUCIBILITY_MANIFEST.json` içindeki `gitCommit` ve betik özetlerini kullanın. Çalıştırıcıların ayrı JSON dosyalarındaki Git kimlikleri o andaki HEAD kaydıdır. Çalışma ağacındaki betikleri tek başına tanımlamaz.

## Yerel veri ve kapsam

WP9_Form_Havuzu içindeki 50 kaynak PDF'nin seçili sayfası, 32 kurum, beş grup ve her grupta sekiz sentetik doldurma ile iki boş kontrol kullanıldı. Amaçlı örneklemedir. Daha geniş bir aday evrenine ait seçim ve ret kayıtları mevcut paketle doğrulanamaz. İki çekim koşulu ve cihaz birlikte değişti. Kayıt aşamasında 100 fotoğraftan hiçbiri çıkarılmadı. On kırışık çekimde deformasyon uyarısı var. EXT_010 boş kontrolünde ayrıca eşleştirme ve sayfa sınırı uyarısı var. Gerçek başvuru akışı, el yazısı ve nüfus sıklıkları sınanmadı.

`wp9_source_hashes.json` kaynak PDF, özgün fotoğraf, baskı, referans ve dönüşüm özetlerini içerir. Giriş PNG özetleri `external_validation_results.json` içindedir. Özel dosyalar, dışarı aktarılan görüntüler ve insan kararları `benchmarks/external` altında yereldir. Tam tekrar için veri sahibinden bu dizinlere erişim gerekir. Git'teki sayısal tablolardan ek analizler ayrıca çalışır.

## Komutlar

Depo kökünde Node.js, proje bağımlılıkları, Chrome, Python 3.12 ve NumPy kullanılır. Saha çalışması ayrıca Pillow, Türkçe Tesseract, ExifTool, Poppler ve Presidio ortamını gerektirir. Gerekirse `WASMDOC_PRESIDIO_PY` ile Presidio yorumlayıcısını seçin.

```sh
npm run paper:verify
node benchmarks/paper_upgrades/run_paper_package.mjs --mode wp9-report
```

İlk komut test ve özetleri denetler. İkinci komut kayıtlı sayıları işler ve raporu derler. Özel girdi varsa saha koşusunu yenilemek için aşağıdaki komutu kullanın. Bu komut rapor ve sonuç dosyalarını günceller.

```sh
node benchmarks/paper_upgrades/run_paper_package.mjs --mode wp9-full
```

`wp9_counts_by_capture.csv` içinde sistem, çekim ve sınıf başına esnek ve katı sayılar vardır. Boş kategori sıfır sayılı kontrol kaydıdır. `wp9_entity_audit.csv` hedef, `wp9_occurrence_visual_audit.csv` fiziksel görünüm, `wp9_capture_visual.csv` çekim başına ölçüm verir. Ana F1 aralığı 5.000, ortak OCR karşılaştırması 20.000 tekrardır. `wp9_revision.py` 20.000 eşleştirilmiş tekrar kullanır. Farklar yuvarlama öncesi alınır. Alt gruplarda çoklu sınama düzeltmesi yoktur. OCR eşleşme sinyali yaklaşık aramayı da içerir. Ana puanlar insan kararlarına göre değiştirilmedi.

`wp9_field_ocr.csv`, sayfa genelindeki PSM 3 ve 6 sinyaliyle yalnızca hedef çokgenlerindeki PSM 7 sinyalini yan yana verir. Her fiziksel görünüm ayrı okunur. Çokgen dışı pikseller beyaza çevrilir. Her kenara 12 piksel beyaz pay eklenir. Varlık için en yüksek sinyal alınır. 23 kayıt ölçümler çeliştiği için seçildi. İki ölçümde hem bölge hem sayfa düzeni modu değişti. İkisi de aynı OCR ailesini kullanır. Bu ek sınama elle doğrulanmış hata oranı vermez. `humanReview=pending` ilk sürümün durumudur.

## Bağımsız inceleme

`external_institutional_v2_2/private_review` içindeki Inceleme-A.html ve Inceleme-B.html dosyalarını farklı değerlendiriciler açar. Her biri 119 görev görür. Görevler aynı çekimde çakışabilir. İnceleme sayısı bağımsız belge sayısı değildir. Görüntüleri paylaşmak gerekirse yalnız yetkili yerel ortamda tutun. Her sayfa yanındaki önce ve sonra PNG dosyalarını kullanır.

1. Sonuçlar ve diğer kişinin kararları görülmeden ayrı ayrı değerlendirin. Görsel görevlerinde önceki ve sonraki görüntüde tüm tekrarları kontrol edin. Hedef alanın okunabilirliğini ve başka bir yerdeki kimlik ipucunu ayrı kaydedin. Otomatik OCR sonucu gösterilmez. Etiket, tür ve geometri kararlarına kısa gerekçe ekleyin.
2. İki kişi de “Kararları indir” ile çıktısını kaydetsin. İndirilen WP9-A.json ve WP9-B.json dosyalarını private_review içine koyun.
3. `python3 benchmarks/paper_upgrades/external_validation/wp9_review.py --compare` her bölüm için ham uyuşma ve Cohen κ hesaplar. Tek kategoriye yığılmada tanımsız κ boş bırakılır. `uyusma.json` ve `uzlasi.csv` yalnız yerelde kalır. Varsa mevcut uzlaşı dosyasının üzerine yazılmaz.
4. Uyuşmayan ve belirsiz kararları birlikte gerekçelendirin. Seçilmiş alt kümedeki uyuşmayı tüm veri kümesine genellemeyin. İlk sonuçları koruyup uzlaşı sonrası puanları ayrı, ikincil analiz olarak raporlayın. İki karar dosyası gelmeden bağımsız insan doğrulaması iddia edilmemelidir.

Yeni Türkçe NER karşılaştırması, insan destekli kullanım süresi ve hata oranı, farklı OCR ailesi ve yeni şablonlar ayrı gelecek deneylerdir. Geliştirmeye giren WP9, sonraki motor için regresyon kümesi sayılmalıdır.
