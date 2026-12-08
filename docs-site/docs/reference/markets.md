# Markets and epochs

## Assets and pairs

| Symbol | Name | Kind |
| --- | --- | --- |
| SOL | Solana | Single asset |
| BTC | Bitcoin | Single asset |
| ETH | Ether | Single asset |
| DOGE | Dogecoin | Single asset |
| ETH / BTC | Ether in bitcoin | Pair: the ratio of two Pyth prices |
| BTC / SOL | Bitcoin in SOL | Pair |
| ETH / SOL | Ether in SOL | Pair |
| DOGE / SOL | Dogecoin in SOL | Pair |

The single list of what the product trades is `app/src/lib/registry.json`. The app, the keeper and the setup script all read it.

## Settlement times (epochs)

| Epoch | Length | Entry stays open for | Pricing table |
| --- | --- | --- | --- |
| 4 hours | 14,400 s | 3 hours | Fitted for a 4 hour horizon |
| 24 hours | 86,400 s | 18 hours | Fitted for a 24 hour horizon |
| 3 days | 259,200 s | 54 hours | Fitted for a 72 hour horizon (single assets) |
| 30 minutes | 1,800 s | 20 minutes | A test epoch, not shown in the app |

Three day markets for pairs are off until their fee and exposure limits are tuned. Entry closes at 75% of the epoch.

## Who opens markets

A **keeper** opens a market when none is open for an asset and epoch, taking a volatility forecast inside the epoch's on-chain bounds. If the forecast falls outside the bounds it opens nothing (it never clamps). It also records settlement samples, settles, voids stuck markets and claims for owners. Every step is also open to anyone.
