// The pricing engine's view of a live market (no React, so tests and server code can use it).
import type { LiveMarket } from "./live";
import type { MarketState } from "./engine/quote";

export const toMarketState = (m: LiveMarket, table: bigint[]): MarketState => ({ gridLo: BigInt(m.gridLo), gridHi: BigInt(m.gridHi), sigma: BigInt(m.sigma), refPrice: BigInt(m.refPrice), openTs: BigInt(m.openTs), expiryTs: BigInt(m.expiryTs), table, smax: BigInt(m.smax), liab: m.liab.map((x) => BigInt(x)), longAdjBps: BigInt(m.longAdjBps), shortAdjBps: BigInt(m.shortAdjBps) });
