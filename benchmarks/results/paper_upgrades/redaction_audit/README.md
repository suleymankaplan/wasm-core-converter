# WasmDoc · Aralık 2026 deneylerinin yeniden üretimi

[Karşılaştırma](V2_VS_V2_1_REPORT.md) ve [üç sayfalık sonuç raporu](../WasmDoc_v2_1_v2_2_Deney_Raporu.pdf) farklı sürümleri ayrı gösterir. Eski altı sayfalık PDF v2 arşividir.

- **v2** `56dfac3`, **v2.1** `9d7e2bd`, **v2.2** `c203c24`. [Yeniden ölçüm kaydı](holdout_replay.json) v2 ve v2.1 için özgün denetimlerde bulunmayan kaynak ve veri özetlerini ayrı tutar. Tekrar koşularında her iki JSON'un `suites` alanı ile iki CSV'nin tüm baytları ilk koşularla eşleşti. Özetler tekrar koşularına aittir.
- **Görsel inceleme** sırasında v2.1 çıktılarında HO_075 için 3424/3424, HO_082 için 1680/1680 referans ad pikseli siyah olarak doğrulandı. Adlar okunmuyordu. HO_075’te “hasar” ile “Başar”, HO_082’de OCR çıktısındaki “sine” ile “Mine” Türkçe harfler sadeleştirildiğinde bir düzenleme uzaklığındaydı. Sadece ilgili sözcükler OCR metni kopyasından kaldırıldığında `checkExternalOcrEntityLeak` her iki olayda da partial yerine none döndürdü. Orijinal 52/96 birleşik sonuç korundu. Bu gözlem diğer uyarılara genellenmemeli.
- **Pilot** v2.2 dondurulduktan sonra oluşturulan dört sentetik form düzeninden oluşur. Aynı adlar farklı şablonlarda tekrar kullanıldığı için 40 bağımsız kişi yoktur. Sekiz negatif kontrol iki metnin farklı düzenlerdeki tekrarlarıdır. Sonuçlar betimleyicidir. Bunlar dış kurum doğrulaması veya yeni bir saha çalışması sayılmaz.
- **Süreler** yalnızca v2.1 kaynak ağacına aittir. Yerel ve tarayıcı yolları beş tekrarlı, HTTP profilleri tek tekrarlıdır. CSV’deki eski `pureWasmOverhead` sütunları uçtan uca uygulama oranları olarak yorumlanmalıdır. `rg_05` için her iki motor üç sayfada da OCR yolunu seçti. Dört PDF’in tamamında yönlendirme eşleşti.

## Komutlar

Depo kökünde bağımlılıklar, Türkçe dil paketli Tesseract, Chrome, ExifTool, qpdf ve Poppler gerekir. Pilotta macOS Verdana, Georgia ve Trebuchet MS yazı tipleri ile Pillow kullanıldı. Farklı yazı tipi veya işleyici sürümleri görüntü özetlerini değiştirebilir. Çalışma ağacında v2.2 kaynakları bulunmalıdır.

```sh
set -e
D=$(mktemp -d)
F=benchmarks/paper_upgrades/redaction_audit
export WASMDOC_AUDIT_OUT="$D"
python3 "$F/render_pilot.py" "$D/pilot"
for v in 56dfac3 9d7e2bd c203c24; do
  mkdir "$D/$v"
  git archive "$v" src package.json | tar -xf - -C "$D/$v"
  ln -s "$PWD/node_modules" "$D/$v/node_modules"
  export WASMDOC_ENGINE="$v"
  if [ "$v" != 56dfac3 ]; then
    node --import ./benchmarks/step1/esm_loader.mjs "$F/eval_independent_redaction_audit.mjs" --suites synth --src-root "$D/$v/src" --tag "pilot_$v" --synth-dir "$D/pilot" --synth-name WasmDoc-Pilot-48
  fi
  # Önceden üretilmiş Holdout görüntüleri ve iki referans JSON dosyası gereklidir.
  if [ -d /tmp/wasmdoc_synth_kvkk_holdout ]; then
    node --import ./benchmarks/step1/esm_loader.mjs "$F/eval_independent_redaction_audit.mjs" --suites synth --src-root "$D/$v/src" --tag "verify_$v" --synth-dir /tmp/wasmdoc_synth_kvkk_holdout --synth-name WasmDoc-Synth-KVKK-Holdout
  fi
done
# Özgün kamera ve PDF dosyalarının bulunduğu ortamda çalışır.
OCR_WORKERS=1 WASMDOC_ENGINE=c203c24 node --import ./benchmarks/step1/esm_loader.mjs "$F/eval_independent_redaction_audit.mjs" --suites iphone,pdf --tag camera_pdf_v2_2
# Depoya kaydedilen sonuçlardan tabloları ve raporu yeniden üretir.
node "$F/compute_v2_vs_v2_1_stats.mjs"
node "$F/build_revision_pdf.mjs"
```

İnceleme için yalnızca sentetik HO_075 ve HO_082 çıktıları, önceden oluşturulmuş bir geçici klasöre `WASMDOC_REVIEW_DIR` ile yazılabilir. Bu klasöre ham sentetik değerler de yazıldığından deney kayıtlarına eklenmez.
