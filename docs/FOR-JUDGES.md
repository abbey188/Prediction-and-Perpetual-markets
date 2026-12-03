# For judges: five minutes

## What it is, in three sentences

You choose a price band (or draw any payoff shape) on a token or a pair of tokens, pay a stake, and receive a payout in proportion to where the price settles. The most you can lose is the stake; there is no liquidation. The price of every position is computed on chain from frozen tables, against a vault that is always collateralised for the worst case.

## Read, in this order

1. `README.md`: the claims table maps each claim to a command or a transaction.
2. `docs/devnet-evidence.md`: every result with explorer links (live lifecycle, pairs, 24-hour epochs, the pool, the keeper, the audit).
3. `docs/DEEP-REVIEW.md` and `docs/GAPS.md`: what is weak, what we measured, what we changed because of it, and what we could not solve.
4. `docs/TRUST-MODEL.md`: what the admin and keeper can and cannot do, read from the code.

## Run, in this order

| Command | What it proves | Needs |
| --- | --- | --- |
| `cd keeper && pnpm audit -- --so <build>` | The deployed program is this source; every table equals the repository's data; every market passes the program's own `check_solvency`; every settlement recomputed; pool books balance; volatility follows the published method | A devnet RPC, nothing else |
| `cd keeper && pnpm tsx src/quote.ts` | The on-chain quote equals the app's engine to the micro-USDC on every open market | A devnet RPC |
| `cargo test --manifest-path programs/wickless/Cargo.toml` | 42 unit tests on the pricing arithmetic, oracle rules and pool accounting | Rust |
| `integration/start-validator.sh` then `cd integration && npx tsx src/local.ts` | The program-level regression against a local validator with real cloned Pyth accounts | Agave 4.x toolchain |
| `cd integration && SEED=1 npx tsx src/fuzz.ts` | Random trades and refusals with invariants after every accepted trade | A fresh local validator per seed |

## Where the interesting engineering is

- **Settlement that the keeper cannot bend** (`programs/wickless/src/oracle.rs`, `lib.rs`): five slots, each must be the first Pyth update published at or after its slot time (publish time in the slot window and previous publish time before it), median of the samples, refund if too few.
- **Pricing on chain** (`math.rs`): a loss table `L(d) = E[(z + d)+]` validated as convex and mean-zero and then frozen; range and shape prices from it; a worst-case ladder for collateral; fee with a utilisation surcharge.
- **Volatility that updates with the move so far** (`math::effective_sigma`, `docs/EXPERIMENTS.md`): found as a measured hole (a trader who watches a volatility jump bought big-move payoffs cheaply) and closed with a four-line integer formula.
- **A curated treasury pool** (`docs/TREASURY-POOL.md`): allowlisted providers, shares at net asset value, capped funding, permissionless release and close-out.
- **Operations** (`docs/KEEPER-RUNBOOK.md`, `docs/CONFIGURATION.md`): a bounded idempotent keeper tick with RPC failover and a separate hot key that cannot move funds.

## What we have not solved

Vault capital and liquidity-provider economics without a professional market maker; dependence on one oracle; no independent audit; no real-money test; fees thin relative to drift (measured in `docs/EXPERIMENTS.md`); keeper-proposed volatility until an on-chain forecast exists (bounded, refreshed and now audited against the published method); a single upgrade key on devnet; no test with a real wallet extension; regulatory status of the product is unknown.
