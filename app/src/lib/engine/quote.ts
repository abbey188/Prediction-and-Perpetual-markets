// Exact integer port of the program's pricing and admission arithmetic (programs/wickless/src/math.rs and open_position).
// Same formulas, same rounding, so a quote equals the premium the program charges for the same state.

export const SC = 1_000_000_000_000n;
export const GRID = 65;
export const INTERVALS = 64;
export const MIN_WIDTH = 4;
const DMAX = 8n, TABLE_N = 2048n;
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
export function isqrt(n: bigint): bigint { if (n === 0n) return 0n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; }

/** ln(spot / reference) squared, scaled SC, from ln(S / R) ~ 2 (S - R) / (S + R): the program's integer formula. */
export function displacementSq(spot: bigint, reference: bigint): bigint {
  if (spot + reference <= 0n) return 0n;
  const d = (2n * (spot - reference) * SC) / (spot + reference);
  return (d * d) / SC;
}
/** The volatility to price with after part of the epoch has passed: v = sigma^2 + max(0, (D^2 - e sigma^2) / 2). Only ever raises sigma. Same as the program. */
export function effectiveSigma(sigma: bigint, d2: bigint, elapsedSc: bigint): bigint {
  const var0 = (sigma * sigma) / SC; const accrued = (elapsedSc * var0) / SC; const add = d2 > accrued ? (d2 - accrued) / 2n : 0n;
  return isqrt((var0 + add) * SC);
}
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
  gridLo: bigint; gridHi: bigint; sigma: bigint; refPrice: bigint; openTs: bigint; expiryTs: bigint; table: bigint[];
  smax: bigint; liab: bigint[]; longAdjBps?: bigint; shortAdjBps?: bigint;
}
export interface FeeConfig {
  baseFeeBps: bigint; surchargeMaxBps: bigint; invKBps?: bigint;
  /** price-latency charge strength (10,000 = one sd of the move over the window); the program's default is 10,000 until the admin sets it */
  lagKBps: bigint;
  /** the freshness window that applies to a trade: the market's own limit, tightened by the admin's parameter when set */
  windowSecs: bigint;
  /** fee on an early exit; 0 means the base fee */
  exitFeeBps?: bigint;
  /** the protocol's share of each fee, in basis points of the fee (0 until the treasury exists) */
  protocolShareBps?: bigint;
}
export interface Quote {
  ok: boolean; reason?: string; pLong: bigint; pSide: bigint; fair: bigint; feeBps: bigint; premium: bigint; worst: bigint; lag: bigint;
}

/** The typical move of the price over the oracle freshness window (math::window_move). */
export function windowMove(spot: bigint, sigmaEff: bigint, duration: bigint, window: bigint): bigint {
  if (window <= 0n || duration <= 0n) return 0n;
  const wSc = (window * SC) / duration, sqrtW = isqrt(wSc * SC);
  return (((spot * sigmaEff) / SC) * sqrtW) / SC;
}
/** The price-latency charge (math::lag_from_prices): what the vault is paid for letting a trader pick any oracle price up to the freshness window old.
 *  k / 10,000 times the average absolute change in the position's price when the spot moves one window move up or down. Rounded up. */
export function lagFromPrices(units: bigint, p0: bigint, pUp: bigint, pDn: bigint, kBps: bigint): bigint {
  if (kBps === 0n) return 0n;
  const abs = (x: bigint) => (x < 0n ? -x : x);
  const d = (abs(pUp - p0) + abs(pDn - p0)) / 2n;
  return ceilDiv(units * d * kBps, SC * 10_000n);
}
/** The model price of the long side of a position at a given spot and horizon sd in price units (the program's long_price). */
function priceLong(m: MarketState, spec: Spec, spot: bigint, sPrice: bigint): bigint {
  return spec.kind === "range" ? rangePrice(m.table, spot, sPrice, nodePrice(m.gridLo, m.gridHi, spec.ia), nodePrice(m.gridLo, m.gridHi, spec.ib)) : shapePrice(m.table, spot, sPrice, m.gridLo, m.gridHi, spec.g);
}
/** The latency charge for a position (the program's lag_for): the position priced again one window move higher and lower, everything else held fixed. */
function lagFor(m: MarketState, cfg: FeeConfig, spec: Spec, units: bigint, spot: bigint, sigmaEff: bigint, sPrice: bigint, p0: bigint): bigint {
  if (cfg.lagKBps === 0n) return 0n;
  const mv = windowMove(spot, sigmaEff, m.expiryTs - m.openTs, cfg.windowSecs);
  const up = spot + mv, dn = spot > mv ? spot - mv : 1n;
  return lagFromPrices(units, p0, priceLong(m, spec, up, sPrice), priceLong(m, spec, dn < 1n ? 1n : dn, sPrice), cfg.lagKBps);
}
export const slopeCap = (smax: bigint, lo: bigint, hi: bigint, ref: bigint): bigint => (smax * ((hi - lo) / 64n)) / (ref > 0n ? ref : 1n);

