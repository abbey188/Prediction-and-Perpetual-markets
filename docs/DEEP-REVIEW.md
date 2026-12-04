# Deep review: what we built, what is weak, what to do about it

Written 3 Dec 2026 after reading the program, the pricing mathematics, the keeper, the app and the evidence end to end. It is meant to be read the way a hostile but fair reviewer would read the repository. Where a number appears it comes from a run described in `docs/EXPERIMENTS.md` or `docs/devnet-evidence.md`; where it is my judgement, it says so.

## 1. Verdict

**Strong:** the settlement design (five first-update proofs, a median, refund on failure) cannot be bent by the keeper; collateral is worst-case by construction and checked by a public instruction; pricing runs on chain from frozen, hashable tables and the app's engine equals the program to the micro-USDC; everything claimed has a transaction or a command behind it. The product idea (a defined-risk payoff of any shape, no liquidation, perp-style and prediction-style on the same position) is distinctive.

**Weak, in order of how much it matters:**

1. **The vault is the counterparty and its edge is thin.** Against random flow the vault earns about 2% of premium from fees, which is about 1% of a position's maximum payout. In the backtest the long and the short side of the same band differed in vault result by 2.4% of payout units: more than the fee income. A one-sided crowd in a trending market can beat the fee. The inventory charge is the only defence and it is off on devnet.
2. **Volatility is a keeper's proposal.** It is bounded on chain, but the bands were set once and had gone stale (BTC 24h and ETH/BTC 24h forecasts sat above their maxima, so the keeper would have clamped and underpriced). Fixed in this pass in the keeper and with a refresh tool; a trustless on-chain forecast is the real answer and is not built.
3. **Stale volatility inside a market was a real adverse-selection hole.** A trader who watches the price could buy "big move" payoffs after a volatility jump at the old, cheaper price. Measured, then closed in this pass (section 3).
4. **One key can upgrade the program.** Documented, unsolved on devnet by design.
5. **Nothing here has met real money, a real wallet or an independent auditor.**

**Not a weakness but easy to miss:** the product is hard to explain in one breath. The pitch has to lead with what a person sees, not with the mathematics.

## 2. Mathematics and pricing

### What the model is

A position pays `clamp((X - a) / (b - a), 0, 1)` (or any 65-node shape) of its units, where X is the settlement price. Its fair price is `E[payoff]` under `X = spot + spot * sigma * sqrt(time left) * z`, with `z` drawn from an empirical standardised distribution held on chain as a frozen loss table. The premium is fair plus a fee (base 1.5%, a utilisation surcharge up to 3%, an optional inventory charge). Admission needs `vault + premium >= worst case over all prices`, a slope cap, and a side price of at least 25% (so no lottery tickets).

### Findings

