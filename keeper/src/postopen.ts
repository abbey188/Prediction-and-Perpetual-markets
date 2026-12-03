// Live test of the app's in-transaction price update: open a position with a fresh Pyth update posted in the same bundle (no dependence on the sponsored
// price accounts), using the app's own helper (app/src/lib/pricePost.ts) and the same instruction builder the app uses.
//   ASSET=BTCSOL DUR=1800 tsx src/postopen.ts [force]     (force: always post, even if the sponsored accounts are fresh)
import { readFileSync } from "node:fs";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { FEEDS, PAIRS, bn, hermesLatest, log, now, pdas, setup, toBig } from "./common.js";
import { postAndConsume, sendInOrder, sponsoredAccount, sponsoredIsUsable, sponsoredState } from "../../app/src/lib/pricePost.js";

const saved = JSON.parse(readFileSync(new URL("../state/trader.json", import.meta.url), "utf8"));
const kp = Keypair.fromSecretKey(Uint8Array.from(saved.secret)); const c = setup(kp); const P = pdas(c.programId);
const ASSET = process.env.ASSET ?? "SOL"; const DUR = Number(process.env.DUR ?? "1800"); const pair = PAIRS[ASSET];
const feedA = pair ? FEEDS[pair.a] : FEEDS[ASSET]; const feedB = pair ? FEEDS[pair.b] : feedA; const feeds = pair ? [feedA, feedB] : [feedA];
const hex = (b: number[]) => Buffer.from(b).toString("hex");
const explorer = (s: string) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;
const t = now();
const markets = await c.program.account.market.all();
const open = markets.filter((mk: any) => mk.account.state === 0 && mk.account.kind === (pair ? 1 : 0) && hex(mk.account.feedIdA) === feedA && (!pair || hex(mk.account.feedIdB) === feedB) && Number(mk.account.expiryTs) - Number(mk.account.openTs) === DUR && Number(mk.account.entryCloseTs) > t + 40);
if (!open.length) throw new Error("no open market with room to enter");
const mk = open.sort((a: any, b: any) => Number(b.account.id) - Number(a.account.id))[0]; const m = mk.account;
const st = await sponsoredState(c.connection, feeds, t);
log(`sponsored accounts: oldest ${Number.isFinite(st.oldest) ? st.oldest : "missing"} s, leg skew ${st.skew} s -> ${sponsoredIsUsable(st) ? "usable" : "not usable"}`);
if (sponsoredIsUsable(st) && process.argv[2] !== "force") { log("sponsored accounts are fine; pass 'force' to test the posting path anyway"); process.exit(0); }

const nonce = Date.now() % 1_000_000_000; const ata = getAssociatedTokenAddressSync(P.usdc, kp.publicKey);
const before = await c.connection.getTokenAccountBalance(ata).then((b) => BigInt(b.value.amount));
const upd = await hermesLatest(feeds);
const build = (a: PublicKey, b: PublicKey) => c.program.methods.openPosition(bn(nonce), 24, 40, bn(30_000_000), false, bn(50_000_000)).accountsPartial({
  user: kp.publicKey, config: P.config, market: mk.publicKey, vault: P.vault(mk.publicKey), userUsdc: ata, position: P.position(mk.publicKey, kp.publicKey, nonce),
  kernel: m.kernel, priceA: a, priceB: b, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).instruction();
const txs = await postAndConsume(c.connection, c.wallet as any, upd.data, async (get) => [await build(get(feedA), get(feedB))]);
log(`${ASSET} market ${m.id}: ${txs.length} transaction(s): post update, trade, close update accounts`);
const sig = await sendInOrder(c.connection, c.wallet as any, txs);
const after = await c.connection.getTokenAccountBalance(ata).then((b) => BigInt(b.value.amount));
const tx = await c.connection.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
const logs = tx?.meta?.logMessages ?? [];
log(`position opened, paid ${(Number(before - after) / 1e6).toFixed(6)} USDC for a 30 USDC range 24-40`, explorer(sig));
log("last transaction touched the sponsored accounts?", tx!.transaction.message.getAccountKeys({ accountKeysFromLookups: tx!.meta!.loadedAddresses }).staticAccountKeys.some((k) => feeds.some((f) => k.equals(sponsoredAccount(f)))) ? "yes" : "no (it used the posted price accounts)");
log("program log:", logs.filter((l) => /Instruction|error|Error/i.test(l)).join(" | ").slice(0, 200));