// ---- shape positions: any payoff g[k] / 255 on the 65 nodes (exact port of shape_price_raw and ShapeContrib in the program)
export const probAboveSc = (t: bigint[], d: bigint): bigint => {
  const dm = DMAX * SC;
  if (d >= dm) return SC;
  if (d <= -dm) return 0n;
  let j = (d + dm) / (SC / 128n); if (j > 2047n) j = 2047n;
  const v = (t[Number(j) + 1] - t[Number(j)]) * 128n;
  return v < 0n ? 0n : v > SC ? SC : v;
};
export function shapePrice(t: bigint[], spot: bigint, sPrice: bigint, lo: bigint, hi: bigint, g: number[]): bigint {
  const s = sPrice > 0n ? sPrice : 1n;
  const edge0 = lo + (hi - lo) / 128n, d0 = ((spot - edge0) * SC) / s, delta = ((hi - lo) * SC) / (64n * s);
  let acc = BigInt(g[0]) * SC;
  for (let k = 0; k < INTERVALS; k++) acc += probAboveSc(t, d0 - delta * BigInt(k)) * BigInt(g[k + 1] - g[k]);
  const p = acc / 255n;
  return p < 0n ? 0n : p > SC ? SC : p;
}
export type Spec = { kind: "range"; ia: number; ib: number } | { kind: "shape"; g: number[] };
export function contribAt(spec: Spec, units: bigint, short: boolean, k: number): bigint {
  if (spec.kind === "range") return contrib(spec.ia, spec.ib, units, short, k);
  const v = units * BigInt(spec.g[k]);
  return short ? units - v / 255n : (v + 254n) / 255n;
}

