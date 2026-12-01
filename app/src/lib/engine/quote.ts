// Exact integer port of the program's pricing and admission arithmetic (programs/wickless/src/math.rs and open_position).
// Same formulas, same rounding, so a quote equals the premium the program charges for the same state.
import { KERNELS } from "./kernels";

export const SC = 1_000_000_000_000n;
export const GRID = 65;
export const INTERVALS = 64;
export const MIN_WIDTH = 4;
const DMAX = 8n, TABLE_N = 2048n;
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
export function isqrt(n: bigint): bigint { if (n === 0n) return 0n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; }

export function loss(t: bigint[], d: bigint): bigint {
  const dm = DMAX * SC;
  if (d <= -dm) return t[0];
  if (d >= dm) return t[2048] + (d - dm);
  const num = (d + dm) * TABLE_N, den = 2n * dm, idx = num / den, rem = num - idx * den;
  const lo = t[Number(idx)], hi = t[Number(idx) + 1];
  return lo + ((hi - lo) * rem) / den;
}
export function rangePrice(t: bigint[], m: bigint, s: bigint, a: bigint, b: bigint): bigint {
  const call = (k: bigint) => (s * loss(t, ((m - k) * SC) / s)) / SC;
  return ((call(a) - call(b)) * SC) / (b - a);
}
export const nodePrice = (lo: bigint, hi: bigint, k: number) => lo + ((hi - lo) * BigInt(k)) / 64n;
export function contrib(ia: number, ib: number, units: bigint, short: boolean, k: number): bigint {
  const den = BigInt(ib - ia), j = k <= ia ? 0n : k >= ib ? den : BigInt(k - ia);
  return short ? ceilDiv(units * (den - j), den) : ceilDiv(units * j, den);
}

export interface MarketState {
  gridLo: bigint; gridHi: bigint; sigma: bigint; refPrice: bigint; openTs: bigint; expiryTs: bigint; kernelId: number;
  smax: bigint; liab: bigint[]; longAdjBps?: bigint; shortAdjBps?: bigint;
}
export interface FeeConfig { baseFeeBps: bigint; surchargeMaxBps: bigint }
export interface Quote {
  ok: boolean; reason?: string; pLong: bigint; pSide: bigint; fair: bigint; feeBps: bigint; premium: bigint; worst: bigint;
}

/** What open_position would charge, given the market, the live spot (scaled 1e12), the clock, and the vault balance (micro-USDC). */
export function quote(m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vaultBalance: bigint, ia: number, ib: number, units: bigint, short: boolean): Quote {
  const fail = (reason: string): Quote => ({ ok: false, reason, pLong: 0n, pSide: 0n, fair: 0n, feeBps: 0n, premium: 0n, worst: 0n });
  if (!(ia < ib && ib <= INTERVALS && ib - ia >= MIN_WIDTH)) return fail("BadRange");
  if (units < 1_000_000n) return fail("TooSmall");
  if (now < m.openTs || now > m.expiryTs) return fail("NotOpen");
  const remSc = ((m.expiryTs - now) * SC) / (m.expiryTs - m.openTs);
  const sqrtSc = isqrt(remSc * SC);
  const sPrice = (((spot * m.sigma) / SC) * sqrtSc) / SC;
  if (sPrice <= 0n) return fail("BadParams");
  const t = KERNELS[m.kernelId];
  const a = nodePrice(m.gridLo, m.gridHi, ia), b = nodePrice(m.gridLo, m.gridHi, ib);
  const pLong = rangePrice(t, spot, sPrice, a, b);
  const pSide = short ? SC - pLong : pLong;
  if (pSide < SC / 4n || pSide > SC) return { ...fail("PayoutCap"), pLong, pSide };
  const fair = ceilDiv(pSide * units, SC);
  let worst = 0n;
  for (let k = 0; k < GRID; k++) { const v = m.liab[k] + contrib(ia, ib, units, short, k); if (v > worst) worst = v; }
  const utilBps = (() => { const u = (worst * 10_000n) / (vaultBalance + fair || 1n); return u > 10_000n ? 10_000n : u; })();
  const adj = short ? (m.shortAdjBps ?? 0n) : (m.longAdjBps ?? 0n);
  let feeBps = cfg.baseFeeBps + (cfg.surchargeMaxBps * utilBps * utilBps) / 100_000_000n + adj;
  if (feeBps < 0n) feeBps = 0n;
  const premium = fair + ceilDiv(fair * feeBps, 10_000n);
  return { ok: true, pLong, pSide, fair, feeBps, premium, worst };
}

/** Largest payout (units) whose all-in cost does not exceed the stake, found by bisection on the quote. */
export function unitsForStake(m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vault: bigint, ia: number, ib: number, short: boolean, stake: bigint): bigint {
  let lo = 1_000_000n, hi = stake * 4n + 1_000_000n; // price is at least 25% so units <= 4x stake
  const cost = (u: bigint) => { const q = quote(m, cfg, spot, now, vault, ia, ib, u, short); return q.ok ? q.premium : null; };
  if (cost(lo) === null || cost(lo)! > stake) return 0n;
  while (hi - lo > 1n) { const mid = (lo + hi) / 2n; const c = cost(mid); if (c !== null && c <= stake) lo = mid; else hi = mid; }
  return lo;
}
