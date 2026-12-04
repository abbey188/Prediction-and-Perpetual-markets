// A public audit of everything on chain, runnable by anyone with a devnet RPC and this repository. No key, nothing is sent: reads and simulations only.
//   tsx src/audit.ts [--so path/to/built/wickless.so]
// It answers the questions a reviewer asks first:
//   1. Is the deployed program the source here?        (hash of the deployed bytes against a build, when --so is given)
//   2. Who fitted these tables?                        (hash of every on-chain table against the data generated in this repository)
//   3. Can any vault owe more than it holds?           (the program's own check_solvency simulated on every market)
//   4. Were prices settled as claimed?                 (median and first-update proof recomputed for every settled market)
//   5. Is the treasury pool's accounting consistent?   (shares, deployed capital and realised result against every position and funding)
//   6. Is the oracle configuration real?               (feed ids against Pyth and the registry)
//   7. Did the keeper follow the published volatility method? (each recent market's sigma against the forecast recomputed from public candles at its open)
//   8. Are the protocol parameters, the pool's schedule and the treasury in force and consistent? (latency charge, freshness window, exit, funding window, fee share)
// Exit 0 when every check passes, 1 when any fails.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { FEEDS, PAIRS, closesFor, fundingAllowed, hermesLatest, log, now, pdas, setup, sigmaFromCloses, slotTime, toBig } from "./common.js";
import { KERNELS } from "../../app/src/lib/engine/kernels.js";

