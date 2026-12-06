"use client";
import { useEffect, useMemo, useState } from "react";
import Chart, { Body } from "@/components/Chart";
import { ASSETS, EPOCHS, EpochKey } from "@/lib/assets";
import { GRID, SC, nodePrice, quote, quoteShape, unitsForStake, unitsForStakeSpec, INTERVALS, MIN_WIDTH, feeConfig, paramsFrom } from "@/lib/engine/quote";
import { leverageRange, perpSummary, perpToRange } from "@/lib/engine/perp";
import { nodeWeights, probAbove, toNum } from "@/lib/model";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import Positions from "@/components/Positions";
import { explorer, getTestUsdc, openRange, openShape, usdcBalance } from "@/lib/client";
import { toMarketState, useKernel, useLive, usePositions } from "@/lib/live";

type Lens = "trader" | "predictor" | "pro";
type Payoff = "range" | "bell" | "stay" | "move";
const vee = Array.from({ length: GRID }, (_, k) => Math.round(255 * Math.min(1, Math.abs(k - 32) / 16)));
const SHAPES: Record<Exclude<Payoff, "range">, { label: string; g: number[]; text: string }> = {
  bell: { label: "Bell", g: Array.from({ length: GRID }, (_, k) => Math.round(255 * Math.exp(-((k - 32) ** 2) / 32))), text: "Pays most if the price ends close to today's price, and fades quickly the further it ends." },
  stay: { label: "Stay put", g: vee.map((x) => 255 - x), text: "Pays in full at today's price and nothing once it ends a full standard deviation away." },
  move: { label: "Big move", g: vee, text: "Pays more the further the price ends from today's, up or down." },
};
interface Data { symbol: string; price: number; conf: number; publishTime: number; now: number; history: [number, number, number, number, number, number][] }
const usd = (m: bigint) => (Number(m) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
  const [symbol, setSymbol] = useState("SOL"); const [epoch, setEpoch] = useState<EpochKey>("30m"); const [lens, setLens] = useState<Lens>("trader");
  const [short, setShort] = useState(false); const [payoff, setPayoff] = useState<Payoff>("range"); const [leverage, setLeverage] = useState(5); const [stake, setStake] = useState(100);
  const [ia, setIa] = useState(24); const [ib, setIb] = useState(40); const [wicks, setWicks] = useState(false);
  const [data, setData] = useState<Data | null>(null); const [err, setErr] = useState<string | null>(null);
  const live = useLive(); const wallet = useWallet(); const { connection } = useConnection(); const owner = wallet.publicKey?.toBase58() ?? null;
  const [posTick, setPosTick] = useState(0); const positions = usePositions(owner, posTick); const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; sig?: string } | null>(null); const [usdc, setUsdc] = useState<bigint | null>(null);
  const liveMarket = useMemo(() => live.live?.markets.find((m) => m.state === 0 && m.kind === (ASSETS[symbol].feedB ? 1 : 0) && m.feedA === ASSETS[symbol].feed && (!ASSETS[symbol].feedB || m.feedB === ASSETS[symbol].feedB) && Number(m.expiryTs) - Number(m.openTs) === EPOCHS[epoch].seconds && Number(m.entryCloseTs) > live.live!.serverTime + 5) ?? null, [live.live, symbol, epoch]);
  const table = useKernel(liveMarket?.kernel ?? null);
  useEffect(() => { if (!wallet.publicKey) { setUsdc(null); return; } let alive = true; usdcBalance(connection, wallet.publicKey).then((b) => alive && setUsdc(b)); return () => { alive = false; }; }, [wallet.publicKey, connection, posTick]);

  useEffect(() => {
    let alive = true; setData(null); setErr(null);
    const load = async () => { try { const r = await fetch(`/api/market?symbol=${symbol}&hours=${historyHours(epoch)}`, { cache: "no-store" }); const j = await r.json(); if (!alive) return; if (!r.ok) setErr(j.detail ?? j.error ?? "market data unavailable"); else { setData(j); setErr(null); } } catch (e) { if (alive) setErr(String(e)); } };
    load(); const id = setInterval(load, 4000); return () => { alive = false; clearInterval(id); };
  }, [symbol, epoch]);

  const model = useMemo(() => {
    if (!liveMarket || !table || !live.live) return null;   // no open market, no quote: every number shown comes from a market that exists on-chain
    const pa = liveMarket ? live.live?.prices?.[liveMarket.feedA] : undefined; const pb = liveMarket && liveMarket.kind === 1 ? live.live?.prices?.[liveMarket.feedB] : undefined;
    const liveSpot = pa && (liveMarket!.kind === 0 || pb) ? { price: liveMarket!.kind === 1 ? ((BigInt(pa.price) * SC) / BigInt(pb!.price)).toString() : pa.price, publishTime: pb ? Math.min(pa.publishTime, pb.publishTime) : pa.publishTime } : undefined;
    if (!liveSpot) return null;   // priced on the on-chain oracle price, the one the program will use
    const spot = BigInt(liveSpot.price);
    const now = BigInt(live.live.serverTime);
    const isLive = true;
    const m = toMarketState(liveMarket, table);
    const lc = live.live.config; const cfg = feeConfig(lc, paramsFrom({ lagKBps: lc.lagKBps, oracleMaxAgeSecs: lc.oracleMaxAgeSecs, exitFeeBps: lc.exitFeeBps, exitEnabled: lc.exitEnabled }), BigInt(liveMarket.maxAgeSecs));
    const vaultBal = BigInt(liveMarket.vault);
    const lr = leverageRange(m.gridLo, m.gridHi, spot);
    const maxLev = Math.max(Math.min(40, Math.floor(lr.max)), Math.min(lr.max, Math.ceil(lr.min) + 20));
    const lev = Math.min(Math.max(leverage, lr.min), maxLev);
    const view = perpToRange(m.gridLo, m.gridHi, spot, lev);
    let a = lens === "trader" ? view.ia : ia, b = lens === "trader" ? view.ib : ib;
    if (b - a < MIN_WIDTH) b = Math.min(INTERVALS, a + MIN_WIDTH), a = b - MIN_WIDTH;
    const stakeMicro = (BigInt(Math.round(stake * 1e6)) * (isLive ? 99n : 100n)) / 100n;   // live: 1% headroom so a small price move does not push the cost past the stake
    const shape = lens === "pro" && payoff !== "range" ? SHAPES[payoff].g : null;
    const units = shape ? unitsForStakeSpec(m, cfg, spot, now, vaultBal, { kind: "shape", g: shape }, short, stakeMicro) : unitsForStake(m, cfg, spot, now, vaultBal, a, b, short, stakeMicro);
    const q = shape ? quoteShape(m, cfg, spot, now, vaultBal, shape, units, short) : quote(m, cfg, spot, now, vaultBal, a, b, units, short);
    const sPrice = (((spot * m.sigma) / SC)); // sd of the epoch outcome in price
    const floorP = nodePrice(m.gridLo, m.gridHi, a), capP = nodePrice(m.gridLo, m.gridHi, b);
    const pFloor = probAbove(m.table, spot, sPrice, floorP), pCap = probAbove(m.table, spot, sPrice, capP);
    const columns = Array.from({ length: 22 }, (_, c) => nodeWeights(m, spot, 0.04 + (0.96 * (c + 1)) / 22));
    return { shape, isLive, maxLev, m, spot, lr, lev, view, a, b, units, q, floorP, capP, pAboveFloor: pFloor, pAboveCap: pCap, columns, sd: toNum(sPrice) };
  }, [epoch, lens, leverage, stake, short, ia, ib, payoff, liveMarket, table, live.live]);

  const age = data ? Math.max(0, data.now - data.publishTime) : null;
  const summary = model && model.q.ok && !model.shape ? perpSummary(model.spot, { ...model.view, ia: model.a, ib: model.b, floor: model.floorP, cap: model.capP }, model.units, model.q.premium, short) : null;
  const chip = "rounded border border-line px-2.5 py-1 text-xs num";
  const friendly = (e: any) => { const s = String(e?.message ?? e); return /rejected/i.test(s) ? "Cancelled in the wallet." : /StaleOracle|stale/i.test(s) ? "The Pyth price was too old by the time the transaction landed. Try again; the app attaches a fresh price to every trade." : /CostTooHigh/.test(s) ? "The price moved while you were signing. Try again." : /insufficient (funds|lamports)|0x1\b/i.test(s) ? "Not enough devnet SOL for fees. Get some at faucet.solana.com." : /Collateral/.test(s) ? "The vault cannot cover this position right now. Try a smaller stake." : /SlopeCap/.test(s) ? "This position is too large for its range. Try a smaller stake or a wider range." : /NotOpen/.test(s) ? "Entry for this market has closed." : s.slice(0, 200); };
  const onOpen = async () => {
    if (!model || !model.isLive || !wallet.publicKey || !model.q.ok || !liveMarket) return;
    setBusy("Confirm in your wallet…"); setNotice(null);
    try { const maxCost = BigInt(Math.round(stake * 1e6)); /* the transaction fails rather than cost more than the stake: max loss really is the stake */ const sig = model.shape ? await openShape(connection, wallet as any, liveMarket, model.shape, model.units, short, maxCost) : await openRange(connection, wallet as any, liveMarket, model.a, model.b, model.units, short, maxCost); setNotice({ text: "Position opened", sig }); setPosTick((x) => x + 1); live.refresh(); }
    catch (e: any) { setNotice({ text: friendly(e) }); } finally { setBusy(null); }
  };
  const onFaucet = async () => { setBusy("Requesting test USDC…"); setNotice(null); try { const sig = await getTestUsdc(connection, wallet as any); setNotice({ text: "1,000 test USDC added", sig }); setPosTick((x) => x + 1); } catch (e: any) { setNotice({ text: /Cooldown/i.test(String(e)) ? "The faucet allows one claim every 6 hours." : friendly(e) }); } finally { setBusy(null); } };

  return (
    <main className="mx-auto w-full max-w-[1200px] px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><svg viewBox="0 0 9 15" width="14" height="23" aria-hidden>{Array.from({ length: 13 }).map((_, r) => Array.from({ length: 7 }).map((__, c) => <rect key={`${r}${c}`} x={c + 1} y={r + 1} width={0.9} height={0.9} fill={`var(--b${Math.min(5, Math.max(0, Math.round(((c / 6) * 0.55 + ((12 - r) / 12) * 0.45 - 0.3) / 0.48 * 5)))})`} />))}</svg><span className="text-lg font-semibold tracking-tight">wickless</span></div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${chip} text-amber`}>devnet · test funds</span>
          <span className={`${chip} ${model ? "text-up" : "text-mute"}`}>{model ? `live market #${liveMarket!.id}` : "no open market"}</span>
          <WalletMultiButton style={{ height: 30, fontSize: 12, padding: "0 12px", borderRadius: 4 }} />
          <span className={`${chip} flex items-center gap-2`}><span className="inline-block h-2 w-2 rounded-full" style={{ background: age !== null && age <= 15 ? "var(--live)" : "var(--warn)", boxShadow: age !== null && age <= 15 ? "0 0 8px var(--live)" : "none" }} />{age === null ? "connecting" : age <= 15 ? `Pyth live · ${age}s` : `Pyth ${age}s old`}</span>
        </div>
      </header>

      <section className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Asset">{Object.keys(ASSETS).map((s) => <button key={s} role="tab" aria-selected={s === symbol} onClick={() => setSymbol(s)} className={`${chip} ${s === symbol ? "bg-surface text-ink border-blue" : "text-mute"}`}>{ASSETS[s].feedB ? ASSETS[s].name.replace(/ /g, "") : s}</button>)}</div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1" role="tablist" aria-label="Epoch">{(Object.keys(EPOCHS) as EpochKey[]).map((e) => <button key={e} role="tab" aria-selected={e === epoch} onClick={() => setEpoch(e)} className={`${chip} ${e === epoch ? "bg-surface text-ink border-blue" : "text-mute"}`}>{e}</button>)}</div>
          <div className="flex rounded border border-line p-0.5" role="tablist" aria-label="View">{(["trader", "predictor", "pro"] as Lens[]).map((l) => <button key={l} role="tab" aria-selected={l === lens} onClick={() => setLens(l)} className={`rounded px-3 py-1 text-xs num capitalize ${l === lens ? "bg-blue text-bg" : "text-mute"}`}>{l}</button>)}</div>
        </div>
      </section>

      {model?.isLive && liveMarket && <section className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 rounded border border-line px-3 py-2 text-xs text-mute num">
        <span>market #{liveMarket.id}</span><span>entry closes in {Math.max(0, Number(liveMarket.entryCloseTs) - live.live!.serverTime)} s</span><span>settles at {new Date(Number(liveMarket.expiryTs) * 1000).toISOString().slice(11, 19)} UTC</span>
        <span>vault {usd(BigInt(liveMarket.vault))} USDC</span><span>settlement samples {liveMarket.nSamples}/{liveMarket.nSlots}</span>{live.live!.prices[liveMarket.feedA] && <span>oracle {Math.max(0, live.live!.serverTime - Math.min(live.live!.prices[liveMarket.feedA].publishTime, liveMarket.kind === 1 && live.live!.prices[liveMarket.feedB] ? live.live!.prices[liveMarket.feedB].publishTime : Infinity))} s old</span>}
      </section>}
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="rounded-lg border border-line bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div><span className="label">{ASSETS[symbol].feedB ? `${ASSETS[symbol].name} · Pyth ratio` : `${ASSETS[symbol].name} / USD · Pyth`}</span><div className="num text-3xl tracking-tight">{data ? fmtPrice(data.price) : "…"}</div></div>
            <label className="flex items-center gap-2 text-xs text-mute"><input type="checkbox" checked={wicks} onChange={(e) => setWicks(e.target.checked)} />Show the ghost wicks we leave out</label>
          </div>
          {err && <p className="mt-3 rounded border border-warn p-3 text-sm text-warn">Market data unavailable: {err}</p>}
          {data && model && <Chart bodies={bodies(data.history, bucketSecs(epoch))} spot={data.price} gridLo={toNum(model.m.gridLo)} gridHi={toNum(model.m.gridHi)} floorIdx={model.a} capIdx={model.b} short={short} columns={model.columns} shape={model.shape ?? undefined} liqLine={lens === "trader" ? toNum(short ? model.capP : model.floorP) : undefined} showWicks={wicks} fmt={fmtPrice} epochLabel={`expiry in ${EPOCHS[epoch].label}`} />}
          <p className="mt-2 text-xs text-mute">Each body is an average of the price over {bucketSecs(epoch) / 60} minutes, the kind of quantity every position settles on (the median of final-window samples). The pixel field is the model&apos;s weight for where the price ends, widening toward expiry. The bar at the right is your position, shaded by what it pays.</p>
        </section>

        <aside className="rounded-lg border border-line bg-surface p-4">
          {!model ? (!live.live ? <p className="text-mute">Loading live prices…</p> : <p className="rounded border border-line p-3 text-sm text-mute">No {ASSETS[symbol].feedB ? "pair" : "market"} is open for {ASSETS[symbol].name} {epoch} right now. Markets are opened by the keeper and take entries only for the first part of each epoch; pick another epoch or asset, or check back shortly. Nothing is quoted here until a market exists on-chain.</p>) : (<div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-1" role="group" aria-label="Direction">{[false, true].map((s) => <button key={String(s)} onClick={() => setShort(s)} className={`rounded py-2 text-sm font-medium ${short === s ? (s ? "bg-down text-bg" : "bg-up text-bg") : "border border-line text-mute"}`}>{s ? "Short" : "Long"}</button>)}</div>

            {lens === "trader" && <div>
              <div className="flex items-baseline justify-between"><label htmlFor="lev" className="label">Leverage</label><span className="num">{model.view.leverage.toFixed(1)}x</span></div>
              <input id="lev" type="range" min={Math.ceil(model.lr.min * 10) / 10} max={model.maxLev} step={0.5} value={model.lev} onChange={(e) => setLeverage(Number(e.target.value))} className="w-full accent-[var(--blue)]" />
              <p className="mt-1 text-xs text-mute">This {EPOCHS[epoch].label} epoch offers {model.lr.min.toFixed(1)}x to {model.maxLev.toFixed(0)}x. Shorter epochs have a narrower price grid, so low leverage is not available.</p>
            </div>}
            {lens === "pro" && <div>
              <div className="label mb-1">Payoff</div>
              <div className="grid grid-cols-4 gap-1" role="group" aria-label="Payoff">{(["range", "bell", "stay", "move"] as Payoff[]).map((k) => <button key={k} onClick={() => setPayoff(k)} className={`rounded border border-line py-1.5 text-xs ${payoff === k ? "bg-surface text-ink border-[var(--blue)]" : "text-mute"}`}>{k === "range" ? "Range" : SHAPES[k].label}</button>)}</div>
              {payoff !== "range" && <p className="mt-1 text-xs text-mute">{SHAPES[payoff].text}</p>}
            </div>}
            {lens !== "trader" && !model.shape && <div className="flex flex-col gap-3">
              <div><div className="flex items-baseline justify-between"><label htmlFor="fl" className="label">Floor</label><span className="num">{fmtPrice(toNum(model.floorP))}</span></div><input id="fl" type="range" min={0} max={INTERVALS - MIN_WIDTH} value={Math.min(ia, INTERVALS - MIN_WIDTH)} onChange={(e) => { const v = Number(e.target.value); setIa(v); if (ib < v + MIN_WIDTH) setIb(v + MIN_WIDTH); }} className="w-full accent-[var(--blue)]" /></div>
              <div><div className="flex items-baseline justify-between"><label htmlFor="cp" className="label">Cap</label><span className="num">{fmtPrice(toNum(model.capP))}</span></div><input id="cp" type="range" min={MIN_WIDTH} max={INTERVALS} value={Math.max(ib, MIN_WIDTH)} onChange={(e) => { const v = Number(e.target.value); setIb(v); if (ia > v - MIN_WIDTH) setIa(v - MIN_WIDTH); }} className="w-full accent-[var(--blue)]" /></div>
            </div>}

            <div><div className="flex items-baseline justify-between"><label htmlFor="stake" className="label">Stake (max loss)</label><span className="num text-amber">{stake} USDC</span></div><input id="stake" type="range" min={5} max={500} step={5} value={stake} onChange={(e) => setStake(Number(e.target.value))} className="w-full accent-[var(--amber)]" /></div>

            {!model.q.ok ? <p className="rounded border border-warn p-3 text-sm text-warn">{({ GuaranteedLoss: "At this price the position would cost more than it can ever pay, so the pool does not offer it. Pick a range or shape nearer the price.", PayoutCap: "This range is too far from the price: it would pay more than 4x its cost, which the pool does not offer.", BadRange: "Floor and cap must be at least 4 grid steps apart.", TooSmall: "Minimum size is 1 USDC of payout." } as Record<string, string>)[model.q.reason ?? ""] ?? model.q.reason}</p> : (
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

            <button disabled={!model.isLive || !wallet.connected || !model.q.ok || !!busy} onClick={onOpen} className="rounded bg-blue py-2.5 text-sm font-medium text-bg disabled:opacity-40" title={!wallet.connected ? "Connect a wallet first" : !model.isLive ? "No market is open for this asset and epoch" : ""}>{busy ?? (!wallet.connected ? "Connect a wallet to trade" : !model.isLive ? "No open market" : "Open position")}</button>
            {notice && <p className="text-xs text-mute">{notice.text}{notice.sig && <> · <a className="underline" href={explorer(notice.sig)} target="_blank" rel="noreferrer">view transaction</a></>}</p>}
            <p className="text-[11px] leading-snug text-mute">More assets (XRP, HYPE, BNB) open after their pricing tables have enough history. {model.isLive ? "This is a live market on Solana devnet: the quote uses the market's real state, pricing table and vault, and the program prices again at execution from the on-chain Pyth price." : "No market is open for this selection, so this is an indicative quote from the live Pyth price, the program's pricing tables and an assumed 10,000 USDC pool. Trading is disabled."} Positions can lose the whole stake. Test funds only.</p>
          </div>)}
        </aside>
      </div>
      <section className="mt-4 rounded-lg border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="label">Your positions · devnet</span>
          {wallet.connected && <span className="flex items-center gap-3 text-xs text-mute num">{usdc !== null && <span>{usd(usdc)} test USDC</span>}<button onClick={onFaucet} disabled={!!busy} className="rounded border border-line px-2.5 py-1 hover:text-ink disabled:opacity-50">Get 1,000 test USDC</button><a className="underline" href="https://faucet.solana.com" target="_blank" rel="noreferrer">devnet SOL for fees</a></span>}</div>
        <div className="mt-3"><Positions rows={positions} onChange={() => { setPosTick((x) => x + 1); live.refresh(); }} /></div>
      </section>
    </main>
  );
}
