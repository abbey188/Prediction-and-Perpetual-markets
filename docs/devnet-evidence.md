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

## ETH/BTC pair market (market 21): a ratio of two real prices

A pair market settles on the ratio of two Pyth prices. Every settlement slot needed two verified updates (ETH and BTC) published at the slot time, and the program also requires the two prices to be within 5 seconds of each other. 30-minute epoch, 2,000 USDC vault, volatility forecast 0.20%.

Checked independently: the median of the five ratio samples (0.028067) equals the on-chain settlement price; each sample was published exactly at its slot time; every claim equals an independently computed payout to the micro-USDC; the payouts sum to 86.090596 USDC against 86.090601 recorded as owed (5 micro-USDC of rounding up).

| Step | Transaction |
| --- | --- |
| create market and seed vault | [z7QwCkcjv2…](https://explorer.solana.com/tx/z7QwCkcjv2SA5v7PK2dzphi7C9pptkw7JGhn3JQ9GVDySLKYqhTMo6QSNF1YsGA8xanNmo3j3VkbGQBrvmAkwgH?cluster=devnet) |
| settlement slot 0 | [49tucTYmZv…](https://explorer.solana.com/tx/49tucTYmZvNZdYANWZR3WcU1AvPqvE7LFM6KdaM7btof5xDbScV7Qyc29LafZxTeN4Z52r3XvXXkYfHBpAYqMet9?cluster=devnet) |
| settlement slot 1 | [5cZh7s9tpJ…](https://explorer.solana.com/tx/5cZh7s9tpJGf9bceeZpCHuX9jY9ZHnkTApPq7BbG6c74CfrACCHxptPp3RLc5ddwddXTdTRB7D6dRH1g7xqu5Jm9?cluster=devnet) |
| settlement slot 2 | [38tiqfk92k…](https://explorer.solana.com/tx/38tiqfk92kp95qXXquTySjqPsdrD47XSRF9RFvsvzxHYKK9fX8wznQQ4TwwZooGKDPi7VWRCtBqYKHdzTgR6P3Kn?cluster=devnet) |
| settlement slot 3 | [5bSRxgM41o…](https://explorer.solana.com/tx/5bSRxgM41ouBVVf2jS7CDeYd4EChqYzN5qkF5fvxLMSESQYEXwXTKjH6sLfA7x4Pyz1eqPv12SAbi7sgRWUXMbPf?cluster=devnet) |
| settlement slot 4 | [pR6JUfBun2…](https://explorer.solana.com/tx/pR6JUfBun2pY9mwF7up1LA2nHiUHjGBxuKYpSWMwZLnvtJXwUNiJ4SCXXWjw5uq5GUh1CVdp9VWXguKeeLVPRSp?cluster=devnet) |
| settle | [5i167XLLFp…](https://explorer.solana.com/tx/5i167XLLFprmX96Yb7cFCBCwKiTpkjyb41u675S9fi1atxWQF6Vk5rbyRyE6Z3k1CnB9aDpQRCJth453kXhmNKe?cluster=devnet) |

| Position | Premium (USDC) | Payout (USDC) | Open | Claim |
| --- | --- | --- | --- | --- |
| long range 0.75-1.25 sd around spot | 25.000000 | 39.807720 | [26yWPWnskm…](https://explorer.solana.com/tx/26yWPWnskmmpekjHQS61AKvtJTBSrBj8Y5C3dqxJiKzevXZGXGtxMB9ffvwB4Ze5z7RXPeBppFymdHRygNDQJPCN?cluster=devnet) | [4yP2UayEWB…](https://explorer.solana.com/tx/4yP2UayEWB8iiNF7ipnpgyPefkZNzB53H9Ej2RqGrVbqu5yypT3X28hGr6zUBgNapvVHEGGGepS5NZR3Lxp51iZY?cluster=devnet) |
| short range around spot | 25.000000 | 9.699718 | [bhTFqu1AEo…](https://explorer.solana.com/tx/bhTFqu1AEopjd1CNRJfdVPM5fdkWKWWWiJPzZL6EnmZUXBQWczpVc1fQdpKLg552NW5YGNKapJWMrTgQE4V22nc?cluster=devnet) | [3Lv2QZzn8q…](https://explorer.solana.com/tx/3Lv2QZzn8qq6z3iMkfJrNKvAM9Qfj8RjVoD4yMTt775Hq8MddtqgqFF3xnoo4xtCLxa5HAqVA72MjwTDaZ1ArPhb?cluster=devnet) |
| bell-shaped payoff at spot | 20.000000 | 16.057309 | [4G76zRrfkg…](https://explorer.solana.com/tx/4G76zRrfkgCfeFeV88gLk8wuaGC1rLnwNHNRYH5DyLSiFvnFvNUBr4Hm4Vj82ZLFUSYSF9t7wPo94Hz7V2ZVyGEx?cluster=devnet) | [TNzSwLLTaL…](https://explorer.solana.com/tx/TNzSwLLTaLRpywELsv1yrXSL5HvpucZxgCdwovjHdC1n6P9t3V7sE1VBHF4koBSMmqUbWiTbwac9AHgGD6hYhLf?cluster=devnet) |
| big move either way (V shape) | 20.000000 | 20.525849 | [3fiPQM3kNS…](https://explorer.solana.com/tx/3fiPQM3kNSvw5MLZhvAY5PXYTPWzHnSzoXQVt7yKMofZ2tr2BAiju9nt44XQzaPWdbn8jC6bBPLry9o8RXCzLa7c?cluster=devnet) | [WZKhjDV4cs…](https://explorer.solana.com/tx/WZKhjDV4csskMb5hxxhRoRNzmkstkAEhx9fMKZbQm9trKyCni5iknBxzoWXJysEp4Qt3cXzBnzVboj83zSXctWE?cluster=devnet) |

## Program upgrade and live quote views (2 Dec 2026)

Devnet moved to a newer validator release (4.5.0-rc.1) that refuses programs built in the old bytecode format, including upgrades of an already-deployed one. The program was rebuilt in the newer format (`cargo build-sbf --arch v3`) and upgraded in place with the official Agave 4.4.2 CLI (same program id, same upgrade authority, 440,432 bytes). All 22 existing accounts (config, markets, tables, positions) decode unchanged under the new build.

What the new build adds, checked live on devnet with `keeper/src/quote.ts`:

- `quote_range` / `quote_shape` are read-only views that run the same pricing path as `open_position` and return the premium. On six live markets (SOL 4h/24h/3d, BTC 4h/24h/3d) the on-chain quote for a 20 USDC range payout matched the TypeScript engine within 0.0001 USDC, for example SOL 24h: on-chain 12.732446, engine 12.732457.
- A market whose feed is older than the allowed age is refused with `StaleOracle` instead of being quoted (ETH and DOGE markets while the keeper was down).
- Refusals: a flat shape returns `BadShape`, a range of 3 grid steps returns `BadRange`, and a range priced at certainty returns `GuaranteedLoss`.
- Four new positions were opened against the SOL 24h market (market 15) on the upgraded program: [long range](https://explorer.solana.com/tx/3Zg8Ro1w1a1Uhf8QonZ3R8VAPtF1FGPL2v3kXj2RuMVkXrRU9eFMcyv42ngVfbNLVKh56FVdsUSjm2Ae5FJLovvK?cluster=devnet), [short range](https://explorer.solana.com/tx/45orTxtJdqtQR67qXiKAraG2dQr8LXafv3aZbaroMRVEsg3SFiDTacAVo4uVZ8zXy71nK6rMCJDTnnVycTPtUgwh?cluster=devnet), [bell](https://explorer.solana.com/tx/3G9HQCSEnAuZoZYmsNFhha3fJFz7ZCXZBLEE7WgZqmRcAxyvhr2MFBDixBedZ9i7biot6PP7DD7oVL1i5pGc9fmb?cluster=devnet), [big move](https://explorer.solana.com/tx/x8mUDw3KG3SiVqRaBRANpQKohfSW7Ww6vVv5Pc5XCbrkV7sKNEMeTa9ejYDaBHrczue7JxoXNqLivT83jKw1NNo?cluster=devnet). They settle 3 Dec 18:41 UTC; the results will be added here after claiming.

Regression on the deployed bytecode format: the full local suite (213 checks, real cloned Pyth accounts) and the program-level fuzz (seeds 1, 2 and 3, 10 checks each, funds conserved) were rerun against the v3 build on a validator running the Agave 4.4.2 release. All passed.

## 4-hour epochs on four assets (2 Dec 2026, settled 22:38 UTC)

Markets 11 to 14 (SOL, BTC, ETH, DOGE) opened 18:38 UTC with 2,000 USDC vaults, ran their full 4-hour epoch on the upgraded program, and settled without anyone intervening except the keeper's permissionless calls. Each recorded 5 of 5 settlement slots, every sample being the first Pyth update at the slot time (publish time minus slot time 0 s). `keeper/src/verify.ts` recomputed each median from the stored samples and it matched the on-chain settlement price exactly.

| Market | Asset | Settlement price (USD) |
| --- | --- | --- |
| 11 | SOL | 71.526685 |
| 12 | BTC | 59,254.490076 |
| 13 | ETH | 1,660.114508 |
| 14 | DOGE | 0.058263 |

No trader positions were opened on these four markets, so no payouts are shown; payouts on 30-minute, 4-hour-style and pair markets are in the sections above, and the 24-hour market 15 holds four live positions that settle on 3 Dec.

## Three more pairs: BTC/SOL, ETH/SOL, DOGE/SOL (markets 22 to 24, 3 Dec)

Each pair has its own 4-hour and 24-hour table, uploaded and frozen on devnet, and a 30-minute test epoch on the 4-hour table. One live market per pair, 2,000 USDC vault, four positions each (long range, short range, bell shape, V shape), real Pyth prices for both legs.

| Pair | Market | Create | Settlement ratio (median of 5) | Median recomputed independently | Payouts claimed vs recomputed |
| --- | --- | --- | --- | --- | --- |
| BTC/SOL | 22 | [tx](https://explorer.solana.com/tx/reppXvS6EthpRFUeYtQRo5eSEBkjVM9cQz7eJNSRf73AKxLaHCaTb6QP5uyRC1ZtYxJkBHU1n9egfZnPatLKzDh?cluster=devnet) | 791.394868 | match | 0, 2.647336, 6.663964, 30.353511 USDC: all equal |
| ETH/SOL | 23 | [tx](https://explorer.solana.com/tx/BUFmVnZ7rrjay5nL7C8XuYPjQpG55RRfaDZ7vtreEemxiDivxgScmJ1zjkGDvYZUnSQn7YgA3bxKc8Gv9T8ipyc?cluster=devnet) | 23.562501 | match | 44.245117, 0, 4.137158, 34.423262 USDC: all equal |
| DOGE/SOL | 24 | [tx](https://explorer.solana.com/tx/3GfNMPKtwJpXz8QEPeKgrcgRjmHW49MrGUtHkaGfVna9Em2HEevdUoTH1s311PM92X7dwCpyc6zX2NBE6UxsjYiM?cluster=devnet) | 0.000820 | match | 1.681858, 43.481663, 5.663473, 33.265148 USDC: all equal |

- Every sample was the first Pyth update at its slot time (publish time minus slot time 0 s in all 15 samples).
- Live `quote_range` equalled the TypeScript engine to the micro-USDC on ETH/SOL (12.487078) and DOGE/SOL (10.036936).
- The vault total owed differed from the sum of the recomputed payouts by at most 6 micro-USDC (rounding in the sum of per-position payouts).
- Finding: the first BTC/SOL open was refused with `StaleOracle` because the sponsored BTC price account on devnet was old; it worked after the keeper pushed fresh prices. Trading non-SOL assets on devnet currently depends on the keeper pushing prices. Planned fix: the app attaches a fresh Pyth update in the user's own transaction.
- Table and asset set-up used 0.26 SOL. Asset definitions: [BTC/SOL](https://explorer.solana.com/tx/23QsZmCKsUrTjU7fzSGWao2F8573QN4ANS5eC3qv124twHqDG8BdgttPHssx2pn5zUTfhA2KuxdXbyMBKryG6s1B?cluster=devnet), [ETH/SOL](https://explorer.solana.com/tx/3EQWQdQeKr1AJBJZvQMxtV8KfDRaeTV84NCVf63jF9avZjfdpF5K3NTK2DiW73ipK7WZStCw92V9LmWseNszH3pJ?cluster=devnet), [DOGE/SOL](https://explorer.solana.com/tx/5X6HvBBFLyvHtGD5WbUy4vNxQh3iYKqCJCJzYnd9aXQJ9srax8RcXHxpKQYUriZ1wRqhdtBe46pNYUzRTKbhxTsm?cluster=devnet).

## Fresh price inside the user's own transaction (3 Dec)

Before: trading a non-SOL asset on devnet needed the keeper to have pushed a price (first BTC/SOL open failed with `StaleOracle`). Now the app checks the sponsored price accounts and, when they are not fresh enough (older than 45 s, or for a pair the two legs more than 3 s apart), fetches a signed Pyth update from its server and posts it in the user's own bundle: post update, trade, close update accounts, signed in one wallet prompt. No program change: the program already accepts price accounts owned by the Pyth receiver, the same ones used for settlement samples.

| Test | Result |
| --- | --- |
| BTC/SOL market 25, sponsored legs 7 s apart (the case that failed before) | Position opened through the post path: [tx](https://explorer.solana.com/tx/yQseGNAFuhsqkMecw5d1Xgp4fP4YqLAieDnfR8BxYsYE8E8cWMV1Rk1NaToxG3Dr27tYSz6HxVFgjuCZxupveFu?cluster=devnet) |
| ETH/BTC market 26 and BTC market 27 (script, forced post path) | Positions opened: [ETH/BTC](https://explorer.solana.com/tx/327Q8h6qCosPanVinmKYTaawWHjT2WkUESGqKZDbgCGB4Q9Eu1vSLE8uxu4Cd3oqjwyKwHsFca4wxjgcW4Lzr8Mr?cluster=devnet), [BTC](https://explorer.solana.com/tx/3VxPWm5kDZHqErCAwKtoqD99x5b6qhW34nzH2ChYDiYmrRmvucdgGvffTAvZMntitCmB6iPrraeCtXHhJt3Wz6AK?cluster=devnet); the trade transaction names no sponsored account |
| Browser, BTC/SOL market 25, through the app UI with a Phantom-compatible provider signing with a devnet test key outside the page | Wallet connected, one price-update request, "Position opened", [tx](https://explorer.solana.com/tx/2eZFo3T9zn3K7o75zXLD6aF9GWxud8cL25DxBMbk7v4dvhUE4FVxKmgKYBvzphsCwzBR1oKx7tCCpbXZnhtAJsLQ?cluster=devnet) finalized |
| `/api/price-update` | Serves only the product's listed feed ids, at most two; an unlisted feed or three feeds returns 400 |

The Hermes key stays on the server. The test wallet is a devnet-only key held outside the repository; no real wallet extension was used, so the first run with Phantom itself is still to do.

## Treasury pool: a live cycle (3 Dec)

The program was upgraded to the pool build (deployed bytes equal the built binary; the account was extended by 185 KB first). The admin created the pool with limits of 50% of the pool per market and 80% in total and a 100 USDC minimum, allowed two devnet-only provider wallets, and the providers deposited 400 and 600 USDC at one share per USDC ([pool created](https://explorer.solana.com/tx/3Z5SZ2w66uz9jH2n8mV8Frkm4F8DWp4uCfYFUJsaycbzuUDeiSNe9fq5ywsVdeDfspG7AEmzEpk9xdSNzMJpC5p8?cluster=devnet), [deposit 400](https://explorer.solana.com/tx/NAp9igPmpU9MiGScetkZ7pypX5Zg2TQRxy7yHgtiGEfRuMDVgNyuBHZmsZYNCeQ2iHS5z88kqzeabfWLrqX4WNM?cluster=devnet), [deposit 600](https://explorer.solana.com/tx/4CRYrfy3MBCQtXmuEnxzVhkbUj7jxmTzLgUGWc3b8YH7aU2izYpWyBUF7MxtQfim1S38VNvmnH7MjXWHa6kUvsLR?cluster=devnet)).

The keeper then opened three 30-minute markets, each funded with 200 USDC from the pool in the same transaction that created it (600 deployed). Five real positions were opened on them with fresh prices posted in the trader's own bundle. At expiry the keeper settled each market, released the surplus to the pool and closed out the funding, with no admin action on the pool's money.

| Market | Created and funded | Settled | Surplus released | Closed out | Funded (USDC) | Returned (USDC) | Result (USDC) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SOL (market 28) | [create and fund](https://explorer.solana.com/tx/27BP7uHwBVkUUZGxoMaDUgiswoUWPrbya4k2VvCvms4T9XW6xKLig9J5ViYwT3ZGFeySA3YiXEEmq1HJZxYa25KD?cluster=devnet) | [settle](https://explorer.solana.com/tx/B74qP4YELuFo845GiwY51YGLR4VWyqtwZzZepfQRnfBkCjw328k7jkCfxkHAtPkDKKgeqpwJD8uB2QoDongGQZW?cluster=devnet) | [release](https://explorer.solana.com/tx/4JGbXBv7sJ3nNyvi2WdeFRDcA59PTaCk1oRKkNK8RWP6reF3L8U5poLjoFkqZ9WRUzz1eim3Cr1k9b59xjmv2p7P?cluster=devnet) | [close](https://explorer.solana.com/tx/65mQfb29qf6CfoSy1UjcjnftsXyNmNPGwzgy2X2Zh8zFJpi6wPafX7BbQfpsXVnrwkv9aEsXTs5ReaEnjmA4oEKe?cluster=devnet) | 200 | 231.464766 | +31.464766 |
| BTC (market 29) | [create and fund](https://explorer.solana.com/tx/4isMAzhwTVqWFx41rwbiHNoarbuJmppaswPXNsLCBJdQ63CeK6CeBkHWS9MNZa1uggP9pUsHGXQQ8LcxaoGsKS6C?cluster=devnet) | [settle](https://explorer.solana.com/tx/4osfrGmAWHeRwbA4vWHskQnmV9qU6z2uaMExYYxmKb31ANdNh7NhdGnWQSt9pypiyCBT8vz2VXUmrSbcWmvTWDVz?cluster=devnet) | [release](https://explorer.solana.com/tx/53jZYrGaV1mKTVHUjjjuXwswnMgE9t4pWZZpSRjx3RaePWnGcDwq6bpf67bP2agkXUhzAPuSqrab2mYiDJfxQKsa?cluster=devnet) | [close](https://explorer.solana.com/tx/5NfYniApUt945LMNCXtBdD17w4iybkspGBEcwzd1KkjAG4fVDp8RUHKF4qG2Un3c1XxbBc3UxTqAEWSvSCWv7oTB?cluster=devnet) | 200 | 231.056813 | +31.056813 |
| ETH/BTC (market 30) | [create and fund](https://explorer.solana.com/tx/5LYK4JVtyMvLsVzXbmWi2V9FUHPpZCRvoayZBodtpE2QGFB3A2VGRvnC6o7ypvUDkfpKk13tfhJmqvuhrJcDAg8h?cluster=devnet) | [settle](https://explorer.solana.com/tx/57sWYCmiaq4VBp6nvhpfYty8nDpY3DHDRXJ8usZJ8tZrPSdz5btCVghuaRjpaAWEAxYZEvfJtV6p6PMtiAYRmDu9?cluster=devnet) | [release](https://explorer.solana.com/tx/5VKBB5BTRzDGWSSHtMxFUqG1PkF2k5cGK9aXL9zDMvZ5E26TbgTyzVUyc2xdsaxA2biCHS2vk33aULD12zjUagD2?cluster=devnet) | [close](https://explorer.solana.com/tx/3kHgZ5QNh2MZZ5KWMZwmsvvNNz41j7pXfvsPYdds1FW222rw8FGcgRHJ8QYELRJbFa2ErxH7t59doXZ5vDtLouTQ?cluster=devnet) | 200 | 184.162415 | -15.837585 |

Totals: realised result +46.683994 USDC on 600 deployed, one market losing (ETH/BTC, where a position paid its full 30 USDC) and two gaining. The pool's cash was then 1,046.683994 USDC for 1,000 shares, a share price of 1.046684.

- **Claims after close-out.** The trader's five positions were claimed after the pool had taken its surplus; every payout equalled the independent arithmetic (0, 0, 0, 0 and 30 USDC) and all three market vaults ended at exactly 0.
- **Withdrawals at net asset value.** Provider A burned all 400 shares and received 418.673597 USDC; provider B burned 300 of 600 shares and received 314.005198 USDC. Both equal floor(shares x cash / total shares) exactly ([A](https://explorer.solana.com/tx/5QcytrhhspECwmuArHDp9kMxNmvFMb1y38PsNFYnDp2K16RdvSu4Lrn4mjMKiFC3LfwfaPGBAhzeEQRo9S2NWYqR?cluster=devnet), [B](https://explorer.solana.com/tx/5vuCT9rZaFUXWBAr37DBZwGA9iBb4PhCE1uDNPMujVg9zhrDqYGMjpHxaf6mQFU7aRACiCxPGzoeftPTmCeU1rGr?cluster=devnet)). One micro-USDC of rounding stays in the pool, as designed.
- **Live refusals (8 of 8).** Tried for real on the deployed program and refused with the named error: overlapping entry and settlement windows (`BadParams`), the admin seeding a pool market (`PoolFunded`), a funding above the per-market limit (`CapExceeded`), a non-keeper funding (`Unauthorized`), a deposit and a withdrawal while capital was deployed (`PoolLocked`), a deposit from a wallet that was never allowed, and a non-admin changing limits (`Unauthorized`).
- **Local regression.** 279 checks pass (58 on the pool), and the program fuzz passes on three seeds on the upgraded build.

The traders in this cycle are the project's own test wallets, so the result shows the mechanism, not a return anyone should expect: a pool can lose on a market and gain on another, and nothing is promised.

## 24-hour epochs: first live results (markets 15 to 18, expired 3 Dec 18:41 UTC)

Four 24-hour markets (SOL, BTC, ETH, DOGE), each opened with a HAR volatility forecast, settled with all five slot samples (each the first Pyth update at its slot time). The median settlement price was recomputed independently from the recorded samples for each, and matched on chain.

| Market | Reference | Settled | Move | Forecast sigma | Move in standard deviations |
| --- | --- | --- | --- | --- | --- |
| 15 SOL | 71.8286 | 67.1220 | -6.78% | 2.95% | -2.30 |
| 16 BTC | 59,386.41 | 51,974.11 | -13.33% | 2.57% | -5.20 |
| 17 ETH | 1,664.50 | 1,580.47 | -5.18% | 2.97% | -1.74 |
| 18 DOGE | 0.0585 | 0.0548 | -6.44% | 3.18% | -2.02 |

- Market 15 held four test positions opened on the upgraded program. All four were claimed and each payout equalled the independent arithmetic: 0 and 0 (a shape and a long range, which lost), 66.467363 (a short range) and 52.997304 USDC (a shape).
- All four assets fell together by 5 to 13 percent in the day. One day is not a calibration test, but it was a heavy-tailed day for a forecast of 2.6 to 3.2 percent: BTC moved 5.2 standard deviations. The pricing tables are fitted on outcomes with their kurtosis, and the market 15 vault paid every claim in full, but a move this large is the kind of event worth watching in the calibrator's outcome record. BTC, ETH and DOGE took no positions in these markets, so only SOL tested the vault.

## A separate hot keeper key runs the whole loop (3 Dec)

The admin made a new key the program's keeper (`set_keeper`, [tx](https://explorer.solana.com/tx/gV7XQigLeurdSp162YuAZW5B5s3ziXsdag4PaRX2KJk4eghRp5s5Kp3dagrgvyWiHWLa2Dyox4h37twx2L6CT8Y?cluster=devnet)). The key file lives outside the repository; the admin key stopped acting as keeper from that point. The standalone `tick` (the command a scheduler runs) was run with the hot key every four minutes for 40 minutes, ten ticks, standing in for the scheduler. Every tick exited 0, none used the admin key, and the hot key spent about 0.01 SOL in fees over the period.

| Market | Created and pool funded | Settled | Surplus released | Closed out | Funded (USDC) | Returned (USDC) | Result (USDC) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SOL (market 32) | [create and fund](https://explorer.solana.com/tx/3Zzj4iJDVC8hFnHVWGugtFBpANYcbbPqrTtwAGE7oN2SjxdYBVUC2orEEFExYkX11qzx4eufX7LFpX4bqa8g6srG?cluster=devnet) | [settle](https://explorer.solana.com/tx/4F7r2ws4SCuFv7rykgajudVDgAjHhmd8CR2paDs1Z46WJzzbR5Ude5LQEWKu3oYchmtBDpwQjjZBDaQHaXkzuUf9?cluster=devnet) | [release](https://explorer.solana.com/tx/4GEzUZCFX2dhszbxAdtGDW6QPNizJcXhEymtAJtjnT8tZQsYwE1kkQGAh2v8bZbSEv3ErBsmVt5ynBCkUsDzAcH6?cluster=devnet) | [close](https://explorer.solana.com/tx/5X2zJDYZTtKbWbKkUFXaZfgzksfn2nPkaEZ3TRdScJ6Br9B1spf1Js7u6VCmLYNjzssYKJ899egCWWewdQ9obnHY?cluster=devnet) | 100 | 101.059211 | +1.059211 |
| BTC (market 33) | [create and fund](https://explorer.solana.com/tx/nasQuHP5zYSKhod1a7c1TYLQj9DCsiM9ytesJq5Tx47ua2Ps6K2LkhZALBGQTezhg2JKQWHxFP17QXLfneQ23kH?cluster=devnet) | [settle](https://explorer.solana.com/tx/3j9gQeCH2S2Wafos2vnuJeJHwowpAti7YVEw53ZfKrQiULBRZf4mUHCiaE52xw4Psh69tfxTLfZkQuGZG1kSJY5i?cluster=devnet) | [release](https://explorer.solana.com/tx/2YDvVbyxrSQBG9dGXqXyjtbWhoRAPhVk1WmRVRGXFZQK9eDEW3DK6PdULPWELDZJEhPVbLaLddhqnMp8ia2BpjDQ?cluster=devnet) | [close](https://explorer.solana.com/tx/3rr7NxJMRwm7z1YxwwLxGa6T8iSfN4oopCx9tdD6aZVCKWizJHAvCKrbEiDo6WtrVgTgtJGUYHWdTvsuBiC4VEj1?cluster=devnet) | 100 | 120.600342 | +20.600342 |

- **Opened, recorded, settled and cleaned up by the hot key alone:** two markets created and funded from the pool in the same transaction, ten settlement slots recorded, both settled, both surplus releases and close-outs. The three positions opened on them were then claimed, and each payout equalled the independent arithmetic (18.708366, 18.708366 and 0.725134 USDC).
- **13 refusals (13 of 13).** Tried for real with the hot key: it cannot change fees, pause, replace the keeper, hand over the admin role, sweep or close a market, define an asset, change the pool's limits, allow itself as a provider, deposit or withdraw as a provider, fund past the per-market limit, or seed a vault from its own wallet. (`keeper/src/hotchecks.ts`)
- **Health report.** Each tick wrote `state/health.json` (no problems reported; marketsWaitingToSettle 0 at the end), and exit codes 0, 1 and 2 were each exercised (healthy, a problem found, no RPC reachable).
- **Pool after five closed fundings.** Cash 335.664752 USDC for 300 shares (share price 1.118883); realised result +68.343547 USDC across 1,000 USDC deployed over five markets, four gaining and one losing. Again the traders are the project's own test wallets, so this shows the mechanism, not an expected return.

## Public audit of the whole deployment (3 Dec, 19:48 UTC)

`cd keeper && pnpm audit -- --so <build of this source>` against the live devnet deployment, no key: **54 checks passed, 0 failed**.

- The deployed program bytes equal a build of this source (625,040 bytes, sha256 `8a0c61aefd7d7bde...`), the rest of the account is zero padding. Upgrade authority and admin are the same single devnet wallet (noted as a mainnet task).
- 25 pricing tables on chain: the 20 that epochs use each equal the table generated in this repository (hash shown per table); the 5 others are orphans from an early setup run, used by no epoch.
- The program's own `check_solvency` simulated on all 34 markets: all pass.
- All 32 settled markets: the median of the stored samples equals the settlement price and every sample was published inside its slot window.
- The pool: total shares equal the providers' shares, deployed capital equals the open fundings, the realised result equals returned minus funded over the closed fundings (68.343547 USDC).
- All four registry feed ids are served by Pyth Hermes; all eight assets' on-chain feed ids equal the registry.

## Upgrade to the intramarket-volatility build (3 Dec, 21:13 UTC)

Program upgraded after the full local regression (288 of 288 checks) and three fuzz seeds (10 of 10 each) passed on the same source. The account was extended by 19,016 bytes first. The deployed bytes (644,056, sha256 `69ce2b1d82fe8f3b...`) equal a build of this source: [upgrade](https://explorer.solana.com/tx/2K45jd4BDCNKJdEPesEN1oMchS9ATpgWzWAb2nZmhNrCPqSfvRQ8ynUYoVUsCM7aHXyGqbMDexPNz7fgvj4NXcUP?cluster=devnet).

- **Public audit on the upgraded deployment:** 55 checks passed, 0 failed (program bytes, 20 tables in use equal the repository's data, `check_solvency` on 34 of 34 markets, 32 settlements recomputed, pool books, oracle ids, and 34 of 34 recent markets with a volatility within 5% of the published method).
- **Live quotes against the engine after the change, with prices that had moved since each market opened** (the 3-day markets 19 and 20 have moved by 7% and 13% since their open, so the volatility update is active): market 20 (BTC) 9.8132 on chain and 9.8132 in the engine; market 19 (SOL) 9.301349 and 9.301349; market 34 (SOL, 30 minutes, with a position in the book and the inventory charge on) 10.561545 and 10.561545. Over repeated runs on the moving SOL feed the two sometimes differed by 2 to 3 micro-USDC, which is the one-second difference between this machine's clock and the chain's; the arithmetic itself is pinned equal on five fixed vectors in both the Rust and TypeScript tests (`volatility_update_matches_vectors_pinned_in_the_typescript_engine`).
- **Events as inner instructions, live:** a position opened on the new program emitted `PositionOpened` and the pool funding emitted `MarketFunded`, both read back from the transactions' inner instructions: [position](https://explorer.solana.com/tx/2c1z4AyYQXBgrCv8j8HSFQn4JJkdmUjx7gU1ZaLWstR2Hxxv8rHehRV7GJWbXhoxFG6G6nsT31CrUMhgCFqdXgMM?cluster=devnet), [market 34 created and funded](https://explorer.solana.com/tx/3wXzxGmUjFX1dscRqDaGVqebrjcvfAKASaTZWtcEX3ZgVfPnU9B9xWk1raKzefSw4KTA5vPZMkLJL5T9DrQgrjBa?cluster=devnet).
- **Unused tables deleted:** five tables no epoch used (about 0.2138 SOL of rent) were closed with the new admin-only `close_kernel` ([one of the five](https://explorer.solana.com/tx/54xQv9XxdB7HuvywVxTwHSqTMrLgpULWBHtz6jjKfovChzFYho92un8sYhxnqCKQuZfCfNF48siUSxQCema4Vtvh?cluster=devnet)). The audit's unused-table note is now empty.
- **Closing a position after its claim period or after its market is gone** is covered by the local regression (it needs a 7-day claim period live, so it was not repeated on devnet).
- **Volatility bands refreshed** for the 24-hour epochs whose forecast had left the band: SOL, BTC, ETH, DOGE and ETH/BTC ([SOL](https://explorer.solana.com/tx/3XWC5QzwtQRBhoqEwz17EQxLyf2JuqBR4YVm2SwPY5jnfEzAnprcYuxcnDoybkvPuzj5zmJgJRmt3JnuJDbPSjK1?cluster=devnet)).
- **Inventory charge turned on at k = 1000** (sized in `docs/EXPERIMENTS.md` section 4): [tx](https://explorer.solana.com/tx/3MAKquoz64UPumeaYwKFGMuavJghc6pFwvz3iFCXk1MqBZ6RcUXDLqPTkzRob3U3ezxWU69MLQgTFvjTN8an2FrP?cluster=devnet). It depends on vault size: on a 100 USDC pool-funded test market a second 30 USDC position cost 22.39 USDC against 15.62 for the first, because the charge scales with the book's worst case relative to the vault. On the 3,000 USDC vaults the backtest used it adds about half a point of premium to a balanced trader. For a demo, fund markets with at least 1,000 USDC or set it back with `tsx src/fees.ts 150 300 0`.
- **Refusals rerun on the new program:** 8 of 8 admin-side and 13 of 13 hot-key.

## First market settled on the new program (3 Dec, 21:46 UTC)

Market 34 (SOL, 30 minutes, pool funded with 100 USDC, inventory charge on) was opened by the hot key on the upgraded program and settled by ten scheduled-style ticks of the same key. The settlement transaction's `MarketSettled` event was read back from its inner instructions ([settle](https://explorer.solana.com/tx/Yg7YEhNoPp1gDqBq1Ttirn2stZuiNJ6MvYjfYR7qG5t7KX2Smz9it1ao2MKN6j8BJsCUt9gCTDdVKHpH3BuHgqi?cluster=devnet), price 69.146078, 5 of 5 samples, median recomputed independently: match). The keeper released and closed out the funding ([release](https://explorer.solana.com/tx/3WUW1TFtfR3UsNF8WiHkUNfUqbw1oe1zBiTiJYC8MFMC6Dn8gQXH7LHUuLmE3BVwvmdKnZ8RMDPECoqigtT8Rhfc?cluster=devnet), [close](https://explorer.solana.com/tx/4GqifRcQUYhLg8ASfyR996eVjJKdfzvngpaYj9KtkZjb2gkB7DpmTEEoRht4i2AGNEmbUfVC2GZg4CgdAT6fhrnn?cluster=devnet)). Both positions (15.62 and 22.39 USDC premiums, 30 USDC payout each) finished in the money and were paid in full, equal to the independent arithmetic, so the pool lost 21.99 USDC on this market: funded 100, returned 78.011642. Pool after six closed fundings: cash 313.676394 USDC, 300 shares, share price 1.045588, realised +46.355189 USDC. A funded market losing is the expected shape of this business, and the vault was solvent throughout.

## The latency-charge and early-exit build (4 Dec, 08:25 to 08:31 UTC)

Program upgraded to the build that adds `exit_position`, `set_protocol_params`, `pool_set_schedule`, the price-latency charge and the oracle-freshness window ([upgrade](https://explorer.solana.com/tx/3K6AbEUzzu4RGmcQkR6JcdcSiT4SueX65AyQuwTyzjZ36biKC3AJhS1EbS3MEufsEB6PzFQNCvwomdpwhTcUYUdp?cluster=devnet)). The deployed bytes equal a build of this source: `pnpm audit --so <build>` passed 60 of 60 (sha256 `542a75f1a9555189...`, 699,040 bytes, 42 instructions, 13 account types, 53 errors).

**Parameters set** by the admin ([tx](https://explorer.solana.com/tx/3ELD3xU9cTroWnQy33wymzeKSTQz5PjeDGtLcA7cbzkRV7q383t24BUa62UhyBUxP4w2iL3Wn4xQqgwCVAkSViF8?cluster=devnet)): latency charge `k = 10,000`, a 30 second freshness window for trades and exits, exit fee at the base fee, exit on. Section 8 of the audit checks that they are in force.

**Pool schedule** set by the admin ([tx](https://explorer.solana.com/tx/4XAQXF7iLVMPfGR6R5n3ogixQi9D7zemM43N4t1iad1YQoRm6Gb85nc8rNh3ZYVFK8YFiCvFLfBivGrCNf9cZan5?cluster=devnet)): a 48 hour cycle, a 4 hour withdrawal window, markets closed out 1 hour before the next window. To show the rule on chain, the admin moved the schedule into its window ([tx](https://explorer.solana.com/tx/4XvayKeN9rvxSXMTL7JoewK5MrgUed4fxofTNtHkmM1gWqzD9UWJ8nuQp7qjo6TYP2M2xpzXjdoCB19P4gxVBd18?cluster=devnet)); a top-up of market 35 by the hot keeper key was refused with `OutsideFundingWindow`; the schedule was restored ([tx](https://explorer.solana.com/tx/9t2GiLssBmBnTrMegqBpSn66ADRp1Fe78z2XkA7E7F6VXADUTvpzSv9AEyfxYCYq2afN9Am1DjnmAJ4pQ65ARf6?cluster=devnet)).

**Market 35** (SOL, 30 minutes, 100 USDC from the pool, opened by the hot keeper inside the funding phase: [create](https://explorer.solana.com/tx/4QicXbGMzevJdGeLBMr7cY8CzxnsPAzjUkTq4hDcE92zfqMd1z9evD8ykAqE2BaadQWTqCzgJ2MsHa5FKCfeRfhP?cluster=devnet)). The on-chain quote views and the engine agree to the micro-USDC on the 3 day markets (BTC market 20: 10.251819 against 10.251821, SOL market 19: 9.672736 against 9.672737) and to 0.0015% on the 30 minute market, where one second of clock skew moves the price.

**Four positions opened and sold back** on market 35 (range, short range, bell, V shape: the two shapes with the compute limit raised to 400,000 because a shape is priced three times when the latency charge is on). Every exit paid exactly what the engine predicted, to the micro-USDC:

| position | payout units (USDC) | paid in (USDC) | sold back for (USDC) | engine's exit price (USDC) |
| --- | --- | --- | --- | --- |
| long range 0.75-1.25 sd around spot | 44.876 | [25.000](https://explorer.solana.com/tx/Vws3JVYCoMXcz9qj37fbNSKhW8G4TyYWnr3W1ciE62mppJyJKJPKbHMopcMLuSoZeQJUmJh9PdJe23Hdr1BC5kY?cluster=devnet) | [17.542659](https://explorer.solana.com/tx/5q7pguYucpkwffy42NCpsuZfs3ETTuek1vmjTu9cTeUgDWBZ4BdQubRKB6EidhteWRZWXcWpqXz6ENdFnLroBWxv?cluster=devnet) | 17.542659 |
| short range around spot | 42.621 | [25.000](https://explorer.solana.com/tx/gkMWfpKo7EaG2HDbnxeYN4UmNKrz93yYcdPGn3Dpc1eAykCvvYN1vbxGwyuYnAvLf8C4bw5BL7ZoCZMMtrWDxUP?cluster=devnet) | [21.480219](https://explorer.solana.com/tx/3YuzriP2rVpdr4VPiXBTK7Zd8kfrYk3CT1ma1FxhGMe7yrVV2xXimbdvvg559JU69J7FbsN9WwRarQjhcvTdUbu5?cluster=devnet) | 21.480219 |
| bell-shaped payoff at spot | 30.920 | [20.000](https://explorer.solana.com/tx/4LP9ST1LTKn3km2o1GLwcjiHBmhQBRrU8fk9HnHkGL6b4SKboDTJR22CUAyw31nMX8UhNfger41LURGEaGBP1ukK?cluster=devnet) | [17.028805](https://explorer.solana.com/tx/5j6qSGE47uqCF6cf6ZXre58CdoBerKSWEpxadqapDA35C68dyUmZ5wBwmJBoY4FXNf3a8fT3J6yMr8TXU4uW3Yu2?cluster=devnet) | 17.028805 |
| big move either way (V shape) | 59.654 | [20.000](https://explorer.solana.com/tx/45ci9Xh3sHQQoyQwYfyeT4xbsfvY854xsUqbep1fV27XeYMYsjd1PsDaGRpK1y1711RoGrWdzUS1GNQJ4Cu21xx8?cluster=devnet) | [16.751529](https://explorer.solana.com/tx/3NwogTFY9AuuAPmarzjuc94qVzSi1YmHdfwyMYC3GgKDBz76DWwnyPsCEXq7GVgtRmPXN8XVNc2WRpr1ai8tRufC?cluster=devnet) | 16.751529 |

The round trip costs about 14 to 30% of the premium here: two fees, two latency charges, and, on a 100 USDC vault, the inventory charge. This is a 30 minute test epoch, where the 30 second freshness window is a large part of the horizon (the latency charge scales with the square root of window over duration: about 10% of the premium per leg at 30 minutes, 5% at 4 hours, 2 to 3% at 24 hours; `docs/EXPERIMENTS.md` section 5). The hot keeper key's refusals are now 15 of 15 (`hotchecks.ts`), including the two new admin-only instructions.

**Market 35 settled and closed out (4 Dec 08:59 UTC)**, by one hot-key tick: four slot samples, [settle](https://explorer.solana.com/tx/4fLg9EjN9f9HXhtJTovitfiPpmAwjJ8MWEu4ZfymGdJAnsijzVftsEsH7bzjbxdmQWsRGHAbUQd5eNuRpt8szyoJ?cluster=devnet), [pool release](https://explorer.solana.com/tx/JnWXfDBWJN85JW6A1p3MCqcQDxLDg4Grh5s1HF3DeqjSgC9YgJvkiFMsSeDKNo5MZYVKGyJGTp9TNt5ETPFNnWs?cluster=devnet) and [close-out](https://explorer.solana.com/tx/2M2NKGMAZjgFfZqGWUjENmSz5bzzQtTWokkhaHEC9pCAoXDb91KWqwbsC7DScU2YyZd8nRP2Dgbgc61LKBXvyvKw?cluster=devnet). The pool funded 100 USDC and got back 117.196788: the four round trips left the vault with the spread (fees, latency charges and the small-vault inventory charge). The pool's realised result is 63.55 USDC over seven closed fundings, from our own test wallets, so it shows the mechanism and not a yield. The tick also opened market 36 inside the funding phase. After it the audit still passes 60 of 60.

## Guaranteed exits and the protocol fee share (4 Dec, 09:50 to 09:58 UTC)

Program upgraded to the build with the pool backstop for exits and the treasury ([upgrade](https://explorer.solana.com/tx/3VPEnz9xkcJ1oGCxK8poyVA6t3o7317HcpfLhDJ5k39Te7TgsXDFFgVwTNRUpmdLk8H6Dm2pqYaxabz95uiFiTR7?cluster=devnet)): 45 instructions, sha256 `1df0cdc3...`, 749,328 bytes; `pnpm audit --so` passed 62 of 62 on the deployed bytes. The admin created the treasury at a 20% share of each fee ([tx](https://explorer.solana.com/tx/2izQsjLGUTrgnkqnkjEEJU59vJnzZb8dtLyNvy1g6oE47Jc18K9WpAUxaxmeJkdDiNzLQQNDZcA1naX4RDxccdJS?cluster=devnet)).

**An exit the vault could not cover was paid anyway.** Market 37 (SOL, 30 minutes) was funded with 4 USDC by the pool. A [short 24-38 of 4 USDC](https://explorer.solana.com/tx/5qCoSuRsv76aV11pNcnpMKrHF1fMGnF82cjSvCwB33jqWEUYiyBVGbbczJA6yoowwm6QEty6L3KrXAY4R3UpqjB8?cluster=devnet) and a [long 30-38 of 8.6 USDC](https://explorer.solana.com/tx/65EoxD1ywmCmwPK6B3nZtM2SixkbEtPLAg9VRjd88zPBMT87UNhMZaWFuT6VjysDdboN61ci3TQpZTNohjfewrrD?cluster=devnet) were opened; the vault held 9.548988 USDC. Selling the short back ([tx](https://explorer.solana.com/tx/EzCPejB2ggM4uExQkNGk8P8ZzUVzj12Ub6DcWZTbSPSR6cve22heAGiVNc4UA2zMGvxxyFRNiyq4oBGVM2qU5Gt?cluster=devnet)) paid 1.862063 USDC; the remaining long needs 8.6 USDC held, so the exit needed 10.46 and the vault had 9.55. The pool moved 0.919441 USDC into the vault inside the same transaction (pool deployed 4 -> 4.919441), and the vault ended at exactly 8.6, the remaining book's worst case.

**Fee share, live.** Positions opened and sold back on the 3 day SOL market (the short range paid 25 in and 24.148551 out; the V shape 20 in and 19.1314 out, both equal to the engine to the micro-USDC) put 0.302104 USDC into the treasury; the audit checks it holds exactly what it collected minus what was withdrawn (0.302104 = 0.302104). On a 3 day market the round trip costs 3 to 4% of the premium, against 14 to 30% on the 30 minute test epoch.

Local regression: 360 checks, 0 failed (new: the engine predicts the shortfall, the pool tops up by exactly that amount, refusal when the pool does not fund the market or is paused, treasury creation, share bounds, exact fee split on open and exit, withdrawal and accounting). Fuzz seeds 1 to 3 clean.

## First live 3-day markets settled (5 Dec 2026, 18:41 UTC)

Markets 19 (SOL) and 20 (BTC), opened as 3-day markets, expired at 18:41:49 and 18:41:50 UTC and were settled by the hot keeper's scheduled tick.

| Market | Asset | Samples recorded | Settlement price | Owed to positions | Settle transaction |
| --- | --- | --- | --- | --- | --- |
| 19 | SOL | 5 (minimum 3) | 56.11717498 | 0 | [settle](https://explorer.solana.com/tx/3QEL5iFPR34nNJw5wtdorzV6WX59PhCneF7kSZjeEByv98ZCGT15tU914Q4MgwC21M7v8HuHskFueqBE59UjXXtR?cluster=devnet) |
| 20 | BTC | 5 (minimum 3) | 43,505.05218034 | 0 | [settle](https://explorer.solana.com/tx/4UjJyibfhrhJ4FDf9Do2C4EpwDTBo1k35rG5ifdE4yTANMLQUWsUkPDPB9tzuXkBA2D2fDuwAXkBucF9bzhZwNQk?cluster=devnet) |

Settlement prices are read from the market accounts (price scaled 1e12). The keeper's sample transactions are in the run logs of the public keeper repository (runs at 18:35, 18:40 and 18:45 UTC). Both pool fundings were closed out in the same tick (deployed pool capital fell from 80 to 40 USDC).

Audit run at 18:48 UTC with no key: 59 passed, 1 failed. The failure is the check that Hermes serves the registry feed ids, which returned 401 because this machine had no Hermes key; it is not a protocol result. Median and first-update proof recomputed for 56 settled markets, all passing.

## Program upgraded: automatic payout (6 Dec 2026, about 08:30 UTC)

The program at `EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu` was upgraded to the build in which `claim` needs no signature and pays only a USDC account the position's owner controls, closing the position to the owner in the same instruction. Upgrade transaction signature `5ak8Z1EzwVcL4JbTFp1CbQsKoMKqWUHPjALQYc4UMjAFWKjTU9mbdMQJmZLjCsc3ZpCBNfKPqiemvgNSsWhou88w`, upgrade authority unchanged (`2PCeQ27DhuapxHYwuQ7XoHQnxVvAB8pcfUHFNWygQjYk`), last deployed slot 530046355.

- The deployed bytes equal the production build of this source: 748,904 bytes, sha256 `483ef32de860c7c4b05a582c8241e47a353cda7a7ded52a242600cecd96f6654` (dumped from the chain and compared byte for byte; the audit's own program check passes).
- Audit after the upgrade: 61 passed, 1 failed. The failure is the check that Hermes serves the registry feed ids, which answered 401 because the machine running it had no Hermes key.
- Before the upgrade: local regression 361 of 361, fuzz seeds 1 and 2 (13 of 13 each, 113 claims equal to the independent payout), engine tests 80 of 80.
- Four positions were opened on the upgraded program the same morning (long range, short range, bell shape and V shape on the SOL 4 hour market 58), which shows opening still works; their automatic payout is recorded below.

### Automatic payout, verified live (6 Dec 2026, 11:36 UTC)

Market 58 (SOL, 4 hours) expired at 11:35:19 UTC with the four positions above. No one claimed anything by hand. The public keeper repo's scheduled run, on the new keeper code, recorded the fifth sample at 11:35:40, [settled the market](https://explorer.solana.com/tx/3vQW7DrbcUoLn17WaruAFwy4cxdaZiuLSkmKmsEFDJ3yoPk2HER24cyyYYMVbcCxFiZZcjDp47FCgF8yZCdEzkm5?cluster=devnet) at 11:35:57 (5 of 5 samples, price 60.10164902), then sent four `claim` transactions between 11:36:15 and 11:36:20 and released and closed out the pool funding at 11:36:21 and 11:36:22:

[claim 1](https://explorer.solana.com/tx/2SPdqoHrpMATQugZtqu4aWiRXavCAtUW8eXVDtHsiUrqicacd1uZEftj7fbFzrjy9bFkTCyqz9UWJijSMeYPtGNu?cluster=devnet), [claim 2](https://explorer.solana.com/tx/5TTz5bJDLva4RoNdN9ikvCS8XrUMEFY2mKwTRLNediSRDWNzp6q9CH5wrEq5zP32pTQkG4ThqX9oDuqmXLA51cR8?cluster=devnet), [claim 3](https://explorer.solana.com/tx/vKLnw99rdS6SFXAJ3xk7YB28yfVQvFdqmTc3a6qtALk4BDpNY7DMUzcvY7boWFcVyvmP5tPVeBzmFtHfe1pjfkv?cluster=devnet), [claim 4](https://explorer.solana.com/tx/2CghUBfLYF141b8vHc5JU7rPmHwREYz3XfXAhT8yuVD7TrVXC7Z6xw9EWUem3Zn6fK5Dd25vtG4QcsHz1NZt78WN?cluster=devnet).

| Position (opened 08:42 UTC, 20 or 25 USDC each) | Independent payout | Paid to the wallet |
| --- | --- | --- |
| long range 24-40 | 38.077893 | 38.077893 |
| short range 24-40 | 3.489458 | 3.489458 |
| bell shape | 6.440043 | 6.440043 |
| V shape | 27.082104 | 27.082104 |

The independent payout is the app's arithmetic (`app/src/lib/payout.ts`) applied to the settlement price and each position's recorded units. The claims ran in a different order from the opens, so the table matches each payout to its position by amount; the four amounts are identical as a set. All four position accounts were closed by the claim (none remain on chain for this market) and their rent went back to the owner.

The same run logged `custom program error: 0x1799` (6041, `CapExceeded`) on each attempt to open a new pool market: the pool's 80% total cap was reached, which is why only some markets were open (see `docs/FRONTEND-FLOW-AND-BACKEND-PLAN.md`).
