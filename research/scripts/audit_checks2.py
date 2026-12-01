import sys, json, math, glob, os, itertools
import numpy as np
from math import erf, sqrt, log, exp
D0=sys.argv[1]; SPLIT=1751328000
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def phi(x): return exp(-x*x/2)/sqrt(2*math.pi)
def bach(sig,a,b):
    L=lambda k:(sig*(phi((1-k)/sig)+((1-k)/sig)*Phi((1-k)/sig)))
    return (L(a)-L(b))/(b-a)
def black(F,v,K):
    d1=(log(F/K)+0.5*v*v)/v; return F*Phi(d1)-K*Phi(d1-v)
def mix2(sig,a,b,wj=0.22,k=2.2,skew=0.02):
    sq=sig/math.sqrt((1-wj)+wj*k*k); sj=k*sq; F2=1-skew; F1=(1-wj*F2)/(1-wj)
    c=lambda K:(1-wj)*black(F1,sq,K)+wj*black(F2,sj,K)
    return (c(a)-c(b))/(b-a)
def load(p): return {r[0]:r[4] for r in json.load(open(p))}
paths={"BTC":D0+"/BTC-long.json","ETH":D0+"/ETH-USD-long.json","SOL":D0+"/SOL-long.json"}
for p in sorted(glob.glob(D0+"/tok-*.json")):
    nm=os.path.basename(p)[4:-5]
    if nm in ("MSOL","JITOSOL","RAY","KMNO"): continue
    paths[nm]=p
