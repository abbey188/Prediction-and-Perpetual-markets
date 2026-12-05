//! Wickless: scalar range markets on Solana. A position pays USDC in proportion to where a price (or a ratio of two prices)
//! settles between a floor and a cap. Fully collateralised, nothing to liquidate, settled on a price average.
use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};

pub mod errors;
pub mod math;
pub mod oracle;
pub mod pool;
pub mod state;

use errors::WickError;
use math::*;
use state::*;

fn pool_seeds<'a>(bump: &'a [u8; 1]) -> [&'a [u8]; 2] { [b"pool", bump] }

declare_id!("EQd82nrxWR28UT7eqRPq5cheuDZbHpe7prEGKGqAW2zu");

const MIN_WIDTH: u8 = 4;               // floor and cap at least 4 grid steps (0.5 sd) apart
const MIN_UNITS: u64 = 1_000_000;       // 1 USDC of payout
const SLOT_LAG_SECS: i64 = 30;          // a slot's update must be published within 30 s after the slot time
const SETTLE_GRACE_SECS: i64 = 90;      // with slots still empty, wait this long after expiry before settling
const PAIR_SKEW_SECS: i64 = 5;
const FAUCET_AMOUNT: u64 = 1_000_000_000; // 1,000 test USDC
const FAUCET_COOLDOWN_SECS: i64 = 6 * 3600;
const WRITE_CHUNK: usize = 100;          // table points per write_kernel call
const POOLED: [u8; 8] = *b"POOLED\0\0";

fn market_seeds<'a>(id: &'a [u8; 8], bump: &'a [u8; 1]) -> [&'a [u8]; 3] { [b"market", id, bump] }

