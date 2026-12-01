use anchor_lang::prelude::*;

#[error_code]
pub enum WickError {
    #[msg("Protocol is paused")] Paused,
    #[msg("Only the admin or keeper may do this")] Unauthorized,
    #[msg("Bad or unverified oracle account")] BadOracle,
    #[msg("Oracle price is stale")] StaleOracle,
    #[msg("Oracle confidence interval is too wide")] WideConfidence,
    #[msg("Market is not open for entry")] NotOpen,
    #[msg("Market has not reached its expiry")] NotExpired,
    #[msg("Market is not settled")] NotSettled,
    #[msg("Market is already settled or void")] AlreadyFinal,
    #[msg("Invalid range: floor must be below cap, at least 4 grid steps apart")] BadRange,
    #[msg("Price is below the 25% minimum (payout would exceed 4x the cost)")] PayoutCap,
    #[msg("Cost exceeds your maximum")] CostTooHigh,
    #[msg("Vault would not cover the worst-case payout")] Collateral,
    #[msg("Position is too large for this range: exposure slope cap")] SlopeCap,
    #[msg("Not enough price samples to settle")] NotEnoughSamples,
    #[msg("Sample is outside the settlement window or too soon after the last one")] BadSample,
    #[msg("Already claimed")] AlreadyClaimed,
    #[msg("Faucet cooldown has not passed")] FaucetCooldown,
    #[msg("Invalid market parameters")] BadParams,
    #[msg("Position is below the minimum size of 1 USDC")] TooSmall,
    #[msg("The claim period for this market has ended")] ClaimExpired,
    #[msg("The vault must be empty before the market can be closed")] VaultNotEmpty,
    #[msg("Arithmetic overflow")] Overflow,
}