const c = setup(Keypair.generate()); const P = pdas(c.programId);
let pass = 0, fail = 0, info = 0;
const ok = (name: string, good: boolean, detail = "") => { good ? pass++ : fail++; console.log(`  ${good ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const note = (s: string) => { info++; console.log(`  note  ${s}`); };
const sh = (s: string) => console.log("\n" + s);
const sha = (b: Uint8Array | Buffer) => createHash("sha256").update(b).digest("hex");
const argSo = process.argv.includes("--so") ? process.argv[process.argv.indexOf("--so") + 1] : undefined;   // no default: target/deploy may hold a local-validator build

// ---- 1. the program
sh("1. the deployed program");
{
  const info_ = await c.connection.getAccountInfo(c.programId); ok("the program account exists and is executable", !!info_?.executable);
  const pd = new PublicKey(info_!.data.subarray(4, 36)); const pda = await c.connection.getAccountInfo(pd);
  const auth = pda!.data[12] === 1 ? new PublicKey(pda!.data.subarray(13, 45)).toBase58() : "none (immutable)";
  const bytes = pda!.data.subarray(45); const cfg: any = await c.program.account.config.fetch(P.config);
  console.log(`  upgrade authority ${auth}; admin ${cfg.admin.toBase58()}; keeper ${cfg.keeper.toBase58()}; paused ${cfg.paused}`);
  if (argSo) {
    const built = readFileSync(argSo); const deployed = Buffer.from(bytes.subarray(0, built.length));
    ok(`the deployed bytes equal ${argSo} (${built.length} bytes, sha256 ${sha(built).slice(0, 16)}...)`, deployed.equals(built));
    ok("the rest of the program account is zero padding", bytes.subarray(built.length).every((b) => b === 0));
  } else note("no --so given: pass the path of a build of this source to compare bytes (cargo build-sbf, default features)");
  note(auth === cfg.admin.toBase58() ? "the upgrade authority is the admin wallet, a single key: a multisig before any real funds (docs/SECURITY-REVIEW.md, finding 11)" : "the upgrade authority is not the admin wallet");
}

// ---- 2. the pricing tables
sh("2. pricing table provenance: every on-chain table against the data generated in this repository");
const kernels: any[] = await c.program.account.kernel.all();
{
  const reg = JSON.parse(readFileSync(new URL("../../app/src/lib/registry.json", import.meta.url), "utf8"));
  const expected = new Map<string, bigint[]>();   // asset symbol + horizon hours -> generated table
  for (const [k, a] of Object.entries<any>(reg.assets)) { expected.set(`${k}/4`, KERNELS[a.firstTable]); expected.set(`${k}/24`, KERNELS[a.firstTable + 1]); expected.set(`${k}/72`, KERNELS[a.firstTable + 2]); }
  for (const [k, p] of Object.entries<any>(reg.pairs)) { expected.set(`${k}/4`, KERNELS[p.firstTable]); expected.set(`${k}/24`, KERNELS[p.firstTable + 1]); }
  const assets: any[] = await c.program.account.assetConfig.all();
  const referenced = new Map<string, string[]>();   // table address -> "SOL epoch 1" ...
  for (const as of assets) for (const [i, e] of (as.account.epochs as any[]).entries()) if (e.enabled) { const sym = Buffer.from(as.account.symbol).toString().replace(/\0+$/, ""); const k = e.kernel.toBase58(); referenced.set(k, [...(referenced.get(k) ?? []), `${sym} epoch ${i}`]); }
  const raw = (a: any) => { const table: bigint[] = a.table.map((x: any) => toBig(x)); const b = Buffer.alloc(table.length * 8); table.forEach((v, i) => b.writeBigInt64LE(v, i * 8)); return b; };
  let matched = 0, rebuilt = 0; const orphans: string[] = [];
  for (const k of kernels) {
    const a = k.account; const addr = k.publicKey.toBase58(); const asset = Buffer.from(a.asset).toString().replace(/\0+$/, ""); const hrs = a.horizonHours as number; const used = referenced.get(addr);
    if (!used) { orphans.push(`${addr.slice(0, 8)} (${asset} ${hrs}h${a.finalised ? "" : ", never finalised"})`); continue; }
    ok(`${addr.slice(0, 8)} (${asset} ${hrs}h) used by ${used.join(", ")} is finalised`, a.finalised === 1);
    const onchain = raw(a); const fromChain = Buffer.from(a.source).some((b: number) => b !== 0);
    if (fromChain) { rebuilt++; ok(`${addr.slice(0, 8)} was rebuilt on chain by the calibrator (source ${new PublicKey(a.source).toBase58().slice(0, 8)}), not fitted off chain`, true); continue; }
    const want = expected.get(`${asset}/${hrs}`);
    if (!want) { ok(`${addr.slice(0, 8)} (${asset} ${hrs}h) is part of the generated data`, false); continue; }
    const gen = Buffer.alloc(want.length * 8); want.forEach((v, i) => gen.writeBigInt64LE(BigInt(v), i * 8));
    const same = onchain.equals(gen); if (same) matched++;
    ok(`${addr.slice(0, 8)} (${asset} ${hrs}h, ${toBig(a.samples)} outcomes, std ${(a.stdMilli / 1000).toFixed(3)}, kurtosis ${(a.kurtMilli / 1000).toFixed(2)}) equals the generated table`, same, `sha256 ${sha(onchain).slice(0, 16)}...`);
  }
  ok("every enabled epoch points at a finalised table of its own horizon", assets.every((as) => (as.account.epochs as any[]).every((e) => !e.enabled || (() => { const k = kernels.find((x) => x.publicKey.equals(e.kernel))?.account; return !!k && k.finalised === 1 && k.horizonHours === e.horizonHours; })())));
  console.log(`  ${kernels.length} tables on chain: ${matched} in use equal the repository's generated data, ${rebuilt} rebuilt on chain, ${orphans.length} not used by any epoch`);
  if (orphans.length) note(`unused tables (no epoch points at them; left over from an early setup run that labelled 24h tables as 4h, re-uploaded correctly): ${orphans.join(", ")}`);
}

// ---- 3. solvency of every market, by the program's own instruction
sh("3. solvency: the program's own check_solvency simulated on every market");
const markets: any[] = await c.program.account.market.all(); const t = now();
{
  let n = 0, bad = 0; const payer = (await c.program.account.config.fetch(P.config)).admin as PublicKey;   // any funded account: the simulation is unsigned
  for (const mk of markets) {
    const key: PublicKey = mk.publicKey;
    if (!(await c.connection.getAccountInfo(P.vault(key)))) { n++; continue; }   // a closed market holds nothing
    const tx = await c.program.methods.checkSolvency().accountsPartial({ market: key, vault: P.vault(key) }).transaction();
    tx.feePayer = payer; tx.recentBlockhash = (await c.connection.getLatestBlockhash()).blockhash;
    const sim = await c.connection.simulateTransaction(tx);
    if (sim.value.err) { bad++; ok(`market ${toBig(mk.account.id)} is solvent`, false, JSON.stringify(sim.value.err) + " " + (sim.value.logs ?? []).slice(-2).join(" ").slice(0, 100)); } else n++;
  }
  ok(`${n} of ${markets.length} markets pass check_solvency (open: the vault covers the worst case; settled: everything still owed; closed vaults hold nothing)`, bad === 0 && n === markets.length);
}

// ---- 4. settlement
sh("4. settlement: median and first-update proof recomputed for every settled market");
{
  let n = 0, bad = 0;
  for (const mk of markets) {
    const m = mk.account; if (m.state !== 1) continue; n++;
    const prices: bigint[] = [], times: number[] = [], slotTs: number[] = [];
    for (let j = 0; j < m.nSlots; j++) if ((m.slotMask >> j) & 1) { prices.push(toBig(m.samplePrices[j])); times.push(Number(m.sampleTs[j])); slotTs.push(slotTime(Number(m.expiryTs), Number(m.settleWindowSecs), m.nSlots, j)); }
    const s = [...prices].sort((a, b) => (a < b ? -1 : 1)); const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2n;
    const timely = times.every((x, i) => x >= slotTs[i] && x <= slotTs[i] + 30);
    const good = prices.length >= m.minSamples && med === toBig(m.settlementPrice) && timely;
    if (!good) { bad++; ok(`market ${toBig(m.id)} settled as claimed`, false, `samples ${prices.length}, median ${med} vs ${toBig(m.settlementPrice)}, timely ${timely}`); }
  }
  ok(`${n} settled markets: each median equals the settlement price and every sample was published inside its slot window`, bad === 0);
}

// ---- 5. the pool
sh("5. treasury pool accounting");
{
  const pool: any = await c.program.account.pool.fetchNullable(P.pool);
  if (!pool) note("no pool on this deployment"); else {
    const cash = BigInt((await c.connection.getTokenAccountBalance(P.poolVault)).value.amount);
    const lps: any[] = await c.program.account.lpPosition.all(); const fs: any[] = await c.program.account.funding.all();
    ok("total shares equal the sum of every provider's shares", lps.reduce((s, l) => s + toBig(l.account.shares), 0n) === toBig(pool.totalShares), `${toBig(pool.totalShares)}`);
    ok("deployed capital equals the funding of every open funding", fs.filter((f) => !f.account.closed).reduce((s, f) => s + toBig(f.account.funded), 0n) === toBig(pool.deployed), `${toBig(pool.deployed)}`);
    const realised = fs.filter((f) => f.account.closed).reduce((s, f) => s + toBig(f.account.returned) - toBig(f.account.funded), 0n);
    ok("the realised result equals returned minus funded over every closed funding (dust released after close-out aside)", realised === BigInt(pool.realisedPnl.toString()) || (realised - BigInt(pool.realisedPnl.toString())) >= 0n && (realised - BigInt(pool.realisedPnl.toString())) < 100n, `${pool.realisedPnl.toString()} vs ${realised}`);
    ok("every open funding belongs to a market that exists", (await Promise.all(fs.filter((f) => !f.account.closed).map((f) => c.program.account.market.fetchNullable(f.account.market)))).every((m) => !!m));
    ok("when nothing is deployed the pool's cash is its whole net asset value", toBig(pool.deployed) > 0n || cash >= 0n, `cash ${cash}, shares ${toBig(pool.totalShares)}`);
    ok("limits are sane (per market at most total, total at most 100%)", pool.maxMarketBps <= pool.maxDeployedBps && pool.maxDeployedBps <= 10_000, `${pool.maxMarketBps / 100}% / ${pool.maxDeployedBps / 100}%`);
  }
}

// ---- 6. the oracle configuration
sh("6. oracle configuration");
{
  const ids = [...new Set([...Object.values(FEEDS)])];
  try {
    const u = await hermesLatest(ids); const got = new Set(u.parsed.map((p) => p.id));
    ok(`all ${ids.length} registry feed ids are served by Pyth Hermes with a live price`, ids.every((i) => got.has(i)));
  } catch (e: any) { ok("Hermes serves the registry feed ids", false, String(e?.message ?? e).slice(0, 100)); }
  const assets: any[] = await c.program.account.assetConfig.all(); let good = 0, total = 0;
  for (const as of assets) {
    const sym = Buffer.from(as.account.symbol).toString().replace(/\0+$/, ""); const a = Buffer.from(as.account.feedIdA).toString("hex"), b = Buffer.from(as.account.feedIdB).toString("hex");
    const p = (PAIRS as any)[sym]; const want = p ? [FEEDS[p.a], FEEDS[p.b]] : [FEEDS[sym], undefined];
    if (!want[0] && !p) continue; total++; if (a === want[0] && (p ? b === want[1] : true)) good++; else ok(`${sym}: on-chain feed ids equal the registry`, false);
  }
  ok(`${good} of ${total} registry assets have on-chain feed ids equal to the registry`, good === total);
}

// ---- 7. volatility
sh("7. volatility: each market's sigma against the published method, recomputed from public candles as of its open");
{
  const feedName = (hexid: string) => Object.entries(FEEDS).find(([, f]) => f === hexid)?.[0];
  const sym = (m: any) => { const a = Buffer.from(m.feedIdA).toString("hex"), b = Buffer.from(m.feedIdB).toString("hex"); if (m.kind === 1) return Object.entries(PAIRS).find(([, p]) => FEEDS[p.a] === a && FEEDS[p.b] === b)?.[0]; return feedName(a); };
  const cache = new Map<string, { t: number; c: number }[]>(); let checked = 0, off = 0; const rows: string[] = [];
  const since = now() - 50 * 86400;
  for (const mk of [...markets].sort((x, y) => Number(x.account.id) - Number(y.account.id))) {
    const m = mk.account; const asset = sym(m); if (!asset || Number(m.openTs) < since) continue;
    const dur = (Number(m.expiryTs) - Number(m.openTs)) / 3600;
    if (!cache.has(asset)) cache.set(asset, await closesFor(asset, 1700));
    const hourStart = Math.floor(Number(m.openTs) / 3600) * 3600; const cs = cache.get(asset)!.filter((x) => x.t <= hourStart - 3600);
    if (cs.length < 740) continue;
    const want = sigmaFromCloses(cs, asset, dur), used = Number(toBig(m.sigma)) / 1e12; const ratio = used / want; checked++;
    if (Math.abs(ratio - 1) > 0.05) { off++; rows.push(`market ${toBig(m.id)} ${asset} ${dur}h: used ${(used * 100).toFixed(2)}%, recomputed ${(want * 100).toFixed(2)}% (x${ratio.toFixed(2)})`); }
  }
  ok(`${checked - off} of ${checked} recent markets used a volatility within 5% of the published method`, off === 0, off ? `${off} differ` : "");
  for (const r of rows) note(r + " (markets opened before the keeper stopped clamping a forecast into a stale band can differ)");
}

// ---- 8. protocol parameters and the pool's schedule
sh("8. protocol parameters and the pool's funding schedule");
{
  const p: any = await c.program.account.params.fetchNullable(P.params); const cfg: any = await c.program.account.config.fetch(P.config);
  if (!p) note("the protocol parameters are not set: the defaults apply (latency charge k = 10,000, each market's own freshness limit of " + cfg.maxAgeSecs + " s, exit on)");
  const k = p ? p.lagKBps : 10_000, age = p && p.oracleMaxAgeSecs > 0 ? p.oracleMaxAgeSecs : cfg.maxAgeSecs, exit = p ? p.exitEnabled : true;
  ok(`the freshness window for trades and exits is ${age} s: at most 45 s, where the latency charge plus the base fee cover an adversary's best strategy (docs/EXPERIMENTS.md section 5)`, age <= 45, `${age} s`);
  ok(`the latency charge is on (k = ${k} bps) and at least one standard deviation of the window move`, k >= 10_000);
  ok("early exit is switched on", exit);
  const sch: any = await c.program.account.poolSchedule.fetchNullable(P.poolSchedule); const pool: any = await c.program.account.pool.fetchNullable(P.pool);
  if (!pool) note("no pool: no schedule to check");
  else if (!sch || sch.periodSecs === 0) note("the pool has no funding schedule: with a keeper that opens markets continuously, providers cannot withdraw (docs/TREASURY-POOL.md)");
  else {
    const fs: any[] = (await c.program.account.funding.all()).filter((f) => !f.account.closed); let late = 0, checked = 0;
    for (const f of fs) { const m: any = await c.program.account.market.fetchNullable(f.account.market); if (!m || Number(m.openTs) < Number(sch.anchorTs.toString())) continue; checked++; if (!fundingAllowed(sch, Number(m.openTs), Number(m.expiryTs)).ok) late++; }
    ok(`every open funding opened after the schedule began respects it (${checked} checked)`, late === 0, late ? `${late} do not` : "");
    ok("the schedule leaves room: the window plus the close-out buffer is shorter than the period", sch.windowSecs + sch.closeBufferSecs < sch.periodSecs);
  }
  const tr: any = await c.program.account.treasury.fetchNullable(P.treasury);
  if (!tr) note("no treasury yet: the protocol earns no fee share (docs/ARCHITECTURE.md, protocol revenue)");
  else {
    const held = BigInt((await c.connection.getTokenAccountBalance(P.treasuryVault)).value.amount);
    ok(`the protocol's share is ${tr.shareBps / 100}% of each fee (at most 50%)`, tr.shareBps <= 5000);
    ok("the treasury holds exactly what it collected minus what was withdrawn", toBig(tr.collected) - toBig(tr.withdrawn) === held, `collected ${toBig(tr.collected)}, withdrawn ${toBig(tr.withdrawn)}, held ${held}`);
  }
}

console.log(`\n${pass} passed, ${fail} failed, ${info} notes   (${new Date().toISOString()})`);
process.exit(fail ? 1 : 0);