#[program]
pub mod wickless {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, keeper: Pubkey, base_fee_bps: u16, surcharge_max_bps: u16,
                      max_age_secs: u32, max_conf_bps: u32, void_grace_secs: u32, claim_deadline_secs: u32) -> Result<()> {
        // Only the program's upgrade authority may initialise it, so nobody can front-run the deployer and become admin.
        require!(ctx.accounts.program_data.upgrade_authority_address == Some(ctx.accounts.admin.key()), WickError::Unauthorized);
        require!(base_fee_bps <= 1000 && surcharge_max_bps <= 1000 && max_age_secs >= 5 && max_age_secs <= 3600
            && max_conf_bps >= 1 && max_conf_bps <= 500 && void_grace_secs >= 30 && claim_deadline_secs >= 60, WickError::BadParams);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key(); c.keeper = keeper; c.usdc_mint = ctx.accounts.usdc_mint.key();
        c.base_fee_bps = base_fee_bps; c.surcharge_max_bps = surcharge_max_bps; c.paused = false;
        c.bump = ctx.bumps.config; c.mint_auth_bump = ctx.bumps.mint_authority; c.next_market_id = 0;
        c.inv_k_bps = 0; c.max_age_secs = max_age_secs; c.max_conf_bps = max_conf_bps; c.void_grace_secs = void_grace_secs; c.claim_deadline_secs = claim_deadline_secs;
        Ok(())
    }

    /// Tune the fee schedule (admin only, within fixed bounds). Markets read these when a position opens.
    pub fn set_fees(ctx: Context<AdminOnly>, base_fee_bps: u16, surcharge_max_bps: u16, inv_k_bps: u32) -> Result<()> {
        require!(base_fee_bps <= 1000 && surcharge_max_bps <= 1000 && inv_k_bps <= 5000, WickError::BadParams);
        let c = &mut ctx.accounts.config;
        c.base_fee_bps = base_fee_bps; c.surcharge_max_bps = surcharge_max_bps; c.inv_k_bps = inv_k_bps;
        Ok(())
    }

    pub fn set_paused(ctx: Context<AdminOnly>, paused: bool) -> Result<()> { ctx.accounts.config.paused = paused; Ok(()) }

    /// Replace the keeper key (admin only). The keeper can only open markets inside the epoch's volatility bounds and call the open cranks, so it can be a hot key.
    pub fn set_keeper(ctx: Context<AdminOnly>, keeper: Pubkey) -> Result<()> { ctx.accounts.config.keeper = keeper; Ok(()) }

    /// Hand the admin role to another key. Both the current and the new admin must sign, so the role cannot be sent to a key nobody controls.
    pub fn transfer_admin(ctx: Context<TransferAdmin>) -> Result<()> { ctx.accounts.config.admin = ctx.accounts.new_admin.key(); Ok(()) }

    /// Devnet only: mint test USDC to the caller, once per cooldown.
    pub fn faucet(ctx: Context<Faucet>) -> Result<()> {
        require!(cfg!(feature = "devnet-tools"), WickError::DevnetOnly);
        let now = Clock::get()?.unix_timestamp;
        let f = &mut ctx.accounts.faucet_state;
        require!(now - f.last_claim >= FAUCET_COOLDOWN_SECS, WickError::FaucetCooldown);
        f.last_claim = now;
        let bump = [ctx.accounts.config.mint_auth_bump];
        let seeds: &[&[u8]] = &[b"mint_auth", &bump];
        token::mint_to(CpiContext::new_with_signer(ctx.accounts.token_program.key(),
            MintTo { mint: ctx.accounts.usdc_mint.to_account_info(), to: ctx.accounts.user_usdc.to_account_info(), authority: ctx.accounts.mint_authority.to_account_info() }, &[seeds]), FAUCET_AMOUNT)
    }

    /// Start a pricing table. The client creates the account (program-owned, 8 + size_of::<Kernel>() bytes, zeroed) in the same transaction.
    pub fn init_kernel(ctx: Context<InitKernel>, asset: [u8; 8], horizon_hours: u32) -> Result<()> {
        require!(horizon_hours >= 1 && horizon_hours <= 24 * 30, WickError::BadParams);
        let mut k = ctx.accounts.kernel.load_init()?;
        k.asset = asset; k.horizon_hours = horizon_hours; k.written = 0; k.finalised = 0;
        Ok(())
    }

    /// Append points to a pricing table, in order. Anyone can read the result; only the admin can write, and only before it is finalised.
    pub fn write_kernel(ctx: Context<WriteKernel>, offset: u32, values: Vec<i64>) -> Result<()> {
        let mut k = ctx.accounts.kernel.load_mut()?;
        require!(k.finalised == 0, WickError::KernelFinal);
        require!(offset == k.written && !values.is_empty() && values.len() <= WRITE_CHUNK && offset as usize + values.len() <= KERNEL_LEN, WickError::BadParams);
        let o = offset as usize;
        k.table[o..o + values.len()].copy_from_slice(&values);
        k.written += values.len() as u32;
        Ok(())
    }

    /// Check the table is a valid loss function and freeze it for good. Fit statistics are recorded for anyone who wants to audit it.
    pub fn finalize_kernel(ctx: Context<WriteKernel>, samples: u64, std_milli: u32, kurt_milli: u32, fit_ts: i64) -> Result<()> {
        let mut k = ctx.accounts.kernel.load_mut()?;
        require!(k.finalised == 0, WickError::KernelFinal);
        require!(k.written as usize == KERNEL_LEN, WickError::KernelNotFinal);
        require!(validate_kernel(&k.table), WickError::KernelInvalid);
        k.samples = samples; k.std_milli = std_milli; k.kurt_milli = kurt_milli; k.fit_ts = fit_ts; k.finalised = 1;
        Ok(())
    }

    /// Start a calibrator: a histogram of settled outcomes for one asset and horizon, from which fresh pricing tables are built.
    pub fn init_calibrator(ctx: Context<InitCalibrator>, asset: [u8; 8], horizon_hours: u32, decay_ppm: u32, anchor_ppm: u32) -> Result<()> {
        require!(horizon_hours >= 1 && horizon_hours <= 24 * 30 && decay_ppm >= 900_000 && decay_ppm < 1_000_000 && anchor_ppm <= 900_000, WickError::BadParams);
        let mut c = ctx.accounts.calibrator.load_init()?;
        c.asset = asset; c.horizon_hours = horizon_hours; c.decay_ppm = decay_ppm; c.anchor_ppm = anchor_ppm; c.state = 0;
        Ok(())
    }

    /// Seed the calibrator with its history (admin only, before it goes live). `which`: 0 = the fixed prior, 1 = the online bins.
    pub fn write_calibrator(ctx: Context<WriteCalibrator>, which: u8, offset: u32, values: Vec<u64>) -> Result<()> {
        let mut c = ctx.accounts.calibrator.load_mut()?;
        require!(c.state == 0, WickError::CalibratorLive);
        require!(which <= 1 && !values.is_empty() && values.len() <= WRITE_CHUNK && offset as usize + values.len() <= BINS && values.iter().all(|v| *v < (1u64 << 40)), WickError::BadParams);
        let o = offset as usize;
        if which == 0 { c.prior[o..o + values.len()].copy_from_slice(&values); } else { c.bins[o..o + values.len()].copy_from_slice(&values); }
        Ok(())
    }

    pub fn start_calibrator(ctx: Context<WriteCalibrator>) -> Result<()> {
        let mut c = ctx.accounts.calibrator.load_mut()?;
        require!(c.state == 0, WickError::CalibratorLive);
        require!(c.prior.iter().sum::<u64>() > 0 && c.bins.iter().sum::<u64>() > 0, WickError::BadParams);
        c.state = 1; Ok(())
    }

    /// Anyone may add a settled market's outcome to its calibrator, once. The outcome is the settlement move divided by the volatility the market used.
    pub fn record_outcome(ctx: Context<RecordOutcome>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let mut c = ctx.accounts.calibrator.load_mut()?; let mut m = ctx.accounts.market.load_mut()?; let k = ctx.accounts.kernel.load()?;
        require!(c.state == 1, WickError::CalibratorNotLive);
        require!(m.state == STATE_SETTLED, WickError::NotSettled);
        require!(m.outcome_recorded == 0, WickError::OutcomeRecorded);
        require!(ctx.accounts.kernel.key() == m.kernel && k.asset == c.asset && k.horizon_hours == c.horizon_hours, WickError::KernelMismatch);
        let b = outcome_bin(standardised_outcome(m.settlement_price, m.ref_price, m.sigma));
        let decay = c.decay_ppm as u64;
        for i in 0..BINS { c.bins[i] = c.bins[i] * decay / 1_000_000; }
        c.bins[b] += OUTCOME_WEIGHT; c.total_updates += 1; c.last_ts = now; m.outcome_recorded = 1;
        Ok(())
    }

    /// Build a new frozen pricing table from the calibrator into an empty kernel account. New markets can use it; markets already open keep theirs.
    pub fn rebuild_kernel(ctx: Context<RebuildKernel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &ctx.accounts.config; let who = ctx.accounts.authority.key();
        require!(who == cfg.admin || who == cfg.keeper, WickError::Unauthorized);
        let mut c = ctx.accounts.calibrator.load_mut()?; let mut k = ctx.accounts.kernel.load_init()?;
        require!(c.state == 1, WickError::CalibratorNotLive);
        require!(now - c.last_rebuild >= 3600, WickError::TooSoon);
        let std_milli = rebuild_table(&c.prior, &c.bins, c.anchor_ppm, &mut k.table).ok_or(WickError::BadParams)?;
        require!(validate_kernel(&k.table), WickError::KernelInvalid);
        k.samples = c.total_updates; k.fit_ts = now; k.std_milli = std_milli; k.kurt_milli = 0; k.horizon_hours = c.horizon_hours; k.written = KERNEL_LEN as u32;
        k.asset = c.asset; k.finalised = 1; k.source = ctx.accounts.calibrator.key().to_bytes(); c.last_rebuild = now;
        Ok(())
    }

    /// Define or update an asset: its feeds and, for each epoch, the pricing table and every limit a market must respect.
    /// Markets copy these values when created, so an update never changes a market that already exists.
    pub fn set_asset(ctx: Context<SetAsset>, symbol: [u8; 8], kind: u8, feed_id_a: [u8; 32], feed_id_b: [u8; 32], epochs: [EpochCfg; 4]) -> Result<()> {
        require!(kind <= 1 && feed_id_a != [0u8; 32] && (kind == 0 || feed_id_b != [0u8; 32]), WickError::BadParams);
        for e in epochs.iter().filter(|e| e.enabled) {
            require!(e.horizon_hours >= 1 && e.duration_secs > 0 && e.entry_secs > 0 && (e.entry_secs as u64) * 4 <= (e.duration_secs as u64) * 3
                && e.n_slots >= 1 && (e.n_slots as usize) <= MAX_SAMPLES && e.min_samples >= 1 && e.min_samples <= e.n_slots
                && e.settle_window_secs >= 10 * e.n_slots as u32 && e.settle_window_secs <= e.duration_secs
                && e.long_adj_bps >= -200 && e.long_adj_bps <= 1000 && e.short_adj_bps >= -200 && e.short_adj_bps <= 1000
                && e.sigma_min > 0 && e.sigma_min <= e.sigma_max && (e.sigma_max as i128) < SC / 2 && e.smax > 0, WickError::BadParams);
            // entries must close before the first settlement slot opens, or a trader could act on prices already in the average
            // (skipped in local-validator regression builds, whose epochs are minutes long and overlap on purpose)
            #[cfg(not(feature = "relaxed-slots"))]
            require!(e.entry_secs as u64 + e.settle_window_secs as u64 <= e.duration_secs as u64, WickError::BadParams);
        }
        let a = &mut ctx.accounts.asset;
        a.symbol = symbol; a.kind = kind; a.bump = ctx.bumps.asset; a.feed_id_a = feed_id_a; a.feed_id_b = feed_id_b; a.epochs = epochs;
        Ok(())
    }

    /// Open a market for one epoch of an asset. The keeper chooses only the volatility, and only inside the epoch's bounds.
    /// Devnet only: the admin mints test USDC to fund market vaults. The test mint has no value and belongs to this program.
    pub fn admin_mint(ctx: Context<AdminMint>, amount: u64) -> Result<()> {
        require!(cfg!(feature = "devnet-tools"), WickError::DevnetOnly);
        require!(amount > 0 && amount <= 1_000_000_000_000, WickError::BadParams);   // at most 1,000,000 test USDC per call
        let bump = [ctx.accounts.config.mint_auth_bump];
        let seeds: &[&[u8]] = &[b"mint_auth", &bump];
        token::mint_to(CpiContext::new_with_signer(ctx.accounts.token_program.key(),
            MintTo { mint: ctx.accounts.usdc_mint.to_account_info(), to: ctx.accounts.admin_usdc.to_account_info(), authority: ctx.accounts.mint_authority.to_account_info() }, &[seeds]), amount)
    }

    pub fn create_market(ctx: Context<CreateMarket>, epoch_idx: u8, sigma: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &mut ctx.accounts.config;
        let who = ctx.accounts.authority.key();
        require!(who == cfg.admin || who == cfg.keeper, WickError::Unauthorized);
        require!(!cfg.paused, WickError::Paused);
        let asset = &ctx.accounts.asset;
        require!((epoch_idx as usize) < asset.epochs.len(), WickError::BadParams);
        let e = asset.epochs[epoch_idx as usize];
        require!(e.enabled, WickError::EpochDisabled);
        require!(sigma >= e.sigma_min && sigma <= e.sigma_max, WickError::SigmaOutOfBounds);
        {
            let k = ctx.accounts.kernel.load()?;
            require!(ctx.accounts.kernel.key() == e.kernel, WickError::KernelMismatch);
            require!(k.finalised == 1, WickError::KernelNotFinal);
            require!(k.horizon_hours == e.horizon_hours && (k.asset == asset.symbol || k.asset == POOLED), WickError::KernelMismatch);
        }
        let max_age = cfg.max_age_secs as i64;
        let conf_bps = cfg.max_conf_bps as u128;
        let pa = oracle::read_price(&ctx.accounts.price_a.to_account_info(), &asset.feed_id_a, now, max_age, conf_bps)?;
        let spot = if asset.kind == 1 {
            let pb = oracle::read_price(&ctx.accounts.price_b.to_account_info(), &asset.feed_id_b, now, max_age, conf_bps)?;
            oracle::ratio(&pa, &pb, PAIR_SKEW_SECS)?
        } else { pa };
        // grid spans +/- 4 sd of the horizon return around the opening price, never below 5% of it
        let half = (spot.price as u128) * (sigma as u128) * 4 / SC as u128;
        let lo = (spot.price as u128).saturating_sub(half).max(spot.price as u128 / 20);
        let hi = spot.price as u128 + half;
        let mut m = ctx.accounts.market.load_init()?;
        m.id = cfg.next_market_id;
        m.open_ts = now; m.entry_close_ts = now + e.entry_secs as i64; m.expiry_ts = now + e.duration_secs as i64;
        m.ref_price = spot.price; m.sigma = sigma; m.grid_lo = lo as u64; m.grid_hi = hi as u64; m.smax = e.smax;
        m.feed_id_a = asset.feed_id_a; m.feed_id_b = asset.feed_id_b; m.kernel = ctx.accounts.kernel.key(); m.kind = asset.kind;
        m.settle_window_secs = e.settle_window_secs; m.min_samples = e.min_samples; m.n_slots = e.n_slots;
        m.long_adj_bps = e.long_adj_bps; m.short_adj_bps = e.short_adj_bps;
        m.void_grace_secs = cfg.void_grace_secs; m.max_conf_bps = cfg.max_conf_bps; m.claim_deadline_secs = cfg.claim_deadline_secs; m.max_age_secs = cfg.max_age_secs;
        m.state = STATE_OPEN; m.bump = ctx.bumps.market;
        cfg.next_market_id += 1;
        Ok(())
    }

    /// Put test USDC into a market's vault so it can take positions (admin only).
    pub fn seed_vault(ctx: Context<SeedVault>, amount: u64) -> Result<()> {
        require!(ctx.accounts.funding.data_is_empty(), WickError::PoolFunded);
        token::transfer(CpiContext::new(ctx.accounts.token_program.key(), Transfer {
            from: ctx.accounts.admin_usdc.to_account_info(), to: ctx.accounts.vault.to_account_info(), authority: ctx.accounts.admin.to_account_info() }), amount)
    }

    pub fn open_position(ctx: Context<OpenPosition>, nonce: u64, ia: u8, ib: u8, units: u64, short: bool, max_cost: u64) -> Result<()> {
        require!(ia < ib && (ib as usize) <= INTERVALS && ib - ia >= MIN_WIDTH, WickError::BadRange);
        open_inner(ctx, nonce, Spec::Range(ia, ib), units, short, max_cost)
    }

    /// A position with any payoff shape on the 65-node grid: g[k] / 255 of the units if the price settles at node k, linear between nodes.
    pub fn open_shape_position(ctx: Context<OpenPosition>, nonce: u64, shape: [u8; GRID], units: u64, short: bool, max_cost: u64) -> Result<()> {
        let (mx, mn) = (shape.iter().copied().max().unwrap_or(0), shape.iter().copied().min().unwrap_or(0));
        require!(mx >= 128 && mx - mn >= 64, WickError::BadShape);
        open_inner(ctx, nonce, Spec::Shape(shape), units, short, max_cost)
    }

    /// Quote a range position without opening it: the exact premium, fee and worst case the program would charge right now. Run it with simulateTransaction.
    pub fn quote_range(ctx: Context<QuoteAccounts>, ia: u8, ib: u8, units: u64, short: bool) -> Result<()> {
        require!(ia < ib && (ib as usize) <= INTERVALS && ib - ia >= MIN_WIDTH, WickError::BadRange);
        quote_inner(ctx, Spec::Range(ia, ib), units, short)
    }

    /// Quote a shape position without opening it.
    pub fn quote_shape(ctx: Context<QuoteAccounts>, shape: [u8; GRID], units: u64, short: bool) -> Result<()> {
        let (mx, mn) = (shape.iter().copied().max().unwrap_or(0), shape.iter().copied().min().unwrap_or(0));
        require!(mx >= 128 && mx - mn >= 64, WickError::BadShape);
        quote_inner(ctx, Spec::Shape(shape), units, short)
    }

    /// Anyone may fill settlement slot `slot` with the first Pyth update published at or after the slot time. The proof (publish time at
    /// or after the slot, previous update before it) leaves no choice of price, so nobody can cherry-pick a favourable sample.
    pub fn record_sample(ctx: Context<Sample>, slot: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let mut m = ctx.accounts.market.load_mut()?;
        require!(m.state == STATE_OPEN, WickError::AlreadyFinal);
        require!(slot < m.n_slots && m.slot_mask & (1 << slot) == 0, WickError::BadSample);
        let t_j = slot_time(m.expiry_ts, m.settle_window_secs as i64, m.n_slots as i64, slot as i64);
        require!(now >= t_j, WickError::BadSample);
        let conf_bps = m.max_conf_bps as u128;
        let one = |ai: &AccountInfo, feed: &[u8; 32]| -> Result<oracle::PriceRead> {
            let u = oracle::read_update(ai, feed)?;
            #[cfg(not(feature = "relaxed-slots"))]
            require!(oracle::is_first_update_at(&u, t_j, SLOT_LAG_SECS), WickError::BadSample);
            // local-validator builds only: static cloned accounts cannot satisfy the first-update proof, so accept any update in the window
            #[cfg(feature = "relaxed-slots")]
            require!(u.publish_time <= m.expiry_ts, WickError::BadSample);
            oracle::check(&u, u.publish_time, 1, conf_bps)
        };
        let pa = one(&ctx.accounts.price_a.to_account_info(), &m.feed_id_a)?;
        let sample = if m.kind == 1 { let pb = one(&ctx.accounts.price_b.to_account_info(), &m.feed_id_b)?; oracle::ratio(&pa, &pb, PAIR_SKEW_SECS)? } else { pa };
        let s = slot as usize;
        m.sample_prices[s] = sample.price; m.sample_ts[s] = sample.publish_time; m.slot_mask |= 1 << slot; m.n_samples = m.slot_mask.count_ones() as u8;
        Ok(())
    }

    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let mut m = ctx.accounts.market.load_mut()?;
        require!(m.state == STATE_OPEN, WickError::AlreadyFinal);
        require!(now >= m.expiry_ts, WickError::NotExpired);
        require!(m.n_samples >= m.min_samples, WickError::NotEnoughSamples);
        let full = m.slot_mask.count_ones() as u8 == m.n_slots;
        require!(full || now >= m.expiry_ts + SETTLE_GRACE_SECS, WickError::NotEnoughSamples); // give the keeper time to fill the remaining slots
        m.settlement_price = settle_price(&m.sample_prices, m.slot_mask).ok_or(WickError::NotEnoughSamples)?;
        m.owed = owed_at(&m.liab, m.grid_lo, m.grid_hi, m.settlement_price);
        m.state = STATE_SETTLED;
        emit_cpi!(MarketSettled { market: ctx.accounts.market.key(), price: m.settlement_price, owed: m.owed, samples: m.n_samples });
        Ok(())
    }

    /// No valid price average within the grace period: void the market so everyone can reclaim their premium.
    pub fn void_market(ctx: Context<Settle>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let mut m = ctx.accounts.market.load_mut()?;
        require!(m.state == STATE_OPEN && now >= m.expiry_ts + m.void_grace_secs as i64 && m.n_samples < m.min_samples, WickError::NotExpired);
        m.state = STATE_VOID;
        Ok(())
    }

    /// Pay a settled or voided position to its owner and close the position account in the same instruction. Needs no signature: the payout can only go to the owner.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let pos = &mut ctx.accounts.position;
        require!(!pos.claimed, WickError::AlreadyClaimed);
        let now = Clock::get()?.unix_timestamp;
        let mut m = ctx.accounts.market.load_mut()?;
        require!(now < m.expiry_ts + m.claim_deadline_secs as i64, WickError::ClaimExpired);
        let amount = match m.state {
            STATE_SETTLED => if pos.kind == 1 { shape_payout(m.grid_lo, m.grid_hi, &pos.shape, pos.units, pos.short, m.settlement_price) } else { payout(m.grid_lo, m.grid_hi, pos.ia, pos.ib, pos.units, pos.short, m.settlement_price) },
            STATE_VOID => pos.premium,
            _ => return err!(WickError::NotSettled),
        };
        if m.state == STATE_SETTLED { m.claimed_total += amount; } else { m.refunded_total += amount; }
        let (id_bytes, bump) = (m.id.to_le_bytes(), [m.bump]);
        drop(m);
        pos.claimed = true;
        if amount > 0 {
            let seeds = market_seeds(&id_bytes, &bump);
            token::transfer(CpiContext::new_with_signer(ctx.accounts.token_program.key(), Transfer {
                from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.user_usdc.to_account_info(), authority: ctx.accounts.market.to_account_info() }, &[&seeds]), amount)?;
        }
        Ok(())
    }

    /// Close a position account and return its rent to the owner. Allowed once the position is claimed, once the market's claim period has ended
    /// (an unclaimed position can no longer be paid), or when the market account no longer exists.
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        if !ctx.accounts.position.claimed {
            let mi = ctx.accounts.market.to_account_info();
            if *mi.owner == crate::ID && !mi.data_is_empty() {
                let now = Clock::get()?.unix_timestamp;
                let data = mi.try_borrow_data()?;
                let m: Market = bytemuck::pod_read_unaligned(&data[8..8 + core::mem::size_of::<Market>()]);
                require!(now >= m.expiry_ts + m.claim_deadline_secs as i64, WickError::NotSettled);
            }
        }
        Ok(())
    }

    /// After settlement or a void the admin may take whatever the vault holds above the amounts still owed to claimants.
    /// Once the claim period has ended, the admin may take the whole vault.
    pub fn sweep_surplus(ctx: Context<Sweep>) -> Result<()> {
        require!(ctx.accounts.funding.data_is_empty(), WickError::PoolFunded);
        let now = Clock::get()?.unix_timestamp;
        let m = ctx.accounts.market.load()?;
        require!(m.state == STATE_SETTLED || m.state == STATE_VOID, WickError::NotSettled);
        let unclaimed = if m.state == STATE_SETTLED { m.owed.saturating_sub(m.claimed_total) } else { m.premium_total.saturating_sub(m.refunded_total) };
        let amount = pool::releasable(ctx.accounts.vault.amount, unclaimed, now >= m.expiry_ts + m.claim_deadline_secs as i64);
        let (id_bytes, bump) = (m.id.to_le_bytes(), [m.bump]);
        drop(m);
        if amount > 0 {
            let seeds = market_seeds(&id_bytes, &bump);
            token::transfer(CpiContext::new_with_signer(ctx.accounts.token_program.key(), Transfer {
                from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.admin_usdc.to_account_info(), authority: ctx.accounts.market.to_account_info() }, &[&seeds]), amount)?;
        }
        Ok(())
    }

    /// Anyone can call this at any time: it fails unless the vault covers the worst case while open, or everything still owed once final.
    pub fn check_solvency(ctx: Context<CheckSolvency>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = ctx.accounts.market.load()?;
        let held = ctx.accounts.vault.amount;
        let required = match m.state {
            STATE_OPEN => m.liab.iter().copied().max().unwrap_or(0),
            _ if now >= m.expiry_ts + m.claim_deadline_secs as i64 => 0, // claims are closed
            STATE_SETTLED => m.owed.saturating_sub(m.claimed_total),
            _ => m.premium_total.saturating_sub(m.refunded_total),
        };
        emit!(Solvency { market: ctx.accounts.market.key(), state: m.state, held, required });
        require!(held >= required, WickError::Insolvent);
        Ok(())
    }

    // ------------------------------------------------------------------ treasury pool (curated, allowlisted liquidity providers)

    /// Create the pool and its USDC account. One pool per program.
    pub fn pool_init(ctx: Context<PoolInit>, max_market_bps: u16, max_deployed_bps: u16, min_deposit: u64) -> Result<()> {
        require!(max_market_bps > 0 && max_market_bps <= max_deployed_bps && max_deployed_bps <= 10_000 && min_deposit > 0, WickError::BadParams);
        let p = &mut ctx.accounts.pool;
        p.total_shares = 0; p.deployed = 0; p.realised_pnl = 0; p.fundings_closed = 0; p.paused = false;
        p.min_deposit = min_deposit; p.max_market_bps = max_market_bps; p.max_deployed_bps = max_deployed_bps;
        p.bump = ctx.bumps.pool; p.vault_bump = ctx.bumps.pool_vault;
        Ok(())
    }

    /// Change the limits (they apply to future fundings) or pause deposits and fundings.
    pub fn pool_set_params(ctx: Context<PoolParams>, max_market_bps: u16, max_deployed_bps: u16, min_deposit: u64, paused: bool) -> Result<()> {
        require!(max_market_bps > 0 && max_market_bps <= max_deployed_bps && max_deployed_bps <= 10_000 && min_deposit > 0, WickError::BadParams);
        let p = &mut ctx.accounts.pool;
        p.max_market_bps = max_market_bps; p.max_deployed_bps = max_deployed_bps; p.min_deposit = min_deposit; p.paused = paused;
        Ok(())
    }

    /// Allow a wallet to provide liquidity up to a ceiling, or switch it off. A wallet switched off can still withdraw.
    pub fn lp_permit_set(ctx: Context<LpPermitSet>, wallet: Pubkey, active: bool, max_deposit: u64) -> Result<()> {
        let permit = &mut ctx.accounts.permit;
        permit.wallet = wallet; permit.active = active; permit.max_deposit = max_deposit; permit.bump = ctx.bumps.permit;
        Ok(())
    }

    /// Put USDC into the pool for shares at the current net asset value. Only while nothing is deployed, and only for allowlisted wallets.
    pub fn pool_deposit(ctx: Context<PoolDeposit>, amount: u64) -> Result<()> {
        require!(!ctx.accounts.pool.paused && !ctx.accounts.config.paused, WickError::PoolPaused);
        require!(ctx.accounts.permit.active, WickError::NotPermitted);
        require!(ctx.accounts.pool.deployed == 0, WickError::PoolLocked);
        require!(amount >= ctx.accounts.pool.min_deposit, WickError::BelowMinimum);
        let nav = ctx.accounts.pool_vault.amount;
        let shares = pool::shares_for_deposit(amount, ctx.accounts.pool.total_shares, nav).ok_or(WickError::BelowMinimum)?;
        let lp = &mut ctx.accounts.lp_position;
        if lp.wallet == Pubkey::default() { lp.wallet = ctx.accounts.lp.key(); lp.bump = ctx.bumps.lp_position; }
        let basis = lp.cost_basis.checked_add(amount).ok_or(WickError::Overflow)?;
        require!(basis <= ctx.accounts.permit.max_deposit, WickError::DepositCap);
        lp.shares = lp.shares.checked_add(shares).ok_or(WickError::Overflow)?; lp.cost_basis = basis;
        let pool = &mut ctx.accounts.pool;
        pool.total_shares = pool.total_shares.checked_add(shares).ok_or(WickError::Overflow)?;
        token::transfer(CpiContext::new(ctx.accounts.token_program.key(), Transfer {
            from: ctx.accounts.lp_usdc.to_account_info(), to: ctx.accounts.pool_vault.to_account_info(), authority: ctx.accounts.lp.to_account_info() }), amount)?;
        emit_cpi!(PoolDeposited { lp: ctx.accounts.lp.key(), amount, shares, nav_before: nav });
        Ok(())
    }

    /// Burn shares for USDC at the current net asset value. Only while nothing is deployed. Never needs the allowlist, so funds cannot be trapped.
    pub fn pool_withdraw(ctx: Context<PoolWithdraw>, shares: u64) -> Result<()> {
        require!(ctx.accounts.pool.deployed == 0, WickError::PoolLocked);
        require!(shares > 0 && shares <= ctx.accounts.lp_position.shares, WickError::InsufficientShares);
        let nav = ctx.accounts.pool_vault.amount;
        let amount = pool::value_of_shares(shares, ctx.accounts.pool.total_shares, nav).ok_or(WickError::Overflow)?;
        let lp = &mut ctx.accounts.lp_position;
        lp.cost_basis = pool::basis_after_withdraw(lp.cost_basis, shares, lp.shares);
        lp.shares -= shares;
        let pool = &mut ctx.accounts.pool;
        pool.total_shares -= shares;
        let bump = [pool.bump];
        let seeds = pool_seeds(&bump);
        token::transfer(CpiContext::new_with_signer(ctx.accounts.token_program.key(), Transfer {
            from: ctx.accounts.pool_vault.to_account_info(), to: ctx.accounts.lp_usdc.to_account_info(), authority: ctx.accounts.pool.to_account_info() }, &[&seeds]), amount)?;
        emit_cpi!(PoolWithdrawn { lp: ctx.accounts.lp.key(), shares, amount, nav_before: nav });
        Ok(())
    }

    /// Fund an open market's vault from the pool, within the pool's limits. The keeper (or admin) chooses the market and amount; the money can only go to a market vault.
    pub fn pool_fund_market(ctx: Context<PoolFundMarket>, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(!ctx.accounts.pool.paused && !ctx.accounts.config.paused, WickError::PoolPaused);
        let expiry = { let m = ctx.accounts.market.load()?; require!(m.state == STATE_OPEN && now < m.entry_close_ts, WickError::NotOpen); m.expiry_ts };
        {
            let si = ctx.accounts.schedule.to_account_info();
            if !si.data_is_empty() {
                require!(*si.owner == crate::ID, WickError::BadParams);
                let d = si.try_borrow_data()?;
                let sch = PoolSchedule::try_deserialize(&mut &d[..])?;
                require!(pool::funding_allowed(now, sch.anchor_ts, sch.period_secs as i64, sch.window_secs as i64, sch.close_buffer_secs as i64, expiry), WickError::OutsideFundingWindow);
            }
        }
        let f = &mut ctx.accounts.funding;
        if f.market == Pubkey::default() {
            require!(ctx.accounts.market_vault.amount == 0, WickError::VaultNotFresh);
            f.market = ctx.accounts.market.key(); f.bump = ctx.bumps.funding;
        }
        require!(!f.closed, WickError::AlreadyClosed);
        let (cash, deployed) = (ctx.accounts.pool_vault.amount, ctx.accounts.pool.deployed);
        require!(pool::funding_ok(amount, f.funded, cash, deployed, ctx.accounts.pool.max_market_bps, ctx.accounts.pool.max_deployed_bps), WickError::CapExceeded);
        f.funded += amount;
        let funded = f.funded;
        let pool = &mut ctx.accounts.pool;
        pool.deployed += amount;
        let bump = [pool.bump];
        let seeds = pool_seeds(&bump);
        token::transfer(CpiContext::new_with_signer(ctx.accounts.token_program.key(), Transfer {
            from: ctx.accounts.pool_vault.to_account_info(), to: ctx.accounts.market_vault.to_account_info(), authority: ctx.accounts.pool.to_account_info() }, &[&seeds]), amount)?;
        emit_cpi!(MarketFunded { market: ctx.accounts.market.key(), amount, funded, deployed: ctx.accounts.pool.deployed });
        Ok(())
    }

    /// Anyone, once a pool-funded market has settled or voided: move what the vault holds above the claimants' share back to the pool.
    /// After the claim period ends it moves the whole vault.
    pub fn pool_release(ctx: Context<PoolRelease>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = ctx.accounts.market.load()?;
        require!(m.state == STATE_SETTLED || m.state == STATE_VOID, WickError::NotFinal);
        let unclaimed = if m.state == STATE_SETTLED { m.owed.saturating_sub(m.claimed_total) } else { m.premium_total.saturating_sub(m.refunded_total) };
        let amount = pool::releasable(ctx.accounts.market_vault.amount, unclaimed, now >= m.expiry_ts + m.claim_deadline_secs as i64);
        let (id_bytes, bump) = (m.id.to_le_bytes(), [m.bump]);
        drop(m);
        if amount > 0 {
            let seeds = market_seeds(&id_bytes, &bump);
            token::transfer(CpiContext::new_with_signer(ctx.accounts.token_program.key(), Transfer {
                from: ctx.accounts.market_vault.to_account_info(), to: ctx.accounts.pool_vault.to_account_info(), authority: ctx.accounts.market.to_account_info() }, &[&seeds]), amount)?;
        }
        let f = &mut ctx.accounts.funding;
        f.returned = f.returned.checked_add(amount).ok_or(WickError::Overflow)?;
        emit_cpi!(MarketReleased { market: ctx.accounts.market.key(), amount, returned: f.returned });
        Ok(())
    }

    /// Anyone, once the surplus has been released: record the result and take the funding off the pool's deployed total.
    /// What stays in the vault belongs to claimants. When nothing is deployed any more, deposits and withdrawals open.
    pub fn pool_close_funding(ctx: Context<PoolCloseFunding>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = ctx.accounts.market.load()?;
        require!(m.state == STATE_SETTLED || m.state == STATE_VOID, WickError::NotFinal);
        let unclaimed = if m.state == STATE_SETTLED { m.owed.saturating_sub(m.claimed_total) } else { m.premium_total.saturating_sub(m.refunded_total) };
        require!(pool::releasable(ctx.accounts.market_vault.amount, unclaimed, now >= m.expiry_ts + m.claim_deadline_secs as i64) == 0, WickError::NotReleased);
        drop(m);
        let f = &mut ctx.accounts.funding;
        require!(!f.closed, WickError::AlreadyClosed);
        f.closed = true;
        let pnl = i64::try_from(f.returned as i128 - f.funded as i128).map_err(|_| WickError::Overflow)?;
        let pool = &mut ctx.accounts.pool;
        pool.deployed = pool.deployed.checked_sub(f.funded).ok_or(WickError::Overflow)?;
        pool.realised_pnl = pool.realised_pnl.checked_add(pnl).ok_or(WickError::Overflow)?;
        pool.fundings_closed += 1;
        emit_cpi!(FundingClosed { market: ctx.accounts.market.key(), funded: f.funded, returned: f.returned, pnl, realised: pool.realised_pnl, deployed: pool.deployed });
        Ok(())
    }


    // ------------------------------------------------------------------ early exit, protocol parameters, pool schedule

    /// Sell a position back to the vault before expiry at its model price, less an exit fee and the price-latency charge. The vault must still cover the
    /// worst case of the book that remains after paying; if it cannot, the pool funding the market tops it up by the shortfall (within the pool's limits),
    /// so an exit is refused only when the pool cannot. Allowed from the open until the settlement window begins. The position account is closed.
    pub fn exit_position(ctx: Context<ExitPosition>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(!ctx.accounts.config.paused, WickError::Paused);
        let params = load_params(&ctx.accounts.params.to_account_info())?;
        require!(params.exit_enabled, WickError::ExitOff);
        let share = load_share(&ctx.accounts.treasury.to_account_info())?;
        let pos = &ctx.accounts.position;
        require!(!pos.claimed, WickError::AlreadyClaimed);
        let mut m = ctx.accounts.market.load_mut()?;
        require!(ctx.accounts.kernel.key() == m.kernel, WickError::KernelMismatch);
        require!(m.state == STATE_OPEN && now >= m.open_ts && now < m.expiry_ts - m.settle_window_secs as i64, WickError::ExitClosed);
        let spec = if pos.kind == 1 { Spec::Shape(pos.shape) } else { Spec::Range(pos.ia, pos.ib) };
        let sp = { let kern = ctx.accounts.kernel.load()?; price_side(&m, &kern, &ctx.accounts.price_a.to_account_info(), &ctx.accounts.price_b.to_account_info(), now, &spec, pos.short, eff_max_age(&m, &params))? };
        // value rounds down, charges round up: the vault never pays more than the model says
        let fair = (sp.p_side.max(0) as u128) * (pos.units as u128) / SC as u128;
        let fee_bps = if params.exit_fee_bps > 0 { params.exit_fee_bps as u128 } else { ctx.accounts.config.base_fee_bps as u128 };
        let fee = ceil_div(fair * fee_bps, 10_000);
        let lag = { let kern = ctx.accounts.kernel.load()?; lag_for(&m, &kern, &params, &spec, pos.units, &sp)? };
        let payout = u64::try_from(fair.saturating_sub(fee + lag)).map_err(|_| WickError::Overflow)?;
        require!(payout > 0, WickError::TooSmall);
        let cut = u64::try_from(fee * share as u128 / 10_000).map_err(|_| WickError::Overflow)?.min(payout);   // the protocol's share of the exit fee
        // the book that remains must be fully covered. Removing a position never raises the worst case, so no slope check is needed.
        let c = match &spec { Spec::Range(ia, ib) => Contribution::Range(Contrib::new(*ia, *ib, pos.units, pos.short)), Spec::Shape(g) => Contribution::Shape(ShapeContrib::new(g, pos.units, pos.short)) };
        let mut liab = m.liab;
        let mut worst = 0u64;
        for k in 0..GRID { liab[k] = liab[k].checked_sub(c.at(k)).ok_or(WickError::Overflow)?; if liab[k] > worst { worst = liab[k]; } }
        // If the vault cannot pay the exit and still cover that book, the pool tops the vault up by the shortfall, inside its own limits. An exit is
        // refused only when the pool cannot (a market the pool does not fund, a paused pool, or a limit reached).
        let need = worst as u128 + payout as u128 + cut as u128;
        let backstop = if (ctx.accounts.vault.amount as u128) < need {
            let shortfall = u64::try_from(need - ctx.accounts.vault.amount as u128).map_err(|_| WickError::Overflow)?;
            top_up_from_pool(&ctx.accounts.pool.to_account_info(), &ctx.accounts.pool_vault.to_account_info(), &ctx.accounts.funding.to_account_info(), &ctx.accounts.vault.to_account_info(), &ctx.accounts.token_program.to_account_info(), shortfall)?;
            shortfall
        } else { 0 };
        m.liab = liab;
        m.premium_total = m.premium_total.checked_sub(pos.premium).ok_or(WickError::Overflow)?;
        let (id_bytes, bump) = (m.id.to_le_bytes(), [m.bump]);
        drop(m);
        let seeds = market_seeds(&id_bytes, &bump);
        token::transfer(CpiContext::new_with_signer(ctx.accounts.token_program.key(), Transfer {
            from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.user_usdc.to_account_info(), authority: ctx.accounts.market.to_account_info() }, &[&seeds]), payout)?;
        if cut > 0 {
            token::transfer(CpiContext::new_with_signer(ctx.accounts.token_program.key(), Transfer {
                from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.treasury_vault.to_account_info(), authority: ctx.accounts.market.to_account_info() }, &[&seeds]), cut)?;
            record_collected(&ctx.accounts.treasury.to_account_info(), cut)?;
        }
        emit_cpi!(PositionExited { market: pos.market, owner: pos.owner, ia: pos.ia, ib: pos.ib, units: pos.units, short: pos.short, paid: payout, premium_paid: pos.premium,
            fee: u64::try_from(fee).map_err(|_| WickError::Overflow)?, lag: u64::try_from(lag).map_err(|_| WickError::Overflow)?, spot: sp.spot, protocol_fee: cut, backstop });
        Ok(())
    }

    /// Set the protocol parameters (admin). `oracle_max_age_secs` of 0 keeps each market's own limit; otherwise 5 to 120 seconds.
    pub fn set_protocol_params(ctx: Context<SetProtocolParams>, lag_k_bps: u32, oracle_max_age_secs: u32, exit_fee_bps: u16, exit_enabled: bool) -> Result<()> {
        require!(lag_k_bps <= 100_000 && exit_fee_bps <= 1_000, WickError::BadParams);
        require!(oracle_max_age_secs == 0 || (5..=120).contains(&oracle_max_age_secs), WickError::BadParams);
        let p = &mut ctx.accounts.params;
        p.lag_k_bps = lag_k_bps; p.oracle_max_age_secs = oracle_max_age_secs; p.exit_fee_bps = exit_fee_bps; p.exit_enabled = exit_enabled; p.bump = ctx.bumps.params;
        Ok(())
    }

    /// Set the pool's funding schedule (admin): a cycle of `period_secs` from `anchor_ts`, whose first `window_secs` are the withdrawal window.
    /// A period of 0 removes the schedule.
    pub fn pool_set_schedule(ctx: Context<PoolSetSchedule>, anchor_ts: i64, period_secs: u32, window_secs: u32, close_buffer_secs: u32) -> Result<()> {
        require!(period_secs == 0 || (window_secs > 0 && window_secs < period_secs && (window_secs as u64 + close_buffer_secs as u64) < period_secs as u64), WickError::BadParams);
        let s = &mut ctx.accounts.schedule;
        s.anchor_ts = anchor_ts; s.period_secs = period_secs; s.window_secs = window_secs; s.close_buffer_secs = close_buffer_secs; s.bump = ctx.bumps.schedule;
        Ok(())
    }


    // ------------------------------------------------------------------ protocol revenue

    /// Create the treasury and its token account (admin, once). `share_bps` is the protocol's share of each fee, at most 50%.
    pub fn treasury_init(ctx: Context<TreasuryInit>, share_bps: u16) -> Result<()> {
        require!(share_bps <= 5_000, WickError::BadParams);
        let t = &mut ctx.accounts.treasury;
        t.collected = 0; t.withdrawn = 0; t.share_bps = share_bps; t.bump = ctx.bumps.treasury; t.vault_bump = ctx.bumps.treasury_vault;
        Ok(())
    }

    /// Change the protocol's share of each fee (admin). It applies to positions opened and exits made from then on.
    pub fn treasury_set_share(ctx: Context<TreasurySetShare>, share_bps: u16) -> Result<()> {
        require!(share_bps <= 5_000, WickError::BadParams);
        ctx.accounts.treasury.share_bps = share_bps;
        Ok(())
    }

    /// Take collected fees out of the treasury (admin).
    pub fn treasury_withdraw(ctx: Context<TreasuryWithdraw>, amount: u64) -> Result<()> {
        require!(amount > 0 && amount <= ctx.accounts.treasury_vault.amount, WickError::BelowMinimum);
        let t = &mut ctx.accounts.treasury;
        t.withdrawn = t.withdrawn.checked_add(amount).ok_or(WickError::Overflow)?;
        let bump = [t.bump]; let seeds: [&[u8]; 2] = [b"treasury", &bump];
        token::transfer(CpiContext::new_with_signer(ctx.accounts.token_program.key(), Transfer {
            from: ctx.accounts.treasury_vault.to_account_info(), to: ctx.accounts.admin_usdc.to_account_info(), authority: ctx.accounts.treasury.to_account_info() }, &[&seeds]), amount)
    }

    /// Close a pricing table no epoch uses and return its rent to the admin. Admin only. It never changes a table (a finalised table is frozen);
    /// it can only delete one, which stops new markets from using it and touches no existing position (settlement and claims do not read tables).
    pub fn close_kernel(_ctx: Context<CloseKernel>) -> Result<()> { Ok(()) }

    /// Close a finished market whose vault is empty and return the rent of the market and its vault to the admin.
    pub fn close_market(ctx: Context<CloseMarket>) -> Result<()> {
        let m = ctx.accounts.market.load()?;
        require!(m.state != STATE_OPEN, WickError::NotSettled);
        require!(ctx.accounts.vault.amount == 0, WickError::VaultNotEmpty);
        let (id_bytes, bump) = (m.id.to_le_bytes(), [m.bump]);
        drop(m);
        let seeds = market_seeds(&id_bytes, &bump);
        token::close_account(CpiContext::new_with_signer(ctx.accounts.token_program.key(), token::CloseAccount {
            account: ctx.accounts.vault.to_account_info(), destination: ctx.accounts.admin.to_account_info(), authority: ctx.accounts.market.to_account_info() }, &[&seeds]))
    }
}


