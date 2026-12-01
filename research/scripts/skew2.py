import sys, json, math
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; WARM=336
rows=json.load(open(d+"/SOL-USD.json")); c=np.array([r[4] for r in rows],float); n=len(c); lr=np.diff(np.log(c))
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def V(S,a,b,s,side): u=unit(S,a,b,s); return u if side>0 else 1-u
def run(H,flow,method,param,fee=0.05,seed=5):
    rng=np.random.default_rng(seed); L0,eps=flow; open_=[]; res=[]; idx=list(range(WARM,n-H,3)); nq=len(idx)
    for pos_i,i in enumerate(idx):
        keep=[]
        for p in open_:
            if p["exp"]<=i:
                pay=min(max((c[p["exp"]]-p["a"])/(p["b"]-p["a"]),0.0),1.0); pay=pay if p["side"]>0 else 1-pay
                res.append((p["q"],1-p["U"]*pay))
            else: keep.append(p)
        open_=keep; sg=lr[i-WARM:i].std(); S=c[i]; sH=sg*sqrt(H)
        nl=sum(1 for p in open_ if p["side"]>0); ns=len(open_)-nl; net=(nl-ns)/max(1,len(open_))
        side=1 if rng.random()<min(max(L0-eps*net,0),1) else -1; fk,ck=RANGES[rng.integers(0,5)]
        a=S*exp(fk*sH); b=S*exp(ck*sH); cb=V(S,a,b,sH,side)
        if cb<0.25: continue
        if method=="adhoc": cp=cb*max(1+param*net*side,0.5)
        elif method=="theory" and param>0:
            h=0.01; E=0.0
            for p in open_:
                tau=p["exp"]-i; st=sg*sqrt(tau); E-=p["U"]*(V(S*exp(h),p["a"],p["b"],st,p["side"])-V(S*exp(-h),p["a"],p["b"],st,p["side"]))/(2*h)
            dc=(V(S*exp(h),a,b,sH,side)-V(S*exp(-h),a,b,sH,side))/(2*h); U0=(1-fee)/cb
            pi=param*sg*sg*H*(-E*dc+0.5*U0*dc*dc); cp=min(max(cb+pi,0.5*cb),2*cb)
        else: cp=cb
        if cp<0.25: continue
        open_.append({"side":side,"a":a,"b":b,"exp":i+H,"U":(1-fee)/cp,"q":min(3,pos_i*4//nq)})
    q=[np.mean([r for qq,r in res if qq==k])*100 for k in range(4)]; return q,np.mean([r for _,r in res])*100
FLOWS=[("all long, no response",(1.0,0.0)),("80% long, flow responds",(0.8,0.6))]
CONF=[("none","theory",0)]+[(f"ad hoc k={k}","adhoc",k) for k in (0.2,0.5,1.0)]+[(f"theory g={g}","theory",g) for g in (0.3,1,3,10)]
for H,hl in ((24,"1-day"),(168,"7-day")):
    for fl,fp in FLOWS:
        print(f"\nSOL {hl}, {fl}, fee 5%: pool P&L per $ staked by quarter, swing (best-worst), overall mean")
        for lab,m,p in CONF:
            q,mean=run(H,fp,m,p)
            print(f"  {lab:14} Q1 {q[0]:+6.1f} Q2 {q[1]:+6.1f} Q3 {q[2]:+6.1f} Q4 {q[3]:+6.1f} | swing {max(q)-min(q):5.1f} | mean {mean:+6.1f}")
