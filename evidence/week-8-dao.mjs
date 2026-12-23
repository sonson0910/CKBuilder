#!/usr/bin/env node
// Week 8: deposit to Nervos DAO, withdraw and claim, on a private copy of the devnet.
//
//   node week8-dao.mjs
//
// The node listens on 127.0.0.1:28114 and has the IntegrationTest RPC module, so the
// script makes blocks and whole epochs itself with generate_block and generate_epochs.
// Lines marked SENT are committed. Lines marked DRY RUN are checked by the node with
// test_tx_pool_accept and never committed. The private key of account 6 comes from
// `offckb accounts` and is never printed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("docs-examples/examples/dApp/xudt/package.json", import.meta.url));
const { ccc } = require("@ckb-ccc/core");

const URL_RPC = "http://127.0.0.1:28114";
const devnet = JSON.parse(readFileSync(new URL("docs-examples/examples/dApp/xudt/system-scripts.json", import.meta.url))).devnet;
const client = new ccc.ClientPublicTestnet({
  url: URL_RPC,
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
const signer = new ccc.SignerCkbPrivateKey(client, keys[6]);
const lock = (await signer.getAddressObjSecp256k1()).script;
const daoType = await client.getKnownScript(ccc.KnownScript.NervosDao);
const dao = { codeHash: daoType.codeHash, hashType: daoType.hashType, args: "0x" };

let id = 0;
async function rpc(method, params = []) {
  const res = await fetch(URL_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

const ckb = (shannons) => ccc.fixedPointToString(shannons) + " CKB";
const epochText = ([n, i, l]) => `${n} ${i}/${l}`;
const short = (e) => String(e.message ?? e).replace(/\s+/g, " ").replace(/^.*?(TransactionFailedToVerify|PoolRejected)/, "$1").slice(0, 260);
let failures = 0;
const seconds = (t) => `${((Date.now() - t) / 1000).toFixed(0)} s`;

async function tip() {
  return client.getTipHeader();
}

// Mines until the transaction is committed: it is proposed in one block and committed
// at least two blocks later.
async function commit(hash) {
  for (let i = 0; i < 20; i++) {
    await rpc("generate_block");
    const res = await client.getTransactionNoCache(hash);
    if (res?.status === "committed") return client.getTransactionWithHeader(hash);
  }
  throw new Error(`${hash} was not committed`);
}

async function send(name, tx, signed = false) {
  if (!signed) tx = await complete(tx);
  const cycles = await client.sendTransactionDry(tx, "passthrough");
  const hash = await client.sendTransaction(tx, "passthrough");
  const { header } = await commit(hash);
  console.log(`SENT     ${name}\n           tx ${hash}, ${cycles} cycles, block ${header.number}, epoch ${epochText(header.epoch)}`);
  return { hash, header };
}

async function complete(tx) {
  await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.Secp256k1Blake160, ccc.KnownScript.NervosDao);
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer, 1000);
  return signer.signTransaction(tx);
}

// expect is the text that must appear in the rejection.
async function dryRun(name, expect, tx) {
  let detail;
  try {
    detail = `accepted (EXPECTED ${expect}): ${await client.sendTransactionDry(tx, "passthrough")} cycles`;
    failures++;
  } catch (e) {
    detail = `rejected: ${short(e)}`;
    if (!String(e.message ?? e).includes(expect)) {
      detail += `\n           (EXPECTED ${expect})`;
      failures++;
    }
  }
  console.log(`DRY RUN  ${name}\n           ${detail}`);
}

function daoField(header) {
  const d = header.dao;
  return `C ${ckb(d.c)}, AR ${d.ar}, S ${ckb(d.s)}, U ${ckb(d.u)}`;
}

// ---------------------------------------------------------------------------
console.log(`account 6 has ${ckb(await client.getBalance([lock]))}`);

console.log("\n-- 1. Deposit 1,000 CKB");
const deposit = ccc.Transaction.from({
  outputs: [{ lock, type: dao, capacity: ccc.fixedPointFrom(1000) }],
  outputsData: ["0x0000000000000000"],
});
const D = await send("deposit 1,000 CKB in a cell with the DAO type script and 8 zero bytes of data", deposit);
const depositOut = { txHash: D.hash, index: 0 };
const depositCell = await client.getCell(depositOut);
const occupied = depositCell.cellOutput.capacity - depositCell.capacityFree;
console.log(`           occupied ${ckb(occupied)}, so ${ckb(depositCell.capacityFree)} earns compensation`);
console.log(`           dao field of the deposit block: ${daoField(D.header)}`);

console.log("\n-- 2. Withdraw, phase 1, five epochs later");
let started = Date.now();
await rpc("generate_epochs", ["0x5"]);
console.log(`           made 5 epochs in ${seconds(started)}, now at block ${(await tip()).number}`);
const phase1 = (number, capacity = depositCell.cellOutput.capacity) =>
  ccc.Transaction.from({
    inputs: [{ previousOutput: depositOut }],
    outputs: [{ lock, type: dao, capacity }],
    outputsData: [ccc.hexFrom(ccc.numLeToBytes(number, 8))],
    headerDeps: [D.header.hash],
  });
await dryRun("data holds a wrong deposit block number", "error code -20", await complete(phase1(D.header.number - 1n)));
await dryRun("withdrawing cell has 1 CKB less than the deposit", "error code -20", await complete(phase1(D.header.number, ccc.fixedPointFrom(999))));
const W = await send("phase 1: the same capacity, data = deposit block number", phase1(D.header.number));
const withdrawOut = { txHash: W.hash, index: 0 };
console.log(`           dao field of the withdraw block: ${daoField(W.header)}`);

console.log("\n-- 3. Compensation, three ways");
const free = depositCell.capacityFree;
const byHand = (free * W.header.dao.ar) / D.header.dao.ar - free;
const byCcc = ccc.calcDaoProfit(free, D.header, W.header);
const byNode = ccc.numFrom(await rpc("calculate_dao_maximum_withdraw", [
  { tx_hash: depositOut.txHash, index: "0x0" },
  W.header.hash,
])) - depositCell.cellOutput.capacity;
console.log(`           free capacity x AR(withdraw) / AR(deposit) - free capacity: ${byHand} shannons`);
console.log(`           ccc.calcDaoProfit:                                       ${byCcc} shannons`);
console.log(`           RPC calculate_dao_maximum_withdraw minus the deposit:    ${byNode} shannons`);
if (byHand !== byCcc || byCcc !== byNode) {
  console.log("           (EXPECTED all three to match)");
  failures++;
}
const claimEpoch = ccc.calcDaoClaimEpoch(D.header, W.header);
console.log(`           deposited in epoch ${epochText(D.header.epoch)}, withdrew in ${epochText(W.header.epoch)}, can claim from ${epochText(claimEpoch)}`);

console.log("\n-- 4. Claim, phase 2");
const sinceOf = (epoch) => ccc.Since.from({ relative: "absolute", metric: "epoch", value: ccc.numFrom(ccc.epochToHex(epoch)) }).toNum();
async function claim(epoch, { headerIndex = 0, extra = 0n } = {}) {
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: withdrawOut, since: sinceOf(epoch) }],
    outputs: [],
    headerDeps: [D.header.hash, W.header.hash],
  });
  tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({ inputType: ccc.hexFrom(ccc.numLeToBytes(headerIndex, 8)) }));
  await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.Secp256k1Blake160, ccc.KnownScript.NervosDao);
  await tx.completeFeeChangeToLock(signer, lock, 1000);
  if (extra) tx.outputs[0].capacity += extra;
  return signer.signTransaction(tx);
}
await dryRun("claim at once, in the same epoch as phase 1", "Immature", await claim(claimEpoch));

