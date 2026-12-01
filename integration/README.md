# Integration tests

`src/local.ts` runs the compiled program on a local `solana-test-validator` (the real Solana runtime) that holds **real Pyth
price accounts cloned from devnet**. It re-computes the liability ladder, payouts and conservation of funds in TypeScript and
checks the program against that second implementation. Development check, not live evidence: live runs are in the devnet suite.

```bash
cargo build-sbf --tools-version v1.54 --manifest-path ../programs/wickless/Cargo.toml
solana-test-validator --reset --ledger /tmp/wk-ledger --url https://api.devnet.solana.com \
  --bpf-program EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu ../target/deploy/wickless.so \
  --clone 7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE --clone 8vjchtMuJNY4oFQdTi8yCe6mhCaNBFaUbktT482TpLPS \
  --clone 7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5 --clone 42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC &
pnpm install && pnpm local        # run within about 10 minutes of starting the validator, while the cloned prices are fresh
```
