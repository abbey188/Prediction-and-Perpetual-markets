use anchor_lang::prelude::*;
use crate::math::{BINS, GRID, KERNEL_LEN};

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
    pub max_age_secs: u32,        // oracle freshness required for trades and market creation
    pub max_conf_bps: u32,        // widest oracle confidence interval accepted
    pub void_grace_secs: u32,
    pub claim_deadline_secs: u32,
    pub inv_k_bps: u32,           // inventory charge strength: k = inv_k_bps / 10,000 (0 turns it off)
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
    pub kernel: Pubkey,        // the pricing table this market uses; read-only once finalised
    pub kind: u8,              // 0 single asset, 1 pair (feed a / feed b)
    pub state: u8,
    pub n_samples: u8,
    pub min_samples: u8,
    pub n_slots: u8,
    pub slot_mask: u8,         // bit j set once slot j holds its sample
    pub bump: u8,
    pub outcome_recorded: u8,  // 1 once the market's standardised outcome has been added to its calibrator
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
    pub kind: u8,          // 0 range between two grid nodes, 1 shape: payoff g[k] / 255 at each node
    pub shape: [u8; GRID],
}

#[account]
#[derive(InitSpace)]
pub struct FaucetState { pub last_claim: i64 }

/// A pricing table as data. Created by the client with the right size and owner, then filled in chunks and finalised.
/// Finalising validates the table and freezes it; a refit is a new Kernel account and a pointer change in the asset config.
#[account(zero_copy)]
pub struct Kernel {
    pub table: [i64; KERNEL_LEN],
    pub samples: u64,       // outcomes the table was fitted on
    pub fit_ts: i64,
    pub std_milli: u32,     // standard deviation of the standardised outcomes x 1000
    pub kurt_milli: u32,    // kurtosis x 1000
    pub horizon_hours: u32, // the horizon the outcomes were measured over
    pub written: u32,       // points written so far
    pub asset: [u8; 8],     // symbol, or "POOLED" for a table pooled across assets
    pub finalised: u8,
    pub _pad: [u8; 7],
    pub source: [u8; 32],   // the calibrator this table was built from, or zero for a table written by the admin
}

/// One epoch of an asset (for example 4 hours): the pricing table and every limit a market of that epoch must respect.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Default)]
pub struct EpochCfg {
    pub enabled: bool,
    pub kernel: Pubkey,
    pub horizon_hours: u32,
    pub duration_secs: u32,
    pub entry_secs: u32,        // positions open for this long after creation (at most 75% of the duration)
    pub settle_window_secs: u32,
    pub n_slots: u8,
    pub min_samples: u8,
    pub long_adj_bps: i16,      // fee adjustment on longs, for example a bull-market surcharge
    pub short_adj_bps: i16,
    pub sigma_min: u64,         // bounds on the volatility a keeper may set, as a fraction of price scaled 1e12
    pub sigma_max: u64,
    pub smax: u64,              // exposure slope cap, micro-USDC per 1.00 fractional move
}

#[account]
#[derive(InitSpace)]
pub struct AssetConfig {
    pub symbol: [u8; 8],
    pub kind: u8,               // 0 single asset, 1 pair (feed a / feed b)
    pub bump: u8,
    pub feed_id_a: [u8; 32],
    pub feed_id_b: [u8; 32],
    pub epochs: [EpochCfg; 4],
}

/// A histogram of standardised outcomes (settlement move divided by the market's volatility), from which fresh pricing tables are built.
/// `prior` is the admin's seed history and never changes, so it always keeps a fixed share of the weight: a biased keeper can move
/// the table only inside the remaining share. `bins` decays a little with every recorded outcome, so the table follows the recent market.
#[account(zero_copy)]
pub struct Calibrator {
    pub prior: [u64; BINS],
    pub bins: [u64; BINS],
    pub total_updates: u64,
    pub last_ts: i64,        // last recorded outcome
    pub last_rebuild: i64,
    pub decay_ppm: u32,      // every recorded outcome multiplies the online bins by this / 1,000,000
    pub anchor_ppm: u32,     // share of the table's weight held by the fixed prior, parts per million
    pub horizon_hours: u32,
    pub state: u8,           // 0 seeding, 1 live
    pub _pad: [u8; 3],
    pub asset: [u8; 8],
}