const now = (await tip()).epoch[0];
started = Date.now();
await rpc("generate_epochs", [ccc.numToHex(claimEpoch[0] - now + 1n)]);
const after = await tip();
console.log(`           made ${claimEpoch[0] - now + 1n} epochs in ${seconds(started)}, now at block ${after.number}, epoch ${epochText(after.epoch)}`);
const early = [claimEpoch[0] - 1n, claimEpoch[1], claimEpoch[2]];
await dryRun(`since is one epoch too early (${epochText(early)})`, "error code -17", await claim(early));
// The node computes the DAO withdraw amount itself while it checks capacity, before any
// script runs, so these two are rejected by the node and not by the DAO script.
await dryRun("witness points at the withdraw header instead of the deposit header", "InvalidOutPoint", await claim(claimEpoch, { headerIndex: 1 }));
await dryRun("take 1 CKB more than the compensation", "Overflow", await claim(claimEpoch, { extra: ccc.fixedPointFrom(1) }));
const claimTx = await claim(claimEpoch);
const received = claimTx.outputs[0].capacity;
await send("phase 2: since = claim epoch, header_deps = deposit and withdraw blocks", claimTx, true);
console.log(`           received ${ckb(received)}: ${ckb(depositCell.cellOutput.capacity)} deposit + ${ckb(byNode)} compensation - ${ckb(depositCell.cellOutput.capacity + byNode - received)} fee`);

console.log(failures ? `\n${failures} check(s) did NOT behave as expected.` : "\nEvery check behaved as expected.");
process.exit(failures ? 1 : 0);
