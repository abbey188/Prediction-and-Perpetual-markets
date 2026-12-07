# Review: prices, charts and the numbers on screen

A repeatable pass over how Wickless gets a price, draws it and turns it into a number the user trusts. Run it before every demo or release. Each check says what to look at and how.

## 1. Where every number comes from

| What the user sees | Source | Refresh | Used for |
|---|---|---|---|
| Live price (header, chart dot, quote) | Pyth Hermes, server side (`/api/live`, `/api/markets`); falls back to the sponsored Pyth price accounts on chain | 5 to 10 s | display and the quote |
| Price history line, 24h change, sparklines | Coinbase spot candles (`/api/history`, `lib/server/candles.ts`); pairs use the ratio of two legs | 5 min candles, cached | the line only |
| Entry price ("You entered at") | `spot` in the `PositionOpened` event of the position's first transaction | immutable | entry flag, entry row |
| Price a trade settles against | A fresh Pyth update posted in the same transaction as the trade (`lib/pricePost.ts`) | per trade | the program's own maths |
| Settlement price | Median of five Pyth prices recorded by the program at expiry | once | payout |
| Quote, "Most you can get", "Worth now" | The engine in `lib/engine` (the same arithmetic as the program), on the live price | every second | all money figures |

Two sources draw the same line: the history is Coinbase, its tip is Pyth. They agree to within the usual basis (a few cents on SOL), but they are not the same feed. Treat any gap between the last candle and the live dot as source basis, not a bug, unless it is larger than about 0.3%.

## 2. The two position numbers (fixed)

The position screen used to show two figures that answer different questions without saying so:

- **Worth now**: what closing now would pay (the model price, less the exit fee). This is the headline.
- **If it ended right now**: the payout if the price were the settlement price this second, with no time value and no fee.

They can have opposite signs for a few minutes after opening, because the amount paid includes the entry fee and the time value of the position. The chart label next to the live dot now uses **Worth now** so the chart and the side panel agree, and **If it ended right now** is its own row in the side panel.

Check: open a position, then watch the chart label, the "Worth now" figure and the percentage. They must be the same number.

## 3. The chart engine (`components/TradeChart.tsx`)

- **X axis:** history on the left, ending at "now"; one dashed column per settlement time on the right. Wheel zooms time, anchored at "now".
- **Y axis:** the market's grid (65 nodes between `gridLo` and `gridHi`). The payout ladder, the handles and the history all share it. The axis is now widened to contain every price in view and the live price, so a move outside the grid is never cut off.
- **Why a line can look flat:** 3 day markets have a wide grid (about $36 to $86 around a $62 price), so a 1 day history that moved 3% is a thin band. That is the true scale, not a bug. The **Price** button zooms the axis to the line itself; **Fit** returns to the whole grid.
- **Gestures:** wheel = zoom time; Shift + wheel = zoom price (around the live price); trackpad pinch = both; drag (or Shift + drag when a handle is present) = pan the price axis; double click = fit; on screen buttons for **−**, **+**, **Price**, **Fit**.
- **Live movement:** the line is the candle history plus one point every 5 seconds from the price the page has seen since it opened, so the end of the line grows as the market moves. Over a 1 day range one minute is under a pixel; zoom time to see it.

## 4. The review checklist

Run each line; note pass or fail.

**Prices**
1. Header price, markets list price and chart dot agree within one tick.
2. Pull the network: the page keeps the last price and shows it as stale, it does not blank.
3. `/api/health` reports `ok: true` with the private RPC and Hermes both answering.
4. A pair (for example SOL/ETH) shows a ratio, and its history is the ratio of two legs.

**Chart**
5. For 4h, 24h and 3d, with 1D, 5D, 1M, 3M and 1Y ranges: no part of the line is cut off at the top or bottom.
6. Wheel, Shift + wheel, pinch, drag, double click and the four buttons all work, and **Fit** always recovers.
7. After zooming, the handle, the flags and the ladder still line up with the price axis labels.
8. Time labels read correctly across midnight and in a non-UTC time zone.
9. Candle mode and line mode show the same range; wicks toggle works.
10. With reduced motion on, nothing slides; values still update.

**Numbers**
11. Open a position: the chart label, "Worth now" and the percentage are one number.
12. "Entered at" is within a few cents of the price shown at the moment you tapped open.
13. "Most you can lose" equals what you paid; "Most you can get" matches the quote shown before opening.
14. Close early: "You get now" equals the amount that lands in the wallet (balance change, within rounding).
15. A settled position's payout matches `payoutOf` at the recorded settlement price.

**Flow**
16. After opening, the form returns to the trade state with a notice; you can open another straight away.
17. Pop-overs (test USDC, wallet, chart settings) close on an outside press and on Escape.

## 5. Automated checks that exist

- `app/e2e/` scripts drive the live site with a test wallet (connect, open, close, claim).
- The program's tests cover pricing, payout and settlement arithmetic; `lib/engine` mirrors that arithmetic and is what the app uses to quote.
- Gaps worth closing next: a unit test for the y-axis domain (grid, history and zoom), and a screenshot check of the chart at each range.

## 6. Known limits

- History is Coinbase, not Pyth, so the very tail of the line is Pyth and the rest is a different feed.
- Devnet RPC and the Pyth key are the two outside dependencies; both show up in `/api/health`.
- The 3 day grid is wide by design; users who want to read price action should use **Price**.
