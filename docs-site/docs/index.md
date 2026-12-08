---
layout: home
hero:
  name: wickless
  text: Get paid for where a token's price ends, with no liquidation.
  tagline: Pick a range or a shape on SOL, BTC, ETH or a pair. Pay a stake. The most you can lose is what you paid. These docs explain how it works, how every price and fee is calculated, and how it settles.
  actions:
    - theme: brand
      text: Read the overview
      link: /guide/overview
    - theme: alt
      text: How pricing works
      link: /pricing/fair-value
    - theme: alt
      text: Open the app
      link: https://wickless.vercel.app/app
features:
  - title: One position, one payoff
    details: A band or any shape of where the price ends. Higher, lower, near here, far from here. It pays by degree, up to four times what you paid.
    link: /guide/positions
  - title: Priced on chain
    details: Fair value from fixed tables fitted on past data, a volatility forecast held inside on-chain bounds, and Pyth prices. Formulas and worked numbers on every page.
    link: /pricing/fair-value
  - title: One visible cost
    details: The position, then the costs on top, then what you pay. Fee, inventory charge and price-lag charge are all in the open.
    link: /pricing/fees
  - title: Backed by a vault
    details: Every position is covered at every possible final price, or the program refuses it. Settlement uses the median of five Pyth prices.
    link: /safety/vaults
---
