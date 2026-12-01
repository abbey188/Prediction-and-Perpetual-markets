import sys, json, math
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; WARM=336; H=24
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
def load(p):
    rows=json.load(open(p)); return {r[0]:r[4] for r in rows}
paths={"BTC":d+"/BTC-long.json","SOL":d+"/SOL-long.json","BONK":d+"/tok-BONK.json","WIF":d+"/tok-WIF.json","JTO":d+"/tok-JTO.json","PENGU":d+"/tok-PENGU.json","FARTCOIN":d+"/tok-FARTCOIN.json"}
D={k:load(v) for k,v in paths.items()}
def analyse(name,ts,c):
    lr=np.diff(np.log(c)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)]); n=len(c)
    A=[];BAL=[];LON=[];Z=[]
    for i in range(WARM,n-H,2):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        m=(cs[i]-cs[i-WARM])/WARM; v=(cs2[i]-cs2[i-WARM])/WARM-m*m; sh=math.sqrt(max(v,1e-14))*math.sqrt(H)
        P0=c[i];XT=c[i+H]; cl=[];pl=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh);b=P0*exp(ck*sh); cl.append(unit(P0,a,b,sh)); pl.append(min(max((XT-a)/(b-a),0.0),1.0))
        cl=np.array(cl);pl=np.array(pl); cc=np.concatenate([cl,1-cl]); pp=np.concatenate([pl,1-pl]); ok=cc>=0.25
        if not ok.any(): continue
        r=np.where(ok,pp/np.where(cc>0,cc,1),np.nan)
        A.append(0.95*np.nanmean(r)+0.05*np.nanmax(r)); BAL.append(1-0.985*np.nanmean(r)); rl=r[:5]
        LON.append(1-0.95*np.nanmean(rl) if (~np.isnan(rl)).any() else np.nan); Z.append(math.log(XT/P0)/sh)
    Z=np.array(Z); be=max(1-1/np.mean(A),0)
    return len(Z),lr.std()*100,np.mean(BAL)*100,be*100,np.nanmean(LON)*100,Z.std(),np.mean(np.abs(Z)>3)*100
print("Relative-performance positions: payoff depends on token A priced in token B (ratio), 1-day expiry, same pool test as single tokens")
print(f"{'pair':16}{'entries':>8}{'ratio vol/h':>12}{'balanced P&L':>13}{'b/e fee@5%inf':>14}{'one-sided':>10}{'zsd':>6}{'|z|>3':>7}")
for a,b in [("BONK","SOL"),("WIF","SOL"),("JTO","SOL"),("PENGU","SOL"),("FARTCOIN","SOL"),("BONK","WIF"),("PENGU","BONK"),("SOL","BTC"),("FARTCOIN","WIF")]:
    common=sorted(set(D[a])&set(D[b])); ts=np.array(common); c=np.array([D[a][t]/D[b][t] for t in common])
    n,vol,bal,be,lon,zs,z3=analyse(f"{a}/{b}",ts,c)
    print(f"{a+'/'+b:16}{n:8d}{vol:11.2f}%{bal:12.2f}%{be:13.1f}%{lon:+9.1f}%{zs:6.2f}{z3:6.2f}%")
print("\nsingle-token reference: SOL vol/h 1.07%, balanced 1.38%, break-even 4.2%, |z|>3 1.72%")
