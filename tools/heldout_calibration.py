"""Held-out calibration of the pricing tables.

Fits each table (and, for 24h and 3d, the HAR volatility coefficients) ONLY on data before a split date, then prices ranges on the data after it, the way the
program would have priced them: standardised outcome z = (price at horizon / price now - 1) / forecast sd, table L(d) = E[(z + d)+], range price
(L(-a) - L(-b)) / (b - a) (a call spread). For each band it compares the table's price with the average payoff the band actually paid out of sample, in
percentage points of the payout, with the standard error of that average. Output: a markdown report.
  usage: python3 tools/heldout_calibration.py <candle dir> docs/CALIBRATION.md [split unix time, default 2025-01-01]
The candle dir holds hourly Coinbase candles per symbol (rows: time, low, high, open, close, volume): SOL-long.json BTC-long.json ETH-USD-long.json DOGE-USD-long.json.
"""
import sys, os, json, math
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from har import Series

D0, OUT = sys.argv[1], sys.argv[2]
SPLIT = int(sys.argv[3]) if len(sys.argv) > 3 else 1735689600   # 2025-01-01
FILES = {"SOL": "SOL-long.json", "BTC": "BTC-long.json", "ETH": "ETH-USD-long.json", "DOGE": "DOGE-USD-long.json"}
D = {k: {r[0]: r[4] for r in json.load(open(os.path.join(D0, f)))} for k, f in FILES.items()}
BANDS = [(-0.5, 0.5, "1 sd band at the money"), (0.0, 1.0, "1 sd band above"), (-1.0, 0.0, "1 sd band below"), (-2.0, 2.0, "4 sd wide band"), (0.5, 2.0, "upper wing 0.5 to 2 sd"), (-2.0, -0.5, "lower wing -2 to -0.5 sd"), (1.5, 3.5, "far upper wing 1.5 to 3.5 sd")]
G = np.linspace(-8, 8, 2049)

def fit_table(z):
    """L(d) = E[(z + d)+] on G, with z demeaned by its own mean (returned): exactly tools/fit_kernels.py."""
    mu = float(np.mean(z)); z = np.sort(np.asarray(z) - mu); cs = np.concatenate([[0], np.cumsum(z)]); n = len(z); k = np.searchsorted(z, -G)
    return (cs[n] - cs[k]) / n + G * (n - k) / n, mu
def loss(L, d): return float(np.interp(d, G, L))
def price(L, a, b): return (loss(L, -a) - loss(L, -b)) / (b - a)

def outcomes(ts, c, H, step, split):
    """(train z list, test z list) for one series and horizon; the volatility forecast uses only data before the sample's own time, and the HAR
    coefficients only data before the split."""
    ts = np.asarray(ts); c = np.asarray(c, float); S = Series(ts, c); use_har = H >= 24
    lr = np.diff(np.log(c)); cs = np.concatenate([[0], np.cumsum(lr)]); cs2 = np.concatenate([[0], np.cumsum(lr ** 2)])
    def sd(i, w): m = (cs[i] - cs[i - w]) / w; return math.sqrt(max((cs2[i] - cs2[i - w]) / w - m * m, 1e-14))
    cut = int(np.searchsorted(ts, split))
    if use_har:
        X, Y = [], []
        for i in range(721, cut - H, 6):
            if not S.ok(i, H): continue
            X.append(S.features(i)); Y.append(math.log(max((S.cs2[i + H] - S.cs2[i]) / H, 1e-14)))
        X = np.array(X); Y = np.array(Y); b = np.linalg.lstsq(X, Y, rcond=None)[0]; S.beta[H] = b; S.smear[H] = float(np.mean(np.exp(Y - X @ b)))
    tr, te = [], []
    for i in range(721, len(c) - H, step):
        if not S.ok(i, H): continue
        z = (c[i + H] / c[i] - 1) / (S.sigma(i, H) if use_har else max(sd(i, 168), sd(i, 336), sd(i, 720)) * math.sqrt(H))
        if i + H < cut: tr.append(z)          # the outcome is known before the split
        elif i >= cut: te.append(z)           # the whole sample lies after it (outcomes straddling the split are dropped)
    return tr, te

def series_for(name):
    if "/" in name:
        a, b = name.split("/"); common = sorted(set(D[a]) & set(D[b])); return np.array(common), np.array([D[a][t] / D[b][t] for t in common], float)
    ts = np.array(sorted(D[name])); return ts, np.array([D[name][t] for t in ts], float)

