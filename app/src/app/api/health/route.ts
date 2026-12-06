// Health of everything the app depends on, for an uptime monitor: 200 when all is well, 503 with the problems listed otherwise.
// Free monitors (UptimeRobot, Better Stack, a GitHub Actions cron) can poll this. It exposes no key and no secret: hosts, counts and ages only.
import { connection as dynamic } from "next/server";
import registry from "@/lib/registry.json";
import { P, PROGRAM_ID, parsePriceAccount, priceAccount, serverProgram } from "@/lib/server/chain";
import { hostOf, rpcFetch, rpcUrls } from "@/lib/server/rpc";

const HERMES = process.env.HERMES_URL ?? "https://pyth.dourolabs.app/hermes";
let memo: { at: number; status: number; body: any } | null = null;

export async function GET() {
  await dynamic();
  if (memo && Date.now() - memo.at < 10_000) return Response.json(memo.body, { status: memo.status });
  const problems: string[] = []; const out: Record<string, unknown> = { time: new Date().toISOString(), program: PROGRAM_ID.toBase58(), rpcEndpoints: rpcUrls().map(hostOf) };
  try {
    const t0 = Date.now(); const r = await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot" })); const slot = JSON.parse(r.text).result;
    out.rpc = { host: r.host, failovers: r.failovers, slot, ms: Date.now() - t0 }; if (!slot) problems.push("RPC answered without a slot");
    if (r.host === "api.devnet.solana.com") problems.push("the app is reading from the public devnet RPC, which rate-limits: set RPC_URLS to the private endpoint");
    if (r.failovers > 0) problems.push(`${r.failovers} RPC endpoint(s) failed before ${r.host} answered`);
  } catch (e: any) { problems.push(`no RPC endpoint answered: ${String(e?.message ?? e).slice(0, 100)}`); }
  if (!problems.some((p) => p.startsWith("no RPC"))) {
    try {
      const { program, connection } = serverProgram();
      const info = await connection.getAccountInfo(PROGRAM_ID); if (!info?.executable) problems.push("the program account is missing or not executable");
      const cfg = await program.account.config.fetch(P.config()); out.config = { paused: cfg.paused, keeper: cfg.keeper.toBase58().slice(0, 8), nextMarketId: cfg.nextMarketId.toString() }; if (cfg.paused) problems.push("the program is paused");
      const markets = await program.account.market.all(); const t = Math.floor(Date.now() / 1000);
      // the keeper's own heartbeat: the age of its last transaction (it pushes a price every tick, so a healthy keeper is never silent for long)
      try {
        const sigs = await connection.getSignaturesForAddress(cfg.keeper, { limit: 1 }); const last = sigs[0]?.blockTime ?? null;
        out.keeper = { address: cfg.keeper.toBase58().slice(0, 8), lastTransactionAgeSecs: last ? t - last : null };
        if (last === null) problems.push("the keeper key has no transactions");
        else if (t - last > 900) problems.push(`the keeper has not sent a transaction for ${Math.round((t - last) / 60)} minutes`);
      } catch (e: any) { problems.push(`could not read the keeper's activity: ${String(e?.message ?? e).slice(0, 80)}`); }
      const open = markets.filter((m: any) => m.account.state === 0);
      const forEntry = open.filter((m: any) => Number(m.account.entryCloseTs) > t);
      const overdue = open.filter((m: any) => t > Number(m.account.expiryTs) + Number(m.account.voidGraceSecs));
      out.markets = { total: markets.length, open: open.length, openForEntry: forEntry.length, overdue: overdue.length };
      if (overdue.length) problems.push(`${overdue.length} market(s) are past expiry plus the void grace and still open: the keeper is not running`);
      // the price accounts a trade would read, for markets open for entry
      const feeds = [...new Set(forEntry.flatMap((m: any) => (m.account.kind === 1 ? [m.account.feedIdA, m.account.feedIdB] : [m.account.feedIdA]).map((b: number[]) => Buffer.from(b).toString("hex"))))] as string[];
      if (feeds.length) {
        const infos = await connection.getMultipleAccountsInfo(feeds.map((f) => priceAccount(f)));
        const ages = infos.map((i) => (i ? t - parsePriceAccount(i.data as Buffer).publishTime : null));
        out.priceAgesSecs = Object.fromEntries(feeds.map((f, i) => [f.slice(0, 6), ages[i]]));
        out.note = "a trade posts its own fresh price when these are stale, so old sponsored prices are not a problem";
      }
      const pool = await program.account.pool.fetchNullable(P.pool()); if (pool) out.pool = { shares: pool.totalShares.toString(), deployed: pool.deployed.toString(), paused: pool.paused };
    } catch (e: any) { problems.push(`could not read the program: ${String(e?.message ?? e).slice(0, 100)}`); }
  }
  try {
    const key = process.env.PYTH_API_KEY; const id = (registry.feeds as Record<string, string>).SOL;
    const t0 = Date.now(); const r = await fetch(`${HERMES}/v2/updates/price/latest?ids[]=${id}&parsed=true`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, cache: "no-store" });
    out.hermes = { status: r.status, ms: Date.now() - t0 }; if (!r.ok) problems.push(`Hermes answered ${r.status}: trades cannot post a fresh price`);
  } catch (e: any) { problems.push(`Hermes unreachable: ${String(e?.message ?? e).slice(0, 80)}`); }
  const body = { ok: problems.length === 0, problems, ...out }; const status = problems.length ? 503 : 200;
  memo = { at: Date.now(), status, body }; return Response.json(body, { status });
}
