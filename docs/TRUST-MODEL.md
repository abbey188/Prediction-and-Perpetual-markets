# Trust model: who can do what

Everything here is read from the program's code (`programs/wickless/src/lib.rs`), not from intent. Devnet and test funds only; the program is unaudited.

## What nobody can do
- **Change the price a position settles at.** `settle` is open to anyone. The settlement price is the median of the samples in the settlement window, and each sample must be the *first* Pyth update published at or after its slot time, posted through a verified Pyth receiver account. Nobody gets to choose between two candidate prices.
- **Redirect a payout.** `claim` needs no signature, so anyone (the keeper, a friend, you) can submit it, but the payout can only go to a USDC account controlled by the position's owner, and the position account is closed to the owner in the same instruction. The keeper claims every settled or voided position this way, so results arrive without a button.
- **Block you from getting paid.** Pausing stops new markets and new positions only. Claiming, settling, voiding and sweeping do not check the pause.
- **Make you pay more than your limit.** Every position carries a cost limit; the transaction fails rather than cost more. Changes to fees apply to new positions only.
- **Owe more than the vault holds.** A position is admitted only if the vault, with its premium, covers the worst case across all prices. `check_solvency` is open to anyone and fails if the vault is short.
- **Change an open market.** A market copies its parameters and pointers when it is created. A later change to an asset, a fee or a pricing table does not touch it.
- **Edit a pricing table once finalised.** Finalising validates the table (a convex, mean-zero loss function) and freezes it.

## What the admin and keeper can do
| Power | Effect | Limit |
| --- | --- | --- |
| Create a market (admin or keeper) | Opens a market for an asset and epoch | Volatility must lie inside the epoch's bounds set in the asset configuration |
| Set fees (admin) | Base fee, utilisation surcharge, inventory charge | Base and surcharge at most 10%, inventory strength at most 50%; new positions only |
| Define or change an asset (admin) | Feeds, epochs, tables, limits for markets created afterwards | Does not affect existing markets |
| Pause (admin) | Stops new markets and new positions | Claims and settlement continue |
| Seed a vault (admin) | Adds funds to a market vault | Only adds; refused on a pool market |
| Sweep (admin) | Takes the vault's surplus after settlement | Refused on a pool market (the pool takes its surplus back instead). Before the claim deadline, only what exceeds the amount still owed; after the deadline (7 days after expiry) the whole vault |
| Run the treasury pool (admin) | Create it, set limits, pause, allow or switch off a wallet | Cannot move pool USDC, mint or burn shares, or stop a withdrawal while nothing is deployed. See `docs/TREASURY-POOL.md` |
| Fund a market from the pool (keeper or admin) | Moves pool USDC into one market vault | Within the per-market and total limits; only to a market vault; the market must be open and start empty |
| Close a market (admin) | Returns rent | Only when the vault is empty |
| Upload and finalise tables, run the calibrator (admin) | Creates pricing tables | A rebuilt table is validated by the program and only new markets can use it |

## What users should know
- **Claims are paid for you.** The keeper claims every settled or voided position to the owner's USDC account. Anyone can also submit the claim. The claim window is still 7 days from expiry; after that the admin may sweep the vault, including unclaimed payouts.
- **Void markets refund premiums in full** (including the fee).
- **A position can lose its whole stake.** There is no liquidation and no funding rate.
- **The keeper's only discretion** is the volatility it proposes for a new market (inside the bounds) and when it opens markets. If it stops, anyone can record samples, settle or void with the same Pyth data.

## Open items
- **Upgrade authority.** The deployer wallet can still upgrade the program. Before any real-funds use it should be a multisig or removed.
- **Test-USDC instructions.** `faucet` and `admin_mint` exist because devnet needs test money. A mainnet build must compile them out.
- **No independent audit.**

## Added 4 Dec: treasury and exit backstop

- **Admin** can create the treasury, set its share of each fee (at most 50%, applies to later trades only) and withdraw what it holds. It cannot touch a vault or the pool through it. The keeper cannot do any of this (hot-key refusals in `hotchecks.ts`).
- **Exits** can draw on the pool for a shortfall, but only into the vault of the market being exited, only up to the pool's per-market and total limits, and only while the pool is not paused. Nobody chooses the amount: it is the arithmetic shortfall of that exit.
