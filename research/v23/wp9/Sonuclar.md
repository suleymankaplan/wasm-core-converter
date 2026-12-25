# WasmDoc v2.3 · WP9 sonuçları

25 Aralık 2026 · Dondurulmuş v2.2 ve v2.3 adayının 100 eşleştirilmiş çekimde karşılaştırması

**v2.3 daha fazla hassas alanı buldu. 80 dolu çekimden 11’i iki denetimi de geçti.** Bu sonuç otomatik belge paylaşımı için yeterli güvence sunmuyor. Kullanıcı denetimli karartma için deney yapmaya değer.

## Ana sonuçlar

Her görünümün en az %95’i kapandığında çekim görsel ölçütü geçiyor. Birleşik ölçüt ayrıca dış OCR taramasında hedeflerden hiçbirine ait tam veya kısmi eşleşme kalmamasını gerektiriyor. 80 dolu çekim 40 ayrı şablona ait. İki sürüm aynı formlarda değerlendirildi.

| Ölçüt | v2.2 | v2.3 | Fark, yüzde puan | Farkın %95 aralığı |
|---|---:|---:|---:|---:|
| Tüm görünümler ≥%95 | 6/80 | 15/80 | +11,25 | +3,75 ile +20,00 |
| Birleşik ölçüt | 4/80 | 11/80 | +8,75 | +2,50 ile +16,25 |
| Tüm görünümler %100 | 6/80 | 13/80 | +8,75 | +2,50 ile +16,25 |
| Tek tek görünümler ≥%95 | 167/370 | 213/370 | +12,43 | +5,75 ile +19,94 |
| Esnek F1 | %61,02 | %69,96 | +8,94 | +3,16 ile +15,51 |
| Katı F1 | %45,28 | %57,88 | +12,60 | +6,54 ile +19,49 |
| Esnek duyarlılık | %50,99 | %62,83 | +11,84 | +4,90 ile +19,41 |
| Esnek kesinlik | %75,98 | %78,93 | +2,95 | −1,79 ile +7,99 |

Aralıklar şablon düzeyinde eşleştirilmiş 20.000 yeniden örneklemeye dayanır. Kurum düzeyinde de ana farkların yönü korundu. Kesinlikteki artış belirsiz. Boş kontrollerin 6/20’si yerine 4/20’sinde yanlış bulgu görüldü. Bu kontrollerde toplam yanlış bulgu sayısı iki sürümde de 6.

- v2.3 birleşik ölçütte önceki dört çekimi korudu ve yedi çekim daha kazandı. Başarılı 11 çekim sekiz şablona ait. Yalnız üç şablon iki çekiminde de geçti.
- Dış OCR sinyali 128 tam ve 13 kısmiden 93 tam ve 13 kısmiye geriledi. Başlangıçta okunabilen hedef sayısı her iki sürümde 294/304. Bu sinyaller insan gözüyle doğrulanmış sızıntı sayısı değildir.
- Esnek ölçütte 36 ek doğru tespitin 20’si kişi adı, 9’u TCKN. 113 hedef hâlâ kaçırılıyor. Hiç bulgu çıkmayan dolu çekimler 11’den 5’e indi.

## Kalan sorunlar

| Kategori | Hedef | v2.2 doğru | v2.3 doğru | v2.2 yanlış | v2.3 yanlış |
|---|---:|---:|---:|---:|---:|
| Kişi adı | 92 | 15 | 35 | 17 | 18 |
| Telefon | 56 | 44 | 48 | 9 | 13 |
| TCKN | 50 | 35 | 44 | 0 | 0 |
| E-posta | 36 | 21 | 22 | 9 | 11 |
| Adres | 34 | 24 | 25 | 13 | 7 |
| Doğum tarihi | 20 | 8 | 8 | 0 | 0 |
| IBAN | 8 | 7 | 8 | 0 | 0 |
| Kart | 6 | 1 | 1 | 0 | 0 |
| VKN | 2 | 0 | 0 | 1 | 2 |
| **Toplam** | **304** | **155** | **191** | **49** | **51** |

60 çekimde en az bir ad görünümü eksik kapandı. 33’ünde eksik kalan tek tür kişi adıydı. Diğer çıktılar sabitken bütün adları eksiksiz kapatmak bile görsel başarıyı en fazla 48/80’e taşıyabilir. Bu bir varsayımsal üst sınırdır.

## Kazanımın dağılımı

| Grup, her biri 20 çekim | Esnek F1 v2.2 | Esnek F1 v2.3 | Görsel ölçütü geçen dolu çekim, v2.2 → v2.3 |
|---|---:|---:|---:|
| İK | %55,42 | %89,72 | 2 → 8 |
| Üniversite | %56,25 | %71,23 | 0 → 2 |
| Kamu | %67,21 | %74,02 | 2 → 3 |
| Finans | %54,37 | %56,60 | 2 → 2 |
| Sigorta | %66,18 | %60,15 | 0 → 0 |

**Sonuçları gördükten sonra yapılan ek analiz.** Her seferinde bir grup çıkarıldı. İK dışarıda bırakıldığında esnek fark +3,03 puana düştü (%95 aralık −1,50 ile +7,68). Katı fark +6,27 puanda kaldı (+1,68 ile +10,91). Görsel başarıdaki dokuz ek çekimin altısı İK grubundan geldi. Örneklem küçük, bu farkların nedeni ve yeni kurumlara ne kadar taşınacağı belirsiz. Bu alt grup incelemesi keşifsel, çoklu sınama düzeltmesi yok.

## Makale kararı

Geliştirme tablosunda e-posta katı F1 değeri 5,91 puan düştüğü için 2 puanlık seçim sınırı aşıldı. Birleşik ortanca süre de sınırı aştı, PDF ve PNG ayrı incelendiğinde süre farkları sınır içinde kaldı. İki husus da iç kontrolden önce not edilmiş. Sonuçları koşullu aday olarak sunmak ve önceden belirlenen tüm eşiklerin geçildiğini ileri sürmemek gerekir.

v2.3’ü koruyup özellikle kişi adı hatalarının türlerini bağımsız insan incelemesiyle ayırmayı öneriyorum. Devamında, yeni kurum belgeleri üzerinde elle karartma ile önerilerin insan tarafından kontrol edildiği yöntemi karşılaştırın. Birincil ölçüt okunabilir kişisel veri kalan belge oranı, ikincil ölçüt süre ve gereksiz karartma olabilir. Yeni sürüm için WP9'u geliştirme ve geriye dönük değerlendirmeyle sınırlayın.

[Yöntem ve yeniden hesaplama](Yontem.md) · [Makinece okunabilir sonuçlar](summary.json)
