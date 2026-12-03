// Show or set the fee schedule. Admin only to set; new positions only (a position's cost is capped by its own signed limit, so a change cannot reach one already open).
//   tsx src/fees.ts                          show
//   KEYPAIR=<admin wallet> tsx src/fees.ts <base bps> <surcharge max bps> <inventory k bps>      e.g. 150 300 1000
import { log, pdas, setup } from "./common.js";
const c = setup(); const P = pdas(c.programId); const [base, sur, inv] = process.argv.slice(2);
if (base !== undefined) {
  const sig = await c.program.methods.setFees(Number(base), Number(sur), Number(inv)).accountsPartial({ admin: c.kp.publicKey, config: P.config }).rpc();
  log(`fees set: base ${base} bps, surcharge up to ${sur} bps, inventory k ${inv} bps`, `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}
const cfg: any = await c.program.account.config.fetch(P.config);
log(`base ${cfg.baseFeeBps} bps, surcharge up to ${cfg.surchargeMaxBps} bps, inventory k ${cfg.invKBps} bps`);
