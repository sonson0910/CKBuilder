#!/usr/bin/env node
// Week 6: deploy the sUDT script behind a Type ID on the OffCKB devnet, issue one
// token that refers to the script by type hash and one by data hash, then upgrade
// the script and see what each token does.
//
//   node week6-typeid.mjs <sudt binary> <sudt-v2 binary>
//
// Lines marked SENT are committed to the devnet. Lines marked DRY RUN are checked by
// the node with test_tx_pool_accept and never committed. Account 4 deploys and
// issues, account 5 holds the tokens, account 6 is a stranger. Private keys come
// from `offckb accounts` and are never printed.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(HERE, "docs-examples/examples/dApp/xudt/package.json"));
const { ccc } = require("@ckb-ccc/core");
const devnet = require("./system-scripts.json").devnet;
const [v1, v2] = process.argv.slice(2).map((f) => ccc.hexFrom(readFileSync(f)));

const client = new ccc.ClientPublicTestnet({
  url: "http://127.0.0.1:8114",
  scripts: {
    [ccc.KnownScript.Secp256k1Blake160]: devnet.secp256k1_blake160_sighash_all.script,
    [ccc.KnownScript.Secp256k1Multisig]: devnet.secp256k1_blake160_multisig_all.script,
    [ccc.KnownScript.AnyoneCanPay]: devnet.anyone_can_pay.script,
    [ccc.KnownScript.OmniLock]: devnet.omnilock.script,
    [ccc.KnownScript.XUdt]: devnet.xudt.script,
    [ccc.KnownScript.NervosDao]: devnet.dao.script,
  },
});
const listing = execFileSync("offckb", ["accounts", "--show-private-keys"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
});
const keys = [...listing.matchAll(/^privkey: (0x[0-9a-fA-F]{64})$/gm)].map((m) => m[1]);
const [deployer, holder, stranger] = [4, 5, 6].map((i) => new ccc.SignerCkbPrivateKey(client, keys[i]));
const lockOf = async (signer) => (await signer.getAddressObjSecp256k1()).script;
const [deployerLock, holderLock, strangerLock] = await Promise.all([deployer, holder, stranger].map(lockOf));

const u128 = (n) => ccc.hexFrom(ccc.numLeToBytes(n, 16));
const withMemo = (n) => ccc.hexFrom(ccc.bytesConcat(u128(n), ccc.bytesFrom("memo", "utf8")));
const codeDep = (outPoint) => ({ outPoint, depType: "code" });
const short = (e) => String(e.message ?? e).replace(/\s+/g, " ").slice(0, 330);
let failures = 0;

async function complete(signer, tx) {
  // Inputs can belong to someone other than the signer, so add the lock's code here.
  // Without it a transaction fails for a missing dep before any signature is checked.
  await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.Secp256k1Blake160);
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer, 2000);
  return signer.signTransaction(tx);
}

// Put signer's signature on an input that belongs to `lock`, whoever owns it.
const signFor = (lock) => async (signer, tx) => {
  const ready = await complete(signer, tx);
  await ready.prepareSighashAllWitness(lock, 65, client);
  const { message, position } = await ready.getSignHashInfo(lock, client);
  const witness = ready.getWitnessArgsAt(position);
  witness.lock = await signer._signMessage(message);
  ready.setWitnessArgsAt(position, witness);
  return ready;
};

async function send(name, signer, tx) {
  const signed = await complete(signer, tx);
  const cycles = await client.sendTransactionDry(signed, "passthrough");
  const hash = await client.sendTransaction(signed, "passthrough");
  await client.waitTransaction(hash, 0, 120000);
  console.log(`SENT     ${name}\n           tx ${hash}, ${cycles} cycles`);
  return hash;
}

// expect is "accepted" or the text that must appear in the rejection.
async function dryRun(name, expect, signer, tx, finish = complete) {
  let result, detail;
  try {
    detail = `${await client.sendTransactionDry(await finish(signer, tx), "passthrough")} cycles`;
    result = "accepted";
  } catch (e) {
    result = "rejected";
    detail = short(e);
  }
  const ok = expect === "accepted" ? result === expect : result === "rejected" && detail.includes(expect);
  if (!ok) failures++;
  console.log(`DRY RUN  ${name}\n           ${result}${ok ? "" : ` (EXPECTED ${expect})`}: ${detail}`);
}

console.log("-- 1. Deploy sudt (version 1) in a cell with a Type ID");
const deploy = ccc.Transaction.from({
  outputs: [{ lock: deployerLock, type: { codeHash: devnet.type_id.script.codeHash, hashType: "type", args: "0x" + "00".repeat(32) } }],
  outputsData: [v1],
});
// The args are the hash of the first input and the output's index, so pick inputs first.
await deploy.completeInputsByCapacity(deployer);
deploy.outputs[0].type.args = ccc.hashTypeId(deploy.inputs[0], 0);
const typeId = deploy.outputs[0].type.clone();
const codeV1 = { txHash: await send("account 4 deploys version 1", deployer, deploy), index: 0 };
console.log(`           Type ID args ${typeId.args}`);
console.log(`           type hash    ${typeId.hash()}`);
console.log(`           data hash    ${ccc.hashCkb(v1)}`);

