# Handoff: where we are and what to do next

## Live on devnet (program `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`)
- Deployed (production build, upgraded 2 Dec to the newer bytecode format with quote views and the GuaranteedLoss refusal; upgrades need the Agave 4.x CLI), initialised, 200,000 test USDC minted to the admin, SOL pricing tables for 4h, 24h and 3d finalised, SOL asset defined with four epochs (0 = 4 h, 1 = 30 min test, 2 = 24 h, 3 = 3 days).
- Admin / keeper / upgrade authority wallet: `2PCeQ27DhuapxHYwuQ7XoHQnxVvAB8pcfUHFNWygQjYk` (devnet only; keypair held by the project owner, never in this repo).
- Market 0 settled and paid out; evidence in `docs/devnet-evidence.md`. Market 1 (30-minute epoch) was left to finish; the keeper was stopped from opening new markets because each locks a 3,000 USDC vault for 7 days.

## Live markets and schedule (as of 2 Dec 18:44 UTC)
All four assets (SOL, BTC, ETH, DOGE) are defined on devnet with their own 4h, 24h and 3d tables (the 24h tables were re-uploaded with the correct horizon label after a setup bug).
- 4h markets 11-14 expire 22:38 UTC today; 24h markets 15-18 expire 3 Dec 18:41 UTC; 3-day markets 19 (SOL) and 20 (BTC) expire 5 Dec 18:41 UTC.
- The keeper runs in finish-only mode (`KEEP=""`): it samples, settles and refreshes prices but opens nothing new. Burn is about 0.015 SOL an hour.
- Wake-ups are scheduled 15 minutes before each settlement window (22:25 today, 3 Dec 18:25, 5 Dec 18:25 UTC) to check the keeper and record results.
- The SOL 24h market (15) holds four test positions opened on the upgraded program; claim them after 18:41 UTC on 3 Dec with `DUR=86400 ASSET=SOL tsx src/trade.ts claim`.
- Tested live so far: 30-minute epochs (all four assets), range and shape positions through the browser, claims, the price-push path for stale feeds.

## Infrastructure to put in place
1. **RPC:** Helius devnet. The key goes in the environment's network secrets (host `devnet.helius-rpc.com`, header `x-api-key`) if Helius accepts the header, otherwise in a server-side secret holding the full URL. Never in the repo or a browser bundle. WebSockets are not used anywhere; confirmation is by polling.
2. **App:** Next.js on Vercel with a server-side route that forwards JSON-RPC, so the key stays on the server.
3. **Keeper:** an always-on runner (not a chat session). It needs the admin keypair, the RPC URL and the Hermes key as secrets. Slot proofs can be recorded any time before settlement, so a one-minute loop is enough. Run `KEEP=SOL:1 SEED_USDC=3000 pnpm run` from `keeper/` with `KEYPAIR`, `RPC_URL`, `HERMES_API_KEY` and `NODE_USE_ENV_PROXY=1` only if the host needs a proxy.

## First thing in a new session
- `HELIUS_RPC_URL` (full https devnet URL) is saved in the environment settings; the keeper reads it automatically when `RPC_URL` is not set. Check it is present without printing it: `[ -n "$HELIUS_RPC_URL" ] && echo set`.
- The keeper reads its key from `KEYPAIR_JSON` (the wallet file's contents, as a secret) or the file at `KEYPAIR`.
- Test connectivity and a full 30-minute settlement cycle on it before anything else.

## Next steps (plan)
- Verify the RPC key works, then rerun a full settlement cycle on it.
- Wire the app to the live markets with a wallet; remove local preview markets.
- Prove the rest live: pair markets, price pushes for non-SOL assets, the calibrator crank, 4h/24h/3d epochs.
- Program-level fuzz, admin-power limits, docs, claims table, demo video, submission (8 Dec, 4:00pm ET).

## Gotchas found going live
- Hermes lives at `https://pyth.dourolabs.app/hermes/...` and needs the key; Node's `fetch` must be told to use an egress proxy where one is in the way.
- The Pyth receiver SDK keys posted accounts by `0x` + the feed id.
- `solana program deploy` needs `--use-rpc` where WebSockets are blocked, and a failed deploy leaves a buffer account holding rent (close it with `solana program close --buffers`).
