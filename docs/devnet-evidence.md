# Devnet evidence: first live market

All results below are real transactions on Solana devnet, using real Pyth prices from Hermes. Program: `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu`.
Market 0 is a 30-minute SOL epoch (a test epoch on the 4 h pricing table), 3,000 USDC vault, volatility forecast 0.58%, five settlement slots over the last 10 minutes.

## What was checked independently
- The five slot samples were each published exactly at their slot time (0 s after), and each passed the program's first-update proof.
- The median of the five recorded prices, recomputed outside the program, equals the on-chain settlement price (72.367067).
- Every claim equals an independently computed payout, to the micro-USDC.
- The sum of independent payouts (85.896511 USDC) is within 6 micro-USDC of the amount the program recorded as owed (85.896517, rounded up by design).
- Vault after claims: see the claim transactions; premiums in 89.999944 USDC, payouts 85.896511 USDC.

## Market lifecycle
| Step | Transaction |
| --- | --- |
| create market 0 and seed vault | [5oLTD7ouQa…](https://explorer.solana.com/tx/5oLTD7ouQaheiB3NaZC2mLSRsdf2k4H9GXuHYsYYQMdP2hVM74MFNduR1XpCsJCsm8exz3ciG22NCHs1DVcGFZC6?cluster=devnet) |
| settlement slot 0 (first Pyth update at slot time) | [4DR25XvrCk…](https://explorer.solana.com/tx/4DR25XvrCkuppzKqCM7W2Dj1g8RFauuem4evu2WLNSv7WUGRz8siFvPQMTkzY2wEEqSXcytdmoQ8W7xV7jXYNt2n?cluster=devnet) |
| settlement slot 1 (first Pyth update at slot time) | [jeFuZwfTvx…](https://explorer.solana.com/tx/jeFuZwfTvx8iqNDeURmDSh2ssxsK1rHwivSr5y1QdSxpK82CqAfRmpQJFzZKg8navRc3eZsURYVxRAwW9zkPA3B?cluster=devnet) |
| settlement slot 2 (first Pyth update at slot time) | [2pupqfZckU…](https://explorer.solana.com/tx/2pupqfZckUkVXL62VkZv6K4a5xUhMfx5cXhqkXJLbuoiz3EJvu6JYmnz25oAguakYkxAY2FgVwkx6MB4n9q4ZkiA?cluster=devnet) |
| settlement slot 3 (first Pyth update at slot time) | [3UPbUWQ7dM…](https://explorer.solana.com/tx/3UPbUWQ7dMhwcjhU65edt4oRVf3MSH8dKHEAs7CWKZYtXAFiXyHjd5ZDYcx6QsaxWe4Kb3cDqHLHEU6oDnDHTK3x?cluster=devnet) |
| settlement slot 4 (first Pyth update at slot time) | [5RzAA3A11L…](https://explorer.solana.com/tx/5RzAA3A11LNQt7Nyi2ixHFKdhZuJpHkQjwW5AXREchEaVy94UWZixYJ5CcZfTmB6Lz1Vn6ZowuiF3YuSy1RMQTGd?cluster=devnet) |
| settle | [3M7SGRpB5h…](https://explorer.solana.com/tx/3M7SGRpB5hxTnZ6BSCnGS22aJGHZQJ15cvM7Rc67wQ7QYdyAfM3jXw19yzVuikouNxJdayAV3dWiz8Q7si7Zz6o7?cluster=devnet) |

## Positions (one trader wallet, priced by the program from the live Pyth price)
| Position | Premium (USDC) | Payout (USDC) | Open | 
| --- | --- | --- | --- |
| long range 0.75-1.25 sd around spot | 25.000000 | 45.271593 | [29ZneNqCMu…](https://explorer.solana.com/tx/29ZneNqCMuNGB6PCkg73B6q6oKHZ3YwXdSwmNgdmthCDrMmjs15rLVK7FC2JpE9FntMzqzMbrH4swCxowfvVfw63?cluster=devnet) |
| short range around spot | 25.000000 | 4.181302 | [5AQQuNx1oj…](https://explorer.solana.com/tx/5AQQuNx1ojXKG9w4mdz47btuVV29btgMZtsPfVUdWaa4CXQgGQh2sSEwTJr1rpd1SH7Pj6g8PoaFacTQCZudLKAz?cluster=devnet) |
| bell-shaped payoff at spot | 20.000000 | 8.551587 | [4hTmwFkhQd…](https://explorer.solana.com/tx/4hTmwFkhQd12oLt5JKzgW814rEDDZUWJPCvitLHwWwqUSbYoQyifokidRBnYfKzTtmnssKPBKMzSyDjCBYNpnwW7?cluster=devnet) |
| big move either way (V shape) | 20.000000 | 27.892029 | [4UZvfeJcYg…](https://explorer.solana.com/tx/4UZvfeJcYggQo2BR8VRYk3gGb7W8dNDSYjFyGQKu8E6FYHNuVL7oysSqhQyjLZUYXr8dpvxUtdyQsEhkxAmRqnsa?cluster=devnet) |

Claims were made by the trader wallet after settlement; each claim and the closing of each position account (rent returned) is on-chain and listed in `keeper/state/` when the keeper is run.

## Finding from going live
- Hermes needs the `/hermes` path prefix on the keyed host, and Node's built-in `fetch` must be told to use the egress proxy (`NODE_USE_ENV_PROXY=1`).
- The SDK keys posted price accounts by `0x` plus the feed id.
- The price-push path for stale shard accounts needs the shard account address, not the SDK's ephemeral lookup. Both bugs were found and fixed on the first live runs; see the keeper commit history.
