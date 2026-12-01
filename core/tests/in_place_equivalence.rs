use wickless_core::*;
struct Rng(u64);
impl Rng { fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 } }
#[test]
fn account_view_matches_the_owned_ladder_exactly() {
    let mut rng = Rng(2024);
    for _ in 0..400 {
        let mut owned = Ladder::new(SC * 7 / 10, SC * 13 / 10, SC);
        let mut buf = vec![0u8; Ladder::BYTES];
        let mut view = LadderAcct::init(&mut buf, SC * 7 / 10, SC * 13 / 10, SC);
        let smax = (200_000 + rng.next() % 600_000) as i128 * SC;
        let (mut vault, mut ok, mut bad) = (30_000 * SC, 0, 0);
        for _ in 0..60 {
            let ia = (rng.next() % 60) as usize; let ib = (ia + 1 + (rng.next() % (64 - ia as u64)) as usize).min(64);
            let p = Position { ia, ib, units: (1 + (rng.next() % 30_000) as i128) * SC, short: rng.next() % 2 == 0 };
            let prem = premium_micro(owned.price(&EMPIRICAL, SC, SC * 12 / 100, &p), p.units, 500) * MICRO;
            assert_eq!(view.price(&EMPIRICAL, SC, SC * 12 / 100, &p), owned.price(&EMPIRICAL, SC, SC * 12 / 100, &p));
            let (a, b) = (owned.admit(&p, prem, vault, smax), view.admit(&p, prem, vault, smax));
            assert_eq!(a, b);
            if a.is_ok() { vault += prem; ok += 1 } else { bad += 1 }
            for k in 0..GRID { assert_eq!(owned.liab()[k], view.liab(k)); }
        }
        let _ = (ok, bad);
    }
}