| # | Finding | Evidence | Status |
| --- | --- | --- | --- |
| M1 | **Adverse selection on stale volatility.** After a volatility jump, "big move" payoffs are cheap and a watching trader buys them. | Backtest on 2025-2026 BTC, ETH, SOL: the vault lost 0.030 payout units per contract at 24h and 0.096 at 4h to a trader who buys after a large displacement; fee income is about 0.02. | **Fixed.** Price with `v = sigma^2 + max(0, (D^2 - e sigma^2) / 2)`, `D` the log move since the open, `e` the elapsed fraction. Integer, no new data, only ever raises sigma. The vault result against that trader goes from -0.030 / -0.096 / -0.034 (24h / 4h / 3d) to +0.056 / +0.002 / +0.050, and the distribution score does not get worse (-0.17% to +0.04%). |
| M2 | **Drift is the same size as the fee.** Zero-drift pricing; a long and a short on the same +-0.5 sd band had vault results of -0.4% and +4.3% of premium over the test period. | `docs/EXPERIMENTS.md`, last table | **Open, by nature.** The inventory charge (`inv_k_bps`) and the keeper's per-market `long_adj_bps` / `short_adj_bps` are the levers; both exist and neither is tuned. Recommendation: turn the inventory charge on for any funded pool. |
| M3 | **Heavy tails are real, not glitches.** The ETH/BTC 4h table has kurtosis 54.8; the outliers are dated events (20 May 2024, +14% in hours; 9 Nov 2023). | Checked against the candle data | **Accepted.** The tables should be heavy; removing the events would underprice tails. |
| M4 | **The 25% side-price floor does a lot of quiet work.** It caps leverage per position at 4x and keeps deep out-of-the-money payoffs, where a 1.5% fee on a tiny premium would not pay for model error, out of the product. | Code, `evaluate` | **Keep.** Say so in the pitch: it is a deliberate risk control. |
| M5 | **The grid is fixed at the open (+-4 sd of the reference price).** A 5-sd move (BTC on 3 Dec) pushes spot to or past the grid edge, where only clamped payoffs exist. | Live market 16 | **Accepted, with UX consequence:** show "outside the grid" instead of a quote. |
| M6 | **Settlement on a 10-minute median** differs from the price at the expiry second by less than the model error at horizons of 4 hours or more. | Reasoning | **Fine.** At the 30-minute test epoch it matters more; those epochs are tests. |
| M7 | **Latency arbitrage against Pyth** moves the price by a second's worth of volatility, far below the fee at 4h or longer. | Reasoning | **Not a risk at these horizons.** |

### Mathematical upgrades worth doing, ranked by value for effort

1. **Done: intramarket volatility update** (M1).
2. **Trustless volatility** (largest trust reduction, about 3 days): record hourly Pyth prices on chain by the same first-update proof used for settlement slots (a ring buffer of 720 prices per asset), compute `rv24`, `rv168`, `rv720` and the HAR forecast in fixed point (`exp` and `ln` by integer approximation; the rebuild instruction already does comparable fixed-point work), and let `create_market` read the result instead of a keeper's number. Removes the keeper's last discretion. Not built: the backfill and the fixed-point precision need real care and the deadline is days away.
3. **Drift-aware fee** (about a day, needs data): scale the long and short adjustments by a trailing-return signal on chain. The backtest says the effect is the size of the fee, so this deserves a real study before a line of code.
4. **Fit the pair tables jointly** (half a day): the pair tables are fitted per pair on 4h and 24h only; a shared tail index would stabilise the ETH/BTC 4h table.

## 3. What this pass changed in the program

All four are in the deployed-candidate build with unit tests, the local regression and the fuzz behind them.

- **Intramarket volatility** (M1): `math::effective_sigma`, used by `evaluate`, mirrored exactly in `app/src/lib/engine/quote.ts`.
- **Events that cannot be truncated:** every state-changing event (`PositionOpened`, `MarketSettled`, the five pool events) is now emitted with `emit_cpi!`, as an inner instruction, instead of a log line that a transaction's log limit can cut off. The two view instructions (`quote_*`, `check_solvency`) stay on logs on purpose: a simulation returns logs, and the view is meant to be called that way.
- **Positions can always be closed:** `close_position` now also works once a market's claim period has ended and after the market account is gone, so no position's rent (about 0.002 SOL) is stranded.
- **Orphan tables can be deleted:** `close_kernel` (admin) returns the rent of a table no epoch uses. It can only delete, never edit, and settlement and claims never read a table, so no position is affected. Five such tables (about 0.2 SOL) are on devnet.
- **Keeper:** never clamps a forecast into the band (it refuses to open the market and the tick fails with the reason); `keeper/src/bounds.ts` re-centres the bands, applied on devnet today.

## 4. Economics and the pool

