//! Minimal reader for Pyth `PriceUpdateV2` accounts (receiver-posted or sponsored push feeds). No dependency on the Pyth SDK.
use anchor_lang::prelude::*;
use crate::errors::WickError;

pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
pub const PYTH_PUSH_ORACLE: Pubkey = pubkey!("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

pub struct PriceRead { pub price: u64, pub conf: u64, pub publish_time: i64 }

/// Fields of a PriceUpdateV2 account that we use.
#[derive(Debug, PartialEq, Eq)]
pub struct Parsed { pub price: i64, pub conf: u64, pub expo: i32, pub publish_time: i64, pub prev_publish_time: i64 }

/// Pure parser: discriminator, full verification, expected feed id. Returns None when anything does not match.
pub fn parse(d: &[u8], feed_id: &[u8; 32]) -> Option<Parsed> {
    if d.len() < 8 + 32 + 1 || d[0..8] != DISCRIMINATOR { return None; }   // enough to read the verification byte; the full length is checked once its size is known
    let mut o = 8 + 32;
    let full = d[o] == 1; // VerificationLevel::Full
    o += if d[o] == 0 { 2 } else { 1 }; // Partial carries a one byte signature count
    if !full || d.len() < o + 32 + 8 + 8 + 4 + 8 + 8 || d[o..o + 32] != *feed_id { return None; }
    o += 32;
    let price = i64::from_le_bytes(d[o..o + 8].try_into().ok()?); o += 8;
    let conf = u64::from_le_bytes(d[o..o + 8].try_into().ok()?); o += 8;
    let expo = i32::from_le_bytes(d[o..o + 4].try_into().ok()?); o += 4;
    let publish_time = i64::from_le_bytes(d[o..o + 8].try_into().ok()?); o += 8;
    let prev_publish_time = i64::from_le_bytes(d[o..o + 8].try_into().ok()?);
    Some(Parsed { price, conf, expo, publish_time, prev_publish_time })
}

/// Scale price and confidence to 1e12. None on overflow or a non-positive price.
pub fn scale(p: &Parsed) -> Option<(u64, u64)> {
    if p.price <= 0 { return None; }
    let shift = 12 + p.expo;
    let f = |v: u128| -> Option<u128> { if shift >= 0 { v.checked_mul(10u128.checked_pow(shift as u32)?) } else { Some(v / 10u128.checked_pow((-shift) as u32)?) } };
    let (pr, c) = (f(p.price as u128)?, f(p.conf as u128)?);
    if pr == 0 || pr > u64::MAX as u128 || c > u64::MAX as u128 { return None; }
    Some((pr as u64, c as u64))
}

/// Price scaled 1e12. Requires: Pyth-owned account, full verification, expected feed id, fresh, tight confidence.
pub fn read_price(ai: &AccountInfo, feed_id: &[u8; 32], now: i64, max_age: i64, max_conf_bps: u128) -> Result<PriceRead> {
    require!(*ai.owner == PYTH_RECEIVER || *ai.owner == PYTH_PUSH_ORACLE, WickError::BadOracle);
    let d = ai.try_borrow_data()?;
    let parsed = parse(&d, feed_id).ok_or(WickError::BadOracle)?;
    check(&parsed, now, max_age, max_conf_bps)
}

/// Owner and layout checks on a Pyth account; returns the parsed update without any freshness check.
pub fn read_update(ai: &AccountInfo, feed_id: &[u8; 32]) -> Result<Parsed> {
    require!(*ai.owner == PYTH_RECEIVER || *ai.owner == PYTH_PUSH_ORACLE, WickError::BadOracle);
    let d = ai.try_borrow_data()?;
    Ok(parse(&d, feed_id).ok_or(WickError::BadOracle)?)
}

/// Settlement slot proof: this update is the FIRST one published at or after slot time `t` (it was published in [t, t + lag] and the
/// update before it was published before t). That leaves nobody a choice of which price to submit for the slot.
pub fn is_first_update_at(p: &Parsed, t: i64, lag: i64) -> bool { p.publish_time >= t && p.publish_time <= t + lag && p.prev_publish_time < t }

/// Freshness and confidence checks on a parsed update.
pub fn check(parsed: &Parsed, now: i64, max_age: i64, max_conf_bps: u128) -> Result<PriceRead> {
    require!(now - parsed.publish_time <= max_age && parsed.publish_time <= now + 5, WickError::StaleOracle);
    let (p, c) = scale(parsed).ok_or(WickError::BadOracle)?;
    require!((c as u128) * 10_000 <= (p as u128) * max_conf_bps, WickError::WideConfidence);
    Ok(PriceRead { price: p, conf: c, publish_time: parsed.publish_time })
}

/// Ratio a / b scaled 1e12, from two reads taken within `max_skew` seconds of each other.
pub fn ratio(a: &PriceRead, b: &PriceRead, max_skew: i64) -> Result<PriceRead> {
    // local-validator builds only: two static cloned accounts were published at different times
    #[cfg(not(feature = "relaxed-slots"))]
    require!((a.publish_time - b.publish_time).abs() <= max_skew, WickError::StaleOracle);
    #[cfg(feature = "relaxed-slots")]
    let _ = max_skew;
    let p = (a.price as u128) * 1_000_000_000_000u128 / (b.price as u128);
    let c = (a.conf as u128 * 1_000_000_000_000u128 / b.price as u128) + (p * b.conf as u128 / b.price as u128);
    // a ratio that does not fit is refused, never truncated
    Ok(PriceRead { price: u64::try_from(p).map_err(|_| WickError::BadOracle)?, conf: u64::try_from(c).map_err(|_| WickError::BadOracle)?, publish_time: a.publish_time.min(b.publish_time) })
}
