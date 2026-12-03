// Signed Pyth price updates for the feeds the app trades, so a trade can post a fresh price in the user's own transaction.
// The Hermes key stays on the server. Only feed ids the product lists are served, so this is not an open proxy.
import registry from "@/lib/registry.json";
const HERMES = process.env.HERMES_URL ?? "https://pyth.dourolabs.app/hermes";
const LISTED = new Set(Object.values(registry.feeds as Record<string, string>));

export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter(Boolean);
  if (ids.length === 0 || ids.length > 2 || ids.some((i) => !LISTED.has(i))) return Response.json({ error: "unknown feed" }, { status: 400 });
  const key = process.env.PYTH_API_KEY;
  try {
    const r = await fetch(`${HERMES}/v2/updates/price/latest?${ids.map((i) => `ids[]=${i}`).join("&")}&encoding=base64&parsed=true`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, cache: "no-store" });
    if (!r.ok) return Response.json({ error: `pyth ${r.status}` }, { status: 502 });
    const j = await r.json();
    return Response.json({ data: j.binary.data as string[], publishTimes: Object.fromEntries((j.parsed as any[]).map((p) => [p.id, p.price.publish_time])) });
  } catch (e) { return Response.json({ error: String(e) }, { status: 502 }); }
}
