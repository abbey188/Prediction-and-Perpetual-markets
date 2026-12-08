# Using the app

The app is at [wickless.vercel.app/app](https://wickless.vercel.app/app). It runs on Solana devnet with test USDC.

## Get set up

1. Install a Solana wallet such as Phantom and switch it to **devnet**.
2. Get a little devnet SOL for fees from [faucet.solana.com](https://faucet.solana.com).
3. Open the app and connect.
4. Press **+** next to your balance to claim **1,000 test USDC**. You can claim again every 6 hours.

## Open a position

1. **Markets** lists every asset and pair, with the live Pyth price and the markets that are open for entry.
2. Pick a market and a settlement time (4h, 24h or 3d). The chart shows the price history, the settlement times, and the model's view of where the price ends.
3. Choose **Higher** or **Lower**, then a level from the list or by dragging the handle. The views are Default (five levels), Predictor (the chance of profit) and Pro (shapes and the full cost split).
4. Enter the **position size**. The panel shows:

| Line | Meaning |
| --- | --- |
| Position | The fair value of what you are buying |
| Costs | Fee, inventory charge and price-lag charge, added on top |
| You pay (most you can lose) | Position plus costs. This is the most you can lose |
| Most you can get | The maximum payout |
| Closing straight away would return about | What an immediate early close would pay |

5. **Open position**, then sign in your wallet. The form resets and a notice links to the transaction.

## Manage it

The **Positions** tab lists open and settled positions. For an open position it shows **Worth now**, which is what closing now would return, and a separate row for **If it ended right now**, which is the payout if the price were the settlement price this second. Close early any time before the settlement window, or wait and it pays your wallet at expiry.

## The chart

| Control | What it does |
| --- | --- |
| Drag or swipe sideways | Moves back and forward through time |
| Tap or drag up and down | Picks the level |
| Wheel, or a two-finger pinch | Zooms time |
| Shift + wheel | Zooms the price axis around the live price |
| Double click or double tap | Fits the price axis to the price line (useful on 3 day markets, whose grid is wide); again to return to the whole grid |
| 1D, 5D, 1M, 3M, 1Y | Chooses how much history is loaded. Longer ranges open on a readable recent window, and you swipe back for the rest |
