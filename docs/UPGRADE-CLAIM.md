# Devnet upgrade: automatic payout (permissionless claim)

Built and tested 5 Dec 2026. Not deployed: the upgrade needs the upgrade-authority key (`2PCeQ27DhuapxHYwuQ7XoHQnxVvAB8pcfUHFNWygQjYk`), which is not in any session.

## What changed
`claim` needs no signature. The payout can only go to a USDC account the position's owner controls, and the position account closes to the owner in the same instruction. Anyone can submit it; the keeper now claims every settled or voided position after settlement. IDL: only the `claim` instruction changed (the `user` signer is gone).

## Evidence
- Local regression: 361 checks, 0 failed (new: someone else submits alice's claim and she is paid; the payout cannot be sent to another account; a second claim fails because the account is closed).
- Fuzz seeds 1 and 2: 13 of 13, 113 claims equal the independent payout.
- Rust unit tests: 71 passed. Engine tests: 80 passed.
- Production build (default features): `target/deploy/wickless.so`, 748,904 bytes, sha256 `483ef32de860c7c4b05a582c8241e47a353cda7a7ded52a242600cecd96f6654`. The deployed account holds 749,328 bytes, so no extension is needed.

## Steps (with the authority key, on a machine with the Solana CLI)
1. Build: `cargo build-sbf --tools-version v1.54 --arch v3 --manifest-path programs/wickless/Cargo.toml` (default features, never `relaxed-slots`). Check the sha256 above.
2. Upgrade: `solana program deploy target/deploy/wickless.so --program-id EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu --upgrade-authority <authority key file> --url devnet --use-rpc`.
3. Verify: `cd keeper && pnpm audit -- --so ../target/deploy/wickless.so`.
4. Update the public keeper repo with the new `keeper/src/keeper.ts` and `idl/wickless.json` (the keeper claims after settlement only once it has the new IDL). The old keeper keeps working against the new program; it just does not claim.
5. The app already uses the new IDL and `claim` call. Do not deploy an older app build against the upgraded program: its claim call still names the signer and will fail.
