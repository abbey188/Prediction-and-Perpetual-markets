import json, sys, math
import numpy as np
from math import erf, sqrt, log, exp
data_dir=sys.argv[1]; WARM=336
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
QS=[0.0,0.02,0.05,0.10]; FEES=np.arange(0.0,0.3001,0.005)
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def build(name,H):
    rows=json.load(open(f"{data_dir}/{name}.json")); close=np.array([r[4] for r in rows]); lr=np.diff(np.log(close))
    E=[]
    for i in range(WARM,len(close)-H):
        sh=lr[i-WARM:i].std()*math.sqrt(H); P0=close[i]; XT=close[i+H]
        cl=[];pl=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh); b=P0*exp(ck*sh)
            cl.append(unit(P0,a,b,sh)); pl.append(min(max((XT-a)/(b-a),0.0),1.0))
        cl=np.array(cl);pl=np.array(pl)
        E.append((i,i//24,np.concatenate([cl,1-cl]),np.concatenate([pl,1-pl])))  # first 5 long, last 5 short
    return E,close
def pnl(c,p,fee,M,sel,q):
    ok=np.where(c>=(1.0/M if M else 0))[0]
    ok=ok[np.isin(ok,sel)]
    if len(ok)==0: return None
    r=p[ok]/c[ok]
    rnd=1-(1-fee)*r.mean(); hind=1-(1-fee)*r.max()
    return (1-q)*rnd+q*hind
def series(E,fee,M,sel,q):
    out=[];days=[]
    for i,d,c,p in E:
        v=pnl(c,p,fee,M,sel,q)
        if v is not None: out.append(v);days.append(d)
    return np.array(out),np.array(days)
BAL=np.arange(10); LONG=np.arange(5)
for name in ["SOL-USD","BTC-USD"]:
    for H,hl in [(24,"1d"),(168,"7d")]:
        E,close=build(name,H)
        print(f"\n########## {name} {hl}")
        print("  A) BALANCED flow (long and short bets equally likely), cap 4x. Break-even fee by informed share 0/2/5/10%:")
        cells=[]
        for q in QS:
            be=None
            for f in FEES:
                s,_=series(E,f,4,BAL,q)
                if s.mean()>=0: be=f;break
            cells.append(">30%" if be is None else f"{be*100:.1f}%")
        print("     "+"   ".join(cells))
        for fee,q in [(0.015,0.0),(0.05,0.05)]:
            s,d=series(E,fee,4,BAL,q); sub=s[::H]; se=sub.std(ddof=1)/math.sqrt(len(sub))
            dm={}
            for dd,v in zip(d,s): dm.setdefault(dd,[]).append(v)
            dm=np.array([np.mean(v) for v in dm.values()])
            print(f"     fee {fee*100:.1f}% informed {q*100:.0f}%: mean {s.mean()*100:5.1f}% (nonoverlap {sub.mean()*100:5.1f} ± {se*100:4.1f}); pool loses {np.mean(s<0)*100:3.0f}% of entries; p5 {np.percentile(s,5)*100:6.1f}%; worst day {dm.min()*100:6.1f}%")
        print("  B) ONE-SIDED flow (everyone bets long), by quarter, fee 5%, cap 4x:")
        n=len(E); qlen=n//4
        for k in range(4):
            seg=E[k*qlen:(k+1)*qlen]
            s,_=series(seg,0.05,4,LONG,0.0)
            i0=seg[0][0]; i1=seg[-1][0]
            ret=close[i1]/close[i0]-1
            print(f"     quarter {k+1}: asset {ret*100:+6.1f}%   pool P&L per $ staked {s.mean()*100:+6.1f}%")
        s,_=series(E,0.05,4,LONG,0.0)
        print(f"     whole year, all-long flow: pool {s.mean()*100:+.1f}%  (asset {(close[-1]/close[0]-1)*100:+.0f}%)")
