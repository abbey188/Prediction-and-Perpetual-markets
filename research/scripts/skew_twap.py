import json, sys, math
import numpy as np
from math import erf, sqrt, log, exp
data_dir=sys.argv[1]; WARM=336
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(P0,a,b,s): return (call(P0,a,s)-call(P0,b,s))/(b-a)
rng=np.random.default_rng(7)
def load(name):
    rows=json.load(open(f"{data_dir}/{name}.json")); return np.array([r[4] for r in rows])
def entries(close,H):
    lr=np.diff(np.log(close)); out=[]
    for i in range(WARM,len(close)-H):
        sh=lr[i-WARM:i].std()*math.sqrt(H); P0=close[i]; XT=close[i+H]
        cl=[];pl=[]
        for fk,ck in RANGES:
            a=P0*exp(fk*sh); b=P0*exp(ck*sh)
            cl.append(unit(P0,a,b,sh)); pl.append(min(max((XT-a)/(b-a),0.0),1.0))
        out.append((i,np.array(cl),np.array(pl)))
    return out
def sim(E,H,fee,k,long_share,eps,M=4):
    # one trade per hour; open book = trades from the last H hours. net = (longs-shorts)/open
    book=[]; pn=[]
    for t,(i,cl,pl) in enumerate(E):
        book=[b for b in book if b>t-H]
        net=0.0
        if book: net=sum(s for _,s in [(0,x) for x in [bs for bs in sidelog[-len(book):]]])/len(book) if False else 0
        pn.append(None)
    return pn
def sim2(E,H,fee,k,long_share,eps):
    sides=[]  # +1 long, -1 short, per trade index
    pn=[]
    for t,(i,cl,pl) in enumerate(E):
        lo=max(0,t-H+1); window=sides[lo:t]
        net=(sum(window)/len(window)) if window else 0.0      # >0 means book is net long (pool net short)
        pl_long=min(max(long_share-eps*net,0.0),1.0)
        side=1 if rng.random()<pl_long else -1
        j=rng.integers(0,5)
        c=cl[j]; p=pl[j]
        if side==-1: c=1-c; p=1-p
        if c<0.25: c=0.25 if False else c
        if c<1/4: 
            sides.append(0); pn.append(0.0); continue   # cap: not tradable, no trade
        adj=1+k*net*side                                   # price up for the side that adds to the imbalance
        c2=c*max(adj,0.5)
        pn.append(1-(1-fee)*p/c2)
        sides.append(side)
    return np.array(pn)
print("### SKEW TEST: all/most flow long. fee 5%, cap 4x. mean pool P&L per $ staked, by quarter (SOL)")
close=load("SOL-USD")
for H,hl in [(24,"1d"),(168,"7d")]:
    E=entries(close,H); n=len(E); ql=n//4
    for long_share,eps,label in [(1.0,0.0,"all long, no behavioural response"),(0.8,0.0,"80% long, no response"),(0.8,0.6,"80% long, flow shifts with price signal (elasticity 0.6)")]:
        print(f"  {hl} | {label}")
        for k in (0.0,0.2,0.5,1.0):
            res=[]
            for q in range(4):
                s=sim2(E[q*ql:(q+1)*ql],H,0.05,k,long_share,eps)
                res.append(s.mean()*100)
            print(f"     skew k={k:3.1f}: Q1 {res[0]:+6.1f}  Q2 {res[1]:+6.1f}  Q3(rally) {res[2]:+6.1f}  Q4 {res[3]:+6.1f}   spread max-min {max(res)-min(res):5.1f} pts")
print("\n### SETTLEMENT-WINDOW TEST: how much could a late price spike move a payout?")
for name in ["SOL-USD","BTC-USD"]:
    close=load(name); lr=np.diff(np.log(close))
    for H,hl in [(24,"1d"),(168,"7d")]:
        E=entries(close,H); sw=[]; dif={}
        shock=[];
        for i,cl,pl in E:
            sh=lr[i-WARM:i].std()*math.sqrt(H)
            last_hour=abs(math.log(close[i+H]/close[i+H-1]))
            shock.append(last_hour/(2*sh))        # share of a [-1sd,+1sd] range's full width moved by the last hour
            for W in (1,6,24):
                tw=close[i+H-W+1:i+H+1].mean()
                dif.setdefault(W,[]).append(abs(math.log(tw/close[i+H]))/(2*sh))
        shock=np.array(shock)
        print(f"  {name} {hl}: last-hour move as share of a +/-1sd range width: median {np.median(shock)*100:4.1f}%  p95 {np.percentile(shock,95)*100:5.1f}%  p99 {np.percentile(shock,99)*100:5.1f}%  max {shock.max()*100:5.1f}%")
        print("       TWAP-vs-spot settlement gap (same units), p95 / p99:  " + "   ".join(f"{W}h: {np.percentile(dif[W],95)*100:4.1f}% / {np.percentile(dif[W],99)*100:4.1f}%" for W in (1,6,24)))
