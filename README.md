# Wickless

Scalar prediction market on Solana tokens. A position pays USDC according to where a token's price (or its ratio to SOL) settles, between a floor and a cap. Cash-settled from a Pyth price, fully collateralised, priced by a per-market vault. Maximum loss is the stake. Nothing to liquidate, no funding.

**Status (1 Dec 2026):** research, pricing core and compute-unit probe are done and tested locally. The Anchor program, keeper, front end and devnet deployment are not built yet. Devnet and test funds only. Unaudited.

## Layout

| Path | Contents |
| --- | --- |
| `core/` | Rust fixed-point pricing and netted-collateral guard (`wickless-core`), with tests |
| `probe/` | Solana program and LiteSVM runner that measure compute units on the compiled program |
| `research/` | Theory register, product spec, Python test scripts, results, candle data (`data.tar.xz`) |

## Provenance: what was built when

The hackathon rules say submitted work must be built during the hackathon and that existing work must be declared. This repository's first commit is dated 1 December 2026, after the hackathon opened, but it contains work that began earlier. In full:

- **Before the hackathon opened (private, local, 29 to 30 November 2026):** the product concept, the theory and test register (historical replays T1 to T28), the product spec, a first Rust pricing crate with the normal-curve kernel and the collateral guard, and a compute-unit probe.
- **During the hackathon (from 1 December 2026):** the response to an external audit (empirical pricing tables, grid-index positions, slope cap, safe rounding, in-place account view), the pair and 4-hour kernels, the heavy tests, the repository itself, the live Pyth connection, and everything still to come: the Anchor program, devnet deployment, app and live devnet tests.
- **Open-source components:** [Mattdgn/pm-amm](https://github.com/Mattdgn/pm-amm) (MIT) is planned as the program scaffold and will be declared here when used.

Judges should score the on-chain program, the devnet evidence and the app. The research above informs the pricing and is disclosed so it is not mistaken for work done in the week.

## What counts as evidence here

1. **Live tests on Solana devnet** with real Pyth prices and real transactions. This is the evidence the product is judged on. None exists yet; each result will link an explorer transaction.
2. **Historical research on real exchange data** (Coinbase candles), kept in `research/`. These replays are not live and not on-chain. They fit the pricing tables and size the fee, and they are labelled as research wherever they appear.
3. **No mock-ups.** Nothing in this repository is a mocked screen or a mocked price feed. Simulation-only scripts and illustrative design pages were removed on 1 Dec 2026. The historical replays in item 2 still apply assumed trader behaviour (random retail flow, hindsight-informed flow) to real prices; each result states its assumption. The Rust unit and fuzz tests exercise the maths with generated inputs; they are code tests, not market evidence, and are repeated against the deployed program on devnet.

## Claims and how to check them (current, local)

| Claim | Evidence | Run |
| --- | --- | --- |
| Pricing from a normal curve misprices one-sided ranges on real outcomes (3.81 points mean error on held-out data); an empirical kernel fitted before 1 Jul 2025 cuts it to 0.27 | `core/tests/holdout_calibration.rs` | `cd core && cargo test --release --test holdout_calibration -- --nocapture` |
| A public trader who sells upside ranges and buys downside ranges earns +7.6% of premium against the normal curve, -0.17% against the empirical kernel | same test | same |
| Fixed-point pricing agrees with its float reference (4e-10 for the empirical kernel) | `core/tests/kernel_vs_python.rs` | `cargo test --release --test kernel_vs_python` |
| Netted worst-case collateral guard on a 65-point grid never leaves the vault short (3,000 random sequences, 172,542 accepted positions, 0 violations) | `core/tests/solvency.rs` | `cargo test --release --test solvency -- --nocapture` |
| A grid that moves under open positions breaks the guard (peak 200 vs 150) | `core/tests/solvency.rs` | same |
| Per-interval slope cap rejects narrow-range manipulation and split tickets | `core/tests/slope_cap.rs` | `cargo test --release --test slope_cap -- --nocapture` |
| In-place account view equals the owned ladder (needed for Solana's 4 KB stack frame) | `core/tests/in_place_equivalence.rs` | `cargo test --release --test in_place_equivalence` |
| Opening a position costs about 20,000 CU on the compiled program (excluding Anchor, token CPI, oracle read) | `probe/` | build `probe/cu` with `cargo build-sbf --tools-version v1.54`, then `cargo run --release -- <path to cu_probe.so>` in `probe/cu_run` |
| Momentum shifts of the price centre do not improve one-day pricing | `research/scripts/virar_tests.py`, `research/virar-results.html` | `python3 -I research/scripts/virar_tests.py <data dir> out.json` |

The full test log (T1 to T36), the source register and the audit round are in `research/theory-register.md`. All results are replays on Coinbase hourly spot candles with assumed trader behaviour, not live data. Unpack `research/data.tar.xz` to get the candles.

## Limits

- The empirical pricing table is fitted on 2021 to mid 2025 data and must be refitted and monitored as markets change.
- Anchor deserialisation, token transfer, oracle read and settlement are not yet measured on-chain.
- Live devnet prices for BONK and WIF need a Pyth Hermes API key.
- Not legal or investment advice. Classification and geography are unresolved.

## Credits

Planned scaffold and maths library: [Mattdgn/pm-amm](https://github.com/Mattdgn/pm-amm) (MIT). It will be forked and declared here when the program work starts.
