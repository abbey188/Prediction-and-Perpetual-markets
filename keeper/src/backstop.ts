// Live proof that an exit the vault cannot cover is paid anyway, by a top-up from the pool: open the book the local regression uses (a short 24-38 of 4 USDC
// and a long 30-38 of 8.6 USDC) on a small pool-funded market, then sell the short back. Run `SEED_USDC=4 POOL=1 KEEP=SOL:1 tsx src/tick.ts` first (hot key),
// so that the newest 30-minute market holds 4 USDC from the pool.   KEYPAIR=<admin wallet> tsx src/backstop.ts
import { ComputeBudgetProgram, Keypair, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { existsSync, readFileSync } from "node:fs";
import { pushFresh } from "./keeper.js";
import { bn, log, now, pdas, setup, toBig } from "./common.js";
const TRADER_FILE = new URL("../state/trader.json", import.meta.url).pathname;
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const hex = (b: number[]) => Buffer.from(b).toString("hex");
async function main() {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(TRADER_FILE, "utf8")).secret)); const c = setup(kp); const P = pdas(c.programId); void existsSync; void SystemProgram;
  const ata = getAssociatedTokenAddressSync(P.usdc, kp.publicKey); const CU = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
  const mk = (await c.program.account.market.all()).filter((m: any) => m.account.state === 0 && Number(m.account.expiryTs) - Number(m.account.openTs) === 1800 && Number(m.account.entryCloseTs) > now() + 60).sort((a: any, b: any) => Number(b.account.id) - Number(a.account.id))[0];
  if (!mk) throw new Error("no open 30 minute market"); const m = mk.account; const vault = P.vault(mk.publicKey);
  const bal = async (a: any) => BigInt((await c.connection.getTokenAccountBalance(a)).value.amount);
  log(`market ${toBig(m.id)}: vault ${Number(await bal(vault)) / 1e6} USDC`);
  const feeds = [hex(m.feedIdA)]; const price = c.receiver.getPriceFeedAccountAddress(0, feeds[0]);
  const open = async (n: number, ia: number, ib: number, units: bigint, short: boolean) => {
    await pushFresh(c, feeds).catch(() => {});
    const nonce = 700_000_000 + n; const sig = await c.program.methods.openPosition(bn(nonce), ia, ib, bn(units), short, bn(units)).accountsPartial({ user: kp.publicKey, config: P.config, market: mk.publicKey, vault, userUsdc: ata, position: P.position(mk.publicKey, kp.publicKey, nonce), kernel: m.kernel, priceA: price, priceB: price, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).preInstructions([CU]).rpc();
    log(`opened ${short ? "short" : "long"} ${ia}-${ib}, ${Number(units) / 1e6} USDC of payout`, explorer(sig)); return nonce;
  };
  const nShort = await open(1, 24, 38, 4_000_000n, true); await open(2, 30, 38, 8_600_000n, false);
  const f0: any = await c.program.account.funding.fetch(P.funding(mk.publicKey)); const pool0: any = await c.program.account.pool.fetch(P.pool); const v0 = await bal(vault); const u0 = await bal(ata);
  await pushFresh(c, feeds).catch(() => {});
  const sig = await c.program.methods.exitPosition().accountsPartial({ user: kp.publicKey, config: P.config, market: mk.publicKey, kernel: m.kernel, vault, userUsdc: ata, position: P.position(mk.publicKey, kp.publicKey, nShort), priceA: price, priceB: price, tokenProgram: TOKEN_PROGRAM_ID }).preInstructions([CU]).rpc();
  const f1: any = await c.program.account.funding.fetch(P.funding(mk.publicKey)); const pool1: any = await c.program.account.pool.fetch(P.pool);
  log(`sold the short back for ${Number((await bal(ata)) - u0) / 1e6} USDC`, explorer(sig));
  log(`the pool topped the vault up by ${Number(toBig(f1.funded) - toBig(f0.funded)) / 1e6} USDC (pool deployed ${Number(toBig(pool0.deployed)) / 1e6} -> ${Number(toBig(pool1.deployed)) / 1e6}); the vault held ${Number(v0) / 1e6} before the exit and ${Number(await bal(vault)) / 1e6} after`);
}
main().catch((e) => { console.error(e); process.exit(1); });
