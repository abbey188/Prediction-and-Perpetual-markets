// A trader session against the live program, to produce real evidence: open positions in the newest open market, later claim them.
//   tsx src/trade.ts open     (faucet, then a long range, a short range and a shape position, each priced by the program from the live Pyth price)
//   tsx src/trade.ts exit     (sell back every position whose market is still open and before its settlement window, and compare each payout with the engine)
//   tsx src/trade.ts claim    (claim every position whose market has settled, then close the position accounts)
//   tsx src/trade.ts status
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { quote, quoteShape, exitQuote, feeConfig, paramsFrom } from "../../app/src/lib/engine/quote.js";
import { pushFresh } from "./keeper.js";
import { FEEDS, PAIRS, SC, bn, log, loadKeypair, now, pdas, setup, toBig } from "./common.js";

const TRADER_FILE = new URL("../state/trader.json", import.meta.url).pathname;
const DUR = Number(process.env.DUR ?? "1800"); const ASSET = process.env.ASSET ?? "SOL";
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const hex = (b: number[]) => Buffer.from(b).toString("hex");
interface Saved { secret: number[]; positions: any[] }
function loadSaved(): Saved { if (existsSync(TRADER_FILE)) return JSON.parse(readFileSync(TRADER_FILE, "utf8")); const kp = Keypair.generate(); return { secret: Array.from(kp.secretKey), positions: [] }; }
function save(s: Saved) { mkdirSync(new URL("../state/", import.meta.url).pathname, { recursive: true }); writeFileSync(TRADER_FILE, JSON.stringify(s, null, 2)); }
const CU = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });   // a shape is priced three times when the latency charge is on
const bell = (c: number, w: number) => Array.from({ length: 65 }, (_, k) => Math.round(255 * Math.exp(-((k - c) ** 2) / (2 * w * w))));

