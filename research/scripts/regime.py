import json, sys, math, datetime
import numpy as np
from math import erf, sqrt, log, exp
data_dir=sys.argv[1]; WARM=336
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def load(path):
    rows=json.load(open(path)); ts=np.array([r[0] for r in rows]); c=np.array([r[4] for r in rows],dtype=float)
    # keep only the contiguous hourly grid
    return ts,c
def analyse(name,path,H):
    ts,c=load(path); lr=np.diff(np.log(c)); n=len(c)
    cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    ENT=[]
    for i in range(WARM,n-H):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue    # skip data gaps
        m=(cs[i]-cs[i-WARM])/WARM; v=(cs2[i]-cs2[i-WARM])/WARM-m*m; sh=math.sqrt(max(v,1e-12))*math.sqrt(H)
        P0=c[i];XT=c[i+H]; cl=[];pl=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh);b=P0*exp(ck*sh); cl.append(unit(P0,a,b,sh)); pl.append(min(max((XT-a)/(b-a),0.0),1.0))
        cl=np.array(cl);pl=np.array(pl)
        cc=np.concatenate([cl,1-cl]); pp=np.concatenate([pl,1-pl]); ok=cc>=0.25
        r=np.where(ok,pp/np.where(cc>0,cc,1),np.nan)
        rbar=np.nanmean(r) if ok.any() else np.nan; rmax=np.nanmax(r) if ok.any() else np.nan
        rl=r[:5]; rlong=np.nanmean(rl) if (~np.isnan(rl)).any() else np.nan
        d=datetime.datetime.fromtimestamp(ts[i],datetime.UTC)
        ENT.append((d.year,(d.month-1)//3,rbar,rmax,rlong))
    E=np.array(ENT,dtype=float)
    # quarter returns and class
    qkey={}
    for k in range(len(ts)):
        d=datetime.datetime.fromtimestamp(ts[k],datetime.UTC); qkey.setdefault((d.year,(d.month-1)//3),[]).append(c[k])
    qret={q:v[-1]/v[0]-1 for q,v in qkey.items() if len(v)>1000}
    def cls(y,q):
        r=qret.get((int(y),int(q)))
        return None if r is None else ("bull" if r>0.2 else "bear" if r<-0.2 else "sideways")
    cl=np.array([cls(y,q) or "na" for y,q,_,_,_ in E])
    print(f"\n######## {name} {H//24}d  {len(E)} hourly entries, {datetime.datetime.fromtimestamp(ts[0],datetime.UTC).date()} to {datetime.datetime.fromtimestamp(ts[-1],datetime.UTC).date()}")
    print("  regime     quarters  balanced pool P&L (fee 1.5%) | break-even fee at 5% informed flow | all-long flow pool P&L (fee 5%)")
    for label in ("bull","sideways","bear","ALL"):
        m=(cl==label) if label!="ALL" else (cl!="na")
        if m.sum()==0: continue
        nq=len({(y,q) for y,q in E[m][:,:2]})
        bal=np.nanmean(1-(1-0.015)*E[m][:,2])
        A=np.nanmean(0.95*E[m][:,2]+0.05*E[m][:,3]); be=max(1-1/A,0)
        lon=np.nanmean(1-(1-0.05)*E[m][:,4])
        print(f"  {label:<9} {nq:4d}      {bal*100:6.2f}%                       | {be*100:5.1f}%                              | {lon*100:+6.1f}%")
    print("  all-long flow pool P&L by year (fee 5%): "+"  ".join(f"{int(y)}:{np.nanmean(1-0.95*E[E[:,0]==y][:,4])*100:+.0f}%" for y in sorted(set(E[:,0]))))
    print("  balanced pool P&L by year (fee 1.5%):    "+"  ".join(f"{int(y)}:{np.nanmean(1-0.985*E[E[:,0]==y][:,2])*100:+.1f}%" for y in sorted(set(E[:,0]))))
for name,path in [("SOL-USD",f"{data_dir}/SOL-long.json"),("BTC-USD",f"{data_dir}/BTC-long.json")]:
    for H in (168,24): analyse(name,path,H)
