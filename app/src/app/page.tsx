"use client";
import { useEffect, useMemo, useState } from "react";
import Chart, { Body } from "@/components/Chart";
import { ASSETS, EPOCHS, EpochKey } from "@/lib/assets";
import { GRID, SC, nodePrice, quote, unitsForStake, INTERVALS, MIN_WIDTH } from "@/lib/engine/quote";
import { leverageRange, perpSummary, perpToRange } from "@/lib/engine/perp";
import { nodeWeights, previewMarket, probAbove, toNum } from "@/lib/model";

type Lens = "trader" | "predictor" | "pro";
interface Data { symbol: string; price: number; conf: number; publishTime: number; now: number; hourlyVol: number; history: [number, number, number, number, number, number][] }
const fx = (x: number) => BigInt(Math.round(x * 1e12));
const usd = (m: bigint) => (Number(m) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CFG = { baseFeeBps: 150n, surchargeMaxBps: 300n };
const PREVIEW_VAULT = 10_000_000_000n; // preview assumption: 10,000 test USDC in the vault, empty book

function fmtPrice(x: number) { return x >= 1000 ? x.toFixed(0) : x >= 10 ? x.toFixed(2) : x >= 1 ? x.toFixed(3) : x.toFixed(5); }
/** Average-price bodies: each body spans `bucket` seconds and is drawn from the previous bucket's average to this one's. */
function bodies(rows: Data["history"], bucket: number): Body[] {
  const buckets = new Map<number, { s: number; n: number; lo: number; hi: number }>();
  for (const [t, lo, hi, , close] of rows) { const k = Math.floor(t / bucket) * bucket; const b = buckets.get(k) ?? { s: 0, n: 0, lo: Infinity, hi: -Infinity }; b.s += close; b.n++; b.lo = Math.min(b.lo, lo); b.hi = Math.max(b.hi, hi); buckets.set(k, b); }
  const arr = [...buckets.entries()].sort((a, b) => a[0] - b[0]).slice(-56); let prev = arr.length ? arr[0][1].s / arr[0][1].n : 0;
  return arr.map(([t, b]) => { const avg = b.s / b.n; const o = { t, prev, avg, lo: b.lo, hi: b.hi }; prev = avg; return o; });
}
const bucketSecs = (e: EpochKey) => Math.max(900, Math.round((EPOCHS[e].hours * 3600) / 48 / 300) * 300);
const historyHours = (e: EpochKey) => Math.max(6, EPOCHS[e].hours);

export default function Home() {
  const [symbol, setSymbol] = useState("SOL"); const [epoch, setEpoch] = useState<EpochKey>("24h"); const [lens, setLens] = useState<Lens>("trader");
  const [short, setShort] = useState(false); const [leverage, setLeverage] = useState(5); const [stake, setStake] = useState(100);
  const [ia, setIa] = useState(24); const [ib, setIb] = useState(40); const [wicks, setWicks] = useState(false);
  const [data, setData] = useState<Data | null>(null); const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true; setData(null); setErr(null);
    const load = async () => { try { const r = await fetch(`/api/market?symbol=${symbol}&hours=${historyHours(epoch)}`, { cache: "no-store" }); const j = await r.json(); if (!alive) return; if (!r.ok) setErr(j.detail ?? j.error ?? "market data unavailable"); else { setData(j); setErr(null); } } catch (e) { if (alive) setErr(String(e)); } };
    load(); const id = setInterval(load, 4000); return () => { alive = false; clearInterval(id); };
  }, [symbol, epoch]);

  const model = useMemo(() => {
    if (!data) return null;
    const spot = fx(data.price), now = BigInt(data.now), hours = EPOCHS[epoch].hours;
    const m = previewMarket(symbol, data.price, data.hourlyVol, epoch, now, now + BigInt(hours * 3600));
    const lr = leverageRange(m.gridLo, m.gridHi, spot);
    const lev = Math.min(Math.max(leverage, lr.min), lr.max);
    const view = perpToRange(m.gridLo, m.gridHi, spot, lev);
    let a = lens === "trader" ? view.ia : ia, b = lens === "trader" ? view.ib : ib;
    if (b - a < MIN_WIDTH) b = Math.min(INTERVALS, a + MIN_WIDTH), a = b - MIN_WIDTH;
    const stakeMicro = BigInt(Math.round(stake * 1e6));
    const units = unitsForStake(m, CFG, spot, now, PREVIEW_VAULT, a, b, short, stakeMicro);
    const q = quote(m, CFG, spot, now, PREVIEW_VAULT, a, b, units, short);
    const sPrice = (((spot * m.sigma) / SC)); // sd of the epoch outcome in price
    const floorP = nodePrice(m.gridLo, m.gridHi, a), capP = nodePrice(m.gridLo, m.gridHi, b);
    const pFloor = probAbove(m.kernelId, spot, sPrice, floorP), pCap = probAbove(m.kernelId, spot, sPrice, capP);
    const columns = Array.from({ length: 22 }, (_, c) => nodeWeights(m, spot, 0.04 + (0.96 * (c + 1)) / 22));
    return { m, spot, lr, lev, view, a, b, units, q, floorP, capP, pAboveFloor: pFloor, pAboveCap: pCap, columns, sd: toNum(sPrice) };
  }, [data, epoch, lens, leverage, stake, short, ia, ib]);

  const age = data ? Math.max(0, data.now - data.publishTime) : null;
  const summary = model && model.q.ok ? perpSummary(model.spot, { ...model.view, ia: model.a, ib: model.b, floor: model.floorP, cap: model.capP }, model.units, model.q.premium, short) : null;
  const chip = "rounded border border-line px-2.5 py-1 text-xs num";

  return (
    <main className="mx-auto w-full max-w-[1200px] px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><svg viewBox="0 0 9 15" width="14" height="23" aria-hidden>{Array.from({ length: 13 }).map((_, r) => Array.from({ length: 7 }).map((__, c) => <rect key={`${r}${c}`} x={c + 1} y={r + 1} width={0.9} height={0.9} fill={`var(--b${Math.min(5, Math.max(0, Math.round(((c / 6) * 0.55 + ((12 - r) / 12) * 0.45 - 0.3) / 0.48 * 5)))})`} />))}</svg><span className="text-lg font-semibold tracking-tight">wickless</span></div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${chip} text-amber`}>devnet · test funds</span>
          <span className={`${chip} text-mute`}>preview · no market deployed yet</span>
          <span className={`${chip} flex items-center gap-2`}><span className="inline-block h-2 w-2 rounded-full" style={{ background: age !== null && age <= 15 ? "var(--live)" : "var(--warn)", boxShadow: age !== null && age <= 15 ? "0 0 8px var(--live)" : "none" }} />{age === null ? "connecting" : age <= 15 ? `Pyth live · ${age}s` : `Pyth ${age}s old`}</span>
        </div>
      </header>

      <section className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Asset">{Object.keys(ASSETS).map((s) => <button key={s} role="tab" aria-selected={s === symbol} onClick={() => setSymbol(s)} className={`${chip} ${s === symbol ? "bg-surface text-ink border-blue" : "text-mute"}`}>{s}</button>)}</div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1" role="tablist" aria-label="Epoch">{(Object.keys(EPOCHS) as EpochKey[]).map((e) => <button key={e} role="tab" aria-selected={e === epoch} onClick={() => setEpoch(e)} className={`${chip} ${e === epoch ? "bg-surface text-ink border-blue" : "text-mute"}`}>{e}</button>)}</div>
          <div className="flex rounded border border-line p-0.5" role="tablist" aria-label="View">{(["trader", "predictor", "pro"] as Lens[]).map((l) => <button key={l} role="tab" aria-selected={l === lens} onClick={() => setLens(l)} className={`rounded px-3 py-1 text-xs num capitalize ${l === lens ? "bg-blue text-bg" : "text-mute"}`}>{l}</button>)}</div>
        </div>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="rounded-lg border border-line bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div><span className="label">{ASSETS[symbol].name} / USD · Pyth</span><div className="num text-3xl tracking-tight">{data ? fmtPrice(data.price) : "…"}</div></div>
            <label className="flex items-center gap-2 text-xs text-mute"><input type="checkbox" checked={wicks} onChange={(e) => setWicks(e.target.checked)} />Show the ghost wicks we leave out</label>
          </div>
          {err && <p className="mt-3 rounded border border-warn p-3 text-sm text-warn">Market data unavailable: {err}</p>}
          {data && model && <Chart bodies={bodies(data.history, bucketSecs(epoch))} spot={data.price} gridLo={toNum(model.m.gridLo)} gridHi={toNum(model.m.gridHi)} floorIdx={model.a} capIdx={model.b} short={short} columns={model.columns} liqLine={lens === "trader" ? toNum(short ? model.capP : model.floorP) : undefined} showWicks={wicks} fmt={fmtPrice} epochLabel={`expiry in ${EPOCHS[epoch].label}`} />}
          <p className="mt-2 text-xs text-mute">Each body is an average of the price over {bucketSecs(epoch) / 60} minutes, the kind of quantity every position settles on (the median of final-window samples). The pixel field is the model&apos;s weight for where the price ends, widening toward expiry. The bar at the right is your position, shaded by what it pays.</p>
        </section>

        <aside className="rounded-lg border border-line bg-surface p-4">
          {!model ? <p className="text-mute">Loading live prices…</p> : (<div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-1" role="group" aria-label="Direction">{[false, true].map((s) => <button key={String(s)} onClick={() => setShort(s)} className={`rounded py-2 text-sm font-medium ${short === s ? (s ? "bg-down text-bg" : "bg-up text-bg") : "border border-line text-mute"}`}>{s ? "Short" : "Long"}</button>)}</div>

            {lens === "trader" && <div>
              <div className="flex items-baseline justify-between"><label htmlFor="lev" className="label">Leverage</label><span className="num">{model.view.leverage.toFixed(1)}x</span></div>
              <input id="lev" type="range" min={Math.ceil(model.lr.min * 10) / 10} max={Math.min(40, Math.floor(model.lr.max))} step={0.5} value={model.lev} onChange={(e) => setLeverage(Number(e.target.value))} className="w-full accent-[var(--blue)]" />
              <p className="mt-1 text-xs text-mute">This {EPOCHS[epoch].label} epoch offers {model.lr.min.toFixed(1)}x to {Math.min(40, model.lr.max).toFixed(0)}x. Shorter epochs have a narrower price grid, so low leverage is not available.</p>
            </div>}
            {lens !== "trader" && <div className="flex flex-col gap-3">
              <div><div className="flex items-baseline justify-between"><label htmlFor="fl" className="label">Floor</label><span className="num">{fmtPrice(toNum(model.floorP))}</span></div><input id="fl" type="range" min={0} max={INTERVALS - MIN_WIDTH} value={Math.min(ia, INTERVALS - MIN_WIDTH)} onChange={(e) => { const v = Number(e.target.value); setIa(v); if (ib < v + MIN_WIDTH) setIb(v + MIN_WIDTH); }} className="w-full accent-[var(--blue)]" /></div>
              <div><div className="flex items-baseline justify-between"><label htmlFor="cp" className="label">Cap</label><span className="num">{fmtPrice(toNum(model.capP))}</span></div><input id="cp" type="range" min={MIN_WIDTH} max={INTERVALS} value={Math.max(ib, MIN_WIDTH)} onChange={(e) => { const v = Number(e.target.value); setIb(v); if (ia > v - MIN_WIDTH) setIa(v - MIN_WIDTH); }} className="w-full accent-[var(--blue)]" /></div>
            </div>}

            <div><div className="flex items-baseline justify-between"><label htmlFor="stake" className="label">Stake (max loss)</label><span className="num text-amber">{stake} USDC</span></div><input id="stake" type="range" min={5} max={500} step={5} value={stake} onChange={(e) => setStake(Number(e.target.value))} className="w-full accent-[var(--amber)]" /></div>

            {!model.q.ok ? <p className="rounded border border-warn p-3 text-sm text-warn">{({ PayoutCap: "This range is too far from the price: it would pay more than 4x its cost, which the pool does not offer.", BadRange: "Floor and cap must be at least 4 grid steps apart.", TooSmall: "Minimum size is 1 USDC of payout." } as Record<string, string>)[model.q.reason ?? ""] ?? model.q.reason}</p> : (
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm">
                {lens === "trader" && summary && <>
                  <dt className="text-mute">{short ? "Liquidation price" : "Liquidation price"}<span className="block text-[11px]">checked on the settlement average only</span></dt><dd className="num text-right text-down">{fmtPrice(toNum(summary.liquidationPrice))}</dd>
                  <dt className="text-mute">Take profit</dt><dd className="num text-right text-up">{fmtPrice(toNum(summary.takeProfit))}</dd>
                  <dt className="text-mute">Effective leverage</dt><dd className="num text-right">{summary.effectiveLeverage.toFixed(1)}x</dd>
                </>}
                {lens === "predictor" && <>
                  <dt className="text-mute">Chance it ends above the cap</dt><dd className="num text-right">{(model.pAboveCap * 100).toFixed(0)}%</dd>
                  <dt className="text-mute">Chance it ends inside the range</dt><dd className="num text-right">{((model.pAboveFloor - model.pAboveCap) * 100).toFixed(0)}%</dd>
                  <dt className="text-mute">Chance it ends below the floor</dt><dd className="num text-right">{((1 - model.pAboveFloor) * 100).toFixed(0)}%</dd>
                  <dt className="text-mute">Payout multiple</dt><dd className="num text-right text-up">{(Number(model.units) / Number(model.q.premium)).toFixed(2)}x</dd>
                </>}
                {lens === "pro" && <>
                  <dt className="text-mute">Fair price</dt><dd className="num text-right">{(Number(model.q.pSide) / 1e12).toFixed(4)}</dd>
                  <dt className="text-mute">Fee</dt><dd className="num text-right">{(Number(model.q.feeBps) / 100).toFixed(2)}%</dd>
                  <dt className="text-mute">Pool worst case</dt><dd className="num text-right">{usd(model.q.worst)} USDC</dd>
                  <dt className="text-mute">Epoch sd</dt><dd className="num text-right">{((model.sd / data!.price) * 100).toFixed(2)}%</dd>
                </>}
                <dt className="text-mute">Max loss</dt><dd className="num text-right text-amber">{usd(model.q.premium)} USDC</dd>
                <dt className="text-mute">Max payout</dt><dd className="num text-right text-up">{usd(model.units)} USDC</dd>
                {summary && <><dt className="text-mute">Break-even</dt><dd className="num text-right">{fmtPrice(toNum(summary.breakEven))}</dd></>}
                <dt className="text-mute">Funding · liquidation fees</dt><dd className="num text-right">none</dd>
              </dl>)}

            <button disabled className="rounded bg-blue py-2.5 text-sm font-medium text-bg opacity-40" title="The program is not deployed to devnet yet">Open position</button>
            <p className="text-[11px] leading-snug text-mute">More assets (XRP, HYPE, BNB) open after their pricing tables have enough history. Preview. The price is live from Pyth. The quote uses the program&apos;s own pricing tables, an empty book and an assumed 10,000 USDC pool; it becomes a real quote once markets exist on devnet. Positions can lose the whole stake. Test funds only.</p>
          </div>)}
        </aside>
      </div>
    </main>
  );
}
