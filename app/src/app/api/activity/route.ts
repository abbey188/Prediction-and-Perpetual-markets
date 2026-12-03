// The program's recent transactions with their decoded events, for the activity panel and the proof page. Read-only, cached for 10 s.
import { connection as dynamic } from "next/server";
import { recentActivity } from "@/lib/server/activity";

export async function GET(req: Request) {
  await dynamic();
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? "20");
  try { return Response.json(await recentActivity(Number.isFinite(limit) ? limit : 20)); } catch (e: any) { return Response.json({ error: String(e?.message ?? e).slice(0, 200) }, { status: 502 }); }
}
