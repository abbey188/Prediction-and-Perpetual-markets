import math, numpy as np
from math import erf, sqrt, log, exp
rng=np.random.default_rng(21)
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
H=24; WARM=720; TEST=24*60
def simulate(sig,lam,sJ,muJ,drift,vv,phi=0.995):
    n=WARM+TEST+H+2; x=np.zeros(n); e=rng.standard_normal(n)*vv*math.sqrt(1-phi**2)
    for t in range(1,n): x[t]=phi*x[t-1]+e[t]
    st=sig*np.exp(x-0.5*vv*vv); r=drift-0.5*st**2+st*rng.standard_normal(n)
    cnt=rng.poisson(lam,n); r+=np.where(cnt>0,muJ*cnt+sJ*np.sqrt(cnt)*rng.standard_normal(n),0.0)
    return np.exp(np.cumsum(r))*100
def run_sim(P,est):
    lr=np.diff(np.log(P)); A=[];BAL=[]
    for t in range(WARM,WARM+TEST,3):
        w=lr[:t]; s14=w[-336:].std()
        sg=s14 if est=="14d" else max(w[-168:].std(),s14,w[-720:].std())
        sh=sg*sqrt(H); P0=P[t]; XT=P[t+H]; R=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh); b=P0*exp(ck*sh); c=unit(P0,a,b,sh); f=min(max((XT-a)/(b-a),0.0),1.0)
            for pr,py in ((c,f),(1-c,1-f)):
                if pr>=0.25: R.append(py/pr)
        if R: R=np.array(R); A.append(0.95*R.mean()+0.05*R.max()); BAL.append(1-0.985*R.mean())
    return np.mean(A),np.mean(BAL)
N=200; rows=[]
for k in range(N):
    sig=exp(rng.uniform(log(0.004),log(0.02))); lam=rng.uniform(0,0.04); sJ=rng.uniform(0.02,0.08); muJ=rng.normal(0,0.02); drift=rng.normal(0,0.0003); vv=rng.uniform(0.1,0.8)
    P=simulate(sig,lam,sJ,muJ,drift,vv); rows.append((lam,vv,sig,run_sim(P,"14d"),run_sim(P,"max")))
def be(A): return max(1-1/A,0)
print(f"{N} synthetic worlds, randomised diffusion vol (0.4-2%/h), jump rate (0-0.04/h), jump size (2-8%), jump bias, drift, and vol-of-vol. 1-day positions, 5% informed hindsight flow.")
for lab,idx in (("pool prices off 14-day volatility",3),("pool prices off max(7,14,30)-day volatility",4)):
    f=np.array([be(r[idx][0]) for r in rows])*100; bal=np.array([r[idx][1] for r in rows])*100
    print(f"\n{lab}")
    print(f"  break-even fee across worlds: p5 {np.percentile(f,5):.1f}%  median {np.median(f):.1f}%  p95 {np.percentile(f,95):.1f}%  max {f.max():.1f}%")
    for fee in (3,5,8): print(f"  share of worlds where a {fee}% fee keeps the pool at or above zero: {np.mean(f<=fee)*100:.0f}%")
    print(f"  balanced-flow pool P&L at 1.5% fee: p5 {np.percentile(bal,5):.2f}%  median {np.median(bal):.2f}%  worlds with a loss {np.mean(bal<0)*100:.0f}%")
    lam=np.array([r[0] for r in rows]); vv=np.array([r[1] for r in rows])
    for nm,v in (("jump rate",lam),("vol-of-vol",vv)):
        lo,hi=np.percentile(v,[33,67])
        print(f"  median break-even by {nm}: low {np.median(f[v<=lo]):.1f}%  mid {np.median(f[(v>lo)&(v<=hi)]):.1f}%  high {np.median(f[v>hi]):.1f}%")
