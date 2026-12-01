# Product Spec and Presentation Plan (working draft, 30 Nov 2026)

Name: not chosen. Vocabulary: outcome positions, scalar markets, stake, payout. Never "bet".
Everything below marked (verified) rests on our replay tests (Coinbase hourly candles, assumed trader behaviour), (unverified) means still to check, (decision) means we chose it.

## 1. What it is
A scalar prediction market on Solana tokens. A trader holds an outcome position: a claim that pays USDC depending on a measured price outcome. The token is never held. Cash-settled from a Pyth price, fully collateralised, priced by a pooled vault. Maximum loss is the stake. Nothing to liquidate, no funding.

One line: take a position on where a Solana token's price will be, in USDC, with a known maximum loss.

## 2. User and problem
User: Solana token traders who use leveraged perps. Problem: wicks. Replay (hourly lows, loss at price falling 0.9/leverage): a 5x long is wiped out within 7 days in BTC 6.2%, SOL 13.5%, BONK 26.8%, WIF 28.7%, FARTCOIN 31.6% of entries; 10x within 1 day 3-19%. Caveats: ignores funding, fees and venue margin rules; unverified whether BONK/WIF perps exist on Solana venues (Arqen long-tail perps and Jupiter/Drift listings need checking).
Alternatives and gaps: binary markets (Kalshi via DFlow/Jupiter) cannot express "up to here"; buckets dilute (7 positions = 4.8% RMS payoff error, 25 positions = 1.2%); options need strikes and expiries (Roster); pair trades exist (Pear on Hyperliquid) but are leveraged and liquidatable.

## 3. Scope: what is possible
| Feature | Effort | Value | Evidence | MVP |
|---|---|---|---|---|
| Range position (floor, cap) | low | core | strongest (20 tokens, 2018-2026, 200 synthetic worlds) | yes |
| Relative position (token vs SOL) | medium (two feeds, ratio on-chain) | headline | pool economics same as singles; needs drift-aware pricing and guards | yes |
| Calibration guard (fairness) | medium | high for trust | tested pieces only | yes (simple version) |
| Collateral netting | medium | capital efficiency | 0.63x worst case for balanced flow; exact ladder verified in Python | yes |
| Belief drawing input | medium (UI) | differentiator | adapter validated in simulation | yes if time |
| Ticket (stack several) + share link | low-medium | consumer feel | correlation: one-sided flow gives no diversification | link yes, ticket if time |
| Touch cover (liquidation level) | high (path monitoring) | most different | needs highest-of-windows vol; cover costs 19-30% of payout | stretch |
| Payoff dial (0.5/1/2) | low | optional | economics hold; power 3 has fat tails | optional |
| Time-in-range, basket, power 3 | - | - | tight bands mispriced, basket unstable | out |
| Hidden positions, ZK | high | low | confidential transfers only on a test cluster | out |

## 4. Parameters (decisions, to revisit with devnet data)
- Underlyings: SOL; BONK, WIF, JTO if Pyth devnet feeds exist (unverified); pairs quoted in SOL (BONK/SOL, WIF/SOL, JTO/SOL).
- Expiry: 1 day settling 00:00 UTC; optional 4-hour market for live demo (same economics, higher staleness risk).
- Fee 5% (break-even 3.3-5.9% across 200 synthetic worlds, median about 4%); payout cap 4x; ranges snapped to a 64-point grid; min stake and per-wallet limit.
- Pricing: closed-form capped-linear (Bachelier plus fixed-point lookup tables, error 0.0002 points) from the keeper-set volatility and drift; volatility = highest of 7, 14, 30 day (singles within 10% for 82% of tokens; pairs weaker).
- Performance-aware centre: shift = beta x trailing 24h move, beta from previous 90 days at full strength (pair reversal edge 3.7% -> 1.15%).
- Exposure: netted worst-case guard per market; per-token caps from order-book depth (BTC/SOL millions, BONK/WIF about $50-100K) scaled to test funds.
- Settlement: 5-15 minute average from a crank, quote age limit of seconds, void and refund if no valid price within a grace period.

## 5. Architecture
On-chain (one Anchor program, accounts per skill design patterns): GlobalConfig (operating-level enum, fee, caps); Market (token or pair, expiry, state enum Open/Settling/Settled/Void, ladder exposure array of 65 values, settlement price); Vault PDA per market; UserTicket PDA (holds many positions so rent is paid once); Position entries (side, floor, cap, units, max payout). Instructions: user_open_position, user_claim, public_settle_market (crank), keeper_set_params, admin_set_state, user_faucet_test_usdc. Invariant checked at the end of each instruction: vault >= netted worst-case payout.
Off-chain: keeper (volatility and drift updates, settlement crank), gasless fees via Kora (needs v0 transactions, server, auth), embedded wallet (provider and devnet support unverified), indexer or RPC reads.
Tests: unit (LiteSVM/Mollusk), integration on Surfpool replaying historical price paths through the real program, solvency fuzz (Python model done: 0 violations in 20,000 sequences; to repeat in Rust), compute-unit measurement (unmeasured).

## 6. App (trading only; no proof page, no LP page)
1. Onboard: sign up, wallet created, claim test USDC.
2. Markets: tokens and pairs, price, 24h move.
3. Trade: choose token or pair; draw or drag floor/cap on the payoff curve; shows price, maximum loss, maximum payout, break-even, fee, resolution rule in plain words; sign once.
4. Positions: open and settled, countdown, claim.
5. Share: link that prefills the same position.
6. Ticket (stretch).
Design brief: the payoff curve is the hero; one screen per decision; every number comes from an account or an oracle update; test-funds labelling; copy never says "bet".

