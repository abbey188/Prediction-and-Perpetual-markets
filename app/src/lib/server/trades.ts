// What a wallet did, read from the chain. A position account is closed when it is claimed or sold back, so its history lives in transactions, not accounts.
//  - positionOpening: where and when a position was opened (the PositionOpened event in the position account's first transaction). Immutable, so cached for good.
//  - ownerTrades: the wallet's opens, early exits and payouts, from the transactions that touched its USDC account.
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { P, PROGRAM_ID, serverProgram } from "@/lib/server/chain";
import { decodeTx } from "@/lib/server/activity";
import { rpcFetch } from "@/lib/server/rpc";

const rpc = async (method: string, params: unknown[]) => JSON.parse((await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }))).text)?.result;
const getTx = (sig: string) => rpc("getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);

export interface Opening { signature: string; time: number | null; spot: string; premium: string; units: string; feeBps: string }
const openings = new Map<string, Opening | null>();

/** The transaction that opened a position: the oldest signature on its account. */
export async function positionOpening(position: string): Promise<Opening | null> {
  if (openings.has(position)) return openings.get(position)!;
  const { program } = serverProgram();
  const sigs: any[] = (await rpc("getSignaturesForAddress", [position, { limit: 1000 }])) ?? [];
  const first = sigs.filter((s) => !s.err).at(-1); if (!first) return null;      // newest first, so the last one is the oldest
  const tx = await getTx(first.signature); if (!tx) return null;
  const item = decodeTx(tx, first.signature, first.slot, first.blockTime ?? null, program.coder);
  const ev = item.events.find((e) => e.name.toLowerCase() === "positionopened"); if (!ev) return null;
  const out: Opening = { signature: first.signature, time: first.blockTime ?? null, spot: String(ev.data.spot), premium: String(ev.data.premium), units: String(ev.data.units), feeBps: String(ev.data.feeBps ?? ev.data.fee_bps ?? "0") };
  openings.set(position, out); return out;
}

export interface Trade { signature: string; time: number | null; kind: "opened" | "closed" | "paid"; market: string | null; amount: string; spot?: string }
const memo = new Map<string, { at: number; v: Trade[] }>();

/** Opens, early exits and payouts of a wallet, newest first. `amount` is micro-USDC: the premium paid, the sale proceeds, or the payout received. */
export async function ownerTrades(owner: PublicKey, limit = 40): Promise<Trade[]> {
  const key = owner.toBase58(); const hit = memo.get(key); if (hit && Date.now() - hit.at < 15_000) return hit.v;
  const { program } = serverProgram(); const ata = getAssociatedTokenAddressSync(P.usdc(), owner);
  const sigs: any[] = (await rpc("getSignaturesForAddress", [ata.toBase58(), { limit: Math.min(limit, 100) }])) ?? [];
  const idl: any = (program as any).idl; const accountsOf = (name: string): string[] => idl.instructions.find((i: any) => i.name === name)?.accounts?.map((a: any) => a.name) ?? [];
  const out: Trade[] = [];
  const txs = await Promise.all(sigs.filter((s) => !s.err).map(async (s) => ({ s, tx: await getTx(s.signature).catch(() => null) })));
  for (const { s, tx } of txs) {
    if (!tx) continue;
    const msg = tx.transaction?.message ?? {}; const keys: string[] = [...(msg.accountKeys ?? []), ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];
    const ataIdx = keys.indexOf(ata.toBase58());
    const bal = (arr: any[]) => BigInt(arr?.find((b: any) => b.accountIndex === ataIdx)?.uiTokenAmount?.amount ?? "0");
    const delta = ataIdx >= 0 ? bal(tx.meta?.postTokenBalances) - bal(tx.meta?.preTokenBalances) : 0n;
    const item = decodeTx(tx, s.signature, s.slot, s.blockTime ?? null, program.coder);
    const ev = (n: string) => item.events.find((e) => e.name.toLowerCase() === n);
    const programIx = (msg.instructions ?? []).find((ix: any) => keys[ix.programIdIndex] === PROGRAM_ID.toBase58());
    const marketOf = (name: string) => { const i = accountsOf(name).indexOf("market"); return i >= 0 && programIx ? keys[programIx.accounts[i]] ?? null : null; };
    if (item.instruction === "claim") out.push({ signature: s.signature, time: s.blockTime ?? null, kind: "paid", market: marketOf("claim"), amount: delta.toString() });
    else if (ev("positionexited")) { const e = ev("positionexited")!.data; out.push({ signature: s.signature, time: s.blockTime ?? null, kind: "closed", market: e.market, amount: String(e.paid), spot: String(e.spot) }); }
    else if (ev("positionopened")) { const e = ev("positionopened")!.data; if (e.owner === owner.toBase58()) out.push({ signature: s.signature, time: s.blockTime ?? null, kind: "opened", market: e.market, amount: String(e.premium), spot: String(e.spot) }); }
  }
  memo.set(key, { at: Date.now(), v: out }); return out;
}
