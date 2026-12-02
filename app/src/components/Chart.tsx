"use client";
// Wickless chart: history drawn as 15-minute average bodies (what the contract settles on), the model's density as a pixel field
// over the epoch, and the position drawn as a candle body at expiry. All inputs are live prices and the program's kernels.
import { GRID } from "@/lib/engine/quote";

export interface Body { t: number; prev: number; avg: number; lo: number; hi: number }
interface Props {
  bodies: Body[]; spot: number; gridLo: number; gridHi: number; floorIdx: number; capIdx: number; short: boolean;
  columns: number[][]; shape?: number[]; liqLine?: number; showWicks: boolean; fmt: (x: number) => string; epochLabel: string;
}
const W = 900, H = 440, HIST = 520, PAD = 22;

export default function Chart({ bodies, spot, gridLo, gridHi, floorIdx, capIdx, short, columns, shape, liqLine, showWicks, fmt, epochLabel }: Props) {
  const y = (p: number) => PAD + (H - 2 * PAD) * (1 - (p - gridLo) / (gridHi - gridLo));
  const node = (k: number) => gridLo + ((gridHi - gridLo) * k) / (GRID - 1);
  const floor = node(floorIdx), cap = node(capIdx);
  const bw = bodies.length ? (HIST - 40) / bodies.length : 10;
  const cols = columns.length, fieldX = HIST + 20, fieldW = W - fieldX - 40, cw = fieldW / cols, ch = (H - 2 * PAD) / (GRID - 1);
  const colMax = columns.map((c) => Math.max(...c, 1e-12)); // brightness is relative to each column, so the cone reads at every width
  const level = (w: number, c: number) => Math.min(5, Math.floor((w / colMax[c]) * 5.99));
  const bodyX = W - 28;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Price history as wickless bodies, model density field and the position range">
      {/* grid */}
      {[0, 0.25, 0.5, 0.75, 1].map((f) => { const p = gridLo + (gridHi - gridLo) * f; return <g key={f}><line x1={0} x2={W} y1={y(p)} y2={y(p)} stroke="var(--line)" strokeWidth={1} /><text x={4} y={y(p) - 3} fontSize={10} fill="var(--mute)" className="num">{fmt(p)}</text></g>; })}
      {/* range band across history and field */}
      {!shape && <rect x={0} y={y(cap)} width={W} height={Math.max(1, y(floor) - y(cap))} fill="var(--b3)" opacity={0.1} />}
      {!shape && [[cap, "cap"], [floor, "floor"]].map(([p, l]) => <g key={l as string}><line x1={0} x2={W} y1={y(p as number)} y2={y(p as number)} stroke="var(--b4)" strokeWidth={1.2} strokeDasharray="5 4" /><text x={HIST - 4} y={y(p as number) - 4} fontSize={10} textAnchor="end" fill="var(--b4)" className="num">{l as string} {fmt(p as number)}</text></g>)}
      {liqLine !== undefined && <g><line x1={0} x2={W} y1={y(liqLine)} y2={y(liqLine)} stroke="var(--down)" strokeWidth={1.2} strokeDasharray="2 4" /><text x={8} y={y(liqLine) - 5} fontSize={10} fill="var(--down)" className="num">a perp would be liquidated at {fmt(liqLine)}</text></g>}
      {/* history: wickless bodies */}
      {bodies.map((b, i) => { const x = 20 + i * bw, up = b.avg >= b.prev, c = up ? "var(--up)" : "var(--down)"; const top = Math.min(y(b.avg), y(b.prev)), h = Math.max(1.5, Math.abs(y(b.avg) - y(b.prev)));
        return <g key={b.t}>{showWicks && <line x1={x + bw / 2} x2={x + bw / 2} y1={y(b.hi)} y2={y(b.lo)} stroke="var(--mute)" strokeDasharray="2 3" className="ghost" />}<rect x={x + 1} y={top} width={Math.max(2, bw - 2)} height={h} rx={1.5} fill={c}><title>{`15 min average ${fmt(b.avg)}`}</title></rect></g>; })}
      {/* live price */}
      <line x1={0} x2={HIST} y1={y(spot)} y2={y(spot)} stroke="var(--ink)" strokeWidth={1} strokeDasharray="1 3" opacity={0.6} />
      <circle cx={HIST} cy={y(spot)} r={4} fill="var(--live)" style={{ filter: "drop-shadow(0 0 4px var(--live))" }} />
      <text x={HIST + 8} y={y(spot) + 4} fontSize={11} fill="var(--ink)" className="num">{fmt(spot)}</text>
      {/* model density field: columns widen with time to expiry */}
      {columns.map((col, c) => col.map((w, k) => <rect key={`${c}-${k}`} x={fieldX + c * cw + 0.5} y={y(node(k)) - ch / 2 + 0.5} width={cw - 1} height={ch - 1} fill={`var(--b${level(w, c)})`} opacity={0.25 + 0.75 * Math.min(1, w / colMax[c])} />))}
      {/* settlement window */}
      <rect x={fieldX + fieldW - cw * Math.max(1, Math.round(cols * 0.12))} y={PAD} width={cw * Math.max(1, Math.round(cols * 0.12))} height={H - 2 * PAD} fill="none" stroke="var(--live)" strokeDasharray="3 3" style={{ filter: "drop-shadow(0 0 3px var(--live))" }} />
      <text x={fieldX + fieldW} y={H - 6} fontSize={9} textAnchor="end" fill="var(--live)" className="num">settlement window</text>
      <text x={fieldX} y={H - 6} fontSize={9} fill="var(--mute)" className="num">now</text>
      <text x={fieldX + fieldW / 2} y={H - 6} fontSize={9} textAnchor="middle" fill="var(--mute)" className="num">{epochLabel}</text>
      {/* the position as a candle body at expiry, shaded by the payoff ramp */}
      {shape && Array.from({ length: GRID - 1 }, (_, k) => { const f = (shape[k] + shape[k + 1]) / 510; const lv = Math.round((short ? 1 - f : f) * 5); return <rect key={`s${k}`} x={bodyX} y={y(node(k + 1))} width={18} height={Math.max(1, y(node(k)) - y(node(k + 1)))} fill={`var(--b${lv})`} stroke="var(--b4)" strokeWidth={0.3} />; })}
      {!shape && Array.from({ length: Math.max(0, capIdx - floorIdx) }, (_, i) => { const k = floorIdx + i; const t = (i + 0.5) / (capIdx - floorIdx); const lv = Math.round((short ? 1 - t : t) * 5); return <rect key={k} x={bodyX} y={y(node(k + 1))} width={18} height={Math.max(1, y(node(k)) - y(node(k + 1)) - 1)} rx={1} fill={`var(--b${lv})`} stroke="var(--b4)" strokeWidth={0.5} />; })}
    </svg>
  );
}
