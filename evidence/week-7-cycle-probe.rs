// Week 7: a type script that only burns cycles, to check the cycle table on the
// "Regulate Scripts via Cycle Limits" page. week7-lab.sh copies this file to
// contracts/cycle-probe/src/main.rs.
//
// args = [op, n as u32 little-endian]
//   op 0      do nothing (what is left is the cost of loading and starting the script)
//   op 1..=5  run n times a loop of 8 add, mul, divu, ld or lbu instructions
//   op 6      call the load_cell_data syscall n times on output 0 of the group
//   op 7      loop forever
//
// Every loop body ends with `addi` (1 cycle) and `bnez` (3 cycles), so one pass of
// op 1 should cost 8 * 1 + 4 = 12 cycles, op 3 8 * 32 + 4 = 260 cycles, and so on.
#![cfg_attr(not(any(feature = "library", test)), no_std)]
#![cfg_attr(not(test), no_main)]

#[cfg(any(feature = "library", test))]
extern crate alloc;

use ckb_std::{ckb_constants::Source, high_level::load_script, syscalls};
use core::arch::asm;

#[cfg(not(any(feature = "library", test)))]
ckb_std::entry!(program_entry);
#[cfg(not(any(feature = "library", test)))]
ckb_std::default_alloc!(16384, 1258306, 64);

// Built with `--features bloat`, the binary carries 400 KiB of data it never reads,
// to see what loading a bigger binary costs.
#[cfg(feature = "bloat")]
static BLOB: [u8; 409_600] = [7; 409_600];

// Zero-filled, so it takes no space in the binary.
static mut BUF: [u8; 65_536] = [0; 65_536];

macro_rules! eight {
    ($n:expr, $op:literal, $($reg:tt)*) => {{
        let mut n: u64 = $n;
        if n > 0 {
            unsafe {
                asm!(
                    "2:",
                    $op, $op, $op, $op, $op, $op, $op, $op,
                    "addi {n}, {n}, -1",
                    "bnez {n}, 2b",
                    n = inout(reg) n,
                    $($reg)*
                    options(nostack),
                );
            }
        }
        let _ = n;
    }};
}

pub fn program_entry() -> i8 {
    let Ok(script) = load_script() else { return 1 };
    let args = script.args().raw_data();
    if args.len() != 5 {
        return 2;
    }
    let n = u32::from_le_bytes([args[1], args[2], args[3], args[4]]) as u64;
    #[cfg(feature = "bloat")]
    core::hint::black_box(&BLOB);

    let word: u64 = 0x1234_5678;
    let p = &word as *const u64;
    match args[0] {
        0 => {}
        1 => eight!(n, "add {x}, {x}, {y}", x = inout(reg) 1u64 => _, y = in(reg) 3u64,),
        2 => eight!(n, "mul {x}, {x}, {y}", x = inout(reg) 1u64 => _, y = in(reg) 3u64,),
        3 => eight!(n, "divu {x}, {x}, {y}", x = inout(reg) u64::MAX => _, y = in(reg) 3u64,),
        4 => eight!(n, "ld {x}, 0({p})", x = out(reg) _, p = in(reg) p,),
        5 => eight!(n, "lbu {x}, 0({p})", x = out(reg) _, p = in(reg) p,),
        6 => {
            let buf = unsafe { &mut *core::ptr::addr_of_mut!(BUF) };
            for _ in 0..n {
                let _ = syscalls::load_cell_data(buf, 0, 0, Source::GroupOutput);
            }
        }
        7 => loop {},
        _ => return 3,
    }
    0
}
