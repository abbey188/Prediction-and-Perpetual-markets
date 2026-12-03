import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

export const PROGRAM_ID = new PublicKey("EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu");
export const SC = 1_000_000_000_000n;
export const hex = (h: string) => Array.from(Buffer.from(h, "hex"));
export const u64le = (n: bigint | number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];

export function loadProgram(conn: Connection, payer: Keypair) {
  const idl = JSON.parse(readFileSync(new URL("../../idl/wickless.json", import.meta.url), "utf8"));
  const sign = async (tx: any) => { if ("partialSign" in tx) tx.partialSign(payer); else tx.sign([payer]); return tx; };
  const wallet = { publicKey: payer.publicKey, signTransaction: sign, signAllTransactions: async (txs: any[]) => Promise.all(txs.map(sign)) };
  const provider = new anchor.AnchorProvider(conn, wallet as any, { commitment: "confirmed" });
  return new anchor.Program(idl, provider);
}

export async function fund(conn: Connection, kp: Keypair, sol = 20) {
  const sig = await conn.requestAirdrop(kp.publicKey, sol * LAMPORTS_PER_SOL);
  await conn.confirmTransaction(sig, "confirmed");
}

/** Run a transaction promise and return the Anchor error name, or null on success. */
export async function errName(p: Promise<unknown>): Promise<string | null> {
  try { await p; return null; } catch (e: any) {
    const code = e?.error?.errorCode?.code ?? e?.errorCode?.code;
    if (code) return code;
    const m = /Error Code: (\w+)/.exec(String(e?.message ?? e)) ?? /"Custom":(\d+)/.exec(JSON.stringify(e?.logs ?? e?.message ?? ""));
    return m ? m[1] : "ERR:" + String(e?.message ?? e).slice(0, 200);
  }
}

let passed = 0, failed = 0;
export function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  PASS  ${name}${detail ? "  " + detail : ""}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
export function expectEq(name: string, got: unknown, want: unknown) { check(name, String(got) === String(want), `got ${got} want ${want}`); }
export function summary() { console.log(`\n${passed} passed, ${failed} failed`); return failed === 0; }
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const sh = (s: string) => console.log("\n" + s);

/** The program-data account of an upgradeable program: initialize checks the admin is its upgrade authority. */
export const PROGRAM_DATA = PublicKey.findProgramAddressSync([PROGRAM_ID.toBytes()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0];
/** The admin key the local validator was started with as upgrade authority (see start-validator.sh). */
export function testAdmin(): Keypair {
  const p = process.env.TEST_ADMIN_KEYPAIR ?? "/tmp/wk-test-admin.json";
  if (!existsSync(p)) writeFileSync(p, JSON.stringify(Array.from(Keypair.generate().secretKey)));
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
}
