# Front-end design decisions (running log)

Status: round 4 of the canvas is the base (light fog ground, navy ink, cobalt curve, wick-less candle motif, Schibsted Grotesk). Older rounds were discarded on purpose.

## Product shape
- A market is one asset or pair plus one epoch. The shape of a position is chosen by the trader, not by a market.
- A position is 65 payoff values (0..255) across the market's price window; presets are only starting curves.
- The trader moves bounded handles on a pre-drawn curve. No freehand painting. Steepness is limited on open, so bounded handles also keep every shape legal.

## Views
- Three views, one switch in the header: Default, Predictor, Pro. No customisation toggles and no settings page.
- Default: pay, win up to, risk bar. Predictor: chance and "pays x". Pro: cost breakdown, sell-back value, extra handle.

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
- Near expiry the pool gets stricter (taper idea from the LVR test), so maximum size shrinks as time runs out.

## Open question being worked through
- What exactly the trader is predicting, and what the four presets are called. Go up / Protect / Stay calm / Big move mix direction, use case and volatility. See the proposal in the conversation: statements about the final price with a start and a full-pay level.

## Tooling
- Skills linked in .claude/skills (emil-design-eng, apple-design, frontend-design, better-motion); the files live in the git-ignored .agents/skills and need `npx skills add` in a fresh container.
