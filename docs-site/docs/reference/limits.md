# Limits and open items

Honest list, so nobody is surprised.

## What this is

- **Devnet and test USDC only.** Nothing here is real money.
- **Unaudited.** The program has had internal reviews and tests, not an independent audit.
- **One oracle.** Prices and settlement depend on Pyth.

## Costs and vault depth

- Short markets (4 hours, 24 hours) have small vaults today, so larger positions can be refused and the costs are higher. The 3 day markets are deep. See [Fees and costs](/pricing/fees) and [Vaults and collateral](/safety/vaults).
- Fee and risk-charge settings are admin controls and are being tuned. The numbers in these docs are generated from the live settings and will change if they change.

## Operations

- The keeper-proposed volatility is bounded on chain but chosen off chain.
- Admin and keeper keys are single keys. Before real funds the admin should be a multisig with a time lock on parameter changes.
- `faucet` and `admin_mint` exist for devnet and must be compiled out of a mainnet build.

## Product

- A first-time user needs a Solana wallet, devnet SOL for fees and a test USDC claim. An embedded wallet is the planned next step.
- The pool is curated and has deposit windows, closer to a fund with redemption windows than to an instant vault.

The complete list, with what was closed and what stayed open, is [`docs/GAPS.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/GAPS.md).
