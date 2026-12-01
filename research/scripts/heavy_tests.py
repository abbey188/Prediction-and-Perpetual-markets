"""Heavy tests after the audit round (1 Dec 2026).
H1 pool break-even fee by flow type, Normal kernel vs empirical kernel fitted before 2025-07-01, on the holdout.
H2 rolling-origin stability: fit on all data before year Y, test on Y.
H3 token/SOL pairs: does a kernel fitted on singles price ratios, or do pairs need their own?
H4 4-hour horizon: does the 24h kernel price a 4h market?
Everything depends only on z = outcome / predicted sd, so pricing and payoffs are vectorised in sd units.
usage: python3 -I heavy_tests.py <data dir> <out.json>
"""
import sys, json, math, glob, os, datetime
import numpy as np
D0 = sys.argv[1]; OUT = sys.argv[2]; SPLIT = 1751328000
rng = np.random.default_rng(20261201)
def load(p): return {r[0]: r[4] for r in json.load(open(p))}
paths = {"BTC": D0 + "/BTC-long.json", "ETH": D0 + "/ETH-USD-long.json", "SOL": D0 + "/SOL-long.json"}
for p in sorted(glob.glob(D0 + "/tok-*.json")):
    nm = os.path.basename(p)[4:-5]
    if nm not in ("MSOL", "JITOSOL", "RAY", "KMNO"): paths[nm] = p
D = {k: load(v) for k, v in paths.items()}
SINGLES = ["BTC", "ETH", "SOL", "BONK", "WIF", "PENGU", "FARTCOIN", "POPCAT", "PNUT", "TRUMP", "W", "JTO", "RENDER", "DRIFT", "ORCA", "PYTH"]
LOW = {"BTC", "ETH", "SOL"}
PAIRS = ["BONK", "WIF", "PENGU", "FARTCOIN", "POPCAT", "PNUT", "TRUMP", "W", "JTO", "RENDER", "DRIFT", "ORCA", "PYTH"]

def samples(ts, c, H):
    """Rows (t, z, m, group-id) where z = H-hour return / predicted sd, m = prior 24h move / predicted sd (vol = max of 7,14,30d, hourly)."""
    lr = np.diff(np.log(c)); cs = np.concatenate([[0], np.cumsum(lr)]); cs2 = np.concatenate([[0], np.cumsum(lr ** 2)])
    def sd(i, w): m = (cs[i] - cs[i - w]) / w; return math.sqrt(max((cs2[i] - cs2[i - w]) / w - m * m, 1e-14))
    out = []
    for i in range(721, len(c) - H, H):
        if ts[i + H] - ts[i] != H * 3600 or ts[i] - ts[i - 720] != 720 * 3600: continue
        s = max(sd(i, 168), sd(i, 336), sd(i, 720)) * math.sqrt(H)
        out.append((ts[i], (c[i + H] / c[i] - 1) / s, (c[i] / c[i - 24] - 1) / s))
    return out
def collect(names, H, pair=False):
    rows = []
    for nm in names:
        if pair:
            common = sorted(set(D[nm]) & set(D["SOL"])); ts = np.array(common); c = np.array([D[nm][t] / D["SOL"][t] for t in common], float)
        else:
            ts = np.array(sorted(D[nm])); c = np.array([D[nm][t] for t in ts], float)
        rows += [(t, z, m, nm) for (t, z, m) in samples(ts, c, H)]
    return rows
GRID = np.linspace(-8, 8, 2049)
def phi(x): return np.exp(-x * x / 2) / math.sqrt(2 * math.pi)
from math import erf
Phi = np.vectorize(lambda x: 0.5 * (1 + erf(x / math.sqrt(2))))
NORMAL = phi(GRID) + GRID * Phi(GRID)
def fit(z):
    z = np.sort(np.asarray(z) - np.mean(z)); cs = np.concatenate([[0], np.cumsum(z)]); n = len(z)
    k = np.searchsorted(z, -GRID); return (cs[n] - cs[k]) / n + GRID * (n - k) / n
def price(T, ka, kb): return (np.interp(-ka, GRID, T) - np.interp(-kb, GRID, T)) / (kb - ka)
def payoff(z, ka, kb): return np.clip((z - ka) / (kb - ka), 0, 1)
RANGES = [(-1, 1), (-2, 0), (0, 2), (-1, 0), (0, 1)]
EVAL = {"ATM [-1,1]": (-1, 1), "[-2,0]": (-2, 0), "[0,2]": (0, 2), "[0.2,1.2]": (0.2, 1.2), "[0.8,1.0]": (0.8, 1.0), "[-1.2,-0.2]": (-1.2, -0.2), "[1.5,2.5]": (1.5, 2.5)}
def calib(T, z):
    return np.mean([abs(price(T, ka, kb) - payoff(z, ka, kb).mean()) for ka, kb in EVAL.values()]) * 100
