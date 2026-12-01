use wickless_core::*;
struct Rng(u64);
impl Rng { fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 }
  fn range(&mut self, n: u64) -> u64 { self.next() % n } }
fn total_payout_micro(l: &Ladder, book: &[Position], x: i128) -> i128 { book.iter().map(|p| l.payout_micro(p, x)).sum() }

#[test]
fn grid_index_positions_never_underwater() {
    let (mut acc, mut rej) = (0u64, 0u64);
    for seed in 1..=3000u64 {
        let mut r = Rng(seed * 7919 | 1);
        let (lo, hi) = (SC / 2, SC * 3 / 2);
        let mut lad = Ladder::new(lo, hi, SC);
        let mut vault: i128 = 20 * SC;
        let (m, s) = (SC, SC * 12 / 100);
        let mut book: Vec<Position> = vec![];
        for _ in 0..60 {
            let ia = r.range(60) as usize; let ib = (ia + 1 + r.range((64 - ia) as u64) as usize).min(64);
            let p = Position { ia, ib, units: (1 + r.range(8) as i128) * SC, short: r.range(2) == 0 };
            let prem_micro = premium_micro(lad.price(&EMPIRICAL, m, s, &p), p.units, 300);
            match lad.admit(&p, prem_micro * MICRO, vault, 1_000_000_000 * SC) { Ok(()) => { vault += prem_micro * MICRO; book.push(p); acc += 1; } Err(_) => rej += 1 }
            for _ in 0..20 {
                let x = lo + (r.range(1_000_000) as i128) * (hi - lo) / 1_000_000;
                assert!(total_payout_micro(&lad, &book, x) <= vault / MICRO, "seed {seed}: payout exceeds vault at x={x}");
            }
        }
    }
    println!("grid-index book: accepted {acc} rejected {rej}, 0 violations in 3000 sequences (micro-USDC rounding, payouts floored, liabilities ceiled)");
}

/// Why the grid must be immutable and ranges snapped: reviewer's counterexample, reproduced with prices.
#[test]
fn shifting_the_grid_under_open_positions_breaks_the_guard() {
    let dx = 625i128 * SC / 1000; // 0.625
    let (x0, long_a, long_b, short_a, short_b) = (99_375i128 * SC / 1000, 99_375i128 * SC / 1000, 100 * SC, 100 * SC, 100_625i128 * SC / 1000);
    let f = |x: i128, a: i128, b: i128| if x <= a { 0 } else if x >= b { SC } else { (x - a) * SC / (b - a) };
    let liab = |x: i128| 100 * f(x, long_a, long_b) + 100 * (SC - f(x, short_a, short_b));
    let peak = |shift: i128| (0..8).map(|i| liab(x0 + i * dx + shift)).max().unwrap();
    let (on_grid, shifted, true_peak) = (peak(0), peak(dx / 2), liab(100 * SC));
    println!("grid peak {} , grid shifted half a step {} , true peak {}", on_grid / SC, shifted / SC, true_peak / SC);
    assert_eq!(on_grid, true_peak);
    assert!(shifted < true_peak, "a moved grid must under-report the worst case");
}

#[test]
fn liabilities_round_up_and_payouts_round_down() {
    let mut r = Rng(99);
    for _ in 0..2000 {
        let mut lad = Ladder::new(SC / 2, SC * 3 / 2, SC);
        let ia = r.range(60) as usize; let ib = ia + 1 + r.range(4) as usize;
        let p = Position { ia, ib, units: (1 + r.range(10_000_000)) as i128 * (SC / 1_000_000) + 7, short: r.range(2) == 0 };
        lad.add(&p);
        let den = (ib - ia) as i128;
        for k in 0..GRID {
            let num = if k <= ia { 0 } else if k >= ib { den } else { (k - ia) as i128 };
            let num = if p.short { den - num } else { num };
            assert!(lad.liab()[k] * den >= p.units * num, "liability must be >= exact value");
            assert!(lad.liab()[k] * den < p.units * num + den, "and exceed it by less than one unit of SC");
            assert!(lad.payout_micro(&p, lad.grid()[k]) * MICRO <= lad.liab()[k]);
        }
    }
}

#[test]
fn floored_ratio_vol_matches_hand_value() {
    let v = floored_ratio_vol(SC * 12 / 100, SC * 5 / 100, SC * 8 / 10, SC / 4) as f64 / SC as f64;
    let want = (0.12f64 * 0.12 + 0.05 * 0.05 - 2.0 * 0.25 * 0.12 * 0.05).sqrt();
    assert!((v - want).abs() < 1e-9, "{v} vs {want}");
}

/// Heavy version of the solvency fuzz: run with `cargo test --release --test solvency -- --ignored --nocapture`.
#[test]
#[ignore]
fn heavy_solvency_fuzz_50k_sequences() {
    let (mut acc, mut rej, mut checks) = (0u64, 0u64, 0u64);
    for seed in 1..=50_000u64 {
        let mut r = Rng(seed.wrapping_mul(0x9E3779B97F4A7C15) | 1);
        let (lo, hi) = (SC / 2, SC * 3 / 2);
        let mut lad = Ladder::new(lo, hi, SC);
        let mut vault: i128 = (5 + r.range(60) as i128) * SC;
        let (m, s) = (SC, SC * (4 + r.range(20) as i128) / 100);
        let kernel = match r.range(3) { 0 => EMPIRICAL, 1 => PAIR_24H, _ => SINGLE_4H };
        let fee = [0, 100, 300, 500][r.range(4) as usize];
        let mut book: Vec<Position> = vec![];
        for _ in 0..80 {
            let ia = r.range(63) as usize; let wide = r.range(2) * 60 + 4; let ib = (ia + 1 + r.range(1 + (64 - ia as u64).min(wide)) as usize).min(64);
            let p = Position { ia, ib, units: (1 + r.range(12_000)) as i128 * (SC / 1000) + r.range(1000) as i128, short: r.range(2) == 0 };
            let prem_micro = premium_micro(lad.price(&kernel, m, s, &p), p.units, fee);
            match lad.admit(&p, prem_micro * MICRO, vault, 1_000_000_000 * SC) { Ok(()) => { vault += prem_micro * MICRO; book.push(p); acc += 1; } Err(_) => rej += 1 }
            for _ in 0..4 {
                let x = lo + (r.range(1_000_000) as i128) * (hi - lo) / 1_000_000;
                assert!(total_payout_micro(&lad, &book, x) <= vault / MICRO, "seed {seed}: payout exceeds vault");
                checks += 1;
            }
            // exactly at every node too, occasionally
            if r.range(10) == 0 { for k in 0..GRID { assert!(total_payout_micro(&lad, &book, lad.grid()[k]) <= vault / MICRO); checks += 1; } }
        }
    }
    println!("heavy solvency: 50,000 sequences, {acc} accepted, {rej} rejected, {checks} settlement checks, 0 violations");
}
