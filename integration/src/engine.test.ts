// Tests of the app's pricing engine (exact integer port of the program) and the perp-style mapping. No chain needed.
import { quote, windowMove, lagFromPrices, exitQuote, unitsForStake, SC, nodePrice, MarketState, contrib, GRID, displacementSq, effectiveSigma } from "../../app/src/lib/engine/quote.js";
import { perpToRange, perpSummary, leverageRange } from "../../app/src/lib/engine/perp.js";
import { KERNELS } from "../../app/src/lib/engine/kernels.js";
import { parseHelius, medianNonZero } from "../../app/src/lib/feeParse.js";
import { regionProbs, modelBars, chanceOfProfit, admission, largestStake, levelLadder } from "../../app/src/lib/engine/insight.js";
import { check, summary } from "./util.js";

const spot = 100n * SC;
const m: MarketState = { gridLo: 60n * SC, gridHi: 140n * SC, sigma: 50_000_000_000n, refPrice: spot, openTs: 1_000n, expiryTs: 87_400n, table: KERNELS[0], smax: 10n ** 15n, liab: Array(GRID).fill(0n) };
const cfg = { baseFeeBps: 150n, surchargeMaxBps: 300n, lagKBps: 0n, windowSecs: 0n };
const vault = 5_000_000_000n, now = 1_100n;

console.log("perp-style mapping");
const lr = leverageRange(m.gridLo, m.gridHi, spot);
console.log(`  this epoch offers ${lr.min.toFixed(2)}x to ${lr.max.toFixed(1)}x (grid is +/-40% here, steps of 1.25%)`);
check("leverage range: minimum is spot / grid room (2.5x for a +/-40% grid)", Math.abs(lr.min - 2.5) < 0.01);
check("leverage range: maximum is 2 / (4 steps) = 40x", Math.abs(lr.max - 40) < 0.01);
const below = perpToRange(m.gridLo, m.gridHi, spot, 2);
check("2x is below this epoch's range: the mapping reports it was clamped to the grid edge", below.clamped && Math.abs(below.leverage - 2.5) < 0.01, `effective ${below.leverage}x`);
for (const L of [3, 5, 8, 10]) {
  const v = perpToRange(m.gridLo, m.gridHi, spot, L);
  check(`${L}x: inside the epoch's range, not clamped`, !v.clamped);
  const fl = Number(v.floor) / 1e12, cp = Number(v.cap) / 1e12;
  check(`${L}x: floor and cap are near spot*(1 -/+ 1/L)`, Math.abs(fl - (100 - 100 / L)) <= 1.3 && Math.abs(cp - (100 + 100 / L)) <= 1.3, `floor ${fl} cap ${cp} effective ${v.leverage.toFixed(2)}x`);
  check(`${L}x: effective leverage within 20% of requested`, Math.abs(v.leverage - L) / L < 0.2);
}
const tooHigh = perpToRange(m.gridLo, m.gridHi, spot, 80);
check("80x asks for a range narrower than 4 steps: it is widened to the minimum width", tooHigh.ib - tooHigh.ia === 4 && tooHigh.snapped);

