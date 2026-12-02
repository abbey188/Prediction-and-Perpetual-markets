// Live market data for one asset: the Pyth price from Hermes (server side, key never reaches the browser) plus real Coinbase
// 5-minute candles for the wickless chart and the volatility estimate. Nothing here is simulated.
import { ASSETS } from "@/lib/assets";

const HERMES = "https://pyth.dourolabs.app/hermes/v2/updates/price/latest";
const CB = "https://api.exchange.coinbase.com/products";
type Row = [number, number, number, number, number, number]; // time, low, high, open, close, volume

async function candles(product: string, granularity: number, start: number, end: number): Promise<Row[]> {
  const out = new Map<number, Row>(); const span = 300 * granularity;
  for (let t = start; t < end; t += span) {
    const e = Math.min(t + span, end);
    const r = await fetch(`${CB}/${product}/candles?granularity=${granularity}&start=${new Date(t * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`, { next: { revalidate: granularity === 3600 ? 3600 : 30 } });
    if (!r.ok) throw new Error(`coinbase ${product} ${r.status}`);
    for (const row of (await r.json()) as Row[]) out.set(row[0], row);
  }
  return [...out.values()].sort((a, b) => a[0] - b[0]);
}

/** Hourly volatility: the highest of the 7, 14 and 30 day estimates, as the program's markets use. */
function hourlyVol(hourly: Row[]): number {
  const lr: number[] = []; for (let i = 1; i < hourly.length; i++) if (hourly[i][0] - hourly[i - 1][0] === 3600) lr.push(Math.log(hourly[i][4] / hourly[i - 1][4]));
  const sd = (w: number) => { const x = lr.slice(-w); const m = x.reduce((a, b) => a + b, 0) / x.length; return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / x.length); };
  return Math.max(sd(168), sd(336), sd(720));
}

export async function GET(req: Request) {
  const url = new URL(req.url); const symbol = url.searchParams.get("symbol") ?? "SOL";
  const hours = Math.min(Math.max(Number(url.searchParams.get("hours") ?? 8), 2), 192);
  const a = ASSETS[symbol]; if (!a) return Response.json({ error: "unknown asset" }, { status: 400 });
  const now = Math.floor(Date.now() / 1000);
  try {
    const key = process.env.PYTH_API_KEY;
    const [h, minute, hourly] = await Promise.all([
      fetch(`${HERMES}?ids[]=${a.feed}${a.feedB ? `&ids[]=${a.feedB}` : ""}&parsed=true`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, cache: "no-store" }),
      candles(a.product, 300, now - hours * 3600, now),
      candles(a.product, 3600, now - 31 * 86400, now),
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
    return Response.json({ symbol, price, conf, publishTime: p.publish_time, now, hourlyVol: hourlyVol(hourly), history: minute, source: { price: "Pyth Hermes", history: "Coinbase spot" } });
  } catch (e) { return Response.json({ error: String(e) }, { status: 502 }); }
}
