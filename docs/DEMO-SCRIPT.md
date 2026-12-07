# Demo script (2 minutes 50 seconds)

One idea for the whole video: **get paid for where a token's price ends, with no liquidation.** A real person with a view on where a token ends, not how it gets there.

## The story in four lines

- **Who:** someone with a view on where a token ends on a date. A trader who thinks SOL ends higher by Friday. Or someone paid in SOL on Friday who wants cover if it ends lower.
- **Problem:** perps punish the path (a wick liquidates you even when you were right about the end, and funding bleeds you while you wait). Yes or no markets force one strike, so you cannot say how far.
- **What we give them:** pick a range or a shape on where the price ends, pay a stake, and the most you can lose is that stake. It pays by degree, up to 4 times what you paid, to your wallet.
- **Why Solana:** priced on chain from fixed tables, a volatility forecast and Pyth, settled on the median of five Pyth prices, fully collateralised, cheap and fast enough to open, close and claim in seconds.

## Before you record

- Production site open: landing at `/`, app at `/app`. Dark theme.
- Wallet with test USDC (claim from the + box) and a little devnet SOL. Check `/api/health` is `ok`.
- A market open for entry on SOL 24h. If none, run the keeper tick first.
- Do not say "bet". Do not say mainnet. Say "test USDC on devnet" once.

## Timeline

| Time | On screen | Say |
|---|---|---|
| 0:00 to 0:15 | Landing hero: the headline and the app screenshot | "You think SOL ends higher by Friday. Today you have two choices, and both are wrong for that view." |
| 0:15 to 0:50 | Scroll the three scenes. Perp: the line drops, hits the red line, blows up, the price carries on. Wickless: same price, "Paid $41 on a $25 stake". Prediction market: one strike, yes or no | "A perp liquidates you on the dip, then the price ends higher without you. A yes or no market asks one question. Wickless pays by where it ends, and the most you can lose is what you paid." |
| 0:50 to 1:05 | The four ways to take a view, then the comparison table | "Higher, lower, near, far. Say what you think; we price it." |
| 1:05 to 1:20 | Click Open the app. Markets, then SOL 24h | "Live prices from Pyth. Pick the market that settles when you care about." |
| 1:20 to 1:55 | Trade screen: tap a level on the chart. Point at the ladder, "Most you can lose $25", "Most you can get". Open position, sign | "I pick Higher than this level. The ladder shows what I get at every final price. Most I can lose is the $25. One tap, one signature." |
| 1:55 to 2:15 | Positions: Worth now, then the Price button on the chart. Close early, balance returns | "Worth now updates live. I can close early at the model price, or wait and it pays itself to my wallet at expiry." |
| 2:15 to 2:40 | Back to the landing "What the code guarantees" | "Four rules, all in the program: loss capped, price set on chain, settled on five Pyth prices, every position covered by the vault." |
| 2:40 to 2:50 | "Pick where it ends." and the logo | "Wickless. Pick where it ends." |

## If something goes wrong on the day

- No open market: show the app from a recorded position and say so; do not hide it.
- Slow devnet: keep talking over the chart; the sign step can take a few seconds.
- Wallet pop-up hidden: record with the wallet window visible, or use the same wallet already connected.

## Questions judges ask, and the one-line answers

- **Could people use this?** Anyone who has a view on a price on a date and does not want a liquidation. Protection is the second use: a capped cost for cover if a token you are owed ends lower.
- **Why not a perp or a yes or no market?** Perps punish the path and charge funding; yes or no forces one strike.
- **Why Solana?** On-chain pricing every trade, pull oracle with five prices, fast and cheap settlement and claims.
- **Is it safe?** Fully collateralised vault that must cover the worst case at any final price; the program refuses a position that would break it; anyone can claim for the owner.
- **What is missing?** Real money, audits and an embedded wallet for people without one. Devnet beta.
