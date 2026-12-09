# Week 5: Writing CKB Scripts in Rust

**Name:** sonson0910

**Week ending:** 10 December 2026

**Reporting period:** 4 to 10 December 2026

## Courses Completed

- Started the Handbook's Intermediate section with the Script development course, classes 1 to 3: Intro to Script, Program Languages for Script, and the Simple UDT example in Rust.
- Completed the Rust Quick Start: generated a Script workspace from `ckb-script-templates`, built a Hello World script and ran it in ckb-debugger.

## Key Learnings

1. A type script only checks the cells in its own group. The sUDT script reads amounts with `Source::GroupInput` and `Source::GroupOutput`, so it never sees cells of another token. In a test with two tokens in one transaction, token A went from 100 to 150 and token B from 100 to 50. The totals were 200 in and 200 out, but token A's script rejected the transaction with error 13 (more output than input). Owner mode works through the args: when the args hold the lock hash of an input, that owner can mint, and minting 1,000,000 tokens from nothing was accepted in 47,233 cycles.
2. An sUDT cell stores its amount as a little-endian u128 in the first 16 bytes of the cell data. Output data of only 8 bytes fails with error 12. Output data of 20 bytes (the amount plus a 4-byte memo) made the example script panic at `main.rs:103` and exit with -1, because `copy_from_slice` needs both slices to have the same length. RFC 0025 only says the amount is in the first 16 bytes, so the example script is stricter than the standard.
3. The template's Makefile builds with `-C debug-assertions`, and that flag also turns on Rust's overflow checks. With those checks the script panics when the output amounts add up past `u128::MAX`. I rebuilt with `-C overflow-checks=off` and sent 1 token in and `u128::MAX` plus 2 out: the sum wrapped around to 1 and the script accepted the transaction in 27,983 cycles, so one token became more than `u128::MAX` tokens. A token script in Rust should not depend on build flags for this and should use `checked_add` instead.

## Practical Progress

This week did not need a devnet: every script ran in ckb-debugger or in `ckb-testtool` tests.

- Generated the `sudt-script` workspace with `cargo generate` from `cryptape/ckb-script-templates`, then a `hello-world` contract with `make generate`. I added a `debug!("Hello World!")` line and built it for `riscv64imac-unknown-none-elf`. The binary is 21,648 bytes. ckb-debugger printed both log lines and ran it with result 0 in 8,542 cycles, and the template's test passed.
- Added an `sudt` contract and replaced its `main.rs` with the tutorial's Simple UDT script. The binary is 45,504 bytes. The tutorial's three tests passed: a transfer took 28,587 cycles, owner mode took 48,529 cycles, and over-issuing failed with error 13. The hash lock from week 4 took 13,084,071 cycles in ckb-js-vm, about 460 times as many as this transfer.
- Wrote six more tests for the sUDT script. A holder burning 100 of 400 tokens was accepted in 27,195 cycles. The other five gave the results described in Key Learnings: short data, long data, two tokens, output overflow, and an issuer mint.
- Rebuilt the script with overflow checks off to see the overflow case pass, then rebuilt it with the Makefile defaults and ran the overflow test again, which the script rejected.

## What Felt Easy or Challenging

The template made the first script easy: `make generate`, one line of code and `make build`, and ckb-debugger showed the log lines and the cycle count. The setup took longer. I had to install clang, add the RISC-V target and install `cargo-generate`, and `cargo-generate` would not compile with the Rust 1.95 that the docs example pins, so I installed it with stable Rust. The tutorial's tests also do not compile against the template as it is now. They were written for an older `ckb-testtool`, and with `ckb-testtool` 1.1 the builders take plain numbers, so `.capacity(1000u64.pack())` has to become `.capacity(1000u64)`.

## Next Steps

Next week I'll continue the Script development course with debugging scripts, Type ID and the JavaScript VM. My next weekly report is scheduled for Thursday, 17 December 2026.

## Environment

Rust 1.99.1 with the `riscv64imac-unknown-none-elf` target, clang 21.1.8, cargo-generate 0.26.0 and ckb-debugger 1.1.1. The workspace comes from `cryptape/ckb-script-templates` and uses `ckb-std` 1.1.0 and `ckb-testtool` 1.1. The sUDT script and its tests come from `examples/ckb-rust-script` in nervosnetwork/docs.nervos.org.

## Evidence

Full lab run, from generating the workspace to the overflow rebuild: [lab log](../evidence/week-5-rust-run.log). My six extra sUDT tests: [test_sudt_checks.rs](../evidence/week-5-sudt-checks.rs).
