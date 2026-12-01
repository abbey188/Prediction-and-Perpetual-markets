//! Minimal reader for Pyth `PriceUpdateV2` accounts (receiver-posted or sponsored push feeds). No dependency on the Pyth SDK.
use anchor_lang::prelude::*;
use crate::errors::WickError;

pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
pub const PYTH_PUSH_ORACLE: Pubkey = pubkey!("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

pub struct PriceRead { pub price: u64, pub conf: u64, pub publish_time: i64 }

/// Price scaled 1e12. Requires: Pyth-owned account, full verification, expected feed id, fresh, tight confidence.
pub fn read_price(ai: &AccountInfo, feed_id: &[u8; 32], now: i64, max_age: i64, max_conf_bps: u128) -> Result<PriceRead> {
    require!(*ai.owner == PYTH_RECEIVER || *ai.owner == PYTH_PUSH_ORACLE, WickError::BadOracle);
    let d = ai.try_borrow_data()?;
    require!(d.len() >= 8 + 32 + 1 + 32 + 8 + 8 + 4 + 8 && d[0..8] == DISCRIMINATOR, WickError::BadOracle);
    let mut o = 8 + 32;
    let full = d[o] == 1; // VerificationLevel::Full
    o += if d[o] == 0 { 2 } else { 1 }; // Partial carries a one byte signature count
    require!(full, WickError::BadOracle);
    require!(d[o..o + 32] == *feed_id, WickError::BadOracle);
    o += 32;
    let price = i64::from_le_bytes(d[o..o + 8].try_into().unwrap()); o += 8;
    let conf = u64::from_le_bytes(d[o..o + 8].try_into().unwrap()); o += 8;
    let expo = i32::from_le_bytes(d[o..o + 4].try_into().unwrap()); o += 4;
    let publish_time = i64::from_le_bytes(d[o..o + 8].try_into().unwrap());
    require!(price > 0, WickError::BadOracle);
    require!(now - publish_time <= max_age && publish_time <= now + 5, WickError::StaleOracle);
    // scale to 1e12: price * 10^(12 + expo)
    let shift = 12 + expo;
    let scale = |v: u128| -> Option<u128> { if shift >= 0 { v.checked_mul(10u128.checked_pow(shift as u32)?) } else { Some(v / 10u128.checked_pow((-shift) as u32)?) } };
    let p = scale(price as u128).ok_or(WickError::BadOracle)?; let c = scale(conf as u128).ok_or(WickError::BadOracle)?;
    require!(p > 0 && c * 10_000 <= p * max_conf_bps, WickError::WideConfidence);
    Ok(PriceRead { price: p as u64, conf: c as u64, publish_time })
}

/// Ratio a / b scaled 1e12, from two reads taken within `max_skew` seconds of each other.
pub fn ratio(a: &PriceRead, b: &PriceRead, max_skew: i64) -> Result<PriceRead> {
    require!((a.publish_time - b.publish_time).abs() <= max_skew, WickError::StaleOracle);
    let p = (a.price as u128) * 1_000_000_000_000u128 / (b.price as u128);
    let c = (a.conf as u128 * 1_000_000_000_000u128 / b.price as u128) + (p * b.conf as u128 / b.price as u128);
    Ok(PriceRead { price: p as u64, conf: c as u64, publish_time: a.publish_time.min(b.publish_time) })
}
