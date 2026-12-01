//! Logic tests for the program's pure functions. The oracle tests run on real account bytes fetched from Solana devnet
//! (tests/fixtures, written by `solana account`); the arithmetic tests use generated books and check invariants.
use wickless::math::*;
use wickless::oracle::{check, is_first_update_at, parse, scale, Parsed};

const SOL_FEED: &str = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const ETH_FEED: &str = "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace";
fn feed(h: &str) -> [u8; 32] { let mut o = [0u8; 32]; for i in 0..32 { o[i] = u8::from_str_radix(&h[2 * i..2 * i + 2], 16).unwrap(); } o }
fn fixture(name: &str) -> Vec<u8> {
    let s = std::fs::read_to_string(format!("{}/tests/fixtures/{}_devnet.json", env!("CARGO_MANIFEST_DIR"), name)).unwrap();
    let v: serde_json::Value = serde_json::from_str(&s).unwrap();
    base64_decode(v["account"]["data"][0].as_str().unwrap())
}
fn base64_decode(s: &str) -> Vec<u8> {
    let al = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; let (mut out, mut buf, mut bits) = (vec![], 0u32, 0);
    for c in s.bytes().filter(|&c| c != b'=') { buf = (buf << 6) | al.iter().position(|&a| a == c).unwrap() as u32; bits += 6; if bits >= 8 { bits -= 8; out.push((buf >> bits) as u8); buf &= (1 << bits) - 1; } }
    out
}
struct Rng(u64);
impl Rng { fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 } fn range(&mut self, n: u64) -> u64 { self.next() % n } }

// ---------------------------------------------------------------- oracle, on real devnet accounts
#[test] fn real_sol_account_parses() {
    let d = fixture("sol"); assert_eq!(d.len(), 134);
    let p = parse(&d, &feed(SOL_FEED)).expect("real SOL account must parse");
    let (price, conf) = scale(&p).unwrap();
    println!("real devnet SOL: price {} conf {} expo {} publish_time {}", price as f64 / 1e12, conf as f64 / 1e12, p.expo, p.publish_time);
    assert!(p.expo == -8 && price > 10_000_000_000_000 && price < 1_000_000_000_000_000, "SOL between 10 and 1000 USD");
    assert!(conf as u128 * 10_000 < price as u128 * 200, "real confidence is under 2%");
}
#[test] fn wrong_feed_id_is_rejected() { assert!(parse(&fixture("sol"), &feed(ETH_FEED)).is_none()); }
#[test] fn partial_verification_is_rejected() { let mut d = fixture("sol"); d[40] = 0; assert!(parse(&d, &feed(SOL_FEED)).is_none()); }
#[test] fn bad_discriminator_and_truncation_are_rejected() {
    let mut d = fixture("sol"); d[0] ^= 1; assert!(parse(&d, &feed(SOL_FEED)).is_none());
    let d = fixture("sol"); for n in [0, 7, 40, 100, 101, 108] { assert!(parse(&d[..n], &feed(SOL_FEED)).is_none(), "len {n}"); }
    // 109 bytes holds every field we read (through prev_publish_time); the real account is 134
    for n in [109, 120, 134] { assert!(parse(&d[..n], &feed(SOL_FEED)).is_some(), "len {n}"); }
}
#[test] fn freshness_window_on_a_real_account() {
    let p = parse(&fixture("sol"), &feed(SOL_FEED)).unwrap();
    assert!(check(&p, p.publish_time + 30, 60, 200).is_ok());
    assert!(check(&p, p.publish_time + 61, 60, 200).is_err(), "older than max age");
    assert!(check(&p, p.publish_time - 20, 60, 200).is_err(), "from the future");
}
#[test] fn a_real_stale_devnet_feed_is_rejected() {
    // devnet's sponsored ETH feed was about 14 days old when fetched; it stays stale relative to any later clock
    let p = parse(&fixture("eth"), &feed(ETH_FEED)).unwrap();
    assert!(check(&p, p.publish_time + 3600, 60, 200).is_err());
}
#[test] fn wide_confidence_is_rejected() {
    let mut p = parse(&fixture("sol"), &feed(SOL_FEED)).unwrap(); let t = p.publish_time;
    p.conf = (p.price as u64) / 20; // 5% of price
    assert!(check(&p, t, 60, 200).is_err());
    let p2 = Parsed { price: 100_000_000, conf: 2_000_000, expo: -8, publish_time: t, prev_publish_time: t - 1 }; // exactly 2%
    assert!(check(&p2, t, 60, 200).is_ok());
    let p3 = Parsed { price: 100_000_000, conf: 2_000_001, expo: -8, publish_time: t, prev_publish_time: t - 1 };
    assert!(check(&p3, t, 60, 200).is_err());
}
#[test] fn scaling_handles_exponents() {
    assert_eq!(scale(&Parsed { price: 12345, conf: 1, expo: -8, publish_time: 0, prev_publish_time: 0 }), Some((123_450_000, 10_000)));
    assert_eq!(scale(&Parsed { price: 5, conf: 0, expo: 2, publish_time: 0, prev_publish_time: 0 }), Some((500_000_000_000_000, 0)));
    assert_eq!(scale(&Parsed { price: 0, conf: 0, expo: -8, publish_time: 0, prev_publish_time: 0 }), None);
    assert_eq!(scale(&Parsed { price: -5, conf: 0, expo: -8, publish_time: 0, prev_publish_time: 0 }), None);
}

