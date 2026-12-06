"use client";
import Link from "next/link";
import { useState } from "react";
import TokenMark from "@/components/TokenMark";
import { MarketsAsset, MarketsEpoch, MarketsAnswer, useMarkets, useNow } from "@/lib/hooks";
import { Live, PositionRow, useKernel, useLive, usePositions } from "@/lib/live";
import { metaOf } from "@/lib/useMeta";
import { useOwner } from "@/lib/useOwner";
import { describe } from "@/lib/trade";
import { positionValue, specOf } from "@/lib/tradeView";
import { payoutOf } from "@/lib/payout";
import { countdown, money, pct, priceText } from "@/lib/format";

const SHAPES = [
  { key: "higher", label: "Higher than", path: (t: number) => 1 / (1 + Math.exp(-(t - 0.5) * 10)) },
  { key: "lower", label: "Lower than", path: (t: number) => 1 - 1 / (1 + Math.exp(-(t - 0.5) * 10)) },
  { key: "near", label: "Near", path: (t: number) => Math.exp(-0.5 * ((t - 0.5) / 0.14) ** 2) },
  { key: "far", label: "Far from", path: (t: number) => 1 - Math.exp(-0.5 * ((t - 0.5) / 0.17) ** 2) },
] as const;
const icon = (f: (t: number) => number) => Array.from({ length: 25 }, (_, i) => { const t = i / 24; return `${i ? "L" : "M"}${(3 + f(t) * 22).toFixed(1)},${(27 - t * 24).toFixed(1)}`; }).join(" ");

function Spark({ v, up }: { v: number[]; up: boolean }) {
  if (v.length < 2) return <span className="w-[72px]" />;
  const lo = Math.min(...v), hi = Math.max(...v), r = hi - lo || 1;
  const d = v.map((y, i) => `${i ? "L" : "M"}${((i / (v.length - 1)) * 70 + 1).toFixed(1)},${(22 - ((y - lo) / r) * 20).toFixed(1)}`).join(" ");
  return <svg width="72" height="24" viewBox="0 0 72 24" aria-hidden><path d={d} fill="none" stroke={up ? "var(--up)" : "var(--down)"} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}


function Mini({ r, live, markets, now, pair }: { r: PositionRow; live: Live; markets: MarketsAnswer | null; now: number; pair: boolean }) {
  const m = live.markets.find((x) => x.key === r.market); const table = useKernel(m?.kernel ?? null); const meta = metaOf(m, live, markets);
  const val = positionValue(live, r, m, table, now, r.marketState === 1 ? payoutOf(r, BigInt(r.settlementPrice)) : undefined); const fmt = (x: number) => priceText(x, pair);
  return (
    <Link href={`/positions/${r.key}`} className="flex gap-3 items-center justify-between py-2.5 px-1 border-t border-ink/10 text-sm hover:bg-ink/[0.03] transition-colors rounded">
      <span className="font-semibold min-w-0 truncate">{m ? describe(specOf(r), r.short, m, fmt) : "…"} <span className="sub">{meta?.epoch}</span></span>
      <span className="sub whitespace-nowrap">paid {money(BigInt(r.premium))}</span>
      <span className="font-bold whitespace-nowrap">worth {val.worth !== null ? money(val.worth) : "—"} {val.change !== null && <span style={{ color: val.change >= 0 ? "var(--up)" : "var(--down)" }}>{pct(val.change)}</span>}</span>
    </Link>
  );
}

