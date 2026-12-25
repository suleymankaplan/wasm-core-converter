import csv,json,hashlib,sys
from collections import Counter,defaultdict
from pathlib import Path
import numpy as np
base=Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parent/'baseline'
def readj(f):return json.loads(f.read_text())
def readc(f):return list(csv.DictReader((base/f).open()))
def jl(f):return [json.loads(l) for p in sorted(Path(__file__).resolve().parent.glob('shard*/'+f+'.jsonl')) for l in p.read_text().splitlines()]
def rows(l):
 d={r['id']:r for r in l}
 assert len(l)==len(d)==100
 return d
ref=readj(base/'external_validation_results.json')
a=rows(ref['captures'])
b=rows(jl('counts'))
c=rows(jl('coverage'))
assert a.keys()==b.keys()==c.keys()
hashes={}
for f in sorted(Path(__file__).resolve().parent.glob('shard*/external_validation_results.json')):
 r=readj(f)
 assert r['freezeVerification']['frozenVerified'] and r['candidate']==readj(Path(__file__).resolve().parent/'FREEZE.json')['candidate']['commit'] and r['psm']==3
 hashes.update(r['inputSha256'])
 assert all(x==b[x['id']] for x in r['captures'])
assert hashes==ref['inputSha256']
ids=sorted(a)
gt=defaultdict(list)
label={}
for r in readc('wp9_occurrence_visual_audit.csv'):
 gt[r['captureId']].append([r['entityId'],float(r['boxCoveragePct'])])
 label[r['entityId']]=r['category']
oldcats=defaultdict(dict)
for r in readc('wp9_counts_by_capture.csv'):
 if r['system']=='wasmdoc_v2_2' and r['category']:
  oldcats[r['id']][r['category']]=[int(r[k]) for k in ('tp','fp','fn')]
for i in ids:
 assert all(a[i][k]==b[i][k] for k in ('baseTemplateId','institutionId','gtCount','geomMethod'))
 assert Counter(x[0] for x in gt[i])==Counter(x[0] for x in c[i]['occ'])
 assert all(x[2]==x[3] for x in c[i]['occ'])
 for d,occ,cats in ((a,gt[i],oldcats[i]),(b,c[i]['occ'],c[i]['cats'])):
  q=d[i];q['cats']=cats
  assert [sum(z[j] for z in cats.values()) for j in range(3)]==[q['entTp'],q['entFp'],q['entFn']]
  q['occN']=len(occ);q['occ95']=sum(x[1]>=95 for x in occ)
  q['doc95']=int(bool(occ) and q['occ95']==len(occ))
  q['doc100']=int(bool(occ) and min(x[1] for x in occ)>=100)
  q['combined']=q['doc95']*q['zeroPostLeakDoc']
  q['missing']=sorted({label[x[0]] for x in occ if x[1]<95})
  q['leak']=q['postExtOcrFullLeaks']+q['postExtOcrPartialLeaks']
  q['positive']=int(q['gtCount']>0)
pos=[i for i in ids if a[i]['gtCount']];neg=sorted(set(ids)-set(pos))
assert len(pos)==80 and sum(a[i]['occN'] for i in ids)==370
metrics={'F1':[2,1,1],'precision':[1,1,0],'recall':[1,0,1]}
def ratio(d,I,k):
 if k.startswith(('ent','strict')):
  pref='ent' if k.startswith('ent') else 'strict'
  den=metrics[k[len(pref):]]
  return [[d[i][pref+'Tp']*den[0],sum(d[i][pref+m]*w for w,m in zip(den,['Tp','Fp','Fn']))] for i in I]
 return [[d[i][k],d[i]['occN'] if k=='occ95' else d[i]['gtCount'] if k=='leak' else 1] for i in I]
def rate(x):return 100*x[...,0]/np.maximum(1,x[...,1])
def estimate(k,I,cluster='baseTemplateId'):
 units=sorted(set(a[i][cluster] for i in I))
 n=len(units)
 weights=np.random.default_rng(20261217).integers(n,size=(20000,n))
 p=[]
 for d in (a,b):
  x=np.array(ratio(d,I,k))
  y=np.zeros((n,2),dtype=int)
  np.add.at(y,[units.index(a[i][cluster]) for i in I],x)
  p.append((rate(x.sum(0)),rate(y[weights].sum(1))))
 return [round(float(v),2) for v in [p[0][0],p[1][0],p[1][0]-p[0][0],*np.percentile(p[1][1]-p[0][1],[2.5,97.5])]]
res={}
for cluster in ('baseTemplateId','institutionId'):
 res[cluster]={k:estimate(k,ids if k.startswith(('ent','strict')) else pos,cluster) for k in ('doc95','combined','doc100','occ95','zeroPostLeakDoc','leak','entF1','strictF1')}
 for pref in ['ent','strict']:
  for metric in ['precision','recall']:res[cluster][pref+metric]=estimate(pref+metric,ids,cluster)
res['preMismatch']=sum(a[i]['preExtOcrReadable']!=b[i]['preExtOcrReadable'] for i in ids)
for ver,d in [('v22',a),('v23',b)]:
 z=res[ver]={}
 z['counts']={k:sum(d[i][k] for i in ids) for k in ['entTp','entFp','entFn','strictTp','strictFp','strictFn','preExtOcrReadable','postExtOcrFullLeaks','postExtOcrPartialLeaks','occ95','doc95','doc100','combined']}
 z['neg']=[sum(d[i]['entFp']>0 for i in neg),sum(d[i]['entFp'] for i in neg)]
 z['noDetection']=sum(d[i]['detectedCount']==0 for i in pos)
 z['categories']={cat:[sum(d[i]['cats'].get(cat,[0,0,0])[j] for i in ids) for j in range(3)] for cat in sorted(set(label.values()))}
 z['missing']=dict(Counter(k for i in pos for k in d[i]['missing']))
 z['onlyPerson']=sum(d[i]['missing']==['PERSON'] for i in pos)
 z['bothshots']=sum(v==2 for v in Counter(d[i]['baseTemplateId'] for i in pos if d[i]['combined']).values())
 z['zero']=sum(d[i]['zeroPostLeakDoc'] for i in pos)
 z['templateCount']=len(set(d[i]['baseTemplateId'] for i in pos if d[i]['combined']))
res['transitions']={k:[sum(a[i][k]<b[i][k] for i in pos),sum(a[i][k]>b[i][k] for i in pos)] for k in ('doc95','combined')}
res['groups']={}
for key in ('condition','institutionCategory','device'):
 for g in sorted(set(a[i][key] for i in ids)):
  group=[i for i in ids if a[i][key]==g]
  res['groups'][g]=[len(group),*[round(float(rate(np.array(ratio(d,group,'entF1')).sum(0))),2) for d in (a,b)]]

res['exploratory']={}
for g in sorted(set(a[i]['institutionCategory'] for i in ids)):
 group=[i for i in ids if a[i]['institutionCategory']==g]
 other=[i for i in ids if i not in group]
 res['exploratory'][g]={'otherF1':estimate('entF1',other),'otherStrict':estimate('strictF1',other),'otherDoc':estimate('doc95',[i for i in other if i in pos]), 'groupCounts':[[sum(d[i][k] for i in group) for k in ('doc95','combined','entTp','entFp','entFn')]+[sum(d[i]['cats'].get('PERSON',[0,0,0])[0] for i in group)] for d in (a,b)]}
print('All 100 matched captures checked.')
Path('summary.json').write_text(json.dumps(res,indent=2,ensure_ascii=False))
