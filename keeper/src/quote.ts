// Asks the live program what it would charge, without opening anything: the quote_range / quote_shape views run the same pricing path as open_position.
//   tsx src/quote.ts            (every open market: on-chain quote next to the TypeScript engine's quote, then the refusal cases)
import { PublicKey } from "@solana/web3.js";
import { pushFresh } from "./keeper.js";
import { quote, feeConfig, paramsFrom } from "../../app/src/lib/engine/quote.js";
import { FEEDS, PAIRS, SC, bn, log, now, pdas, setup, toBig } from "./common.js";

const hex = (b: number[]) => Buffer.from(b).toString("hex");
const U = 20_000_000n;   // 20 USDC of payout

async function main() {
  const c = setup(); const P = pdas(c.programId);
  const cfg = await c.program.account.config.fetch(P.config);
  const prm = paramsFrom(await c.program.account.params.fetchNullable(P.params));
  const readOne = async (f: string) => { const d = (await c.connection.getAccountInfo(c.receiver.getPriceFeedAccountAddress(0, f)))!.data; let o = 8 + 32; o += d[o] === 0 ? 2 : 1; o += 32; return BigInt(d.readBigInt64LE(o)) * 10n ** BigInt(12 + d.readInt32LE(o + 16)); };
  const symOf = (m: any) => Object.entries(FEEDS).find(([, f]) => f === hex(m.feedIdA))?.[0] ?? "?";
  const markets = (await c.program.account.market.all()).filter((m: any) => m.account.state === 0 && Number(m.account.openTs) <= now());
  const sim = async (b: any) => { try { const r: any = await b.simulate(); const e = (r.events ?? []).find((x: any) => x.name.toLowerCase() === "quoted"); return e ? { premium: BigInt(e.data.premium.toString()), fair: BigInt(e.data.fair.toString()), worst: BigInt(e.data.worst.toString()), spot: BigInt(e.data.spot.toString()) } : "no event"; } catch (e: any) { const s = JSON.stringify(e?.simulationResponse?.logs ?? e?.message ?? e); return /Error Code: (\w+)/.exec(s)?.[1] ?? "ERR " + s.slice(0, 100); } };
  for (const mk of markets) {
    const m = mk.account; const pair = m.kind === 1; const a = symOf(m); const feedB = hex(m.feedIdB);
    const accs = { config: P.config, market: mk.publicKey, kernel: m.kernel, vault: P.vault(mk.publicKey), priceA: c.receiver.getPriceFeedAccountAddress(0, hex(m.feedIdA)), priceB: c.receiver.getPriceFeedAccountAddress(0, feedB) };
    await pushFresh(c, pair ? [hex(m.feedIdA), feedB] : [hex(m.feedIdA)]).catch(() => {});   // the program accepts a price at most 30 s old
    const kernel = await c.program.account.kernel.fetch(m.kernel); const table: bigint[] = kernel.table.map((x: any) => toBig(x));
    const spot = pair ? ((await readOne(hex(m.feedIdA))) * SC) / (await readOne(feedB)) : await readOne(hex(m.feedIdA));
    const full = await c.program.account.market.fetch(mk.publicKey); const vb = BigInt((await c.connection.getTokenAccountBalance(accs.vault)).value.amount);
    const cf = feeConfig(cfg, prm, BigInt(m.maxAgeSecs));
    const state = { gridLo: toBig(m.gridLo), gridHi: toBig(m.gridHi), sigma: toBig(m.sigma), refPrice: toBig(m.refPrice), openTs: toBig(m.openTs), expiryTs: toBig(m.expiryTs), table, smax: toBig(m.smax), liab: full.liab.map((x: any) => toBig(x)), longAdjBps: toBig(m.longAdjBps), shortAdjBps: toBig(m.shortAdjBps) };
    const label = `market ${m.id} ${pair ? Object.entries(PAIRS).find(([, p]) => FEEDS[p.a] === hex(m.feedIdA) && FEEDS[p.b] === feedB)?.[0] : a} ${Number(m.expiryTs - m.openTs) / 3600}h`;
    const entryOpen = Number(m.entryCloseTs) > now();
    // a range of 8 nodes centred on where the price is now (after a big move the market's own centre is far from it and a range there is refused)
    const centre = Math.round((64 * Number(spot - state.gridLo)) / Number(state.gridHi - state.gridLo)); const ia = Math.max(0, Math.min(centre - 4, 56)), ib = ia + 8;
    const onchain = await sim(c.program.methods.quoteRange(ia, ib, bn(U), false).accountsPartial(accs));
    // the price the program itself used (a sponsored feed can move between reading it here and the simulation); the engine then prices from the same input
    const ts = quote(state, cf, typeof onchain === "string" ? spot : onchain.spot, BigInt(now()), vb, ia, ib, U, false);
    if (typeof onchain === "string") { log(label, entryOpen ? "program refused:" : "entry closed:", onchain); continue; }
    log(label, `quote_range ${ia}-${ib} around the spot, 20 USDC payout: on-chain ${Number(onchain.premium) / 1e6}, engine ${ts.ok ? Number(ts.premium) / 1e6 : ts.reason}, fair ${Number(onchain.fair) / 1e6}`);
  }
  // refusals, on the first market that is still taking entries
  const mk = markets.find((x: any) => Number(x.account.entryCloseTs) > now() && x.account.kind === 0);
  if (mk) {
    const m = mk.account; const accs = { config: P.config, market: mk.publicKey, kernel: m.kernel, vault: P.vault(mk.publicKey), priceA: c.receiver.getPriceFeedAccountAddress(0, hex(m.feedIdA)), priceB: c.receiver.getPriceFeedAccountAddress(0, hex(m.feedIdB)) };
    const show = (r: any) => (typeof r === "string" ? r : `not refused: premium ${Number(r.premium) / 1e6} for a ${Number(U) / 1e6} USDC payout (the price here is not at certainty)`);
    log("refusals on market", String(m.id));
    log("  flat shape ->", show(await sim(c.program.methods.quoteShape(Array(65).fill(200), bn(U), false).accountsPartial(accs))));
    log("  range of 3 steps ->", show(await sim(c.program.methods.quoteRange(24, 27, bn(U), false).accountsPartial(accs))));
    log("  range priced at certainty (0-6) ->", show(await sim(c.program.methods.quoteRange(0, 6, bn(U), false).accountsPartial(accs))));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
