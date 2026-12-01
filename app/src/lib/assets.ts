// Assets the product lists: Hermes feed ids (public) and the Coinbase product used for price history and volatility.
export const ASSETS: Record<string, { feed: string; product: string; name: string }> = {
  SOL: { feed: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", product: "SOL-USD", name: "Solana" },
  ETH: { feed: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace", product: "ETH-USD", name: "Ether" },
  BTC: { feed: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", product: "BTC-USD", name: "Bitcoin" },
  DOGE: { feed: "dcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c", product: "DOGE-USD", name: "Dogecoin" },
  XRP: { feed: "ec5d399846a9209f3fe5881d70aae9268c94339ff9817e8d18ff19fa05eea1c8", product: "XRP-USD", name: "XRP" },
  HYPE: { feed: "4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b", product: "HYPE-USD", name: "Hyperliquid" },
  BNB: { feed: "2f95862b045670cd22bee3114c39763a4a08beeb663b145d283c31d7d1101c4f", product: "BNB-USD", name: "BNB" },
};
export const EPOCHS = { "4h": { hours: 4, kernel: 2, label: "4 hours" }, "24h": { hours: 24, kernel: 0, label: "24 hours" }, "7d": { hours: 168, kernel: 3, label: "7 days" } } as const;
export type EpochKey = keyof typeof EPOCHS;
