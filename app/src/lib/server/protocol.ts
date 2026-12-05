// One read of the protocol state, shared by /api/live and /api/markets: config, pool, funding schedule, per-asset epochs and every market with its vault and free cover.
import { P, marketView, pda, parsePriceAccount, priceAccount, serverProgram } from "@/lib/server/chain";
import registry from "@/lib/registry.json";
import { MarketState } from "@/lib/engine/quote";

export interface PoolInfo { navMicro: string; deployedMicro: string; maxMarketBps: number; maxDeployedBps: number; minDepositMicro: string; paused: boolean; realisedMicro: string; fundingsClosed: number }
export interface ScheduleInfo { anchorTs: number; periodSecs: number; windowSecs: number; closeBufferSecs: number }
export interface EpochInfo { idx: number; durationSecs: number; entrySecs: number; settleWindowSecs: number; sigmaMin: string; sigmaMax: string }
export interface Protocol { serverTime: number; cfg: any; prm: any; markets: ReturnType<typeof marketView>[]; prices: Record<string, { price: string; publishTime: number }>; pool: PoolInfo | null; schedule: ScheduleInfo | null; assets: Record<string, { kind: number; feedA: string; feedB: string; epochs: EpochInfo[] }> }

const big = (x: any) => x.toString();
const hex = (b: number[]) => Buffer.from(b).toString("hex");
let memo: { at: number; v: Protocol } | null = null;

export async function readProtocol(maxAgeMs = 10_000): Promise<Protocol> {
  if (memo && Date.now() - memo.at < maxAgeMs) return memo.v;
  const { program, connection } = serverProgram();
  const poolVault = pda([Buffer.from("pool_vault")]), sched = pda([Buffer.from("pool_sched")]);
  const symbols = [...Object.keys(registry.assets), ...Object.keys(registry.pairs)];
  const [cfg, all, prm, pool, sch, poolBal, acs] = await Promise.all([
    program.account.config.fetch(P.config()), program.account.market.all(), program.account.params.fetchNullable(P.params()),
    program.account.pool.fetchNullable(P.pool()), program.account.poolSchedule.fetchNullable(sched),
    connection.getTokenAccountBalance(poolVault).then((b) => b.value.amount).catch(() => "0"),
    Promise.all(symbols.map((s) => program.account.assetConfig.fetchNullable(P.asset(s)).then((a: any) => [s, a] as const))),
  ]);
  const markets = await Promise.all(all.map(async (mk: any) => { const v = await connection.getTokenAccountBalance(P.vault(mk.publicKey)).then((b) => b.value.amount).catch(() => "0"); return marketView(mk.publicKey, mk.account, v); }));
  markets.sort((a, b) => Number(b.id) - Number(a.id));
  const feeds = [...new Set(markets.filter((m) => m.state === 0).flatMap((m) => (m.kind === 1 ? [m.feedA, m.feedB] : [m.feedA])))];
  const infos = feeds.length ? await connection.getMultipleAccountsInfo(feeds.map(priceAccount)) : [];
  const prices: Record<string, { price: string; publishTime: number }> = {}; feeds.forEach((f, i) => { const d = infos[i]?.data; if (d) prices[f] = parsePriceAccount(d); });
  const assets: Protocol["assets"] = {};
  for (const [s, a] of acs) if (a) assets[s] = { kind: a.kind, feedA: hex(a.feedIdA), feedB: hex(a.feedIdB), epochs: a.epochs.map((e: any, idx: number) => ({ e, idx })).filter((x: any) => x.e.enabled).map((x: any) => ({ idx: x.idx, durationSecs: x.e.durationSecs, entrySecs: x.e.entrySecs, settleWindowSecs: x.e.settleWindowSecs, sigmaMin: big(x.e.sigmaMin), sigmaMax: big(x.e.sigmaMax) })) };
  const v: Protocol = {
    serverTime: Math.floor(Date.now() / 1000), cfg, prm, markets, prices, assets,
    pool: pool ? { navMicro: poolBal, deployedMicro: big(pool.deployed), maxMarketBps: pool.maxMarketBps, maxDeployedBps: pool.maxDeployedBps, minDepositMicro: big(pool.minDeposit), paused: pool.paused, realisedMicro: big(pool.realisedPnl), fundingsClosed: pool.fundingsClosed } : null,
    schedule: sch ? { anchorTs: Number(big(sch.anchorTs)), periodSecs: sch.periodSecs, windowSecs: sch.windowSecs, closeBufferSecs: sch.closeBufferSecs } : null,
  };
  memo = { at: Date.now(), v }; return v;
}

/** The same rule the keeper uses before it opens a pool market: is a market ending at `expiry` allowed to start `now`, and if not, when is the next time it is. */
export function fundingOpensAt(sch: ScheduleInfo | null, now: number, durationSecs: number): { ok: boolean; opensAt: number | null; reason?: string } {
  if (!sch || sch.periodSecs <= 0) return { ok: true, opensAt: now };
  const { anchorTs: anchor, periodSecs: period, windowSecs: win, closeBufferSecs: buf } = sch;
  if (now < anchor) return { ok: false, opensAt: anchor + win, reason: "the pool's schedule has not started" };
  // the next start time t >= now with t outside the window and t + duration + buffer <= the next window start
  for (let k = 0; k < 4; k++) {
    const cycleStart = anchor + Math.floor((now - anchor) / period) * period + k * period, open = cycleStart + win, nextWin = cycleStart + period, t = Math.max(now, open);
    if (t + durationSecs + buf <= nextWin) return { ok: t === now, opensAt: t, reason: t === now ? undefined : "waiting for the pool's withdrawal window to close" };
  }
  return { ok: false, opensAt: null, reason: "this epoch is longer than the pool's funding period" };
}

export const marketStateOf = (m: ReturnType<typeof marketView>, table: bigint[]): MarketState => ({ gridLo: BigInt(m.gridLo), gridHi: BigInt(m.gridHi), sigma: BigInt(m.sigma), refPrice: BigInt(m.refPrice), openTs: BigInt(m.openTs), expiryTs: BigInt(m.expiryTs), table, smax: BigInt(m.smax), liab: m.liab.map((x: string) => BigInt(x)), longAdjBps: BigInt(m.longAdjBps), shortAdjBps: BigInt(m.shortAdjBps) });
/** Free cover of a market: what its vault holds above the worst case the book could owe. Negative never happens on a healthy market. */
export const freeCover = (m: ReturnType<typeof marketView>): string => { const worst = m.liab.reduce((a: bigint, x: string) => (BigInt(x) > a ? BigInt(x) : a), 0n); const f = BigInt(m.vault) - worst; return (f < 0n ? 0n : f).toString(); };
