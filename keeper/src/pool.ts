// Treasury pool operations against the live program. The admin runs init, params and permit; a liquidity provider runs deposit and withdraw with its own key.
//   KEYPAIR=<admin wallet>  tsx src/pool.ts init 5000 8000 100        (50% of the pool per market, 80% in total, 100 USDC minimum)
//   KEYPAIR=<admin wallet>  tsx src/pool.ts permit <wallet> 1000      (allow a wallet up to 1,000 USDC at cost; add "off" to switch it off)
//   KEYPAIR=<lp wallet>     tsx src/pool.ts deposit 500   |   withdraw <shares|all>
//   KEYPAIR=<admin wallet>  tsx src/pool.ts schedule <anchor unix|now> <period hours> <window hours> <buffer hours> | schedule off
//   tsx src/pool.ts status                                             (pool, every provider's position, every funding)
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { bn, log, pdas, setup, toBig } from "./common.js";

const c = setup(); const P = pdas(c.programId); const [cmd, ...args] = process.argv.slice(2);
const usdc = (x: string | number | bigint) => BigInt(Math.round(Number(x) * 1e6));
const fmt = (x: any) => (Number(toBig(x)) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const explorer = (s: string) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;
const ata = getAssociatedTokenAddressSync(P.usdc, c.kp.publicKey);

async function status() {
  const pool: any = await c.program.account.pool.fetchNullable(P.pool); if (!pool) { log("no pool yet"); return; }
  const cash = Number((await c.connection.getTokenAccountBalance(P.poolVault)).value.amount); const shares = toBig(pool.totalShares);
  log(`pool: cash ${fmt(cash)} USDC, deployed ${fmt(pool.deployed)}, shares ${fmt(shares)}, share price ${shares ? ((cash + Number(toBig(pool.deployed))) / Number(shares)).toFixed(6) : "-"} (at cost), realised result ${fmt(pool.realisedPnl)} USDC, fundings closed ${pool.fundingsClosed}`);
  log(`limits: ${pool.maxMarketBps / 100}% of the pool per market, ${pool.maxDeployedBps / 100}% in total, minimum deposit ${fmt(pool.minDeposit)} USDC${pool.paused ? ", PAUSED" : ""}`);
  for (const lp of await c.program.account.lpPosition.all()) log(`  provider ${lp.account.wallet.toBase58().slice(0, 8)}: ${fmt(lp.account.shares)} shares, cost ${fmt(lp.account.costBasis)} USDC`);
  for (const p of await c.program.account.lpPermit.all()) log(`  allowed ${p.account.wallet.toBase58().slice(0, 8)}: ceiling ${fmt(p.account.maxDeposit)} USDC, ${p.account.active ? "active" : "off"}`);
  for (const f of await c.program.account.funding.all()) log(`  funding ${f.account.market.toBase58().slice(0, 8)}: funded ${fmt(f.account.funded)}, returned ${fmt(f.account.returned)}, ${f.account.closed ? "closed" : "open"}`);
}

async function schedule() {
  const sch: any = await c.program.account.poolSchedule.fetchNullable(P.poolSchedule);
  if (!sch || sch.periodSecs === 0) { log("schedule: none (the pool may fund markets at any time)"); return; }
  const anchor = Number(sch.anchorTs.toString()), t = Math.floor(Date.now() / 1000), phase = t >= anchor ? (t - anchor) % sch.periodSecs : -1;
  const h = (x: number) => (x / 3600).toFixed(2) + " h";
  log(`schedule: every ${h(sch.periodSecs)}, the first ${h(sch.windowSecs)} is the withdrawal window, markets must close out ${h(sch.closeBufferSecs)} before the next one`);
  if (phase < 0) log(`  starts in ${h(anchor - t)}`);
  else if (phase < sch.windowSecs) log(`  now: IN the withdrawal window, ${h(sch.windowSecs - phase)} left (nothing is funded; deposits and withdrawals open once every funding is closed)`);
  else log(`  now: funding phase; the next withdrawal window opens in ${h(sch.periodSecs - phase)}`);
}

async function main() {
  if (cmd === "status") { await status(); return schedule(); }
  if (cmd === "schedule") {
    if (args[0] === "off") { const sig = await c.program.methods.poolSetSchedule(bn(0n), 0, 0, 0).accountsPartial({ admin: c.kp.publicKey, config: P.config, schedule: P.poolSchedule, systemProgram: SystemProgram.programId }).rpc(); log("schedule removed", explorer(sig)); return; }
    if (args.length === 4) {
      const anchor = args[0] === "now" ? Math.floor(Date.now() / 1000) : Number(args[0]); const [per, win, buf] = args.slice(1).map((x) => Math.round(Number(x) * 3600));
      const sig = await c.program.methods.poolSetSchedule(bn(BigInt(anchor)), per, win, buf).accountsPartial({ admin: c.kp.publicKey, config: P.config, schedule: P.poolSchedule, systemProgram: SystemProgram.programId }).rpc(); log("schedule set", explorer(sig)); return schedule();
    }
    return schedule();
  }
  if (cmd === "faucet") {   // devnet builds only: 1,000 test USDC to the signing wallet
    const sig = await c.program.methods.faucet().accountsPartial({ user: c.kp.publicKey, config: P.config, usdcMint: P.usdc, mintAuthority: P.mintAuth, userUsdc: ata, faucetState: P.faucet(c.kp.publicKey), tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc();
    log("1,000 test USDC", explorer(sig)); return;
  }
  if (cmd === "init") {
    const [mm, md, min] = args; const sig = await c.program.methods.poolInit(Number(mm), Number(md), bn(usdc(min))).accountsPartial({ admin: c.kp.publicKey, config: P.config, pool: P.pool, poolVault: P.poolVault, usdcMint: P.usdc, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc();
    log("pool created", explorer(sig)); return;
  }
  if (cmd === "params") {
    const [mm, md, min, paused] = args; const sig = await c.program.methods.poolSetParams(Number(mm), Number(md), bn(usdc(min)), paused === "paused").accountsPartial({ admin: c.kp.publicKey, config: P.config, pool: P.pool }).rpc();
    log("limits updated", explorer(sig)); return;
  }
  if (cmd === "permit") {
    const wallet = new PublicKey(args[0]); const sig = await c.program.methods.lpPermitSet(wallet, args[2] !== "off", bn(usdc(args[1]))).accountsPartial({ admin: c.kp.publicKey, config: P.config, permit: P.permit(wallet), systemProgram: SystemProgram.programId }).rpc();
    log(`wallet ${wallet.toBase58().slice(0, 8)} ${args[2] === "off" ? "switched off" : `allowed up to ${args[1]} USDC`}`, explorer(sig)); return;
  }
  if (cmd === "deposit") {
    const amount = usdc(args[0]); const sig = await c.program.methods.poolDeposit(bn(amount)).accountsPartial({ lp: c.kp.publicKey, config: P.config, pool: P.pool, poolVault: P.poolVault, permit: P.permit(c.kp.publicKey), lpPosition: P.lp(c.kp.publicKey), lpUsdc: ata, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc();
    log(`deposited ${args[0]} USDC`, explorer(sig)); return status();
  }
  if (cmd === "withdraw") {
    const lp: any = await c.program.account.lpPosition.fetch(P.lp(c.kp.publicKey)); const shares = args[0] === "all" ? toBig(lp.shares) : usdc(args[0]);
    const sig = await c.program.methods.poolWithdraw(bn(shares)).accountsPartial({ lp: c.kp.publicKey, config: P.config, pool: P.pool, poolVault: P.poolVault, lpPosition: P.lp(c.kp.publicKey), lpUsdc: ata, tokenProgram: TOKEN_PROGRAM_ID }).rpc();
    log(`withdrew ${fmt(shares)} shares`, explorer(sig)); return status();
  }
  console.log("usage: tsx src/pool.ts status | schedule [<anchor|now> <period h> <window h> <buffer h> | off] | init <market bps> <total bps> <min USDC> | params <market bps> <total bps> <min USDC> [paused] | permit <wallet> <max USDC> [off] | faucet | deposit <USDC> | withdraw <shares|all>");
}
main().catch((e) => { console.error(String(e?.message ?? e).slice(0, 400)); process.exit(1); });
