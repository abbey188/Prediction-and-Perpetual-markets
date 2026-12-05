// The live protocol state for the app: fee schedule, the pool, its funding schedule, each asset's epochs, and every market that has not been closed with its vault, worst case and free cover.
// Decoded on the server and cached for a few seconds (each refresh reads every market, so this cache keeps a busy page inside the RPC plan).
import { connection as dynamic } from "next/server";
import { readProtocol, freeCover } from "@/lib/server/protocol";

export async function GET() {
  await dynamic();
  try {
    const p = await readProtocol(); const { cfg, prm } = p;
    const body = {
      serverTime: p.serverTime, prices: p.prices, pool: p.pool, schedule: p.schedule, assets: p.assets,
      config: { baseFeeBps: cfg.baseFeeBps, surchargeMaxBps: cfg.surchargeMaxBps, invKBps: cfg.invKBps, maxAgeSecs: cfg.maxAgeSecs, lagKBps: prm ? prm.lagKBps : 10000, oracleMaxAgeSecs: prm ? prm.oracleMaxAgeSecs : 0, exitFeeBps: prm ? prm.exitFeeBps : 0, exitEnabled: prm ? prm.exitEnabled : true, paused: cfg.paused, usdcMint: cfg.usdcMint.toBase58() },
      markets: p.markets.map((m) => ({ ...m, freeCover: freeCover(m) })),
    };
    return Response.json(body);
  } catch (e) { return Response.json({ error: String(e).slice(0, 300) }, { status: 502 }); }
}
