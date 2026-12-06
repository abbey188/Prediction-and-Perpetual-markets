"use client";
// Which asset and epoch a market belongs to, for screens that start from a position (the position holds only the market's address).
import { useMemo } from "react";
import type { Live, LiveMarket } from "./live";
import type { MarketsAnswer, MarketsAsset } from "./hooks";
import { tokenOf } from "./tokens";

export interface MarketMeta { symbol: string; pair: boolean; epoch: string; token: MarketsAsset["token"] }
const epochLabel = (secs: number) => secs <= 1800 ? "30m" : secs <= 14400 ? "4h" : secs <= 86400 ? "24h" : "3d";

export function metaOf(m: LiveMarket | undefined, live: Live | null, markets: MarketsAnswer | null): MarketMeta | null {
  if (!m) return null;
  const sym = markets?.assets.find((a) => a.epochs.some((e) => e.market === m.key))?.symbol
    ?? Object.entries(live?.assets ?? {}).find(([, a]) => a.kind === m.kind && a.feedA === m.feedA && (m.kind !== 1 || a.feedB === m.feedB))?.[0] ?? null;
  if (!sym) return null;
  let token; try { token = tokenOf(sym); } catch { return null; }
  return { symbol: sym, pair: !!token.legs, epoch: epochLabel(Number(m.expiryTs) - Number(m.openTs)), token: token as MarketsAsset["token"] };
}
export const useMeta = (m: LiveMarket | undefined, live: Live | null, markets: MarketsAnswer | null) => useMemo(() => metaOf(m, live, markets), [m, live, markets]);
