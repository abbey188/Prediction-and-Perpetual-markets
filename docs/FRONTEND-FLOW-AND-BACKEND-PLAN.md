# Front-end flow, backend notes and the plan to make the backend ready

Source: the final design canvas (https://claude.ai/artifact/XtpVNofP7o3WgkDz3CyPgH), the program (`programs/wickless/src/lib.rs`), the existing routes in `app/src/app/api/` and the keeper. Dark is the default theme, with a light switch.

## 1. Backend notes collected while designing

### Program and keeper
| # | Note | Needed for | Size |
| --- | --- | --- | --- |
| P1 | Permissionless `claim` that always pays the owner's USDC account and closes the position to the owner; keeper claims after settlement | "Paid to your wallet" with no button | Program change, regression, fuzz, audit rerun, IDL sync, devnet upgrade. Approved. After the 18:41 UTC settlements. |
| P2 | Keep all three epochs (4h, 24h, 3d) open for every asset | The chips on the chart | Keeper `KEEP` variable. The volatility band for ETH/BTC 4h is outside the on-chain limit (1.17% against 1.15%); run `bounds.ts` (dry run, then `--apply` with the admin key). |
| P3 | Vault and pool capacity for the $100 and $500 amounts | Opening larger sizes | Ops, no code: pool deposit in the 6 Dec 03:27 to 07:27 UTC window, raise `SEED_USDC`, then check `max_market_bps`. |
| P4 | Entry price and time are not stored on a position | The entry flag | No program change. Read them from the position account's first transaction (`PositionOpened.spot`, block time). Immutable, so cache forever. |
| P5 | `exit_position` closes the position account (`close = user`), so "Closed early" exists only as `PositionExited` events (sent as self-CPI events, so decode inner instructions as `activity.ts` does) | Positions history | No program change. Index `PositionExited` per owner. |
| P6 | Time taper of pool exposure near expiry | n/a | Not building. |

### API and data
| # | Note | Needed for |
| --- | --- | --- |
| A1 | History route serves at most 192 h | 1D, 5D, 1M, 3M, 1Y |
| A2 | The header price is Pyth, the history line is Coinbase; they can differ slightly | Say so in docs; keep the end of the line on the Pyth price |
| A3 | No per-asset summary (24h change, sparkline) | Markets page |
| A4 | `live` does not say when a closed epoch next opens, or how much more a market will take | Disabled chips, "too large" copy |
| A5 | Faucet cooldown is on a program account the app does not read | "Claim again in 5h 12m" |
| A6 | Program errors are shown as codes | Plain refusal copy |

## 2. Flow: every control, where it goes, when it is enabled

### Header (every screen)
| Control | Does | Enabled when |
| --- | --- | --- |
| wickless logo | Markets | always |
| Markets / Positions | Switch page | always. Positions shows a count only when connected. |
| Balance and + | Opens the top-up card: "Get $1,000 test USDC" | wallet connected. Disabled with "claim again in Xh Ym" during cooldown; with a faucet link when SOL is under 0.05. |
| Wallet button | Not connected: wallet picker. Connected: address, copy, explorer, disconnect | always |
| Sun / moon | Switch theme, remembered | always. Default dark. |

### Markets
| Control | Does | Enabled when |
| --- | --- | --- |
| Asset row | Expand (one at a time) | always. Shows "opens at hh:mm" when no epoch is open. |
| 4h / 24h / 3d | Pick the market for the tiles | that epoch has a market open for entry. Otherwise greyed with its opening time. |
| Higher / Lower / Near / Far tile | Go to Trade with that shape and epoch | selected epoch is open |
| Your position row | Go to Position view | has positions in that asset |

### Trade (one market, three views)
| Control | Does | Enabled when |
| --- | --- | --- |
| Back | Markets | always |
| 4h / 24h / 3d chips | Switch market, keep shape and amount | epoch open. Closed ones greyed. |
| 1D 5D 1M 3M 1Y | Reload history, reset zoom | always |
| Scroll, pinch, drag, double-click | Zoom, move through time, reset | always |
| Square handle | Drag the level; snaps to the nearest level the program accepts | market open; hatched levels refuse with a one-line reason |
| Small blue square (Predictor, Pro) | Drag the width of the payoff | shapes with two handles |
| Crosshair | Read price and time | hover |
| Default / Predictor / Pro | Change the view | always |
| Higher / Lower (Default) | Set direction | Default |
| Level rows (Default) | Pick a level | offered levels only |
| Shape tiles (Predictor, Pro) | Pick a shape | Predictor, Pro |
| Chart settings (Pro) | Line or candles, wick ghost | Pro |
| Amount field and $25 $50 $100 $500 | Set the cost | $1 to the largest size the vault and pool accept |
| Payout table rows | Highlight that price on the chart | hover |
| Your open positions rows | Position view | has positions |
| Open position | Review sheet | wallet connected, amount valid, quote accepted, market open, balance enough. Otherwise the button names the one thing missing: Connect wallet, Get test USDC, "Too large, most is $x", "Closed for new positions". |

### Sheet (opening or closing)
Review ("You are about to open") -> Sign in your wallet (one prompt, price attached) -> Confirming -> Done ("See position", or "Back to positions" after closing). Go back returns without sending anything. Refusals come back in this panel with a next action (try again with a fresh price, use the largest size, check back later).

### Positions
| Control | Does | Enabled when |
| --- | --- | --- |
| Row | Position view | always. Open first, then settled, voided, closed. |
| Empty state | "No positions yet", button to Markets | none |

### Position view
| Control | Does | Enabled when |
| --- | --- | --- |
| Chart | Same chart with the entry flag, since-entry line, and "$23.54 -5.8%" at the now dot | open position |
| Chips | Show the position's settle time; not clickable | locked |
| Close position | Close sheet with the close value | open, exit enabled, outside the settlement window |
| Settled result card | Paid amount, entry, settled price | settled, voided or closed |

## 3. Plan: a backend ready for the front end

Order is by what blocks the front end. Each item has a test that passes before the front end depends on it.

### Phase 0: operations (no code, owner and admin key)
1. Decide `bounds.ts --apply` for the ETH/BTC 4h band; run the dry run first.
2. Set `KEEP` so every asset keeps 4h, 24h and 3d open.
3. At 6 Dec 03:27 UTC deposit a large test amount into the pool; check the per-market share, then raise `SEED_USDC` for admin-funded markets.

### Phase 1: program (before the 8 Dec freeze)
1. Permissionless `claim` paying the owner's USDC account, closing the position to the owner.
2. Keeper claim step after settlement.
3. Regression, fuzz, audit rerun, IDL copy into `app/src/lib`, devnet upgrade.

### Phase 2: API routes (Next route handlers, server-side keys only)
| Route | Returns | Notes |
| --- | --- | --- |
| `GET /api/history?asset&range` (new) | `{ t[], p[], source }` for 1D, 5D, 1M, 3M, 1Y | Coinbase granularities 5 min, 15 min, 1 h, 6 h, 1 day; pairs are the ratio; cache 1 min to 1 h by range; last point replaced by the Pyth price |
| `GET /api/markets` (new) | Per asset: Pyth price, 24h change, 48-point sparkline, epochs with state, entry close, next open time, largest accepted stake hint | built from `live` and the cached history |
| `GET /api/live` (extend) | add pool net asset value, deployed, per-market cap, free vault cover per market, epoch schedule | already cached 10 s |
| `GET /api/positions?owner` (extend) | add entry price, entry time, premium (first transaction of the position account, cached forever), settled payout, status | |
| `GET /api/trades?owner` (new) | Closed early, claimed and voided rows from `PositionExited` and claim events | cached 15 s |
| `GET /api/health` (extend) | last price push age and last keeper tick age | for the status dot |
| `/api/rpc`, `/api/price-update`, `/api/priority-fee`, `/api/kernel`, `/api/activity` | unchanged | |

Rules: no key in the browser; one Pyth price per asset per second; every route has a cache time that keeps a busy page inside the RPC plan.

### Phase 3: engine additions (`app/src/lib/engine`)
1. `density(kernel, sigma)`: the grey model bars (second difference of the loss table).
2. `chanceOfProfit(spec, units, cost)`: probability mass where payout exceeds cost.
3. `levelLadder(targets)`: five levels from about 1.4x to 3.9x that the program accepts.
4. `largestStake(spec)`: bisection against the vault, the pool headroom, the payout cap and the slope cap.
5. Each checked against `quote.ts` and the on-chain quote view to the micro-USDC.

### Phase 4: client plumbing
1. Hooks: `useLive`, `useHistory`, `usePositions`, `useTrades`, `useFaucet`.
2. Error map from program errors to words:

| Program error | Shown |
| --- | --- |
| `StaleOracle`, `WideConfidence`, `BadOracle` | "The price was too old by the time it landed. Nothing left your wallet. Try again." |
| `PayoutCap`, `GuaranteedLoss` | "That level is not offered. It moved to the nearest one that is." |
| `Collateral`, `SlopeCap` | "The pool cannot take that size at this level right now. Try $x, or check back later." |
| `BadRange`, `BadShape` | "That shape is not allowed. Widen it." |
| `ClaimExpired` | "The claim window for this position has ended." |
| `AlreadyClaimed`, `NotSettled` | "Already paid" and "Not settled yet" |

3. Transaction flow already exists in `client.ts` (`openRange`, `openShape`, `exitPosition`, `claimAndClose`); price update is bundled by `pricePost.ts`.

### Phase 5: build the front end
Order: tokens and theme, header and wallet, Markets, Trade (Default, then Predictor, Pro), sheet, Positions and Position view, then the landing page and docs.

## 4. Status (5 Dec, evening)

| Item | State |
| --- | --- |
| Permissionless `claim`, keeper auto-claim | Built and tested (regression 361/0, fuzz seeds 1 and 2, engine 80/0). Deploy needs the upgrade key: `docs/UPGRADE-CLAIM.md`. |
| `GET /api/history` | Built, tested on live data (1D, 5D, 1M, 3M, 1Y; pairs as ratios). |
| `GET /api/positions` entry data | Built, tested on a live wallet. |
| `GET /api/trades` | Built, tested on a live wallet. |
| `GET /api/live` with pool, funding schedule, per-asset epochs, free cover | Built and tested against devnet. |
| `GET /api/markets` (price, 24h change, 48-point line, per-epoch open state, settle time, largest stake, next opening) | Built and tested against devnet. Prices come from Pyth Hermes when a key answers, otherwise from the Pyth price accounts the keeper refreshes on chain. |
| `GET /api/health` keeper heartbeat | Built: age of the keeper key's last transaction, a problem after 15 minutes. |
| Engine `insight.ts` | Built, 14 checks in `integration/src/engine.test.ts`. |

## 5. What the new routes showed about devnet today

- Only one market is open for entry: SOL 4h (market 57, a $40 vault, largest accepted stake about $71). ETH, BTC, DOGE and every pair have none.
- The pool is on a 48 hour cycle with a 4 hour withdrawal window. The next window runs to about 07:30 UTC on 6 Dec; new pool markets open after it. Until then the Markets page would show "opens at 07:30" for everything except SOL 4h.
- **A 3 day market cannot be funded from the pool on this schedule** (its length, plus the close-out buffer, exceeds the 48 hour period). The 3 day markets so far were funded by the admin. To show 3d for every asset, either fund them from the admin's test USDC (a keeper run without `POOL=1`, with `SEED_USDC` set) or lengthen the pool's period with `pool_set_schedule` (admin key).
- The pool holds about $286 and a market may take at most 50% of it, about $143. A $500 position needs far more: deposit a large test amount in the window and raise `SEED_USDC`.

## 6. Data hooks (6 Dec)

`app/src/lib/hooks.ts` holds the React hooks the pages read; the logic behind them is plain functions in `app/src/lib/tradeView.ts` and `app/src/lib/marketState.ts`, tested without a browser (`integration/src/tradeview.test.ts`, 33 checks).

| Hook or function | Gives the page |
| --- | --- |
| `usePoll(url, ms)` | The base: last good data kept when a refresh fails (a `stale` flag), pauses while the tab is hidden, backs off after errors |
| `useMarkets()` | The Markets page: price, 24h change, line, token data and per-epoch open state (`/api/markets`) |
| `useHistory(symbol, range, livePrice)` | The chart line for 1D to 1Y with the live price as its last point; cached per range |
| `useTrades(owner)` | Opens, early exits and payouts |
| `useBalances(owner)` | SOL and test USDC |
| `useFaucet(owner)` | Whether test USDC can be claimed and how long is left |
| `useNow(ms)` | The clock for countdowns |
| `tradeView(...)` | The panel at an amount: cost split, most you can get, chance of profit, close value, largest accepted amount, or the refusal in words |
| `levelsFor(...)` | The Default view's five levels |
| `positionValue(...)` | A position's worth now, change since entry, whether it can be closed |
| `spotOf`, `priceAge`, `faucetStatus`, `withLivePrice` | Small helpers, each tested |

What the tests showed: a position is worth about 3% less than its cost the moment it opens (fee plus price-lag charge), and a level the program does not offer comes back as "That level is not offered", not a code.
