import math, numpy as np
rng=np.random.default_rng(17)
Z=np.linspace(-6,6,1201); DZ=Z[1]-Z[0]; SQ=math.sqrt(2*math.pi)
K=1.0; SMIN=0.35; B=K/math.sqrt(SMIN*math.sqrt(math.pi)); FEE=0.03
def gauss(mu,s): return np.exp(-0.5*((Z-mu)/s)**2)/(s*SQ)
def f_of(mu,s): return K*math.sqrt(2*s*math.sqrt(math.pi))*gauss(mu,s)
F0=f_of(0.0,1.0)
def capped_prop(p):               # f = min(lambda p, b) with ||f||_2 = k  (arbitrageur's optimal position, Paradigm)
    lo,hi=0.0,1e4
    for _ in range(80):
        lam=(lo+hi)/2; f=np.minimum(lam*p,B); nrm=math.sqrt((f*f).sum()*DZ)
        if nrm<K: lo=lam
        else: hi=lam
    return np.minimum(lam*p,B)
def trade(f,g,idx):
    q=g-f; C=max(-q.min(),1e-9); return q[idx],C
def episode(mode,gap,nsteps=6):
    mu_t=rng.normal(0,0.5) if gap else 0.0
    zT=rng.normal(mu_t,1.0); idx=min(max(int(round((zT+6)/DZ)),0),len(Z)-1); ftrue=f_of(mu_t,1.0)
    f=F0; lp=0.0; noise=[0.0,0.0]; arb=[0.0,0.0]
    for k in range(nsteps):
        g=f_of(rng.normal(0,0.7),max(rng.uniform(0.5,1.2),SMIN)); pl,C=trade(f,g,idx); lp+=-pl+FEE*C; noise[0]+=pl; noise[1]+=C; f=g
        if mode=="every": pl,C=trade(f,ftrue,idx); lp+=-pl+FEE*C; arb[0]+=pl; arb[1]+=C; f=ftrue
    if mode=="end": pl,C=trade(f,ftrue,idx); lp+=-pl+FEE*C; arb[0]+=pl; arb[1]+=C; f=ftrue
    # final belief quality: L2 distance of normalised pool shape to truth vs initial
    def l2(a): a=a/ math.sqrt((a*a).sum()*DZ); b=ftrue/math.sqrt((ftrue*ftrue).sum()*DZ); return math.sqrt(((a-b)**2).sum()*DZ)
    return lp/B,noise,arb,l2(F0)-l2(f)
print("Distribution-market pool (Paradigm L2 invariant, backing b, 3% fee on collateral), 6 noise traders per market, 4000 markets each")
print("gap = the market's starting belief is wrong (true mean ~ N(0,0.5)); 'every' = arbitrageur corrects after each noise trade; 'end' = once at the end")
print(f"{'case':26}{'LP return on b':>18}{'noise PnL/collat':>18}{'arb PnL/collat':>16}{'belief error cut':>18}")
for gap in (False,True):
    for mode in ("none","end","every"):
        R=[episode(mode,gap) for _ in range(4000)]
        lp=np.array([r[0] for r in R]); nz=sum(r[1][0] for r in R)/sum(r[1][1] for r in R); ab=(sum(r[2][0] for r in R)/sum(r[2][1] for r in R)) if mode!="none" else float('nan')
        be=np.mean([r[3] for r in R])
        print(f"{('gap' if gap else 'no gap')+', arb '+mode:26}{lp.mean()*100:10.1f}% (±{lp.std()/math.sqrt(len(lp))*100:3.1f}){nz*100:16.1f}%{ab*100:14.1f}%{be:18.3f}")
