# Verify it yourself

| Command | What it proves | Needs |
| --- | --- | --- |
| `cd keeper && pnpm audit -- --so <build>` | The deployed program is this source; every pricing table equals the repository's data; every market passes the program's own solvency check; every settlement is recomputed; pool books balance | A devnet RPC |
| `cd keeper && pnpm tsx src/quote.ts` | The on-chain quote equals the app's engine to the micro-USDC on every open market | A devnet RPC |
| `cargo test --manifest-path programs/wickless/Cargo.toml` | Unit tests on pricing arithmetic, oracle rules and pool accounting | Rust |
| `integration/start-validator.sh`, then `cd integration && npx tsx src/local.ts` | A program-level regression on a local validator with real cloned Pyth accounts | Agave toolchain |
| `cd integration && SEED=1 npx tsx src/fuzz.ts` | Random trades and refusals with invariants checked after every accepted trade | A fresh local validator per seed |

The charts and tables in these docs are generated from the same engine: `cd app && npx tsx --tsconfig tsconfig.json ../docs-site/scripts/charts.ts`.

## Read next

- [`docs/FOR-JUDGES.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/FOR-JUDGES.md): a five-minute path through the repository.
- [`docs/DEEP-REVIEW.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/DEEP-REVIEW.md): an unflattering review of the maths, economics, security and product.
- [`docs/REVIEW-CHART-AND-PRICING.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/REVIEW-CHART-AND-PRICING.md): where every number on screen comes from, with a checklist.
- [`docs/MUTATION-TESTING.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/MUTATION-TESTING.md): mutations of the pricing, pool and oracle arithmetic and what survived.
