// Exact integer port of the program's calibrator (programs/wickless/src/math.rs): record an outcome, rebuild a pricing table from the histogram.
import { SC } from "./quote";
export const BINS = 256;
export const OUTCOME_WEIGHT = 1n << 20n;
export const KERNEL_LEN = 2049;
export const standardisedOutcome = (settle: bigint, reference: bigint, sigma: bigint): bigint => ((((settle - reference) * SC) / (reference || 1n)) * SC) / (sigma || 1n);
export function outcomeBin(z: bigint): number { const b = (z + 8n * SC) / (SC / 16n); return Number(b < 0n ? 0n : b > BigInt(BINS - 1) ? BigInt(BINS - 1) : b); }
/** The online bins after one more recorded outcome: everything decays a little, then the new outcome's bin gains one unit of weight. */
export function updateBins(bins: bigint[], decayPpm: bigint, bin: number): bigint[] { const o = bins.map((x) => (x * decayPpm) / 1_000_000n); o[bin] += OUTCOME_WEIGHT; return o; }
const isqrt = (n: bigint): bigint => { if (n === 0n) return 0n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; };
export function rebuildTable(prior: bigint[], bins: bigint[], anchorPpm: bigint): { table: bigint[]; stdMilli: bigint } {
  const sum = (a: bigint[]) => a.reduce((s, x) => s + x, 0n); const wp = sum(prior), wo = sum(bins);
  if (wp === 0n || wo === 0n) throw new Error("empty histogram");
  const rp = (1n << 100n) / wp, ro = (1n << 100n) / wo, a = anchorPpm, b = 1_000_000n - anchorPpm;
  const p: bigint[] = []; let t0 = 0n;
  for (let i = 0; i < BINS; i++) { const pp = (prior[i] * rp) >> 60n, po = (bins[i] * ro) >> 60n; const v = (pp * a + po * b) / 1_000_000n; p.push(v); t0 += v; }
  const rt = (1n << 102n) / (t0 || 1n); for (let i = 0; i < BINS; i++) p[i] = (p[i] * rt) >> 62n;
  const centre = (i: number) => -8n * SC + (2n * BigInt(i) + 1n) * (SC / 32n);
  let m = 0n; for (let i = 0; i < BINS; i++) m += p[i] * centre(i); const mu = m >> 40n;
  let j = BINS, s0 = 0n, s1 = 0n; const table: bigint[] = [];
  for (let k = 0; k < KERNEL_LEN; k++) {
    const d = -8n * SC + BigInt(k) * (SC / 128n);
    while (j > 0 && centre(j - 1) - mu > -d) { j--; s0 += p[j]; s1 += p[j] * (centre(j) - mu); }
    const v = (s1 + d * s0) >> 40n; table.push(v < 0n ? 0n : v);
  }
  let v2 = 0n; for (let i = 0; i < BINS; i++) { const c = centre(i) - mu; v2 += p[i] * c * c; }
  return { table, stdMilli: isqrt(v2 >> 40n) / 1_000_000_000n };
}
