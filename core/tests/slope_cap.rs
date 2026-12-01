use wickless_core::*;
// WIF example from the audit: price 1.00, D = 2%, cost(D) = $41,000, 64 intervals over 0.70..1.30 so dx = 0.009375.
fn ladder() -> Ladder { Ladder::new(SC * 7 / 10, SC * 13 / 10, SC) }
fn smax() -> i128 { 512_500 * SC } // 0.25 * 41,000 / 0.02 USDC per 1.00 fractional move
const BIG: i128 = 1_000_000_000 * SC;
fn pos(ia: usize, ib: usize, units: i128) -> Position { Position { ia, ib, units, short: false } }

#[test]
fn width_scaled_limits_match_the_audit_table() {
    // per-interval jump allowed = 512,500 * 0.009375 = 4,804.6875; a k-step range may carry units <= k * 4,804.6875
    for (steps, ok, bad) in [(2usize, 9_609i128, 9_610i128), (6, 28_828, 28_829), (20, 96_093, 96_095)] {
        let mut l = ladder(); assert_eq!(l.admit(&pos(30, 30 + steps, ok * SC), 0, BIG, smax()), Ok(()), "{steps} steps at {ok}");
        let mut l = ladder(); assert_eq!(l.admit(&pos(30, 30 + steps, bad * SC), 0, BIG, smax()), Err(Reject::Slope), "{steps} steps at {bad}");
    }
    // the old width-blind cap (102,500 units) on the 2-step range is rejected
    let mut l = ladder(); assert_eq!(l.admit(&pos(30, 32, 102_500 * SC), 0, BIG, smax()), Err(Reject::Slope));
}

#[test]
fn splitting_one_trade_into_many_does_not_help() {
    let mut l = ladder(); let mut accepted = 0;
    for _ in 0..40 { if l.admit(&pos(30, 32, 1_000 * SC), 0, BIG, smax()).is_ok() { accepted += 1; } }
    println!("split-ticket: {accepted} of 40 positions of 1,000 units accepted on one 2-step range");
    assert_eq!(accepted, 9); // 9,000 <= 9,609.375 < 10,000
}

#[test]
fn opposite_positions_net_inside_the_cap() {
    let mut l = ladder();
    assert!(l.admit(&pos(30, 32, 9_000 * SC), 0, BIG, smax()).is_ok());
    // a short on the same range offsets the book's slope, so more of it is allowed
    let short = Position { ia: 30, ib: 32, units: 9_000 * SC, short: true };
    assert!(l.admit(&short, 0, BIG, smax()).is_ok());
}

#[test]
fn accepted_books_bound_the_pool_response_to_any_push() {
    struct Rng(u64);
    impl Rng { fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 } }
    let mut r = Rng(12345);
    for _ in 0..500 {
        let mut l = ladder();
        for _ in 0..40 {
            let ia = (r.next() % 60) as usize; let ib = (ia + 1 + (r.next() % (64 - ia as u64)) as usize).min(64);
            let p = Position { ia, ib, units: (1 + (r.next() % 60_000) as i128) * SC, short: r.next() % 2 == 0 };
            let _ = l.admit(&p, 0, BIG, smax());
        }
        for j in 0..GRID { for k in j + 1..GRID {
            let moved = (l.liab()[k] - l.liab()[j]).abs();
            let allowed = smax() * (l.grid()[k] - l.grid()[j]) / SC;
            assert!(moved <= allowed, "push from node {j} to {k} moves liability by {moved} > {allowed}");
        } }
    }
}
