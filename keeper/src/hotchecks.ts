// What the hot keeper key must NOT be able to do, tried for real on devnet with that key. Each must fail with the named error.
//   KEYPAIR=<hot keeper key file> tsx src/hotchecks.ts
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Transaction } from "@solana/web3.js";
import { FEEDS, bn, log, pdas, setup, sym } from "./common.js";

const c = setup(); const P = pdas(c.programId); const U = 1_000_000n; const me = c.kp.publicKey;
const cfg: any = await c.program.account.config.fetch(P.config);
if (!cfg.keeper.equals(me)) throw new Error("this key is not the program's keeper; nothing to test");
if (cfg.admin.equals(me)) throw new Error("this key is also the admin; use a separate hot key");
let ok = 0, bad = 0;
async function refused(name: string, want: string, p: Promise<unknown>) {
  try { await p; bad++; log("FAIL (succeeded)", name); } catch (e: any) {
    const code = e?.error?.errorCode?.code ?? (/Error Code: (\w+)/.exec(String(e?.message ?? e)) ?? [])[1] ?? String(e?.message ?? e).slice(0, 80);
    if (code === want) { ok++; log("PASS", name, "->", code); } else { bad++; log("FAIL", name, "want", want, "got", code); }
  }
}
const markets: any[] = await c.program.account.market.all();
const finished = markets.filter((m) => m.account.state !== 0).sort((a, b) => Number(b.account.id) - Number(a.account.id))[0];
const fundings: any[] = await c.program.account.funding.all();
const poolMarket = markets.find((m) => m.account.state === 0 && fundings.some((f) => f.account.market.equals(m.publicKey) && !f.account.closed))!;
const ata = getAssociatedTokenAddressSync(P.usdc, me); const other = Keypair.generate().publicKey;
// a token account of its own, so the refusals below come from the rules and not from a missing account
await c.provider.sendAndConfirm(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(me, ata, me, P.usdc)));
await refused("the keeper cannot change fees", "Unauthorized", c.program.methods.setFees(150, 300, 0).accountsPartial({ admin: me, config: P.config }).rpc());
await refused("the keeper cannot pause the program", "Unauthorized", c.program.methods.setPaused(true).accountsPartial({ admin: me, config: P.config }).rpc());
await refused("the keeper cannot replace the keeper", "Unauthorized", c.program.methods.setKeeper(other).accountsPartial({ admin: me, config: P.config }).rpc());
await refused("the keeper cannot hand over the admin role", "Unauthorized", c.program.methods.transferAdmin().accountsPartial({ admin: me, newAdmin: me, config: P.config }).rpc());
await refused("the keeper cannot sweep a finished market", "Unauthorized", c.program.methods.sweepSurplus().accountsPartial({ admin: me, config: P.config, market: finished.publicKey, vault: P.vault(finished.publicKey), adminUsdc: ata, funding: P.funding(finished.publicKey), tokenProgram: TOKEN_PROGRAM_ID }).rpc());
await refused("the keeper cannot close a market", "Unauthorized", c.program.methods.closeMarket().accountsPartial({ admin: me, config: P.config, market: finished.publicKey, vault: P.vault(finished.publicKey), tokenProgram: TOKEN_PROGRAM_ID }).rpc());
await refused("the keeper cannot define or change an asset", "Unauthorized", c.program.methods.setAsset(sym("EVIL"), 0, Array.from(Buffer.from(FEEDS.SOL, "hex")), Array.from(Buffer.from(FEEDS.SOL, "hex")), Array(4).fill({ enabled: false, kernel: SystemProgram.programId, horizonHours: 0, durationSecs: 0, entrySecs: 0, settleWindowSecs: 0, nSlots: 0, minSamples: 0, longAdjBps: 0, shortAdjBps: 0, sigmaMin: bn(0), sigmaMax: bn(0), smax: bn(0) })).accountsPartial({ admin: me, config: P.config, asset: P.asset("EVIL"), systemProgram: SystemProgram.programId }).rpc());
await refused("the keeper cannot change the pool's limits", "Unauthorized", c.program.methods.poolSetParams(10000, 10000, bn(U), false).accountsPartial({ admin: me, config: P.config, pool: P.pool }).rpc());
await refused("the keeper cannot change the protocol parameters (latency charge, freshness window, exit)", "Unauthorized", c.program.methods.setProtocolParams(0, 0, 0, false).accountsPartial({ admin: me, config: P.config, params: P.params, systemProgram: SystemProgram.programId }).rpc());
await refused("the keeper cannot change the pool's funding schedule", "Unauthorized", c.program.methods.poolSetSchedule(bn(0n), 0, 0, 0).accountsPartial({ admin: me, config: P.config, schedule: P.poolSchedule, systemProgram: SystemProgram.programId }).rpc());
await refused("the keeper cannot create the treasury or change its share", "Unauthorized", c.program.methods.treasurySetShare(5000).accountsPartial({ admin: me, config: P.config, treasury: P.treasury }).rpc());
await refused("the keeper cannot take money out of the treasury", "Unauthorized", c.program.methods.treasuryWithdraw(bn(1n)).accountsPartial({ admin: me, config: P.config, treasury: P.treasury, treasuryVault: P.treasuryVault, adminUsdc: ata, tokenProgram: TOKEN_PROGRAM_ID }).rpc());
await refused("the keeper cannot allow itself as a liquidity provider", "Unauthorized", c.program.methods.lpPermitSet(me, true, bn(1_000_000n * U)).accountsPartial({ admin: me, config: P.config, permit: P.permit(me), systemProgram: SystemProgram.programId }).rpc());
await refused("the keeper cannot deposit into the pool without being allowed", "AccountNotInitialized", c.program.methods.poolDeposit(bn(100n * U)).accountsPartial({ lp: me, config: P.config, pool: P.pool, poolVault: P.poolVault, permit: P.permit(me), lpPosition: P.lp(me), lpUsdc: ata, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc());
await refused("the keeper cannot withdraw from the pool (it holds no shares)", "AccountNotInitialized", c.program.methods.poolWithdraw(bn(U)).accountsPartial({ lp: me, config: P.config, pool: P.pool, poolVault: P.poolVault, lpPosition: P.lp(me), lpUsdc: ata, tokenProgram: TOKEN_PROGRAM_ID }).rpc());
await refused("the keeper cannot fund a market past the per-market limit", "CapExceeded", c.program.methods.poolFundMarket(bn(500n * U)).accountsPartial({ keeper: me, config: P.config, pool: P.pool, poolVault: P.poolVault, market: poolMarket.publicKey, marketVault: P.vault(poolMarket.publicKey), funding: P.funding(poolMarket.publicKey), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc());
await refused("the keeper cannot seed a vault from its own wallet (that is the admin's)", "Unauthorized", c.program.methods.seedVault(bn(U)).accountsPartial({ admin: me, config: P.config, market: poolMarket.publicKey, vault: P.vault(poolMarket.publicKey), adminUsdc: ata, funding: P.funding(poolMarket.publicKey), tokenProgram: TOKEN_PROGRAM_ID }).rpc());
log(`${ok} refusals as expected, ${bad} not (hot key ${me.toBase58().slice(0, 8)}, admin ${cfg.admin.toBase58().slice(0, 8)})`); process.exit(bad ? 1 : 0);
