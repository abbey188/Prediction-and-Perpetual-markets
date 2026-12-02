# Wickless keeper

The keeper opens each configured asset and epoch as a market, fills each settlement slot with the **first Pyth update published at the slot time** (fetched from Hermes and posted on-chain with a verified proof), settles or voids the market, records outcomes for the calibrator, and cleans up. It cannot set a price: the program accepts only verified Pyth updates, and the keeper's single discretion is the **volatility it proposes for a new market**, which the asset's configuration bounds (`sigma_min`, `sigma_max`).

## Run

```bash
pnpm install
export KEYPAIR=~/.config/solana/id.json        # the admin/keeper wallet (a devnet-only key)
export RPC_URL=https://api.devnet.solana.com   # use a dedicated RPC for sustained runs
export HERMES_API_KEY=...                      # Pyth Hermes key; never commit it
pnpm setup                                     # once: initialise, mint test USDC, upload SOL pricing tables, define the SOL asset
KEEP=SOL:1 SEED_USDC=3000 pnpm run             # SOL epoch 1 (the 30-minute test epoch); ONCE=1 for a single pass
```

`KEEP` lists `asset:epoch` pairs. SOL epochs: 0 = 4 h, 1 = 30 min (test), 2 = 24 h, 3 = 3 days. Every action is appended to `state/actions.jsonl` with its transaction signature.

## Trader session

```bash
tsx src/trade.ts open     # faucet, then a long range, a short range and two shape positions in the newest open market
tsx src/trade.ts claim    # claim every settled position and close its account
```

## How a settlement slot is proven

A slot at time `T` accepts one price: an update with `publish_time >= T`, published within 30 s of `T`, whose `prev_publish_time < T`. Hermes serves the update for any past second, so the keeper can fill a slot at any time before settlement, and nobody can choose between two candidate prices.

## Notes

- Volatility: HAR forecast for 24 h and 3 day epochs (`../tools/har.py`, coefficients in `../tools/har_coeffs.json`), the larger of the 7/14/30-day hourly volatilities for shorter ones.
- Prices for trades come from the sponsored devnet price accounts. Only SOL is kept fresh there; the keeper pushes updates for any other asset it runs.
- Transactions are confirmed by polling, so it works through proxies without WebSockets.
