"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import TokenMark from "@/components/TokenMark";
import TradeChart from "@/components/TradeChart";
import { useToast } from "@/components/Toast";
import { explorer, openRange, openShape } from "@/lib/client";
import { contribAt, GRID } from "@/lib/engine/quote";
import { modelBars } from "@/lib/engine/insight";
import { explain } from "@/lib/errors";
import { countdown, money, pct, priceText } from "@/lib/format";
import { RangeKey, useHistory, useMarkets, useNow } from "@/lib/hooks";
import { toMarketState, useKernel, useLive } from "@/lib/live";
import { handleOf, isShapeKey, nodeAt, nodeNum, num, SHAPE_KEYS, SHAPE_LABEL, ShapeKey, specFor } from "@/lib/trade";
import { levelsFor, spotOf, tradeView } from "@/lib/tradeView";

type View = "default" | "predictor" | "pro";
const VIEWS: { key: View; label: string }[] = [{ key: "default", label: "Default" }, { key: "predictor", label: "Predictor" }, { key: "pro", label: "Pro" }];
const RANGES: RangeKey[] = ["1D", "5D", "1M", "3M", "1Y"];
const CHIPS = [25, 50, 100, 500];
const icon = (f: (t: number) => number) => Array.from({ length: 25 }, (_, i) => { const t = i / 24; return `${i ? "L" : "M"}${(3 + f(t) * 22).toFixed(1)},${(27 - t * 24).toFixed(1)}`; }).join(" ");
const ICONS: Record<ShapeKey, string> = {
  higher: icon((t) => 1 / (1 + Math.exp(-(t - 0.5) * 10))), lower: icon((t) => 1 - 1 / (1 + Math.exp(-(t - 0.5) * 10))),
  near: icon((t) => Math.exp(-0.5 * ((t - 0.5) / 0.14) ** 2)), far: icon((t) => 1 - Math.exp(-0.5 * ((t - 0.5) / 0.17) ** 2)),
};
const riskCount = (mult: number) => Math.max(1, Math.min(5, Math.round(((mult - 1) / 3) * 4) + 1));

