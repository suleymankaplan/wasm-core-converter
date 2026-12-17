"""WP9 baskı referansını fotoğrafla eşleştirir. OCR veya PII tespiti çalıştırmaz."""
import argparse, collections, hashlib, html, json, os, re, subprocess, tempfile
from pathlib import Path
import cv2 as cv
import numpy as np
from PIL import Image, ImageOps
from pillow_heif import register_heif_opener

register_heif_opener()
cv.setNumThreads(2)
HERE=Path(__file__).resolve().parent
ROOT=next((p for p in HERE.parents if (p/'benchmarks/step1/common.mjs').exists()),Path.cwd())
PILOT=(8,14,25,35,47)
EXT={'.jpg','.jpeg','.heic','.heif','.png','.webp','.tif','.tiff'}
def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def project(H,points):
    return cv.perspectiveTransform(np.array(points,np.float64)[None,:,:],H)[0]

def resize_map(w,h,W,H):
    # Pixel centres are at integer coordinates in OpenCV.
    return np.array([[W/w,0,(W/w-1)/2],[0,H/h,(H/h-1)/2],[0,0,1.]])

def corners(w,h):
    return np.float32([[0,0],[w-1,0],[w-1,h-1],[0,h-1]])

def features(gray):
    norm=cv.createCLAHE(clipLimit=2,tileGridSize=(12,12)).apply(gray)
    kp,d=cv.SIFT_create(nfeatures=2200,contrastThreshold=.025).detectAndCompute(norm,None)
    if d is None or len(kp)<30:raise ValueError('Yetersiz görsel özellik')
    return np.float32([p.pt for p in kp]), np.sqrt(d/(d.sum(axis=1,keepdims=True)+1e-7))

