# Week 6: Debugging, Upgrading and Comparing the sUDT Script

**Name:** sonson0910

**Week ending:** 17 December 2026

**Reporting period:** 11 to 17 December 2026

## Courses Completed

- Continued the Script development course with Debug Scripts, Type ID and JS VM.
- Used the sUDT script from week 5 in all three: I fixed the bug I found last week, upgraded the script on a devnet with Type ID, and ran the same transactions against the TypeScript version of the script.

## Key Learnings

1. A failing transaction can be saved to a file and replayed. `ckb-testtool` can dump a transaction together with its cells, and ckb-debugger runs one script from that file. With `--bin` it runs a different binary on the same transaction, so I could check my fix on the exact transaction that had failed.
2. With Type ID a script can be upgraded without changing the tokens that use it. I issued two tokens from the same code: token T points to the code cell's type hash and token D points to the hash of the binary. After the upgrade the type hash was the same, and token T followed the new rules at once. Token D kept the old rules, but its code cell had been spent, so it could not move until someone deployed the old binary again. Any account can do that.
3. The same feature gives the owner of the code cell a lot of power. Type ID stops a second cell with the same ID, but it does not stop the owner from destroying the cell. When I destroyed it, token T could not move any more. Deploying the same binary in a normal cell did not help, and the old ID could not be created again. Before I hold a token that uses `hash_type: type`, I would check which lock controls its code cell.
4. A script in ckb-js-vm is much easier to write but costs far more cycles. The same transfer took 61,503 cycles in Rust, 13,341,909 as QuickJS bytecode and 42,206,253 as JavaScript source. Bytecode is about 3 times cheaper than source, and still about 217 times the cost of Rust.

## Practical Progress

**Debugging**

- Replayed the week 5 transaction that has a 4-byte memo after the amount. ckb-debugger showed the panic at `main.rs:103`: the source slice has 20 bytes and the destination has 16.
- Opened the same transaction in GDB through ckb-debugger's GDB mode. I stopped where the length check fails and saw the two lengths, 16 and 20, and the cell data in memory: `0x190`, which is 400, followed by the letters `memo`.
- Wrote `sudt-v2` with two changes. It reads only the first 16 bytes of the data, as RFC 0025 describes, and it adds amounts with `checked_add` and a new error code, 14. The memo transaction now passes, and sending more than the input still fails with error 13.
- Tested both scripts with four sets of build flags. With overflow checks off, the old script accepted 1 token in and `u128::MAX` plus 2 out. `sudt-v2` rejected it with error 14 under all four.
- Made a flamegraph of a transfer. About 59% of the cycles went to formatting the `debug!` messages. Without `-C debug-assertions` those messages are compiled out, and the transfer dropped from 61,703 to 22,273 cycles.

**Type ID on the devnet**

- Deployed the old script with a Type ID, issued 100 of each token, upgraded the code cell to `sudt-v2` and moved both tokens, as described above.
- Tried to break the Type ID cell. Creating a second cell with the same ID failed with error -3, and splitting the cell into two failed with error -2. An upgrade signed by another account failed in the lock with error -31, because the Type ID script itself does not check who is upgrading.

**JS VM**

- Compiled the tutorial's TypeScript sUDT script and ran the same four transactions. It rejected the overflow without any special code, because JavaScript's BigInt does not wrap around. It also rejected the memo transaction, because it only accepts data of exactly 16 bytes, so like the Rust example it is stricter than RFC 0025.

**Correction to week 5**

- Last week I wrote that the overflow checks come from the `-C debug-assertions` flag in the Makefile. That is only part of it. The template's `Cargo.toml` also sets `overflow-checks = true`, so the checks stay on without that flag.

## What Felt Easy or Challenging

Replaying a saved transaction was the easy part, and the panic message already had the file and line. The harder part was making sure that a transaction was rejected for the right reason. My first unauthorized upgrade was rejected only because the transaction was missing the lock's code cell, so the signature had not been checked at all. I fixed the transaction and made the script check the error code of every rejection. GDB also needed some extra work. Ubuntu's normal `gdb` does not support RISC-V, so I installed `gdb-multiarch`. A breakpoint on line 103, where the script panics, never stopped the program, because the compiler had optimized that line away and GDB moved the breakpoint to line 105. Setting it on the function that reports the length mismatch worked.

## Next Steps

Next week I'll continue with the remaining Script development topics in the Handbook. My next weekly report is scheduled for Thursday, 24 December 2026.

## Environment

Rust 1.99.1, ckb-debugger 1.1.1, gdb-multiarch 17.1, `ckb-std` 1.1.0, `ckb-testtool` 1.1, Node.js 24.20.0 and an OffCKB devnet. The Rust and TypeScript sUDT scripts come from nervosnetwork/docs.nervos.org.

## Evidence

- Logs: [debugging](../evidence/week-6-debug-run.log), [GDB](../evidence/week-6-gdb-run.log), [Type ID](../evidence/week-6-type-id-run.log), [JS VM](../evidence/week-6-js-vm-run.log)
- Code: [the fixed sUDT script](../evidence/week-6-sudt-v2.rs), [the Type ID script](../evidence/week-6-type-id.mjs), [the GDB session](../evidence/week-6-gdb.sh)