console.log("\n-- 2. Issue 100 of two tokens to account 5. Both run the same script today");
const byType = ccc.Script.from({ codeHash: typeId.hash(), hashType: "type", args: deployerLock.hash() });
const byData = ccc.Script.from({ codeHash: ccc.hashCkb(v1), hashType: "data2", args: deployerLock.hash() });
const issueHash = await send("account 4 issues token T (hash_type type) and token D (hash_type data2)", deployer, ccc.Transaction.from({
  cellDeps: [codeDep(codeV1)],
  outputs: [{ lock: holderLock, type: byType }, { lock: holderLock, type: byData }],
  outputsData: [u128(100), u128(100)],
}));
const move = (index, type, data, code) => ccc.Transaction.from({
  cellDeps: [codeDep(code)],
  inputs: [{ previousOutput: { txHash: issueHash, index } }],
  outputs: [{ lock: holderLock, type }],
  outputsData: [data],
});
await dryRun("account 5 moves token T with a memo after the amount", "Type, cause: ValidationFailure: see error code -1 ", holder, move(0, byType, withMemo(100), codeV1));
await dryRun("account 5 moves token D with a memo after the amount", "Type, cause: ValidationFailure: see error code -1 ", holder, move(1, byData, withMemo(100), codeV1));

console.log("\n-- 3. Who can touch the Type ID cell");
const replaceCode = (outputs) => ccc.Transaction.from({
  inputs: [{ previousOutput: codeV1 }],
  outputs,
  outputsData: outputs.map(() => v2),
});
await dryRun("account 6 creates a second cell with the same Type ID", "Type, cause: ValidationFailure: see error code -3 ", stranger, ccc.Transaction.from({
  outputs: [{ lock: strangerLock, type: typeId }],
  outputsData: ["0x00"],
}));
// In the secp256k1 lock, -3 is a missing witness and -31 a signature from another key.
await dryRun("account 6 upgrades the cell with no signature", "Lock, cause: ValidationFailure: see error code -3 ", stranger, replaceCode([{ lock: strangerLock, type: typeId }]));
await dryRun("account 6 upgrades the cell with its own signature", "Lock, cause: ValidationFailure: see error code -31 ", stranger, replaceCode([{ lock: strangerLock, type: typeId }]), signFor(deployerLock));
await dryRun("account 4 splits the cell into two with the same Type ID", "Type, cause: ValidationFailure: see error code -2 ", deployer, replaceCode([{ lock: deployerLock, type: typeId }, { lock: deployerLock, type: typeId }]));
await dryRun("account 4 destroys the cell", "accepted", deployer, ccc.Transaction.from({
  inputs: [{ previousOutput: codeV1 }],
  outputs: [{ lock: deployerLock }],
  outputsData: ["0x"],
}));

console.log("\n-- 4. Upgrade: spend the cell and put version 2 in the new one");
const codeV2 = { txHash: await send("account 4 upgrades the script to version 2", deployer, replaceCode([{ lock: deployerLock, type: typeId }])), index: 0 };
const { cellOutput, outputData } = await client.getCellLive(codeV2, true);
console.log(`           type hash    ${cellOutput.type.hash()} (${cellOutput.type.hash() === typeId.hash() ? "unchanged" : "CHANGED"})`);
console.log(`           data hash    ${ccc.hashCkb(outputData)}`);

console.log("\n-- 5. The two tokens after the upgrade");
await dryRun("account 5 moves token D, using the new code cell", "Type, cause: ScriptNotFound", holder, move(1, byData, u128(100), codeV2));
await dryRun("account 5 moves token D, using the old code cell", "TransactionFailedToResolve", holder, move(1, byData, u128(100), codeV1));
const movedT = await send("account 5 moves token T with a memo after the amount", holder, move(0, byType, withMemo(100), codeV2));

console.log("\n-- 6. Anyone can put version 1 back on the chain for token D");
const codeAgain = {
  txHash: await send("account 6 deploys the version 1 binary in a plain cell", stranger, ccc.Transaction.from({
    outputs: [{ lock: strangerLock }],
    outputsData: [v1],
  })),
  index: 0,
};
await dryRun("account 5 moves token D with a memo, using account 6's cell", "Type, cause: ValidationFailure: see error code -1 ", holder, move(1, byData, withMemo(100), codeAgain));
await send("account 5 moves token D, using account 6's cell", holder, move(1, byData, u128(100), codeAgain));

console.log("\n-- 7. Account 4 destroys the Type ID cell, then account 6 tries to help token T");
await send("account 4 destroys the Type ID cell", deployer, ccc.Transaction.from({
  inputs: [{ previousOutput: codeV2 }],
  outputs: [{ lock: deployerLock }],
  outputsData: ["0x"],
}));
const plainV2 = {
  txHash: await send("account 6 deploys the version 2 binary in a plain cell", stranger, ccc.Transaction.from({
    outputs: [{ lock: strangerLock }],
    outputsData: [v2],
  })),
  index: 0,
};
await dryRun("account 5 moves token T, using account 6's cell", "Type, cause: ScriptNotFound", holder, ccc.Transaction.from({
  cellDeps: [codeDep(plainV2)],
  inputs: [{ previousOutput: { txHash: movedT, index: 0 } }],
  outputs: [{ lock: holderLock, type: byType }],
  outputsData: [u128(100)],
}));
await dryRun("account 4 creates a new cell with the old Type ID", "Type, cause: ValidationFailure: see error code -3 ", deployer, ccc.Transaction.from({
  outputs: [{ lock: deployerLock, type: typeId }],
  outputsData: [v2],
}));

console.log(failures ? `\n${failures} dry run(s) did NOT behave as expected` : "\nEvery dry run behaved as expected.");
process.exit(failures ? 1 : 0);
