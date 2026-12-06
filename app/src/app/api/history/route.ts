// Price history for the chart ranges 1D, 5D, 1M, 3M and 1Y: the closing prices of public candles (Coinbase spot; a pair is the ratio of its two legs).
// Server side so the browser never calls the exchange. The live end of the line is the Pyth price the client already has from /api/market.
import { ASSETS } from "@/lib/assets";
import { candles, pairCandles } from "@/lib/server/candles";

// range: candle size in seconds and how far back. Each stays under about 750 points and costs 1 to 3 exchange requests.
const RANGES: Record<string, { gran: number; secs: number; cache: number }> = {
  "1D": { gran: 300, secs: 86400, cache: 60 },
  "5D": { gran: 900, secs: 5 * 86400, cache: 300 },
  "1M": { gran: 3600, secs: 30 * 86400, cache: 900 },
  "3M": { gran: 21600, secs: 90 * 86400, cache: 3600 },
  "1Y": { gran: 86400, secs: 365 * 86400, cache: 3600 },
};

export async function GET(req: Request) {
  const url = new URL(req.url); const symbol = url.searchParams.get("symbol") ?? "SOL"; const range = (url.searchParams.get("range") ?? "1D").toUpperCase();
  const a = ASSETS[symbol]; const r = RANGES[range];
  if (!a) return Response.json({ error: "unknown asset" }, { status: 400 });
  if (!r) return Response.json({ error: "unknown range" }, { status: 400 });
  const end = Math.floor(Date.now() / 1000 / r.gran) * r.gran; const start = end - r.secs;
  try {
    const rows = a.legs ? await pairCandles(a.legs[0], a.legs[1], r.gran, start, end) : await candles(a.product!, r.gran, start, end);
    return Response.json({ symbol, range, granularity: r.gran, t: rows.map((x) => x[0]), p: rows.map((x) => x[4]), l: rows.map((x) => x[1]), h: rows.map((x) => x[2]), source: "Coinbase spot" }, { headers: { "Cache-Control": `public, s-maxage=${r.cache}, stale-while-revalidate=${r.cache * 4}` } });
  } catch (e) { return Response.json({ error: String(e).slice(0, 200) }, { status: 502 }); }
}