fn quote_inner(ctx: Context<QuoteAccounts>, spec: Spec, units: u64, short: bool) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let m = ctx.accounts.market.load()?;
    require!(ctx.accounts.kernel.key() == m.kernel, WickError::KernelMismatch);
    let kern = ctx.accounts.kernel.load()?;
    let params = load_params(&ctx.accounts.params.to_account_info())?;
    let share = load_share(&ctx.accounts.treasury.to_account_info())?;
    let ev = evaluate(&m, &kern, &ctx.accounts.config, &params, share, ctx.accounts.vault.amount as u128, &ctx.accounts.price_a.to_account_info(), &ctx.accounts.price_b.to_account_info(), now, &spec, units, short)?;
    let u = |x: u128| u64::try_from(x).map_err(|_| WickError::Overflow);
    emit!(Quoted { market: ctx.accounts.market.key(), units, premium: u(ev.premium)?, fair: u(ev.fair)?, fee_bps: ev.fee_bps as u64, worst: ev.worst, spot: ev.spot, price_side: ev.p_side as u64, lag: u(ev.lag)? });
    Ok(())
}


/// Move `shortfall` from the pool into a market's vault, if the pool funds this market and its limits allow. Used only by `exit_position`.
fn top_up_from_pool<'info>(pool_ai: &AccountInfo<'info>, pool_vault_ai: &AccountInfo<'info>, funding_ai: &AccountInfo<'info>, market_vault: &AccountInfo<'info>, token_program: &AccountInfo<'info>, shortfall: u64) -> Result<()> {
    require!(!funding_ai.data_is_empty() && *funding_ai.owner == crate::ID && !pool_ai.data_is_empty() && *pool_ai.owner == crate::ID, WickError::ExitLiquidity);
    let bump = {
        let mut fd = funding_ai.try_borrow_mut_data()?; let mut pd = pool_ai.try_borrow_mut_data()?; let vd = pool_vault_ai.try_borrow_data()?;
        let mut f = Funding::try_deserialize(&mut &fd[..])?; let mut p = Pool::try_deserialize(&mut &pd[..])?;
        let cash = TokenAccount::try_deserialize(&mut &vd[..])?.amount;
        require!(!f.closed && !p.paused && pool::funding_ok(shortfall, f.funded, cash, p.deployed, p.max_market_bps, p.max_deployed_bps), WickError::ExitLiquidity);
        f.funded += shortfall; p.deployed += shortfall;
        f.try_serialize(&mut &mut fd[..])?; p.try_serialize(&mut &mut pd[..])?;
        p.bump
    };
    let bump = [bump]; let seeds = pool_seeds(&bump);
    token::transfer(CpiContext::new_with_signer(token_program.key(), Transfer { from: pool_vault_ai.clone(), to: market_vault.clone(), authority: pool_ai.clone() }, &[&seeds]), shortfall)
}

