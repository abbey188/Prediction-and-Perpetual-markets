# Front-end design decisions (running log)

Status: round 4 of the canvas is the base (light fog ground, navy ink, cobalt curve, wick-less candle motif, Schibsted Grotesk). Older rounds were discarded on purpose.

## Product shape
- A market is one asset or pair plus one epoch. The shape of a position is chosen by the trader, not by a market.
- A position is 65 payoff values (0..255) across the market's price window; presets are only starting curves.
- The trader moves bounded handles on a pre-drawn curve. No freehand painting. Steepness is limited on open, so bounded handles also keep every shape legal.

## Views
- Three views, one switch in the header: Default, Predictor, Pro. No customisation toggles and no settings page.
- Default: pay, win up to, risk bar. Predictor: chance and "pays x". Pro: cost breakdown, sell-back value, extra handle.

## What each view offers (round 7)
- Default: line price chart, one handle (where it starts paying), the four beliefs, amount, win up to, risk bar, price-to-money rows.
- Predictor: line or candles, two handles (start and full pay), the market's distribution beside yours, chance and odds, chance per row.
- Pro: candles by default (line available), three handles including the tail level, full cost breakdown, sell-back value, crosshair with price and time.
- Payout bars are coloured by payout size along the logo's blue ramp (light at the top, dark at the bottom); bars below the stake are dimmed. Candles are real open-to-close bodies of 24 equal buckets of the look-back; green up, rose down; no wicks because settlement takes the median of five Pyth prices, so a wick never settles anything.

## Round 8 decisions
- Markets and Positions sit centred in the header. Default / Predictor / Pro appear only inside a market (and are absent from the Positions list and the position view).
- Default copies Bebop's pattern: "If the price ends [higher] than" with a tappable word, five levels each with a risk bar and a win-up-to number, amount, open. No handles, line chart only, two plain outcome lines (in the money / out of the money).
- Predictor: line or candles, two handles, chance and odds. Pro: candles, three handles, look-back (epoch, 7d, 30d), cost breakdown.
- No grid lines on charts. The live read-out is "if it ended now: X" on the price head, tied to the payout bar at the current price.
- The date does not show next to the countdown; only time left.
- Positions: "Close position" (not "sell back"), no claim step in the UI. Tapping a position opens the market view with the position drawn and its live worth.
- What dragging a handle means: it moves where the payout is paid. Putting weight where the model sees less probability makes a unit of payout cheaper, so the same amount buys a bigger maximum win, with a lower chance and a higher risk bar. The most you can lose is always the amount paid.

## Back-end finding (needs a decision)
- `claim` currently requires the owner's signature, so settlement cannot pay out on its own, and unclaimed money is swept after the claim deadline. To credit wallets automatically the program needs a permissionless claim that always pays the owner's own USDC account (and closes the position account to the owner), plus a keeper step that claims every position after settlement. Small change, but it needs a program upgrade, regression and fuzz, and an audit rerun before the 8 Dec freeze.

## Positioning (5 Dec)
- Scalar market: a prediction market with a continuous answer, and a perp with a built-in floor, a cap and no liquidation.
- Default speaks to prediction-market users (Polymarket, Kalshi, World): one question, a price line with dates, a few levels, an amount, what you could win.
- Predictor is the prediction-market power user: choose the level yourself, line or candles, chance of profit, the market's view beside yours.
- Pro is the perp trader: chart-centred, floor and cap as the liquidation and take-profit lines, handles, cost breakdown, Close position, a positions table.
- Prediction-market pages are a question, a price graph, outcomes and a buy panel (plus book and rules); perp pro screens are chart, book, order panel with leverage and a positions table below. We take the first for Default and Predictor and the second for Pro, without an order book (the pool is the counterparty).
- Chart study (canvas, top): A line and ladder (Default), B candles and ladder (Predictor), C floor and cap band (Pro), D line and payout curve. All show dates under the price line.

