import sys, json, math
import numpy as np
from math import erf, sqrt, exp
d=sys.argv[1]; WARM=336
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def p_touch(sig_h,tau,bd):
    b=math.log(1-bd); st=sig_h*math.sqrt(tau); mu=-0.5*sig_h**2*tau
    return Phi((b-mu)/st)+exp(-b)*Phi((b+mu)/st)
files={"BTC":d+"/BTC-long.json","SOL":d+"/SOL-long.json","BONK":d+"/tok-BONK.json","WIF":d+"/tok-WIF.json","JTO":d+"/tok-JTO.json","PENGU":d+"/tok-PENGU.json","FARTCOIN":d+"/tok-FARTCOIN.json"}
CASES=[(24,0.09,"10x/1d"),(24,0.18,"5x/1d"),(168,0.30,"3x/7d"),(168,0.18,"5x/7d")]
MULT=[1.0,1.2,1.4,1.6,1.8]
data={}
for nm,p in files.items():
    rows=json.load(open(p)); ts=np.array([r[0] for r in rows]); low=np.array([r[1] for r in rows],float); cl=np.array([r[4] for r in rows],float)
    lr=np.diff(np.log(cl)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)]); data[nm]=(ts,low,cl,cs,cs2)
print("Touch cover priced at (vol multiplier m) x trailing vol. Pool P&L as % of premium, fee 3%, per token: worst token / median token / best token ; pooled share of premium that is paid out")
print(f"{'case':8}{'m':>5}{'premium (avg % of payout)':>26}{'worst token':>13}{'median':>9}{'best':>8}")
for H,bd,lab in CASES:
    for m in MULT:
        per=[];prem_all=[]
        for nm,(ts,low,cl,cs,cs2) in data.items():
            n=len(cl); pr=[];ht=[]
            for i in range(WARM,n-H,2):
                if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
                mm=(cs[i]-cs[i-WARM])/WARM; v=(cs2[i]-cs2[i-WARM])/WARM-mm*mm; sg=math.sqrt(max(v,1e-14))*m
                pr.append(p_touch(sg,H,bd)*1.03); ht.append(low[i+1:i+H+1].min()<=cl[i]*(1-bd))
            pr=np.array(pr);ht=np.array(ht,float); per.append((pr-ht).sum()/pr.sum()*100); prem_all.append(pr.mean()*100)
        print(f"{lab:8}{m:5.1f}{np.mean(prem_all):22.1f}%{min(per):12.1f}%{np.median(per):8.1f}%{max(per):7.1f}%")
    print()