enum Spec { Range(u8, u8), Shape([u8; GRID]) }

/// The result of pricing and admitting a position against a market's current state.
struct Eval { premium: u128, fair: u128, fee_bps: u128, lag: u128, cut: u128, worst: u64, spot: u64, p_side: i128 }

/// Price a position and check it can be admitted: live oracle read, pricing from the market's table, netted worst case, slope cap, fee. Used by opening a
/// position and by the quote views, so a quote can never disagree with what opening would charge.
fn load_params(ai: &AccountInfo) -> Result<Params> {
    if ai.data_is_empty() { return Ok(Params::defaults()); }
    require!(*ai.owner == crate::ID, WickError::BadParams);
    let d = ai.try_borrow_data()?;
    Params::try_deserialize(&mut &d[..])
}

/// The protocol's share of each fee, in basis points; zero until the treasury exists.
fn load_share(ai: &AccountInfo) -> Result<u16> {
    if ai.data_is_empty() { return Ok(0); }
    require!(*ai.owner == crate::ID, WickError::BadParams);
    let d = ai.try_borrow_data()?;
    Ok(Treasury::try_deserialize(&mut &d[..])?.share_bps)
}
/// Record a fee share paid into the treasury.
fn record_collected(ai: &AccountInfo, amount: u64) -> Result<()> {
    if amount == 0 { return Ok(()); }
    let mut d = ai.try_borrow_mut_data()?;
    let mut t = Treasury::try_deserialize(&mut &d[..])?;
    t.collected = t.collected.checked_add(amount).ok_or(WickError::Overflow)?;
    t.try_serialize(&mut &mut d[..])?;
    Ok(())
}

