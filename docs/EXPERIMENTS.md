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

## 4. Reproduce

```
python3 tools/fetch_candles.py <dir> 2023-01-01 BTC-USD ETH-USD SOL-USD
python3 tools/exp_intramarket_vol.py <dir> 24      # also 4 and 72
```
