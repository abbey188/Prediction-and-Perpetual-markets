"""What is the freedom to pick an older oracle price worth, and what charge neutralises it?

A pull oracle lets a trader supply any signed update published within the last `window` seconds; the program cannot tell whether it is the latest.
A trader who watches the live price can therefore choose the older update that favours them. For a payoff with slope Delta (payout per unit of price)
the gain is Delta * (S_now - S_chosen). This script simulates the price over the window as a Brownian path (grid of 0.4 s, Pyth's update rate) and measures
the best net edge an adversary can get when the program charges  k * sigma_window * Delta  up front (sigma_window is the price's sd over the freshness LIMIT,
not over the age of the supplied update, so it cannot be gamed), where k is `lag_k_bps` / 10,000. The adversary trades only when the gain beats the
charge (the selection option) and picks the best age each time.

Result used for the default (k = 1.0): the mean gain from choosing the best age is 0.72 to 0.76 sd of the window move; a charge of 1.0 sd leaves the
adversary a residual of about 0.08 sd, which the 1.5% base fee covers for every band the product admits (see docs/EXPERIMENTS.md). The program also
lets the admin shorten the window (set_protocol_params, 5 to 120 s), which shrinks both the charge and the residual.
Run:  python3 tools/exp_latency_edge.py
"""
import numpy as np

rng = np.random.default_rng(1)
STEP = 0.4
print("window  k     adversary net edge / sqrt(window s)     (gain from the best age, uncharged: 0.72 - 0.76)")
for w in (20, 45, 90):
    a = np.arange(1, int(w / STEP) + 1) * STEP
    B = np.cumsum(rng.standard_normal((200_000, len(a))) * np.sqrt(STEP), axis=1)   # price move over the last a seconds, in sd of one second
    best = B.max(axis=1)
    for k in (0.0, 0.5, 0.8, 1.0, 1.25, 1.5, 2.0):
        net = np.maximum(best - k * np.sqrt(w), 0).mean() / np.sqrt(w)
        print(f"{w:>5} s  {k:<4}  {net:6.3f}")
