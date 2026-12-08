# Limits and open items

Honest list, so nobody is surprised.

## What this is

- **Devnet and test USDC only.** Nothing here is real money.
- **Unaudited.** The program has had internal reviews and tests, not an independent audit.
- **One oracle.** Prices and settlement depend on Pyth.

## Costs and vault depth

- Vaults are funded with test USDC by the admin: $10,000 for each 4 hour and 24 hour market and about $102,000 for the SOL, BTC and ETH 3 day markets. New markets are funded when the keeper opens them with the admin key, so the next markets depend on that run continuing. The treasury pool is small and only funds markets inside its schedule. See [Vaults and collateral](/safety/vaults).
- Fee and risk-charge settings are admin controls and are being tuned. The numbers in these docs are generated from the live settings and will change if they change.

## Operations

- The keeper-proposed volatility is bounded on chain but chosen off chain.
- Admin and keeper keys are single keys. Before real funds the admin should be a multisig with a time lock on parameter changes.
- `faucet` and `admin_mint` exist for devnet and must be compiled out of a mainnet build.

## Product

- A first-time user needs a Solana wallet, devnet SOL for fees and a test USDC claim. An embedded wallet is the planned next step.
- The pool is curated and has deposit windows, closer to a fund with redemption windows than to an instant vault.

The complete list, with what was closed and what stayed open, is [`docs/GAPS.md`](https://github.com/abbey188/Wickless/blob/HEAD/docs/GAPS.md).