def shape_edge(T, z):
    p1 = price(T, .2, 1.2); p2 = price(T, -1.2, -.2)
    e1 = (1 - payoff(z, .2, 1.2)) / (1 - p1) - 1; e2 = payoff(z, -1.2, -.2) / p2 - 1
    return np.concatenate([e1, e2]).mean() * 100
def options(T):  # (fair price, payoff fn) for each valid (range, side) under the 4x cap
    opts = []
    for ka, kb in RANGES:
        p = price(T, ka, kb)
        if .25 <= p <= .75: opts.append(((ka, kb), False, p))
        if .25 <= 1 - p <= .75: opts.append(((ka, kb), True, 1 - p))
    return opts
def pay(z, o):
    (ka, kb), short, p = o; f = payoff(z, ka, kb); return (1 - f) if short else f
def flows(T, z, m):
    """gross trader return (= break-even fee) per flow, from fair prices and payouts"""
    n = len(z); opts = options(T); res = {}
    idx = rng.integers(0, len(opts), n); fair = np.array([opts[i][2] for i in idx]); pa = np.array([pay(z[j], opts[i]) for j, i in enumerate(idx)])
    res["retail random"] = (pa.sum(), fair.sum())
    best_p = np.zeros(n); best_f = np.zeros(n)
    allp = np.array([[pay(z, o) for o in opts]]).reshape(len(opts), n); allf = np.array([o[2] for o in opts])
    ratio = allp / allf[:, None]; b = ratio.argmax(axis=0)
    res["hindsight best-of-all"] = (allp[b, np.arange(n)].sum(), allf[b].sum())
    k = rng.integers(0, len(opts), (10, n)); r10 = np.take_along_axis(ratio, k, axis=0); b10 = k[r10.argmax(axis=0), np.arange(n)]
    res["hindsight best-of-10"] = (allp[b10, np.arange(n)].sum(), allf[b10].sum())
    p_up = price(T, .2, 1.2); p_dn = price(T, -1.2, -.2)
    res["shape trader"] = (((1 - payoff(z, .2, 1.2)).sum() + payoff(z, -1.2, -.2).sum()), ((1 - p_up) * n + p_dn * n))
    pm = price(T, -1, 1); f = payoff(z, -1, 1)
    long_ = m > 0
    res["momentum (24h)"] = (np.where(long_, f, 1 - f).sum(), np.where(long_, pm, 1 - pm).sum())
    res["fade (24h)"] = (np.where(long_, 1 - f, f).sum(), np.where(long_, 1 - pm, pm).sum())
    mix = {"retail random": .80, "hindsight best-of-10": .05, "shape trader": .05, "momentum (24h)": .05, "fade (24h)": .05}
    # weight by trade count: scale each flow's sums to its share of n trades
    num = sum(w * res[k][0] / n for k, w in mix.items()); den = sum(w * res[k][1] / n for k, w in mix.items())
    res["MIXED 80/5/5/5/5"] = (num, den)
    return {k: (v[0] / v[1] - 1) * 100 for k, v in res.items()}
out = {}
# ---------- singles
S = collect(SINGLES, 24)
tr = [r for r in S if r[0] < SPLIT]; ho = [r for r in S if r[0] >= SPLIT]
ztr = np.array([r[1] for r in tr]); zho = np.array([r[1] for r in ho]); mho = np.array([r[2] for r in ho])
Tdes = fit(ztr)
print(f"singles: design {len(tr)}, holdout {len(ho)}; design z kurtosis {np.mean(((ztr-ztr.mean())/ztr.std())**4):.1f}")
print("\nH1 break-even fee (= trader gross return, % of fair premium) on holdout, by flow type")
print(f"   {'flow':26}{'Normal':>9}{'empirical':>11}")
fn = flows(NORMAL, zho, mho); fe = flows(Tdes, zho, mho)
for k in fn: print(f"   {k:26}{fn[k]:>+9.2f}{fe[k]:>+11.2f}")
out["H1_all"] = {"normal": fn, "empirical": fe}
for gname, sel in (("LOW vol (BTC, ETH, SOL)", lambda nm: nm in LOW), ("HIGH vol tokens", lambda nm: nm not in LOW)):
    zg = np.array([r[1] for r in ho if sel(r[3])]); mg = np.array([r[2] for r in ho if sel(r[3])])
    a = flows(NORMAL, zg, mg); b = flows(Tdes, zg, mg)
    print(f"\n   {gname}: n={len(zg)}  MIXED break-even fee: Normal {a['MIXED 80/5/5/5/5']:+.2f}%  empirical {b['MIXED 80/5/5/5/5']:+.2f}%   shape trader: Normal {a['shape trader']:+.2f}%  empirical {b['shape trader']:+.2f}%   hindsight-10: {a['hindsight best-of-10']:+.2f}% / {b['hindsight best-of-10']:+.2f}%")
    out["H1_" + gname] = {"normal": a, "empirical": b}
