#!/usr/bin/env bash
# Start the local validator the regression suite runs against. The program is loaded as an UPGRADEABLE program whose upgrade authority is a
# fixed test admin key, because `initialize` only accepts the program's upgrade authority. Needs the Agave 4.x toolchain on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY="${TEST_ADMIN_KEYPAIR:-/tmp/wk-test-admin.json}"
[ -f "$KEY" ] || solana-keygen new --no-bip39-passphrase --silent -o "$KEY"
# local regression build: accepts any in-window update for a settlement slot (static cloned accounts cannot satisfy the first-update proof). Never deploy it.
cargo build-sbf --tools-version v1.54 --arch v3 --manifest-path programs/wickless/Cargo.toml --features relaxed-slots
cp target/deploy/wickless.so /tmp/wickless-relaxed.so
exec solana-test-validator --reset --ledger "${LEDGER:-/tmp/wk-ledger}" --url https://api.devnet.solana.com \
  --upgradeable-program EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu /tmp/wickless-relaxed.so "$KEY" \
  --clone 7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE --clone 8vjchtMuJNY4oFQdTi8yCe6mhCaNBFaUbktT482TpLPS \
  --clone 7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5 --clone Ae3LGcV5Wt5Z11xvhxSX1h65uNyjuX4qYFFbgifLx5eX   # the XRP account is genuinely stale on devnet: the stale-feed test uses it
