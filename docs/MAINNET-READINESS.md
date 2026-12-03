# Mainnet readiness

What changes between this devnet build and a mainnet launch, in the order a reviewer would ask. Items marked **checked** were tried against real services from this build; items marked **designed** were not, because they cannot be exercised on devnet and shipping untested code as a feature would break the evidence rule this repository follows.

## Helius services

| Service | Mainnet use | On devnet | Status |
| --- | --- | --- | --- |
| RPC | First entry in `RPC_URLS` | Works (`devnet.helius-rpc.com`), used by the keeper and the app | **checked** |
| `getTransactionsForAddress` | Activity feed and proof page (`/api/activity`) without a database | Works; the route decodes instructions and both kinds of event | **checked** |
| Priority-fee API (`getPriorityFeeEstimate`) | Fee for every keeper and user transaction | **Not available on devnet** (method not found). The keeper and the app try it, then fall back to the standard `getRecentPrioritizationFees` median, clamped to 1,000 to 2,000,000 micro-lamports per compute unit | Fallback **checked**; the Helius branch **designed** (it parses the documented `priorityFeeEstimate` field, unit tested) |
| Gatekeeper (`beta.helius-rpc.com`) | Lower-latency RPC, same key, same methods | **Mainnet only**: its genesis hash is mainnet's. Put it first in `RPC_URLS` for the mainnet deployment | **checked** that it is mainnet only |
| Sender | Landing transactions across several routes | **Mainnet only**. Not wired in; see below | **designed** |
| Webhooks | A push on settlement instead of polling, 1 credit per event | Needs a public endpoint, so after hosting | **designed** |
| LaserStream | Streaming account and transaction updates | Not needed: the app polls with a 10 s cache | Not planned |

### Sender, decided on the merits

Sender sends a transaction down every route with a SOL tip (0.000005 SOL for the single-route tier, 0.001 SOL for the full one), credit free, mainnet only. Our transactions are not latency races: epochs are 4 hours to 3 days, a position is priced against a time-weighted settlement, and a user who misses a block simply resubmits. What matters on mainnet is **landing under congestion**, which a priority fee and a retry already address. So Sender is optional for users. For the **keeper**, where a missed settlement slot has a cost, it is worth adding on mainnet: the change is a tip transfer inside the transaction and a POST to the `/fast` endpoint with the project key. It is left out of this build because it cannot be tried on devnet, and an untested transaction path in a keeper is a risk, not a feature.

## Program

| Item | Why | Status |
| --- | --- | --- |
| Build with `--no-default-features` | Compiles out `faucet` and `admin_mint` | Documented, not yet built for mainnet |
| Upgrade authority behind a multisig with a delay | The one power that can change what users get (`docs/GAPS.md`) | **Open** |
| Independent audit | Self-review and a third-party checklist pass are not an audit | **Open** |
| Pool limits cut to 10-20% per market, 40% total | A compromised keeper is bounded by them | Parameters, set at pool creation |
| Inventory charge on (`k` about 1000) | See `docs/EXPERIMENTS.md` section 4 | On for devnet |
| Trustless on-chain volatility | Removes the keeper's last discretion | Designed in `docs/DEEP-REVIEW.md`, not built |
| Crank tip for third-party keepers | Liveness without trusting the keeper | Designed in `docs/GAPS.md`, not built |
| Real Pyth mainnet feeds | The program already accepts the receiver and push-oracle accounts; the feed ids in `registry.json` are the same ids | Not exercised on mainnet |
| Legal review of a curated pool and of the product | Derivatives and collective-investment rules differ by jurisdiction | **Open**, not legal advice |

## Operations

Keeper on a scheduler with a hot key (`docs/KEEPER-RUNBOOK.md`), `pnpm doctor` before every deploy, `pnpm audit` after, `/api/health` on an uptime monitor, a second RPC provider, and a funded hot key with an alert on its balance (the tick fails below `MIN_SOL`).
