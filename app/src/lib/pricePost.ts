// Post fresh Pyth prices in the same bundle as a trade, so opening a position never depends on anyone else having pushed a price.
// The program already accepts a price account owned by the Pyth receiver (the same accounts the keeper posts for settlement), so nothing on chain changes.
// Used by the browser (wallet adapter) and by the live test script (a keypair wallet); it holds no key and no Node-only import.
import { Connection, PublicKey, TransactionInstruction, VersionedTransaction } from "@solana/web3.js";

type WalletLike = { publicKey: PublicKey; signTransaction?: any; signAllTransactions?: any };
/** The sponsored Pyth price account for a feed (shard 0): a fixed address per feed. */
const PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
export const sponsoredAccount = (feedHex: string) => PublicKey.findProgramAddressSync([Buffer.from([0, 0]), Buffer.from(feedHex, "hex")], PUSH_ORACLE)[0];
/** Publish time of a price account, read from its raw bytes (PriceUpdateV2 layout). */
export function publishTimeOf(data: Uint8Array): number {
  const d = Buffer.from(data); let o = 8 + 32; o += d[o] === 0 ? 2 : 1; o += 32; return Number(d.readBigInt64LE(o + 20));
}
/** Latest price age (seconds) over the given feeds and the spread between their publish times, from the sponsored accounts. Infinity when an account is missing. */
export async function sponsoredState(connection: Connection, feeds: string[], nowSecs: number) {
  const infos = await connection.getMultipleAccountsInfo(feeds.map(sponsoredAccount));
  const times = infos.map((i) => (i ? publishTimeOf(i.data) : 0));
  return { oldest: Math.max(...times.map((t) => (t ? nowSecs - t : Infinity))), skew: Math.max(...times) - Math.min(...times) };
}
/** Whether the sponsored accounts are good enough to trade on as they are (fresh, and for a pair both legs close together). Otherwise post a price. */
export const sponsoredIsUsable = (s: { oldest: number; skew: number }, maxAge = 45, maxSkew = 3) => s.oldest <= maxAge && s.skew <= maxSkew;

/**
 * Build the transactions that post the updates, run `consumers` against the posted accounts, and close them again.
 * `updateData` is the base64 update blob(s) from /api/price-update. Returns versioned transactions with the ephemeral signers already applied;
 * the caller signs them with the wallet and sends them in order.
 */
export async function postAndConsume(connection: Connection, wallet: WalletLike, updateData: string[], consumers: (get: (feedHex: string) => PublicKey) => Promise<TransactionInstruction[]>, cuPrice = 20_000) {
  const { PythSolanaReceiver } = await import("@pythnetwork/pyth-solana-receiver");
  const receiver = new PythSolanaReceiver({ connection, wallet: wallet as any });
  const b = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await b.addPostPriceUpdates(updateData);
  await b.addPriceConsumerInstructions(async (get: (f: string) => PublicKey) => (await consumers((f) => get(f.startsWith("0x") ? f : "0x" + f))).map((instruction) => ({ instruction, signers: [], computeUnits: 400_000 })));   // a shape position is priced three times (now, and one window move up and down), so it needs more than the 200,000 default
  const txs = await b.buildVersionedTransactions({ computeUnitPriceMicroLamports: cuPrice });
  return txs as { tx: VersionedTransaction; signers: any[] }[];
}

/** Sign (ephemeral signers first, then the wallet, all in one wallet prompt when the wallet can sign several at once) and send in order, polling for each confirmation. Returns the last signature. */
export async function sendInOrder(connection: Connection, wallet: WalletLike, txs: { tx: VersionedTransaction; signers: any[] }[]) {
  for (const { tx, signers } of txs) if (signers.length) tx.sign(signers);
  const signed: VersionedTransaction[] = wallet.signAllTransactions ? await wallet.signAllTransactions(txs.map((x) => x.tx)) : [];
  if (!wallet.signAllTransactions) for (const { tx } of txs) signed.push(await wallet.signTransaction(tx));
  let last = "";
  for (const tx of signed) {
    const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed" });
    for (let i = 0; ; i++) {
      const st = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
      if (st?.err) throw new Error(`transaction failed: ${JSON.stringify(st.err)}`);
      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) break;
      if (i > 90) throw new Error("not confirmed after 90 s; check the explorer");
      await new Promise((r) => setTimeout(r, 1000));
    }
    last = sig;
  }
  return last;
}
