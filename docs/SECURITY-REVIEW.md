# Security self-review against the Solana checklist

Date: 3 December 2026. Scope: `programs/wickless`, the keeper and the app's server routes. Method: the Solana skill's security checklist and program design patterns, read against the code. This is our own review, not an audit.

## Checklist result

| Check | Result |
| --- | --- |
| Owner and discriminator on every account | Typed `Account`, `AccountLoader` and `Program` everywhere; Pyth accounts checked for owner (receiver or push oracle), discriminator, full verification and feed id by hand |
| Signers | Every state-changing admin path requires the admin signer; user paths require the user; cranks require any signer |
| PDA seeds and canonical bumps | Config, market, vault, position, asset and faucet are PDAs with stored bumps; vault is seeded by its market |
| Arbitrary CPI | Only the typed SPL Token program is invoked |
| Reinitialisation | `init` and `zero` constraints; `init_if_needed` only on the devnet faucet and on `set_asset` (admin only, intended update) |
| Duplicate mutable accounts | No instruction takes two mutable accounts that could alias; vault authority is the market PDA, user account authority is the user |
| Revival and closing | `close` constraints; markets close only with an empty vault |
| Arithmetic | `overflow-checks = true` in the release profile; i128 and u128 in the pricing path; ratios and prices converted with `try_from` |
| Oracle | Staleness, confidence, positive price, exponent range, pair skew, first-update slot proofs |
| Compute and stack | Zero-copy for large accounts; every measured instruction under 200,000 compute units except the table rebuild |

## Findings and status

| # | Finding | Severity | Status |
| --- | --- | --- | --- |
| 1 | `initialize` could be called by anyone on a fresh deployment, so a front-runner would become admin | High on mainnet, none on the live devnet deployment (already initialised) | Fixed: `initialize` now requires the signer to be the program's upgrade authority. Test added |
| 2 | No way to rotate the admin or keeper key | Medium (operational) | Fixed: `set_keeper`, and `transfer_admin` which needs both the current and the new admin to sign. Tests added |
| 3 | `set_asset` did not stop the entry window overlapping the settlement window, which would let a trader act on prices already in the average | Medium (admin-configured, not user-exploitable) | Fixed in production builds. Not enforced in local-validator builds, whose epochs overlap on purpose; checked live on devnet instead |
| 4 | Pair ratio converted with `as u64`, which truncates silently for an extreme ratio | Low | Fixed with `try_from`; unit test added |
| 5 | The keeper key is also the admin key, so a hot key holds admin power | Medium (operational) | Reduced. `set_keeper` allows a separate hot key, and the treasury pool means that key never holds capital: it can fund a market only inside on-chain limits and only into a market vault (`docs/TREASURY-POOL.md`). Still open: sweep and close-market stay admin-only, so a fully separate keeper cannot run clean-up yet |
| 6 | After the claim deadline the admin may sweep the whole vault, including unclaimed payouts | Documented | In `TRUST-MODEL.md`; the deadline is a parameter |
| 7 | Pull-oracle staleness window: a trader may pick any verified update up to `max_age_secs` old (90 s on devnet), so can choose a favourable price | Medium (re-rated: measured at 3 to 6 times the fee, see `EXPERIMENTS.md` section 5; first recorded as Info) | Fixed: `set_protocol_params` tightens the window for trades and exits (30 s on devnet), and every position pays a price-latency charge for the option, sized by the same pricing code as the quote. The residual is covered by the fee for windows up to 45 s. Residual risk: jumps inside the window (heavy tails) |
| 8 | A position cannot be closed for its rent once its market account is gone | Low | Fixed: `close_position` works after the claim period and after the market is gone |
| 9 | Events use `emit!` (log based) | Info | Fixed for every state-changing event (`emit_cpi!`); the quote views keep log events on purpose |
| 10 | Config, market and asset accounts have no reserved padding, so adding a field needs a migration | Design | New features use new accounts instead of changing these |
| 11 | Admin parameter changes (fees, epochs, tables) take effect immediately; no hold-up period | Medium before real funds | Open. Raised by the perps admin checklist in the third-party auditor-skill (hold-up before changes apply). Plan: queue changes and apply after a delay, with an event, and put the upgrade authority behind a multisig |

## Pass against the third-party auditor-skill checklists

A read of the code against the oracle, perps and invariant checklists in the public `solanabr/auditor-skill` repository (used as a checklist, not run as a tool; it describes itself as a first pass, not a professional audit).

| Checklist | Result |
| --- | --- |
| Oracle call sites: feed pinned, owner pinned, staleness, full verification, signed exponent, positive price, confidence as a ratio, clock from `Clock::get`, composed reads | Pass (`oracle.rs`: `parse`, `scale`, `check`, `ratio`). A pair takes the older publish time and the sum of the two confidence ratios; a ratio that does not fit is refused |
| Perps keeper lifecycle (request parameters, price bound, callback target, ordering) | Mostly not applicable: opening is one transaction, the price comes from a verified update at most 90 s old, and the user's cost limit is signed. Settlement slots are first-update proofs, so the keeper cannot choose a price or reorder for gain |
| Admin and governance (hold-up before changes, residual keys) | Gap: finding 11 (no hold-up on parameter changes; single admin key) |
| Position caps and exposure | Pass: worst-case collateral rule, slope cap, payout cap; the pool adds per-market and total caps |
| Token and vault conservation, no mint without a matching debit, shares round against the depositor | Pass: program fuzz (3 seeds) and the pool regression conserve USDC exactly; share arithmetic is tested for rounding direction |
| CU exhaustion on adversarial input | Pass: shapes are a fixed 65-node grid; the table rebuild (619k CU) is its own instruction |
| Donations to a vault | A direct transfer into a vault can only raise it. On the pool it raises net asset value for providers; on a market it is a gift to the vault. Neither can be used to take funds |

## Not covered
Independent audit, formal verification, economic attack simulation beyond the fuzz, mainnet oracle behaviour, and the upgrade authority being a single devnet key (should be a multisig before real funds).
