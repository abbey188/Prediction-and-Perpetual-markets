// Assets the product lists: Hermes feed ids (public) and the Coinbase product used for price history and volatility.
export const ASSETS: Record<string, { feed: string; product: string; name: string }> = {
  SOL: { feed: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", product: "SOL-USD", name: "Solana" },
  ETH: { feed: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace", product: "ETH-USD", name: "Ether" },
  BTC: { feed: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", product: "BTC-USD", name: "Bitcoin" },
  DOGE: { feed: "dcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c", product: "DOGE-USD", name: "Dogecoin" },
};
export const EPOCHS = { "4h": { hours: 4, label: "4 hours" }, "24h": { hours: 24, label: "24 hours" }, "3d": { hours: 72, label: "3 days" } } as const;
export type EpochKey = keyof typeof EPOCHS;

// Each launch asset has its own pricing table per epoch (kernel ids 4 to 15). A pooled table misprices the majors by 2 to 3 points.
const ASSET_INDEX: Record<string, number> = { SOL: 0, BTC: 1, ETH: 2, DOGE: 3 };
const EPOCH_INDEX: Record<EpochKey, number> = { "4h": 0, "24h": 1, "3d": 2 };
export const kernelFor = (symbol: string, epoch: EpochKey) => 4 + ASSET_INDEX[symbol] * 3 + EPOCH_INDEX[epoch];

/** Opening fee adjustment in basis points on top of the 1.5% base fee. Starting schedule from out-of-sample tests (a trader choosing the best
 *  allowed contract from earlier years earned about +3% to +5% at 4 hours); revisit with live data. */
export const FEE_ADJ_BPS: Record<string, Record<EpochKey, number>> = {
  SOL: { "4h": 400, "24h": 0, "3d": 0 }, BTC: { "4h": 400, "24h": 0, "3d": 0 }, ETH: { "4h": 200, "24h": 0, "3d": 0 }, DOGE: { "4h": 600, "24h": 100, "3d": 100 },
};
