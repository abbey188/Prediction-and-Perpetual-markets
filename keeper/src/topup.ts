// Add test USDC to the vaults of open, admin-funded markets (pool-funded markets cannot be topped up by the admin). Devnet only.
// The admin can mint test USDC for itself, so the amounts are not limited by any balance: this mints more first when it is short.
//   KEYPAIR=<admin wallet> tsx src/topup.ts <USDC per market> [4h|24h|3d|all]       add that much to each matching vault
//   KEYPAIR=<any wallet>   tsx src/topup.ts status                                 list open markets, vault size and who funded them
//   DRY=1 ...                                                                      simulate only, send nothing
import { Transaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { bn, log, pdas, setup, toBig } from "./common.js";

const c = setup();
const P = pdas(c.programId);
const [arg, which = "all"] = process.argv.slice(2);
const LABEL: Record<number, string> = { 1800: "30m", 14400: "4h", 86400: "24h", 259200: "3d" };
const usd = (x: bigint) => (Number(x) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 });
const cfg: any = await c.program.account.config.fetch(P.config);
const ata = getAssociatedTokenAddressSync(P.usdc, cfg.admin);

const rows: { key: any; id: string; label: string; vault: number; pool: boolean; expiry: number }[] = [];
for (const m of await c.program.account.market.all()) {
  const a: any = m.account;
  if (a.state !== 0) continue;
  const dur = Number(a.expiryTs) - Number(a.openTs);
  const funding = await c.connection.getAccountInfo(P.funding(m.publicKey));
  const vault = Number((await c.connection.getTokenAccountBalance(P.vault(m.publicKey))).value.amount);
  rows.push({ key: m.publicKey, id: toBig(a.id).toString(), label: LABEL[dur] ?? `${dur}s`, vault, pool: !!funding, expiry: Number(a.expiryTs) });
}
rows.sort((x, y) => x.label.localeCompare(y.label) || Number(x.id) - Number(y.id));
for (const r of rows) log(`market ${r.id} ${r.label}: vault $${usd(BigInt(r.vault))}, ${r.pool ? "pool-funded (cannot be topped up)" : "admin-funded"}, expires ${new Date(r.expiry * 1000).toISOString().slice(0, 16)}Z`);
if (arg === undefined || arg === "status") process.exit(0);

const amount = BigInt(Math.round(Number(arg) * 1e6));
if (amount <= 0n) throw new Error("give an amount in USDC");
if (!process.env.DRY && !c.kp.publicKey.equals(cfg.admin)) throw new Error(`this key is ${c.kp.publicKey.toBase58().slice(0, 8)}, the admin is ${cfg.admin.toBase58().slice(0, 8)}`);
const targets = rows.filter((r) => !r.pool && (which === "all" || r.label === which));
if (!targets.length) { log("nothing to top up: no open admin-funded market matches"); process.exit(0); }

const need = amount * BigInt(targets.length);
const have = BigInt((await c.connection.getTokenAccountBalance(ata)).value.amount);
if (have < need && !process.env.DRY) {
  const sig = await c.program.methods.adminMint(bn(200_000_000_000)).accountsPartial({ admin: cfg.admin, config: P.config, usdcMint: P.usdc, mintAuthority: P.mintAuth, adminUsdc: ata, tokenProgram: TOKEN_PROGRAM_ID }).rpc();
  log("minted 200,000 test USDC to the admin", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}
for (const t of targets) {
  const ix = await c.program.methods.seedVault(bn(amount)).accountsPartial({ admin: cfg.admin, config: P.config, market: t.key, vault: P.vault(t.key), adminUsdc: ata, funding: P.funding(t.key), tokenProgram: TOKEN_PROGRAM_ID }).instruction();
  if (process.env.DRY) {
    const tx = new Transaction().add(ix);
    tx.feePayer = cfg.admin;
    tx.recentBlockhash = (await c.connection.getLatestBlockhash()).blockhash;
    const r: any = await c.connection.simulateTransaction(tx).catch((e: any) => ({ value: { err: String(e.message ?? e).slice(0, 160) } }));
    log(`DRY market ${t.id} ${t.label}: +$${usd(amount)} ->`, r.value.err ? JSON.stringify(r.value.err) : "would succeed");
    continue;
  }
  const sig = await c.provider.sendAndConfirm(new Transaction().add(ix));
  log(`market ${t.id} ${t.label}: +$${usd(amount)}`, `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}
log("done");
