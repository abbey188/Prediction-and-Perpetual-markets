// A wallet's history: opens, early exits and payouts, decoded from the chain. Read-only; the chain is the database.
import { PublicKey } from "@solana/web3.js";
import { ownerTrades } from "@/lib/server/trades";
export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner") ?? ""; let pk: PublicKey; try { pk = new PublicKey(owner); } catch { return Response.json({ error: "bad owner" }, { status: 400 }); }
  try { return Response.json({ trades: await ownerTrades(pk) }, { headers: { "Cache-Control": "private, max-age=10" } }); } catch (e) { return Response.json({ error: String(e).slice(0, 200) }, { status: 502 }); }
}
