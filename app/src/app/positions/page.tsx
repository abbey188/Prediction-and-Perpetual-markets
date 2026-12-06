"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useOwner } from "@/lib/useOwner";
import TokenMark from "@/components/TokenMark";
import { countdown, dateTime, money, pct, priceText } from "@/lib/format";
import { useMarkets, useNow, useTrades } from "@/lib/hooks";
import { PositionRow, useKernel, useLive, usePositions } from "@/lib/live";
import { payoutOf } from "@/lib/payout";
import { describe, num } from "@/lib/trade";
import { positionValue, specOf } from "@/lib/tradeView";
import { useMeta } from "@/lib/useMeta";

function Row({ r, live, markets, now, report }: { r: PositionRow; live: NonNullable<ReturnType<typeof useLive>["live"]>; markets: ReturnType<typeof useMarkets>["data"]; now: number; report: (key: string, worth: bigint | null) => void }) {
  const m = live.markets.find((x) => x.key === r.market); const table = useKernel(m?.kernel ?? null); const meta = useMeta(m, live, markets);
  const val = positionValue(live, r, m, table, now, r.marketState === 1 ? payoutOf(r, BigInt(r.settlementPrice)) : undefined);
  useEffect(() => report(r.key, val.worth), [r.key, val.worth]); // eslint-disable-line react-hooks/exhaustive-deps
  const fmt = (x: number) => priceText(x, meta?.pair ?? false); const what = m ? describe(specOf(r), r.short, m, fmt) : "";
  const entry = r.opened ? fmt(num(r.opened.spot)) : "—"; const left = m ? Number(m.expiryTs) - now : null;
  return (
    <Link href={`/positions/${r.key}`} className="grid items-center gap-4 rounded-2xl bg-paper px-5 py-3.5 hover:bg-chip transition-colors" style={{ gridTemplateColumns: "minmax(0,1.8fr) 110px 100px 120px 140px" }}>
      <span className="flex gap-3 items-center min-w-0">{meta && <TokenMark token={meta.token} size={30} />}<span className="min-w-0"><span className="block font-bold text-[15px]">{meta?.symbol ?? "…"} <span className="sub">{meta?.epoch}</span></span><span className="block sub truncate">{what}</span></span></span>
      <span className="font-bold text-sm">{entry}</span><span className="font-bold text-sm">{money(BigInt(r.premium))}</span>
      <span className="font-bold text-sm">{val.phase === "settled" ? "Settled" : val.phase === "void" ? "Void" : left !== null && left > 0 ? countdown(left) : "Settling"}</span>
      <span className="text-right"><span className="block font-bold" style={{ color: val.phase === "open" && val.change !== null ? (val.change >= 0 ? "var(--up)" : "var(--down)") : undefined }}>{val.worth !== null ? money(val.worth) : "—"}</span>
        {val.phase === "settled" ? <span className="block text-[13px] text-slate font-medium">paid to your wallet</span> : val.phase === "void" ? <span className="block text-[13px] text-slate font-medium">refunded</span> : val.change !== null && <span className="block text-[13px] font-bold" style={{ color: val.change >= 0 ? "var(--up)" : "var(--down)" }}>{pct(val.change)}</span>}</span>
    </Link>
  );
}

export default function Positions() {
  const modal = useWalletModal(); const { owner, viewing } = useOwner(); const now = useNow(1000);
  const { live } = useLive(); const markets = useMarkets(); const [tick] = useState(0); const rows = usePositions(owner, tick); const trades = useTrades(owner); const [worths, setWorths] = useState<Record<string, bigint | null>>({}); const report = (k: string, w: bigint | null) => setWorths((o) => (o[k] === w ? o : { ...o, [k]: w }));
  if (!owner) return <div className="max-w-[560px] mx-auto panel p-6 text-center"><div className="font-extrabold text-xl tracking-tight">Connect a wallet</div><div className="sub py-2">Your open positions and past results show up here.</div><button className="cta" onClick={() => modal.setVisible(true)}>Connect wallet</button></div>;
  const paid = (trades.data?.trades ?? []).filter((t) => t.kind !== "opened");
  return (
    <div className="max-w-[1280px] mx-auto flex flex-col gap-6">
      <section aria-labelledby="open-h"><h1 id="open-h" className="sr-only">Positions</h1>
        {viewing && <div className="sub px-5 pb-3">Viewing {owner!.slice(0, 4)}…{owner!.slice(-4)} read-only. Connect that wallet to act on these.</div>}
        {rows.length > 0 && (() => { const paid = rows.reduce((a, r) => a + BigInt(r.premium), 0n); const ready = rows.every((r) => worths[r.key] !== undefined && worths[r.key] !== null); const worth = ready ? rows.reduce((a, r) => a + (worths[r.key] as bigint), 0n) : null; const ch = worth !== null && paid > 0n ? Number(worth - paid) / Number(paid) : null;
          return <div className="grid grid-cols-4 gap-4 pb-5">{[["Open positions", String(rows.length), null], ["Paid", money(paid), null], ["Worth now", worth !== null ? money(worth) : "—", null], ["Change", ch !== null ? pct(ch) : "—", ch]].map(([k, v, c]) => <div key={k as string} className="panel px-5 py-4"><div className="sub">{k as string}</div><div className="big text-[28px] pt-1.5" style={{ color: c === null ? undefined : (c as number) >= 0 ? "var(--up)" : "var(--down)" }}>{v as string}</div></div>)}</div>; })()}
        <div className="grid gap-4 px-5 pb-2 sub" style={{ gridTemplateColumns: "minmax(0,1.8fr) 110px 100px 120px 140px" }}><span /><span>Entered at</span><span>Paid</span><span>Settles in</span><span className="text-right">Worth now</span></div>
        <div className="flex flex-col gap-1.5">
          {live && rows.map((r) => <Row key={r.key} r={r} live={live} markets={markets.data} now={now} report={report} />)}
          {live && rows.length === 0 && <div className="panel p-6 text-center"><div className="font-bold">No open positions</div><div className="sub py-1">Pick a market and open one. Most you can lose is what you pay.</div><Link href="/" className="cta mt-3">See markets</Link></div>}
          {!live && [0, 1].map((i) => <div key={i} className="skel h-16" />)}
        </div>
      </section>
      {paid.length > 0 && <section aria-labelledby="hist-h"><h2 id="hist-h" className="sub px-5 pb-2">Closed and paid</h2>
        <div className="flex flex-col">{paid.map((t) => <a key={t.signature} href={`https://explorer.solana.com/tx/${t.signature}?cluster=devnet`} target="_blank" rel="noreferrer" className="flex justify-between gap-4 px-5 py-2.5 border-t border-ink/10 text-sm hover:bg-paper rounded-lg">
          <span className="font-semibold">{t.kind === "paid" ? "Paid to your wallet" : "Closed early"}</span><span className="sub">{t.time ? dateTime(t.time) : ""}</span><span className="font-bold">{money(BigInt(t.amount))}</span></a>)}</div></section>}
    </div>
  );
}
