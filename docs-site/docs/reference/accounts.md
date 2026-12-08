# Accounts and addresses

## On chain

| Account | One per | Purpose |
| --- | --- | --- |
| Config | program | Fee parameters, roles (admin, keeper), market counter |
| Params | program | Latency strength, freshness window, exit fee, exit switch |
| Kernel | pricing table | The 2,049-point loss function, validated then frozen |
| AssetConfig | asset or pair | Feed ids, kind, up to four epoch definitions |
| Market | epoch instance | Reference price, grid, volatility, exposure book, settlement samples, state |
| Vault | market | The USDC that backs every position in that market |
| Position | trade | Range or shape payoff, units, premium paid |
| Treasury | program | Protocol revenue: a share of every fee |
| Pool, LpPermit, LpPosition, Funding, PoolSchedule | pool, wallet, market | The treasury pool and its schedule |

## Addresses (Solana devnet)

| What | Address |
| --- | --- |
| Program | [`EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`](https://explorer.solana.com/address/EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu?cluster=devnet) |
| Config | [`2ShqTpnNz24QTrJFKk35EcMvonmpv7nfDr7BMiAWVVQr`](https://explorer.solana.com/address/2ShqTpnNz24QTrJFKk35EcMvonmpv7nfDr7BMiAWVVQr?cluster=devnet) |
| Test USDC mint | [`Hb8kZtcY17aKCg51x1st9HEFeeNessmUmL3UnWn14P5M`](https://explorer.solana.com/address/Hb8kZtcY17aKCg51x1st9HEFeeNessmUmL3UnWn14P5M?cluster=devnet) |
| Admin and upgrade authority | [`2PCeQ27DhuapxHYwuQ7XoHQnxVvAB8pcfUHFNWygQjYk`](https://explorer.solana.com/address/2PCeQ27DhuapxHYwuQ7XoHQnxVvAB8pcfUHFNWygQjYk?cluster=devnet) |
| Keeper (hot key) | [`8c6SANBmJQ5aLCKbENiD43tb5SXTkXhZNd7Yt3urFtPg`](https://explorer.solana.com/address/8c6SANBmJQ5aLCKbENiD43tb5SXTkXhZNd7Yt3urFtPg?cluster=devnet) |

Every result in the repository's evidence file links to an explorer transaction: [`docs/devnet-evidence.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/devnet-evidence.md).

## Where state is read from

There is no database. The chain holds all state. The app reads accounts and events, prices from Pyth, and history from public candles. The health of the live deployment is at [`/api/health`](https://wickless.vercel.app/api/health).