/// The freshness limit that applies to a trade or an exit: the market's own, tightened by the admin's parameter when one is set.
fn eff_max_age(m: &Market, p: &Params) -> i64 {
    let own = m.max_age_secs as i64;
    if p.oracle_max_age_secs > 0 { own.min(p.oracle_max_age_secs as i64) } else { own }
}

struct SidePrice { spot: u64, p_side: i128, sigma_eff: u64, s_price: u64 }

/// The model price (long side) of a position at a given spot, for a given horizon standard deviation in price units.
fn long_price(m: &Market, t: &[i64; 2049], spec: &Spec, spot: u64, s_price: u128) -> i128 {
    match spec {
        Spec::Range(ia, ib) => { let (a, b) = (node_price(m.grid_lo, m.grid_hi, *ia as usize), node_price(m.grid_lo, m.grid_hi, *ib as usize)); range_price(t, spot as i128, s_price as i128, a as i128, b as i128) }
        Spec::Shape(g) => shape_price(t, spot, s_price as u64, m.grid_lo, m.grid_hi, g),
    }
}

/// Live oracle read and the model price of one side of a position, per unit, scaled SC. The horizon is scaled by the time left and the volatility
/// is raised by the move so far (math::effective_sigma). Used by opening, quoting and exiting, so the three can never disagree.
fn price_side(m: &Market, kern: &Kernel, price_a: &AccountInfo, price_b: &AccountInfo, now: i64, spec: &Spec, short: bool, max_age: i64) -> Result<SidePrice> {
    let conf_bps = m.max_conf_bps as u128;
    let pa = oracle::read_price(price_a, &m.feed_id_a, now, max_age, conf_bps)?;
    let spot = if m.kind == 1 {
        let pb = oracle::read_price(price_b, &m.feed_id_b, now, max_age, conf_bps)?;
        oracle::ratio(&pa, &pb, PAIR_SKEW_SECS)?
    } else { pa };
    let rem_sc = ((m.expiry_ts - now) as u128) * SC as u128 / ((m.expiry_ts - m.open_ts) as u128);
    let sqrt_sc = isqrt(rem_sc * SC as u128);
    let elapsed_sc = ((now - m.open_ts) as u128) * SC as u128 / ((m.expiry_ts - m.open_ts) as u128);
    let sigma_eff = effective_sigma(m.sigma, displacement_sq(spot.price, m.ref_price), elapsed_sc);
    let s_price = (spot.price as u128) * (sigma_eff as u128) / SC as u128 * sqrt_sc / SC as u128;
    require!(s_price > 0, WickError::BadParams);
    let p_long = long_price(m, &kern.table, spec, spot.price, s_price);
    Ok(SidePrice { spot: spot.price, p_side: if short { SC - p_long } else { p_long }, sigma_eff, s_price: s_price as u64 })
}

