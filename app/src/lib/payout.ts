// What a position pays at a settlement price: the same arithmetic as the program, so the app can show the payout before claiming.
import { SC } from "@/lib/engine/quote";
const nodePrice = (lo: bigint, hi: bigint, k: number) => lo + ((hi - lo) * BigInt(k)) / 64n;
export function payoutOf(p: { kind: number; ia: number; ib: number; short: boolean; units: string; shape: number[]; gridLo: string; gridHi: string }, x: bigint): bigint {
  const lo = BigInt(p.gridLo), hi = BigInt(p.gridHi), units = BigInt(p.units);
  if (p.kind === 0) {
    const a = nodePrice(lo, hi, p.ia), b = nodePrice(lo, hi, p.ib); let f = x <= a ? 0n : x >= b ? SC : ((x - a) * SC) / (b - a); if (p.short) f = SC - f; return (units * f) / SC;
  }
  let gx: bigint;
  if (x <= lo) gx = BigInt(p.shape[0]) * SC; else if (x >= hi) gx = BigInt(p.shape[64]) * SC;
  else { const step = (hi - lo) / 64n; let k = Number((x - lo) / step); if (k > 63) k = 63; const xa = nodePrice(lo, hi, k), xb = nodePrice(lo, hi, k + 1); const ga = BigInt(p.shape[k]), gb = BigInt(p.shape[k + 1]); gx = ga * SC + ((gb - ga) * SC * (x - xa)) / (xb - xa); if (gx < 0n) gx = 0n; if (gx > 255n * SC) gx = 255n * SC; }
  return (units * (p.short ? 255n * SC - gx : gx)) / (255n * SC);
}
