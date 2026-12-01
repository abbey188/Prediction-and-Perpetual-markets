use anchor_lang::prelude::*;
use crate::math::GRID;

pub const STATE_OPEN: u8 = 0;
pub const STATE_SETTLED: u8 = 1;
pub const STATE_VOID: u8 = 2;
pub const MAX_SAMPLES: usize = 8;

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub usdc_mint: Pubkey,
    pub base_fee_bps: u16,
    pub surcharge_max_bps: u16,
    pub paused: bool,
    pub bump: u8,
    pub mint_auth_bump: u8,
    pub next_market_id: u64,
}

/// One epoch market: positions open for a short entry window, all settle on the final price average.
/// Zero-copy; every field is 8-byte aligned or a byte array so the struct has no padding.
#[account(zero_copy)]
pub struct Market {
    pub id: u64,
    pub open_ts: i64,
    pub entry_close_ts: i64,
    pub expiry_ts: i64,
    pub ref_price: u64,        // price at creation, scaled 1e12 (a ratio for pair markets)
    pub sigma: u64,            // sd of the horizon return as a fraction of price, scaled 1e12
    pub grid_lo: u64,          // price of grid node 0, scaled 1e12
    pub grid_hi: u64,          // price of grid node 64
    pub settlement_price: u64,
    pub smax: u64,             // slope cap: micro-USDC the book may gain per 1.00 fractional price move
    pub owed: u64,             // total payout owed at settlement, micro-USDC
    pub claimed_total: u64,
    pub premium_total: u64,      // premiums received, micro-USDC
    pub refunded_total: u64,     // premiums refunded after a void
    pub settle_window_secs: u32, // the settlement window is (expiry - window, expiry], cut into n_slots equal slots
    pub void_grace_secs: u32,    // after expiry, with too few samples, the market may be voided
    pub max_age_secs: u32,       // oracle freshness required for trades and creation
    pub max_conf_bps: u32,       // widest oracle confidence interval accepted, in basis points of price
    pub claim_deadline_secs: u32, // claims close this long after expiry; the admin may then sweep the whole vault
    pub long_adj_bps: i16,       // added to the fee on long positions (trend surcharge or discount), set by the keeper per market
    pub short_adj_bps: i16,
    pub sample_prices: [u64; MAX_SAMPLES], // indexed by slot
    pub sample_ts: [i64; MAX_SAMPLES],     // publish time of the sample in each slot
    pub liab: [u64; GRID],     // pool liability if the market settles at node k, micro-USDC, rounded up
    pub feed_id_a: [u8; 32],
    pub feed_id_b: [u8; 32],   // all zero for single-asset markets
    pub kernel_id: u8,
    pub kind: u8,              // 0 single asset, 1 pair (feed a / feed b)
    pub state: u8,
    pub n_samples: u8,
    pub min_samples: u8,
    pub n_slots: u8,
    pub slot_mask: u8,         // bit j set once slot j holds its sample
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub premium: u64,
    pub units: u64,   // payout at full payoff, micro-USDC
    pub nonce: u64,
    pub ia: u8,
    pub ib: u8,
    pub short: bool,
    pub claimed: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct FaucetState { pub last_claim: i64 }
