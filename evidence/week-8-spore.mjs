#!/usr/bin/env node
// Week 8: a DOB/0 cluster and its spores on a private copy of the devnet.
//
//   node week8-spore.mjs <dob-runner binary> <DOB/0 decoder binary>
//
// Account 6 owns the cluster and mints spores; account 7 is a second user.
// Lines marked SENT are committed; DRY RUN lines are only checked (see week-8-chain.mjs).
// The error codes come from sporeprotocol/spore-contract, lib/errors/src/error.rs.
// CCC looks clusters up with its testnet script list, which has other hashes than the
// devnet, so this script puts the cluster cell into the transaction itself
// (clusterMode "skip" plus the same steps CCC's "lockProxy" mode takes).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ccc, client, devnet, keys, ckb, send, dryRun, liveCell, finish } from "./week-8-chain.mjs";

const require = createRequire(new URL("week8-js/package.json", import.meta.url));
const { spore } = require("@ckb-ccc/spore");
const sporeA = require("@ckb-ccc/spore/advanced");

const [runner, decoderPath] = process.argv.slice(2);
// The devnet build of spore-contract expects a cobuild action in the witness, so
// cobuild is on, as in CCC's own testnet and mainnet entries.
const sporeInfo = { ...devnet.spore.script, cobuild: true };
const clusterInfo = { ...devnet.spore_cluster.script, cobuild: true };

const alice = new ccc.SignerCkbPrivateKey(client, keys[6]);
const bob = new ccc.SignerCkbPrivateKey(client, keys[7]);
const aliceLock = (await alice.getAddressObjSecp256k1()).script;
const bobLock = (await bob.getAddressObjSecp256k1()).script;

// The cluster joins a mint the way CCC's lockProxy mode does it: the cluster cell is a
// cell dep, and a cell with the cluster's lock is spent and recreated.
async function withCluster(tx, signer, cluster) {
  tx.addCellDeps({ outPoint: cluster.outPoint, depType: "code" });
  await tx.addCellDepInfos(client, clusterInfo.cellDeps);
  const { script } = await signer.getRecommendedAddressObj();
  await tx.completeInputsAddOne(signer);
  tx.addOutput({ lock: script });
  return tx;
}

async function mint(signer, data, { cluster, to } = {}) {
  let tx = ccc.Transaction.from({});
  if (cluster) tx = await withCluster(tx, signer, cluster);
  return spore.createSpore({ signer, data, to, tx, clusterMode: "skip", scriptInfo: sporeInfo });
}

const scripts = [sporeInfo];

// ---------------------------------------------------------------------------
console.log(`account 6 (cluster owner) has ${ckb(await client.getBalance([aliceLock]))}`);
console.log(`account 7 (second user) has ${ckb(await client.getBalance([bobLock]))}`);

console.log("\n-- 1. A DOB/0 cluster");
const decoderBytes = readFileSync(decoderPath);
const decoderHash = ccc.hashCkb(decoderBytes);
console.log(`           decoder ${decoderPath.split("/").pop()}: ${decoderBytes.length} bytes, ckb blake2b ${decoderHash}`);
const pattern = [
  { traitName: "Class", dobType: "String", dnaOffset: 0, dnaLength: 1, patternType: "options", traitArgs: ["Warrior", "Mage", "Rogue", "Healer"] },
  { traitName: "Level", dobType: "Number", dnaOffset: 1, dnaLength: 1, patternType: "range", traitArgs: [1, 100] },
  { traitName: "Power", dobType: "Number", dnaOffset: 2, dnaLength: 2, patternType: "rawNumber" },
];
const description = spore.dob.encodeClusterDescriptionForDob0({
  description: "CKBuilder week 8 heroes",
  dob: { ver: 0, decoder: { type: "code_hash", hash: decoderHash }, pattern },
});
console.log(`           cluster description (${description.length} bytes): ${description}`);
await dryRun(
  "a cluster with an empty name",
  "error code 52",
  alice,
  (await spore.createSporeCluster({ signer: alice, data: { name: "", description }, scriptInfo: clusterInfo })).tx,
);
const C = await spore.createSporeCluster({ signer: alice, data: { name: "Week 8 Heroes", description }, scriptInfo: clusterInfo });
const clusterSent = await send("create the cluster; its type args are a Type ID, so the cluster id is unique", alice, C.tx);
const clusterOut = { txHash: clusterSent.hash, index: 0 };
const cluster = await client.getCell(clusterOut);
console.log(`           cluster id ${C.id}`);
console.log(`           cluster cell: ${ckb(cluster.cellOutput.capacity)}, ${ccc.bytesFrom(cluster.outputData).length} bytes of data`);

