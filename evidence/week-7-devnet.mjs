#!/usr/bin/env node
// Week 7: run cycle-probe and the hero script on the OffCKB devnet.
//
//   node week7-devnet.mjs <cycle-probe binary> <hero binary>
//
// Lines marked SENT are committed to the devnet. Lines marked DRY RUN are checked by
// the node with test_tx_pool_accept and never committed. Account 4 deploys the
// scripts, account 5 plays the hero. Private keys come from `offckb accounts` and
// are never printed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { ccc, heroCodec, rawHeroCodec, heroV2Codec, fighter, attrs, skill, describe } from "./week7-hero-codec.mjs";

const devnet = JSON.parse(readFileSync(new URL("docs-examples/examples/dApp/xudt/system-scripts.json", import.meta.url))).devnet;
const [probeBin, heroBin] = process.argv.slice(2).map((f) => ccc.hexFrom(readFileSync(f)));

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
const [deployer, player] = [4, 5].map((i) => new ccc.SignerCkbPrivateKey(client, keys[i]));
const playerLock = (await player.getAddressObjSecp256k1()).script;

const short = (e) => String(e.message ?? e).replace(/\s+/g, " ").slice(0, 300);
let failures = 0;

async function complete(signer, tx) {
  await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.Secp256k1Blake160);
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer, 2000);
  return signer.signTransaction(tx);
}

async function send(name, signer, tx) {
  const signed = await complete(signer, tx);
  const cycles = await client.sendTransactionDry(signed, "passthrough");
  const hash = await client.sendTransaction(signed, "passthrough");
  await client.waitTransaction(hash, 0, 120000);
  console.log(`SENT     ${name}\n           tx ${hash}, ${cycles} cycles`);
  return hash;
}

// expect is "accepted" or the text that must appear in the rejection.
async function dryRun(name, expect, signer, tx) {
  let result, detail;
  try {
    detail = `${await client.sendTransactionDry(await complete(signer, tx), "passthrough")} cycles`;
    result = "accepted";
  } catch (e) {
    result = "rejected";
    detail = short(e);
  }
  const ok = expect === "accepted" ? result === expect : result === "rejected" && detail.includes(expect);
  if (!ok) failures++;
  console.log(`DRY RUN  ${name}\n           ${result}${ok ? "" : ` (EXPECTED ${expect})`}: ${detail}`);
}

console.log("-- 1. Deploy cycle-probe and hero");
const deployHash = await send("account 4 deploys both binaries", deployer, ccc.Transaction.from({
  outputs: [{ lock: (await deployer.getAddressObjSecp256k1()).script }, { lock: (await deployer.getAddressObjSecp256k1()).script }],
  outputsData: [probeBin, heroBin],
}));
const probeDep = { outPoint: { txHash: deployHash, index: 0 }, depType: "code" };
const heroDep = { outPoint: { txHash: deployHash, index: 1 }, depType: "code" };
const probe = (op, n) => ccc.Script.from({
  codeHash: ccc.hashCkb(probeBin),
  hashType: "data2",
  args: ccc.hexFrom(ccc.bytesConcat([op], ccc.numLeToBytes(n, 4))),
});
const heroType = ccc.Script.from({ codeHash: ccc.hashCkb(heroBin), hashType: "data2", args: "0x00" });

console.log("\n-- 2. How many cycles one transaction may use");
console.log("           devnet ckb.toml: max_tx_verify_cycles = 70,000,000; chain spec: max_block_cycles = 10,000,000,000");
const burn = (n) => ccc.Transaction.from({
  cellDeps: [probeDep],
  outputs: [{ lock: playerLock, type: probe(3, n) }],
  outputsData: ["0x"],
});
await send("a cell whose type script runs the divu loop 200,000 times", player, burn(200_000));
await send("the same with 300,000 passes, above max_tx_verify_cycles", player, burn(300_000));
let started = Date.now();
await dryRun("the same with 40,000,000 passes, above max_block_cycles", "ExceededMaximumCycles", player, burn(40_000_000));
console.log(`           the node answered after ${((Date.now() - started) / 1000).toFixed(1)} s`);

console.log("\n-- 3. Mint a fighter for account 5");
const mintHash = await send("account 5 mints a fighter", player, ccc.Transaction.from({
  cellDeps: [heroDep],
  outputs: [{ lock: playerLock, type: heroType }],
  outputsData: [heroCodec.encode(fighter)],
}));
const show = async (txHash) => {
  const cell = await client.getCell({ txHash, index: 0 });
  console.log(`           on chain: ${ccc.bytesFrom(cell.outputData).length} bytes, ${ccc.fixedPointToString(cell.cellOutput.capacity)} CKB`);
  console.log(`           decoded:  ${describe(heroCodec.decode(cell.outputData))}`);
};
await show(mintHash);

console.log("\n-- 4. Level the fighter up");
const from = (txHash) => ({ previousOutput: { txHash, index: 0 } });
const change = (txHash, codec, hero) => ccc.Transaction.from({
  cellDeps: [heroDep],
  inputs: [from(txHash)],
  outputs: [{ lock: playerLock, type: heroType }],
  outputsData: [codec.encode(hero)],
});
const levelTwo = { ...fighter, level: 2, experiences: 300, skills: [skill("ArmorHeavy", 2), skill("WeaponSwords", 2), skill("Dodge", 1)] };
const upHash = await send("level 2, 300 exp, ArmorHeavy 2 and Dodge learned", player, change(mintHash, heroCodec, levelTwo));
await show(upHash);

console.log("\n-- 5. Changes the script refuses");
await dryRun("back to level 1", "error code 18", player, change(upHash, heroCodec, { ...levelTwo, level: 1 }));
await dryRun("experiences from 300 to 0", "error code 19", player, change(upHash, heroCodec, { ...levelTwo, experiences: 0 }));
await dryRun("learn WeaponBows as a fighter", "error code 14", player,
  change(upHash, heroCodec, { ...levelTwo, skills: [...levelTwo.skills, skill("WeaponBows", 1)] }));
await dryRun("strength 150, written without the codec's check", "error code 12", player,
  change(upHash, rawHeroCodec, { ...levelTwo, attrs: attrs(150, 40, 70, 35, 20, 25, 30, 30) }));
await dryRun("data in the newer schema with a title field", "error code 10", player,
  change(upHash, heroV2Codec, { ...levelTwo, title: ccc.bytesFrom("Sir", "utf8") }));

console.log(failures === 0 ? "\nEvery dry run behaved as expected." : `\n${failures} dry run(s) did NOT behave as expected.`);
process.exit(failures === 0 ? 0 : 1);
