// The trade screen's own state turned into program inputs: which payoff the person chose, where its handle sits on the grid, and the price at each grid node.
import { GRID, SC, Spec } from "./engine/quote";
import type { LiveMarket } from "./live";

export type ShapeKey = "higher" | "lower" | "near" | "far";
export const SHAPE_KEYS: ShapeKey[] = ["higher", "lower", "near", "far"];
export const SHAPE_LABEL: Record<ShapeKey, string> = { higher: "Higher", lower: "Lower", near: "Near here", far: "Far from here" };
export const RAMP = 8;   // width, in grid steps, of the ramp a Higher/Lower position pays over
const BELL = 4;          // width (one sd, in grid steps) of the Near/Far bell

export const isShapeKey = (s: string | null | undefined): s is ShapeKey => !!s && (SHAPE_KEYS as string[]).includes(s);
/** A scaled (1e12) price as a number. */
export const num = (x: bigint | string): number => Number(BigInt(x)) / Number(SC);
/** Price of grid node k (0 to 64) as a number. */
export const nodeNum = (m: Pick<LiveMarket, "gridLo" | "gridHi">, k: number): number => { const lo = num(m.gridLo), hi = num(m.gridHi); return lo + ((hi - lo) * k) / (GRID - 1); };
/** The grid node nearest a price, kept inside the grid. */
export const nodeAt = (m: Pick<LiveMarket, "gridLo" | "gridHi">, price: number): number => { const lo = num(m.gridLo), hi = num(m.gridHi); return Math.max(0, Math.min(GRID - 1, Math.round(((price - lo) / (hi - lo)) * (GRID - 1)))); };

const bell = (c: number) => Array.from({ length: GRID }, (_, k) => Math.round(255 * Math.exp(-((k - c) ** 2) / (2 * BELL * BELL))));
/** The position for a shape with its handle at grid node c. Short is true for Lower. */
export function specFor(shape: ShapeKey, c: number): { spec: Spec; short: boolean } {
  if (shape === "higher") { const ia = Math.max(0, Math.min(GRID - 1 - RAMP, c)); return { spec: { kind: "range", ia, ib: ia + RAMP }, short: false }; }
  if (shape === "lower") { const ib = Math.max(RAMP, Math.min(GRID - 1, c)); return { spec: { kind: "range", ia: ib - RAMP, ib }, short: true }; }
  const g = bell(c); return { spec: { kind: "shape", g: shape === "near" ? g : g.map((v) => 255 - v) }, short: false };
}
/** The handle position (grid node) a spec has, for drawing it. */
export function handleOf(spec: Spec, short: boolean): number { if (spec.kind === "range") return short ? spec.ib : spec.ia; let best = 0; spec.g.forEach((v, k) => { if (v > spec.g[best]) best = k; }); return best; }
/** The share of its maximum a spec pays when the price ends at grid node k, 0 to 1. */
export function payShare(spec: Spec, short: boolean, k: number): number {
  if (spec.kind === "shape") return spec.g[k] / 255;
  const den = spec.ib - spec.ia, j = k <= spec.ia ? 0 : k >= spec.ib ? den : k - spec.ia; return short ? (den - j) / den : j / den;
}
/** Words for what the position pays, for the position screen and receipts. */
export function describe(spec: Spec, short: boolean, m: Pick<LiveMarket, "gridLo" | "gridHi">, fmt: (x: number) => string): string {
  if (spec.kind === "range") return short ? `Pays when the price ends below ${fmt(nodeNum(m, spec.ib))}, in full at ${fmt(nodeNum(m, spec.ia))}` : `Pays when the price ends above ${fmt(nodeNum(m, spec.ia))}, in full at ${fmt(nodeNum(m, spec.ib))}`;
  const c = handleOf(spec, short), peak = spec.g[c]; const near = spec.g[0] < peak / 2;
  return near ? `Pays most if the price ends near ${fmt(nodeNum(m, c))}` : `Pays most if the price ends far from ${fmt(nodeNum(m, c))}`;
}
