// Claim every settled or voided position the trader wallet holds, comparing each payout with the app's independent payout arithmetic, then close the position accounts.
//   tsx src/claimall.ts [market id ...]      (all markets when none are given)
import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { log, pdas, setup, toBig } from "./common.js";
import { payoutOf } from "../../app/src/lib/payout.js";

const saved = JSON.parse(readFileSync(new URL("../state/trader.json", import.meta.url), "utf8"));
const kp = Keypair.fromSecretKey(Uint8Array.from(saved.secret)); const c = setup(kp); const P = pdas(c.programId);
const only = new Set(process.argv.slice(2).map((x) => P.market(Number(x)).toBase58()));
const ata = getAssociatedTokenAddressSync(P.usdc, kp.publicKey);
const bal = async () => BigInt((await c.connection.getTokenAccountBalance(ata)).value.amount);
const explorer = (s: string) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;
const mine = await c.program.account.position.all([{ memcmp: { offset: 8 + 32, bytes: kp.publicKey.toBase58() } }]);
let ok = 0, bad = 0;
for (const p of mine) {
  const a: any = p.account; if (only.size && !only.has(a.market.toBase58())) continue;
  const m: any = await c.program.account.market.fetchNullable(a.market); if (!m || m.state === 0) continue;
  const expected = m.state === 1 ? payoutOf({ kind: a.kind, ia: a.ia, ib: a.ib, short: a.short, units: toBig(a.units).toString(), shape: a.shape, gridLo: toBig(m.gridLo).toString(), gridHi: toBig(m.gridHi).toString() }, toBig(m.settlementPrice)) : toBig(a.premium);
  if (a.claimed) { await c.program.methods.closePosition().accountsPartial({ owner: kp.publicKey, position: p.publicKey }).rpc(); continue; }
  const b0 = await bal();
  const sig = await c.program.methods.claim().accountsPartial({ user: kp.publicKey, market: a.market, vault: P.vault(a.market), userUsdc: ata, config: P.config, position: p.publicKey, owner: kp.publicKey, tokenProgram: TOKEN_PROGRAM_ID }).rpc();
  const got = (await bal()) - b0; const same = got === expected; same ? ok++ : bad++;
  log(`market ${toBig(m.id)} ${a.kind ? "shape" : `range ${a.ia}-${a.ib}`} ${a.short ? "short" : "long"}: claimed ${Number(got) / 1e6} USDC, independent ${Number(expected) / 1e6} ${same ? "MATCH" : "MISMATCH"}`, explorer(sig));
  await c.program.methods.closePosition().accountsPartial({ owner: kp.publicKey, position: p.publicKey }).rpc();
}
log(`${ok} payouts matched the independent arithmetic, ${bad} did not`);
