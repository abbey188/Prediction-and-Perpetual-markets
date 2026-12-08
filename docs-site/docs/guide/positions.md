# How a position works

## The price grid

Every market has a price grid of **65 nodes** between a low and a high price, set when the market opens around the price at that moment. Node $k$ sits at

$$P_k = \text{lo} + \frac{\text{hi}-\text{lo}}{64}\,k,\qquad k=0,\dots,64 .$$

Your levels on the chart are grid nodes. The payout ladder on the right of the chart shows what the position pays at each final price.

## Four ways to take a view

<img class="chart light-only" src="/charts/payoffs-light.svg" alt="The four payoff shapes: higher, lower, near here, far from here"><img class="chart dark-only" src="/charts/payoffs-dark.svg" alt="The four payoff shapes: higher, lower, near here, far from here">
<p class="caption">Payout against the final price. Each is a position with a maximum payout of <code>units</code>.</p>

| You say | Payoff | Pays most | Pays nothing |
| --- | --- | --- | --- |
| **Higher** | Rises from a floor to a cap | Above the cap | Below the floor |
| **Lower** | The mirror of Higher | Below the floor | Above the cap |
| **Near here** | A tent around one price | Right at that price | Far on either side |
| **Far from here** | The mirror of Near | Far on either side | Right at that price |

## The payoff, exactly

**Range position (Higher and Lower).** Choose floor node $a$ and cap node $b$, with at least 4 nodes between them. At final price $x$ a long (Higher) position pays

$$\text{payout}(x) = \text{units}\cdot f(x),\qquad f(x)=\begin{cases}0 & x\le P_a\\ \dfrac{x-P_a}{P_b-P_a} & P_a<x<P_b\\ 1 & x\ge P_b\end{cases}$$

A short (Lower) position pays $\text{units}\cdot(1-f(x))$.

**Shape position (Near and Far, or anything you draw).** A shape is a payoff $g_k\in\{0,\dots,255\}$ at each of the 65 nodes, and it pays $\text{units}\cdot g(x)/255$ with straight lines between nodes. A valid shape has a peak of at least 128 and a spread of at least 64, so a flat shape cannot be sold as a position.

**Units** is the maximum payout in USDC. The cost of a position is its fair value plus [costs](/pricing/fees). The program refuses a position whose fair value is below 25% of units, so the maximum payout is never more than **4 times** the fair value.

## Closing and claiming

- **Close early** before the settlement window: the vault buys the position back at the model price, less an exit fee and a price-lag charge. See [Fees and costs](/pricing/fees).
- **Hold to expiry**: the market settles on the median of five Pyth prices and pays you. `claim` needs no signature and pays only an account you control. See [Settlement and oracle](/safety/settlement).
