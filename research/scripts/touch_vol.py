import sys, json, math
import numpy as np
from math import erf, sqrt, exp
d=sys.argv[1]; WARM=2160
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def p_bm(sg,tau,bd):
    b=math.log(1-bd); st=sg*math.sqrt(tau); mu=-0.5*sg**2*tau
    return Phi((b-mu)/st)+exp(-b)*Phi((b+mu)/st)
files={"BTC":d+"/BTC-long.json","SOL":d+"/SOL-long.json","BONK":d+"/tok-BONK.json","WIF":d+"/tok-WIF.json","JTO":d+"/tok-JTO.json","FARTCOIN":d+"/tok-FARTCOIN.json","PENGU":d+"/tok-PENGU.json"}
CASES=[(24,0.18,"5x/1d"),(24,0.09,"10x/1d"),(168,0.30,"3x/7d"),(168,0.18,"5x/7d")]
EST=["14d","7d","30d","blend 7/30/90","max(7,14,30)","EWMA 2d"]
def estimators(lr,i):
    w=lr[:i]; s7=w[-168:].std(); s14=w[-336:].std(); s30=w[-720:].std(); s90=w[-2160:].std()
    lam=0.5**(1/48); x=w[-720:][::-1]; wt=lam**np.arange(len(x)); ew=math.sqrt((wt*x*x).sum()/wt.sum())
    return {"14d":s14,"7d":s7,"30d":s30,"blend 7/30/90":(s7+s30+s90)/3,"max(7,14,30)":max(s7,s14,s30),"EWMA 2d":ew}
agg={(lab,e):[] for _,_,lab in CASES for e in EST}
for nm,p in files.items():
    rows=json.load(open(p)); ts=np.array([r[0] for r in rows]); low=np.array([r[1] for r in rows],float); cl=np.array([r[4] for r in rows],float); n=len(cl); lr=np.diff(np.log(cl))
    pre={}
    for H,bd,lab in CASES:
        pr={e:[] for e in EST}; hit=[]
        for i in range(WARM,n-168,6):
            if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
            if i not in pre: pre[i]=estimators(lr,i)
            for e in EST: pr[e].append(p_bm(pre[i][e],H,bd))
            hit.append(low[i+1:i+H+1].min()<=cl[i]*(1-bd))
        if not hit: continue
        h=np.mean(hit)
        for e in EST: agg[(lab,e)].append(h/np.mean(pr[e]))
print("Touch cover: realised / model touch probability per volatility estimator, averaged over 7 tokens (1.00 = fair). Shown: mean ratio, and the worst token's ratio")
print(f"{'estimator':16}"+"".join(f"{lab:>18}" for _,_,lab in CASES))
for e in EST:
    print(f"{e:16}"+"".join(f"{np.mean(agg[(lab,e)]):9.2f} (max {np.max(agg[(lab,e)]):4.2f})" for _,_,lab in CASES))
