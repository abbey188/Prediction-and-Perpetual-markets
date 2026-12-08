# Submission text (Solana Perps and Prediction Markets)

## Name
Wickless

## One line
Get paid for where a token's price ends, with no liquidation.

## Short description
Pick a range or a shape on where SOL, BTC, ETH or a token pair ends on a date. Pay a stake. The most you can lose is what you paid, and it pays by degree, up to 4 times that, straight to your wallet. No margin, no funding, nothing to liquidate.

## Who it is for, and the problem
A trader with a view on where a token ends, not how it gets there. Perps punish the path: a wick liquidates you even when you were right about the end, and funding bleeds you while you wait. Yes or no prediction markets force one strike, so you cannot say how far. Wickless sits between them.

## How it works
- A position is a payoff over the final price: a band (higher, lower, near, far) or any shape, on a token or a ratio of two tokens.
- It is priced on chain from fixed tables fitted on historical data, a volatility forecast held inside on-chain bounds, and Pyth prices. There is no order book and no one quoting you.
- Every position is backed by a fully collateralised vault. The program refuses a position the vault could not pay at any final price.
- Each trade posts its own fresh Pyth price in the same transaction. Settlement uses the median of five Pyth prices. Anyone can claim for the owner, and the payout goes to the owner's USDC account.
- You can close early at the model price, or hold and be paid at expiry.

## Why Solana
Pricing runs on chain at every trade, a pull oracle (Pyth) delivers a fresh price inside the trade transaction, and opening, closing and claiming cost cents and settle in seconds.

## What is live
- Landing page and product: https://wickless.vercel.app and https://wickless.vercel.app/app
- Program on devnet: EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu
- Markets on SOL, BTC, ETH and pairs, 4 hour, 24 hour and 3 day settlement, with a keeper that opens, settles and cleans up markets.
- Tested end to end on the live site: open a position, see it priced, close it early, and claim at expiry, with real devnet transactions (`docs/devnet-evidence.md`).

## Verify it
- `docs/FOR-JUDGES.md`: a five-minute path through the repository.
- `pnpm audit` in `keeper/`: checks that the deployed program is this source and every pricing table is the generated data. No key needed.
- `docs/REVIEW-CHART-AND-PRICING.md`: where every number on screen comes from, with a checklist.

## Honest limits
- Devnet and test USDC only. Unaudited.
- Short markets cost more to enter because their vaults are small. A 4 hour position can cost 15 to 28% round trip today; 3 day markets cost 5 to 7%. Fee settings and vault funding are admin controls and are being tuned (`docs/REVIEW-CHART-AND-PRICING.md`).
- A new user needs a Solana wallet and devnet SOL for fees; an embedded wallet is the next step.