- **Where the edge comes from:** the fee, and a balanced book. Against random flow the vault gains about 2% of payout units across a long and a short pair of the same band; against one-sided flow in a trending sample it was slightly negative on longs. This is a market-making business and should be described as one.
- **Pool risk is bounded by caps, not by pricing:** 50% of the pool per market and 80% in total on devnet. For anything real I would cut these to 10-20% and 40%: a compromised keeper choosing an extreme volatility inside the band could lose a market's whole funding.
- **LP return is not promised.** The live cycle (+68 USDC on 1,000 over five markets, four gaining) used our own test wallets as the other side and proves the mechanism, not a yield.
- **Capital efficiency is low by design:** vault capital equals the worst-case payout. That is the price of no liquidation and no socialised losses.

## 5. Security and robustness

Covered in `docs/SECURITY-REVIEW.md` and `docs/GAPS.md`. The remaining substantive items:

- **Keeper-plus-trader collusion.** The one remaining way to lose money without breaking a rule: a keeper picks the low end of its band for a market a colluding trader then buys. The band is now narrow (0.65x to 1.6x of the forecast) and refreshed, the pool caps bound the loss, and `pnpm audit` recomputes each recent market's volatility from public candles as of its open and compares (34 of 34 within 5% today), which exposes a keeper that strays from the published method. Trustless volatility would remove it.
- **Upgrade authority** is a single devnet key. A multisig with a delay is the mainnet answer; an instruction-level time-lock would protect nobody (`docs/GAPS.md`).
- **Oracle dependence on Pyth** is total and intended; confidence, staleness, full verification and the pair skew rule are all enforced.

## 6. Operations and infrastructure

Done: bounded idempotent keeper tick with RPC failover, a separate hot key with 13 live refusals, health endpoint, doctor and audit scripts, runbook. Not done: a scheduler running on GitHub, a hosted app. Both need accounts only the owner has.

