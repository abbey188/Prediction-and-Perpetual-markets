// Model helpers for the trade screen. Everything is computed from live data and the program's own kernels.
import { KERNELS } from "./engine/kernels";
import { SC, GRID, INTERVALS, MarketState, loss, nodePrice, isqrt } from "./engine/quote";
import { EPOCHS, EpochKey, FEE_ADJ_BPS, kernelFor } from "./assets";

const fx = (x: number) => BigInt(Math.round(x * 1e12));
export const toNum = (x: bigint) => Number(x) / 1e12;

/** The market a keeper would open now: grid of +/-4 sd of the epoch around the live price, empty book. A preview until markets exist on-chain. */
export function previewMarket(symbol: string, spot: number, hourlyVol: number, epoch: EpochKey, openTs: bigint, expiryTs: bigint): MarketState {
  const sigma = hourlyVol * Math.sqrt(EPOCHS[epoch].hours); // sd of the epoch return as a fraction
  const sig = fx(sigma), ref = fx(spot), half = (ref * sig * 4n) / SC;
  let lo = ref - half; const floor = ref / 20n; if (lo < floor) lo = floor;
  return { gridLo: lo, gridHi: ref + half, sigma: sig, refPrice: ref, openTs, expiryTs, kernelId: kernelFor(symbol, epoch), smax: 10n ** 15n, liab: Array(GRID).fill(0n), longAdjBps: BigInt(FEE_ADJ_BPS[symbol][epoch]), shortAdjBps: BigInt(FEE_ADJ_BPS[symbol][epoch]) };
}

/** P(price ends above K): the derivative of the loss function, L'(d) at d = (m - K) / s. */
export function probAbove(kernelId: number, m: bigint, s: bigint, k: bigint): number {
  const t = KERNELS[kernelId]; const d = ((m - k) * SC) / s;
  const dm = 8n * SC; if (d <= -dm) return 0; if (d >= dm) return 1;
  const i = Number(((d + dm) * 2048n) / (2n * dm)); const j = Math.min(i, 2047);
  return Math.min(1, Math.max(0, Number(t[j + 1] - t[j]) / 1e12 * 128));
}

/** Model weight of each of the 65 grid nodes at a horizon scaled by `frac` (0..1] of the epoch: probability mass in the cell around the node. */
export function nodeWeights(m: MarketState, spot: bigint, frac: number): number[] {
  const s = (((spot * m.sigma) / SC) * BigInt(Math.round(Math.sqrt(frac) * 1e6))) / 1_000_000n;
  if (s <= 0n) return Array(GRID).fill(0);
  const step = (m.gridHi - m.gridLo) / BigInt(INTERVALS);
  return Array.from({ length: GRID }, (_, k) => { const x = nodePrice(m.gridLo, m.gridHi, k); return Math.max(0, probAbove(m.kernelId, spot, s, x - step / 2n) - probAbove(m.kernelId, spot, s, x + step / 2n)); });
}
export { loss, isqrt };
