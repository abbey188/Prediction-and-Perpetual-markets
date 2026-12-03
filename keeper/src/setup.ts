// One-time setup after the program is deployed: initialise, fund the admin with test USDC, upload the pricing tables and define the SOL asset.
// Safe to re-run: every step checks what already exists.
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { readFileSync } from "node:fs";
import { KERNELS } from "../../app/src/lib/engine/kernels.js";
import { Ctx, PAIRS, bn, forecastSigma, log, pdas, readDeployment, setup, sleep, sym, writeDeployment, hexBytes, FEEDS } from "./common.js";

// Table ids in app/src/lib/engine/kernels.ts: per asset, 4h then 24h then 3d.
const FIRST_ID: Record<string, number> = { SOL: 4, BTC: 7, ETH: 10, DOGE: 13 };
const ASSETS_TO_SETUP = (process.env.ASSETS ?? "SOL").split(",").map((s) => s.trim()).filter(Boolean).filter((a) => !PAIRS[a]);
const PAIRS_TO_SETUP = (process.env.PAIR_ASSETS ?? "").split(",").map((s) => s.trim()).filter((a) => PAIRS[a]);
const KERNEL_IDS: Record<string, number> = {
  ...Object.fromEntries(ASSETS_TO_SETUP.flatMap((a) => [[`${a}_4H`, FIRST_ID[a]], [`${a}_24H`, FIRST_ID[a] + 1], [`${a}_3D`, FIRST_ID[a] + 2]])),
  ...Object.fromEntries(PAIRS_TO_SETUP.flatMap((a) => [[`${a}_4H`, PAIRS[a].first], [`${a}_24H`, PAIRS[a].first + 1]])),   // pair tables: 4h and 24h only; 3 day pair markets stay off
};
const KSIZE = 8 + 16472;

async function retry<T>(f: () => Promise<T>, tries = 5): Promise<T> {
  for (let i = 0; ; i++) { try { return await f(); } catch (e: any) { if (i >= tries - 1 || !/429|timed out|blockhash|fetch failed|Too Many/i.test(String(e?.message ?? e))) throw e; await sleep(1500 * (i + 1)); } }
}
function fitStats(tableName: string) {
  // pair tables are listed in the data file as ETH_BTC_4H while the on-chain asset symbol is ETHBTC
  const [sym0, hz] = tableName.split("_"); const name = PAIRS[sym0] ? `${PAIRS[sym0].a}_${PAIRS[sym0].b}_${hz}` : tableName;
  const src = readFileSync(new URL("../../programs/wickless/tests/kernel_data.rs", import.meta.url), "utf8");
  const m = new RegExp(`// ${name}: (\\d+) samples, std ([\\d.]+), kurtosis ([\\d.]+)`).exec(src)!;
  return { samples: Number(m[1]), stdMilli: Math.round(Number(m[2]) * 1000), kurtMilli: Math.round(Number(m[3]) * 1000) };
}

// The horizon a table was fitted for, from its name (SOL_4H, SOL_24H, SOL_3D). Not endsWith("4H"): "24H" ends with it too.
const tableHours = (name: string) => name.endsWith("_4H") ? 4 : name.endsWith("_24H") ? 24 : 72;

