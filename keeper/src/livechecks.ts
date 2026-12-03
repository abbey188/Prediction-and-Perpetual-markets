// Live refusals on the deployed program (devnet): the rules that must hold, each tried for real and expected to fail with a named error.
//   KEYPAIR=<admin wallet> tsx src/livechecks.ts
import { readFileSync } from "node:fs";
import { Keypair, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { FEEDS, bn, log, pdas, setup, sym, toBig } from "./common.js";

const c = setup(); const P = pdas(c.programId); const U = 1_000_000n;
const trader = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(new URL("../state/trader.json", import.meta.url), "utf8")).secret));
const asTrader = setup(trader);
let ok = 0, bad = 0;
async function refused(name: string, want: string, p: Promise<unknown>) {
  try { await p; bad++; log("FAIL (succeeded)", name); } catch (e: any) {
    const code = e?.error?.errorCode?.code ?? (/Error Code: (\w+)/.exec(String(e?.message ?? e)) ?? [])[1] ?? String(e?.message ?? e).slice(0, 80);
    if (code === want) { ok++; log("PASS", name, "->", code); } else { bad++; log("FAIL", name, "want", want, "got", code); }
  }
}
const markets: any[] = (await c.program.account.market.all()).filter((m: any) => m.account.state === 0);
const fundings = new Set((await c.program.account.funding.all()).map((f: any) => f.account.market.toBase58()));
const poolMarket = markets.find((m: any) => fundings.has(m.publicKey.toBase58()));
if (!poolMarket) throw new Error("no open pool-funded market to test against");
const pm = poolMarket.publicKey; const ata = getAssociatedTokenAddressSync(P.usdc, c.kp.publicKey);

// the settlement window may not overlap the entry window (the hardening deployed in this upgrade)
const off = { enabled: false, kernel: SystemProgram.programId, horizonHours: 0, durationSecs: 0, entrySecs: 0, settleWindowSecs: 0, nSlots: 0, minSamples: 0, longAdjBps: 0, shortAdjBps: 0, sigmaMin: bn(0), sigmaMax: bn(0), smax: bn(0) };
const kernel = (await c.program.account.assetConfig.fetch(P.asset("SOL"))).epochs[1].kernel;
const overlap = { enabled: true, kernel, horizonHours: 4, durationSecs: 14400, entrySecs: 10800, settleWindowSecs: 7200, nSlots: 5, minSamples: 3, longAdjBps: 0, shortAdjBps: 0, sigmaMin: bn(1000000000), sigmaMax: bn(100000000000), smax: bn(200000000000) };
await refused("an epoch whose entry and settlement windows overlap is refused", "BadParams", c.program.methods.setAsset(sym("OVERLAP"), 0, Array.from(Buffer.from(FEEDS.SOL, "hex")), Array.from(Buffer.from(FEEDS.SOL, "hex")), [overlap, off, off, off]).accountsPartial({ admin: c.kp.publicKey, config: P.config, asset: P.asset("OVERLAP"), systemProgram: SystemProgram.programId }).rpc());

// the pool
await refused("the admin cannot seed a pool market", "PoolFunded", c.program.methods.seedVault(bn(U)).accountsPartial({ admin: c.kp.publicKey, config: P.config, market: pm, vault: P.vault(pm), adminUsdc: ata, funding: P.funding(pm), tokenProgram: TOKEN_PROGRAM_ID }).rpc());
await refused("a market may not take more than the per-market limit", "CapExceeded", c.program.methods.poolFundMarket(bn(301n * U)).accountsPartial({ keeper: c.kp.publicKey, config: P.config, pool: P.pool, poolVault: P.poolVault, market: pm, marketVault: P.vault(pm), funding: P.funding(pm), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc());
await refused("a wallet that is neither keeper nor admin cannot fund a market", "Unauthorized", asTrader.program.methods.poolFundMarket(bn(U)).accountsPartial({ keeper: trader.publicKey, config: P.config, pool: P.pool, poolVault: P.poolVault, market: pm, marketVault: P.vault(pm), funding: P.funding(pm), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc());
const lpA = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.LP_A!, "utf8")))); const a = setup(lpA);
await refused("a deposit while capital is deployed is refused", "PoolLocked", a.program.methods.poolDeposit(bn(100n * U)).accountsPartial({ lp: lpA.publicKey, config: P.config, pool: P.pool, poolVault: P.poolVault, permit: P.permit(lpA.publicKey), lpPosition: P.lp(lpA.publicKey), lpUsdc: getAssociatedTokenAddressSync(P.usdc, lpA.publicKey), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc());
await refused("a withdrawal while capital is deployed is refused", "PoolLocked", a.program.methods.poolWithdraw(bn(10n * U)).accountsPartial({ lp: lpA.publicKey, config: P.config, pool: P.pool, poolVault: P.poolVault, lpPosition: P.lp(lpA.publicKey), lpUsdc: getAssociatedTokenAddressSync(P.usdc, lpA.publicKey), tokenProgram: TOKEN_PROGRAM_ID }).rpc());
await refused("a wallet that was never allowed cannot deposit", "AccountNotInitialized", asTrader.program.methods.poolDeposit(bn(100n * U)).accountsPartial({ lp: trader.publicKey, config: P.config, pool: P.pool, poolVault: P.poolVault, permit: P.permit(trader.publicKey), lpPosition: P.lp(trader.publicKey), lpUsdc: getAssociatedTokenAddressSync(P.usdc, trader.publicKey), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc());
await refused("only the admin can change the pool's limits", "Unauthorized", asTrader.program.methods.poolSetParams(5000, 8000, bn(100n * U), false).accountsPartial({ admin: trader.publicKey, config: P.config, pool: P.pool }).rpc());
log(`${ok} refusals as expected, ${bad} not`); process.exit(bad ? 1 : 0);
