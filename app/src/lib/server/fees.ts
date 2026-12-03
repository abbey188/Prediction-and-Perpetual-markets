// Priority fee estimate for the app's transactions, server side (the RPC key stays here).
// On mainnet a Helius endpoint answers getPriorityFeeEstimate; on devnet that method does not exist, and any other provider lacks it, so the answer is built from the
// standard getRecentPrioritizationFees (the median of the recent non-zero fees on the accounts the transaction writes). Clamped so a spike cannot become a large bill.
import { medianNonZero, parseHelius } from "@/lib/feeParse";
import { hostOf, rpcFetch, rpcUrls } from "@/lib/server/rpc";

const MIN = 1_000, MAX = 2_000_000;             // micro-lamports per compute unit
let memo: { key: string; at: number; v: { microLamports: number; source: string } } | null = null;

const clamp = (x: number) => Math.min(MAX, Math.max(MIN, x));

export async function priorityFee(accounts: string[]): Promise<{ microLamports: number; source: string }> {
  const key = accounts.slice().sort().join(","); if (memo && memo.key === key && Date.now() - memo.at < 20_000) return memo.v;
  let v: { microLamports: number; source: string } | null = null;
  if (rpcUrls().some((u) => /helius/.test(hostOf(u)))) {
    try { const r = await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getPriorityFeeEstimate", params: [{ accountKeys: accounts, options: { priorityLevel: "Medium" } }] })); const x = parseHelius(r.text); if (x !== null) v = { microLamports: clamp(x), source: "helius" }; } catch { /* fall through to the standard method */ }
  }
  if (!v) {
    try { const r = await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getRecentPrioritizationFees", params: [accounts] })); const x = medianNonZero(r.text); v = { microLamports: clamp(x ?? 0), source: "recent-fees" }; } catch { v = { microLamports: MIN, source: "default" }; }
  }
  memo = { key, at: Date.now(), v }; return v;
}
