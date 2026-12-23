#!/usr/bin/env node
// Week 8: two ecosystem lock scripts on a private copy of the devnet.
//
//   node week8-ecosystem.mjs
//
// anyone-can-pay: account 6 owns a cell that anyone may add CKB to without its
//   signature. Error codes from nervosnetwork/anyone-can-pay, c/anyone_can_pay.c.
// secp256k1_blake160_multisig_all: a 2-of-3 lock over accounts 6, 7 and 8, and the
//   same lock with a since value in its args, which holds the cell until a block.
// Lines marked SENT are committed; DRY RUN lines are only checked (see week-8-chain.mjs).
import { ccc, client, devnet, keys, ckb, rpc, send, dryRun, finish } from "./week-8-chain.mjs";

const alice = new ccc.SignerCkbPrivateKey(client, keys[6]);
const bob = new ccc.SignerCkbPrivateKey(client, keys[7]);
const carol = new ccc.SignerCkbPrivateKey(client, keys[8]);
const aliceLock = (await alice.getAddressObjSecp256k1()).script;
const bobLock = (await bob.getAddressObjSecp256k1()).script;
const carolLock = (await carol.getAddressObjSecp256k1()).script;
const fee = 10000n; // shannons, for the transactions this script balances by hand

// ---------------------------------------------------------------------------
console.log("-- 1. anyone-can-pay");
const acp = devnet.anyone_can_pay.script;
// args: account 6's blake160, then x = 8: every payment must add at least 10^8 shannons.
const acpLock = ccc.Script.from({ codeHash: acp.codeHash, hashType: acp.hashType, args: ccc.hexFrom(ccc.bytesConcat(aliceLock.args, "0x08")) });
console.log(`           lock args ${acpLock.args} (account 6's key hash + 08: at least 1 CKB per payment)`);
const opened = await send("account 6 opens an anyone-can-pay cell with 100 CKB", alice,
  ccc.Transaction.from({ outputs: [{ lock: acpLock, capacity: ccc.fixedPointFrom(100) }], outputsData: ["0x"] }));
let acpOut = { txHash: opened.hash, index: 0 };

// Account 7 spends the anyone-can-pay cell without account 6's key: the cell's witness
// stays empty and only account 7's own inputs are signed.
async function pay(outPoint, outputs) {
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: outPoint }], outputs, outputsData: outputs.map(() => "0x") });
  await tx.addCellDepInfos(client, acp.cellDeps);
  return tx;
}
const cap = (await client.getCell(acpOut)).cellOutput.capacity;
await dryRun("account 7 adds 0.5 CKB, below the 1 CKB minimum", "error code -42", bob,
  await pay(acpOut, [{ lock: acpLock, capacity: cap + ccc.fixedPointFrom("0.5") }]));
await dryRun("account 7 takes 1 CKB out", "error code -42", bob,
  await pay(acpOut, [{ lock: acpLock, capacity: cap - ccc.fixedPointFrom(1) }]));
await dryRun("account 7 pays enough but turns the cell into two", "error code -46", bob,
  await pay(acpOut, [{ lock: acpLock, capacity: cap + ccc.fixedPointFrom(5) }, { lock: acpLock, capacity: cap + ccc.fixedPointFrom(5) }]));
await dryRun("account 7 spends the cell and leaves no anyone-can-pay output", "error code -44", bob,
  await pay(acpOut, []));
const paid = await send("account 7 adds 5 CKB with no signature from account 6", bob,
  await pay(acpOut, [{ lock: acpLock, capacity: cap + ccc.fixedPointFrom(5) }]));
acpOut = { txHash: paid.hash, index: 0 };
const paidCell = await client.getCell(acpOut);
console.log(`           anyone-can-pay cell now holds ${ckb(paidCell.cellOutput.capacity)}`);

