import sys, json, math
import numpy as np
d=sys.argv[1]; WARM=336; H=24; NP=1500
rng=np.random.default_rng(3)
files={"BTC":d+"/BTC-long.json","SOL":d+"/SOL-long.json","BONK":d+"/tok-BONK.json","WIF":d+"/tok-WIF.json"}
KS=[0.5,1.0,1.5]
print("Time-in-range position: pays the share of the next 24 hourly closes that sit inside the band (band = +/- k horizon-sd around entry). Price = Brownian Monte Carlo with trailing vol.")
print(f"{'token':6}{'k':>5}{'model share':>12}{'realised':>9}{'ratio':>7}{'pool P&L in-range side (fee 3%)':>34}{'out-of-range side':>19}{'balanced':>10}")
for nm,p in files.items():
    rows=json.load(open(p)); ts=np.array([r[0] for r in rows]); cl=np.array([r[4] for r in rows],float); n=len(cl)
    lr=np.diff(np.log(cl)); cs=np.concatenate([[0],np.cumsum(lr)]); cs2=np.concatenate([[0],np.cumsum(lr**2)])
    res={k:{"c":[],"f":[]} for k in KS}
    for i in range(WARM,n-H,12):
        if ts[i+H]-ts[i]!=H*3600 or ts[i]-ts[i-WARM]!=WARM*3600: continue
        m=(cs[i]-cs[i-WARM])/WARM; v=(cs2[i]-cs2[i-WARM])/WARM-m*m; sg=math.sqrt(max(v,1e-14)); sh=sg*math.sqrt(H)
        steps=rng.standard_normal((NP,H))*sg-0.5*sg*sg; paths=np.cumsum(steps,axis=1)      # log-price moves at each hourly close
        real=np.log(cl[i+1:i+H+1]/cl[i])
        for k in KS:
            band=k*sh
            res[k]["c"].append((np.abs(paths)<=band).mean()); res[k]["f"].append((np.abs(real)<=band).mean())
    for k in KS:
        c=np.array(res[k]["c"]); f=np.array(res[k]["f"]); fee=0.03
        ok_in=c>=0.25; ok_out=(1-c)>=0.25
        pin=1-(1-fee)*f[ok_in]/c[ok_in]; pout=1-(1-fee)*(1-f[ok_out])/(1-c[ok_out])
        bal=(pin.mean()*ok_in.sum()+pout.mean()*ok_out.sum())/(ok_in.sum()+ok_out.sum())
        print(f"{nm:6}{k:5.1f}{c.mean()*100:11.1f}%{f.mean()*100:8.1f}%{f.mean()/c.mean():7.2f}{pin.mean()*100:30.1f}%{pout.mean()*100:18.1f}%{bal*100:9.1f}%")