async function main() {
  const c: Ctx = setup(); const { program, connection, kp } = c; const P = pdas(c.programId);
  const spent0 = await connection.getBalance(kp.publicKey);
  log("admin", kp.publicKey.toBase58(), "balance", spent0 / 1e9, "SOL; program", c.programId.toBase58());
  const dep = readDeployment();

  // 1. initialise
  if (!(await connection.getAccountInfo(P.config))) {
    const sig = await retry(() => program.methods.initialize(kp.publicKey, 150, 300, 90, 50, 1800, 604800)
      .accountsPartial({ admin: kp.publicKey, config: P.config, usdcMint: P.usdc, mintAuthority: P.mintAuth, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, program: c.programId, programData: PublicKey.findProgramAddressSync([c.programId.toBytes()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0] }).rpc());
    log("initialised", sig);
  } else log("already initialised");

  // 2. test USDC for the admin (funds market vaults)
  const ata = getAssociatedTokenAddressSync(P.usdc, kp.publicKey);
  if (!(await connection.getAccountInfo(ata))) await retry(() => c.provider.sendAndConfirm(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, ata, kp.publicKey, P.usdc))));
  const bal = Number((await connection.getTokenAccountBalance(ata)).value.amount);
  if (bal < 50_000_000_000) { const sig = await retry(() => program.methods.adminMint(bn(200_000_000_000)).accountsPartial({ admin: kp.publicKey, config: P.config, usdcMint: P.usdc, mintAuthority: P.mintAuth, adminUsdc: ata, tokenProgram: TOKEN_PROGRAM_ID }).rpc()); log("minted 200,000 test USDC to the admin", sig); }

  // 3. pricing tables: written in chunks, then validated and frozen by the program
  const rent = await connection.getMinimumBalanceForRentExemption(KSIZE);
  for (const [name, id] of Object.entries(KERNEL_IDS)) {
    if (dep.kernels[name] && (await connection.getAccountInfo(new PublicKey(dep.kernels[name])))) { log("table", name, "exists", dep.kernels[name]); continue; }
    const kp2 = Keypair.generate(); const asset = name.split("_")[0]; const hours = tableHours(name);
    await retry(() => program.methods.initKernel(sym(asset), hours).accountsPartial({ admin: kp.publicKey, config: P.config, kernel: kp2.publicKey })
      .preInstructions([SystemProgram.createAccount({ fromPubkey: kp.publicKey, newAccountPubkey: kp2.publicKey, lamports: rent, space: KSIZE, programId: c.programId })]).signers([kp2]).rpc());
    const t = KERNELS[id];
    for (let o = 0; o < 2049; o += 100) await retry(() => program.methods.writeKernel(o, t.slice(o, Math.min(o + 100, 2049)).map((v) => bn(v))).accountsPartial({ admin: kp.publicKey, config: P.config, kernel: kp2.publicKey }).rpc());
    const st = fitStats(name);
    const sig = await retry(() => program.methods.finalizeKernel(bn(st.samples), st.stdMilli, st.kurtMilli, bn(Math.floor(Date.now() / 1000))).accountsPartial({ admin: kp.publicKey, config: P.config, kernel: kp2.publicKey }).rpc());
    dep.kernels[name] = kp2.publicKey.toBase58(); writeDeployment(dep); log("table", name, "finalised", kp2.publicKey.toBase58(), sig);
  }

  // 4. each asset: four epochs. Epoch 1 is a 30-minute test epoch on the 4h table so the whole lifecycle can be exercised live in under an hour.
  // The keeper may only propose a volatility between half and double its own forecast, so a bad value cannot open a market.
  for (const asset of ASSETS_TO_SETUP) {
    const mk = async (kernel: string, hours: number, duration: number, entry: number) => {
      const f = await forecastSigma(asset, hours);
      return { enabled: true, kernel: new PublicKey(dep.kernels[kernel]), horizonHours: tableHours(kernel), durationSecs: duration, entrySecs: entry,
        settleWindowSecs: 600, nSlots: 5, minSamples: 3, longAdjBps: 0, shortAdjBps: 0, sigmaMin: bn(Math.round(f * 0.5 * 1e12)), sigmaMax: bn(Math.round(f * 2 * 1e12)), smax: bn(200_000_000_000) };
    };
    const epochs = [await mk(`${asset}_4H`, 4, 14400, 10800), await mk(`${asset}_4H`, 0.5, 1800, 1200), await mk(`${asset}_24H`, 24, 86400, 64800), await mk(`${asset}_3D`, 72, 259200, 194400)];
    const sig = await retry(() => program.methods.setAsset(sym(asset), 0, hexBytes(FEEDS[asset]), hexBytes(FEEDS[asset]), epochs).accountsPartial({ admin: kp.publicKey, config: P.config, asset: P.asset(asset), systemProgram: SystemProgram.programId }).rpc());
    log(asset, "asset defined", sig);
    for (const [i, d] of [14400, 1800, 86400, 259200].entries()) dep.epochs[`${asset}:${i}`] = d;
  }
  // pair assets: a ratio of two feeds, 4h and 24h tables, the 30-minute test epoch on the 4h table, no 3 day epoch
  for (const asset of PAIRS_TO_SETUP) {
    const pr = PAIRS[asset];
    const mk = async (kernel: string, hours: number, duration: number, entry: number) => { const f = await forecastSigma(asset, hours);
      return { enabled: true, kernel: new PublicKey(dep.kernels[kernel]), horizonHours: tableHours(kernel), durationSecs: duration, entrySecs: entry, settleWindowSecs: 600, nSlots: 5, minSamples: 3, longAdjBps: 0, shortAdjBps: 0, sigmaMin: bn(Math.round(f * 0.5 * 1e12)), sigmaMax: bn(Math.round(f * 2 * 1e12)), smax: bn(200_000_000_000) }; };
    const off = { enabled: false, kernel: PublicKey.default, horizonHours: 0, durationSecs: 0, entrySecs: 0, settleWindowSecs: 0, nSlots: 0, minSamples: 0, longAdjBps: 0, shortAdjBps: 0, sigmaMin: bn(0), sigmaMax: bn(0), smax: bn(0) };
    const epochs = [await mk(`${asset}_4H`, 4, 14400, 10800), await mk(`${asset}_4H`, 0.5, 1800, 1200), await mk(`${asset}_24H`, 24, 86400, 64800), off];
    const sig = await retry(() => program.methods.setAsset(sym(asset), 1, hexBytes(FEEDS[pr.a]), hexBytes(FEEDS[pr.b]), epochs).accountsPartial({ admin: kp.publicKey, config: P.config, asset: P.asset(asset), systemProgram: SystemProgram.programId }).rpc());
    log(asset, "pair asset defined", sig); for (const [i, d] of [14400, 1800, 86400].entries()) dep.epochs[`${asset}:${i}`] = d;
  }
  writeDeployment(dep);
  const spent1 = await connection.getBalance(kp.publicKey);
  log(`setup done. SOL used by this run: ${((spent0 - spent1) / 1e9).toFixed(4)}; balance ${(spent1 / 1e9).toFixed(4)}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