console.log("\nquotes");
const v5 = perpToRange(m.gridLo, m.gridHi, spot, 5);
const stake = 100_000_000n; // 100 USDC
for (const short of [false, true]) {
  const u = unitsForStake(m, cfg, spot, now, vault, v5.ia, v5.ib, short, stake);
  const q = quote(m, cfg, spot, now, vault, v5.ia, v5.ib, u, short);
  check(`${short ? "short" : "long"} 5x: the units found cost no more than the stake, within 0.001%`, q.ok && q.premium <= stake && stake - q.premium <= stake / 100_000n, `units ${Number(u) / 1e6} premium ${Number(q.premium) / 1e6}`);
  const s = perpSummary(spot, v5, u, q.premium, short);
  check(`${short ? "short" : "long"} 5x: max loss equals the stake`, s.maxLoss === q.premium);
  check(`${short ? "short" : "long"} 5x: max payout is about 2x the stake (range centred on the price)`, Number(s.maxPayout) / Number(q.premium) > 1.8 && Number(s.maxPayout) / Number(q.premium) < 2.2, `${(Number(s.maxPayout) / Number(q.premium)).toFixed(2)}x`);
  check(`${short ? "short" : "long"} 5x: effective leverage near 5`, Math.abs(s.effectiveLeverage - 5) < 1.2, `${s.effectiveLeverage.toFixed(2)}x`);
  const be = Number(s.breakEven) / 1e12; check(`${short ? "short" : "long"} 5x: break-even is on the profitable side of the price`, short ? be < 100 && be > Number(v5.floor) / 1e12 : be > 100 && be < Number(v5.cap) / 1e12, `break-even ${be.toFixed(2)}`);
}
const ql = quote(m, cfg, spot, now, vault, v5.ia, v5.ib, 100_000_000n, false), qs = quote(m, cfg, spot, now, vault, v5.ia, v5.ib, 100_000_000n, true);
check("long fair + short fair = payout (p + (1-p) = 1)", Math.abs(Number(ql.fair + qs.fair) - 100_000_000) <= 2);
check("a trade outside the entry window is refused", !quote(m, cfg, spot, m.expiryTs + 1n, vault, v5.ia, v5.ib, 100_000_000n, false).ok);
check("a position below 1 USDC is refused", quote(m, cfg, spot, now, vault, v5.ia, v5.ib, 999_999n, false).reason === "TooSmall");
check("far out of the money is refused (payout above 4x)", quote(m, cfg, spot, now, vault, 58, 64, 100_000_000n, false).reason === "PayoutCap");
const half = { ...m }; const late = quote(half, cfg, spot, 44_000n, vault, v5.ia, v5.ib, 100_000_000n, false);
check("later in the epoch the narrower remaining horizon makes an ATM range cost about the same", late.ok && Math.abs(Number(late.pLong - ql.pLong)) < Number(SC) * 0.2);
const crowded = { ...m, liab: Array.from({ length: GRID }, (_, k) => contrib(v5.ia, v5.ib, 4_000_000_000n, false, k)) };
const qc = quote(crowded, cfg, spot, now, vault, v5.ia, v5.ib, 100_000_000n, false);
check("a crowded book raises the fee (utilisation surcharge)", qc.feeBps > ql.feeBps, `${ql.feeBps} bps -> ${qc.feeBps} bps`);
console.log("\npriority fee parsing");
check("Helius's documented answer is read as micro-lamports per compute unit", parseHelius('{"jsonrpc":"2.0","result":{"priorityFeeEstimate":120000.0},"id":1}') === 120000);
check("a Helius error (method not found on devnet) is not a fee", parseHelius('{"jsonrpc":"2.0","error":{"code":-32601,"message":"Method not found"},"id":1}') === null);
check("a malformed answer is not a fee", parseHelius("not json") === null && parseHelius('{"result":{"priorityFeeEstimate":"x"}}') === null);
check("the standard answer is the median of the non-zero fees", medianNonZero('{"result":[{"prioritizationFee":0},{"prioritizationFee":5},{"prioritizationFee":1},{"prioritizationFee":9}]}') === 5);
check("all-zero recent fees give zero (the caller applies its floor)", medianNonZero('{"result":[{"prioritizationFee":0},{"prioritizationFee":0}]}') === 0);

console.log("\nvolatility updated by the move so far: the program's vectors, pinned in programs/wickless/tests/logic.rs");
for (const [sigma, spot, ref, e, d2, eff] of [
  [50_000_000_000n, 90_000_000_000_000n, 100_000_000_000_000n, 500_000_000_000n, 11_080_332_409n, 86_111_359_320n],
  [30_000_000_000n, 102_000_000_000_000n, 100_000_000_000_000n, 250_000_000_000n, 392_118_419n, 31_361_747_543n],
  [80_000_000_000n, 61_000_000_000_000n, 71_828_600_000_000n, 400_000_000_000n, 26_584_067_062n, 135_690_948_596n],
  [10_000_000_000n, 100_100_000_000_000n, 100_000_000_000_000n, 750_000_000_000n, 999_000n, 10_000_000_000n],
  [120_000_000_000n, 51_974_105_681_000n, 59_386_410_000_000n, 10_000_000_000n, 17_721_643_971n, 152_278_764_064n],
] as bigint[][]) {
  const d = displacementSq(spot, ref);
  check(`move ${Number(spot) / Number(ref) * 100 - 100 > 0 ? "+" : ""}${(Number(spot) / Number(ref) * 100 - 100).toFixed(1)}%, elapsed ${Number(e) / 1e10}%: squared move and effective volatility equal the program's`, d === d2 && effectiveSigma(sigma, d, e) === eff, `${d} ${effectiveSigma(sigma, d, e)}`);
}

