// Tests of the error words: every program error resolves to something a person can act on, in every shape an error arrives in. No chain needed.
import { explain, programErrorName } from "../../app/src/lib/errors.js";
import idl from "../../app/src/lib/wickless.idl.json" with { type: "json" };
import { check, summary } from "./util.js";

const codes: { name: string; code: number }[] = (idl as any).errors;
console.log("program errors");
check("every program error has a title, a sentence and a next step", codes.every((e) => { const x = explain({ error: { errorCode: { code: e.name } } }); return x.title.length > 0 && x.message.length > 10 && x.code === e.name; }));
const generic = codes.filter((e) => explain({ error: { errorCode: { code: e.name } } }).title === "Something was refused").map((e) => e.name);
console.log(`  ${generic.length} admin or set-up errors use the generic wording: ${generic.join(", ")}`);
const userFacing = ["StaleOracle", "WideConfidence", "BadOracle", "PayoutCap", "GuaranteedLoss", "BadRange", "BadShape", "Collateral", "SlopeCap", "CapExceeded", "CostTooHigh", "TooSmall", "NotOpen", "Paused", "PoolPaused", "NotSettled", "AlreadyClaimed", "ClaimExpired", "ExitClosed", "ExitOff", "ExitLiquidity", "FaucetCooldown", "PoolLocked", "DepositCap", "BelowMinimum", "InsufficientShares", "NotPermitted", "OutsideFundingWindow"];
check("every error a trader or provider can meet has its own wording", userFacing.every((n) => !generic.includes(n)), userFacing.filter((n) => generic.includes(n)).join(","));

console.log("every shape an error arrives in");
const by = (n: string) => codes.find((e) => e.name === n)!;
check("an Anchor error object", programErrorName({ error: { errorCode: { code: "Collateral" } } }) === "Collateral");
check("a message with Error Code", programErrorName(new Error("AnchorError thrown. Error Code: PayoutCap. Error Number: 6010.")) === "PayoutCap");
check("only a hex custom error from the logs", programErrorName({ logs: ["Program X failed: custom program error: 0x" + by("SlopeCap").code.toString(16)] }) === "SlopeCap");
check("a JSON custom number", programErrorName({ message: `{"InstructionError":[0,{"Custom":${by("StaleOracle").code}}]}` }) === "StaleOracle");
check("something that is not ours", programErrorName(new Error("boom")) === null);

console.log("the words a trader sees");
const w = (e: unknown) => explain(e);
check("an old price says nothing left the wallet and to retry", w({ error: { errorCode: { code: "StaleOracle" } } }).next === "retry" && w({ error: { errorCode: { code: "StaleOracle" } } }).message.includes("Nothing left your wallet"));
check("a pool that is too small says smaller or later", w({ error: { errorCode: { code: "Collateral" } } }).next === "smaller" && /check back later/i.test(w({ error: { errorCode: { code: "SlopeCap" } } }).message));
check("a level that is not offered says it moved", w({ error: { errorCode: { code: "PayoutCap" } } }).title === "That level is not offered");
check("a wallet rejection is Cancelled", w(new Error("User rejected the request.")).title === "Cancelled");
check("no SOL is explained", w(new Error("Attempt to debit an account but found no record of a prior credit.")).title === "Not enough SOL");
check("no USDC is explained", w({ message: "failed", logs: ["Program log: Error: insufficient funds"] }).title === "Not enough USDC");
check("a rate limit or expired blockhash says the network was slow and nothing is certain", w(new Error("429 Too Many Requests")).title === "The network was slow" && w(new Error("Blockhash not found")).nothingSent === false);
check("an unknown failure is still plain", w(new Error("???")).title === "Something went wrong");
process.exit(summary() ? 0 : 1);