D={k:load(v) for k,v in paths.items()}
def stdz(arr_ts,c):
    lr=np.diff(np.log(c)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    def sd(i,w): m=(cs[i]-cs[i-w])/w; return math.sqrt(max((cs2[i]-cs2[i-w])/w-m*m,1e-14))
    return sd,lr
def samples_single(nm):
    ts=np.array(sorted(D[nm])); c=np.array([D[nm][t] for t in ts],float); sd,_=stdz(ts,c); out=[]
    for i in range(721,len(c)-24,24):
        if ts[i+24]-ts[i]!=24*3600 or ts[i]-ts[i-720]!=720*3600: continue
        s=max(sd(i,168),sd(i,336),sd(i,720))*math.sqrt(24); out.append((ts[i],s,c[i+24]/c[i]-1))
    return out
RANGES={"ATM [-1,+1]":(-1,1),"[-2,0]":(-2,0),"[0,+2]":(0,2),"OTM [+0.2,+1.2]":(0.2,1.2),"narrow [+0.8,+1.0]":(0.8,1.0),"down [-1.2,-0.2]":(-1.2,-0.2),"deep [+1.5,+2.5]":(1.5,2.5)}
ALL=["BTC","ETH","SOL","BONK","WIF","PENGU","FARTCOIN","POPCAT","PNUT","TRUMP","W","JTO","RENDER","DRIFT","ORCA","PYTH"]
S=[]
for nm in ALL:
    if nm in D: S+=samples_single(nm)
design=[(s,r) for t,s,r in S if t<SPLIT]; hold=[(s,r) for t,s,r in S if t>=SPLIT]
print(f"singles: design {len(design)} holdout {len(hold)} daily samples")
zs=np.array([r/s for s,r in design])
# empirical standardised loss function Lz(k)=E[(z-k)+] fitted on DESIGN only, scaled so std(z)=1 is not forced
grid=np.linspace(-6,6,2401); Lz=np.array([np.mean(np.maximum(zs-k,0)) for k in grid])
def emp(ka,kb): return (np.interp(ka,grid,Lz)-np.interp(kb,grid,Lz))/(kb-ka)
print(f"design z: std {zs.std():.3f} kurtosis {np.mean(((zs-zs.mean())/zs.std())**4):.1f} mean {zs.mean():+.3f}")
print("\nHOLDOUT (after 1 Jul 2025): model price minus realised mean payoff, points. Kernel fitted on design period only.")
print(f"   {'range':22}{'realised':>9}{'Bach':>8}{'Mix2':>8}{'Empir':>8}{'  se':>6}")
tot={"Bach":[], "Mix2":[], "Emp":[]}
for nm,(ka,kb) in RANGES.items():
    real=[];b=[];m=[];e=[]
    for s,r in hold:
        a=1+ka*s; bb=1+kb*s
        if a<=0.02: continue
        real.append(min(max((1+r-a)/(bb-a),0),1)); b.append(bach(s,a,bb)); m.append(mix2(s,a,bb)); e.append(emp(ka,kb))
    R=np.mean(real)*100; eb=np.mean(b)*100-R; em=np.mean(m)*100-R; ee=np.mean(e)*100-R
    tot["Bach"].append(abs(eb)); tot["Mix2"].append(abs(em)); tot["Emp"].append(abs(ee))
    print(f"   {nm:22}{R:>9.1f}{eb:>+8.2f}{em:>+8.2f}{ee:>+8.2f}{np.std(real)/math.sqrt(len(real))*100:>6.2f}")
print("   mean |error|:",{k:round(float(np.mean(v)),2) for k,v in tot.items()})
# structural 'shape' trader: shorts OTM upside [0.2,1.2], long downside [-1.2,-0.2], return on premium, fee 0, holdout
def edge(model):
    out=[]
    for s,r in hold:
        a=1+0.2*s; b=1+1.2*s; f=min(max((1+r-a)/(b-a),0),1); p=model(s,a,b,0.2,1.2); out.append((1-f)/(1-p)-1)
        a=1-1.2*s; b=1-0.2*s
        if a>0.02: f=min(max((1+r-a)/(b-a),0),1); p=model(s,a,b,-1.2,-0.2); out.append(f/p-1)
    return np.mean(out)*100, np.std(out)/math.sqrt(len(out))*100
print("\nshape trader (short [+0.2,+1.2] and long [-1.2,-0.2], holdout), return per $ premium, fee 0:")
for nm,fn in (("Bachelier",lambda s,a,b,ka,kb:bach(s,a,b)),("Mix2-BS",lambda s,a,b,ka,kb:mix2(s,a,b)),("Empirical kernel",lambda s,a,b,ka,kb:emp(ka,kb))):
    m,se=edge(fn); print(f"   priced with {nm:18} edge {m:+.2f}%  (se {se:.2f}%)")
# pairs: direct ratio vol vs rho-floored quanto vol
print("\npairs token/SOL, holdout: calibration of ratio vol (std of standardised 1-day outcome) and mean |range error| with Bachelier")
rows={"direct":[], "floor":[], "max":[]}; zstd={"direct":[], "floor":[], "max":[]}
for nm in ["BONK","WIF","PENGU","FARTCOIN","POPCAT","PNUT","TRUMP","W","JTO","RENDER","DRIFT","ORCA","PYTH"]:
    if nm not in D: continue
    common=sorted(set(D[nm])&set(D["SOL"])); ts=np.array(common)
    a=np.array([D[nm][t] for t in common],float); s=np.array([D["SOL"][t] for t in common],float); rt=a/s
    sdr,_=stdz(ts,rt); sd1,l1=stdz(ts,a); sd2,l2=stdz(ts,s)
    for i in range(721,len(common)-24,24):
        if ts[i]<SPLIT or ts[i+24]-ts[i]!=24*3600 or ts[i]-ts[i-720]!=720*3600: continue
        vd=max(sdr(i,168),sdr(i,336),sdr(i,720))*math.sqrt(24)
        s1=max(sd1(i,168),sd1(i,336),sd1(i,720))*math.sqrt(24); s2=max(sd2(i,168),sd2(i,336),sd2(i,720))*math.sqrt(24)
        rho=np.corrcoef(l1[i-720:i],l2[i-720:i])[0,1]; re=min(rho,0.25)
        vf=math.sqrt(max(s1*s1+s2*s2-2*re*s1*s2,1e-8)); vm=max(vd,vf)
        r=rt[i+24]/rt[i]-1
        for k,v in (("direct",vd),("floor",vf),("max",vm)):
            zstd[k].append(r/v)
            for (ka,kb) in RANGES.values():
                aa=1+ka*v; bb=1+kb*v
                if aa<=0.02: continue
                rows[k].append(((bach(v,aa,bb)-min(max((1+r-aa)/(bb-aa),0),1))*100, ka, kb))
for k in rows:
    arr=np.array([x[0] for x in rows[k]]); byr={}
    for e,ka,kb in rows[k]: byr.setdefault((ka,kb),[]).append(e)
    print(f"   vol={k:7} z-std {np.std(zstd[k]):.2f}   mean|range-avg error| {np.mean([abs(np.mean(v)) for v in byr.values()]):.2f} pts   n={len(zstd[k])}")
