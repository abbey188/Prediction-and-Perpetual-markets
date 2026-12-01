// Integration test against a local validator that runs our compiled program and holds REAL Pyth accounts cloned from Solana devnet.
// The independent TypeScript arithmetic below re-computes liabilities, payouts and fund conservation so the program is checked
// against a second implementation, not against itself.
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, getAccount } from "@solana/spl-token";
import BN from "bn.js";
import { FEEDS } from "./feeds.js";
import { quote as tsQuote } from "../../app/src/lib/engine/quote.js";
import { SC, check, errName, expectEq, fund, hex, loadProgram, pda, sh, sleep, summary, u64le } from "./util.js";

const RPC = process.env.RPC ?? "http://localhost:8899";
// real sponsored price accounts cloned from devnet by the validator command
const SOL_ACC = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const PYTH_ACC = new PublicKey("8vjchtMuJNY4oFQdTi8yCe6mhCaNBFaUbktT482TpLPS");
const ETH_ACC = new PublicKey("42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC"); // real, about 14 days stale on devnet
const GRID = 65;

// ------------------------------------------------ independent arithmetic
const nodePrice = (lo: bigint, hi: bigint, k: number) => lo + ((hi - lo) * BigInt(k)) / 64n;
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
function contrib(ia: number, ib: number, units: bigint, short: boolean, k: number): bigint {
  const den = BigInt(ib - ia); const j = k <= ia ? 0n : k >= ib ? den : BigInt(k - ia);
  return short ? ceilDiv(units * (den - j), den) : ceilDiv(units * j, den);
}
function payout(lo: bigint, hi: bigint, ia: number, ib: number, units: bigint, short: boolean, x: bigint): bigint {
  const a = nodePrice(lo, hi, ia), b = nodePrice(lo, hi, ib);
  let f = x <= a ? 0n : x >= b ? SC : ((x - a) * SC) / (b - a);
  if (short) f = SC - f;
  return (units * f) / SC;
}
// parse the price from raw account bytes (independent of the program's Rust parser)
function parsePrice(d: Buffer): { price: bigint; publishTime: bigint } {
  let o = 8 + 32; o += d[o] === 0 ? 2 : 1; o += 32;
  const price = d.readBigInt64LE(o); const expo = d.readInt32LE(o + 16); const publishTime = d.readBigInt64LE(o + 20);
  const shift = 12 + expo; return { price: BigInt(price) * 10n ** BigInt(shift), publishTime };
}

