# Settlement and oracle

## Prices

Prices come from **Pyth**. Each trade posts its own fresh signed Pyth update in the same transaction, so trading does not depend on the keeper. A price is accepted only if it is no older than the freshness window (30 seconds) and its confidence interval is within the market's limit. A pair is the ratio of two Pyth prices, and the two reads must be within 5 seconds of each other.

## The settlement price

At expiry the market settles on a median:

1. A **settlement window** of 600 seconds is divided into **5 slots**.
2. For each slot, one **sample** is recorded: the **first** Pyth update published at or after the slot's time, posted through a verified Pyth receiver account. The program checks the publish time is in the window and the previous publish time is before it, so nobody can choose between two prices.
3. The **median** of the samples is the settlement price. At least **3 of 5** samples are required.
4. Anyone can record a sample or call `settle`. The keeper does it on schedule, but it holds no special power.

$$P_{\text{settle}}=\operatorname{median}\big(P_1,\dots,P_5\big)$$

## Void and refund

If too few samples exist after a grace period, anyone can **void** the market. Every position is then refunded in full, including the fee.

## Getting paid

- `claim` needs no signature. Anyone can submit it, but the payout can only go to a USDC account the position's owner controls, and the position account is closed in the same instruction.
- The keeper claims every settled or voided position to its owner after settlement.
- The claim window closes **7 days** after expiry. After that the admin may sweep the vault, including unclaimed payouts.
- Pausing stops new markets and positions only. Claiming, settling, voiding and sweeping do not check the pause.

## Lifecycle of a market

| Stage | What happens | Who can do it |
| --- | --- | --- |
| Create | Opens for an asset and epoch with a volatility forecast inside the on-chain bounds | Keeper or admin |
| Open for entry | Positions are priced and admitted, for the first 75% of the epoch at most | Anyone with a wallet |
| Exit | Positions can be sold back until the settlement window starts | Position owner |
| Settle | Five samples, then the median | Anyone |
| Void | Refunds everything if there were too few samples | Anyone |
| Claim | Positions are paid from the vault | Anyone, paid to the owner |
