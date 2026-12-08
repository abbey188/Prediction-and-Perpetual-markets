# Worked examples

All numbers come from the app's engine on live devnet markets at the snapshot time shown. Use the app for today's.

## Example 1: a Higher position on a 3 day market

You choose a $25 position on SOL, Higher, a little below the current price.

| Line | Amount |
| --- | ---: |
| Position (fair value) | $24.69 |
| Fee (1.00% of fair) | $0.25 |
| Inventory charge | $0.01 |
| Price-lag charge | $0.05 |
| **You pay, and the most you can lose** | **$25.00** |

The maximum payout is about $47 (near 1.9 times). If you close straight away, you get the fair value now, less the exit fee (0.50%) and the lag charge: about **$24.51**. The round trip costs about 1.9%.

If the price ends above the cap, you receive the full payout. If it ends below the floor, you receive nothing and have lost the $25. In between, it pays in proportion.

## Example 2: why a break-even price is not your entry price

Your entry price tells you nothing about profit by itself. A Higher position pays from its **floor**, not from where you entered, and you paid the position's fair value plus costs. After you open:

- If the price rises, the position's fair value rises, and **Worth now** follows it.
- Worth now is what closing would return, which is the fair value minus the exit fee and lag. So right after opening it sits a little under what you paid, by about the round-trip cost.
- You are in profit once the fair value has risen by more than the costs you paid, or at expiry once the payout is above the premium. The **break-even** marker in the Pro view shows that price.

## Example 3: the same position on other markets

The same $25 position on a 4 hour or 24 hour market, with the vaults as they are today (see the vault sizes in [Vaults and collateral](/safety/vaults)). Costs are low wherever the vault is deep. The depth chart on the [fees page](/pricing/fees) shows what a small vault would have cost.

<!--@include: ./_generated-costs.md-->

## The arithmetic, line by line

For the 3 day example, with fee rate 100 bps and the numbers above:

$$\text{fee}=\lceil 24.69\times 0.0100\rceil = \$0.25,\qquad \text{premium}=24.69+0.25+0.01+0.05=\$25.00 .$$

$$\text{exit}=24.69-\underbrace{24.69\times 0.0050}_{\$0.12}-\underbrace{0.05}_{\text{lag}}\approx\$24.51 .$$
