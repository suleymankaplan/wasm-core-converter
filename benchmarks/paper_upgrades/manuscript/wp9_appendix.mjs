// Single data model for the PDF, HTML and Markdown appendices.
export function wp9Appendix(r, diag, pres, src, control, field) {
  const v = diag.visualCoverage, c = r.cross, f = r.failures, p = diag.preReadableExternalOcrSplit;
  const fmt = x => Number(x).toFixed(2).replace('.', ',');
  const delta = x => (x > 0 ? '+' : '') + fmt(x);
  const interval = x => `${delta(x.diff)} [${fmt(x.low)} ile ${fmt(x.high)}]`;
  const count = (a,b) => (c[a]||0) + (c[b]||0);
  const d = pres.pairedDiffs.v22_minus_presidio_tr_checksum;
  const person = diag.byPiiCategory.PERSON;
  const meta = diag.fpTaxonomy.sensitivityExcludingInstitutionalMetadata;
  const spacy = pres.systems.find(x=>x.id==='presidio_tr_regex_checksum_spacy');
  const a = r.classes.ADDRESS, e = r.classes.EMAIL;
  const pos = Object.values(src.sample).filter(x=>!x.negative).length;
  return [
    {
      title:'Ek D1 · Tespit edilen her tekrar kapanıyor mu?',
      lead:`${r.combined.length}/${v.positiveCaptures} çekim (%${100*r.combined.length/v.positiveCaptures}) iki koşulu birlikte sağladı`,
      intro:`Her fiziksel görünümün kutusu en az %95 kapalı olmalı ve harici OCR sayfada tam veya kısmi eşleşme bulmamalı. İki koşulu geçen ${r.combinedTemplates.length}/${pos} şablon (${r.combinedTemplates.join(', ')}) iki çekimde de başarılıydı. Bu ölçüm insan değerlendirmesi içermez.`,
      blocks:[
        ['D1.1 · Esnek eşleşme ve fiziksel kapsam',
          ['Varlık gözlemi','Tüm konumlar ≥%95','En az biri <%95','Toplam'],
          [['Tespit edildi',count('tpPassSignal','tpPassQuiet'),count('tpMissSignal','tpMissQuiet'),diag.overallBaseline.entityLevel.tp],
           ['Kaçırıldı',count('fnPassSignal','fnPassQuiet'),count('fnMissSignal','fnMissQuiet'),diag.overallBaseline.entityLevel.fn]],
          'EXT_017’de iki çekimde de TCKN’nin bir görünümü %100, diğeri %0 kapandı. Aynı durum EXT_028’de ad, EXT_006 normal çekiminde e-posta için görüldü. Beşinde de dış OCR tam sinyal verdi. Beş e-posta ve bir telefon metin eşleşmesini geçemediği hâlde tamamen kapandı.'],
        ['D1.2 · Kutu kapsamı ve dış OCR',
          ['Tüm görünümler','Sinyal var','Sinyal yok','Toplam'],
          [['≥%95', count('tpPassSignal','fnPassSignal'),count('tpPassQuiet','fnPassQuiet'),v.entityBoxPass95Count],
           ['En az biri <%95',count('tpMissSignal','fnMissSignal'),count('tpMissQuiet','fnMissQuiet'),v.totalEntities-v.entityBoxPass95Count]],
          `${r.disagreementCount} çelişki bağımsız incelemeye ayrıldı. EXT_049’un iki çekiminde “Şahsın” sözcüğü “Şahin” ile yaklaşık eşleşti. EXT_041’de adresin ili kurum başlığında da geçiyor. EXT_022’de ad, e-postadan okunabiliyor. Yalnız EXT_049 alarmları kaldırılırsa sonuç 6/80 olur. Bu varsayım ana puana uygulanmadı.`],
        ['D1.3 · Kapsama eşiğine duyarlılık',
          ['Eşik','Kutu / 370','Mürekkep / 370','Tümü, kutu / 80','Tümü, mürekkep / 80'],
          Object.entries(r.thresholds).map(([t,x])=>['%'+t,x.box,x.ink,x.boxDocs,x.inkDocs]),
          `CSV’deki yuvarlanmış değerler kullanıldı. PSM 3 ve 6 metinlerinde önceden okunabilen ${p.preReadableCount} hedefin ${p.preReadablePostFullLeaks} tam ve ${p.preReadablePostPartialLeaks} kısmi sinyali kaldı. ${p.preReadableRedactedEliminatedCount} sinyal kayboldu. Önceden okunamayan ${p.preUnreadableCount} hedefin biri sonradan tam eşleşti. Hiç kapanmayan dört hedefte ilk sinyal kayboldu. OCR sessizliği tek başına güvence vermez.`],
        ['D1.4 · Yalnız hedef alanlarını okuyan ek denetim',null,null,
          `Seçilen ${field.n} çelişkide, kayıtlı çokgenlerin dışını beyaz bırakarak her görünümü ayrı okuduk (Tesseract, Türkçe, PSM 7). Karartmadan önce ${field.pre}, sonra ${field.post} hedef sinyal verdi. Sayfa taramasında sinyal kalmayan 17 hedefin ${field.fieldOnly}’inde alan taraması eşleşti. Sayfada sinyal veren ${field.pageOnly} hedefin hiçbirinde alan taraması eşleşmedi. Yerleşim modu da değiştiği için fark yalnız kırpmaya bağlanamaz. Bu seçilmiş örnekler için insan kararı bekleniyor.`],
        ['D1.5 · Siyahlık ve üstveri ayrı kontrollerdir',null,null,
          `Hedef piksellerin siyahlığı ${v.pixelIntegrityBlackPassCaptures}/${v.pixelIntegrityBlackEligible} uygun çekimde doğrulandı. ${v.pixelIntegrityBlackNotApplicable} çekimde payda sıfırdı. Bunların ${r.noPrediction}’inde hiç bulgu yoktu. EXIF taşıyan giriş PNG’si sayısı ${src.inputPngWithExif.length}/100 idi. Çıktılarda aranan hassas anahtarlar yoktu. Kamera üstverisi kayıt sırasında çıkarıldı. Ayrı bir sentetik JPEG’de ${control.inputTags.length} bilinen etiket (sanatçı, marka, model, tarih ve iki GPS koordinatı) uygulamanın redactImageDocument işlevinden geçen PNG, JPEG ve PDF çıktılarında bulunmadı. Merkez siyah, köşe beyazdı. Denetim bu etiketlerle sınırlıdır.`],
      ],
    },
    {
      title:'Ek D2 · Ortak OCR üzerinde hangi sınıflar fark yaratıyor?',
      lead:`Esnek F1 farkı ${delta(d.entityF1.deltaPctPt)}, katı F1 farkı ${delta(d.strictF1.deltaPctPt)} puan`,
      intro:`WasmDoc (W) ve Presidio TR + Checksum (P) aynı metinle karşılaştırıldı. Esnek ölçütte ${a.wasm[0]-a.presidio[0]} ek adres ve ${e.wasm[0]-e.presidio[0]} ek e-posta tespiti net farkın tamamını açıklıyor. Diğer sınıfların net farkı sıfır. Presidio için görsel karartma ve ağ aktarımı ölçülmedi.`,
      blocks:[
        ['D2.1 · İki çekimdeki doğru tespit sayıları',
          ['Sınıf','Farklı değer','W esnek','P esnek','W katı','P katı'],
          Object.entries(r.classes).map(([key,x])=>[key,r.differentTargets[key],x.wasm[0],x.presidio[0],x.wasm[3],x.presidio[3]]),
          `Esnek ölçüt, adreste hedef sözcüklerin en az %65’ini ve e-postada kullanıcı adının ilk beş karakteri ile alan adını içeren tahminleri kabul edebilir. Katı ölçüt normalize edilmiş değeri arar. W için e-postadaki doğru sayısı esnek ölçütte ${e.wasm[0]}, katı ölçütte ${e.wasm[3]} oldu. IBAN, kart ve VKN için bağımsız örnek azdır.`],
        ['D2.2 · Eşleştirilmiş mikro F1 farkları ve %95 güven aralıkları',
          ['Kapsam','W esnek','P esnek','Esnek fark','Katı fark'],
          [['all','50 şablon'],['institution','32 kurum'],['EMAIL','E-posta hariç'],['ADDRESS','Adres hariç'],['EMAIL+ADDRESS','İkisi hariç'],['PERSON','Ad hariç']].map(([k,label])=>{
            const x=r.sensitivity[k];return [label,fmt(x.entity.a),fmt(x.entity.b),interval(x.entity),interval(x.strict)];
          }),
          `Keşifsel analizde her iki sistemin ilgili hedef ve tahminleri birlikte çıkarıldı. Kurum satırı hariç birim şablondur. NumPy default_rng, tohum ${r.seed}, ${r.iterations} tekrar, %2,5 ve %97,5 yüzdelikleri kullanıldı. Burada fark son aşamada yuvarlanır. Tablo 4B’nin özgün JavaScript örnekleyicisi F1’leri çıkarmadan önce yuvarlar. Ana koşu 5.000, karşılaştırma 20.000 tekrardır. Alt gruplar için çoklu sınama düzeltmesi yapılmadı.`],
        ['D2.3 · Karşılaştırma sınırları',null,null,
          `Düzeltilen metin kolu ile konum bilgisi kullanan kolun sınıf sayıları ${pres.v22TextOnlyParity.comparedCaptures} çekimde eşleşti. Bu sınama kutuları karşılaştırmıyor. İngilizce ${pres.versions.spacyModel} eklenen ayarda ${spacy.entityLevel.fp} fazla tahminin ${spacy.byCategory.PERSON.fp} tanesi kişi adıydı. Bu sonuç Türkçe varlık tanıma modellerine genellenemez. Yalnız WasmDoc’ta kurumsal baskı adayı ${meta.excludedInstitutionalFp} tahmin sayılmazsa kesinlik %${fmt(meta.precisionPct)}, esnek F1 %${fmt(meta.f1Pct)} olur. Beş aday kişi türündedir. Bu tek taraflı senaryo sistem sıralamasına katılmadı.`],
      ],
    },
    {
      title:'Ek D3 · Kişi adları, çekim koşulları ve geçerlilik',
      lead:`${f.personOnly} çekimde yalnızca kişi adı görünümü yetersiz kaldı`,
      intro:`${r.distinct} belge içi benzersiz varlık ve 185 fiziksel görünüm iki kez fotoğraflandı. Beş grupta sekizer doldurulmuş ve ikişer boş şablon var. Kontrollerde ${r.controlsWithFp}/10 şablonun iki çekiminde de fazla tahmin görüldü. Bu sayfalara araştırmacı hedef veri eklemedi. Basılı kurumsal bilgiler korunmuş olabilir.`,
      blocks:[
        ['D3.1 · Pozitif çekimlerde %95 kutu eşiği',
          ['Yetersiz alan','Yalnız ad','Ad ve diğerleri','Yalnız diğerleri','Hiçbiri'],
          [['Çekim',f.personOnly,f.mixed,f.other,f.none]],
          `Adların tamamı eksiksiz kapansa ve diğer alanlar aynı kalsa ${f.personOnly+f.none}/80 çekim görsel eşiği geçerdi. Bunların 12’sinde tek hedef türü addır. Bu bir üst sınırdır. ${r.names[0]} ad iki kez kaçırıldı, ${r.names[1]} ad bir, ${r.names[2]} ad iki kez bulundu. ${person.occurrences} görünümün ${person.occBoxPass95Count} tanesi geçti. Tekrarlı ad bulunan çekimlerin ${r.repeated.none}’ünde hiçbir tekrar geçmedi. ${r.repeated.some} çekimde bazıları, ${r.repeated.all} çekimde tamamı geçti. Yayılım açık ve kapalıyken 15/112 eşik geçişi görüldü. Değişen karar olmaması eşdeğerlik kanıtı sağlamaz.`],
        ['D3.2 · Aynı şablonun zorlu ve normal çekimi',
          ['Koşul','Şablon','Normal F1','Zorlu F1','Esnek fark ve %95 GA','Katı fark ve %95 GA'],
          [['all','Tümü'],['egik','Eğik'],['golge','Gölge'],['kirisik','Kırışık']].map(([k,label])=>{
            const x=r.conditions[k];return [label,x.clusters,fmt(x.entity.b),fmt(x.entity.a),interval(x.entity),interval(x.strict)];
          }),
          `Fark zorlu çekimden eşleştirilmiş normal çekim çıkarılarak hesaplandı. Her çiftte telefon değişti. Cihaz ve koşul etkileri ayrıştırılamıyor. ${Object.keys(src.flags).length} kırışık sayfada yerel deformasyon uyarısı, bir boş kontrolde ek kayıt uyarıları vardı. Tek homografi yerel kıvrımları eksik temsil edebilir. Kayıt sonrası dışlanan çekim sayısı ${src.excludedAfterRegistration}.`],
        ['D3.3 · Örnekleme ve bağımsız denetim',null,null,
          `Kurumların formları kullanıldı. Araştırmacılar seçili sayfalara sentetik içerik ekledi. Bazı imza alanlarına tekrar amacıyla ad yazıldı. EXT_047’de iki basılı ad değiştirildi. Doğal başvuru ve el yazısı dağılımı temsil edilmiyor. Referans dosyasında bağımsız etiketleyici sayısı ${src.annotators}. İki değerlendiricinin 23 çelişki, 56 ad hatası, 30 kurumsal baskı adayı ve 10 kayıt uyarısına ilişkin kararları bekleniyor. İnsan destekli iş akışının etkisi ölçülmedi. Tüm sayfanın gözden geçirilmesi, elle alan ekleme ve son çıktı denetimi önerilir.`],
        ['D3.4 · Tekrar üretim',null,null,
          'Tablolar çekim başına sınıf sayılarından ve fiziksel görünüm kayıtlarından yeniden üretilebilir. Yerel kaynakların özetleri wp9_source_hashes.json içinde, motor girişlerinin özetleri external_validation_results.json içindedir. Ham görüntüler ve değerlendirici kararları depoya girmez. Protokol ve komutlar için external_validation/WP9_REVISION.md dosyasına bakın.'],
      ],
    },
  ];
}
