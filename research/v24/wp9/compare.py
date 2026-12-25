"""Recompute the v2.2/2.3/2.4 comparison from numeric records only. Python 3 + NumPy."""
import csv, json, sys
from collections import defaultdict,Counter
from pathlib import Path
import numpy as np
root=Path(__file__).resolve().parent
old=root/'v23'
baseline=old/'baseline'
def load(f): return json.loads(f.read_text())
def read(f): return list(csv.DictReader(f.open()))
def index(records):
 d={r['id']:r for r in records}
 assert len(d)==len(records)==100
 return d
def series(folder,name):
 return index([json.loads(l) for p in sorted(folder.glob('shard*/'+name+'.jsonl')) for l in p.read_text().splitlines()])
ref=load(baseline/'external_validation_results.json')
A=index(ref['captures'])
B=series(old,'counts')
D=series(root,'counts')
N=series(root,'ner')
ids=sorted(A)
assert A.keys()==B.keys()==D.keys()==N.keys()
pos=[i for i in ids if A[i]['gtCount']]; neg=sorted(set(ids)-set(pos))
assert len(pos)==80 and sum(A[i]['gtCount'] for i in ids)==304
freeze=load(root/'FREEZE.json')
for folder,rows in [(old,B),(root,D)]:
 h={}
 for f in sorted(folder.glob('shard*/external_validation_results.json')):
  j=load(f)
  assert j['freezeVerification']['frozenVerified'] and j['psm']==3
  if folder==root: assert j['candidate']==freeze['commits']['candidateFreeze']
  assert all(x==rows[x['id']] for x in j['captures'])
  h.update(j['inputSha256'])
 assert h==ref['inputSha256']
for i in ids:
 m=N[i]['meta']
 assert m['status']=='active' and not m['fallbackOccurred']
 assert m['autoSelectThreshold']==.9 and m['reviewThreshold']==.5
 if m['inferenceCalls']:assert m['modelSha256']==freeze['model']['quantizedModelSha256'] and m['executionProvider']=='wasm'
 assert all(A[i][k]==B[i][k]==D[i][k] for k in ('baseTemplateId','institutionId','gtCount','geomMethod','preExtOcrReadable'))
offDiff=[i for i in ids if N[i]['off']!=[B[i][k] for k in ['entTp','entFp','entFn','strictTp','strictFp','strictFn']]]
gt={i:{'occ':[],'cats':{}} for i in ids}
labels={}
for r in read(baseline/'wp9_occurrence_visual_audit.csv'):
 gt[r['captureId']]['occ'].append([r['entityId'],float(r['boxCoveragePct'])])
 labels[r['entityId']]=r['category']
for r in read(baseline/'wp9_counts_by_capture.csv'):
 if r['system']=='wasmdoc_v2_2' and r['category']:
  gt[r['id']]['cats'][r['category']]=[int(r[k]) for k in ['tp','fp','fn']]
versions={'v22':A,'v23':B,'v24':D}
fields=defaultdict(dict)
for rows,cover in [(A,gt),(B,series(old,'coverage')),(D,series(root,'coverage'))]:
 for i in ids:
  r=rows[i];occ=cover[i]['occ']
  assert Counter(x[0] for x in occ)==Counter(x[0] for x in gt[i]['occ'])
  assert all(x[2]==x[3] for x in occ if len(x)>2)
  r['cats']=cover[i]['cats']
  assert [sum(z[j] for z in r['cats'].values()) for j in range(3)]==[r[k] for k in ['entTp','entFp','entFn']]
  p=[x for x in occ if labels[x[0]]=='PERSON']
  r['personN']=len(p)
  r['person95']=sum(x[1]>=95 for x in p)
  r['person100']=sum(x[1]>=100 for x in p)
  r['personBoxSum']=sum(x[1] for x in p)
  r['personAll']=int(len(p)>0 and len(p)==r['person95'])
  r['missing']=sorted({labels[x[0]] for x in occ if x[1]<95})
  r['occN']=len(occ)
  r['occ95']=sum(x[1]>=95 for x in occ)
  r['doc95']=int(bool(occ) and not r['missing'])
  r['doc100']=int(bool(occ) and all(x[1]>=100 for x in occ))
  r['combined']=r['doc95']*r['zeroPostLeakDoc']
  r['quiet']=int(bool(occ) and r['zeroPostLeakDoc'])
  r['leak']=r['postExtOcrFullLeaks']+r['postExtOcrPartialLeaks']
  r['negFP']=int(r['entFp']>0 and not occ)
  r['personTP'],r['personFP'],r['personFN']=r['cats'].get('PERSON',[0,0,0])
  r['personFPdoc']=int(r['personFP']>0)
  if rows is not A:r['excess']=cover[i]['area']['overRedactedAreaPct']
