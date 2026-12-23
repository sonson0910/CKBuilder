# Week 8: Nervos DAO, Spore DOBs and Ecosystem Lock Scripts

**Name:** sonson0910

**Week ending:** 31 December 2026

**Reporting period:** 25 to 31 December 2026

## Courses Completed

- Studied Nervos DAO from RFC 23 (Deposit and Withdraw in Nervos DAO) and the error codes in `dao.c`.
- Studied the Spore protocol docs and the rules in the `spore-contract` source, and the DOB/0 format with the DOB Decoder Standalone Server.
- Read the Ecosystem Scripts section of the docs, mainly the pages on anyone-can-pay and `secp256k1_blake160_multisig_all`.
- With these, I have worked through the Beginner and Intermediate topics of the Handbook.

## Key Learnings

1. Nervos DAO compensation stops growing at phase 1 of the withdrawal, and only the free capacity earns it. I deposited 1,000 CKB, but the cell occupies 102 CKB, so 898 CKB earned compensation. Five epochs later the compensation was 29,811,018 shannons, and my own calculation from the two blocks' accumulated rates, `ccc.calcDaoProfit` and the RPC `calculate_dao_maximum_withdraw` all gave that number. Even though I withdrew in epoch 5, I could only claim from epoch 180 4/1000, a full 180-epoch cycle after the deposit.
2. Not every rule of a DAO withdrawal is checked by the DAO script. A wrong deposit block number, a smaller withdrawing cell and a claim one epoch too early were rejected by `dao.c` with error codes -20 and -17. A witness that points at the wrong header and a claim of 1 CKB more than allowed were rejected by the node itself, as `InvalidOutPoint` and `Overflow`, before the script ran.
3. A DOB stores only its DNA on chain. My spore held the 4 bytes `024b0539`, and the cluster names a decoder by its code hash. The DOB/0 decoder turned the DNA into Rogue, level 76 and power 14597 off chain. It is a RISC-V binary like a script, but it uses atomic instructions, which CKB does not allow on chain. Run with the on-chain instruction set, it stopped with `InvalidInstruction`.
4. The Spore contract makes a spore's content permanent. Rewriting the DNA while transferring it failed with error 61, an immortal spore could not be melted (error 65), and minting into a cluster owned by another account failed with error 7. Melting a normal spore gave back all 201 CKB of its cell to the owner.
5. A lock script can let other people add to a cell without letting them take from it. Account 7 added 5 CKB to account 6's anyone-can-pay cell without account 6's signature, but taking 1 CKB out, adding less than the 1 CKB minimum, splitting the cell into two and spending it without a matching output were all rejected. With multisig, a since value at the end of the lock args turns the same 2-of-3 lock into a time lock.

## Practical Progress

**Nervos DAO**

- Ran a private copy of the OffCKB devnet on other ports with the `IntegrationTest` RPC module added, so the script could make whole epochs with `generate_epochs`. The chain spec is the same, so the system scripts have the same hashes.
- Deposited 1,000 CKB, made 5 epochs and sent phase 1, then made 176 more epochs in 119 seconds and claimed 1000.2981055 CKB: the deposit plus 0.29811018 CKB compensation minus a 0.00000468 CKB fee.
- Tested six wrong transactions: two wrong phase 1 cells, a claim in the same epoch as phase 1 (`Immature`), a claim one epoch early, a wrong header index and an over-claim. Each one was rejected as expected.

**Spore and DOB/0**

- Created a cluster whose description sets up DOB/0 with three traits: Class from 1 byte (one of Warrior, Mage, Rogue, Healer), Level from 1 byte in the range 1 to 100, and Power from 2 bytes read as a little-endian number.
- Minted a spore into the cluster, transferred it to account 7 and melted it there. Tested seven wrong transactions with the error codes from `spore-contract`: an empty cluster name (52), no cluster cell dep (6), another account minting into the cluster (7), a changed DNA (61), a copied spore ID (63), empty content (66) and melting an immortal spore (65). Taking the spore back without the new owner's signature was rejected by the secp256k1 lock.
- ckb-debugger 1.1.1 could not run the DOB/0 decoder because of its atomic instructions, so I wrote a small runner with `ckb-vm` 0.24.15 that sets up the VM the way the standalone server does. On my spore it used 67,945 cycles, and a DNA cut to 2 bytes failed with decoder error 14.

**Ecosystem scripts**

- anyone-can-pay: opened a cell of 100 CKB with a minimum of 10^8 shannons per payment. Account 7 paid 5 CKB into it without a signature, and the four wrong payments failed with error codes -42, -42, -46 and -44 from `anyone_can_pay.c`. Account 6 then took everything out with a signature, and a signature from account 7 failed with -31.
- Multisig: sent 300 CKB to a 2-of-3 lock over accounts 6, 7 and 8. With one signature the lock failed with -11, because the second signature slot was still empty, and with two it went through. The witness lock was 194 bytes: 4 bytes of header, three key hashes and two signatures.
- Multisig with since: the same lock with an absolute block 50 in its args. Spending with since 0 failed with -24, spending at block 24 with since 50 was `Immature`, and after 26 more blocks the same signatures went through.

## What Felt Easy or Challenging

The DAO part was easier than I expected once the private chain could make epochs on demand, and the three ways of computing compensation agreeing to the shannon was reassuring. Spore took more work. CCC's spore package looks up clusters with its testnet or mainnet script list, so on the devnet it could not find my cluster, and I had to add the cluster cell and a cell with the owner's lock to the mint myself. The DOB/0 decoder also did not run in ckb-debugger, and I had to find out from the standalone server's code which instruction set it uses. In the anyone-can-pay part, the owner's own signed withdrawal first failed with error -101. That code means the secp256k1 data could not be loaded: on the devnet the anyone-can-pay cell dep holds only the script's code, while mainnet and testnet use a dep group. Adding the default lock's dep group fixed it.

## Next Steps

With the Beginner and Intermediate parts done, next I'll start on the Advanced part of the Handbook, beginning with SSRI. My next weekly report is scheduled for Thursday, 7 January 2027.

## Environment

CKB 0.208.0 on a private copy of an OffCKB devnet, `@ckb-ccc/core` 1.9.0 for the DAO part, `@ckb-ccc/core` 1.25.1 and `@ckb-ccc/spore` 1.6.19 for the Spore and ecosystem parts, Node.js 24.20.0, Rust 1.99.1 with `ckb-vm` 0.24.15, and ckb-debugger 1.1.1. The DOB/0 decoder binary (`code_hash_13cac78a….bin`, 70,288 bytes) comes from the sporeprotocol/dob-decoder-standalone-server repository at commit ac3c32e, and its blake2b hash matches the code hash in the cluster.

## Evidence

- Logs: [Nervos DAO](../evidence/week-8-dao-run.log), [Spore](../evidence/week-8-spore-run.log), [ecosystem scripts](../evidence/week-8-ecosystem-run.log)
- Code: [the lab script](../evidence/week-8-lab.sh), [shared devnet helpers](../evidence/week-8-chain.mjs), [DAO](../evidence/week-8-dao.mjs), [Spore](../evidence/week-8-spore.mjs), [ecosystem scripts](../evidence/week-8-ecosystem.mjs), [the DOB runner](../evidence/week-8-dob-runner.rs) and [its Cargo.toml](../evidence/week-8-dob-runner-Cargo.toml)
