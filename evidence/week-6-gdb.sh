#!/usr/bin/env bash
# Week 6, GDB part of the Debug Scripts page: stop the tutorial's sUDT script at the
# call that panics on the memo transaction and look at the cell data there.
#
# The release binary is optimized: copy_from_slice is inlined, so main.rs:103 has no
# code of its own and "break main.rs:103" lands on line 105, after the panic. The
# length check does call a separate function when it fails, so the session stops there.
#
#   ./week6-gdb.sh        run the prepared GDB commands and save week6-gdb-run.log
#   ./week6-gdb.sh live   start the same session and leave you at the (gdb) prompt
#
# Run ./week6-lab.sh debug first: it creates the binaries and the transaction file.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BIN="$HERE/week6/sudt-script/build/release/sudt.debug"
TX="$HERE/week6/tx/memo.json"
ADDR=127.0.0.1:9999
[ -f "$BIN" ] && [ -f "$TX" ] || { echo "run ./week6-lab.sh debug first"; exit 1; }
if ss -ltn | grep -q "$ADDR "; then echo "$ADDR is already in use"; exit 1; fi

cd "$HERE/week6/sudt-script"
ckb-debugger --mode gdb --gdb-listen "$ADDR" --tx-file "$TX" --script input.0.type --bin "$BIN" \
  > "$HERE/week6/gdb-server.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true' EXIT
for _ in $(seq 1 50); do ss -ltn | grep -q "$ADDR " && break; sleep 0.1; done

common=(-q -nx -ex "set pagination off" -ex "set confirm off" -ex "set width 0"
  -ex "file $BIN" -ex "target remote $ADDR" -ex "break core::slice::copy_from_slice_impl::len_mismatch_fail")

if [ "${1:-}" = live ]; then
  gdb-multiarch "${common[@]}" -ex continue
  exit 0
fi

# shellcheck disable=SC2016  # $s2 is a GDB register
{
  timeout 120 gdb-multiarch -batch "${common[@]}" \
    -ex "echo \n== run until the length check fails\n" -ex continue -ex "backtrace 4" \
    -ex "echo \n== the two lengths that were compared\n" -ex "info registers a0 a1" \
    -ex "echo \n== the caller: line 103, and the cell data (pointer in s2, length in s1)\n" \
    -ex "frame 3" -ex "info registers s1 s2" -ex 'x/20xb $s2' -ex 'x/4cb $s2+16' \
    -ex "echo \n== run to the end\n" -ex continue 2>&1 || true
  echo
  echo "== what ckb-debugger printed"
  cat "$HERE/week6/gdb-server.log"
  echo
  echo "Week 6 GDB run on $(date '+%Y-%m-%d %H:%M %Z')"
} | sed -u -e "s|$HERE|.|g" -e "s|$HOME|~|g" | tee "$HERE/week6-gdb-run.log"
