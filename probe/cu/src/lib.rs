#[path = "../../../core/src/lib.rs"]
mod wk;
use wk::*;
use solana_program::{account_info::AccountInfo, entrypoint, entrypoint::ProgramResult, pubkey::Pubkey, msg, program_error::ProgramError};

entrypoint!(process);
fn process(_id: &Pubkey, accts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (m, s) = (SC, SC * 12 / 100);
    let smax = 512_500 * SC;
    match data.first().copied().unwrap_or(0) {
        // 0: price one range with the empirical kernel
        0 => { let mut buf = [0u8; 16]; let _ = &mut buf; let p = Position { ia: 30, ib: 40, units: 5 * SC, short: false };
               let (a, b) = (SC * 7 / 10 + (SC * 6 / 10) * 30 / 64, SC * 7 / 10 + (SC * 6 / 10) * 40 / 64);
               let _ = &p; msg!("p={}", EMPIRICAL.range_price(m, s, a, b) as u64); }
        // 1: initialise the ladder account
        1 => { let mut d = accts[0].try_borrow_mut_data()?; LadderAcct::init(&mut d, SC * 7 / 10, SC * 13 / 10, SC); }
        // 2: open a position: read ladder account, price, premium, admit (collateral + slope), write back
        2 => {
            let ia = data[1] as usize; let ib = data[2] as usize; let short = data[3] == 1; let units = (data[4] as i128) * SC / 100 * 10i128.pow(data[5] as u32);
            let mut d = accts[0].try_borrow_mut_data().map_err(|_| ProgramError::AccountBorrowFailed)?;
            let mut l = LadderAcct(&mut d);
            let p = Position { ia, ib, units, short };
            let prem = premium_micro(l.price(&EMPIRICAL, m, s, &p), units, 500);
            match l.admit(&p, prem * MICRO, 100_000 * SC, smax) { Ok(()) => { msg!("ok prem={}", prem as u64); } Err(_) => msg!("rejected") }
        }
        _ => {}
    }
    Ok(())
}
