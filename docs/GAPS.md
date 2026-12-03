# Gap register

Every gap raised by the external review (`docs/REVIEW-REPORT.md`), by the security self-review (`docs/SECURITY-REVIEW.md`) and by the checklist passes, with where it stands. **Closed** means built and tested. **Needs you** means the work is ready and the missing step is an account, a key or a decision only the owner can make. **Open by choice** means a deliberate decision with the reason.

## The reviewer's weaknesses

| # | Gap | Status | What closed it, or what is left |
| --- | --- | --- | --- |
| 1 | No public app | **Needs you** | The app builds and has `/api/health`, RPC failover and a rate limit. It needs a host account (Vercel's free plan works); set the variables in `app/.env.example` |
| 2 | Keeper runs in a session, not on a server | **Closed in code, needs you to schedule** | `pnpm tick` is a bounded idempotent run with RPC failover, a health report and exit codes; a separate hot key ran ten ticks through a full settlement (evidence). The GitHub workflow and the standalone export are written and the export was run; the workflow itself has not run on GitHub yet, which needs a public repository and your secrets |
| 3 | Counterparty is the admin's vault; no outside liquidity | **Closed on devnet** | Curated treasury pool, live cycle with two providers, capped funding, release and close-out by anyone (`docs/TREASURY-POOL.md`). Institutional only, allowlisted; real funds need legal review |
| 4 | No claim of vault profit | **Unchanged, deliberate** | The product claim is correct pricing and bounded risk, not returns. The pool results in the evidence come from our own test wallets and are labelled as such |
| 5a | Admin-uploaded tables are a trust point | **Closed** | `pnpm audit` hashes every table in use and compares it with the data generated in this repository (20 of 20 equal); the fit is reproducible from `tools/` |
| 5b | Keeper-proposed volatility | **Closed by design** | Bounded on chain by each epoch's `sigma_min` and `sigma_max` |
| 5c | Upgrade authority is one key | **Open, mainnet task** | See the time-lock reasoning below. Move it to a multisig before any real funds; devnet keeps one key |
| 5d | No independent audit | **Open** | Self-review, third-party checklist pass, fuzz and regression are in the repository; a professional audit is a mainnet task |
| 6 | Devnet only | **Accepted** | Hackathon scope. The mainnet build is `--no-default-features`, which removes the test-money instructions |
| 7 | Repository is private | **Needs you** | Public or collaborator access is your decision |

## The reviewer's ranked list

| # | Item | Status |
| --- | --- | --- |
| 1 | Public audit script for pricing provenance | **Closed**: `keeper/src/audit.ts` also simulates `check_solvency` on every market, recomputes every settlement, checks the pool's accounting and the oracle configuration. 54 checks pass on the live deployment |
| 2 | Curated liquidity pool | **Closed** |
| 3 | Paid permissionless cranking | **Open by choice**, below |
| 4 | Admin-power limits (time-lock and multisig) | **Time-lock open by choice, multisig needs you**, below |
| 5 | Always-on keeper and hosted app | **Needs you** (rows 1 and 2 above) |
| 6 | SDK and documented quote views | **Closed as documentation**: `docs/QUOTE-VIEWS.md`; the engine and payout arithmetic are importable. A packaged npm SDK is not built |

### Why there is no instruction-level time-lock

A time-lock protects users from a change that lands between reading terms and acting on them. Here the admin has no such power after a user signs: a position's payout rule is fixed when it opens; the premium is capped by the user's signed cost limit; a market copies its parameters and table pointer when it is created, so later asset or table changes touch only new markets; pausing stops new trades but not claims; sweeping is limited to the surplus until the claim period ends; pool limits apply to future fundings only. Queueing those changes behind a delay would add a transaction and a wait without protecting anyone. The one power that can change what users get is the **upgrade authority**, and a time-lock there belongs at the loader level (a multisig with a delay), not in our program. That is the mainnet step, and the audit script prints the current authority so it cannot be missed.

### Why there is no crank tip yet

Liveness already has four layers: anyone can record a slot, settle or void with public data; the tick runs on a free scheduler; a missed settlement window ends in a refund; the hot keeper cannot hold or move funds. A tip paid to third-party crankers matters when nobody runs a keeper, which does not happen on devnet. Building it touches the accounts of `record_sample` and `settle`, adds a new config account (the existing ones have no spare space) and a solvency rule (pay only from the surplus above the worst-case liability), so it needs a full regression and an upgrade for little demonstration value. It is the first thing to build for mainnet, about a day. I can build it now if you want it in the submission.

## The security self-review findings

| # | Finding | Status |
| --- | --- | --- |
| 1 to 4 | Initialize front-running, key rotation, entry/settlement overlap, ratio truncation | **Closed**, deployed and tested live |
| 5 | Keeper key is the admin key | **Closed in practice**: a separate hot key runs everything it needs; it cannot sweep, close, change fees, assets or pool limits (13 live refusals). Sweep and close are still admin-only |
| 6 | Admin may sweep unclaimed payouts after the claim deadline | **Documented** in the trust model; the deadline is a parameter |
| 7 | Oracle staleness window lets a trader pick an update up to 90 s old | **Accepted**, bounded by the window and the fee; a trade now posts its own fresh update |
| 8 | A position cannot be closed for its rent after its market is closed | **Closed**: a position can be closed once its claim period has ended or its market is gone (local regression) |
| 9 | Events use `emit!` (log based) | **Closed for state changes**: `PositionOpened`, `MarketSettled` and the pool events are inner-instruction events; the two view instructions keep logs on purpose |
| 10 | No reserved padding on Config, Market, AssetConfig | **By design**: new features use new accounts (the pool did) |
| 11 | No hold-up on admin changes | **Reclassified**: see the time-lock reasoning above |

## Found while closing these

| Item | Status |
| --- | --- |
| Five table accounts left over from an early setup run that labelled 24h tables as 4h (one never finalised) | **Closed**: `close_kernel` (admin only) deleted them and returned 0.2138 SOL |
| Trading non-SOL assets depended on the keeper having pushed a price | **Closed**: a trade posts its own signed update in the user's bundle (live and browser tested) |
| The public RPC host was refused by the network policy for three minutes | **Closed**: RPC failover in the keeper and the app, tested with a dead first endpoint |
| The app was never tested with the real Phantom extension | **Needs you**: one trade |
| The standalone keeper uses `hermes.pyth.network` by default in the workflow | **Untested** from here; set `HERMES_API_KEY` if it rate limits |
