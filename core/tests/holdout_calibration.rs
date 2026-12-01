//! Cross-language replication of the audit and heavy-test findings. On real held-out outcomes (after 1 Jul 2025) the Normal
//! kernel misprices one-sided ranges and leaves a public shape-trading edge; kernels fitted on the design period do not.
//! Singles (24h), token/SOL pairs (24h) and singles (4h) each have their own kernel.
use wickless_core::*;
fn load(file: &str) -> Vec<(f64, f64)> {
    std::fs::read_to_string(format!("{}/tests/{}", env!("CARGO_MANIFEST_DIR"), file)).unwrap().lines()
        .map(|l| { let mut it = l.split(','); (it.next().unwrap().parse().unwrap(), it.next().unwrap().parse().unwrap()) }).collect()
}
fn fx(v: f64) -> i128 { (v * SC as f64).round() as i128 }
fn payoff(x: f64, a: f64, b: f64) -> f64 { ((x - a) / (b - a)).clamp(0.0, 1.0) }
fn price(k: &Kernel, s: f64, ka: f64, kb: f64) -> f64 { k.range_price(SC, fx(s), fx(1.0 + ka * s), fx(1.0 + kb * s)) as f64 / SC as f64 }
fn mean_abs_err(k: &Kernel, d: &[(f64, f64)]) -> f64 {
    let ranges = [(-1.0, 1.0), (-2.0, 0.0), (0.0, 2.0), (0.2, 1.2), (0.8, 1.0), (-1.2, -0.2), (1.5, 2.5)];
    let mut tot = 0.0;
    for (ka, kb) in ranges {
        let (mut m, mut r, mut n) = (0.0, 0.0, 0.0);
        for &(s, ret) in d { let (a, b) = (1.0 + ka * s, 1.0 + kb * s); if a <= 0.02 { continue; }
            m += price(k, s, ka, kb); r += payoff(1.0 + ret, a, b); n += 1.0; }
        tot += ((m - r) / n).abs() * 100.0;
    }
    tot / ranges.len() as f64
}
fn shape_edge(k: &Kernel, d: &[(f64, f64)]) -> f64 {
    let (mut sum, mut n) = (0.0, 0.0);
    for &(s, ret) in d {
        let x = 1.0 + ret;
        let p = price(k, s, 0.2, 1.2); let f = payoff(x, 1.0 + 0.2 * s, 1.0 + 1.2 * s); sum += (1.0 - f) / (1.0 - p) - 1.0; n += 1.0;
        if 1.0 - 1.2 * s > 0.02 { let p = price(k, s, -1.2, -0.2); let f = payoff(x, 1.0 - 1.2 * s, 1.0 - 0.2 * s); sum += f / p - 1.0; n += 1.0; }
    }
    sum / n * 100.0
}
fn report(name: &str, d: &[(f64, f64)], ks: &[(&str, &Kernel)]) -> Vec<(f64, f64)> {
    let r: Vec<_> = ks.iter().map(|(_, k)| (mean_abs_err(k, d), shape_edge(k, d))).collect();
    for ((n, _), (e, s)) in ks.iter().zip(&r) { println!("{name} ({} samples) {n:22} mean|err| {e:.2} pts, shape-trader edge {s:+.2}%", d.len()); }
    r
}
#[test]
fn singles_24h() {
    let d = load("hold.csv"); let r = report("singles 24h", &d, &[("Normal", &NORMAL), ("design-fit", &DESIGN)]);
    assert!(r[0].0 > 3.0 && r[1].0 < 0.6); assert!(r[0].1 > 5.0 && r[1].1.abs() < 1.0);
}
#[test]
fn pairs_24h_need_their_own_kernel() {
    let d = load("hold_pair24.csv"); let r = report("pairs 24h", &d, &[("Normal", &NORMAL), ("singles kernel", &DESIGN), ("pair design-fit", &PAIR_24H_DESIGN)]);
    assert!(r[0].0 > 4.0 && r[0].1 > 8.0);
    assert!(r[2].0 < 1.0 && r[2].1.abs() < 1.0);
    assert!(r[1].0 > r[2].0 && r[1].1 > r[2].1, "the singles kernel must be worse on pairs");
}
#[test]
fn singles_4h_need_their_own_kernel() {
    let d = load("hold_single4.csv"); let r = report("singles 4h", &d, &[("Normal", &NORMAL), ("24h kernel", &DESIGN), ("4h design-fit", &SINGLE_4H_DESIGN)]);
    assert!(r[0].0 > 4.0 && r[0].1 > 8.0);
    assert!(r[2].0 < 0.6 && r[2].1.abs() < 1.2);
    assert!(r[1].0 > r[2].0);
}