async function main() {
  const cmd = process.argv[2] ?? "status"; const saved = loadSaved(); const kp = Keypair.fromSecretKey(Uint8Array.from(saved.secret));
  const adminCtx = setup(); const c = setup(kp); const P = pdas(c.programId); const pair = PAIRS[ASSET]; const feed = pair ? FEEDS[pair.a] : FEEDS[ASSET]; const feedB = pair ? FEEDS[pair.b] : feed;
  const ata = getAssociatedTokenAddressSync(P.usdc, kp.publicKey);
  log("trader", kp.publicKey.toBase58());
  const markets = await c.program.account.market.all();

  if (cmd === "open") {
    if ((await c.connection.getBalance(kp.publicKey)) < 100_000_000) { const sig = await adminCtx.provider.sendAndConfirm(new (await import("@solana/web3.js")).Transaction().add(SystemProgram.transfer({ fromPubkey: adminCtx.kp.publicKey, toPubkey: kp.publicKey, lamports: 300_000_000 }))); log("funded the trader with 0.3 SOL for fees", explorer(sig)); }
    const have = await c.connection.getTokenAccountBalance(ata).then((b) => BigInt(b.value.amount)).catch(() => 0n);
    if (have < 100_000_000n) { const sig = await c.program.methods.faucet().accountsPartial({ user: kp.publicKey, config: P.config, usdcMint: P.usdc, mintAuthority: P.mintAuth, userUsdc: ata, faucetState: P.faucet(kp.publicKey), tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).rpc(); log("faucet: 1,000 test USDC", explorer(sig)); }
    const t = now(); const open = markets.filter((mk: any) => mk.account.state === 0 && mk.account.kind === (pair ? 1 : 0) && hex(mk.account.feedIdA) === feed && (!pair || hex(mk.account.feedIdB) === feedB) && Number(mk.account.expiryTs) - Number(mk.account.openTs) === DUR && Number(mk.account.entryCloseTs) > t + 25 && Number(mk.account.openTs) <= t);
    if (!open.length) throw new Error("no open market with room to enter; is the keeper running?");
    const mk = open.sort((a: any, b: any) => Number(b.account.id) - Number(a.account.id))[0]; const m = mk.account;
    const kernel = await c.program.account.kernel.fetch(m.kernel); const table: bigint[] = kernel.table.map((x: any) => toBig(x));
    const cfg = await c.program.account.config.fetch(P.config);
    const vault = P.vault(mk.publicKey);
    const readOne = async (f: string) => { const info = (await c.connection.getAccountInfo(c.receiver.getPriceFeedAccountAddress(0, f)))!; const d = info.data; let o = 8 + 32; o += d[o] === 0 ? 2 : 1; o += 32; const price = d.readBigInt64LE(o), expo = d.readInt32LE(o + 16); return { price: BigInt(price) * 10n ** BigInt(12 + expo), time: Number(d.readBigInt64LE(o + 20)) }; };
    // a pair's price is the ratio of its two on-chain prices, exactly as the program computes it
    const readSpot = async () => { const a = await readOne(feed); if (!pair) return a; const bb = await readOne(feedB); return { price: (a.price * SC) / bb.price, time: Math.min(a.time, bb.time) }; };
    const plan = [
      { name: "long range 0.75-1.25 sd around spot", spec: { kind: "range", ia: 24, ib: 40 } as any, short: false, stake: 25 },
      { name: "short range around spot", spec: { kind: "range", ia: 24, ib: 40 } as any, short: true, stake: 25 },
      { name: "bell-shaped payoff at spot", spec: { kind: "shape", g: bell(32, 4) } as any, short: false, stake: 20 },
      { name: "big move either way (V shape)", spec: { kind: "shape", g: Array.from({ length: 65 }, (_, k) => Math.round(255 * Math.min(1, Math.abs(k - 32) / 16))) } as any, short: false, stake: 20 },
    ];
    for (const p of plan) {
      await pushFresh(c, pair ? [feed, feedB] : [feed]).catch((e: any) => log("price push failed:", String(e?.message ?? e).slice(0, 100)));   // the program accepts a price at most 30 s old
      const spot = await readSpot(); const fresh = now() - spot.time;
      const state = { gridLo: toBig(m.gridLo), gridHi: toBig(m.gridHi), sigma: toBig(m.sigma), refPrice: toBig(m.refPrice), openTs: toBig(m.openTs), expiryTs: toBig(m.expiryTs), table, smax: toBig(m.smax), liab: (await c.program.account.market.fetch(mk.publicKey)).liab.map((x: any) => toBig(x)), longAdjBps: toBig(m.longAdjBps), shortAdjBps: toBig(m.shortAdjBps) };
      const vb = BigInt((await c.connection.getTokenAccountBalance(vault)).value.amount); const cf = feeConfig(cfg, paramsFrom(await c.program.account.params.fetchNullable(P.params)), BigInt(m.maxAgeSecs));
      const q = (units: bigint) => p.spec.kind === "range" ? quote(state, cf, spot.price, BigInt(now()), vb, p.spec.ia, p.spec.ib, units, p.short) : quoteShape(state, cf, spot.price, BigInt(now()), vb, p.spec.g, units, p.short);
      let lo = 1_000_000n, hi = BigInt(p.stake) * 4_000_000n; const stake = BigInt(p.stake) * 1_000_000n;
      while (hi - lo > 1n) { const mid = (lo + hi) / 2n; const r = q(mid); if (r.ok && r.premium <= stake) lo = mid; else hi = mid; }
      const quoted = q(lo); if (!quoted.ok) { log("skipped", p.name, "-", quoted.reason); continue; }
      const nonce = Date.now() % 1_000_000_000; const accs = { user: kp.publicKey, config: P.config, market: mk.publicKey, vault, userUsdc: ata, position: P.position(mk.publicKey, kp.publicKey, nonce), kernel: m.kernel, priceA: c.receiver.getPriceFeedAccountAddress(0, feed), priceB: c.receiver.getPriceFeedAccountAddress(0, feedB), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId };
      const maxCost = bn((quoted.premium * 103n) / 100n);
      const sig = p.spec.kind === "range" ? await c.program.methods.openPosition(bn(nonce), p.spec.ia, p.spec.ib, bn(lo), p.short, maxCost).accountsPartial(accs).preInstructions([CU]).rpc() : await c.program.methods.openShapePosition(bn(nonce), p.spec.g, bn(lo), p.short, maxCost).accountsPartial(accs).preInstructions([CU]).rpc();
      log(`${p.name}: pays up to ${Number(lo) / 1e6} USDC for ${Number(quoted.premium) / 1e6} USDC (oracle ${fresh}s old)`, explorer(sig));
      saved.positions.push({ market: mk.publicKey.toBase58(), nonce, name: p.name, units: lo.toString(), premium: quoted.premium.toString(), sig }); save(saved);
    }
  }

  if (cmd === "exit") {
    const prm = paramsFrom(await c.program.account.params.fetchNullable(P.params)); const cfg = await c.program.account.config.fetch(P.config);
    for (const p of saved.positions) {
      const mk = markets.find((x: any) => x.publicKey.toBase58() === p.market); if (!mk) continue; const m = mk.account;
      const pos = P.position(mk.publicKey, kp.publicKey, p.nonce); const acct: any = await c.program.account.position.fetchNullable(pos); if (!acct) continue;
      if (m.state !== 0 || now() >= Number(m.expiryTs) - m.settleWindowSecs) { log(p.name, ": not exitable (market final or in its settlement window)"); continue; }
      await pushFresh(c, m.kind === 1 ? [hex(m.feedIdA), hex(m.feedIdB)] : [hex(m.feedIdA)]).catch((e: any) => log("price push failed:", String(e?.message ?? e).slice(0, 100)));
      const kernel = await c.program.account.kernel.fetch(m.kernel); const table: bigint[] = kernel.table.map((x: any) => toBig(x));
      const vault = P.vault(mk.publicKey); const vb = BigInt((await c.connection.getTokenAccountBalance(vault)).value.amount); const full = await c.program.account.market.fetch(mk.publicKey);
      const readOne = async (f: string) => { const d = (await c.connection.getAccountInfo(c.receiver.getPriceFeedAccountAddress(0, f)))!.data; let o = 8 + 32; o += d[o] === 0 ? 2 : 1; o += 32; return { price: BigInt(d.readBigInt64LE(o)) * 10n ** BigInt(12 + d.readInt32LE(o + 16)), time: Number(d.readBigInt64LE(o + 20)) }; };
      const fa = hex(m.feedIdA), fb = hex(m.feedIdB); const a = await readOne(fa); const spot = m.kind === 1 ? (a.price * SC) / (await readOne(fb)).price : a.price;
      const state = { gridLo: toBig(m.gridLo), gridHi: toBig(m.gridHi), sigma: toBig(m.sigma), refPrice: toBig(m.refPrice), openTs: toBig(m.openTs), expiryTs: toBig(m.expiryTs), table, smax: toBig(m.smax), liab: full.liab.map((x: any) => toBig(x)), longAdjBps: toBig(m.longAdjBps), shortAdjBps: toBig(m.shortAdjBps), settleWindowSecs: BigInt(m.settleWindowSecs) };
      const spec = acct.kind === 0 ? { kind: "range" as const, ia: acct.ia, ib: acct.ib } : { kind: "shape" as const, g: Array.from(acct.shape as number[]) };
      const before = await c.connection.getTokenAccountBalance(ata).then((b) => BigInt(b.value.amount));
      const sig = await c.program.methods.exitPosition().accountsPartial({ user: kp.publicKey, config: P.config, market: mk.publicKey, kernel: m.kernel, vault, userUsdc: ata, position: pos, priceA: c.receiver.getPriceFeedAccountAddress(0, fa), priceB: c.receiver.getPriceFeedAccountAddress(0, m.kind === 1 ? fb : fa), tokenProgram: TOKEN_PROGRAM_ID }).preInstructions([CU]).rpc();
      const got = (await c.connection.getTokenAccountBalance(ata).then((b) => BigInt(b.value.amount))) - before;
      const tx = await c.connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); const t = BigInt(tx!.blockTime!);
      const cf = feeConfig(cfg, prm, BigInt(m.maxAgeSecs)); const eq = exitQuote(state, cf, spot, t, vb, spec, toBig(acct.units), acct.short);
      log(`${p.name}: sold back for ${Number(got) / 1e6} USDC against a premium of ${Number(p.premium) / 1e6}; engine ${eq.ok ? Number(eq.payout) / 1e6 : eq.reason} (spot read ${Number(t) - a.time} s before the block; the engine reads the sponsored price now, so a refresh between the two can differ)`, explorer(sig));
      p.exited = { sig, got: got.toString(), engine: eq.ok ? eq.payout.toString() : eq.reason }; save(saved);
    }
  }

  if (cmd === "claim" || cmd === "status") {
    for (const p of saved.positions) {
      const mk = markets.find((x: any) => x.publicKey.toBase58() === p.market); if (!mk) { log(p.name, "market closed"); continue; }
      const st = mk.account.state as number; const pos = P.position(mk.publicKey, kp.publicKey, p.nonce);
      const acct = await c.program.account.position.fetchNullable(pos);
      log(`${p.name}: market ${st === 0 ? "open" : st === 1 ? "settled at " + Number(toBig(mk.account.settlementPrice)) / 1e12 : "void"}; ${!acct ? "closed" : acct.claimed ? "claimed" : "unclaimed"}`);
      if (cmd === "claim" && acct && !acct.claimed && st !== 0) {
        const before = await c.connection.getTokenAccountBalance(ata).then((b) => BigInt(b.value.amount));
        const sig = await c.program.methods.claim().accountsPartial({ user: kp.publicKey, market: mk.publicKey, vault: P.vault(mk.publicKey), userUsdc: ata, config: P.config, position: pos, owner: kp.publicKey, tokenProgram: TOKEN_PROGRAM_ID }).rpc();
        const after = await c.connection.getTokenAccountBalance(ata).then((b) => BigInt(b.value.amount));
        log(`  claimed ${Number(after - before) / 1e6} USDC against a premium of ${Number(p.premium) / 1e6}`, explorer(sig));
        const s2 = await c.program.methods.closePosition().accountsPartial({ owner: kp.publicKey, position: pos }).rpc(); log("  position account closed, rent returned", explorer(s2));
      }
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
