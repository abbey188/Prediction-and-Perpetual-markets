// Real token data for the interface: names and logos (CoinGecko, saved in /public/tokens) and Pyth's own symbol for each feed, written once by tools/fetch-token-meta.mjs.
// A pair has no logo of its own: it is drawn from its two legs.
import data from "./tokens.json";

export interface TokenInfo { symbol: string; name: string; image: string | null; pythSymbol: string | null; pythDescription: string | null; feedId: string | null; /** the two tokens of a pair, the first is the one priced in the second */ legs?: TokenInfo[] }
type Raw = { symbol: string; name: string; pythSymbol: string; pythDescription: string; feedId: string; image: string };
const assets = data.assets as Record<string, Raw>; const pairs = data.pairs as Record<string, { symbol: string; name: string; legs: string[] }>;

export function tokenOf(symbol: string): TokenInfo {
  const a = assets[symbol]; if (a) return { symbol: a.symbol, name: a.name, image: a.image, pythSymbol: a.pythSymbol, pythDescription: a.pythDescription, feedId: a.feedId };
  const p = pairs[symbol]; if (p) return { symbol: p.symbol, name: p.name, image: null, pythSymbol: null, pythDescription: null, feedId: null, legs: p.legs.map(tokenOf) };
  throw new Error(`no token data for ${symbol}`);
}
export const allTokens = (): TokenInfo[] => [...Object.keys(assets), ...Object.keys(pairs)].map(tokenOf);
