import sys, json, math, random
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; WARM=336; FEE=0.05
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def payoff(p,X):
    f=min(max((X-p[1])/(p[2]-p[1]),0.0),1.0); return f if p[0]>0 else 1-f
def worst(pos):
    pts=sorted({q[1] for q in pos}|{q[2] for q in pos}); best=0.0
    for X in pts+[pts[0]*0.5,pts[-1]*2]:
        best=max(best,sum(q[3]*payoff(q,X) for q in pos))
    return best
# ---- Part A: real SOL daily markets, a market settles at the end of each 24h block, positions opened hourly
rows=json.load(open(d+"/SOL-long.json")); ts=np.array([r[0] for r in rows]); c=np.array([r[4] for r in rows],float); lr=np.diff(np.log(c))
rng=np.random.default_rng(4)
print("A) Pool collateral needed to stay solvent at settlement: netted worst case vs sum of individual max payouts (1 market = 24 positions opened hourly, settling together)")
for lab,Lp in (("balanced flow (50% long)",0.5),("80% long",0.8),("all long",1.0)):
    r_gross=[];r_cap=[]
    for day0 in range(WARM,len(c)-48,48):
        if ts[day0+24]-ts[day0]!=24*3600 or ts[day0]-ts[day0-WARM]!=WARM*3600: continue
        sg=lr[day0-WARM:day0].std(); pos=[]
        for h in range(24):
            i=day0+h; tau=24-h; S=c[i]; sh=sg*sqrt(tau); side=1 if rng.random()<Lp else -1
            fk,ck=RANGES[rng.integers(0,5)]; a=S*exp(fk*sh); b=S*exp(ck*sh); u=unit(S,a,b,sh); cb=u if side>0 else 1-u
            if cb<0.25: continue
            pos.append((side,a,b,(1-FEE)/cb))
        if len(pos)<6: continue
        gross=sum(p[3] for p in pos); net=worst(pos); stakes=len(pos)
        r_gross.append(net/gross); r_cap.append(max(net-stakes,0)/max(gross-stakes,1e-9))
    r=np.array(r_gross); k=np.array(r_cap)
    print(f"  {lab:26} worst-case / sum-of-max: mean {r.mean():.2f} median {np.median(r):.2f} p95 {np.percentile(r,95):.2f} | capital needed (after stakes): mean {k.mean():.2f} p95 {np.percentile(k,95):.2f}  ({len(r)} markets)")
# ---- Part B: fuzz the netted guard
print("\nB) Solvency fuzz with the netted guard (exact worst case over all settlement prices)")
def trial(seed,guard):
    r=random.Random(seed); vault=r.uniform(20,200); pos=[]
    for _ in range(40):
        side=r.choice([1,-1]); a=r.uniform(70,125); b=a+r.uniform(2,40); cb=r.uniform(0.25,0.99); S=r.uniform(1,20); U=S*(1-FEE)/cb
        cand=pos+[(side,a,b,U)]
        if guard=="net" and vault+S<worst(cand): continue
        if guard=="gross" and vault+S<sum(q[3] for q in cand): continue
        vault+=S; pos=cand
    if not pos: return 0,0.0,False
    pts=sorted({q[1] for q in pos}|{q[2] for q in pos}); bad=False
    for X in pts+[50,150,r.uniform(60,140)]:
        if sum(q[3]*payoff(q,X) for q in pos)>vault+1e-9: bad=True
    return len(pos),sum(q[3] for q in pos),bad
for g in ("gross","net","none"):
    res=[trial(s,g) for s in range(6000)]
    print(f"  guard={g:5}: violations {sum(x[2] for x in res)} of 6000 | avg positions accepted {np.mean([x[0] for x in res]):.1f} | avg gross payout backed {np.mean([x[1] for x in res]):.0f}")
# ---- Part C: on-chain feasible ladder (strikes quantised to a 64-point grid, exposure kept as a 65-value array)
print("\nC) Ladder version: floors/caps snapped to a 64-point grid; check it matches the exact worst case")
K=64; grid=np.linspace(70,130,K+1); mism=0; worst_gap=0.0
rr=random.Random(8)
for t in range(3000):
    n=rr.randint(3,30); pos=[]; expo=np.zeros(K+1)
    for _ in range(n):
        side=rr.choice([1,-1]); i=rr.randint(0,K-2); j=rr.randint(i+1,K); U=rr.uniform(0.5,10); a,b=grid[i],grid[j]
        pos.append((side,a,b,U)); f=np.clip((grid-a)/(b-a),0,1); expo+=U*(f if side>0 else 1-f)
    ex=worst(pos); lad=expo.max(); worst_gap=max(worst_gap,abs(ex-lad)/max(ex,1e-9))
    if abs(ex-lad)>1e-7*max(ex,1): mism+=1
print(f"  3000 random books: mismatches {mism}, largest relative gap {worst_gap:.2e}. Per trade: add one clipped ramp to 65 values and take the max = about 130 array operations.")
