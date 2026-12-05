# What the final design needs from the program, keeper and app

Checked against `programs/wickless/src/lib.rs` and `docs/QUOTE-VIEWS.md` on 5 Dec.

## Program: one change

| Change | Why the design needs it | Scope |
| --- | --- | --- |
| Permissionless `claim` that pays the owner's USDC account and closes the position to the owner | The design says "the result goes straight to your wallet", with no Claim button. Today `claim` needs the owner's signature. | Approved by the owner. Keeper adds a claim step after settlement. Re-run the regression, fuzz and audit (62/62), update the IDL and app, upgrade devnet after the 3-day settlements. |

## Program: no change needed

| Design element | Where it comes from |
| --- | --- |
| Entry price and time on the entry flag | `PositionOpened.spot` and the transaction time, read through `api/activity`. Not stored on the position. |
| Fee, price lag, model value in Pro | `Quoted { fair, fee_bps, lag, premium, worst }`. |
| Close value now and Close position | `exit_position` and the app's `exitQuote` (exact to the micro-USDC). |
| Levels up to 3.9×, "level not offered" hatching | The engine refuses what the program refuses (`PayoutCap`, `SlopeCap`, min width, grid window). The hatch is the engine's answer per level. |
| Grey "model" bars and chance of profit | Second difference of the kernel table L(d), scaled by the market's volatility; chance of profit is the probability mass where payout exceeds cost. Add to the app engine. |
| "Settles on the median of five Pyth prices" | Already how `settle` works. |

## Keeper and data

- All three markets (4h, 24h, 3d) must be open for every asset at once; the chips on the chart assume it. Check `registry.json` and the keeper schedule.
- Keeper band decision (ETH/BTC and BTC 4h outside the on-chain volatility band). Run `bounds.ts` as a dry run, then `--apply` with the admin key if approved.
- History route for 5D, 1M, 3M and 1Y (the route serves up to 192 h).

## Not changing

Time taper, per-position entry storage, and any payout above 4× (the design no longer shows one).
