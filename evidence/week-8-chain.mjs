// Shared by week8-spore.mjs and week8-ecosystem.mjs: a CCC client for the private
// devnet on 127.0.0.1:28114 and the SENT / DRY RUN helpers.
// Lines marked SENT are committed. Lines marked DRY RUN are checked by the node with
// test_tx_pool_accept and never committed. Private keys come from `offckb accounts`
// and are never printed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("week8-js/package.json", import.meta.url));
export const { ccc } = require("@ckb-ccc/core");

const URL_RPC = "http://127.0.0.1:28114";
export const devnet = JSON.parse(readFileSync(new URL("docs-examples/examples/dApp/xudt/system-scripts.json", import.meta.url))).devnet;
const base = new ccc.ClientPublicTestnet();
export const client = new ccc.ClientPublicTestnet({
  url: URL_RPC,
  scripts: {
    ...base.scripts,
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
export const keys = [...listing.matchAll(/^privkey: (0x[0-9a-fA-F]{64})$/gm)].map((m) => m[1]);

let id = 0;
export async function rpc(method, params = []) {
  const res = await fetch(URL_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

export const ckb = (shannons) => ccc.fixedPointToString(shannons) + " CKB";
const short = (e) => String(e.message ?? e).replace(/\s+/g, " ").replace(/^.*?(TransactionFailedToVerify|PoolRejected)/, "$1").slice(0, 260);
let failures = 0;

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

// Balances the transaction from the signer's cells and signs it.
export async function complete(signer, tx) {
  await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.Secp256k1Blake160);
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer, 1000);
  return signer.signTransaction(tx);
}

// signer: complete and sign with it first; null: tx is already signed.
export async function send(name, signer, tx) {
  if (signer) tx = await complete(signer, tx);
  const cycles = await client.sendTransactionDry(tx, "passthrough");
  const hash = await client.sendTransaction(tx, "passthrough");
  const { header } = await commit(hash);
  console.log(`SENT     ${name}\n           tx ${hash}, ${cycles} cycles, block ${header.number}`);
  return { hash, tx, header };
}

// expect is the text that must appear in the rejection.
export async function dryRun(name, expect, signer, tx) {
  let detail;
  try {
    if (signer) tx = await complete(signer, tx);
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

export async function liveCell(outPoint) {
  const res = await rpc("get_live_cell", [{ tx_hash: outPoint.txHash, index: ccc.numToHex(outPoint.index) }, true]);
  return res.status === "live";
}

export function finish() {
  console.log(failures ? `\n${failures} check(s) did NOT behave as expected.` : "\nEvery check behaved as expected.");
  process.exit(failures ? 1 : 0);
}
