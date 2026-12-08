# Wickless: full build report for an external reviewer

> **Status note (8 Dec 2026).** This report was written on 4 Dec, before the app, landing page, documentation site and hosting existed. Its sections on what the app lacks, and the build plan that points to `PRODUCT-STRUCTURE.md`, are superseded: the app, landing page and docs are now live (see the README). The audit, test results and weaknesses below are still current unless noted.


Prepared 3 December 2026 for review before the front-end build. Hackathon: Solana Perps and Prediction Markets (submissions close 8 December 2026, 4:00pm ET). Everything below is devnet and test funds only. The repository is private; the reviewer needs to be added as a collaborator to open the links.

**How to read this.** Sections 1 to 3 say what the product is and how it is built. Sections 4 to 9 go through each part in detail. Section 10 is the test and verification record, section 11 the live deployment record, section 12 security, section 13 the experiments, section 14 the open gaps, section 15 a scorecard, section 16 next steps. Every claim about live behaviour has a transaction or a command behind it in `docs/devnet-evidence.md`. Where something is not done, it says so.

---

## 1. What the product is

You choose a price band, or draw any payoff shape, on a Solana token or on a pair of tokens. You pay a stake. At expiry a position pays in proportion to where the price (or the ratio of two prices) settles. The most you can lose is the stake: there is no liquidation and no funding rate. Settlement is in test USDC from verified Pyth prices.

Three ideas make it different from a typical perpetual or a binary prediction market:

1. **A payoff of any shape on one position.** A range pays from 0 to 1 as the price crosses from a lower to an upper level (long, or the mirror for short). A shape is any payoff on a 65-node grid. A "Long 5x" button is a presentation of a range; the program only knows ranges and shapes.
2. **No order book and no market maker needed to start.** The price of every position is computed on chain from frozen tables. The counterparty is a vault that must always hold enough to pay the worst case across all prices.
3. **Settlement a keeper cannot bend.** The settlement price is the median of five samples, each of which must be the first Pyth update published at or after its slot time. If too few samples exist the market is voided and every stake is refunded.

Pair markets use the ratio of two Pyth prices (ETH/BTC, BTC/SOL, ETH/SOL, DOGE/SOL) with the same machinery.

## 2. Architecture

```
Pyth Hermes (signed prices) ──► keeper tick ──► Solana program ◄── app (Next.js: server routes + browser wallet)
Coinbase candles (history) ───► keeper (volatility forecast)           ▲
                                                                       └── anyone: settle, record_sample, void_market, claim, pool_release, pool_close_funding
```

| Component | Role | Holds keys |
| --- | --- | --- |
| `programs/wickless` | All money logic. The chain is the only source of truth; there is no database. | n/a |
| `keeper/` | Opens markets, posts prices, records settlement slots, settles, voids, releases pool surplus; plus set-up, audit, doctor and test scripts | A hot keeper key (devnet), held outside the repository |
| `app/` | Reads accounts and live prices, quotes with the program's own arithmetic, builds the user's transactions | None; the user's wallet signs |
| `integration/` | Local-validator regression with real cloned Pyth accounts, program-level fuzz, engine tests | Throwaway test keys |
| `tools/` | Offline fitting of the pricing tables and volatility coefficients, and the experiments | None |

Size: about 1,600 lines of Rust in the program and 580 in its unit tests; 1,240 lines in the keeper (19 scripts); 1,100 in the app; 1,000 in the integration tests; 260 of Python in the tools; about 1,100 lines of documentation. 79 commits between 1 and 3 December.

## 3. The program (`EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`)

Anchor 1.0.1, built with platform-tools v1.54 for the v3 bytecode format. 39 instructions, 11 account types, 50 named errors, 9 events. Zero-copy accounts for the large ones. `overflow-checks` is on in the release profile.

### 3.1 Accounts

| Account | One per | Holds |
| --- | --- | --- |
| `Config` | program | Admin, keeper, USDC mint, fee schedule (base, surcharge, inventory strength), pause flag, next market id, oracle freshness (90 s on devnet) and confidence limit, void grace (30 min), claim deadline (7 days) |
| `Kernel` | pricing table | 2,049 points of a loss function, plus how many outcomes it was fitted on, its standard deviation and kurtosis, horizon, asset, a finalised flag and (if rebuilt on chain) its source calibrator. 16,480 bytes |
| `AssetConfig` | asset or pair | Feed id(s), kind (single or pair), and up to four epochs, each with its table, durations, settlement window, slot counts, fee adjustments, volatility band and slope cap |
| `Market` | epoch instance | Reference price, volatility, a 65-node grid, the liability ladder, the five settlement samples, state, parameters copied from the epoch at creation |
| `Position` | trade | Range or shape, units (the payout at full payoff), premium paid, side |
| `Calibrator` | table family | Histograms of standardised outcomes and the state needed to rebuild a table on chain |
| `FaucetState` | wallet | Last test-USDC claim time |
| `Pool`, `LpPermit`, `LpPosition`, `Funding` | pool / wallet / wallet / market | The treasury pool (section 7) |

