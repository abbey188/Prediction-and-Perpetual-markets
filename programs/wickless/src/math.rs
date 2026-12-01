//! Fixed-point pricing and ladder arithmetic. Prices and probabilities are i128 scaled by SC = 1e12; money is u64 micro-USDC.

pub const SC: i128 = 1_000_000_000_000;
pub const GRID: usize = 65;
pub const INTERVALS: usize = GRID - 1;
const DMAX: i128 = 8;
const TABLE_N: i128 = 2048;

/// Number of points in a pricing table: d in [-8, 8] in steps of 1/128.
pub const KERNEL_LEN: usize = 2049;

/// A table is a loss function L(d) = E[(z + d)+] of a mean-zero distribution: non-decreasing, convex, ~0 on the left, ~d on the right.
pub fn validate_kernel(t: &[i64; KERNEL_LEN]) -> bool {
    if t[0] < 0 || t[0] >= 100_000_000_000 { return false; }                              // below 0.1
    if (t[2048] - 8_000_000_000_000).abs() >= 300_000_000_000 { return false; }           // L(8) near 8
    if t[1024] <= 100_000_000_000 || t[1024] >= 1_000_000_000_000 { return false; }       // L(0) = E[z+] between 0.1 and 1
    for k in 0..2048 { if t[k + 1] < t[k] { return false; } }
    for k in 1..2048 { if t[k + 1] - t[k] < t[k] - t[k - 1] - 2 { return false; } }       // convex up to rounding
    true
}

/// L(d) = E[(z + d)+], d scaled SC, linear interpolation in the table. Beyond the table L(d) ~ max(d, 0).
pub fn loss(t: &[i64; 2049], d: i128) -> i128 {
    let dm = DMAX * SC;
    if d <= -dm { return t[0] as i128; }
    if d >= dm { return t[2048] as i128 + (d - dm); }
    let num = (d + dm) * TABLE_N;
    let den = 2 * dm;
    let idx = (num / den) as usize;
    let rem = num - (idx as i128) * den;
    let (lo, hi) = (t[idx] as i128, t[idx + 1] as i128);
    lo + (hi - lo) * rem / den
}

/// Expected payoff per unit of clamp((X - a) / (b - a), 0, 1) with X = m + s z. All inputs scaled SC, b > a, s > 0.
pub fn range_price(t: &[i64; 2049], m: i128, s: i128, a: i128, b: i128) -> i128 {
    let call = |k: i128| s * loss(t, (m - k) * SC / s) / SC;
    (call(a) - call(b)) * SC / (b - a)
}

pub fn isqrt(n: u128) -> u128 { if n == 0 { return 0; } let mut x = n; let mut y = (x + 1) / 2; while y < x { x = y; y = (x + n / x) / 2; } x }
pub fn ceil_div(a: u128, b: u128) -> u128 { (a + b - 1) / b }

/// Grid node k price: lo + (hi - lo) * k / 64.
pub fn node_price(lo: u64, hi: u64, k: usize) -> u128 { lo as u128 + (hi as u128 - lo as u128) * (k as u128) / (INTERVALS as u128) }

/// Per-node liability of one position, rounded up. The only division by a runtime value happens in `new`.
#[derive(Clone, Copy)]
pub struct Contrib { ia: u64, ib: u64, den: u64, q: u64, r: u64, units: u64, short: bool }
impl Contrib {
    pub fn new(ia: u8, ib: u8, units: u64, short: bool) -> Self {
        let den = (ib - ia) as u64;
        Contrib { ia: ia as u64, ib: ib as u64, den, q: units / den, r: units % den, units, short }
    }
    #[inline]
    pub fn at(&self, k: usize) -> u64 {
        let k = k as u64;
        let j = if k <= self.ia { 0 } else if k >= self.ib { self.den } else { k - self.ia };
        let qj = self.q * j;
        if self.short { self.units - (qj + (self.r * j) / self.den) } else { qj + (self.r * j + self.den - 1) / self.den }
    }
}

/// Payout in micro-USDC at settlement price x for a position on grid indices (ia, ib), rounded down.
pub fn payout(lo: u64, hi: u64, ia: u8, ib: u8, units: u64, short: bool, x: u64) -> u64 {
    let (a, b) = (node_price(lo, hi, ia as usize), node_price(lo, hi, ib as usize));
    let x = x as u128;
    let f_sc: u128 = if x <= a { 0 } else if x >= b { SC as u128 } else { (x - a) * SC as u128 / (b - a) };
    let f_sc = if short { SC as u128 - f_sc } else { f_sc };
    (units as u128 * f_sc / SC as u128) as u64
}

/// Exact total payout owed at settlement price x: the ladder is piecewise linear between nodes, so interpolate (rounded up).
pub fn owed_at(liab: &[u64; GRID], lo: u64, hi: u64, x: u64) -> u64 {
    if x <= lo { return liab[0]; }
    if x >= hi { return liab[INTERVALS]; }
    let step = (hi as u128 - lo as u128) / INTERVALS as u128;
    let k = ((x as u128 - lo as u128) / step.max(1)) as usize;
    let k = k.min(INTERVALS - 1);
    let (xa, xb) = (node_price(lo, hi, k), node_price(lo, hi, k + 1));
    let (la, lb) = (liab[k] as i128, liab[k + 1] as i128);
    let num = (lb - la) * (x as i128 - xa as i128);
    let add = if num >= 0 { ceil_div(num as u128, (xb - xa).max(1)) as i128 } else { -((-num) / (xb - xa).max(1) as i128) };
    (la + add).max(0) as u64
}

/// Streaming trial of adding a position to the ladder: returns (worst-case liability, slope cap respected). None on overflow.
pub fn trial(liab: &[u64; GRID], c: &Contrib, cap: u128) -> Option<(u64, bool)> {
    let (mut worst, mut slope_ok, mut prev) = (0u64, true, 0u64);
    for k in 0..GRID {
        let v = liab[k].checked_add(c.at(k))?;
        if v > worst { worst = v; }
        if k > 0 && (v.max(prev) - v.min(prev)) as u128 > cap { slope_ok = false; }
        prev = v;
    }
    Some((worst, slope_ok))
}

/// Per-interval jump the book may carry: smax (micro-USDC per 1.00 fractional move) times the grid step over the reference price.
pub fn slope_cap(smax: u64, lo: u64, hi: u64, ref_price: u64) -> u128 {
    let step = (hi as u128 - lo as u128) / INTERVALS as u128;
    (smax as u128) * step / (ref_price as u128).max(1)
}

/// Time of settlement slot j (0-based) of n: the window (expiry - w, expiry] is cut into n equal slots and each slot is its end time,
/// so the last slot is the expiry itself.
pub fn slot_time(expiry: i64, window: i64, n: i64, j: i64) -> i64 { expiry - window + window * (j + 1) / n }

/// Median of the samples whose slot bit is set (mean of the two middle values when the count is even).
pub fn settle_price(prices: &[u64; 8], mask: u8) -> Option<u64> {
    let mut v = [0u64; 8]; let mut n = 0;
    for j in 0..8 { if mask & (1 << j) != 0 { v[n] = prices[j]; n += 1; } }
    if n == 0 { return None; }
    v[..n].sort_unstable();
    Some(if n % 2 == 1 { v[n / 2] } else { ((v[n / 2 - 1] as u128 + v[n / 2] as u128) / 2) as u64 })
}
