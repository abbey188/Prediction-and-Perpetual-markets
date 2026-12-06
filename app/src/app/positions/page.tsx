"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import TokenMark from "@/components/TokenMark";
import { clock, dateTime, money, pct, priceText } from "@/lib/format";
import { TradeRow, useMarkets, useNow, useTrades } from "@/lib/hooks";
import { Live, PositionRow, useKernel, useLive, usePositions } from "@/lib/live";
import { payoutOf } from "@/lib/payout";
import { describe, num } from "@/lib/trade";
import { positionValue, specOf } from "@/lib/tradeView";
import { metaOf } from "@/lib/useMeta";
import { useOwner } from "@/lib/useOwner";

// The Positions list as designed: a column header, then one rounded row per position (what it is, entered at, paid, settles in, worth now).
const COLS = "minmax(0,1.7fr) 110px 100px 120px 150px";
type Markets = ReturnType<typeof useMarkets>["data"];

function Row({ r, live, markets, now }: { r: PositionRow; live: Live; markets: Markets; now: number }) {
  const m = live.markets.find((x) => x.key === r.market); const table = useKernel(m?.kernel ?? null); const meta = metaOf(m, live, markets ?? null);
  const val = positionValue(live, r, m, table, now, r.marketState === 1 ? payoutOf(r, BigInt(r.settlementPrice)) : undefined);
  const fmt = (x: number) => priceText(x, meta?.pair ?? false); const left = m ? Number(m.expiryTs) - now : null;
  const colour = val.phase === "open" && val.change !== null ? (val.change >= 0 ? "var(--up)" : "var(--down)") : undefined;
  return (
    <Link href={`/positions/${r.key}`} className="grid items-center gap-4 rounded-2xl bg-paper px-6 py-3.5 hover:bg-chip transition-colors" style={{ gridTemplateColumns: COLS }}>
      <span className="flex gap-3 items-center min-w-0">{meta && <TokenMark token={meta.token} size={30} />}
        <span className="min-w-0"><span className="block font-bold text-[15px]">{meta?.symbol ?? "…"} <span className="sub font-medium">{meta?.epoch}</span></span><span className="block text-sm font-medium truncate">{m ? describe(specOf(r), r.short, m, fmt) : ""}</span></span></span>
      <span className="font-semibold text-sm">{r.opened ? fmt(num(r.opened.spot)) : "—"}</span>
      <span className="font-semibold text-sm">{money(BigInt(r.premium))}</span>
      <span className="font-semibold text-sm">{val.phase === "settled" || val.phase === "void" ? (m ? dateTime(Number(m.expiryTs)) : "—") : left !== null && left > 0 ? clock(left) : "Settling"}</span>
      <span className="text-right"><span className="block font-bold text-base" style={{ color: colour }}>{val.worth !== null ? money(val.worth) : "—"}</span>
        {val.phase === "settled" ? <span className="block text-[13px] text-slate font-medium">paid to your wallet</span> : val.phase === "void" ? <span className="block text-[13px] text-slate font-medium">refunded</span>
          : val.change !== null && <span className="block text-[13px] font-bold" style={{ color: colour }}>{pct(val.change)}</span>}</span>
    </Link>
  );
}

/** A position that is gone from the chain (paid out, or sold back early) is still a row, drawn the same way, linking to its transaction. */
function Done({ t, live, markets }: { t: TradeRow; live: Live; markets: Markets }) {
  const m = live.markets.find((x) => x.key === t.market); const meta = metaOf(m, live, markets ?? null);
  return (
    <a href={`https://explorer.solana.com/tx/${t.signature}?cluster=devnet`} target="_blank" rel="noreferrer" className="grid items-center gap-4 rounded-2xl bg-paper/60 px-6 py-3.5 hover:bg-paper transition-colors" style={{ gridTemplateColumns: COLS }}>
      <span className="flex gap-3 items-center min-w-0">{meta && <TokenMark token={meta.token} size={30} />}<span><span className="block font-bold text-[15px]">{meta?.symbol ?? "Position"} <span className="sub font-medium">{meta?.epoch}</span></span><span className="block text-sm font-medium">{t.kind === "paid" ? "Settled" : "Closed early"}</span></span></span>
      <span /><span /><span className="font-semibold text-sm text-slate">{t.time ? dateTime(t.time) : ""}</span>
      <span className="text-right"><span className="block font-bold text-base">{money(BigInt(t.amount))}</span><span className="block text-[13px] text-slate font-medium">paid to your wallet</span></span>
    </a>
  );
}

export default function Positions() {
  const modal = useWalletModal(); const { owner } = useOwner(); const now = useNow(1000);
  const { live } = useLive(); const markets = useMarkets(); const rows = usePositions(owner, 0); const trades = useTrades(owner);
  // Open and Settled are two lists, not one: the choice lives in the URL (?t=settled)
  const [tab, setTab] = useState<"open" | "settled">("open");
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get("t") === "settled") setTab("settled"); } catch {} }, []);
  const pick = (t: "open" | "settled") => { setTab(t); const q = new URLSearchParams(window.location.search); if (t === "settled") q.set("t", "settled"); else q.delete("t"); window.history.replaceState(null, "", q.size ? `?${q}` : window.location.pathname); };
  if (!owner) return <div className="max-w-[560px] mx-auto panel p-6 text-center"><div className="font-extrabold text-xl tracking-tight">Connect a wallet</div><div className="sub py-2">Your positions show up here.</div><button className="cta" onClick={() => modal.setVisible(true)}>Connect wallet</button></div>;
  const open = rows.filter((r) => r.marketState === 0), settled = rows.filter((r) => r.marketState !== 0), done = (trades.data?.trades ?? []).filter((t) => t.kind !== "opened");
  const nSettled = settled.length + done.length; const empty = tab === "open" ? open.length === 0 : nSettled === 0;
  return (
    <div className="max-w-[1040px] mx-auto">
      <h1 className="sr-only">Positions</h1>
      <div className="flex justify-between items-center pb-4">
        <div className="seg" role="group" aria-label="Positions"><button aria-pressed={tab === "open"} onClick={() => pick("open")}>Open{open.length ? ` · ${open.length}` : ""}</button><button aria-pressed={tab === "settled"} onClick={() => pick("settled")}>Settled{nSettled ? ` · ${nSettled}` : ""}</button></div>
      </div>
      {!empty && <div className="grid gap-4 px-6 pb-2 sub" style={{ gridTemplateColumns: COLS }}><span /><span>Entered at</span><span>Paid</span><span>{tab === "open" ? "Settles in" : "Settled"}</span><span className="text-right">{tab === "open" ? "Worth now" : "Result"}</span></div>}
      <div key={tab} className="enter flex flex-col gap-1.5">
        {!live && [0, 1, 2].map((i) => <div key={i} className="skel h-[62px]" />)}
        {live && tab === "open" && open.map((r) => <Row key={r.key} r={r} live={live} markets={markets.data} now={now} />)}
        {live && tab === "settled" && settled.map((r) => <Row key={r.key} r={r} live={live} markets={markets.data} now={now} />)}
        {live && tab === "settled" && done.map((t) => <Done key={t.signature} t={t} live={live} markets={markets.data} />)}
        {live && empty && <div className="panel p-8 text-center"><div className="font-bold text-lg">{tab === "open" ? "No open positions" : "Nothing settled yet"}</div>{tab === "open" && <Link href="/" className="cta mt-4 max-w-[240px] mx-auto">See markets</Link>}</div>}
      </div>
    </div>
  );
}
