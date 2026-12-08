"use client";
// The data the pages read, as React hooks. Each is a thin wrapper over a server route (or the wallet's connection) and a pure function in tradeView.ts, so the logic that
// matters is tested without a browser. Every hook keeps its last good answer when a refresh fails (a stale flag says so), pauses while the tab is hidden, and backs off after errors.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { addr, usdcBalance } from "./client";
import { faucetStatus, withLivePrice } from "./tradeView";

export interface Polled<T> { data: T | null; error: string | null; /** a refresh failed but older data is still shown */ stale: boolean; loading: boolean; updatedAt: number | null; refresh: () => void }

/** Fetch JSON every `everyMs` (null url = off). Keeps the last good data, pauses while hidden, doubles its wait after each error up to a minute. */
export function usePoll<T>(url: string | null, everyMs: number): Polled<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null; updatedAt: number | null; loading: boolean }>({ data: null, error: null, updatedAt: null, loading: !!url });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!url) { setState({ data: null, error: null, updatedAt: null, loading: false }); return; }
    let alive = true, timer: ReturnType<typeof setTimeout> | undefined, fails = 0; const ctl = new AbortController();
    setState((s) => ({ ...s, loading: s.data === null }));
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) { timer = setTimeout(load, 2000); return; }
      try {
        const r = await fetch(url, { cache: "no-store", signal: ctl.signal }); const j = await r.json(); if (!alive) return;
        if (!r.ok) throw new Error(j?.error ?? `answered ${r.status}`);
        fails = 0; setState({ data: j as T, error: null, updatedAt: Date.now(), loading: false });
      } catch (e: any) { if (!alive || e?.name === "AbortError") return; fails++; setState((s) => ({ ...s, error: String(e?.message ?? e), loading: false })); }
      if (alive) timer = setTimeout(load, Math.min(60_000, everyMs * 2 ** fails));
    };
    load(); return () => { alive = false; ctl.abort(); if (timer) clearTimeout(timer); };
  }, [url, everyMs, nonce]);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, stale: state.error !== null && state.data !== null, refresh };
}

/** The current time in seconds, ticking every `ms`. For countdowns; pass a longer interval where seconds do not matter. */
export function useNow(ms = 1000): number {
  // 0 until the page is in the browser: reading the clock while the server renders would freeze that time into the page.
  const [now, setNow] = useState(0);
  useEffect(() => { const tick = () => setNow(Math.floor(Date.now() / 1000)); tick(); const id = setInterval(tick, ms); return () => clearInterval(id); }, [ms]);
  return now;
}

// ---- the Markets page: every asset and pair, with its epochs (see /api/markets)
export interface MarketsEpoch { label: "4h" | "24h" | "3d"; durationSecs: number; open: boolean; market?: string; id?: string; expiryTs?: number; entryCloseTs?: number; vault?: string; freeCover?: string; maxStake?: string | null; opensAt?: number | null; reason?: string }
export interface TokenInfo { symbol: string; name: string; image: string | null; pythSymbol: string | null; legs?: TokenInfo[] }
export interface MarketsAsset { symbol: string; name: string; token: TokenInfo; pair: boolean; price: number; change24h: number | null; spark: number[]; epochs: MarketsEpoch[] }
export interface MarketsAnswer { serverTime: number; assets: MarketsAsset[]; source: { price: string; history: string; markets: string } }
export const useMarkets = () => usePoll<MarketsAnswer>("/api/markets", 10_000);

