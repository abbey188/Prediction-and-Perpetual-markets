# Mutation testing

Tests that pass say little until you know they would fail when the code is wrong. `cargo mutants` changes the pure arithmetic one operator at a time (`+` to `-`, `>` to `>=`, a function body replaced by a constant) and runs the unit tests; a change the tests do not notice is a *survivor* and points at a test that is missing or a line that does not matter.

Scope: `programs/wickless/src/math.rs` (pricing, ladder, settlement, calibrator, latency charge), `pool.rs` (shares, caps, schedule) and `oracle.rs` (price parsing and scaling): 779 mutants. The instruction handlers in `lib.rs` need a validator and are covered by the local regression and the fuzz instead, not by this.

Reproduce: `cargo mutants -p wickless -f programs/wickless/src/math.rs -f programs/wickless/src/pool.rs -f programs/wickless/src/oracle.rs -- --test logic` (about 30 minutes).

## Result

| | mutants | caught | missed | unviable | timeout |
| --- | --- | --- | --- | --- | --- |
| First run, with the tests as they stood | 779 | 691 | 74 | 13 | 1 |
| After adding tests (the 74 survivors re-run) | 75 | 25 | 49 | | 1 |
| After a second batch of tests (the 49 survivors and the new ones re-run) | 50 | 24 | 25 | | 1 |
| After a third batch, and removing a redundant length check in `oracle.rs` (that file re-run in full: 108 mutants) | 108 | 99 | **2** | 7 | |

**Ten survivors remain across the three files, all argued equivalent below** (8 in `math.rs`, 2 in `oracle.rs`, none in `pool.rs`). The unit-test suite grew from 43 to 71 tests; every test added is named for the behaviour it pins, not for the mutant.

## What the survivors were

The first run found 74 survivors. They were of three kinds.

**Real gaps in the tests, now closed (most of them).** Table validation had never been probed at its limits (left end, right end, L(0), concavity); `loss` was never evaluated beyond the table's ends or against a float reference; shape payouts and the owed amount were never evaluated in the last cell of a grid whose width is not a multiple of 64 (an out-of-bounds read the code prevents with a clamp the tests did not exercise); the slope cap's boundary and its scale were untested; the window helpers had no zero or negative cases; the calibrator was never asked for a table with no prior or no recorded outcome; oracle scaling had been tested in one direction only; the ratio's confidence formula and the slot-proof deadline had no exact tests; shares were never valued directly. Each now has a test that fails on the corresponding mutant.

**Equivalent mutants, which change nothing a test could see.**
- `isqrt`: the first guess of Newton's method. Any start converges to the same floor.
- `rebuild_table`: the bin centres are shifted by a constant before the mean is removed, so mutations that shift every centre cancel out; a `>` that becomes `>=` at the exact point where a bin contributes zero.
- `trial`: `>` against `>=` when the maximum is updated with an equal value.
- `parse` (2 left in `oracle.rs`): `< 41` against `<= 41` on the guard before the first index, because the full length check right after rejects the same input; and `>` against `>=` on `price > u64::MAX`, where equality cannot happen (a price times a power of ten is never exactly `u64::MAX`). The first run had 17 survivors in `parse` because two length checks overlapped and each hid the other; the first is now only the guard needed to read the verification byte.

**Timeouts.** A mutant that makes `isqrt` loop forever is caught by the test timeout, not by an assertion.

These are listed by file and line in the run's `missed.txt`; the equivalent ones are the only survivors.