/** What open_position (or open_shape_position) would charge, given the market, the live spot (scaled 1e12), the clock, and the vault balance (micro-USDC). */
export function quoteSpec(m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vaultBalance: bigint, spec: Spec, units: bigint, short: boolean): Quote {
  const fail = (reason: string): Quote => ({ ok: false, reason, pLong: 0n, pSide: 0n, fair: 0n, feeBps: 0n, premium: 0n, worst: 0n, lag: 0n });
  if (spec.kind === "range") { if (!(spec.ia < spec.ib && spec.ib <= INTERVALS && spec.ib - spec.ia >= MIN_WIDTH)) return fail("BadRange"); }
  else { const mx = Math.max(...spec.g), mn = Math.min(...spec.g); if (!(spec.g.length === GRID && mx >= 128 && mx - mn >= 64)) return fail("BadShape"); }
  if (units < 1_000_000n) return fail("TooSmall");
  if (now < m.openTs || now > m.expiryTs) return fail("NotOpen");
  const remSc = ((m.expiryTs - now) * SC) / (m.expiryTs - m.openTs);
  const sqrtSc = isqrt(remSc * SC);
  const sigmaEff = effectiveSigma(m.sigma, displacementSq(spot, m.refPrice), ((now - m.openTs) * SC) / (m.expiryTs - m.openTs));
  const sPrice = (((spot * sigmaEff) / SC) * sqrtSc) / SC;
  if (sPrice <= 0n) return fail("BadParams");
  const t = m.table;
  const pLong = spec.kind === "range" ? rangePrice(t, spot, sPrice, nodePrice(m.gridLo, m.gridHi, spec.ia), nodePrice(m.gridLo, m.gridHi, spec.ib)) : shapePrice(t, spot, sPrice, m.gridLo, m.gridHi, spec.g);
  const pSide = short ? SC - pLong : pLong;
  if (pSide < SC / 4n || pSide > SC) return { ...fail("PayoutCap"), pLong, pSide };
  const fair = ceilDiv(pSide * units, SC);
  let worstBefore = 0n, worst = 0n;
  for (let k = 0; k < GRID; k++) { if (m.liab[k] > worstBefore) worstBefore = m.liab[k]; const v = m.liab[k] + contribAt(spec, units, short, k); if (v > worst) worst = v; }
  const utilBps = (() => { const u = (worst * 10_000n) / (vaultBalance + fair || 1n); return u > 10_000n ? 10_000n : u; })();
  const adj = short ? (m.shortAdjBps ?? 0n) : (m.longAdjBps ?? 0n);
  let feeBps = cfg.baseFeeBps + (cfg.surchargeMaxBps * utilBps * utilBps) / 100_000_000n + adj;
  if (feeBps < 0n) feeBps = 0n;
  const invK = cfg.invKBps ?? 0n;
  const inv = invK > 0n && worst > worstBefore ? ceilDiv((worst - worstBefore) * (worst + worstBefore) * invK, 2n * (vaultBalance + fair || 1n) * 10_000n) : 0n;
  const lag = lagFor(m, cfg, spec, units, spot, sigmaEff, sPrice, pLong);
  const premium = fair + ceilDiv(fair * feeBps, 10_000n) + inv + lag;
  if (premium >= units) return { ...fail("GuaranteedLoss"), pLong, pSide, fair };   // never sell a position that costs more than it can pay
  return { ok: true, pLong, pSide, fair, feeBps, premium, worst, lag };
}
export const quote = (m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vault: bigint, ia: number, ib: number, units: bigint, short: boolean): Quote =>
  quoteSpec(m, cfg, spot, now, vault, { kind: "range", ia, ib }, units, short);
export const quoteShape = (m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vault: bigint, g: number[], units: bigint, short: boolean): Quote =>
  quoteSpec(m, cfg, spot, now, vault, { kind: "shape", g }, units, short);

/** Largest payout (units) whose all-in cost does not exceed the stake, found by bisection on the quote. */
export function unitsForStake(m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vault: bigint, ia: number, ib: number, short: boolean, stake: bigint): bigint {
  let lo = 1_000_000n, hi = stake * 4n + 1_000_000n; // price is at least 25% so units <= 4x stake
  const cost = (u: bigint) => { const q = quote(m, cfg, spot, now, vault, ia, ib, u, short); return q.ok ? q.premium : null; };
  if (cost(lo) === null || cost(lo)! > stake) return 0n;
  while (hi - lo > 1n) { const mid = (lo + hi) / 2n; const c = cost(mid); if (c !== null && c <= stake) lo = mid; else hi = mid; }
  return lo;
}

/** Largest payout whose all-in cost does not exceed the stake, for a range or a shape. */
export function unitsForStakeSpec(m: MarketState, cfg: FeeConfig, spot: bigint, now: bigint, vault: bigint, spec: Spec, short: boolean, stake: bigint): bigint {
  let lo = 1_000_000n, hi = stake * 4n + 1_000_000n;
  const cost = (u: bigint) => { const q = quoteSpec(m, cfg, spot, now, vault, spec, u, short); return q.ok ? q.premium : null; };
  if (cost(lo) === null || cost(lo)! > stake) return 0n;
  while (hi - lo > 1n) { const mid = (lo + hi) / 2n; const c = cost(mid); if (c !== null && c <= stake) lo = mid; else hi = mid; }
  return lo;
}

/** What exit_position would pay right now: the model value (rounded down) less the exit fee and the latency charge, refused when the book that
 *  remains would not be covered or would break its slope cap. `liab` is the book including this position. Same arithmetic as the program. */