// ---------------------------------------------------------------- kernels
fn tables() -> Vec<(u8, &'static [i64; 2049])> { (0..16u8).map(|i| (i, kernel(i).unwrap())).collect() }
#[test] fn kernels_are_valid_loss_functions() {
    for (id, t) in tables() {
        for k in 0..2048 { assert!(t[k + 1] >= t[k], "kernel {id} must be non-decreasing at {k}"); }
        for k in 1..2048 { assert!(t[k + 1] - t[k] >= t[k] - t[k - 1] - 2, "kernel {id} must be convex at {k}"); } // 2 = rounding
        assert!(t[0] >= 0 && t[0] < 100_000_000_000, "kernel {id} left tail small");           // < 0.1
        assert!((t[2048] - 8_000_000_000_000).abs() < 300_000_000_000, "kernel {id}: L(8) close to 8");
        let l0 = t[1024]; assert!(l0 > 100_000_000_000 && l0 < 1_000_000_000_000, "kernel {id}: L(0) = E[z+] about 0.3 to 0.4, got {l0}");
        assert!(loss(t, 0) == l0 as i128);
    }
    assert!(kernel(16).is_none());
}
#[test] fn prices_are_bounded_monotone_and_complementary() {
    let t = kernel(0).unwrap(); let (m, s) = (SC * 100, SC * 5);
    for (a_off, w) in [(-10i128, 4i128), (-5, 10), (0, 6), (3, 8), (-20, 40)] {
        let (a, b) = (m + a_off * SC / 2, m + (a_off + w) * SC / 2);
        let p = range_price(t, m, s, a, b); assert!(p >= 0 && p <= SC, "price in [0,1]: {p}");
        let wider = range_price(t, m, s, a, b + SC); assert!(wider <= p + 2, "raising the cap cannot raise the average payoff");
        let higher = range_price(t, m, s, a + SC, b + SC); assert!(higher <= p + 2, "shifting the range up cannot raise its price");
    }
    // deep inside a range far below the price the payoff is ~1; far above it is ~0
    assert!(range_price(t, m, s, m - 40 * s, m - 30 * s) > SC * 99 / 100);
    assert!(range_price(t, m, s, m + 30 * s, m + 40 * s) < SC / 100);
}

