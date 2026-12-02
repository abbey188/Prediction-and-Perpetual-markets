# Integration tests

`src/local.ts` runs the compiled program on a local `solana-test-validator` (the real Solana runtime) that holds **real Pyth
price accounts cloned from devnet**. It re-computes the liability ladder, payouts and conservation of funds in TypeScript and
checks the program against that second implementation. Development check, not live evidence: live runs are in the devnet suite.

```bash
# local regression build: accepts any in-window update for a settlement slot (static cloned accounts cannot satisfy the first-update proof)
cargo build-sbf --tools-version v1.54 --manifest-path ../programs/wickless/Cargo.toml -- --features relaxed-slots
cp ../target/deploy/wickless.so /tmp/wickless-relaxed.so   # never deploy this build
solana-test-validator --reset --ledger /tmp/wk-ledger --url https://api.devnet.solana.com \
  --bpf-program EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu /tmp/wickless-relaxed.so \
  --clone 7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE --clone 8vjchtMuJNY4oFQdTi8yCe6mhCaNBFaUbktT482TpLPS \
  --clone 7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5 --clone Ae3LGcV5Wt5Z11xvhxSX1h65uNyjuX4qYFFbgifLx5eX &   # the XRP account is genuinely stale on devnet: the stale-feed test uses it
pnpm install && pnpm local        # run within about 10 minutes of starting the validator, while the cloned prices are fresh
```
