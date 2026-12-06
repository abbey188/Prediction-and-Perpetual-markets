// Tests of the pure view logic behind the hooks (app/src/lib/tradeView.ts): faucet timing, the live end of the chart, prices of pairs, what the panel shows at an amount,
// the Default view's levels, and a position's worth. Synthetic data on the engine's own test market; no chain or browser.
import { faucetStatus, withLivePrice, spotOf, priceAge, tradeView, levelsFor, positionPhase, positionValue, isOpenForEntry } from "../../app/src/lib/tradeView.js";
import { KERNELS } from "../../app/src/lib/engine/kernels.js";
import { SC, quote, unitsForStake, exitQuote, feeConfig, paramsFrom, contribAt } from "../../app/src/lib/engine/quote.js";
import { toMarketState } from "../../app/src/lib/marketState.js";
import { check, summary } from "./util.js";

const now = 1_100, S = (x: number) => (BigInt(Math.round(x * 1e6)) * SC / 1_000_000n).toString();
const lm: any = { key: "M", id: "1", state: 0, kind: 0, feedA: "aa", feedB: "bb", kernel: "K", openTs: "1000", entryCloseTs: "80000", expiryTs: "87400", refPrice: S(100), sigma: "50000000000", gridLo: S(60), gridHi: S(140), settlementPrice: "0", smax: "1000000000000000", owed: "0", longAdjBps: 0, shortAdjBps: 0, nSlots: 5, slotMask: 0, nSamples: 0, liab: Array(65).fill("0"), vault: "5000000000", maxAgeSecs: 30, settleWindowSecs: 600 };
const live: any = { serverTime: now, config: { baseFeeBps: 150, surchargeMaxBps: 300, invKBps: 0, maxAgeSecs: 30, lagKBps: 0, oracleMaxAgeSecs: 0, exitFeeBps: 0, exitEnabled: true, paused: false, usdcMint: "" }, markets: [lm], prices: { aa: { price: S(100), publishTime: now - 7 }, bb: { price: S(50), publishTime: now - 3 } } };
const table = KERNELS[0], atm = { kind: "range" as const, ia: 28, ib: 36 }, stake = 25_000_000n;

console.log("faucet");
check("never claimed: can claim", faucetStatus(null, 1_000).canClaim && faucetStatus(null, 1_000).nextClaimAt === null);
check("claimed an hour ago: 5 hours left", (() => { const f = faucetStatus(1_000, 1_000 + 3_600); return !f.canClaim && f.secondsLeft === 5 * 3_600; })());
check("claimed six hours ago: can claim again", faucetStatus(1_000, 1_000 + 6 * 3_600).canClaim);

console.log("the chart's live end");
{
  const a = withLivePrice([100, 400], [10, 11], 450, 12, 300); check("inside the open candle: replaces the last point", a.t.length === 2 && a.t[1] === 450 && a.p[1] === 12);
  const b = withLivePrice([100, 400], [10, 11], 900, 12, 300); check("after it: appends", b.t.length === 3 && b.p[2] === 12);
  check("no price or no history: unchanged", withLivePrice([], [], 1, 1, 300).t.length === 0 && withLivePrice([1], [1], 5, 0, 300).p[0] === 1);
}

console.log("prices");
check("a single asset's price is its feed", spotOf(lm, live.prices) === BigInt(S(100)));
check("a pair's price is the ratio of its two feeds", spotOf({ ...lm, kind: 1 }, live.prices) === BigInt(S(2)));
check("a missing feed is no price", spotOf({ ...lm, feedA: "zz" }, live.prices) === null);
check("price age is the oldest of the two feeds", priceAge({ ...lm, kind: 1 }, live.prices, now) === 7);
check("a market is open for entry inside its entry window only", isOpenForEntry(lm, now) && !isOpenForEntry(lm, 90_000) && !isOpenForEntry({ ...lm, state: 1 }, now));