console.log("\n-- 2. Mint a DOB in the cluster and decode it");
const dna = "02" + "4b" + "0539"; // Class byte 2, Level byte 0x4b, Power bytes 05 39
const dobData = { contentType: "dob/0", content: ccc.bytesFrom(spore.dob.encodeDna(dna)), clusterId: C.id };
console.log(`           spore content: ${ccc.bytesTo(dobData.content, "utf8")}`);
await dryRun("mint into the cluster without the cluster cell as a cell dep", "error code 6", alice,
  (await mint(alice, dobData)).tx);
await dryRun("account 7 mints into account 6's cluster", "error code 7", bob,
  (await mint(bob, dobData, { cluster })).tx);
const M = await mint(alice, dobData, { cluster, to: aliceLock });
const mintSent = await send("account 6 mints spore #1 with the cluster cell as a cell dep and a cell of its own lock spent and recreated", alice, M.tx);
const sporeCell = (await spore.findSpore(client, M.id, scripts)).cell;
console.log(`           spore id ${M.id}`);
console.log(`           spore cell: ${ckb(sporeCell.cellOutput.capacity)}, ${ccc.bytesFrom(sporeCell.outputData).length} bytes of data`);

// Off-chain rendering, the way dob-decoder-standalone-server does it: read the cluster
// from the chain, check the decoder hash it names, run the decoder with DNA + pattern.
const onChain = sporeA.unpackToRawClusterData(cluster.outputData);
const desc = JSON.parse(onChain.description);
// DOB/0 content is either a JSON string or {"dna": ...}; CCC's encodeDna writes the first.
const content = JSON.parse(ccc.bytesTo(sporeA.unpackToRawSporeData(sporeCell.outputData).content, "utf8"));
const onChainDna = typeof content === "string" ? content : content.dna;
console.log(`           cluster on chain names decoder ${desc.dob.decoder.hash}; the file matches: ${desc.dob.decoder.hash === decoderHash}`);
const render = (dnaHex, ...extra) => {
  try {
    return execFileSync(runner, [decoderPath, dnaHex, JSON.stringify(desc.dob.pattern), ...extra], { encoding: "utf8" });
  } catch (e) {
    return e.stdout;
  }
};
console.log(render(onChainDna).trim().replace(/^/gm, "           decoder: "));
console.log("           same decoder with the instruction set scripts get on chain (no A extension):");
console.log(render(onChainDna, "--chain-isa").trim().replace(/^/gm, "           decoder: "));
console.log("           the same DNA cut to 2 bytes:");
console.log(render(onChainDna.slice(0, 4)).trim().replace(/^/gm, "           decoder: "));

console.log("\n-- 3. Transfer and immutability");
const T = await spore.transferSpore({ signer: alice, id: M.id, to: bobLock, scripts });
await send("account 6 transfers spore #1 to account 7", alice, T.tx);
const back = (await spore.transferSpore({ signer: bob, id: M.id, to: bobLock, scripts })).tx;
back.outputsData[0] = ccc.hexFrom(sporeA.packRawSporeData({ ...dobData, content: ccc.bytesFrom(spore.dob.encodeDna("03640fff")) }));
await dryRun("account 7 rewrites the DNA while it moves the spore", "error code 61", bob, back);
const stolen = (await spore.transferSpore({ signer: alice, id: M.id, to: aliceLock, scripts })).tx;
await dryRun("account 6 takes spore #1 back without account 7's signature", "ValidationFailure", alice, stolen);

console.log("\n-- 4. Spore ids and immortal spores");
const forged = (await mint(alice, { contentType: "text/plain", content: ccc.bytesFrom("forged id", "utf8") })).tx;
forged.outputs[0].type.args = M.id;
await dryRun("a new spore whose id copies spore #1 instead of the Type ID of its first input", "error code 63", alice, forged);
await dryRun("a spore with empty content", "error code 66", alice,
  (await mint(alice, { contentType: "text/plain", content: "0x" })).tx);
const I = await mint(alice, { contentType: "text/plain;immortal=true", content: ccc.bytesFrom("This spore cannot be melted.", "utf8") });
await send("account 6 mints spore #2 with content type text/plain;immortal=true", alice, I.tx);
await dryRun("account 6 melts the immortal spore #2", "error code 65", alice,
  (await spore.meltSpore({ signer: alice, id: I.id, scripts })).tx);

console.log("\n-- 5. Melt spore #1 to get its CKB back");
const before = await client.getBalance([bobLock]);
await send("account 7 melts spore #1", bob, (await spore.meltSpore({ signer: bob, id: M.id, scripts })).tx);
const after = await client.getBalance([bobLock]);
console.log(`           account 7: ${ckb(before)} -> ${ckb(after)} (+${ckb(after - before)}; the spore cell held ${ckb(sporeCell.cellOutput.capacity)})`);
console.log(`           spore #1 cell still live: ${await liveCell(sporeCell.outPoint)}; cluster cell still live: ${await liveCell(clusterOut)}`);

finish();
