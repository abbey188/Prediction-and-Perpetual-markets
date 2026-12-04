// Program-level fuzz test on a local validator with a real cloned Pyth account: random sequences of REAL instructions (ranges, shapes, long and short,
// from several users, across many markets with different grids) with the invariants checked after every accepted trade, then settlement, every claim
// compared with an independent calculation, and conservation of funds. Seeded and repeatable:  SEED=7 pnpm exec tsx src/fuzz.ts
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, createTransferInstruction, getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Transaction } from "@solana/web3.js";
import BN from "bn.js";
import { KERNELS } from "../../app/src/lib/engine/kernels.js";
import { PROGRAM_DATA, PROGRAM_ID, SC, check, errName, expectEq, fund, hex, loadProgram, pda, sh, sleep, summary, testAdmin, u64le } from "./util.js";
import { FEEDS } from "./feeds.js";
import { exitQuote, quoteSpec, contribAt } from "../../app/src/lib/engine/quote.js";

const RPC = process.env.RPC ?? "http://localhost:8899";
const SOL_ACC = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const SEED = Number(process.env.SEED ?? 1), MARKETS = Number(process.env.MARKETS ?? 8), USERS = 5, ENTRY_SECS = Number(process.env.ENTRY ?? 150);
const CU = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });   // a shape is priced three times when the latency charge is on
const rnd = (() => { let a = SEED >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const GRID = 65;

// ---- independent arithmetic (a second implementation of the payout rules)
const nodePrice = (lo: bigint, hi: bigint, k: number) => lo + ((hi - lo) * BigInt(k)) / 64n;
function rangePay(lo: bigint, hi: bigint, ia: number, ib: number, units: bigint, short: boolean, x: bigint): bigint {
  const a = nodePrice(lo, hi, ia), b = nodePrice(lo, hi, ib); let f = x <= a ? 0n : x >= b ? SC : ((x - a) * SC) / (b - a); if (short) f = SC - f; return (units * f) / SC;
}
function shapePay(lo: bigint, hi: bigint, g: number[], units: bigint, short: boolean, x: bigint): bigint {
  let gx: bigint; if (x <= lo) gx = BigInt(g[0]) * SC; else if (x >= hi) gx = BigInt(g[64]) * SC;
  else { const step = (hi - lo) / 64n; let k = Number((x - lo) / step); if (k > 63) k = 63; const xa = nodePrice(lo, hi, k), xb = nodePrice(lo, hi, k + 1); const ga = BigInt(g[k]), gb = BigInt(g[k + 1]);
    gx = ga * SC + ((gb - ga) * SC * (x - xa)) / (xb - xa); if (gx < 0n) gx = 0n; if (gx > 255n * SC) gx = 255n * SC; }
  return (units * (short ? 255n * SC - gx : gx)) / (255n * SC);
}
function randomShape(): number[] {
  const k = Math.floor(rnd() * 5);
  if (k === 0) { const c = 8 + Math.floor(rnd() * 49), w = 2 + rnd() * 9; return Array.from({ length: GRID }, (_, i) => Math.round(255 * Math.exp(-((i - c) ** 2) / (2 * w * w)))); }
  if (k === 1) { const c = 12 + Math.floor(rnd() * 40), h = 6 + Math.floor(rnd() * 20); return Array.from({ length: GRID }, (_, i) => Math.round(255 * Math.max(0, 1 - Math.abs(i - c) / h))); }
  if (k === 2) { const c = 20 + Math.floor(rnd() * 25), h = 8 + Math.floor(rnd() * 14); return Array.from({ length: GRID }, (_, i) => Math.round(255 * Math.min(1, Math.abs(i - c) / h))); }
  if (k === 3) return Array.from({ length: GRID }, () => Math.floor(rnd() * 256));          // arbitrary: often refused as a bad shape or too jagged for the slope cap
  const a = Math.floor(rnd() * 40), b = a + 6 + Math.floor(rnd() * 20); return Array.from({ length: GRID }, (_, i) => (i < a ? 0 : i >= b ? 255 : Math.round((255 * (i - a)) / (b - a))));   // a ramp: a range as a shape
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const admin = testAdmin(), users = Array.from({ length: USERS }, () => Keypair.generate());
  for (const k of [admin, ...users]) await fund(conn, k, 10);
  const program = loadProgram(conn, admin); const asUser = (k: Keypair) => loadProgram(conn, k);
  const config = pda([Buffer.from("config")]), usdc = pda([Buffer.from("usdc")]), mintAuth = pda([Buffer.from("mint_auth")]);
  const ata = (k: Keypair) => getAssociatedTokenAddressSync(usdc, k.publicKey);
  const bal = async (a: PublicKey) => { try { return (await getAccount(conn, a)).amount; } catch { return 0n; } };
  const sym = Array.from(Buffer.concat([Buffer.from("SOL"), Buffer.alloc(5)]));
  sh(`fuzz seed ${SEED}: ${MARKETS} markets, ${USERS} users, entry window ${ENTRY_SECS}s`);

  // ---- setup: protocol, test money, table, asset
  await program.methods.initialize(admin.publicKey, 150, 300, 3600, 50, 60, 3600).accountsPartial({ admin: admin.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, program: PROGRAM_ID, programData: PROGRAM_DATA }).signers([admin]).rpc();
  // the latency charge on at 1% of one sd (the window is the market's own 3,600 s here, so it is a real, large charge), exit on
  await program.methods.setProtocolParams(100, 0, 0, true).accountsPartial({ admin: admin.publicKey, config, params: pda([Buffer.from("params")]), systemProgram: SystemProgram.programId }).signers([admin]).rpc();
  for (const k of [admin, ...users]) await asUser(k).methods.faucet().accountsPartial({ user: k.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, userUsdc: ata(k), faucetState: pda([Buffer.from("faucet"), k.publicKey.toBuffer()]), tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).signers([k]).rpc();
  await program.methods.adminMint(new BN(500_000_000_000)).accountsPartial({ admin: admin.publicKey, config, usdcMint: usdc, mintAuthority: mintAuth, adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
  for (const u of users) await program.provider.sendAndConfirm!(new Transaction().add(createTransferInstruction(ata(admin), ata(u), admin.publicKey, 20_000_000_000)), [admin]);
  const minted = (await bal(ata(admin))) + (await Promise.all(users.map((u) => bal(ata(u))))).reduce((s, x) => s + x, 0n);

  const kRent = await conn.getMinimumBalanceForRentExemption(8 + 16472); const K = Keypair.generate(); const table = KERNELS[5];
  const solRaw = await (async () => { const d = (await conn.getAccountInfo(SOL_ACC))!.data; let o = 8 + 32; o += d[o] === 0 ? 2 : 1; o += 32; return BigInt(d.readBigInt64LE(o)) * 10n ** BigInt(12 + d.readInt32LE(o + 16)); })();   // the real cloned price, parsed independently of the program
  await program.methods.initKernel(sym, 24).accountsPartial({ admin: admin.publicKey, config, kernel: K.publicKey }).preInstructions([SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: K.publicKey, lamports: kRent, space: 8 + 16472, programId: PROGRAM_ID })]).signers([admin, K]).rpc();
  for (let o = 0; o < 2049; o += 100) await program.methods.writeKernel(o, table.slice(o, Math.min(o + 100, 2049)).map((v) => new BN(v.toString()))).accountsPartial({ admin: admin.publicKey, config, kernel: K.publicKey }).signers([admin]).rpc();
  await program.methods.finalizeKernel(new BN(1979), 1025, 6700, new BN(1_764_000_000)).accountsPartial({ admin: admin.publicKey, config, kernel: K.publicKey }).signers([admin]).rpc();
  const assetPda = pda([Buffer.from("asset"), Buffer.from(sym)]);
  const off = { enabled: false, kernel: PublicKey.default, horizonHours: 0, durationSecs: 0, entrySecs: 0, settleWindowSecs: 0, nSlots: 0, minSamples: 0, longAdjBps: 0, shortAdjBps: 0, sigmaMin: new BN(0), sigmaMax: new BN(0), smax: new BN(0) };
  const duration = Math.ceil((ENTRY_SECS * 4) / 3);
  const ep = { enabled: true, kernel: K.publicKey, horizonHours: 24, durationSecs: duration, entrySecs: ENTRY_SECS, settleWindowSecs: 60, nSlots: 1, minSamples: 1, longAdjBps: 0, shortAdjBps: 0, sigmaMin: new BN("5000000000"), sigmaMax: new BN("100000000000"), smax: new BN("200000000000") };
  await program.methods.setAsset(sym, 0, hex(FEEDS.SOL), hex(FEEDS.SOL), [ep, off, off, off]).accountsPartial({ admin: admin.publicKey, config, asset: assetPda, systemProgram: SystemProgram.programId }).signers([admin]).rpc();

  // ---- markets with different grids (different volatility), each seeded with a random vault
  const marketPda = (id: number) => pda([Buffer.from("market"), u64le(id)]); const vaultPda = (m: PublicKey) => pda([Buffer.from("vault"), m.toBuffer()]);
  const mk: { id: number; pk: PublicKey; v: PublicKey; seed: bigint; premiums: bigint; claimed: bigint; exited: bigint; open: boolean }[] = [];
  for (let i = 0; i < MARKETS; i++) {
    const sigma = Math.round((0.01 + rnd() * 0.07) * 1e12);
    await program.methods.createMarket(0, new BN(sigma)).accountsPartial({ authority: admin.publicKey, config, asset: assetPda, kernel: K.publicKey, market: marketPda(i), vault: vaultPda(marketPda(i)), usdcMint: usdc, priceA: SOL_ACC, priceB: SOL_ACC, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, program: PROGRAM_ID, programData: PROGRAM_DATA }).signers([admin]).rpc();
    const seed = BigInt(Math.round(30 + rnd() * 400)) * 1_000_000n;
    await program.methods.seedVault(new BN(seed.toString())).accountsPartial({ admin: admin.publicKey, config, market: marketPda(i), vault: vaultPda(marketPda(i)), adminUsdc: ata(admin), tokenProgram: TOKEN_PROGRAM_ID }).signers([admin]).rpc();
    mk.push({ id: i, pk: marketPda(i), v: vaultPda(marketPda(i)), seed, premiums: 0n, claimed: 0n, exited: 0n, open: true });
  }
  const created = Date.now();
  const solvency = async (m: (typeof mk)[number]) => { const r: any = await program.methods.checkSolvency().accountsPartial({ market: m.pk, vault: m.v }).simulate(); const ev = (r.events ?? []).find((e: any) => e.name.toLowerCase() === "solvency"); return { held: BigInt(ev.data.held.toString()), required: BigInt(ev.data.required.toString()) }; };

  // ---- random trading until the entry window is nearly over
  sh("random trades");
  const ok: string[] = []; const refused: Record<string, number> = {}; const unexpected: string[] = []; let insolvent = 0, nonce = 0, guaranteedLoss = 0, transient = 0;
  const positions: { m: (typeof mk)[number]; u: Keypair; nonce: number; kind: "range" | "shape"; ia: number; ib: number; g: number[]; short: boolean; units: bigint; premium: bigint }[] = [];
  const EXIT_EXPECTED = new Set(["Collateral", "SlopeCap", "TooSmall", "ExitClosed"]); const exitRefused: Record<string, number> = {}; const exitMismatch: string[] = []; let exitsDone = 0, exitProfit = 0, exitAbovePremium = 0;
  const EXPECTED = new Set(["Collateral", "SlopeCap", "PayoutCap", "TooSmall", "BadShape", "BadRange", "GuaranteedLoss"]);
  while (Date.now() - created < (ENTRY_SECS - 25) * 1000) {
    if (rnd() < 0.18 && positions.length) {   // an early exit of a random open position
      const idx = Math.floor(rnd() * positions.length), p = positions[idx];
      const a0: any = await (program.account as any).market.fetch(p.m.pk); const vb = await bal(p.m.v); const cfgA: any = await (program.account as any).config.fetch(config);
      const stateA = { gridLo: BigInt(a0.gridLo.toString()), gridHi: BigInt(a0.gridHi.toString()), sigma: BigInt(a0.sigma.toString()), refPrice: BigInt(a0.refPrice.toString()), openTs: BigInt(a0.openTs.toString()), expiryTs: BigInt(a0.expiryTs.toString()), table, smax: BigInt(a0.smax.toString()), liab: a0.liab.map((x: any) => BigInt(x.toString())), longAdjBps: BigInt(a0.longAdjBps), shortAdjBps: BigInt(a0.shortAdjBps), settleWindowSecs: BigInt(a0.settleWindowSecs) };
      const b0 = await bal(ata(p.u)); let sig = "";
      const e = await errName((async () => { sig = await asUser(p.u).methods.exitPosition().accountsPartial({ user: p.u.publicKey, config, market: p.m.pk, kernel: K.publicKey, vault: p.m.v, userUsdc: ata(p.u), position: pda([Buffer.from("pos"), p.m.pk.toBuffer(), p.u.publicKey.toBuffer(), u64le(p.nonce)]), priceA: SOL_ACC, priceB: SOL_ACC, tokenProgram: TOKEN_PROGRAM_ID }).preInstructions([CU]).signers([p.u]).rpc(); return sig; })());
      if (e === null) {
        const got = (await bal(ata(p.u))) - b0; const tx = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        const cf = { baseFeeBps: BigInt(cfgA.baseFeeBps), surchargeMaxBps: BigInt(cfgA.surchargeMaxBps), invKBps: BigInt(cfgA.invKBps), lagKBps: 100n, windowSecs: 3600n };
        const spec = p.kind === "range" ? { kind: "range" as const, ia: p.ia, ib: p.ib } : { kind: "shape" as const, g: p.g };
        const eq = exitQuote(stateA, cf, BigInt(solRaw), BigInt(tx!.blockTime!), vb, spec, p.units, p.short);
        if (!eq.ok || eq.payout !== got) exitMismatch.push(`market ${p.m.id}: paid ${got} engine ${eq.ok ? eq.payout : eq.reason}`);
        // a round trip at one moment never pays: what the vault pays for the position now is below what it would charge for the same position now.
        // (Compared with the original premium it can be higher, legitimately: time passing or the price moving can raise the position's model value.)
        const without = { ...stateA, liab: stateA.liab.map((v: bigint, k: number) => v - contribAt(spec, p.units, p.short, k)) };
        const entryNow = quoteSpec(without, cf, BigInt(solRaw), BigInt(tx!.blockTime!), vb - got, spec, p.units, p.short);
        if (entryNow.ok && got >= entryNow.premium) exitProfit++;
        if (got >= p.premium) exitAbovePremium++;
        p.m.exited += got; positions.splice(idx, 1); exitsDone++;
        const s = await solvency(p.m); if (s.held < s.required) { insolvent++; console.log(`  INSOLVENT after exit, market ${p.m.id}: held ${s.held} required ${s.required}`); }
      } else if (EXIT_EXPECTED.has(e)) exitRefused[e] = (exitRefused[e] ?? 0) + 1; else unexpected.push(`exit -> ${e}`);
      continue;
    }
    const m = pick(mk), u = pick(users), short = rnd() < 0.5, n = ++nonce; const isShape = rnd() < 0.4;
    const units = BigInt(Math.round(Math.exp(Math.log(1) + rnd() * (Math.log(120) - Math.log(1))) * 1e6));
    const ia = Math.floor(rnd() * 58), ib = Math.min(64, ia + 4 + Math.floor(rnd() * 40)); const g = isShape ? randomShape() : [];
    const accs = { user: u.publicKey, config, market: m.pk, vault: m.v, userUsdc: ata(u), position: pda([Buffer.from("pos"), m.pk.toBuffer(), u.publicKey.toBuffer(), u64le(n)]), kernel: K.publicKey, priceA: SOL_ACC, priceB: SOL_ACC, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId };
    const before = await bal(ata(u));
    const e = await errName(isShape ? asUser(u).methods.openShapePosition(new BN(n), g, new BN(units.toString()), short, new BN("1000000000000")).accountsPartial(accs).preInstructions([CU]).signers([u]).rpc()
                                   : asUser(u).methods.openPosition(new BN(n), ia, ib, new BN(units.toString()), short, new BN("1000000000000")).accountsPartial(accs).preInstructions([CU]).signers([u]).rpc());
    // a web3.js confirmation-socket glitch ("Unknown action") says nothing about the program: look at the chain to see whether the position exists
    const landed = e !== null && /Unknown action/.test(e) ? !!(await conn.getAccountInfo(accs.position)) : false;
    if (e !== null && /Unknown action/.test(e) && !landed) { transient++; continue; }
    if (e === null || landed) {
      const premium = before - (await bal(ata(u))); m.premiums += premium; positions.push({ m, u, nonce: n, kind: isShape ? "shape" : "range", ia, ib, g, short, units, premium }); ok.push(`${isShape ? "shape" : "range"}`);
      const s = await solvency(m); if (s.held < s.required) { insolvent++; console.log(`  INSOLVENT market ${m.id}: held ${s.held} required ${s.required}`); }
      if (premium <= 0n || premium >= units) { guaranteedLoss++; unexpected.push(`premium ${premium} not inside (0, units ${units})`); }   // the program refuses a position that costs more than it can pay
    } else if (EXPECTED.has(e)) refused[e] = (refused[e] ?? 0) + 1; else unexpected.push(`${isShape ? "shape" : "range"} -> ${e} (market ${m.id}, ${isShape ? "" : `nodes ${ia}-${ib}, `}${short ? "short" : "long"}, units ${units}, nonce ${n})`);
  }
  console.log(`  ${ok.length} accepted (${ok.filter((x) => x === "shape").length} shapes), refused:`, refused, "| positions per market:", mk.map((m) => positions.filter((p) => p.m === m).length).join(","));
  check("every accepted trade left the vault able to pay the worst case (check_solvency)", insolvent === 0 && ok.length > 20, `${ok.length} trades`);
  check("no accepted position costs more than its maximum payout", guaranteedLoss === 0);
  if (transient) console.log(`  ${transient} sends ended in a client-side confirmation error and left no position on chain (skipped)`);
  console.log(`  ${exitsDone} early exits accepted, refused:`, exitRefused);
  check("the fuzz exercised early exits", exitsDone > 0, `${exitsDone}`);
  check("every exit paid exactly what the engine says", exitMismatch.length === 0, exitMismatch.slice(0, 3).join("; "));
  check("an exit never pays as much as buying the same position at that moment would cost", exitProfit === 0, `${exitProfit}`);
  console.log(`  ${exitAbovePremium} exits paid more than the original premium (the position had gained model value: time or price moved in its favour)`);
  check("every refusal was a designed guard, no unexpected error", unexpected.length === 0, unexpected.slice(0, 3).join("; "));
  check("the fuzz exercised both guards (collateral and slope cap) and accepted trades", (refused.Collateral ?? 0) + (refused.SlopeCap ?? 0) > 0 && ok.length > 0, JSON.stringify(refused));

  // ---- settle every market
  sh("settlement");
  while (Date.now() - created < (duration + 3) * 1000) await sleep(1500);
  for (const m of mk) { await program.methods.recordSample(0).accountsPartial({ caller: admin.publicKey, market: m.pk, priceA: SOL_ACC, priceB: SOL_ACC }).signers([admin]).rpc(); await program.methods.settle().accountsPartial({ caller: admin.publicKey, market: m.pk }).signers([admin]).rpc(); }
  let solventSettled = true; for (const m of mk) { const s = await solvency(m); if (s.held < s.required) solventSettled = false; }
  check("every settled market's vault covers what it owes", solventSettled);
  const results = new Map<number, { x: bigint; lo: bigint; hi: bigint }>(); let owedOk = true, owedDetail = "";
  for (const m of mk) {
    const a: any = await (program.account as any).market.fetch(m.pk); const lo = BigInt(a.gridLo.toString()), hi = BigInt(a.gridHi.toString()), x = BigInt(a.settlementPrice.toString()); results.set(m.id, { x, lo, hi });
    const mine = positions.filter((p) => p.m === m); const exact = mine.reduce((s, p) => s + (p.kind === "range" ? rangePay(lo, hi, p.ia, p.ib, p.units, p.short, x) : shapePay(lo, hi, p.g, p.units, p.short, x)), 0n); const owed = BigInt(a.owed.toString());
    if (!(owed >= exact && owed <= exact + 2n * BigInt(mine.length) + 2n)) { owedOk = false; owedDetail += ` m${m.id}: owed ${owed} exact ${exact};`; }
  }
  check("owed covers the independent payout total of every market, with rounding dust only", owedOk, owedDetail);

  // ---- claims in random order, each compared with the independent payout
  sh("claims");
  const order = positions.slice().sort(() => rnd() - 0.5); let mismatches = 0;
  for (const p of order) {
    const r = results.get(p.m.id)!; const want = p.kind === "range" ? rangePay(r.lo, r.hi, p.ia, p.ib, p.units, p.short, r.x) : shapePay(r.lo, r.hi, p.g, p.units, p.short, r.x);
    const before = await bal(ata(p.u));
    await asUser(p.u).methods.claim().accountsPartial({ user: p.u.publicKey, market: p.m.pk, vault: p.m.v, userUsdc: ata(p.u), config, position: pda([Buffer.from("pos"), p.m.pk.toBuffer(), p.u.publicKey.toBuffer(), u64le(p.nonce)]), owner: p.u.publicKey, tokenProgram: TOKEN_PROGRAM_ID }).signers([p.u]).rpc();
    const got = (await bal(ata(p.u))) - before; p.m.claimed += got; if (got !== want) { mismatches++; if (mismatches < 4) console.log(`  MISMATCH market ${p.m.id} ${p.kind}: paid ${got}, independent ${want}`); }
  }
  check(`all ${positions.length} claims equal the independent payout, to the micro-USDC`, mismatches === 0, `${mismatches} mismatches`);
  let conserved = true, detail = "";
  for (const m of mk) { const v = await bal(m.v); const want = m.seed + m.premiums - m.exited - m.claimed; if (v !== want || v < 0n) { conserved = false; detail += ` m${m.id}: vault ${v} expected ${want};`; } }
  check("each vault holds exactly its seed plus premiums minus claims (nothing created or lost)", conserved, detail);
  const total = (await bal(ata(admin))) + (await Promise.all(users.map((u) => bal(ata(u))))).reduce((s, x) => s + x, 0n) + (await Promise.all(mk.map((m) => bal(m.v)))).reduce((s, x) => s + x, 0n);
  expectEq("all test USDC accounted for across wallets and vaults", total, minted);
  const unsettledClaim = await errName(asUser(users[0]).methods.claim().accountsPartial({ user: users[0].publicKey, market: mk[0].pk, vault: mk[0].v, userUsdc: ata(users[0]), config, position: pda([Buffer.from("pos"), mk[0].pk.toBuffer(), users[0].publicKey.toBuffer(), u64le(999999)]), owner: users[0].publicKey, tokenProgram: TOKEN_PROGRAM_ID }).signers([users[0]]).rpc());
  check("a claim for a position that does not exist is refused", unsettledClaim !== null);
  process.exit(summary() ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
