# Element review: why each part of the market view exists and where its data comes from

Reviewed 5 Dec against the final design canvas (https://claude.ai/artifact/XtpVNofP7o3WgkDz3CyPgH). "Mock" means the canvas draws it from made-up data; the build must use the source in the last column.

| Element | Why it is there | Views | Data source in the build |
|---|---|---|---|
| Price line with date axis | Shows how the price got here, which is the first thing a trader looks for | all | Real history: Coinbase 5 minute candles through `api/market` (up to 192 hours); longer ranges (1M, 3M, 1Y) need hourly or daily candles added to that route. Pairs are the ratio of the two legs. Mock today. |
| 1D 5D 1M 3M 1Y buttons | Change how far back the line goes | all | `hours` and granularity parameters of `api/market` |
| Zoom, pan, reset | Look closer at recent moves or slide back in time | Predictor, Pro | Client side over the fetched candles |
| Right price axis | Reads the price at any height; aligns the ladder to prices | all | Axis is the market's grid window (`gridLo` to `gridHi`) |
| Crosshair guides with price and date | Tell you exactly where you are | all (hover) | Client side |
| Dashed settlement columns | Show which expiries are open | all | The open markets of that asset (`useLive`), one per epoch |
| Payout ladder | Your payoff, drawn: 65 bars, length = payout at that price | all | The position's 65 values (`shape`), or the range between two grid nodes |
| Grey ladder labelled "market" | The pool's own distribution of where the price may end; the gap to yours is your edge | Predictor, Pro | `nodeWeights` from the market's kernel (`lib/model.ts`) |
| Grey hatch | Levels the pool will not offer; the handle cannot enter | all | Engine checks: price floor 25% (4x cap), slope cap, minimum width, grid window |
| Handle (square, risk outline) | Moves the level and the expiry | all | Sets `ia`/`ib` or the shape values; outline colour from chance of profit |
| Small blue square, "full pay" | How fast the payout rises | Predictor, Pro | The second parameter of the shape (width) |
| "if it ended now" | Your payout at today's price | Predictor, Pro | Payoff at the live Pyth price |
| Break-even bracket | The move needed to get back what you paid | Predictor, Pro | `perpSummary.breakEven` |
| Chance of profit, risk bars | How likely a profit is under the model | Predictor, Pro, Default rows | Probability mass from the kernel (`probAbove`, `nodeWeights`); label it a model chance |
| Floor and cap band with labels | Perp trader's mental model: floor pays 0, cap pays most | Pro | Floor and cap prices of the range |
| Level list with multiples | Pick a risk level in one tap | Default | Levels solved against the engine so every row stays under 4x |
| Amount (typed or chips) | How much you pay; changes max win live | all | `unitsForStake` against the live quote |
| Most you can get, fee, price lag, close value | The cost and exit story for the demo | Default (max), Pro (all) | `quote` / `quoteShape` (fee, `lag`), `exitQuote` |
| Entry flag, line since entry, dashed entry level | Where you opened and how the price has moved since | Position view | Entry price and time from the `PositionOpened` event (matched through `api/activity`); the position account does not store them |
| Close position | Leave before settlement at current worth | Position view | `exitQuote`, `exitPosition` |
| Result card | What a settled, voided or closed position paid | Position view | Market state, `claim`; automatic once the program change lands |
| Loading skeleton | Honest state while live data loads | all | Client side |

## Decisions made in this review
- The dashed lines are dashed (long dash, wide gap), not dotted; the price line to settlement and the expiry columns use the same style.
- Hatching stays grey with one meaning, "not offered". Colour is reserved for risk on the handle and for up and down on candles.
- Default offers Higher and Lower only. Near here and Far from here need two numbers (centre and width) and make sense once someone is forming a view, so they live in Predictor and Pro. Default links to Predictor.
- The mock price line is random. The build must draw the real series, adjusted so its last point is the live Pyth price.