function Row({ a, open, toggle, now, mine, live, markets }: { a: MarketsAsset; open: boolean; toggle: () => void; now: number; mine: PositionRow[]; live: Live | null; markets: MarketsAnswer | null }) {
  const eps = a.epochs; const firstOpen = eps.findIndex((e) => e.open);
  const [pick, setPick] = useState<string | null>(null);
  const ep: MarketsEpoch | undefined = eps.find((e) => e.label === pick) ?? eps[firstOpen >= 0 ? firstOpen : 0];
  const up = (a.change24h ?? 0) >= 0;
  return (
    <div className={`rounded-2xl px-6 transition-colors ${open ? "bg-paper" : "hover:bg-paper/50"}`}>
      <div className="flex items-center gap-4 h-[72px]">
        <button onClick={toggle} aria-expanded={open} aria-label={`${a.symbol} ${a.name}`} className="flex items-center gap-3 flex-1 min-w-0 h-full text-left"><TokenMark token={a.token} size={34} /><span><span className="block text-xl font-bold tracking-tight">{a.symbol}</span><span className="block sub">{a.name}</span></span></button>
        <div className="flex gap-1.5">{eps.map((e) => e.open
          ? <Link key={e.label} href={`/trade/${a.symbol}?e=${e.label}`} className="press rounded-lg bg-chip px-3 py-1.5 text-[13px] font-bold hover:bg-ink hover:text-on" title={`Opens ${e.label} market`}>{e.label}<span className="font-medium text-slate ml-1.5 chip-sub">{e.entryCloseTs && now > 0 ? countdown(e.entryCloseTs - now) : ""}</span></Link>
          : <span key={e.label} className="rounded-lg px-3 py-1.5 text-[13px] font-bold text-slate opacity-50 border border-track" title={e.reason}>{e.label}</span>)}</div>
        <button onClick={toggle} aria-expanded={open} tabIndex={-1} aria-hidden className="flex items-center gap-5 h-full">
          {mine.length > 0 && <span className="tag" style={{ background: "var(--ink)", color: "var(--on)" }}>{mine.length} {mine.length === 1 ? "position" : "positions"}</span>}
          <span className="hidden xl:block"><Spark v={a.spark} up={up} /></span>
          <span className="text-right w-[110px]"><span className="block text-[18px] font-bold">{priceText(a.price, a.pair)}</span>{a.change24h !== null && <span className="block text-xs font-bold" style={{ color: up ? "var(--up)" : "var(--down)" }}>{pct(a.change24h / 100)}</span>}</span>
        </button>
      </div>
      <div className="grid transition-[grid-template-rows] duration-300 ease-out" style={{ gridTemplateRows: open ? "1fr" : "0fr" }}>
        <div className="overflow-hidden"><div className="pb-5">
          <div className="flex justify-between items-center pb-3 gap-3 flex-wrap">
            <div className="seg" role="group" aria-label="Settles in">{eps.map((e) => <button key={e.label} aria-pressed={e.label === ep?.label} onClick={() => setPick(e.label)}>{e.label}</button>)}</div>
            <span className="sub">{now === 0 ? "" : ep?.open && ep.entryCloseTs ? `Entry closes in ${countdown(ep.entryCloseTs - now)}` : ep?.opensAt ? `Opens in ${countdown(ep.opensAt - now)}` : "Closed"}</span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {SHAPES.map((s) => ep?.open
              ? <Link key={s.key} href={`/trade/${a.symbol}?e=${ep.label}&shape=${s.key}`} className="press flex items-center gap-2.5 bg-chip rounded-xl px-3 py-2.5 text-sm font-bold hover:bg-ink hover:text-on">
                  <svg width="26" height="28" viewBox="0 0 28 30" className="flex-none"><path d={icon(s.path)} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>{s.label} {priceText(a.price, a.pair)}
                </Link>
              : <span key={s.key} className="flex items-center gap-2.5 bg-chip rounded-xl px-3 py-2.5 text-sm font-bold opacity-40">{s.label} {priceText(a.price, a.pair)}</span>)}
          </div>
          {mine.length > 0 && live && <div className="pt-4"><div className="sub pb-1">Your open positions</div>{mine.map((r) => <Mini key={r.key} r={r} live={live} markets={markets} now={now} pair={a.pair} />)}</div>}
        </div></div>
      </div>
    </div>
  );
}

export default function Markets() {
  const m = useMarkets(); const now = useNow(1000); const [openSym, setOpenSym] = useState<string | null>("SOL");
  const assets = m.data?.assets ?? []; const { owner } = useOwner(); const { live } = useLive(); const rows = usePositions(owner, 0);
  const bySymbol = (sym: string) => rows.filter((r) => r.marketState === 0 && metaOf(live?.markets.find((x) => x.key === r.market), live, m.data)?.symbol === sym);
  return (
    <div className="max-w-[1100px] mx-auto flex flex-col gap-1">
      <h1 className="sr-only">Markets</h1>
      {m.loading && !m.data && [0, 1, 2, 3].map((i) => <div key={i} className="skel h-16" />)}
      {m.error && !m.data && <div className="panel p-5"><div className="font-bold">Markets are not loading</div><div className="sub pt-1">{m.error}</div><button className="cta mt-3" onClick={m.refresh}>Try again</button></div>}
      {assets.map((a) => <Row key={a.symbol} a={a} now={now} mine={bySymbol(a.symbol)} live={live} markets={m.data} open={openSym === a.symbol} toggle={() => setOpenSym(openSym === a.symbol ? null : a.symbol)} />)}
      {m.stale && <p className="sub text-center pt-3">Showing the last numbers we had. Refreshing…</p>}
    </div>
  );
}
