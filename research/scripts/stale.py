import json, sys, math
import numpy as np
from math import erf, sqrt, log, exp
data_dir=sys.argv[1]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
rows=json.load(open(f"{data_dir}/SOL-1m.json")); c=np.array([r[4] for r in rows]); n=len(c)
hourly=c[::60]; hv=np.diff(np.log(hourly))[-336:].std()      # trailing 14d hourly vol (latest 14 days)
RANGES=[(-1,1),(0,2),(-2,0)]
for H,hl in [(24,"1d"),(168,"7d")]:
    s=hv*math.sqrt(H); print(f"\n== SOL {hl} product, horizon sd {s*100:.1f}%  (latest 14d hourly vol {hv*100:.2f}%/h)")
    out={}
    for D in (1,5,15,60):
        edges=[]
        for t in range(n-20000,n,3):   # ~14 days of minutes
            P_stale=c[t-D]; P_now=c[t]
            for fk,ck in RANGES:
                a=P_stale*exp(fk*s); b=P_stale*exp(ck*s)
                cs=unit(P_stale,a,b,s); cn=unit(P_now,a,b,s)
                if cn>cs: edges.append((cn-cs)/cs)            # buy the long bet cheaply
                else: edges.append((cs-cn)/(1-cs))            # buy the short bet cheaply
        e=np.array(edges); out[D]=e.mean()
        print(f"  quote {D:3d} min stale: informed edge per $ staked  mean {e.mean()*100:5.2f}%  p95 {np.percentile(e,95)*100:5.2f}%")
    # sqrt-time scaling check and extrapolation to seconds
    ratio=out[60]/out[1]; print(f"  edge(60m)/edge(1m) = {ratio:.1f}  (a square-root law predicts {math.sqrt(60):.1f})")
    for sec in (0.4,2,10,30): print(f"  extrapolated edge at {sec:4.1f} s stale: {out[1]*math.sqrt(sec/60)*100:5.3f}% per $ staked")
