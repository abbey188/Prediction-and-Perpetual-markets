import sys, json, math, glob, os, itertools, datetime
import numpy as np
from math import erf, sqrt, log, exp
D0=sys.argv[1]; OUT=sys.argv[2]
SPLIT=1751328000  # 2025-07-01 UTC: design before, holdout after (all parameters are estimated only on past data anyway)
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
def unit(F,a,b,s): return (call(F,a,s)-call(F,b,s))/(b-a)
def load(p): return {r[0]:r[4] for r in json.load(open(p))}
paths={"BTC":D0+"/BTC-long.json","ETH":D0+"/ETH-USD-long.json","SOL":D0+"/SOL-long.json"}
for p in sorted(glob.glob(D0+"/tok-*.json")):
    nm=os.path.basename(p)[4:-5]
    if nm in ("MSOL","JITOSOL","RAY","KMNO"): continue
    paths[nm]=p
D={k:load(v) for k,v in paths.items()}
TOK=[k for k in D if k not in ("BTC","ETH","SOL")]
SETS={"fast 1/3/7d":[24,72,168],"mid 7/21/63d":[168,504,1512],"slow 21/63/252d":[504,1512,6048]}
H=24
def series_for(name):
    if "/" in name:
        a,b=name.split("/"); common=sorted(set(D[a])&set(D[b])); ts=np.array(common); c=np.array([D[a][t]/D[b][t] for t in common],float)
    else:
        ts=np.array(sorted(D[name])); c=np.array([D[name][t] for t in ts],float)
    return ts,c
def samples(name,hs):
    ts,c=series_for(name); n=len(c); lc=np.log(c); lr=np.diff(lc)
    cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    def sd(i,w): m=(cs[i]-cs[i-w])/w; return math.sqrt(max((cs2[i]-cs2[i-w])/w-m*m,1e-14))
    warm=max(max(hs),720)+1
    out=[]
    start=warm
    for i in range(start,n-H,H):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-max(hs)]!=max(hs)*3600 or ts[i]-ts[i-720]!=720*3600: continue
        sig=max(sd(i,168),sd(i,336),sd(i,720))*sqrt(H)
        y=lc[i+H]-lc[i]; S=sum(np.sign(lc[i]-lc[i-h]) for h in hs); m24=lc[i]-lc[i-24]
        out.append((ts[i],y,sig,S,m24,c[i],c[i+H]))
    return out
def fit_shift(hist,kind):
    # expanding-window OLS of z on predictor using only past rows; shrink 0.5, clip
    if len(hist)<120: return 0.0
    if kind=="vote": x=np.array([r[3]/3 for r in hist]); z=np.array([r[1]/r[2] for r in hist])
    else: x=np.array([r[4]/r[2] for r in hist]); z=np.array([r[1]/r[2] for r in hist])
    vx=np.mean(x*x)-np.mean(x)**2
    if vx<=0: return 0.0
    b=(np.mean(x*z)-np.mean(x)*np.mean(z))/vx*0.5
    return max(min(b,0.3),-0.3) if kind=="vote" else max(min(b,0.5),-0.5)
def run(name,hs):
    rows=samples(name,hs); res={"ts":[],"ll_base":[],"ll_beta":[],"ll_vote":[],"z":[],"x":[],"edge":{"base":[],"beta":[],"vote":[]}}
    for k,(t,y,sig,S,m24,c0,c1) in enumerate(rows):
        hist=rows[:k]
        gv=fit_shift(hist,"vote"); gb=fit_shift(hist,"beta")
        z=y/sig; mv=gv*(S/3); mb=gb*m24/sig
        res["ts"].append(t); res["z"].append(z); res["x"].append(S/3)
        res["ll_base"].append(-0.5*z*z); res["ll_beta"].append(-0.5*(z-mb)**2); res["ll_vote"].append(-0.5*(z-mv)**2)
        # informed trader follows vote sign, 1-sd range, pool centre per method
        if S==0: continue
        sh=sig; a=c0*exp(-sh); b=c0*exp(sh); fT=min(max((c1-a)/(b-a),0.0),1.0)
        for tag,mu in (("base",0.0),("beta",mb*sig),("vote",mv*sig)):
            cl=unit(c0*exp(mu),a,b,sh)
            if not(0.25<=cl<=0.75): continue
            el=fT/cl-1; es=(1-fT)/(1-cl)-1
            res["edge"][tag].append((t,el if S>0 else es))
    return res
def cl_slope(ts,x,z):
    # pooled OLS slope z~x with month-clustered SE
    ts=np.array(ts); x=np.array(x,float); z=np.array(z,float)
    sxx=np.sum(x*x); b=np.sum(x*z)/sxx; e=z-b*x
    g=np.array([datetime.datetime.utcfromtimestamp(t).strftime("%Y-%m") for t in ts]); u=0
    for k in set(g): m=g==k; u+=np.sum(x[m]*e[m])**2
    return b, b/(math.sqrt(u)/sxx) if u>0 else 0.0