// ---------------------------------------------------------------- ladder arithmetic
#[test] fn contributions_are_exact_ceilings() {
    let mut r = Rng(5);
    for _ in 0..20_000 {
        let ia = r.range(60) as u8; let ib = (ia + 4 + r.range(5) as u8).min(64); if ib <= ia { continue; }
        let units = 1 + r.range(2_000_000_000_000_000); let short = r.range(2) == 0; let c = Contrib::new(ia, ib, units, short);
        let den = (ib - ia) as u128;
        for k in 0..GRID {
            let j = if (k as u8) <= ia { 0 } else if (k as u8) >= ib { den } else { (k as u8 - ia) as u128 };
            let want = if short { (units as u128 * (den - j) + den - 1) / den } else { (units as u128 * j + den - 1) / den };
            assert_eq!(c.at(k) as u128, want, "ia {ia} ib {ib} units {units} short {short} k {k}");
        }
    }
}
#[test] fn payout_is_floor_and_bounded_by_units() {
    let (lo, hi) = (50 * SC as u64, 150 * SC as u64);
    for short in [false, true] {
        assert_eq!(payout(lo, hi, 20, 40, 1_000_000, short, lo), if short { 1_000_000 } else { 0 });
        assert_eq!(payout(lo, hi, 20, 40, 1_000_000, short, hi), if short { 0 } else { 1_000_000 });
        let mid = node_price(lo, hi, 30) as u64; assert_eq!(payout(lo, hi, 20, 40, 1_000_001, short, mid), if short { 500_000 } else { 500_000 }); // floor of 500000.5
    }
}
fn random_book(r: &mut Rng, n: usize) -> (Vec<(u8, u8, u64, bool)>, [u64; GRID]) {
    let mut liab = [0u64; GRID]; let mut book = vec![];
    for _ in 0..n {
        let ia = r.range(60) as u8; let ib = (ia + 4 + r.range(40) as u8).min(64); if ib < ia + 4 { continue; }
        let units = 1_000 + r.range(5_000_000_000); let short = r.range(2) == 0;
        let c = Contrib::new(ia, ib, units, short); for k in 0..GRID { liab[k] += c.at(k); } book.push((ia, ib, units, short));
    }
    (book, liab)
}
#[test] fn owed_at_covers_exact_payouts_between_nodes() {
    let mut r = Rng(77); let (lo, hi) = (SC as u64 * 80, SC as u64 * 120);
    for _ in 0..3000 {
        let n = 1 + r.range(40) as usize; let (book, liab) = random_book(&mut r, n);
        for _ in 0..30 {
            let x = lo + r.range(hi - lo + 1);
            let exact: u128 = book.iter().map(|&(ia, ib, u, s)| payout(lo, hi, ia, ib, u, s, x) as u128).sum();
            let owed = owed_at(&liab, lo, hi, x) as u128;
            assert!(owed >= exact, "owed {owed} must cover exact payouts {exact} at x {x}");
            assert!(owed <= exact + 2 * book.len() as u128 + 2, "owed {owed} should not exceed payouts {exact} by more than rounding dust");
        }
    }
}
#[test] fn admitted_books_never_exceed_the_vault_and_respect_the_slope_cap() {
    let mut r = Rng(31337); let (lo, hi) = (SC as u64 * 80, SC as u64 * 120);
    let (mut acc, mut rej_c, mut rej_s) = (0u64, 0u64, 0u64);
    for seed in 0..4000u64 {
        let mut vault = (5 + r.range(200)) * 1_000_000; let mut liab = [0u64; GRID]; let mut book = vec![];
        let smax = (100 + r.range(20_000)) * 1_000_000; let cap = slope_cap(smax, lo, hi, SC as u64 * 100);
        for _ in 0..60 {
            let ia = r.range(60) as u8; let ib = (ia + 4 + r.range(40) as u8).min(64); if ib < ia + 4 { continue; }
            let units = 1_000 + r.range(400_000_000); let short = r.range(2) == 0; let c = Contrib::new(ia, ib, units, short);
            let premium = units / 3 + 1; // any positive premium: the guard must hold regardless of price
            let (worst, slope_ok) = trial(&liab, &c, cap).unwrap();
            if !slope_ok { rej_s += 1; continue; }
            if (vault + premium) < worst { rej_c += 1; continue; }
            for k in 0..GRID { liab[k] += c.at(k); } vault += premium; book.push((ia, ib, units, short)); acc += 1;
            for _ in 0..3 {
                let x = lo + r.range(hi - lo + 1);
                let paid: u64 = book.iter().map(|&(ia, ib, u, s)| payout(lo, hi, ia, ib, u, s, x)).sum();
                assert!(paid <= vault, "seed {seed}: payouts {paid} exceed vault {vault}");
            }
        }
        for k in 0..INTERVALS { let d = liab[k + 1].max(liab[k]) - liab[k + 1].min(liab[k]); assert!(d as u128 <= cap, "slope cap violated"); }
    }
    println!("admission fuzz: {acc} accepted, {rej_c} rejected by collateral, {rej_s} by the slope cap");
    assert!(acc > 10_000 && rej_c > 0 && rej_s > 0, "the test must exercise acceptance and both rejections");
}
#[test] fn guard_has_teeth() {
    // mutation: without the collateral check, some admitted books exceed the vault
    let mut r = Rng(9); let (lo, hi) = (SC as u64 * 80, SC as u64 * 120); let mut violations = 0;
    for _ in 0..500 {
        let vault = 20 * 1_000_000u64; let mut book = vec![];
        for _ in 0..30 { let ia = r.range(60) as u8; let ib = (ia + 4 + r.range(40) as u8).min(64); if ib < ia + 4 { continue; } book.push((ia, ib, 1_000 + r.range(100_000_000), r.range(2) == 0)); }
        let x = lo + r.range(hi - lo + 1);
        if book.iter().map(|&(ia, ib, u, s)| payout(lo, hi, ia, ib, u, s, x)).sum::<u64>() > vault { violations += 1; }
    }
    assert!(violations > 50, "unguarded books must be able to exceed the vault ({violations})");
}

