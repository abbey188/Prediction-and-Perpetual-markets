import sys, json, math
import numpy as np
from math import erf, sqrt, log, exp, factorial
d=sys.argv[1]; WARM=336; H=24
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
files={"SOL":d+"/SOL-long.json","BONK":d+"/tok-BONK.json","WIF":d+"/tok-WIF.json","BTC":d+"/BTC-long.json"}
print("Pricing a 1-day range position: plain lognormal vs jump-diffusion (Poisson jumps, Paradigm challenge formula: sum_n Poisson(n; lambda*tau) x normal with variance sigma^2*tau + n*sigmaJ^2)")
print("bias = mean(realised payoff - price) in points of max payout, by range [-1,1] [0,2] [-2,0] [-.5,1.5] [-1.5,.5]; pool = balanced-flow pool P&L at 1.5% fee, 4x cap; far = share of entries where the pool lost >50% of premium on a single position")
for nm,p in files.items():
    rows=json.load(open(p)); ts=np.array([r[0] for r in rows]); cl=np.array([r[4] for r in rows],float); n=len(cl)
    lr=np.diff(np.log(cl)); out={"lognormal":([],[],[]),"jump":([],[],[])}; bias={k:[[] for _ in RANGES] for k in out}
    for i in range(WARM,n-H,3):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        w=lr[i-WARM:i]; sg_all=w.std(); thr=3.5*1.4826*np.median(np.abs(w-np.median(w)))   # robust jump threshold
        J=w[np.abs(w)>thr]; Dn=w[np.abs(w)<=thr]
        lam=len(J)/WARM; sJ=J.std() if len(J)>2 else 0.0; sD=Dn.std()
        tau=H; sh=sg_all*math.sqrt(H); P0=cl[i]; XT=cl[i+H]
        pays=[];c_ln=[];c_j=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh); b=P0*exp(ck*sh); pays.append(min(max((XT-a)/(b-a),0.0),1.0)); c_ln.append(unit(P0,a,b,sh))
            if sJ>0 and lam>0:
                tot=0.0; wsum=0.0
                for k in range(0,8):
                    pw=exp(-lam*tau)*(lam*tau)**k/factorial(k); wsum+=pw
                    tot+=pw*unit(P0,a,b,sqrt(sD*sD*tau+k*sJ*sJ))
                c_j.append(tot/wsum)
            else: c_j.append(c_ln[-1])
        for key,c in (("lognormal",c_ln),("jump",c_j)):
            for k in range(5): bias[key][k].append(pays[k]-c[k])
            R=[]
            for k in range(5):
                for pr,py in ((c[k],pays[k]),(1-c[k],1-pays[k])):
                    if pr>=0.25: R.append(py/pr)
            R=np.array(R); pnl=1-0.985*R.mean(); out[key][0].append(pnl); out[key][1].append(np.max(1-0.985*R)); out[key][2].append(np.mean(1-0.985*R<-0.5))
    print(f"\n{nm}:")
    for key in ("lognormal","jump"):
        b=[np.mean(x)*100 for x in bias[key]]; mse=np.mean([np.mean(np.square(x)) for x in bias[key]])*1e4
        print(f"  {key:9} bias "+" ".join(f"{v:+5.1f}" for v in b)+f" | MSE {mse:6.1f}e-4 | pool {np.mean(out[key][0])*100:5.2f}% | p5 {np.percentile(out[key][0],5)*100:6.2f}% | far {np.mean(out[key][2])*100:4.1f}%")
