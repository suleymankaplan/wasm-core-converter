"""Additional synthetic blur/noise stress cases. Never use these as external validation."""
import sys
from register import ROOT, cv, np, Image, Path, Matcher, project, corners, json

def main():
    dest=Path(sys.argv[1])
    dest.mkdir(exist_ok=True,parents=True)
    cv.setRNGSeed(999)
    base=ROOT/'benchmarks/external/WP9_Baski'
    m=Matcher(base,dest/'cache')
    records=[]
    for i,n in enumerate((8,14,25,35,47,30,34,7,3,2)):
        ref=np.array(Image.open(base/f'onizleme/{n:02}.jpg').convert('RGB'))
        dst=np.float32([[228,83],[1235,64],[1348,1761],[100,1677]])
        H=cv.getPerspectiveTransform(corners(*ref.shape[1::-1]),dst)
        im=cv.warpPerspective(ref,H,(1480,1910),borderValue=(70,78,65))
        im=cv.GaussianBlur(im,(7,7),1.15)
        im=np.uint8(np.clip(im.astype(float)*.87+np.random.default_rng(i).normal(0,4,im.shape),0,255))
        im=cv.imdecode(cv.imencode('.jpg',im,[cv.IMWRITE_JPEG_QUALITY,75])[1],1)
        doc,M,stats,flags=m.match(Image.fromarray(im))
        pts=[p for e in m.docs[n-1]['pii'] for o in e['occurrences'] for a in o['parts'] for p in a['polygon']]
        pts=pts or [[100,200],[200,300],[300,400],[400,500]]
        dist=np.linalg.norm(project(M,pts)-project(H,np.array(pts)*2),axis=1)
        records.append(dict(page=n,matched=doc['printPage'],p95=float(np.percentile(dist,95)),flags=flags))
        print(records[-1],flush=True)
    (dest/'blur.json').write_text(json.dumps(records,indent=2))
    assert all(r['page']==r['matched'] and r['p95']<4 for r in records)

if __name__=='__main__':main()
