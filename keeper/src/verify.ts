// Independent check of a settled market: recompute the median settlement price from the recorded samples and the payout of each saved trader position.
import { readFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { SC, pdas, setup, toBig } from "./common.js";
const saved = JSON.parse(readFileSync(new URL("../state/trader.json", import.meta.url), "utf8"));
const c = setup(Keypair.fromSecretKey(Uint8Array.from(saved.secret))); const P = pdas(c.programId);
const bell = (cc: number, w: number) => Array.from({ length: 65 }, (_, k) => Math.round(255 * Math.exp(-((k - cc) ** 2) / (2 * w * w))));
const vee = Array.from({ length: 65 }, (_, k) => Math.round(255 * Math.min(1, Math.abs(k - 32) / 16)));
const spec: Record<string, any> = { "long range 0.75-1.25 sd around spot": { r: [24, 40], short: false }, "short range around spot": { r: [24, 40], short: true }, "bell-shaped payoff at spot": { g: bell(32, 4), short: false }, "big move either way (V shape)": { g: vee, short: false } };
const nodePrice = (lo: bigint, hi: bigint, k: number) => lo + ((hi - lo) * BigInt(k)) / 64n;
function payout(lo: bigint, hi: bigint, s: any, units: bigint, x: bigint): bigint {
  if (s.r) { const a = nodePrice(lo, hi, s.r[0]), b = nodePrice(lo, hi, s.r[1]); let f = x <= a ? 0n : x >= b ? SC : ((x - a) * SC) / (b - a); if (s.short) f = SC - f; return (units * f) / SC; }
  let gx: bigint; if (x <= lo) gx = BigInt(s.g[0]) * SC; else if (x >= hi) gx = BigInt(s.g[64]) * SC; else { const step = (hi - lo) / 64n; let k = Number((x - lo) / step); if (k > 63) k = 63; const xa = nodePrice(lo, hi, k), xb = nodePrice(lo, hi, k + 1); gx = BigInt(s.g[k]) * SC + ((BigInt(s.g[k + 1]) - BigInt(s.g[k])) * SC * (x - xa)) / (xb - xa); }
  return (units * (s.short ? 255n * SC - gx : gx)) / (255n * SC);
}
// a market id (a short number) or a market address
const arg = process.argv[2]; const mk = !arg ? P.market(0) : /^\d+$/.test(arg) ? P.market(Number(arg)) : new (await import("@solana/web3.js")).PublicKey(arg);
const m = await c.program.account.market.fetch(mk);
const lo = toBig(m.gridLo), hi = toBig(m.gridHi); const prices: bigint[] = []; const times: number[] = [];
for (let j = 0; j < m.nSlots; j++) if ((m.slotMask >> j) & 1) { prices.push(toBig(m.samplePrices[j])); times.push(Number(m.sampleTs[j])); }
const sorted = [...prices].sort((a, b) => (a < b ? -1 : 1)); const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2n;
console.log("state", m.state, "(1 = settled); slots filled", prices.length, "of", m.nSlots);
if (prices.length === 0) { console.log("no settlement samples recorded yet: nothing to verify"); process.exit(0); }
console.log("sample prices (USD):", prices.map((p) => (Number(p) / 1e12).toFixed(4)).join(", "));
const slotT = (j: number) => Number(m.expiryTs) - Number(m.settleWindowSecs) + Math.floor((Number(m.settleWindowSecs) * (j + 1)) / m.nSlots);
console.log("sample publish times minus slot times (s):", times.map((t, j) => t - slotT(j)).join(", "), " (each must be 0 to 30)");
console.log("independent median", (Number(median) / 1e12).toFixed(6), "on-chain settlement price", (Number(toBig(m.settlementPrice)) / 1e12).toFixed(6), median === toBig(m.settlementPrice) ? "-> MATCH" : "-> MISMATCH");
let total = 0n;
for (const p of saved.positions.filter((q: any) => q.market === mk.toBase58())) { const e = payout(lo, hi, spec[p.name], BigInt(p.units), toBig(m.settlementPrice)); total += e; console.log(`expected payout: ${p.name.padEnd(38)} ${(Number(e) / 1e6).toFixed(6)} USDC (premium ${(Number(p.premium) / 1e6).toFixed(6)})`); }
console.log("sum of expected payouts", Number(total) / 1e6, "USDC; on-chain owed (all positions on this market)", Number(toBig(m.owed)) / 1e6, "USDC; premiums in", Number(toBig(m.premiumTotal)) / 1e6);
const vault = await c.connection.getTokenAccountBalance(P.vault(mk)); console.log("vault holds", vault.value.uiAmount, "USDC");