// Account 6 empties the cell with a signature. CCC's signer only knows the plain
// anyone-can-pay args, without the minimum byte, so the witness is signed by hand.
async function withdraw(signer, withSecpData = true) {
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: acpOut }],
    outputs: [{ lock: aliceLock, capacity: paidCell.cellOutput.capacity - fee }],
    outputsData: ["0x"],
  });
  await tx.addCellDepInfos(client, acp.cellDeps);
  // On the devnet, anyone-can-pay's cell dep holds only its code. Checking a signature
  // also needs the secp256k1 data cell, which is in the default lock's dep group.
  if (withSecpData) await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.Secp256k1Blake160);
  await tx.prepareSighashAllWitness(acpLock, 65, client);
  const { message, position } = await tx.getSignHashInfo(acpLock, client);
  tx.setWitnessArgsAt(position, ccc.WitnessArgs.from({ lock: await signer._signMessage(message) }));
  return tx;
}
await dryRun("account 6 signs, but the secp256k1 data cell is not a cell dep", "error code -101", null, await withdraw(alice, false));
await dryRun("account 7 signs a withdrawal from account 6's cell", "error code -31", null, await withdraw(bob));
await send("account 6 signs and takes everything out", null, await withdraw(alice));

// ---------------------------------------------------------------------------
console.log("\n-- 2. 2-of-3 multisig");
const members = [aliceLock.args, bobLock.args, carolLock.args];
const info = { publicKeyHashes: members, threshold: 2, mustMatch: 0 };
const opts = (since) => ({ since, scriptInfos: [ccc.KnownScript.Secp256k1Multisig] });
const multisig = (key, since) => new ccc.SignerMultisigCkbPrivateKey(client, key, info, opts(since));
const msLock = (await multisig(keys[6]).getRecommendedAddressObj()).script;
console.log(`           multisig script: S=0 R=0 M=2 N=3 + 3 key hashes; lock args = blake160 of it = ${msLock.args}`);
const funded = await send("account 6 sends 300 CKB to the 2-of-3 lock", alice,
  ccc.Transaction.from({ outputs: [{ lock: msLock, capacity: ccc.fixedPointFrom(300) }], outputsData: ["0x"] }));

async function spend(lock, outPoint, firstKey, since) {
  const first = multisig(firstKey, since);
  const cell = await client.getCell(outPoint);
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: outPoint, since: since ? ccc.Since.from(since).toNum() : 0 }],
    outputs: [{ lock: bobLock, capacity: cell.cellOutput.capacity - fee }],
    outputsData: ["0x"],
  });
  await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.Secp256k1Multisig);
  return first.signOnlyTransaction(await first.prepareTransaction(tx));
}
const one = await spend(msLock, { txHash: funded.hash, index: 0 }, keys[6]);
await dryRun("only account 6 signs", "ValidationFailure", null, one);
const two = await multisig(keys[8]).signOnlyTransaction(one);
console.log(`           witness lock: ${ccc.bytesFrom(ccc.WitnessArgs.fromBytes(two.witnesses[0]).lock).length} bytes = 4 + 3 x 20 key hashes + 2 x 65 signatures`);
await send("accounts 6 and 8 sign; account 7 receives 300 CKB minus the fee", null, two);

console.log("\n-- 3. The same 2-of-3 lock with a since value in its args");
const tipNow = (await client.getTipHeader()).number;
const since = { relative: "absolute", metric: "blockNumber", value: tipNow + 30n };
const tlLock = (await multisig(keys[6], since).getRecommendedAddressObj()).script;
console.log(`           lock args ${tlLock.args}: 20-byte hash + 8-byte since (absolute block ${since.value})`);
const tl = await send("account 6 sends 200 CKB to the time-locked 2-of-3 lock", alice,
  ccc.Transaction.from({ outputs: [{ lock: tlLock, capacity: ccc.fixedPointFrom(200) }], outputsData: ["0x"] }));
const tlOut = { txHash: tl.hash, index: 0 };
const signedBoth = async (s) => multisig(keys[8], since).signOnlyTransaction(await spend(tlLock, tlOut, keys[6], s));
await dryRun("accounts 6 and 8 sign but the input since is 0", "ValidationFailure", null, await signedBoth(null));
await dryRun(`input since = block ${since.value} while the tip is block ${(await client.getTipHeader()).number}`, "Immature", null, await signedBoth(since));
const wait = Number(since.value - (await client.getTipHeader()).number);
for (let i = 0; i < wait; i++) await rpc("generate_block");
console.log(`           made ${wait} blocks; tip is block ${(await client.getTipHeader()).number}`);
await send("the same two signatures and since once the block is reached", null, await signedBoth(since));

console.log(`\naccount 7 now has ${ckb(await client.getBalance([bobLock]))}`);
finish();
