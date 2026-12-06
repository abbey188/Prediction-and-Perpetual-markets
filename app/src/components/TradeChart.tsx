"use client";
import { useRef } from "react";
import { GRID, Spec } from "@/lib/engine/quote";
import type { RangeKey } from "@/lib/hooks";
import { payShare } from "@/lib/trade";

// Plot geometry in the SVG's own units: history on the left up to "now", the model and the position at the settlement edge on the right.
const W = 1060, H = 535, TOP = 56, BOT = 480, NOWX = 480, EDGE = 975, BAR = 190;

export interface ChartProps {
  series: { t: number[]; p: number[] } | null; spot: number; gridLo: number; gridHi: number;
  /** the model's bars, one per grid node, tallest = 1 (null while the market loads) */ bars: number[] | null;
  spec: Spec | null; short: boolean; fmt: (x: number) => string; now: number; expiry: number; range: RangeKey;
  /** grid node of the draggable handle (Predictor and Pro) */ handle: number | null; onHandle?: (node: number) => void;
  /** what the position would be worth if it ended at the live price, for the open position screen */ entry?: { price: number; time: number } | null;
  nowLabel?: { text: string; color: string } | null;
}

const dateTick = (t: number, range: RangeKey) => new Date(t * 1000).toLocaleString("en-US", range === "1D" ? { hour: "numeric" } : range === "1Y" ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" });

export default function TradeChart(p: ChartProps) {
  const ref = useRef<SVGSVGElement>(null); const drag = useRef(false);
  const span = p.gridHi - p.gridLo || 1;
  const y = (price: number) => BOT - ((price - p.gridLo) / span) * (BOT - TOP);
  const yNode = (k: number) => BOT - (k / (GRID - 1)) * (BOT - TOP);
  const t0 = p.series?.t[0] ?? p.now - 86400, tN = p.series?.t[p.series.t.length - 1] ?? p.now;
  const x = (t: number) => ((t - t0) / Math.max(1, tN - t0)) * NOWX;
  const line = p.series ? p.series.t.map((t, i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(p.series!.p[i]).toFixed(1)}`).join(" ") : "";
  const ticks = [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => ({ f, price: p.gridLo + span * f }));
  const dates = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ f, t: t0 + (tN - t0) * f }));
  const nodeFrom = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); const vy = ((e.clientY - r.top) / r.height) * H; return Math.max(0, Math.min(GRID - 1, Math.round(((BOT - vy) / (BOT - TOP)) * (GRID - 1)))); };
  const interactive = !!p.onHandle && p.handle !== null;
  const onDown = (e: React.PointerEvent) => { if (!interactive) return; drag.current = true; (e.currentTarget as Element).setPointerCapture(e.pointerId); p.onHandle!(nodeFrom(e)); };
  const onMove = (e: React.PointerEvent) => { if (interactive && drag.current) p.onHandle!(nodeFrom(e)); };
  const onUp = () => { drag.current = false; };
  const range2 = p.spec?.kind === "range" ? p.spec : null;
  const hasNow = p.spot >= p.gridLo && p.spot <= p.gridHi;
  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block select-none" style={{ touchAction: interactive ? "pan-x" : "auto" }} role="img" aria-label="Price history, the model's view of where it ends, and your payout">
      <defs><clipPath id="plot"><rect x="0" y={TOP} width={W} height={BOT - TOP} /></clipPath></defs>
      {ticks.map((t) => <line key={t.f} x1={0} x2={EDGE} y1={y(t.price)} y2={y(t.price)} stroke="var(--ink)" strokeOpacity={0.08} />)}
      {/* settlement edge */}
      <line x1={EDGE} x2={EDGE} y1={TOP} y2={BOT} stroke="var(--ink)" strokeOpacity={0.18} strokeDasharray="3 4" />
      {/* the model: grey bars, wider where a final price is likelier. There is no order book: this is the pricing model's own estimate. */}
      {p.bars?.map((b, k) => <rect key={`m${k}`} x={EDGE - b * BAR} y={yNode(k) - 2.7} width={b * BAR} height={5.4} rx={2} fill="var(--ink)" opacity={0.16} />)}
      {/* the position's payout at each final price: blue bars */}
      {p.spec && Array.from({ length: GRID }, (_, k) => { const s = payShare(p.spec!, p.short, k); return s > 0.004 ? <rect key={`p${k}`} x={EDGE - s * BAR} y={yNode(k) - 2.7} width={s * BAR} height={5.4} rx={2} fill="var(--blue)" opacity={0.35 + 0.65 * s} /> : null; })}
      {range2 && [range2.ia, range2.ib].map((k, i) => <line key={`f${i}`} x1={0} x2={EDGE} y1={yNode(k)} y2={yNode(k)} stroke="var(--blue)" strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="5 4" />)}
      {range2 && <rect x={0} y={yNode(Math.max(range2.ia, range2.ib))} width={EDGE} height={Math.abs(yNode(range2.ia) - yNode(range2.ib))} fill="var(--blue)" opacity={0.07} />}
      {/* history */}
      {line && <path d={line} fill="none" stroke="var(--blue)" strokeWidth={3} strokeLinejoin="round" clipPath="url(#plot)" />}
      {p.entry && p.entry.price >= p.gridLo && p.entry.price <= p.gridHi && p.entry.time >= t0 && (
        <g><line x1={x(p.entry.time)} x2={EDGE} y1={y(p.entry.price)} y2={y(p.entry.price)} stroke="var(--ink)" strokeOpacity={0.5} strokeWidth={1.8} strokeDasharray="9 7" />
          <circle cx={x(p.entry.time)} cy={y(p.entry.price)} r={6.5} fill="var(--paper)" stroke="var(--ink)" strokeWidth={3.2} />
          <text x={Math.min(x(p.entry.time) + 12, NOWX - 120)} y={y(p.entry.price) - 12} fontSize={13} fontWeight={800} fill="var(--ink)">You entered {p.fmt(p.entry.price)}</text></g>)}
      {/* now */}
      {hasNow && <g><line x1={NOWX} x2={EDGE} y1={y(p.spot)} y2={y(p.spot)} stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={2} strokeDasharray="9 7" /><circle cx={NOWX} cy={y(p.spot)} r={7} fill="var(--ink)" stroke="var(--paper)" strokeWidth={2.5} />
        {p.nowLabel && <text x={NOWX + 14} y={y(p.spot) - 12} fontSize={16} fontWeight={800} fill={p.nowLabel.color} stroke="var(--bg)" strokeWidth={3.5} paintOrder="stroke">{p.nowLabel.text}</text>}</g>}
      {/* right price axis and its live tag */}
      {ticks.map((t) => <text key={`t${t.f}`} x={985} y={y(t.price) + 4} fontSize={12} fill="var(--slate)" fontWeight={500}>{p.fmt(t.price)}</text>)}
      {hasNow && <g><rect x={980} y={y(p.spot) - 12} width={78} height={24} rx={5} fill="var(--blue)" /><text x={987} y={y(p.spot) + 5} fontSize={13} fontWeight={700} fill="#fff">{p.fmt(p.spot)}</text></g>}
      {/* the handle */}
      {interactive && p.handle !== null && <g><line x1={0} x2={EDGE} y1={yNode(p.handle)} y2={yNode(p.handle)} stroke="var(--ink)" strokeOpacity={0.35} strokeDasharray="2 4" />
        <rect x={EDGE - 8} y={yNode(p.handle) - 8} width={16} height={16} rx={4} fill="var(--paper)" stroke="var(--blue)" strokeWidth={3} style={{ cursor: "ns-resize" }} />
        <rect x={980} y={yNode(p.handle) - 12} width={78} height={24} rx={5} fill="var(--ink)" opacity={0} /></g>}
      {/* dates */}
      {dates.map((d) => <text key={d.f} x={d.f * NOWX} y={508} fontSize={13} fill="var(--slate)" textAnchor={d.f === 0 ? "start" : d.f === 1 ? "end" : "middle"}>{dateTick(d.t, p.range)}</text>)}
      <text x={EDGE} y={508} fontSize={13} fontWeight={700} fill="var(--ink)" textAnchor="end">{new Date(p.expiry * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</text>
      <text x={EDGE - BAR} y={TOP - 14} fontSize={12} fill="var(--slate)">grey: the model</text>
      <text x={EDGE} y={TOP - 14} fontSize={12} fill="var(--blue)" fontWeight={700} textAnchor="end">blue: you</text>
      {/* the drag surface */}
      <rect x={0} y={TOP} width={EDGE + 80} height={BOT - TOP} fill="transparent" style={{ cursor: interactive ? "ns-resize" : "default" }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
    </svg>
  );
}
