// Turns what goes wrong into words a person can act on. Program errors arrive as an Anchor error object, a simulation log, a message with "Error Code: Name",
// or only a number ("custom program error: 0x177c"); wallets and the network have their own failures. Every one ends as a title, a sentence and a next step.
import idl from "./wickless.idl.json";

export type Next = "retry" | "smaller" | "later" | "other" | "none";
export interface Explained { code: string | null; title: string; message: string; next: Next; /** nothing left the wallet (the transaction never confirmed) */ nothingSent: boolean }

const BY_NUMBER = new Map<number, string>((idl as { errors: { name: string; code: number }[] }).errors.map((e) => [e.code, e.name]));

/** The program error name inside an error of any shape, or null when it is not one of ours. */
export function programErrorName(e: unknown): string | null {
  const any = e as any;
  const direct = any?.error?.errorCode?.code ?? any?.errorCode?.code; if (typeof direct === "string") return direct;
  const text = [any?.message, any?.error?.errorMessage, ...(Array.isArray(any?.logs) ? any.logs : []), ...(Array.isArray(any?.transactionLogs) ? any.transactionLogs : []), typeof e === "string" ? e : ""].filter(Boolean).join("\n");
  const named = /Error Code: (\w+)/.exec(text); if (named) return named[1];
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text); if (hex) { const n = parseInt(hex[1], 16); if (BY_NUMBER.has(n)) return BY_NUMBER.get(n)!; }
  const dec = /"Custom":\s*(\d+)/.exec(text) ?? /Custom\((\d+)\)/.exec(text); if (dec) { const n = Number(dec[1]); if (BY_NUMBER.has(n)) return BY_NUMBER.get(n)!; }
  return null;
}

const T = (title: string, message: string, next: Next, nothingSent = true) => ({ title, message, next, nothingSent });
const OLD_PRICE = T("The price was too old", "By the time it landed, the price was older than the 30 seconds allowed. Nothing left your wallet. Try again with a fresh price.", "retry");
const NOT_OFFERED = T("That level is not offered", "The pool does not offer that level, so it moved to the nearest one it does.", "other");
const TOO_BIG = T("Too large for the pool", "The pool cannot take that size at this level right now. Try a smaller amount, or check back later.", "smaller");
const NOT_AVAILABLE = T("Not available", "This action is not available to this wallet.", "none");

const TABLE: Record<string, ReturnType<typeof T>> = {
  StaleOracle: OLD_PRICE, WideConfidence: OLD_PRICE, BadOracle: OLD_PRICE,
  PayoutCap: NOT_OFFERED, GuaranteedLoss: NOT_OFFERED, BadRange: T("That range is too narrow", "A range needs a floor and a cap at least 4 steps apart. Widen it.", "other"), BadShape: T("That shape is not allowed", "A shape must peak at 50% or more and vary by at least 25%. Change the curve.", "other"),
  Collateral: TOO_BIG, SlopeCap: TOO_BIG, CapExceeded: TOO_BIG,
  CostTooHigh: T("The price moved", "The price moved while you were signing, so it would have cost more than your amount. Nothing was spent. Try again.", "retry"),
  TooSmall: T("Amount too small", "The smallest position is $1.", "other"),
  NotOpen: T("Closed for new positions", "This market has stopped taking positions. Pick another settle time.", "other"),
  Paused: T("Paused", "Wickless is paused for now. Nothing was spent. Check back later.", "later"), PoolPaused: T("Paused", "The pool is paused for now. Check back later.", "later"),
  NotSettled: T("Not settled yet", "This market has not settled yet. Your result is paid to your wallet when it does.", "later", false), NotFinal: T("Not settled yet", "This market has not settled yet.", "later", false),
  AlreadyClaimed: T("Already paid", "This position has already been paid to your wallet.", "none", false),
  ClaimExpired: T("The claim window ended", "The 7 day window to claim this position has ended.", "none", false),
  ExitClosed: T("Cannot close now", "This position cannot be sold back any more: the market is about to settle. It will pay out by itself.", "later"),
  ExitOff: T("Closing is off", "Selling positions back is switched off right now. It runs to settlement.", "later"),
  ExitLiquidity: T("The pool cannot buy this back right now", "The pool cannot take this position back within its limits. Try again later, or let it run to settlement.", "later"),
  FaucetCooldown: T("Already claimed", "You already claimed test USDC. You can claim again later.", "later"),
  Overflow: T("Amount out of range", "That amount is outside what the program can handle. Try a smaller one.", "smaller"),
  Unauthorized: NOT_AVAILABLE, NotPermitted: T("Not on the list", "This wallet is not allowed to provide liquidity to the pool.", "none"),
  PoolLocked: T("Deposits are closed", "The pool takes deposits only when none of its money is in a market. Try in the next window.", "later"),
  DepositCap: T("Above this wallet's limit", "This deposit would pass the ceiling set for this wallet.", "smaller"), BelowMinimum: T("Below the minimum", "That is below the minimum deposit.", "other"),
  InsufficientShares: T("Not enough shares", "You do not hold that many shares.", "smaller"),
  OutsideFundingWindow: T("Not now", "The pool funds new markets only outside its withdrawal window.", "later"), EpochDisabled: T("Not offered", "This settle time is not offered for this asset.", "other"),
};

/** Plain words for any error: a program error, a wallet refusal, an empty account, or a slow network. */
export function explain(e: unknown): Explained {
  const name = programErrorName(e); const any = e as any;
  const text = [any?.message, ...(Array.isArray(any?.logs) ? any.logs : []), typeof e === "string" ? e : ""].filter(Boolean).join("\n");
  if (name && TABLE[name]) return { code: name, ...TABLE[name] };
  if (/user rejected|rejected the request|cancell?ed|declined/i.test(text) || any?.name === "WalletSignTransactionError" && /reject/i.test(text)) return { code: null, ...T("Cancelled", "Cancelled in the wallet. Nothing was spent.", "none") };
  if (/insufficient funds for (fee|rent)|no record of a prior credit|insufficient lamports/i.test(text)) return { code: null, ...T("Not enough SOL", "Your wallet needs a little devnet SOL for network fees. Get some from the Solana faucet and try again.", "other") };
  if (/Error: insufficient funds|TokenError.*insufficient|custom program error: 0x1\b/i.test(text) && !name) return { code: null, ...T("Not enough USDC", "You do not have enough test USDC for that amount. Use the + next to your balance to get more.", "smaller") };
  if (/blockhash not found|block height exceeded|expired|timed out|timeout|429|too many requests|failed to fetch|network/i.test(text)) return { code: null, ...T("The network was slow", "The network did not answer in time, so the transaction may not have gone through. Check your positions, then try again.", "retry", false) };
  if (/price update|pyth \d|hermes/i.test(text)) return { code: null, ...T("No fresh price yet", "The price service did not answer, so nothing was sent. Try again in a moment.", "retry") };
  if (name) return { code: name, ...T("Something was refused", `The program refused this (${name}). Nothing was spent.`, "none") };
  return { code: null, ...T("Something went wrong", "That did not work and nothing was confirmed. Try again; if it keeps happening, tell us what you were doing.", "retry", false) };
}
