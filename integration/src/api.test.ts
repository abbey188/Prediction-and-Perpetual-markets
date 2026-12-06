// Contract tests of the app's server routes against live devnet: the shape of every answer the front end depends on, not the values (they move).
// Starts the app itself (next dev) unless API_BASE points at one that is already running.
//   cd integration && npx tsx src/api.test.ts           (API_BASE=https://your-deployment to test a deployed app)
import { spawn } from "node:child_process";
import { check, summary } from "./util.js";

const PORT = 3199; let BASE = process.env.API_BASE ?? ""; let dev: ReturnType<typeof spawn> | null = null;
const get = async (path: string) => { const r = await fetch(BASE + path); let body: any = null; try { body = await r.json(); } catch { /* not json */ } return { status: r.status, body }; };
async function start() {
  if (BASE) return;
  BASE = `http://localhost:${PORT}`;
  dev = spawn("npx", ["next", "dev", "-p", String(PORT)], { cwd: new URL("../../app/", import.meta.url).pathname, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error("the app did not start in 90 s")), 90_000); dev!.stdout!.on("data", (d) => { if (String(d).includes("Ready")) { clearTimeout(t); res(); } }); });
}
const TRADER = "8CuczCupEmNGbsriCswYahqTGmyuuM1e3Un2yXQpxmGW";   // a public devnet test wallet with history

async function main() {
  await start();
  console.log("history");
  for (const range of ["1D", "5D", "1M", "3M", "1Y"]) {
    const { status, body } = await get(`/api/history?symbol=SOL&range=${range}`);
    check(`SOL ${range}: ok, parallel arrays, ascending time, positive prices`, status === 200 && body.t.length === body.p.length && body.t.length > 50 && body.t.every((x: number, i: number) => i === 0 || x > body.t[i - 1]) && body.p.every((x: number) => x > 0), `${body?.t?.length} points`);
  }
  const pair = await get("/api/history?symbol=ETHBTC&range=5D");
  check("a pair is charted as a ratio", pair.status === 200 && pair.body.p.every((x: number) => x > 0.005 && x < 0.3), `last ${pair.body?.p?.at(-1)}`);
  check("an unknown range or asset is refused", (await get("/api/history?symbol=SOL&range=9Y")).status === 400 && (await get("/api/history?symbol=NOPE&range=1D")).status === 400);

  console.log("markets");
  const mk = await get("/api/markets");
  check("every listed asset and pair is present", mk.status === 200 && mk.body.assets.length >= 7, `${mk.body?.assets?.length} assets`);
  const assets: any[] = mk.body?.assets ?? [];
  check("each has a price, a 48 point line and only 4h, 24h or 3d epochs", assets.every((a) => a.price > 0 && Array.isArray(a.spark) && a.spark.length === 48 && a.epochs.every((e: any) => ["4h", "24h", "3d"].includes(e.label))));
  check("an open epoch names its market, settle time and vault; a closed one says why", assets.every((a) => a.epochs.every((e: any) => e.open ? (typeof e.market === "string" && e.expiryTs > mk.body.serverTime && BigInt(e.vault) >= 0n) : typeof e.reason === "string")));
  check("the largest stake, when given, is a positive amount", assets.every((a) => a.epochs.every((e: any) => !e.open || e.maxStake == null || BigInt(e.maxStake) >= 0n)));

  check("each asset carries its real token data: name, logo, Pyth symbol; a pair carries its two legs", assets.every((a) => a.token?.name && (a.pair ? a.token.legs?.length === 2 && a.token.legs.every((l: any) => l.image) : a.token.image && /^Crypto\.[A-Z]+\/USD$/.test(a.token.pythSymbol))));
  const logo = await fetch(BASE + assets.find((a) => !a.pair).token.image); check("a logo is served as an image", logo.status === 200 && (logo.headers.get("content-type") ?? "").startsWith("image/"));

  console.log("live state");
  const lv = await get("/api/live");
  check("config, pool, schedule and per-asset epochs", lv.status === 200 && lv.body.config?.baseFeeBps !== undefined && lv.body.pool && lv.body.schedule?.periodSecs > 0 && Object.keys(lv.body.assets).length >= 7);
  check("every market has a vault and a non-negative free cover", lv.body.markets.every((m: any) => BigInt(m.vault) >= 0n && BigInt(m.freeCover) >= 0n));
  check("the pool's per-market and total limits are sane", lv.body.pool.maxMarketBps <= lv.body.pool.maxDeployedBps && lv.body.pool.maxDeployedBps <= 10_000);

  console.log("a wallet");
  const pos = await get(`/api/positions?owner=${TRADER}`);
  check("positions answer with a list", pos.status === 200 && Array.isArray(pos.body.positions));
  check("every position that exists carries its opening (spot, premium, time)", pos.body.positions.every((p: any) => p.opened === null || (BigInt(p.opened.spot) > 0n && BigInt(p.opened.premium) > 0n && p.opened.time > 0)));
  const tr = await get(`/api/trades?owner=${TRADER}`);
  check("trades answer with opens, exits or payouts", tr.status === 200 && tr.body.trades.every((t: any) => ["opened", "closed", "paid"].includes(t.kind) && BigInt(t.amount) !== undefined));
  check("a bad wallet address is refused", (await get("/api/positions?owner=nope")).status === 400 && (await get("/api/trades?owner=nope")).status === 400);

  console.log("health");
  const h = await get("/api/health");
  check("health names its problems and the keeper's last transaction", Array.isArray(h.body.problems) && typeof h.body.ok === "boolean" && typeof h.body.keeper?.lastTransactionAgeSecs === "number", `problems: ${(h.body?.problems ?? []).join("; ") || "none"}`);
}
main().catch((e) => { console.log("  FAIL  the test run itself:", String(e?.message ?? e).slice(0, 200)); process.exitCode = 1; }).finally(() => { dev?.kill("SIGTERM"); setTimeout(() => process.exit(summary() && !process.exitCode ? 0 : 1), 500); });
