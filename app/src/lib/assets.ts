// Assets the product lists: Hermes feed ids (public) and the Coinbase product used for price history and volatility.
export const ASSETS: Record<string, { feed: string; product: string; name: string; feedB?: string }> = {
  SOL: { feed: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", product: "SOL-USD", name: "Solana" },
  ETH: { feed: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace", product: "ETH-USD", name: "Ether" },
  BTC: { feed: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", product: "BTC-USD", name: "Bitcoin" },
  ETHBTC: { feed: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace", feedB: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", product: "ETH-BTC", name: "ETH / BTC" },
  DOGE: { feed: "dcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c", product: "DOGE-USD", name: "Dogecoin" },
};
export const EPOCHS = { "30m": { hours: 0.5, seconds: 1800, label: "30 minutes (live test)" }, "4h": { hours: 4, seconds: 14400, label: "4 hours" }, "24h": { hours: 24, seconds: 86400, label: "24 hours" }, "3d": { hours: 72, seconds: 259200, label: "3 days" } } as const;
export type EpochKey = keyof typeof EPOCHS;

// Each launch asset has its own pricing table per epoch (kernel ids 4 to 15). A pooled table misprices the majors by 2 to 3 points.
const ASSET_INDEX: Record<string, number> = { SOL: 0, BTC: 1, ETH: 2, DOGE: 3 };
const EPOCH_INDEX: Record<EpochKey, number> = { "30m": 0, "4h": 0, "24h": 1, "3d": 2 };   // the 30-minute test epoch is priced on the 4h table
// Pair tables (ids 20 and 21): 4h and 24h; the 30-minute test epoch uses the 4h table. Pairs have no 3 day epoch.
export const kernelFor = (symbol: string, epoch: EpochKey) => ASSETS[symbol]?.feedB ? 20 + (epoch === "24h" ? 1 : 0) : 4 + ASSET_INDEX[symbol] * 3 + EPOCH_INDEX[epoch];

/** Opening fee adjustment in basis points on top of the 1.5% base fee. Starting schedule from out-of-sample tests (a trader choosing the best
 *  allowed contract from earlier years earned about +3% to +5% at 4 hours); revisit with live data. */
export const FEE_ADJ_BPS: Record<string, Record<EpochKey, number>> = {
  ETHBTC: { "30m": 200, "4h": 200, "24h": 0, "3d": 0 },
  SOL: { "30m": 400, "4h": 400, "24h": 0, "3d": 0 }, BTC: { "30m": 400, "4h": 400, "24h": 0, "3d": 0 }, ETH: { "30m": 200, "4h": 200, "24h": 0, "3d": 0 }, DOGE: { "30m": 600, "4h": 600, "24h": 100, "3d": 100 },
};
