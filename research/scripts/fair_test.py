import sys, json, math, glob, os, itertools
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; STEP=6; WARM=720
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def load(p):
    rows=json.load(open(p)); return {r[0]:r[4] for r in rows}
paths={"BTC":d+"/BTC-long.json","ETH":d+"/ETH-USD-long.json","SOL":d+"/SOL-long.json","LINK":d+"/LINK-USD-long.json","DOGE":d+"/DOGE-USD-long.json"}
for p in sorted(glob.glob(d+"/tok-*.json")):
    nm=os.path.basename(p)[4:-5]
    if nm in ("MSOL","JITOSOL","RAY","KMNO","MPLX","HNT","IO","GRT"): continue
    paths[nm]=p
D={k:load(v) for k,v in paths.items()}
SOLTOK=["SOL","BONK","WIF","JTO","PYTH","ORCA","RENDER","W","DRIFT","PENGU","TRUMP","FARTCOIN","POPCAT","PNUT"]
def rolling(lr):
    cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    def sd(i,w): m=(cs[i]-cs[i-w])/w; return math.sqrt(max((cs2[i]-cs2[i-w])/w-m*m,1e-14))
    return sd,cs
def analyse(ts,c,H=24,comp=None):
    """returns dict of per-series stats. comp=(lrA,lrB) enables the component-volatility estimator for ratio series"""
    lr=np.diff(np.log(c)); sd,cs=rolling(lr); n=len(c)
    if comp is not None:
        la,lb=comp; sda,_=rolling(la); sdb,_=rolling(lb); cab=np.concatenate([[0],np.cumsum(la*lb)]); csa=np.concatenate([[0],np.cumsum(la)]); csb=np.concatenate([[0],np.cumsum(lb)])
    edges={k:[] for k in ("rand","mom24","rev24","mom168","rev168")}; wins=[];big=[];ret=[]; Z={"direct14":[],"max":[],"comp":[]}
    for i in range(WARM,n-H,STEP):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        s14=sd(i,336); smax=max(sd(i,168),s14,sd(i,720)); P0=c[i]; XT=c[i+H]; zr=log(XT/P0)
        Z["direct14"].append(zr/(s14*sqrt(H))); Z["max"].append(zr/(smax*sqrt(H)))
        if comp is not None:
            w=336; ma=(csa[i]-csa[i-w])/w; mb=(csb[i]-csb[i-w])/w; cov=(cab[i]-cab[i-w])/w-ma*mb; va=sda(i,336)**2; vb=sdb(i,336)**2
            v=max(va+vb-2*cov,1e-14); Z["comp"].append(zr/(math.sqrt(v)*sqrt(H)))
        sh=smax*sqrt(H); a=P0*exp(-sh); b=P0*exp(sh); cl=unit(P0,a,b,sh); f=min(max((XT-a)/(b-a),0.0),1.0)
        if not(0.25<=cl<=0.75): continue
        el=f/cl-1; es=(1-f)/(1-cl)-1
        edges["rand"].append((el+es)/2)
        m24=log(P0/c[i-24]); m168=log(P0/c[i-168])
        edges["mom24"].append(el if m24>0 else es); edges["rev24"].append(es if m24>0 else el)
        edges["mom168"].append(el if m168>0 else es); edges["rev168"].append(es if m168>0 else el)
        for U,pay in ((0.95/cl,f),(0.95/(1-cl),1-f)):
            r=U*pay-1; ret.append(r)
    ret=np.array(ret)
    out={"n":len(edges["rand"])}
    for k,v in edges.items():
        v=np.array(v); out[k]=v.mean()*100 if len(v) else float('nan')
        sub=v[::4]; out[k+"_t"]=(sub.mean()/(sub.std(ddof=1)/math.sqrt(len(sub)))) if len(sub)>30 else float('nan')
    out["win"]=np.mean(ret>=0)*100; out["lose90"]=np.mean(ret<=-0.9)*100; out["med"]=np.median(ret)*100; out["p5"]=np.percentile(ret,5)*100
    for k in Z: out["z_"+k]=np.std(Z[k]) if Z[k] else float('nan')
    return out
res={}
# singles
for nm in D:
    ts=np.array(sorted(D[nm])); c=np.array([D[nm][t] for t in ts]); r=analyse(ts,c)
    if r["n"]>500: res[("single",nm)]=r
