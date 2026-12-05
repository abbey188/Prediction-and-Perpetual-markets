# UI audit: what each element says versus what the program does

Checked 5 Dec against the program, `docs/QUOTE-VIEWS.md`, `docs/TRUST-MODEL.md` and normal trading screens. Verdict: keep, reword, add, or build.

| Element | What a user will read | What is actually true | Verdict |
| --- | --- | --- | --- |
| Level list ("Higher", $138.33, 2.5x) | "Pays if it ends higher than $138.33" | It is a ramp, not a switch. Nothing below the level, more the further above, full at the cap (level + 2.2 widths). | Reworded: "Starts paying when the price ends above", with "full at $148.27" under the list. |
| Multiples (1.4x to 3.9x) | A promise | The most you get at the cap. The price floor of 25% caps it at 4x. | Keep. Consider "up to". |
| Risk bars | Likelihood | Derived from the model's chance of profit. | Keep. |
| Grey bars | The market's view | The kernel table scaled by volatility. No order book. | Labelled "model". |
| Chance of profit | A forecast | Model probability that the payout exceeds the cost. | Keep, call it an estimate in docs. |
| Break-even | Jargon | The settlement price at which the payout equals the cost. | Pro only, now "Break-even $142.67 (+1.0%)". |
| Fair price | Model value | Premium before fee, from `Quoted.fair`. | Renamed from "Model value". |
| Fee and price-lag charge | Two costs | `Quoted.fee_bps` and `Quoted.lag`. Already inside the cost. | Pro shows both. Default says "Fee of $0.24 included in the cost". |
| If you closed right away | Close value | `exit_position` pays model value less exit fee and latency charge. | Renamed from "Close value now". |
| Position worth right after opening | A loss | A new position is worth a few percent below its cost because of the fee and lag. | Explain once on the position screen. Build note. |
| "If SOL ends at" table | Market levels | Payout at fixed model levels (about plus or minus 0.4 and 1.3 widths). | Shown in all three views. |
| 4h / 24h / 3d chips | Durations | Three separate markets, each settling at a fixed time, each with an entry window. | Disabled state needed: "closed for new positions, opens at 18:00" (Flow board). |
| Price line | The price | Pyth for the live end, Coinbase candles for history. They can differ slightly. | Say so in docs. |
| Hatching | Unavailable | Levels refused by `SlopeCap`, minimum width or the grid window. | Keep. |
| Amount chips $25 to $500 | Any size | Limited by vault cover (payout up to 4x) and the pool's per-market cap. | Refusal copy: "cannot take that size right now, try $31.20 or check back later". |
| "Paid to your wallet" | Automatic | Needs the permissionless `claim` change. Until then there is a Claim button. | Program change pending. |
| Faucet + | Free money | One claim per 6 hours. | Cooldown state added to Flow. |

## Capacity needed for the amount chips

A position can pay up to 4x its cost, so a $500 position can owe $2,000. Each pool market is funded up to `max_market_bps` of the pool's NAV, so the pool needs about 4x the largest stake you want to demo divided by that share. Pool deposits and withdrawals open 6 Dec 03:27 to 07:27 UTC. Admin-funded markets take a larger `SEED_USDC` in the keeper variables. Neither can be done from this container (no admin key here).