export interface ExitQuote { ok: boolean; reason?: string; fair: bigint; fee: bigint; lag: bigint; cut: bigint; payout: bigint; shortfall: bigint }
export function exitQuote(m: MarketState & { settleWindowSecs: bigint }, cfg: FeeConfig, spot: bigint, now: bigint, vaultBalance: bigint, spec: Spec, units: bigint, short: boolean): ExitQuote {
  const fail = (reason: string): ExitQuote => ({ ok: false, reason, fair: 0n, fee: 0n, lag: 0n, cut: 0n, payout: 0n, shortfall: 0n });
  if (!(now >= m.openTs && now < m.expiryTs - m.settleWindowSecs)) return fail("ExitClosed");
  const remSc = ((m.expiryTs - now) * SC) / (m.expiryTs - m.openTs), sqrtSc = isqrt(remSc * SC);
  const sigmaEff = effectiveSigma(m.sigma, displacementSq(spot, m.refPrice), ((now - m.openTs) * SC) / (m.expiryTs - m.openTs));
  const sPrice = (((spot * sigmaEff) / SC) * sqrtSc) / SC;
  if (sPrice <= 0n) return fail("BadParams");
  const t = m.table;
  const pLong = spec.kind === "range" ? rangePrice(t, spot, sPrice, nodePrice(m.gridLo, m.gridHi, spec.ia), nodePrice(m.gridLo, m.gridHi, spec.ib)) : shapePrice(t, spot, sPrice, m.gridLo, m.gridHi, spec.g);
  const pSide = short ? SC - pLong : pLong;
  const fair = (pSide > 0n ? pSide : 0n) * units / SC;
  const fee = ceilDiv(fair * (cfg.exitFeeBps && cfg.exitFeeBps > 0n ? cfg.exitFeeBps : cfg.baseFeeBps), 10_000n);
  const lag = lagFor(m, cfg, spec, units, spot, sigmaEff, sPrice, pLong);
  const cost = fee + lag, payout = fair > cost ? fair - cost : 0n;
  if (payout === 0n) return { ...fail("TooSmall"), fair, fee, lag };
  let cut = (fee * (cfg.protocolShareBps ?? 0n)) / 10_000n; if (cut > payout) cut = payout;
  let worst = 0n;
  for (let k = 0; k < GRID; k++) { const v = m.liab[k] - contribAt(spec, units, short, k); if (v < 0n) return fail("Overflow"); if (v > worst) worst = v; }
  const need = worst + payout + cut, shortfall = need > vaultBalance ? need - vaultBalance : 0n;
  return { ok: true, fair, fee, lag, cut, payout, shortfall };   // a shortfall is topped up from the pool; the program refuses only if the pool cannot
}

/** The protocol parameters account as the program reads it; absent means the defaults. */
export interface ProtocolParams { lagKBps: bigint; oracleMaxAgeSecs: bigint; exitFeeBps: bigint; exitEnabled: boolean; protocolShareBps?: bigint }
export const DEFAULT_PARAMS: ProtocolParams = { lagKBps: 10_000n, oracleMaxAgeSecs: 0n, exitFeeBps: 0n, exitEnabled: true };
export const paramsFrom = (a: any | null | undefined): ProtocolParams => a ? { lagKBps: BigInt(a.lagKBps), oracleMaxAgeSecs: BigInt(a.oracleMaxAgeSecs), exitFeeBps: BigInt(a.exitFeeBps), exitEnabled: !!a.exitEnabled } : DEFAULT_PARAMS;
/** The fee configuration a quote needs: the account values, with the freshness window the program will apply to this market. */
export function feeConfig(cfg: { baseFeeBps: any; surchargeMaxBps: any; invKBps: any }, p: ProtocolParams, marketMaxAgeSecs: bigint): FeeConfig {
  const window = p.oracleMaxAgeSecs > 0n && p.oracleMaxAgeSecs < marketMaxAgeSecs ? p.oracleMaxAgeSecs : marketMaxAgeSecs;
  return { baseFeeBps: BigInt(cfg.baseFeeBps), surchargeMaxBps: BigInt(cfg.surchargeMaxBps), invKBps: BigInt(cfg.invKBps), lagKBps: p.lagKBps, windowSecs: window, exitFeeBps: p.exitFeeBps, protocolShareBps: p.protocolShareBps ?? 0n };
}