// ---------------------------------------------------------------- settlement slots (cherry-picking protection)
#[test] fn real_account_carries_a_previous_publish_time() {
    let p = parse(&fixture("sol"), &feed(SOL_FEED)).unwrap();
    println!("real devnet SOL update: publish {} previous {} gap {} s", p.publish_time, p.prev_publish_time, p.publish_time - p.prev_publish_time);
    assert!(p.prev_publish_time < p.publish_time && p.publish_time - p.prev_publish_time < 60);
}
#[test] fn first_update_proof_on_a_real_account() {
    let p = parse(&fixture("sol"), &feed(SOL_FEED)).unwrap();
    assert!(is_first_update_at(&p, p.publish_time, 30), "slot exactly at the update");
    assert!(is_first_update_at(&p, p.prev_publish_time + 1, 30), "slot just after the previous update");
    assert!(!is_first_update_at(&p, p.prev_publish_time, 30), "the previous update was already at the slot, so this is not the first");
    assert!(!is_first_update_at(&p, p.publish_time + 1, 30), "update is before the slot");
    assert!(!is_first_update_at(&p, p.prev_publish_time - 1, 0), "outside the lag bound");
}
#[test] fn slots_tile_the_window_and_end_at_expiry() {
    for (w, n) in [(600i64, 5i64), (120, 1), (900, 8), (100, 3)] {
        let expiry = 10_000; let ts: Vec<i64> = (0..n).map(|j| slot_time(expiry, w, n, j)).collect();
        assert_eq!(*ts.last().unwrap(), expiry, "last slot is the expiry");
        assert!(ts[0] > expiry - w && ts.windows(2).all(|p| p[1] > p[0]), "strictly increasing inside the window");
    }
}
#[test] fn median_settlement_price() {
    let mut p = [0u64; 8]; p[0] = 100; p[1] = 500; p[2] = 110; p[3] = 105; p[7] = 9_999;
    assert_eq!(settle_price(&p, 0b0000_0000), None);
    assert_eq!(settle_price(&p, 0b0000_0001), Some(100));
    assert_eq!(settle_price(&p, 0b0000_1111), Some(107), "even count: mean of 105 and 110 floored (100,105,110,500)");
    assert_eq!(settle_price(&p, 0b0000_0111), Some(110), "odd count: middle of 100,110,500");
    assert_eq!(settle_price(&p, 0b1000_0111), Some(305), "100,110,500,9999: even count, mean of 110 and 500");
}
#[test] fn an_attacker_has_no_choice_of_sample() {
    // For random update streams, count the updates that satisfy the proof for each slot: at most one, whatever the attacker does.
    let mut r = Rng(2468);
    for _ in 0..3000 {
        let n = 1 + r.range(8) as i64; let w = (10 * n) + r.range(900) as i64; let expiry = 100_000;
        let mut t = expiry - w - 50; let mut updates: Vec<(i64, i64)> = vec![]; let mut prev = t - 1 - r.range(3) as i64; // (publish, prev)
        while t < expiry + 50 { t += 1 + r.range(4) as i64; updates.push((t, prev)); prev = t; }
        for j in 0..n {
            let tj = slot_time(expiry, w, n, j);
            let valid = updates.iter().filter(|&&(pt, pp)| is_first_update_at(&Parsed { price: 1, conf: 0, expo: 0, publish_time: pt, prev_publish_time: pp }, tj, 30)).count();
            assert!(valid <= 1, "slot {j} of {n}: {valid} updates satisfy the proof");
            let first = updates.iter().find(|&&(pt, _)| pt >= tj); if let Some(&(pt, _)) = first { assert!(pt - tj <= 30); assert_eq!(valid, 1, "the first update at or after the slot always satisfies the proof"); }
        }
    }
}
#[test] fn cherry_picking_is_impossible_but_omission_is_bounded_by_the_median() {
    // 5 slots; an attacker who could drop up to 2 slots (omission) still cannot move the median outside the honest min/max
    let honest = [100u64, 101, 99, 100, 102]; let mut worst_shift = 0i64;
    for drop_mask in 0u8..32 { if drop_mask.count_ones() > 2 { continue; }
        let mut p = [0u64; 8]; let mut mask = 0u8; for j in 0..5 { if drop_mask & (1 << j) == 0 { p[j] = honest[j]; mask |= 1 << j; } }
        let m = settle_price(&p, mask).unwrap(); assert!((99..=102).contains(&m)); worst_shift = worst_shift.max((m as i64 - 100).abs()); }
    assert!(worst_shift <= 2);
}
