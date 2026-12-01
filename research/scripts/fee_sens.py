import sys, json, math
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; WARM=2300; H=24; STEP=6
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def load(p):
    rows=json.load(open(p)); return {r[0]:r[4] for r in rows}
D={"SOL":load(d+"/SOL-long.json"),"BTC":load(d+"/BTC-long.json"),"BONK":load(d+"/tok-BONK.json"),"WIF":load(d+"/tok-WIF.json"),"JTO":load(d+"/tok-JTO.json")}
def stats(ts,c):
    n=len(c); lr=np.diff(np.log(c)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    def sd(i,w): m=(cs[i]-cs[i-w])/w; return math.sqrt(max((cs2[i]-cs2[i-w])/w-m*m,1e-14))
    RB=[];RM=[]
    for i in range(WARM,n-H,STEP):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        s=max(sd(i,168),sd(i,336),sd(i,720))*sqrt(H); P0=c[i] if False else c_[i]; XT=c_[i+H]; R=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*s); b=P0*exp(ck*s); cl=unit(P0,a,b,s); f=min(max((XT-a)/(b-a),0.0),1.0)
            for pr,py in ((cl,f),(1-cl,1-f)):
                if pr>=0.25: R.append(py/pr)
        if R: RB.append(np.mean(R)); RM.append(np.max(R))
    return np.mean(RB),np.mean(RM)
rows=[]
def add(name,ts,c):
    global c_; c_=c; rb,rm=stats(ts,c); rows.append((name,rb,rm))
for k in D:
    ts=np.array(sorted(D[k])); add(k,ts,np.array([D[k][t] for t in ts]))
for t in ("BONK","WIF","JTO"):
    common=sorted(set(D[t])&set(D["SOL"])); ts=np.array(common); add(t+"/SOL",ts,np.array([D[t][x]/D["SOL"][x] for x in common]))
QS=[0,0.01,0.02,0.05,0.10]
print("Fee (as % of stake) at which the pool breaks even, by the share of flow that is perfectly informed (hindsight best of ~10 positions). Roster's stated fee for comparison: 0.1% of premium.")
print(f"{'series':10}"+"".join(f"{'informed '+str(int(q*100))+'%':>14}" for q in QS))
for name,rb,rm in rows:
    print(f"{name:10}"+"".join(f"{max(1-1/((1-q)*rb+q*rm),0)*100:13.2f}%" for q in QS))
