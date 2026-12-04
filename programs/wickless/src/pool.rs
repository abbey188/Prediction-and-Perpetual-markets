//! The curated treasury pool: pure arithmetic. Shares, caps and the surplus a finished market can return.
//! Everything rounds in the pool's favour, so a deposit then an immediate withdrawal never returns more than was put in.

/// Shares minted for a deposit. The first deposit mints one share per micro-USDC; later ones are priced at the current net asset value.
/// None when the pool has shares but no assets (nothing to price against) or the deposit is too small to mint a share.
pub fn shares_for_deposit(amount: u64, total_shares: u64, nav: u64) -> Option<u64> {
    if total_shares == 0 { return if amount > 0 { Some(amount) } else { None }; }
    if nav == 0 { return None; }
    let s = (amount as u128).checked_mul(total_shares as u128)? / nav as u128;
    u64::try_from(s).ok().filter(|&s| s > 0)
}

/// USDC for a number of shares at the current net asset value, rounded down.
pub fn value_of_shares(shares: u64, total_shares: u64, nav: u64) -> Option<u64> {
    if total_shares == 0 || shares > total_shares { return None; }
    u64::try_from((shares as u128).checked_mul(nav as u128)? / total_shares as u128).ok()
}

/// Whether `amount` is at most `bps` / 10,000 of `of`.
pub fn within_bps(amount: u64, of: u64, bps: u16) -> bool { (amount as u128) * 10_000 <= (of as u128) * bps as u128 }

/// Funding limits. `cash` is what the pool holds, `deployed` what it has out in markets at cost, `funded_here` what this market already got.
/// Net asset value at cost is cash + deployed; a market may take at most `max_market_bps` of it in total and all markets at most `max_deployed_bps`.
pub fn funding_ok(amount: u64, funded_here: u64, cash: u64, deployed: u64, max_market_bps: u16, max_deployed_bps: u16) -> bool {
    if amount == 0 || amount > cash { return false; }
    let nav = cash as u128 + deployed as u128;
    let nav = match u64::try_from(nav) { Ok(v) => v, Err(_) => return false };
    match (funded_here.checked_add(amount), deployed.checked_add(amount)) {
        (Some(m), Some(d)) => within_bps(m, nav, max_market_bps) && within_bps(d, nav, max_deployed_bps),
        _ => false,
    }
}

/// What a finished market's vault may hand back: everything above what claimants are still owed, or the whole vault once claims have closed.
pub fn releasable(vault: u64, unclaimed: u64, claims_closed: bool) -> u64 { if claims_closed { vault } else { vault.saturating_sub(unclaimed) } }

/// The cost basis that stays with an LP after burning `burn` of `before` shares.
pub fn basis_after_withdraw(basis: u64, burn: u64, before: u64) -> u64 {
    if before == 0 { return 0; }
    basis - u64::try_from((basis as u128) * (burn as u128) / (before as u128)).unwrap_or(basis)
}

/// Whether the pool may fund a market that expires at `expiry` right now. With no schedule (`period <= 0`) it always may. Otherwise the first
/// `window` seconds of every `period` (counted from `anchor`) are closed to new funding, and the market must be closed out `buffer` seconds before
/// the next window opens.
pub fn funding_allowed(now: i64, anchor: i64, period: i64, window: i64, buffer: i64, expiry: i64) -> bool {
    if period <= 0 { return true; }
    if now < anchor { return false; }
    let phase = (now - anchor) % period;
    if phase < window { return false; }
    let next_window = now + (period - phase);
    expiry.saturating_add(buffer) <= next_window
}
