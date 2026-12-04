# Treasury pool

A curated pool of allowlisted liquidity providers. It replaces the admin's own wallet as the source of market vault capital, and takes back what is left after settlement. It is a mechanism demonstration on devnet with test USDC. It is not an offer to the public.

## Who can provide liquidity

Institutional and professional wallets only, chosen by the admin one at a time. There is no public deposit button. An allowlist entry (`LpPermit`) names a wallet and a ceiling, and the admin can switch it off. A wallet switched off can still withdraw, so funds are never trapped. Before real funds this needs legal review in each jurisdiction (collective investment, securities and derivatives rules). Nothing here is legal advice.

## Why a pool, and why curated

Every position is paid from its market's vault, and the vault is the counterparty. Someone has to put capital in. A curated pool gives that capital an on-chain home with visible rules: caps, an audit trail, and exits that the keeper cannot block. Allowlisting keeps the set of counterparties small and known, which is how institutional capital expects to be admitted.

## Lifecycle

1. **Deposit.** An allowlisted wallet deposits USDC for shares at the current net asset value. The first deposit mints one share per micro-USDC.
2. **Fund.** The keeper (or admin) funds a freshly created market from the pool with `pool_fund_market`. Limits are enforced on chain: at most `max_market_bps` of the pool's net asset value in one market, at most `max_deployed_bps` in all markets together. Money can only move from the pool to a market vault.
3. **Trade and settle.** Unchanged. The vault prices every position from the on-chain tables and settles on the Pyth median.
4. **Release.** Anyone calls `pool_release` once the market is settled or voided. The vault hands back everything above what claimants are still owed. After the claim period it hands back the rest, including rounding dust.
5. **Close out.** Anyone calls `pool_close_funding`. It records the result (returned minus funded) and takes the market off the pool's deployed total. Claimants are still paid in full afterwards from what the vault kept.
6. **Window.** Deposits and withdrawals are open only while nothing is deployed. Net asset value is then simply the cash the pool holds, so there is no mark-to-market and no one can deposit or exit at a stale price.

### The funding schedule (why the window always opens)

With a keeper that opens a new market every epoch, "nothing is deployed" would never happen and providers could never withdraw. The admin therefore sets a schedule (`pool_set_schedule`, shown by `tsx src/pool.ts status`): a cycle of `period` seconds from an anchor time, whose first `window` seconds are the **withdrawal window**. `pool_fund_market` refuses (`OutsideFundingWindow`) inside the window, and refuses any market that would not be closed out `close_buffer` seconds before the next window opens. So every funded market ends, settles and is closed out before the window starts, and the window opens with nothing deployed; deposits and withdrawals then work until the next funding phase. The rule is the pure function `pool::funding_allowed` (unit-tested, including a 20,000-case check that no funded market outlives the next window). Anyone can close a funding after settlement, so a late keeper cannot hold the window shut. A typical cycle is a week with a 6 hour window. Top-ups of a busy market are held to the same rule.

### Exits are backed by the pool

A trader who sells a position back before expiry is paid from the market's vault. If the vault could not pay and still cover the book that remains, `exit_position` moves the shortfall from the pool into the vault first, in the same transaction, counted as a top-up of the market's funding (so it comes back with the rest at release). The pool's limits still apply: a market may not exceed its per-market cap or the pool its total cap, and a paused pool tops nothing up. In those cases the exit is refused with `ExitLiquidity` and the position runs to expiry. The pool is the buyer of last resort at the model price less the exit fee and the latency charge, so what it pays is what the position is worth to it. The local regression proves the top-up to the micro-USDC and both refusals.

## Accounting

- Shares are priced at cash divided by total shares. Every rounding favours the pool, so a deposit followed by a withdrawal never returns more than was put in (unit tests, 20,000 random cases).
- An LP's value can never sum to more than the pool holds (unit test, random books with gains and losses).
- A funding's result is `premiums received - amount owed`, recorded at close and emitted as `FundingClosed`.
- No return is promised. LPs can lose capital: the pool is the counterparty to every position in the markets it funds.

## What the keeper can and cannot do

| Can | Cannot |
| --- | --- |
| Choose which open market to fund, and how much, inside the limits | Send pool money anywhere but a market vault |
| Create markets with a volatility inside the asset's bounds | Fund beyond a market's or the pool's cap, or fund a settled market |
| | Seed or sweep a pool market (the admin cannot either: `PoolFunded`) |
| | Block a withdrawal, or change shares or balances |

A market the pool funds must start with an empty vault, and the pool is then its only funder. Anything the pool puts in comes back through `pool_release`, so the admin's wallet never touches pool capital.

## Admin powers over the pool

Create the pool, set limits (future fundings only), pause deposits and fundings, and allow or switch off wallets. The admin cannot move pool USDC, mint or burn shares, or stop a withdrawal when nothing is deployed.

## Known limits

- One pool per program, one share class, no fees or carry.
- Deposits and withdrawals wait for the window. With a weekly cycle that is up to a week, closer to a fund with redemption windows than to an instant vault.
- The limits are on net asset value at cost, so a run of losses lowers the next caps with it.
- The admin and keeper keys are single keys. Before real funds the admin should be a multisig with a time-lock on parameter changes.

## Evidence

A live devnet cycle (deposits, three pool-funded markets, settlement, release, close-out, claims and withdrawals at net asset value, each checked against independent arithmetic) is recorded with transaction links in `docs/devnet-evidence.md`. The local regression section "O" covers the refusals and the void path.