With the Helius developer plan: put its devnet URL first in `RPC_URLS`; use its priority-fee estimate in the keeper and the app (the keeper pays a fixed 20,000 micro-lamports today, which is wrong the day this is on mainnet); use its Enhanced Transactions API for an activity feed instead of a database (the state-changing events are now inner instructions of the program's own transactions; check how it presents inner instructions for a custom program before relying on it); consider a webhook on the program address as a push signal for settlement instead of polling. The plan's limits differ between its own pages, so check the dashboard before relying on a number.

## 7. Product and presentation

### What a judge reads, in order

README, the claims table, the evidence, the code. An AI judge has no patience for adjectives and a good memory for unverifiable claims, so the strongest material is the table of "claim, command, result".

### Alignment with the hackathon

The track is perps and prediction markets. Our position sits between them, which can read as either "both" or "neither". Frame it by what the user gets: **perp-style exposure with a floor** (no liquidation, loss capped at the stake) and **prediction-style precision** (pick any price band or any payoff shape), priced on chain with no order book and no market maker needed to bootstrap. Lead with perps, because "I got liquidated" is a feeling every reviewer knows, and let the shapes be the surprise.

### The three-minute demo (what to show, in order)

1. One sentence: "Long 5x on SOL with no liquidation: pay your stake, lose at most your stake."
2. Open a position: the payoff chart appears before signing; show max loss equals the stake.
3. The same screen, **Pro** lens: drag a bell or a V; the quote updates from the same arithmetic the program uses.
4. **Pairs:** ETH/BTC as a relative-value position.
5. The proof: run `pnpm audit` in the terminal: "this is the deployed program, these are its tables, every market is solvent, every settlement recomputed". Thirty seconds. The proof lives in the repository and the README, not on a page of its own.
6. The real day: on 2 to 3 Dec every asset fell 5 to 13% and the vault paid every claim to the micro-USDC; a short range and a shape position on the SOL market paid out. This is real data and a better story than any simulation.
7. The pool: allowlisted providers, capped funding, results.
8. Honest slide: "What we have not solved" (the list below). Judges trust a team that says it.

### Ideas that would make it stand out, in order of effort

- **Crash-protection and range templates** with plain-language names, built on shapes. The product's differentiator becomes a one-click idea.
- **Solana Actions / Blinks:** a position as a shareable link that opens a signing prompt in a feed. It fits a social launch and the hackathon's culture. About a day; the multi-transaction price bundle needs care (a single transaction when the sponsored price is fresh).
- **A "what if" panel:** the position's payout at every price, and the book's net exposure. All data is on chain.

### What is not solved, said plainly

Vault capital and LP economics without a market maker; a single oracle; no audit; no real-money test; thin fees against drift; keeper-proposed volatility until the on-chain forecast exists; a single upgrade key; regulatory status unknown; the app never driven by a real wallet extension.

## 8. Recommended order for the remaining days

1. Run the full regression and fuzz on this build, upgrade devnet, check the live quotes against the engine on the open 3-day markets (they now exercise the volatility update with real moves). **Done or in progress today.**
2. Public repo for the keeper and the scheduler (needs you).
3. Front end polish for the demo path above.
4. Demo video and README front page.
5. If time remains: Blinks; then trustless volatility as the headline "next".

## 9. Second pass, 4 Dec: what the scorecard exposed, and what changed

Each point below was found by asking why an area was not a 9. Status is in the last column; evidence is in `docs/devnet-evidence.md` once the devnet upgrade is recorded.

| # | Finding | Evidence | Change | Status |
| --- | --- | --- | --- | --- |
| S1 | **Oracle price choice was worth 3 to 6 times the fee.** A trader may supply any verified update up to `max_age` old; one who watches the live price picks the favourable one. Finding 7 of the security review had called it "bounded by the fee"; it was not. | `EXPERIMENTS.md` section 5: engine measurement at 90, 45, 20 and 10 s, and a path simulation of the best strategy | `set_protocol_params`: a tighter freshness window for trades and exits (30 s on devnet) and a price-latency charge sized by the position's own sensitivity (`k = 1`); the engine mirrors it to the micro-USDC | Built, unit and local tests pass |
| S2 | **No way out before expiry.** The only exit was holding to settlement, which is the main thing separating this from a perpetual. | Product review | `exit_position`: the vault buys a position back at model value less the exit fee and latency charge, only if it still covers the worst case and slope cap of the book that remains; the position account closes. The round trip never pays (two fees, two latency charges) | Built, unit, local and fuzz tests |
| S3 | **The pool could lock providers in.** Deposits and withdrawals need nothing deployed, but a keeper that opens a market every epoch is always deployed. | Design review | `pool_set_schedule`: a withdrawal window every cycle; funding is refused inside it and for any market that would end after it opens | Built, unit and local tests |
| S4 | **Small vaults.** Each market has its own vault, so a busy market meets the collateral wall or the inventory charge while the pool sits idle. | Inventory replay (`EXPERIMENTS.md` section 4) | The keeper tops up a pool market whose vault is more than 65% in use while entry is open, inside the pool's limits and schedule | Built, not yet run live |
| S5 | **Tests that pass do not prove tests that would fail.** | Mutation testing (`cargo mutants`) on the pure modules: 779 mutants | Tests added for every survivor that was not an equivalent mutant (table validation, interpolation past the ends, the last cell, slope cap boundary, window edge cases, truncated accounts); the equivalent ones are listed in `docs/MUTATION-TESTING.md` | Done for `math.rs`, `pool.rs`, `oracle.rs` |
| S6 | **Pricing was never scored out of sample.** | `tools/heldout_calibration.py` | `docs/CALIBRATION.md`: every table fitted on data before 2025 and scored after it, 140 band prices; 124 within two standard errors, 6 undercharged by more than two (worst 2.1 points), 9 overcharged | Done |
| S7 | **No revenue to the protocol.** All fees stay in the vault. | Business review | Not built. A fee share would need a treasury token account and a transfer on every trade. The decision (build it, or say the beta is revenue-free) is the owner's | Open, decision needed |
