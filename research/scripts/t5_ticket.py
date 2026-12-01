import json, sys, math
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; WARM=336; H=24
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def per_entry(path):
    rows=json.load(open(path)); ts=np.array([r[0] for r in rows]); c=np.array([r[4] for r in rows],dtype=float); lr=np.diff(np.log(c))
    cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)]); out={}
    for i in range(WARM,len(c)-H):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        m=(cs[i]-cs[i-WARM])/WARM; v=(cs2[i]-cs2[i-WARM])/WARM-m*m; sh=math.sqrt(max(v,1e-12))*math.sqrt(H)
        P0=c[i];XT=c[i+H]; r=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh);b=P0*exp(ck*sh); cl=unit(P0,a,b,sh); pl=min(max((XT-a)/(b-a),0.0),1.0)
            r.append(pl/cl if cl>=0.25 else np.nan)            # long bet payoff/price
            r.append((1-pl)/(1-cl) if (1-cl)>=0.25 else np.nan)  # short bet
        out[ts[i]]=np.array(r)
    return out
S=per_entry(d+"/SOL-long.json"); B=per_entry(d+"/BTC-long.json")
keys=sorted(set(S)&set(B)); print(f"{len(keys)} aligned hourly entries (1-day expiry, SOL and BTC)")
def pnl(r,fee,mode):
    rr=r[0::2] if mode=="long" else r
    return 1-(1-fee)*np.nanmean(rr)
for mode,fee,label in (("long",0.05,"all bets long, fee 5%"),("both",0.015,"balanced long/short, fee 1.5%")):
    s=np.array([pnl(S[k],fee,mode) for k in keys]); b=np.array([pnl(B[k],fee,mode) for k in keys]); t=(s+b)/2
    print(f"\n{label}")
    print(f"  correlation of pool P&L between SOL book and BTC book: {np.corrcoef(s,b)[0,1]:.2f}")
    for nm,x in (("SOL only",s),("BTC only",b),("ticket (50/50 SOL+BTC)",t)):
        print(f"  {nm:<24} mean {x.mean()*100:+5.2f}%  std {x.std()*100:5.2f}%  p5 {np.percentile(x,5)*100:+6.1f}%  p1 {np.percentile(x,1)*100:+6.1f}%  worst {x.min()*100:+6.1f}%")
    print(f"  tail risk ratio (ticket p1 / average of singles p1): {np.percentile(t,1)/((np.percentile(s,1)+np.percentile(b,1))/2):.2f}  (1.0 = no diversification)")
