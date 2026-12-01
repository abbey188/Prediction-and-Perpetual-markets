import sys, json, math
import numpy as np
from math import erf, sqrt, exp
d=sys.argv[1]; WARM=336; NP=1200
rng=np.random.default_rng(9)
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def p_bm(sg,tau,bd):
    b=math.log(1-bd); st=sg*math.sqrt(tau); mu=-0.5*sg**2*tau
    return Phi((b-mu)/st)+exp(-b)*Phi((b+mu)/st)
files={"BTC":d+"/BTC-long.json","SOL":d+"/SOL-long.json","BONK":d+"/tok-BONK.json","WIF":d+"/tok-WIF.json","JTO":d+"/tok-JTO.json","FARTCOIN":d+"/tok-FARTCOIN.json"}
CASES=[(24,0.18,"5x/1d"),(168,0.30,"3x/7d"),(168,0.18,"5x/7d")]
print("Touch cover: realised touches (hourly lows) divided by model probability. 1.00 = fairly priced. BM = Brownian formula; JD = jump-diffusion Monte Carlo (robust jump split from trailing 14 days, discrete-monitoring correction)")
print(f"{'case':7}"+"".join(f"{k:>16}" for k in files)+f"{'avg |ratio-1|':>16}")
for H,bd,lab in CASES:
    rb=[];rj=[];cells=[]
    for nm,p in files.items():
        rows=json.load(open(p)); ts=np.array([r[0] for r in rows]); low=np.array([r[1] for r in rows],float); cl=np.array([r[4] for r in rows],float); n=len(cl)
        lr=np.diff(np.log(cl)); pb=[];pj=[];hit=[]
        for i in range(WARM,n-H,24):
            if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
            w=lr[i-WARM:i]; thr=3.5*1.4826*np.median(np.abs(w-np.median(w))); J=w[np.abs(w)>thr]; Dn=w[np.abs(w)<=thr]
            lam=len(J)/WARM; sJ=J.std() if len(J)>2 else 0.0; sD=Dn.std(); sg=w.std()
            pb.append(p_bm(sg,H,bd))
            steps=rng.standard_normal((NP,H))*sD-0.5*sD*sD
            if lam>0 and sJ>0:
                cnt=rng.poisson(lam,(NP,H)); steps+=np.where(cnt>0,rng.standard_normal((NP,H))*sJ*np.sqrt(cnt)-0.5*sJ*sJ*cnt,0.0)
            mn=np.cumsum(steps,axis=1).min(axis=1); b=math.log(1-bd)+0.5826*sD
            pj.append((mn<=b).mean()); hit.append(low[i+1:i+H+1].min()<=cl[i]*(1-bd))
        pb=np.mean(pb);pj=np.mean(pj);h=np.mean(hit)
        rb.append(h/pb); rj.append(h/pj); cells.append(f"{h/pb:5.2f}/{h/pj:5.2f}")
    print(f"{lab:7}"+"".join(f"{c:>16}" for c in cells)+f"   BM {np.mean(np.abs(np.array(rb)-1)):.2f} JD {np.mean(np.abs(np.array(rj)-1)):.2f}")
print("(each cell: BM ratio / JD ratio)")
