# Vaults and collateral

Every position is paid from its market's **vault**, a token account that holds USDC for that market. The vault is the counterparty. There is no order book.

## The rule

A position is admitted only if the vault, after taking the premium, covers the worst case across every possible final price:

$$V+\text{premium}-\text{cut}\;\ge\;W'$$

where $V$ is the vault balance, $\text{cut}$ is the protocol's share of the fee, and $W'$ is the largest amount the market could owe at any of the 65 grid prices once the new position is included. The program keeps this ladder of liabilities per node and checks it on every trade, so the vault can never owe more than it holds. `check_solvency` is open to anyone and fails if the vault is short.

A second limit caps how steeply the book's liability can change between neighbouring nodes (the slope cap), so a stack of positions cannot create a cliff.

## "Fully collateralised" and "deep" are different

- **Collateralised** is guaranteed: every accepted position is covered at every price.
- **Deep** is a funding choice: how much USDC sits in the vault. A shallow vault accepts only small positions and charges more for them. See [Fees and costs](/pricing/fees).

Vault sizes on devnet at the time of writing:

| Market | Vault | Funded by |
| --- | ---: | --- |
| 3 day | about $2,000 | Admin, directly |
| 24 hour | $40 | Treasury pool |
| 4 hour | $40 to $85 | Treasury pool |

These are small test amounts. They set how large a position a market will take today, not the safety of the design.

## Where vault money comes from

Two sources, never both for one market:

1. **Admin funding.** The admin seeds a market's vault with test USDC (the admin can mint test USDC on devnet). Only the admin can seed, and it can sweep the surplus back after settlement.
2. **The treasury pool.** A curated pool of allowlisted liquidity providers. The keeper funds new markets from it, inside on-chain limits: at most 50% of the pool in one market and 80% in all markets together. After settlement, anyone can release what the vault no longer owes back to the pool.

The pool takes deposits and withdrawals only in a scheduled window while nothing is deployed, so its value is always simply its cash, with no mark-to-market. The full rules are in [`docs/TREASURY-POOL.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/TREASURY-POOL.md).

## Early exits

Closing early is paid from the market's vault. If the vault could not pay and still cover the rest of the book, the pool tops it up by exactly the shortfall, in the same transaction, only into that market's vault and only within the pool's limits.

## Liquidity providers

Providers can lose capital: the pool is the counterparty to every position in the markets it funds. No return is promised. This is a mechanism demonstration on devnet with test USDC.
