import registry from "./registry.json";
// Assets the product lists, derived from the one registry the keeper also reads. A pair carries both feed ids and its two legs.
export interface AssetInfo { feed: string; name: string; feedB?: string; legs?: [string, string]; /** Coinbase product for charts; a pair has none and is charted from its two legs */ product?: string }
const feeds = registry.feeds as Record<string, string>;
export const ASSETS: Record<string, AssetInfo> = {
  ...Object.fromEntries(Object.entries(registry.assets).map(([k, a]) => [k, { feed: feeds[k], name: a.name, product: `${k}-USD` }])),
  ...Object.fromEntries(Object.entries(registry.pairs).map(([k, p]) => [k, { feed: feeds[p.a], feedB: feeds[p.b], name: p.name, legs: [p.a, p.b] as [string, string] }])),
};
export const EPOCHS = { "30m": { hours: 0.5, seconds: 1800, label: "30 minutes (live test)" }, "4h": { hours: 4, seconds: 14400, label: "4 hours" }, "24h": { hours: 24, seconds: 86400, label: "24 hours" }, "3d": { hours: 72, seconds: 259200, label: "3 days" } } as const;
export type EpochKey = keyof typeof EPOCHS;

