#!/usr/bin/env bash
# Week 8 lab: the last Intermediate topics of the CKBuilder Handbook.
#
#   ./week8-lab.sh dao      deposit to Nervos DAO, withdraw and claim on a private devnet
#   ./week8-lab.sh spore    a DOB/0 cluster, spores, transfer and melt, and the DOB decoder
#   ./week8-lab.sh ecosystem  anyone-can-pay and a 2-of-3 multisig with a time lock
#   ./week8-lab.sh all      the three parts, one after the other
#   ./week8-lab.sh clean    delete the week 8 workspace so the lab starts over
#
# Each part copies the OffCKB devnet's config into week8/chain and changes two
# things: other ports (28114, 28115, 28124) and the IntegrationTest RPC module, which
# can make blocks and epochs on demand. The chain spec is the same, so the system
# scripts have the same hashes as on the OffCKB devnet.
# Each run starts from a new, empty chain. Each part saves what it prints to
# week8-<part>-run.log.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DEVNET="$HOME/.local/share/offckb-nodejs/devnet"
CKB="$HOME/.local/share/offckb-nodejs/bins/0.208.0/ckb"
CHAIN="$HERE/week8/chain"
# The DOB/0 decoder that CCC's DOB_TESTNET_DECODERS and DOB_MAINNET_DECODERS name by
# code hash, from the commit of dob-decoder-standalone-server that added it.
DECODER_HASH=13cac78ad8482202f18f9df4ea707611c35f994375fa03ae79121312dda9925c
DECODER_URL="https://raw.githubusercontent.com/sporeprotocol/dob-decoder-standalone-server/ac3c32efdbd7fee14def21127af464e51db8ef18/cache/decoders/code_hash_$DECODER_HASH.bin"
DECODER="$HERE/week8/decoders/dob0.bin"
RUNNER="$HERE/week8/dob-runner/out/release/dob-runner"
RPC=http://127.0.0.1:28114
node_pgid=""

step() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
show() { printf '\033[1;32m$ %s\033[0m\n' "$*"; }
note() { printf '\033[2m# %s\033[0m\n' "$*"; }
rpc_up() { curl -s -m 2 -o /dev/null "$RPC"; }
log_to() { exec > >(trap '' INT; exec tee >(sed -u -e 's/\x1b\[[0-9;?]*[A-Za-z]//g' -e 's/\r//g' -e "s|$HERE|.|g" -e "s|$HOME|~|g" > "$HERE/week8-$1-run.log")) 2>&1; }

cleanup() {
  if [ -n "$node_pgid" ]; then
    kill -TERM -- "-$node_pgid" 2>/dev/null || true
    wait "$node_pgid" 2>/dev/null || true
    for _ in $(seq 1 20); do rpc_up || break; sleep 1; done
    # The DAO part makes about 324,000 blocks, close to 1 GB; keep only the log.
    rm -rf "$CHAIN/data"
    note "private devnet stopped, chain data deleted"
  fi
}
trap cleanup EXIT

private_chain() {
  if rpc_up; then echo "something already listens on $RPC; stop it first"; exit 1; fi
  step "A private copy of the devnet"
  rm -rf "$CHAIN"
  mkdir -p "$CHAIN"
  cp -r "$DEVNET/ckb.toml" "$DEVNET/specs" "$DEVNET/default.db-options" "$CHAIN/"
  sed -i -e 's#/tcp/8115"#/tcp/28115"#' \
    -e 's#^listen_address = "127.0.0.1:8114"#listen_address = "127.0.0.1:28114"#' \
    -e 's#^tcp_listen_address = "127.0.0.1:18114"#tcp_listen_address = "127.0.0.1:28124"#' \
    -e 's#^\(modules = \[.*"Terminal"\)\]#\1, "IntegrationTest"]#' "$CHAIN/ckb.toml"
  show "diff of the config against the OffCKB devnet"
  diff "$DEVNET/ckb.toml" "$CHAIN/ckb.toml" | grep '^[<>]' || true
  "$CKB" --version
  # Own process group, so the cleanup stops the node and nothing else.
  setsid "$CKB" run -C "$CHAIN" > "$HERE/week8/chain.log" 2>&1 < /dev/null &
  node_pgid=$!
  for _ in $(seq 1 60); do rpc_up && break; sleep 1; done
  rpc_up || { echo "the node did not start, see week8/chain.log"; exit 1; }
}

dao_part() {
  private_chain
  step "Nervos DAO: deposit, withdraw and claim"
  node "$HERE/week8-dao.mjs"
  note "chain data on disk: $(du -sh "$CHAIN/data" | cut -f1)"
}

# ckb-debugger cannot run the decoder: it uses atomic instructions (the RISC-V A
# extension), which CKB-VM does not give scripts. dob-decoder-standalone-server runs
# decoders in its own ckb-vm with A turned on; week8/dob-runner does the same.
dob_tools() {
  step "The DOB/0 decoder and a runner for it"
  if [ ! -s "$DECODER" ]; then
    mkdir -p "$(dirname "$DECODER")"
    show "curl -sSfL <dob-decoder-standalone-server@ac3c32e>/cache/decoders/code_hash_$DECODER_HASH.bin"
    curl -sSfL -o "$DECODER" "$DECODER_URL"
  fi
  file "$DECODER" | sed "s|$HERE|.|"
  show "cargo build --release (ckb-vm 0.24.15 with the asm feature)"
  CARGO_TARGET_DIR="$HERE/week8/dob-runner/out" cargo build --release -q --manifest-path "$HERE/week8-dob-runner/Cargo.toml"
}

spore_part() {
  dob_tools
  private_chain
  step "Spore: a DOB/0 cluster, mint, decode, transfer, melt"
  node "$HERE/week8-spore.mjs" "$RUNNER" "$DECODER"
}

ecosystem_part() {
  private_chain
  step "Ecosystem scripts: anyone-can-pay, 2-of-3 multisig, multisig with since"
  node "$HERE/week8-ecosystem.mjs"
}

part=${1:-}
case "$part" in
  clean) rm -rf "$HERE/week8"; echo "removed $HERE/week8"; exit 0 ;;
  all) for p in dao spore ecosystem; do "$0" "$p"; done; exit 0 ;;
  dao|spore|ecosystem) ;;
  *) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

mkdir -p "$HERE/week8"
log_to "$part"
"${part}_part"
printf '\n\033[1;36m%s\033[0m\n' "Week 8 $part lab run on $(date '+%Y-%m-%d %H:%M %Z')"