SERIES = ["SOL", "BTC", "ETH", "DOGE", "BTC/SOL", "ETH/SOL", "ETH/BTC", "DOGE/SOL"]
HORIZONS = [(4, 4), (24, 24), (72, 24)]
rows, band_rows, worst = [], [], []
for name in SERIES:
    ts, c = series_for(name)
    for H, step in HORIZONS:
        if "/" in name and H == 72: continue      # three day pair markets are off
        tr, te = outcomes(ts, c, H, step, SPLIT)
        if len(tr) < 500 or len(te) < 200: continue
        L, mu = fit_table(tr); zt = np.asarray(te) - mu
        # the effective number of independent samples: overlapping windows (3 day horizon, 24 h step) count a third
        neff = len(zt) * (step / H if step < H else 1)
        srt = np.sort(np.asarray(tr) - mu); pit = np.searchsorted(srt, zt) / len(srt)
        ks = float(np.max(np.abs(np.sort(pit) - (np.arange(len(pit)) + 0.5) / len(pit))))
        rows.append((name, H, len(tr), len(te), float(np.mean(te)), float(np.std(zt)), float(np.mean(pit < 0.05)), float(np.mean(pit > 0.95)), ks, 1.36 / math.sqrt(neff)))
        for a, b, label in BANDS:
            pred = price(L, a, b); pay = np.clip((zt - a) / (b - a), 0, 1); real = float(np.mean(pay)); se = float(np.std(pay)) / math.sqrt(max(neff, 1))
            err = 100 * (pred - real); band_rows.append((name, H, label, 100 * pred, 100 * real, err, 100 * se))
            worst.append((abs(err), name, H, label, err, 100 * se))
worst.sort(reverse=True)
out = []
out.append("# Held-out calibration of the pricing tables\n")
out.append(f"Generated by `tools/heldout_calibration.py`. Every table and every HAR coefficient set below was fitted only on data before {np.datetime64(SPLIT, 's').astype('datetime64[D]')} and then used to price ranges on the data after it, as the program would have priced them. The deployed tables are fitted on all the data, so this is an estimate of how a table fitted without the most recent period performs on that period, not a description of the deployed tables themselves.\n")
out.append("Reading the numbers: a price error of +1.0 means the table charged one percentage point of the payout more than the band paid on average; the fee is 1.5% of the price, about 0.75 points on a band priced at 50%. `se` is the standard error of the realised average, so an error inside about two `se` is noise. The 3 day horizon uses overlapping windows; its `se` is computed from a third of the samples.\n")
out.append("## Distribution of the standardised outcome out of sample\n")
out.append("| series | horizon | train n | test n | mean z (drift) | sd of z | P(PIT<5%) | P(PIT>95%) | KS | KS 5% limit |\n|---|---|---|---|---|---|---|---|---|---|")
for r in rows: out.append(f"| {r[0]} | {r[1]}h | {r[2]} | {r[3]} | {r[4]:+.3f} | {r[5]:.3f} | {r[6]:.3f} | {r[7]:.3f} | {r[8]:.3f} | {r[9]:.3f} |")
out.append("\nA well-calibrated table gives sd of z near 1, tail frequencies near 0.05 and a KS distance under its limit. The mean of z is the drift the model assumes away.\n")
out.append("## Price error by band (points of payout; positive = the table overcharged)\n")
out.append("| series | horizon | band | table price % | realised % | error | se |\n|---|---|---|---|---|---|---|")
for r in band_rows: out.append(f"| {r[0]} | {r[1]}h | {r[2]} | {r[3]:.1f} | {r[4]:.1f} | {r[5]:+.2f} | {r[6]:.2f} |")
inside = sum(1 for w in worst if w[0] <= 2 * w[5]); total = len(worst)
out.append(f"\n**{inside} of {total} band prices are within two standard errors of what the band paid out of sample; {sum(1 for w in worst if w[0] <= 0.75)} are within the 0.75 point fee.**\n")
under = [w for w in worst if w[4] < -2 * w[5]]; over = [w for w in worst if w[4] > 2 * w[5]]
byh = {}
for r in band_rows: byh.setdefault(r[1], []).append(r[5])
out.append(f"Direction matters more than size: **{len(under)}** band prices were too low by more than two standard errors (the vault undercharged; the worst is {min((w[4] for w in worst), default=0):+.2f} points) and **{len(over)}** too high by more than two (traders overpaid). Mean error by horizon: " + ", ".join(f"{h}h {sum(v) / len(v):+.2f}" for h, v in sorted(byh.items())) + " points.\n")
out.append("Largest errors:\n")
for w in worst[:8]: out.append(f"- {w[1]} {w[2]}h, {w[3]}: {w[4]:+.2f} points (se {w[5]:.2f})")
open(OUT, "w").write("\n".join(out) + "\n")
print(f"wrote {OUT}: {inside}/{total} within two standard errors")
