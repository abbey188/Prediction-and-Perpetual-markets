# Handoff: where we are and what to do next

Updated 4 Dec 2026, morning UTC. Submissions close Tue 8 Dec, 4:00pm ET. Devnet and test funds only; unaudited.

## Live on devnet (program `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`)

- **Program:** upgraded 4 Dec 09:50 UTC to the exit-backstop and treasury build (45 instructions, 14 account types, 54 errors, sha256 `1df0cdc3...`). The deployed bytes equal a build of this source (`pnpm audit --so`, 62 of 62).
- **Treasury (set 4 Dec):** 20% of each fee; `keeper/src/treasury.ts` shows and spends it (admin only). Upgrade authority and admin: `2PCeQ27DhuapxHYwuQ7XoHQnxVvAB8pcfUHFNWygQjYk` (devnet only, key held by the project owner, never in the repository).
- **Keeper:** a separate hot key, `8c6SANBmJQ5aLCKbENiD43tb5SXTkXhZNd7Yt3urFtPg`, set with `set_keeper`. Its key file is outside the repository. The admin can replace it any time (`keeper/src/keeper-key.ts`).
- **Assets:** SOL, BTC, ETH, DOGE (4h, 24h, 3d, plus a 30-minute test epoch) and four pairs (ETH/BTC, BTC/SOL, ETH/SOL, DOGE/SOL: 4h, 24h, 30-minute test epoch). One registry lists them all: `app/src/lib/registry.json`.
- **Protocol parameters (set 4 Dec):** latency charge k = 10,000, a 30 second freshness window for trades and exits, exit on at the base fee. Change with `keeper/src/protocol.ts`.
- **Pool schedule (set 4 Dec):** a 48 hour cycle anchored at 4 Dec 03:27 UTC with a 4 hour withdrawal window and a 1 hour close-out buffer: funding phase now, the next withdrawal window opens **6 Dec 03:27 UTC** (so a market must end by 02:27 that day to be pool funded). `tsx src/pool.ts status` shows where the cycle is. The 3 day markets cannot be pool funded under this schedule; admin funded markets 19 and 20 are unaffected.
- **Treasury pool:** created with 50% per market and 80% total limits. Two devnet-only provider wallets are allowed; one has 300 shares left in the pool, which holds about 335.66 USDC. It is empty of deployed capital, so deposits and withdrawals are open.
- **Market 35** (SOL, 30 minutes, 100 USDC from the pool) was opened 4 Dec 08:28 UTC for the live exit checks; four positions were opened and sold back on it. It expires about 08:58 UTC; one `pnpm tick` after that records its slots, settles it, releases and closes its pool funding.
- **Markets still open:** the 3-day markets 19 (SOL) and 20 (BTC), admin funded, expire **5 Dec 18:41 UTC** (slots 18:31 to 18:41). A wake-up is scheduled at 18:25 UTC that day. Their positions: none of ours.
- **Markets finished:** everything else is settled or voided; vault leftovers from admin-funded markets are swept by the admin after the 7-day claim period.
- Full evidence with transaction links: `docs/devnet-evidence.md`.

## How to run things

- **Keeper tick (what a scheduler runs):** `cd keeper && KEYPAIR_JSON=... POOL=1 KEEP="SOL:1,BTC:1" SEED_USDC=100 pnpm tick`. See `docs/KEEPER-RUNBOOK.md`. Exit 0 healthy, 1 needs attention, 2 could not run.
- **Pool:** `tsx src/pool.ts status | init | permit | deposit | withdraw | faucet`.
- **Checks on live state:** `tsx src/verify.ts <market id>` (independent median and payouts), `tsx src/claimall.ts [ids]` (claim with an independent payout check), `tsx src/livechecks.ts` and `tsx src/hotchecks.ts` (refusals tried for real), `tsx src/quote.ts` (live quote views against the engine).
- **Local regression:** `integration/start-validator.sh` (needs the Agave 4.x toolchain on PATH), then `cd integration && npx tsx src/local.ts` (279 checks) and `SEED=n npx tsx src/fuzz.ts` (each seed needs a fresh validator).

## Environment notes

- The public devnet RPC host was refused by the network proxy for about three minutes on 3 Dec (18:03 to 18:06 UTC). `HELIUS_RPC_URL` is now loaded in the session; the tick uses it automatically and falls back to the public endpoint.
- Hermes needs a key; this environment injects it through the network secret for `pyth.dourolabs.app`. For GitHub Actions use the `HERMES_API_KEY` secret or the public endpoint (untested).
- WebSockets are not used anywhere: transactions are confirmed by polling. `solana program deploy` needs `--use-rpc`.

## Open work

1. **Keeper on a scheduler (needs you):** create an empty public repository, run `tools/export-keeper.sh`, push, add the secrets yourself, enable the workflow. Not yet run on GitHub.
2. **Real wallet test (needs you):** one trade through the app with Phantom itself. The browser test used a Phantom-compatible provider with a devnet test key.
3. **Front-end polish:** pair markets in the app, mobile layout, error states, empty states. Paused while the backend work finished.
4. **Clean submission branch (needs your say):** only what the judges should see; the repository is private, so public or collaborator access is your decision.
5. **Admin hold-up and multisig:** parameter changes apply immediately and the upgrade authority is one key (security review finding 11). Plan before real funds.
6. **Demo video, claims table review, final regression** (rerun the local suite and fuzz after any program change).
7. **Ideas not built:** crank tip for third-party crankers, a Cloudflare timer in front of the Actions workflow, more pairs, a TypeScript SDK package.

## Last-minute todos (after the front end)

1. **Tuning, not code:** raise the inventory charge on the small test vaults (`keeper/src/fees.ts`) and set per-side adjustments (`long_adj_bps` / `short_adj_bps`) where flow is lopsided. About 15 minutes, no redeploy.
2. **Roadmap, not before freeze:** a rebate for the side that reduces the vault's worst case, and a cap on net one-sided exposure per market (about 4 hours with regression, fuzz and upgrade).
3. **Pool deposit** of the two test LP wallets at the 6 Dec 03:27 UTC withdrawal window, then restore the pool's normal limits.
4. **Freeze (8 Dec):** one last regression and fuzz if the program changed; decide revoke versus multisig for the upgrade authority.
5. **After judging:** delete the fine-grained GitHub token used by the cron-job.org pinger (it expires 3 Jan 2027).
