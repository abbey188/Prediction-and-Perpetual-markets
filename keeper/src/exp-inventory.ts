// Experiment: how large should the inventory charge be?
//   NODE_USE_ENV_PROXY=1 tsx src/exp-inventory.ts <candle dir> [vault USDC]      (candle files from tools/fetch_candles.py)
// The program's quote has an optional inventory charge, inv = k x (growth in worst-case liability) x (worst + worst before) / (2 x (vault + fair)), that is off (k = 0)
// today. It exists for a one-sided crowd: when everyone buys the same side the book's worst case grows and a drifting market can beat the flat fee.
// This replays the real pricing engine (the app's exact port of the program) over every 24-hour market since 1 Jan 2025 on BTC, ETH and SOL: hourly entries for the
// first 18 hours, volatility from the published HAR method as of the open, settlement at the price 24 hours later. Several crowds trade it; k varies.
import { readFileSync } from "node:fs";
import { quote, contrib, SC } from "../../app/src/lib/engine/quote.js";
import { payoutOf } from "../../app/src/lib/payout.js";
import { KERNELS } from "../../app/src/lib/engine/kernels.js";
import { sigmaFromCloses } from "./common.js";

const dir = process.argv[2]; const VAULT = BigInt(Math.round(Number(process.argv[3] ?? "3000") * 1e6));
const REG = JSON.parse(readFileSync(new URL("../../app/src/lib/registry.json", import.meta.url), "utf8"));
const CUT = Date.UTC(2025, 0, 1) / 1000; const KS = [0, 250, 500, 1000, 2000, 5000];
const rnd = (() => { let a = 12345; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
const big = (x: number) => BigInt(Math.round(x * 1e6)) * 1_000_000n;     // price to the program's 1e12 scale

type Flow = (k: number, ret6: number, i: number) => boolean | null;       // true = short, false = long, null = no trade
const FLOWS: Record<string, Flow> = {
  "everyone buys long": () => false,
  "everyone buys short": () => true,
  "balanced (alternating)": (_k, _r, i) => i % 2 === 1,
  "momentum crowd (with the last 6h)": (_k, r) => r < 0,
  "contrarian crowd (against it)": (_k, r) => r >= 0,
};

const out: Record<string, Record<number, { pnl: number; prem: number; fee: number; bad: number; trades: number; markets: number; worst: number }>> = {};
for (const asset of ["BTC", "ETH", "SOL"]) {
  const rows = (JSON.parse(readFileSync(`${dir}/${asset}-USD.json`, "utf8")) as number[][]).sort((a, b) => a[0] - b[0]);
  const ts = rows.map((r) => r[0]), open = rows.map((r) => r[3]), close = rows.map((r) => r[4]); const tbl = KERNELS[REG.assets[asset].firstTable + 1];
  const closes = rows.map((r) => ({ t: r[0], c: r[4] }));
  for (let i = 760; i + 24 < rows.length; i++) {
    if (ts[i] < CUT || (ts[i] % 86400) !== 0 || ts[i + 24] - ts[i] !== 86400) continue;
    const sigma = sigmaFromCloses(closes.slice(i - 760, i), asset, 24);          // candles up to the hour before the open
    const ref = big(open[i]), half = (ref * big(sigma) * 4n) / SC; const lo = ref - half, hi = ref + half;
    const sizes = Array.from({ length: 18 }, () => BigInt(20 + Math.floor(rnd() * 4) * 10) * 1_000_000n);   // 20 to 50 USDC of payout
    const settle = big(open[i + 24]);
    for (const [fname, flow] of Object.entries(FLOWS)) for (const k of KS) {
      const m = { gridLo: lo, gridHi: hi, sigma: big(sigma), refPrice: ref, openTs: 0n, expiryTs: 86400n, table: tbl, smax: 200_000_000_000n, liab: Array(65).fill(0n) };
      const cfg = { baseFeeBps: 150n, surchargeMaxBps: 300n, invKBps: BigInt(k), lagKBps: 0n, windowSecs: 0n };
      let vault = VAULT, prem = 0n, fee = 0n, trades = 0; const pos: any[] = [];
      for (let h = 1; h <= 18; h++) {
        const ret6 = Math.log(open[i + h] / open[i + Math.max(0, h - 6)]); const side = flow(h, ret6, h); if (side === null) continue;
        const spot = big(open[i + h]); const idx = Math.round((64 * Number(spot - lo)) / Number(hi - lo));
        const ia = Math.max(0, Math.min(idx - 3, 58)), ib = Math.min(64, ia + 6);
        const q = quote(m, cfg, spot, BigInt(h * 3600), vault, ia, ib, sizes[h - 1], side);
        if (!q.ok) continue;
        for (let n = 0; n < 65; n++) m.liab[n] += contrib(ia, ib, sizes[h - 1], side, n);
        vault += q.premium; prem += q.premium; fee += q.premium - q.fair; trades++; pos.push({ kind: 0, ia, ib, short: side, units: sizes[h - 1].toString(), shape: [], gridLo: lo.toString(), gridHi: hi.toString() });
      }
      let pay = 0n; for (const p of pos) pay += payoutOf(p, settle);
      const pnl = Number(prem - pay) / 1e6, o = ((out[fname] ??= {})[k] ??= { pnl: 0, prem: 0, fee: 0, bad: 0, trades: 0, markets: 0, worst: 0 });
      o.pnl += pnl; o.prem += Number(prem) / 1e6; o.fee += Number(fee) / 1e6; o.trades += trades; o.markets++; if (pnl < -0.05 * Number(VAULT) / 1e6) o.bad++; o.worst = Math.min(o.worst, pnl);
    }
  }
}
console.log(`vault ${Number(VAULT) / 1e6} USDC per market, ${out["everyone buys long"][0].markets} markets (BTC, ETH, SOL, 24h, 1 Jan 2025 on), 18 hourly entries of 20 to 50 USDC payout, base fee 1.5%, surcharge up to 3%`);
for (const [fname, byK] of Object.entries(out)) {
  console.log(`\n${fname}`); console.log("  k (bps)   vault result / premium   fee paid / premium   markets losing >5% of vault   worst market (USDC)   trades kept");
  for (const k of KS) { const o = byK[k]; console.log(`  ${String(k).padStart(6)}   ${((o.pnl / o.prem) * 100).toFixed(2).padStart(10)}%   ${((o.fee / o.prem) * 100).toFixed(2).padStart(14)}%   ${(o.bad / o.markets * 100).toFixed(1).padStart(18)}%   ${o.worst.toFixed(0).padStart(18)}   ${(o.trades / o.markets / 18 * 100).toFixed(0).padStart(8)}%`); }
}
