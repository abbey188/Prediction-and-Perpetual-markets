import sys, json, math
import numpy as np
d=sys.argv[1]; WARM=336; H=24
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
zg=np.linspace(-6,6,601); w=np.exp(-0.5*zg**2); w/=w.sum()
POW=[0.5,1,2,3]
def run(name,path):
    rows=json.load(open(path)); ts=np.array([r[0] for r in rows]); c=np.array([r[4] for r in rows],float); lr=np.diff(np.log(c))
    cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    acc={p:{"bal":[],"A":[],"trad":[]} for p in POW}
    for i in range(WARM,len(c)-H,3):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        m=(cs[i]-cs[i-WARM])/WARM; v=(cs2[i]-cs2[i-WARM])/WARM-m*m; s=math.sqrt(max(v,1e-14))*math.sqrt(H)
        P0=c[i]; XT=c[i+H]; X=P0*np.exp(-0.5*s*s+s*zg)
        for p in POW:
            R=[];tr=0
            for fk,ck in RANGES:
                a=P0*math.exp(fk*s); b=P0*math.exp(ck*s)
                fr=np.clip((X-a)/(b-a),0,1); fT=min(max((XT-a)/(b-a),0.0),1.0)
                for pr,py in (((w*fr**p).sum(),fT**p),((w*(1-fr)**p).sum(),(1-fT)**p)):
                    ok=pr>=0.25; tr+=ok; R.append(py/pr if ok else np.nan)
            R=np.array(R)
            if np.isnan(R).all(): continue
            acc[p]["bal"].append(1-0.985*np.nanmean(R)); acc[p]["A"].append(0.95*np.nanmean(R)+0.05*np.nanmax(R)); acc[p]["trad"].append(tr/10)
    print(f"\n{name} 1-day expiry")
    print("  power  tradable share (cap 4x)  balanced pool P&L (1.5% fee)  break-even fee @5% informed   worst-5% entry")
    for p in POW:
        b=np.array(acc[p]["bal"]); A=np.mean(acc[p]["A"]); be=max(1-1/A,0)
        print(f"  {p:4}   {np.mean(acc[p]['trad'])*100:14.0f}%        {b.mean()*100:14.2f}%            {be*100:12.1f}%          {np.percentile(b,5)*100:8.1f}%")
for nm,pth in (("SOL",d+"/SOL-long.json"),("BTC",d+"/BTC-long.json"),("BONK",d+"/tok-BONK.json")): run(nm,pth)
