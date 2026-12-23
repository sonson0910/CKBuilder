// Runs a DOB decoder binary the way dob-decoder-standalone-server does:
// RV64 IMC + B + MOP + A (atomics), VM version 2, output via syscall 2177.
// Usage: dob-runner <decoder.bin> <dna hex> <pattern json> [--chain-isa]
// --chain-isa drops the A extension, which is the instruction set CKB-VM
// gives scripts on chain.
use std::sync::{Arc, Mutex};

use ckb_vm::cost_model::estimate_cycles;
use ckb_vm::machine::asm::{AsmCoreMachine, AsmCoreMachineRevealer};
use ckb_vm::registers::{A0, A7};
use ckb_vm::{Bytes, DefaultMachineRunner, Memory, Register, SupportMachine, Syscalls};

struct DebugSyscall {
    output: Arc<Mutex<Vec<String>>>,
}

impl<Mac: SupportMachine> Syscalls<Mac> for DebugSyscall {
    fn initialize(&mut self, _machine: &mut Mac) -> Result<(), ckb_vm::error::Error> {
        Ok(())
    }

    fn ecall(&mut self, machine: &mut Mac) -> Result<bool, ckb_vm::error::Error> {
        if machine.registers()[A7].to_i32() != 2177 {
            return Ok(false);
        }
        let mut addr = machine.registers()[A0].to_u64();
        let mut buffer = Vec::new();
        loop {
            let byte = machine.memory_mut().load8(&Mac::REG::from_u64(addr))?.to_u8();
            if byte == 0 {
                break;
            }
            buffer.push(byte);
            addr += 1;
        }
        self.output
            .lock()
            .unwrap()
            .push(String::from_utf8_lossy(&buffer).into_owned());
        Ok(true)
    }
}

fn main() {
    let argv: Vec<String> = std::env::args().collect();
    if argv.len() < 4 {
        eprintln!("usage: dob-runner <decoder.bin> <dna hex> <pattern json> [--chain-isa]");
        std::process::exit(2);
    }
    let chain_isa = argv.iter().any(|a| a == "--chain-isa");
    let code: Bytes = std::fs::read(&argv[1]).expect("read decoder").into();
    let args: Vec<Bytes> = vec![argv[2].clone().into(), argv[3].clone().into()];

    let mut isa = ckb_vm::ISA_IMC | ckb_vm::ISA_B | ckb_vm::ISA_MOP;
    if !chain_isa {
        isa |= ckb_vm::ISA_A;
    }
    let output = Arc::new(Mutex::new(Vec::new()));
    let asm_core = <Box<AsmCoreMachine> as AsmCoreMachineRevealer>::new(
        isa,
        ckb_vm::machine::VERSION2,
        u64::MAX,
        ckb_vm::RISCV_MAX_MEMORY,
    );
    let core = ckb_vm::DefaultMachineBuilder::new(asm_core)
    .instruction_cycle_func(Box::new(estimate_cycles))
    .syscall(Box::new(DebugSyscall {
        output: output.clone(),
    }))
    .build();
    let mut machine = ckb_vm::machine::asm::AsmMachine::new(core);
    machine.load_program(&code, args.into_iter().map(Ok)).expect("load decoder");
    match machine.run() {
        Ok(exit) => {
            println!("exit code: {exit}");
            println!("cycles: {}", machine.machine.cycles());
            for line in output.lock().unwrap().iter() {
                println!("output: {line}");
            }
            std::process::exit(if exit == 0 { 0 } else { 1 });
        }
        Err(e) => {
            println!("vm error: {e:?}");
            std::process::exit(3);
        }
    }
}