// ---- the chart: history for a range, with the live price as its last point
export type RangeKey = "1D" | "5D" | "1M" | "3M" | "1Y";
interface HistoryAnswer { symbol: string; range: RangeKey; granularity: number; t: number[]; p: number[]; l?: number[]; h?: number[]; source: string }
const TTL: Record<RangeKey, number> = { "1D": 60_000, "5D": 300_000, "1M": 900_000, "3M": 3_600_000, "1Y": 3_600_000 };
const historyCache = new Map<string, { at: number; v: HistoryAnswer }>();
export function useHistory(symbol: string | null, range: RangeKey, livePrice: number | null) {
  const key = symbol ? `${symbol}:${range}` : null; const [answer, setAnswer] = useState<HistoryAnswer | null>(key ? historyCache.get(key)?.v ?? null : null);
  const [error, setError] = useState<string | null>(null); const [loading, setLoading] = useState(false); const now = useNow(1000);
  useEffect(() => {
    if (!key) { setAnswer(null); return; } const hit = historyCache.get(key); setAnswer(hit?.v ?? null); setError(null);
    if (hit && Date.now() - hit.at < TTL[range]) return;
    let alive = true; setLoading(true);
    fetch(`/api/history?symbol=${symbol}&range=${range}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j?.error ?? `answered ${r.status}`); if (alive) { historyCache.set(key, { at: Date.now(), v: j }); setAnswer(j); } })
      .catch((e) => { if (alive) setError(String(e?.message ?? e)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [key, symbol, range]);
  // every price the page has seen since it opened, one per 5 s, so the end of the line grows with the market instead of only its last point moving
  const ticks = useRef<{ t: number; p: number }[]>([]); const lastSym = useRef<string | null>(null); const live = useRef<number | null>(null); useEffect(() => { live.current = livePrice; }, [livePrice]);
  useEffect(() => { if (lastSym.current !== symbol) { lastSym.current = symbol; ticks.current = []; } if (!(now > 0) || !live.current) return; const a = ticks.current; if (!a.length || now >= a[a.length - 1].t + 5) { a.push({ t: now, p: live.current }); if (a.length > 1500) a.shift(); } }, [now, symbol]);
  const series = useMemo(() => {
    if (!answer) return null;
    const g = answer.granularity; let t = answer.t, pr = answer.p; if (t.length && now - t[t.length - 1] < g) { t = t.slice(0, -1); pr = pr.slice(0, -1); }
    const tk = ticks.current.filter((q) => q.t > (t[t.length - 1] ?? 0));
    const base = livePrice && now > 0 ? (tk.length > 1 ? { t: [...t, ...tk.map((q) => q.t)], p: [...pr, ...tk.map((q) => q.p)] } : withLivePrice(answer.t, answer.p, now, livePrice, g)) : { t: answer.t, p: answer.p };
    // lows and highs line up with the closes except where the live price replaced or extended the last candle
    const fit = (a?: number[], fallback?: number[]) => a ? (base.t.length === a.length ? a : [...a.slice(0, base.t.length - 1), (fallback ?? base.p)[base.t.length - 1]]) : undefined;
    return { ...base, l: fit(answer.l), h: fit(answer.h) };
  }, [answer, livePrice, now]);
  return { series, granularity: answer?.granularity ?? null, source: answer?.source ?? null, loading, error, stale: error !== null && answer !== null };
}

// ---- a wallet: history of opens, early exits and payouts (see /api/trades)
export interface TradeRow { signature: string; time: number | null; kind: "opened" | "closed" | "paid"; market: string | null; amount: string; spot?: string }
export const useTrades = (owner: string | null) => usePoll<{ trades: TradeRow[] }>(owner ? `/api/trades?owner=${owner}` : null, 15_000);

// ---- a wallet: SOL and test USDC, refreshed every 10 s and on demand after a transaction
export function useBalances(owner: PublicKey | null) {
  const { connection } = useConnection(); const [v, setV] = useState<{ sol: bigint; usdc: bigint } | null>(null); const [error, setError] = useState<string | null>(null); const [n, setN] = useState(0);
  const key = owner?.toBase58() ?? null; const ref = useRef(owner); ref.current = owner;
  useEffect(() => {
    if (!key) { setV(null); return; } let alive = true;
    const load = async () => { try { const o = ref.current!; const [sol, usdc] = await Promise.all([connection.getBalance(o), usdcBalance(connection, o)]); if (alive) { setV({ sol: BigInt(sol), usdc }); setError(null); } } catch (e: any) { if (alive) setError(String(e?.message ?? e)); } };
    load(); const id = setInterval(load, 10_000); return () => { alive = false; clearInterval(id); };
  }, [key, connection, n]);
  return { sol: v?.sol ?? null, usdc: v?.usdc ?? null, error, refresh: useCallback(() => setN((x) => x + 1), []) };
}

// ---- the test-USDC top-up: can this wallet claim now, and if not, when
export function useFaucet(owner: PublicKey | null) {
  const { connection } = useConnection(); const [last, setLast] = useState<number | null | undefined>(undefined); const [n, setN] = useState(0); const now = useNow(1000);
  const key = owner?.toBase58() ?? null;
  useEffect(() => {
    if (!key) { setLast(undefined); return; } let alive = true;
    connection.getAccountInfo(addr.faucet(new PublicKey(key))).then((a) => { if (!alive) return; setLast(a && a.data.length >= 16 ? Number(a.data.readBigInt64LE(8)) : null); }).catch(() => { if (alive) setLast(undefined); });
    return () => { alive = false; };
  }, [key, connection, n]);
  return { ready: last !== undefined, ...faucetStatus(last ?? null, now), refresh: useCallback(() => setN((x) => x + 1), []) };
}

/** A number that glides to its new value instead of jumping (the live price line and dot). Moves at about 30 frames a second for `ms`, and not at all under reduced motion. */
export function useSmooth(target: number | null, ms = 700): number | null {
  const [v, setV] = useState<number | null>(target); const cur = useRef<number | null>(target);
  useEffect(() => {
    if (target === null) { cur.current = null; setV(null); return; }
    const from = cur.current; const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (from === null || reduce || from === target) { cur.current = target; setV(target); return; }
    let raf = 0, last = 0; const t0 = performance.now();
    const step = (t: number) => { const u = Math.min(1, (t - t0) / ms), e = 1 - (1 - u) ** 3; cur.current = from + (target - from) * e; if (t - last > 30 || u === 1) { last = t; setV(cur.current); } if (u < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** A popover that closes when you press anywhere outside it, or Escape. Attach the returned ref to the popover's wrapper (button and panel together). */
export function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null); const closeRef = useRef(close); useEffect(() => { closeRef.current = close; });
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); };
    document.addEventListener("pointerdown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  return ref;
}
