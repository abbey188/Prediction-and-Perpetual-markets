import sys, json, math, glob, os, itertools
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; STEP=12; WARM=2300; H=24; GW=1440
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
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
def prices(P0,XT,sh):
    R=[]
    for fk,ck in RANGES:
        a=P0*exp(fk*sh); b=P0*exp(ck*sh); cl=unit(P0,a,b,sh); f=min(max((XT-a)/(b-a),0.0),1.0)
        for pr,py in ((cl,f),(1-cl,1-f)):
            if pr>=0.25: R.append(py/pr)
    R=np.array(R); return (R.mean(),R.max()) if len(R) else (np.nan,np.nan)
def series(ts,c):
    n=len(c); lr=np.diff(np.log(c)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    def sd(i,w): m=(cs[i]-cs[i-w])/w; return math.sqrt(max((cs2[i]-cs2[i-w])/w-m*m,1e-14))
    E=[]
    for i in range(WARM,n-H,STEP):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        s=max(sd(i,168),sd(i,336),sd(i,720))*sqrt(H); P0=c[i]; XT=c[i+H]; m24=log(P0/c[i-24])
        a=P0*exp(-s); b=P0*exp(s); cl=unit(P0,a,b,s); f=min(max((XT-a)/(b-a),0.0),1.0)
        rev=(((1-f)/(1-cl)-1) if m24>0 else (f/cl-1)) if 0.25<=cl<=0.75 else np.nan
        E.append((ts[i],P0,XT,s,log(XT/P0)/s,rev))
    return E
def evaluate(E):
    ts=np.array([e[0] for e in E]); z=np.array([e[4] for e in E]); out=[]
    base=[];adj=[];balb=[];bala=[];state=[];rev=[]; kk=[]
    for j,e in enumerate(E):
        lo=np.searchsorted(ts,e[0]-GW*3600); hi=np.searchsorted(ts,e[0]-H*3600,side="right")
        if hi-lo<30: continue
        zs=z[lo:hi].std(); k=1+0.5*(min(max(zs,0.8),1.25)-1)           # halved feedback, clipped
        rb,mb=prices(e[1],e[2],e[3]); ra,ma=prices(e[1],e[2],e[3]*k)
        if np.isnan(rb) or np.isnan(ra): continue
        base.append(1-0.95*(0.95*rb+0.05*mb)); adj.append(1-0.95*(0.95*ra+0.05*ma)); balb.append(1-0.985*rb); bala.append(1-0.985*ra)
        state.append(0 if zs<0.8 else 2 if zs>1.25 else 1); rev.append(e[5]); kk.append(zs)
    return np.array(base),np.array(adj),np.array(balb),np.array(bala),np.array(state),np.array(rev),np.array(kk)
S={}
for nm in D:
    ts=np.array(sorted(D[nm])); c=np.array([D[nm][t] for t in ts]); E=series(ts,c)
    if len(E)>600: S[("single",nm)]=evaluate(E)
for a,b in itertools.combinations(SOLTOK,2):
    common=sorted(set(D[a])&set(D[b]))
    if len(common)<3500: continue
    ts=np.array(common); c=np.array([D[a][t]/D[b][t] for t in common]); E=series(ts,c)
    if len(E)>600: S[("pair",f"{a}/{b}")]=evaluate(E)
allk=list(S)
base=np.concatenate([S[k][0] for k in allk]); adj=np.concatenate([S[k][1] for k in allk]); st=np.concatenate([S[k][4] for k in allk]); rev=np.concatenate([S[k][5] for k in allk])
print(f"{len(allk)} series, {len(base)} entries. Guard state from the previous 60 days of resolved outcomes: realised/estimated spread (zsd) below 0.8 = low (price too high), above 1.25 = high (price too low)")
print("A) Does the guard state predict trouble? Pool P&L per $ staked at 5% fee with 5% informed flow, and the 24h-reversal trader edge (fee 0)")
for s,lab in ((0,"low  (<0.8)"),(1,"ok   (0.8-1.25)"),(2,"high (>1.25)")):
    m=st==s
    if m.sum()==0: continue
    print(f"  {lab:16} share {m.mean()*100:5.1f}%   pool P&L {base[m].mean()*100:+6.2f}%   p5 {np.percentile(base[m],5)*100:+7.2f}%   reversal edge {np.nanmean(rev[m])*100:+5.2f}%")
print("B) Does a halved vol-scale feedback (multiply the volatility by 1 + 0.5 x (trailing zsd - 1), clipped) improve fairness? Per-series balanced-flow pool P&L at a 1.5% fee (fair target = the fee)")
bb=np.array([S[k][2].mean() for k in allk])*100; ba=np.array([S[k][3].mean() for k in allk])*100
print(f"  without feedback: mean {bb.mean():+.2f}%  spread (std across series) {bb.std():.2f}  worst {bb.min():+.2f}  best {bb.max():+.2f}  series outside 0..3%: {np.sum((bb<0)|(bb>3))}")
print(f"  with feedback   : mean {ba.mean():+.2f}%  spread (std across series) {ba.std():.2f}  worst {ba.min():+.2f}  best {ba.max():+.2f}  series outside 0..3%: {np.sum((ba<0)|(ba>3))}")
print(f"  informed-flow pool P&L (5% fee, 5% informed): without {base.mean()*100:+.2f}% p5 {np.percentile(base,5)*100:+.2f}% | with {adj.mean()*100:+.2f}% p5 {np.percentile(adj,5)*100:+.2f}%")
print("C) SOL-quoted pair shortlist (spread = realised/estimated; reversal edge = trader return per $ premium at fee 0 using the last 24h move)")
print(f"  {'pair':14}{'entries':>8}{'zsd (60d, latest)':>19}{'reversal edge':>15}{'pool P&L 5%/5%':>16}{'verdict':>10}")
for k in allk:
    if (k[0]=="pair" and k[1].startswith("SOL/")) or (k[0]=="single" and k[1]=="SOL"):
        base_k,adj_k,_,_,st_k,rev_k,zs_k=S[k]
        ev=np.nanmean(rev_k)*100; zz=zs_k[-1]; pp=base_k.mean()*100; ok=(0.85<zz<1.2) and abs(ev)<2.0 and pp>0
        print(f"  {(k[1].split('/')[1]+'/SOL' if '/' in k[1] else k[1]):14}{len(base_k):8d}{zz:19.2f}{ev:+14.2f}%{pp:+15.2f}%{'ok' if ok else 'watch':>10}")