/// The price-latency charge for a position (see math::lag_from_prices) at the freshness limit that applies: the position is priced again at the spot
/// one window move higher and lower, with everything else held fixed.
fn lag_for(m: &Market, kern: &Kernel, p: &Params, spec: &Spec, units: u64, sp: &SidePrice) -> Result<u128> {
    if p.lag_k_bps == 0 { return Ok(0); }
    let mv = window_move(sp.spot, sp.sigma_eff, m.expiry_ts - m.open_ts, eff_max_age(m, p)).ok_or(WickError::Overflow)?;
    let up = u64::try_from((sp.spot as u128).saturating_add(mv)).unwrap_or(u64::MAX);
    let dn = (sp.spot as u128).saturating_sub(mv).max(1) as u64;
    let p0 = long_price(m, &kern.table, spec, sp.spot, sp.s_price as u128);
    let (pu, pd) = (long_price(m, &kern.table, spec, up, sp.s_price as u128), long_price(m, &kern.table, spec, dn, sp.s_price as u128));
    lag_from_prices(units, p0, pu, pd, p.lag_k_bps).ok_or(WickError::Overflow.into())
}

fn evaluate(m: &Market, kern: &Kernel, cfg: &Config, p: &Params, share_bps: u16, vault_bal: u128, price_a: &AccountInfo, price_b: &AccountInfo, now: i64, spec: &Spec, units: u64, short: bool) -> Result<Eval> {
    require!(units >= MIN_UNITS, WickError::TooSmall);
    require!(m.state == STATE_OPEN && now >= m.open_ts && now <= m.entry_close_ts, WickError::NotOpen);
    // 1. price
    let sp = price_side(m, kern, price_a, price_b, now, spec, short, eff_max_age(m, p))?;
    let (spot, p_side) = (sp.spot, sp.p_side);
    require!(p_side >= SC / 4 && p_side <= SC, WickError::PayoutCap);
    let fair = ceil_div((p_side as u128) * (units as u128), SC as u128);

    // 2. admission: netted worst case and per-interval slope cap, streaming over the ladder
    let c = match spec { Spec::Range(ia, ib) => Contribution::Range(Contrib::new(*ia, *ib, units, short)), Spec::Shape(g) => Contribution::Shape(ShapeContrib::new(g, units, short)) };
    let cap = slope_cap(m.smax, m.grid_lo, m.grid_hi, m.ref_price);
    let worst_before = m.liab.iter().copied().max().unwrap_or(0);
    let (worst, slope_ok) = trial(&m.liab, &c, cap).ok_or(WickError::Overflow)?;
    require!(slope_ok, WickError::SlopeCap);

    // 3. fee: base plus a surcharge that grows with how much of the vault the worst case would use
    let util_bps = (worst as u128 * 10_000 / (vault_bal + fair).max(1)).min(10_000);
    let adj: i128 = (if short { m.short_adj_bps } else { m.long_adj_bps }) as i128;
    let fee_bps = (cfg.base_fee_bps as i128 + ((cfg.surcharge_max_bps as u128) * util_bps * util_bps / 100_000_000) as i128 + adj).max(0) as u128;
    // inventory charge: grows with the square of the worst-case liability, so a book that is already stressed pays more for the next position
    let inv = if cfg.inv_k_bps > 0 && worst > worst_before { ceil_div((worst - worst_before) as u128 * (worst + worst_before) as u128 * cfg.inv_k_bps as u128, 2 * (vault_bal + fair).max(1) * 10_000) } else { 0 };
    let lag = lag_for(m, kern, p, spec, units, &sp)?;
    let fee_amt = ceil_div(fair * fee_bps, 10_000);
    let cut = fee_amt * share_bps as u128 / 10_000;                       // the protocol's share of the fee, paid to the treasury instead of the vault
    let premium = fair + fee_amt + inv + lag;
    require!(premium < units as u128, WickError::GuaranteedLoss);       // never sell a position that costs more than it can pay
    require!(vault_bal + premium - cut >= worst as u128, WickError::Collateral);
    Ok(Eval { premium, fair, fee_bps, lag, cut, worst, spot, p_side })
}