universes={"USD singles (BTC, ETH, SOL, tokens)":["BTC","ETH","SOL"]+TOK,
           "Token / SOL pairs":[f"{t}/SOL" for t in TOK],
           "Token / BTC pairs":[f"{t}/BTC" for t in TOK]}
results={}
for uni,names in universes.items():
    for sname,hs in SETS.items():
        if sname.startswith("slow") and uni!="USD singles (BTC, ETH, SOL, tokens)": continue
        per={}
        for nm in names:
            try:
                r=run(nm,hs)
            except KeyError: continue
            if len(r["ts"])<150: continue
            per[nm]=r
        if not per: continue
        for part,cond in (("design",lambda t:t<SPLIT),("holdout",lambda t:t>=SPLIT)):
            TS=[];X=[];Z=[];dl_v=[];dl_b=[]; nA=0; pos_v=0
            edges={"base":[],"beta":[],"vote":[]}; perv=[]
            for nm,r in per.items():
                idx=[i for i,t in enumerate(r["ts"]) if cond(t)]
                if len(idx)<60: continue
                nA+=1
                TS+= [r["ts"][i] for i in idx]; X+=[r["x"][i] for i in idx]; Z+=[r["z"][i] for i in idx]
                dv=np.mean([r["ll_vote"][i]-r["ll_base"][i] for i in idx]); db=np.mean([r["ll_beta"][i]-r["ll_base"][i] for i in idx])
                dl_v.append(dv); dl_b.append(db); pos_v+= dv>0
                for tag in edges:
                    e=[v for (t,v) in r["edge"][tag] if cond(t)]
                    if e: edges[tag].append(np.mean(e))
            if nA<2: continue
            b,t=cl_slope(TS,X,Z)
            key=f"{uni} | {sname} | {part}"
            results[key]={"assets":nA,"obs":len(Z),"slope_z_per_score":b,"t":t,
              "dLL_vote_milli":1000*np.mean(dl_v),"dLL_vote_pos":int(pos_v),"dLL_beta_milli":1000*np.mean(dl_b),
              "edge_base":100*np.mean(edges["base"]),"edge_beta":100*np.mean(edges["beta"]),"edge_vote":100*np.mean(edges["vote"]),
              "meanz_by_score":{str(s):float(np.mean([z for x,z in zip(X,Z) if round(x*3)==s]) if any(round(x*3)==s for x in X) else float('nan')) for s in (-3,-1,1,3)}}
# ---------- risk parity (Maillard, Spinu) on token basket, USD returns, daily
def spinu(Sig,it=200):
    n=len(Sig); y=np.ones(n)/np.sqrt(np.diag(Sig)); y/=y.sum()
    for _ in range(it):
        for i in range(n):
            q=Sig[i]@y-Sig[i,i]*y[i]
            y[i]=(-q+math.sqrt(q*q+4*Sig[i,i]/n))/(2*Sig[i,i])
    return y/y.sum()
BASK=["BONK","WIF","JTO","PYTH","ORCA","RENDER","DRIFT","W","PENGU","TRUMP","FARTCOIN","POPCAT","PNUT"]
BASK=[b for b in BASK if b in D]
common=sorted(set.intersection(*[set(D[t]) for t in BASK]))
common=[t for t in common if t%86400==0]  # daily closes at 00:00 UTC
P=np.array([[D[t][x] for x in common] for t in BASK]).T; R=np.diff(np.log(P),axis=0); T=np.array(common[1:])
lam=60/61; Sig=np.cov(R[:60].T); W={"equal":[],"inv-vol":[],"risk-parity":[]}; rets={k:[] for k in W}; rc_max={k:[] for k in W}
for t in range(60,len(R)):
    if t%7==0 or t==60:
        sd=np.sqrt(np.diag(Sig)); w_eq=np.ones(len(BASK))/len(BASK); w_iv=(1/sd)/np.sum(1/sd)
        try: w_rp=spinu(Sig,60)
        except Exception: w_rp=w_iv
        cur={"equal":w_eq,"inv-vol":w_iv,"risk-parity":w_rp}
    for k,w in cur.items():
        rets[k].append(float(w@R[t]))
        # realised-risk share of the largest name using Sigma(t-1)
        rc=w*(Sig@w)/(w@Sig@w); rc_max[k].append(float(rc.max()))
    Sig=lam*Sig+(1-lam)*np.outer(R[t],R[t])
cut=np.searchsorted(T[60:],SPLIT)
rp={}
for k in rets:
    r=np.array(rets[k]); ho=r[cut:]
    rp[k]={"ann_vol_%":100*np.std(ho)*math.sqrt(365),"worst_day_%":100*ho.min(),"p1_day_%":100*np.percentile(ho,1),"max_RC_share":float(np.mean(rc_max[k][cut:]))}
results["_risk_parity_holdout"]={"basket":BASK,"days":int(len(R)-60-cut),"stats":rp}
json.dump(results,open(OUT,"w"),indent=1,default=float)
print("done",len(results))