class Matcher:
    def __init__(self,base,cache,soft=False):
        self.soft=soft
        self.base=base
        self.cache=cache
        self.fallback=None
        self.gt=json.loads((base/'ground_truth.json').read_text())
        pdf=base/self.gt['printPdf']
        if sha(pdf)!=self.gt['printPdfSha256']:raise ValueError('PDF ile referans özeti uyuşmuyor')
        self.pt=self.gt['coordinates']['pageSizePt']
        self.docs=self.gt['documents']
        assert len(self.docs)==50 and len({d['baseTemplateId'] for d in self.docs})==50
        key=hashlib.sha256((pdf.name+self.gt['printPdfSha256'] + ('sift2200-v3' if soft else 'sift2200-v2') + cv.__version__).encode()).hexdigest()
        cache=cache/key
        cache.mkdir(exist_ok=True,parents=True)
        self.templates=[]
        self.refs=[]
        for d in self.docs:
            i=d['printPage']
            f=cache/f'{i}.npz'
            if f.exists():
                with np.load(f,allow_pickle=False) as z:
                    template=z["template"]
                    xy,desc,size=z['xy'],z['desc'],z['size']
            else:
                raw=subprocess.check_output(['pdftoppm','-r','144','-gray','-singlefile','-f',str(i),'-l',str(i),str(pdf)])
                im=cv.imdecode(np.frombuffer(raw,np.uint8),cv.IMREAD_GRAYSCALE)
                xy,desc=features(cv.GaussianBlur(im,(7,7),1.05) if soft else im)
                size=im.shape[::-1]
                template=cv.resize(im,(480,680),interpolation=cv.INTER_AREA)
                np.savez(f,xy=xy,desc=desc,size=size,template=template)
            self.templates.append(template)
            self.refs.append((xy,desc,size))
        self.matcher=cv.FlannBasedMatcher(dict(algorithm=1,trees=5),dict(checks=80))
        self.matcher.add([d for _,d,_ in self.refs])
        self.matcher.train()

    def match(self,rgb):
        # Blur caused by printing or optics can eliminate features in thin strokes.
        try:
            first=self._match(rgb)
        except ValueError:
            first=None
        if first and not first[3] and first[2][0]['bodyCorrelation']>.65:
            return first
        if self.fallback is None:
            self.fallback=Matcher(self.base,self.cache,soft=True)
        try:
            second=self.fallback._match(rgb)
        except ValueError:
            if first:return first
            raise
        if first is None:return second
        best=max((first,second),key=lambda x:(not x[3],x[2][0]['bodyCorrelation'],x[2][0]['rank']))
        if first[0]['printPage']!=second[0]['printPage'] and min(first[2][0]['bodyCorrelation'],second[2][0]['bodyCorrelation'])>.48:
            best[3].append('iki referans netliği farklı sayfalar önerdi')
        return best

    def _match(self,rgb):
        w,h=rgb.size
        im=rgb.convert('L')
        im.thumbnail((1800,1800),Image.Resampling.LANCZOS)
        gray=np.asarray(im)
        xy,desc=features(gray)
        votes=collections.Counter(a.imgIdx for a,b in self.matcher.knnMatch(desc,k=2) if a.distance<.8*b.distance)
        candidates=[]
        for idx,count in votes.most_common(6):
            if count<6:continue
            pts,ref,(rw,rh)=self.refs[idx]
            pairs=[m for m,n in cv.BFMatcher().knnMatch(desc,ref,k=2) if m.distance<.72*n.distance]
            pairs=list({m.trainIdx:m for m in sorted(pairs,key=lambda m:-m.distance)}.values())
            if len(pairs)<12:continue
            a=np.float32([pts[m.trainIdx] for m in pairs])
            b=np.float32([xy[m.queryIdx] for m in pairs])
            H,mask=cv.findHomography(a,b,cv.RANSAC,3.0,maxIters=3500,confidence=.999)
            if H is None:continue
            keep=mask.ravel().astype(bool)
            n=int(keep.sum())
            if n<10:continue
            area=cv.contourArea(cv.convexHull(a[keep]))/(rw*rh)
            errors=np.linalg.norm(project(H,a[keep])-b[keep],axis=1)
            q=project(H,corners(rw,rh)).astype('float32')
            if not cv.isContourConvex(q) or cv.contourArea(q,oriented=True)<=0:continue
            share=cv.contourArea(q)/np.prod(im.size)
            # Poppler at 144 dpi rasterizes 1 pt into 2 px, rounding up page edges.
            M=resize_map(*im.size,w,h)@H@np.array([[2.,0,-.5],[0,2.,-.5],[0,0,1.]])
            # Compare the body away from shared logos and the common WP9 footer.
            refthumb=self.templates[idx]
            scan=cv.warpPerspective(gray,resize_map(rw,rh,480,680)@np.linalg.inv(H),(480,680),borderValue=255)
            def detail(image):
                soft=cv.GaussianBlur(image.astype(np.float32),(7,7),1.15)
                return (cv.GaussianBlur(soft,(21,21),5)-soft)[80:620,22:458]
            corr=float(cv.matchTemplate(detail(refthumb),detail(scan),cv.TM_CCORR_NORMED)[0,0])
            rank=max(corr,.001)**2 * np.sqrt(n*max(area,.01))
            stats=dict(softReference=self.soft,bodyCorrelation=round(corr,4),rank=round(float(rank),4),page=self.docs[idx]['printPage'],votes=count,inliers=n,
                ratio=round(n/len(pairs),4),spread=round(area,4),frameRatio=round(float(share),4),
                medianPx=round(float(np.median(errors)),3),p95Px=round(float(np.percentile(errors,95)),3),
                analysisSize=list(im.size))
            candidates.append((rank,idx,M/M[2,2],stats))
        if not candidates:raise ValueError('Güvenilir sayfa adayı yok')
        candidates.sort(key=lambda c:-c[0])
        rank,idx,M,s=candidates[0]
        n=s["inliers"]
        reasons=[]
        if n<32 or s['ratio']<.40 or s['spread']<.16 or s['p95Px']>2.6:
            reasons.append('zayıf veya dar eşleşme')
        if s['bodyCorrelation']<.48:reasons.append('sayfa gövdesi uyuşmuyor')
        if len(candidates)>1 and rank<1.65*candidates[1][0]:reasons.append('benzer sayfa adayları')
        if not .11<s['frameRatio']<1.21:reasons.append('sayfa ölçeği')
        P=project(M,[[0,0],[self.pt[0],0],self.pt,[0,self.pt[1]]])
        if np.any(P<-.012*np.array([w,h])) or np.any(P>1.012*np.array([w,h])):reasons.append('sayfa sınırı dışarıda')
        return self.docs[idx],M,[c[3] for c in candidates],reasons

