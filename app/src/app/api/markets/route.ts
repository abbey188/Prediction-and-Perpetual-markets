// The Markets page in one call: for every listed asset and pair, the live Pyth price, the 24 hour change and a small price line, and for each of its 4 hour, 24 hour
// and 3 day epochs whether a market is open for entry now, when it settles, the largest stake it will take, and (when none is open) when the next one can open.
// Prices come from Pyth Hermes and public candles on the server; market state comes from the chain. Nothing is simulated.
import { connection as dynamic } from "next/server";
import registry from "@/lib/registry.json";
import { ASSETS } from "@/lib/assets";
import { candles, pairCandles } from "@/lib/server/candles";
import { P, parsePriceAccount, priceAccount, serverProgram } from "@/lib/server/chain";
import { readProtocol, fundingOpensAt, freeCover, marketStateOf, Protocol } from "@/lib/server/protocol";
import { SC, feeConfig, paramsFrom, Spec } from "@/lib/engine/quote";
import { largestStake } from "@/lib/engine/insight";
import { tokenOf } from "@/lib/tokens";

// the configured Hermes first (its key stays on the server), then the free public one, so the page still has prices if the keyed endpoint is down
const HERMES = [process.env.HERMES_URL ?? "https://pyth.dourolabs.app/hermes", "https://hermes.pyth.network"];
const LABEL: Record<number, string> = { 14400: "4h", 86400: "24h", 259200: "3d" };
const tables = new Map<string, bigint[]>();
const sparks = new Map<string, { at: number; t: number[]; p: number[] }>();
let hermesMemo: { at: number; v: Record<string, number>; source: string } | null = null;

/** Prices for every listed feed: Pyth Hermes when an endpoint answers, otherwise the sponsored Pyth price accounts on chain that the keeper refreshes every tick (no key needed). */
async function livePrices(): Promise<{ v: Record<string, number>; source: string }> {
  if (hermesMemo && Date.now() - hermesMemo.at < 5_000) return hermesMemo;
  const ids = Object.values(registry.feeds as Record<string, string>); const key = process.env.PYTH_API_KEY;
  let r: Response | null = null;
  for (const base of HERMES) {
    try { const x = await fetch(`${base}/v2/updates/price/latest?${ids.map((i) => `ids[]=${i}`).join("&")}&parsed=true`, { headers: key && base === HERMES[0] ? { Authorization: `Bearer ${key}` } : {}, cache: "no-store" }); if (x.ok) { r = x; break; } } catch { /* try the next one */ }
  }
  if (!r) {
    const infos = await serverProgram().connection.getMultipleAccountsInfo(ids.map((f) => priceAccount(f)));
    const out: Record<string, number> = {}; ids.forEach((f, i) => { const d = infos[i]?.data; if (d) out[f] = Number(parsePriceAccount(d as Buffer).price) / 1e12; });
    hermesMemo = { at: Date.now(), v: out, source: "Pyth price accounts on Solana" }; return hermesMemo;
  }
  const out: Record<string, number> = {}; for (const x of (await r.json()).parsed as { id: string; price: { price: string; expo: number } }[]) out[x.id.replace(/^0x/, "")] = Number(x.price.price) * 10 ** x.price.expo;
  hermesMemo = { at: Date.now(), v: out, source: "Pyth Hermes" }; return hermesMemo;
}
async function spark(symbol: string): Promise<{ t: number[]; p: number[] }> {
  const hit = sparks.get(symbol); if (hit && Date.now() - hit.at < 300_000) return hit;
  const a = ASSETS[symbol]; const end = Math.floor(Date.now() / 1000 / 900) * 900, start = end - 86400;
  const rows = a.legs ? await pairCandles(a.legs[0], a.legs[1], 900, start, end) : await candles(a.product!, 900, start, end);
  const v = { at: Date.now(), t: rows.map((x) => x[0]), p: rows.map((x) => x[4]) }; sparks.set(symbol, v); return v;
}
async function table(key: string): Promise<bigint[]> {
  const hit = tables.get(key); if (hit) return hit;
  const k: any = await serverProgram().program.account.kernel.fetch(key); const t = k.table.map((x: any) => BigInt(x.toString())); tables.set(key, t); return t;
}

