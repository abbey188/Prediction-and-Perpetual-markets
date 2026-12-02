# Wickless

Scalar prediction market on Solana. A position pays USDC according to where a token's price, or its ratio to SOL, settles between a floor and a cap. Cash-settled from a Pyth price, fully collateralised, priced by a per-market vault. Maximum loss is the stake. Nothing to liquidate, no funding.

**Status:** work in progress for the Solana Perps and Prediction Markets hackathon (submissions close 8 December 2026, 4:00pm ET). Devnet and test funds only. Unaudited.

## Evidence standard

- Results that count are **live tests on Solana devnet** with real Pyth prices and real transactions, each linked to an explorer transaction.
- **No mock-ups.** No mocked screens, mocked price feeds or simulated markets in this repository.

## Layout

| Path | Contents |
| --- | --- |
| `programs/wickless/` | Anchor program: epoch markets, range positions, collateral guard, oracle reads, settlement on a price average, claims |
| `keeper/` | The keeper: price posting, settlement slot proofs, market lifecycle; setup and trader scripts |
| `integration/` | On-chain tests on a local validator with real cloned Pyth accounts, and the TypeScript engine tests |
| `app/` | Next.js app and the TypeScript pricing engine (exact port of the program's arithmetic) |
| `tools/` | `fetch_candles.py` and `fit_kernels.py`: produce the pricing tables that are written to on-chain accounts from public Coinbase spot candles |

Code is added here as it is built during the hackathon.

## Credits

Planned scaffold and maths library: [Mattdgn/pm-amm](https://github.com/Mattdgn/pm-amm) (MIT). It will be declared here when used.