/// The curated treasury pool: capital from allowlisted liquidity providers that funds market vaults and takes back what is left after settlement.
/// Deposits and withdrawals are open only while nothing is deployed, so net asset value is simply the cash the pool holds.
#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub total_shares: u64,
    pub deployed: u64,          // principal currently out in markets (cost basis), micro-USDC
    pub realised_pnl: i64,      // cumulative result of closed fundings, micro-USDC
    pub min_deposit: u64,
    pub fundings_closed: u32,
    pub max_market_bps: u16,    // one market may hold at most this share of the pool's net asset value at cost
    pub max_deployed_bps: u16,  // all markets together may hold at most this share
    pub paused: bool,           // no new deposits or fundings (withdrawals still work when nothing is deployed)
    pub bump: u8,
    pub vault_bump: u8,
}

/// One wallet the admin has allowed to provide liquidity, with its own ceiling.
#[account]
#[derive(InitSpace)]
pub struct LpPermit {
    pub wallet: Pubkey,
    pub active: bool,           // switched off, a wallet can still withdraw but not deposit
    pub max_deposit: u64,       // most this wallet may have in the pool at cost, micro-USDC
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct LpPosition {
    pub wallet: Pubkey,
    pub shares: u64,
    pub cost_basis: u64,        // USDC put in and not yet taken out, micro-USDC
    pub bump: u8,
}

/// What the pool put into one market and what it has taken back. Its existence marks the market as pool funded: the admin can neither seed nor sweep it.
#[account]
#[derive(InitSpace)]
pub struct Funding {
    pub market: Pubkey,
    pub funded: u64,
    pub returned: u64,
    pub closed: bool,
    pub bump: u8,
}

/// Protocol parameters added after launch, kept in their own account so nothing already deployed has to be resized. Until the admin sets them,
/// the defaults apply (latency charge on at its default, early exit on, the market's own freshness limit).
#[account]
#[derive(InitSpace)]
pub struct Params {
    pub lag_k_bps: u32,              // price-latency charge strength, 10,000 = one standard deviation of the move over the freshness window
    pub oracle_max_age_secs: u32,    // tighter freshness limit for trades and exits (0 = use each market's own limit)
    pub exit_fee_bps: u16,           // fee on an early exit (0 = the base fee)
    pub exit_enabled: bool,
    pub bump: u8,
}
pub const DEFAULT_LAG_K_BPS: u32 = 10_000;
impl Params {
    pub fn defaults() -> Self { Params { lag_k_bps: DEFAULT_LAG_K_BPS, oracle_max_age_secs: 0, exit_fee_bps: 0, exit_enabled: true, bump: 0 } }
}

/// When the pool may fund markets. A cycle of `period_secs` starts at `anchor_ts`; its first `window_secs` are the withdrawal window, in which nothing
/// is funded, and a market may be funded only if it can be closed out `close_buffer_secs` before the next window begins. That guarantees every window
/// opens with nothing deployed, so deposits and withdrawals are always possible there.
#[account]
#[derive(InitSpace)]
pub struct PoolSchedule {
    pub anchor_ts: i64,
    pub period_secs: u32,
    pub window_secs: u32,
    pub close_buffer_secs: u32,
    pub bump: u8,
}

/// The protocol's revenue: a share of every trading fee (and exit fee) is paid into the treasury's own token account; the rest stays in the market's vault.
/// The latency and inventory charges are never shared: they exist to protect the vault. Spent only by the admin (`treasury_withdraw`).
#[account]
#[derive(InitSpace)]
pub struct Treasury {
    pub collected: u64,       // fee share paid in, micro-USDC
    pub withdrawn: u64,       // taken out by the admin, micro-USDC
    pub share_bps: u16,       // share of each fee that goes to the treasury, in basis points of the fee (at most 5,000)
    pub bump: u8,
    pub vault_bump: u8,
}
