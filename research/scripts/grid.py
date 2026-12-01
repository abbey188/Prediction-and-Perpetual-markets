import json, sys, math
import numpy as np
from math import erf, sqrt, log, exp
data_dir = sys.argv[1]
WARM = 336
RANGES = [(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
LOADS = [1.0,1.1,1.2,1.3]
QS = [0.0,0.02,0.05,0.10]
FEES = np.arange(0.0,0.2501,0.005)
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def build(name,H):
    rows=json.load(open(f"{data_dir}/{name}.json"))
    close=np.array([r[4] for r in rows]); lr=np.diff(np.log(close))
    E=[]  # per entry: day, c[load][range], pay[range]
    for i in range(WARM,len(close)-H):
        sh=lr[i-WARM:i].std()*math.sqrt(H); P0=close[i]; XT=close[i+H]
        pay=[];cs=[[] for _ in LOADS]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh); b=P0*exp(ck*sh)
            pay.append(min(max((XT-a)/(b-a),0.0),1.0))
            for li,L in enumerate(LOADS): cs[li].append(unit(P0,a,b,sh*L))
        E.append((i//24,np.array(cs),np.array(pay)))
    return E
def pool(E,li,fee,q,M):
    # returns per-entry pool pnl per $1 stake and collateral per $1 stake
    pn=[];col=[];days=[]
    for d,cs,pay in E:
        c=cs[li]
        ok=np.where(c>=1.0/M)[0] if M else np.arange(len(c))
        if len(ok)==0: continue
        c=c[ok];p=pay[ok]
        ratio=p/c
        rnd=1-(1-fee)*ratio.mean()
        hind=1-(1-fee)*ratio.max()
        pn.append((1-q)*rnd+q*hind)
        col.append(((1-fee)/c).mean()); days.append(d)
    return np.array(pn),np.array(col),np.array(days)
out=[]
for name in ["SOL-USD","BTC-USD"]:
    for H,hl in [(24,"1d"),(168,"7d")]:
        E=build(name,H)
        print(f"\n##### {name} {hl}: break-even fee (smallest fee with mean pool P&L >= 0), by vol loading (rows) and informed share (cols 0/2/5/10%)")
        for M in (None,4):
            print(f"  max payout multiple: {'none' if M is None else str(M)+'x'}")
            for li,L in enumerate(LOADS):
                cells=[]
                for q in QS:
                    be=None
                    for f in FEES:
                        pn,_,_=pool(E,li,f,q,M)
                        if pn.mean()>=0: be=f;break
                    cells.append("  >25%" if be is None else f"{be*100:5.1f}%")
                print(f"    load {L:.1f}: "+"  ".join(cells))
        # detail for a candidate config
        for (li,fee,q,M) in [(2,0.05,0.05,4),(2,0.08,0.10,4),(0,0.015,0.0,None)]:
            pn,col,days=pool(E,li,fee,q,M)
            sub=pn[::H]; se=sub.std(ddof=1)/math.sqrt(len(sub))
            dm={}
            for d,v in zip(days,pn): dm.setdefault(d,[]).append(v)
            dm=np.array([np.mean(v) for v in dm.values()])
            ret_col=(pn*1.0).mean()/col.mean()
            apr=ret_col*(8760/H)
            print(f"  cfg load={LOADS[li]} fee={fee*100:.1f}% informed={q*100:.0f}% cap={M}: mean {pn.mean()*100:5.1f}% (nonoverlap {sub.mean()*100:5.1f} ± {se*100:4.1f}) | pool loses {np.mean(pn<0)*100:4.0f}% of entries | worst entry {pn.min()*100:6.1f}% | worst day {dm.min()*100:6.1f}% | collateral/stake {col.mean():4.1f}x | yield on locked collateral (upper bound) {apr*100:6.0f}% a yr")
