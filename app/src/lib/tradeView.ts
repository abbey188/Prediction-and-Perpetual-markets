// What the trade and position screens show, as plain functions of live data: no React, no network, so each can be tested and reused by the page, the hooks and the server.
import type { Live, LiveConfig, LiveMarket, PositionRow } from "./live";
import { toMarketState } from "./marketState";
import { FeeConfig, MarketState, ProtocolParams, SC, Spec, contribAt, exitQuote, feeConfig, quoteSpec, unitsForStakeSpec } from "./engine/quote";
import { admission, chanceOfProfit, largestStake, levelLadder, Level } from "./engine/insight";
import { explain, Explained } from "./errors";

export const FAUCET_COOLDOWN_SECS = 6 * 3600;
/** Whether test USDC can be claimed now, and how long is left. `lastClaim` is the faucet account's last claim time, or null if the wallet never claimed. */
export function faucetStatus(lastClaim: number | null, now: number, cooldown = FAUCET_COOLDOWN_SECS) {
  const next = lastClaim ? lastClaim + cooldown : 0; const secondsLeft = Math.max(0, next - now);
  return { canClaim: secondsLeft === 0, secondsLeft, nextClaimAt: secondsLeft ? next : null };
}

/** The history line with the live price as its last point: replaces the last candle when it is still open (within one candle of now), otherwise appends. */
export function withLivePrice(t: number[], p: number[], now: number, price: number, granularity: number): { t: number[]; p: number[] } {
  if (!t.length || !(price > 0)) return { t, p };
  const last = t.length - 1; if (now - t[last] < granularity) return { t: [...t.slice(0, last), now], p: [...p.slice(0, last), price] };
  return { t: [...t, now], p: [...p, price] };
}

/** The live price of a market's underlying as the program reads it (scaled 1e12): one feed, or the ratio of two for a pair. Null when a feed has no price. */
export function spotOf(m: LiveMarket, prices: Live["prices"]): bigint | null {
  const a = prices[m.feedA]; if (!a) return null; if (m.kind !== 1) return BigInt(a.price);
  const b = prices[m.feedB]; if (!b || BigInt(b.price) === 0n) return null; return (BigInt(a.price) * SC) / BigInt(b.price);
}
/** Seconds since the oldest price the program would read for this market was published. */
export function priceAge(m: LiveMarket, prices: Live["prices"], now: number): number | null {
  const ts = [prices[m.feedA]?.publishTime, m.kind === 1 ? prices[m.feedB]?.publishTime : undefined].filter((x): x is number => typeof x === "number"); return ts.length ? now - Math.min(...ts) : null;
}

export const paramsOf = (c: LiveConfig): ProtocolParams => ({ lagKBps: BigInt(c.lagKBps), oracleMaxAgeSecs: BigInt(c.oracleMaxAgeSecs), exitFeeBps: BigInt(c.exitFeeBps), exitEnabled: c.exitEnabled });
export const feeOf = (c: LiveConfig, m: LiveMarket): FeeConfig => feeConfig(c, paramsOf(c), BigInt(m.maxAgeSecs));
export const isOpenForEntry = (m: LiveMarket, now: number) => m.state === 0 && now >= Number(m.openTs) && now <= Number(m.entryCloseTs);

export interface TradeView {
  ok: boolean; refusal: Explained | null; code: string | null;
  units: bigint; premium: bigint; fair: bigint; fee: bigint; feeBps: bigint; lag: bigint; worst: bigint;
  /** the most it can pay, and that as a multiple of the cost */ maxPayout: bigint; multiple: number;
  /** the model's chance it ends in profit, 0 to 1 */ chance: number;
  /** what it would be worth if closed right away (null when closing is not possible yet) */ closeValue: bigint | null;
  /** the largest amount the market will take for this position, micro-USDC */ maxStake: bigint;
}
const EMPTY: TradeView = { ok: false, refusal: null, code: null, units: 0n, premium: 0n, fair: 0n, fee: 0n, feeBps: 0n, lag: 0n, worst: 0n, maxPayout: 0n, multiple: 0, chance: 0, closeValue: null, maxStake: 0n };

