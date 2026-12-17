import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../../step1/common.mjs';
import { htmlToPdfWithChrome } from '../../common/chrome_cdp.mjs';

const root = path.join(REPO_ROOT,'benchmarks/results/paper_upgrades');
const dir = path.join(root,'redaction_audit');
const load = name => JSON.parse(fs.readFileSync(path.join(dir,name+'.json'),'utf8'));
const {datasets} = load('v2_vs_v2_1_comparison');
const read = tag => load(tag+'/independent_redaction_audit').suites.synth;
const v21=read('holdout_v2_1'), reg=read('regression_v2_2');
const p1=read('pilot_9d7e2bd'), p2=read('pilot_c203c24');
const native=load('../native_hybrid_v2_1/native_hybrid_results');
const [keys,...lines]=fs.readFileSync(path.join(root,'native_hybrid_v2_1/native_hybrid_comparison.csv'),'utf8').trim().split(/\r?\n/);
const rows=lines.map(line=>Object.fromEntries(line.split(',').map((val,i)=>[keys.split(',')[i],val])));
const num = n=>typeof n==='number'?n.toLocaleString('tr-TR',{maximumFractionDigits:4}):n;
const table=(cols,data)=>'<table><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+data.map(row=>'<tr>'+row.map(x=>'<td>'+num(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const page=(i,title,body)=>`<section><header>WasmDoc &nbsp; / &nbsp; DENEY RAPORU <span>17 ARALIK 2026 &nbsp; · &nbsp; 0${i} / 03</span></header><h1>${title}</h1>${body}<footer>WasmDoc &nbsp; · &nbsp; 56dfac3 &nbsp; / &nbsp; 9d7e2bd &nbsp; / &nbsp; c203c24 <span>Belge işleme ve kişisel veri karartma</span></footer></section>`;
const labels=['Yeni şablonlar','Geliştirme','iPhone 13','Türkçe PDF'];
const pm=t=>t<0.0001?'&lt;0,0001':num(t);
const measure=(i,key)=>{
 const t=datasets[i].mcnemar[key];
 return [labels[i],t.v2Pass+'/'+t.n,t.v2_1Pass+'/'+t.n,pm(t.pExact),pm(t.pHolm)];
};
const wins=key=>{
 const runs=rows.filter(r=>r[key]);
 return runs.filter(r=>+r[key]>+r.wasmdocTotalMedianMs).length+'/'+runs.length;
};
const summary=(name,s)=>{
 const d=s.perDocument.filter(x=>x.gtCount>0), a=s.overall;
 return [name,a.entityLevel.f1Pct,a.strictLevel.f1Pct,a.visualCoverage.meanCoveragePct,
 d.filter(x=>x.fullyRedactedEntities===x.gtCount && x.externalOcrFullLeaks+x.externalOcrPartialLeaks===0).length+'/'+d.length,
 a.externalOcrAudit.gtFullLeaks+' / '+a.externalOcrAudit.gtPartialLeaks];
};
const main=datasets[0].metrics;
for (const file of ['iphone_per_photo.csv','pdf_per_document.csv']) {
  if (!fs.readFileSync(path.join(dir,'camera_pdf_v2_2',file)).equals(fs.readFileSync(path.join(dir,'v2_1',file)))) {
    throw Error('Kamera veya PDF sonuçları değişti. Rapor yorumunu gözden geçirin.');
  }
}
const html=`<!doctype html><html lang="tr"><meta charset="utf-8"><title>WasmDoc · Karartma ve performans</title><style>
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;color:#152e41;font:10.5pt/1.45 Arial,sans-serif;-webkit-print-color-adjust:exact}
section{padding:15mm 15mm 17mm;position:relative;height:296mm;break-after:page}section:last-child{break-after:auto}
header,footer{font-size:8.5pt;color:#156e70;font-weight:bold;letter-spacing:.6px;border-bottom:2px solid #167972;padding-bottom:8px}
footer{position:absolute;bottom:12mm;left:15mm;right:15mm;border:0;border-top:1px solid #b0c9cb;padding:8px 0 0;font-size:7.5pt}
span{float:right}h1{font-size:22pt;line-height:1.16;margin:25px 0 14px;letter-spacing:-.6px}h2{font-size:13pt;margin:23px 0 7px;color:#105b63}
p{margin:9px 0}aside{background:#e5f4f0;border-left:4px solid #138578;padding:13px 16px;font-size:11pt}
table{width:100%;border-collapse:collapse;font-size:9.5pt;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:7px 6px;border-bottom:1px solid #dae5e9}th{background:#17384e;color:white;font-size:9pt}th:first-child,td:first-child{text-align:left}tr:nth-child(even){background:#f3f7f9}small{display:block;font-size:9pt;color:#436075;margin-top:8px}
</style><body>`;
const first=page(1,'Kişisel veri karartma başarısı',`
<aside>v2.1, yeni şablonlardaki 96 pozitif belgenin <b>${datasets[0].mcnemar.combined.v2_1Pass}’sinde</b> iki koşulu birlikte sağladı. Her hassas bölgenin en az %95’i kapandı ve harici OCR tam ya da kısmi eşleşme bulmadı.</aside>
<h2>Yeni şablonlar · 120 sentetik belge</h2>
<p>Altı belge türü, 624 hassas öğe ve 24 negatif kontrol kullanıldı. Bu küme v2.1 dondurulduktan sonra üretildi. Her iki sürümün belge kayıtları tekrar çalıştırmada birebir eşleşti.</p>
${table(['Ölçüt (%)','v2','v2.1','Fark (puan)','Fark için %95 GA'],[['Esnek F1','entityF1'],['Katı F1','strictF1'],['Ortalama görsel kapsam','meanVisualCoveragePct'],['Tam OCR eşleşmesi','externalOcrFullLeakRate'],['Tam veya kısmi eşleşme','externalOcrAnyLeakRate'],['Gereksiz karartılan alan','overArea']].map(([k,key])=>{const m=main[key];return [k,m.v2,m.v2_1,m.delta,m.deltaCi95.map(num).join(' – ')]}))}
<small>Güven aralıkları 10.000 eşleştirilmiş bootstrap örneklemiyle hesaplandı. Farklar yuvarlamadan önce alındı. Görsel kapsam hassas bölgeye, gereksiz karartma tüm sayfa alanına oranlanır.</small>
<h2>İki koşulu birlikte sağlayan belgeler</h2>
${table(['Sentetik küme','v2','v2.1','McNemar p','Holm p'],[0,1].map(i=>measure(i,'combined')))}
<p>Katı metin F1 düşerken görsel kapsam arttı. Bir metnin doğru okunması ile metni taşıyan alanın kapatılması ayrı sonuçlardır. Geniş kutuların ve OCR hatalarının bu farka katkıları ayrı ayrı ölçülmedi.</p>
<h2>İki uyarının görsel incelemesi</h2>
<p><b>HO_075</b> belgesinde “hasar”, <b>HO_082</b> belgesinde OCR’ın ürettiği “sine” birer harf farkla ad alanlarına eşleşti. İlgili ad bölgelerinin tamamı siyahtı. Bu iki yanlış alarm otomatik sayımlarda korundu.</p>
<small>Görsel eşik tek başına gizlilik garantisi vermez. İki koşulu geçen belgelerde de insan incelemesi önerilir.</small>`);
const second=page(2,'v2.2 düzeltmeleri ve yeni pilot',`
<aside>v2.2, OCR’ın böldüğü etiketli e-posta adreslerinin başını ve yeni alanlardan önce gelen soyadlarını korur. Açıklama içinde geçen “www.” adresleri için ek kontrol uygular.</aside>
<h2>İki deney, iki ayrı amaç</h2>
<p>İlk 120 belge regresyon için kullanılıyor. Pilot, motor dondurulduktan sonra dört yeni düzen ve üç yazı tipiyle üretilen 48 sentetik formdan oluşuyor. 40 formda birer ad ve e-posta var. Sekiz form negatif kontrol.</p>
${table(['Küme ve sürüm','Esnek F1','Katı F1','Kapsam','Birleşik','Tam / kısmi'],[summary('Regresyon v2.1',v21),summary('Regresyon v2.2',reg),summary('Pilot v2.1',p1),summary('Pilot v2.2',p2)])}
<small>İlk üç sayısal sütun yüzde, birleşik ölçüt pozitif belge sayısıdır. Son sütun harici OCR’ın tam ve kısmi eşleşme sayılarını verir. Pilotta doğal kamera görüntüsü veya bağımsız kurum verisi yoktur.</small>
<h2>Pilot sonuçları · kategori başına 40 öğe</h2>
${table(['Kategori','v2.1 kapsam (%)','v2.2 kapsam (%)','v2.1 ≥%95','v2.2 ≥%95'],['PERSON','EMAIL'].map((key,i)=>[i?'E-posta':'Kişi adı',p1.byCategory[key].meanVisualCoveragePct,p2.byCategory[key].meanVisualCoveragePct,p1.byCategory[key].fullyRedactedCount,p2.byCategory[key].fullyRedactedCount]))}
<p>Negatif kontrollerde yanlış alarm görülen form sayısı ${p1.overall.negativeDocsWithFp}/8’den ${p2.overall.negativeDocsWithFp}/8’e düştü. Görsel kazanım kişi adlarından geliyor. İki sürümde de e-postaların tümü kapsam eşiğini geçti. Katı F1, OCR’ın karakter hatalarına da duyarlı. Kontrollü pilot doğal belgelerdeki başarıyı tek başına göstermez.</p>
<h2>Fotoğraf ve PDF · tam OCR eşleşmesi olmayan belgeler</h2>
${table(['Küme','v2','v2.1','McNemar p','Holm p'],[2,3].map(i=>measure(i,'docZeroExternalOcrFullLeak')))}
<p>v2.2 tekrarında 22 fotoğrafın ve 16 PDF’in belge bazlı sonuçları v2.1 ile aynı kaldı. İki çekim de başarılıysa temel belge başarılı sayıldı. PDF ve kamera sonuçları %5 düzeyinde anlamlı değil. Her ölçütte Holm düzeltmesi yalnız o ölçütü paylaşan kümelere uygulandı.</p>
<small>Bu tabloda kısmi OCR eşleşmeleri başarısızlık sayılmadı. Bu nedenle sonuçlar sayfa 1’deki birleşik ölçütle doğrudan karşılaştırılamaz.</small>`);
const network=['httpHybridFiberMs','httpHybridFast4gMs','httpHybridSlow4gMs'];
const third=page(3,'Yerel ve tarayıcı performansı',`
<aside>v2.1’de tarayıcı ve yerel hibrit işlem süreleri oranının geometrik ortalaması <b>${num(native.summary.groups.all8Workloads.pureWasmOverheadGeomeanX)} kat</b>. Bu ölçüm, iki farklı uygulamanın uçtan uca sürelerini karşılaştırır.</aside>
<h2>Sekiz iş yükünde süreler · milisaniye</h2>
${table(['İş yükü','Yerel hibrit','WasmDoc','Fiber','Hızlı 4G','Yavaş 4G'],rows.map((r,i)=>[['Telefon · düz','Telefon · eğik','Telefon · gölge','DocScanner','Dijital PDF','Taranmış PDF','Gazete 05','Gazete 18'][i],...[r.nativeHybridTotalMedianMs,r.wasmdocTotalMedianMs,...network.map(k=>r[k])].map(x=>x?+x:'—')]))}
<small>Apple M2, 8 GB, macOS ARM64. Yerel ve tarayıcı sütunlarında bir ısınma sonrasında beş koşunun medyanı var. Ağ sütunlarında yerel HTTP sunucusuna Chrome CDP ile uygulanan her profil için tek ölçüm yer alıyor. Çizgi ölçülmeyen koşulu gösterir.</small>
<h2>Ağ aktarımı dahilken</h2>
<p>Tarayıcı, fiber profilinde ${wins(network[0])}, hızlı 4G’de ${wins(network[1])} ve yavaş 4G’de ${wins(network[2])} iş yükünde daha kısa sürdü. Ağ ölçümleri tek koşuya dayandığından sonuçlar betimleyicidir.</p>
<h2>PDF yönlendirmesi</h2>
<p>Dört PDF’in tüm sayfalarında iki uygulama aynı yolu seçti. Gazete 05’in üç sayfası OCR’a gitti. Gazete 18’de bir sayfa dijital metin, diğer sayfa OCR yolunu izledi. Okunabilir bir başlık, gömülü görseldeki metnin eksiksiz çıkarıldığını garanti etmez.</p>
<small>Veri kaynakları · native_hybrid_v2_1/native_hybrid_results.json ve native_hybrid_comparison.csv. Bu sayfanın sonuçları yalnızca ${native.protocol.engineTree.slice(0,10)} kaynak ağacına aittir. v2.2 süreleri ölçülmedi.</small>`);
htmlToPdfWithChrome(html+first+second+third+'</body></html>',path.join(root,'WasmDoc_v2_1_v2_2_Deney_Raporu.pdf'));
