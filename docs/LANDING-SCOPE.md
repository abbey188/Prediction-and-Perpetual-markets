# Landing page scope

Job: say what a scalar market is, show that it is real, and send the visitor into the app. One page, dark by default with the same light switch as the app, same type and colours. No test counts or audit numbers here; the docs carry the proof.

## The idea the page has to land

A perpetual pays you in a straight line as the price moves, and can liquidate you on the way. A prediction market pays all or nothing on a yes or no question. A **scalar market** settles on a number, the price, and pays by a curve you choose over where that number ends. Choose a straight ramp and it behaves like a perp with a floor. Choose a step and it behaves like a prediction market. Choose anything between, a range, a peak or a valley, and you hold a view neither product can express.

The bridge is one pricing rule: the price of any position is the chance of each final price times what the position pays there, added up. Perp-like, binary-like and everything between are the same calculation with a different payout curve. That is why the product can quote a ramp, a range and a V with one engine, on chain, against a vault that always covers the most it could owe.

## Page, top to bottom

| # | Section | Says | Shows |
| --- | --- | --- | --- |
| 1 | Hero | "Trade where the price lands, not only whether it does." One line under it: pick a curve over the final price of SOL, BTC, ETH or a pair; lose at most what you pay. Buttons: Open the app, How it works. | The product's own chart: the live price line, the blue payout ladder at the settle line and the square handle. The ladder fills once on load, then rests. Live price, not a mock. |
| 2 | One number, any shape | Four shapes in plain words: Higher, Lower, Near here, Far from here. | Four small payout curves, each with one line. Hover draws the curve on the same chart. |
| 3 | Between perps and prediction markets | The bridge. A perp is a line, a prediction market is a step, a scalar market is any curve. | One axis, three curves drawn over each other (line, step, ramp), with a column under each: what you get, what you can lose, what ends your position. Loss capped, no liquidation, no funding. |
| 4 | How a trade works | Three steps: choose a level and a day, see what you pay and the most you can get, sign once. | The Default view in dark, with the risk bars and the multiples. |
| 5 | What keeps it honest | Four facts in plain words: the most you can lose is what you pay; the vault always covers the most it could owe; settlement is the median of five Pyth prices; you can close any time before. | Four small cards with one line each and a link to the docs page behind each. |
| 6 | Markets | SOL, BTC, ETH and pairs; 4 hour, 24 hour and 3 day markets, each settling at a fixed time. | The asset list with live price and a small price line each. |
| 7 | For builders | Quote any position from your own program or screen; the arithmetic is open. | A three-line code sample and links to docs and GitHub. |
| 8 | Close | "Take a view you can see." | Open the app. |

Header: wickless, How it works, Markets, Docs, GitHub, Open the app. Footer: docs, GitHub, devnet note in one line.

## Wireframe (desktop)

```
[wickless]          How it works   Markets   Docs   GitHub            [Open the app]

  Trade where the price lands,                 live SOL price line ──────╮
  not only whether it does.                                       ▇▇▇▇▇ ladder
  Pick a curve over the final price...                            ▇▇▇▇  ■ handle
  [Open the app]  [How it works]                                  ▇▇ 

  ── One number, any shape ─────────────────────────────────────────────────
  [ Higher ] [ Lower ] [ Near here ] [ Far from here ]   (curves, one line each)

  ── Between perps and prediction markets ──────────────────────────────────
   Perp: a line        Prediction market: a step        Scalar market: any curve
   (three curves overlaid on one axis, three short columns beneath)

  ── How a trade works ──   1 Choose   2 See the cost and the most you get   3 Sign once
  (dark Default view)

  ── What keeps it honest ── 4 cards ──   ── Markets ── list ──   ── For builders ──

                       Take a view you can see.   [Open the app]
```

## Words to use and avoid

Use: scalar market, curve, final price, level, "the most you can lose is what you pay", "settles on the median of five Pyth prices", "close any time before".
Avoid: bet, odds, leverage as a promise of multiples, "money back", "risk-free", anything about test counts, audits or devnet balances on this page. A single line in the footer says it runs on Solana devnet.

## Build notes

- Same Next.js app, route `/`, the app at `/app`, docs at `/docs`.
- Hero chart reuses the app's chart component with real data from `/api/history` and `/api/live`; if a market is not open it shows the last close with no ladder.
- One orchestrated motion: the ladder fills on first view. Everything else is still. Reduced motion shows it filled.
- Type: one family (Schibsted Grotesk) at the app's scale, larger for the hero line; no all-caps labels, no numbered sections.

## Revision 2 (5 Dec, after review)

- Headline: "Get paid by where the price ends." The line under it says what a scalar market is against a yes or no market. "Trade where the price lands, not only whether it does" is dropped.
- Hero is an autoplay loop, not buttons: the same price path ends at a different price under each of four payoffs (perpetual, yes or no, scalar higher, scalar near), the ladder morphs, and a result card shows what it pays. The tabs jump between them. Reduced motion shows one still frame.
- "Four curves": each tile is a mini version of the trading chart with a handle moving over the ladder.
- Comparison: three cards with the payoff drawn in the same ladder style, scalar highlighted, replacing the table.
- Steps: three animated panels (a handle sliding on a level, an amount cycling through $25 to $500 with the cost lines, a sign and confirm sequence). The Default view is no longer shown.
- Markets: "Three clocks for every asset", a matrix of assets by 4h, 24h and 3d.
- The pixel-bar field from the logo runs behind the hero, between sections and across the close. More inspiration to come from the owner.
- Pairs: one sentence in the Markets section ("Pairs work the same way. On ETH against BTC you are paid by where the ratio ends..."). The app itself does not explain pairs.