console.log("the panel at an amount");
const tv = tradeView(live, lm, table, atm, false, stake, now);
check("an ordinary amount is accepted", tv.ok && tv.refusal === null && tv.units > 0n);
const ms = toMarketState(lm, table), cfg = feeConfig(live.config, paramsFrom(live.config), 30n);
check("the premium equals the engine's quote for the same units", tv.premium === quote(ms, cfg, BigInt(S(100)), BigInt(now), 5_000_000_000n, 28, 36, tv.units, false).premium);
check("the cost never exceeds the amount typed", tv.premium <= stake);
check("fee plus lag is part of the premium, and the premium is above the fair price", tv.premium >= tv.fair && tv.fee >= 0n && tv.lag >= 0n);
check("the multiple is the most it can pay over the cost", Math.abs(tv.multiple - Number(tv.units) / Number(tv.premium)) < 1e-9 && tv.multiple > 1.5 && tv.multiple <= 4.0001, tv.multiple.toFixed(2));
check("the chance of profit is a probability", tv.chance > 0 && tv.chance < 1, tv.chance.toFixed(3));
check("closing right away is worth a little less than was paid", tv.closeValue !== null && tv.closeValue < tv.premium && tv.closeValue > tv.premium * 9n / 10n, `${Number(tv.closeValue) / 1e6} vs ${Number(tv.premium) / 1e6}`);
check("the largest stake is at least the amount accepted", tv.maxStake >= stake);
const big = tradeView(live, { ...lm, vault: "60000000" }, table, atm, false, 1_000_000_000n, now);
check("an amount the vault cannot cover is refused in plain words with the largest accepted amount", !big.ok && big.refusal !== null && /pool|size|later/i.test(big.refusal.message) && big.maxStake > 0n && big.maxStake < 1_000_000_000n, big.refusal?.title);
const closed = tradeView(live, { ...lm, entryCloseTs: "1000" }, table, atm, false, stake, now);
check("a market past its entry window says so", !closed.ok && closed.refusal?.title === "Closed for new positions");
const stale = tradeView({ ...live, prices: {} }, lm, table, atm, false, stake, now);
check("no price is the old-price message and nothing is quoted", !stale.ok && stale.refusal?.title === "The price was too old" && stale.units === 0n);
const far = tradeView(live, lm, table, { kind: "range", ia: 40, ib: 48 }, false, stake, now);
check("a level the program does not offer is refused in words", !far.ok && far.refusal?.title === "That level is not offered");

console.log("the Default view's levels");
const lv = levelsFor(live, lm, table, false, stake, now);
check("up to five levels, each accepted at that amount, none above 4x", lv.length >= 3 && lv.length <= 5 && lv.every((l) => l.multiple <= 4.0001 && l.premium <= stake));
check("a closed market offers none", levelsFor(live, { ...lm, state: 1 }, table, false, stake, now).length === 0);

console.log("positions");
const units = unitsForStake(ms, cfg, BigInt(S(100)), BigInt(now), 5_000_000_000n, 28, 36, false, stake);
// a real book contains the open position: its contribution is in the market's liabilities
const lmBook: any = { ...lm, liab: Array.from({ length: 65 }, (_, k) => contribAt({ kind: "range", ia: 28, ib: 36 }, units, false, k).toString()) };
const row: any = { key: "P", market: "M", marketState: 0, settlementPrice: "0", gridLo: lm.gridLo, gridHi: lm.gridHi, nonce: "1", kind: 0, ia: 28, ib: 36, short: false, claimed: false, units: units.toString(), premium: quote(ms, cfg, BigInt(S(100)), BigInt(now), 5_000_000_000n, 28, 36, units, false).premium.toString(), shape: [] };
check("phases: open, settling after expiry, settled, void", positionPhase(row, 87_400, now) === "open" && positionPhase(row, 87_400, 90_000) === "settling" && positionPhase({ ...row, marketState: 1 }, 87_400, 90_000) === "settled" && positionPhase({ ...row, marketState: 2 }, null, 1) === "void");
const pv = positionValue(live, row, lmBook, table, now);
const ex = exitQuote({ ...toMarketState(lmBook, table), settleWindowSecs: 600n }, cfg, BigInt(S(100)), BigInt(now), 5_000_000_000n, { kind: "range", ia: 28, ib: 36 }, units, false);
check("an open position's worth is the exit quote, and it can be closed", pv.phase === "open" && pv.canClose && pv.worth === ex.payout);
check("right after opening it is worth slightly less than paid: a small negative change", pv.change !== null && pv.change < 0 && pv.change > -0.12, `${((pv.change ?? 0) * 100).toFixed(1)}%`);
check("inside the settlement window it cannot be closed", !positionValue({ ...live, serverTime: 86_900 }, row, lmBook, table, 86_900).canClose);
check("exit switched off cannot be closed", !positionValue({ ...live, config: { ...live.config, exitEnabled: false } }, row, lmBook, table, now).canClose);
const settled = positionValue(live, { ...row, marketState: 1 }, lm, table, 90_000, 40_000_000n);
check("a settled position shows its payout and change", settled.phase === "settled" && settled.worth === 40_000_000n && settled.change !== null && settled.change > 0);
check("a voided position shows the premium back and no change", positionValue(live, { ...row, marketState: 2 }, lm, table, 90_000).change === 0);
check("no table yet: worth unknown, not a wrong number", positionValue(live, row, lmBook, null, now).worth === null);
process.exit(summary() ? 0 : 1);
