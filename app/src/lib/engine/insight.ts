// What the front end shows beyond a single price: the model's distribution (the grey bars), the chance a position ends in profit, the five levels of the
// Default view, and the largest size a market will take. Everything is computed from the same table, sigma and book the program prices from, with the
// program's own admission rules (payout cap, collateral, slope cap), so a size shown as accepted is one the program accepts.
import { GRID, INTERVALS, MarketState, FeeConfig, Spec, SC, contribAt, displacementSq, effectiveSigma, isqrt, nodePrice, probAboveSc, quoteSpec, slopeCap, unitsForStakeSpec } from "./quote.js";

/** The price scale the table is stretched by at this moment (the same expression open_position uses). */
export function priceScale(m: MarketState, spot: bigint, now: bigint): bigint {
  const remSc = ((m.expiryTs - now) * SC) / (m.expiryTs - m.openTs); const sqrtSc = isqrt(remSc * SC);
  const sigmaEff = effectiveSigma(m.sigma, displacementSq(spot, m.refPrice), ((now - m.openTs) * SC) / (m.expiryTs - m.openTs));
  return (((spot * sigmaEff) / SC) * sqrtSc) / SC;
}

/** Probability that the final price lands in each of the 65 regions of the payoff grid: region j pays g[j] (below the first edge j = 0, above the last j = 64). They sum to 1. */
export function regionProbs(m: MarketState, spot: bigint, now: bigint): number[] {
  const s = priceScale(m, spot, now); if (s <= 0n) return Array(GRID).fill(1 / GRID);
  const edge0 = m.gridLo + (m.gridHi - m.gridLo) / 128n, d0 = ((spot - edge0) * SC) / s, delta = ((m.gridHi - m.gridLo) * SC) / (BigInt(INTERVALS) * s);
  const above: number[] = []; for (let k = 0; k < INTERVALS; k++) above.push(Number(probAboveSc(m.table, d0 - delta * BigInt(k))) / Number(SC));
  const out: number[] = []; for (let j = 0; j < GRID; j++) { const hi = j === 0 ? 1 : above[j - 1], lo = j === INTERVALS ? 0 : above[j]; out.push(Math.max(0, hi - lo)); }
  return out;
}

/** The grey bars: the region probabilities scaled so the tallest is 1, one per grid node. */
export function modelBars(m: MarketState, spot: bigint, now: bigint): number[] { const p = regionProbs(m, spot, now), mx = Math.max(...p) || 1; return p.map((x) => x / mx); }

/** Chance the final price pays more than the position cost (the model's estimate, not a promise). */
export function chanceOfProfit(m: MarketState, spot: bigint, now: bigint, spec: Spec, units: bigint, short: boolean, cost: bigint): number {
  const p = regionProbs(m, spot, now); let acc = 0; for (let j = 0; j < GRID; j++) if (contribAt(spec, units, short, j) > cost) acc += p[j]; return Math.min(1, acc);
}

/** What the program would refuse and why, beyond the price checks in quoteSpec: collateral and the slope cap. null when the size is accepted. */
export function admission(m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vault: bigint, spec: Spec, units: bigint, short: boolean): { ok: true; premium: bigint } | { ok: false; reason: string } {
  const q = quoteSpec(m, cfg, spot, now, vault, spec, units, short); if (!q.ok) return { ok: false, reason: q.reason ?? "Refused" };
  const cap = slopeCap(m.smax, m.gridLo, m.gridHi, m.refPrice); let prev = 0n;
  for (let k = 0; k < GRID; k++) { const v = m.liab[k] + contribAt(spec, units, short, k); if (k > 0 && (v > prev ? v - prev : prev - v) > cap) return { ok: false, reason: "SlopeCap" }; prev = v; }
  if (vault + q.premium < q.worst) return { ok: false, reason: "Collateral" };
  return { ok: true, premium: q.premium };
}

/** The largest amount a person can pay for this position: bisection on the stake with the program's admission rules, up to `cap` (micro-USDC). 0n when even the smallest size is refused. */
export function largestStake(m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vault: bigint, spec: Spec, short: boolean, cap = 1_000_000_000n): { stake: bigint; reason?: string } {
  const fits = (stake: bigint) => { const u = unitsForStakeSpec(m, cfg, spot, now, vault, spec, short, stake); if (u <= 0n) return false; return admission(m, cfg, spot, now, vault, spec, u, short).ok; };
  const min = 1_000_000n; if (!fits(min)) { const u = unitsForStakeSpec(m, cfg, spot, now, vault, spec, short, min); return { stake: 0n, reason: u > 0n ? (admission(m, cfg, spot, now, vault, spec, u, short) as any).reason : "TooSmall" }; }
  if (fits(cap)) return { stake: cap };
  let lo = min, hi = cap; while (hi - lo > 10_000n) { const mid = (lo + hi) / 2n; if (fits(mid)) lo = mid; else hi = mid; } return { stake: lo };
}

export interface Level { ia: number; ib: number; node: bigint; multiple: number; premium: bigint; units: bigint; chance: number }
/** The levels of the Default view: ramps of a fixed width starting at each grid node, kept where the program accepts the stake, then the ones whose
 *  maximum payout is nearest each target multiple of the stake (1.4x to 3.9x by default). Longs pay more the higher the price, shorts the lower. */
export function levelLadder(m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vault: bigint, short: boolean, stake: bigint, targets = [1.4, 1.9, 2.5, 3.2, 3.9], width = 8): Level[] {
  const all: Level[] = [];
  for (let ia = 0; ia + width <= INTERVALS; ia++) {
    const spec: Spec = { kind: "range", ia, ib: ia + width }, units = unitsForStakeSpec(m, cfg, spot, now, vault, spec, short, stake); if (units <= 0n) continue;
    const a = admission(m, cfg, spot, now, vault, spec, units, short); if (!a.ok) continue;
    all.push({ ia, ib: ia + width, node: nodePrice(m.gridLo, m.gridHi, short ? ia + width : ia), multiple: Number(units) / Number(stake), premium: a.premium, units, chance: chanceOfProfit(m, spot, now, spec, units, short, a.premium) });
  }
  const picked: Level[] = []; for (const t of targets) { let best: Level | null = null; for (const l of all) if (!picked.includes(l) && (!best || Math.abs(l.multiple - t) < Math.abs(best.multiple - t))) best = l; if (best) picked.push(best); }
  return picked.sort((x, y) => x.ia - y.ia);
}
