# Architecture

One page on how the pieces fit, what runs where, and how a new pair or asset is added.

## Components

```
Pyth Hermes (prices, signed) ──► keeper ──► Solana program ◄── app (Next.js, server route + browser wallet)
Coinbase candles (history) ───► keeper (volatility forecast) ┘        ▲
                                                                       └── anyone: settle / record_sample / void_market / claim
```

| Component | Role | Holds keys? |
| --- | --- | --- |
| `programs/wickless` | All money logic: pricing tables, positions, vault accounting, settlement, claims. The chain is the only source of truth. | n/a |
| `keeper/` | Opens markets on schedule, posts Pyth prices, records settlement slots, settles, voids stuck markets. Every action it takes is also open to anyone. | Devnet keeper key (secret, never in the repo) |
| `app/` | Reads accounts and live prices, quotes with the same integer engine as the program, builds the user's transactions. | None; the user's wallet signs |
| `integration/` | Local-validator regression with real cloned Pyth accounts, program-level fuzz, engine tests. | Throwaway test keys only |
| `tools/` | Offline fitting of the pricing tables and volatility coefficients. Output is committed data, not a runtime dependency. | None |

## What lives on chain

| Account | One per | Purpose |
| --- | --- | --- |
| Config | program | Fee parameters, roles (admin, keeper), market counter |
| Kernel | pricing table | 2,049-point loss function, validated then frozen |
| AssetConfig | asset or pair | Feed id(s), kind (single or pair), up to four epoch definitions |
| Market | epoch instance | Reference price, grid, volatility, exposure book, settlement samples, state |
| Vault | market | The USDC that backs every position in that market |
| Position | trade | Range or shape payoff, units, premium paid |
| Calibrator | table family | Histogram of past outcomes that can rebuild a table on chain |
| Params | program | Latency-charge strength, the freshness window for trades and exits, the exit fee and the exit switch (empty until the admin sets it: defaults apply) |
| Treasury (and its token account) | program | The protocol's revenue: a share of every trading and exit fee. See "Protocol revenue" below |
| Pool, LpPermit, LpPosition, Funding, PoolSchedule | pool, wallet, market | The treasury pool (`docs/TREASURY-POOL.md`) and its funding schedule |

## Market lifecycle

1. **Create** (keeper): reads the asset's epoch, takes a volatility forecast within the on-chain min/max bounds, reads the live price, seeds the vault.
2. **Open for entry** (first 75% of the epoch at most): users open range or shape positions. The program prices every one from the table, the vault's exposure and the time left, and refuses anything it cannot pay.
3. **Exit** (optional, until the settlement window begins): `exit_position` sells a position back to the vault at the model price less the exit fee and the latency charge. The vault must still cover the worst case of the book that remains; if its cash falls short, the pool that funds the market tops it up by the shortfall within the pool's own per-market and total limits, in the same transaction. An exit is refused (`ExitLiquidity`) only when the pool cannot: a market the pool does not fund, a paused pool, or a limit reached.
4. **Settle**: five slot samples, each the first Pyth update at or after its slot time. The median is the settlement price. Anyone can record a sample or call settle.
5. **Void**: if too few samples exist after a grace period, anyone can void the market and positions are refunded.
6. **Claim**: positions pay from the vault. `claim` needs no signature and pays only a USDC account the owner controls, so the keeper claims every settled or voided position to its owner after settlement (anyone else may submit it too). The claim window still closes seven days after expiry.

## Pair markets

A pair is the ratio of two Pyth prices, `a / b`, and is the same market type with `kind = 1`.

- **Program:** one code path. `oracle::ratio` takes two reads, requires their publish times within 5 seconds, uses the older publish time, adds the two confidence ratios, and refuses any ratio that does not fit 64 bits. Open, sample, create and quote all call it.
- **Tables:** each pair has its own 4-hour and 24-hour table fitted on the ratio series. Three-day pair epochs are off until their fee and exposure limits are tuned.
- **Forecast:** built from the two legs' USD candles, the same series the tables were fitted on.
- **Prices:** the keeper refreshes all feeds of every open market in one batch so both legs land within a second of each other.
- **App:** charts a pair from its legs; the quote path is the same code as a single asset.
- **Tests:** local suite section 4c (real SOL and PYTH accounts, exact ratio, quote equals premium); live ETH/BTC market 21 settled and recomputed.

### Adding a pair or asset

1. Fit its tables: add to `PAIRS` in `tools/fit_kernels.py`, run it, regenerate `app/src/lib/engine/kernels.ts` with `tools/gen_ts_kernels.py`.
2. Add one entry to `app/src/lib/registry.json`. This file is the only list of assets, pairs, feed ids and table positions; the app, keeper and setup script all read it.
3. Run keeper setup: `PAIR_ASSETS=<SYMBOL> ASSETS= pnpm tsx src/setup.ts`. It uploads and freezes the tables, then defines the asset with its epochs.
4. `integration/src/engine.test.ts` checks that the registry and generated tables agree before anything is deployed.

## Infrastructure

| Need | Today | Notes |
| --- | --- | --- |
| Chain | Solana devnet, public RPC | Rate limited. A private RPC URL can be supplied through the environment; it is never stored in the repo. |
| Prices | Pyth Hermes | Key supplied by the environment or an egress proxy. Trades post their own fresh signed update in the user's bundle when the sponsored accounts are stale, so trading does not depend on the keeper. |
| Keeper | A bounded job on GitHub Actions every five minutes ([wickless-keeper](https://github.com/abbey188/wickless-keeper)) | Every step is idempotent, so a late or repeated run only costs delay. Not always on; see below. |
| App | Next.js on Vercel ([wickless.vercel.app](https://wickless.vercel.app)); documentation site on Vercel ([wickless-docs.vercel.app](https://wickless-docs.vercel.app)) | Server routes keep the RPC and Pyth keys out of the browser. |
| RPC and monitoring | A list of endpoints with failover in the keeper and the app; `/api/health` for uptime checks; `pnpm doctor` and `pnpm audit` | See `docs/CONFIGURATION.md` |
| Database | None | The chain holds all state. History and charts are read from accounts, events and Hermes. |

### Keeper liveness

Nothing the keeper does is exclusive. Samples can be recorded after the fact from Hermes history while a market is open, anyone can settle or void, and a missed window ends in a refund rather than a loss. A scheduled run (for example every few minutes) is therefore enough; continuous uptime is not required for safety, only for opening markets on schedule and recording settlement slots.

## Trust boundaries

See `docs/TRUST-MODEL.md` for the admin and keeper powers read from the code, and `docs/SECURITY-REVIEW.md` for the review and its findings.

## Protocol revenue

A share of each fee is paid to the treasury (`treasury_init`, `treasury_set_share`, at most 50% of the fee); the rest of the fee stays in the market's vault, where it is what keeps the vault solvent and pays liquidity providers. The share applies to the fee only, never to the price-latency charge or the inventory charge, which exist to protect the vault. The user pays the same premium either way, and the engine's quotes do not change. The share is taken at the moment of the trade or exit, so it is never at risk: it leaves the vault only as a fee that the vault has already earned. Only the admin can spend the treasury (`treasury_withdraw`), and the audit checks that it holds exactly what it collected minus what was withdrawn. There is no token and no buy-back: revenue pays for running the protocol (keeper, RPC, audit), and the vault and pool keep the rest.