## 7. Landing page
Problem with numbers, the position in one animation, three ways to take a view (range, relative, later touch), two exits: Open the app and Read the docs. Links to Evidence live here, not in the app.

## 8. Docs site (where the proof lives)
Overview; How it works; Positions (Range, Relative); Pricing and math (formulas, parameters); Fairness model (performance-aware price, calibration guard, public-information edge test); Evidence (every replay result with scripts, data source, limits); Security (invariants, caps, kill switch, audit status: unaudited); Risks and disclosures (positions can lose the whole stake; classification unresolved; test funds); Comparisons (Roster, Kalshi on Solana, Pear, perps); Roadmap (Touch, basket, listing markets); Program reference; FAQ.

## 9. Three-minute demo
0:00-0:20 problem: wicks, with the BONK/WIF numbers. 0:20-0:45 what it is: a range position; payoff curve. 0:45-1:50 live on devnet: sign up, wallet, test USDC, pick BONK/SOL pair, set a range, see price and max loss, sign gasless, position appears with explorer link. 1:50-2:15 a settled position pays out (real, from an earlier market). 2:15-2:40 fairness: the guard, performance-aware price, one chart from the evidence docs. 2:40-3:00 why Solana, how it differs from Roster, what is next. Fallback: pre-open positions so a settled example always exists; keep explorer links ready.

## 10. Judging map (criteria from the Stocklana page; the perps/prediction page states none)
Real user and problem: wicks, measured. Working end-to-end demo: devnet, real oracle, real settlement. Reason for Solana: Pyth, cheap settlement, composability. Execution quality: tests, fuzz, docs, clean repo with README claims table and reproducible scripts. For an AI reviewer: claims table linking each claim to a script and result.

## 11. Build plan (assumes 7 days from 1 Dec; confirm deadline)
D1 program skeleton, pricing, faucet. D2 keeper, settlement, solvency and fuzz tests. D3 front end trade flow and onboarding. D4 relative position, guard, netting. D5 docs and evidence pages. D6 design polish, demo recording. D7 buffer and submission. Cut order if behind: ticket, belief drawing, relative, then guard.

## 12. Open decisions and checks
Name; Pyth devnet feeds for BONK/WIF/JTO and the Pyth API key (account needed); embedded-wallet devnet support; Kora needs v0 and a server; real compute units; geography stance (Roster excludes US persons); how the product is classified; whether Touch ships; deadline and mainnet requirement on the hackathon page.

## 13. Decisions of 30 Nov (late): code reuse, docs structure, name, design
- Code reuse: fork Mattdgn/pm-amm (MIT, Copyright 2026 MattDgn) on Dec 1 as a scaffold and math library; keep its layout (anchor/, app/, oracle/, doc/, idl/, CI), I80F48 fixed-point primitives (exp, sqrt, ln, erf, inverse CDF), normal-CDF/PDF lookup tables (2049 points over z in [-6,6]; our pricing needs Phi and phi), and Next.js scaffold; replace the market logic (binary yes/no, admin resolution) with our oracle-priced scalar market. Keep the MIT notice and declare it in the README. Unresolved before relying on it: lut.rs interpolation (header says linear, a summary said cubic Hermite), stale Q64.64 label in state.rs, LpPosition LEN mismatch, CI installs Solana 2.2.14 while Anchor.toml pins 3.0.14, no anchor-build or integration-test job, no faucet seen in package.json.
- Docs structure to copy (pattern, not text): Hyperliquid docs (About, Onboarding incl. testnet faucet, Trading: Fees/Margining/Liquidations/Order types, For developers: API/endpoints/signing/rate limits, Builder tools, Support FAQ, Audits) and Jupiter developer docs (Products grid, Developer Resources, AI: CLI, Agent Skills, Docs MCP, llms.txt, account-reference pages for Pool/Custody/Position). Add llms.txt and a .md version of every page so an AI reviewer can read the docs.
- Competitor to cover: Space (leveraged binary/multi-outcome prediction markets on Solana, order book, up to 10x per its own press; unverified).
- Name: working name Wickless (fallbacks Headroom, Reach). Avoid Keel (Sky-backed Solana capital allocator) and Span (too close to Space). Domain, social handle and trademark unchecked.
- Design: "Instrument" style (see chat): dark-first graphite with light theme, hairline grid, monospaced tabular numerals, payoff curve as hero, signal blue for payout, amber for stake and maximum loss, rose only for losses.

## 14. Changes after the external audit (1 Dec 2026)
- Pricing uses an empirical standardised loss-function table (mean zero), not the Normal. Refit and guard needed.
- Grid fixed per market; positions stored as grid indices; liabilities round up, payouts down, premiums up.
- Exposure: aggregate per-interval slope cap (smax = 0.25 * cost(D) / D) replaces the width-blind E_max.
- Vault wording: one vault per market; "pooled" means the pool of liquidity is the counterparty, not shared across markets.
- Pair volatility floor is a warning signal, not a pricing input.
- On-chain code uses the in-place ladder view (4 KB stack limit). Measured 20,000 to 21,000 CU per open position excluding Anchor, token CPI and oracle read.
- App must show a test-funds notice, a jurisdiction notice and a plain warning that positions can lose more than 90% of the stake.
