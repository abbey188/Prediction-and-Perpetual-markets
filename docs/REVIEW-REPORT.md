# Wickless: review report for an external reviewer

Status as of 3 December 2026. Devnet and test funds only. Unaudited. Hackathon: Solana Perps and Prediction Markets (submissions close 8 December 2026, 4:00pm ET).

Repository: https://github.com/abbey188/Prediction-and-Perpetual-markets (branch `claude/busy-heisenberg-fqpdqd`). Program id on devnet: `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`.

This report says what was built, how to check each claim yourself, what is weak, and what we would add next. Where a number comes from outside the repository it is marked as a claim, not evidence.

## 1. What it is

A position pays USDC according to where a token's price, or a ratio of two token prices, settles. The holder picks a payoff: a range between a floor and a cap, a bell, a "stay put", a "big move", or any shape drawn over 65 price nodes. The most the holder can lose is the stake. There is no liquidation and no funding rate. Settlement is in test USDC from Pyth prices. The vault prices every position from tables stored on-chain, so the price of a position is a function the program computes, not a quote anyone supplies.

A "Long 5x" view (Trader, Predictor and Pro lenses) is a presentation of the same positions as a perpetual-style trade. It adds no leverage and no liquidation.

## 2. Architecture in one page

| Piece | What it does | Where |
| --- | --- | --- |
| Anchor program (28 instructions, 7 account types, 38 error codes, about 1,200 lines) | Markets, pricing, admission, settlement, claims, quote views | `programs/wickless/src` |
| Pricing tables | A loss function on 2,049 points per asset and horizon, uploaded in chunks, validated (convex, mean zero) and frozen by the program | `Kernel` accounts |
| Calibrator | Histogram of standardised outcomes with a fixed prior anchor and decay; rebuilds a table on-chain (619k compute units, needs a raised limit) | `Calibrator` account, `rebuild_kernel` |
| Epoch markets | A market has an entry window, an expiry and a settlement window cut into five slots | `Market` account |
| Settlement | Each slot sample must be the first Pyth update at or after the slot time (verified receiver account, not a bare price account); the settlement price is the median of the samples; void and refund if too few | `record_sample`, `settle`, `void_market` |
| Keeper | Opens markets inside bounds the admin set, posts prices, records samples, settles. Every one of those calls is also open to anyone | `keeper/` |
| App | Next.js. Reads state through server routes, quotes with an exact TypeScript port of the program's arithmetic on the on-chain price, signs in the user's wallet | `app/` |
| Offline tools | Fetch public spot candles, fit the tables (HAR volatility forecast for 24 hour and 3 day), generate the table data | `tools/` |

Safety rules enforced by the program: a position is admitted only if the vault plus its premium covers the worst case across all prices (ladder netting, a slope cap and a payout cap apply). A position that costs more than it can pay is refused (`GuaranteedLoss`). The cost limit signed by the user is a hard ceiling. Pausing never blocks claims.

## 3. Mock, test-data and secrets audit (done 3 December)

Method: full-repository search for mock, fake, stub, dummy, placeholder, random, hardcoded, TODO, secret, key and long numeric arrays; manual read of every place that supplies a number to the screen; comparison of the deployed program with a fresh build.

| Question | Result |
| --- | --- |
| Mocked screens, price feeds or simulated markets? | None in the repository. One non-live path was found and **removed**: the app showed an "indicative quote" when no market was open, using a hardcoded 10,000 USDC vault and a locally estimated volatility. It now shows an empty state and quotes only markets that exist on-chain. The static pricing tables (600 KB) also left the browser bundle. |
| Where do displayed prices come from? | The Pyth price accounts on devnet, read by a server route. The quote uses the same on-chain price the program will use. |
| Test fixtures | Five JSON captures of real Pyth accounts on devnet (`programs/wickless/tests/fixtures`) used by unit tests, plus real accounts cloned into a local validator for the 213-check suite. No invented prices. |
| Test-only code in the program | A `relaxed-slots` compile feature exists so a local validator, which can only hold static cloned prices, can exercise settlement. It is never deployed. **Proof:** a fresh build of this source without the feature is byte-identical to the program dumped from devnet (SHA-256 `0ea71a7ffae9d6410d6c38e7ca1eee8739c18f6af30436f52391599160599957`, 440,432 bytes). |
| Test money | `faucet` and `admin_mint` mint a test USDC that only exists on devnet. They are gated by the `devnet-tools` feature and return `DevnetOnly` without it. A mainnet build uses `--no-default-features`. |
| Secrets | None in the repository: no keys, no RPC or Hermes keys, no keypairs. RPC and Hermes keys are read from server-side environment only. Devnet wallet files are held outside the repository. |
| Third-party material | A folder of assistant reference documents (`.agents/`) and its lock file were tracked by mistake. Untracked and ignored. The unused boilerplate images were deleted. |
| Stale README text | The README credited a library as a planned scaffold. The program does not use it. Removed. |
| Data behind the pricing tables | Public Coinbase spot candles, fetched by `tools/fetch_candles.py`. The generated tables are committed; the raw candles are not. |

