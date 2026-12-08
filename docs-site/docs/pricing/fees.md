# Fees and costs

You enter the **size of the position**. The costs are added on top. What you pay is

$$\text{premium}=\text{fair}+\text{fee}+\text{inventory}+\text{lag},$$

and **the premium is the most you can lose**. A position that would cost more than it can pay is refused (`GuaranteedLoss`).

## The four parts

**Fair value** is the price of the payoff. See [Fair value](/pricing/fair-value).

**Fee.** A base fee plus a surcharge that grows with how much of the vault the position would use:

$$\text{fee\_bps}=\text{base}+\text{surcharge}\cdot u^2,\qquad u=\min\!\Big(1,\ \frac{W'}{V+\text{fair}}\Big)$$

$$\text{fee}=\left\lceil\text{fair}\cdot\frac{\text{fee\_bps}}{10^4}\right\rceil$$

$W'$ is the worst-case amount the vault could owe once your position is in the book, and $V$ is the vault balance.

**Inventory charge.** What the vault is paid for taking a position that worsens its worst case. It grows with the square of the worst case, so a stressed book charges more for the next position:

$$\text{inventory}=\left\lceil\frac{(W'-W)(W'+W)\,k_{\text{inv}}}{2\,(V+\text{fair})\cdot 10^4}\right\rceil\quad(\text{only if }W'>W).$$

**Price-lag charge.** Each trade posts its own fresh Pyth price, but the program accepts any price up to a freshness window old, so a trader could pick a slightly stale one. The charge pays the vault for that option. With $m=S\,\sigma_{\text{eff}}\sqrt{w/\text{duration}}$, the typical move over the window $w$:

$$\text{lag}=\left\lceil\text{units}\cdot\tfrac12\big(|p(S+m)-p(S)|+|p(S-m)-p(S)|\big)\cdot\frac{k_{\text{lag}}}{10^4}\right\rceil .$$

## Closing early

$$\text{payout}=\text{fair}'-\text{exit fee}-\text{lag},\qquad \text{exit fee}=\left\lceil\text{fair}'\cdot\frac{\text{exit\_bps}}{10^4}\right\rceil,$$

with $\text{fair}'$ the fair value now, priced on the book as it will be once your position is out. If the exit fee setting is 0 the base fee applies. Holding to settlement and being paid costs nothing extra.

## Settings today

Set on chain by the admin, applied to new positions only (a position's cost is capped by its own signed limit, so a change cannot reach one already open).

| Setting | Value now | Allowed range |
| --- | ---: | --- |
| Base fee | 1.00% (100 bps) | up to 10% |
| Surcharge, at a full vault | up to 0.50% (50 bps) | up to 10% |
| Inventory strength $k_{\text{inv}}$ | 200 | up to 5,000 |
| Price-lag strength $k_{\text{lag}}$ | 2,000 (0.2 of one standard move) | up to 100,000 |
| Price freshness window | 30 seconds | set per market, tightened by the admin |
| Exit fee | 0.50% (50 bps) | up to 10% |

A share of every fee goes to the protocol treasury, at most 50%, set by the admin. The rest stays in the market's vault.

## What the costs are on live markets

<img class="chart light-only" src="/charts/entry-costs-light.svg" alt="What you pay on top of the position, per 25 dollar position"><img class="chart dark-only" src="/charts/entry-costs-dark.svg" alt="What you pay on top of the position, per 25 dollar position">
<p class="caption">Where the money goes on the way in, for a $25 position on today's live SOL markets.</p>

<!--@include: ./_generated-costs.md-->

## Why short markets cost more

The inventory charge and the surcharge depend on the size of the position **relative to the vault**. A $25 position that pays up to about $47 takes most of a $40 vault, so the vault charges for it. In a $2,000 vault the same position barely registers. Cost therefore falls as vaults get deeper, and then flattens at the floor set by the fee and the price-lag charge:

<img class="chart light-only" src="/charts/vault-depth-light.svg" alt="Round-trip cost against vault size for a 4 hour market"><img class="chart dark-only" src="/charts/vault-depth-dark.svg" alt="Round-trip cost against vault size for a 4 hour market">
<p class="caption">Round-trip cost (enter and close straight away) for a $25 position on a 4 hour SOL market as the vault grows. "At the money" is refused outright while the vault is too small to cover the position.</p>

## Compared with a perpetual

These costs are not on the same footing as a perp's, so compare them carefully. Published base rates, which vary by volume tier:

| Venue | Trading fee on the position's size | Funding |
| --- | --- | --- |
| [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees) | About 0.045% taker, 0.015% maker | Hourly, baseline about 0.00125% per hour ([docs](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding)) |
| [Drift](https://docs.drift.trade/trading/trading-fees) | About 0.035% taker at the first tier | Hourly, varies by market |
| [Binance USDT-M](https://www.binance.com/support/faq/360033544231) | 0.05% taker, 0.02% maker for regular users | Every 8 hours |

On $25 of margin at 10x leverage ($250 of position), a perp's trading fee is about $0.11 to $0.125 each way, roughly 1% of margin round trip, plus funding while you hold, plus spread and slippage, plus the loss of your margin if a wick liquidates you. Wickless charges more up front on a short market and nothing while you hold, and it cannot liquidate you. The honest reading: for a 3 day position the round trip is about 2 to 2.5% today; a perp round trip is about 1% plus funding, but carries liquidation risk.
