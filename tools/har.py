"""HAR volatility forecast (Corsi 2009 style, on hourly returns): forecast the next H hours' realised variance from the last 1, 7 and 30 days.
log(mean hourly variance over the next H hours) = b0 + b1 log RV(24h) + b2 log RV(168h) + b3 log RV(720h), fitted by least squares per series.
The same function is used to fit the pricing tables and, later, by the keeper to set each market's volatility, so the two agree.
Measured out of sample (2023 to 2025, 7 series): lower worst-contract edge at 24h and 3d in every year; at 4h the older max-of-windows rule is kept."""
import math, numpy as np
class Series:
    def __init__(s, ts, c):
        s.ts = np.asarray(ts); s.c = np.asarray(c, float); lr = np.concatenate([[0], np.diff(np.log(s.c))])
        s.cs2 = np.concatenate([[0], np.cumsum(lr ** 2)]); s.cs = np.concatenate([[0], np.cumsum(lr)])
        s.bad = np.concatenate([[0], np.cumsum(np.abs(lr) > 0.4)])      # single-hour jumps over 40% are data glitches, not markets
        s.beta = {}; s.smear = {}
    def rv(s, i, w): return max((s.cs2[i] - s.cs2[i - w]) / w, 1e-14)
    def ok(s, i, H): return i >= 721 and i + H < len(s.c) and s.ts[i + H] - s.ts[i] == H * 3600 and s.ts[i] - s.ts[i - 720] == 720 * 3600 and s.bad[i + H] - s.bad[i - 720] == 0
    def features(s, i): return np.array([1.0, math.log(s.rv(i, 24)), math.log(s.rv(i, 168)), math.log(s.rv(i, 720))])
    def fit(s, H, step=6):
        X, Y = [], []
        for i in range(721, len(s.c) - H, step):
            if not s.ok(i, H): continue
            X.append(s.features(i)); Y.append(math.log(max((s.cs2[i + H] - s.cs2[i]) / H, 1e-14)))
        X = np.array(X); Y = np.array(Y); b = np.linalg.lstsq(X, Y, rcond=None)[0]
        s.beta[H] = b; s.smear[H] = float(np.mean(np.exp(Y - X @ b)))   # Duan smearing: the mean of exp(log forecast) is biased low, this restores the scale
        return b
    def sigma(s, i, H):  # forecast sd of the H-hour return, as a fraction of price
        return math.sqrt(math.exp(float(s.features(i) @ s.beta[H])) * s.smear[H] * H)
    def maxwin(s, i, H):  # the earlier rule: the largest of the 7, 14 and 30 day hourly volatilities, scaled to H hours
        def sd(w): m = (s.cs[i] - s.cs[i - w]) / w; return math.sqrt(max((s.cs2[i] - s.cs2[i - w]) / w - m * m, 1e-14))
        return max(sd(168), sd(336), sd(720)) * math.sqrt(H)
