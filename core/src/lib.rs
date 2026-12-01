//! Fixed-point pricing and netted-collateral guard for scalar range positions.
//! No floats. Amounts and prices are i128 scaled by SC = 1e12 unless noted.
//!
//! Design rules enforced here (from the external audit, 1 Dec 2026):
//!  * The 65-point settlement grid is fixed when a market is created. Neither `Ladder` nor `LadderAcct` can move it.
//!  * Positions are stored as grid indices, so a floor or cap can never sit between grid nodes.
//!  * Liabilities round UP, payouts round DOWN, premiums round UP.
//!  * Admission checks both the netted worst case and a per-interval slope cap on the whole book.
//!  * On-chain code uses `LadderAcct`, an in-place view with O(1) stack (a Solana stack frame is 4 KB).
pub mod table_design;
pub mod table_empirical;
pub mod table_normal;
pub mod table_pair24;
pub mod table_pair24_design;
pub mod table_single4;
pub mod table_single4_design;

pub const SC: i128 = 1_000_000_000_000;
pub const GRID: usize = 65;
pub const INTERVALS: usize = GRID - 1;
pub const MICRO: i128 = 1_000_000; // USDC has 6 decimals; SC / MICRO = 1e6

/// Standardised loss-function kernel L(d) = E[(z + d)+], d = (centre - strike) / scale.
#[derive(Clone, Copy)]
pub struct Kernel { loss: &'static [i64], n: i128, dmax: i128 }
pub const EMPIRICAL: Kernel = Kernel { loss: &table_empirical::LOSS, n: table_empirical::N as i128, dmax: table_empirical::DMAX };
pub const DESIGN: Kernel = Kernel { loss: &table_design::LOSS, n: table_design::N as i128, dmax: table_design::DMAX };
pub const PAIR_24H: Kernel = Kernel { loss: &table_pair24::LOSS, n: table_pair24::N as i128, dmax: table_pair24::DMAX };
pub const PAIR_24H_DESIGN: Kernel = Kernel { loss: &table_pair24_design::LOSS, n: table_pair24_design::N as i128, dmax: table_pair24_design::DMAX };
pub const SINGLE_4H: Kernel = Kernel { loss: &table_single4::LOSS, n: table_single4::N as i128, dmax: table_single4::DMAX };
pub const SINGLE_4H_DESIGN: Kernel = Kernel { loss: &table_single4_design::LOSS, n: table_single4_design::N as i128, dmax: table_single4_design::DMAX };
pub const NORMAL: Kernel = Kernel { loss: &table_normal::LOSS, n: table_normal::N as i128, dmax: table_normal::DMAX };

impl Kernel {
    /// Kernel id stored in a market: 0 single-token 24h, 1 token/SOL pair 24h, 2 single-token 4h.
    pub fn by_id(id: u8) -> Option<Kernel> { match id { 0 => Some(EMPIRICAL), 1 => Some(PAIR_24H), 2 => Some(SINGLE_4H), _ => None } }
    pub fn loss(&self, d: i128) -> i128 {
        let dm = self.dmax * SC;
        if d <= -dm { return self.loss[0] as i128; }
        if d >= dm { return self.loss[self.n as usize] as i128 + (d - dm); }
        let num = (d + dm) * self.n;
        let den = 2 * dm;
        let idx = (num / den) as usize;
        let rem = num - (idx as i128) * den;
        let lo = self.loss[idx] as i128;
        let hi = self.loss[idx + 1] as i128;
        lo + (hi - lo) * rem / den
    }
    /// E[(X - k)+] for X = m + s z.
    pub fn call(&self, m: i128, s: i128, k: i128) -> i128 { s * self.loss((m - k) * SC / s) / SC }
    /// Expected payoff of clamp((X-a)/(b-a),0,1) per unit, scaled SC. Requires b>a, s>0.
    pub fn range_price(&self, m: i128, s: i128, a: i128, b: i128) -> i128 {
        (self.call(m, s, a) - self.call(m, s, b)) * SC / (b - a)
    }
}

pub fn ceil_div(a: i128, b: i128) -> i128 { debug_assert!(a >= 0 && b > 0); (a + b - 1) / b }

/// Position on grid indices ia < ib (floor = x[ia], cap = x[ib]). `units` = payout at full payoff, scaled SC.
#[derive(Clone, Copy, Debug)]
pub struct Position { pub ia: usize, pub ib: usize, pub units: i128, pub short: bool }

#[derive(Debug, PartialEq, Eq)]
pub enum Reject { BadRange, Collateral, Slope }

/// Per-node liability of one position, rounded up. The two 128-bit divisions happen once, in `new`;
/// `at` uses only small-integer arithmetic, so a 65-node pass is cheap on-chain.
#[derive(Clone, Copy)]
pub(crate) struct Contrib { ia: usize, ib: usize, den: u64, q: i128, r: u64, units: i128, short: bool }
impl Contrib {
    pub(crate) fn new(p: &Position) -> Self {
        let den = (p.ib - p.ia) as i128;
        Contrib { ia: p.ia, ib: p.ib, den: den as u64, q: p.units / den, r: (p.units % den) as u64, units: p.units, short: p.short }
    }
    /// ceil(units * j / den) for a long, units - floor(units * j / den) for a short (= ceil(units * (den - j) / den)).
    /// r < den <= 64 and j <= 64, so the division is 64-bit, which is native on SBF (128-bit division is not).
    #[inline]
    pub(crate) fn at(&self, k: usize) -> i128 {
        let j = if k <= self.ia { 0u64 } else if k >= self.ib { self.den } else { (k - self.ia) as u64 };
        let qj = self.q * (j as i128);
        if self.short { self.units - (qj + ((self.r * j) / self.den) as i128) } else { qj + ((self.r * j + self.den - 1) / self.den) as i128 }
    }
}

/// Conservative per-interval jump allowed: smax * (smallest grid step) / ref_price.
fn slope_cap(smax: i128, x0: i128, x64: i128, ref_price: i128) -> i128 { smax * ((x64 - x0) / INTERVALS as i128) / ref_price }

#[derive(Clone, Debug)]
pub struct Ladder { x: [i128; GRID], liab: [i128; GRID], ref_price: i128 }

impl Ladder {
    /// Grid is fixed for the life of the market. `ref_price` is the opening price (fractional moves are measured against it).
    pub fn new(lo: i128, hi: i128, ref_price: i128) -> Self {
        let mut x = [0i128; GRID];
        for k in 0..GRID { x[k] = lo + (hi - lo) * (k as i128) / (INTERVALS as i128); }
        Ladder { x, liab: [0; GRID], ref_price }
    }
    pub fn grid(&self) -> &[i128; GRID] { &self.x }
    pub fn liab(&self) -> &[i128; GRID] { &self.liab }
    pub fn worst(&self) -> i128 { *self.liab.iter().max().unwrap() }
    pub fn add(&mut self, p: &Position) { let c = Contrib::new(p); for k in 0..GRID { self.liab[k] += c.at(k); } }
    /// Largest amount by which any interval's liability jump exceeds the slope cap (<= 0 means within the cap).
    /// smax = 0.25 * cost(D) / D, in USDC per 1.00 fractional price move, scaled SC.
    pub fn max_slope_excess(&self, smax: i128) -> i128 {
        let cap = slope_cap(smax, self.x[0], self.x[INTERVALS], self.ref_price);
        (0..INTERVALS).map(|k| (self.liab[k + 1] - self.liab[k]).abs() - cap).max().unwrap()
    }
    pub fn admit(&mut self, p: &Position, premium: i128, vault: i128, smax: i128) -> Result<(), Reject> {
        if p.ia >= p.ib || p.ib >= GRID || p.units <= 0 { return Err(Reject::BadRange); }
        let mut trial = self.clone(); trial.add(p);
        if vault + premium < trial.worst() { return Err(Reject::Collateral); }
        if trial.max_slope_excess(smax) > 0 { return Err(Reject::Slope); }
        *self = trial; Ok(())
    }
    /// Payout in micro-USDC at settlement price x, rounded down (claim side).
    pub fn payout_micro(&self, p: &Position, x: i128) -> i128 {
        let (a, b) = (self.x[p.ia], self.x[p.ib]);
        let f = if x <= a { 0 } else if x >= b { SC } else { (x - a) * SC / (b - a) };
        let f = if p.short { SC - f } else { f };
        p.units * f / SC / MICRO
    }
    pub fn price(&self, k: &Kernel, m: i128, s: i128, p: &Position) -> i128 {
        let pr = k.range_price(m, s, self.x[p.ia], self.x[p.ib]);
        if p.short { SC - pr } else { pr }
    }
}

impl Ladder {
    /// Fixed account layout: ref_price, x[65], liab[65], each i128 little-endian.
    pub const BYTES: usize = 16 * (1 + 2 * GRID);
    pub fn to_bytes(&self, out: &mut [u8]) {
        out[0..16].copy_from_slice(&self.ref_price.to_le_bytes());
        for k in 0..GRID {
            out[16 + 16 * k..32 + 16 * k].copy_from_slice(&self.x[k].to_le_bytes());
            out[16 + 16 * GRID + 16 * k..32 + 16 * GRID + 16 * k].copy_from_slice(&self.liab[k].to_le_bytes());
        }
    }
    pub fn from_bytes(b: &[u8]) -> Self {
        let rd = |o: usize| { let mut a = [0u8; 16]; a.copy_from_slice(&b[o..o + 16]); i128::from_le_bytes(a) };
        let mut l = Ladder { x: [0; GRID], liab: [0; GRID], ref_price: rd(0) };
        for k in 0..GRID { l.x[k] = rd(16 + 16 * k); l.liab[k] = rd(16 + 16 * GRID + 16 * k); }
        l
    }
}

/// In-place view over a ladder account's bytes (layout of `Ladder::to_bytes`). O(1) stack, no copies:
/// a whole `Ladder` plus a trial copy exceeds Solana's 4 KB stack frame.
pub struct LadderAcct<'a>(pub &'a mut [u8]);
impl<'a> LadderAcct<'a> {
    fn rd(&self, o: usize) -> i128 { let mut a = [0u8; 16]; a.copy_from_slice(&self.0[o..o + 16]); i128::from_le_bytes(a) }
    fn wr(&mut self, o: usize, v: i128) { self.0[o..o + 16].copy_from_slice(&v.to_le_bytes()); }
    pub fn init(buf: &'a mut [u8], lo: i128, hi: i128, ref_price: i128) -> Self {
        let mut v = LadderAcct(buf);
        v.wr(0, ref_price);
        for k in 0..GRID { v.wr(16 + 16 * k, lo + (hi - lo) * (k as i128) / (INTERVALS as i128)); v.wr(16 + 16 * GRID + 16 * k, 0); }
        v
    }
    pub fn x(&self, k: usize) -> i128 { self.rd(16 + 16 * k) }
    pub fn liab(&self, k: usize) -> i128 { self.rd(16 + 16 * GRID + 16 * k) }
    pub fn worst(&self) -> i128 { (0..GRID).map(|k| self.liab(k)).max().unwrap() }
    pub fn price(&self, k: &Kernel, m: i128, s: i128, p: &Position) -> i128 {
        let pr = k.range_price(m, s, self.x(p.ia), self.x(p.ib));
        if p.short { SC - pr } else { pr }
    }
    /// Same rules and rejection order as `Ladder::admit`, streaming over the nodes; state changes only on success.
    pub fn admit(&mut self, p: &Position, premium: i128, vault: i128, smax: i128) -> Result<(), Reject> {
        if p.ia >= p.ib || p.ib >= GRID || p.units <= 0 { return Err(Reject::BadRange); }
        let cap = slope_cap(smax, self.x(0), self.x(INTERVALS), self.rd(0));
        let c = Contrib::new(p);
        let (mut worst, mut slope_ok, mut prev) = (i128::MIN, true, 0i128);
        for k in 0..GRID {
            let v = self.liab(k) + c.at(k);
            if v > worst { worst = v; }
            if k > 0 && (v - prev).abs() > cap { slope_ok = false; }
            prev = v;
        }
        if vault + premium < worst { return Err(Reject::Collateral); }
        if !slope_ok { return Err(Reject::Slope); }
        for k in 0..GRID { let v = self.liab(k) + c.at(k); self.wr(16 + 16 * GRID + 16 * k, v); }
        Ok(())
    }
}

/// Premium in micro-USDC the trader pays: fair price times units plus fee on premium, rounded up.
pub fn premium_micro(price: i128, units: i128, fee_bps: i128) -> i128 {
    let fair = ceil_div((price.max(0) * units).max(0), SC); // SC-scaled USDC
    let with_fee = ceil_div(fair * (10_000 + fee_bps), 10_000);
    ceil_div(with_fee, MICRO)
}

pub fn isqrt(n: i128) -> i128 { if n <= 0 { return 0; } let mut x = n; let mut y = (x + 1) / 2; while y < x { x = y; y = (x + n / x) / 2; } x }

/// Ratio volatility from component volatilities with correlation floored at `floor` (all SC scaled). Warning input only:
/// on real token/SOL data the floored volatility overstates ratio volatility, so it is not used for pricing.
pub fn floored_ratio_vol(s1: i128, s2: i128, rho: i128, floor: i128) -> i128 {
    let r = rho.min(floor);
    let var = (s1 * s1 + s2 * s2 - 2 * r * s1 / SC * s2) / SC; // SC scaled variance
    isqrt(var.max(0) * SC)
}
