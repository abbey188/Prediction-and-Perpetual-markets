"use client";
// Transactions from the user's wallet. The wallet signs; the app never holds a key. Confirmation is by polling (no WebSocket needed).
import * as anchor from "@anchor-lang/core";
import BN from "bn.js";
import { Buffer } from "buffer";
import { ComputeBudgetProgram, Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "@/lib/wickless.idl.json";
import type { LiveMarket, PositionRow } from "@/lib/live";
import { postAndConsume, sendInOrder, sponsoredIsUsable, sponsoredState } from "@/lib/pricePost";

export const PROGRAM_ID = new PublicKey((idl as { address: string }).address);
const PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
export const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const u64 = (n: bigint | number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const addr = {
  config: () => pda([Buffer.from("config")]), usdc: () => pda([Buffer.from("usdc")]), mintAuth: () => pda([Buffer.from("mint_auth")]),
  vault: (m: PublicKey) => pda([Buffer.from("vault"), m.toBuffer()]),
  position: (m: PublicKey, owner: PublicKey, nonce: bigint | number) => pda([Buffer.from("pos"), m.toBuffer(), owner.toBuffer(), u64(nonce)]),
  faucet: (owner: PublicKey) => pda([Buffer.from("faucet"), owner.toBuffer()]),
  /** The sponsored Pyth price account for a feed (shard 0): a fixed address per feed. */
  price: (feedHex: string) => PublicKey.findProgramAddressSync([Buffer.from([0, 0]), Buffer.from(feedHex, "hex")], PUSH_ORACLE)[0],
};
export const usdcAta = (owner: PublicKey) => getAssociatedTokenAddressSync(addr.usdc(), owner);

type WalletLike = { publicKey: PublicKey; signTransaction?: any; signAllTransactions?: any; sendTransaction: (tx: Transaction, c: Connection) => Promise<string> };
function program(connection: Connection, wallet: WalletLike) {
  const provider = new anchor.AnchorProvider(connection, wallet as any, { commitment: "confirmed" });
  return new anchor.Program(idl as any, provider) as any;
}
/** Wait for a transaction by polling its status. */
export async function confirm(connection: Connection, sig: string) {
  for (let i = 0; i < 90; i++) {
    const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
    if (st?.err) throw new Error(`transaction failed: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("not confirmed after 90 s; check the explorer");
}
async function send(connection: Connection, wallet: WalletLike, ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs); const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash; tx.lastValidBlockHeight = lastValidBlockHeight; tx.feePayer = wallet.publicKey;
  // Sign in the wallet, then send through this app's own RPC: the network is explicit (devnet), never whatever the wallet happens to be set to.
  let sig: string;
  if (wallet.signTransaction) { const signed = await wallet.signTransaction(tx); sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" }); }
  else sig = await wallet.sendTransaction(tx, connection);
  await confirm(connection, sig); return sig;
}
const accountsFor = (user: PublicKey, m: LiveMarket, nonce: number) => ({
  user, config: addr.config(), market: new PublicKey(m.key), vault: addr.vault(new PublicKey(m.key)), userUsdc: usdcAta(user), position: addr.position(new PublicKey(m.key), user, nonce),
  kernel: new PublicKey(m.kernel), priceA: addr.price(m.feedA), priceB: addr.price(m.kind === 1 ? m.feedB : m.feedA), tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
});

export async function getTestUsdc(connection: Connection, wallet: WalletLike) {
  const p = program(connection, wallet); const user = wallet.publicKey;
  const ix = await p.methods.faucet().accountsPartial({ user, config: addr.config(), usdcMint: addr.usdc(), mintAuthority: addr.mintAuth(), userUsdc: usdcAta(user), faucetState: addr.faucet(user), tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).instruction();
  return send(connection, wallet, [ix]);
}
export async function usdcBalance(connection: Connection, owner: PublicKey): Promise<bigint> {
  try { return BigInt((await connection.getTokenAccountBalance(usdcAta(owner))).value.amount); } catch { return 0n; }
}
/** A priority fee from the app's server (Helius's estimate on mainnet, recent network fees elsewhere), as the instruction that sets it. Never blocks a trade: no estimate, no instruction. */
async function priorityFee(accounts: PublicKey[]): Promise<number> {
  try { const r = await fetch(`/api/priority-fee?accounts=${accounts.map((a) => a.toBase58()).join(",")}`, { cache: "no-store" }); const j = await r.json(); return r.ok && Number.isFinite(j.microLamports) ? j.microLamports : 0; } catch { return 0; }
}
/** The compute budget of a trade: a limit above the 200,000 default (shape positions are priced three times for the latency charge), and a priority fee when there is an estimate. */
const feeIx = (microLamports: number) => [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...(microLamports > 0 ? [ComputeBudgetProgram.setComputeUnitPrice({ microLamports })] : [])];
/** Run a trade that reads the market's price(s). If the sponsored Pyth accounts are fresh (and, for a pair, close together) the trade is one transaction on them;
 *  otherwise a signed update is fetched from the server and posted in the user's own bundle first, so a trade never waits for anyone to have pushed a price. */
async function tradeWithPrices(connection: Connection, wallet: WalletLike, m: LiveMarket, build: (priceA: PublicKey, priceB: PublicKey) => Promise<TransactionInstruction>, windowSecs = 30) {
  const feeds = m.kind === 1 ? [m.feedA, m.feedB] : [m.feedA];
  const fee = await priorityFee([PROGRAM_ID, new PublicKey(m.key), addr.vault(new PublicKey(m.key))]);
  const state = await sponsoredState(connection, feeds, Math.floor(Date.now() / 1000)).catch(() => null);
  // a sponsored price is used only if it will still be inside the program's freshness window when the transaction lands (about 12 s of margin for signing and confirmation)
  if (state && sponsoredIsUsable(state, Math.max(5, windowSecs - 12))) return send(connection, wallet, [...feeIx(fee), await build(addr.price(m.feedA), addr.price(m.kind === 1 ? m.feedB : m.feedA))]);
  const r = await fetch(`/api/price-update?ids=${feeds.join(",")}`, { cache: "no-store" });
  const j = await r.json(); if (!r.ok) throw new Error(`could not fetch a price update: ${j.error ?? r.status}`);
  const txs = await postAndConsume(connection, wallet, j.data, async (get) => [await build(get(m.feedA), get(m.kind === 1 ? m.feedB : m.feedA))], fee || 20_000);
  return sendInOrder(connection, wallet, txs);
}
export async function openRange(connection: Connection, wallet: WalletLike, m: LiveMarket, ia: number, ib: number, units: bigint, short: boolean, maxCost: bigint) {
  const p = program(connection, wallet); const nonce = Date.now() % 1_000_000_000;
  return tradeWithPrices(connection, wallet, m, (priceA, priceB) => p.methods.openPosition(new BN(nonce), ia, ib, new BN(units.toString()), short, new BN(maxCost.toString())).accountsPartial({ ...accountsFor(wallet.publicKey, m, nonce), priceA, priceB }).instruction());
}
export async function openShape(connection: Connection, wallet: WalletLike, m: LiveMarket, shape: number[], units: bigint, short: boolean, maxCost: bigint) {
  const p = program(connection, wallet); const nonce = Date.now() % 1_000_000_000;
  return tradeWithPrices(connection, wallet, m, (priceA, priceB) => p.methods.openShapePosition(new BN(nonce), shape, new BN(units.toString()), short, new BN(maxCost.toString())).accountsPartial({ ...accountsFor(wallet.publicKey, m, nonce), priceA, priceB }).instruction());
}
/** Sell a position back to the vault at its model price less the exit fee and latency charge (exit_position). The position account is closed and its rent returned. */
export async function exitPosition(connection: Connection, wallet: WalletLike, m: LiveMarket, row: PositionRow, windowSecs = 30) {
  const p = program(connection, wallet); const user = wallet.publicKey; const market = new PublicKey(m.key);
  return tradeWithPrices(connection, wallet, m, (priceA, priceB) => p.methods.exitPosition().accountsPartial({ user, config: addr.config(), market, kernel: new PublicKey(m.kernel), vault: addr.vault(market), userUsdc: usdcAta(user), position: new PublicKey(row.key), priceA, priceB, tokenProgram: TOKEN_PROGRAM_ID }).instruction(), windowSecs);
}
export async function claimAndClose(connection: Connection, wallet: WalletLike, row: PositionRow) {
  // The program pays the owner and closes the position in one instruction; anyone may send it. Kept under its old name for callers.
  const p = program(connection, wallet); const owner = wallet.publicKey; const market = new PublicKey(row.market); const position = new PublicKey(row.key);
  const claim = await p.methods.claim().accountsPartial({ market, vault: addr.vault(market), userUsdc: usdcAta(owner), config: addr.config(), position, owner, tokenProgram: TOKEN_PROGRAM_ID }).instruction();
  return send(connection, wallet, [claim]);
}
