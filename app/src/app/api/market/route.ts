// Live market data for one asset: the Pyth price from Hermes (server side, key never reaches the browser) plus real Coinbase
// 5-minute candles for the wickless chart and the volatility estimate. Nothing here is simulated.
import { ASSETS } from "@/lib/assets";
import { candles, pairCandles } from "@/lib/server/candles";

const HERMES = "https://pyth.dourolabs.app/hermes/v2/updates/price/latest";
export async function GET(req: Request) {
  const url = new URL(req.url); const symbol = url.searchParams.get("symbol") ?? "SOL";
  const hours = Math.min(Math.max(Number(url.searchParams.get("hours") ?? 8), 2), 192);
  const a = ASSETS[symbol]; if (!a) return Response.json({ error: "unknown asset" }, { status: 400 });
  const now = Math.floor(Date.now() / 1000);
  try {
    const key = process.env.PYTH_API_KEY;
    const [h, minute] = await Promise.all([
      fetch(`${HERMES}?ids[]=${a.feed}${a.feedB ? `&ids[]=${a.feedB}` : ""}&parsed=true`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, cache: "no-store" }),
      a.legs ? pairCandles(a.legs[0], a.legs[1], 300, now - hours * 3600, now) : candles(a.product!, 300, now - hours * 3600, now),
    ]);
    if (!h.ok) return Response.json({ error: `pyth ${h.status}`, detail: (await h.text()).slice(0, 200) }, { status: 502 });
    const parsed = (await h.json()).parsed as { id: string; price: { price: string; conf: string; expo: number; publish_time: number } }[];
    const pick = (id: string) => parsed.find((x) => x.id === id)!.price;
    const val = (q: { price: string; expo: number }) => Number(q.price) * 10 ** q.expo;
    // a pair's price is the ratio of its two feeds, the same quantity the program computes
    const p = pick(a.feed); const pb = a.feedB ? pick(a.feedB) : null;
    const price = pb ? val(p) / val(pb) : val(p);
    const conf = pb ? price * Math.hypot(Number(p.conf) / Number(p.price), Number(pb.conf) / Number(pb.price)) : Number(p.conf) * 10 ** p.expo;
    p.publish_time = pb ? Math.min(p.publish_time, pb.publish_time) : p.publish_time;
    return Response.json({ symbol, price, conf, publishTime: p.publish_time, now, history: minute, source: { price: "Pyth Hermes", history: "Coinbase spot" } });
  } catch (e) { return Response.json({ error: String(e) }, { status: 502 }); }
}
