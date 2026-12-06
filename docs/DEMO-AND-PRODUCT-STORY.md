# Demo and product story

What we show, what each screen element proves, and what must be real in the build. Source for every claim is the program and repository docs, not the design.

## The one-liner (locked 6 Dec)

**Get paid for where a token's price ends, with no liquidation.**

- Who: a trader with a view on where a token ends, not how it gets there ("SOL finishes tomorrow between $140 and $150").
- Problem: perps punish the path (a wick liquidates you even when your view on the end price was right, and funding is charged on top); yes/no markets force one strike and a binary answer, and each strike trades thinly on its own.
- Why scalar: one market per token and time covers every level, so any range or shape has a price instantly, priced on chain from the volatility forecast with no order book.
- Submission, video, deck and README all open with this sentence, then the longer description below.

## The longer sentence

Pick a price range or shape on a Solana token or pair. Pay a stake. You can lose at most the stake. No liquidation, no funding, no order book. Priced on chain, settled on Pyth, paid straight to your wallet.

## Wording that must match the program

| Say | Never say | Why |
| --- | --- | --- |
| "model" for the grey bars and chance of profit | "market thinks" | There is no order book. Prices come from the frozen kernel tables scaled to the HAR volatility forecast, on chain. |
| "most you can lose is what you paid" | "money comes back" | A position can lose the whole stake if the price ends past the floor. |
| "up to 4× what you paid" | 20×, 96×, 800× | Price floor of 25% on the bought side (`PayoutCap`). Leverage in the Trader lens is sensitivity near entry, not payout multiple. |
| "settles on the median of five Pyth prices" | "the price at expiry" | Five first-update proofs; nobody chooses between two prices (`oracle.rs`). |
| "close value" = model value less fee and latency charge | "sell price" | `exit_position`; only if the vault still covers what remains. |
| "paid to your wallet" | "claim" (once auto-credit ships) | Permissionless `claim` paying the owner's USDC account is approved, not built. Until then the button stays. |
| "test USDC, devnet" | anything about real money | Unaudited, devnet only. |

## The demo, in order (about 2 minutes)

| Beat | Show | Claim it proves | Evidence to open after |
| --- | --- | --- | --- |
| 1. Open the app, no wallet | Real SOL price and the real price line, markets with their settle times | No mocked screens or feeds | README "Evidence standard" |
| 2. Get test USDC, enter SOL 24h | Wallet bar, 1,000 test USDC | One wallet, one minute | PRODUCT-STRUCTURE 2.1 |
| 3. Default view: Higher | Five levels, risk bars, multiples ≤ 4×, amount typed | Loss is capped at the stake; payout and risk are visible before you sign | `GuaranteedLoss`, `PayoutCap`, quote views |
| 4. Predictor: Near here | Drag the square; grey model bars vs blue "you"; chance of profit; break-even bracket | Payout slides with where the price ends; any shape on one position | ARCHITECTURE, EXPERIMENTS |
| 5. Open position | One prompt; fresh price attached; "most you can lose" shown first | Price computed on chain; app quote equals program quote | `keeper/src/quote.ts` (equal to 0.0001 USDC) |
| 6. Positions: close early | Close value now, exit | Sell back before expiry; pool backs the exit | `exit_position`, fuzz |
| 7. Settled | Result card, paid to wallet | Median of five Pyth prices; keeper cannot bend it | TRUST-MODEL, `settle` |
| 8. Proof | Terminal: `pnpm audit` | Deployed program is this source; every table, solvency check and settlement verified (54 checks, no key) | FOR-JUDGES |

## Design elements that are only mock in the canvas and must be real in the build

| Element | Real source |
| --- | --- |
| Price line, 1D to 1Y | Coinbase candles via `api/market` (pairs as ratio); the route needs ranges beyond 192 h; live end point from Pyth Hermes |
| Date axis, right price axis | Computed from the real series and range |
| Levels, multiples, chance of profit, cost, close value | The TypeScript engine, an exact port of the program, plus `exitQuote` |
| Entry flag and since-entry line | `PositionOpened` event via `api/activity` (entry price and time are not stored on the position) |
| Grey model bars | Kernel table scaled by the market's sigma, not an order book |
| Refusals (price too old, too large, level not offered) | Program errors in words |

## Build gaps to close before the demo

1. Permissionless `claim` plus keeper step (auto-credit), after tonight's settlements.
2. Wire Close position and close value in Positions.
3. History route for 5D, 1M, 3M, 1Y.
4. Keeper band re-centre decision (ETH/BTC 4h failures were the on-chain band, not a bug).
5. Say in the app and README that settlement is median of five Pyth prices, 30 s freshness, 7-day claim window.