Residual disclosures: the tables are fitted offline and uploaded by the admin, so the quality of the fit is a trust point until a reviewer re-runs the pipeline. The keeper picks the volatility of a new market inside bounds the admin set (half to double the keeper's own forecast).

## 4. What has been verified live on devnet (evidence in `docs/devnet-evidence.md`)

1. Full lifecycle, with transaction links: create, trade, five slot proofs, settle, claim, close. Payouts recomputed independently to the micro-USDC.
2. An ETH/BTC pair market (a ratio of two Pyth prices, both within 5 seconds of each other): median 0.028067; four payouts matched the independent calculation.
3. Four 4-hour markets (SOL, BTC, ETH, DOGE) ran their full epoch and settled with 5 of 5 slots, each sample the first update at its slot time; independent medians matched on-chain prices exactly.
4. Browser flow with a wallet: open a range, open a shape, claim. 153.657619 USDC received against 153.67 displayed (cent rounding).
5. The program upgrade to the current bytecode format, and the new read-only quote views: on six live markets the on-chain quote equals the TypeScript engine to within 0.0001 USDC. Refusals returned the right error codes (`BadShape`, `BadRange`, `GuaranteedLoss`, `StaleOracle`).
6. Four positions are open on the SOL 24 hour market and settle on 3 December at 18:41 UTC; results will be added to the evidence file.

## 5. Test inventory

| Suite | Count | What it covers |
| --- | --- | --- |
| Program unit tests (`cargo test`) | 32 tests | Pricing, ladder netting, shapes, fuzz over mixed books, calibrator rebuild against floating point, pair ratio and skew on real captured account bytes |
| On-chain regression (`integration`, `pnpm local`) | 213 checks, 0 failed | Every instruction, every refusal, conservation of funds, compute units, on the deployed bytecode format on a validator running the Agave 4.4.2 release |
| Program-level fuzz (`SEED=n tsx src/fuzz.ts`) | seeds 1, 2, 3: 10 checks each, all pass | Random trades and refusals; all test USDC accounted for across wallets and vaults. It found a real defect (positions that cost more than they could pay), now refused by `GuaranteedLoss` |
| Engine tests | 1 suite | The TypeScript quote against the program's arithmetic |
| Live checks (`keeper/src/quote.ts`, `verify.ts`) | repeatable | On-chain quote against the engine; independent median and payout recomputation |

## 6. Honest weaknesses

1. **No public app yet.** A reviewer cannot open it. Needs a hosting account.
2. **The keeper runs inside a session, not on a server.** It stopped twice during development. Settlement never depends on its honesty, but liveness does until it moves to an always-on host.
3. **The counterparty is the admin's vault.** There is no outside liquidity yet.
4. **No claim of vault profit.** Offline experiments (not in the repository, so a claim) showed the volatility forecast and calibrator improve contract-level accuracy. They did not show a vault-level profit edge. The product claim is correct pricing and bounded risk, not returns.
5. **Trust points that remain:** admin-uploaded tables, keeper-proposed volatility inside bounds, upgrade authority held by one devnet wallet (should be a multisig before any real funds), no independent audit.
6. **Devnet only.** The program is not on mainnet; Pyth coverage on devnet is thin, so the keeper posts the feeds itself.
7. **The repository is private** at the time of writing (see section 9).

## 7. What would raise the level most (ranked by value for effort, with the reason)

1. **Public audit script for pricing provenance** (no program change, about half a day). Hash each on-chain table, compare it with the generated data in the repository, and run `check_solvency` on every market. Reason: the biggest trust gap a reviewer sees is "who fitted these tables"; a one-command check closes the on-chain half and shows the rest is reproducible.
2. **Curated liquidity pool** (new instructions, one to two days). A pool account issues shares, deposits restricted to an admin-maintained allowlist of approved institutions, fund moves at epoch boundaries only, per-market and per-asset exposure caps enforced on-chain, share value rising or falling with each epoch's result. Replaces the admin as counterparty without touching pricing or settlement. Reason: it is the missing operational mechanism and the strongest answer to "who is the other side". It must be shown as yield with real downside and per-epoch accounting, never as a promised return.
3. **Paid permissionless cranking** (small program change). Pay a small fixed tip from the market vault to whoever records a slot or settles. Reason: makes the system keeperless in practice, removing the liveness weakness without trusting the keeper.
4. **Admin-power limits** (small program change). Time-lock changes to fees and asset settings (queue, then apply after a delay) and move the upgrade authority to a multisig. Reason: the trust model is already honest; this removes the biggest remaining item from it.
5. **Always-on keeper and hosted app.** Reason: required for any reviewer or judge to see the product running.
6. **SDK and documented quote views.** Reason: composability, so other programs and front ends can price positions without our app.

Considered and not recommended: a second oracle cross-check (fragile on devnet, adds a failure mode), and any market-maker or bonding-curve pricing (our earlier comparison showed it loses to arbitrageurs when a trusted oracle exists, which is our case; a claim from offline experiments).

## 8. Preliminary judging (my own assessment, not the hackathon's judges)

This is a rubric read of the repository as an AI judge would see it. I cannot see the other entries, so it is about this submission's strengths, not a ranking.

| Criterion | Rating now | Why |
| --- | --- | --- |
| Innovation | High | A range and shape position with defined risk priced from on-chain, recalibrating tables is not a binary market clone or a perpetual-exchange front end. The shape payoffs, pair markets and the on-chain calibrator are distinctive. |
| Technical depth and correctness | High | First-update slot proofs, median settlement, conservation by construction, program-level fuzz that found and fixed a defect, byte-identical deployed build. |
| Use of Solana and Pyth | High | Real Pyth receiver accounts with verification, devnet deployment, upgrades, compute budgeting (every instruction measured in the suite stays under the default 200,000 limit except the table rebuild). |
| Completeness and polish | Medium | Working app and lifecycle, but no public URL, no demo video, README just rewritten, keeper not always on. |
| Clarity of story | Medium | The idea needs a short explanation; the Trader lens helps. A three-minute demo has to land one image: pick a shape, pay the stake, see the payoff. |
| Real-world viability | Medium | Honest trust model and no profit claim help. The admin-funded vault and the missing outside liquidity are the questions a judge will ask first. |

Chances: a strong contender for a placement on technical merit and innovation, and the submission is not yet in the shape that wins outright. The gap is presentation and operations, not engineering. Closing items 5 and 2 in section 7, a recorded demo, and a public repository would move completeness and viability up one band each. Whether that wins depends on the field, which I cannot see; I would not put a number on it.

## 9. Reproduce it

```
# program tests
cargo test --manifest-path programs/wickless/Cargo.toml
# full on-chain regression (needs the Agave 4.4.2 test validator; see integration/README.md)
cd integration && pnpm install && pnpm local
# live checks against devnet
cd keeper && pnpm install && KEYPAIR=<wallet file> NODE_USE_ENV_PROXY=1 npx tsx src/quote.ts
# deployed program equals this source (default features)
cargo build-sbf --tools-version v1.54 --arch v3 --manifest-path programs/wickless/Cargo.toml
solana program dump EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu deployed.so --url https://api.devnet.solana.com
sha256sum target/deploy/wickless.so   # first 440,432 bytes of deployed.so must hash the same
```

Access: the repository is private. A reviewer needs to be added as a collaborator, or the repository made public. Making it public is the owner's decision.
