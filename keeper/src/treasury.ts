// The protocol treasury (admin): a share of every trading and exit fee is paid into it; the rest of the fee stays in the market's vault.
//   tsx src/treasury.ts                        (status)
//   KEYPAIR=<admin> tsx src/treasury.ts init <share bps>      (once; at most 5,000 = 50% of each fee)
//   KEYPAIR=<admin> tsx src/treasury.ts share <share bps>
//   KEYPAIR=<admin> tsx src/treasury.ts withdraw <USDC|all>
import { SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { bn, log, pdas, setup, toBig } from "./common.js";
const c = setup(); const P = pdas(c.programId); const [cmd, arg] = process.argv.slice(2);
const fmt = (x: any) => (Number(toBig(x)) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const explorer = (s: string) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;
async function status() {
  const t: any = await c.program.account.treasury.fetchNullable(P.treasury); if (!t) { log("no treasury yet: the protocol earns no fee share"); return; }
  const held = (await c.connection.getTokenAccountBalance(P.treasuryVault)).value.amount;
  log(`treasury: ${t.shareBps / 100}% of each fee, collected ${fmt(t.collected)} USDC, withdrawn ${fmt(t.withdrawn)}, held ${fmt(held)}`);
}
async function main() {
  if (cmd === "init") { const sig = await c.program.methods.treasuryInit(Number(arg)).accountsPartial({ admin: c.kp.publicKey, config: P.config, treasury: P.treasury, treasuryVault: P.treasuryVault, usdcMint: P.usdc, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc(); log("treasury created", explorer(sig)); }
  if (cmd === "share") { const sig = await c.program.methods.treasurySetShare(Number(arg)).accountsPartial({ admin: c.kp.publicKey, config: P.config, treasury: P.treasury }).rpc(); log("share set", explorer(sig)); }
  if (cmd === "withdraw") {
    const held = BigInt((await c.connection.getTokenAccountBalance(P.treasuryVault)).value.amount); const amount = arg === "all" ? held : BigInt(Math.round(Number(arg) * 1e6));
    const sig = await c.program.methods.treasuryWithdraw(bn(amount)).accountsPartial({ admin: c.kp.publicKey, config: P.config, treasury: P.treasury, treasuryVault: P.treasuryVault, adminUsdc: getAssociatedTokenAddressSync(P.usdc, c.kp.publicKey), tokenProgram: TOKEN_PROGRAM_ID }).rpc(); log(`withdrew ${fmt(amount)} USDC`, explorer(sig));
  }
  await status();
}
main().catch((e) => { console.error(String(e?.message ?? e).slice(0, 400)); process.exit(1); });
