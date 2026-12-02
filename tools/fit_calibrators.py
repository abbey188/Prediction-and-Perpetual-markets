"""Seed histograms for the on-chain calibrators: the standardised outcomes (return over the horizon / HAR forecast) of each launch asset, in 256 bins over [-8, 8].
`prior` counts every outcome once and never changes on-chain; `bins` weights recent outcomes more (half-life 180 epochs at 24h, 60 at 3 days), the same decay the program applies.
usage: python3 fit_calibrators.py <candle dir> <out .json>"""
import sys, json, math, os
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from har import Series
D0, OUT = sys.argv[1], sys.argv[2]
W = 1 << 20
def load(n): return {r[0]: r[4] for r in json.load(open(f"{D0}/{n}-USD.json"))}
out = {}
for name in ["SOL", "BTC", "ETH", "DOGE"]:
    D = load(name); ts = np.array(sorted(D)); c = np.array([D[t] for t in ts], float); s = Series(ts, c)
    for label, H, half in (("24H", 24, 180), ("3D", 72, 60)):
        s.fit(H); z = []
        for i in range(721, len(c) - H, H):
            if s.ok(i, H): z.append((c[i + H] / c[i] - 1) / s.sigma(i, H))
        z = np.array(z); b = np.clip(np.floor((z + 8) * 16).astype(int), 0, 255)
        age = np.arange(len(z))[::-1]; w = W * 0.5 ** (age / half)
        prior = np.bincount(b, minlength=256) * W; bins = np.bincount(b, weights=w, minlength=256)
        out[f"{name}_{label}"] = {"n": int(len(z)), "decay_ppm": int(round(0.5 ** (1 / half) * 1e6)), "prior": [int(x) for x in prior], "bins": [int(round(x)) for x in bins]}
        print(name, label, len(z), "outcomes; decay ppm", out[f"{name}_{label}"]["decay_ppm"])
json.dump(out, open(OUT, "w"))
