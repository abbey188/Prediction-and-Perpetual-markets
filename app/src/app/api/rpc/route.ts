// Forwards JSON-RPC from the browser to the server's RPC endpoint, so the endpoint's key never leaves the server. Only the calls the app needs are allowed.
import { rpcUrl } from "@/lib/server/chain";
const ALLOWED = new Set(["getAccountInfo", "getMultipleAccounts", "getBalance", "getTokenAccountBalance", "getLatestBlockhash", "getBlockHeight", "getSignatureStatuses", "getTransaction", "simulateTransaction", "sendTransaction", "getMinimumBalanceForRentExemption", "getSlot", "getVersion", "getFeeForMessage", "getRecentPrioritizationFees", "isBlockhashValid"]);
export async function POST(req: Request) {
  let body: any; try { body = await req.json(); } catch { return Response.json({ error: "bad request" }, { status: 400 }); }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > 20 || calls.some((c) => !c || typeof c.method !== "string" || !ALLOWED.has(c.method))) return Response.json({ error: "method not allowed" }, { status: 403 });
  const r = await fetch(rpcUrl(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  return new Response(await r.text(), { status: r.status, headers: { "Content-Type": "application/json" } });
}