/** Everything the panel shows for one position at one amount: cost split, most you can get, chance of profit, close value and the largest accepted amount, or the reason it is refused in words. */
export function tradeView(live: Live, m: LiveMarket, table: bigint[], spec: Spec, short: boolean, stakeMicro: bigint, now: number): TradeView {
  const spot = spotOf(m, live.prices); const refuse = (code: string): TradeView => ({ ...EMPTY, code, refusal: explain({ error: { errorCode: { code } } }) });
  if (spot === null) return refuse("StaleOracle");
  if (!isOpenForEntry(m, now)) return refuse("NotOpen");
  const ms = toMarketState(m, table), cfg = feeOf(live.config, m), vault = BigInt(m.vault), n = BigInt(now);
  const units = unitsForStakeSpec(ms, cfg, spot, n, vault, spec, short, stakeMicro);
  const size = largestStake(ms, cfg, spot, n, vault, spec, short);
  if (units <= 0n) { const q = quoteSpec(ms, cfg, spot, n, vault, spec, 1_000_000n, short); return { ...refuse(q.reason ?? "TooSmall"), maxStake: size.stake }; }
  const a = admission(ms, cfg, spot, n, vault, spec, units, short); if (!a.ok) return { ...refuse(a.reason), maxStake: size.stake };
  const q = quoteSpec(ms, cfg, spot, n, vault, spec, units, short); if (!q.ok) return { ...refuse(q.reason ?? "Refused"), maxStake: size.stake };
  const fee = (q.fair * q.feeBps + 9_999n) / 10_000n;
  // closing right away is priced on the book as it would be once this position is in it
  const withIt = { ...ms, liab: ms.liab.map((v, k) => v + contribAt(spec, units, short, k)), settleWindowSecs: BigInt(m.settleWindowSecs) };
  const ex = exitQuote(withIt, cfg, spot, n, vault + q.premium, spec, units, short);
  return { ok: true, refusal: null, code: null, units, premium: q.premium, fair: q.fair, fee, feeBps: q.feeBps, lag: q.lag, worst: q.worst, maxPayout: units, multiple: Number(units) / Number(q.premium), chance: chanceOfProfit(ms, spot, n, spec, units, short, q.premium), closeValue: ex.ok ? ex.payout : null, maxStake: size.stake };
}

/** The Default view's five levels for a direction at an amount (see engine/insight.levelLadder). */
export function levelsFor(live: Live, m: LiveMarket, table: bigint[], short: boolean, stakeMicro: bigint, now: number): Level[] {
  const spot = spotOf(m, live.prices); if (spot === null || !isOpenForEntry(m, now)) return [];
  return levelLadder(toMarketState(m, table), feeOf(live.config, m), spot, BigInt(now), BigInt(m.vault), short, stakeMicro);
}

export type PositionPhase = "open" | "settling" | "settled" | "void";
export const positionPhase = (r: PositionRow, expiryTs: number | null, now: number): PositionPhase => r.marketState === 1 ? "settled" : r.marketState === 2 ? "void" : expiryTs !== null && now >= expiryTs ? "settling" : "open";
export const specOf = (r: Pick<PositionRow, "kind" | "ia" | "ib" | "shape">): Spec => r.kind === 1 ? { kind: "shape", g: r.shape } : { kind: "range", ia: r.ia, ib: r.ib };

export interface PositionValue { phase: PositionPhase; /** what closing right now would pay; for a settled position the payout; null when it cannot be priced */ worth: bigint | null; paid: bigint; /** change since entry, as a fraction (-0.058 = down 5.8%) */ change: number | null; canClose: boolean; closeReason: string | null }
/** One position as the Positions page and the position screen show it. `entry` cost is what was paid; worth is the exit quote while open. */
export function positionValue(live: Live, r: PositionRow, m: LiveMarket | undefined, table: bigint[] | null, now: number, settledPayout?: bigint): PositionValue {
  const paid = BigInt(r.premium); const phase = positionPhase(r, m ? Number(m.expiryTs) : null, now);
  if (phase === "settled" || phase === "void") { const w = settledPayout ?? (phase === "void" ? paid : null); return { phase, worth: w, paid, change: w === null ? null : Number(w - paid) / Number(paid), canClose: false, closeReason: "Already settled" }; }
  if (!m || !table) return { phase, worth: null, paid, change: null, canClose: false, closeReason: null };
  const spot = spotOf(m, live.prices); if (spot === null) return { phase, worth: null, paid, change: null, canClose: false, closeReason: null };
  const ms = toMarketState(m, table), ex = exitQuote({ ...ms, settleWindowSecs: BigInt(m.settleWindowSecs) }, feeOf(live.config, m), spot, BigInt(now), BigInt(m.vault), specOf(r), BigInt(r.units), r.short);
  const closable = live.config.exitEnabled && ex.ok;
  return { phase, worth: ex.ok ? ex.payout : null, paid, change: ex.ok ? Number(ex.payout - paid) / Number(paid) : null, canClose: closable, closeReason: closable ? null : !live.config.exitEnabled ? "ExitOff" : ex.reason ?? null };
}

/** For a Higher/Lower position: for each grid node, whether a position with its first handle there is offered at this amount (false where the program would refuse it). The chart hatches the others. */
export function offeredNodes(live: Live, m: LiveMarket, table: bigint[], short: boolean, stakeMicro: bigint, now: number, widthSteps = 8, step = 2): boolean[] {
  const spot = spotOf(m, live.prices); const out: boolean[] = Array(65).fill(false); if (spot === null || !isOpenForEntry(m, now)) return out;
  const ms = toMarketState(m, table), cfg = feeOf(live.config, m), vault = BigInt(m.vault), n = BigInt(now);
  for (let k = 0; k < 65; k += step) {
    const lo = short ? k - widthSteps : k; if (lo < 0 || lo + widthSteps > 64) continue;
    const spec: Spec = { kind: "range", ia: lo, ib: lo + widthSteps }, units = unitsForStakeSpec(ms, cfg, spot, n, vault, spec, short, stakeMicro);
    const ok = units > 0n && admission(ms, cfg, spot, n, vault, spec, units, short).ok; for (let j = k; j < Math.min(65, k + step); j++) out[j] = ok;
  }
  return out;
}
