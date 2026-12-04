# Pricing a position from another program or front end

Anyone can ask the deployed program what a position would cost without opening it. Two view instructions run the same pricing path as `open_position` and `open_shape_position` (they share one function, `evaluate`) and emit the answer as a `Quoted` event. Nothing is written and no signature is needed, so they work through a simulation.

## Instructions

| Instruction | Arguments | Prices |
| --- | --- | --- |
| `quote_range` | `ia`, `ib` (grid nodes 0 to 64), `units` (payout at full payoff, micro-USDC), `short` | A range position between two grid nodes |
| `quote_shape` | `shape` (65 values 0 to 255), `units`, `short` | Any payoff on the 65-node grid |

Accounts (both): `config`, `market`, `kernel` (the market's pricing table), `vault` (the market's vault PDA), `price_a`, `price_b` (a Pyth price account; for a single-asset market pass the same account twice).

## The answer

Event `Quoted { market, units, premium, fair, fee_bps, worst, spot, price_side, lag }`, all micro-USDC except `fee_bps`, `spot` (scaled 1e12) and `price_side`. `premium` is what `open_position` would charge right now; `fair` is the premium before fee; `worst` is the book's worst-case liability after the position; `lag` is the price-latency charge included in `premium` (see `EXPERIMENTS.md` section 5). The `params` account (the protocol parameters, a fixed address) is part of every quote.

Selling a position back is priced by the same code: `exit_position` pays the model value (rounded down) less an exit fee and the same latency charge, and the app's engine (`exitQuote`) reproduces it to the micro-USDC.

The views refuse exactly what opening refuses, with the same named errors: `BadRange`, `BadShape`, `PayoutCap`, `GuaranteedLoss`, `Collateral`, `SlopeCap`, `StaleOracle`, `WideConfidence`, `BadOracle`.

## Calling it (TypeScript)

```ts
const r = await program.methods
  .quoteRange(24, 40, new BN(20_000_000), false)
  .accountsPartial({ config, market, kernel, vault, priceA, priceB })
  .simulate();                                   // an unsigned simulation: any funded fee payer
const q = r.events.find((e) => e.name.toLowerCase() === "quoted").data;
console.log(q.premium.toString());               // micro-USDC
```

`keeper/src/quote.ts` does this for every open market and compares each answer with the TypeScript engine. They agree to the micro-USDC on live markets (see `docs/devnet-evidence.md`).

## Pricing without an RPC round trip

`app/src/lib/engine/quote.ts` is an exact integer port of the program's arithmetic (`quote`, `quoteShape`, `unitsForStake`), tested against the program on every regression run. Feed it the market account, the table, the vault balance and the price, and it returns the same premium, fee and worst case. `app/src/lib/payout.ts` does the same for what a position pays at a settlement price. A front end or another program's off-chain code can use these directly.

## Calling it from another program (CPI)

The views emit an event, and a CPI callee cannot return that event to its caller. A program that needs a price on chain should compute it with the same arithmetic (`programs/wickless/src/math.rs` is a library: `wickless::math`) rather than call the view.
