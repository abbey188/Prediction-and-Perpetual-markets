// The token data the interface shows must be real and must not drift from the rest of the system: every listed asset has Pyth's symbol for the same feed id the program
// uses, a logo that exists and matches the recorded hash, and every pair resolves to two listed legs. No network.
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import registry from "../../app/src/lib/registry.json" with { type: "json" };
import tokens from "../../app/src/lib/tokens.json" with { type: "json" };
import { allTokens, tokenOf } from "../../app/src/lib/tokens.js";
import { check, summary } from "./util.js";

const root = new URL("../../app/", import.meta.url).pathname;
console.log("token data");
for (const sym of Object.keys(registry.feeds)) {
  const t = (tokens as any).assets[sym];
  check(`${sym}: present, with a name and Pyth's symbol`, !!t && !!t.name && t.pythSymbol === `Crypto.${sym}/USD`, t ? `${t.name} / ${t.pythSymbol}` : "missing");
  check(`${sym}: the feed id equals the registry's (the one the program trades on)`, t?.feedId === (registry.feeds as any)[sym]);
  const file = root + "public" + t?.image; const ok = !!t && existsSync(file);
  check(`${sym}: the logo exists and matches its recorded hash`, ok && createHash("sha256").update(readFileSync(file)).digest("hex") === t.imageSha256, t?.image);
  check(`${sym}: the logo is a PNG`, ok && readFileSync(file).subarray(0, 4).toString("hex") === "89504e47");
}
for (const [key, p] of Object.entries(registry.pairs) as [string, any][]) { const t = tokenOf(key); check(`${key}: a pair of ${p.a} and ${p.b}, each leg a real token with a logo`, t.legs?.length === 2 && t.legs[0].symbol === p.a && t.legs[1].symbol === p.b && t.legs.every((l) => !!l.image)); }
check("every listed asset and pair resolves", allTokens().length === Object.keys(registry.feeds).length + Object.keys(registry.pairs).length);
check("an unknown symbol is an error, not a made-up token", (() => { try { tokenOf("NOPE"); return false; } catch { return true; } })());
process.exit(summary() ? 0 : 1);
