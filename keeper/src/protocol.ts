// Protocol parameters (admin): the price-latency charge, a tighter oracle freshness limit, the early-exit fee and an exit switch.
//   KEYPAIR=<admin wallet>  tsx src/protocol.ts                       (show what is set; unset means the defaults)
//   KEYPAIR=<admin wallet>  tsx src/protocol.ts set <lag k bps> <oracle max age s|0> <exit fee bps|0> <on|off>
import { SystemProgram } from "@solana/web3.js";
import { log, pdas, setup } from "./common.js";
const c = setup(); const P = pdas(c.programId); const [cmd, ...a] = process.argv.slice(2);
async function show() {
  const p: any = await c.program.account.params.fetchNullable(P.params); const cfg: any = await c.program.account.config.fetch(P.config);
  if (!p) log("protocol parameters: not set (defaults: latency charge k=10,000, each market's own freshness limit, exit on at the base fee)");
  else log(`protocol parameters: latency charge k=${p.lagKBps} bps, oracle freshness ${p.oracleMaxAgeSecs ? p.oracleMaxAgeSecs + " s" : "each market's own"}, exit fee ${p.exitFeeBps ? p.exitFeeBps + " bps" : "the base fee"}, exit ${p.exitEnabled ? "on" : "OFF"}`);
  log(`config: base fee ${cfg.baseFeeBps} bps, surcharge up to ${cfg.surchargeMaxBps} bps, inventory k ${cfg.invKBps} bps, markets copy a freshness limit of ${cfg.maxAgeSecs} s`);
}
async function main() {
  if (cmd === "set") {
    const [lag, age, fee, on] = a;
    const sig = await c.program.methods.setProtocolParams(Number(lag), Number(age), Number(fee), on !== "off").accountsPartial({ admin: c.kp.publicKey, config: P.config, params: P.params, systemProgram: SystemProgram.programId }).rpc();
    log("protocol parameters set", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
  }
  await show();
}
main().catch((e) => { console.error(String(e?.message ?? e).slice(0, 400)); process.exit(1); });
