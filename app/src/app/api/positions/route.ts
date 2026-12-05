// A wallet's positions, with the state of the market each belongs to.
import { PublicKey } from "@solana/web3.js";
import { marketView, serverProgram } from "@/lib/server/chain";
import { positionOpening } from "@/lib/server/trades";
export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner") ?? ""; let pk: PublicKey; try { pk = new PublicKey(owner); } catch { return Response.json({ error: "bad owner" }, { status: 400 }); }
  try {
    const { program } = serverProgram();
    const rows = await program.account.position.all([{ memcmp: { offset: 8 + 32, bytes: pk.toBase58() } }]);
    const markets = new Map<string, any>(); const out = [];
    for (const r of rows) { const a = r.account; const mk = a.market.toBase58(); if (!markets.has(mk)) markets.set(mk, await program.account.market.fetchNullable(a.market));
      const m = markets.get(mk); out.push({ key: r.publicKey.toBase58(), market: mk, marketState: m ? m.state : null, settlementPrice: m ? m.settlementPrice.toString() : "0", gridLo: m ? m.gridLo.toString() : "0", gridHi: m ? m.gridHi.toString() : "0", nonce: a.nonce.toString(), kind: a.kind, ia: a.ia, ib: a.ib, short: a.short, claimed: a.claimed, units: a.units.toString(), premium: a.premium.toString(), shape: a.shape }); }
    // where and when each position was opened (immutable, cached): the entry flag on the chart
    const opened = await Promise.all(out.map((p) => positionOpening(p.key).catch(() => null)));
    return Response.json({ positions: out.map((p, i) => ({ ...p, opened: opened[i] })) });
  } catch (e) { return Response.json({ error: String(e).slice(0, 300) }, { status: 502 }); }
}
