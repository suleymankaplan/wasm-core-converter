# WasmDoc · WP9 sürüm karşılaştırması

25 Aralık 2026 · 32 kurum, 50 form, 100 çekim

v2.4 sütununda isteğe bağlı Türkçe NER açıktır. Üç sürümde de aynı hedefler ve görüntüler kullanıldı. Son iki sütun v2.4 ile v2.3 arasındaki yüzde puan farkını ve şablonlara göre hesaplanan %95 güven aralığını verir.

| Ölçüm (%) | v2.2 | v2.3 | v2.4 açık | Fark | %95 aralık |
|---|---:|---:|---:|---:|---:|
| Ad görünümleri ≥%95 | 14,47 | 34,21 | 64,47 | +30,26 | +19,23 ile +41,78 |
| Ad görünümleri %100 | 13,82 | 32,24 | 61,84 | +29,61 | +18,67 ile +40,97 |
| Tüm adları geçen dolu çekimler | 10,00 | 25,00 | 52,50 | +27,50 | +16,25 ile +40,00 |
| Tüm alanları geçen dolu çekimler | 7,50 | 18,75 | 35,00 | +16,25 | +7,50 ile +26,25 |
| Görsel ölçüt ve dış OCR birlikte | 5,00 | 13,75 | 25,00 | +11,25 | +3,75 ile +21,25 |
| Tüm fiziksel görünümler ≥%95 | 45,14 | 57,57 | 70,27 | +12,70 | +7,89 ile +17,95 |
| Esnek F1 | 61,02 | 69,96 | 74,63 | +4,66 | +1,66 ile +7,96 |
| Katı F1 | 45,28 | 57,88 | 63,68 | +5,81 | +2,83 ile +9,05 |
| Esnek kesinlik | 75,98 | 78,93 | 75,25 | -3,67 | -7,14 ile -0,28 |
| Esnek duyarlılık | 50,99 | 62,83 | 74,01 | +11,18 | +7,23 ile +15,62 |
| Ad kesinliği | 46,88 | 66,04 | 62,73 | -3,31 | -14,34 ile +8,36 |
| Ad duyarlılığı | 16,30 | 38,04 | 75,00 | +36,96 | +24,42 ile +50,00 |
| Ad F1 | 24,19 | 48,28 | 68,32 | +20,04 | +9,71 ile +31,52 |
| Yanlış bulgulu boş çekim | 30,00 | 20,00 | 30,00 | +10,00 | 0,00 ile +25,00 |

## Hata ve başarı sayıları

| Ölçüm | v2.2 | v2.3 | v2.4 açık |
|---|---:|---:|---:|
| En az %95 kapanan ad görünümü (152) | 22 | 52 | 98 |
| Tüm adları geçen çekim (80) | 8 | 20 | 42 |
| Tüm alanları geçen çekim (80) | 6 | 15 | 28 |
| Birleşik başarı (80) | 4 | 11 | 20 |
| En az bir çekimi geçen farklı form (40) | 2 | 8 | 13 |
| İki çekimi de geçen form (40) | 2 | 3 | 7 |
| Bulunan ad (92) | 15 | 35 | 69 |
| Kaçan ad (92) | 77 | 57 | 23 |
| Yanlış ad bulgusu | 17 | 18 | 41 |
| Bulunan hedef (304) | 155 | 191 | 225 |
| Kaçan hedef (304) | 149 | 113 | 79 |
| Yanlış bulgu | 49 | 51 | 74 |
| Yanlış bulgulu boş çekim (20) | 6 | 4 | 6 |
| Boş çekimlerde yanlış bulgu | 6 | 6 | 8 |
| Yalnızca adın yetersiz kapandığı çekim | 34 | 33 | 20 |
| Tam OCR sinyali | 128 | 93 | 55 |
| Kısmi OCR sinyali | 13 | 13 | 27 |

## Kurum grupları

Her satır 20 çekim içerir. İlk üç sütun esnek F1 yüzdesi, son sütun üç sürümde birleşik ölçütü geçen dolu çekim sayısıdır.

| Grup | v2.2 | v2.3 | v2.4 açık | Geçen çekim (16) |
|---|---:|---:|---:|---|
| Finans | 54,37 | 56,60 | 63,79 | 2 → 2 → 2 |
| İK | 55,42 | 89,72 | 93,81 | 0 → 4 → 6 |
| Kamu | 67,21 | 74,02 | 74,82 | 2 → 3 → 6 |
| Sigorta | 66,18 | 60,15 | 66,67 | 0 → 0 → 2 |
| Üniversite | 56,25 | 71,23 | 77,65 | 0 → 2 → 4 |

## Kategori sonuçları

Her hücrede sırasıyla doğru bulgu, yanlış bulgu ve kaçan hedef sayısı yer alır.