assert sum(A[i]['occN'] for i in ids)==370
people=[i for i in pos if A[i]['personN']]
metrics={'occ95':(pos,'occN'),'person95':(people,'personN'),'person100':(people,'personN'),'personAll':(people,None),'doc95':(pos,None),'doc100':(pos,None),'combined':(pos,None),'quiet':(pos,None),'leak':(pos,'gtCount'),'negFP':(neg,None),'personFPdoc':(ids,None)}
for k in ['ent','strict','person']:
 for m in ['F1','P','R']:metrics[k+m]=(ids,None)
def pair(r,k):
 for p in ['ent','strict','person']:
  if k in (p+'F1',p+'P',p+'R'):
   a,b,c=([r[p+x] for x in ('Tp','Fp','Fn')] if p!='person' else [r[p+x] for x in ('TP','FP','FN')])
   return {'F1':(2*a,2*a+b+c),'P':(a,a+b),'R':(a,a+c)}[k[len(p):]]
 return r[k],r[metrics[k][1]] if metrics[k][1] else 1
def ratio(arr):
 x,y=arr[...,0],arr[...,1]
 return np.divide(100.*x,y,out=np.full_like(x,np.nan,dtype=float),where=y>0)
def boot(k,cluster='baseTemplateId',subset=None):
 I=metrics[k][0] if subset is None else subset
 keys=sorted(set(A[i][cluster] for i in I))
 idx=np.random.default_rng(20261217).integers(len(keys),size=(20000,len(keys)))
 h=np.zeros((len(keys),3,2))
 for i in I:h[keys.index(A[i][cluster])]+=np.array([pair(d[i],k) for d in versions.values()])
 pt=ratio(h.sum(0)); b=ratio(h[idx].sum(1))
 out={'pct':pt.round(8).tolist(),'clusters':len(keys)}
 for u,v in [(2,1),(2,0),(1,0)]:
  out[f'{24 if u==2 else 23}-{23 if v==1 else 22}']=np.round([pt[u]-pt[v],*np.nanpercentile(b[:,u]-b[:,v],[2.5,97.5])],8).tolist()
 return out
R={'offDiff':offDiff,'metrics':{k:boot(k) for k in metrics},'institutions':{k:boot(k,'institutionId') for k in ['person95','doc95','combined','entF1','strictF1']}}
for v,d in versions.items():
 z=R[v]={k:sum(d[i][k] for i in ids) for k in ['entTp','entFp','entFn','strictTp','strictFp','strictFn','personTP','personFP','personFN','person95','personN','personAll','person100','occ95','doc95','doc100','combined','quiet','postExtOcrFullLeaks','postExtOcrPartialLeaks','negFP']}
 z['personDocs']=len(people)
 z['missing']=dict(Counter(k for i in pos for k in d[i]['missing']))
 z['onlyName']=sum(d[i]['missing']==['PERSON'] for i in pos)
 z['negCount']=sum(d[i]['entFp'] for i in neg)
 z['negPersonCount']=sum(d[i]['personFP'] for i in neg)
 z['noDetection']=sum(d[i]['detectedCount']==0 for i in pos)
 z['bothShots']=sum(x==2 for x in Counter(d[i]['baseTemplateId'] for i in pos if d[i]['combined']).values())
 z['combinedTemplates']=len(set(d[i]['baseTemplateId'] for i in pos if d[i]['combined']))
 z['categories']={cat:[sum(d[i]['cats'].get(cat,[0,0,0])[j] for i in ids) for j in range(3)] for cat in sorted(set(labels.values()))}
 if d is not A:z['meanExcess']=round(np.mean([d[i]['excess'] for i in ids]),5)
