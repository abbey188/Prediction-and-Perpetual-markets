import sys, json, math, glob, os, itertools
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; STEP=6; WARM=2300; H=24; WINR=2160
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(F,a,b,s): return (call(F,a,s)-call(F,b,s))/(b-a)
def load(p):
    rows=json.load(open(p)); return {r[0]:r[4] for r in rows}
paths={"BTC":d+"/BTC-long.json","ETH":d+"/ETH-USD-long.json","SOL":d+"/SOL-long.json","LINK":d+"/LINK-USD-long.json","DOGE":d+"/DOGE-USD-long.json"}
for p in sorted(glob.glob(d+"/tok-*.json")):
    nm=os.path.basename(p)[4:-5]
    if nm in ("MSOL","JITOSOL","RAY","KMNO","MPLX","HNT","IO","GRT"): continue
    paths[nm]=p
D={k:load(v) for k,v in paths.items()}
SOLTOK=["SOL","BONK","WIF","JTO","PYTH","ORCA","RENDER","W","DRIFT","PENGU","TRUMP","FARTCOIN","POPCAT","PNUT"]
EST=["14d","30d","mean(7,14,30)","max(7,14,30)","half(14d,max)"]
def analyse(ts,c):
    n=len(c); lr=np.diff(np.log(c)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    def sd(i,w): m=(cs[i]-cs[i-w])/w; return math.sqrt(max((cs2[i]-cs2[i-w])/w-m*m,1e-14))
    lc=np.log(c); x=np.full(n,0.0); y=np.full(n,0.0); ok=np.zeros(n)
    x[24:]=lc[24:]-lc[:-24]; y[:-24]=lc[24:]-lc[:-24]; ok[24:n-24]=1
    cx=np.concatenate([[0],np.cumsum(x*ok)]); cy=np.concatenate([[0],np.cumsum(y*ok)]); cxy=np.concatenate([[0],np.cumsum(x*y*ok)]); cxx=np.concatenate([[0],np.cumsum(x*x*ok)]); cn=np.concatenate([[0],np.cumsum(ok)])
    Z={e:[] for e in EST}; E0={k:[] for k in ("rand","mom","rev")}; E1={k:[] for k in ("rand","mom","rev")}; betas=[]
    for i in range(WARM,n-H,STEP):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        s7,s14,s30=sd(i,168),sd(i,336),sd(i,720); smax=max(s7,s14,s30)
        est={"14d":s14,"30d":s30,"mean(7,14,30)":(s7+s14+s30)/3,"max(7,14,30)":smax,"half(14d,max)":0.5*(s14+smax)}
        P0=c[i]; XT=c[i+H]; zr=log(XT/P0)
        for e in EST: Z[e].append(zr/(est[e]*sqrt(H)))
        lo=i-WINR; hi=i-24   # regression window: pairs (x_t, y_t) with t+24<=i
        N=cn[hi+1]-cn[lo]; mx=(cx[hi+1]-cx[lo])/N; my=(cy[hi+1]-cy[lo])/N; vx=(cxx[hi+1]-cxx[lo])/N-mx*mx; cv=(cxy[hi+1]-cxy[lo])/N-mx*my
        beta=min(max(cv/vx,-0.5),0.5)*0.5 if vx>0 else 0.0; betas.append(beta)
        m24=lc[i]-lc[i-24]; F=P0*exp(beta*m24)
        sh=est["half(14d,max)"]*sqrt(H); a=P0*exp(-sh); b=P0*exp(sh); fT=min(max((XT-a)/(b-a),0.0),1.0)
        for tag,Fv,E in (("base",P0,E0),("adj",F,E1)):
            cl=unit(Fv,a,b,sh)
            if not(0.25<=cl<=0.75): break
            el=fT/cl-1; es=(1-fT)/(1-cl)-1
            E["rand"].append((el+es)/2); E["mom"].append(el if m24>0 else es); E["rev"].append(es if m24>0 else el)
        else: continue
        for E in (E0,E1):
            for k in E:
                if len(E[k])>0 and len(E[k])%1==0: pass
    return {"n":len(Z["14d"]),"z":{e:np.std(Z[e]) for e in EST},"base":{k:np.mean(v)*100 for k,v in E0.items() if v},"adj":{k:np.mean(v)*100 for k,v in E1.items() if v},"beta":np.mean(betas) if betas else float('nan')}
res={}
for nm in D:
    ts=np.array(sorted(D[nm])); c=np.array([D[nm][t] for t in ts]); r=analyse(ts,c)
    if r["n"]>500: res[("single",nm)]=r
for a,b in itertools.combinations(SOLTOK,2):
    common=sorted(set(D[a])&set(D[b]))
    if len(common)<3500: continue
    ts=np.array(common); c=np.array([D[a][t]/D[b][t] for t in common]); r=analyse(ts,c)
    if r["n"]>500: res[("pair",f"{a}/{b}")]=r
MEME=["BONK","WIF","PENGU","FARTCOIN","POPCAT","PNUT"]
common=sorted(set.intersection(*[set(D[t]) for t in MEME+["SOL"]])); ts=np.array(common)
logs=np.array([np.log(np.array([D[t][x] for x in common])) for t in MEME]); idx=np.exp((logs-logs[:,0:1]).mean(axis=0))*100; sol=np.array([D["SOL"][x] for x in common])
res[("basket","MEME6/USD")]=analyse(ts,idx); res[("basket","MEME6/SOL")]=analyse(ts,idx/sol*100)
print("A) Volatility estimator calibration: std of realised standardised outcome (1.00 = right); share of series within 0.9-1.1")
for kind in ("single","pair","basket"):
    keys=[k for k in res if k[0]==kind]; print(f"  {kind} ({len(keys)} series)")
    for e in EST:
        v=np.array([res[k]["z"][e] for k in keys]); print(f"    {e:15} mean {v.mean():.3f}  within 0.9-1.1: {np.mean((v>0.9)&(v<1.1))*100:3.0f}%  range {v.min():.2f}-{v.max():.2f}")
print("\nB) Does a performance-aware price (shift the centre by beta x trailing 24h move, beta estimated on the previous 90 days, halved, clipped to +/-0.25) remove the public-information edge? Trader edge per $ premium, fee 0, price off half(14d,max) volatility")
for kind in ("single","pair","basket"):
    keys=[k for k in res if k[0]==kind and res[k]["adj"]]
    print(f"  {kind} ({len(keys)} series)   strategy   plain price   performance-aware   series with |edge|>2% plain -> aware")
    for st in ("rand","mom","rev"):
        b=np.array([res[k]["base"][st] for k in keys]); a=np.array([res[k]["adj"][st] for k in keys])
        print(f"               {st:8} {b.mean():+9.2f}% {a.mean():+16.2f}%      {np.sum(np.abs(b)>2):3d} -> {np.sum(np.abs(a)>2):3d}")
bs=np.array([res[k]["beta"] for k in res if k[0]=="pair"]); print(f"\n  average estimated beta (24h reversal) across pairs: {bs.mean():+.3f}; singles: {np.mean([res[k]['beta'] for k in res if k[0]=='single']):+.3f}; basket: "+", ".join(f"{k[1]} {res[k]['beta']:+.3f}" for k in res if k[0]=='basket'))
