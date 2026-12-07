"use client";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import TokenMark from "@/components/TokenMark";
import Segmented from "@/components/Segmented";
import TradeChart from "@/components/TradeChart";
import { useToast } from "@/components/Toast";
import { explorer, openRange, openShape } from "@/lib/client";
import { contribAt, GRID } from "@/lib/engine/quote";
import { modelBars, regionProbs } from "@/lib/engine/insight";
import { explain } from "@/lib/errors";
import { clock as hms, dateTime, money, pct, priceText } from "@/lib/format";
import { RangeKey, useDismiss, useHistory, useMarkets, useNow, useSmooth } from "@/lib/hooks";
import MiniPosition from "@/components/MiniPosition";
import { usePositions } from "@/lib/live";
import { useOwner } from "@/lib/useOwner";
import { toMarketState, useKernel, useLive } from "@/lib/live";
import { breakEven, handleOf, isShapeKey, nodeAt, nodeNum, num, secondNode, SHAPE_KEYS, SHAPE_LABEL, ShapeKey, specFor, WIDTH, widthFor } from "@/lib/trade";
import { levelsFor, offeredNodes, spotOf, tradeView } from "@/lib/tradeView";
import { heat, riskBars } from "@/lib/risk";

type View = "default" | "predictor" | "pro";
const VIEWS: { key: View; label: string }[] = [{ key: "default", label: "Default" }, { key: "predictor", label: "Predictor" }, { key: "pro", label: "Pro" }];
const RANGES: RangeKey[] = ["1D", "5D", "1M", "3M", "1Y"];
const CHIPS = [25, 50, 100, 500];
const icon = (f: (t: number) => number) => Array.from({ length: 25 }, (_, i) => { const t = i / 24; return `${i ? "L" : "M"}${(3 + f(t) * 22).toFixed(1)},${(27 - t * 24).toFixed(1)}`; }).join(" ");
const ICONS: Record<ShapeKey, string> = {
  higher: icon((t) => 1 / (1 + Math.exp(-(t - 0.5) * 10))), lower: icon((t) => 1 - 1 / (1 + Math.exp(-(t - 0.5) * 10))),
  near: icon((t) => Math.exp(-0.5 * ((t - 0.5) / 0.14) ** 2)), far: icon((t) => 1 - Math.exp(-0.5 * ((t - 0.5) / 0.17) ** 2)),
};
const isView = (v: string | null): v is View => v === "default" || v === "predictor" || v === "pro";
const isRange = (r: string | null): r is RangeKey => !!r && (RANGES as string[]).includes(r);