const cuLog: Record<string, number[]> = {};
async function cuOf(conn: Connection, name: string, sig: string) {
  const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const cu = tx?.meta?.computeUnitsConsumed ?? -1; (cuLog[name] ??= []).push(cu); return cu;
}
async function main() {
  const conn = new Connection(RPC, "confirmed");
  const admin = Keypair.generate(), alice = Keypair.generate(), bob = Keypair.generate();
  for (const k of [admin, alice, bob]) await fund(conn, k, 20);
  const program = loadProgram(conn, admin);
  const asUser = (k: Keypair) => loadProgram(conn, k);
  const config = pda([Buffer.from("config")]); const usdc = pda([Buffer.from("usdc")]); const mintAuth = pda([Buffer.from("mint_auth")]);
  const ata = (k: Keypair) => getAssociatedTokenAddressSync(usdc, k.publicKey);
  const bal = async (a: PublicKey) => (await getAccount(conn, a)).amount;
  const balOrZero = async (a: PublicKey) => { try { return await bal(a); } catch { return 0n; } };

  sh("1. initialize and faucet");
  await program.methods.initialize(admin.publicKey, 150, 300).accountsPartial({ admin: admin.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([admin]).rpc();
  let cfg: any = await (program.account as any).config.fetch(config);
  expectEq("config admin", cfg.admin.toBase58(), admin.publicKey.toBase58()); expectEq("base fee bps", cfg.baseFeeBps, 150); expectEq("next market id", cfg.nextMarketId.toString(), "0");
  check("a second initialize is refused", (await errName(program.methods.initialize(admin.publicKey, 1, 1).accountsPartial({ admin: admin.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([admin]).rpc())) !== null);
  const faucet = async (k: Keypair) => asUser(k).methods.faucet().accountsPartial({ user: k.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, userUsdc: ata(k), faucetState: pda([Buffer.from("faucet"), k.publicKey.toBuffer()]), tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([k]).rpc();
  for (const k of [admin, alice, bob]) await faucet(k);
  expectEq("alice has 1,000 test USDC", await bal(ata(alice)), 1_000_000_000n);
  expectEq("second faucet claim is refused", await errName(faucet(alice)), "FaucetCooldown");
  const minted = 3_000_000_000n;

  sh("2. create two epoch markets from the real SOL price");
  const solRaw = parsePrice((await conn.getAccountInfo(SOL_ACC))!.data);
  const params = (over: any = {}) => ({ kind: 0, kernelId: 0, feedIdA: hex(FEEDS.SOL), feedIdB: hex(FEEDS.SOL), entrySecs: new BN(100), durationSecs: new BN(150), sigma: new BN("40000000000"), smax: new BN("200000000000"),
    settleWindowSecs: 120, nSlots: 1, minSamples: 1, voidGraceSecs: 60, maxAgeSecs: 900, maxConfBps: 50, claimDeadlineSecs: 3600, longAdjBps: 0, shortAdjBps: 0, ...over });
  const marketPda = (id: number) => pda([Buffer.from("market"), u64le(id)]);
  const vaultPda = (m: PublicKey) => pda([Buffer.from("vault"), m.toBuffer()]);
  const create = (id: number, p: any, a = SOL_ACC, b = SOL_ACC, who = admin) => asUser(who).methods.createMarket(p).accountsPartial({ authority: who.publicKey, config, market: marketPda(id), vault: vaultPda(marketPda(id)), usdcMint: usdc, priceA: a, priceB: b, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([who]).rpc();
  expectEq("non-keeper cannot create markets", await errName(create(0, params(), SOL_ACC, SOL_ACC, bob)), "Unauthorized");
  expectEq("sigma of zero is refused", await errName(create(0, params({ sigma: new BN(0) }))), "BadParams");
  expectEq("unknown kernel is refused", await errName(create(0, params({ kernelId: 99 }))), "BadParams");
  expectEq("a real stale feed is refused at creation", await errName(create(0, params({ feedIdA: hex(FEEDS.ETH), feedIdB: hex(FEEDS.ETH), maxAgeSecs: 900 }), ETH_ACC, ETH_ACC)), "StaleOracle");
  expectEq("wrong feed id for the account is refused", await errName(create(0, params({ feedIdA: hex(FEEDS.ETH), feedIdB: hex(FEEDS.ETH) }), SOL_ACC, SOL_ACC)), "BadOracle");
  await cuOf(conn, "create_market", await create(0, params())); await create(1, params({ nSlots: 2, minSamples: 2, claimDeadlineSecs: 100, longAdjBps: 200, shortAdjBps: -100 }));
  const m1pk = marketPda(0), m2pk = marketPda(1), v1 = vaultPda(m1pk), v2 = vaultPda(m2pk);
  let m1: any = await (program.account as any).market.fetch(m1pk);
  const ref = BigInt(m1.refPrice.toString()); const lo = BigInt(m1.gridLo.toString()), hi = BigInt(m1.gridHi.toString());
  check("reference price equals the real cloned SOL price", Math.abs(Number(ref - solRaw.price)) <= 1_000, `ref ${Number(ref) / 1e12} real ${Number(solRaw.price) / 1e12}`);
  const half = (ref * 40_000_000_000n * 4n) / SC; expectEq("grid low = ref - 4 sd", lo, ref - half); expectEq("grid high = ref + 4 sd", hi, ref + half);
  expectEq("market 0 open", m1.state, 0); expectEq("expiry - open = 150s", (m1.expiryTs.sub(m1.openTs)).toString(), "150");
  const expiry = Number(m1.expiryTs.toString());

  sh("3. seed vaults and open positions");
  const seed = (pk: PublicKey, v: PublicKey, amt: bigint, who = admin) => asUser(who).methods.seedVault(new BN(amt.toString())).accountsPartial({ admin: who.publicKey, config, market: pk, vault: v, adminUsdc: ata(who), tokenProgram: TOKEN_PROGRAM_ID }).signers([who]).rpc();
  expectEq("non-admin cannot seed", await errName(seed(m1pk, v1, 1n, bob)), "Unauthorized");
  await seed(m1pk, v1, 600_000_000n); await seed(m2pk, v2, 300_000_000n);
  expectEq("vault 1 holds 600 USDC", await bal(v1), 600_000_000n);
  const posPda = (m: PublicKey, k: Keypair, n: number) => pda([Buffer.from("pos"), m.toBuffer(), k.publicKey.toBuffer(), u64le(n)]);
  const open = (pk: PublicKey, v: PublicKey, k: Keypair, n: number, ia: number, ib: number, units: bigint, short: boolean, maxCost = 1_000_000_000n, a = SOL_ACC) =>
    asUser(k).methods.openPosition(new BN(n), ia, ib, new BN(units.toString()), short, new BN(maxCost.toString())).accountsPartial({ user: k.publicKey, config, market: pk, vault: v, userUsdc: ata(k), position: posPda(pk, k, n), priceA: a, priceB: a, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([k]).rpc();
  // the app's TypeScript engine must charge exactly what the program charges
  const toState = (a: any) => ({ gridLo: BigInt(a.gridLo.toString()), gridHi: BigInt(a.gridHi.toString()), sigma: BigInt(a.sigma.toString()), refPrice: BigInt(a.refPrice.toString()), openTs: BigInt(a.openTs.toString()), expiryTs: BigInt(a.expiryTs.toString()), kernelId: a.kernelId, smax: BigInt(a.smax.toString()), liab: a.liab.map((x: any) => BigInt(x.toString())), longAdjBps: BigInt(a.longAdjBps), shortAdjBps: BigInt(a.shortAdjBps) });
  const openChecked = async (name: string, pk: PublicKey, v: PublicKey, k: Keypair, n: number, ia: number, ib: number, units: bigint, short: boolean) => {
    const mAcc: any = await (program.account as any).market.fetch(pk); const cfgAcc: any = await (program.account as any).config.fetch(config);
    const vb = await bal(v); const before = await bal(ata(k));
    const sig = await open(pk, v, k, n, ia, ib, units, short);
    const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); const paid = before - (await bal(ata(k)));
    const q = tsQuote(toState(mAcc), { baseFeeBps: BigInt(cfgAcc.baseFeeBps), surchargeMaxBps: BigInt(cfgAcc.surchargeMaxBps) }, solRaw.price, BigInt(tx!.blockTime!), vb, ia, ib, units, short);
    expectEq(`TypeScript quote equals the on-chain premium (${name})`, q.premium, paid);
    return sig;
  };
  const U = 100_000_000n; // 100 USDC of payout at full payoff
  const aBefore = await bal(ata(alice)), bBefore = await bal(ata(bob));
  await cuOf(conn, "open_position (first)", await openChecked("long 24-40", m1pk, v1, alice, 1, 24, 40, U, false));
  await cuOf(conn, "open_position", await openChecked("short 24-40", m1pk, v1, bob, 1, 24, 40, U, true));
  const premA = aBefore - (await bal(ata(alice))), premB = bBefore - (await bal(ata(bob)));
  console.log(`  premiums for the same 100 USDC range: long ${Number(premA) / 1e6}, short ${Number(premB) / 1e6}`);
  check("long premium is between 25% and 100% of the payout", premA >= U / 4n && premA <= U);
  check("short premium is between 25% and 100% of the payout", premB >= U / 4n && premB <= U);
  const sumFair = (Number(premA) + Number(premB)) / 1.0155; // both sides ~1.5% base fee plus a small utilisation surcharge
  check("long fair + short fair = 100 USDC (identity p + (1-p) = 1) within 0.5%", Math.abs(sumFair - Number(U)) / Number(U) < 0.005, `sum of fair premiums ${(sumFair / 1e6).toFixed(3)} USDC`);
  expectEq("vault holds seed + both premiums", await bal(v1), 600_000_000n + premA + premB);
  m1 = await (program.account as any).market.fetch(m1pk);
  let okLiab = true; for (let k = 0; k < GRID; k++) { const want = contrib(24, 40, U, false, k) + contrib(24, 40, U, true, k); if (BigInt(m1.liab[k].toString()) !== want) okLiab = false; }
  check("on-chain liability ladder equals the independent TypeScript ladder (65 nodes)", okLiab);
  const pos: any = await (program.account as any).position.fetch(posPda(m1pk, alice, 1));
  expectEq("position stores the premium paid", pos.premium.toString(), premA.toString());
  await cuOf(conn, "open_position", await openChecked("long 20-44", m1pk, v1, alice, 2, 20, 44, 50_000_000n, false)); // a second, wider long for alice
  m1 = await (program.account as any).market.fetch(m1pk);
  okLiab = true; for (let k = 0; k < GRID; k++) { const want = contrib(24, 40, U, false, k) + contrib(24, 40, U, true, k) + contrib(20, 44, 50_000_000n, false, k); if (BigInt(m1.liab[k].toString()) !== want) okLiab = false; }
  check("ladder still matches after a third position", okLiab);

  // positions whose payoff at the settlement price (= opening price, node 32) is zero or full, to exercise the edges on-chain
  await openChecked("long 32-36", m1pk, v1, alice, 3, 32, 36, 40_000_000n, false);   // range starts at the price: pays 0
  await openChecked("long 8-24", m1pk, v1, alice, 4, 8, 24, 30_000_000n, false);    // range entirely below the price: pays in full
  await openChecked("short 40-56", m1pk, v1, bob, 2, 40, 56, 30_000_000n, true);      // short of a range entirely above the price: pays in full
  m1 = await (program.account as any).market.fetch(m1pk);
  const fullBook = [[24, 40, U, false], [24, 40, U, true], [20, 44, 50_000_000n, false], [32, 36, 40_000_000n, false], [8, 24, 30_000_000n, false], [40, 56, 30_000_000n, true]] as const;
  okLiab = true; for (let k = 0; k < GRID; k++) { const want = fullBook.reduce((s, [ia, ib, u, sh_]) => s + contrib(ia as number, ib as number, u as bigint, sh_ as boolean, k), 0n); if (BigInt(m1.liab[k].toString()) !== want) okLiab = false; }
  check("ladder matches the independent ladder with six positions", okLiab);

  sh("4. rejections");
  const vaultBeforeRejections = await bal(v1);
  expectEq("range narrower than 4 steps", await errName(open(m1pk, v1, alice, 10, 24, 27, U, false)), "BadRange");
  expectEq("floor not below cap", await errName(open(m1pk, v1, alice, 11, 30, 30, U, false)), "BadRange");
  expectEq("cap beyond the grid", await errName(open(m1pk, v1, alice, 12, 30, 65, U, false)), "BadRange");
  expectEq("zero units", await errName(open(m1pk, v1, alice, 13, 24, 40, 0n, false)), "TooSmall");
  expectEq("below the 1 USDC minimum", await errName(open(m1pk, v1, alice, 21, 24, 40, 999_999n, false)), "TooSmall");
  expectEq("far out of the money (payout above 4x cost)", await errName(open(m1pk, v1, alice, 14, 58, 64, U, false)), "PayoutCap");
  expectEq("slope cap on a narrow range", await errName(open(m1pk, v1, alice, 15, 30, 34, 8_000_000_000n, false)), "SlopeCap");
  expectEq("collateral on a wide range", await errName(open(m1pk, v1, alice, 16, 8, 56, 30_000_000_000n, false, 100_000_000_000n)), "Collateral");
  expectEq("cost above the user's maximum", await errName(open(m1pk, v1, alice, 17, 24, 40, U, false, 1n)), "CostTooHigh");
  expectEq("price account for the wrong feed", await errName(open(m1pk, v1, alice, 18, 24, 40, U, false, 1_000_000_000n, PYTH_ACC)), "BadOracle");
  expectEq("non-admin cannot pause", (await errName(asUser(bob).methods.setPaused(true).accountsPartial({ admin: bob.publicKey, config }).signers([bob]).rpc())) !== null, true);
  await program.methods.setPaused(true).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
  expectEq("paused protocol refuses positions", await errName(open(m1pk, v1, alice, 19, 24, 40, U, false)), "Paused");
  await program.methods.setPaused(false).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
  expectEq("rejections moved no funds", await bal(v1), vaultBeforeRejections);
  if (process.env.STOP_AFTER === "4") process.exit(summary() ? 0 : 1);
  expectEq("claim before settlement", await errName(asUser(alice).methods.claim().accountsPartial({ user: alice.publicKey, market: m1pk, vault: v1, userUsdc: ata(alice), position: posPda(m1pk, alice, 1), owner: alice.publicKey, tokenProgram: TOKEN_PROGRAM_ID }).signers([alice]).rpc()), "NotSettled");
  const settle = (pk: PublicKey) => program.methods.settle().accountsPartial({ caller: admin.publicKey, market: pk }).signers([admin]).rpc();
  expectEq("settle before expiry", await errName(settle(m1pk)), "NotExpired");

  sh("5. a position on market 2 (void path), then wait for expiry");
  const a2Before = await bal(ata(alice));
  await openChecked("long 24-40 on market 1 (+200 bps adjustment)", m2pk, v2, alice, 1, 24, 40, U, false);
  const prem2 = a2Before - (await bal(ata(alice)));
  const b2Before = await bal(ata(bob)); await openChecked("short 24-40 on market 1 (-100 bps adjustment)", m2pk, v2, bob, 1, 24, 40, U, true); const prem2b = b2Before - (await bal(ata(bob)));
  while (Date.now() / 1000 < expiry - 3) await sleep(2000);
  while (Date.now() / 1000 < expiry + 1) await sleep(1000);
  await sleep(2500);
  expectEq("entry window is closed after the window", await errName(open(m1pk, v1, alice, 20, 24, 40, U, false)), "NotOpen");
  expectEq("settle with no samples", await errName(settle(m1pk)), "NotEnoughSamples");

  sh("6. settlement on the real price");
  const sample = (pk: PublicKey, slot = 0) => program.methods.recordSample(slot).accountsPartial({ caller: admin.publicKey, market: pk, priceA: SOL_ACC, priceB: SOL_ACC }).signers([admin]).rpc();
  await cuOf(conn, "record_sample", await sample(m1pk));
  expectEq("a slot that is already filled is refused", await errName(sample(m1pk)), "BadSample");
  expectEq("a slot index beyond the market's slots is refused", await errName(sample(m1pk, 5)), "BadSample");
  await cuOf(conn, "settle", await settle(m1pk));
  m1 = await (program.account as any).market.fetch(m1pk);
  expectEq("market 0 settled", m1.state, 1);
  expectEq("settlement price equals the real price account (one sample)", m1.settlementPrice.toString(), solRaw.price.toString());
  const x = BigInt(m1.settlementPrice.toString());
  const book = fullBook;
  const exact = book.reduce((s, [ia, ib, u, sh_]) => s + payout(lo, hi, ia as number, ib as number, u as bigint, sh_ as boolean, x), 0n);
  const owed = BigInt(m1.owed.toString());
  check("owed covers the independent payout total and exceeds it by rounding dust only", owed >= exact && owed <= exact + 8n, `owed ${owed} exact ${exact}`);
  expectEq("settle twice is refused", await errName(settle(m1pk)), "AlreadyFinal");

  sh("7. claims, conservation of funds, sweep");
  const claim = (pk: PublicKey, v: PublicKey, k: Keypair, n: number, as = k) => asUser(as).methods.claim().accountsPartial({ user: as.publicKey, market: pk, vault: v, userUsdc: ata(as), position: posPda(pk, k, n), owner: as.publicKey, tokenProgram: TOKEN_PROGRAM_ID }).signers([as]).rpc();
  const a0 = await bal(ata(alice)); await cuOf(conn, "claim", await claim(m1pk, v1, alice, 1));
  expectEq("alice's claim equals the independent payout", (await bal(ata(alice))) - a0, payout(lo, hi, 24, 40, U, false, x));
  expectEq("double claim is refused", await errName(claim(m1pk, v1, alice, 1)), "AlreadyClaimed");
  const closePos = (k: Keypair, pk: PublicKey, n: number) => asUser(k).methods.closePosition().accountsPartial({ owner: k.publicKey, position: posPda(pk, k, n) }).signers([k]).rpc();
  const sol0 = await conn.getBalance(alice.publicKey); await closePos(alice, m1pk, 1);
  check("closing a claimed position returns its rent to the owner", (await conn.getBalance(alice.publicKey)) > sol0 - 10_000 + 1_000_000);
  check("the closed position account no longer exists", (await conn.getAccountInfo(posPda(m1pk, alice, 1))) === null);
  check("an unclaimed position cannot be closed", (await errName(closePos(alice, m1pk, 2))) !== null);
  check("bob cannot claim alice's other position", (await errName(claim(m1pk, v1, alice, 2, bob))) !== null);
  const b0 = await bal(ata(bob)); await claim(m1pk, v1, bob, 1);
  expectEq("bob's claim equals the independent payout", (await bal(ata(bob))) - b0, payout(lo, hi, 24, 40, U, true, x));
  const a1 = await bal(ata(alice)); await claim(m1pk, v1, alice, 2);
  expectEq("alice's second claim equals the independent payout", (await bal(ata(alice))) - a1, payout(lo, hi, 20, 44, 50_000_000n, false, x));
  const a2 = await bal(ata(alice)); await claim(m1pk, v1, alice, 3);
  expectEq("a position that pays zero claims zero and is marked claimed", (await bal(ata(alice))) - a2, 0n);
  expectEq("claiming the zero position again is refused", await errName(claim(m1pk, v1, alice, 3)), "AlreadyClaimed");
  const a3x = await bal(ata(alice)); await claim(m1pk, v1, alice, 4);
  expectEq("a range entirely below the price pays in full", (await bal(ata(alice))) - a3x, 30_000_000n);
  const b2 = await bal(ata(bob)); await claim(m1pk, v1, bob, 2);
  expectEq("a short of a range entirely above the price pays in full", (await bal(ata(bob))) - b2, 30_000_000n);
  const adm0 = await bal(ata(admin));
  await program.methods.sweepSurplus().accountsPartial({ admin: admin.publicKey, config, market: m1pk, vault: v1, adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
  console.log(`  admin swept ${(Number(await bal(ata(admin)) - adm0) / 1e6).toFixed(6)} USDC of surplus; vault 0 now holds ${Number(await bal(v1))} micro-USDC`);
  check("vault dust after all claims and sweep is below 1 micro-USDC per position", (await bal(v1)) <= 3n);

  sh("8. void path on market 2");
  expectEq("void before the grace period", await errName(program.methods.voidMarket().accountsPartial({ caller: admin.publicKey, market: m2pk }).signers([admin]).rpc()), "NotExpired");
  await sample(m2pk, 0); // one slot filled, but this market needs two
  expectEq("settle with too few samples", await errName(settle(m2pk)), "NotEnoughSamples");
  while (Date.now() / 1000 < expiry + 62) await sleep(2000);
  await program.methods.voidMarket().accountsPartial({ caller: admin.publicKey, market: m2pk }).signers([admin]).rpc();
  const a3 = await bal(ata(alice)); await claim(m2pk, v2, alice, 1);
  expectEq("void refunds the full premium including the fee", (await bal(ata(alice))) - a3, prem2);
  const sweep = (pk: PublicKey, v: PublicKey) => program.methods.sweepSurplus().accountsPartial({ admin: admin.publicKey, config, market: pk, vault: v, adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
  const closeMarket = (pk: PublicKey, v: PublicKey, who = admin) => asUser(who).methods.closeMarket().accountsPartial({ admin: who.publicKey, config, market: pk, vault: v, tokenProgram: TOKEN_PROGRAM_ID }).signers([who]).rpc();
  await sweep(m2pk, v2);
  expectEq("a void sweep leaves exactly the unrefunded premium in the vault", await bal(v2), prem2b);
  expectEq("a market with funds in its vault cannot be closed", await errName(closeMarket(m2pk, v2)), "VaultNotEmpty");
  expectEq("non-admin cannot close a market", await errName(closeMarket(m2pk, v2, bob)), "Unauthorized");
  while (Date.now() / 1000 < expiry + 101) await sleep(2000);
  await sleep(2500);
  expectEq("claiming after the claim deadline is refused", await errName(claim(m2pk, v2, bob, 1)), "ClaimExpired");
  await sweep(m2pk, v2);
  expectEq("after the deadline the admin sweeps the forfeited premium", await bal(v2), 0n);
  const admSol0 = await conn.getBalance(admin.publicKey);
  await closeMarket(m2pk, v2);
  check("closing the market removes the market and its vault", (await conn.getAccountInfo(m2pk)) === null && (await conn.getAccountInfo(v2)) === null);
  check("closing returns the rent to the admin", (await conn.getBalance(admin.publicKey)) - admSol0 > 2_000_000, `+${((await conn.getBalance(admin.publicKey)) - admSol0) / 1e9} SOL`);
  await closeMarket(m1pk, v1);
  check("market 0 is closed too after its sweep", (await conn.getAccountInfo(m1pk)) === null);

  sh("9. conservation of funds");
  const total = (await bal(ata(admin))) + (await bal(ata(alice))) + (await bal(ata(bob))) + (await balOrZero(v1)) + (await balOrZero(v2));
  console.log(`  admin + alice + bob = ${Number(total) / 1e6} USDC (bob's forfeited premium went to the admin); minted ${Number(minted) / 1e6}; both vaults closed`);
  expectEq("every micro-USDC accounted for", total, minted);
  sh("10. compute units from transaction metadata (real runtime, Anchor, token transfers)");
  for (const [k, v] of Object.entries(cuLog)) { console.log(`  ${k.padEnd(24)} ${v.join(", ")} CU`); check(`${k} under the 200,000 default`, v.every((x) => x > 0 && x < 200_000)); }
  process.exit(summary() ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