# fee sweep: pool return on premium at each fee for the mixed flow (empirical kernel)
be = fe["MIXED 80/5/5/5/5"]; print(f"\n   pool P&L on premium, mixed flow, empirical kernel, by fee (break-even {be:+.2f}%):")
for f in (0, 1, 2, 3, 5, 8):
    pl = ((1 + f / 100) - (1 + be / 100)) / (1 + f / 100) * 100
    print(f"      fee {f}%  ->  {pl:+.2f}% of premium collected")
out["fee_sweep_breakeven_mixed"] = be
# ---------- H2 rolling origin
print("\nH2 rolling origin: kernel fitted on all data before year Y, scored on Y (singles)")
print(f"   {'year':6}{'n':>6}{'|err| Normal':>14}{'|err| fitted':>14}{'shape edge N':>14}{'shape edge F':>14}")
out["H2"] = {}
for Y in (2023, 2024, 2025, 2026):
    t0 = datetime.datetime(Y, 1, 1, tzinfo=datetime.timezone.utc).timestamp(); t1 = datetime.datetime(Y + 1, 1, 1, tzinfo=datetime.timezone.utc).timestamp()
    zp = np.array([r[1] for r in S if r[0] < t0]); zy = np.array([r[1] for r in S if t0 <= r[0] < t1])
    if len(zp) < 1500 or len(zy) < 300: continue
    T = fit(zp); row = (len(zy), calib(NORMAL, zy), calib(T, zy), shape_edge(NORMAL, zy), shape_edge(T, zy))
    print(f"   {Y:<6}{row[0]:>6}{row[1]:>14.2f}{row[2]:>14.2f}{row[3]:>+14.2f}{row[4]:>+14.2f}"); out["H2"][Y] = row
# ---------- H3 pairs
P = collect(PAIRS, 24, pair=True)
ptr = np.array([r[1] for r in P if r[0] < SPLIT]); pho = np.array([r[1] for r in P if r[0] >= SPLIT])
Tpair = fit(ptr)
print(f"\nH3 token/SOL pairs: design {len(ptr)}, holdout {len(pho)}; pair z kurtosis {np.mean(((ptr-ptr.mean())/ptr.std())**4):.1f}, std {ptr.std():.2f}")
print(f"   {'kernel':28}{'mean |err| pts':>16}{'shape-trader edge':>20}")
for nm, T in (("Normal", NORMAL), ("fitted on singles", Tdes), ("fitted on pairs (design)", Tpair)):
    print(f"   {nm:28}{calib(T, pho):>16.2f}{shape_edge(T, pho):>+19.2f}%")
mpho = np.array([r[2] for r in P if r[0] >= SPLIT]); fp = flows(Tpair, pho, mpho); fs = flows(Tdes, pho, mpho); fnn = flows(NORMAL, pho, mpho)
print(f"   MIXED-flow break-even fee on holdout pairs: Normal {fnn['MIXED 80/5/5/5/5']:+.2f}%, singles kernel {fs['MIXED 80/5/5/5/5']:+.2f}%, pair kernel {fp['MIXED 80/5/5/5/5']:+.2f}%")
out["H3"] = {"normal": [calib(NORMAL, pho), shape_edge(NORMAL, pho)], "singles_kernel": [calib(Tdes, pho), shape_edge(Tdes, pho)], "pair_kernel": [calib(Tpair, pho), shape_edge(Tpair, pho)], "mixed": [fnn["MIXED 80/5/5/5/5"], fs["MIXED 80/5/5/5/5"], fp["MIXED 80/5/5/5/5"]]}
# ---------- H4 4-hour horizon
Q = collect(SINGLES, 4)
q_tr = np.array([r[1] for r in Q if r[0] < SPLIT]); q_ho = np.array([r[1] for r in Q if r[0] >= SPLIT]); T4 = fit(q_tr)
print(f"\nH4 4-hour markets: design {len(q_tr)}, holdout {len(q_ho)}; 4h z kurtosis {np.mean(((q_tr-q_tr.mean())/q_tr.std())**4):.1f}, std {q_tr.std():.2f}")
print(f"   {'kernel':28}{'mean |err| pts':>16}{'shape-trader edge':>20}")
for nm, T in (("Normal", NORMAL), ("24h kernel", Tdes), ("4h kernel (design)", T4)):
    print(f"   {nm:28}{calib(T, q_ho):>16.2f}{shape_edge(T, q_ho):>+19.2f}%")
out["H4"] = {"normal": [calib(NORMAL, q_ho), shape_edge(NORMAL, q_ho)], "k24": [calib(Tdes, q_ho), shape_edge(Tdes, q_ho)], "k4": [calib(T4, q_ho), shape_edge(T4, q_ho)]}
json.dump(out, open(OUT, "w"), indent=1, default=float)