export default function TradeClient() {
  const { symbol } = useParams<{ symbol: string }>(); const sp = useSearchParams(); const toast = useToast();
  const epoch = sp.get("e") ?? "24h"; const startShape = sp.get("shape");
  const markets = useMarkets(); const { live, err } = useLive(); const clock = useNow(1000);
  const asset = markets.data?.assets.find((a) => a.symbol === symbol); const ep = asset?.epochs.find((e) => e.label === epoch);
  const m = useMemo(() => live?.markets.find((x) => x.key === ep?.market) ?? null, [live, ep?.market]);
  const table = useKernel(m?.kernel ?? null);
  const now = clock || live?.serverTime || 0;

  const [view, setView] = useState<View>(isShapeKey(startShape) && startShape !== "higher" && startShape !== "lower" ? "predictor" : "default");
  const [short, setShort] = useState(startShape === "lower"); const [levelIdx, setLevelIdx] = useState(2);
  const [shape, setShape] = useState<ShapeKey>(isShapeKey(startShape) ? startShape : "higher"); const [node, setNode] = useState<number | null>(null);
  const [stakeText, setStakeText] = useState("25"); const [range, setRange] = useState<RangeKey>("1D");
  const stake = Number(stakeText); const stakeOk = Number.isFinite(stake) && stake >= 1 && stake <= 1000; const stakeMicro = stakeOk ? BigInt(Math.round(stake * 100)) * 10_000n : 25_000_000n;

  const spotSc = m && live ? spotOf(m, live.prices) : null; const spot = spotSc !== null ? num(spotSc) : asset?.price ?? null;
  const pair = !!asset?.pair; const fmt = (x: number) => priceText(x, pair);
  const hist = useHistory(symbol ?? null, range, spot);
  useEffect(() => { if (m && spotSc !== null && node === null) setNode(nodeAt(m, num(spotSc))); }, [m, spotSc, node]);

  // the five levels of the Default view; recomputed at most every few seconds
  const bucket = Math.floor(now / 4);
  const levels = useMemo(() => (live && m && table ? levelsFor(live, m, table, short, stakeMicro, now) : []), [live, m, table, short, stakeMicro, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const level = levels[Math.min(levelIdx, levels.length - 1)] ?? null;
  const chosen = useMemo(() => {
    if (view === "default") return level ? { spec: { kind: "range" as const, ia: level.ia, ib: level.ib }, short } : null;
    return node === null ? null : specFor(shape, node);
  }, [view, level, short, shape, node]);
  const tv = useMemo(() => (live && m && table && chosen ? tradeView(live, m, table, chosen.spec, chosen.short, stakeMicro, now) : null), [live, m, table, chosen, stakeMicro, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const bars = useMemo(() => (m && table && spotSc !== null ? modelBars(toMarketState(m, table), spotSc, BigInt(now)) : null), [m, table, spotSc, bucket]); // eslint-disable-line react-hooks/exhaustive-deps

  // the sheet: summary, wallet, done
  const wallet = useWallet(); const { connection } = useConnection(); const modal = useWalletModal();
  const [sheet, setSheet] = useState<"none" | "confirm" | "signing" | "done">("none"); const [problem, setProblem] = useState<string | null>(null); const doneSig = useRef<string | null>(null);
  const open = async () => {
    if (!m || !chosen || !tv?.ok || !wallet.publicKey) return;
    setSheet("signing"); setProblem(null);
    try {
      const maxCost = tv.premium + tv.premium / 50n + 1n;
      doneSig.current = chosen.spec.kind === "range"
        ? await openRange(connection, wallet as any, m, chosen.spec.ia, chosen.spec.ib, tv.units, chosen.short, maxCost)
        : await openShape(connection, wallet as any, m, chosen.spec.g, tv.units, chosen.short, maxCost);
      setSheet("done");
    } catch (e) { const x = explain(e); setProblem(`${x.title}. ${x.message}`); setSheet("confirm"); toast({ text: x.title }); }
  };

  if (!asset && markets.loading) return <div className="max-w-[1240px] mx-auto"><div className="skel h-[520px]" /></div>;
  if (!asset) return <div className="max-w-[640px] mx-auto panel p-6"><div className="font-bold">No market for {symbol}</div><Link href="/" className="cta mt-4">Back to markets</Link></div>;
  const closed = !ep?.open; const up = (asset.change24h ?? 0) >= 0;
  const handle = view === "default" ? (chosen ? handleOf(chosen.spec, chosen.short) : null) : node;

  // "If SOL ends at": five outcomes across the grid, what the chosen position pays at each
  const outs = m && tv?.ok && chosen && spotSc !== null ? (() => { const c = nodeAt(m, num(spotSc)); return [-16, -8, 0, 8, 16].map((d) => { const k = Math.max(0, Math.min(GRID - 1, c + d)); const got = contribAt(chosen.spec, tv.units, chosen.short, k); return { k, price: nodeNum(m, k), got, bar: Number(got) / Number(tv.units) }; }); })() : [];

  return (
    <div className="max-w-[1240px] mx-auto flex flex-col lg:flex-row gap-6 items-start">
      <div className="w-full lg:flex-1 min-w-0 flex flex-col gap-2.5">
        <div className="flex justify-between items-center gap-4 flex-wrap">
          <div className="flex gap-3.5 items-center flex-wrap">
            <Link href="/" className="link">‹ Markets</Link>
            <span className="inline-flex gap-2 items-center bg-paper rounded-xl px-3 py-2 font-bold"><TokenMark token={asset.token} size={26} />{asset.symbol}</span>
            <div><span className="text-[32px] font-extrabold tracking-tight">{spot !== null ? fmt(spot) : "…"}</span> {asset.change24h !== null && <span className="text-[15px] font-bold" style={{ color: up ? "var(--up)" : "var(--down)" }}>{pct(asset.change24h / 100)}</span>}</div>
          </div>
          {ep?.expiryTs && now > 0 && <div className="text-right"><div className="sub">Settles in</div><div className="font-extrabold text-lg tracking-tight">{countdown(ep.expiryTs - now)}</div></div>}
        </div>
        <TradeChart series={hist.series} spot={spot ?? 0} gridLo={m ? num(m.gridLo) : 0} gridHi={m ? num(m.gridHi) : 1} bars={bars} spec={chosen?.spec ?? null} short={chosen?.short ?? false} fmt={fmt} now={now} expiry={ep?.expiryTs ?? now} range={range} handle={view === "default" ? null : handle} onHandle={view === "default" ? undefined : setNode} />
        <div className="seg self-start" role="group" aria-label="Chart range">{RANGES.map((r) => <button key={r} aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>)}</div>
        {outs.length > 0 && <div className="pt-2">
          <div className="sub px-1 pb-1">If {asset.symbol} ends at</div>
          {outs.map((o) => <div key={o.k} className="grid items-center gap-4 py-2 px-1 border-t border-ink/10 text-sm" style={{ gridTemplateColumns: view === "pro" ? "110px 1fr 90px 90px" : "110px 1fr 90px" }}>
            <span className="font-bold">{fmt(o.price)}</span><div className="h-2 rounded bg-ink/10"><div className="h-2 rounded bg-blue transition-[width] duration-150" style={{ width: `${Math.round(o.bar * 100)}%` }} /></div>
            <span className="font-bold text-right">{money(o.got)}</span>
            {view === "pro" && tv && <span className="text-right" style={{ color: o.got >= tv.premium ? "var(--up)" : "var(--down)" }}>{o.got >= tv.premium ? "+" : "−"}{money(o.got >= tv.premium ? o.got - tv.premium : tv.premium - o.got).replace("−", "")}</span>}
          </div>)}
        </div>}
      </div>

      <aside className="panel w-full lg:w-[312px] flex-none p-4 flex flex-col gap-3" aria-label="Open a position">
        {sheet === "none" && <>
          <div className="seg w-full" role="group" aria-label="View">{VIEWS.map((v) => <button key={v.key} className="flex-1" aria-pressed={view === v.key} onClick={() => setView(v.key)}>{v.label}</button>)}</div>
          {closed && <div className="text-sm rounded-xl bg-chip p-3"><b>No entry right now.</b> <span className="text-slate">{ep?.reason ?? "This market is not open for entry."}</span></div>}
          {view === "default" ? <>
            <div className="seg w-full" role="group" aria-label="Direction">{[false, true].map((s) => <button key={String(s)} className="flex-1" aria-pressed={short === s} onClick={() => { setShort(s); setLevelIdx(2); }}>{s ? "Lower" : "Higher"}</button>)}</div>
            <div className="font-bold text-sm">Starts paying when the price ends {short ? "below" : "above"}</div>
            <div className="flex flex-col gap-1.5">
              {levels.length === 0 && <div className="skel h-12" />}
              {levels.map((l, i) => { const on = levels.indexOf(level!) === i; const full = nodeNum(m!, short ? l.ia : l.ib); return (
                <button key={l.ia} onClick={() => setLevelIdx(i)} aria-pressed={on} className="grid items-center gap-2 px-3 py-2 rounded-[10px] bg-chip border-2 text-left transition-colors" style={{ gridTemplateColumns: "1fr 64px 50px", borderColor: on ? "var(--ink)" : "transparent" }}>
                  <span className="font-bold text-sm">{fmt(num(l.node))}</span>
                  <span className="flex gap-[3px] items-end" aria-hidden>{[0, 1, 2, 3, 4].map((b) => <i key={b} className="block w-2 rounded-[3px]" style={{ height: 18, background: b < riskCount(l.multiple) ? (b >= 3 ? "#F2542D" : "var(--ink)") : "var(--sk1)" }} />)}</span>
                  <span className="font-bold text-sm text-right" title={`full at ${fmt(full)}`}>{l.multiple.toFixed(1)}×</span>
                </button>); })}
              {level && <div className="sub px-0.5 pt-0.5">Pays more the further it ends {short ? "below" : "above"} that, in full at {fmt(nodeNum(m!, short ? level.ia : level.ib))}.</div>}
            </div>
          </> : <>
            <div className="grid grid-cols-2 gap-2">{SHAPE_KEYS.map((k) => <button key={k} aria-pressed={shape === k} onClick={() => setShape(k)} className={`press flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-bold ${shape === k ? "bg-ink text-on" : "bg-chip text-ink"}`}>
              <svg width="26" height="28" viewBox="0 0 28 30" className="flex-none"><path d={ICONS[k]} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>{SHAPE_LABEL[k]}</button>)}</div>
            <div className="sub">Drag the square on the chart to move where it pays. Now at {node !== null && m ? fmt(nodeNum(m, node)) : "…"}.</div>
          </>}
          <div>
            <label htmlFor="amount" className="sub block mb-1">Amount{ep?.expiryTs ? ` · settles ${new Date(ep.expiryTs * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}</label>
            <div className="flex items-baseline gap-1"><span className="font-extrabold text-[38px] tracking-tight text-slate">$</span>
              <input id="amount" inputMode="decimal" value={stakeText} onChange={(e) => setStakeText(e.target.value.replace(/[^0-9.]/g, ""))} aria-invalid={!stakeOk} className="w-[150px] bg-transparent border-0 border-b-2 border-ink font-extrabold text-[38px] tracking-tight text-ink outline-none p-0" /></div>
            {!stakeOk && <div className="text-[12.5px] font-semibold mt-1" style={{ color: "var(--down)" }}>Enter between $1 and $1,000.</div>}
          </div>
          <div className="flex gap-1.5">{CHIPS.map((c) => <button key={c} className="chip" aria-pressed={stake === c} onClick={() => setStakeText(String(c))}>${c}</button>)}</div>

          {tv?.ok ? <>
            {view === "predictor" && <div className="flex gap-6"><div><div className="sub">Chance of profit</div><div className="big text-[30px]" style={{ color: tv.chance >= 0.5 ? "var(--up)" : "var(--down)" }}>{Math.round(tv.chance * 100)}%</div></div><div><div className="sub">Pays up to</div><div className="big text-[30px]">{tv.multiple.toFixed(1)}×</div></div></div>}
            {view === "default" && <div><div className="kv"><span>Most you can lose</span><b>{money(tv.premium)}</b></div><div className="kv"><span>Most you can get</span><b>{money(tv.maxPayout)} ({tv.multiple.toFixed(1)}×)</b></div><div className="sub pt-1">Fee of {money(tv.fee)} included in the cost.</div></div>}
            {view === "pro" && <div><div className="kv"><span>Most you can get</span><b>{money(tv.maxPayout)} ({tv.multiple.toFixed(1)}×)</b></div><div className="kv"><span>Chance of profit</span><b>{Math.round(tv.chance * 100)}%</b></div><div className="kv"><span>Fair price</span><b>{money(tv.fair)}</b></div><div className="kv"><span>Fee and price-lag charge</span><b>{money(tv.fee)} + {money(tv.lag)}</b></div><div className="kv"><span>If you closed right away</span><b>{tv.closeValue !== null ? money(tv.closeValue) : "not yet"}</b></div><div className="kv"><span>Most you can lose</span><b>{money(tv.premium)}</b></div></div>}
          </> : tv?.refusal ? <div className="rounded-xl bg-chip p-3 text-sm"><div className="font-bold">{tv.refusal.title}</div><div className="text-slate pt-0.5">{tv.refusal.message}</div>{tv.maxStake > 0n && <div className="pt-1">The largest this position takes now is {money(tv.maxStake)}.</div>}</div> : null}
          {err && <div className="sub">Live data is not loading: {err}</div>}
          {wallet.publicKey
            ? <button className="cta" disabled={closed || !stakeOk || !tv?.ok} onClick={() => setSheet("confirm")}>Open position</button>
            : <button className="cta" onClick={() => modal.setVisible(true)}>Connect wallet to open</button>}
        </>}
        {sheet === "confirm" && tv?.ok && chosen && m && <>
          <div className="font-extrabold text-xl tracking-tight">Open position</div>
          <div className="bg-chip rounded-xl px-3.5 py-3 font-semibold">{chosen.spec.kind === "range" ? `${chosen.short ? "Lower" : "Higher"} · starts paying ${chosen.short ? "below" : "above"} ${fmt(nodeNum(m, chosen.short ? chosen.spec.ib : chosen.spec.ia))}` : `${SHAPE_LABEL[shape]} ${fmt(nodeNum(m, handleOf(chosen.spec, false)))}`}</div>
          <div><div className="kv"><span>You pay (most you can lose)</span><b>{money(tv.premium)}</b></div><div className="kv"><span>Most you can get</span><b>{money(tv.maxPayout)} ({tv.multiple.toFixed(1)}×)</b></div><div className="kv"><span>Settles</span><b>{ep?.expiryTs ? new Date(ep.expiryTs * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""}</b></div></div>
          {problem && <div className="text-sm rounded-xl bg-chip p-3" role="alert">{problem}</div>}
          <button className="cta" onClick={open}>Sign in your wallet</button><button className="cta ghost" onClick={() => { setSheet("none"); setProblem(null); }}>Go back</button>
        </>}
        {sheet === "signing" && <><div className="font-extrabold text-xl tracking-tight">Almost there</div><div className="text-sm flex flex-col gap-2"><div>✓ Fresh price attached</div><div className="sub">Waiting for your wallet, then confirming on chain…</div></div></>}
        {sheet === "done" && <><div className="font-extrabold text-xl tracking-tight">Position open</div><div className="text-[15px] leading-snug">It is in your wallet. When it settles, the result is paid to your wallet automatically.</div>
          {doneSig.current && <a className="link underline" href={explorer(doneSig.current)} target="_blank" rel="noreferrer">View transaction</a>}
          <Link href="/positions" className="cta">See your positions</Link><button className="cta ghost" onClick={() => setSheet("none")}>Open another</button></>}
      </aside>
    </div>
  );
}
