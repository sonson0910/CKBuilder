# Week 7: Cycle Limits and Molecule Serialization

**Name:** sonson0910

**Week ending:** 24 December 2026

**Reporting period:** 18 to 24 December 2026

## Courses Completed

- Continued the Script development course with Class 9, which now links to the docs page on VM cycle limits.
- Studied Understanding Molecule and serialization, including the role-playing game example and the page on Molecule in CCC.
- Wrote two scripts for this: `cycle-probe`, which runs a chosen instruction or syscall a given number of times, and `hero`, a type script for the Hero table from the Molecule example.

## Key Learnings

1. The cost of a script can be worked out before running it. Every number I measured matched the docs: 1 cycle for `add`, 5 for `mul`, 32 for `divu`, 500 for a syscall plus 1 cycle for every 4 bytes it copies, and 0.25 cycles for every byte of the binary. Making the binary 409,608 bytes bigger added 102,409 cycles, which is about three times the cost of minting a hero.
2. The limit that rejected my transactions on the devnet was `max_block_cycles`, not `max_tx_verify_cycles`. The devnet's `ckb.toml` sets `max_tx_verify_cycles` to 70,000,000, but the node accepted a transaction that used 79,641,134 cycles. In CKB 0.208 the transaction pool checks a transaction sent over RPC against `max_block_cycles`, which is 10,000,000,000 on the devnet and 3,500,000,000 on mainnet. An endless loop does not hang the node: it runs until it reaches the limit, and the transaction fails. The devnet answered in 1.2 seconds.
3. Molecule gives the same bytes in JavaScript and in Rust, but `verify()` only checks the structure. My fighter encoded with CCC and built with the code from `moleculec` were the same 86 bytes. The CCC example refuses attribute values above 100, but that check lives in the JavaScript codec. When I encoded strength 150 without it, the data passed `verify()`, and only the check in my script rejected it.
4. Compatible mode lets an old script accept data written with a newer schema. With a `title` field added to the end of the Hero table, strict mode rejected the data and compatible mode accepted it. The old script reads the old fields and cannot see the new one, so nothing checks what is in it.

## Practical Progress

**Cycles**

- Measured five instructions in a loop of eight with `ckb-testtool`. One pass cost 12 cycles for `add`, 44 for `mul`, 260 for `divu`, 20 for `ld` and 28 for `lbu`, exactly the table plus 4 for the loop.
- Measured `load_cell_data` with data from 0 to 64 KiB. One call cost from 508 to 16,892 cycles, which is 500 plus a quarter of the bytes plus 8 for the loop.
- Built the same script with and without a 400 KB array. It started in 13,286 cycles at 37,560 bytes and in 115,695 cycles at 447,168 bytes.
- Ran an endless loop. With the mainnet limit of 3,500,000,000 cycles, which is also ckb-debugger's default, both `ckb-testtool` and ckb-debugger stopped it after about 5 seconds. On the devnet, transactions of 53,649,292 and 79,641,134 cycles went through, and one that needed more than 10,000,000,000 was rejected with `ExceededMaximumCycles`.

**Molecule**

- Generated Rust code from the four schema files in the docs with `moleculec` 0.9.2, and encoded heroes in JavaScript with CCC's `mol` codecs.
- Wrote the `hero` type script. It runs `verify()` and then checks the class, attributes of at most 100, skill levels from 1 to 10, skills allowed for each class and no repeated skill. When a hero is spent and created again, the class must not change and the level and experiences must not go down. Each rule has its own error code, from 10 to 19, and every rejection in my tests returned the code I expected.
- Damaged the fighter's bytes in five ways: wrong full size, last byte cut off, one extra byte, an unknown union item and two offsets swapped. `verify()` found each one, and the script rejected all five with error 10.
- Measured cycles by number of skills: 26,048 for a hero with none and 41,741 with nine.
- On the devnet, minted a fighter, read it back and decoded it, then levelled it up. The cell grew from 86 to 87 bytes, because Dodge now has a level, and needed 182 CKB instead of 181. Going back to level 1, losing experiences, a fighter with a bow, strength 150 and the newer schema were all rejected with the expected codes.

## What Felt Easy or Challenging

CCC's `mol` codecs were easy to use, and the cycle numbers matched the docs exactly, which I didn't expect. The code that `moleculec` generates did not compile in the script template, which uses Rust edition 2024. It gave 40 errors about `ref` in patterns, so I put the generated code in its own crate with edition 2021. On the devnet I expected the node to reject anything over the 70,000,000 cycles in `ckb.toml`, and was surprised when it accepted 79,641,134. Reading the transaction pool code in CKB 0.208 showed which limit it really uses, so I changed the test to go over the block limit instead. In my tests, a fighter turned into a ranger was rejected with error 14, not with the "class changed" error 17 I wanted to see. The script checks the new hero before comparing it with the old one, and a ranger may not have ArmorHeavy. Only after I removed that skill did the class check run.

## Next Steps

Next week I'll finish the Intermediate part of the Handbook, with Nervos DAO, Spore (DOBs) and the ecosystem scripts. My next weekly report is scheduled for Thursday, 31 December 2026.

## Environment

Rust 1.99.1, `moleculec` and `molecule` 0.9.2, `ckb-std` 1.1.0, `ckb-testtool` 1.1, ckb-debugger 1.1.1, `@ckb-ccc/core` 1.9.0, Node.js 24.20.0 and an OffCKB devnet running CKB 0.208.0. The Hero schema comes from the Molecule docs on docs.nervos.org.

## Evidence

- Logs: [cycles](../evidence/week-7-cycles-run.log), [Molecule](../evidence/week-7-molecule-run.log), [devnet](../evidence/week-7-devnet-run.log)
- Code: [the cycle-probe script](../evidence/week-7-cycle-probe.rs), [the hero script](../evidence/week-7-hero.rs), [the schema](../evidence/week-7-hero-schema.mol), [the CCC codecs](../evidence/week-7-hero-codec.mjs), [the tests](../evidence/week-7-tests.rs), [the devnet script](../evidence/week-7-devnet.mjs)
