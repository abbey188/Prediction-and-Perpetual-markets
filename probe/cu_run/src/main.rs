use litesvm::LiteSVM;
use solana_account::Account;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::Transaction;
fn main() {
    let so = std::env::args().nth(1).unwrap();
    let mut svm = LiteSVM::new();
    let pid = Pubkey::new_unique();
    svm.add_program_from_file(pid, so).unwrap();
    let payer = Keypair::new();
    svm.airdrop(&payer.pubkey(), 10_000_000_000).unwrap();
    let ladder = Pubkey::new_unique();
    svm.set_account(ladder, Account { lamports: 10_000_000, data: vec![0u8; 16 * (1 + 2 * 65)], owner: pid, executable: false, rent_epoch: 0 }).unwrap();
    let mut run = |name: &str, data: Vec<u8>| {
        let ix = Instruction { program_id: pid, accounts: vec![AccountMeta::new(ladder, false)], data };
        let tx = Transaction::new(&[&payer], Message::new(&[ix], Some(&payer.pubkey())), svm.latest_blockhash());
        match svm.send_transaction(tx) {
            Ok(m) => println!("{:48} {:>6} CU   {}", name, m.compute_units_consumed, m.logs.iter().filter(|l| l.contains("p=")||l.contains("prem=")||l.contains("rejected")).map(|l| l.replace("Program log: ","")).collect::<Vec<_>>().join(" ")),
            Err(e) => println!("{name}: ERR {:?} {:?}", e.err, e.meta.logs),
        }
        svm.expire_blockhash();
    };
    run("price one range (empirical kernel)", vec![0]);
    run("initialise ladder account", vec![1]);
    run("open long, 10 steps, 1.0 units", vec![2, 30, 40, 0, 100, 0]);
    run("open short, 4 steps, 2.0 units", vec![2, 33, 37, 1, 200, 0]);
    run("open long, 2 steps, 1.0 units (second on book)", vec![2, 30, 32, 0, 100, 0]);
    run("open long, 40 steps, 5.0 units", vec![2, 10, 50, 0, 250, 0]);
    run("rejected: 2-step range, 90,000 units (slope cap)", vec![2, 30, 32, 0, 90, 5]);
    run("rejected: 2-step range, 300,000 units (collateral)", vec![2, 30, 32, 0, 30, 6]);
}
