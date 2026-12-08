"use client";
import { KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { GRID, Spec } from "@/lib/engine/quote";
import type { RangeKey } from "@/lib/hooks";
import { payShare } from "@/lib/trade";
import { frameRange, nodeForPrice, priceDomain, priceExtent, viewWindow } from "@/lib/chartScale";

// Plot geometry in the SVG's own units: history on the left up to "now" (x 480), then one dashed column per settlement time; the chosen column carries the model (grey, right) and your payout (blue, left).
// Design units are for a 1060 wide chart; the chart fills the width it is given and the height the screen allows, and x positions scale with the width.
const TOP = 56;

export interface Column { label: string; open: boolean; expiry: number | null }
export interface ChartProps {
  series: { t: number[]; p: number[]; l?: number[]; h?: number[] } | null; spot: number; gridLo: number; gridHi: number;
  /** the model's bars, one per grid node, tallest = 1 */ bars: number[] | null;
  spec: Spec | null; short: boolean; fmt: (x: number) => string; now: number; range: RangeKey;
  columns: Column[]; column: string; onColumn?: (label: string) => void;
  /** first handle (grid node) and an optional second one that sets the width; both draggable and keyboard-movable */
  handle: number | null; onHandle?: (node: number) => void; second?: number | null; onSecond?: (node: number) => void; handleLabels?: { first: string; second: string };
  entry?: { price: number; time: number } | null; nowLabel?: { text: string; color: string } | null; breakEven?: { text: string; price: number } | null;
  /** per grid node: false where a position with its handle there would be refused (hatched) */ offered?: boolean[] | null;
  /** a grid node to mark from outside (the outcomes table hover) */ hoverNode?: number | null; payAt?: (node: number) => string | null;
  candles?: boolean; wicks?: boolean;
  /** risk colour of the chosen position (see lib/risk): handle outline, floor line and axis flag */ risk?: string;
}

const hhmm = (t: number) => new Date(t * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
const dMon = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const dMonTime = (t: number) => `${dMon(t)} ${hhmm(t)}`;
const nice = (x: number) => { const e = 10 ** Math.floor(Math.log10(x)), f = x / e; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e; };

export default function TradeChart(p: ChartProps) {
  const ref = useRef<SVGSVGElement>(null); const drag = useRef<"first" | "second" | null>(null); const frame = useRef(0);
  const DZ: Record<string, number> = { "1D": 1, "5D": 2, "1M": 4, "3M": 6, "1Y": 8 }; const [zx, setZx] = useState(DZ[p.range] ?? 1); const [pn, setPn] = useState(0); const hist0 = useRef<{ x: number; y: number; pn0: number; mode: "wait" | "pan" | "level" } | null>(null); const [zy, setZy] = useState(1); const [cy, setCy] = useState(0); const pan = useRef<{ y0: number; c0: number } | null>(null); const ptrs = useRef(new Map<number, { x: number; y: number }>()); const pinch = useRef<{ d0: number; z0: number } | null>(null); const st = useRef({ n: 0, w: 2, spot: 0, extMid: 0, dMid: 0, zy: 1, lo: 0, hi: 0, span: 1 }); const [hover, setHover] = useState<{ x: number; y: number } | null>(null); const [dim, setDim] = useState({ w: 1060, h: 535 });
  const W = dim.w, H = dim.h, kx = W / 1060, BOT = H - 55, NOWX = 480 * kx, AXIS = 985 * kx, COL0 = 620 * kx, COLGAP = 140 * kx, BLUE_MAX = 134 * kx, GREY_MAX = 50 * kx; const sc = 1;
  const span = p.gridHi - p.gridLo || 1;

  // fill the width we are given; the height follows the window so the chart and its range switch fit one screen
  useEffect(() => { const el = ref.current?.parentElement; if (!el) return; const fit = () => setDim({ w: Math.max(700, Math.round(el.getBoundingClientRect().width)), h: Math.max(460, Math.min(780, Math.round(window.innerHeight - 340))) }); fit(); const ro = new ResizeObserver(fit); ro.observe(el); window.addEventListener("resize", fit); return () => { ro.disconnect(); window.removeEventListener("resize", fit); }; }, []);
  // price-axis zoom keeps the live price where it is on screen; "Price" fits the axis to the price line itself
  function zoomY(f: number) { const q = st.current, nz = Math.max(1, Math.min(24, q.zy * f)); if (nz === 1) { setZy(1); setCy(0); return; } const mid = q.spot - (q.spot - q.dMid) * (q.zy / nz); setZy(nz); setCy(mid - q.extMid); }
  function focusPrice() { const q = st.current; const f = frameRange({ lo: q.extMid - q.span / 2, hi: q.extMid + q.span / 2 }, q.lo, q.hi); setZy(f.zoom); setCy(f.shift); }
  // the wheel zooms the time axis; Shift+wheel zooms the price axis; a trackpad pinch (Ctrl+wheel) zooms both. Needs a non-passive listener to stop the page scrolling.
  useEffect(() => { const el = ref.current; if (!el) return; const on = (e: WheelEvent) => { const r = el.getBoundingClientRect(); if (e.clientX - r.left > AXIS && !e.shiftKey) return; e.preventDefault(); if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) { const q = st.current; setPn((v) => Math.max(0, Math.min(Math.max(0, q.n - q.w), Math.round(v - (e.deltaX / 400) * q.w)))); return; } const f = (e.deltaY || e.deltaX) < 0 ? 1.25 : 1 / 1.25; if (e.shiftKey || e.ctrlKey) zoomY(f); if (!e.shiftKey) setZx((z) => Math.max(1, Math.min(12, z * f))); }; el.addEventListener("wheel", on, { passive: false }); return () => el.removeEventListener("wheel", on); }, [AXIS]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setZx(DZ[p.range] ?? 1); setZy(1); setCy(0); setPn(0); }, [p.range]); // eslint-disable-line react-hooks/exhaustive-deps

  const view = useMemo(() => {
    if (!p.series || p.series.t.length < 2) return null; const win = viewWindow(p.series.t.length, zx, pn), a = win.start, b = win.end;
    return { t: p.series.t.slice(a, b), p: p.series.p.slice(a, b), l: p.series.l?.slice(a, b), h: p.series.h?.slice(a, b) };
  }, [p.series, zx, pn]);
  const t0 = view?.t[0] ?? p.now - 86400, tN = view?.t[view.t.length - 1] ?? p.now;
  const x = (t: number) => ((t - t0) / Math.max(1, tN - t0)) * NOWX;
  // the price axis is the market's grid, widened to hold every price in view (so a move outside the grid is never cut off), then zoomed and panned by the viewer
  const ext = (() => { let lo = Infinity, hi = -Infinity; if (view) for (let i = 0; i < view.p.length; i++) { lo = Math.min(lo, view.l?.[i] ?? view.p[i]); hi = Math.max(hi, view.h?.[i] ?? view.p[i]); } return priceExtent(p.gridLo, p.gridHi, lo, hi, p.spot); })();
  const dd = priceDomain(ext, zy, cy), dSpan = dd.span, dMid = dd.mid, dLo = dd.lo, dHi = dd.hi;
  const y = (price: number) => BOT - ((price - dLo) / dSpan) * (BOT - TOP);
  const yNode = (k: number) => y(p.gridLo + (k / (GRID - 1)) * span);
  const priceAtY = (vy: number) => dLo + ((BOT - vy) / (BOT - TOP)) * dSpan;

  useEffect(() => { let lo = Infinity, hi = -Infinity; if (view) for (let i = 0; i < view.p.length; i++) { lo = Math.min(lo, view.l?.[i] ?? view.p[i]); hi = Math.max(hi, view.h?.[i] ?? view.p[i]); } if (p.spot > 0) { lo = Math.min(lo, p.spot); hi = Math.max(hi, p.spot); } st.current = { n: p.series?.t.length ?? 0, w: Math.max(2, Math.floor((p.series?.t.length ?? 0) / zx)), spot: p.spot, extMid: (ext.hi + ext.lo) / 2, dMid, zy, lo, hi, span: ext.hi - ext.lo }; });
  const line = view ? view.t.map((t, i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(view.p[i]).toFixed(1)}`).join(" ") : "";
  const bodies = useMemo(() => {
    if (!view || !p.candles) return [];
    const nb = 24, out: { x: number; top: number; h: number; up: boolean; hi: number; lo: number }[] = []; let prev: number | null = null;
    for (let i = 0; i < nb; i++) { const i0 = Math.floor((i * view.p.length) / nb), i1 = Math.max(i0 + 1, Math.floor(((i + 1) * view.p.length) / nb)); let sm = 0, hi = -Infinity, lo = Infinity; for (let q = i0; q < i1 && q < view.p.length; q++) { sm += view.p[q]; hi = Math.max(hi, view.h?.[q] ?? view.p[q]); lo = Math.min(lo, view.l?.[q] ?? view.p[q]); } const avg = sm / (i1 - i0); const a = prev ?? avg; prev = avg; out.push({ x: (i * NOWX) / nb + 4, top: Math.min(y(a), y(avg)), h: Math.max(2, Math.abs(y(a) - y(avg))), up: avg >= a, hi, lo }); }
    return out;
  }, [view, p.candles, p.gridLo, p.gridHi, zy, cy]); // eslint-disable-line react-hooks/exhaustive-deps

  const XC = p.columns.map((_, j) => (p.columns.length === 1 ? COL0 + COLGAP : COL0) + j * COLGAP); const sel = Math.max(0, p.columns.findIndex((c) => c.label === p.column)); const xs = XC[sel] ?? COL0;
  const range2 = p.spec?.kind === "range" ? p.spec : null;
  const hasNow = p.spot >= dLo && p.spot <= dHi && pn === 0;
  const step = nice(dSpan / 6); const ticks: number[] = []; for (let v = Math.ceil(dLo / step) * step; v < dHi; v += step) ticks.push(v);
  const ent = p.entry && view && p.entry.time >= t0 ? p.entry : null;
  const since = ent && view ? view.t.map((t, i) => ({ t, i })).filter((q) => q.t >= ent.time).map((q, j) => `${j ? "L" : "M"}${x(q.t).toFixed(1)},${y(view.p[q.i]).toFixed(1)}`).join(" ") : "";
  const ex = ent ? x(ent.time) : 0, ey = ent ? y(ent.price) : 0; const boxX = Math.max(4, Math.min(NOWX - 150, ex - 88)), boxY = ey > 90 ? ey - 58 : ey + 20;
  const hatch: { y: number; h: number }[] = []; if (p.offered) { let st: number | null = null; for (let k = 0; k <= GRID; k++) { const bad = k < GRID && !p.offered[k]; if (bad && st === null) st = k; if (!bad && st !== null) { hatch.push({ y: yNode(k - 1) - 3, h: yNode(st) - yNode(k - 1) + 6 }); st = null; } } }
  // the handle's price flag steps aside when it would sit on the live price flag
  const flagY = p.handle === null ? 0 : (() => { const h = yNode(p.handle), sp = hasNow ? y(p.spot) : -999; return Math.abs(h - sp) < 26 ? (h >= sp ? sp + 26 : sp - 26) : h; })();
  const flagColor = p.risk ?? (p.short ? "var(--down)" : "var(--blue)");

  const toView = (e: { clientX: number; clientY: number }) => { const r = ref.current!.getBoundingClientRect(); return { vx: ((e.clientX - r.left) / r.width) * W, vy: ((e.clientY - r.top) / r.height) * H }; };
  const nodeAtY = (vy: number) => nodeForPrice(priceAtY(vy), p.gridLo, p.gridHi, GRID);
  const interactive = !!p.onHandle && p.handle !== null;
  const push = (which: "first" | "second", k: number) => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(() => (which === "first" ? p.onHandle : p.onSecond)?.(k)); };
  const onDown = (e: React.PointerEvent) => {
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 2) { const [a, b] = [...ptrs.current.values()]; pinch.current = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: zx }; hist0.current = null; drag.current = null; return; }
    if (e.pointerType === "touch") { const t = toView(e); setHover({ x: t.vx, y: t.vy }); }
    const { vx, vy } = toView(e); if (interactive && !e.shiftKey && vx < NOWX && vy >= TOP && vy <= BOT) { (e.currentTarget as Element).setPointerCapture(e.pointerId); hist0.current = { x: vx, y: vy, pn0: pn, mode: "wait" }; return; }
    if ((e.shiftKey || !interactive) && vx < AXIS && vy >= TOP && vy <= BOT) { (e.currentTarget as Element).setPointerCapture(e.pointerId); pan.current = { y0: vy, c0: cy }; return; }
    if (!interactive || vx > AXIS - 4 || vy < TOP - 4 || vy > BOT + 4) return; (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const k = nodeAtY(vy); drag.current = p.onSecond && p.second != null && Math.abs(yNode(p.second) - vy) < 16 && Math.abs(vx - xs) < 40 ? "second" : "first"; push(drag.current, k);
  };
  const onMove = (e: React.PointerEvent) => { const { vx, vy } = toView(e);
    if (ptrs.current.has(e.pointerId)) ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && ptrs.current.size === 2) { const [a, b] = [...ptrs.current.values()]; setZx(Math.max(1, Math.min(12, pinch.current.z0 * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.d0)))); return; }
    if (e.pointerType === "touch" && ptrs.current.size === 1) setHover({ x: vx, y: vy });
    const h = hist0.current; if (h) { const dx = vx - h.x, dy = vy - h.y; if (h.mode === "wait" && Math.hypot(dx, dy) > 7) { h.mode = Math.abs(dx) >= Math.abs(dy) ? "pan" : "level"; if (h.mode === "level") { drag.current = "first"; } }
      if (h.mode === "pan") { const n = p.series?.t.length ?? 0, w = Math.max(2, Math.floor(n / zx)); setPn(Math.max(0, Math.min(Math.max(0, n - w), Math.round(h.pn0 + (dx / NOWX) * w)))); return; }
      if (h.mode === "level") { push("first", nodeAtY(vy)); return; } return; }
    if (pan.current) { setCy(pan.current.c0 + ((vy - pan.current.y0) / (BOT - TOP)) * dSpan); return; } if (drag.current) { push(drag.current, nodeAtY(vy)); return; } if (e.pointerType === "mouse" && vy >= TOP && vy <= BOT && vx < AXIS) setHover({ x: vx, y: vy }); else setHover(null); };
  const onUp = (e?: React.PointerEvent) => { if (e) { ptrs.current.delete(e.pointerId); if (ptrs.current.size < 2) pinch.current = null; if (e.pointerType === "touch") setHover(null); } const h = hist0.current; hist0.current = null; if (h && h.mode === "wait" && e) { const { vy } = toView(e); push("first", nodeAtY(vy)); } drag.current = null; pan.current = null; };
  const fit = () => { setZx(DZ[p.range] ?? 1); setZy(1); setCy(0); setPn(0); };
  const keys = (which: "first" | "second", cur: number) => (e: KeyboardEvent) => { const d = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0; if (!d) return; e.preventDefault(); push(which, Math.max(0, Math.min(GRID - 1, cur + d * (e.shiftKey ? 4 : 1)))); };
  const fs = (n: number) => n * sc;
  const hovNode = hover ? nodeAtY(hover.y) : p.hoverNode ?? null; const hovY = hover ? hover.y : p.hoverNode != null ? yNode(p.hoverNode) : null; const hovPay = hovNode !== null ? p.payAt?.(hovNode) : null;
  const histHover = hover && hover.x < NOWX ? t0 + (hover.x / NOWX) * (tN - t0) : null;

  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="block select-none" width={W} height={H} style={{ touchAction: "none" }} role="img" aria-label="Price history, the model's view of where it ends, and your payout"
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => { setHover(null); }} onDoubleClick={() => { if (zy === 1 && cy === 0) focusPrice(); else fit(); }}>
      <defs>
        <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.5" height="7" fill="var(--ink)" opacity=".22" /></pattern>
        <clipPath id="plot"><rect x="0" y={TOP} width={W} height={BOT - TOP} /></clipPath>
      </defs>
      {ticks.map((v) => <line key={v} x1={0} x2={AXIS - 10} y1={y(v)} y2={y(v)} stroke="var(--ink)" strokeOpacity={0.08} />)}
      {/* settlement columns: dashed, the chosen one heavier */}
      {XC.map((cx, j) => <line key={j} x1={cx} x2={cx} y1={TOP} y2={BOT} stroke="var(--ink)" strokeOpacity={j === sel ? 0.7 : 0.4} strokeWidth={j === sel ? 2.8 : 2} strokeDasharray={j === sel ? undefined : "14 10"} />)}
      {hatch.map((z, i) => <rect key={i} x={NOWX} y={z.y} width={xs + 70 - NOWX} height={Math.max(2, z.h)} fill="url(#hatch)" />)}
      {/* cap and floor of a range position */}
      {range2 && (() => { const hi = Math.max(range2.ia, range2.ib), lo = Math.min(range2.ia, range2.ib); const pm = p.short ? lo : hi; return <g>
        <rect x={0} y={yNode(hi)} width={xs} height={yNode(lo) - yNode(hi)} fill="var(--blue)" opacity={0.07} />
        <line x1={0} x2={xs} y1={yNode(hi)} y2={yNode(hi)} stroke="var(--blue)" strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="5 4" /><line x1={0} x2={xs} y1={yNode(lo)} y2={yNode(lo)} stroke={flagColor} strokeWidth={1.6} strokeDasharray="5 4" />
        <text x={6} y={yNode(hi) - 6} fontSize={fs(11.5)} fontWeight={700} fill="var(--blue)">cap {p.fmt(priceAtY(yNode(hi)))} · {pm === hi ? "pays most" : "pays 0"}</text>
        <text x={6} y={yNode(lo) + fs(14)} fontSize={fs(11.5)} fontWeight={700} fill={flagColor}>floor {p.fmt(priceAtY(yNode(lo)))} · {pm === lo ? "pays most" : "pays 0"}</text></g>; })()}
      {/* history */}
      {!p.candles && line && <path d={line} fill="none" stroke="var(--blue)" strokeWidth={3} strokeLinejoin="round" clipPath="url(#plot)" />}
      {p.candles && bodies.map((b, i) => <g key={i} clipPath="url(#plot)">{p.wicks && <line x1={b.x + 6} x2={b.x + 6} y1={y(b.hi)} y2={y(b.lo)} stroke="var(--slate)" strokeDasharray="2 3" className="ghost" />}<rect x={b.x} y={b.top} width={12} height={b.h} rx={2} fill={b.up ? "var(--up)" : "var(--down)"} /></g>)}
      {/* the model: grey bars to the right of the chosen column. There is no order book: this is the pricing model's own estimate. */}
      {p.bars?.map((b, k) => b > 0.01 ? <rect key={`m${k}`} x={xs + 1} y={yNode(k) - 2.7} width={b * GREY_MAX} height={5.4} rx={2} fill="var(--ink)" opacity={0.2} style={{ transition: "width .3s ease-out" }} /> : null)}
      {/* your payout at each final price: blue bars to the left of it */}
      {p.spec && Array.from({ length: GRID }, (_, k) => { const s = payShare(p.spec!, p.short, k); return s > 0.004 ? <rect key={`p${k}`} x={xs - s * BLUE_MAX} y={yNode(k) - 2.7} width={s * BLUE_MAX} height={5.4} rx={2} fill="var(--blue)" opacity={0.35 + 0.65 * s} /> : null; })}
      {/* since you entered */}
      {ent && <g>
        {since && <path d={since} fill="none" stroke="var(--ink)" strokeWidth={3.6} strokeLinejoin="round" clipPath="url(#plot)" />}
        <line x1={ex} x2={xs} y1={ey} y2={ey} stroke="var(--ink)" strokeOpacity={0.5} strokeWidth={1.8} strokeDasharray="9 7" /><line x1={ex} x2={ex} y1={ey} y2={BOT} stroke="var(--ink)" strokeOpacity={0.35} strokeWidth={1.8} strokeDasharray="9 7" />
        <circle cx={ex} cy={ey} r={6.5} fill="var(--paper)" stroke="var(--ink)" strokeWidth={3.2} />
        <rect x={boxX} y={boxY} width={176} height={38} rx={9} fill="var(--ink)" /><text x={boxX + 12} y={boxY + 16} fontSize={fs(12.5)} fontWeight={800} fill="var(--on)">You entered {p.fmt(ent.price)}</text><text x={boxX + 12} y={boxY + 31} fontSize={fs(11)} fill="var(--on)" opacity={0.7}>{dMonTime(ent.time)}</text></g>}
      {/* now */}
      {hasNow && <g><line x1={NOWX} x2={xs} y1={y(p.spot)} y2={y(p.spot)} stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={2} strokeDasharray="9 7" /><circle cx={NOWX} cy={y(p.spot)} r={7} fill="var(--ink)" stroke="var(--paper)" strokeWidth={2.5} />
        {p.nowLabel && <text x={NOWX + 12} y={y(p.spot) + fs(18)} fontSize={fs(16)} fontWeight={800} fill={p.nowLabel.color} stroke="var(--bg)" strokeWidth={3.5} paintOrder="stroke">{p.nowLabel.text}</text>}</g>}
      {/* break-even (Pro) */}
      {p.breakEven && hasNow && <g><path d={`M${xs - 62},${y(p.spot)} h-7 V${y(p.breakEven.price)} h7`} fill="none" stroke="var(--ink)" strokeWidth={1.5} /><text x={xs - 74} y={(y(p.spot) + y(p.breakEven.price)) / 2 + 4} textAnchor="end" fontSize={fs(12)} fontWeight={700} fill="var(--ink)" stroke="var(--bg)" strokeWidth={3.5} paintOrder="stroke">{p.breakEven.text}</text></g>}
      {/* the outcomes table's row, or the pointer, as a crosshair */}
      {hovY !== null && <g pointerEvents="none"><line x1={0} x2={AXIS - 10} y1={hovY} y2={hovY} stroke="var(--ink)" strokeOpacity={0.4} />
        <text x={AXIS} y={hovY + 4} fontSize={fs(13)} fontWeight={800} fill="var(--ink)" stroke="var(--bg)" strokeWidth={3.5} paintOrder="stroke">{p.fmt(priceAtY(hovY))}{hovPay ? ` pays ${hovPay}` : ""}</text></g>}
      {hover && histHover !== null && <g pointerEvents="none"><line x1={hover.x} x2={hover.x} y1={TOP} y2={BOT} stroke="var(--ink)" strokeOpacity={0.4} /><text x={hover.x} y={H - 16} textAnchor="middle" fontSize={fs(12)} fontWeight={800} fill="var(--ink)" stroke="var(--bg)" strokeWidth={3.5} paintOrder="stroke">{p.range === "1D" ? hhmm(histHover) : dMon(histHover)}</text></g>}
      {/* right price axis and the live tag */}
      {ticks.map((v) => <text key={`t${v}`} x={AXIS} y={y(v) + 4} fontSize={fs(11.5)} fill="var(--slate)" fontWeight={500}>{p.fmt(v)}</text>)}
      {hasNow && <g><rect x={AXIS - 7} y={y(p.spot) - 12 * sc} width={78 * sc} height={24 * sc} rx={5} fill="var(--blue)" /><text x={AXIS} y={y(p.spot) + 5 * sc} fontSize={fs(13)} fontWeight={700} fill="var(--on-blue)">{p.fmt(p.spot)}</text></g>}
      {/* handles */}
      {p.handle !== null && <g>
        <line x1={0} x2={xs} y1={yNode(p.handle)} y2={yNode(p.handle)} stroke={flagColor} strokeOpacity={0.55} strokeWidth={1.8} strokeDasharray="2 4" />
        <text x={xs - 22} y={yNode(p.handle) + fs(18)} textAnchor="end" fontSize={fs(11)} fontWeight={600} fill="var(--slate)" stroke="var(--bg)" strokeWidth={3.5} paintOrder="stroke">{p.handleLabels?.first}</text>
        <g role={interactive ? "slider" : undefined} tabIndex={interactive ? 0 : -1} className="handle" aria-hidden={!interactive} aria-label={`${p.handleLabels?.first ?? "Level"}, ${p.fmt(priceAtY(yNode(p.handle)))}. Arrow keys move it.`} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={GRID - 1} aria-valuenow={p.handle} aria-valuetext={p.fmt(priceAtY(yNode(p.handle)))} onKeyDown={keys("first", p.handle)} onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = "first"; }} style={{ cursor: interactive ? "grab" : "default", pointerEvents: interactive ? "auto" : "none" }}>
          <g stroke={flagColor} strokeWidth={2.2} strokeLinecap="round"><line x1={xs - 15} x2={xs - 8} y1={yNode(p.handle)} y2={yNode(p.handle)} /><line x1={xs + 8} x2={xs + 15} y1={yNode(p.handle)} y2={yNode(p.handle)} /><line x1={xs} x2={xs} y1={yNode(p.handle) - 15} y2={yNode(p.handle) - 8} /><line x1={xs} x2={xs} y1={yNode(p.handle) + 8} y2={yNode(p.handle) + 15} /></g>
          <rect x={xs - 7} y={yNode(p.handle) - 7} width={14} height={14} rx={3.5} fill="var(--paper)" stroke={flagColor} strokeWidth={3} /></g>
        <rect x={AXIS - 7} y={flagY - 12} width={78} height={24} rx={5} fill={flagColor} pointerEvents="none" /><text x={AXIS} y={flagY + 5} fontSize={fs(13)} fontWeight={700} fill="var(--on-blue)" pointerEvents="none">{p.fmt(priceAtY(yNode(p.handle)))}</text>
        {p.second != null && p.onSecond && <g>
          <text x={xs + 22} y={yNode(p.second) + 4} fontSize={fs(11)} fontWeight={600} fill="var(--blue)" stroke="var(--bg)" strokeWidth={3.5} paintOrder="stroke">{p.handleLabels?.second}</text>
          <g role="slider" tabIndex={0} className="handle" aria-label={`${p.handleLabels?.second ?? "Width"}, ${p.fmt(priceAtY(yNode(p.second)))}. Arrow keys move it.`} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={GRID - 1} aria-valuenow={p.second} aria-valuetext={p.fmt(priceAtY(yNode(p.second)))} onKeyDown={keys("second", p.second)} onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = "second"; }} style={{ cursor: "grab" }}>
            <g stroke="var(--blue)" strokeWidth={1.8} strokeLinecap="round"><line x1={xs - 15} x2={xs - 8} y1={yNode(p.second)} y2={yNode(p.second)} /><line x1={xs + 8} x2={xs + 15} y1={yNode(p.second)} y2={yNode(p.second)} /></g>
            <rect x={xs - 5} y={yNode(p.second) - 5} width={10} height={10} rx={2.5} fill="var(--paper)" stroke="var(--blue)" strokeWidth={2.4} /></g></g>}
      </g>}
      {/* time axis: history ticks, Today, and the settlement dates */}
      {[0.13, 0.34, 0.55].map((f) => { const t = t0 + (tN - t0) * f; return <text key={f} x={f * NOWX} y={H - 21} textAnchor="middle" fontSize={fs(13)} fill="var(--slate)">{p.range === "1D" ? hhmm(t) : dMon(t)}</text>; })}
      <text x={NOWX - 50} y={H - 21} textAnchor="middle" fontSize={fs(13)} fontWeight={700} fill="var(--blue)">Today</text>
      {p.columns.map((c, j) => c.expiry ? (j === sel
        ? <g key={c.label}><rect x={XC[j] - 36 * sc} y={H - 21 - 17 * sc} width={72 * sc} height={26 * sc} rx={9} fill="none" stroke="var(--ink)" strokeWidth={1.5} /><text x={XC[j]} y={H - 20} textAnchor="middle" fontSize={fs(13)} fontWeight={700} fill="var(--ink)">{dMon(c.expiry)}</text></g>
        : <text key={c.label} x={XC[j]} y={H - 21} textAnchor="middle" fontSize={fs(13)} fill="var(--slate)">{dMon(c.expiry)}</text>) : null)}
      {/* epoch pills across the top: choose when it settles */}
      {p.columns.map((c, j) => <g key={`pill${c.label}`} role={p.onColumn && c.open ? "button" : undefined} tabIndex={p.onColumn && c.open ? 0 : -1} aria-pressed={j === sel} aria-label={`Settles in ${c.label}${c.open ? "" : ", closed"}`} style={{ cursor: p.onColumn && c.open ? "pointer" : "default", opacity: c.open || j === sel ? 1 : 0.4 }}
        onPointerDown={(e) => e.stopPropagation()} onClick={() => c.open && p.onColumn?.(c.label)} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && c.open) { e.preventDefault(); p.onColumn?.(c.label); } }}>
        <rect x={XC[j] - 22 * sc} y={10} width={44 * sc} height={30 * sc} rx={15 * sc} fill={j === sel ? "var(--ink)" : "var(--paper)"} stroke={j === sel ? "var(--ink)" : "var(--track)"} strokeWidth={1.5} /><text x={XC[j]} y={10 + 20 * sc} textAnchor="middle" fontSize={fs(15)} fontWeight={700} fill={j === sel ? "var(--on)" : "var(--ink)"}>{c.label}</text></g>)}
        </svg>
  );
}
