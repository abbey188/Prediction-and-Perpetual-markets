import sys, json, math, glob, os
import numpy as np
from math import erf, sqrt, log, exp
d=sys.argv[1]; WARM=336
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def p_touch(sig_h,tau,bdist):      # driftless-in-price (log drift -sigma^2/2) continuous barrier below at distance bdist (e.g. 0.18)
    b=math.log(1-bdist); st=sig_h*math.sqrt(tau); mu_t=-0.5*sig_h**2*tau
    return Phi((b-mu_t)/st)+exp(-b)*Phi((b+mu_t)/st)
files={"BTC":d+"/BTC-long.json","SOL":d+"/SOL-long.json","BONK":d+"/tok-BONK.json","WIF":d+"/tok-WIF.json","JTO":d+"/tok-JTO.json","PENGU":d+"/tok-PENGU.json","FARTCOIN":d+"/tok-FARTCOIN.json"}
LEV=[(3,0.30),(5,0.18),(10,0.09)]
print("Cover that pays $1 if the price touches the level at which a leveraged long would be liquidated within the window.")
print("model = Brownian price with trailing 14-day vol. realised = share of entries where hourly lows actually touched. ratio = realised / model (1.0 = fairly priced)")
for H,hl in ((24,"1 day"),(168,"7 days")):
    print(f"\n=== window {hl}")
    print(f"{'token':9}{'lev':>4}{'model':>8}{'realised':>9}{'ratio':>7}{'ratio(closes only)':>20}{'pool P&L at 3% fee':>20}")
    for nm,p in files.items():
        rows=json.load(open(p)); ts=np.array([r[0] for r in rows]); low=np.array([r[1] for r in rows],float); cl=np.array([r[4] for r in rows],float); n=len(cl)
        lr=np.diff(np.log(cl)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
        for L,bd in LEV:
            pred=[];hit=[];hitc=[]
            for i in range(WARM,n-H,2):
                if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
                m=(cs[i]-cs[i-WARM])/WARM; v=(cs2[i]-cs2[i-WARM])/WARM-m*m; sg=math.sqrt(max(v,1e-14))
                pred.append(p_touch(sg,H,bd)); B=cl[i]*(1-bd)
                hit.append(low[i+1:i+H+1].min()<=B); hitc.append(cl[i+1:i+H+1].min()<=B)
            pred=np.array(pred);hit=np.array(hit,float);hitc=np.array(hitc,float)
            pm=pred.mean(); prem=pred*1.03
            pnl=(prem-hit).sum()/prem.sum()*100
            if pm<0.002: continue
            print(f"{nm:9}{L:3d}x{pm*100:7.1f}%{hit.mean()*100:8.1f}%{hit.mean()/pm:7.2f}{hitc.mean()/pm:14.2f}{pnl:17.1f}%")
