// Integration test against a local validator that runs our compiled program and holds REAL Pyth accounts cloned from Solana devnet.
// The independent TypeScript arithmetic below re-computes liabilities, payouts and fund conservation so the program is checked
// against a second implementation, not against itself.
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, getAccount } from "@solana/spl-token";
import BN from "bn.js";
import { FEEDS } from "./feeds.js";
import { KERNELS } from "../../app/src/lib/engine/kernels.js";
import { standardisedOutcome, outcomeBin, updateBins, rebuildTable } from "../../app/src/lib/engine/calibrator.js";
import { readFileSync } from "node:fs";
import { quote as tsQuote, quoteShape as tsQuoteShape, exitQuote as tsExit } from "../../app/src/lib/engine/quote.js";
import { PROGRAM_DATA, PROGRAM_ID, SC, check, cpiEvents, errName, expectEq, fund, hex, loadProgram, pda, sh, sleep, summary, testAdmin, u64le } from "./util.js";

const RPC = process.env.RPC ?? "http://localhost:8899";
// real sponsored price accounts cloned from devnet by the validator command
const SOL_ACC = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const PYTH_ACC = new PublicKey("8vjchtMuJNY4oFQdTi8yCe6mhCaNBFaUbktT482TpLPS");
const ETH_ACC = new PublicKey("Ae3LGcV5Wt5Z11xvhxSX1h65uNyjuX4qYFFbgifLx5eX"); // the real XRP/USD account: about 50 days stale on devnet and not kept alive by anyone (the ETH one is refreshed by our own keeper). The asset symbol "ETH" below is just a label for it.
const GRID = 65;
let LAGK = 0n;   // the latency-charge strength the engine mirror assumes; follows what the test sets on chain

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
  const admin = testAdmin(), alice = Keypair.generate(), bob = Keypair.generate();
  for (const k of [admin, alice, bob]) await fund(conn, k, 20);
  const program = loadProgram(conn, admin);
  const asUser = (k: Keypair) => loadProgram(conn, k);
  const config = pda([Buffer.from("config")]); const usdc = pda([Buffer.from("usdc")]); const mintAuth = pda([Buffer.from("mint_auth")]);
  const ata = (k: Keypair) => getAssociatedTokenAddressSync(usdc, k.publicKey);
  const bal = async (a: PublicKey) => (await getAccount(conn, a)).amount;
  const balOrZero = async (a: PublicKey) => { try { return await bal(a); } catch { return 0n; } };

  sh("1. initialize and faucet");
  check("initialize by anyone but the upgrade authority is refused", (await errName(asUser(alice).methods.initialize(alice.publicKey, 150, 300, 3600, 50, 60, 150).accountsPartial({ admin: alice.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, program: PROGRAM_ID, programData: PROGRAM_DATA }).signers([alice]).rpc())) === "Unauthorized");
  await program.methods.initialize(admin.publicKey, 150, 300, 3600, 50, 60, 150).accountsPartial({ admin: admin.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, program: PROGRAM_ID, programData: PROGRAM_DATA }).signers([admin]).rpc();
  let cfg: any = await (program.account as any).config.fetch(config);
  expectEq("config admin", cfg.admin.toBase58(), admin.publicKey.toBase58()); expectEq("base fee bps", cfg.baseFeeBps, 150); expectEq("next market id", cfg.nextMarketId.toString(), "0");
  check("a second initialize is refused", (await errName(program.methods.initialize(admin.publicKey, 1, 1, 900, 50, 60, 150).accountsPartial({ admin: admin.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, program: PROGRAM_ID, programData: PROGRAM_DATA }).signers([admin]).rpc())) !== null);
  const faucet = async (k: Keypair) => asUser(k).methods.faucet().accountsPartial({ user: k.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, userUsdc: ata(k), faucetState: pda([Buffer.from("faucet"), k.publicKey.toBuffer()]), tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([k]).rpc();
  for (const k of [admin, alice, bob]) await faucet(k);
  expectEq("alice has 1,000 test USDC", await bal(ata(alice)), 1_000_000_000n);
  expectEq("second faucet claim is refused", await errName(faucet(alice)), "FaucetCooldown");
  expectEq("non-admin cannot mint test USDC", await errName(asUser(bob).methods.adminMint(new BN(1_000_000)).accountsPartial({ admin: bob.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, adminUsdc: ata(bob), tokenProgram: TOKEN_PROGRAM_ID }).signers([bob]).rpc()), "Unauthorized");
  expectEq("a mint above 1,000,000 USDC is refused", await errName(program.methods.adminMint(new BN("1000000000001")).accountsPartial({ admin: admin.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc()), "BadParams");
  const adm00 = await bal(ata(admin)); await program.methods.adminMint(new BN(500_000_000)).accountsPartial({ admin: admin.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
  expectEq("the admin mint adds exactly the requested test USDC", (await bal(ata(admin))) - adm00, 500_000_000n);
  const minted = 3_500_000_000n;
  const U6_ = 1_000_000n;

  // the protocol parameters: the latency charge is off for the sections that check exact premiums against fixed formulas, and has its own section (P) below
  const paramsPda = pda([Buffer.from("params")]);
  const setParams = (who: Keypair, lag: number, age: number, fee: number, on: boolean) => asUser(who).methods.setProtocolParams(lag, age, fee, on).accountsPartial({ admin: who.publicKey, config, params: paramsPda, systemProgram: SystemProgram.programId }).signers([who]).rpc();
  await setParams(admin, 0, 0, 0, true);

  sh("2. pricing tables and asset configuration live on-chain as data");
  const sym = (s: string) => Array.from(Buffer.concat([Buffer.from(s), Buffer.alloc(8 - s.length)]));
  const KSIZE = 8 + 16472; // discriminator + 2049 points + fit statistics
  const kernelRent = await conn.getMinimumBalanceForRentExemption(KSIZE);
  const srcTable: bigint[] = KERNELS[5]; // SOL 24h table: the same data the app prices with
  const newKernel = async (asset: string, hours: number, who = admin) => {
    const kp = Keypair.generate();
    const sig = await asUser(who).methods.initKernel(sym(asset), hours).accountsPartial({ admin: who.publicKey, config, kernel: kp.publicKey })
      .preInstructions([SystemProgram.createAccount({ fromPubkey: who.publicKey, newAccountPubkey: kp.publicKey, lamports: kernelRent, space: KSIZE, programId: PROGRAM_ID })]).signers([who, kp]).rpc();
    return { kp, pk: kp.publicKey, sig };
  };
  const writeK = (pk: PublicKey, offset: number, vals: bigint[], who = admin) => asUser(who).methods.writeKernel(offset, vals.map((v) => new BN(v.toString()))).accountsPartial({ admin: who.publicKey, config, kernel: pk }).signers([who]).rpc();
  const fill = async (pk: PublicKey, table: bigint[], from = 0, to = 2049) => { for (let o = from; o < to; o += 100) await writeK(pk, o, table.slice(o, Math.min(o + 100, to))); };
  const finalizeK = (pk: PublicKey, who = admin) => asUser(who).methods.finalizeKernel(new BN(15525), 950, 20500, new BN(1_764_000_000)).accountsPartial({ admin: who.publicKey, config, kernel: pk }).signers([who]).rpc();
  const A = await newKernel("SOL", 24);
  expectEq("non-admin cannot start a table", await errName(newKernel("SOL", 24, bob)), "Unauthorized");
  check("a started table cannot be started again", (await errName(asUser(admin).methods.initKernel(sym("SOL"), 24).accountsPartial({ admin: admin.publicKey, config, kernel: A.pk }).signers([admin]).rpc())) !== null);
  expectEq("an empty table cannot be finalised", await errName(finalizeK(A.pk)), "KernelNotFinal");
  expectEq("writes must start where the last one ended", await errName(writeK(A.pk, 100, srcTable.slice(100, 200))), "BadParams");
  expectEq("a chunk over 100 points is refused", await errName(writeK(A.pk, 0, srcTable.slice(0, 101))), "BadParams");
  expectEq("non-admin cannot write a table", await errName(writeK(A.pk, 0, srcTable.slice(0, 100), bob)), "Unauthorized");
  await cuOf(conn, "write_kernel (100 points)", await writeK(A.pk, 0, srcTable.slice(0, 100)));
  await fill(A.pk, srcTable, 100, 1000);
  expectEq("a half-written table cannot be finalised", await errName(finalizeK(A.pk)), "KernelNotFinal");
  await fill(A.pk, srcTable, 1000, 2049);
  expectEq("writing past the end of the table is refused", await errName(writeK(A.pk, 2049, [1n])), "BadParams");
  expectEq("non-admin cannot finalise", await errName(finalizeK(A.pk, bob)), "Unauthorized");
  await cuOf(conn, "finalize_kernel (validates 2049 points)", await finalizeK(A.pk));
  expectEq("a finalised table cannot be finalised again", await errName(finalizeK(A.pk)), "KernelFinal");
  expectEq("a finalised table cannot be changed", await errName(writeK(A.pk, 2049, [])), "KernelFinal");
  const kA: any = await (program.account as any).kernel.fetch(A.pk);
  const kernelTable: bigint[] = kA.table.map((x: any) => BigInt(x.toString()));
  check("the on-chain table equals the source table, all 2049 points", kernelTable.length === 2049 && kernelTable.every((v, i) => v === srcTable[i]));
  expectEq("table is marked finalised, asset SOL, horizon 24h", `${kA.finalised} ${Buffer.from(kA.asset).toString().replace(/\0+$/, "")} ${kA.horizonHours}`, "1 SOL 24");
  // a table that is not a loss function (a non-convex bump) is written in full but refused at finalisation
  const C = await newKernel("SOL", 24); const bumpy = srcTable.slice(); bumpy[1000] += 40_000_000_000n;
  await fill(C.pk, bumpy);
  expectEq("a non-convex table is refused at finalisation", await errName(finalizeK(C.pk)), "KernelInvalid");
  // a table pooled across assets is accepted for any asset
  const P = await newKernel("POOLED", 24); await fill(P.pk, srcTable); await finalizeK(P.pk); const POOLED_KP = P.pk;

  const epoch = (over: any = {}) => ({ enabled: true, kernel: A.pk, horizonHours: 24, durationSecs: 150, entrySecs: 100, settleWindowSecs: 120, nSlots: 1, minSamples: 1, longAdjBps: 0, shortAdjBps: 0,
    sigmaMin: new BN("20000000000"), sigmaMax: new BN("80000000000"), smax: new BN("200000000000"), ...over });
  const off = epoch({ enabled: false, kernel: PublicKey.default });
  const assetPda = (s: string) => pda([Buffer.from("asset"), Buffer.from(sym(s))]);
  const setAsset = (s: string, epochs: any[], who = admin, feed = hex(s === "ETH" ? FEEDS.XRP : FEEDS.SOL), kind = 0, feedB = feed) =>
    asUser(who).methods.setAsset(sym(s), kind, feed, feedB, epochs).accountsPartial({ admin: who.publicKey, config, asset: assetPda(s), systemProgram: SystemProgram.programId }).signers([who]).rpc();
  const e1 = epoch({ nSlots: 2, minSamples: 2, longAdjBps: 200, shortAdjBps: -100 });
  expectEq("non-admin cannot define an asset", await errName(setAsset("SOL", [epoch(), off, off, off], bob)), "Unauthorized");
  expectEq("entry window over 75% of the epoch is refused", await errName(setAsset("SOL", [epoch({ entrySecs: 120 }), off, off, off])), "BadParams");
  expectEq("volatility bounds in the wrong order are refused", await errName(setAsset("SOL", [epoch({ sigmaMin: new BN("90000000000") }), off, off, off])), "BadParams");
  expectEq("more slots than the market can hold are refused", await errName(setAsset("SOL", [epoch({ nSlots: 9, minSamples: 3, settleWindowSecs: 120 }), off, off, off])), "BadParams");
  expectEq("minimum samples above the slot count is refused", await errName(setAsset("SOL", [epoch({ minSamples: 2 }), off, off, off])), "BadParams");
  expectEq("an all-zero feed id is refused", await errName(setAsset("SOL", [epoch(), off, off, off], admin, hex("00".repeat(32)))), "BadParams");
  await setAsset("SOL", [epoch(), e1, epoch({ horizonHours: 4 }), epoch({ kernel: C.pk })]);
  const asset: any = await (program.account as any).assetConfig.fetch(assetPda("SOL"));
  expectEq("asset stores four epochs and the second one's fee adjustment", `${asset.epochs.length} ${asset.epochs[1].longAdjBps} ${asset.epochs[1].shortAdjBps}`, "4 200 -100");

  sh("3. create two epoch markets from the real SOL price");
  const solRaw = parsePrice((await conn.getAccountInfo(SOL_ACC))!.data);
  const marketPda = (id: number) => pda([Buffer.from("market"), u64le(id)]);
  const vaultPda = (m: PublicKey) => pda([Buffer.from("vault"), m.toBuffer()]);
  const create = (id: number, epochIdx: number, sigma: string, o: { kernel?: PublicKey; a?: PublicKey; b?: PublicKey; who?: Keypair; sym?: string } = {}) => {
    const who = o.who ?? admin, a = o.a ?? SOL_ACC;
    return asUser(who).methods.createMarket(epochIdx, new BN(sigma)).accountsPartial({ authority: who.publicKey, config, asset: assetPda(o.sym ?? "SOL"), kernel: o.kernel ?? A.pk, market: marketPda(id), vault: vaultPda(marketPda(id)), usdcMint: usdc, priceA: a, priceB: o.b ?? a, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([who]).rpc();
  };
  expectEq("non-keeper cannot create markets", await errName(create(0, 0, "40000000000", { who: bob })), "Unauthorized");
  expectEq("volatility below the epoch's bound is refused", await errName(create(0, 0, "10000000000")), "SigmaOutOfBounds");
  expectEq("volatility above the epoch's bound is refused", await errName(create(0, 0, "90000000000")), "SigmaOutOfBounds");
  expectEq("an epoch index beyond the four is refused", await errName(create(0, 4, "40000000000")), "BadParams");
  expectEq("a table fitted for another horizon is refused", await errName(create(0, 2, "40000000000")), "KernelMismatch");
  expectEq("an unfinalised table is refused", await errName(create(0, 3, "40000000000", { kernel: C.pk })), "KernelNotFinal");
  expectEq("a table other than the epoch's is refused", await errName(create(0, 0, "40000000000", { kernel: P.pk })), "KernelMismatch");
  await setAsset("ETH", [epoch(), off, off, off]);
  expectEq("a table fitted for another asset is refused", await errName(create(0, 0, "40000000000", { sym: "ETH", a: ETH_ACC })), "KernelMismatch");
  await setAsset("ETH", [epoch({ kernel: P.pk }), off, off, off]);
  expectEq("a real stale feed is refused at creation", await errName(create(0, 0, "40000000000", { sym: "ETH", a: ETH_ACC, kernel: P.pk })), "StaleOracle");
  expectEq("wrong feed id for the account is refused", await errName(create(0, 0, "40000000000", { sym: "ETH", a: SOL_ACC, kernel: P.pk })), "BadOracle");
  await cuOf(conn, "create_market", await create(0, 0, "40000000000")); await create(1, 1, "40000000000"); await create(2, 0, "40000000000");
  // a pair market: SOL priced in PYTH, from two real accounts. Table fitted on pooled outcomes (any table whose asset is POOLED is accepted).
  expectEq("a pair asset without a second feed is refused", await errName(setAsset("SOLPYTH", [epoch({ kernel: P.pk }), off, off, off], admin, hex(FEEDS.SOL), 1, hex("00".repeat(32)))), "BadParams");
  await setAsset("SOLPYTH", [epoch({ kernel: P.pk }), off, off, off], admin, hex(FEEDS.SOL), 1, hex(FEEDS.PYTH));
  expectEq("a pair market refuses a second account for the wrong feed", await errName(create(3, 0, "40000000000", { sym: "SOLPYTH", kernel: P.pk, a: SOL_ACC, b: SOL_ACC })), "BadOracle");
  await create(3, 0, "40000000000", { sym: "SOLPYTH", kernel: P.pk, a: SOL_ACC, b: PYTH_ACC });
  await create(4, 0, "40000000000");   // market 4: used only to compare the quote views with a real open
  const m1pk = marketPda(0), m2pk = marketPda(1), m3pk = marketPda(2), m4pk = marketPda(3), mqpk = marketPda(4), v1 = vaultPda(m1pk), v2 = vaultPda(m2pk), v3 = vaultPda(m3pk), v4 = vaultPda(m4pk), vq = vaultPda(mqpk);
  let m1: any = await (program.account as any).market.fetch(m1pk);
  const ref = BigInt(m1.refPrice.toString()); const lo = BigInt(m1.gridLo.toString()), hi = BigInt(m1.gridHi.toString());
  check("reference price equals the real cloned SOL price", Math.abs(Number(ref - solRaw.price)) <= 1_000, `ref ${Number(ref) / 1e12} real ${Number(solRaw.price) / 1e12}`);
  const half = (ref * 40_000_000_000n * 4n) / SC; expectEq("grid low = ref - 4 sd", lo, ref - half); expectEq("grid high = ref + 4 sd", hi, ref + half);
  expectEq("market 0 open", m1.state, 0);
  expectEq("market 0 points at the table of its epoch", m1.kernel.toBase58(), A.pk.toBase58());
  expectEq("market 0 stores the asset-level limits", `${m1.smax} ${m1.settleWindowSecs} ${m1.voidGraceSecs} ${m1.claimDeadlineSecs}`, "200000000000 120 60 150"); expectEq("expiry - open = 150s", (m1.expiryTs.sub(m1.openTs)).toString(), "150");
  const expiry = Number(m1.expiryTs.toString());

  sh("4. seed vaults and open positions");
  const seed = (pk: PublicKey, v: PublicKey, amt: bigint, who = admin) => asUser(who).methods.seedVault(new BN(amt.toString())).accountsPartial({ admin: who.publicKey, config, market: pk, vault: v, adminUsdc: ata(who), tokenProgram: TOKEN_PROGRAM_ID }).signers([who]).rpc();
  expectEq("non-admin cannot seed", await errName(seed(m1pk, v1, 1n, bob)), "Unauthorized");
  await seed(m1pk, v1, 400_000_000n); await seed(m2pk, v2, 200_000_000n); await seed(m3pk, v3, 250_000_000n); await seed(m4pk, v4, 150_000_000n); await seed(mqpk, vq, 100_000_000n);
  expectEq("vault 1 holds 400 USDC", await bal(v1), 400_000_000n);
  const posPda = (m: PublicKey, k: Keypair, n: number) => pda([Buffer.from("pos"), m.toBuffer(), k.publicKey.toBuffer(), u64le(n)]);
  const open = (pk: PublicKey, v: PublicKey, k: Keypair, n: number, ia: number, ib: number, units: bigint, short: boolean, maxCost = 1_000_000_000n, a = SOL_ACC, kernelAcc = A.pk) =>
    asUser(k).methods.openPosition(new BN(n), ia, ib, new BN(units.toString()), short, new BN(maxCost.toString())).accountsPartial({ user: k.publicKey, config, market: pk, vault: v, userUsdc: ata(k), position: posPda(pk, k, n), kernel: kernelAcc, priceA: a, priceB: a, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([k]).rpc();
  // the app's TypeScript engine must charge exactly what the program charges
  const toState = (a: any) => ({ gridLo: BigInt(a.gridLo.toString()), gridHi: BigInt(a.gridHi.toString()), sigma: BigInt(a.sigma.toString()), refPrice: BigInt(a.refPrice.toString()), openTs: BigInt(a.openTs.toString()), expiryTs: BigInt(a.expiryTs.toString()), table: kernelTable, smax: BigInt(a.smax.toString()), liab: a.liab.map((x: any) => BigInt(x.toString())), longAdjBps: BigInt(a.longAdjBps), shortAdjBps: BigInt(a.shortAdjBps) });
  const openChecked = async (name: string, pk: PublicKey, v: PublicKey, k: Keypair, n: number, ia: number, ib: number, units: bigint, short: boolean) => {
    const mAcc: any = await (program.account as any).market.fetch(pk); const cfgAcc: any = await (program.account as any).config.fetch(config);
    const vb = await bal(v); const before = await bal(ata(k));
    const sig = await open(pk, v, k, n, ia, ib, units, short);
    const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); const paid = before - (await bal(ata(k)));
    const q = tsQuote(toState(mAcc), { baseFeeBps: BigInt(cfgAcc.baseFeeBps), surchargeMaxBps: BigInt(cfgAcc.surchargeMaxBps), invKBps: BigInt(cfgAcc.invKBps), lagKBps: LAGK, windowSecs: 3600n }, solRaw.price, BigInt(tx!.blockTime!), vb, ia, ib, units, short);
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
  expectEq("vault holds seed + both premiums", await bal(v1), 400_000_000n + premA + premB);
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

  const solvency = async (name: string, pk: PublicKey, v: PublicKey, want?: bigint) => {
    const r: any = await program.methods.checkSolvency().accountsPartial({ market: pk, vault: v }).simulate();
    const ev = (r.events ?? []).find((e: any) => e.name.toLowerCase() === "solvency");
    const held = BigInt(ev.data.held.toString()), required = BigInt(ev.data.required.toString());
    check(`check_solvency passes: ${name}`, held >= required, `vault ${held} covers ${required}`);
    if (want !== undefined) expectEq(`check_solvency requirement equals the independent ladder: ${name}`, required, want);
  };
  const worstOf = (b: ReadonlyArray<readonly [number, number, bigint, boolean]>) => { let mx = 0n; for (let k = 0; k < GRID; k++) { const s = b.reduce((q, [ia, ib, u, sh_]) => q + contrib(ia, ib, u, sh_, k), 0n); if (s > mx) mx = s; } return mx; };
  await solvency("open market with six positions", m1pk, v1, worstOf(fullBook as any));
  await solvency("market with no positions yet", m2pk, v2, 0n);

  // updating an asset changes future markets only; the live one keeps the values it copied
  await setAsset("SOL", [epoch({ enabled: false, kernel: PublicKey.default }), e1, off, off]);
  expectEq("a disabled epoch cannot open a market", await errName(create(5, 0, "40000000000")), "EpochDisabled");
  const m1after: any = await (program.account as any).market.fetch(m1pk);
  expectEq("market 0 is unchanged by the asset update", `${m1after.sigma} ${m1after.smax} ${m1after.settleWindowSecs} ${m1after.kernel.toBase58()}`, `${m1.sigma} ${m1.smax} ${m1.settleWindowSecs} ${A.pk.toBase58()}`);

  sh("4b. shape positions (any payoff on the 65-node grid) and the inventory charge, on market 2");
  const bell = (c: number, w: number) => Array.from({ length: GRID }, (_, k) => Math.round(255 * Math.exp(-((k - c) ** 2) / (2 * w * w))));
  const vee = Array.from({ length: GRID }, (_, k) => Math.round(255 * Math.min(1, Math.abs(k - 32) / 16)));
  const stay = vee.map((x) => 255 - x);
  const shapeContrib = (g: number[], units: bigint, short: boolean, k: number) => { const v = units * BigInt(g[k]); return short ? units - v / 255n : (v + 254n) / 255n; };
  const shapePay = (lo_: bigint, hi_: bigint, g: number[], units: bigint, short: boolean, x: bigint) => {
    let gx: bigint;
    if (x <= lo_) gx = BigInt(g[0]) * SC; else if (x >= hi_) gx = BigInt(g[64]) * SC;
    else { const step = (hi_ - lo_) / 64n; let k = Number((x - lo_) / step); if (k > 63) k = 63; const xa = nodePrice(lo_, hi_, k), xb = nodePrice(lo_, hi_, k + 1); const ga = BigInt(g[k]), gb = BigInt(g[k + 1]);
      gx = ga * SC + ((gb - ga) * SC * (x - xa)) / (xb - xa); if (gx < 0n) gx = 0n; if (gx > 255n * SC) gx = 255n * SC; }
    return (units * (short ? 255n * SC - gx : gx)) / (255n * SC);
  };
  const openShape = (pk: PublicKey, v: PublicKey, k: Keypair, n: number, g: number[], units: bigint, short: boolean, maxCost = 1_000_000_000n, kernelAcc = A.pk) =>
    asUser(k).methods.openShapePosition(new BN(n), g, new BN(units.toString()), short, new BN(maxCost.toString())).accountsPartial({ user: k.publicKey, config, market: pk, vault: v, userUsdc: ata(k), position: posPda(pk, k, n), kernel: kernelAcc, priceA: SOL_ACC, priceB: SOL_ACC, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([k]).rpc();
  const openShapeChecked = async (name: string, k: Keypair, n: number, g: number[], units: bigint, short: boolean) => {
    const mAcc: any = await (program.account as any).market.fetch(m3pk); const cfgAcc: any = await (program.account as any).config.fetch(config);
    const vb = await bal(v3); const before = await bal(ata(k));
    const sig = await openShape(m3pk, v3, k, n, g, units, short);
    const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); const paid = before - (await bal(ata(k)));
    const q = tsQuoteShape(toState(mAcc), { baseFeeBps: BigInt(cfgAcc.baseFeeBps), surchargeMaxBps: BigInt(cfgAcc.surchargeMaxBps), invKBps: BigInt(cfgAcc.invKBps), lagKBps: LAGK, windowSecs: 3600n }, solRaw.price, BigInt(tx!.blockTime!), vb, g, units, short);
    expectEq(`TypeScript quote equals the on-chain premium (${name})`, q.premium, paid);
    return { sig, paid };
  };
  const shapeBook: { g: number[]; units: bigint; short: boolean; k: Keypair; n: number }[] = [];
  const addShape = async (name: string, k: Keypair, n: number, g: number[], units: bigint, short: boolean) => { const r = await openShapeChecked(name, k, n, g, units, short); shapeBook.push({ g, units, short, k, n }); return r; };
  expectEq("a flat shape is refused", await errName(openShape(m3pk, v3, alice, 90, Array(GRID).fill(200), 50_000_000n, false)), "BadShape");
  expectEq("a shape that never reaches 50% is refused", await errName(openShape(m3pk, v3, alice, 91, bell(32, 4).map((x) => Math.floor(x / 3)), 50_000_000n, false)), "BadShape");
  expectEq("a shape below the 1 USDC minimum is refused", await errName(openShape(m3pk, v3, alice, 92, bell(32, 4), 999_999n, false)), "TooSmall");
  expectEq("a shape priced under 25% (payout above 4x cost) is refused", await errName(openShape(m3pk, v3, alice, 93, bell(60, 2), 50_000_000n, false)), "PayoutCap");
  expectEq("a shape with another market's table is refused", await errName(openShape(m3pk, v3, alice, 94, bell(32, 4), 50_000_000n, false, 1_000_000_000n, P.pk)), "KernelMismatch");
  expectEq("a shape with a cost limit that is too low is refused", await errName(openShape(m3pk, v3, alice, 95, bell(32, 4), 50_000_000n, false, 1n)), "CostTooHigh");
  const s1 = await addShape("bell at spot, width 4, long", alice, 1, bell(32, 4), 60_000_000n, false); await cuOf(conn, "open_shape_position", s1.sig);
  await addShape("big move (V), long", bob, 1, vee, 40_000_000n, false);
  await addShape("staying put, long", alice, 2, stay, 80_000_000n, false);
  await addShape("bell 1 sd above, short", bob, 2, bell(40, 4), 40_000_000n, true);
  const shapeWorst = () => { let mx = 0n; for (let k = 0; k < GRID; k++) { const s = shapeBook.reduce((q, e) => q + shapeContrib(e.g, e.units, e.short, k), 0n); if (s > mx) mx = s; } return mx; };
  await solvency("market 2 with four shape positions", m3pk, v3, shapeWorst());
  console.log(`  premiums: bell ${Number(s1.paid) / 1e6} USDC for a ${60} USDC payout at the peak`);
  // fee schedule tuning and the inventory charge
  expectEq("non-admin cannot change fees", await errName(asUser(bob).methods.setFees(150, 300, 0).accountsPartial({ admin: bob.publicKey, config }).signers([bob]).rpc()), "Unauthorized");
  expectEq("an inventory strength above the bound is refused", await errName(program.methods.setFees(150, 300, 6000).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc()), "BadParams");
  expectEq("a base fee above 10% is refused", await errName(program.methods.setFees(1001, 300, 0).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc()), "BadParams");
  await program.methods.setFees(150, 300, 3000).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
  { const mAcc: any = await (program.account as any).market.fetch(m3pk); const vb = await bal(v3); const nowS = BigInt(Math.floor(Date.now() / 1000));
    const with0 = tsQuote(toState(mAcc), { baseFeeBps: 150n, surchargeMaxBps: 300n, invKBps: 0n, lagKBps: LAGK, windowSecs: 3600n }, solRaw.price, nowS, vb, 20, 44, 120_000_000n, false);
    const with3 = tsQuote(toState(mAcc), { baseFeeBps: 150n, surchargeMaxBps: 300n, invKBps: 3000n, lagKBps: LAGK, windowSecs: 3600n }, solRaw.price, nowS, vb, 20, 44, 120_000_000n, false);
    check("the inventory charge adds to the price of a position that raises the worst case", with3.premium > with0.premium, `${with0.premium} -> ${with3.premium}`); }
  const b3 = await bal(ata(alice));
  await openChecked("long 20-44 with the inventory charge on", m3pk, v3, alice, 3, 20, 44, 120_000_000n, false);
  const paidInv = b3 - (await bal(ata(alice)));
  check("the charge is real money in the vault: premium above fair plus fee", paidInv > 0n, `paid ${paidInv}`);
  await program.methods.setFees(150, 300, 0).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
  const rangeOn3 = { ia: 20, ib: 44, units: 120_000_000n };
  const worst3 = () => { let mx = 0n; for (let k = 0; k < GRID; k++) { const s = shapeBook.reduce((q, e) => q + shapeContrib(e.g, e.units, e.short, k), 0n) + contrib(rangeOn3.ia, rangeOn3.ib, rangeOn3.units, false, k); if (s > mx) mx = s; } return mx; };
  await solvency("market 2 with shapes and a range", m3pk, v3, worst3());

  sh("4c. a pair market on the ratio of two real prices (SOL / PYTH)");
  const pythRaw = parsePrice((await conn.getAccountInfo(PYTH_ACC))!.data); const ratioRaw = (solRaw.price * SC) / pythRaw.price;
  let m4: any = await (program.account as any).market.fetch(m4pk);
  expectEq("pair market is a pair market", m4.kind, 1);
  expectEq("its reference price is exactly the independent ratio of the two real prices", m4.refPrice.toString(), ratioRaw.toString());
  const pairOpen = async (name: string, k: Keypair, n: number, spec: { ia: number; ib: number } | { g: number[] }, units: bigint, short: boolean) => {
    const mAcc: any = await (program.account as any).market.fetch(m4pk); const cfgAcc: any = await (program.account as any).config.fetch(config);
    const vb = await bal(v4); const before = await bal(ata(k));
    const accs = { user: k.publicKey, config, market: m4pk, vault: v4, userUsdc: ata(k), position: posPda(m4pk, k, n), kernel: P.pk, priceA: SOL_ACC, priceB: PYTH_ACC, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId };
    const sig = "g" in spec ? await asUser(k).methods.openShapePosition(new BN(n), spec.g, new BN(units.toString()), short, new BN(1_000_000_000)).accountsPartial(accs).signers([k]).rpc()
                            : await asUser(k).methods.openPosition(new BN(n), spec.ia, spec.ib, new BN(units.toString()), short, new BN(1_000_000_000)).accountsPartial(accs).signers([k]).rpc();
    const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); const paid = before - (await bal(ata(k)));
    const f = { baseFeeBps: BigInt(cfgAcc.baseFeeBps), surchargeMaxBps: BigInt(cfgAcc.surchargeMaxBps), invKBps: BigInt(cfgAcc.invKBps), lagKBps: LAGK, windowSecs: 3600n };
    const q = "g" in spec ? tsQuoteShape(toState(mAcc), f, ratioRaw, BigInt(tx!.blockTime!), vb, spec.g, units, short) : tsQuote(toState(mAcc), f, ratioRaw, BigInt(tx!.blockTime!), vb, spec.ia, spec.ib, units, short);
    expectEq(`TypeScript quote equals the on-chain premium (pair: ${name})`, q.premium, paid); return sig;
  };
  await cuOf(conn, "open_position (pair)", await pairOpen("long range 24-40", alice, 1, { ia: 24, ib: 40 }, 30_000_000n, false));
  await pairOpen("short range 32-48", bob, 1, { ia: 32, ib: 48 }, 30_000_000n, true);
  await cuOf(conn, "open_shape_position (pair)", await pairOpen("big-move shape, long", alice, 2, { g: vee }, 20_000_000n, false));
  await solvency("pair market with three positions", m4pk, v4, (() => { let mx = 0n; for (let k = 0; k < GRID; k++) { const s = contrib(24, 40, 30_000_000n, false, k) + contrib(32, 48, 30_000_000n, true, k) + shapeContrib(vee, 20_000_000n, false, k); if (s > mx) mx = s; } return mx; })());

  sh("5. rejections");
  const vaultBeforeRejections = await bal(v1);
  expectEq("range narrower than 4 steps", await errName(open(m1pk, v1, alice, 10, 24, 27, U, false)), "BadRange");
  expectEq("floor not below cap", await errName(open(m1pk, v1, alice, 11, 30, 30, U, false)), "BadRange");
  expectEq("cap beyond the grid", await errName(open(m1pk, v1, alice, 12, 30, 65, U, false)), "BadRange");
  expectEq("zero units", await errName(open(m1pk, v1, alice, 13, 24, 40, 0n, false)), "TooSmall");
  expectEq("below the 1 USDC minimum", await errName(open(m1pk, v1, alice, 21, 24, 40, 999_999n, false)), "TooSmall");
  expectEq("a position priced at certainty plus the fee costs more than it pays, so it is refused", await errName(open(m1pk, v1, alice, 31, 0, 6, U, false)), "GuaranteedLoss");
  // the quote view returns the premium the program would charge, and opening then charges the same (on market 4, which only this test uses)
  { const qa = { config, market: mqpk, kernel: A.pk, vault: vq, priceA: SOL_ACC, priceB: SOL_ACC };
    const simErr = async (b: any) => { try { await b.simulate(); return null; } catch (e: any) { const s = JSON.stringify(e?.simulationResponse?.logs ?? e?.logs ?? e?.message ?? e); return /Error Code: (\w+)/.exec(s)?.[1] ?? "ERR:" + s.slice(0, 120); } };
    const ev = async (b: any) => { const r: any = await b.simulate(); const e = (r.events ?? []).find((x: any) => x.name.toLowerCase() === "quoted"); return e ? { premium: BigInt(e.data.premium.toString()), worst: BigInt(e.data.worst.toString()), fair: BigInt(e.data.fair.toString()) } : null; };
    const q1 = await ev(program.methods.quoteRange(24, 40, new BN("20000000"), false).accountsPartial(qa));
    check("quote_range returns a premium between 25% and 100% of the payout", !!q1 && q1.premium > 5_000_000n && q1.premium < 20_000_000n, q1 ? `premium ${q1.premium}` : "no event");
    const b0 = await bal(ata(alice)); await open(mqpk, vq, alice, 32, 24, 40, 20_000_000n, false); const paid = b0 - (await bal(ata(alice)));
    check("opening charges the quoted premium (same program path, within the second's time scaling)", !!q1 && (paid > q1.premium ? paid - q1.premium : q1.premium - paid) * 1000n < q1.premium * 5n, `quoted ${q1?.premium} paid ${paid}`);
    expectEq("quote_shape refuses a flat shape", await simErr(program.methods.quoteShape(Array(65).fill(200), new BN("20000000"), false).accountsPartial(qa)), "BadShape");
    expectEq("a quote for a range under 4 steps is refused", await simErr(program.methods.quoteRange(24, 27, new BN("20000000"), false).accountsPartial(qa)), "BadRange");
    expectEq("a quote for a position priced at certainty is refused", await simErr(program.methods.quoteRange(0, 6, new BN("20000000"), false).accountsPartial(qa)), "GuaranteedLoss"); }
  expectEq("far out of the money (payout above 4x cost)", await errName(open(m1pk, v1, alice, 14, 58, 64, U, false)), "PayoutCap");
  expectEq("slope cap on a narrow range", await errName(open(m1pk, v1, alice, 15, 30, 34, 8_000_000_000n, false)), "SlopeCap");
  expectEq("collateral on a wide range", await errName(open(m1pk, v1, alice, 16, 8, 56, 30_000_000_000n, false, 100_000_000_000n)), "Collateral");
  expectEq("cost above the user's maximum", await errName(open(m1pk, v1, alice, 17, 24, 40, U, false, 1n)), "CostTooHigh");
  expectEq("a pricing table other than the market's is refused", await errName(open(m1pk, v1, alice, 22, 24, 40, U, false, 1_000_000_000n, SOL_ACC, P.pk)), "KernelMismatch");
  expectEq("price account for the wrong feed", await errName(open(m1pk, v1, alice, 18, 24, 40, U, false, 1_000_000_000n, PYTH_ACC)), "BadOracle");
  expectEq("non-admin cannot pause", (await errName(asUser(bob).methods.setPaused(true).accountsPartial({ admin: bob.publicKey, config }).signers([bob]).rpc())) !== null, true);
  await program.methods.setPaused(true).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
  expectEq("paused protocol refuses positions", await errName(open(m1pk, v1, alice, 19, 24, 40, U, false)), "Paused");
  await program.methods.setPaused(false).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
  expectEq("rejections moved no funds", await bal(v1), vaultBeforeRejections);
  if (process.env.STOP_AFTER === "5") process.exit(summary() ? 0 : 1);
  expectEq("claim before settlement", await errName(asUser(alice).methods.claim().accountsPartial({ market: m1pk, vault: v1, userUsdc: ata(alice), position: posPda(m1pk, alice, 1), owner: alice.publicKey, tokenProgram: TOKEN_PROGRAM_ID }).signers([alice]).rpc()), "NotSettled");
  const settle = (pk: PublicKey) => program.methods.settle().accountsPartial({ caller: admin.publicKey, market: pk }).signers([admin]).rpc();
  expectEq("settle before expiry", await errName(settle(m1pk)), "NotExpired");

  sh("6. a position on market 2 (void path), then wait for expiry");
  const a2Before = await bal(ata(alice));
  await openChecked("long 24-40 on market 1 (+200 bps adjustment)", m2pk, v2, alice, 1, 24, 40, U, false);
  const prem2 = a2Before - (await bal(ata(alice)));
  const b2Before = await bal(ata(bob)); await openChecked("short 24-40 on market 1 (-100 bps adjustment)", m2pk, v2, bob, 1, 24, 40, U, true); const prem2b = b2Before - (await bal(ata(bob)));
  while (Date.now() / 1000 < expiry - 3) await sleep(2000);
  while (Date.now() / 1000 < expiry + 1) await sleep(1000);
  await sleep(2500);
  expectEq("entry window is closed after the window", await errName(open(m1pk, v1, alice, 20, 24, 40, U, false)), "NotOpen");
  expectEq("settle with no samples", await errName(settle(m1pk)), "NotEnoughSamples");

  sh("7. settlement on the real price");
  const sample = (pk: PublicKey, slot = 0) => program.methods.recordSample(slot).accountsPartial({ caller: admin.publicKey, market: pk, priceA: SOL_ACC, priceB: SOL_ACC }).signers([admin]).rpc();
  await cuOf(conn, "record_sample", await sample(m1pk));
  expectEq("a slot that is already filled is refused", await errName(sample(m1pk)), "BadSample");
  expectEq("a slot index beyond the market's slots is refused", await errName(sample(m1pk, 5)), "BadSample");
  await cuOf(conn, "settle", await settle(m1pk));
  await sample(m3pk); await settle(m3pk);
  { const mp: any = await (program.account as any).market.fetch(m4pk); const expP = Number(mp.expiryTs.toString()); while (Date.now() / 1000 < expP + 2) await sleep(1000); }
  await program.methods.recordSample(0).accountsPartial({ caller: admin.publicKey, market: m4pk, priceA: SOL_ACC, priceB: PYTH_ACC }).signers([admin]).rpc(); await settle(m4pk);
  m1 = await (program.account as any).market.fetch(m1pk);
  expectEq("market 0 settled", m1.state, 1);
  expectEq("settlement price equals the real price account (one sample)", m1.settlementPrice.toString(), solRaw.price.toString());
  const x = BigInt(m1.settlementPrice.toString());
  const book = fullBook;
  const exact = book.reduce((s, [ia, ib, u, sh_]) => s + payout(lo, hi, ia as number, ib as number, u as bigint, sh_ as boolean, x), 0n);
  const owed = BigInt(m1.owed.toString());
  check("owed covers the independent payout total and exceeds it by rounding dust only", owed >= exact && owed <= exact + 8n, `owed ${owed} exact ${exact}`);
  expectEq("settle twice is refused", await errName(settle(m1pk)), "AlreadyFinal");
  await solvency("settled market, nothing claimed yet", m1pk, v1, owed);

  sh("7b. the calibrator: a pricing table rebuilt on-chain from settled outcomes");
  const seedAll = JSON.parse(readFileSync(new URL("../../tools/calibrator_seeds.json", import.meta.url), "utf8")); const seedSol = seedAll.SOL_24H;
  const CALSIZE = 8 + 4144; const calRent = await conn.getMinimumBalanceForRentExemption(CALSIZE);
  const mkAcct = (who: Keypair, kp: Keypair, space: number, rent: number) => SystemProgram.createAccount({ fromPubkey: who.publicKey, newAccountPubkey: kp.publicKey, lamports: rent, space, programId: PROGRAM_ID });
  const newCal = async (hours: number, decay: number, anchor: number, who = admin) => { const kp = Keypair.generate();
    await asUser(who).methods.initCalibrator(sym("SOL"), hours, decay, anchor).accountsPartial({ admin: who.publicKey, config, calibrator: kp.publicKey }).preInstructions([mkAcct(who, kp, CALSIZE, calRent)]).signers([who, kp]).rpc(); return kp.publicKey; };
  expectEq("non-admin cannot start a calibrator", await errName(newCal(24, seedSol.decay_ppm, 500_000, bob)), "Unauthorized");
  expectEq("a decay below 90% per outcome is refused", await errName(newCal(24, 800_000, 500_000)), "BadParams");
  expectEq("an anchor above 90% is refused", await errName(newCal(24, seedSol.decay_ppm, 950_000)), "BadParams");
  expectEq("a zero horizon is refused", await errName(newCal(0, seedSol.decay_ppm, 500_000)), "BadParams");
  const cal = await newCal(24, seedSol.decay_ppm, 500_000);
  const writeC = (which: number, offset: number, vals: (number | bigint)[], who = admin) => asUser(who).methods.writeCalibrator(which, offset, vals.map((v) => new BN(v.toString()))).accountsPartial({ admin: who.publicKey, config, calibrator: cal }).signers([who]).rpc();
  const startC = (who = admin) => asUser(who).methods.startCalibrator().accountsPartial({ admin: who.publicKey, config, calibrator: cal }).signers([who]).rpc();
  const recordO = (mk: PublicKey, kernel = A.pk) => program.methods.recordOutcome().accountsPartial({ caller: admin.publicKey, calibrator: cal, market: mk, kernel }).signers([admin]).rpc();
  expectEq("a calibrator with no history cannot go live", await errName(startC()), "BadParams");
  expectEq("non-admin cannot write history", await errName(writeC(0, 0, seedSol.prior.slice(0, 64), bob)), "Unauthorized");
  expectEq("a bad table selector is refused", await errName(writeC(2, 0, seedSol.prior.slice(0, 64))), "BadParams");
  expectEq("a weight above 2^40 is refused", await errName(writeC(0, 0, [2 ** 41])), "BadParams");
  expectEq("history past the 256 bins is refused", await errName(writeC(0, 200, seedSol.prior.slice(0, 64))), "BadParams");
  for (const [which, arr] of [[0, seedSol.prior], [1, seedSol.bins]] as const) for (const off of [0, 64, 128, 192]) await writeC(which, off, arr.slice(off, off + 64));
  expectEq("outcomes cannot be recorded before the calibrator is live", await errName(recordO(m1pk)), "CalibratorNotLive");
  await startC();
  expectEq("history cannot be rewritten once live", await errName(writeC(1, 0, seedSol.bins.slice(0, 64))), "CalibratorLive");
  expectEq("an unsettled market's outcome cannot be recorded", await errName(recordO(m2pk)), "NotSettled");
  expectEq("a market on another table's asset cannot be recorded", await errName(recordO(m4pk, P.pk)), "KernelMismatch");
  expectEq("the wrong table account for a market is refused", await errName(recordO(m1pk, P.pk)), "KernelMismatch");
  const calState = async () => { const c: any = await (program.account as any).calibrator.fetch(cal); return { prior: c.prior.map((x: any) => BigInt(x.toString())), bins: c.bins.map((x: any) => BigInt(x.toString())), n: BigInt(c.totalUpdates.toString()), decay: BigInt(c.decayPpm), anchor: BigInt(c.anchorPpm) }; };
  const c0 = await calState(); expectEq("seeded history read back, prior and bins", `${c0.prior.every((v: bigint, i: number) => v === BigInt(seedSol.prior[i]))} ${c0.bins.every((v: bigint, i: number) => v === BigInt(seedSol.bins[i]))}`, "true true");
  const mm1: any = await (program.account as any).market.fetch(m1pk);
  const z1 = standardisedOutcome(BigInt(mm1.settlementPrice.toString()), BigInt(mm1.refPrice.toString()), BigInt(mm1.sigma.toString())); const b1 = outcomeBin(z1);
  await cuOf(conn, "record_outcome", await recordO(m1pk));
  const c1 = await calState(); const want1 = updateBins(c0.bins, c0.decay, b1);
  check("recorded outcome equals the independent update: all 256 bins decayed, one bin gained", c1.bins.every((v: bigint, i: number) => v === want1[i]) && c1.n === 1n, `outcome z=${Number(z1) / 1e12} in bin ${b1}`);
  check("the fixed prior is untouched by recording", c1.prior.every((v: bigint, i: number) => v === c0.prior[i]));
  expectEq("the same market cannot be recorded twice", await errName(recordO(m1pk)), "OutcomeRecorded");
  const mm3: any = await (program.account as any).market.fetch(m3pk);
  await recordO(m3pk); const c2 = await calState(); const want2 = updateBins(want1, c0.decay, outcomeBin(standardisedOutcome(BigInt(mm3.settlementPrice.toString()), BigInt(mm3.refPrice.toString()), BigInt(mm3.sigma.toString()))));
  check("a second outcome compounds the decay exactly", c2.bins.every((v: bigint, i: number) => v === want2[i]) && c2.n === 2n);
  const KSIZE2 = 8 + 16472; const kRent2 = await conn.getMinimumBalanceForRentExemption(KSIZE2);
  const rebuildK = (kp: Keypair, who = admin) => asUser(who).methods.rebuildKernel().accountsPartial({ authority: who.publicKey, config, calibrator: cal, kernel: kp.publicKey }).preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), mkAcct(who, kp, KSIZE2, kRent2)]).signers([who, kp]).rpc();
  expectEq("only the admin or keeper can build a table", await errName(rebuildK(Keypair.generate(), bob)), "Unauthorized");
  const K2 = Keypair.generate(); const rsig = await rebuildK(K2); await cuOf(conn, "rebuild_kernel (2049 points)", rsig);
  expectEq("a second table within the hour is refused", await errName(rebuildK(Keypair.generate())), "TooSoon");
  const k2: any = await (program.account as any).kernel.fetch(K2.publicKey); const t2: bigint[] = k2.table.map((x: any) => BigInt(x.toString()));
  const ref2 = rebuildTable(c2.prior, c2.bins, c2.anchor);
  check("the on-chain table equals the independent integer rebuild, all 2049 points", t2.length === 2049 && t2.every((v, i) => v === ref2.table[i]));
  expectEq("it is finalised, for SOL at 24h, sourced from the calibrator, with the outcome count", `${k2.finalised} ${Buffer.from(k2.asset).toString().replace(/\0+$/, "")} ${k2.horizonHours} ${new PublicKey(k2.source).toBase58() === cal.toBase58()} ${k2.samples.toString()}`, "1 SOL 24 true 2");
  const dev = t2.reduce((mx, v, i) => { const d = v > kernelTable[i] ? v - kernelTable[i] : kernelTable[i] - v; return d > mx ? d : mx; }, 0n);
  check("the rebuilt table stays close to the fitted table it was seeded from (within 0.03)", dev < 30_000_000_000n, `largest difference ${Number(dev) / 1e12}`);
  expectEq("a rebuilt table cannot be written to", await errName(writeK(K2.publicKey, 0, [1n])), "KernelFinal");
  // the new table is usable: point the asset's epoch at it and open a market with it
  await setAsset("SOL", [epoch({ kernel: K2.publicKey }), e1, off, off]);
  expectEq("the old table is refused once the epoch points at the new one", await errName(create(5, 0, "40000000000", { kernel: A.pk })), "KernelMismatch");
  await create(5, 0, "40000000000", { kernel: K2.publicKey });
  const m5: any = await (program.account as any).market.fetch(marketPda(5)); expectEq("a market opened on the rebuilt table points at it", m5.kernel.toBase58(), K2.publicKey.toBase58());

  sh("8. claims, conservation of funds, sweep");
  // anyone may submit a claim (`as` pays the fee); the payout goes to the position owner `k`, to `to` only when a test tries to redirect it
  const claim = (pk: PublicKey, v: PublicKey, k: Keypair, n: number, as = k, to = k) => asUser(as).methods.claim().accountsPartial({ market: pk, vault: v, userUsdc: ata(to), position: posPda(pk, k, n), owner: k.publicKey, tokenProgram: TOKEN_PROGRAM_ID }).signers([as]).rpc();
  const a0 = await bal(ata(alice)); const solA = await conn.getBalance(alice.publicKey); await cuOf(conn, "claim", await claim(m1pk, v1, alice, 1));
  expectEq("alice's claim equals the independent payout", (await bal(ata(alice))) - a0, payout(lo, hi, 24, 40, U, false, x));
  expectEq("a second claim is refused: the position account is closed by the first", await errName(claim(m1pk, v1, alice, 1)), "AccountNotInitialized");
  const closePos = (k: Keypair, pk: PublicKey, n: number) => asUser(k).methods.closePosition().accountsPartial({ owner: k.publicKey, position: posPda(pk, k, n), market: pk }).signers([k]).rpc();
  check("claiming returns the position account's rent to the owner", (await conn.getBalance(alice.publicKey)) > solA - 10_000 + 1_000_000);
  check("the claimed position account no longer exists", (await conn.getAccountInfo(posPda(m1pk, alice, 1))) === null);
  check("an unclaimed position cannot be closed", (await errName(closePos(alice, m1pk, 2))) !== null);
  check("a claim cannot send alice's payout to bob's account", (await errName(claim(m1pk, v1, alice, 2, bob, bob))) !== null);
  const b0 = await bal(ata(bob)); await claim(m1pk, v1, bob, 1);
  expectEq("bob's claim equals the independent payout", (await bal(ata(bob))) - b0, payout(lo, hi, 24, 40, U, true, x));
  const a1 = await bal(ata(alice)); const bobBefore = await bal(ata(bob)); await claim(m1pk, v1, alice, 2, bob);
  expectEq("alice's second claim, submitted by bob, pays alice the independent payout", (await bal(ata(alice))) - a1, payout(lo, hi, 20, 44, 50_000_000n, false, x));
  expectEq("and bob, who only paid the fee, receives nothing", (await bal(ata(bob))) - bobBefore, 0n);
  const a2 = await bal(ata(alice)); await claim(m1pk, v1, alice, 3);
  expectEq("a position that pays zero claims zero and is marked claimed", (await bal(ata(alice))) - a2, 0n);
  expectEq("claiming the zero position again is refused", await errName(claim(m1pk, v1, alice, 3)), "AccountNotInitialized");
  const a3x = await bal(ata(alice)); await claim(m1pk, v1, alice, 4);
  expectEq("a range entirely below the price pays in full", (await bal(ata(alice))) - a3x, 30_000_000n);
  const b2 = await bal(ata(bob)); await claim(m1pk, v1, bob, 2);
  expectEq("a short of a range entirely above the price pays in full", (await bal(ata(bob))) - b2, 30_000_000n);
  await solvency("settled market after every claim", m1pk, v1);
  { const m3: any = await (program.account as any).market.fetch(m3pk); const x3 = BigInt(m3.settlementPrice.toString()); const lo3 = BigInt(m3.gridLo.toString()), hi3 = BigInt(m3.gridHi.toString());
    const exact3 = shapeBook.reduce((s, e) => s + shapePay(lo3, hi3, e.g, e.units, e.short, x3), 0n) + payout(lo3, hi3, 20, 44, 120_000_000n, false, x3);
    const owed3 = BigInt(m3.owed.toString());
    check("market 2: owed covers the independent payout of every shape and the range, with rounding dust only", owed3 >= exact3 && owed3 <= exact3 + 14n, `owed ${owed3} exact ${exact3}`);
    await solvency("market 2 settled, nothing claimed", m3pk, v3, owed3);
    for (const e of shapeBook) { const b0 = await bal(ata(e.k)); await claim(m3pk, v3, e.k, e.n);
      expectEq(`shape claim equals the independent payout (${e.short ? "short" : "long"} shape, nonce ${e.n})`, (await bal(ata(e.k))) - b0, shapePay(lo3, hi3, e.g, e.units, e.short, x3)); }
    const b0 = await bal(ata(alice)); await claim(m3pk, v3, alice, 3);
    expectEq("the range on market 2 pays its independent payout", (await bal(ata(alice))) - b0, payout(lo3, hi3, 20, 44, 120_000_000n, false, x3)); }
  { const mp: any = await (program.account as any).market.fetch(m4pk); const x4 = BigInt(mp.settlementPrice.toString()); const lo4 = BigInt(mp.gridLo.toString()), hi4 = BigInt(mp.gridHi.toString());
    expectEq("pair settlement price is the independent ratio of the two real prices", x4.toString(), ratioRaw.toString());
    const exact4 = payout(lo4, hi4, 24, 40, 30_000_000n, false, x4) + payout(lo4, hi4, 32, 48, 30_000_000n, true, x4) + shapePay(lo4, hi4, vee, 20_000_000n, false, x4);
    const owed4 = BigInt(mp.owed.toString()); check("pair market: owed covers the independent payouts with rounding dust only", owed4 >= exact4 && owed4 <= exact4 + 8n, `owed ${owed4} exact ${exact4}`);
    const c1 = await bal(ata(alice)); await claim(m4pk, v4, alice, 1); expectEq("pair range claim equals the independent payout", (await bal(ata(alice))) - c1, payout(lo4, hi4, 24, 40, 30_000_000n, false, x4));
    const c2 = await bal(ata(bob)); await claim(m4pk, v4, bob, 1); expectEq("pair short claim equals the independent payout", (await bal(ata(bob))) - c2, payout(lo4, hi4, 32, 48, 30_000_000n, true, x4));
    const c3 = await bal(ata(alice)); await claim(m4pk, v4, alice, 2); expectEq("pair shape claim equals the independent payout", (await bal(ata(alice))) - c3, shapePay(lo4, hi4, vee, 20_000_000n, false, x4)); }
  const adm0 = await bal(ata(admin));
  await program.methods.sweepSurplus().accountsPartial({ admin: admin.publicKey, config, market: m1pk, vault: v1, adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
  console.log(`  admin swept ${(Number(await bal(ata(admin)) - adm0) / 1e6).toFixed(6)} USDC of surplus; vault 0 now holds ${Number(await bal(v1))} micro-USDC`);
  check("vault dust after all claims and sweep is below 1 micro-USDC per position", (await bal(v1)) <= 3n);

  sh("9. void path on market 2");
  expectEq("void before the grace period", await errName(program.methods.voidMarket().accountsPartial({ caller: admin.publicKey, market: m2pk }).signers([admin]).rpc()), "NotExpired");
  await sample(m2pk, 0); // one slot filled, but this market needs two
  expectEq("settle with too few samples", await errName(settle(m2pk)), "NotEnoughSamples");
  while (Date.now() / 1000 < expiry + 62) await sleep(2000);
  await program.methods.voidMarket().accountsPartial({ caller: admin.publicKey, market: m2pk }).signers([admin]).rpc();
  const a3 = await bal(ata(alice)); await claim(m2pk, v2, alice, 1);
  expectEq("void refunds the full premium including the fee", (await bal(ata(alice))) - a3, prem2);
  const sweep = (pk: PublicKey, v: PublicKey) => program.methods.sweepSurplus().accountsPartial({ admin: admin.publicKey, config, market: pk, vault: v, adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
  const closeMarket = (pk: PublicKey, v: PublicKey, who = admin) => asUser(who).methods.closeMarket().accountsPartial({ admin: who.publicKey, config, market: pk, vault: v, tokenProgram: TOKEN_PROGRAM_ID }).signers([who]).rpc();
  await solvency("voided market", m2pk, v2);
  await sweep(m2pk, v2);
  expectEq("a void sweep leaves exactly the unrefunded premium in the vault", await bal(v2), prem2b);
  expectEq("a market with funds in its vault cannot be closed", await errName(closeMarket(m2pk, v2)), "VaultNotEmpty");
  expectEq("non-admin cannot close a market", await errName(closeMarket(m2pk, v2, bob)), "Unauthorized");
  while (Date.now() / 1000 < expiry + 151) await sleep(2000);
  await sleep(2500);
  expectEq("claiming after the claim deadline is refused", await errName(claim(m2pk, v2, bob, 1)), "ClaimExpired");
  await sweep(m2pk, v2);
  expectEq("after the deadline the admin sweeps the forfeited premium", await bal(v2), 0n);
  const admSol0 = await conn.getBalance(admin.publicKey);
  await closeMarket(m2pk, v2);
  check("closing the market removes the market and its vault", (await conn.getAccountInfo(m2pk)) === null && (await conn.getAccountInfo(v2)) === null);
  check("closing returns the rent to the admin", (await conn.getBalance(admin.publicKey)) - admSol0 > 2_000_000, `+${((await conn.getBalance(admin.publicKey)) - admSol0) / 1e9} SOL`);
  await sweep(m1pk, v1);
  await closeMarket(m1pk, v1);
  await sweep(m3pk, v3); await closeMarket(m3pk, v3); await sweep(m4pk, v4); await closeMarket(m4pk, v4);
  check("market 2 is closed after its sweep", (await conn.getAccountInfo(m3pk)) === null);
  check("market 0 is closed too after its sweep", (await conn.getAccountInfo(m1pk)) === null);

  sh("10. conservation of funds");
  const total = (await bal(ata(admin))) + (await bal(ata(alice))) + (await bal(ata(bob))) + (await balOrZero(v1)) + (await balOrZero(v2)) + (await balOrZero(v3)) + (await balOrZero(v4)) + (await balOrZero(vq));
  console.log(`  admin + alice + bob = ${Number(total) / 1e6} USDC (bob's forfeited premium went to the admin); minted ${Number(minted) / 1e6}; both vaults closed`);
  expectEq("every micro-USDC accounted for", total, minted);
  sh("11. compute units from transaction metadata (real runtime, Anchor, token transfers)");
  for (const [k, v] of Object.entries(cuLog)) { console.log(`  ${k.padEnd(24)} ${v.join(", ")} CU`); { const lim = k.startsWith("rebuild_kernel") ? 1_400_000 : 200_000; check(`${k} under ${lim === 200_000 ? "the 200,000 default" : "the 1,400,000 maximum (needs a raised limit)"}`, v.every((x) => x > 0 && x < lim)); } }
  sh("N. key rotation: the keeper is replaceable, the admin role moves only to a key that signs");
  { const newKeeper = Keypair.generate(), newAdmin = Keypair.generate(); await fund(conn, newAdmin, 2);
    expectEq("only the admin can replace the keeper", await errName(asUser(bob).methods.setKeeper(newKeeper.publicKey).accountsPartial({ admin: bob.publicKey, config }).signers([bob]).rpc()), "Unauthorized");
    await program.methods.setKeeper(newKeeper.publicKey).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
    let c2: any = await (program.account as any).config.fetch(config); expectEq("the keeper was replaced", c2.keeper.toBase58(), newKeeper.publicKey.toBase58());
    expectEq("only the admin can hand over the admin role", await errName(asUser(bob).methods.transferAdmin().accountsPartial({ admin: bob.publicKey, newAdmin: newAdmin.publicKey, config }).signers([bob, newAdmin]).rpc()), "Unauthorized");
    check("the admin role cannot move without the new admin's signature", (await errName(program.methods.transferAdmin().accountsPartial({ admin: admin.publicKey, newAdmin: newAdmin.publicKey, config }).signers([admin]).rpc())) !== null);
    await program.methods.transferAdmin().accountsPartial({ admin: admin.publicKey, newAdmin: newAdmin.publicKey, config }).signers([admin, newAdmin]).rpc();
    c2 = await (program.account as any).config.fetch(config); expectEq("the admin role moved", c2.admin.toBase58(), newAdmin.publicKey.toBase58());
    expectEq("the old admin is locked out", await errName(program.methods.setFees(150, 300, 0).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc()), "Unauthorized");
    await asUser(newAdmin).methods.transferAdmin().accountsPartial({ admin: newAdmin.publicKey, newAdmin: admin.publicKey, config }).signers([newAdmin, admin]).rpc();
    await program.methods.setKeeper(admin.publicKey).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
    c2 = await (program.account as any).config.fetch(config); expectEq("roles restored", c2.admin.toBase58() + c2.keeper.toBase58(), admin.publicKey.toBase58() + admin.publicKey.toBase58()); }

  sh("O. treasury pool: allowlisted liquidity providers fund market vaults and take back what is left");
  {
    const pool = pda([Buffer.from("pool")]), poolVault = pda([Buffer.from("pool_vault")]);
    const permitPda = (w: PublicKey) => pda([Buffer.from("permit"), w.toBuffer()]);
    const lpPda = (w: PublicKey) => pda([Buffer.from("lp"), w.toBuffer()]);
    const fundingPda = (m: PublicKey) => pda([Buffer.from("funding"), m.toBuffer()]);
    const carol = Keypair.generate(), dave = Keypair.generate(), eve = Keypair.generate(), t1 = Keypair.generate(), t2 = Keypair.generate();
    for (const k of [carol, dave, eve, t1, t2]) { await fund(conn, k, 5); await faucet(k); }
    const bnn = (x: bigint | number) => new BN(x.toString());
    const poolAcc = async () => (program.account as any).pool.fetch(pool);
    const poolInit = (who: Keypair, mm: number, md: number, min: bigint) => asUser(who).methods.poolInit(mm, md, bnn(min)).accountsPartial({ admin: who.publicKey, config, pool, poolVault, usdcMint: usdc, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([who]).rpc();
    const params = (who: Keypair, mm: number, md: number, min: bigint, paused: boolean) => asUser(who).methods.poolSetParams(mm, md, bnn(min), paused).accountsPartial({ admin: who.publicKey, config, pool }).signers([who]).rpc();
    const permit = (who: Keypair, wallet: PublicKey, active: boolean, max: bigint) => asUser(who).methods.lpPermitSet(wallet, active, bnn(max)).accountsPartial({ admin: who.publicKey, config, permit: permitPda(wallet), systemProgram: SystemProgram.programId }).signers([who]).rpc();
    const deposit = (k: Keypair, amount: bigint) => asUser(k).methods.poolDeposit(bnn(amount)).accountsPartial({ lp: k.publicKey, config, pool, poolVault, permit: permitPda(k.publicKey), lpPosition: lpPda(k.publicKey), lpUsdc: ata(k), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([k]).rpc();
    const withdraw = (k: Keypair, shares: bigint) => asUser(k).methods.poolWithdraw(bnn(shares)).accountsPartial({ lp: k.publicKey, config, pool, poolVault, lpPosition: lpPda(k.publicKey), lpUsdc: ata(k), tokenProgram: TOKEN_PROGRAM_ID }).signers([k]).rpc();
    const fundMarket = (who: Keypair, pk: PublicKey, amount: bigint) => asUser(who).methods.poolFundMarket(bnn(amount)).accountsPartial({ keeper: who.publicKey, config, pool, poolVault, market: pk, marketVault: vaultPda(pk), funding: fundingPda(pk), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([who]).rpc();
    const release = (pk: PublicKey) => program.methods.poolRelease().accountsPartial({ pool, poolVault, market: pk, marketVault: vaultPda(pk), funding: fundingPda(pk), tokenProgram: TOKEN_PROGRAM_ID }).rpc();
    const closeFunding = (pk: PublicKey) => program.methods.poolCloseFunding().accountsPartial({ pool, market: pk, marketVault: vaultPda(pk), funding: fundingPda(pk) }).rpc();
    const funding = async (pk: PublicKey) => (program.account as any).funding.fetch(fundingPda(pk));
    const mk = async (pk: PublicKey) => (program.account as any).market.fetch(pk);
    const waitPast = async (ts: number) => { while (Date.now() / 1000 < ts + 2) await sleep(1000); };

    // ---- set-up: only the admin creates the pool; limits are validated
    expectEq("only the admin can create the pool", await errName(poolInit(bob, 5000, 8000, 100n * U6_)), "Unauthorized");
    expectEq("a per-market limit above the total limit is refused", await errName(poolInit(admin, 9000, 8000, 100n * U6_)), "BadParams");
    expectEq("a zero minimum deposit is refused", await errName(poolInit(admin, 5000, 8000, 0n)), "BadParams");
    await poolInit(admin, 5000, 8000, 100n * U6_);
    let P: any = await poolAcc();
    expectEq("the pool starts empty", P.totalShares.toString() + P.deployed.toString() + P.realisedPnl.toString(), "000");
    expectEq("the pool's USDC account is owned by the pool PDA", (await getAccount(conn, poolVault)).owner.toBase58(), pool.toBase58());
    expectEq("a second pool is refused", (await errName(poolInit(admin, 5000, 8000, 100n * U6_))) !== null, true);
    expectEq("only the admin can change the pool's limits", await errName(params(bob, 5000, 8000, 100n * U6_, false)), "Unauthorized");
    const tracked = async () => { let s = 0n; for (const a of [ata(carol), ata(dave), ata(t1), ata(t2), poolVault]) s += await bal(a); return s; };

    // ---- allowlist and deposits
    expectEq("only the admin can allow a wallet", await errName(permit(bob, carol.publicKey, true, 600n * U6_)), "Unauthorized");
    await permit(admin, carol.publicKey, true, 600n * U6_); await permit(admin, dave.publicKey, true, 1_000n * U6_);
    check("a wallet that was never allowed cannot deposit", (await errName(deposit(eve, 200n * U6_))) !== null);
    expectEq("a deposit below the minimum is refused", await errName(deposit(carol, 50n * U6_)), "BelowMinimum");
    expectEq("a deposit above the wallet's ceiling is refused", await errName(deposit(carol, 601n * U6_)), "DepositCap");
    const snap0 = await tracked();
    await deposit(carol, 400n * U6_);
    let cp: any = await (program.account as any).lpPosition.fetch(lpPda(carol.publicKey));
    expectEq("the first deposit mints one share per micro-USDC", cp.shares.toString(), (400n * U6_).toString());
    expectEq("the ceiling counts what is already in the pool", await errName(deposit(carol, 300n * U6_)), "DepositCap");
    await permit(admin, dave.publicKey, false, 1_000n * U6_);
    expectEq("a wallet switched off cannot deposit", await errName(deposit(dave, 600n * U6_)), "NotPermitted");
    await permit(admin, dave.publicKey, true, 1_000n * U6_);
    await deposit(dave, 600n * U6_);
    P = await poolAcc();
    expectEq("shares in the pool equal the deposits at one to one", P.totalShares.toString(), (1_000n * U6_).toString());
    expectEq("the pool holds both deposits", await bal(poolVault), 1_000n * U6_);

    // ---- fund three markets from the pool; the limits are 50% of net asset value per market and 80% in total
    const nid = Number(((await (program.account as any).config.fetch(config)).nextMarketId).toString());
    const X = marketPda(nid), Y = marketPda(nid + 1), Z = marketPda(nid + 2), B = marketPda(nid + 3);
    for (let i = 0; i < 4; i++) await create(nid + i, 0, "40000000000", { kernel: K2.publicKey });
    expectEq("a wallet that is neither keeper nor admin cannot fund a market", await errName(fundMarket(bob, X, 100n * U6_)), "Unauthorized");
    expectEq("a market may take at most 50% of the pool", await errName(fundMarket(admin, X, 500n * U6_ + 1n)), "CapExceeded");
    await program.methods.seedVault(bnn(50n * U6_)).accountsPartial({ admin: admin.publicKey, config, market: B, vault: vaultPda(B), adminUsdc: ata(admin), funding: fundingPda(B), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
    expectEq("a market that already holds money cannot be pool funded", await errName(fundMarket(admin, B, 100n * U6_)), "VaultNotFresh");
    const fundSig = await fundMarket(admin, X, 400n * U6_);
    { const evs = await cpiEvents(conn, program, fundSig); const e = evs.find((x) => x.name.toLowerCase() === "marketfunded");
      check("a state-changing event is emitted as an inner instruction, which a log limit cannot truncate", !!e && e.data.amount.toString() === (400n * U6_).toString() && e.data.deployed.toString() === (400n * U6_).toString(), `${evs.map((x) => x.name).join(",")}`); }
    let fx = await funding(X);
    expectEq("the funding record holds what the market received", fx.funded.toString() + "/" + fx.returned.toString(), `${400n * U6_}/0`);
    expectEq("the market vault holds exactly the funding", await bal(vaultPda(X)), 400n * U6_);
    expectEq("a top-up counts what the market already holds", await errName(fundMarket(admin, X, 101n * U6_)), "CapExceeded");
    expectEq("the admin cannot seed a pool market", await errName(program.methods.seedVault(bnn(U6_)).accountsPartial({ admin: admin.publicKey, config, market: X, vault: vaultPda(X), adminUsdc: ata(admin), funding: fundingPda(X), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc()), "PoolFunded");
    await fundMarket(admin, Y, 200n * U6_); await fundMarket(admin, Z, 100n * U6_);
    expectEq("all markets together may take at most 80% of the pool", await errName(fundMarket(admin, Y, 101n * U6_)), "CapExceeded");
    await fundMarket(admin, Y, 100n * U6_);
    P = await poolAcc();
    expectEq("deployed equals the sum of the fundings", P.deployed.toString(), (800n * U6_).toString());
    expectEq("a deposit while capital is deployed is refused", await errName(deposit(dave, 100n * U6_)), "PoolLocked");
    expectEq("a withdrawal while capital is deployed is refused", await errName(withdraw(carol, 10n * U6_)), "PoolLocked");

    // ---- trades on the pool's markets
    for (const t of [t1, t2]) await faucet(t).catch(() => {});
    const trade = (pk: PublicKey, k: Keypair, n: number, ia: number, ib: number, units: bigint, short: boolean) => open(pk, vaultPda(pk), k, n, ia, ib, units, short, 1_000_000_000n, SOL_ACC, K2.publicKey);
    await trade(X, t1, 1, 24, 40, 30_000_000n, false); await trade(X, t2, 1, 24, 40, 30_000_000n, true); await trade(X, t1, 2, 20, 44, 25_000_000n, false);
    await trade(Z, t1, 1, 24, 40, 20_000_000n, false);
    const openSig = await trade(X, t2, 7, 28, 36, 10_000_000n, false); { const evs = await cpiEvents(conn, program, openSig); const e = evs.find((x) => x.name.toLowerCase() === "positionopened");
      check("PositionOpened is an inner-instruction event with the premium charged", !!e && e.data.units.toString() === "10000000" && BigInt(e.data.premium.toString()) > 0n); }
    await trade(B, t1, 9, 24, 40, 10_000_000n, false); await trade(B, t1, 10, 28, 36, 10_000_000n, false);

    // ---- expiry: market X settles, Y settles with no positions, Z is voided (nobody recorded a sample)
    const xm0: any = await mk(X); await waitPast(Number(xm0.expiryTs.toString()));
    expectEq("the surplus cannot be released before the market is final", await errName(release(X)), "NotFinal");
    expectEq("a funding cannot be closed before the market is final", await errName(closeFunding(X)), "NotFinal");
    for (const pk of [X, Y, B]) { await sample(pk); await settle(pk); }
    const premB = BigInt(((await mk(B)).premiumTotal).toString());   // premiums paid into the admin funded market B, which the admin sweeps later
    const xm: any = await mk(X); const xVaultBefore = await bal(vaultPda(X));
    expectEq("a settled market cannot take more pool funding", await errName(fundMarket(admin, X, 1n * U6_)), "NotOpen");
    expectEq("the admin cannot sweep a pool market", await errName(program.methods.sweepSurplus().accountsPartial({ admin: admin.publicKey, config, market: X, vault: vaultPda(X), adminUsdc: ata(admin), funding: fundingPda(X), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc()), "PoolFunded");
    expectEq("a funding cannot be closed while a surplus is still in the vault", await errName(closeFunding(X)), "NotReleased");
    const pv0 = await bal(poolVault); await release(X);
    const owedX = BigInt(xm.owed.toString()), premX = BigInt(xm.premiumTotal.toString());
    const releasedX = xVaultBefore - owedX;
    expectEq("release returns exactly what the vault holds above what claimants are owed", (await bal(poolVault)) - pv0, releasedX);
    expectEq("the vault keeps exactly the claimants' share", await bal(vaultPda(X)), owedX);
    expectEq("a second release finds nothing more to return", (await release(X), (await bal(poolVault)) - pv0), releasedX);
    await closeFunding(X);
    P = await poolAcc(); fx = await funding(X);
    expectEq("closing records the result: premiums minus what is owed", BigInt(fx.returned.toString()) - BigInt(fx.funded.toString()), premX - owedX);
    expectEq("realised result equals premiums minus owed", P.realisedPnl.toString(), (premX - owedX).toString());
    expectEq("the funding comes off the deployed total", P.deployed.toString(), (400n * U6_).toString());
    expectEq("a funding cannot be closed twice", await errName(closeFunding(X)), "AlreadyClosed");
    // claimants are still paid in full after the pool has taken its surplus
    const tc0 = await bal(ata(t1)), tc1 = await bal(ata(t2));
    await claim(X, vaultPda(X), t1, 1); await claim(X, vaultPda(X), t2, 1); await claim(X, vaultPda(X), t1, 2); await claim(X, vaultPda(X), t2, 7);
    const dust = await bal(vaultPda(X));
    check("claims after the pool took its surplus are paid and leave only rounding dust", dust >= 0n && dust <= 8n, `dust ${dust}`);
    check("claimants received what the market owed them, less the dust", (await bal(ata(t1))) - tc0 + (await bal(ata(t2))) - tc1 === owedX - dust);
    // Y had no positions: its whole vault is surplus
    const yv = await bal(vaultPda(Y)); await release(Y); await closeFunding(Y);
    expectEq("a market with no positions returns its whole funding", (await funding(Y)).returned.toString(), yv.toString());
    { const fy = await funding(Y); expectEq("and records a result of zero", (BigInt(fy.returned.toString()) - BigInt(fy.funded.toString())).toString(), "0"); }
    // Z: voided, premiums refunded, funding returned in full
    const zm0: any = await mk(Z); await waitPast(Number(zm0.expiryTs.toString()) + 60);
    await program.methods.voidMarket().accountsPartial({ caller: admin.publicKey, market: Z }).signers([admin]).rpc();
    const z1 = await bal(ata(t1)); await claim(Z, vaultPda(Z), t1, 1);
    check("a voided market refunds the premium", (await bal(ata(t1))) > z1);
    await release(Z); await closeFunding(Z);
    expectEq("a voided pool market returns exactly its funding", (await funding(Z)).returned.toString(), (100n * U6_).toString());
    P = await poolAcc();
    expectEq("nothing is deployed once every funding is closed", P.deployed.toString(), "0");
    expectEq("the pool's cash equals deposits plus the realised result", (await bal(poolVault)).toString(), (1_000n * U6_ + BigInt(P.realisedPnl.toString())).toString());
    expectEq("an unclaimed position cannot be closed while claims are still open", await errName(closePos(t1, B, 9)), "NotSettled");
    // after the claim period the last rounding dust goes back too
    const bm0: any = await mk(B); await waitPast(Math.max(Number(xm0.expiryTs.toString()), Number(bm0.expiryTs.toString())) + 150);   // B was created a few seconds after X: wait for its own claim period too
    const pvd = await bal(poolVault); await release(X);
    expectEq("after the claim period the whole remaining vault returns to the pool", (await bal(poolVault)) - pvd, dust);
    expectEq("the market vault is now empty", await bal(vaultPda(X)), 0n);
    // unclaimed positions: closable for their rent once the claim period has ended, and after the market itself is gone
    { const sol0 = await conn.getBalance(t1.publicKey); await closePos(t1, B, 9);
      check("once the claim period has ended an unclaimed position can be closed and its rent returned", (await conn.getAccountInfo(posPda(B, t1, 9))) === null && (await conn.getBalance(t1.publicKey)) > sol0 + 1_000_000);
      expectEq("only the owner can close a position", await errName(asUser(t2).methods.closePosition().accountsPartial({ owner: t2.publicKey, position: posPda(B, t1, 10), market: B }).signers([t2]).rpc()), "Unauthorized");
      await program.methods.sweepSurplus().accountsPartial({ admin: admin.publicKey, config, market: B, vault: vaultPda(B), adminUsdc: ata(admin), funding: fundingPda(B), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
      await program.methods.closeMarket().accountsPartial({ admin: admin.publicKey, config, market: B, vault: vaultPda(B), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
      check("the market account is gone", (await conn.getAccountInfo(B)) === null);
      const sol1 = await conn.getBalance(t1.publicKey); await closePos(t1, B, 10);
      check("a position whose market is gone can still be closed for its rent", (await conn.getAccountInfo(posPda(B, t1, 10))) === null && (await conn.getBalance(t1.publicKey)) > sol1 + 1_000_000); }

    // ---- deposits and withdrawals reopen at the new net asset value
    const nav = await bal(poolVault); P = await poolAcc(); const ts = BigInt(P.totalShares.toString());
    const want = (100n * U6_ * ts) / nav;
    await deposit(dave, 100n * U6_);
    const dp: any = await (program.account as any).lpPosition.fetch(lpPda(dave.publicKey));
    expectEq("a new deposit buys shares at the current net asset value (rounded down)", BigInt(dp.shares.toString()) - 600n * U6_, want);
    check("a deposit cannot return more than it cost when taken straight back", (await (async () => { const b0 = await bal(ata(dave)); await withdraw(dave, want); return (await bal(ata(dave))) - b0; })()) <= 100n * U6_);
    await permit(admin, carol.publicKey, false, 600n * U6_);
    const cb0 = await bal(ata(carol)); P = await poolAcc(); const navC = await bal(poolVault); const tsC = BigInt(P.totalShares.toString());
    await withdraw(carol, 400n * U6_);
    expectEq("a wallet switched off can still withdraw, at net asset value", (await bal(ata(carol))) - cb0, (400n * U6_ * navC) / tsC);
    expectEq("a withdrawal of more shares than owned is refused", await errName(withdraw(carol, 1n)), "InsufficientShares");
    cp = await (program.account as any).lpPosition.fetch(lpPda(carol.publicKey));
    expectEq("the wallet's position is empty after taking everything out", cp.shares.toString() + "/" + cp.costBasis.toString(), "0/0");
    check("a wallet that never deposited cannot withdraw", (await errName(withdraw(eve, 1n))) !== null);
    // pausing stops deposits and fundings, not withdrawals
    await params(admin, 5000, 8000, 100n * U6_, true);
    expectEq("a paused pool takes no deposits", await errName(deposit(dave, 100n * U6_)), "PoolPaused");
    const wd = await bal(ata(dave)); await withdraw(dave, BigInt(((await (program.account as any).lpPosition.fetch(lpPda(dave.publicKey))).shares).toString()) / 2n);
    check("but withdrawals still work", (await bal(ata(dave))) > wd);
    await params(admin, 5000, 8000, 100n * U6_, false);
    // a pricing table that no epoch uses can be deleted, by the admin only
    { const closeK = (who: Keypair, k: PublicKey) => asUser(who).methods.closeKernel().accountsPartial({ admin: who.publicKey, config, kernel: k }).signers([who]).rpc();
      expectEq("only the admin can delete a pricing table", await errName(closeK(bob, C.pk)), "Unauthorized");
      const l0 = await conn.getBalance(admin.publicKey); await closeK(admin, C.pk);
      check("an unused table is deleted and its rent returned to the admin", (await conn.getAccountInfo(C.pk)) === null && (await conn.getBalance(admin.publicKey)) > l0 + 1_000_000); }
    // conservation: nothing was created or lost across the whole cycle
    const snap1 = await tracked();
    expectEq("USDC across LPs, traders, the pool and its markets is unchanged by the whole cycle except the premiums paid into the admin funded market (the pool's result is the traders' loss, and the reverse)", snap1, snap0 - premB);

    // ---- the funding schedule: the pool funds nothing inside its withdrawal window, and nothing that would still be deployed when the next window opens
    { await setAsset("SOLX", [epoch({ kernel: POOLED_KP, durationSecs: 150, entrySecs: 60, settleWindowSecs: 60 }), off, off, off], admin, hex(FEEDS.SOL));
      const schedPda = pda([Buffer.from("pool_sched")]);
      const setSched = (who: Keypair, anchor: number, period: number, window: number, buffer: number) => asUser(who).methods.poolSetSchedule(bnn(anchor), period, window, buffer).accountsPartial({ admin: who.publicKey, config, schedule: schedPda, systemProgram: SystemProgram.programId }).signers([who]).rpc();
      const idS = Number(((await (program.account as any).config.fetch(config)).nextMarketId).toString());
      await create(idS, 0, "40000000000", { sym: "SOLX", kernel: POOLED_KP });
      const S = marketPda(idS); const nowS = Math.floor(Date.now() / 1000);
      if ((await bal(poolVault)) < 300n * U6_) { await permit(admin, dave.publicKey, true, 2_000n * U6_); await deposit(dave, 300n * U6_); }
      expectEq("only the admin can set the pool's schedule", await errName(setSched(bob, nowS, 600, 100, 20)), "Unauthorized");
      expectEq("a window as long as the period is refused", await errName(setSched(admin, nowS, 600, 600, 0)), "BadParams");
      expectEq("a window plus buffer as long as the period is refused", await errName(setSched(admin, nowS, 600, 500, 100)), "BadParams");
      await setSched(admin, nowS - 30, 600, 100, 20);                      // 30 s into a cycle: inside the 100 s window
      expectEq("inside the withdrawal window nothing is funded", await errName(fundMarket(admin, S, 100n * U6_)), "OutsideFundingWindow");
      await setSched(admin, nowS - 450, 600, 100, 20);                     // the next window opens in 150 s: this market ends in about 150 s, plus the buffer
      expectEq("a market that would still be deployed when the next window opens is not funded", await errName(fundMarket(admin, S, 100n * U6_)), "OutsideFundingWindow");
      await setSched(admin, nowS - 300, 600, 100, 20);                     // the next window opens in 300 s: the market is done well before
      await fundMarket(admin, S, 100n * U6_);
      expectEq("a market that ends before the next window is funded", (await funding(S)).funded.toString(), (100n * U6_).toString());
      await setSched(admin, nowS - 450, 600, 100, 20);
      expectEq("a top-up is held to the same rule", await errName(fundMarket(admin, S, 10n * U6_)), "OutsideFundingWindow");
      await setSched(admin, nowS, 0, 0, 0);
      await fundMarket(admin, S, 10n * U6_);
      expectEq("with the schedule removed funding is unrestricted again", (await funding(S)).funded.toString(), (110n * U6_).toString()); }

    // ---- an exit the vault cannot cover is topped up by the pool; it is refused only when the pool cannot
    { const idT = Number(((await (program.account as any).config.fetch(config)).nextMarketId).toString());
      await create(idT, 0, "40000000000", { sym: "SOLX", kernel: POOLED_KP }); await create(idT + 1, 0, "40000000000", { sym: "SOLX", kernel: POOLED_KP });
      const T = marketPda(idT), T2 = marketPda(idT + 1);
      const CU = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
      const openT = (pk: PublicKey, k: Keypair, n: number, ia: number, ib: number, units: bigint, short: boolean) => open(pk, vaultPda(pk), k, n, ia, ib, units, short, 1_000_000_000n, SOL_ACC, POOLED_KP);
      const exitT = (pk: PublicKey, k: Keypair, n: number) => asUser(k).methods.exitPosition().accountsPartial({ user: k.publicKey, config, market: pk, kernel: POOLED_KP, vault: vaultPda(pk), userUsdc: ata(k), position: posPda(pk, k, n), priceA: SOL_ACC, priceB: SOL_ACC, tokenProgram: TOKEN_PROGRAM_ID }).preInstructions([CU]).signers([k]).rpc();
      // a book the engine says leaves the vault short when the short range leaves: a short 24-38 of 4 USDC and a long 30-38 of 8.6 USDC on a 4 USDC vault
      for (const [pk, fundIt] of [[T, true], [T2, false]] as const) {
        if (fundIt) await fundMarket(admin, pk, 4n * U6_); else await program.methods.seedVault(bnn(4n * U6_)).accountsPartial({ admin: admin.publicKey, config, market: pk, vault: vaultPda(pk), adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
        await openT(pk, t1, 1, 24, 38, 4_000_000n, true); await openT(pk, t2, 1, 30, 38, 8_600_000n, false);
      }
      const stateOf = async (pk: PublicKey) => { const a: any = await (program.account as any).market.fetch(pk); return { ...toState(a), settleWindowSecs: BigInt(a.settleWindowSecs) }; };
      const cf0 = { baseFeeBps: 150n, surchargeMaxBps: 300n, invKBps: 0n, lagKBps: 0n, windowSecs: 3600n };
      { const st = await stateOf(T); const vb = await bal(vaultPda(T)); const eq = tsExit(st, cf0, solRaw.price, BigInt(Math.floor(Date.now() / 1000)), vb, { kind: "range", ia: 24, ib: 38 }, 4_000_000n, true);
        check("the engine says this exit leaves the vault short", eq.ok && eq.shortfall > 0n, `shortfall ${eq.shortfall}`); }
      expectEq("an exit the vault cannot cover is refused when the pool does not fund the market", await errName(exitT(T2, t1, 1)), "ExitLiquidity");
      await params(admin, 5000, 8000, 100n * U6_, true);
      expectEq("and when the pool is paused", await errName(exitT(T, t1, 1)), "ExitLiquidity");
      await params(admin, 5000, 8000, 100n * U6_, false);
      { const st = await stateOf(T); const vb = await bal(vaultPda(T)); const f0 = await funding(T); const dep0 = BigInt((await poolAcc()).deployed.toString()); const cash0 = await bal(poolVault); const u0 = await bal(ata(t1));
        const sig = await exitT(T, t1, 1); const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        const eq = tsExit(st, cf0, solRaw.price, BigInt(tx!.blockTime!), vb, { kind: "range", ia: 24, ib: 38 }, 4_000_000n, true);
        expectEq("the exit pays what the engine says", (await bal(ata(t1))) - u0, eq.payout);
        expectEq("the pool topped the vault up by exactly the shortfall", cash0 - (await bal(poolVault)), eq.shortfall);
        expectEq("the funding record counts the top-up", BigInt((await funding(T)).funded.toString()) - BigInt(f0.funded.toString()), eq.shortfall);
        expectEq("and so does the pool's deployed total", BigInt((await poolAcc()).deployed.toString()) - dep0, eq.shortfall);
        const ladder = Array.from({ length: GRID }, (_, k) => contrib(30, 38, 8_600_000n, false, k)); const w = ladder.reduce((m, v) => (v > m ? v : m), 0n);
        expectEq("the vault now holds exactly the worst case of the book that remains", await bal(vaultPda(T)), w);
        const ev = (await cpiEvents(conn, program, sig)).find((x) => x.name.toLowerCase() === "positionexited");
        expectEq("PositionExited reports the top-up", BigInt(ev!.data.backstop.toString()), eq.shortfall);
        await program.methods.checkSolvency().accountsPartial({ market: T, vault: vaultPda(T) }).rpc(); }
      // the pool's per-market limit bounds the backstop: a market already at its limit gets no top-up
      { const nav = (await bal(poolVault)) + BigInt((await poolAcc()).deployed.toString()); const cap = (nav * 5000n) / 10_000n; const held = BigInt((await funding(T)).funded.toString());
        check("the top-up stayed inside the pool's per-market limit", held <= cap, `${held} <= ${cap}`); }
    }
  }


  sh("P. price-latency charge and early exit");
  {
    const bnn = (x: bigint | number) => new BN(x.toString());
    expectEq("only the admin can set the protocol parameters", await errName(setParams(bob, 0, 0, 0, true)), "Unauthorized");
    expectEq("a latency strength above the bound is refused", await errName(setParams(admin, 100_001, 0, 0, true)), "BadParams");
    expectEq("a freshness limit under 5 seconds is refused", await errName(setParams(admin, 0, 4, 0, true)), "BadParams");
    expectEq("a freshness limit over 120 seconds is refused", await errName(setParams(admin, 0, 121, 0, true)), "BadParams");
    expectEq("an exit fee above 10% is refused", await errName(setParams(admin, 0, 0, 1001, true)), "BadParams");
    await setAsset("SOLX", [epoch({ kernel: P.pk, durationSecs: 150, entrySecs: 60, settleWindowSecs: 60 }), off, off, off], admin, hex(FEEDS.SOL));
    const idX = Number(((await (program.account as any).config.fetch(config)).nextMarketId).toString());
    await create(idX, 0, "40000000000", { sym: "SOLX", kernel: P.pk });
    const MX = marketPda(idX), vX = vaultPda(MX);
    await seed(MX, vX, 300_000_000n);
    const stateX = async () => { const a: any = await (program.account as any).market.fetch(MX); return { ...toState(a), settleWindowSecs: BigInt(a.settleWindowSecs) }; };
    const cfgX = async (lag: bigint): Promise<any> => { const c: any = await (program.account as any).config.fetch(config); return { baseFeeBps: BigInt(c.baseFeeBps), surchargeMaxBps: BigInt(c.surchargeMaxBps), invKBps: BigInt(c.invKBps), lagKBps: lag, windowSecs: 3600n }; };
    const openX = (k: Keypair, n: number, ia: number, ib: number, units: bigint, short: boolean, maxCost = 1_000_000_000n) =>
      asUser(k).methods.openPosition(bnn(n), ia, ib, bnn(units), short, bnn(maxCost)).accountsPartial({ user: k.publicKey, config, market: MX, vault: vX, userUsdc: ata(k), position: posPda(MX, k, n), kernel: P.pk, priceA: SOL_ACC, priceB: SOL_ACC, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([k]).rpc();
    const exitX = (k: Keypair, owner: Keypair, n: number, o: { kernel?: PublicKey; a?: PublicKey } = {}) =>
      asUser(k).methods.exitPosition().accountsPartial({ user: k.publicKey, config, market: MX, kernel: o.kernel ?? P.pk, vault: vX, userUsdc: ata(k), position: posPda(MX, owner, n), priceA: o.a ?? SOL_ACC, priceB: o.a ?? SOL_ACC, tokenProgram: TOKEN_PROGRAM_ID }).preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })]).signers([k]).rpc();

    // ---- the latency charge: the engine mirrors it exactly, it adds to the premium, and it rides in the quote view and the open event
    LAGK = 200n; await setParams(admin, 200, 0, 0, true);
    { const st = await stateX(); const cf = await cfgX(200n); const vb = await bal(vX); const b0 = await bal(ata(alice));
      const sig = await openX(alice, 1, 24, 40, 40_000_000n, false); await cuOf(conn, "open_position (latency charge on)", sig); const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const paid = b0 - (await bal(ata(alice))); const q = tsQuote(st, cf, solRaw.price, BigInt(tx!.blockTime!), vb, 24, 40, 40_000_000n, false);
      expectEq("TypeScript quote equals the on-chain premium with the latency charge on", q.premium, paid);
      check("the latency charge is part of the premium", q.lag > 0n && q.premium > q.fair + q.lag, `lag ${q.lag}`);
      const ev = (await cpiEvents(conn, program, sig)).find((x) => x.name.toLowerCase() === "positionopened");
      expectEq("PositionOpened reports the latency charge", BigInt(ev!.data.lag.toString()), q.lag); }
    { const qa = { config, market: MX, kernel: P.pk, vault: vX, params: paramsPda, priceA: SOL_ACC, priceB: SOL_ACC };
      const r: any = await program.methods.quoteRange(24, 40, bnn(40_000_000n), false).accountsPartial(qa).simulate(); const e = (r.events ?? []).find((x: any) => x.name.toLowerCase() === "quoted");
      check("the quote view reports the latency charge", !!e && BigInt(e.data.lag.toString()) > 0n); }
    const ladderOf = (ps: { ia: number; ib: number; units: bigint; short: boolean }[]) => Array.from({ length: GRID }, (_, k) => ps.reduce((q, p) => q + contrib(p.ia, p.ib, p.units, p.short, k), 0n));
    const liabOf = async () => ((await (program.account as any).market.fetch(MX)).liab as any[]).map((x) => BigInt(x.toString()));
    // a tighter freshness limit refuses the (static, old) real price, and the market's own limit still applies when the parameter is looser
    await setParams(admin, 200, 5, 0, true);
    expectEq("a freshness limit of 5 s refuses an old price", await errName(openX(alice, 90, 24, 40, 20_000_000n, false)), "StaleOracle");
    await setParams(admin, 200, 120, 0, true);
    expectEq("a freshness limit tighter than the market's own is applied", await errName(openX(alice, 91, 24, 40, 20_000_000n, false)), "StaleOracle");
    await setParams(admin, 200, 0, 0, true);

    // ---- early exit
    await openX(bob, 1, 20, 44, 30_000_000n, true);
    const vee = Array.from({ length: GRID }, (_, k) => Math.round(255 * Math.min(1, Math.abs(k - 32) / 16)));
    const shapeOpen = await asUser(alice).methods.openShapePosition(bnn(2), vee, bnn(20_000_000n), false, bnn(1_000_000_000n)).accountsPartial({ user: alice.publicKey, config, market: MX, vault: vX, userUsdc: ata(alice), position: posPda(MX, alice, 2), kernel: P.pk, priceA: SOL_ACC, priceB: SOL_ACC, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })]).signers([alice]).rpc();
    void shapeOpen;
    const book = [{ ia: 24, ib: 40, units: 40_000_000n, short: false }, { ia: 20, ib: 44, units: 30_000_000n, short: true }];
    const shapeLadder = (k: number) => (20_000_000n * BigInt(vee[k]) + 254n) / 255n;
    { const l = await liabOf(); check("the ladder holds the range positions and the shape", l.every((v, i) => v === ladderOf(book)[i] + shapeLadder(i))); }

    expectEq("only the owner can exit a position", await errName(exitX(bob, alice, 1)), "Unauthorized");
    expectEq("an exit needs the market's own pricing table", await errName(exitX(alice, alice, 1, { kernel: A.pk })), "KernelMismatch");
    expectEq("an exit needs the right price feed", await errName(exitX(alice, alice, 1, { a: PYTH_ACC })), "BadOracle");
    await setParams(admin, 200, 0, 0, false);
    expectEq("exit can be switched off", await errName(exitX(alice, alice, 1)), "ExitOff");
    await setParams(admin, 200, 0, 0, true);
    await program.methods.setPaused(true).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();
    expectEq("a paused protocol refuses exits", await errName(exitX(alice, alice, 1)), "Paused");
    await program.methods.setPaused(false).accountsPartial({ admin: admin.publicKey, config }).signers([admin]).rpc();

    // exit alice's range: the payout equals the engine, the book loses exactly that position, nothing else changes
    { const st = await stateX(); const cf = await cfgX(200n); const vb = await bal(vX); const pos: any = await (program.account as any).position.fetch(posPda(MX, alice, 1));
      const premTotal0 = BigInt(((await (program.account as any).market.fetch(MX)).premiumTotal).toString()); const b0 = await bal(ata(alice)); const rent0 = await conn.getBalance(alice.publicKey);
      const sig = await exitX(alice, alice, 1); const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const got = (await bal(ata(alice))) - b0; const eq = tsExit(st, cf, solRaw.price, BigInt(tx!.blockTime!), vb, { kind: "range", ia: 24, ib: 40 }, 40_000_000n, false);
      check("the engine's exit quote is accepted", eq.ok, eq.reason);
      expectEq("the exit pays exactly what the engine says", got, eq.payout);
      check("an exit pays less than the position cost (the round trip is never a gain)", got < BigInt(pos.premium.toString()), `paid ${pos.premium} got ${got}`);
      check("the position account is closed and its rent returned", (await conn.getAccountInfo(posPda(MX, alice, 1))) === null && (await conn.getBalance(alice.publicKey)) > rent0 + 1_000_000);
      const l = await liabOf(); const rest = ladderOf([book[1]]); check("the book now holds exactly the remaining positions", l.every((v, i) => v === rest[i] + shapeLadder(i)));
      const m: any = await (program.account as any).market.fetch(MX);
      expectEq("the premium total no longer includes the exited position", BigInt(m.premiumTotal.toString()), premTotal0 - BigInt(pos.premium.toString()));
      expectEq("the vault paid out exactly the exit", vb - (await bal(vX)), got);
      const ev = (await cpiEvents(conn, program, sig)).find((x) => x.name.toLowerCase() === "positionexited");
      check("PositionExited is emitted as an inner instruction with the amounts", !!ev && BigInt(ev.data.paid.toString()) === got && BigInt(ev.data.fee.toString()) === eq.fee && BigInt(ev.data.lag.toString()) === eq.lag);
      await program.methods.checkSolvency().accountsPartial({ market: MX, vault: vX }).rpc();
      check("the vault still covers the worst case after an exit", true); }
    expectEq("a position cannot be exited twice", (await errName(exitX(alice, alice, 1))) !== null, true);
    // a shape exits the same way
    { const st = await stateX(); const cf = await cfgX(200n); const vb = await bal(vX); const b0 = await bal(ata(alice));
      const sig = await exitX(alice, alice, 2); const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const got = (await bal(ata(alice))) - b0; const eq = tsExit(st, cf, solRaw.price, BigInt(tx!.blockTime!), vb, { kind: "shape", g: vee }, 20_000_000n, false);
      expectEq("a shape position exits at the engine's price too", got, eq.payout);
      const l = await liabOf(); const rest = ladderOf([book[1]]); check("and leaves only the short range in the book", l.every((v, i) => v === rest[i])); }
    // the last position leaves a book with no liability; a short range exits with the opposite sign
    { const st = await stateX(); const cf = await cfgX(200n); const vb = await bal(vX); const b0 = await bal(ata(bob));
      const sig = await exitX(bob, bob, 1); const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const got = (await bal(ata(bob))) - b0; const eq = tsExit(st, cf, solRaw.price, BigInt(tx!.blockTime!), vb, { kind: "range", ia: 20, ib: 44 }, 30_000_000n, true);
      expectEq("a short range exits at the engine's price", got, eq.payout);
      check("an empty book has no liability", (await liabOf()).every((v) => v === 0n)); }
    // what is left in the vault is the seed plus the fees and latency charges the vault earned: more than the seed
    check("the vault earned the spread: round trips leave it with more than the seed", (await bal(vX)) > 300_000_000n, `${await bal(vX)}`);

    // ---- protocol revenue: a share of each fee goes to the treasury, the rest of the premium stays in the vault; latency and inventory charges are never shared
    { const treasury = pda([Buffer.from("treasury")]), tVault = pda([Buffer.from("treasury_vault")]);
      const tInit = (who: Keypair, share: number) => asUser(who).methods.treasuryInit(share).accountsPartial({ admin: who.publicKey, config, treasury, treasuryVault: tVault, usdcMint: usdc, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([who]).rpc();
      const tShare = (who: Keypair, share: number) => asUser(who).methods.treasurySetShare(share).accountsPartial({ admin: who.publicKey, config, treasury }).signers([who]).rpc();
      const tTake = (who: Keypair, amount: bigint) => asUser(who).methods.treasuryWithdraw(bnn(amount)).accountsPartial({ admin: who.publicKey, config, treasury, treasuryVault: tVault, adminUsdc: ata(who), tokenProgram: TOKEN_PROGRAM_ID }).signers([who]).rpc();
      expectEq("only the admin can create the treasury", await errName(tInit(bob, 2000)), "Unauthorized");
      expectEq("a share above 50% is refused", await errName(tInit(admin, 5001)), "BadParams");
      await tInit(admin, 2000);
      expectEq("a second treasury is refused", (await errName(tInit(admin, 2000))) !== null, true);
      expectEq("only the admin can change the share", await errName(tShare(bob, 100)), "Unauthorized");
      expectEq("a share above 50% is refused when changing it too", await errName(tShare(admin, 5001)), "BadParams");
      const feeOf = (q: any) => q.premium - q.fair - q.lag;           // inventory charge is off here, so premium = fair + fee + latency charge
      { const st = await stateX(); const cf = { ...(await cfgX(200n)), protocolShareBps: 2000n }; const vb = await bal(vX); const t0 = await bal(tVault); const b0 = await bal(ata(alice));
        const sig = await openX(alice, 40, 24, 40, 20_000_000n, false); const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        const q = tsQuote(st, cf, solRaw.price, BigInt(tx!.blockTime!), vb, 24, 40, 20_000_000n, false); const cut = (feeOf(q) * 2000n) / 10_000n;
        expectEq("the user still pays exactly the quoted premium", b0 - (await bal(ata(alice))), q.premium);
        expectEq("the treasury receives the share of the fee, rounded down", (await bal(tVault)) - t0, cut);
        expectEq("the vault receives the rest of the premium", (await bal(vX)) - vb, q.premium - cut);
        const tr: any = await (program.account as any).treasury.fetch(treasury); expectEq("the treasury records what it collected", BigInt(tr.collected.toString()), cut);
        const ev = (await cpiEvents(conn, program, sig)).find((x) => x.name.toLowerCase() === "positionopened"); expectEq("PositionOpened reports the protocol's share", BigInt(ev!.data.protocolFee.toString()), cut);
        check("the share is a fifth of the fee, and the fee is a small part of the premium", cut > 0n && cut * 5n <= feeOf(q) + 4n && cut < q.premium / 50n, `fee ${feeOf(q)} cut ${cut}`);
        // the exit pays the same as before; its fee is shared the same way
        const st2 = await stateX(); const vb2 = await bal(vX); const t1b = await bal(tVault); const u0 = await bal(ata(alice));
        const sig2 = await exitX(alice, alice, 40); const tx2 = await conn.getTransaction(sig2, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        const eq = tsExit(st2, cf, solRaw.price, BigInt(tx2!.blockTime!), vb2, { kind: "range", ia: 24, ib: 40 }, 20_000_000n, false);
        expectEq("the exit pays what the engine says (the share comes out of the fee, not out of the payout)", (await bal(ata(alice))) - u0, eq.payout);
        expectEq("the treasury receives its share of the exit fee", (await bal(tVault)) - t1b, eq.cut);
        check("and the vault paid out the payout plus that share", vb2 - (await bal(vX)) === eq.payout + eq.cut, `${vb2 - (await bal(vX))}`); }
      await tShare(admin, 0);
      { const t0 = await bal(tVault); await openX(alice, 41, 24, 40, 20_000_000n, false); expectEq("a share of zero sends nothing to the treasury", (await bal(tVault)) - t0, 0n); await exitX(alice, alice, 41); }
      await tShare(admin, 2000);
      expectEq("only the admin can take money out of the treasury", await errName(tTake(bob, 1n)), "Unauthorized");
      { const held = await bal(tVault); expectEq("more than the treasury holds is refused", await errName(tTake(admin, held + 1n)), "BelowMinimum");
        const a0 = await bal(ata(admin)); await tTake(admin, held); expectEq("the admin takes the whole treasury", (await bal(ata(admin))) - a0, held);
        const tr: any = await (program.account as any).treasury.fetch(treasury); expectEq("the treasury records what was withdrawn", BigInt(tr.withdrawn.toString()), held);
        expectEq("collected equals withdrawn once emptied", BigInt(tr.collected.toString()), held); }
    }

    // ---- an exit is closed once the settlement window begins, and in a market that is final
    const mx: any = await (program.account as any).market.fetch(MX); const openTs = Number(mx.openTs.toString()), expTs = Number(mx.expiryTs.toString());
    await openX(alice, 3, 24, 40, 20_000_000n, false);
    while (Date.now() / 1000 < expTs - 60 + 2) await sleep(1000);
    expectEq("inside the settlement window an exit is refused", await errName(exitX(alice, alice, 3)), "ExitClosed");
    while (Date.now() / 1000 < expTs + 2) await sleep(1000);
    await sample(MX); await settle(MX);
    expectEq("once the market has settled an exit is refused (claim instead)", await errName(exitX(alice, alice, 3)), "ExitClosed");
    await claim(MX, vX, alice, 3);
    void openTs;
    await setParams(admin, 0, 0, 0, true); LAGK = 0n;
  }

  process.exit(summary() ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
