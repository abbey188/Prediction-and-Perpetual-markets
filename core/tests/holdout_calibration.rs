//! Cross-language replication of the audit finding: on real held-out 1-day outcomes (after 1 Jul 2025) the Normal kernel
//! misprices one-sided ranges and leaves a public shape-trading edge; a kernel fitted on the design period does not.
use wickless_core::*;
fn load() -> Vec<(f64, f64)> {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/hold.csv")).unwrap().lines()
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
#[test]
fn design_fit_kernel_beats_normal_on_holdout() {
    let d = load();
    let (en, ed) = (mean_abs_err(&NORMAL, &d), mean_abs_err(&DESIGN, &d));
    let (sn, sd) = (shape_edge(&NORMAL, &d), shape_edge(&DESIGN, &d));
    println!("holdout {} samples: mean|err| normal {:.2} pts, design-fit {:.2} pts; shape-trader edge normal {:+.2}%, design-fit {:+.2}%", d.len(), en, ed, sn, sd);
    assert!(en > 3.0 && ed < 0.6);
    assert!(sn > 5.0 && sd.abs() < 1.0);
}
