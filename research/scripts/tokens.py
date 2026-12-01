import sys, json, math, datetime, glob, os
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; WARM=336
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def run(name,path,H):
    rows=json.load(open(path)); ts=np.array([r[0] for r in rows]); c=np.array([r[4] for r in rows],dtype=float); n=len(c)
    span=(ts[-1]-ts[0])//3600+1; cover=n/span
    lr=np.diff(np.log(c)); ok=np.diff(ts)==3600; lrg=lr[ok]
    kurt=((lrg-lrg.mean())**4).mean()/lrg.var()**2
    cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    A=[];BAL=[];LON=[];Z=[]
    for i in range(WARM,n-H):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        m=(cs[i]-cs[i-WARM])/WARM; v=(cs2[i]-cs2[i-WARM])/WARM-m*m; sh=math.sqrt(max(v,1e-14))*math.sqrt(H)
        P0=c[i];XT=c[i+H]; cl=[];pl=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh);b=P0*exp(ck*sh); cl.append(unit(P0,a,b,sh)); pl.append(min(max((XT-a)/(b-a),0.0),1.0))
        cl=np.array(cl);pl=np.array(pl); cc=np.concatenate([cl,1-cl]); pp=np.concatenate([pl,1-pl]); okc=cc>=0.25
        if not okc.any(): continue
        r=np.where(okc,pp/np.where(cc>0,cc,1),np.nan)
        A.append(0.95*np.nanmean(r)+0.05*np.nanmax(r)); BAL.append(1-(1-0.015)*np.nanmean(r)); rl=r[:5]
        LON.append(1-0.95*np.nanmean(rl) if (~np.isnan(rl)).any() else np.nan); Z.append(math.log(XT/P0)/sh)
    Z=np.array(Z)
    be=max(1-1/np.mean(A),0)
    return dict(name=name,n=len(Z),days=span/24,cover=cover,vol=lrg.std()*100,kurt=kurt,bal=np.mean(BAL)*100,be=be*100,lon=np.nanmean(LON)*100,zsd=Z.std(),z3=np.mean(np.abs(Z)>3)*100,big=(lrg.min()*100,lrg.max()*100))
files=[("BTC",d+"/BTC-long.json"),("ETH",d+"/ETH-USD-long.json"),("SOL",d+"/SOL-long.json")]+[(os.path.basename(p)[4:-5],p) for p in sorted(glob.glob(d+"/tok-*.json"))]
H=int(sys.argv[2])
print(f"{H//24}-day expiry. cover = share of hours with a trade candle; zsd = std of standardised outcome (1.00 = volatility estimate is right); |z|>3 expected 0.27%")
print(f"{'token':8}{'entries':>8}{'days':>6}{'cover':>7}{'vol/h':>7}{'kurt':>6}{'worst hr':>10}{'balanced':>10}{'b/e fee@5%inf':>14}{'all-long':>9}{'zsd':>6}{'|z|>3':>7}")
res=[]
for nm,p in files:
    try:
        r=run(nm,p,H)
        if r["n"]<500: print(f"{nm:8} too little contiguous data ({r['n']} entries, coverage {r['cover']*100:.0f}%)"); continue
        res.append(r)
    except Exception as e: print(nm,"error",e)
for r in sorted(res,key=lambda r:r["be"]):
    print(f"{r['name']:8}{r['n']:8d}{r['days']:6.0f}{r['cover']*100:6.0f}%{r['vol']:6.2f}%{r['kurt']:6.0f}{r['big'][0]:+6.0f}%/{r['big'][1]:+.0f}%{r['bal']:9.2f}%{r['be']:12.1f}%{r['lon']:+9.1f}%{r['zsd']:6.2f}{r['z3']:6.2f}%")
