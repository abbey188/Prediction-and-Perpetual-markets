// Server-side RPC with failover. One list of endpoints (RPC_URLS, then RPC_URL, HELIUS_RPC_URL, the public devnet endpoint), tried in order.
// An endpoint that fails (network error, timeout, 429, 5xx) is skipped for 30 seconds so a dead provider does not slow every request.
// A JSON-RPC error answer is NOT a failure of the endpoint (a bad request fails the same everywhere), so it is returned as is.
// The keys inside these URLs live only in the server environment and never reach the browser.
const PUBLIC = "https://api.devnet.solana.com";
export function rpcUrls(): string[] {
  const list = [...(process.env.RPC_URLS ?? "").split(","), process.env.RPC_URL, process.env.HELIUS_RPC_URL, PUBLIC].map((s) => s?.trim()).filter((s): s is string => !!s);
  return [...new Set(list)];
}
export const rpcUrl = () => rpcUrls()[0];
const downUntil = new Map<string, number>();
const TIMEOUT_MS = Number(process.env.RPC_TIMEOUT_MS ?? "8000"), COOLDOWN_MS = 30_000;
export const hostOf = (u: string) => { try { return new URL(u).host; } catch { return "?"; } };

export async function rpcFetch(body: string, init: { headers?: Record<string, string> } = {}): Promise<{ status: number; text: string; host: string; failovers: number }> {
  const urls = rpcUrls(); const t = Date.now();
  const order = [...urls.filter((u) => (downUntil.get(u) ?? 0) <= t), ...urls.filter((u) => (downUntil.get(u) ?? 0) > t)];   // healthy first, cooling-down ones last resort
  let failovers = 0, last = "no endpoint configured";
  for (const url of order) {
    try {
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(init.headers ?? {}) }, body, cache: "no-store", signal: ctl.signal }).finally(() => clearTimeout(timer));
      if (r.status === 429 || r.status >= 500) { downUntil.set(url, Date.now() + COOLDOWN_MS); failovers++; last = `${hostOf(url)} answered ${r.status}`; continue; }
      downUntil.delete(url); return { status: r.status, text: await r.text(), host: hostOf(url), failovers };
    } catch (e: any) { downUntil.set(url, Date.now() + COOLDOWN_MS); failovers++; last = `${hostOf(url)} ${e?.name === "AbortError" ? "timed out" : "unreachable"}`; }
  }
  throw new Error(`no RPC endpoint answered (${last})`);
}

/** A fetch for web3.js that goes through the failover list: the server's read-only Connection uses it. */
export const failoverFetch: typeof fetch = async (_input, init) => {
  const r = await rpcFetch(String(init?.body ?? ""));
  return new Response(r.text, { status: r.status, headers: { "Content-Type": "application/json" } });
};

/** Per-client request budget for the public RPC route: a small token bucket in memory (per server instance). */
const buckets = new Map<string, { n: number; at: number }>();
export function allow(client: string, perMinute = Number(process.env.RPC_RATE_PER_MIN ?? "240")): boolean {
  const t = Date.now(); const b = buckets.get(client) ?? { n: perMinute, at: t };
  b.n = Math.min(perMinute, b.n + ((t - b.at) / 60_000) * perMinute); b.at = t;
  if (buckets.size > 5000) buckets.clear();
  if (b.n < 1) { buckets.set(client, b); return false; }
  b.n -= 1; buckets.set(client, b); return true;
}
