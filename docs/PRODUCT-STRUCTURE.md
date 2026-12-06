# Product structure and user flow

Three surfaces and nothing else: **a landing page, the app, and documentation.** The evidence that the system works lives in the repository (the README, `docs/devnet-evidence.md`, and the commands anyone can run), not on a page of its own. There is no social layer and no separate proof page.

This is a **beta on Solana devnet with test USDC.** The structure below is what a first-time tester needs to get from nothing to a settled, claimed position without help.

## 1. Landing page

One screen, one job: say what it is and send the visitor into the app.

| Block | Content |
| --- | --- |
| Headline | Perp-style exposure with a floor: pick a price band or draw a payoff, pay your stake, lose at most your stake. |
| Three facts | No liquidation. Priced on chain. Settled on Pyth. |
| One picture | A payoff chart of a real position (range and shape), drawn by the same code the app uses. |
| Calls to action | **Open the app** (primary), **Read the docs**, **View the code** (GitHub). |
| Beta notice | Devnet only, test funds, unaudited. What a tester needs: a wallet and a little devnet SOL. |

No account, no email capture, no numbers that are not live.

## 2. The app

### 2.1 The first-time path (what must work end to end)

| Step | What the user does | What the app does | Failure to handle |
| --- | --- | --- | --- |
| 1 | Opens the app | Shows live markets and prices with no wallet needed; quotes need a wallet only to sign | RPC down: show the last good state and a banner (the server fails over between providers) |
| 2 | Connects a wallet (Phantom or Solflare) | Checks the wallet is on devnet and shows its address, SOL and test USDC | Wrong network: say so and how to switch. No wallet installed: link to install |
| 3 | Gets devnet SOL (fees and account rent) | A "Get devnet SOL" link to the Solana faucet, shown only when the SOL balance is under 0.05 | The faucet rate-limits: show the alternative |
| 4 | Gets test USDC | **Get test USDC** button: one transaction, 1,000 test USDC, every 6 hours | Cooldown: show when the next claim opens. No SOL: send to step 3 |
| 5 | Chooses a market | Asset or pair, then epoch (30 minutes test, 4 hours, 24 hours, 3 days). Only epochs with a market open for entry are enabled; the rest say when the next one opens | No open market: say so and when the keeper opens the next, never a made-up quote |
| 6 | Shapes a position | **Trader** view: direction and leverage-style input mapped to a band. **Predictor** view: pick the band. **Pro** view: draw any payoff. The payoff chart, break-even, maximum loss (the stake) and maximum payout update from the program's own arithmetic | Quote refused (payout cap, slope cap, collateral): show the plain reason and the nearest accepted size |
| 7 | Signs | One wallet prompt. If a fresh price is needed the app attaches it in the same bundle | User rejects: "Cancelled in the wallet." Transaction fails: show the program's error in words and the explorer link |
| 8 | Watches the position | **Positions** list: market, band, cost, current value at spot, time to expiry | The market is voided (too few price samples): show "refund available" |
| 9 | Gets paid | After settlement the keeper pays the result to the wallet and the position shows as paid; no button is needed. If a payout is ever missing, the same claim can be submitted by anyone and still pays only the owner | Claim window (7 days) ended: say so |

### 2.2 Screens

1. **Markets** (the home of the app): a grid of what is open now. Each card is one market: asset or pair, epoch, spot, time left to enter, time to expiry, vault size. Filter by asset, pair, epoch. This is how people *find markets*.
2. **Trade** (opens from a market card): the position builder and quote described above, with the market's parameters one click away (reference price, volatility, grid, vault, settlement window).
3. **Portfolio**: open positions, settled positions with their payouts, history. A wallet's position accounts are read from the chain; nothing is stored off chain.
4. **Liquidity (beta)**: the treasury pool read-only for everyone (cash, shares, share price, deployed, realised result, each funding's outcome); deposit and withdraw for allowlisted wallets only, with the window rule explained ("opens when nothing is deployed"). Access is by request during the beta.
5. **Wallet bar** (always visible): network, SOL, test USDC, **Get test USDC**, disconnect.

Not in the app: leaderboards, sharing, chat, notifications, a proof page.

### 2.3 States every screen needs

Loading, no wallet, wrong network, no SOL, no USDC, no market open, quote refused, transaction pending, transaction failed, transaction confirmed (with the explorer link), market settled, market voided. These are the ones testers will hit first; each gets a plain sentence and a next action.

## 3. Documentation

A single docs section, in the order a tester or reviewer asks questions. Most of the text already exists in the repository and is reused, not rewritten.

| Page | Answers | Source in the repository |
| --- | --- | --- |
| **Start here** | What it is, in one screen; the beta in three lines | README front page |
| **Quickstart** | Wallet, devnet SOL, test USDC, first position, claim; with screenshots | New, from section 2.1 |
| **Concepts** | Ranges and shapes; pairs; epochs and entry windows; collateral and why the vault always covers the worst case; fees; how volatility is set and updated; settlement on five first-update proofs | `ARCHITECTURE.md`, `DEEP-REVIEW.md` section 2 |
| **Markets** | The assets and pairs, epochs, parameters, how markets are opened | `registry.json`, `ARCHITECTURE.md` |
| **Liquidity pool** | Who can provide liquidity, how funding and results work, risks | `TREASURY-POOL.md` |
| **Trust and security** | What the admin and keeper can and cannot do; findings and status | `TRUST-MODEL.md`, `SECURITY-REVIEW.md`, `GAPS.md` |
| **Verify it yourself** | The commands that check the deployment, with the output we recorded | `FOR-JUDGES.md`, `devnet-evidence.md`, `keeper/src/audit.ts` |
| **Risks and limits** | What is not solved: said plainly | `GAPS.md`, `DEEP-REVIEW.md` section 7 |
| **FAQ and glossary** | Why a position can lose its whole stake; what "no liquidation" means; what a void is; what the test USDC is | New, short |
| **Reference** | Program address, instructions, errors, quote views, the API routes | `QUOTE-VIEWS.md`, the IDL |

"Verify it yourself" is where proof appears for a reader who arrives through the docs; the proof itself stays in the repository.

## 4. What this needs from the build

| Need | State |
| --- | --- |
| Hosting for the app (landing, app, docs in one deployment) | Needs an account only the owner has |
| Wallet connect, test USDC, trade, claim | Built and tested end to end with a Phantom-compatible provider and a devnet key; not yet tried with the real extension |
| Market discovery grid, portfolio, liquidity screen, wallet bar | Not built; the data routes exist (`/api/live`, `/api/positions`, pool reads) |
| Landing page and docs section | Not built |
| Keeper on a schedule so markets always exist | Built and tested; the scheduler needs the owner's repository and secrets |
| Error and empty states | Partly built (no-market, stale price, cancelled); the rest listed above |