def warp(im):
    small=im.convert('RGBA')
    w,h=small.size
    if max(w,h)>2400:
        small=small.resize(tuple(round(s*2400/max(w,h)) for s in (w,h)),Image.Resampling.LANCZOS)
    with tempfile.TemporaryDirectory() as folder:
        tmp=Path(folder)
        (tmp/'in.raw').write_bytes(small.tobytes())
        cmd=['node','--import','./benchmarks/step1/esm_loader.mjs',str(HERE/'warp.mjs'),
             str(ROOT),folder,*map(str,small.size)]
        result=subprocess.run(cmd,cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90)
        if result.returncode:raise RuntimeError(result.stderr.decode(errors='replace')[-750:])
        info=json.loads((tmp/'out.json').read_text())
        size=info['width'],info['height']
        image=Image.frombytes('RGBA',size,(tmp/'out.raw').read_bytes()).convert('RGB')
        matrix=cv.getPerspectiveTransform(np.float32(info['active']),corners(*size))
        info['decodedSize']=small.size
        return image,matrix@resize_map(w,h,*small.size),info

def mapping(doc,M,size):
    fields=[]
    for e in doc['pii']:
        for occ in e['occurrences']:
            parts=[]
            for part in occ['parts']:
                pts=project(M,part['polygon'])
                if not np.isfinite(pts).all():raise ValueError('Geçersiz izdüşüm')
                parts.append(dict(polygon=pts.round(3).tolist(),
                                  bbox=np.r_[pts.min(axis=0),pts.max(axis=0)].round(3).tolist(),
                                  clipped=bool(np.any(pts<0) or np.any(pts>=size))))
            fields.append(dict(entityId=e['entityId'],category=e['category'],fieldId=occ['fieldId'],parts=parts))
    return dict(size=list(size),fromPrintPt=(M/M[2,2]).tolist(),fields=fields,
                clippedParts=sum(p['clipped'] for a in fields for p in a['parts']))

def preview(image,space,file,extent):
    im=np.array(image)
    pen=max(2,round(max(image.size)/1200))
    border=project(np.array(space['fromPrintPt']),[[0,0],[extent[0],0],extent,[0,extent[1]]])
    cv.polylines(im,[np.int32(border.round())],True,(14,155,199),pen,cv.LINE_AA)
    for a in space['fields']:
        for part in a['parts']:
            cv.polylines(im,[np.int32(np.round(part['polygon']))],True,(210,30,65),pen,cv.LINE_AA)
    thumb=Image.fromarray(im)
    thumb.thumbnail((2400,2400))
    thumb.save(file,quality=91)

