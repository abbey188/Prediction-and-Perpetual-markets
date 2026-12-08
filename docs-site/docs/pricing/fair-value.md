# Fair value

Every position is priced on chain from **fixed tables**, a **volatility** for the market, the **live price**, and the **time left**. This page gives the arithmetic. The app's engine (`app/src/lib/engine/quote.ts`) is an exact integer port of the program's `math.rs`, so a quote equals the amount the program charges, to the micro-USDC.

## Inputs

| Symbol | Meaning | Where it comes from |
| --- | --- | --- |
| $S$ | Live price | Pyth, posted in the trade transaction |
| $R$ | Reference price | The price when the market was created |
| $\sigma$ | Volatility over the whole epoch, as a fraction of price | A forecast from the keeper, inside bounds set on chain for each epoch |
| $\tau$ | Fraction of the epoch still to run | The clock |
| $L(d)$ | The loss table | A frozen on-chain table fitted on data before 2025 |
| $a,b$ | Floor and cap prices of the position | Your choice |

## Step 1: volatility so far

Volatility is raised when the price has already moved more than the forecast allowed, so a trader cannot buy a big-move payoff cheaply after a jump:

$$v=\sigma^2+\max\!\Big(0,\ \tfrac12\big(D^2-e\,\sigma^2\big)\Big),\qquad \sigma_{\text{eff}}=\sqrt v$$

where $D=\ln(S/R)\approx 2(S-R)/(S+R)$ and $e$ is the fraction of the epoch that has elapsed. It only ever raises $\sigma$.

## Step 2: spread of the final price

The typical distance the price will travel from now to expiry, in price units:

$$s = S\,\sigma_{\text{eff}}\sqrt{\tau} .$$

## Step 3: the table

The table stores $L(d)=\mathbb E\big[(Z+d)^+\big]$ for a standard shape $Z$ at 2,049 points from $d=-8$ to $d=8$, with linear interpolation. It is validated as convex and mean-zero when it is uploaded, then frozen. The value of a call-style payoff with strike $K$ is

$$C(K)=s\cdot L\!\left(\frac{S-K}{s}\right).$$

## Step 4: the range price

A Higher position is a call spread between the floor $a$ and the cap $b$, so its probability-weighted payout is

$$p=\frac{C(a)-C(b)}{b-a}\in[0,1].$$

For a Lower position, $p_{\text{side}}=1-p$. The program refuses any position with $p_{\text{side}}<25\%$ (`PayoutCap`), which is why the maximum payout is never more than four times the fair value.

## Step 5: fair value

$$\text{fair}=\left\lceil p_{\text{side}}\cdot\text{units}\right\rceil .$$

Shape positions are priced the same way: the price is the table's probability of finishing above each node, weighted by the step in the payoff between that node and the next:

$$p=\frac{1}{255}\Big(g_0+\sum_{k=0}^{63}\Pr(S_T>e_k)\,(g_{k+1}-g_k)\Big),$$

with $e_k$ the node edges and $\Pr(S_T>e_k)$ read from the slope of the table.

## What it looks like

<img class="chart light-only" src="/charts/fair-value-light.svg" alt="Fair value of a Higher position against the price, at three times to expiry"><img class="chart dark-only" src="/charts/fair-value-dark.svg" alt="Fair value of a Higher position against the price, at three times to expiry">
<p class="caption">Fair value as a share of the maximum payout, against the price now. The dashed line is what the position pays at expiry. With a lot of time left the curve is smooth, because the final price is uncertain; close to expiry it hugs the payoff.</p>

<!--@include: ./_generated-fairvalue.md-->

## How good are the tables?

Each table is fitted on data before 2025 and scored on data after it, band by band. The method, the scores and what went wrong are in [`docs/CALIBRATION.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/CALIBRATION.md). The backtests behind the pricing choices are in [`docs/EXPERIMENTS.md`](https://github.com/abbey188/Prediction-and-Perpetual-markets/blob/HEAD/docs/EXPERIMENTS.md).