## Handle and chart proposals (awaiting approval, 5 Dec)
- Price is a line everywhere. Candles (wickless average bodies, optional ghost wicks) are a Pro chart setting.
- Default is chart A (line and ladder) with a live price line from the price dot to the payout edge; Predictor adds chance and the market's view; Pro uses chart C (floor and cap band) with the chart settings menu.
- The level handle is coloured by risk: green for levels likely to pay (small multiple) through amber to red near the 4x cap; levels the pool will not offer are grey. For the Higher ramp in the 24h market only levels from about -1.9 sd up to the current price are offered.
- Horizontal drag snaps between the markets that are open now (4h, 24h, 3d); it cannot pick a time with no market. Leaving early is Close position at current worth.
- Cursor: open hand on hover, closed hand while pressed, thin cross guides to the price axis and time axis while dragging. No up-down arrows.
- Floor pays zero, cap pays most. Leverage is the tightness of that band (built perp view: floor = spot x (1 - 1/L), cap = spot x (1 + 1/L)). Leverage mode moves both symmetrically; Predictor and Pro move them freely.
- The ladder is the program's own 65 payoff points drawn as bars; the curve is the same numbers joined up. Keep bars as the main view.
- Order of work: align the market view, then Positions, then app flow, then the landing page.

## Handle round 2 (proposed, 5 Dec)
- No words for risk anywhere. Risk is colour only (green to amber to red) on the handle outline, the floor line, the rail and the risk bars.
- Handle: a small white square with a risk-coloured outline and short cross ticks on its four sides. The cap handle is the same but smaller and blue.
- Sliders: a thin rail beside the price axis (the line bows around the handle, tactile-slider style) and a rail along the time axis with notches at the open expiries, the thumb snapping between them.
- Break-even bracket (as in Bebop's +14%): the move from today's price to the price where the payout equals what you paid (engine `perpSummary.breakEven`). Chance chip next to the handle shows the model's chance of profit.
- Hatching marks what cannot be entered (levels the pool will not offer) and, in Pro, the zero-pay zone. The handle cannot enter hatched areas.
- Band meaning: floor pays zero, cap pays the most, in proportion between. Band below the price: very likely to profit, win about 1x. Around the price: roughly even odds, about 2x to 3x. Above the price: rare, up to the 4x ceiling. Beyond that the pool will not sell it.
- Default follows Bebop's pattern: chart quiet (price line, ladder, small handle), level list in the side panel with risk bars and multiples, header with direction and expiry arrows. Level, multiple and risk are not drawn on the chart in Default.
- Shorter markets: epochs are fitted per horizon (own table and volatility), so a new horizon needs a fitted table and a keeper schedule. A 30 minute test epoch exists today.

## Interactive market view (round 10, 5 Dec)
- Hatching has two meanings and two looks: grey hatch is a level the pool will not offer (the handle cannot enter it); a thin strip beside the ladder is green where the final price gives a profit and rose where it gives a loss, and the live price dot turns green when the price is already in profit.
- No filled pills for detail: the chance and the break-even move are plain text beside the handle and bracket. The vertical slider rail is removed (it duplicated the handle). The expiry is chosen by dragging the handle sideways, tapping a date under the chart, or the arrows in the side panel.
- One interactive board holds all three views: Default (level list, one handle), Predictor (two handles, chance text, market's view), Pro (band, bracket, close value, breakdown).

## Playable app prototype (round 11, 5 Dec)
- One board plays the whole flow: Markets, market view (Default, Predictor, Pro on the right of the panel), Open position with review, signing and done states, Positions, position view with live worth, Close position, and the wallet balance changing.
- Removed the green and red strip beside the ladder. Only the handle's outline colour carries risk. Hatching stays grey (not offered). The price dot is neutral, the dashed price line and the dot are thicker, and the expiry columns are thicker.
- Tapping anywhere on the chart places the handle; a tap in a hatched area snaps to the nearest level the pool allows and says so. The three expiry columns are wide tap zones.
- Hovering or dragging shows crosshair guides with the price on the right axis and the date and time on the bottom axis. The "If SOL ends at" rows are back under the chart and light up the guide on hover.
- Cap and floor are labelled on the band in Pro ("cap 148.27 pays most", "floor 138.33 pays 0").
- Skeleton loading state on first load and on opening a market. Positions you hold show inside the market view and inside the Markets row.

## Screens and naming
- Navigation is Markets and Positions (not Portfolio). Open positions also show inside Markets.
- Markets and Positions lists do not need moving prices. Show held positions, and how money has gone up or down, in a calm way.
- Type should be a little smaller overall. Square-ish corners, not pills.
- Chart needs a time axis (dates) and a timeframe toggle. Asset rows need the token image and ticker.
- Wickless logo gradient behind the live trade chart. Crosshair that follows the cursor over the chart.
- Pairs ("peers") listing still to be designed.
- Loading state: skeleton blocks with a faint waveform, in our own style (candle bodies), not a spinner.
- No explainer text in the UI. Outcome rows ("If SOL ends at ...") are the way price is tied to money.

## Thesis to carry into the UI (from the first research round, 29 Nov)
- Paradigm "Distribution Markets" (Dec 2024): trade a function over outcomes instead of yes/no. Our shape positions are the cheap, pool-priced version of that idea: 65 payoff nodes, fully collateralised, loss capped.
- The novel angle we chose: draw a belief ("I think SOL ends here, with this much doubt") and let the protocol turn it into a bounded payoff the pool prices from oracle plus kernel. Not yet tested whether people prefer drawing to picking a range.
- The market's own distribution (the cone and the candle column) is the market's view. The trader's curve is their view. The gap is their edge, and it is what sets the price and the odds.
- Scalar, not binary: peers such as Inframarkets are binary only.
- Time taper (exposure shrinking toward expiry, from the LVR test) is NOT implemented. Do not show it in the UI or docs; it is roadmap unless we decide to build it before the freeze.

## What the maths is (state exactly this, nothing grander)
- A position is a payoff function on a 65-node price grid (a range ramp is the special case). Payoff is linear between nodes, rounded down; the vault holds the worst case of the netted book.
- The price of a position is its expected payoff under a distribution of the final price: an empirically fitted, fat-tailed table (loss function L(d) = E[(z+d)+] of the standardised outcome), centred on the live price (drift assumed away) and scaled by a volatility forecast. Mid-epoch the scale is raised if the move so far exceeds what was expected. Shape price = sum over grid cells of cell probability x payoff; ranges price in closed form as a call spread.
- Calibration is out of sample (docs/CALIBRATION.md): approximately right, with a few cells slightly off (72h upper wing on SOL overcharges by 3 to 4 points; some KS values sit just over the 5% limit). Call the chance a model chance, never a guarantee.
- The "market's view" in the UI is that table's distribution. "Your view" is the payoff you choose. The pool is the counterparty, priced by the oracle plus table. We are not Paradigm's self-pricing AMM and we do not run a diffusion invariant; the idea of trading a function over outcomes is the inspiration.
- Steepness: the slope cap limits the whole netted book's jump per grid interval (smax x step / ref price), not one position. A steep shape therefore allows less size. The quote already refuses and returns the largest accepted size; the UI must show that number.
- The grid has a fixed window per market; payoff beyond it is flat at the end node. The chart must draw that.

## Open question being worked through
- What exactly the trader is predicting, and what the four presets are called. Go up / Protect / Stay calm / Big move mix direction, use case and volatility. See the proposal in the conversation: statements about the final price with a start and a full-pay level.

## Tooling
- Skills linked in .claude/skills (emil-design-eng, apple-design, frontend-design, better-motion); the files live in the git-ignored .agents/skills and need `npx skills add` in a fresh container.

## Chart gestures and element key (5 Dec)

- Zoom/pan buttons removed. Wheel or pinch zooms around the pointer; press and drag on the price line moves back through time; double-click resets. Range buttons (1D 5D 1M 3M 1Y) stay as jumps.
- Horizontal grid lines are straight, with real token prices on the right axis (nice-number steps, decimals by step size; pairs use ratio decimals).
- "What is what" board added to the final canvas: every element in plain words. The dark left-down-right line is the break-even mark.
- Build note: real history needs routes for ranges up to 1Y (current route serves up to 192 h).

## Real-viewer finding: SVG text (5 Dec)

The design runtime wraps `{{ }}` text in a `<span>`, which SVG `<text>` cannot display. Every bound label (price axis, dates, handle labels) was invisible in the real viewer while showing in my headless harness. Labels now use HTML inside `foreignObject` (`fo()` in the generator). Check boards in the real viewer (emulator), not only the harness. The old canvas has the same problem.
Grey bars are labelled "model", not "market": there is no order book. See `docs/DEMO-AND-PRODUCT-STORY.md`.

## Polish pass (5 Dec): space, dates, header, less clutter

- Header: balance pill with a + that opens the free top-up (no standing "Get test USDC" link); wallet button with connected dot. Markets and Positions are a sub-nav row below the header.
- Chart: 4h / 24h / 3d are chips along the top of the chart (they are the three markets, each settling at a fixed time). The bottom axis is dates only: hours on 1D, days on 5D and 1M, months on 3M and 1Y; "Today" in blue; the selected settle date as an outlined pill. Right axis has a blue flag for the current price and a risk-coloured flag for the chosen level.
- History line no longer shifts as a whole when the live price ticks: only the last few points follow it.
- Removed from Default and Predictor: "if it ended now", break-even bracket, "you/model" labels, chance label on the chart, the payout table, the hint line, date arrows. Pro keeps break-even, floor/cap labels, the payout table and the cost breakdown.
- Labels are about 25% larger; chart is taller; panel is narrower so the chart gets more of the screen.

## Dollars, position-only value, amounts (5 Dec)

- "If it ended now" is removed from the create views. On a position it shows only the current value and the change since entry ("$23.54 -5.8%", rose when down, green when up), next to the "now" dot.
- Every USDC amount carries a dollar sign: costs, payouts, fees, values, balances, amount chips. SOL, BTC and ETH prices carry it too (axis, flags, levels, entry). Pair markets (ETH/BTC, DOGE/SOL) are ratios and carry none.
- Amount chips are $25, $50, $100, $500. Default $25.
- Capacity warning: with 100 test USDC seeded per market, a $100 or $500 position can be refused (a payout up to 4x needs liability cover). Seed vaults and the pool larger before the demo, or the refusal copy will show.

## Real token data (6 Dec)

Symbols, names and logos are real, not drawn. `tools/fetch-token-meta.mjs` reads Pyth's metadata for each feed id in the registry (symbol such as `Crypto.SOL/USD`, description) and CoinGecko's coin data (name, logo), saves the logos under `app/public/tokens/` and writes `app/src/lib/tokens.json` once, so the running app calls no third party for them. A pair is drawn from its two legs' logos. `integration/src/tokens.test.ts` checks that every listed asset's Pyth symbol, feed id and logo hash agree with the registry the program trades on. Pyth publishes no logos; the logos are CoinGecko's. Credit CoinGecko in the docs and the footer.

## Pairs: explained on the landing page, only offered in the app (6 Dec)

Pair markets (ETH / BTC, ETH / SOL, BTC / SOL, DOGE / SOL) are uncommon in perpetual and prediction markets, so the landing page says what they are in one sentence: you are paid by where the ratio ends, so you can take a view on one token against another. The Markets page and the trade screen only offer them, with the name and two overlapping circular logos (base in front on the left, quote behind, a thin ring in the surface colour) and no explanation. ETH / BTC is the featured pair.
