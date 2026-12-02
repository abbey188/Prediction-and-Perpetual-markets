"use client";
import { useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PositionRow } from "@/lib/live";
import { claimAndClose, explorer } from "@/lib/client";
import { payoutOf } from "@/lib/payout";

const usd = (m: bigint) => (Number(m) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const describe = (p: PositionRow) => p.kind === 1 ? `${p.short ? "Short" : "Long"} shape` : `${p.short ? "Short" : "Long"} range ${p.ia}-${p.ib}`;

/** The connected wallet's positions on devnet, with claim buttons once their market has settled. */
export default function Positions({ rows, onChange }: { rows: PositionRow[]; onChange: () => void }) {
  const wallet = useWallet(); const { connection } = useConnection(); const [busy, setBusy] = useState<string | null>(null); const [note, setNote] = useState<{ text: string; sig?: string } | null>(null);
  const claim = async (r: PositionRow) => { setBusy(r.key); setNote(null); try { const sig = await claimAndClose(connection, wallet as any, r); setNote({ text: "Claimed", sig }); onChange(); } catch (e: any) { setNote({ text: String(e?.message ?? e).slice(0, 200) }); } finally { setBusy(null); } };
  if (!wallet.publicKey) return <p className="text-sm text-mute">Connect a wallet to see your positions.</p>;
  if (!rows.length) return <p className="text-sm text-mute">No positions yet.</p>;
  return (<div className="flex flex-col gap-2">
    {rows.map((r) => {
      const settled = r.marketState === 1, voided = r.marketState === 2; const payout = settled ? payoutOf(r, BigInt(r.settlementPrice)) : voided ? BigInt(r.premium) : null;
      return (<div key={r.key} className="grid grid-cols-[1fr_auto] items-center gap-x-3 rounded border border-line p-3 text-sm">
        <div><div>{describe(r)}</div><div className="num text-xs text-mute">paid {usd(BigInt(r.premium))} USDC · max payout {usd(BigInt(r.units))} USDC · {r.claimed ? "claimed" : r.marketState === 0 ? "market open" : settled ? "settled" : "void, premium refunded"}</div></div>
        {!r.claimed && payout !== null ? <button disabled={busy === r.key} onClick={() => claim(r)} className="rounded bg-up px-3 py-1.5 text-xs font-medium text-bg disabled:opacity-50">{busy === r.key ? "…" : `Claim ${usd(payout)} USDC`}</button> : <span className="text-xs text-mute">{r.claimed ? "done" : "waiting"}</span>}
      </div>);
    })}
    {note && <p className="text-xs text-mute">{note.text}{note.sig && <> · <a className="underline" href={explorer(note.sig)} target="_blank" rel="noreferrer">view transaction</a></>}</p>}
  </div>);
}