A market vault is a token account owned by the market's PDA. The config, pool and vaults are PDAs; the program never holds a private key.

### 3.2 Instructions

| Group | Instructions |
| --- | --- |
| Set-up and roles | `initialize` (accepts only the program's upgrade authority), `set_fees`, `set_paused`, `set_keeper`, `transfer_admin` (needs both the current and the new admin to sign) |
| Test money (devnet builds only) | `faucet` (1,000 test USDC, 6 hour cooldown), `admin_mint` |
| Pricing tables | `init_kernel`, `write_kernel` (100 points per call), `finalize_kernel` (validates and freezes), `close_kernel` (admin only, deletes an unused table) |
| Calibrator | `init_calibrator`, `write_calibrator`, `start_calibrator`, `record_outcome`, `rebuild_kernel` (rebuilds a table on chain, 619k compute units) |
| Assets and markets | `set_asset`, `create_market`, `seed_vault` |
| Trading | `open_position` (range), `open_shape_position`, `quote_range`, `quote_shape` (views that share one pricing function with opening) |
| Settlement | `record_sample`, `settle`, `void_market`, `claim`, `close_position`, `sweep_surplus`, `close_market`, `check_solvency` (a public view) |
| Treasury pool | `pool_init`, `pool_set_params`, `lp_permit_set`, `pool_deposit`, `pool_withdraw`, `pool_fund_market`, `pool_release`, `pool_close_funding` |

### 3.3 How a position is priced

For a range between grid nodes `a` and `b` the payoff is `clamp((X - a) / (b - a), 0, 1)` of the units, where X is the settlement price; a short position is the complement. The fair price is the expected payoff under

`X = spot + spot * sigma_eff * sqrt(time left) * z`

where `z` follows an empirical standardised distribution held on chain as a loss table `L(d) = E[(z + d)+]`. A table is accepted only if it is non-decreasing, convex (up to rounding), near zero on the left and near `d` on the right, and has a mean-zero shape; after that it is frozen. Range prices are differences of two table lookups; shape prices are sums of table slopes across the 64 grid cells. All arithmetic is integer, scaled by 1e12, rounded against the trader.

**Volatility `sigma_eff` is the market's own volatility, raised by half of whatever the squared move since the open exceeds what the forecast expected to accrue by now:** `v = sigma^2 + max(0, (D^2 - e sigma^2) / 2)`, with `D` the log move since the open and `e` the elapsed fraction of the epoch. It only ever raises volatility (section 13.1 for why).

**Fee.** `premium = fair + fair * fee_bps / 10,000 + inventory charge`. The fee is the base (150 bps) plus a surcharge that grows with the square of how much of the vault the worst case would use (up to 300 bps) plus a per-side adjustment the keeper may set per market. The inventory charge is `k * growth of worst case * (worst + worst before) / (2 * (vault + fair))`; it is on at `k = 1000` basis points on devnet.

**Admission rules.** A position is refused unless all of these hold:
- payout at least 1 USDC; a range at least 4 grid nodes wide;
- the price of the side bought is at least 25% (this caps leverage at 4x per position and keeps deep out-of-the-money tickets out of the product);
- the premium is less than the payout (never sell a position that costs more than it can pay: `GuaranteedLoss`);
- the vault plus the premium covers the worst-case liability over every price on the grid (`Collateral`), and no grid interval's slope exceeds the cap (`SlopeCap`);
- the oracle price is verified, fresh (90 s), tight (confidence at most 0.5% of price), and for a pair the two prices were published within 5 seconds of each other.

The user signs a cost limit; the transaction fails rather than cost more.

### 3.4 Collateral and solvency

The market keeps a liability ladder: for each of the 65 nodes, the total it would owe if the market settled there, rounded up. Opening a position adds its contribution to every node. The program requires `vault + premium >= max over nodes`. Between nodes the payoff is linear, so the worst case is at a node. At settlement `owed` is read from the ladder at the settlement price. `check_solvency` is public and fails if the vault is short of the worst case (while open) or of everything still owed (once final).

### 3.5 Settlement

Each market has a settlement window at its end (600 s on the epochs deployed) cut into slots (5). A slot at time `T` accepts one update: published in `[T, T + 30 s]` and whose previous publish time is before `T`, so there is exactly one valid update per slot and nobody chooses between two prices. Anyone can record a slot. The settlement price is the median of the recorded samples, with at least 3 required. If too few samples exist after a grace period anyone can void the market and every premium is refunded. Hermes can serve the update for any past second, so slots can be recorded after the fact while the market is open. Pair markets use the ratio of the two feeds' updates.

Claims run for 7 days after expiry; afterwards the admin may sweep the vault (documented in the trust model). A position can be closed for its rent once claimed, once the claim period has ended, or once its market account no longer exists.

### 3.6 Events

State-changing events (`PositionOpened`, `MarketSettled`, `MarketFunded`, `MarketReleased`, `FundingClosed`, `PoolDeposited`, `PoolWithdrawn`) are emitted as inner instructions (`emit_cpi!`), which a transaction's log limit cannot truncate. The two view instructions (`Quoted`, `Solvency`) stay on logs on purpose, because a simulation returns logs.

### 3.7 Errors

Paused, Unauthorized, BadOracle, StaleOracle, WideConfidence, NotOpen, NotExpired, NotSettled, AlreadyFinal, BadRange, PayoutCap, CostTooHigh, Collateral, SlopeCap, NotEnoughSamples, BadSample, AlreadyClaimed, FaucetCooldown, BadParams, TooSmall, ClaimExpired, VaultNotEmpty, KernelNotFinal, KernelFinal, KernelInvalid, KernelMismatch, SigmaOutOfBounds, EpochDisabled, BadAsset, Insolvent, BadShape, CalibratorNotLive, CalibratorLive, OutcomeRecorded, TooSoon, GuaranteedLoss, DevnetOnly, Overflow, NotPermitted, PoolPaused, PoolLocked, CapExceeded, NotFinal, BelowMinimum, DepositCap, InsufficientShares, PoolFunded, VaultNotFresh, NotReleased, AlreadyClosed.

### 3.8 Build and deployment

`cargo build-sbf --tools-version v1.54 --arch v3` with the Agave 4.x toolchain. A mainnet build uses `--no-default-features`, which removes `faucet` and `admin_mint`. A `relaxed-slots` feature (never deployed) accepts any in-window update for a settlement slot so a local validator with static cloned Pyth accounts can run the regression. The deployed bytes are checked against a build of the source by `pnpm audit` (section 10.5). The program account has been upgraded three times on devnet: to the newer bytecode format with quote views (2 Dec), to the treasury pool build (3 Dec, 625,040 bytes), and to the current build with intramarket volatility, inner-instruction events, closable positions and `close_kernel` (3 Dec 21:13 UTC, 644,056 bytes, sha256 `69ce2b1d82fe8f3b...`).

## 4. Pricing tables and volatility (off chain, reproducible)

**Tables.** `tools/fit_kernels.py` fits the standardised outcome distribution from Coinbase public hourly candles and writes 24 tables: pooled single-asset (4h, 24h, 3d) and pooled pair (24h) tables for tests, and per-asset tables at 4h, 24h and 3d for SOL, BTC, ETH and DOGE, and per-pair tables at 4h and 24h for BTC/SOL, ETH/SOL, ETH/BTC and DOGE/SOL. Twenty are in use on devnet. `tools/gen_ts_kernels.py` generates the TypeScript copy; the program's tests hold their own copy. The audit hashes every table in use against that generated data (20 of 20 equal).

**Volatility forecast.** `tools/har.py` implements a HAR forecast on hourly returns: the log of the mean hourly variance over the next H hours is a linear function of the log realised variance over the last 24, 168 and 720 hours, fitted by least squares per series with a smearing correction. Coefficients are in `tools/har_coeffs.json` for 24h and 3d (single assets) and 24h (pairs); shorter horizons use the largest of the 7, 14 and 30 day hourly volatilities. Pair forecasts are built from the two legs' USD candles, the same series the tables were fitted on.

**Who sets a market's volatility.** The keeper proposes it from that forecast; the program accepts it only inside the epoch's band `[sigma_min, sigma_max]` stored in the asset configuration (`SigmaOutOfBounds` otherwise). The bands are now 0.65x to 1.6x of the forecast and are re-centred by the admin with `keeper/src/bounds.ts` (applied on devnet on 3 Dec). The keeper no longer clamps a forecast into a stale band: it refuses to open the market and the tick fails with the reason. The audit recomputes each recent market's volatility from public candles as of its open: 34 of 34 within 5% of the published method.

**Calibrator.** `init_calibrator` / `write_calibrator` / `start_calibrator` hold a histogram of standardised outcomes seeded from history and decayed; `record_outcome` adds each settled market's outcome; `rebuild_kernel` rebuilds a table on chain from the histogram (619k compute units, at most once an hour per calibrator). It is implemented, regression-tested against an independent integer rebuild and a floating-point reference, and not used by any live asset (all live tables are admin-uploaded and hash-checked).

## 5. Oracle and prices

The program reads `PriceUpdateV2` accounts owned by the Pyth receiver (posted updates) or the Pyth push oracle (sponsored accounts). It parses them itself, with no Pyth SDK dependency, and requires: the right owner, the account discriminator, full verification (not partial), the expected 32-byte feed id, a positive price, a signed exponent handled in both directions, publish time within the freshness window and not more than 5 seconds in the future, and confidence within the limit. Pair ratios take the older publish time, add the two confidence ratios, require the two publish times within 5 seconds, and refuse a ratio that does not fit 64 bits.

On devnet only SOL's sponsored feed stays fresh, so the keeper pushes the others when stale. **A user's trade does not depend on that:** the app checks the sponsored accounts and, when they are old or (for a pair) more than 3 seconds apart, fetches a signed update from its server and posts it in the user's own bundle (post, trade, close the update accounts), signed in one wallet prompt. The program already accepted receiver-owned accounts, so no program change was needed.

## 6. The keeper and operations

### 6.1 What the keeper does and cannot do

Per market, per pass: record any due settlement slot (fetching the update for that second from Hermes), settle, void, record the outcome for a calibrator, release and close out a pool funding, refresh stale price accounts, and open a market for each configured asset and epoch that has none. It cannot set a price (only verified Pyth updates are accepted), cannot change fees, assets or tables, cannot sweep or close markets, and cannot move pool money anywhere except into a market vault within the pool's limits. Everything it does is also open to anyone except opening and funding markets.

### 6.2 The tick

`pnpm tick` is one bounded, idempotent run built for a scheduler: it picks the first RPC endpoint that answers from `RPC_URLS` (then `RPC_URL`, `HELIUS_RPC_URL`, the public endpoint), runs passes until one does nothing or the time budget (240 s) is spent, writes `state/health.json` and prints a health line. Exit 0 healthy, 1 needs attention (a market far past expiry still open, a low keeper balance, a key with no role, a volatility forecast outside its band), 2 could not run (no RPC). Two ticks at once, or a late one, are safe.

### 6.3 Keys

A separate hot keeper key (`keeper/src/keeper-key.ts` creates it; the admin sets it with `set_keeper`). It ran ten ticks through a full settlement on devnet (3 Dec) with the admin key idle. Thirteen things it must not be able to do were tried live and refused (fees, pause, replacing the keeper, handing over the admin role, sweeping, closing, assets, pool limits, allowlisting itself, depositing or withdrawing as a provider, over-cap funding, seeding a vault).

### 6.4 Tools

| Script | Purpose |
| --- | --- |
| `setup.ts` | Initialise, mint test USDC, upload tables, define assets and pairs |
| `keeper.ts` / `tick.ts` | The loop and the bounded run |
| `doctor.ts` | Checks the configuration before scheduling: every RPC, key and role, balances, Hermes (latest and historical), the volatility data, what `KEEP` and `POOL` need |
| `audit.ts` | The public on-chain audit (section 10.5); needs no key |
| `bounds.ts` | Re-centre volatility bands (admin) |
| `closekernels.ts` | Delete unused tables and reclaim rent (admin) |
| `fees.ts` | Show or set the fee schedule (admin) |
| `pool.ts` | Pool operations: init, params, permit, deposit, withdraw, faucet, status |
| `keeper-key.ts` | Create the hot key and set it on chain |
| `quote.ts`, `verify.ts`, `claimall.ts`, `postopen.ts`, `trade.ts`, `livechecks.ts`, `hotchecks.ts` | Live checks and trader sessions that run against devnet |
| `exp-inventory.ts` | The inventory-charge experiment |

`tools/export-keeper.sh` assembles a standalone repository containing only the keeper (no program source, no app, no tests, no keys); `keeper/ci/tick.yml` is the GitHub Actions workflow (every 5 minutes, one at a time, read-only permissions, secrets for the key). The standalone export was built, installed, typechecked and run against devnet; the workflow itself has not run on GitHub.

### 6.5 RPC and monitoring

Both the keeper and the app take a list of RPC endpoints with failover. The app's server tries them in order with an 8 second timeout, skips a failing endpoint for 30 seconds, and rate-limits its public RPC route to 240 requests a minute per client (verified: 60 allowed then 429s, other clients unaffected). `GET /api/health` returns 200 or 503 with a problem list (RPC, program, overdue markets, paused, Hermes, pool). On 3 Dec the public devnet host was refused by the network policy for three minutes; the keeper's retry and the failover are the response. The Helius developer plan (10M credits, 50 RPC requests per second) is used for RPC; on devnet its priority-fee method does not exist, so fees fall back to the standard recent-fees median, and its Gatekeeper and Sender endpoints are mainnet only (`docs/MAINNET-READINESS.md`).

## 7. Treasury pool

A curated pool of allowlisted liquidity providers, for institutional rather than retail use. The admin allows a wallet with a ceiling (`lp_permit_set`); a wallet switched off can still withdraw. Providers deposit USDC for shares at net asset value (the first deposit mints one share per micro-USDC; every rounding favours the pool). The keeper or admin funds an open market from the pool (`pool_fund_market`) inside two limits set at creation (50% of the pool per market, 80% in total on devnet); money can only go from the pool to a market vault, and a pool market must start with an empty vault. Once a market settles or voids anyone can release the surplus above what claimants are owed back to the pool (`pool_release`) and record the result (`pool_close_funding`); claimants are still paid in full afterwards from what the vault kept. Deposits and withdrawals open only while nothing is deployed, so net asset value is simply the cash. The admin can neither seed nor sweep a pool market.

Live cycle on devnet (3 Dec): two providers deposited 400 and 600 USDC; three 30-minute markets (SOL, BTC, ETH/BTC) were each funded with 200 USDC; they settled; the keeper released and closed out; the realised result was +46.68 USDC on 600 deployed (one market losing 15.84, two gaining about 31); providers withdrew 418.673597 USDC for 400 shares and 314.005198 for 300, both equal to the independent formula. A second cycle with the hot key added two more fundings (result +21.66), and a third market on the upgraded program lost 21.99 (both positions paid their full 30 USDC). Six fundings closed; realised +46.355189 USDC. The other side of these trades was the project's own test wallets, so this proves the mechanism, not a yield.

## 8. The app

Next.js 16 with a server-side layer and a browser wallet (Phantom, Solflare). One page today.

**What it does.** Asset and pair tabs; epoch tabs (30 min, 4 h, 24 h, 3 d); three views of one position builder (Trader: direction and leverage-style input mapped to a band; Predictor: pick the band; Pro: draw a payoff or pick bell, V and other shapes); a chart with the band and the payoff; the quote, break-even, maximum loss (the stake) and maximum payout computed by the TypeScript port of the program's arithmetic; a faucet button for test USDC; an open-position transaction; a positions list with claim and close. If no market is open it says so and quotes nothing. Nothing is mocked.

**Server routes.** `/api/live` (every market and price, cached 10 s), `/api/market` (price, confidence and recent history), `/api/positions`, `/api/kernel`, `/api/price-update` (signed Pyth updates for listed feeds only, at most two), `/api/priority-fee`, `/api/activity` (recent program transactions decoded with the IDL), `/api/health`, `/api/rpc` (a method allowlist, rate limited). RPC and Hermes keys are server-side only.

**The quote engine.** `app/src/lib/engine/quote.ts` is an exact integer port of the program's pricing, volatility update, fee, inventory charge and admission rules, tested against the program on every regression run and pinned equal on fixed vectors. Live quotes equal the program's to the micro-USDC.

**What it does not have yet.** A landing page, a documentation section, a market-discovery grid, a portfolio screen, a liquidity screen, a wallet bar with network and SOL checks, and full error and empty states. It has not been driven by the real Phantom extension (it was driven end to end, including a real devnet trade, with a Phantom-compatible provider signing with a devnet key). It is not hosted. `docs/PRODUCT-STRUCTURE.md` lays out what these should be.

## 9. Documentation in the repository

README (front page, claims table with a check for each, layout), `ARCHITECTURE`, `TRUST-MODEL`, `SECURITY-REVIEW`, `GAPS`, `DEEP-REVIEW`, `EXPERIMENTS`, `TREASURY-POOL`, `KEEPER-RUNBOOK`, `CONFIGURATION`, `QUOTE-VIEWS`, `MAINNET-READINESS`, `FOR-JUDGES`, `PRODUCT-STRUCTURE`, `HANDOFF`, `devnet-evidence` (every live result with explorer links), and this report.

## 10. Tests and verification

### 10.1 Unit tests (`cargo test`, 43 tests)

Pricing and the ladder; shapes; fuzz over mixed books (admitted books never exceed the vault and respect the slope cap); calibrator rebuild against a floating-point reference; oracle rules on real account bytes captured from devnet (wrong feed, wide confidence, stale, partial verification); pair ratio and skew, including a ratio that does not fit; the pool (shares round against the depositor over 20,000 random cases; a set of providers' values never exceeds the pool; limits; releasable amounts; cost basis); the volatility update (only raises, monotone, matches a logarithm within 0.3% up to a 10% move, five vectors pinned against the TypeScript engine).

### 10.2 Local on-chain regression (288 checks, 0 failed)

`integration/src/local.ts` against a local validator running the compiled program with real Pyth accounts cloned from devnet. Sections: initialise and faucet; tables as data (write, finalise, refusals); two epoch markets from the real SOL price; vault seeding and positions; shape positions and the inventory charge; a pair market on a real ratio; rejections; the void path; settlement on the real price; the calibrator rebuilding a table on chain; claims, conservation of funds and sweep; compute units per instruction from transaction metadata (open_position about 100,000, open_shape_position about 128,000, settle 10,000, claim 19,000, record_sample 6,000; every instruction is under the default 200,000 limit except the table rebuild at 619,000); key rotation; the treasury pool (allowlist, caps, admin refusals on pool markets, a settled market, an empty market, a voided market, release, close-out, claims after close-out, dust, withdrawals at net asset value, pause, deletion of an unused table, positions closed after the claim period and after the market is gone, inner-instruction events, USDC conservation across the whole cycle).

### 10.3 Program-level fuzz (seeds 1, 2, 3: 10 checks each, all pass)

Random sequences of real instructions (ranges, shapes, long and short, several users, many markets with different grids) with invariants checked after every accepted trade, then settlement, every claim compared with an independent calculation, and conservation of funds. It found a real defect earlier (positions that cost more than they could pay), now refused by `GuaranteedLoss`.

### 10.4 Engine and app tests

60 checks (`integration/src/engine.test.ts`): the TypeScript quote against the program's arithmetic, the perp-style mapping, the registry against the generated tables, fee parsing, the volatility vectors. Two end-to-end browser scripts (`app/e2e`) drive the app with a Phantom-compatible provider against live devnet.

### 10.5 The public audit (`pnpm audit`, 55 checks, 0 failed, no key needed)

(1) The deployed program equals a build of this source (hash of the bytes) and the rest of the account is zero padding. (2) Every pricing table in use equals the table generated in this repository (hash per table) and every enabled epoch points at a finalised table of its own horizon. (3) The program's own `check_solvency` simulated on every market: 34 of 34 pass. (4) Every settled market's median and first-update proofs recomputed: 32 of 32. (5) The pool's books: shares equal the providers' shares, deployed equals the open fundings, the realised result equals returned minus funded. (6) Registry feed ids are live on Pyth Hermes and equal the on-chain feed ids for all 8 assets. (7) Every recent market's volatility within 5% of the published method. The audit lists unused tables as notes; there are none now.

### 10.6 Live checks on devnet

On-chain quote against the engine on every open market (micro-USDC exact on most runs; up to 3 micro-USDC apart on a fast-moving feed from a one-second clock difference; the arithmetic pinned equal on fixed vectors); 8 admin-side refusals and 13 hot-key refusals tried for real; settlements verified independently with `verify.ts`; every payout claimed with `claimall.ts` against independent arithmetic (every one matched).

## 11. Live deployment record

| Item | State on 3 Dec 21:30 UTC |
| --- | --- |
| Program | `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`, 644,056 bytes, upgrade authority and admin the same single devnet wallet |
| Keeper | A separate hot key |
| Assets | SOL, BTC, ETH, DOGE (4h, 24h, 3d, plus a 30 minute test epoch) and ETHBTC, BTCSOL, ETHSOL, DOGESOL (4h, 24h, 30 minute test epoch). One registry lists them: `app/src/lib/registry.json` |
| Pricing tables | 20 in use, all equal to the repository's data; 5 unused tables were deleted on 3 Dec (0.2138 SOL returned) |
| Markets | 35 created (ids 0 to 34): 32 settled, 3 open (the 3-day SOL and BTC markets 19 and 20 expire 5 Dec 18:41 UTC; a 30 minute market 34) |
| Fees | Base 150 bps, surcharge up to 300 bps, inventory strength 1000 bps |
| Pool | Cash 313.68 USDC, nothing deployed, 300 shares (share price 1.0456), realised +46.355189 USDC over six closed fundings |

**What was settled and checked independently:** four 30 minute epochs per asset, four 4-hour epochs (2 Dec), four 24-hour epochs (SOL, BTC, ETH, DOGE; 3 Dec), four pair markets (ETH/BTC, BTC/SOL, ETH/SOL, DOGE/SOL), the pool's markets, the hot key's markets. Every median recomputed from the stored samples matched; every payout claimed equalled the independent arithmetic.

**The 24-hour epochs fell in a heavy-tailed day** (all four assets down 5 to 13%, BTC 5.2 standard deviations against the forecast). The market 15 vault paid every claim in full. Only SOL carried positions, so only SOL tested the vault.

## 12. Security

**Review.** `docs/SECURITY-REVIEW.md` records a checklist pass against the Solana skill's security checklist and 11 findings with status; `docs/TRUST-MODEL.md` lists exactly what the admin and keeper can and cannot do, read from the code; a third-party checklist (`solanabr/auditor-skill`) was applied to the oracle, perps-keeper, admin, caps, vault conservation and compute-exhaustion items. That repository describes itself as a first pass, not a professional audit, and so do we.

**Fixed in this build.** `initialize` bound to the upgrade authority (it could have been front-run on a fresh deployment); key rotation (`set_keeper`, `transfer_admin`); the entry window may not overlap the settlement window in production builds; a pair ratio that does not fit is refused instead of truncated; the keeper never clamps volatility into a stale band; a position can always be closed for its rent; events cannot be truncated.

**Open, in order of weight.** (1) A single key can upgrade the program (a multisig with a delay before real funds; an instruction-level time-lock was judged pointless because no admin action changes what a signed position pays: `docs/GAPS.md`). (2) The keeper proposes volatility inside a band; a colluding keeper and trader could use the low end of the band (bounded by the band width and the pool's caps; audited against the published method; a trustless on-chain forecast would remove it). (3) No independent audit. (4) After the claim deadline the admin may sweep unclaimed payouts (documented; the deadline is a parameter). (5) Oracle dependence on Pyth is total and intended.

## 13. Experiments and what they changed

All code in `tools/` and `keeper/src/exp-inventory.ts`, data from Coinbase public hourly candles (BTC, ETH, SOL, 2023 to 3 Dec 2026), fitted before 2025 and scored after. Detail and honest readings in `docs/EXPERIMENTS.md`.

1. **Volatility update inside a market.** A static volatility let a trader who watches the price buy "big move" payoffs cheaply after a volatility jump: the vault lost 0.030 payout units per contract at 24h and 0.096 at 4h to that trader, more than the fee income. Updating volatility from the move so far (the formula in 3.3) turns that into roughly zero or a gain at 4h, 24h and 3d (+0.002, +0.056, +0.050) and does not worsen the distribution score (-0.17% to +0.04%). The weight was chosen from three values by the rule that the vault should not lose to the informed trader at any horizon, so this is a design justification, not an untouched out-of-sample result.
2. **Vault against random flow and drift.** Against random range flow the vault earns about 2% of premium; the long and short side of the same band differed in result by 2.4% of payout units, more than the fee income, because pricing assumes zero drift.
3. **Inventory charge size** (2,103 real 24-hour markets through the program's exact pricing, five synthetic crowds, a 3,000 USDC vault). The charge does not reduce risk, it pays for it: a third of markets in a one-sided crowd still lose more than 5% of the vault, and the worst market stays near -370 USDC. What bounds the tail is exposure (the slope cap, the 25% floor, the pool's caps). `k = 1000` was chosen: it roughly doubles the fee on a one-sided crowd (1.5% to 3.4% of premium) and adds about half a point for a balanced trader. On a small vault it bites hard (a 100 USDC test market charged 22.39 for a second position against 15.62 for the first), so demo markets should hold at least 1,000 USDC.
4. **Heavy tails are real.** The ETH/BTC 4h table has kurtosis 54.8; the outliers are dated events, not data errors.

## 14. Gaps, honestly

Closed in this build: provenance of the tables (audit), liquidity beyond the admin (pool), keeper liveness in code (tick, hot key, runbook), trades depending on the keeper's prices, stale volatility inside a market, stale volatility bands, orphan tables, stranded position rent, truncatable events, RPC single point of failure.

Open: hosting (needs an account), the scheduler running on GitHub (needs the owner's repository and secrets), a trade with the real Phantom extension, a multisig upgrade authority, an independent audit, trustless on-chain volatility, a crank tip for third-party keepers, drift-aware fees, a position-size cap relative to vault beyond the slope cap, regulatory review of a curated pool, and the whole user-facing layer (landing page, documentation section, discovery, portfolio, liquidity screen, error states). The pool's per-market limit of 50% is too high for anything real (10 to 20% recommended). Liquidity-provider economics are unproven: the pool's counterparties so far are our own test wallets.

## 15. Scorecard (self-assessment, deliberately not generous)

Scores are out of 10 for what exists and runs today, with what would raise each.

| Area | Score | Why | To raise it |
| --- | --- | --- | --- |
| Program correctness and safety | 9 | Worst-case collateral by construction and a public check; 330-check regression; 71 unit tests; mutation testing of the pure modules (779 mutants, 10 survivors, all equivalent); fuzz that exercises exits and checks each against the engine; independent recomputation of every settlement; refusals tried live | Independent audit; fuzz of the pool and close paths (covered by the regression, not the fuzz) |
| Pricing mathematics | 8.5 | Frozen hashed tables, exact integer engine equal in two implementations, a measured volatility fix, a measured and closed oracle price-choice hole, a held-out calibration report (124 of 140 band prices within two standard errors; 6 undercharged, worst 2.1 points) | On-chain volatility; drift-aware fee; refit DOGE and the 3 day tables |
| Oracle and settlement | 9 | First-update slot proofs, median, void and refund, pair skew rule, full verification, user-posted fresh prices | A second oracle is deliberately not added |
| Treasury pool | 8 | Complete, caps enforced on chain, live cycle verified; a funding schedule guarantees withdrawal windows (refusal proven live); busy markets are topped up; counterparties are test wallets, limits too loose for real use | A full window cycle run live; real counterparty flow; tighter caps; legal review |
| Keeper and operations | 8.5 | Bounded tick, failover, hot key with 15 live refusals, doctor, audit with 60 checks including the parameters and schedule, runbook | The scheduler actually running on GitHub for 24 to 48 hours with one forced failure |
| Security posture | 7.5 | Honest review, fixed findings including a re-rated and closed oracle price-choice finding, mutation testing, trust model from code; one upgrade key, no audit | Multisig or revoked upgrade authority after the final deploy; audit |
| Verification and evidence | 9 | Every claim has a command or a transaction; public audit script; everything ran against live markets | Keep it current after each change |
| Documentation (repository) | 8.5 | Detailed, honest, organised; every number traceable to a command; generated reports for calibration and mutation testing; some overlap between documents | The reader-facing docs section; merge the overlapping review documents |
| App (what exists) | 5 | Works end to end on live devnet with a real trade and claim; one page; no discovery, portfolio, liquidity or landing; not hosted; real wallet extension untried | Built since |
| Product clarity and presentation | 5.5 | The idea is distinctive and the comparison table is clear; no landing page, no demo video, nothing a judge can click | Landing, docs section, demo video |
| Completeness for submission | 5 | The back end is far ahead of the front; hosting, scheduler and video outstanding | Items in section 16 |

**Estimate against a typical judging rubric** (my reading, not the judges'): Innovation 8 to 9; Technical depth and correctness 8.5 to 9; Use of Solana and Pyth 8.5; Completeness and polish 5; Clarity of story 6; Real-world viability 6. The engineering is a strength; the submission today is weaker than the engineering because the user-facing layer and hosting are not there. The lowest scores come from things that can be built in days.

## 16. Next steps

1. **Hosting (needs you):** an account for the app; set `RPC_URLS` and the Hermes key in its environment.
2. **Keeper on a schedule (needs you):** an empty public repository, the secrets entered by you, the workflow run once.
3. **Build the three surfaces** (done since): landing page, the app (wallet bar with network and SOL checks and the faucet; a markets grid; the trade screen; the portfolio; a liquidity screen; every error state), and the documentation section (mostly existing text reorganised).
4. **A real wallet test (needs you):** one trade through the Phantom extension.
5. **Demo video** following the path in `docs/DEEP-REVIEW.md` section 7, ending on the "what we have not solved" slide.
6. **Clean submission branch (needs your say on the name and visibility).**
7. **Freeze and final regression:** rerun the local regression, the fuzz and the audit on the final build; no program changes after that.
8. **5 Dec 18:41 UTC:** the 3-day markets settle; the keeper pass at 18:25 and the evidence entry.
9. **Roadmap, written and not built:** trustless on-chain volatility, a crank tip, a multisig upgrade authority, drift-aware fees, Sender for the keeper on mainnet (`docs/MAINNET-READINESS.md`).

## 17. Reproduce

```
# unit tests
cargo test --manifest-path programs/wickless/Cargo.toml
# local on-chain regression (needs the Agave 4.x toolchain on PATH)
integration/start-validator.sh      # in one terminal
cd integration && pnpm install && npx tsx src/local.ts
cd integration && SEED=1 npx tsx src/fuzz.ts      # each seed needs a fresh validator
cd integration && npx tsx src/engine.test.ts
# the public audit of the live deployment (no key)
cargo build-sbf --tools-version v1.54 --arch v3 --manifest-path programs/wickless/Cargo.toml
cd keeper && pnpm install && pnpm audit -- --so ../target/deploy/wickless.so
# live checks
cd keeper && KEYPAIR=<wallet file> npx tsx src/quote.ts
# keeper configuration check
cd keeper && KEYPAIR_JSON=... KEEP="SOL:1,BTC:1" POOL=1 SEED_USDC=100 pnpm doctor
```

A reviewer without access to the key files can run the unit tests, the local regression, the fuzz and the audit. The live-trading scripts need a devnet wallet.
