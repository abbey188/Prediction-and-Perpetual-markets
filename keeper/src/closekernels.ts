// Delete pricing tables nothing uses and take their rent back. Admin only; a dry run unless --apply is given.
//   KEYPAIR=<admin wallet> tsx src/closekernels.ts [--apply]
// A table is unused when no asset epoch points at it AND no open market was created with it. Settlement and claims never read a table, so closing an unused one
// touches no position; closing one an open market uses would only stop new trades in that market, which is why open markets are checked first.
import { PublicKey } from "@solana/web3.js";
import { log, pdas, setup, toBig } from "./common.js";

const apply = process.argv.includes("--apply"); const c = setup(); const P = pdas(c.programId);
const cfg: any = await c.program.account.config.fetch(P.config);
if (apply && !cfg.admin.equals(c.kp.publicKey)) throw new Error("only the admin key can close tables");
const kernels: any[] = await c.program.account.kernel.all(); const assets: any[] = await c.program.account.assetConfig.all(); const markets: any[] = await c.program.account.market.all();
const used = new Set<string>();
for (const a of assets) for (const e of a.account.epochs as any[]) if (e.enabled) used.add(e.kernel.toBase58());
for (const m of markets) if (m.account.state === 0) used.add(m.account.kernel.toBase58());
let total = 0;
for (const k of kernels) {
  const addr = k.publicKey.toBase58(); if (used.has(addr)) continue;
  const asset = Buffer.from(k.account.asset).toString().replace(/\0+$/, ""); const lamports = (await c.connection.getAccountInfo(k.publicKey))?.lamports ?? 0; total += lamports;
  log(`${addr.slice(0, 8)} (${asset} ${k.account.horizonHours}h, ${k.account.finalised ? "finalised" : "never finalised"}) is unused: ${(lamports / 1e9).toFixed(4)} SOL`);
  if (!apply) continue;
  const sig = await c.program.methods.closeKernel().accountsPartial({ admin: c.kp.publicKey, config: P.config, kernel: k.publicKey }).rpc();
  log("  closed", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}
log(`${apply ? "reclaimed" : "would reclaim"} ${(total / 1e9).toFixed(4)} SOL`);
