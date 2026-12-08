# Wickless

**Perp-style exposure with a floor, and prediction-style precision, on one position.** Pick a price band or draw any payoff shape on a Solana token or a token pair; pay your stake; lose at most your stake. No liquidation, no funding rate, no order book. Cash-settled in test USDC from Pyth and priced on chain from frozen, hashable tables.

**Status:** hackathon build for Solana Perps and Prediction Markets (submissions close 8 December 2026, 4:00pm ET). Devnet and test funds only. Unaudited.

Program on devnet: `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`

**Try it:** [wickless.vercel.app](https://wickless.vercel.app) (the story) and [wickless.vercel.app/app](https://wickless.vercel.app/app) (the product, on Solana devnet with test USDC). Demo video: add link here.

**Try it in a minute:** install Phantom and switch it to devnet, get a little devnet SOL for fees from [faucet.solana.com](https://faucet.solana.com), open the app and connect, press the + next to your balance to claim 1,000 test USDC, then pick a market and open a position. Closing early and claiming at expiry work from the Positions tab.

| | A typical perpetual | A typical binary prediction market | Wickless |
| --- | --- | --- | --- |
| Worst case | Liquidation, sometimes before the move you wanted | Lose the stake | **Lose the stake** |
| Payoff | Linear in price | Yes or no | **A band or any shape of the price, or of a ratio of two prices** |
| Needs a counterparty book | Yes | Yes | **No: priced from on-chain tables against a collateralised vault** |
| Where the price comes from | Oracle plus funding | The market's own order flow | **Pyth, settled on the median of five first-update proofs** |

## Verify it in sixty seconds

```
cd keeper && pnpm install && pnpm audit -- --so <a build of this source>
```

No key, nothing sent. It checks that the deployed program is this source, that every pricing table equals the data generated in this repository, that every market passes the program's own solvency check, that every settlement was computed as claimed, that the treasury pool's books balance, and that each market's volatility follows the published method. A reviewer's guide is in [`docs/FOR-JUDGES.md`](docs/FOR-JUDGES.md).

## Evidence standard

- Results that count are live tests on Solana devnet with real Pyth prices and real transactions, each linked to an explorer transaction in [`docs/devnet-evidence.md`](docs/devnet-evidence.md).
- No mocked screens, mocked price feeds or simulated markets. If no market is open the app says so and quotes nothing.
- The deployed program is byte-identical to a build of this source with default features (check in [`docs/REVIEW-REPORT.md`](docs/REVIEW-REPORT.md)).

## What to read first

| Document | What it answers |
| --- | --- |
| [`docs/FOR-JUDGES.md`](docs/FOR-JUDGES.md) | A five-minute path through the repository, with the commands to run |
| [`docs/DEEP-REVIEW.md`](docs/DEEP-REVIEW.md) | An unflattering review of the mathematics, economics, security and product, and what changed because of it |
| [`docs/EXPERIMENTS.md`](docs/EXPERIMENTS.md) | Backtests behind the pricing decisions, with the honest reading of each, including what the freedom to pick an older oracle price is worth |
| [`docs/CALIBRATION.md`](docs/CALIBRATION.md) | Every pricing table fitted on data before 2025 and scored on data after it, band by band |
| [`docs/MUTATION-TESTING.md`](docs/MUTATION-TESTING.md) | 779 mutations of the pricing, pool and oracle arithmetic, what survived and why |
| [`docs/GAPS.md`](docs/GAPS.md) | Every gap the reviews raised, closed or open, and why |
| [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) | RPCs, keys, roles, every variable, health and monitoring |
| [`docs/KEEPER-RUNBOOK.md`](docs/KEEPER-RUNBOOK.md) | Running the keeper as a scheduled tick, free |
| [`docs/QUOTE-VIEWS.md`](docs/QUOTE-VIEWS.md) | Pricing a position from another program or front end |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | How the pieces fit, the market lifecycle, how pair markets work, how to add a pair, what runs where |
| [`docs/TREASURY-POOL.md`](docs/TREASURY-POOL.md) | The curated liquidity pool: who can provide liquidity, how it funds markets, limits, accounting, what the keeper cannot do |
| [`docs/REVIEW-REPORT.md`](docs/REVIEW-REPORT.md) | What was built, the audit for mocks and secrets, tests, weaknesses, what comes next |
| [`docs/devnet-evidence.md`](docs/devnet-evidence.md) | Live lifecycle, pair market, 4-hour epochs, upgrade, with transaction links |
| [`docs/TRUST-MODEL.md`](docs/TRUST-MODEL.md) | Exactly what the admin and keeper can and cannot do, read from the code |
| [`docs/HANDOFF.md`](docs/HANDOFF.md) | Live state and operating notes |

## Claims and where to check them

| Claim | Check |
| --- | --- |
| Nobody can change a settlement price | `settle` is open to anyone; the price is the median of five samples, each the first Pyth update at its slot time (`programs/wickless/src/oracle.rs`, `lib.rs`) |
| The vault cannot owe more than it holds | Admission rule plus public `check_solvency`; conservation checked by the fuzz (`integration/src/fuzz.ts`) |
| Max loss is the stake | Signed cost limit is a hard ceiling; positions that cost more than they can pay are refused (`GuaranteedLoss`) |
| App quotes equal the program's | On-chain quote views match the TypeScript engine within 0.0001 USDC (`keeper/src/quote.ts`) |
| Everything on chain checks out, by anyone | `cd keeper && pnpm audit`: program bytes, every pricing table against the repository's data, the program's own solvency check on every market, every settlement recomputed, the pool's accounting, the oracle configuration (54 checks, no key needed) |
| The treasury pool cannot be drained by the keeper | Pool money can only move into a market vault, inside on-chain per-market and total limits; the admin cannot seed or sweep a pool market (`docs/TREASURY-POOL.md`, local regression section O) |
| Results reach your wallet without a button, and nobody can redirect them | `claim` needs no signature and pays only a USDC account the position's owner controls, closing the position to the owner in the same instruction. The keeper claims every settled or voided position (`claimPositions` in `keeper/src/keeper.ts`). Regression, fuzz and engine tests in `docs/UPGRADE-CLAIM.md`; deployed 6 Dec 2026, bytes checked against this source. Live on devnet 6 Dec 2026: four positions settled and were paid by the keeper within 25 seconds, each equal to the independent payout (`docs/devnet-evidence.md`). |
| A position can be sold back before expiry, the pool backs the exit, and it is never at a profit on the same moment | `exit_position` pays model value less fee and latency charge, only if the vault still covers the book that remains; unit, local and fuzz tests (`integration/src/fuzz.ts` checks every exit against the engine and against the entry price) |
| The protocol earns a share of each fee, and the rest stays in the vault | `treasury_init` / `treasury_set_share`, split on every open and exit, audit checks the treasury balance (`docs/ARCHITECTURE.md`, protocol revenue) |
| Choosing an older oracle price does not pay | A 30 second freshness window and a price-latency charge sized by the position's own sensitivity; the measurement and the simulation are in `docs/EXPERIMENTS.md` section 5 (`tools/exp_latency_edge.py`) |
| The pricing tables hold out of sample | `docs/CALIBRATION.md`, regenerated by `tools/heldout_calibration.py` |
| The tests would catch a wrong operator | `docs/MUTATION-TESTING.md` |
| Pair markets settle on a real ratio | ETH/BTC, BTC/SOL, ETH/SOL and DOGE/SOL markets, independently recomputed to the micro-USDC (`docs/devnet-evidence.md`) |

## Layout

| Path | Contents |
| --- | --- |
| `programs/wickless/` | Anchor program: epoch markets, range and shape positions, pricing tables and calibrator, oracle reads, settlement, claims, quote views |
| `keeper/` | Price posting, slot proofs, market lifecycle; setup, trader, quote and verify scripts |
| `integration/` | On-chain regression on a local validator with real cloned Pyth accounts (221 checks), program-level fuzz, engine tests |
| `app/` | Next.js app and the TypeScript quote engine (an exact port of the program's arithmetic) |
| `app/src/lib/registry.json` | The one list of assets, pairs, feed ids and table positions that the app, keeper and setup read |
| `tools/` | Fetch public spot candles and fit the pricing tables that are written to on-chain accounts |
| `docs/` | Architecture, review report, evidence, trust model, security review, handoff |

## Building

```
cargo test --manifest-path programs/wickless/Cargo.toml
cargo build-sbf --tools-version v1.54 --arch v3 --manifest-path programs/wickless/Cargo.toml   # needs the Agave 4.x toolchain
```

Mainnet builds must use `--no-default-features` so the test-money instructions (`faucet`, `admin_mint`) are compiled out. The `relaxed-slots` feature is for local-validator regression only and is never deployed.