console.log("\nregistry: the one list of assets and pairs the app, keeper and setup all read");
{
  const { readFileSync } = await import("node:fs");
  const reg = JSON.parse(readFileSync(new URL("../../app/src/lib/registry.json", import.meta.url), "utf8"));
  const gen = readFileSync(new URL("../../tools/gen_ts_kernels.py", import.meta.url), "utf8");
  const names: string[] = [...(/names = \[([^\]]*)\]/.exec(gen)![1].matchAll(/'([A-Z0-9_]+)'/g))].map((x) => x[1]);
  check("every table id in the registry exists in the generated tables", Object.values<any>({ ...reg.assets, ...reg.pairs }).every((x) => x.firstTable + 1 < KERNELS.length));
  for (const [k, a] of Object.entries<any>(reg.assets)) check(`${k}: has a feed, and its tables are ${k}_4H / ${k}_24H / ${k}_3D`, !!reg.feeds[k] && names[a.firstTable] === `${k}_4H` && names[a.firstTable + 1] === `${k}_24H` && names[a.firstTable + 2] === `${k}_3D`);
  for (const [k, p] of Object.entries<any>(reg.pairs)) {
    check(`${k}: both legs are listed assets with feeds, and the symbol fits the 8 byte on-chain field`, !!reg.assets[p.a] && !!reg.assets[p.b] && !!reg.feeds[p.a] && !!reg.feeds[p.b] && p.a !== p.b && k.length <= 8);
    check(`${k}: its tables are ${p.a}_${p.b}_4H and ${p.a}_${p.b}_24H`, names[p.firstTable] === `${p.a}_${p.b}_4H` && names[p.firstTable + 1] === `${p.a}_${p.b}_24H`);
    check(`${k}: the symbol is the two legs joined`, k === p.a + p.b);
  }
  check("no two registry entries share a feed id", new Set(Object.values(reg.feeds)).size === Object.keys(reg.feeds).length);
}


console.log("\nlatency charge and early exit");
{ // the same figures as the program's unit tests: 4h market, 2% sd on a price of 100, 20 s window
  const sp = 100n * SC;
  const mv = Number(windowMove(sp, 20_000_000_000n, 14_400n, 20n)) / 1e12;
  check("the window move is the horizon move times sqrt(window / duration)", Math.abs(mv - 0.07454) < 0.0002, `${mv}`);
  check("the latency charge is zero when switched off", lagFromPrices(100_000_000n, SC / 2n, SC, 0n, 0n) === 0n);
  check("the charge is k times the average absolute price change, rounded up", lagFromPrices(100_000_000n, 500_000_000_000n, 520_000_000_000n, 490_000_000_000n, 10_000n) === 1_500_000n);
  const q0 = quote(m, cfg, spot, now, vault, 24, 40, 40_000_000n, false);
  const q1 = quote(m, { ...cfg, lagKBps: 10_000n, windowSecs: 20n }, spot, now, vault, 24, 40, 40_000_000n, false);
  check("turning the charge on raises the premium by exactly the charge", q1.ok && q1.premium - q0.premium === q1.lag && q1.lag > 0n);
  const ms = { ...m, settleWindowSecs: 600n };
  const e = exitQuote(ms, { ...cfg, lagKBps: 10_000n, windowSecs: 20n }, spot, now, vault, { kind: "range", ia: 24, ib: 40 }, 40_000_000n, false);
  // the book here is empty, so the exit is refused as arithmetic (nothing to remove): the engine says so instead of paying
  check("an exit from a book that does not hold the position is refused", !e.ok && e.reason === "Overflow");
  const book = { ...ms, liab: Array.from({ length: GRID }, (_, k) => contrib(24, 40, 40_000_000n, false, k)) };
  const e2 = exitQuote(book, { ...cfg, lagKBps: 10_000n, windowSecs: 20n }, spot, now, vault, { kind: "range", ia: 24, ib: 40 }, 40_000_000n, false);
  check("an exit pays less than the entry premium", e2.ok && e2.payout < q1.premium, `${e2.payout} < ${q1.premium}`);
  check("the exit pays the model value less fee and latency charge", e2.ok && e2.payout === e2.fair - e2.fee - e2.lag);
  const late = exitQuote(book, cfg, spot, 1_000n + 87_400n - 599n, vault, { kind: "range", ia: 24, ib: 40 }, 40_000_000n, false);
  check("an exit inside the settlement window is refused", !late.ok && late.reason === "ExitClosed");
}

