# Submission text

Paste each block into the matching field. Character counts are in brackets.

## Project name
Wickless

## Short description (232 of 280)
Get paid for where a token's price ends, with no liquidation. Pick a range or shape on SOL, BTC, ETH or a pair, pay a stake, and lose at most what you paid. Priced on chain, backed by a vault, settled on Pyth. Live on Solana devnet.

## Full description, markdown (3719 of 5000)
## Get paid for where a token's price ends, with no liquidation

**Wickless** lets you pick a range or draw a shape on where **SOL, BTC, ETH, DOGE or a token pair** ends on a date. You pay a stake. **The most you can lose is what you paid**, and the position pays by degree, up to **4x** what you paid, straight to your wallet. No margin, no funding rate, no order book, nothing to liquidate.

### The problem
A trader often has a view on **where** a token ends, not **how it gets there**.
- **Perpetuals punish the path.** One wick can liquidate you even when you were right about the end, and funding bleeds you while you wait.
- **Yes or no prediction markets force one strike.** You can say "above $60", but not how far above.

Wickless sits between them: a continuous payoff over the final price, with a capped loss. It is for anyone with a view on a price on a date, and also for protection: a capped cost for cover if a token you are owed ends lower.

### How it works
- **Payoff.** A ramp (Higher, Lower) or any shape (Near here, Far from here, or one you draw) on a 65-node price grid, over 4 hour, 24 hour and 3 day markets.
- **Priced on chain.** Fair value comes from a frozen loss table fitted on data before 2025, a volatility forecast held inside on-chain bounds, the live Pyth price and the time left. The app's TypeScript engine is an exact integer port of the program's arithmetic, so a quote equals the amount charged.
- **One visible cost.** You enter the position size; the fee, an inventory charge and a price-lag charge are added on top and shown before you sign. Costs are about 2 to 3% round trip on a deep market.
- **Collateralised vault.** A position is admitted only if its market's vault covers the worst case at every final price, so the vault can never owe more than it holds.
- **Settlement.** The median of five Pyth prices, each the first update at its slot time. Anyone can settle. `claim` needs no signature and pays only an account the owner controls.

### Why Solana
Pricing runs on chain at every trade, and each trade posts a fresh Pyth price in the same transaction. Opening, closing early and claiming cost cents and settle in seconds.

### What is built and live
- **Anchor program** on devnet: `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`. Range and shape positions, pricing tables and calibrator, oracle reads, settlement, claims, early exit, a curated treasury pool.
- **Keeper** running every five minutes on GitHub Actions: opens markets, records settlement slots, settles, voids stuck markets, claims for owners.
- **App** at wickless.vercel.app/app: markets, trade screen with payout ladder and chart (zoom, pan), positions with live worth, close early and claim.
- **Landing page** and **documentation site** with every formula, chart and fee table, generated from the same engine the app uses.
- **Verification:** `pnpm audit` checks the deployed program equals this source, every pricing table equals the repository data, every market passes the program's solvency check, and every settlement is recomputed. Unit tests, a local-validator regression with real cloned Pyth accounts, a fuzzer, and 779 mutations of the pricing, pool and oracle arithmetic.

### Try it
Install Phantom on devnet, get devnet SOL from faucet.solana.com, open the app, press **+** to claim 1,000 test USDC, pick SOL 3 day, choose Higher or Lower and a level, and open a position. Close early at the model price, or wait for it to settle.

### Honest limits
Devnet and test USDC only, and unaudited. One oracle (Pyth). Vaults are funded with test USDC by the admin ($10,000 per 4 hour and 24 hour market, about $102,000 for the main 3 day markets), so the markets depend on the keeper continuing to open them. The full list is in the repository (`docs/GAPS.md`).

## Links
- **GitHub repository:** https://github.com/abbey188/Wickless
- **Demo URL:** https://wickless.vercel.app/app
- **Pitch video URL:** (your video)
- **Technical video URL:** (your video)
- Also useful if there is an "other links" field: documentation https://wickless-docs.vercel.app, landing page https://wickless.vercel.app, keeper https://github.com/abbey188/wickless-keeper