fn open_inner(ctx: Context<OpenPosition>, nonce: u64, spec: Spec, units: u64, short: bool, max_cost: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(!ctx.accounts.config.paused, WickError::Paused);
        let mut m = ctx.accounts.market.load_mut()?;
        require!(ctx.accounts.kernel.key() == m.kernel, WickError::KernelMismatch);
        let kern = ctx.accounts.kernel.load()?;
        let vault_bal = ctx.accounts.vault.amount as u128;
        let params = load_params(&ctx.accounts.params.to_account_info())?;
        let share = load_share(&ctx.accounts.treasury.to_account_info())?;
        let ev = evaluate(&m, &kern, &ctx.accounts.config, &params, share, vault_bal, &ctx.accounts.price_a.to_account_info(), &ctx.accounts.price_b.to_account_info(), now, &spec, units, short)?;
        drop(kern);
        let (premium, fee_bps, spot, lag) = (ev.premium, ev.fee_bps, ev.spot, ev.lag);
        let premium_u64 = u64::try_from(premium).map_err(|_| WickError::Overflow)?;
        require!(premium <= max_cost as u128, WickError::CostTooHigh);
        let c = match &spec { Spec::Range(ia, ib) => Contribution::Range(Contrib::new(*ia, *ib, units, short)), Spec::Shape(g) => Contribution::Shape(ShapeContrib::new(g, units, short)) };

        // 4. commit
        for k in 0..GRID { m.liab[k] += c.at(k); }
        m.premium_total = m.premium_total.checked_add(premium_u64).ok_or(WickError::Overflow)?;
        let id_bytes = m.id.to_le_bytes(); let bump = [m.bump];
        drop(m);
        let cut_u64 = u64::try_from(ev.cut).map_err(|_| WickError::Overflow)?;
        token::transfer(CpiContext::new(ctx.accounts.token_program.key(), Transfer {
            from: ctx.accounts.user_usdc.to_account_info(), to: ctx.accounts.vault.to_account_info(), authority: ctx.accounts.user.to_account_info() }), premium_u64 - cut_u64)?;
        if cut_u64 > 0 {
            token::transfer(CpiContext::new(ctx.accounts.token_program.key(), Transfer {
                from: ctx.accounts.user_usdc.to_account_info(), to: ctx.accounts.treasury_vault.to_account_info(), authority: ctx.accounts.user.to_account_info() }), cut_u64)?;
            record_collected(&ctx.accounts.treasury.to_account_info(), cut_u64)?;
        }
        let _ = (id_bytes, bump);
        let pos = &mut ctx.accounts.position;
        pos.market = ctx.accounts.market.key(); pos.owner = ctx.accounts.user.key(); pos.premium = premium_u64; pos.units = units;
        pos.nonce = nonce; pos.short = short;
        match &spec { Spec::Range(ia, ib) => { pos.kind = 0; pos.ia = *ia; pos.ib = *ib; pos.shape = [0u8; GRID]; } Spec::Shape(g) => { pos.kind = 1; pos.ia = 0; pos.ib = INTERVALS as u8; pos.shape = *g; } } pos.claimed = false; pos.bump = ctx.bumps.position;
        emit_cpi!(PositionOpened { market: pos.market, owner: pos.owner, ia: pos.ia, ib: pos.ib, units, short, premium: premium_u64, fee_bps: fee_bps as u64, spot, lag: u64::try_from(lag).map_err(|_| WickError::Overflow)?, protocol_fee: cut_u64 });
        Ok(())
    }

#[event] pub struct PositionOpened { pub market: Pubkey, pub owner: Pubkey, pub ia: u8, pub ib: u8, pub units: u64, pub short: bool, pub premium: u64, pub fee_bps: u64, pub spot: u64, pub lag: u64, pub protocol_fee: u64 }
#[event] pub struct PositionExited { pub market: Pubkey, pub owner: Pubkey, pub ia: u8, pub ib: u8, pub units: u64, pub short: bool, pub paid: u64, pub premium_paid: u64, pub fee: u64, pub lag: u64, pub spot: u64, pub protocol_fee: u64, pub backstop: u64 }
#[event] pub struct Quoted { pub market: Pubkey, pub units: u64, pub premium: u64, pub fair: u64, pub fee_bps: u64, pub worst: u64, pub spot: u64, pub price_side: u64, pub lag: u64 }
#[event] pub struct Solvency { pub market: Pubkey, pub state: u8, pub held: u64, pub required: u64 }
#[event] pub struct PoolDeposited { pub lp: Pubkey, pub amount: u64, pub shares: u64, pub nav_before: u64 }
#[event] pub struct PoolWithdrawn { pub lp: Pubkey, pub shares: u64, pub amount: u64, pub nav_before: u64 }
#[event] pub struct MarketFunded { pub market: Pubkey, pub amount: u64, pub funded: u64, pub deployed: u64 }
#[event] pub struct MarketReleased { pub market: Pubkey, pub amount: u64, pub returned: u64 }
#[event] pub struct FundingClosed { pub market: Pubkey, pub funded: u64, pub returned: u64, pub pnl: i64, pub realised: i64, pub deployed: u64 }
#[event] pub struct MarketSettled { pub market: Pubkey, pub price: u64, pub owed: u64, pub samples: u8 }

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)] pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)] pub config: Account<'info, Config>,
    #[account(init, payer = admin, mint::decimals = 6, mint::authority = mint_authority, seeds = [b"usdc"], bump)] pub usdc_mint: Account<'info, Mint>,
    /// CHECK: PDA that signs test-USDC mints
    #[account(seeds = [b"mint_auth"], bump)] pub mint_authority: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub program: Program<'info, crate::program::Wickless>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()))] pub program_data: Account<'info, ProgramData>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct TransferAdmin<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct Faucet<'info> {
    #[account(mut)] pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, address = config.usdc_mint)] pub usdc_mint: Account<'info, Mint>,
    /// CHECK: PDA that signs test-USDC mints
    #[account(seeds = [b"mint_auth"], bump = config.mint_auth_bump)] pub mint_authority: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = user, associated_token::mint = usdc_mint, associated_token::authority = user)] pub user_usdc: Account<'info, TokenAccount>,
    #[account(init_if_needed, payer = user, space = 8 + FaucetState::INIT_SPACE, seeds = [b"faucet", user.key().as_ref()], bump)] pub faucet_state: Account<'info, FaucetState>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut)] pub authority: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)] pub config: Box<Account<'info, Config>>,
    #[account(seeds = [b"asset", asset.symbol.as_ref()], bump = asset.bump)] pub asset: Box<Account<'info, AssetConfig>>,
    pub kernel: AccountLoader<'info, Kernel>,
    #[account(init, payer = authority, space = 8 + core::mem::size_of::<Market>(), seeds = [b"market", config.next_market_id.to_le_bytes().as_ref()], bump)] pub market: AccountLoader<'info, Market>,
    #[account(init, payer = authority, token::mint = usdc_mint, token::authority = market, seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)] pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: Pyth PriceUpdateV2 account, validated by the oracle reader
    pub price_a: UncheckedAccount<'info>,
    /// CHECK: Pyth PriceUpdateV2 account for pair markets (pass price_a again for single-asset markets)
    pub price_b: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SeedVault<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    pub market: AccountLoader<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = admin)] pub admin_usdc: Account<'info, TokenAccount>,
    /// CHECK: the pool's funding record for this market, which must not exist (a pool market is funded and swept only by the pool)
    #[account(seeds = [b"funding", market.key().as_ref()], bump)] pub funding: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[event_cpi]
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct OpenPosition<'info> {
    #[account(mut)] pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Box<Account<'info, Config>>,
    #[account(mut)] pub market: AccountLoader<'info, Market>,
    pub kernel: AccountLoader<'info, Kernel>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = user)] pub user_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the protocol parameters account, read by its fixed address; empty until the admin sets it
    #[account(seeds = [b"params"], bump)] pub params: UncheckedAccount<'info>,
    /// CHECK: the treasury (fee share), read by its fixed address; empty until the admin creates it
    #[account(mut, seeds = [b"treasury"], bump)] pub treasury: UncheckedAccount<'info>,
    /// CHECK: the treasury's token account, a fixed address; written only when a fee share is due
    #[account(mut, seeds = [b"treasury_vault"], bump)] pub treasury_vault: UncheckedAccount<'info>,
    #[account(init, payer = user, space = 8 + Position::INIT_SPACE, seeds = [b"pos", market.key().as_ref(), user.key().as_ref(), nonce.to_le_bytes().as_ref()], bump)] pub position: Box<Account<'info, Position>>,
    /// CHECK: Pyth PriceUpdateV2 account, validated by the oracle reader
    pub price_a: UncheckedAccount<'info>,
    /// CHECK: Pyth PriceUpdateV2 account for pair markets (pass price_a again for single-asset markets)
    pub price_b: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Sample<'info> {
    pub caller: Signer<'info>,
    #[account(mut)] pub market: AccountLoader<'info, Market>,
    /// CHECK: Pyth PriceUpdateV2 account, validated by the oracle reader
    pub price_a: UncheckedAccount<'info>,
    /// CHECK: Pyth PriceUpdateV2 account for pair markets
    pub price_b: UncheckedAccount<'info>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct Settle<'info> {
    pub caller: Signer<'info>,
    #[account(mut)] pub market: AccountLoader<'info, Market>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    // No signer: anyone may submit the claim (the owner, a keeper, a friend). The payout can only go to a USDC account the position's owner controls.
    #[account(mut)] pub market: AccountLoader<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::authority = owner, token::mint = config.usdc_mint)] pub user_usdc: Box<Account<'info, TokenAccount>>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Box<Account<'info, Config>>,
    /// The position account is closed in the same instruction and its rent goes to the owner.
    #[account(mut, close = owner, has_one = market, has_one = owner @ WickError::Unauthorized)] pub position: Box<Account<'info, Position>>,
    /// CHECK: equals the position's owner (checked on `position`); receives the position account's rent
    #[account(mut)] pub owner: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)] pub owner: Signer<'info>,
    #[account(mut, close = owner, has_one = owner @ WickError::Unauthorized, has_one = market @ WickError::BadParams)] pub position: Box<Account<'info, Position>>,
    /// CHECK: the position's market, which may no longer exist; only read to learn whether the claim period has ended
    pub market: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseMarket<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, close = admin)] pub market: AccountLoader<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Sweep<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut)] pub market: AccountLoader<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = admin)] pub admin_usdc: Account<'info, TokenAccount>,
    /// CHECK: the pool's funding record for this market, which must not exist (a pool market is funded and swept only by the pool)
    #[account(seeds = [b"funding", market.key().as_ref()], bump)] pub funding: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct PoolInit<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + Pool::INIT_SPACE, seeds = [b"pool"], bump)] pub pool: Account<'info, Pool>,
    #[account(init, payer = admin, token::mint = usdc_mint, token::authority = pool, seeds = [b"pool_vault"], bump)] pub pool_vault: Account<'info, TokenAccount>,
    #[account(address = config.usdc_mint)] pub usdc_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PoolParams<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"pool"], bump = pool.bump)] pub pool: Account<'info, Pool>,
}

