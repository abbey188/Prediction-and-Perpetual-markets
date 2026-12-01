import json, sys, math
import numpy as np
from math import erf, sqrt
data_dir = sys.argv[1]
FEE = 0.015
WARM = 336            # 14d trailing window for volatility
HRS = 8760.0
Phi = np.vectorize(lambda x: 0.5*(1+erf(x/sqrt(2))))
# ranges in standard-deviation units of the horizon move: (floor_k, cap_k)
RANGES = [(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
def fair_unit(P0, a, b, s):
    # price of a unit paying clamp((X-a)/(b-a)), X lognormal with zero drift, total vol s over the horizon
    k = np.linspace(a, b, 241); k = (k[:-1]+k[1:])/2
    z = (np.log(k/P0)+0.5*s*s)/s
    prob_above = 1-Phi(z)
    return prob_above.mean()
def run(name, H):
    rows = json.load(open(f"{data_dir}/{name}.json"))
    low = np.array([r[1] for r in rows]); high = np.array([r[2] for r in rows]); close = np.array([r[4] for r in rows])
    lr = np.diff(np.log(close))
    n = len(close)
    recs = []
    for i in range(WARM, n-H):
        sig_h = lr[i-WARM:i].std()
        s = sig_h*math.sqrt(H)          # horizon vol (hourly vol scaled)
        P0 = close[i]; XT = close[i+H]
        trail = close[i]/close[i-H]-1
        per = []
        for fk, ck in RANGES:
            a = P0*math.exp(fk*s); b = P0*math.exp(ck*s)
            c = fair_unit(P0, a, b, s)
            pay = min(max((XT-a)/(b-a),0.0),1.0)
            per.append((c, pay))
        recs.append((i, trail, per, low[i+1:i+H+1].min()/P0-1, high[i+1:i+H+1].max()/P0-1))
    return rows, recs
def lp_ret(c, pay, fee=FEE):
    return 1-(1-fee)*pay/c
def summarize(label, rets, H, idx):
    r = np.array(rets)
    m_ratio = None
    # non-overlapping subsample
    sub = r[::H] if H>1 else r
    se = sub.std(ddof=1)/math.sqrt(len(sub))
    print(f"  {label:<26} n={len(r):5d} meanLP={r.mean()*100:6.2f}%  nonoverlap mean={sub.mean()*100:6.2f}% (se {se*100:4.2f}, n={len(sub)})  LP loses on {np.mean(r<0)*100:4.1f}% of trades  p5={np.percentile(r,5)*100:6.1f}%  worst={r.min()*100:6.1f}%")
for name in ["SOL-USD","BTC-USD"]:
    for H, hl in [(24,"1 day"),(168,"7 days")]:
        rows, recs = run(name, H)
        print(f"\n=== {name}  expiry {hl}  ({len(recs)} hourly entries)")
        rand = []; mom = []; hind = []
        ratios_all = []
        for i, trail, per, mn, mx in recs:
            for c, pay in per: ratios_all.append(pay/c)
            rand.append(np.mean([lp_ret(c,pay) for c,pay in per]))
            # momentum trader: bullish range [0,2] if trailing return>0 else bearish [-2,0]
            c,pay = per[1] if trail>0 else per[2]
            mom.append(lp_ret(c,pay))
            # hindsight bound: picks best range after the fact
            hind.append(min(lp_ret(c,pay) for c,pay in per))
        m = np.mean(ratios_all)
        print(f"  mean realised payoff / model price = {m:.3f}   break-even fee = {max((m-1)/m,0)*100 if m>1 else 0:.2f}%  (fee used {FEE*100:.1f}%)")
        summarize("random range flow", rand, H, None)
        summarize("momentum flow", mom, H, None)
        summarize("hindsight (upper bound)", hind, H, None)
        # worst cohort: entries grouped by calendar day, random flow
        days = {}
        for (i,_,_,_,_), r in zip(recs, rand): days.setdefault(i//24, []).append(r)
        dm = {d: np.mean(v) for d,v in days.items()}
        wd = min(dm, key=dm.get)
        print(f"  worst entry-day cohort (random flow): LP {dm[wd]*100:.1f}% per $ staked; days where LP lost: {np.mean([v<0 for v in dm.values()])*100:.0f}%")
        # perp liquidation evidence
        for L in (3,5,10):
            thr = -0.9/L
            long_liq = np.mean([mn<=thr for _,_,_,mn,_ in recs])
            short_liq = np.mean([mx>=0.9/L for _,_,_,_,mx in recs])
            print(f"  {L}x perp wiped out within {hl}: long {long_liq*100:5.1f}%   short {short_liq*100:5.1f}%")
    close = np.array([r[4] for r in rows]); lr = np.diff(np.log(close))
    j = int(np.argmax(np.abs(lr)))
    print(f"\n{name}: biggest 1h move {lr[j]*100:+.1f}%, annualised vol (full year) {lr.std()*math.sqrt(HRS)*100:.0f}%, return over sample {(close[-1]/close[0]-1)*100:+.0f}%")
