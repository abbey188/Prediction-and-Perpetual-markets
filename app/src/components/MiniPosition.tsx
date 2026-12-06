"use client";
import Link from "next/link";
import { money, pct, priceText } from "@/lib/format";
import type { MarketsAnswer } from "@/lib/hooks";
import { Live, PositionRow, useKernel } from "@/lib/live";
import { payoutOf } from "@/lib/payout";
import { describe } from "@/lib/trade";
import { positionValue, specOf } from "@/lib/tradeView";
import { metaOf } from "@/lib/useMeta";

export default function MiniPosition({ r, live, markets, now, pair }: { r: PositionRow; live: Live; markets: MarketsAnswer | null; now: number; pair: boolean }) {
  const m = live.markets.find((x) => x.key === r.market); const table = useKernel(m?.kernel ?? null); const meta = metaOf(m, live, markets);
  const val = positionValue(live, r, m, table, now, r.marketState === 1 ? payoutOf(r, BigInt(r.settlementPrice)) : undefined); const fmt = (x: number) => priceText(x, pair);
  return (
    <Link href={`/app/positions/${r.key}`} className="flex gap-3 items-center justify-between py-2.5 px-1 border-t border-ink/10 text-sm hover:bg-ink/[0.03] transition-colors rounded">
      <span className="font-semibold min-w-0 truncate">{m ? describe(specOf(r), r.short, m, fmt) : "…"} <span className="sub">{meta?.epoch}</span></span>
      <span className="sub whitespace-nowrap">paid {money(BigInt(r.premium))}</span>
      <span className="font-bold whitespace-nowrap" style={{ color: val.change === null ? undefined : val.change >= 0 ? "var(--up)" : "var(--down)" }}>worth {val.worth !== null ? money(val.worth) : "—"} {val.change !== null && pct(val.change)}</span>
    </Link>
  );
}
