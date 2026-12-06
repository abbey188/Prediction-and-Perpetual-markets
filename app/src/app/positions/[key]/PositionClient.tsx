"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import TokenMark from "@/components/TokenMark";
import TradeChart from "@/components/TradeChart";
import { useToast } from "@/components/Toast";
import { claimAndClose, exitPosition, explorer } from "@/lib/client";
import { modelBars } from "@/lib/engine/insight";
import { explain } from "@/lib/errors";
import { countdown, dateTime, money, pct, priceText } from "@/lib/format";
import { RangeKey, useHistory, useMarkets, useNow } from "@/lib/hooks";
import { toMarketState, useKernel, useLive, usePositions } from "@/lib/live";
import { payoutOf } from "@/lib/payout";
import { describe, num } from "@/lib/trade";
import { positionValue, specOf, spotOf } from "@/lib/tradeView";
import { useMeta } from "@/lib/useMeta";
import { useOwner } from "@/lib/useOwner";

const RANGES: RangeKey[] = ["1D", "5D", "1M", "3M", "1Y"];

export default function PositionClient() {
  const { key } = useParams<{ key: string }>(); const toast = useToast(); const clock = useNow(1000);
  const wallet = useWallet(); const { connection } = useConnection(); const { owner } = useOwner();
  const { live } = useLive(); const markets = useMarkets(); const [tick, setTick] = useState(0); const rows = usePositions(owner, tick);
  const r = rows.find((x) => x.key === key) ?? null; const m = live?.markets.find((x) => x.key === r?.market); const table = useKernel(m?.kernel ?? null);
  const meta = useMeta(m, live, markets.data); const [range, setRange] = useState<RangeKey>("1D"); const [busy, setBusy] = useState(false); const [gone, setGone] = useState<string | null>(null); const [confirmClose, setConfirmClose] = useState(false);
  const now = clock || live?.serverTime || 0;
  const spotSc = m && live ? spotOf(m, live.prices) : null; const spot = spotSc !== null ? num(spotSc) : null;
  const hist = useHistory(meta?.symbol ?? null, range, spot); const fmt = (x: number) => priceText(x, meta?.pair ?? false);
  const settledPay = r && r.marketState === 1 ? payoutOf(r, BigInt(r.settlementPrice)) : undefined;
  const val = live && r ? positionValue(live, r, m, table, now, settledPay) : null;
  // the same three settlement columns as the trade screen, with this position's one chosen
  const sib = markets.data?.assets.find((a) => a.symbol === meta?.symbol)?.epochs.map((e) => ({ label: e.label as string, open: e.open, expiry: e.expiryTs ?? null })) ?? [];
  const cols = meta && sib.some((c) => c.label === meta.epoch) ? sib.map((c) => (c.label === meta.epoch ? { ...c, expiry: Number(m?.expiryTs ?? c.expiry) } : c)) : meta ? [{ label: meta.epoch, open: true, expiry: Number(m?.expiryTs ?? 0) }] : [];
  const bucket = Math.floor(now / 4);
  const bars = useMemo(() => (m && table && spotSc !== null ? modelBars(toMarketState(m, table), spotSc, BigInt(now)) : null), [m, table, spotSc, bucket]); // eslint-disable-line react-hooks/exhaustive-deps

  if (gone) return <div className="max-w-[560px] mx-auto panel p-6"><div className="font-extrabold text-xl tracking-tight">{gone}</div><Link href="/positions" className="cta mt-4">Back to positions</Link></div>;
  if (!owner) return <div className="max-w-[560px] mx-auto panel p-6"><div className="font-bold">Connect the wallet that opened this position.</div></div>;
  if (!r || !m || !val || !meta) return <div className="max-w-[1240px] mx-auto"><div className="skel h-[520px]" /></div>;

  const spec = specOf(r), paid = BigInt(r.premium), max = BigInt(r.units); const expiry = Number(m.expiryTs);
  // what it would pay if the price ended right now (open positions only)
  const ifNow = val.phase === "open" && spotSc !== null ? payoutOf(r, spotSc) : null; const ifNowChange = ifNow !== null ? Number(ifNow - paid) / Number(paid) : null;
  const entry = r.opened ? { price: num(r.opened.spot), time: r.opened.time ?? 0 } : null;
  const close = async () => {
    setBusy(true);
    try { const sig = await exitPosition(connection, wallet as any, m, r); toast({ text: "Position closed. The money is in your wallet.", href: explorer(sig), action: "View" }); setGone("Position closed"); }
    catch (e) { const x = explain(e); toast({ text: `${x.title}. ${x.message}` }); } finally { setBusy(false); setTick((t) => t + 1); }
  };
  const payNow = async () => {
    setBusy(true);
    try { const sig = await claimAndClose(connection, wallet as any, r); toast({ text: "Paid to your wallet", href: explorer(sig), action: "View" }); setGone("Paid to your wallet"); }
    catch (e) { const x = explain(e); toast({ text: `${x.title}. ${x.message}` }); } finally { setBusy(false); setTick((t) => t + 1); }
  };
  const won = val.worth !== null && val.worth > paid;

  return (
    <div className="max-w-[1240px] mx-auto flex flex-col lg:flex-row gap-6 items-start">
      <h1 className="sr-only">{meta.symbol} {meta.epoch} position</h1>
      <div className="w-full lg:flex-1 min-w-0 flex flex-col gap-2.5">
        <div className="flex justify-between items-center gap-4 flex-wrap">
          <div className="flex gap-3.5 items-center flex-wrap"><Link href="/positions" className="link">‹ Positions</Link>
            <span className="inline-flex gap-2 items-center bg-paper rounded-xl px-3 py-2 font-bold"><TokenMark token={meta.token} size={26} />{meta.symbol} <span className="sub">{meta.epoch}</span></span>
            {spot !== null && <span className="text-[32px] font-extrabold tracking-tight">{fmt(spot)}</span>}</div>
          {val.phase === "open" && <div className="text-right"><div className="sub">Settles in</div><div className="font-extrabold text-lg tracking-tight">{countdown(expiry - now)}</div></div>}
        </div>
        {val.phase === "open" || val.phase === "settling" ? <>
          <TradeChart series={hist.series} spot={spot ?? 0} gridLo={num(m.gridLo)} gridHi={num(m.gridHi)} bars={bars} spec={spec} short={r.short} fmt={fmt} now={now} range={range} handle={null} columns={cols} column={meta.epoch}
            entry={entry} nowLabel={ifNow !== null && ifNowChange !== null ? { text: `${money(ifNow)} ${pct(ifNowChange)}`, color: ifNowChange >= 0 ? "var(--up)" : "var(--down)" } : null} />
          <div className="seg self-start" role="group" aria-label="Chart range">{RANGES.map((x) => <button key={x} aria-pressed={range === x} onClick={() => setRange(x)}>{x}</button>)}</div>
        </> : <div className="panel p-7 flex flex-col gap-4 mt-2">
          <div className="font-extrabold text-xl tracking-tight">{val.phase === "void" ? "This market was voided" : won ? "Your position paid more than it cost" : "Your position paid less than it cost"}</div>
          <div><div className="big text-[56px]" style={{ color: won ? "var(--up)" : "var(--ink)" }}>{val.worth !== null ? money(val.worth) : "…"} <span className="sub font-semibold text-base">USDC</span></div>
            {val.change !== null && <div className="font-bold" style={{ color: won ? "var(--up)" : "var(--down)" }}>{pct(val.change)} on what you paid</div>}</div>
          <p className="text-[15px] leading-snug max-w-[46ch]">{val.phase === "void" ? "The market could not settle, so the amount you paid comes back." : "It settled on the median of five Pyth prices. The result is paid to your wallet automatically; if it has not arrived yet you can send it now."}</p>
          <div className="max-w-[420px]"><div className="kv"><span>You paid</span><b>{money(paid)}</b></div>{entry && <div className="kv"><span>You entered at</span><b>{fmt(entry.price)}</b></div>}<div className="kv"><span>Settled at</span><b>{fmt(num(r.settlementPrice))}</b></div></div>
        </div>}
      </div>
      <aside className="panel w-full lg:w-[312px] flex-none p-4 flex flex-col gap-3">
        {val.phase === "open" || val.phase === "settling" ? <>
          <div><div className="sub">Worth now</div>{val.worth !== null ? <div className="big text-[40px]">{money(val.worth)}</div> : <div className="font-bold text-2xl tracking-tight">Not priced yet</div>}{val.worth === null && <div className="sub">It cannot be priced right now. Your position is safe; try again in a moment.</div>}
            {val.change !== null && <div className="font-bold text-[15px]" style={{ color: val.change >= 0 ? "var(--up)" : "var(--down)" }}>{pct(val.change)}</div>}</div>
          <div><div className="kv"><span>You paid</span><b>{money(paid)}</b></div>{entry && <div className="kv"><span>You entered at</span><b>{fmt(entry.price)}</b></div>}<div className="kv"><span>Most you can get</span><b>{money(max)} ({(Number(max) / Number(paid)).toFixed(1)}×)</b></div><div className="kv"><span>Most you can lose</span><b>{money(paid)}</b></div><div className="kv"><span>Settles</span><b>{dateTime(expiry)}</b></div></div>
          <div className="sub">{describe(spec, r.short, m, fmt)}.</div>
          {val.phase === "open" && !confirmClose && <><button className="cta" disabled={busy || !val.canClose} onClick={() => setConfirmClose(true)}>Close position</button>
            <div className="sub text-center">{val.canClose ? "When it settles the result goes to your wallet." : val.closeReason === "ExitOff" ? "Closing early is switched off." : "Closing early is not available right now."}</div></>}
          {val.phase === "open" && confirmClose && <div aria-live="polite" className="flex flex-col gap-3">
            <div className="font-extrabold text-xl tracking-tight">Close position</div>
            <div className="bg-chip rounded-xl px-3.5 py-3 font-semibold">Sell it back now instead of waiting for it to settle.</div>
            <div><div className="kv"><span>You get now</span><b>{val.worth !== null ? money(val.worth) : "—"}</b></div><div className="kv"><span>You paid</span><b>{money(paid)}</b></div><div className="kv"><span>Compared with what you paid</span><b style={{ color: (val.change ?? 0) >= 0 ? "var(--up)" : "var(--down)" }}>{val.change !== null ? pct(val.change) : "—"}</b></div></div>
            <div className="sub">Includes the exit fee and the price-lag charge. The price is checked again when you sign.</div>
            <button className="cta" disabled={busy} onClick={close}>{busy ? "Waiting for wallet…" : "Sign in your wallet"}</button><button className="cta ghost" disabled={busy} onClick={() => setConfirmClose(false)}>Go back</button></div>}
          {val.phase === "settling" && <div className="sub">Waiting for the five settlement prices. This takes a few minutes.</div>}
        </> : <>
          <div className="font-extrabold text-xl tracking-tight">{val.phase === "void" ? "Voided" : "Settled"}</div>
          <div className="kv"><span>Payout</span><b>{val.worth !== null ? money(val.worth) : "…"}</b></div>
          <button className="cta" disabled={busy} onClick={payNow}>{busy ? "Waiting for wallet…" : "Send payout to my wallet"}</button>
          <div className="sub text-center">The keeper normally does this for you within minutes.</div>
        </>}
      </aside>
    </div>
  );
}
