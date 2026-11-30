# Week 4: Build a Simple Lock and the CCC Playground

**Name:** sonson0910

**Week ending:** 3 December 2026

**Reporting period:** 27 November to 3 December 2026

## Courses Completed

- Completed the Build a Simple Lock tutorial, the last Beginner tutorial in the Handbook.
- Used the CCC Playground to build transactions with CCC.

## Key Learnings

1. A lock script runs only when a cell that uses it is spent. Depositing 300 CKB to my hash-lock address did not run the hash lock at all: the deposit's 1,651,512 cycles came from the sender's secp256k1 lock. Spending that cell ran `hash-lock.bc` in ckb-js-vm and took 13,084,071 cycles, about eight times as many. In a test, the node also accepted 200 CKB sent to a lock whose code is on no cell, even though nobody could ever spend that CKB.
2. Anyone who knows the preimage can spend a hash-lock cell, and spending one puts the preimage on the chain. My transfer's witness holds `Hello CKB` in plain text, with no signature next to it. In a test, devnet account 2, which never knew the preimage, could take the whole 200.99999508 CKB change cell with the preimage read from the chain. A wrong preimage fails with error 11 and the node rejects the whole transaction, so the cells stay live.
3. The hash-lock args are 67 bytes: 2 flag bytes for ckb-js-vm, the 32-byte code hash of `hash-lock.bc`, 1 hash-type byte and the 32-byte blake2b hash of the preimage. With 8 bytes of capacity, the lock's own 32-byte code hash and its 1-byte hash type, a cell under this lock needs 108 CKB. The node rejected change of 50 CKB, and in the Playground CCC set an output with no capacity to exactly 108 CKB.

## Practical Progress

I ran the `simple-lock` example from the docs repo against the local OffCKB devnet.

- Built the hash-lock script, written in TypeScript, into bytecode for ckb-js-vm. Both mock tests passed in ckb-debugger: the correct preimage ran with result 0 in 13,086,867 cycles, and a wrong one exited with code 11. Then I deployed `hash-lock.bc` to the devnet. The code cell stores 27,810 bytes and holds 27,871 CKB. Its blake2b hash, `0xcd262cb3...3519`, is the code hash every hash-lock address carries in its args.
- Chose `Hello CKB` as the preimage in the dApp. Its hash is `0x313474f1...451f`. Deposited 300 CKB to the hash-lock address with `offckb deposit`.
- In the dApp, I first tried the wrong preimage `Hello Nervos`. It failed with error 11, and the 300 CKB stayed where it was. With `Hello CKB` my transfer committed: 99 CKB went to devnet account 1 and 200.99999508 CKB went back to the same hash lock as change, for a fee of 492 shannons. I replayed the transfer in ckb-debugger with `offckb debug` and got result 0 with 13,084,071 cycles.
- After the lab, I checked the hash lock with four test transactions. The node verified each one with `test_tx_pool_accept` and did not commit any of them. All four gave the expected result.
- In the CCC Playground on Testnet, I ran the default example with the read-only example wallet. It builds a 100 CKB transfer in three steps. `completeInputsByCapacity` added two 61 CKB inputs. `completeFeeBy` then added a third, because the 22 CKB left over is too little for a change cell, and set the fee to 552 shannons at 1,000 shannons/KB.
- Then I ran a short snippet in the Playground that rebuilds the hash-lock address for `Hello CKB` on Testnet. The preimage hash and the 67-byte args are the same as on the devnet. The address is different only because ckb-js-vm has a different code hash on Testnet.

## What Felt Easy or Challenging

Once the example was running, the dApp steps were short: one deposit command, then a wrong and a right preimage. The error for the wrong one says plainly that the preimage does not match and that the original cells are still live. Getting the example installed took me longer. pnpm 11 stopped the install because three dependencies (esbuild, secp256k1 and unrs-resolver) have build scripts that had not been approved. I set them to `false` under `allowBuilds` in `pnpm-workspace.yaml`, the install finished, and the build and tests still passed. In the Playground, Run stops until a wallet is connected, but I could follow every step with the read-only example wallet.

## Next Steps

That finishes the Handbook's Beginner tutorials. Next I'll start the Intermediate section with the Script development course, beginning with the validation model and script basics. My next weekly report is scheduled for Thursday, 10 December 2026.

## Environment

Local OffCKB 0.4.13 devnet (CKB 0.208.0). The `simple-lock` example from nervosnetwork/docs.nervos.org, installed with pnpm 11.20.0. Its hash-lock script runs on ckb-js-vm, and its Next.js 15.5.28 frontend, served locally on port 3000, uses `@ckb-ccc/core` 1.12.2. The CCC Playground at https://live.ckbccc.com on Testnet.

## Evidence

These transaction hashes belong to the local devnet.

1. `0x6a39112e14369f76026b14f6cbe7de7f53890740efc7a5181910be8a6d464d8d` deployed `hash-lock.bc`. Committed in block 2012, using 1,660,330 cycles.
2. `0x7e884cd144d4d7f256c3420cac197f2bb4002435e91313b119af20f08085bc2e` deposited 300 CKB to the hash-lock address. Committed in block 2029, using 1,651,512 cycles.
3. `0x93dbc52fd3a33285345b3c88c80d764d7508c5a4c2c140381087ccabf675adbc` revealed the preimage and sent 99 CKB to account 1. Committed in block 2105, using 13,084,071 cycles.

Lab run, with the three transactions broken down: [lab log](../evidence/week-4-lock-run.log). Hash-lock tests: [output of the four test transactions](../evidence/week-4-hashlock-checks.log). Playground: [snippet](../evidence/week-4-playground-hash-lock.ts) and [output](../evidence/week-4-playground-output.log).

![Simple Lock dApp rejecting a wrong preimage](../images/week-4-lock-wrong-preimage.png)

![Simple Lock dApp after the transfer committed](../images/week-4-lock-committed.png)

![CCC Playground running the default example](../images/week-4-playground-default.png)

![Hash-lock snippet in the CCC Playground](../images/week-4-playground-hash-lock.png)
