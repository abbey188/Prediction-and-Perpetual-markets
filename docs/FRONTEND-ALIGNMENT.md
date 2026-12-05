# What the design shows versus what is built

Checked against `programs/wickless`, `app/src` (page, Chart, Positions, engine, api routes) and the keeper on 5 Dec.

## Limits the program already enforces (the design must obey them)
- Price floor of 25% on the side you buy: a position never pays more than 4x what it costs (`PayoutCap`). Maximum payout multiple is therefore about 1x to 4x. "Win up to" can never be 96x.
- A position that costs more than it can pay is refused (`GuaranteedLoss`).
- Steepness limit on the whole netted book per grid step (`SlopeCap`), per-market and pool caps, and a minimum size of 1 USDC of payout.
- Range positions need floor and cap at least 4 grid steps apart (`BadRange`).
- Pay is linear between nodes. Smooth curves are shapes (any 65 values), which cost about 3x the compute (400k limit).

## Built, and already in the app
| Item | Where |
|---|---|
| Live Pyth price, pairs as the ratio of two feeds | `api/market`, `lib/assets.ts` |
| Price history, 5 minute candles up to 192 hours, pairs as ratio of legs (Coinbase, not the oracle) | `api/market` |
| Wickless bodies drawn as average-price buckets (previous average to this one), ghost wicks optional | `Chart.tsx`, `bodies()` |
| Model distribution across the epoch, from the program's own kernel | `Chart.tsx` columns, `lib/model.ts` |
| Three lenses: trader, predictor, pro | `page.tsx` |
| Trader lens: direction (long or short) and leverage, range centred on price from price x (1 - 1/L) to price x (1 + 1/L) | `engine/perp.ts` |
| Predictor and pro: floor and cap sliders; pro: payoffs range, bell, stay put, big move | `page.tsx` |
| Chance above cap, inside, below; payout multiple; fair price; fee; pool worst case; max loss; max payout | `page.tsx` |
| Epochs 30m (test), 4h, 24h, 3d | `lib/assets.ts` |
| Faucet, wallet, open position, claim and close | `page.tsx`, `Positions.tsx`, `client.ts` |
| Close a position early (exit) on chain, with a quote | program `exit_position`, `client.exitPosition`, `exitQuote` |

## Not built (front end only, no program change)
| Item | Note |
|---|---|
| Dragging handles on the chart | Same parameters as the sliders (floor, cap, shape). Must refuse any move that would cost under 25%. |
| Default view as a list of levels with risk bars | Rows come from leverage or solved price steps; every row must stay under 4x. |
| Risk bar | Derived from chance of profit. |
| "If it ended now" read-out | Payoff at the current price. |
| Predictor and pro showing the market's distribution beside yours | `nodeWeights` exists. |
| Wiring Close position and live worth in Positions | `exitQuote` and `exitPosition` exist, UI only has claim today. |
| Token images | Assets only. |
| Tapping a position into a market view | Routing. |
| Look-back beyond the epoch | The route allows 192 hours (8 days). 30 days needs an hourly request, which is a small route change. |
| Smooth shapes for Higher and Lower | Today those are linear ranges; smooth is a shape and costs more compute. Decide whether it is worth it. |

## Not built, needs real work
| Item | Work |
|---|---|
| Automatic credit at settlement | Program change: permissionless claim that pays the owner's own USDC account, close the position to the owner, plus a keeper step. Approved in principle. |
| "Entered at" price on a position | The position account does not store it. Read the `PositionOpened` event (it has the spot) through `api/activity`, matching on market, owner, units and premium. |
| Epochs shorter than 4h or longer than 3d | Need a fitted kernel and keeper schedule for the new horizon. Post-hackathon. |
| Time taper of pool exposure near expiry | Not built, not shown. |

## Why the loss is capped and what that costs the pool
- You pay the premium up front, which is the model's expected payout plus fee. Your loss is the premium.
- The vault holds the worst case of the whole book, so an aggressive winner is paid from collateral already set aside. The pool's loss on one position is at most payout minus premium, which the 25% floor limits to 3x the premium.
- The pool loses money when the model underprices, when informed traders pick it off, or when flow is one-sided and lands. Fee, latency charge, inventory charge, the 4x cap, the slope cap and the pool caps are the defences. The solvency fuzz (50,000 sequences) never found the vault short.
