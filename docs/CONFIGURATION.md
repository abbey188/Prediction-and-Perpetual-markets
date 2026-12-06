# Configuration

Everything that has to be set for the backend to run, in one place. Nothing here is a key you will find in the repository: values live in the host's secret store.

## Map

| Part | Runs where | Reads |
| --- | --- | --- |
| Program | Solana devnet | Pyth receiver accounts; nothing off chain |
| Keeper tick | A scheduler (GitHub Actions, cron, any VM) | A devnet RPC, Pyth Hermes, Coinbase candles (volatility forecast), its hot key |
| App server | Any Node host (Vercel or similar) | A devnet RPC, Pyth Hermes |
| Browser | The user's machine | Only the app server; never an RPC or Hermes key |

## RPC

A single public endpoint is not enough for sustained use: `api.devnet.solana.com` rate limits (429) and went unreachable from this build environment once for three minutes. Both the keeper and the app take a list.

- **Order:** `RPC_URLS` (comma separated), then `RPC_URL`, then `HELIUS_RPC_URL`, then the public devnet endpoint. Put a private endpoint first and a second provider after it.
- **Keeper tick:** picks the first endpoint that answers `getSlot` within 8 seconds, reports how many failed before it, and exits 2 if none answers.
- **App server:** tries them in order per request with an 8 second timeout. An endpoint that returns 429, 5xx or times out is skipped for 30 seconds. A JSON-RPC error answer (a bad request) is returned as is, since it would fail the same everywhere.
- **Browser:** talks only to the app's own `/api/rpc`, which allows a fixed list of read and send methods and limits each client to 240 requests a minute (`RPC_RATE_PER_MIN`). The keys inside the URLs never leave the server.
- **WebSockets** are not used anywhere; transactions are confirmed by polling, so any HTTPS-only provider works.

### Helius (developer plan)

From Helius's own documentation: the developer plan is 10M credits a month, 50 RPC requests a second and 10 a second for the DAS and enhanced APIs. A standard call costs 1 credit, `getProgramAccounts` 10, `getTransactionsForAddress` 10 or more, a webhook event 1, the priority-fee API 1, and Sender nothing. Checked against our key on devnet: `getTransactionsForAddress` works and `getPriorityFeeEstimate` does not (method not found), so the priority-fee call is a mainnet feature and devnet needs the standard `getRecentPrioritizationFees`. Credits matter here because the app and the keeper read every market with `getProgramAccounts`: the app caches that for 10 seconds, which bounds it to about 2.6M credits a month however many people look.

## Pyth Hermes

- The program accepts only verified Pyth updates; Hermes is where the keeper and the app fetch them.
- `HERMES_URL` and `HERMES_API_KEY` (keeper) or `PYTH_API_KEY` (app). The default URL in the code is a keyed endpoint; for a public repository set `HERMES_URL=https://hermes.pyth.network` (rate limited, not yet tried from the workflow).
- The keeper needs the **historical** endpoint (an update for any past second) to record a settlement slot after the fact. `doctor` checks it.

## Keys and roles

| Key | Can | Where it lives |
| --- | --- | --- |
| Admin | Define assets, tables, fees, pool limits and allowlist; sweep and close markets; replace the keeper | The owner's wallet, offline. Also the upgrade authority today |
| Keeper (hot) | Settle, void, open markets, fund them from the pool inside limits | The scheduler's secret store (`KEYPAIR_JSON`) |
| Liquidity providers | Deposit and withdraw their own shares | Their own wallets |
| Users | Trade and claim | Their own wallets |

## Protocol parameters (on chain, set by the admin)

| Parameter | Meaning | Devnet value | Command |
| --- | --- | --- | --- |
| `lag_k_bps` | Price-latency charge strength: 10,000 is one standard deviation of the price move over the freshness window | 10,000 | `tsx src/protocol.ts set <k> <age> <exit fee> <on|off>` |
| `oracle_max_age_secs` | Freshness window for trades and exits (5 to 120 s; 0 uses each market's own limit) | 30 | same |
| `exit_fee_bps` | Fee on an early exit (0 uses the base fee) | 0 | same |
| `exit_enabled` | Early exit on or off | on | same |
| Pool schedule | Cycle, withdrawal window and close-out buffer | set by `tsx src/pool.ts schedule ...` | `docs/TREASURY-POOL.md` |

Until they are set the program uses the defaults (charge on at 10,000, each market's own freshness limit, exit on). `pnpm audit` section 8 checks that they are in force. Keeper settings: `TOPUP_UTIL` (default 0.65) and `TOPUP_USDC` (default half of `SEED_USDC`) control when and how much the keeper tops up a pool market.

## Variables

See `keeper/.env.example` and `app/.env.example`. Secrets: `KEYPAIR_JSON`, `RPC_URLS`, `HERMES_API_KEY`, `PYTH_API_KEY`. Everything else is a plain setting.

## Check it before you schedule it

```
cd keeper
KEYPAIR_JSON=... RPC_URLS=... KEEP="SOL:1,BTC:1,ETHBTC:1" POOL=1 SEED_USDC=100 pnpm doctor     # configuration: RPCs, key, roles, balances, Hermes, what KEEP and POOL need
pnpm audit -- --so ../target/deploy/wickless.so                                                  # everything on chain: program bytes, tables, solvency, settlement, pool
```

`doctor` exits 1 on any failure and prints warnings for things that work but are fragile (a single RPC, the keeper being the admin). `audit` needs no key.

## Monitoring

- **Keeper:** each tick writes `state/health.json` and exits 1 when a market is far past expiry and still open, the keeper's balance is low, or the key has no role; exit 2 when no RPC answers. A scheduler's failed-run notification is the alert.
- **App:** `GET /api/health` returns 200 when the RPC, the program, the markets, Hermes and the pool all look right, and 503 with a list of problems otherwise (a dead RPC endpoint, an overdue market, a paused program). It exposes hosts, counts and ages only. Point any free uptime monitor at it.

## Use the private RPC everywhere

The public devnet endpoint (`api.devnet.solana.com`) rate-limits and drops requests, which shows up as 429 errors and expired blockhashes. Every part of the system should read from the private (Helius) endpoint and keep the public one only as a last-resort fallback.

| Where | Variable | Notes |
| --- | --- | --- |
| Keeper on GitHub Actions | secret `RPC_URLS` (comma separated, private first) | The tick fails over in order. The run log's HEALTH line names the host that answered: it should say `devnet.helius-rpc.com`. |
| Admin scripts on your machine (`bounds`, `pool`, `keeper`) | `export RPC_URL="https://devnet.helius-rpc.com/?api-key=..."` | Without it they use the public endpoint and print a warning. Put the export in a file you `source`, never in the repository. |
| The app's server (Vercel) | environment variable `RPC_URLS` | All routes and the browser's `/api/rpc` proxy use it; the key never reaches the browser. `/api/health` reports a problem if the public endpoint is the one answering. |
| `solana program deploy` from your machine | `--url "https://devnet.helius-rpc.com/?api-key=..."` | Large uploads fail on the public endpoint. |
| Local validator tests | none | They clone a few accounts from the public endpoint once; that is fine. |