def process(path,src,out,matcher,index,full):
    # Store a lossless oriented copy. Both the runner and warp helper read the same pixels.
    with Image.open(path) as source:
        device=str(source.getexif().get(272,'')).strip()
        im=ImageOps.exif_transpose(source).convert('RGB')
    doc,M,candidates,flags=matcher.match(im)
    code=doc['baseTemplateId']
    if candidates[0]['bodyCorrelation']<.35:raise ValueError('Sayfa dokusu doğrulanamadı')
    supplied=re.search(r'EXT_\d{3}',path.stem.upper())
    if supplied and supplied[0]!=code:flags.append('dosya adıyla uyuşmuyor')
    if not full and doc['printPage'] not in PILOT:flags.append('pilot dışında')
    cond=next((s for s in ('normal','egik','golge','kirisik') if s in path.stem.lower().split('_') or s in path.relative_to(src).parts[:-1]),'unknown')
    if cond=='unknown':flags.append('koşul belirtilmedi')
    if cond=='kirisik':flags.append('yerel deformasyon kontrolü')
    if full and not device:flags.append('cihaz modeli eksik')
    warped,T,info=warp(im)
    ocrSize=info['ocr']['width'],info['ocr']['height']
    photo=mapping(doc,M,im.size)
    work=mapping(doc,T@M,warped.size)
    ocr=mapping(doc,resize_map(*warped.size,*ocrSize)@T@M,ocrSize)
    if photo['clippedParts']:flags.append('fotoğrafta alan kesilmiş')
    # A blank control has no PII boxes. Detect excess crop using the paper outline, too.
    workQuad=project(T@M,[[0,0],[matcher.pt[0],0],matcher.pt,[0,matcher.pt[1]]]).astype(np.float32)
    pageArea=cv.contourArea(workQuad)
    visible=cv.intersectConvexConvex(workQuad,corners(*warped.size))[0]
    work['visibleSheetFraction']=round(max(0,min(1,float(visible)/max(1,pageArea))),4)
    if work['visibleSheetFraction']<.90:flags.append('motor sayfanın %10’undan fazlasını kırptı')
    if work['clippedParts']:flags.append('motor kırpması alanı kesmiş')
    name=f'{code}_{cond}_{index:03}'
    preview(im,photo,out/(name+'_photo.jpg'),matcher.pt)
    preview(warped,work,out/(name+'_work.jpg'),matcher.pt)
    imageFile=f'images/{name}.png'
    if full:
        image=Image.frombytes('RGB',im.size,im.tobytes())
        image.save(out/imageFile,compress_level=1)
    row=dict(id=name,device=device or 'unknown',condition=cond,baseTemplateId=code,
             candidates=candidates,flags=flags,photo=photo,work=work,ocr=ocr,warp=info)
    if full:row.update(imageFile=imageFile,sha256=sha(out/imageFile))
    return row

