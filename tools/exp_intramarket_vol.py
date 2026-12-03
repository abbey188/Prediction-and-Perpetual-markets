"""Experiment: should a market's volatility be updated while it is open, using how far the price has already moved?

Today a market's volatility sigma is set once, when it opens, and every later trade is priced with sigma * sqrt(time left). If volatility jumps
after the open, the vault keeps selling "big move" payoffs at the old price: a trader who watches the price can buy them cheaply (adverse selection).
The program can see, at trade time, the reference price at the open, the spot now and the elapsed fraction e, so it could update sigma from the
displacement D = ln(spot / ref) alone, with no new data:

    v_eff = (1 - lam) * sigma^2 + lam * D^2 / e,     lam = L * e   (more weight as more of the epoch has been observed)
    sigma_eff = sqrt(v_eff)                          'up' variant: only when D^2 / e > sigma^2

Out of sample: HAR coefficients and the standardised outcome distribution are fitted on data before 2025-01-01; every market from 2025-01-01 on is scored.
Scores: (1) pinball loss of the predicted distribution of the remaining move (a proper score; lower is better), (2) the vault's result against a
trader who buys the 'big move' payoff whenever the displacement so far is large, (3) the vault's result against random flow (must not get worse).

usage: python3 exp_intramarket_vol.py <candle dir> [H=24]
"""
import sys, json, math, datetime
import numpy as np
from har import Series

d, H = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 24
CUT = int(datetime.datetime(2025, 1, 1, tzinfo=datetime.timezone.utc).timestamp())
TAUS = np.arange(0.05, 0.951, 0.05)
FEE = 0.02

def load(p):
    rows = sorted(json.load(open(f"{d}/{p}.json")), key=lambda r: r[0]); ts = np.array([r[0] for r in rows]); c = np.array([r[4] for r in rows], float)
    return ts, c

def run(product):
    ts, c = load(product); n_tr = int(np.searchsorted(ts, CUT))
    tr = Series(ts[:n_tr], c[:n_tr]); tr.fit(H); full = Series(ts, c); full.beta[H] = tr.beta[H]; full.smear[H] = tr.smear[H]
    # standardised whole-horizon outcomes in the training period: the distribution the pricing tables are fitted on
    Z = np.array([math.log(c[i + H] / c[i]) / full.sigma(i, H) for i in range(721, n_tr - H, 6) if full.ok(i, H)])
    Z = Z - Z.mean(); Q = np.quantile(Z, TAUS); zs = np.sort(Z)
    rows = []   # (sigma0, e, D, R)
    for i in range(max(n_tr, 721), len(c) - H, 6):
        if not full.ok(i, H): continue
        s0 = full.sigma(i, H)
        for k in range(max(1, H // 8), H, max(1, H // 8)):
            spot = c[i + k]; rows.append((s0, k / H, math.log(spot / c[i]), math.log(c[i + H] / spot)))
    return np.array(rows), Q, zs

def sigma_eff(s0, e, D, lam, mode):
    v = D * D / e; base = s0 * s0
    if mode == "up": v = np.maximum(v, base)
    l = np.clip(lam * e, 0, 0.95); return np.sqrt((1 - l) * base + l * v)

def pinball(R, s_rem, Q):
    q = s_rem[:, None] * Q[None, :]; u = R[:, None] - q
    return np.mean(np.maximum(TAUS * u, (TAUS - 1) * u), axis=1)

def bigmove_price(zs, s_eff_rem, s_base_rem):
    # expected payoff of clip(|R| / s_base, 0, 1) when R = s_eff * Z, Z from the empirical standardised distribution (subsampled for speed)
    z = zs[:: max(1, len(zs) // 400)]; return np.mean(np.clip(np.abs(s_eff_rem[:, None] * z[None, :]) / s_base_rem[:, None], 0, 1), axis=1)

print(f"horizon {H}h, test period 2025-01-01 to now, fee {FEE:.0%} of premium")
tot = {}
for prod in ["BTC-USD", "ETH-USD", "SOL-USD"]:
    A, Q, zs = run(prod); s0, e, D, R = A.T; n = len(A)
    base_rem = s0 * np.sqrt(1 - e); trig = (D * D / e) > 2.0 * s0 * s0          # displacement implies at least twice the forecast variance rate
    res = {}
    for name, lam, mode in [("static (today)", 0, "up")] + [(f"{m} L={l}", l, m) for m in ("up", "two") for l in (0.25, 0.5, 1.0)]:
        se = sigma_eff(s0, e, D, lam, mode); rem = se * np.sqrt(1 - e)
        pl = pinball(R, rem, Q); price = bigmove_price(zs, rem, base_rem); pay = np.clip(np.abs(R) / base_rem, 0, 1)
        informed = (price * (1 + FEE) - pay)[trig]                              # vault result per trade, informed trader buys 'big move' when triggered
        uninformed = (price * (1 + FEE) - pay)                                 # random flow: buy 'big move' at a random time
        res[name] = (pl.mean(), pl[trig].mean(), informed.mean(), uninformed.mean(), price[trig].mean())
    b = res["static (today)"]
    print(f"\n{prod}: {n:,} (market, entry time) pairs, {trig.sum():,} with a large displacement so far ({trig.mean():.1%})")
    print(f"  {'variant':18} {'pinball all':>12} {'pinball big-D':>14} {'vault vs informed':>18} {'vault vs random':>16}   (informed: payoff units per contract; positive = vault gains)")
    for k, v in res.items():
        print(f"  {k:18} {v[0] / b[0] - 1:>+11.2%} {v[1] / b[1] - 1:>+13.2%} {v[2]:>+18.4f} {v[3]:>+16.4f}")
    for k, v in res.items(): tot.setdefault(k, []).append((v[0] / b[0] - 1, v[1] / b[1] - 1, v[2], v[3]))
print("\naverage over the three assets:")
for k, v in tot.items(): v = np.mean(v, axis=0); print(f"  {k:18} pinball all {v[0]:+.2%}   big-D {v[1]:+.2%}   vault vs informed {v[2]:+.4f}   vault vs random {v[3]:+.4f}")
