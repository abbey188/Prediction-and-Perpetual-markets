"use client";
import Link from "next/link";
import { useState } from "react";
import TokenMark from "@/components/TokenMark";
import { MarketsAsset, MarketsEpoch, useMarkets, useNow } from "@/lib/hooks";
import { countdown, pct, priceText } from "@/lib/format";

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

function Row({ a, open, toggle, now }: { a: MarketsAsset; open: boolean; toggle: () => void; now: number }) {
  const eps = a.epochs; const firstOpen = eps.findIndex((e) => e.open);
  const [pick, setPick] = useState<string | null>(null);
  const ep: MarketsEpoch | undefined = eps.find((e) => e.label === pick) ?? eps[firstOpen >= 0 ? firstOpen : 0];
  const openCount = eps.filter((e) => e.open).length; const up = (a.change24h ?? 0) >= 0;
  return (
    <div className={`rounded-2xl px-5 transition-colors ${open ? "bg-paper" : ""}`}>
      <button onClick={toggle} aria-expanded={open} className="w-full flex items-center justify-between gap-5 h-16 text-left">
        <span className="flex items-center gap-3"><TokenMark token={a.token} size={32} /><span><span className="block text-xl font-bold tracking-tight">{a.symbol}</span><span className="block sub">{a.name}</span></span></span>
        <span className="flex items-center gap-4">
          {openCount > 0 ? <span className="tag">{openCount} open</span> : <span className="tag">closed</span>}
          <span className="hidden sm:block"><Spark v={a.spark} up={up} /></span>
          <span className="text-right w-[96px]"><span className="block text-[17px] font-semibold">{priceText(a.price, a.pair)}</span>{a.change24h !== null && <span className="block text-xs font-bold" style={{ color: up ? "var(--up)" : "var(--down)" }}>{pct(a.change24h / 100)}</span>}</span>
        </span>
      </button>
      <div className="grid transition-[grid-template-rows] duration-300 ease-out" style={{ gridTemplateRows: open ? "1fr" : "0fr" }}>
        <div className="overflow-hidden"><div className="pb-5">
          <div className="flex justify-between items-center pb-3 gap-3 flex-wrap">
            <div className="seg" role="group" aria-label="Settles in">{eps.map((e) => <button key={e.label} aria-pressed={e.label === ep?.label} onClick={() => setPick(e.label)}>{e.label}</button>)}</div>
            <span className="sub">{now === 0 ? "" : ep?.open && ep.entryCloseTs ? `Entry closes in ${countdown(ep.entryCloseTs - now)}` : ep?.opensAt ? `Opens in ${countdown(ep.opensAt - now)}` : "No market open right now"}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {SHAPES.map((s) => ep?.open
              ? <Link key={s.key} href={`/trade/${a.symbol}?e=${ep.label}&shape=${s.key}`} className="press flex items-center gap-2.5 bg-chip rounded-xl px-3 py-2.5 text-sm font-bold hover:bg-ink hover:text-on">
                  <svg width="26" height="28" viewBox="0 0 28 30" className="flex-none"><path d={icon(s.path)} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>{s.label} {priceText(a.price, a.pair)}
                </Link>
              : <span key={s.key} className="flex items-center gap-2.5 bg-chip rounded-xl px-3 py-2.5 text-sm font-bold opacity-40">{s.label} {priceText(a.price, a.pair)}</span>)}
          </div>
          {ep && !ep.open && ep.reason && <p className="sub pt-3">{ep.reason}</p>}
        </div></div>
      </div>
    </div>
  );
}

export default function Markets() {
  const m = useMarkets(); const now = useNow(1000); const [openSym, setOpenSym] = useState<string | null>("SOL");
  const assets = m.data?.assets ?? [];
  return (
    <div className="max-w-[760px] mx-auto mt-2 flex flex-col gap-1">
      <h1 className="sr-only">Markets</h1>
      {m.loading && !m.data && [0, 1, 2, 3].map((i) => <div key={i} className="skel h-16" />)}
      {m.error && !m.data && <div className="panel p-5"><div className="font-bold">Markets are not loading</div><div className="sub pt-1">{m.error}</div><button className="cta mt-3" onClick={m.refresh}>Try again</button></div>}
      {assets.map((a) => <Row key={a.symbol} a={a} now={now} open={openSym === a.symbol} toggle={() => setOpenSym(openSym === a.symbol ? null : a.symbol)} />)}
      {m.stale && <p className="sub text-center pt-3">Showing the last numbers we had. Refreshing…</p>}
    </div>
  );
}
