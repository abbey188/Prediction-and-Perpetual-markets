// Recent activity of the program, read from the chain and decoded with the program's own IDL. No database: the chain is the history.
// With a Helius endpoint one getTransactionsForAddress call returns full transactions; any other endpoint falls back to getSignaturesForAddress plus getTransaction.
// Two kinds of event are decoded: log events (the view instructions, and anything emitted before the program moved to inner-instruction events) and
// inner-instruction events (what the program emits now for every state change, which a log limit cannot cut off).
import { PublicKey } from "@solana/web3.js";
import { PROGRAM_ID, serverProgram } from "@/lib/server/chain";
import { hostOf, rpcFetch, rpcUrls } from "@/lib/server/rpc";

const EVENT_TAG = Buffer.from("e445a52e51cb9a1d", "hex");
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58(s: string): Buffer { let n = 0n; for (const ch of s) n = n * 58n + BigInt(B58.indexOf(ch)); const out: number[] = []; while (n > 0n) { out.unshift(Number(n & 0xffn)); n >>= 8n; } for (const ch of s) { if (ch === "1") out.unshift(0); else break; } return Buffer.from(out); }
/** JSON-safe copy of decoded event data (BN, PublicKey and bigint become strings). */
export function plain(x: any): any {
  if (x === null || typeof x !== "object") return typeof x === "bigint" ? x.toString() : x;
  if (typeof x.toBase58 === "function") return x.toBase58();
  if (Array.isArray(x.words) && typeof x.toString === "function") return x.toString();   // a BN (class names are mangled in a production bundle, so detect by shape)
  if (Array.isArray(x)) return x.length > 70 ? `[${x.length} items]` : x.map(plain);
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
}
export interface ActivityItem { signature: string; slot: number; time: number | null; ok: boolean; instruction: string | null; events: { name: string; data: any }[] }

/** Decode one fetched transaction (RPC "json" encoding with meta) into an activity row. */
export function decodeTx(tx: any, sig: string, slot: number, time: number | null, coder: any): ActivityItem {
  const events: { name: string; data: any }[] = []; let instruction: string | null = null;
  const msg = tx.transaction?.message ?? {}; const keys: string[] = [...(msg.accountKeys ?? []), ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];
  const mine = (idx: number) => keys[idx] === PROGRAM_ID.toBase58();
  for (const ix of msg.instructions ?? []) if (mine(ix.programIdIndex)) { try { const d = coder.instruction.decode(b58(ix.data)); if (d && !instruction) instruction = d.name; } catch { /* not one of ours */ } }
  for (const inner of tx.meta?.innerInstructions ?? []) for (const ix of inner.instructions) {
    if (!mine(ix.programIdIndex)) continue; const d = b58(ix.data);
    if (d.length > 8 && d.subarray(0, 8).equals(EVENT_TAG)) { try { const e = coder.events.decode(d.subarray(8).toString("base64")); if (e) events.push({ name: e.name, data: plain(e.data) }); } catch { /* skip */ } }
  }
  for (const line of tx.meta?.logMessages ?? []) if (line.startsWith("Program data: ")) { try { const e = coder.events.decode(line.slice(14)); if (e) events.push({ name: e.name, data: plain(e.data) }); } catch { /* a log line from another program */ } }
  return { signature: sig, slot, time, ok: !tx.meta?.err, instruction, events };
}

let memo: { at: number; n: number; v: ActivityItem[] } | null = null;
export async function recentActivity(limit = 20): Promise<{ items: ActivityItem[]; source: string }> {
  limit = Math.min(Math.max(limit, 1), 50);
  if (memo && memo.n >= limit && Date.now() - memo.at < 10_000) return { items: memo.v.slice(0, limit), source: "cache" };
  const { program } = serverProgram(); const coder = program.coder; const items: ActivityItem[] = []; let source = "standard rpc";
  if (rpcUrls().some((u) => /helius/.test(hostOf(u)))) {
    try {
      const r = await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransactionsForAddress", params: [PROGRAM_ID.toBase58(), { transactionDetails: "full", limit, sortOrder: "desc", encoding: "json", maxSupportedTransactionVersion: 0 }] }));
      const rows = JSON.parse(r.text)?.result?.data; if (Array.isArray(rows)) { for (const t of rows) items.push(decodeTx(t, t.transaction.signatures[0], t.slot, t.blockTime ?? null, coder)); source = "helius getTransactionsForAddress"; }
    } catch { /* standard path below */ }
  }
  if (!items.length) {
    const sr = await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params: [PROGRAM_ID.toBase58(), { limit }] })); const sigs: any[] = JSON.parse(sr.text)?.result ?? [];
    const txs = await Promise.all(sigs.map(async (s) => { const tr = await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: [s.signature, { encoding: "json", maxSupportedTransactionVersion: 0 }] })); return { s, t: JSON.parse(tr.text)?.result }; }));
    for (const { s, t } of txs) if (t) items.push(decodeTx(t, s.signature, s.slot, s.blockTime ?? null, coder));
  }
  memo = { at: Date.now(), n: limit, v: items }; return { items, source };
}