export async function GET() {
  await dynamic();
  try {
    const p: Protocol = await readProtocol(); const { v: prices, source: priceSource } = await livePrices(); const now = p.serverTime;
    const fee = (m: Protocol["markets"][number]) => feeConfig(p.cfg, paramsFrom(p.prm), BigInt(m.maxAgeSecs));
    const out = await Promise.all(Object.keys(ASSETS).map(async (symbol) => {
      const a = ASSETS[symbol], cfgA = p.assets[symbol];
      const price = a.feedB ? prices[a.feed] / prices[a.feedB] : prices[a.feed];
      const sp = await spark(symbol).catch(() => ({ t: [] as number[], p: [] as number[] }));
      const first = sp.p[0], change24h = first ? (price / first - 1) * 100 : null;
      const pts = 48, line = sp.p.length ? Array.from({ length: pts }, (_, i) => sp.p[Math.min(sp.p.length - 1, Math.round(i * (sp.p.length - 1) / (pts - 1)))]) : [];
      const epochs = await Promise.all((cfgA?.epochs ?? []).filter((e) => LABEL[e.durationSecs]).map(async (e) => {
        const m = p.markets.filter((x) => x.state === 0 && x.kind === cfgA.kind && x.feedA === cfgA.feedA && (cfgA.kind === 0 || x.feedB === cfgA.feedB) && Number(x.expiryTs) - Number(x.openTs) === e.durationSecs && Number(x.entryCloseTs) > now + 60).sort((x, y) => { const d = BigInt(y.vault) - BigInt(x.vault); return d > 0n ? 1 : d < 0n ? -1 : 0; })[0];   // several open markets for one epoch: offer the deepest
        if (m) {
          let maxStake: string | null = null;
          try {
            const pa = p.prices[m.feedA], pb = m.kind === 1 ? p.prices[m.feedB] : null;
            if (pa && (m.kind === 0 || pb)) {
              const spot = pb ? (BigInt(pa.price) * SC) / BigInt(pb.price) : BigInt(pa.price); const ms = marketStateOf(m, await table(m.kernel));
              const node = Number(((spot - ms.gridLo) * 64n) / (ms.gridHi - ms.gridLo)), ia = Math.max(0, Math.min(56, node - 4)); const spec: Spec = { kind: "range", ia, ib: ia + 8 };
              maxStake = largestStake(ms, fee(m), spot, BigInt(now), BigInt(m.vault), spec, false).stake.toString();
            }
          } catch { /* a stake hint is optional */ }
          return { label: LABEL[e.durationSecs], durationSecs: e.durationSecs, open: true, market: m.key, id: m.id, expiryTs: Number(m.expiryTs), entryCloseTs: Number(m.entryCloseTs), vault: m.vault, freeCover: freeCover(m), maxStake };
        }
        const f = fundingOpensAt(p.schedule, now, e.durationSecs);
        return { label: LABEL[e.durationSecs], durationSecs: e.durationSecs, open: false, opensAt: f.opensAt, reason: f.reason ?? "no market is open for entry right now" };
      }));
      return { symbol, name: tokenOf(symbol).name, token: tokenOf(symbol), pair: !!a.legs, price, change24h, spark: line, epochs: epochs.sort((x, y) => x.durationSecs - y.durationSecs) };
    }));
    return Response.json({ serverTime: now, assets: out, source: { price: priceSource, history: "Coinbase spot", markets: "Solana devnet" } }, { headers: { "Cache-Control": "public, s-maxage=5, stale-while-revalidate=20" } });
  } catch (e) { return Response.json({ error: String(e).slice(0, 300) }, { status: 502 }); }
}