R['transitions']={k:[sum(B[i][k]<D[i][k] for i in pos),sum(B[i][k]>D[i][k] for i in pos)] for k in ('doc95','combined','personAll')}
R['groups']={}
for key in ('condition','institutionCategory','device'):
 for g in sorted(set(A[i][key] for i in ids)):
  I=[i for i in ids if A[i][key]==g]
  R['groups'][g]={'n':len(I)}
  for k in ['entF1','strictF1','person95','combined','doc95']:
   R['groups'][g][k]=[round(float(ratio(np.array([pair(d[i],k) for i in I if i in metrics[k][0]]).sum(0))),2) for d in versions.values()]
R['ner']={'calls':sum(x['meta']['inferenceCalls'] for x in N.values()),'activeCaptures':sum(x['meta']['inferenceCalls']>0 for x in N.values()),'timeMsP50P95':np.percentile([x['meta']['nerElapsedMs'] for x in N.values()],[50,95]).round(2).tolist(),'merge':dict(sum((Counter(x['meta']['mergeStats']) for x in N.values()),Counter()))}
R['sensitivity']={g:boot('entF1',subset=[i for i in ids if A[i]['institutionCategory']!=g]) for g in sorted(set(A[i]['institutionCategory'] for i in ids))}
R['exploratory']={}
for v,cov in [('v22',gt),('v23',series(old,'coverage')),('v24',series(root,'coverage'))]:
 d=versions[v]; mult=Counter()
 missingNames=Counter()
 for i in pos:
  occ=cov[i]['occ']
  for e in {o[0] for o in occ if labels[o[0]]=='PERSON'}:
   p=[x[1] for x in occ if x[0]==e]
   if len(p)>1:mult['all' if min(p)>=95 else 'none' if max(p)<95 else 'some']+=1
   if min(p)<95: missingNames['partial' if max(p)>0 else 'none']+=1
 R['exploratory'][v]={'repeat':dict(mult),'uncoveredNames':dict(missingNames),'noPersonFP':sum(d[i]['personFP']==0 for i in ids),'personFPonPositive':sum(d[i]['personFP']>0 for i in pos),'moreOcrSignalsThanV23':sum(d[i]['leak']>B[i]['leak'] for i in pos)}
R['ner']['byControls']={s:{'auto':sum(N[i]['meta']['mergeStats']['nerAddedAuto'] for i in I),'review':sum(N[i]['review'] for i in I)} for s,I in [('positive',pos),('negative',neg)]}
R['ner']['extraPersonFPCaptures']=sum(D[i]['personFP']>B[i]['personFP'] for i in ids)
R['ner']['noExtraGTButFP']=sum(D[i]['personFP']>B[i]['personFP'] and D[i]['person95']==B[i]['person95'] for i in ids)
R['ner']['templatesWithGain']=len(set(A[i]['baseTemplateId'] for i in pos if D[i]['combined']>B[i]['combined']))
R['ner']['FPmax']=max(D[i]['personFP'] for i in ids)
R['ner']['nonPersonChanged']=sum({k:v for k,v in B[i]['cats'].items() if k!='PERSON'}!={k:v for k,v in D[i]['cats'].items() if k!='PERSON'} for i in ids)
with (root/'paired.csv').open('w',newline='') as f:
 writer=csv.writer(f,lineterminator='\n')
 keys=['entTp','entFp','entFn','strictTp','strictFp','strictFn','personTP','personFP','personFN','person95','occ95','doc95','combined','leak']
 writer.writerow(['id','institution','group','condition','device','gtCount','occN','personN']+[v+'_'+k for v in versions for k in keys]+['nerMs','nerAuto','nerReview'])
 for i in ids:
  r=A[i]
  writer.writerow([i,r['institutionId'],r['institutionCategory'],r['condition'],r['device'],r['gtCount'],r['occN'],r['personN']]+[d[i][k] for d in versions.values() for k in keys]+[N[i]['meta']['nerElapsedMs'],N[i]['meta']['mergeStats']['nerAddedAuto'],N[i]['review']])
(root/'summary.json').write_text(json.dumps(R,indent=2,allow_nan=False,ensure_ascii=False)+'\n')
print('100 paired inputs verified. NER-off mismatches:',len(offDiff))

