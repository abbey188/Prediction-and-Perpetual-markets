# How this differs from Roster Finance (docs draft)

Roster Finance (1st place, Stocklana, September 2026) sells fully collateralised American options on tokenized stocks and pre-IPO tokens, settled physically in the token, with an order book of writers plus a vault. Everything below about Roster comes from its own site (roster.finance) and the Stocklana page, which we could not independently verify. Its docs said it ran on devnet with test funds and was unaudited as of November 8, 2026.

We share a promise: a known maximum loss, no margin, nothing to liquidate. We differ in what is sold and who it is for.

| | Roster | This project |
|---|---|---|
| Underlying | Tokenized US stocks, pre-IPO tokens | Solana tokens (SOL, BONK, WIF and others with a deep price feed) |
| Instrument | Calls and puts at chosen strikes | Outcome positions: where a token ends (range), how it moves (touch), how it does against another token (relative) |
| Settlement | Physical swap, no price read at exit | Cash in USDC from a verified price feed |
| What the user needs | A strike, side, expiry, and the token | A range or a trigger, a stake, USDC |
| Liquidity | Order book of writers plus a vault | One pooled vault priced by a published model |
| Who it is for | Traders who want leveraged stock exposure | Solana token traders who use leveraged perps and get wicked out |
| Category | Options | Scalar prediction market with perp-style exposure |

## Why the difference is structural
Roster exits without reading a price. That makes a feed outage harmless, but it also means it cannot pay on a price path or on a ratio between two tokens. Cash settlement can. That is why path and relative positions are possible here and not a feature Roster can add by changing a product page.

## What we owe the evidence
- Pool economics hold across 20 tokens and every market regime from 2018 to 2026 in replay (not live data).
- Touch cover needs a conservative volatility input (the highest of 7, 14 and 30 day) to be fairly priced.
- The user problem is measurable: a 5x leveraged long on BONK is wiped out within 7 days in about 27% of cases.

## Limits we state up front
- Devnet, test funds, unaudited.
- Replay results rest on assumed trader behaviour and Coinbase spot prices.
- Positions can lose the whole stake. Nothing here is investment advice, and classification of the product is unresolved.
