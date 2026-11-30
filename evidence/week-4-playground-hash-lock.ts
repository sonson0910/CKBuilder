// Week 4, CCC Playground (https://live.ckbccc.com, Testnet, "Use example wallet").
// Rebuild the Simple Lock dApp's hash-lock address from a preimage, then let CCC
// fill a transaction that funds it. render() only draws the transaction; the
// example wallet is read-only, so nothing is signed or sent.
import { ccc } from "@ckb-ccc/ccc";
import { render, signer } from "@ckb-ccc/playground";

// Code hash of hash-lock.bc: blake2b of the bytecode, the same on every network.
// Hash type 4 = data2, the value `pnpm run deploy` wrote for the devnet.
const HASH_LOCK_BC = "0xcd262cb39d9e83f63e5415a56a23982fb6ae79b993e3cf371c12fad71dd23519";
// ckb-js-vm on Testnet (deployment/system-scripts.json, testnet.ckb_js_vm).
const CKB_JS_VM_TESTNET = "0x3e9b6bead927bef62fcb56f0c79f4fbd1b739f32dd222beac10d346f2918bed7";

const preimage = "Hello CKB";
const preimageHash = ccc.hashCkb(ccc.bytesFrom(preimage, "utf8"));
const lock = ccc.Script.from({
  codeHash: CKB_JS_VM_TESTNET,
  hashType: "type",
  args: ccc.hexFrom(ccc.bytesConcat("0x0000", HASH_LOCK_BC, [4], preimageHash)),
});
console.log("preimage hash:", preimageHash);
console.log("hash-lock address on Testnet:", ccc.Address.fromScript(lock, signer.client).toString());

// No capacity given: CCC fills in the minimum the cell must hold.
const tx = ccc.Transaction.from({ outputs: [{ lock }] });
console.log("minimum capacity:", ccc.fixedPointToString(tx.outputs[0].capacity), "CKB");
await render(tx);

await tx.completeInputsByCapacity(signer);
await tx.completeFeeBy(signer, 1000);
await render(tx);
