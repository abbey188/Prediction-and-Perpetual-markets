import json, sys, math
import numpy as np
c=np.array([r[4] for r in json.load(open(sys.argv[1]+"/SOL-1m.json"))],dtype=float)
hourly=c[::60]; hv=np.diff(np.log(hourly))[-336:].std(); s=hv*math.sqrt(24); W=2*s   # width of a +/-1sd 1-day range in log terms
print(f"1-day product: horizon sd {s*100:.1f}%, a +/-1sd range is {W*100:.1f}% wide. Share of that range an expiry-time price move can shift the payout:")
n=len(c); t=np.arange(70,n)
print("  settle at the last price, move over the final k minutes (p50 / p95 / p99 / max):")
for k in (1,5,15,30,60):
    m=np.abs(np.log(c[t]/c[t-k]))/W; print(f"    last {k:2d} min: {np.percentile(m,50)*100:5.1f}% / {np.percentile(m,95)*100:5.1f}% / {np.percentile(m,99)*100:5.1f}% / {m.max()*100:5.1f}%")
print("  settle at a W-minute average instead: how far the average sits from the last price (p95 / p99), and how much a final-k-minute spike of 3x p99 moves it:")
cs=np.concatenate([[0],np.cumsum(c)])
for w in (5,15,30,60):
    tw=(cs[t+1]-cs[t+1-w])/w; g=np.abs(np.log(tw/c[t]))/W
    print(f"    {w:2d}-min average: gap p95 {np.percentile(g,95)*100:5.1f}%  p99 {np.percentile(g,99)*100:5.1f}%   | a one-minute spike of 1sd-of-1min would move it by {100*(np.diff(np.log(c)).std()/W)/w:5.2f}%")