#[derive(Accounts)]
#[instruction(wallet: Pubkey)]
pub struct LpPermitSet<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(init_if_needed, payer = admin, space = 8 + LpPermit::INIT_SPACE, seeds = [b"permit", wallet.as_ref()], bump)] pub permit: Account<'info, LpPermit>,
    pub system_program: Program<'info, System>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct PoolDeposit<'info> {
    #[account(mut)] pub lp: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"pool"], bump = pool.bump)] pub pool: Account<'info, Pool>,
    #[account(mut, seeds = [b"pool_vault"], bump = pool.vault_bump)] pub pool_vault: Account<'info, TokenAccount>,
    #[account(seeds = [b"permit", lp.key().as_ref()], bump = permit.bump)] pub permit: Account<'info, LpPermit>,
    #[account(init_if_needed, payer = lp, space = 8 + LpPosition::INIT_SPACE, seeds = [b"lp", lp.key().as_ref()], bump)] pub lp_position: Account<'info, LpPosition>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = lp)] pub lp_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct PoolWithdraw<'info> {
    #[account(mut)] pub lp: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"pool"], bump = pool.bump)] pub pool: Account<'info, Pool>,
    #[account(mut, seeds = [b"pool_vault"], bump = pool.vault_bump)] pub pool_vault: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"lp", lp.key().as_ref()], bump = lp_position.bump)] pub lp_position: Account<'info, LpPosition>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = lp)] pub lp_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct PoolFundMarket<'info> {
    #[account(mut, constraint = keeper.key() == config.keeper || keeper.key() == config.admin @ WickError::Unauthorized)] pub keeper: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"pool"], bump = pool.bump)] pub pool: Account<'info, Pool>,
    #[account(mut, seeds = [b"pool_vault"], bump = pool.vault_bump)] pub pool_vault: Account<'info, TokenAccount>,
    pub market: AccountLoader<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump)] pub market_vault: Account<'info, TokenAccount>,
    #[account(init_if_needed, payer = keeper, space = 8 + Funding::INIT_SPACE, seeds = [b"funding", market.key().as_ref()], bump)] pub funding: Account<'info, Funding>,
    /// CHECK: the pool's funding schedule, read by its fixed address; empty when none is set
    #[account(seeds = [b"pool_sched"], bump)] pub schedule: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct PoolRelease<'info> {
    #[account(seeds = [b"pool"], bump = pool.bump)] pub pool: Account<'info, Pool>,
    #[account(mut, seeds = [b"pool_vault"], bump = pool.vault_bump)] pub pool_vault: Account<'info, TokenAccount>,
    pub market: AccountLoader<'info, Market>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump)] pub market_vault: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"funding", market.key().as_ref()], bump = funding.bump)] pub funding: Account<'info, Funding>,
    pub token_program: Program<'info, Token>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct PoolCloseFunding<'info> {
    #[account(mut, seeds = [b"pool"], bump = pool.bump)] pub pool: Account<'info, Pool>,
    pub market: AccountLoader<'info, Market>,
    #[account(seeds = [b"vault", market.key().as_ref()], bump)] pub market_vault: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"funding", market.key().as_ref()], bump = funding.bump)] pub funding: Account<'info, Funding>,
}

#[derive(Accounts)]
pub struct CloseKernel<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, close = admin)] pub kernel: AccountLoader<'info, Kernel>,
}

#[derive(Accounts)]
pub struct InitKernel<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(zero)] pub kernel: AccountLoader<'info, Kernel>,
}

#[derive(Accounts)]
pub struct WriteKernel<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut)] pub kernel: AccountLoader<'info, Kernel>,
}

#[derive(Accounts)]
#[instruction(symbol: [u8; 8])]
pub struct SetAsset<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(init_if_needed, payer = admin, space = 8 + AssetConfig::INIT_SPACE, seeds = [b"asset", symbol.as_ref()], bump)] pub asset: Account<'info, AssetConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CheckSolvency<'info> {
    pub market: AccountLoader<'info, Market>,
    #[account(seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Account<'info, TokenAccount>,
}

#[derive(Accounts)]
pub struct InitCalibrator<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(zero)] pub calibrator: AccountLoader<'info, Calibrator>,
}

#[derive(Accounts)]
pub struct WriteCalibrator<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut)] pub calibrator: AccountLoader<'info, Calibrator>,
}

#[derive(Accounts)]
pub struct RecordOutcome<'info> {
    pub caller: Signer<'info>,
    #[account(mut)] pub calibrator: AccountLoader<'info, Calibrator>,
    #[account(mut)] pub market: AccountLoader<'info, Market>,
    pub kernel: AccountLoader<'info, Kernel>,
}

#[derive(Accounts)]
pub struct RebuildKernel<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut)] pub calibrator: AccountLoader<'info, Calibrator>,
    #[account(zero)] pub kernel: AccountLoader<'info, Kernel>,
}

#[derive(Accounts)]
pub struct AdminMint<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, address = config.usdc_mint)] pub usdc_mint: Account<'info, Mint>,
    /// CHECK: PDA that signs test-USDC mints
    #[account(seeds = [b"mint_auth"], bump = config.mint_auth_bump)] pub mint_authority: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = admin)] pub admin_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct QuoteAccounts<'info> {
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Box<Account<'info, Config>>,
    pub market: AccountLoader<'info, Market>,
    pub kernel: AccountLoader<'info, Kernel>,
    #[account(seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: the protocol parameters account, read by its fixed address; empty until the admin sets it
    #[account(seeds = [b"params"], bump)] pub params: UncheckedAccount<'info>,
    /// CHECK: the treasury (fee share), read by its fixed address; empty until the admin creates it
    #[account(seeds = [b"treasury"], bump)] pub treasury: UncheckedAccount<'info>,
    /// CHECK: Pyth PriceUpdateV2 account, validated by the oracle reader
    pub price_a: UncheckedAccount<'info>,
    /// CHECK: Pyth PriceUpdateV2 account for pair markets (pass price_a again for single-asset markets)
    pub price_b: UncheckedAccount<'info>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct ExitPosition<'info> {
    #[account(mut)] pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Box<Account<'info, Config>>,
    #[account(mut)] pub market: AccountLoader<'info, Market>,
    pub kernel: AccountLoader<'info, Kernel>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump)] pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = user)] pub user_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the protocol parameters account, read by its fixed address; empty until the admin sets it
    #[account(seeds = [b"params"], bump)] pub params: UncheckedAccount<'info>,
    /// CHECK: the treasury (fee share), read by its fixed address; empty until the admin creates it
    #[account(mut, seeds = [b"treasury"], bump)] pub treasury: UncheckedAccount<'info>,
    /// CHECK: the treasury's token account, a fixed address; written only when a fee share is due
    #[account(mut, seeds = [b"treasury_vault"], bump)] pub treasury_vault: UncheckedAccount<'info>,
    /// CHECK: the pool, a fixed address; read and written only when an exit needs a top-up
    #[account(mut, seeds = [b"pool"], bump)] pub pool: UncheckedAccount<'info>,
    /// CHECK: the pool's token account, a fixed address
    #[account(mut, seeds = [b"pool_vault"], bump)] pub pool_vault: UncheckedAccount<'info>,
    /// CHECK: this market's funding record, a fixed address; empty when the pool did not fund the market
    #[account(mut, seeds = [b"funding", market.key().as_ref()], bump)] pub funding: UncheckedAccount<'info>,
    #[account(mut, close = user, has_one = market @ WickError::BadParams, constraint = position.owner == user.key() @ WickError::Unauthorized)] pub position: Box<Account<'info, Position>>,
    /// CHECK: Pyth PriceUpdateV2 account, validated by the oracle reader
    pub price_a: UncheckedAccount<'info>,
    /// CHECK: Pyth PriceUpdateV2 account for pair markets (pass price_a again for single-asset markets)
    pub price_b: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SetProtocolParams<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(init_if_needed, payer = admin, space = 8 + Params::INIT_SPACE, seeds = [b"params"], bump)] pub params: Account<'info, Params>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PoolSetSchedule<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(init_if_needed, payer = admin, space = 8 + PoolSchedule::INIT_SPACE, seeds = [b"pool_sched"], bump)] pub schedule: Account<'info, PoolSchedule>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TreasuryInit<'info> {
    #[account(mut, constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + Treasury::INIT_SPACE, seeds = [b"treasury"], bump)] pub treasury: Account<'info, Treasury>,
    #[account(init, payer = admin, token::mint = usdc_mint, token::authority = treasury, seeds = [b"treasury_vault"], bump)] pub treasury_vault: Account<'info, TokenAccount>,
    #[account(address = config.usdc_mint)] pub usdc_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TreasurySetShare<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"treasury"], bump = treasury.bump)] pub treasury: Account<'info, Treasury>,
}

#[derive(Accounts)]
pub struct TreasuryWithdraw<'info> {
    #[account(constraint = admin.key() == config.admin @ WickError::Unauthorized)] pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)] pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"treasury"], bump = treasury.bump)] pub treasury: Account<'info, Treasury>,
    #[account(mut, seeds = [b"treasury_vault"], bump = treasury.vault_bump)] pub treasury_vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = admin)] pub admin_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}
