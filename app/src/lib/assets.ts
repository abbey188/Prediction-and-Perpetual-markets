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

