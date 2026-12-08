# Overview

**Wickless lets you get paid for where a token's price ends on a date, with no liquidation.** You choose a range or a shape on SOL, BTC, ETH, DOGE or a pair of tokens, pay a stake, and receive a payout that depends on the final price. The most you can lose is what you paid. There is no margin, no funding rate and nothing to liquidate.

## Who it is for

A trader with a view on **where** a token ends, not on **how it gets there**.

- Perpetual futures punish the path. A single wick can liquidate you even when you were right about the end, and funding charges accumulate while you wait.
- Yes or no prediction markets force one strike. You can say "above $60", but not how far above.
- Wickless sits between them: a continuous payoff over the final price, with a capped loss.

| | A typical perpetual | A typical yes or no market | Wickless |
| --- | --- | --- | --- |
| Worst case | Liquidation, sometimes before the move you wanted | Lose the stake | **Lose the stake** |
| Payoff | Linear in price | Yes or no at one strike | **A band, or any shape, of the final price** |
| Ongoing cost | Funding while you hold | Spread on the book | **None. One cost at entry, already shown** |
| Counterparty | An order book | An order book per strike | **A collateralised vault, priced on chain** |
| Price source | Oracle plus funding | The market's own order flow | **Pyth, settled on the median of five prices** |

Typical designs are described in general terms. Exact terms vary by venue.

## How it works in four steps

1. **Pick a market.** An asset or pair and a settlement time: 4 hours, 24 hours or 3 days.
2. **Say where it ends.** Choose Higher, Lower, Near here or Far from here, and the level on the chart.
3. **Pay.** You enter the size of the position. The costs are added on top, and the screen shows what you pay and the most you can get.
4. **Get paid.** At settlement the vault pays by where the price ended, to your wallet. You can also close early at the model price.

## What is live

- Landing page: [wickless.vercel.app](https://wickless.vercel.app). Product: [wickless.vercel.app/app](https://wickless.vercel.app/app).
- Program on Solana devnet: `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`. Test USDC only.
- Assets SOL, BTC, ETH, DOGE and four pairs, with 4 hour, 24 hour and 3 day markets opened by a keeper.

::: warning Devnet beta
Test funds only. The program is unaudited. See [Limits and open items](/reference/limits).
:::
