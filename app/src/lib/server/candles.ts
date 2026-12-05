// Public candles for the charts: Coinbase spot for an asset, the ratio of two legs for a pair. Server side only. Nothing here is simulated.
export const CB = "https://api.exchange.coinbase.com/products";
export type Row = [number, number, number, number, number, number]; // time, low, high, open, close, volume

export async function candles(product: string, granularity: number, start: number, end: number): Promise<Row[]> {
  const out = new Map<number, Row>(); const span = 300 * granularity;
  for (let t = start; t < end; t += span) {
    const e = Math.min(t + span, end);
    const r = await fetch(`${CB}/${product}/candles?granularity=${granularity}&start=${new Date(t * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`, { next: { revalidate: granularity === 3600 ? 3600 : 30 } });
    if (!r.ok) throw new Error(`coinbase ${product} ${r.status}`);
    for (const row of (await r.json()) as Row[]) out.set(row[0], row);
  }
  return [...out.values()].sort((a, b) => a[0] - b[0]);
}


/** A pair has no exchange product of its own: its candles are the ratio of the two legs' USD candles on the times both have (open to open, close to close). */
export async function pairCandles(legA: string, legB: string, granularity: number, start: number, end: number): Promise<Row[]> {
  const [ra, rb] = await Promise.all([candles(`${legA}-USD`, granularity, start, end), candles(`${legB}-USD`, granularity, start, end)]);
  const mb = new Map(rb.map((r) => [r[0], r]));
  return ra.filter((r) => mb.has(r[0])).map((r) => { const q = mb.get(r[0])!; const o = r[3] / q[3], c = r[4] / q[4]; return [r[0], Math.min(o, c), Math.max(o, c), o, c, 0] as Row; });
}

