// The live protocol state for the app: fee schedule and every market that has not been closed, with its vault balance. Decoded on the server and cached for a few seconds.
import { connection as dynamic } from "next/server";
import { P, marketView, serverProgram } from "@/lib/server/chain";
let memo: { at: number; body: any } | null = null;
export async function GET() {
  await dynamic();
  if (memo && Date.now() - memo.at < 3000) return Response.json(memo.body);
  try {
    const { program, connection } = serverProgram();
    const [cfg, all] = await Promise.all([program.account.config.fetch(P.config()), program.account.market.all()]);
    const markets = await Promise.all(all.map(async (mk: any) => { const v = await connection.getTokenAccountBalance(P.vault(mk.publicKey)).then((b) => b.value.amount).catch(() => "0"); return marketView(mk.publicKey, mk.account, v); }));
    markets.sort((a, b) => Number(b.id) - Number(a.id));
    const body = { serverTime: Math.floor(Date.now() / 1000), config: { baseFeeBps: cfg.baseFeeBps, surchargeMaxBps: cfg.surchargeMaxBps, invKBps: cfg.invKBps, maxAgeSecs: cfg.maxAgeSecs, paused: cfg.paused, usdcMint: cfg.usdcMint.toBase58() }, markets };
    memo = { at: Date.now(), body }; return Response.json(body);
  } catch (e) { return Response.json({ error: String(e).slice(0, 300) }, { status: 502 }); }
}
