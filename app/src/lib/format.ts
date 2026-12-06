// Display formats. Every USDC amount and every token price carries "$"; a pair is a ratio of two tokens, so it has no "$".
const nf = (min: number, max: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
const f2 = nf(2, 2);
/** micro-USDC (6 decimals) as "$12.34" */
export const money = (micro: bigint | number): string => { const v = typeof micro === "bigint" ? Number(micro) / 1e6 : micro / 1e6; return (v < 0 ? "−$" : "$") + f2.format(Math.abs(v)); };
/** A token price as "$142.31", or a pair ratio as "0.00123"; more digits for small values. */
export function priceText(x: number, pair = false): string {
  const d = x >= 1000 ? 0 : x >= 10 ? 2 : x >= 1 ? 3 : x >= 0.01 ? 4 : 6;
  const s = nf(d, d).format(x); return pair ? s : "$" + s;
}
export const pct = (f: number): string => (f >= 0 ? "+" : "−") + (Math.abs(f) * 100).toFixed(1) + "%";
/** "2h 14m", "5m 30s", "3d 4h" */
export function countdown(secs: number): string {
  const s = Math.max(0, Math.floor(secs)); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`; if (h) return `${h}h ${m}m`; if (m) return `${m}m ${s % 60}s`; return `${s}s`;
}
export const shortKey = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;
export const dateTime = (ts: number) => new Date(ts * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** "17:02:11": hours, minutes and seconds, ticking. */
export function clock(secs: number): string { const s = Math.max(0, Math.floor(secs)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h < 100 ? String(h).padStart(2, "0") : h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; }
