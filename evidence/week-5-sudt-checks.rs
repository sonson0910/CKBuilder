// Week 5: extra checks on the sUDT type script from the Rust sUDT tutorial.
// week5-lab.sh copies this file to tests/src/test_sudt_checks.rs in the
// generated project. Each test builds one transaction in ckb-testtool and
// prints what the script returned and how many cycles it used.
use crate::Loader;
use ckb_testtool::builtin::ALWAYS_SUCCESS;
use ckb_testtool::ckb_types::{bytes::Bytes, core::TransactionBuilder, packed::*, prelude::*};
use ckb_testtool::context::Context;

const MAX_CYCLES: u64 = 10_000_000;

struct Lab {
    context: Context,
    lock: Script,
    lock_dep: CellDep,
    sudt_out_point: OutPoint,
    sudt_dep: CellDep,
}

impl Lab {
    fn new() -> Self {
        let mut context = Context::default();
        // The lock is always-success, so only the sUDT type script decides.
        let lock_out_point = context.deploy_cell(ALWAYS_SUCCESS.clone());
        let lock = context
            .build_script(&lock_out_point, Default::default())
            .expect("lock script");
        let lock_dep = CellDep::new_builder().out_point(lock_out_point).build();
        let sudt_out_point = context.deploy_cell(Loader::default().load_binary("sudt"));
        let sudt_dep = CellDep::new_builder().out_point(sudt_out_point.clone()).build();
        Lab { context, lock, lock_dep, sudt_out_point, sudt_dep }
    }

    /// A token type. The args are the issuer's lock hash; any args that no
    /// input lock matches make every spender a regular holder.
    fn token(&mut self, args: &[u8]) -> Script {
        self.context
            .build_script(&self.sudt_out_point, Bytes::copy_from_slice(args))
            .expect("sudt script")
    }

    fn cell(&self, token: &Script) -> CellOutput {
        CellOutput::new_builder()
            .capacity(1000u64)
            .lock(self.lock.clone())
            .type_(Some(token.clone()).pack())
            .build()
    }

    /// Spend the given (token, data) inputs into the given (token, data) outputs.
    fn run(&mut self, inputs: &[(&Script, Vec<u8>)], outputs: &[(&Script, Vec<u8>)]) -> Result<u64, String> {
        let mut tx = TransactionBuilder::default()
            .cell_dep(self.lock_dep.clone())
            .cell_dep(self.sudt_dep.clone());
        for (token, data) in inputs {
            let out_point = self.context.create_cell(self.cell(token), Bytes::from(data.clone()));
            tx = tx.input(CellInput::new_builder().previous_output(out_point).build());
        }
        for (token, data) in outputs {
            tx = tx.output(self.cell(token)).output_data(Bytes::from(data.clone()).pack());
        }
        let tx = self.context.complete_tx(tx.build());
        self.context.verify_tx(&tx, MAX_CYCLES).map_err(|e| e.to_string())
    }
}

fn amount(n: u128) -> Vec<u8> {
    n.to_le_bytes().to_vec()
}

fn report(name: &str, result: &Result<u64, String>) {
    match result {
        Ok(cycles) => println!("[week5] {name}: accepted, {cycles} cycles"),
        Err(e) => println!("[week5] {name}: rejected, {e}"),
    }
}

fn expect_error_code(result: &Result<u64, String>, code: i8) {
    let err = result.as_ref().expect_err("the script should reject this transaction");
    assert!(err.contains(&format!("error code {code} ")), "expected error code {code}, got: {err}");
}

#[test]
fn a_holder_can_burn_tokens() {
    // Regular holders may send fewer tokens out than came in.
    let mut lab = Lab::new();
    let t = lab.token(&[42]);
    let result = lab.run(&[(&t, amount(400))], &[(&t, amount(300))]);
    report("holder burns 100 of 400", &result);
    assert!(result.is_ok());
}

#[test]
fn b_data_shorter_than_16_bytes_is_rejected() {
    // The amount is a little-endian u128, so a token cell needs 16 bytes of data.
    let mut lab = Lab::new();
    let t = lab.token(&[42]);
    let result = lab.run(&[(&t, amount(400))], &[(&t, 400u64.to_le_bytes().to_vec())]);
    report("output data is an 8-byte u64", &result);
    expect_error_code(&result, 12);
}

#[test]
fn c_data_longer_than_16_bytes() {
    // RFC 0025 only says the first 16 bytes hold the amount. The tutorial
    // script checks `data.len() >= 16` and then copies the whole data into a
    // 16-byte buffer.
    let mut lab = Lab::new();
    let t = lab.token(&[42]);
    let mut data = amount(400);
    data.extend_from_slice(b"memo");
    let result = lab.run(&[(&t, amount(400))], &[(&t, data)]);
    report("output data is the 16-byte amount plus a 4-byte memo", &result);
    assert!(result.is_err());
}

#[test]
fn d_two_tokens_are_counted_separately() {
    // Source::GroupInput / GroupOutput only see cells with the same type
    // script, so token A cannot borrow from token B even when the totals match.
    let mut lab = Lab::new();
    let a = lab.token(&[0xaa]);
    let b = lab.token(&[0xbb]);
    let result = lab.run(
        &[(&a, amount(100)), (&b, amount(100))],
        &[(&a, amount(150)), (&b, amount(50))],
    );
    report("A 100 -> 150 and B 100 -> 50 (200 in, 200 out)", &result);
    expect_error_code(&result, 13);
}

#[test]
fn e_output_sum_overflow_is_rejected() {
    // Outputs u128::MAX + 2 wrap around to 1 in u128 arithmetic. The release
    // profile sets overflow-checks = true, so the sum panics instead of
    // letting a holder turn 1 token into u128::MAX + 1.
    let mut lab = Lab::new();
    let t = lab.token(&[42]);
    let result = lab.run(&[(&t, amount(1))], &[(&t, amount(u128::MAX)), (&t, amount(2))]);
    report("1 token in, u128::MAX and 2 out", &result);
    assert!(result.is_err());
}

#[test]
fn f_issuer_can_mint() {
    // Owner mode: an input whose lock hash equals the args lets the issuer
    // create tokens out of nothing.
    let mut lab = Lab::new();
    let issuer_lock_hash = lab.lock.calc_script_hash();
    let t = lab.token(issuer_lock_hash.as_slice());
    let result = lab.run(&[(&t, amount(0))], &[(&t, amount(1_000_000))]);
    report("issuer mints 1,000,000 from 0", &result);
    assert!(result.is_ok());
}