console.log("insight: model bars, chance of profit, levels, largest stake");
{
  const now0 = 1_100n, big = 50_000_000_000n, smallVault = 60_000_000n;
  const rp = regionProbs(m, spot, now0); const sum = rp.reduce((a, b) => a + b, 0);
  check("region probabilities sum to 1", Math.abs(sum - 1) < 1e-6, `sum ${sum}`);
  const mb = modelBars(m, spot, now0); const peak = mb.indexOf(Math.max(...mb));
  check("the model's tallest bar sits near the spot (the middle of the grid)", Math.abs(peak - 32) <= 3, `peak at node ${peak}`);
  const up = { kind: "range" as const, ia: 30, ib: 38 }, atm = { kind: "range" as const, ia: 28, ib: 36 };
  const stake = 25_000_000n;
  const uUp = unitsForStake(m, cfg, spot, now0, big, up.ia, up.ib, false, stake), uAtm = unitsForStake(m, cfg, spot, now0, big, atm.ia, atm.ib, false, stake);
  const qUp = quote(m, cfg, spot, now0, big, up.ia, up.ib, uUp, false), qAtm = quote(m, cfg, spot, now0, big, atm.ia, atm.ib, uAtm, false);
  const cUp = chanceOfProfit(m, spot, now0, up, uUp, false, qUp.premium), cAtm = chanceOfProfit(m, spot, now0, atm, uAtm, false, qAtm.premium);
  check("a ramp above the price is less likely to profit than one at the price", cUp < cAtm, `far ${cUp.toFixed(3)} near ${cAtm.toFixed(3)}`);
  check("chance of profit is a probability and a deep ramp pays more per dollar than a near one", cUp > 0 && cAtm < 1 && uUp > uAtm, `multiples ${Number(uUp) / Number(stake)} vs ${Number(uAtm) / Number(stake)}`);
  const huge = admission(m, cfg, spot, now0, smallVault, atm, 4_000_000_000n, false);
  check("a payout the vault cannot cover is refused for collateral or the payout cap", !huge.ok, huge.ok ? "accepted" : huge.reason);
  const ok1 = admission(m, cfg, spot, now0, big, atm, uAtm, false);
  check("the normal size is accepted", ok1.ok);
  const ls = largestStake(m, cfg, spot, now0, smallVault, atm, false, 1_000_000_000n), lb = largestStake(m, cfg, spot, now0, big, atm, false, 1_000_000_000n);
  check("a bigger vault takes a bigger stake", lb.stake >= ls.stake, `small vault ${Number(ls.stake) / 1e6}, big vault ${Number(lb.stake) / 1e6}`);
  if (ls.stake > 0n) { const u = unitsForStake(m, cfg, spot, now0, smallVault, atm.ia, atm.ib, false, ls.stake); check("the largest stake is accepted by the program's rules", admission(m, cfg, spot, now0, smallVault, atm, u, false).ok); }
  const lad = levelLadder(m, cfg, spot, now0, big, false, stake);
  check("the ladder offers up to five levels", lad.length >= 3 && lad.length <= 5, `${lad.length} levels`);
  check("every level is one the program accepts", lad.every((l) => admission(m, cfg, spot, now0, big, { kind: "range", ia: l.ia, ib: l.ib }, l.units, false).ok));
  check("levels never promise more than 4x", lad.every((l) => l.multiple <= 4.0001), lad.map((l) => l.multiple.toFixed(2)).join(" "));
  check("levels are ordered by price and the multiple rises with the level", lad.every((l, i) => i === 0 || (l.ia > lad[i - 1].ia && l.multiple >= lad[i - 1].multiple - 0.05)), lad.map((l) => `${l.ia}:${l.multiple.toFixed(2)}`).join(" "));
}

process.exit(summary() ? 0 : 1);
