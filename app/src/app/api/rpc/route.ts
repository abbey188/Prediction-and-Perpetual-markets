// Forwards JSON-RPC from the browser to the server's RPC endpoint, so the endpoint's key never leaves the server. Only the calls the app needs are allowed.
import { allow, rpcFetch } from "@/lib/server/rpc";
const ALLOWED = new Set(["getAccountInfo", "getMultipleAccounts", "getBalance", "getTokenAccountBalance", "getLatestBlockhash", "getBlockHeight", "getSignatureStatuses", "getTransaction", "simulateTransaction", "sendTransaction", "getMinimumBalanceForRentExemption", "getSlot", "getVersion", "getFeeForMessage", "getRecentPrioritizationFees", "isBlockhashValid"]);
export async function POST(req: Request) {
  const client = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!allow(client)) return Response.json({ error: "too many requests" }, { status: 429, headers: { "Retry-After": "10" } });
  let body: any; try { body = await req.json(); } catch { return Response.json({ error: "bad request" }, { status: 400 }); }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > 20 || calls.some((c) => !c || typeof c.method !== "string" || !ALLOWED.has(c.method))) return Response.json({ error: "method not allowed" }, { status: 403 });
  try {
    const r = await rpcFetch(JSON.stringify(body));
    return new Response(r.text, { status: r.status, headers: { "Content-Type": "application/json" } });
  } catch (e: any) { return Response.json({ error: String(e?.message ?? e) }, { status: 502 }); }
}