export default function TradeClient() {
  const { symbol } = useParams<{ symbol: string }>(); const sp = useSearchParams(); const router = useRouter(); const toast = useToast();
  const epoch = sp.get("e") ?? "24h";
  const markets = useMarkets(); const { live, err } = useLive(); const clock = useNow(1000);
  const asset = markets.data?.assets.find((a) => a.symbol === symbol); const ep = asset?.epochs.find((e) => e.label === epoch);
  const m = useMemo(() => live?.markets.find((x) => x.key === ep?.market) ?? null, [live, ep?.market]);
  const table = useKernel(m?.kernel ?? null);
  const now = clock || live?.serverTime || 0;

  // what is chosen lives in the URL too, so a link opens the same screen (read once, written on change)
  const startShape = sp.get("shape") ?? sp.get("s"); const startView = sp.get("v");
  const [view, setView] = useState<View>(isView(startView) ? startView : isShapeKey(startShape) && startShape !== "higher" && startShape !== "lower" ? "predictor" : "default");
  const [short, setShort] = useState(sp.get("d") === "lower" || startShape === "lower"); const [levelIdx, setLevelIdx] = useState(2);
  const [shape, setShape] = useState<ShapeKey>(isShapeKey(startShape) ? startShape : "higher"); const [node, setNode] = useState<number | null>(null); const [wd, setWd] = useState<number>(WIDTH[isShapeKey(startShape) ? startShape : "higher"].def);
  const [stakeText, setStakeText] = useState(sp.get("a") ?? "25"); const [range, setRange] = useState<RangeKey>(isRange(sp.get("r")) ? (sp.get("r") as RangeKey) : "1D");
  const [candles, setCandles] = useState(false); const [wicks, setWicks] = useState(false); const [settings, setSettings] = useState(false); const settingsRef = useDismiss<HTMLDivElement>(settings, () => setSettings(false)); const [hoverNode, setHoverNode] = useState<number | null>(null);
  const stake = Number(stakeText); const stakeOk = Number.isFinite(stake) && stake >= 1 && stake <= 1000; const stakeMicro = stakeOk ? BigInt(Math.round(stake * 100)) * 10_000n : 25_000_000n;
  useEffect(() => { const q = new URLSearchParams(window.location.search); q.set("v", view); q.set("a", stakeText); q.set("r", range); if (view === "default") { q.set("d", short ? "lower" : "higher"); q.delete("s"); } else { q.set("s", shape); q.delete("d"); } q.delete("shape"); window.history.replaceState(null, "", `?${q}`); }, [view, short, shape, stakeText, range]);

  const spotSc = m && live ? spotOf(m, live.prices) : null; const spot = spotSc !== null ? num(spotSc) : asset?.price ?? null;
  const pair = !!asset?.pair; const fmt = (x: number) => priceText(x, pair);
  const spotView = useSmooth(spot); const hist = useHistory(symbol ?? null, range, spotView);
  const { owner } = useOwner(); const mine = usePositions(owner, 0).filter((r) => r.market === m?.key && r.marketState === 0);
  useEffect(() => { if (m && spotSc !== null && node === null) setNode(nodeAt(m, num(spotSc))); }, [m, spotSc, node]);

  const bucket = Math.floor(now / 4);
  const levels = useMemo(() => (live && m && table ? levelsFor(live, m, table, short, stakeMicro, now) : []), [live, m, table, short, stakeMicro, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const level = levels[Math.min(levelIdx, levels.length - 1)] ?? null;
  // the chart follows the handle at once; the quote follows a moment later, so dragging stays smooth
  const liveChoice = useMemo(() => (view === "default" ? (level ? { spec: { kind: "range" as const, ia: level.ia, ib: level.ib }, short } : null) : node === null ? null : specFor(shape, node, wd)), [view, level, short, shape, node, wd]);
  const chosen = useDeferredValue(liveChoice);
  // the amount you type is the position (its fair value); the costs go on top. The all-in budget that buys that position is found from the quote's own cost ratio.
  const budget = useMemo(() => { if (!(live && m && table && chosen)) return stakeMicro; let b = stakeMicro; for (let i = 0; i < 3; i++) { const t = tradeView(live, m, table, chosen.spec, chosen.short, b, now); if (!t.ok || t.fair <= 0n || t.premium <= 0n) break; b = (stakeMicro * t.premium) / t.fair; } return b; }, [live, m, table, chosen, stakeMicro, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const tv = useMemo(() => (live && m && table && chosen ? tradeView(live, m, table, chosen.spec, chosen.short, budget, now) : null), [live, m, table, chosen, budget, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const ms = useMemo(() => (m && table ? toMarketState(m, table) : null), [m, table]);
  const bars = useMemo(() => (ms && spotSc !== null ? modelBars(ms, spotSc, BigInt(now)) : null), [ms, spotSc, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const probs = useMemo(() => (ms && spotSc !== null ? regionProbs(ms, spotSc, BigInt(now)) : null), [ms, spotSc, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  const offered = useMemo(() => ((view === "default" || shape === "higher" || shape === "lower") && live && m && table ? offeredNodes(live, m, table, view === "default" ? short : shape === "lower", budget, now, view === "default" ? 8 : wd) : null), [view, short, shape, live, m, table, stakeMicro, wd, bucket]); // eslint-disable-line react-hooks/exhaustive-deps
  // a Higher/Lower handle that starts on a level the market would refuse moves to the nearest one it offers (once per choice, so dragging into a hatched zone is left alone)
  const snap = useRef(true); useEffect(() => { snap.current = true; }, [view, shape, short]);
  useEffect(() => {
    if (!snap.current || !offered || node === null) return; if (!offered.some(Boolean)) return; snap.current = false;
    if (!offered[node]) { let best = node, d = 99; offered.forEach((ok, k) => { if (ok && Math.abs(k - node) < d) { d = Math.abs(k - node); best = k; } }); setNode(best); }
  }, [offered, node]);
  const be = view === "pro" && tv?.ok && chosen && m && spot !== null ? breakEven(m, chosen.spec, chosen.short, tv.units, tv.premium, spot) : null;

  // the sheet: summary, wallet, done
  const wallet = useWallet(); const { connection } = useConnection(); const modal = useWalletModal();
  const [sheet, setSheet] = useState<"none" | "confirm" | "signing">("none"); const [problem, setProblem] = useState<string | null>(null); const doneSig = useRef<string | null>(null);
  const open = async () => {
    if (!m || !chosen || !tv?.ok || !wallet.publicKey) return;
    setSheet("signing"); setProblem(null);
    try {
      const maxCost = tv.premium + tv.premium / 50n + 1n;
      doneSig.current = chosen.spec.kind === "range"
        ? await openRange(connection, wallet as any, m, chosen.spec.ia, chosen.spec.ib, tv.units, chosen.short, maxCost)
        : await openShape(connection, wallet as any, m, chosen.spec.g, tv.units, chosen.short, maxCost);
      setSheet("none"); toast({ text: "Position opened. It is in Positions.", href: explorer(doneSig.current!), action: "View transaction" });
    } catch (e) { const x = explain(e); setProblem(`${x.title}. ${x.message}`); setSheet("confirm"); toast({ text: x.title }); }
  };
  // landing on a market that is closed for entry (an old link, a market that just ended): move to the nearest one that is open
  useEffect(() => { if (!asset || !ep || ep.open) return; const alt = asset.epochs.find((e) => e.open && e.label === "24h") ?? asset.epochs.find((e) => e.open); if (alt) { const q = new URLSearchParams(window.location.search); q.set("e", alt.label); router.replace(`/app/trade/${symbol}?${q}`, { scroll: false }); } }, [asset, ep?.label, ep?.open]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickEpoch = (label: string) => { const q = new URLSearchParams(window.location.search); q.set("e", label); router.replace(`/app/trade/${symbol}?${q}`, { scroll: false }); };

  if (!asset && markets.loading) return <div className="max-w-[1760px] mx-auto"><div className="skel h-[620px]" /></div>;
  if (!asset) return <div className="max-w-[640px] mx-auto panel p-6"><div className="font-bold">No market for {symbol}</div><Link href="/app" className="cta mt-4">Back to markets</Link></div>;
  const closed = !ep?.open; const up = (asset.change24h ?? 0) >= 0;
  const handle = view === "default" ? (liveChoice ? handleOf(liveChoice.spec, liveChoice.short) : null) : node;
  const shown = liveChoice;

  // "If SOL ends at": five outcomes across the grid, what the chosen position pays at each and how likely it is to end near there
  const centre = m && spotSc !== null ? nodeAt(m, num(spotSc)) : 0;
  const outs = m && tv?.ok && chosen && probs ? [-16, -8, 0, 8, 16].map((d) => { const k = Math.max(0, Math.min(GRID - 1, centre + d)); const got = contribAt(chosen.spec, tv.units, chosen.short, k); let near = 0; for (let j = Math.max(0, k - 4); j <= Math.min(GRID - 1, k + 4); j++) near += probs[j]; return { k, price: nodeNum(m, k), got, bar: Number(got) / Number(tv.units), near }; }) : [];
  const payAt = (k: number) => (tv?.ok && chosen ? money(contribAt(chosen.spec, tv.units, chosen.short, k)) : null);
  const ps = hist.series?.p ?? []; const fallback = ps.length ? { lo: Math.min(...ps) * 0.97, hi: Math.max(...ps) * 1.03 } : { lo: 0, hi: 1 };
  const columns = asset.epochs.map((e) => ({ label: e.label, open: e.open, expiry: e.expiryTs ?? null }));
  const settleText = ep?.expiryTs ? dateTime(ep.expiryTs) : "";
  const second = view !== "default" && node !== null ? secondNode(shape, node, wd) : null;

  return (
    <div className="w-full max-w-[1760px] mx-auto flex gap-8 items-start">
      <h1 className="sr-only">{asset.name} {epoch} market</h1>
      <div className="flex-1 min-w-0 flex flex-col gap-3">
        <div className="flex justify-between items-center gap-4 flex-wrap">
          <div className="flex gap-3.5 items-center flex-wrap">
            <Link href="/app" className="link">‹ Markets</Link>
            <span className="inline-flex gap-2 items-center bg-paper rounded-xl px-3 py-2 font-bold"><TokenMark token={asset.token} size={26} />{asset.symbol}</span>
            <div><span className="text-[32px] font-extrabold tracking-tight">{spot !== null ? fmt(spot) : "…"}</span> {asset.change24h !== null && <span className="text-[15px] font-bold" style={{ color: up ? "var(--up)" : "var(--down)" }}>{pct(asset.change24h / 100)}</span>}</div>
          </div>
          <div className="flex gap-4 items-center">
            {view === "pro" && <div className="relative" ref={settingsRef}><button className="chip" aria-expanded={settings} onClick={() => setSettings(!settings)}>Chart settings</button>
              {settings && <div className="absolute top-11 right-0 z-10 bg-paper rounded-xl p-3 shadow-2xl border border-track w-[210px] flex flex-col gap-3">
                <div><div className="sub mb-1">Price</div><div className="seg" role="group" aria-label="Price as"><button aria-pressed={!candles} onClick={() => setCandles(false)}>Line</button><button aria-pressed={candles} onClick={() => setCandles(true)}>Candle</button></div></div>
                {candles && <div><div className="sub mb-1">Wicks</div><div className="seg" role="group" aria-label="Wicks"><button aria-pressed={!wicks} onClick={() => setWicks(false)}>Hidden</button><button aria-pressed={wicks} onClick={() => setWicks(true)}>Shown</button></div></div>}
              </div>}</div>}
            {ep?.expiryTs && now > 0 && <div className="text-right"><div className="sub">Settles in</div><div className="font-extrabold text-lg tracking-tight">{hms(ep.expiryTs - now)}</div></div>}
          </div>
        </div>
        <TradeChart series={hist.series} spot={spotView ?? 0} gridLo={m ? num(m.gridLo) : fallback.lo} gridHi={m ? num(m.gridHi) : fallback.hi} bars={bars} spec={shown?.spec ?? null} short={shown?.short ?? false} fmt={fmt} now={now} range={range}
          columns={columns} column={epoch} onColumn={pickEpoch} handle={handle} onHandle={view === "default" ? undefined : setNode} second={second} onSecond={view === "default" || node === null ? undefined : (k) => setWd(widthFor(shape, node, k))}
          handleLabels={shape === "near" || shape === "far" ? { first: "centre", second: "range" } : { first: "starts paying", second: "full pay" }} offered={offered} hoverNode={hoverNode} payAt={payAt}
          breakEven={be ? { price: be.price, text: `Break-even ${fmt(be.price)} (${be.move >= 0 ? "+" : "−"}${Math.abs(be.move * 100).toFixed(1)}%)` } : null} candles={view === "pro" && candles} wicks={wicks} risk={tv?.ok ? heat(tv.chance) : undefined} />
        <div className="self-start"><Segmented label="Chart range" value={range} onChange={setRange} options={RANGES.map((r) => ({ key: r, label: r }))} /></div>
        {outs.length > 0 && <div className="pt-2">
          <div className="sub px-1 pb-1">If {asset.symbol} ends at</div>
          {outs.map((o) => <div key={o.k} onPointerEnter={() => setHoverNode(o.k)} onPointerLeave={() => setHoverNode(null)} className="grid items-center gap-4 py-2 px-1 border-t border-ink/10 text-sm hover:bg-ink/[0.03] transition-colors" style={{ gridTemplateColumns: view === "pro" ? "100px 1fr 60px 80px 80px" : view === "predictor" ? "100px 1fr 60px 80px" : "100px 1fr 80px" }}>
            <span className="font-bold">{fmt(o.price)}</span><div className="h-2 rounded bg-ink/10"><div className="h-2 rounded bg-blue transition-[width] duration-150" style={{ width: `${Math.round(o.bar * 100)}%` }} /></div>
            {view !== "default" && <span className="text-right sub">{Math.round(o.near * 100)}%</span>}
            <span className="font-bold text-right">{money(o.got)}</span>
            {view === "pro" && tv && <span className="text-right font-semibold" style={{ color: o.got >= tv.premium ? "var(--up)" : "var(--down)" }}>{o.got >= tv.premium ? "+" : "−"}{money(o.got >= tv.premium ? o.got - tv.premium : tv.premium - o.got).replace("−", "")}</span>}
          </div>)}
        </div>}
        {mine.length > 0 && live && <div className="pt-2"><div className="sub px-1 pb-1">Your open positions in this market</div>{mine.map((r) => <MiniPosition key={r.key} r={r} live={live} markets={markets.data ?? null} now={now} pair={pair} />)}</div>}
      </div>

      <aside className="panel w-[360px] flex-none p-5 flex flex-col gap-4 sticky top-6" aria-label="Open a position">
        {sheet === "none" && <>
          <Segmented fill label="View" value={view} onChange={setView} options={VIEWS.map((v) => ({ key: v.key, label: v.label }))} />
          <div key={view} className="enter flex flex-col gap-4">
          {closed && <div className="text-sm rounded-xl bg-chip p-3 font-semibold">{ep?.reason ? ep.reason.charAt(0).toUpperCase() + ep.reason.slice(1) : "Not open for entry right now"}</div>}
          {view === "default" ? <>
            <Segmented fill label="Direction" value={short ? "lower" : "higher"} onChange={(k) => { setShort(k === "lower"); setLevelIdx(2); }} options={[{ key: "higher", label: "Higher" }, { key: "lower", label: "Lower" }]} />
            <div className="font-bold text-sm">Starts paying when the price ends {short ? "below" : "above"}</div>
            <div className="flex flex-col gap-1.5">
              {levels.length === 0 && <div className="skel h-12" />}
              {levels.map((l, i) => { const on = levels.indexOf(level!) === i; const col = heat(l.chance), n = riskBars(l.chance); return (
                <button key={l.ia} onClick={() => setLevelIdx(i)} aria-pressed={on} className="level grid items-center gap-2 px-3.5 py-3 rounded-[10px] bg-chip border-2 text-left transition-colors" style={{ gridTemplateColumns: "1fr 64px 50px", borderColor: on ? "var(--ink)" : "transparent" }}>
                  <span className="font-bold text-sm">{fmt(num(l.node))}</span>
                  <span className="flex gap-[3px] items-end" aria-hidden>{[0, 1, 2, 3, 4].map((b) => <i key={b} className="block w-2 rounded-[3px]" style={{ height: 18, background: b < n ? col : "var(--sk1)" }} />)}</span>
                  <span className="font-bold text-sm text-right">{l.multiple.toFixed(1)}×</span>
                </button>); })}
            </div>
          </> : <>
            <div className="grid grid-cols-2 gap-2">{SHAPE_KEYS.map((k) => <button key={k} aria-pressed={shape === k} onClick={() => { setShape(k); setWd(WIDTH[k].def); }} className={`press flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-bold ${shape === k ? "bg-ink text-on" : "bg-chip text-ink"}`}>
              <svg width="26" height="28" viewBox="0 0 28 30" className="flex-none" aria-hidden><path d={ICONS[k]} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>{SHAPE_LABEL[k]}</button>)}</div>
          </>}
          <div>
            <label htmlFor="amount" className="sub block mb-1">Position size{settleText ? ` · settles ${settleText}` : ""}</label>
            <div className="flex items-baseline gap-1"><span className="font-extrabold text-[38px] tracking-tight text-slate">$</span>
              <input id="amount" name="amount" inputMode="decimal" autoComplete="off" spellCheck={false} value={stakeText} onChange={(e) => setStakeText(e.target.value.replace(/[^0-9.]/g, ""))} aria-invalid={!stakeOk} aria-describedby={stakeOk ? undefined : "amount-err"} className="amount w-[150px] bg-transparent border-0 border-b-2 border-ink font-extrabold text-[38px] tracking-tight text-ink p-0" /></div>
            {!stakeOk && <div id="amount-err" className="text-[12.5px] font-semibold mt-1" style={{ color: "var(--down)" }}>Enter between $1 and $1,000.</div>}
          </div>
          <div className="flex gap-1.5">{CHIPS.map((c) => <button key={c} className="chip" aria-pressed={stake === c} onClick={() => setStakeText(String(c))}>${c}</button>)}</div>

          <div aria-live="polite">
            {tv?.ok ? <>
              {view === "predictor" && <div className="flex gap-6"><div><div className="sub">Chance of profit</div><div className="big text-[30px]" style={{ color: heat(tv.chance) }}>{Math.round(tv.chance * 100)}%</div></div><div><div className="sub">Pays up to</div><div className="big text-[30px]">{tv.multiple.toFixed(1)}×</div></div></div>}
              {view === "default" && <div><div className="kv"><span>Position</span><b>{money(tv.fair)}</b></div><div className="kv"><span>Costs</span><b>+ {money(tv.premium - tv.fair)}</b></div><div className="kv border-t border-ink/10 mt-1 pt-1.5"><span>You pay (most you can lose)</span><b>{money(tv.premium)}</b></div><div className="kv"><span>Most you can get</span><b>{money(tv.maxPayout)} ({tv.multiple.toFixed(1)}×)</b></div>{tv.closeValue !== null && <div className="sub pt-1">Closing straight away would return about {money(tv.closeValue)}.</div>}</div>}
              {view === "pro" && <div><div className="kv"><span>Most you can get</span><b>{money(tv.maxPayout)} ({tv.multiple.toFixed(1)}×)</b></div><div className="kv"><span>Chance of profit</span><b>{Math.round(tv.chance * 100)}%</b></div><div className="kv"><span>Position</span><b>{money(tv.fair)}</b></div><div className="kv"><span>Fee</span><b>+ {money(tv.fee)}</b></div><div className="kv"><span>Other charges</span><b>+ {money(tv.premium - tv.fair - tv.fee)}</b></div><div className="kv border-t border-ink/10 mt-1 pt-1.5"><span>You pay (most you can lose)</span><b>{money(tv.premium)}</b></div><div className="kv"><span>If you closed right away</span><b>{tv.closeValue !== null ? money(tv.closeValue) : "not yet"}</b></div></div>}
            </> : tv?.refusal ? <div className="rounded-xl bg-chip p-3 text-sm"><div className="font-bold">{tv.refusal.title}</div><div className="text-slate pt-0.5">{tv.refusal.message}</div>{tv.maxStake > 0n && <div className="pt-1">The most this market can take for this position now costs {money(tv.maxStake)} in total.</div>}</div> : null}
          </div>
          {err && <div className="sub">Live data is not loading: {err}</div>}
          {wallet.publicKey
            ? <button className="cta" disabled={closed || !stakeOk || !tv?.ok} onClick={() => setSheet("confirm")}>Open position</button>
            : <button className="cta" onClick={() => modal.setVisible(true)}>Connect wallet to open</button>}
          </div>
        </>}
        {sheet === "confirm" && tv?.ok && chosen && m && <div aria-live="polite" className="enter flex flex-col gap-3">
          <div className="font-extrabold text-xl tracking-tight">Open position</div>
          <div className="bg-chip rounded-xl px-3.5 py-3 font-semibold">{chosen.spec.kind === "range" ? `${chosen.short ? "Lower" : "Higher"} · starts paying ${chosen.short ? "below" : "above"} ${fmt(nodeNum(m, chosen.short ? chosen.spec.ib : chosen.spec.ia))}` : `${SHAPE_LABEL[shape]} ${fmt(nodeNum(m, handleOf(chosen.spec, false)))}`}</div>
          <div><div className="kv"><span>Position</span><b>{money(tv.fair)}</b></div><div className="kv"><span>Costs</span><b>+ {money(tv.premium - tv.fair)}</b></div><div className="kv border-t border-ink/10 mt-1 pt-1.5"><span>You pay (most you can lose)</span><b>{money(tv.premium)}</b></div><div className="kv"><span>Most you can get</span><b>{money(tv.maxPayout)} ({tv.multiple.toFixed(1)}×)</b></div><div className="kv"><span>Settles</span><b>{settleText}</b></div>{tv.closeValue !== null && <div className="sub pt-1">Closing straight away would return about {money(tv.closeValue)}.</div>}</div>
          {problem && <div className="text-sm rounded-xl bg-chip p-3" role="alert">{problem}</div>}
          <button className="cta" onClick={open}>Sign in your wallet</button><button className="cta ghost" onClick={() => { setSheet("none"); setProblem(null); }}>Go back</button>
        </div>}
        {sheet === "signing" && <div aria-live="polite" className="enter flex flex-col gap-3"><div className="font-extrabold text-xl tracking-tight">Almost there</div><div className="text-sm flex flex-col gap-2"><div className="sub">Waiting for your wallet…</div></div></div>}

      </aside>
    </div>
  );
}
