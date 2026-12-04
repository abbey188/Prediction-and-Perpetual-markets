// The live protocol state for the app: fee schedule and every market that has not been closed, with its vault balance. Decoded on the server and cached for a few seconds.
import { connection as dynamic } from "next/server";
import { P, marketView, parsePriceAccount, priceAccount, serverProgram } from "@/lib/server/chain";
// 10 s: each refresh reads every market (getProgramAccounts, 10 Helius credits), so this cache is what keeps a busy page inside the plan's credits
let memo: { at: number; body: any } | null = null;
export async function GET() {
  await dynamic();
  if (memo && Date.now() - memo.at < 10_000) return Response.json(memo.body);
  try {
    const { program, connection } = serverProgram();
    const [cfg, all, prm] = await Promise.all([program.account.config.fetch(P.config()), program.account.market.all(), program.account.params.fetchNullable(P.params())]);
    const markets = await Promise.all(all.map(async (mk: any) => { const v = await connection.getTokenAccountBalance(P.vault(mk.publicKey)).then((b) => b.value.amount).catch(() => "0"); return marketView(mk.publicKey, mk.account, v); }));
    markets.sort((a, b) => Number(b.id) - Number(a.id));
    // the on-chain price the program will use for a trade, per feed of every open market
    const feeds = [...new Set(markets.filter((m) => m.state === 0).flatMap((m) => (m.kind === 1 ? [m.feedA, m.feedB] : [m.feedA])))];
    const infos = feeds.length ? await connection.getMultipleAccountsInfo(feeds.map(priceAccount)) : [];
    const prices: Record<string, { price: string; publishTime: number }> = {}; feeds.forEach((f, i) => { const d = infos[i]?.data; if (d) prices[f] = parsePriceAccount(d); });
    const body = { serverTime: Math.floor(Date.now() / 1000), prices, config: { baseFeeBps: cfg.baseFeeBps, surchargeMaxBps: cfg.surchargeMaxBps, invKBps: cfg.invKBps, maxAgeSecs: cfg.maxAgeSecs, lagKBps: prm ? prm.lagKBps : 10000, oracleMaxAgeSecs: prm ? prm.oracleMaxAgeSecs : 0, exitFeeBps: prm ? prm.exitFeeBps : 0, exitEnabled: prm ? prm.exitEnabled : true, paused: cfg.paused, usdcMint: cfg.usdcMint.toBase58() }, markets };
    memo = { at: Date.now(), body }; return Response.json(body);
  } catch (e) { return Response.json({ error: String(e).slice(0, 300) }, { status: 502 }); }
}
