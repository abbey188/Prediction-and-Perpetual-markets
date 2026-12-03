// A priority fee for a transaction touching the given accounts (the program, the market, the vault). Server side so the provider key never reaches the browser.
import { priorityFee } from "@/lib/server/fees";
import { PublicKey } from "@solana/web3.js";

export async function GET(req: Request) {
  const raw = (new URL(req.url).searchParams.get("accounts") ?? "").split(",").filter(Boolean).slice(0, 8);
  try { raw.forEach((a) => new PublicKey(a)); } catch { return Response.json({ error: "bad account" }, { status: 400 }); }
  return Response.json(await priorityFee(raw));
}
