import json, sys, math
import numpy as np
from math import erf, sqrt, log, exp
data_dir=sys.argv[1]; WARM=336; HIST=4320
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
for name in ["SOL-USD","BTC-USD"]:
    rows=json.load(open(f"{data_dir}/{name}.json")); close=np.array([r[4] for r in rows]); lr=np.diff(np.log(close)); n=len(close)
    for H,hl in [(24,"1d"),(168,"7d")]:
        # trailing horizon vol and standardised outcomes z_j for every origin j
        sv=np.full(n,np.nan); z=np.full(n,np.nan)
        for j in range(WARM,n-H):
            sv[j]=lr[j-WARM:j].std()*math.sqrt(H); z[j]=math.log(close[j+H]/close[j])/sv[j]
        res={"lognormal":[], "empirical":[]}; bias={m:[[] for _ in RANGES] for m in res}; mse={m:[] for m in res}
        for i in range(WARM+HIST+H,n-H,3):
            s=sv[i];P0=close[i];XT=close[i+H]; past=z[i-HIST:i-H+1]; past=past[~np.isnan(past)]
            ex=np.exp(s*past)
            pays=[];cL=[];cE=[]
            for k,(fk,ck) in enumerate(RANGES):
                a=P0*exp(fk*s);b=P0*exp(ck*s)
                pays.append(min(max((XT-a)/(b-a),0.0),1.0))
                cL.append(unit(P0,a,b,s))
                cE.append(np.clip((ex*P0-a)/(b-a),0,1).mean())
            for m,c in (("lognormal",cL),("empirical",cE)):
                for k in range(5):
                    bias[m][k].append(pays[k]-c[k])
                    # balanced long/short flow, fee 1.5%: pool pnl per $ staked for the long and the short bet on this range
                    cl=c[k]; cs=1-c[k]
                    if cl>=0.25: res[m].append(1-(0.985)*pays[k]/cl)
                    if cs>=0.25: res[m].append(1-(0.985)*(1-pays[k])/cs)
                mse[m].append(np.mean([(pays[k]-c[k])**2 for k in range(5)]))
        print(f"\n== {name} {hl}: out-of-sample pricing, {len(mse['lognormal'])} origins")
        for m in ("lognormal","empirical"):
            r=np.array(res[m]); b=[np.mean(x)*100 for x in bias[m]]
            print(f"  {m:<10} mean(payoff - price) by range [-1,1] [0,2] [-2,0] [-.5,1.5] [-1.5,.5] (pts): "+" ".join(f"{v:+5.1f}" for v in b)+f" | MSE {np.mean(mse[m])*1e4:6.1f}e-4 | balanced-flow pool pnl {r.mean()*100:5.2f}% p5 {np.percentile(r,5)*100:6.1f}%")
