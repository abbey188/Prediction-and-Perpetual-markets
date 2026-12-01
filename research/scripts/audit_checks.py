import sys, json, math, glob, os, itertools
import numpy as np
from math import erf, sqrt, log, exp
D0=sys.argv[1]
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def phi(x): return exp(-x*x/2)/sqrt(2*math.pi)
# ---- model prices of clamp((X-a)/(b-a)) with X/P0 distributed per model, price in fraction of payout
def bach(sig,a,b):
    L=lambda k:(sig*(phi((1-k)/sig)+((1-k)/sig)*Phi((1-k)/sig)))
    return (L(a)-L(b))/(b-a)
def black(F,v,K):  # E[(X-K)+], X lognormal mean F, log-vol v
    d1=(log(F/K)+0.5*v*v)/v; return F*Phi(d1)-K*Phi(d1-v)
def bs(sig,a,b,F=1.0): return (black(F,sig,a)-black(F,sig,b))/(b-a)
def mix2(sig,a,b,wj=0.22,k=2.2,skew=0.02):
    sq=sig/math.sqrt((1-wj)+wj*k*k); sj=k*sq; F2=1-skew; F1=(1-wj*F2)/(1-wj)
    c=lambda K:(1-wj)*black(F1,sq,K)+wj*black(F2,sj,K)
    return (c(a)-c(b))/(b-a)
# 1) Bachelier vs lognormal max divergence over 4x-capped ranges (fair 0.25-0.75)
print("1) max |Bachelier - lognormal| (points) over ranges with fair value 25-75, F=P0")
for v in (0.03,0.04,0.05,0.08,0.12,0.18):
    mx=0
    for ia in range(-40,40):
        for w in range(1,60):
            a=1+ia*0.1*v; b=a+w*0.1*v
            if a<=0.05: continue
            pb=bach(v,a,b)
            if not (0.25<=pb<=0.75): continue
            mx=max(mx,abs(pb-bs(v,a,b))*100)
    print(f"   daily vol {v*100:>4.0f}%  max divergence {mx:.2f} pts")
# 2) empirical calibration on real 1-day outcomes
def load(p): return {r[0]:r[4] for r in json.load(open(p))}
paths={"BTC":D0+"/BTC-long.json","ETH":D0+"/ETH-USD-long.json","SOL":D0+"/SOL-long.json"}
for p in sorted(glob.glob(D0+"/tok-*.json")):
    nm=os.path.basename(p)[4:-5]
    if nm in ("MSOL","JITOSOL","RAY","KMNO"): continue
    paths[nm]=p
D={k:load(v) for k,v in paths.items()}
HIGH=["BONK","WIF","PENGU","FARTCOIN","POPCAT","PNUT","TRUMP","W"]; LOW=["BTC","ETH","SOL"]
RANGES={"ATM [-1,+1]":(-1,1),"[-2,0]":(-2,0),"[0,+2]":(0,2),"OTM [+0.2,+1.2]":(0.2,1.2),"narrow [+0.8,+1.0]":(0.8,1.0),"down [-1.2,-0.2]":(-1.2,-0.2),"deep [+1.5,+2.5]":(1.5,2.5)}
def vols(ts,c):
    lr=np.diff(np.log(c)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    def sd(i,w): m=(cs[i]-cs[i-w])/w; return math.sqrt(max((cs2[i]-cs2[i-w])/w-m*m,1e-14))
    return sd
def samples(ts,c):
    sd=vols(ts,c); out=[]
    for i in range(721,len(c)-24,24):
        if ts[i+24]-ts[i]!=24*3600 or ts[i]-ts[i-720]!=720*3600: continue
        s=max(sd(i,168),sd(i,336),sd(i,720))*math.sqrt(24)
        out.append((s,c[i+24]/c[i]))
    return out
def evaluate(samp):
    res={}
    for nm,(ka,kb) in RANGES.items():
        errs={"Bachelier":[],"Lognormal":[],"Mix2-BS":[]}; real=[]
        for s,r in samp:
            a=1+ka*s; b=1+kb*s
            if a<=0.02: continue
            f=min(max((r-a)/(b-a),0),1); real.append(f)
            errs["Bachelier"].append(bach(s,a,b)); errs["Lognormal"].append(bs(s,a,b)); errs["Mix2-BS"].append(mix2(s,a,b))
        n=len(real); real=np.array(real)
        res[nm]={"n":n,"real":real.mean()*100,**{k:(np.mean(v)-real.mean())*100 for k,v in errs.items()},"se":real.std()/math.sqrt(n)*100}
    return res
print("\n2) model price minus realised mean payoff (points), real 1-day outcomes, vol = max(7,14,30d), ranges in sd units")
groups={"LOW vol (BTC, ETH, SOL)":LOW,"HIGH vol memecoins":HIGH}
for g,names in groups.items():
    samp=[]
    for nm in names:
        ts=np.array(sorted(D[nm])); c=np.array([D[nm][t] for t in ts],float); samp+=samples(ts,c)
    avg=np.mean([s for s,_ in samp])*100
    r=evaluate(samp); print(f"\n   {g}: {len(samp)} daily samples, mean predicted 1-day sd {avg:.1f}%")
    print(f"   {'range':22}{'realised':>9}{'Bach':>8}{'LogN':>8}{'Mix2':>8}{'  se':>6}")
    for k,v in r.items(): print(f"   {k:22}{v['real']:>9.1f}{v['Bachelier']:>+8.2f}{v['Lognormal']:>+8.2f}{v['Mix2-BS']:>+8.2f}{v['se']:>6.2f}")
    tot={m:np.mean([abs(v[m]) for v in r.values()]) for m in ("Bachelier","Lognormal","Mix2-BS")}
    print("   mean |error| over ranges:", {k:round(x,2) for k,x in tot.items()})
# 3) pair drift: is E[R_T/R_0]-1 close to sigma2^2 - rho s1 s2 ?  and ratio calibration
print("\n3) token/SOL ratio: predicted quanto drift (sig2^2 - rho*sig1*sig2) vs realised mean 1-day ratio change, high-vol tokens")
pr=[];rl=[]
for nm in HIGH+["JTO","RENDER","DRIFT","ORCA","PYTH"]:
    if nm not in D: continue
    common=sorted(set(D[nm])&set(D["SOL"])); ts=np.array(common)
    a=np.array([D[nm][t] for t in common],float); s=np.array([D["SOL"][t] for t in common],float)
    la,ls=np.diff(np.log(a)),np.diff(np.log(s))
    for i in range(721,len(common)-24,24):
        if ts[i+24]-ts[i]!=24*3600 or ts[i]-ts[i-720]!=720*3600: continue
        s1=la[i-720:i].std()*math.sqrt(24); s2=ls[i-720:i].std()*math.sqrt(24); rho=np.corrcoef(la[i-720:i],ls[i-720:i])[0,1]
        pr.append(s2*s2-rho*s1*s2); rl.append(a[i+24]/s[i+24]/(a[i]/s[i])-1)
print(f"   n={len(pr)}  mean predicted drift {np.mean(pr)*100:+.3f}%   mean realised ratio change {np.mean(rl)*100:+.3f}%  (se {np.std(rl)/math.sqrt(len(rl))*100:.3f}%)  median realised {np.median(rl)*100:+.3f}%")
