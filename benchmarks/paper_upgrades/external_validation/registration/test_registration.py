"""Known-geometry tests, separate from real captures. Run from repository root."""
from register import Matcher, ROOT, PILOT, cv, np, Image, Path, project, corners
import json, sys
from PIL import ImageOps

def main():
    base=ROOT/'benchmarks/external/WP9_Baski'
    out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
    cv.setRNGSeed(20261217)
    matcher=Matcher(base,out/'cache')
    results=[]
    for n in range(1,51):
        ref=np.asarray(Image.open(base/f'onizleme/{n:02}.jpg').convert('RGB'))
        for mode in (['perspective','shadow'] if n in PILOT else ['perspective']):
            dst=np.float32([[158,102],[1294,200],[1345,1895],[65,1774]])
            if mode=='shadow':dst=np.float32([[136,124],[1290,93],[1272,1810],[119,1832]])
            H=cv.getPerspectiveTransform(corners(ref.shape[1],ref.shape[0]),dst)
            img=cv.warpPerspective(ref,H,(1410,1960),borderValue=(90,73,53))
            if mode=='shadow':
                x=np.arange(img.shape[1])
                img=(img*(.68+.27*np.tanh((x-680)/170))[None,:,None]).astype('uint8')
            img=cv.GaussianBlur(img,(5,5),.8)
            pil=Image.fromarray(img)
            if n in PILOT:
                folder=out/'inputs'/('egik' if mode=='perspective' else 'golge')
                folder.mkdir(exist_ok=True,parents=True)
                pil.save(folder/f'IMG_{n*91}.jpg',quality=90)
            if n%4==0:
                pil=pil.transpose(Image.Transpose.ROTATE_90)
                H=np.array([[0,1,0],[-1,0,img.shape[1]-1],[0,0,1]])@H
            doc,M,_,flags=matcher.match(pil)
            pts=[p for e in matcher.docs[n-1]['pii'] for o in e['occurrences'] for a in o['parts'] for p in a['polygon']]
            pts=pts or [[90,120],[210,540],[330,520],[455,680]]
            err=np.linalg.norm(project(M,pts)-project(H,np.array(pts)*2),axis=1)
            row=dict(expected=n,matched=doc['printPage'],condition=mode,flags=flags,median=float(np.median(err)),p95=float(np.percentile(err,95)),maximum=float(max(err)))
            print(row,flush=True);results.append(row)
    try:matcher.match(Image.new('RGB',(1200,1400),'white'))
    except ValueError:pass
    else:raise AssertionError('blank')
    (out/'results.json').write_text(json.dumps(results,indent=2))
    assert all(r['expected']==r['matched'] and (r['flags'] or r['p95']<4) for r in results)
if __name__=='__main__':main()