| Tür | v2.2 | v2.3 | v2.4 açık |
|---|---|---|---|
| ADDRESS | 24 / 13 / 10 | 25 / 7 / 9 | 25 / 7 / 9 |
| BIRTH_DATE | 8 / 0 / 12 | 8 / 0 / 12 | 8 / 0 / 12 |
| CREDIT_CARD | 1 / 0 / 5 | 1 / 0 / 5 | 1 / 0 / 5 |
| EMAIL | 21 / 9 / 15 | 22 / 11 / 14 | 22 / 11 / 14 |
| IBAN | 7 / 0 / 1 | 8 / 0 / 0 | 8 / 0 / 0 |
| PERSON | 15 / 17 / 77 | 35 / 18 / 57 | 69 / 41 / 23 |
| PHONE | 44 / 9 / 12 | 48 / 13 / 8 | 48 / 13 / 8 |
| TCKN | 35 / 0 / 15 | 44 / 0 / 6 | 44 / 0 / 6 |
| VKN | 0 / 1 / 2 | 0 / 2 / 2 | 0 / 2 / 2 |

[Kapsam, yöntem ve sınırlılıklar](Yontem.md) · [Çekim bazlı sonuçlar](paired.csv) · [Sayısal özet](summary.json)

## Değerlendirme

**Kişi adı tespiti belirgin biçimde iyileşti.** Model kapalıyken 100 çekimin tamamında esnek ve katı doğru, yanlış ve kaçan hedef sayıları v2.3 ile aynı. Model açıkken 143 çıkarım yapıldı. Hiçbir çekimde motor yalnız kurallara geri dönmedi. 74 ek otomatik öneri ve 43 inceleme önerisi üretildi. Öneri sayısı fiziksel konumları kapsar, F1 hesabında aynı sayfadaki yinelenen değerler tekilleştirilir.

- **Kazanımın kaynağı.** Net 34 ek doğru hedef ve 23 ek yanlış bulgunun tamamı kişi adı kategorisinde. Diğer sekiz kategorinin tespit sayıları her çekimde korundu. 19 çekimde yanlış kişi adı sayısı arttı. Bu çekimlerin 12’sinde %95 eşiğini geçen ad görünümü sayısı artmadı.
- **Tekrarlanan adlar.** Birden çok yerde geçen 52 ad gözleminden tüm konumları geçenler 6 → 15 → 23. v2.4’te 19 gözlemde yalnızca bazı tekrarlar yeterince kapandı, 10’unda hiçbiri eşiği geçmedi. Sıradaki deneyde ilk tespiti ve tekrarları bulmayı ayrı puanlamak gerekir.
- **Belge düzeyi.** v2.3’te birleşik ölçütü geçen 11 çekimin tümü korundu. 6 ayrı şablonda 9 ek çekim geçti. Sonuç 20/80. Koşulu her iki fotoğrafında da sağlayan form sayısı 7/40. Önceki sürümden bu yana dış OCR sinyali toplamda 106’dan 82’ye geriledi. Kısmi sinyaller 13’ten 27’ye yükseldi. Tek tek hedeflerde tam sızıntının kısmiye dönüştüğü bu sayılardan tek başına çıkarılamaz.
- **Üst sınır.** 38 çekimde en az bir ad eksik kapandı. Bunların 20’sinde eksik kalan tek kategori kişi adıydı. Tüm adlar kusursuz kapatılıp diğer alanlar aynı tutulsa görsel başarı en fazla 48/80 olurdu. Bu, birleşik başarı tahmini değildir.
- **Genellenebilirlik.** Beş grubun tamamında esnek F1 artıyor. Sonuçlar görüldükten sonra yapılan ek analizde her defasında tek grup çıkarıldığında artış 4,03 ile 5,83 puan arasında kaldı. Finans grubunda birleşik başarı 2/16’da kaldı. Şablon ve kurum örneklemi sınırlıdır.
- **İç kontrol.** Farklı bir sentetik kümede temiz PNG için ad görünümü başarısı 0/130’dan 122/130’a çıkmıştı. WP9’daki 52/152 → 98/152 sonucu farklı bir başlangıcı ve farklı bir belge dağılımını temsil eder. İç kontrol sonucu gerçek kurum formlarının beklenen başarı oranı olarak sunulmamalıdır.

## Öneri

Modeli kullanıcı denetimli, isteğe bağlı tutun. Önce yanlış pozitif artışı görülen 19 çekim ve kısmi kapanan tekrarlar iki değerlendirici tarafından incelensin. Basılı kişi bilgileri, hatalı kutular ve gerçek yanlış bulgular ayrı sınıflandırılsın. Bir sonraki deneyde yeni kurumlar üzerinde elle karartmayı, kural önerilerini ve kurallar + NER önerilerini dengeli sırayla karşılaştırın. Kalan okunabilir hassas veri, harcanan süre ve gereksiz karartmayı birlikte raporlayın.
