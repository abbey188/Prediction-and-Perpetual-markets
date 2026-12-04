# Experiments

New analysis done during the hackathon week, with the code in `tools/` and the data it ran on (public Coinbase hourly candles, BTC, ETH, SOL, 1 Jan 2023 to 3 Dec 2026). Each experiment fits on data before 1 Jan 2025 and is scored only on data after it. The numbers below are what the scripts printed.

## 1. Should a market's volatility be updated while it is open?

`tools/exp_intramarket_vol.py`. Today a market's volatility is set once at its open. If volatility jumps afterwards, the vault keeps selling "big move" payoffs at the old price. The program can see, at trade time, the reference price at the open, the spot, and the elapsed fraction `e`. The candidate update uses only those:

`v = sigma^2 + max(0, (D^2 - e * sigma^2) / 2)`  with `D = ln(spot / reference)`  (the "up L=0.5" row below; it only ever raises sigma).

Scores averaged over BTC, ETH and SOL (about 59,000 market-and-entry-time pairs per horizon at 24h). **Pinball** is a proper score of the predicted distribution of the remaining move (lower is better; shown relative to today's static volatility). **Vault vs informed** is the vault's result per contract against a trader who buys the "big move" payoff whenever the move so far implies at least twice the forecast variance (positive means the vault gains; the fee income per contract is about 0.02). **Vault vs random** is the same contract bought at random times.

| Horizon | Variant | Pinball, all | Pinball, large move | Vault vs informed | Vault vs random |
| --- | --- | --- | --- | --- | --- |
| 4 h | static (today) | 0 | 0 | -0.0955 | +0.0043 |
| 4 h | update, L=0.25 | -0.18% | -1.15% | -0.0349 | +0.0119 |
| 4 h | **update, L=0.5 (shipped)** | -0.17% | -1.05% | +0.0015 | +0.0166 |
| 24 h | static (today) | 0 | 0 | -0.0299 | +0.0292 |
| 24 h | update, L=0.25 | -0.06% | -0.43% | +0.0236 | +0.0368 |
| 24 h | **update, L=0.5 (shipped)** | +0.04% | +0.22% | +0.0558 | +0.0416 |
| 3 d | static (today) | 0 | 0 | -0.0338 | +0.0325 |
| 3 d | update, L=0.25 | -0.17% | -1.11% | +0.0182 | +0.0399 |
| 3 d | **update, L=0.5 (shipped)** | -0.13% | -0.96% | +0.0495 | +0.0446 |

The two-sided variant (also lowering volatility after a quiet start) was worse against random flow and is not used; larger weights (L=1) made the distribution score worse and are not used.

**Reading it honestly.** The distribution barely changes: the HAR forecast already captures most of what the move so far says, and the score differences are within a fraction of a percent. What changes is the vault's loss to a trader who acts on the jump: from a loss of 3 to 10% of a contract's payout (more than the fee income) to roughly zero or a gain. The informed strategy is one I chose and the 2x trigger is arbitrary; L was picked from three values by the rule "the vault should not lose to the informed trader at any horizon", so the table is a design justification, not an untouched out-of-sample result. Overlapping windows make the sample count look larger than the independent information it holds.

## 2. The vault's result against random range flow

Same data, 24h markets, a +-0.5 sd band around the spot, long and short, 2% fee on the premium, side price at least 25% (the program's rule):

| | Vault gain, payout units | as a share of premium |
| --- | --- | --- |
| static, long | -0.0020 | -0.42% |
| static, short | +0.0220 | +4.29% |
| with the update, long | -0.0018 | -0.38% |
| with the update, short | +0.0218 | +4.25% |

Long plus short on the same band is +0.020 payout units, which is the fee. The split between the two sides is the realised drift against a zero-drift model: 2.4% of payout units between the sides, more than the fee income per contract (about 1%). It is the same with and without the update, as it should be: the update corrects volatility, not drift. This is why the inventory charge and per-side adjustments matter for any funded pool, and it is the largest open item in the pricing.

## 3. Are the heavy tails glitches?

The ETH/BTC 4h pricing table has kurtosis 54.8. The largest standardised outcomes are dated events (20 May 2024, +14% in a few hours on the ETH ETF news, z of about 20; 9 Nov 2023; 13 Jul 2023), not data errors. The table is meant to be heavy. Removing the events would underprice tails.

## 4. How large should the inventory charge be?

`keeper/src/exp-inventory.ts`. The program's quote has an optional inventory charge `k` (basis points, off today) that grows with how much a trade adds to the book's worst case. This replays the app's exact port of the program's pricing over **2,103 real 24-hour markets** (BTC, ETH, SOL, every day since 1 Jan 2025): a 3,000 USDC vault, 18 hourly entries of 20 to 50 USDC of payout on a +-3 node range around the spot, volatility from the published method, settlement at the price 24 hours later. Several crowds trade it. Base fee 1.5%, surcharge up to 3%.

| Crowd | k = 0 (today) | k = 500 | **k = 1000** | k = 2000 | k = 5000 |
| --- | --- | --- | --- | --- | --- |
| everyone buys long: vault result / premium | +0.92% | +1.90% | **+2.86%** | +4.71% | +9.86% |
| everyone buys short | +2.07% | +2.99% | **+3.88%** | +5.62% | +10.47% |
| balanced (alternating) | +1.54% | +1.82% | **+2.10%** | +2.66% | +4.30% |
| momentum crowd | +3.05% | +3.52% | **+3.99%** | +4.92% | +7.58% |
| contrarian crowd | -0.06% | +0.53% | **+1.11%** | +2.26% | +5.53% |
| fee a trader pays / premium, one-sided crowd | 1.5% | 2.5% | **3.4%** | 5.3% | 10.4% |
| fee a trader pays / premium, balanced crowd | 1.5% | 1.8% | **2.1%** | 2.6% | 4.3% |

**Reading it honestly.**
- On average the vault already makes a small positive result against every crowd here, including a one-sided one (the contrarian crowd is the exception, at break-even). The earlier concern about drift beating the fee is real for the worst crowds and worst days, not for the average.
- **The inventory charge does not reduce risk, it pays for it.** The share of markets losing more than 5% of the vault barely moves (one-sided crowd: 32.4% at k = 0, 32.0% at k = 1000, 29.0% at k = 5000) and the worst market stays near -370 USDC on a 3,000 USDC vault. What reduces the tail is exposure: the slope cap, the 25% price floor, and the pool's per-market and total caps. A third of one-sided markets losing more than 5% of the vault is the number a liquidity provider should be shown.
- The charge is cheap for balanced flow (+0.6 points of premium at k = 1000) and bites on one-sided flow (+1.9 points), which is the intent.
- **k = 1000 is the small value chosen:** it roughly doubles the fee on a one-sided crowd without making a balanced trader pay noticeably more. k = 5000 (the program's maximum) is a 10% fee on one-sided flow and would price users out.
- Flow here is synthetic (the crowds are my definitions); the data and the pricing engine are real. Real flow will differ.

## 5. What is the freedom to pick an older oracle price worth?

A pull oracle lets a trader supply any signed update published within the last `max_age` seconds, and a program cannot tell whether it is the latest. A trader who watches the live price on Hermes can pick the older update that favours them: buy a long band with a price that lags a rise, exit with one that lags a fall. The gain is the position's sensitivity to price times the move over the window.

**Measured with the real engine** (4 hour market, 2% horizon sd, range centred on the money, 100 USDC of payout): the fair-value gap a trader captures by trading at a price 0.8 window-sds stale, against a base fee of 0.75% of the payout.

| band | 90 s window | 45 s | 20 s | 10 s |
| --- | --- | --- | --- | --- |
| 0.5 sd wide | 4.7% | 3.3% | 2.2% | 1.6% |
| 1 sd wide | 3.8% | 2.7% | 1.8% | 1.3% |
| 2 sd wide | 2.7% | 1.9% | 1.3% | 0.9% |

Under the previous defaults (a 90 second window and no charge) the freedom was worth 3 to 6 times the fee on every band, on every trade, for anyone who looked. It was recorded as "bounded by the window and the fee" (security review finding 7); the measurement says it was not bounded by the fee.

**The fix has two parts.** (1) The admin can tighten the freshness limit for trades and exits (`set_protocol_params`, 5 to 120 s). (2) The program charges for the option it grants: `k` times the average absolute change in the position's price when the spot moves one window move up or down, priced with the same pricing code as the quote (so it follows the position's real sensitivity: a band at the money pays it, a deep wing barely does). `k = 1.0` is the default (`lag_k_bps = 10,000`).

**Why `k = 1` and not more.** `tools/exp_latency_edge.py` simulates the price path over the window (0.4 s steps) and gives an adversary the best choice of age and the choice of whether to trade at all. Uncharged, the best age is worth 0.72 to 0.76 window-sds. With a flat charge of `k` window-sds the adversary's remaining edge per trade is 0.145 at `k = 1.0`, 0.09 at 1.25, 0.05 at 1.5, 0.014 at 2.0, because trading only when the gap beats the charge keeps a residual. Charging enough to remove it entirely (`k = 2`) would double the cost to honest users. At `k = 1` the residual is covered by the fee when the window is 45 s or less:

| band | window | charge at `k = 1` (% of payout) | % of premium | adversary residual (0.145 x charge) | base fee (% of payout) |
| --- | --- | --- | --- | --- | --- |
| 0.5 sd | 20 s | 2.76 | 5.2 | 0.40 | 0.75 |
| 0.5 sd | 30 s | 3.38 | 6.3 | 0.49 | 0.75 |
| 0.5 sd | 45 s | 4.14 | 7.6 | 0.60 | 0.75 |
| 0.5 sd | 90 s | 5.84 | 10.4 | **0.85** | 0.75 |
| 1 sd | 30 s | 2.75 | 5.2 | 0.40 | 0.76 |
| 2 sd | 30 s | 1.91 | 3.6 | 0.28 | 0.76 |

So a 90 second window is not safe for narrow bands even with the charge; **the devnet setting is a 30 second window and `k = 1`**, which leaves the adversary about half the fee. Honest users pay the charge too (3.6 to 6.3% of the premium at 30 s), because nothing on chain can tell an honest older update from a strategic one. That cost is the price of a pull oracle at these horizons; a smaller window (the app posts a fresh update in the same bundle, a few seconds old) is the lever, and the charge scales with its square root.

**What this does not cover.** The simulation assumes a driftless random walk and an adversary who sees the true price with no delay; real prices jump (the 4 hour tables have kurtosis 5 to 55), and a jump inside the window is worth more than a Gaussian move. The charge and the window are parameters for that reason; the fee is the backstop.

## 6. Reproduce

```
python3 tools/fetch_candles.py <dir> 2023-01-01 BTC-USD ETH-USD SOL-USD
python3 tools/exp_intramarket_vol.py <dir> 24      # also 4 and 72
cd keeper && npx tsx src/exp-inventory.ts <dir> 3000   # the inventory charge replay (about 3 minutes)
python3 tools/exp_latency_edge.py                       # the oracle price-choice simulation (section 5)
python3 tools/heldout_calibration.py <candle dir> docs/CALIBRATION.md   # held-out calibration of every table
```
