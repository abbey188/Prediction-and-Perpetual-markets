// Server-side chain access. The RPC endpoint (and any key inside it) lives only in the server environment and never reaches the browser.
import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import idl from "@/lib/wickless.idl.json";

export const rpcUrl = () => process.env.RPC_URL ?? process.env.HELIUS_RPC_URL ?? "https://api.devnet.solana.com";
export const PROGRAM_ID = new PublicKey((idl as { address: string }).address);
export const sym = (s: string): number[] => Array.from(Buffer.concat([Buffer.from(s), Buffer.alloc(8 - s.length)]));
export const hex = (b: number[]) => Buffer.from(b).toString("hex");
export const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const u64 = (n: bigint | number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const P = {
  config: () => pda([Buffer.from("config")]),
  usdc: () => pda([Buffer.from("usdc")]),
  asset: (s: string) => pda([Buffer.from("asset"), Buffer.from(sym(s))]),
  vault: (market: PublicKey) => pda([Buffer.from("vault"), market.toBuffer()]),
  market: (id: bigint | number) => pda([Buffer.from("market"), u64(id)]),
};

let cached: { program: any; connection: Connection } | null = null;
/** A read-only Anchor program on the server's RPC. */
export function serverProgram() {
  if (cached) return cached;
  const connection = new Connection(rpcUrl(), "confirmed");
  const kp = Keypair.generate(); // never signs anything: reads only
  const wallet = { publicKey: kp.publicKey, signTransaction: async (t: any) => t, signAllTransactions: async (t: any[]) => t };
  const provider = new anchor.AnchorProvider(connection, wallet as any, { commitment: "confirmed" });
  cached = { program: new anchor.Program(idl as any, provider), connection }; return cached;
}
const big = (x: any) => x.toString();
/** JSON-safe view of a market account. */
export function marketView(pubkey: PublicKey, m: any, vault: string) {
  return {
    key: pubkey.toBase58(), id: big(m.id), state: m.state, kind: m.kind, feedA: hex(m.feedIdA), feedB: hex(m.feedIdB), kernel: m.kernel.toBase58(),
    openTs: big(m.openTs), entryCloseTs: big(m.entryCloseTs), expiryTs: big(m.expiryTs), refPrice: big(m.refPrice), sigma: big(m.sigma), gridLo: big(m.gridLo), gridHi: big(m.gridHi),
    settlementPrice: big(m.settlementPrice), smax: big(m.smax), owed: big(m.owed), longAdjBps: m.longAdjBps, shortAdjBps: m.shortAdjBps, nSlots: m.nSlots, slotMask: m.slotMask, nSamples: m.nSamples,
    liab: m.liab.map(big), vault,
  };
}
