# Trust model

Read from the program's code (`programs/wickless/src/lib.rs`), not from intent. Devnet and test funds only. The program is unaudited.

## What nobody can do

- **Change the price a position settles at.** The settlement price is the median of five Pyth samples, each the first update at or after its slot time.
- **Redirect a payout.** `claim` pays only an account the owner controls.
- **Block you from getting paid.** Pausing stops new markets and positions only.
- **Make you pay more than your limit.** Every position carries a cost limit; the transaction fails rather than cost more. Fee changes apply to new positions only.
- **Owe more than the vault holds.** A position is admitted only if the vault covers the worst case at every price.
- **Change an open market.** A market copies its parameters when it is created. Later changes to a fee, an asset or a table do not touch it.
- **Edit a pricing table once finalised.** Finalising validates the table and freezes it.

## What the admin and keeper can do

| Power | Effect | Limit |
| --- | --- | --- |
| Create a market (admin or keeper) | Opens a market for an asset and epoch | Volatility must lie inside the epoch's on-chain bounds |
| Set fees and protocol parameters (admin) | Base fee, surcharge, inventory strength, lag strength, exit fee, exit on or off | Fixed maximums; new positions only |
| Define or change an asset (admin) | Feeds, epochs, tables for markets created afterwards | Does not affect existing markets |
| Pause (admin) | Stops new markets and positions | Claims and settlement continue |
| Seed a vault (admin) | Adds funds to a market vault | Only adds; refused on a pool market |
| Sweep (admin) | Takes the vault's surplus after settlement | Only what exceeds what is still owed, until the claim deadline |
| Run the treasury pool (admin) | Create it, set limits, pause, allow wallets | Cannot move pool USDC or stop a withdrawal while nothing is deployed |
| Fund a market from the pool (keeper or admin) | Moves pool USDC into one market vault | Within the per-market and total limits |

The keeper runs with a separate **hot key** that cannot move funds. Its only discretion is the volatility it proposes for a new market, inside the bounds, and when it opens markets. If it stops, anyone can record samples, settle or void with the same Pyth data.

## Open items

- **Upgrade authority.** The deployer wallet can still upgrade the program. Before real funds it should be a multisig or removed.
- **Test-USDC instructions.** `faucet` and `admin_mint` exist because devnet needs test money. A mainnet build must compile them out.
- **No independent audit.**

The full text is [`docs/TRUST-MODEL.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/TRUST-MODEL.md) and the review is [`docs/SECURITY-REVIEW.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/SECURITY-REVIEW.md).