def report(out,rows,gt,full):
    save=lambda name,data:(out/name).write_text(json.dumps(data,indent=2,ensure_ascii=False,allow_nan=False)+'\n')
    counts=collections.Counter((r.get('baseTemplateId'),r.get('condition')) for r in rows if 'id' in r)
    blocks=[]
    for row in rows:
        code=row.get('baseTemplateId','—')
        if 'id' in row and counts[code,row['condition']]>1:row['flags'].append('aynı form ve koşul')
        links=''
        if 'id' in row:
            name=row['id']
            links=''.join(f'<a target="_blank" href="{name}_{suffix}.jpg"><img loading="lazy" src="{name}_{suffix}.jpg" alt="{title}">{title}</a>' for suffix,title in [('photo','Fotoğraf'),('work','WasmDoc çıktısı')])
            score=row['candidates'][0]
            links=f"""<p>{score['inliers']} eşleşme · medyan artık hata {score['medianPx']} px (analiz boyutunda) · kırpılan parça {row['work']['clippedParts']}</p><div>{links}</div>"""
        label=' • '.join(row['flags']) or 'Otomatik eşleşti · Gözle doğrulayın'
        blocks.append(f"""<article><b>{code} · {html.escape(row['source'])}</b><p class="{'warn' if row['flags'] else ''}">{html.escape(label)}</p>{links}</article>""")
    ready=sum(not r['flags'] for r in rows)
    meta=dict(printPdfSha256=gt['printPdfSha256'],scope='full' if full else 'pilot',
              units='pixel centers, EXIF-oriented, top-left, x right y down. No clipping.',
              total=len(rows),unflagged=ready,rows=rows)
    targets={d['baseTemplateId'] for d in gt['documents'] if full or d['printPage'] in PILOT}
    meta['missingNormal']=sorted(k for k in targets if not counts[k,'normal'])
    meta['missingChallenge']=sorted(k for k in targets if not any(counts[k,c] for c in ('golge','egik','kirisik')))
    meta['expectedCount']=2*len(targets)
    meta['printReference']=dict(coordinates=gt['coordinates'],seed=gt.get('seed'))
    meta['unpaired']=sorted(k for k in targets if sum(v for (doc,_),v in counts.items() if doc==k)!=2)
    save('registration.json',meta)
    page=f"""<!doctype html><html lang=tr><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>WP9 | Geometri</title>
    <style>body{{font:16px system-ui;background:#edf3f3;color:#123548;margin:3% auto;width:min(1100px,95%)}}article{{padding:20px;background:white;border-radius:12px;margin:18px 0;overflow-wrap:anywhere}}div{{display:grid;grid-template-columns:1fr 1fr;gap:16px}}img{{width:100%}}a{{color:#036b68}}.warn{{color:#ab361c}}</style>
    <h1>WP9 · Koordinat kontrolü</h1><p>{ready}/{len(rows)} otomatik eşleşme uyarısız. Mavi çizgi kâğıdın sınırını, kırmızı kutular basılı referansları gösterir. Büyütmek için fotoğrafa tıklayın. Bunlar tespit sonuçları değildir.</p>"""
    for key,title in [('missingNormal','Normal çekimi eksik'),('missingChallenge','Zorlu çekimi eksik'),('unpaired','Çekim sayısı ikiden farklı')]:
        if meta[key]:page+=f"<p>{title} · {', '.join(meta[key])}</p>"
    (out/'index.html').write_text(page+''.join(blocks)+'</html>')
    if full:
        for doc in gt['documents']:
            doc['captures']=[{k:r[k] for k in ('id','device','condition','imageFile','sha256','flags')} for r in rows if r.get('baseTemplateId')==doc['baseTemplateId']]
        gt['stage']='registration_review_required'
        gt['registration']='registration.json'
        gt['unmatched']=[r['source'] for r in rows if 'id' not in r]
        save('ground_truth.review.json',gt)
    print(out/'index.html',f'({ready}/{len(rows)})',flush=True)

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--input',type=Path,required=True)
    ap.add_argument('--output',type=Path,required=True)
    ap.add_argument('--base',type=Path,default=ROOT/'benchmarks/external/WP9_Baski')
    ap.add_argument('--cache',type=Path,default=ROOT/'benchmarks/external/.wp9-features')
    ap.add_argument('--full',action='store_true',help='50 form için inceleme manifesti ve yönü düzeltilmiş PNG kopyalar')
    args=ap.parse_args()
    src=args.input.resolve();out=args.output.resolve()
    if out==src or src in out.parents:ap.error('Çıktı girişten ayrı olmalı')
    files=sorted(p for p in src.rglob('*') if p.is_file() and p.suffix.lower() in EXT and not p.name.startswith('.'))
    if not files:ap.error('Görüntü bulunamadı')
    if out.exists():ap.error('Yeni bir çıktı dizini belirtin')
    cv.setRNGSeed(20261217)
    matcher=Matcher(args.base,args.cache)
    out.mkdir(parents=True)
    if args.full:(out/'images').mkdir()
    rows=[];seen={}
    for i,path in enumerate(files,1):
        row=dict(source=str(path.relative_to(src)),sourceSha256=sha(path))
        try:
            if row['sourceSha256'] in seen:raise ValueError('Aynı dosya: '+seen[row['sourceSha256']])
            seen[row['sourceSha256']]=row['source']
            row.update(process(path,src,out,matcher,i,args.full))
        except (OSError,ValueError,cv.error,RuntimeError,subprocess.TimeoutExpired) as e:row['flags']=[str(e)]
        print(i,row['source'],row.get('baseTemplateId','?'),row['flags'],flush=True)
        rows.append(row)
    report(out,rows,matcher.gt,args.full)
    if any('id' not in r for r in rows):raise SystemExit(2)

if __name__=='__main__':main()
