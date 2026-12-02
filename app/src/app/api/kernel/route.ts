// A finalised pricing table never changes, so it is fetched once per address and kept.
import { PublicKey } from "@solana/web3.js";
import { serverProgram } from "@/lib/server/chain";
const cache = new Map<string, string[]>();
export async function GET(req: Request) {
  const key = new URL(req.url).searchParams.get("key") ?? ""; let pk: PublicKey; try { pk = new PublicKey(key); } catch { return Response.json({ error: "bad key" }, { status: 400 }); }
  const hit = cache.get(key); if (hit) return Response.json({ table: hit });
  try { const k = await serverProgram().program.account.kernel.fetch(pk); if (k.finalised !== 1) return Response.json({ error: "table not final" }, { status: 409 }); const table = k.table.map((x: any) => x.toString()); cache.set(key, table); return Response.json({ table }); }
  catch (e) { return Response.json({ error: String(e).slice(0, 200) }, { status: 502 }); }
}
