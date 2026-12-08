// Draws the charts and numbers in the docs from the app's own pricing engine and today's live markets.
// Run:  cd app && npx tsx --tsconfig tsconfig.json ../docs-site/scripts/charts.ts   (needs network; reads https://wickless.vercel.app)
// Output: docs-site/docs/public/charts/*.svg (a light and a dark version of each) and docs-site/docs/pricing/_generated-costs.md
import { writeFileSync, mkdirSync } from "node:fs";
import { tradeView, feeOf, spotOf, isOpenForEntry } from "@/lib/tradeView";
import { toMarketState } from "@/lib/marketState";
import { exitQuote, contribAt, rangePrice, isqrt, nodePrice, SC } from "@/lib/engine/quote";

const BASE = process.env.BASE ?? "https://wickless.vercel.app";
const OUT = new URL("../docs/public/charts/", import.meta.url).pathname;
const GEN = new URL("../docs/pricing/_generated-costs.md", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- svg helpers
type Pal = { text: string; mute: string; grid: string; blue: string; blue2: string; red: string; amber: string; green: string; ash: string };
const PAL: Record<"light" | "dark", Pal> = {
  light: { text: "#1b2438", mute: "#5b6780", grid: "#dfe5ee", blue: "#2a66f0", blue2: "#82a7ec", red: "#d1352b", amber: "#b27a00", green: "#0f8a5f", ash: "#9aa6ba" },
  dark: { text: "#e6ecf7", mute: "#9aa6bd", grid: "#26324a", blue: "#67a0ff", blue2: "#2f5fb8", red: "#ff6a55", amber: "#f2a900", green: "#33d69f", ash: "#5c6a85" },
};
const F = `font-family="Schibsted Grotesk, system-ui, sans-serif"`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const txt = (x: number, y: number, s: string, o: { size?: number; w?: number; fill: string; anchor?: string }) => `<text x="${x}" y="${y}" ${F} font-size="${o.size ?? 12}" font-weight="${o.w ?? 500}" fill="${o.fill}" text-anchor="${o.anchor ?? "start"}">${esc(s)}</text>`;
const wrap = (w: number, h: number, body: string, title: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}">${body}</svg>`;
const save = (name: string, make: (p: Pal) => string) => { for (const k of ["light", "dark"] as const) writeFileSync(`${OUT}${name}-${k}.svg`, make(PAL[k])); };
const pathOf = (pts: [number, number][]) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
const usd = (x: bigint | number) => (Number(x) / 1e6).toFixed(2);

// a simple line plot: axes, gridlines, labelled series
function plot(o: { w: number; h: number; title: string; xlabel: string; ylabel: string; xmin: number; xmax: number; ymin: number; ymax: number; xticks: number[]; yticks: number[]; xfmt: (v: number) => string; yfmt: (v: number) => string; series: { pts: [number, number][]; color: (p: Pal) => string; dash?: string; width?: number; label?: string; lx?: number; ly?: number }[]; extra?: (p: Pal, X: (v: number) => number, Y: (v: number) => number) => string }) {
  return (p: Pal) => {
    const L = 64, R = 24, T = 40, B = 52, W = o.w - L - R, H = o.h - T - B;
    const X = (v: number) => L + ((v - o.xmin) / (o.xmax - o.xmin)) * W, Y = (v: number) => T + H - ((v - o.ymin) / (o.ymax - o.ymin)) * H;
    let s = txt(L, 22, o.title, { size: 15, w: 700, fill: p.text });
    for (const t of o.yticks) s += `<line x1="${L}" x2="${L + W}" y1="${Y(t)}" y2="${Y(t)}" stroke="${p.grid}"/>` + txt(L - 8, Y(t) + 4, o.yfmt(t), { size: 11, fill: p.mute, anchor: "end" });
    for (const t of o.xticks) s += txt(X(t), T + H + 18, o.xfmt(t), { size: 11, fill: p.mute, anchor: "middle" });
    s += txt(L + W / 2, o.h - 8, o.xlabel, { size: 12, fill: p.mute, anchor: "middle" });
    s += `<text transform="translate(16 ${T + H / 2}) rotate(-90)" ${F} font-size="12" fill="${p.mute}" text-anchor="middle">${esc(o.ylabel)}</text>`;
    for (const se of o.series) { s += `<path d="${pathOf(se.pts.map((q) => [X(q[0]), Y(q[1])]))}" fill="none" stroke="${se.color(p)}" stroke-width="${se.width ?? 2.6}" stroke-linejoin="round" ${se.dash ? `stroke-dasharray="${se.dash}"` : ""}/>`; if (se.label) s += txt(X(se.lx ?? o.xmax) - 6, Y(se.ly ?? se.pts[se.pts.length - 1][1]) - 8, se.label, { size: 12, w: 700, fill: se.color(p), anchor: "end" }); }
    if (o.extra) s += o.extra(p, X, Y);
    return wrap(o.w, o.h, s, o.title);
  };
}

// ---------------------------------------------------------------- 1. payoff shapes (no data needed)
{
  const N = 64, ramp = (a: number, b: number) => (k: number) => (k <= a ? 0 : k >= b ? 1 : (k - a) / (b - a));
  const f = ramp(26, 38), near = (k: number) => Math.max(0, 1 - Math.abs(k - 32) / 14), shapes: [string, (k: number) => number][] = [["Higher", f], ["Lower", (k) => 1 - f(k)], ["Near here", near], ["Far from here", (k) => 1 - near(k)]];
  save("payoffs", (p) => {
    const cw = 230, ch = 150, gap = 40; let s = "";
    shapes.forEach(([name, fn], i) => {
      const x0 = 76 + (i % 2) * (cw + gap + 70), y0 = 46 + Math.floor(i / 2) * (ch + 56);
      s += txt(x0, y0 - 14, name, { size: 14, w: 700, fill: p.text });
      s += `<line x1="${x0}" x2="${x0 + cw}" y1="${y0 + ch}" y2="${y0 + ch}" stroke="${p.grid}"/><line x1="${x0}" x2="${x0}" y1="${y0}" y2="${y0 + ch}" stroke="${p.grid}"/>`;
      const pts: [number, number][] = Array.from({ length: N + 1 }, (_, k) => [x0 + (k / N) * cw, y0 + ch - fn(k) * ch]);
      s += `<path d="${pathOf(pts)}" fill="none" stroke="${p.blue}" stroke-width="3" stroke-linejoin="round"/>`;
      s += txt(x0 + cw / 2, y0 + ch + 18, "price at expiry", { size: 11, fill: p.mute, anchor: "middle" }) + txt(x0 - 8, y0 + 4, "pays most", { size: 10, fill: p.mute, anchor: "end" }) + txt(x0 - 8, y0 + ch, "pays 0", { size: 10, fill: p.mute, anchor: "end" });
    });
    return wrap(640, 440, s, "The four payoff shapes: higher, lower, near here, far from here");
  });
}

// ---------------------------------------------------------------- live data
type M = any;
const get = async (path: string) => (await fetch(BASE + path)).json();
const live: any = await get("/api/live"); const now = live.serverTime as number;
const kernels = new Map<string, bigint[]>();
const tableOf = async (m: M) => { if (!kernels.has(m.kernel)) kernels.set(m.kernel, ((await get("/api/kernel?key=" + m.kernel)).table as string[]).map((x) => BigInt(x))); return kernels.get(m.kernel)!; };
const durOf = (m: M) => Number(m.expiryTs) - Number(m.openTs), LABEL: Record<number, string> = { 14400: "4h", 86400: "24h", 259200: "3d" };
const SOL = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d"; // live SOL feed id prefix check below
const solMarkets = (live.markets as M[]).filter((m) => m.state === 0 && m.kind === 0 && m.feedA.startsWith(SOL.slice(0, 6)) && isOpenForEntry(m, now));
const pick = (label: string) => solMarkets.filter((m) => LABEL[durOf(m)] === label).sort((a, b) => Number(BigInt(b.vault) - BigInt(a.vault)))[0];   // the deepest open market, which is the one the app offers

// ---------------------------------------------------------------- 2. fair value against price, at three times to expiry
{
  const m = pick("3d") ?? solMarkets[0]; const t = await tableOf(m); const ms = toMarketState(m, t); const spot0 = spotOf(m, live.prices)!;
  const ia = Math.max(0, Math.min(56, Number(((spot0 - ms.gridLo) * 64n) / (ms.gridHi - ms.gridLo)) - 1)), ib = ia + 12, a = nodePrice(ms.gridLo, ms.gridHi, ia), b = nodePrice(ms.gridLo, ms.gridHi, ib);
  const priceAt = (x: bigint, rem: number) => { const remSc = BigInt(Math.round(rem * 1e6)) * (SC / 1_000_000n), sPrice = (((x * ms.sigma) / SC) * isqrt(remSc * SC)) / SC; return Number(rangePrice(t, x, sPrice > 0n ? sPrice : 1n, a, b)) / Number(SC); };
  const lo = Number(a) / 1e12, hi = Number(b) / 1e12, mid = (lo + hi) / 2, w = (hi - lo) * 1.1, xmin = mid - w, xmax = mid + w;
  const xs = Array.from({ length: 81 }, (_, i) => xmin + ((xmax - xmin) * i) / 80), pts = (rem: number): [number, number][] => xs.map((x) => [x, priceAt(BigInt(Math.round(x * 1e12)), rem)]);
  const expiry: [number, number][] = xs.map((x) => [x, x <= lo ? 0 : x >= hi ? 1 : (x - lo) / (hi - lo)]);
  save("fair-value", plot({ w: 640, h: 380, title: "Fair value of a Higher position against the price", xlabel: "price now (USD)", ylabel: "fair value, share of the maximum payout", xmin, xmax, ymin: 0, ymax: 1, xticks: [lo, mid, hi].map((v) => Math.round(v * 100) / 100), yticks: [0, 0.25, 0.5, 0.75, 1], xfmt: (v) => "$" + v.toFixed(2), yfmt: (v) => Math.round(v * 100) + "%",
    series: [{ pts: expiry, color: (p) => p.ash, dash: "6 5", width: 2, label: "at expiry", lx: xmax - (xmax - xmin) * 0.03, ly: 0.93 }, { pts: pts(0.05), color: (p) => p.green, label: "5% of time left", lx: xmin + (xmax - xmin) * 0.32, ly: 0.08 }, { pts: pts(0.5), color: (p) => p.amber, label: "half the time left", lx: xmin + (xmax - xmin) * 0.7, ly: 0.2 }, { pts: pts(1), color: (p) => p.blue, label: "all the time left", lx: xmin + (xmax - xmin) * 0.95, ly: 0.55 }] }));
  writeFileSync(GEN.replace("_generated-costs.md", "_generated-fairvalue.md"), `The chart above uses today's live SOL 3 day market (volatility \`sigma\` = ${(Number(ms.sigma) / 1e12).toFixed(4)} of the price over the whole epoch) and a Higher position that starts paying at $${lo.toFixed(2)} and pays in full from $${hi.toFixed(2)}.\n`);
}

// ---------------------------------------------------------------- 3 and 4. what a $25 position costs, by market and by vault depth
type Row = { label: string; where: string; vault: number; pay: number; fair: number; fee: number; inv: number; lag: number; exitFee: number; exitLag: number; get: number };
async function cost(m: M, nodesBelow: number, vaultOverride?: number): Promise<Row | null> {
  const t = await tableOf(m); const mm = vaultOverride ? { ...m, vault: String(vaultOverride * 1e6) } : m; const spot = spotOf(mm, live.prices)!; const ms = toMarketState(mm, t);
  const node = Number(((spot - ms.gridLo) * 64n) / (ms.gridHi - ms.gridLo)), ia = Math.max(0, node - nodesBelow), spec = { kind: "range" as const, ia, ib: Math.min(64, ia + 8) };
  const v = tradeView(live, mm, t, spec, false, 25_000_000n, now); if (!v.ok) return null;
  const withIt = { ...ms, liab: ms.liab.map((x: bigint, k: number) => x + contribAt(spec, v.units, false, k)), settleWindowSecs: BigInt(mm.settleWindowSecs) };
  const ex = exitQuote(withIt, feeOf(live.config, mm), spot, BigInt(now), BigInt(mm.vault) + v.premium, spec, v.units, false); if (!ex.ok) return null;
  const inv = v.premium - v.fair - v.fee - v.lag, n = (x: bigint) => Number(x) / 1e6;
  return { label: LABEL[durOf(m)], where: nodesBelow <= 1 ? "at the money" : "a little below the money", vault: Number(mm.vault) / 1e6, pay: n(v.premium), fair: n(v.fair), fee: n(v.fee), inv: n(inv), lag: n(v.lag), exitFee: n(ex.fee), exitLag: n(ex.lag), get: n(ex.payout) };
}
const rows: Row[] = [];
for (const lab of ["4h", "24h", "3d"]) { const m = pick(lab); if (!m) continue; for (const nb of [1, 5]) { const r = await cost(m, nb); if (r) rows.push(r); } }
{ // stacked bars: where the money goes on the way in
  save("entry-costs", (p) => {
    const w = 640, rowH = 44, T = 64, L = 200, W = 400, h = T + rows.length * rowH + 60, maxCost = Math.max(...rows.map((r) => r.pay - r.fair), 1);
    let s = txt(20, 24, "What you pay on top of the position, per $25 position", { size: 15, w: 700, fill: p.text });
    const lg = [["Fee", p.blue], ["Inventory charge", p.amber], ["Price-lag charge", p.green]] as const; lg.forEach(([n, c], i) => { s += `<rect x="${20 + i * 150}" y="38" width="12" height="12" rx="2" fill="${c}"/>` + txt(38 + i * 150, 48, n, { size: 12, fill: p.mute }); });
    rows.forEach((r, i) => { const y = T + i * rowH; s += txt(L - 12, y + 22, `${r.label}, ${r.where}`, { size: 12, w: 600, fill: p.text, anchor: "end" }); let x = L; for (const [v, c] of [[r.fee, p.blue], [r.inv, p.amber], [r.lag, p.green]] as const) { const bw = (v / maxCost) * (W - 70); s += `<rect x="${x}" y="${y + 6}" width="${Math.max(0, bw)}" height="24" fill="${c}"/>`; x += bw; } s += txt(x + 8, y + 23, "$" + (r.pay - r.fair).toFixed(2), { size: 12, w: 700, fill: p.text }); });
    s += txt(20, h - 14, "Live markets, SOL, vault sizes as in the table below. Costs are added to the position's fair value.", { size: 11, fill: p.mute });
    return wrap(w, h, s, "Entry costs by market: fee, inventory charge and price-lag charge");
  });
}
const depths = [40, 100, 200, 500, 1000, 2000], m4 = pick("4h"); const depthRows: { d: number; below: number | null; atm: number | null }[] = [];
if (m4) for (const d of depths) { const b = await cost(m4, 5, d), a = await cost(m4, 1, d); depthRows.push({ d, below: b ? ((b.pay - b.get) / b.pay) * 100 : null, atm: a ? ((a.pay - a.get) / a.pay) * 100 : null }); }
if (depthRows.length) {
  const xs = (k: "below" | "atm"): [number, number][] => depthRows.filter((r) => r[k] !== null).map((r) => [Math.log10(r.d), r[k] as number]);
  save("vault-depth", plot({ w: 640, h: 380, title: "Round-trip cost against vault size (4 hour market, $25 position)", xlabel: "vault size (USDC)", ylabel: "round-trip cost, % of what you pay", xmin: Math.log10(30), xmax: Math.log10(2600), ymin: 0, ymax: Math.ceil(Math.max(...depthRows.flatMap((r) => [r.below ?? 0, r.atm ?? 0])) / 5) * 5 + 5, xticks: depths.map(Math.log10), yticks: [0, 5, 10, 15, 20, 25, 30, 35, 40].filter((v) => v <= Math.ceil(Math.max(...depthRows.flatMap((r) => [r.below ?? 0, r.atm ?? 0])) / 5) * 5 + 5), xfmt: (v) => "$" + Math.round(10 ** v), yfmt: (v) => v + "%",
    series: [{ pts: xs("below"), color: (p) => p.blue, label: "a little below the money" }, { pts: xs("atm"), color: (p) => p.amber, label: "at the money", ly: undefined }].filter((s) => s.pts.length > 1) }));
}

// ---------------------------------------------------------------- generated tables for the pages
const md: string[] = [];
md.push(`_Snapshot ${new Date(now * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC, live SOL markets on devnet, current fee settings. Generated by \`docs-site/scripts/charts.ts\` from the same engine the app uses._`, "");
md.push("| Market | Position | Vault | You pay | Fair value | Fee | Inventory | Price lag | Closing now returns | Round trip |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const r of rows) md.push(`| ${r.label} | ${r.where} | $${r.vault.toFixed(0)} | $${r.pay.toFixed(2)} | $${r.fair.toFixed(2)} | $${r.fee.toFixed(2)} | $${r.inv.toFixed(2)} | $${r.lag.toFixed(2)} | $${r.get.toFixed(2)} | ${(((r.pay - r.get) / r.pay) * 100).toFixed(1)}% |`);
md.push("", "A market where the position is not listed refused it: its vault was too small to cover the position's worst case.", "");
if (depthRows.length) { md.push("| 4 hour vault size | Round trip, a little below the money | Round trip, at the money |", "| ---: | ---: | ---: |"); for (const r of depthRows) md.push(`| $${r.d} | ${r.below === null ? "refused" : r.below.toFixed(1) + "%"} | ${r.atm === null ? "refused" : r.atm.toFixed(1) + "%"} |`); md.push(""); }
writeFileSync(GEN, md.join("\n"));
console.log("charts written:", rows.length, "cost rows,", depthRows.length, "depth rows");
