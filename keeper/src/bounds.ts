// Refresh the volatility bands on chain from today's forecast. Admin only (it changes asset configuration); a dry run unless --apply is given.
//   KEYPAIR=<admin wallet> tsx src/bounds.ts            (print what would change)
//   KEYPAIR=<admin wallet> tsx src/bounds.ts --apply    (send set_asset for each asset whose band no longer fits)
// A market's volatility is proposed by the keeper but must lie inside its epoch's [sigma_min, sigma_max]. The bands were set once at set-up; volatility moves, and a
// forecast outside the band would be priced too high or too low, so the keeper refuses to open such a market (it never clamps). This tool re-centres the bands:
// sigma_min = 0.65 x forecast, sigma_max = 1.6 x forecast, applied when the forecast has drifted out of the middle half of the band. Existing markets are untouched
// (a market copies its parameters when it opens).
import { PublicKey } from "@solana/web3.js";
import { FEEDS, PAIRS, bn, forecastSigma, log, pdas, setup, toBig } from "./common.js";

const apply = process.argv.includes("--apply"); const c = setup(); const P = pdas(c.programId);
const cfg: any = await c.program.account.config.fetch(P.config);
if (apply && !cfg.admin.equals(c.kp.publicKey)) throw new Error("only the admin key can change asset configuration");
for (const sym of [...Object.keys(FEEDS), ...Object.keys(PAIRS)]) {
  const ac: any = await c.program.account.assetConfig.fetchNullable(P.asset(sym)); if (!ac) continue;
  const epochs = ac.epochs.map((e: any) => ({ ...e })); let changed = false;
  for (const [i, e] of epochs.entries()) {
    if (!e.enabled || Number(e.durationSecs) < 14400) continue;
    const f = await forecastSigma(sym, Number(e.horizonHours)); const lo = Number(toBig(e.sigmaMin)) / 1e12, hi = Number(toBig(e.sigmaMax)) / 1e12;
    const mid = Math.sqrt(lo * hi), drift = f / mid;
    if (f >= lo * 1.25 && f <= hi * 0.8 && drift > 0.6 && drift < 1.6) continue;     // still comfortably inside
    const nl = f * 0.65, nh = f * 1.6; log(`${sym} epoch ${i}: forecast ${(f * 100).toFixed(2)}%, band ${(lo * 100).toFixed(2)}%..${(hi * 100).toFixed(2)}% -> ${(nl * 100).toFixed(2)}%..${(nh * 100).toFixed(2)}%`);
    e.sigmaMin = bn(Math.round(nl * 1e12)); e.sigmaMax = bn(Math.round(nh * 1e12)); changed = true;
  }
  if (!changed) continue;
  if (!apply) { log(`${sym}: dry run, not sent`); continue; }
  const sig = await c.program.methods.setAsset(Array.from(Buffer.concat([Buffer.from(sym), Buffer.alloc(8 - sym.length)])), ac.kind, Array.from(ac.feedIdA), Array.from(ac.feedIdB), epochs)
    .accountsPartial({ admin: c.kp.publicKey, config: P.config, asset: P.asset(sym), systemProgram: new PublicKey("11111111111111111111111111111111") }).rpc();
  log(`${sym}: bands updated`, `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}
