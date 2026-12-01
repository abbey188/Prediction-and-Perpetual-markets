import json, sys, math
import numpy as np
from math import erf, sqrt, log, exp
data_dir=sys.argv[1]; WARM=336
rng=np.random.default_rng(11)
Z=np.linspace(-6,6,1201); DZ=Z[1]-Z[0]; SQ2PI=math.sqrt(2*math.pi)
K=1.0; SMIN=0.35; B=K/math.sqrt(SMIN*math.sqrt(math.pi))   # backing from sigma >= k^2/(b^2 sqrt(pi))
def gauss(mu,sig): return np.exp(-0.5*((Z-mu)/sig)**2)/(sig*SQ2PI)
def f_of(mu,sig): return K*math.sqrt(2*sig*math.sqrt(math.pi))*gauss(mu,sig)   # lambda = k*sqrt(2 sigma sqrt(pi))
F0=f_of(0.0,1.0)
assert f_of(0,SMIN).max()<=B+1e-9
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,Kk,s):
    d1=(log(P0/Kk)+0.5*s*s)/s; return P0*Phi(d1)-Kk*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def entries(name,H):
    rows=json.load(open(f"{data_dir}/{name}.json")); close=np.array([r[4] for r in rows]); lr=np.diff(np.log(close)); out=[]
    for i in range(WARM,len(close)-H):
        s=lr[i-WARM:i].std()*math.sqrt(H); out.append((s,close[i],close[i+H],math.log(close[i+H]/close[i])/s))
    return out
def traders(zT,q,rho,n=5):
    T=[]
    for _ in range(n):
        if rng.random()<q:
            sg=rho*zT+math.sqrt(1-rho**2)*rng.normal(); T.append(("inf",rho*sg,max(math.sqrt(1-rho**2),SMIN)))
        else:
            T.append(("noise",rng.normal(0,0.7),max(rng.uniform(0.5,1.2),SMIN)))
    return T
def paradigm(zT,T,fee):
    f=F0; lp=0.0; pt={"inf":[0.0,0.0],"noise":[0.0,0.0]}
    idx=min(max(int(round((zT+6)/DZ)),0),len(Z)-1)
    for typ,mu,sig in T:
        g=f_of(mu,sig); qv=g-f; C=max(-qv.min(),1e-9); pnl=qv[idx]
        lp+=-pnl+fee*C; pt[typ][0]+=pnl; pt[typ][1]+=C; f=g
    ls=lambda m,s:-0.5*((zT-m)/s)**2-math.log(s*SQ2PI)
    return lp/B,pt,ls(T[-1][1],T[-1][2])-ls(0.0,1.0)
def priced(s,P0,XT,T,fee):
    rs=[];cs=[]
    for typ,mu,sig in T:
        a=P0*exp(s*(mu-sig)); b=P0*exp(s*(mu+sig)); cl=unit(P0,a,b,s); pl=min(max((XT-a)/(b-a),0.0),1.0)
        c,p=(cl,pl) if mu>0 else (1-cl,1-pl)
        if c<0.25: continue
        rs.append(1-(1-fee)*p/c); cs.append(c/(1-fee)-p)   # return on stake, return on max payout (collateral)
    return (np.mean(rs),np.mean(cs)) if rs else (0.0,0.0)
def stats(x,H):
    x=np.array(x); sub=x[::H]; se=sub.std(ddof=1)/math.sqrt(len(sub))
    return f"mean {x.mean()*100:6.1f}% (±{se*100:4.1f})  loses {np.mean(x<0)*100:3.0f}%  p5 {np.percentile(x,5)*100:7.1f}%"
SCEN=[(0.0,0.3),(0.10,0.3),(0.25,0.3),(0.10,0.6),(0.25,0.6)]
for name,H in [("SOL-USD",24),("SOL-USD",168),("BTC-USD",168)]:
    E=entries(name,H); print(f"\n######## {name} {H//24}d  ({len(E)} hourly entries, 5 traders each)")
    for q,rho in SCEN:
        for fee in (0.0,0.03):
            P=[];Pd=[];PR=[];PC=[];ig=[];nz=[]
            for s,P0,XT,zT in E:
                T=traders(zT,q,rho)
                lp,pt,pdisc=paradigm(zT,T,fee); P.append(lp); Pd.append(pdisc)
                r,c=priced(s,P0,XT,T,fee); PR.append(r); PC.append(c)
                if pt["inf"][1]>0: ig.append(pt["inf"][0]/pt["inf"][1])
                if pt["noise"][1]>0: nz.append(pt["noise"][0]/pt["noise"][1])
            tag=f"informed {int(q*100):2d}% rho={rho} fee {fee*100:.0f}%"
            print(f" {tag}")
            print(f"    Paradigm pool, LP return on backing b : {stats(P,H)} | worst {min(P)*100:6.1f}% | log-score gain of final vs initial belief {np.mean(Pd):+.2f}")
            print(f"       trader profit/collateral: informed {np.mean(ig)*100 if ig else float('nan'):6.1f}%  noise {np.mean(nz)*100:6.1f}%")
            print(f"    Our priced pool, belief->range bet, LP return on max payout: {stats(PC,H)}")
