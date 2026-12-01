use wickless_core::*;
fn check(file: &str, k: Kernel, tol_hi: f64, tol_mid: f64, tol_lo: f64) {
    let data = std::fs::read_to_string(format!("{}/tests/{}", env!("CARGO_MANIFEST_DIR"), file)).unwrap();
    let mut mx = [0i128; 3]; let mut n = 0;
    for line in data.lines() {
        let v: Vec<i128> = line.split(',').map(|t| t.parse().unwrap()).collect();
        let err = (k.range_price(v[0], v[1], v[2], v[3]) - v[4]).abs();
        let r = (v[3] - v[2]) * 100 / v[1];
        let b = if r < 20 { 0 } else if r < 100 { 1 } else { 2 };
        mx[b] = mx[b].max(err); n += 1;
    }
    let f = |i: usize| mx[i] as f64 / SC as f64;
    println!("{file}: n={n} max err narrow(<0.2sd) {:.2e}, mid {:.2e}, wide {:.2e}", f(0), f(1), f(2));
    assert!(f(2) < tol_hi && f(1) < tol_mid && f(0) < tol_lo);
}
#[test] fn normal_kernel_matches_erf_reference() { check("vectors.csv", NORMAL, 2e-5, 3e-5, 1e-4); }
#[test] fn empirical_kernel_matches_float_reference() { check("vectors_emp.csv", EMPIRICAL, 2e-5, 3e-5, 1e-4); }
