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

/// ln(spot / reference) squared, scaled SC, from ln(S / R) ~ 2 (S - R) / (S + R). The error is below 0.1% of the move for moves up to 10%, and an integer
/// formula needs no logarithm on chain.
pub fn displacement_sq(spot: u64, reference: u64) -> u128 {
    let (s, r) = (spot as i128, reference as i128);
    if s + r <= 0 { return 0; }
    let d = 2 * (s - r) * SC / (s + r);
    (d * d / SC) as u128
}

/// The volatility to price with after part of the epoch has passed: the market's sigma, raised by half of however much the squared move since the open
/// exceeds the variance the forecast expected to accrue by now.  v = sigma^2 + max(0, (D^2 - e * sigma^2) / 2), with D the log move since the open and e
/// the elapsed fraction of the epoch. It only ever raises sigma. Backtested out of sample (tools/exp_intramarket_vol.py): it cuts what the vault loses to a
/// trader who buys the big-move payoff after a volatility jump, at 4 hours, 24 hours and 3 days, and does not make the distribution worse.
pub fn effective_sigma(sigma: u64, d2_sc: u128, elapsed_sc: u128) -> u64 {
    let var0 = (sigma as u128) * (sigma as u128) / SC as u128;
    let accrued = elapsed_sc * var0 / SC as u128;
    let add = d2_sc.saturating_sub(accrued) / 2;
    u64::try_from(isqrt((var0 + add) * SC as u128)).unwrap_or(u64::MAX)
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

/// Anything that adds a liability to every node of the ladder.
pub trait Ladder { fn at(&self, k: usize) -> u64; }
impl Ladder for Contrib { #[inline] fn at(&self, k: usize) -> u64 { Contrib::at(self, k) } }

/// A position whose payoff at node k is g[k] / 255 of the units (any shape on the same 65-node grid). Rounded up for longs, like ranges.
#[derive(Clone, Copy)]
pub struct ShapeContrib { g: [u8; GRID], units: u64, short: bool }
impl ShapeContrib { pub fn new(g: &[u8; GRID], units: u64, short: bool) -> Self { ShapeContrib { g: *g, units, short } } }
impl Ladder for ShapeContrib {
    #[inline]
    fn at(&self, k: usize) -> u64 {
        let v = self.units as u128 * self.g[k] as u128;
        if self.short { self.units - (v / 255) as u64 } else { ((v + 254) / 255) as u64 }
    }
}
/// Either kind of position, so one admission path serves both.
#[derive(Clone, Copy)]
pub enum Contribution { Range(Contrib), Shape(ShapeContrib) }
impl Ladder for Contribution {
    #[inline]
    fn at(&self, k: usize) -> u64 { match self { Contribution::Range(c) => c.at(k), Contribution::Shape(s) => s.at(k) } }
}

/// P(price ends above a point at distance d from the money) = the slope of the loss table there, d scaled SC.
fn prob_above_sc(t: &[i64; 2049], d: i128) -> i64 {
    let dm = DMAX * SC;
    if d >= dm { return SC as i64; }
    if d <= -dm { return 0; }
    let j = (((d + dm) as i64 / (SC as i64 / 128)) as usize).min(2047);
    ((t[j + 1] - t[j]) * 128).clamp(0, SC as i64)
}

/// Expected payoff of a shape per unit, scaled SC * 255: sum over grid cells of P(cell) * g, written as g0 + sum of P(price above cell edge k) * (g[k+1] - g[k]).
/// Every cell edge sits half a grid step above its node; the distance to the edge moves by a fixed amount per cell, so one division gives all 64.
pub fn shape_price_raw(t: &[i64; 2049], spot: u64, s_price: u64, lo: u64, hi: u64, g: &[u8; GRID]) -> i64 {
    let s = (s_price as i128).max(1);
    let edge0 = lo as i128 + (hi as i128 - lo as i128) / 128;
    let d0 = (spot as i128 - edge0) * SC / s;
    let delta = (hi as i128 - lo as i128) * SC / (64 * s);
    let mut acc: i64 = g[0] as i64 * SC as i64;
    for k in 0..INTERVALS {
        let pa = prob_above_sc(t, d0 - delta * k as i128);
        acc += pa * (g[k + 1] as i64 - g[k] as i64);
    }
    acc
}
/// Price of the shape per unit, scaled SC, in [0, SC].
pub fn shape_price(t: &[i64; 2049], spot: u64, s_price: u64, lo: u64, hi: u64, g: &[u8; GRID]) -> i128 {
    (shape_price_raw(t, spot, s_price, lo, hi, g) / 255).clamp(0, SC as i64) as i128
}

/// Payout of a shape position at settlement price x: the payoff is linear between nodes, like the ladder, rounded down.
pub fn shape_payout(lo: u64, hi: u64, g: &[u8; GRID], units: u64, short: bool, x: u64) -> u64 {
    let gx: i128 = if x <= lo { g[0] as i128 * SC } else if x >= hi { g[INTERVALS] as i128 * SC } else {
        let step = (hi as u128 - lo as u128) / INTERVALS as u128;
        let k = (((x as u128 - lo as u128) / step.max(1)) as usize).min(INTERVALS - 1);
        let (xa, xb) = (node_price(lo, hi, k) as i128, node_price(lo, hi, k + 1) as i128);
        let (ga, gb) = (g[k] as i128, g[k + 1] as i128);
        (ga * SC + (gb - ga) * SC * (x as i128 - xa) / (xb - xa).max(1)).clamp(0, 255 * SC)
    };
    let f = if short { 255 * SC - gx } else { gx };
    (units as u128 * f as u128 / (255 * SC) as u128) as u64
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
pub fn trial<L: Ladder>(liab: &[u64; GRID], c: &L, cap: u128) -> Option<(u64, bool)> {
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

// ---------------------------------------------------------------- calibrator: tables built from a histogram of settled outcomes
pub const BINS: usize = 256;                  // standardised outcomes in [-8, 8], bins of width 1/16
pub const OUTCOME_WEIGHT: u64 = 1 << 20;      // weight of one recorded outcome before decay

/// Standardised outcome of a settled market, scaled SC: (settlement / reference - 1) / sigma.
pub fn standardised_outcome(settle: u64, reference: u64, sigma: u64) -> i128 {
    ((settle as i128 - reference as i128) * SC / reference.max(1) as i128) * SC / sigma.max(1) as i128
}
pub fn outcome_bin(z_sc: i128) -> usize { ((z_sc + 8 * SC) / (SC / 16)).clamp(0, BINS as i128 - 1) as usize }

#[inline(never)]
fn mix(prior: &[u64; BINS], bins: &[u64; BINS], anchor_ppm: u32, p: &mut [u64; BINS]) -> Option<()> {
    let wp: u64 = prior.iter().sum(); let wo: u64 = bins.iter().sum();
    if wp == 0 || wo == 0 { return None; }
    let (rp, ro) = ((1u128 << 100) / wp as u128, (1u128 << 100) / wo as u128);   // reciprocals with plenty of precision, so no division inside the loops
    let (a, b) = (anchor_ppm as u64, 1_000_000 - anchor_ppm as u64);
    let mut t0 = 0u64;
    for i in 0..BINS {
        let pp = ((prior[i] as u128 * rp) >> 60) as u64; let po = ((bins[i] as u128 * ro) >> 60) as u64;
        p[i] = (pp * a + po * b) / 1_000_000; t0 += p[i];
    }
    let rt = (1u128 << 102) / t0.max(1) as u128;
    for i in 0..BINS { p[i] = ((p[i] as u128 * rt) >> 62) as u64; }   // now sums to about 2^40 (fractions of 2^40, fine enough for the smallest bins)
    Some(())
}

/// Build a pricing table L(d) = E[(z + d)+] from the weighted histogram (fixed prior at `anchor_ppm` of the weight, online bins at the rest).
/// Bin centres stand for the outcomes, the mean is removed, and one sweep over the sorted bins gives all 2049 points, with no division inside the loops.
/// Returns the standard deviation of the standardised outcomes x 1000.
#[inline(never)]
pub fn rebuild_table(prior: &[u64; BINS], bins: &[u64; BINS], anchor_ppm: u32, out: &mut [i64; KERNEL_LEN]) -> Option<u32> {
    let mut p = [0u64; BINS];
    mix(prior, bins, anchor_ppm, &mut p)?;
    // everything inside the sweep stays in 64 bits except one widening multiply per point
    const SC64: i64 = SC as i64; const HALF_BIN: i64 = SC64 / 32;
    let centre = |b: usize| -8 * SC64 + (2 * b as i64 + 1) * HALF_BIN;
    let mut m: i128 = 0; for b in 0..BINS { m += p[b] as i128 * centre(b) as i128; }
    let mu = (m >> 40) as i64;
    let (mut j, mut s0, mut s1) = (BINS, 0u64, 0i128);
    let (mut d, step) = (-8 * SC64, SC64 / 128);
    let mut thr = centre(BINS - 1) - mu;                 // centre of the next bin to enter, minus the mean
    for k in 0..KERNEL_LEN {
        while j > 0 && thr > -d { j -= 1; s0 += p[j]; s1 += p[j] as i128 * thr as i128; if j > 0 { thr -= 2 * HALF_BIN; } }
        out[k] = ((s1 + d as i128 * s0 as i128) >> 40).max(0) as i64;
        d += step;
    }
    let mut var: i128 = 0; for b in 0..BINS { let c = (centre(b) - mu) as i128; var += p[b] as i128 * c * c; }
    Some((isqrt((var >> 40) as u128) / 1_000_000_000) as u32)
}

/// The typical move of the price over the oracle freshness window, in price units: the horizon standard deviation scaled by sqrt(window / duration).
pub fn window_move(spot: u64, sigma_eff: u64, duration: i64, window: i64) -> Option<u128> {
    if window <= 0 || duration <= 0 { return Some(0); }
    let w_sc = (window as u128).checked_mul(SC as u128)? / duration as u128;
    let sqrt_w = isqrt(w_sc.checked_mul(SC as u128)?);
    Some((spot as u128).checked_mul(sigma_eff as u128)? / SC as u128 * sqrt_w / SC as u128)
}

/// Price-latency charge. The oracle price a trader supplies may be up to `window` seconds old, and nothing on chain can say it is the latest:
/// a trader who watches the live price can pick the older update that favours them, and gains the change in the position's value between the two.
/// The program charges that up front: `k_bps / 10,000` times the average absolute change in the position's price (per unit, scaled SC) when the spot
/// moves one window move up or down, `p_up` and `p_dn` being the price at those two spots and `p0` the price now. It uses the same pricing as the
/// quote, so it follows the position's real sensitivity (a band at the money is charged by its delta, a deep wing hardly at all). Rounded up.
pub fn lag_from_prices(units: u64, p0: i128, p_up: i128, p_dn: i128, k_bps: u32) -> Option<u128> {
    if k_bps == 0 { return Some(0); }
    let d = ((p_up - p0).unsigned_abs() + (p_dn - p0).unsigned_abs()) / 2;
    let v = (units as u128).checked_mul(d)?.checked_mul(k_bps as u128)?;
    Some(ceil_div(v, SC as u128 * 10_000))
}
