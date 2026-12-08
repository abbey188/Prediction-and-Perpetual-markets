# Wickless

**Get paid for where a token's price ends, with no liquidation.**

Pick a range or draw a shape on where SOL, BTC, ETH, DOGE or a token pair ends on a date. Pay a stake. The most you can lose is what you paid, and the position pays by degree, up to four times that, straight to your wallet. No margin, no funding rate, no order book. Priced on chain from frozen tables, backed by a collateralised vault, settled on Pyth.

![The Wickless trade screen: price chart, payout ladder and order panel](docs/landing/hero-dark.jpg)

| | |
| --- | --- |
| **Live app** | [wickless.vercel.app/app](https://wickless.vercel.app/app) (Solana devnet, test USDC) |
| **Landing page** | [wickless.vercel.app](https://wickless.vercel.app) |
| **Documentation** | [wickless-docs.vercel.app](https://wickless-docs.vercel.app): formulas, charts, fees, vaults, settlement |
| **Demo video** | _link added at submission_ |
| **Program (devnet)** | [`EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`](https://explorer.solana.com/address/EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu?cluster=devnet) |
| **Keeper** | Runs every five minutes on GitHub Actions from [wickless-keeper](https://github.com/abbey188/wickless-keeper) |

Built for the Solana Perps and Prediction Markets hackathon. Devnet and test funds only. Unaudited.

## The problem

A trader often has a view on **where** a token ends, not on **how it gets there**. Existing tools force a worse trade.

| | A typical perpetual | A typical yes or no prediction market | Wickless |
| --- | --- | --- | --- |
| Worst case | Liquidation, sometimes before the move you wanted | Lose the stake | **Lose the stake** |
| Payoff | Linear in price | Yes or no at one strike | **A band or any shape of the final price, or of a ratio of two prices** |
| Ongoing cost | Funding while you hold | Spread on the book | **None: one cost at entry, shown before you sign** |
| Counterparty | An order book | An order book per strike | **A collateralised vault, priced on chain** |
| Price source | Oracle plus funding | The market's own order flow | **Pyth, settled on the median of five first-update proofs** |

Typical designs are described in general terms; exact terms vary by venue.

## Try it in a minute

1. Install Phantom, switch it to **devnet**, and get a little devnet SOL for fees from [faucet.solana.com](https://faucet.solana.com).
2. Open [the app](https://wickless.vercel.app/app) and connect.
3. Press **+** next to your balance to claim 1,000 test USDC.
4. Pick a market, choose Higher or Lower and a level, enter a position size, and open it. The panel shows what you pay and the most you can get; the full cost breakdown appears when you confirm.
5. In **Positions**, watch it priced live, close early at the model price, or wait for it to settle and pay your wallet.

## How it works

- **Payoff.** A position pays a share of its maximum over the final price: a ramp (Higher, Lower) or any shape on a 65-node price grid (Near, Far, or one you draw).
- **Pricing.** Fair value comes from a frozen loss table fitted on data before 2025, a volatility forecast held inside on-chain bounds, the live Pyth price and the time left. The app's TypeScript engine is an exact integer port of the program's arithmetic, so a quote equals the amount charged.
- **Costs.** One fee, an inventory charge and a price-lag charge, all added on top of the position and shown before signing. Formulas and live numbers are in the [docs](https://wickless-docs.vercel.app/pricing/fees).
- **Vaults.** Every position is admitted only if its market's vault covers the worst case at every final price.
- **Settlement.** The median of five Pyth prices, each the first update at its slot time. Anyone can settle; `claim` pays only an account the owner controls.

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

The [documentation site](https://wickless-docs.vercel.app) is the readable version. These files in `docs/` are the engineering record.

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
| `docs/` | Architecture, evidence, trust model, security review, calibration, experiments |
| `docs-site/` | The documentation site (VitePress). `scripts/charts.ts` draws its charts and tables from the app's own engine |
| `docs/landing/` | Source of the landing page (`python3 build.py` writes `app/public/landing.html`) |

## Building

```
cargo test --manifest-path programs/wickless/Cargo.toml
cargo build-sbf --tools-version v1.54 --arch v3 --manifest-path programs/wickless/Cargo.toml   # needs the Agave 4.x toolchain
```

Mainnet builds must use `--no-default-features` so the test-money instructions (`faucet`, `admin_mint`) are compiled out. The `relaxed-slots` feature is for local-validator regression only and is never deployed.

## Honest limits

- **Devnet and test USDC only. Unaudited.** One oracle (Pyth). Admin and keeper are single keys.
- **Vault depth.** Vaults are funded with test USDC by the admin: $10,000 for each 4 hour and 24 hour market and about $102,000 for the SOL, BTC and ETH 3 day markets. The treasury pool is small, and new markets are funded when the keeper opens them with the admin key. See the [vaults page](https://wickless-docs.vercel.app/safety/vaults).
- **First use needs a wallet** with devnet SOL for fees. An embedded wallet is the next step.
- Full list: [`docs/GAPS.md`](docs/GAPS.md) and [`docs/MAINNET-READINESS.md`](docs/MAINNET-READINESS.md).

## License

[MIT](LICENSE)