# pairs among Solana-ecosystem tokens
for a,b in itertools.combinations(SOLTOK,2):
    common=sorted(set(D[a])&set(D[b]))
    if len(common)<2500: continue
    ts=np.array(common); ca=np.array([D[a][t] for t in common]); cb=np.array([D[b][t] for t in common])
    # use contiguity-safe log returns
    la=np.diff(np.log(ca)); lb=np.diff(np.log(cb)); c=ca/cb
    r=analyse(ts,c,comp=(la,lb))
    if r["n"]>500: res[("pair",f"{a}/{b}")]=r
# basket of Solana memecoins vs SOL and vs USD
MEME=["BONK","WIF","PENGU","FARTCOIN","POPCAT","PNUT"]
common=sorted(set.intersection(*[set(D[t]) for t in MEME+["SOL"]]))
ts=np.array(common); logs=np.array([np.log(np.array([D[t][x] for x in common])) for t in MEME]); idx=np.exp((logs-logs[:,0:1]).mean(axis=0)); sol=np.array([D["SOL"][x] for x in common])
res[("basket","MEME6/USD")]=analyse(ts,idx*100)
la=np.diff(np.log(idx)); lb=np.diff(np.log(sol)); res[("basket","MEME6/SOL")]=analyse(ts,idx/sol*100,comp=(la,lb))
print("SECTION 1: can a trader beat the pool with public information? Edge = mean trader return per $ of premium, fee 0, pool prices off max(7,14,30)-day vol, 1-day position, +/-1 sd range. >0 means the pool is being beaten.")
for kind in ("single","pair","basket"):
    keys=[k for k in res if k[0]==kind]; 
    if not keys: continue
    print(f"\n{kind}: {len(keys)} series")
    print(f"  {'strategy':22}{'mean edge':>10}{'series >0':>11}{'|t|>2 (+/-)':>14}{'across-series t':>17}")
    for st,lab in (("rand","random side"),("mom24","24h momentum"),("rev24","24h reversal"),("mom168","7d momentum"),("rev168","7d reversal")):
        v=np.array([res[k][st] for k in keys]); t=np.array([res[k][st+"_t"] for k in keys])
        tt=v.mean()/(v.std(ddof=1)/math.sqrt(len(v))) if len(v)>2 else float('nan')
        print(f"  {lab:22}{v.mean():9.2f}%{np.sum(v>0):6d}/{len(v):<4d}{np.sum(t>2):6d}/{np.sum(t<-2):<5d}{tt:17.1f}")
print("\nSECTION 2: is the volatility estimate right? std of realised standardised outcome (1.00 = right)")
for kind in ("single","pair","basket"):
    keys=[k for k in res if k[0]==kind]; 
    for est in ("direct14","max","comp"):
        v=np.array([res[k]["z_"+est] for k in keys]); v=v[~np.isnan(v)]
        if len(v)==0: continue
        print(f"  {kind:7} {est:9}: mean {v.mean():.2f}  within 0.9-1.1: {np.mean((v>0.9)&(v<1.1))*100:3.0f}%  worst {v.min():.2f}/{v.max():.2f}  (n={len(v)})")
print("\nSECTION 3: what the user experiences at a 5% fee, random 50/50 range positions (win = payout at least the stake)")
for kind in ("single","pair","basket"):
    keys=[k for k in res if k[0]==kind]
    print(f"  {kind:7} win rate {np.mean([res[k]['win'] for k in keys]):4.1f}%   lose >90% of stake {np.mean([res[k]['lose90'] for k in keys]):4.1f}%   median return {np.mean([res[k]['med'] for k in keys]):+5.1f}%   5th-percentile return {np.mean([res[k]['p5'] for k in keys]):+6.1f}%")
print("\nworst and best pairs by 24h reversal / momentum edge (fee 0), for the record:")
pr=[(k[1],res[k]) for k in res if k[0]=="pair"]
for lab,st in (("reversal","rev24"),("momentum","mom24")):
    pr.sort(key=lambda x:-x[1][st]); print(f"  {lab}: top "+", ".join(f"{n} {r[st]:+.1f}%" for n,r in pr[:3])+" | bottom "+", ".join(f"{n} {r[st]:+.1f}%" for n,r in pr[-2:]))
print("basket:",{k[1]:{s:round(res[k][s],2) for s in ("rand","mom24","rev24","z_max")} for k in res if k[0]=="basket"})
