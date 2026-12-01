import sys, json, math
import numpy as np
src=open(sys.argv[1]+"/../scripts/regime.py").read().split("for name,path in")[0]
exec(src)
for name in ["BTC-USD","ETH-USD","SOL-USD","LINK-USD","DOGE-USD"]:
    path=f"{data_dir}/{name.split('-')[0]}-long.json" if name in("SOL-USD","BTC-USD") else f"{data_dir}/{name}-long.json"
    rows=json.load(open(path)); c=np.array([r[4] for r in rows],dtype=float); lr=np.diff(np.log(c)); lr=lr[np.abs(lr)<1]
    k=((lr-lr.mean())**4).mean()/lr.var()**2
    print(f"{name}: hourly vol {lr.std()*100:.2f}%  kurtosis {k:.0f}  biggest hourly move {lr.min()*100:+.0f}% / {lr.max()*100:+.0f}%")
    analyse(name,path,24)
