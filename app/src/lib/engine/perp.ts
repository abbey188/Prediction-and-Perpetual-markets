// The perp-style view of a range position. A long with leverage L is the range centred on the price from price*(1 - 1/L) to
// price*(1 + 1/L): the floor is where a perp of that leverage would be liquidated and the cap is the profit the position gives up.
// Unlike a perp, only the settlement average at expiry counts, so a wick through the floor does not end the position.
import { INTERVALS, MIN_WIDTH, nodePrice, SC } from "./quote";

export interface PerpView { ia: number; ib: number; floor: bigint; cap: bigint; leverage: number; snapped: boolean; clamped: boolean }

/** The leverages an epoch can offer: the liquidation distance 1/L must fit inside the grid (about +/-4 sd of the epoch), and the
 *  range must span at least MIN_WIDTH grid steps. Short epochs have a high minimum because their grid is narrow. */
export function leverageRange(gridLo: bigint, gridHi: bigint, spot: bigint) {
  const room = spot - gridLo < gridHi - spot ? spot - gridLo : gridHi - spot;
  const step = (gridHi - gridLo) / BigInt(INTERVALS);
  return { min: Number((spot * 1000n) / room) / 1000, max: Number((2n * spot * 1000n) / (BigInt(MIN_WIDTH) * step)) / 1000 };
}

/** Nearest grid nodes for a leverage around the spot; widens the range to the minimum width when the leverage asks for less. */
export function perpToRange(gridLo: bigint, gridHi: bigint, spot: bigint, leverage: number): PerpView {
  const L = BigInt(Math.round(leverage * 1000));
  const floorWant = spot - (spot * 1000n) / L, capWant = spot + (spot * 1000n) / L;
  const nearest = (x: bigint) => { let best = 0, bd = -1n; for (let k = 0; k <= INTERVALS; k++) { const d = nodePrice(gridLo, gridHi, k) - x; const ad = d < 0n ? -d : d; if (bd < 0n || ad < bd) { bd = ad; best = k; } } return best; };
  const clamped = floorWant < gridLo || capWant > gridHi;
  let ia = nearest(floorWant), ib = nearest(capWant), snapped = false;
  if (ib - ia < MIN_WIDTH) { const mid = Math.round((ia + ib) / 2); ia = Math.max(0, mid - MIN_WIDTH / 2); ib = Math.min(INTERVALS, ia + MIN_WIDTH); ia = ib - MIN_WIDTH; snapped = true; }
  const fl = nodePrice(gridLo, gridHi, ia), cp = nodePrice(gridLo, gridHi, ib);
  // the leverage the snapped range actually gives: spot / (cap - floor) * 2 at a price near one half
  const eff = Number((spot * 2000n) / (cp - fl)) / 1000;
  return { ia, ib, floor: fl, cap: cp, leverage: eff, snapped, clamped };
}

/** What the trader sees: maximum loss, maximum payout, break-even price, and the effective leverage at entry. */
export function perpSummary(spot: bigint, view: PerpView, units: bigint, premium: bigint, short: boolean) {
  const span = view.cap - view.floor;
  // payoff = units * (x - floor) / span for a long; break-even where payoff equals the premium
  const beFrac = (premium * SC) / units;
  const breakEven = short ? view.cap - (span * beFrac) / SC : view.floor + (span * beFrac) / SC;
  const deltaNotional = (units * spot) / span; // payout change per 1.00 fractional price move, in micro-USDC
  return { maxLoss: premium, maxPayout: units, breakEven, effectiveLeverage: Number((deltaNotional * 1000n) / premium) / 1000, liquidationPrice: short ? view.cap : view.floor, takeProfit: short ? view.floor : view.cap };
}
