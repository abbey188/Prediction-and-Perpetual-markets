"use client";
// Live protocol state from the server routes, as hooks. Everything here is read from Solana devnet; nothing is simulated.
import { useEffect, useState } from "react";
import { MarketState } from "@/lib/engine/quote";

export interface LiveMarket { key: string; id: string; state: number; kind: number; feedA: string; feedB: string; kernel: string; openTs: string; entryCloseTs: string; expiryTs: string; refPrice: string; sigma: string; gridLo: string; gridHi: string; settlementPrice: string; smax: string; owed: string; longAdjBps: number; shortAdjBps: number; nSlots: number; slotMask: number; nSamples: number; liab: string[]; vault: string; maxAgeSecs: number; settleWindowSecs: number; freeCover?: string }
export interface LiveConfig { baseFeeBps: number; surchargeMaxBps: number; invKBps: number; maxAgeSecs: number; lagKBps: number; oracleMaxAgeSecs: number; exitFeeBps: number; exitEnabled: boolean; paused: boolean; usdcMint: string }
export interface LivePool { navMicro: string; deployedMicro: string; maxMarketBps: number; maxDeployedBps: number; minDepositMicro: string; paused: boolean; realisedMicro: string; fundingsClosed: number }
export interface LiveSchedule { anchorTs: number; periodSecs: number; windowSecs: number; closeBufferSecs: number }
export interface LiveEpoch { idx: number; durationSecs: number; entrySecs: number; settleWindowSecs: number; sigmaMin: string; sigmaMax: string }
export interface Live { serverTime: number; config: LiveConfig; markets: LiveMarket[]; prices: Record<string, { price: string; publishTime: number }>; pool?: LivePool | null; schedule?: LiveSchedule | null; assets?: Record<string, { kind: number; feedA: string; feedB: string; epochs: LiveEpoch[] }> }
export interface PositionRow { key: string; market: string; marketState: number | null; settlementPrice: string; gridLo: string; gridHi: string; nonce: string; kind: number; ia: number; ib: number; short: boolean; claimed: boolean; units: string; premium: string; shape: number[]; opened?: { signature: string; time: number | null; spot: string; premium: string; units: string; feeBps: string } | null }

export function useLive(everyMs = 4000) {
  const [live, setLive] = useState<Live | null>(null); const [err, setErr] = useState<string | null>(null); const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = async () => { try { const r = await fetch("/api/live", { cache: "no-store" }); const j = await r.json(); if (!alive) return; if (!r.ok) setErr(j.error ?? "chain data unavailable"); else { setLive(j); setErr(null); } } catch (e) { if (alive) setErr(String(e)); } };
    load(); const id = setInterval(load, everyMs); return () => { alive = false; clearInterval(id); };
  }, [everyMs, tick]);
  return { live, err, refresh: () => setTick((t) => t + 1) };
}

const tables = new Map<string, bigint[]>();
export function useKernel(key: string | null) {
  const [table, setTable] = useState<bigint[] | null>(key ? tables.get(key) ?? null : null);
  useEffect(() => {
    if (!key) { setTable(null); return; } const hit = tables.get(key); if (hit) { setTable(hit); return; }
    let alive = true; fetch(`/api/kernel?key=${key}`).then((r) => r.json()).then((j) => { if (!alive || !j.table) return; const t = j.table.map((x: string) => BigInt(x)); tables.set(key, t); setTable(t); }).catch(() => {});
    return () => { alive = false; };
  }, [key]);
  return table;
}

export function usePositions(owner: string | null, refreshKey: number) {
  const [rows, setRows] = useState<PositionRow[]>([]);
  useEffect(() => {
    if (!owner) { setRows([]); return; } let alive = true;
    const load = () => fetch(`/api/positions?owner=${owner}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (alive && j.positions) setRows(j.positions); }).catch(() => {});
    load(); const id = setInterval(load, 8000); return () => { alive = false; clearInterval(id); };
  }, [owner, refreshKey]);
  return rows;
}

export const toMarketState = (m: LiveMarket, table: bigint[]): MarketState => ({ gridLo: BigInt(m.gridLo), gridHi: BigInt(m.gridHi), sigma: BigInt(m.sigma), refPrice: BigInt(m.refPrice), openTs: BigInt(m.openTs), expiryTs: BigInt(m.expiryTs), table, smax: BigInt(m.smax), liab: m.liab.map((x) => BigInt(x)), longAdjBps: BigInt(m.longAdjBps), shortAdjBps: BigInt(m.shortAdjBps) });
