// Week 7: cycle measurements with cycle-probe, and Molecule checks with the hero
// script. week7-lab.sh copies this file to tests/src/test_week7.rs.
use crate::Loader;
use ckb_testtool::builtin::ALWAYS_SUCCESS;
use ckb_testtool::ckb_types::{
    bytes::Bytes,
    core::{TransactionBuilder, TransactionView},
    packed::{CellInput, CellOutput},
    prelude::*,
};
use ckb_testtool::context::Context;
use molecule::prelude::Byte;
use std::{env, fs};

use hero_schema::attributes::*;
use hero_schema::common::basic_types::*;
use hero_schema::roles::*;
use hero_schema::skills::*;

const MAX_CYCLES: u64 = 500_000_000;
// max_block_cycles of the mainnet, Mirana.
const MAINNET_BLOCK: u64 = 3_500_000_000;

fn build(script: &str, args: &[u8], inputs: &[Vec<u8>], outputs: &[Vec<u8>]) -> (Context, TransactionView) {
    let mut context = Context::default();
    let lock = context.deploy_cell(ALWAYS_SUCCESS.clone());
    let lock = context.build_script(&lock, Bytes::new()).unwrap();
    let code = context.deploy_cell(Loader::default().load_binary(script));
    let type_ = context.build_script(&code, Bytes::copy_from_slice(args)).unwrap();
    let cell = CellOutput::new_builder()
        .capacity(1000u64)
        .lock(lock)
        .type_(Some(type_).pack())
        .build();
    let mut tx = TransactionBuilder::default();
    for data in inputs {
        let out_point = context.create_cell(cell.clone(), data.clone().into());
        tx = tx.input(CellInput::new_builder().previous_output(out_point).build());
    }
    for data in outputs {
        tx = tx.output(cell.clone()).output_data(Bytes::from(data.clone()).pack());
    }
    let tx = context.complete_tx(tx.build());
    (context, tx)
}

fn verify(script: &str, args: &[u8], inputs: &[Vec<u8>], outputs: &[Vec<u8>], limit: u64) -> Result<u64, String> {
    let (context, tx) = build(script, args, inputs, outputs);
    context.verify_tx(&tx, limit).map_err(|e| e.to_string())
}

fn cycles(script: &str, args: &[u8], output: &[u8]) -> u64 {
    verify(script, args, &[], &[output.to_vec()], MAX_CYCLES).unwrap()
}

/// "accepted, N cycles" or "rejected, error code N"
fn outcome(result: Result<u64, String>) -> String {
    match result {
        Ok(cycles) => format!("accepted, {cycles} cycles"),
        Err(e) => match e.split("error code ").nth(1) {
            Some(rest) => format!("rejected, error code {}", rest.split_whitespace().next().unwrap_or("")),
            None => format!("rejected, {e}"),
        },
    }
}

fn probe(op: u8, n: u32) -> Vec<u8> {
    let mut args = vec![op];
    args.extend_from_slice(&n.to_le_bytes());
    args
}

#[test]
fn instruction_cycles() {
    println!("[week7] one pass = 8 instructions + addi (1) + bnez (3); measured as (n=2000 - n=1000) / 1000");
    for (op, name, each) in [(1, "add", 1), (2, "mul", 5), (3, "divu", 32), (4, "ld", 2), (5, "lbu", 3)] {
        let one = cycles("cycle-probe", &probe(op, 1000), &[]);
        let two = cycles("cycle-probe", &probe(op, 2000), &[]);
        let measured = (two - one) as f64 / 1000.0;
        let expected = 8 * each + 4;
        println!("[week7]   {name:<5} table {each:>2} cycles -> expected {expected:>3} per pass, measured {measured}");
    }
}

#[test]
fn syscall_cycles() {
    println!("[week7] load_cell_data into a 64 KiB buffer; per call = (11 calls - 1 call) / 10");
    for size in [0usize, 1024, 4096, 32_768, 65_536, 100_000] {
        let data = vec![1u8; size];
        let one = cycles("cycle-probe", &probe(6, 1), &data);
        let eleven = cycles("cycle-probe", &probe(6, 11), &data);
        let copied = size.min(65_536);
        println!(
            "[week7]   data {size:>6} bytes: {:>6} cycles per call, 500 + {copied} / 4 = {}",
            (eleven - one) / 10,
            500 + copied.div_ceil(4)
        );
    }
}

#[test]
fn binary_size_cycles() {
    let loader = Loader::default();
    let small = loader.load_binary("cycle-probe").len();
    let big = loader.load_binary("cycle-probe-big").len();
    let a = cycles("cycle-probe", &probe(0, 0), &[]);
    let b = cycles("cycle-probe-big", &probe(0, 0), &[]);
    println!("[week7] op 0 does nothing, so this is loading and starting the script");
    println!("[week7]   cycle-probe     {small:>7} bytes: {a:>7} cycles");
    println!("[week7]   cycle-probe-big {big:>7} bytes: {b:>7} cycles");
    println!(
        "[week7]   {} more bytes cost {} more cycles, {:.3} cycles per byte",
        big - small,
        b - a,
        (b - a) as f64 / (big - small) as f64
    );
}

#[test]
fn cycle_limit() {
    println!("[week7] verify_tx(tx, max_cycles) with the mainnet block limit, {MAINNET_BLOCK} cycles");
    for (label, args) in [("divu loop, n = 300000", probe(3, 300_000)), ("endless loop", probe(7, 0))] {
        let started = std::time::Instant::now();
        let text = match verify("cycle-probe", &args, &[], &[vec![]], MAINNET_BLOCK) {
            Ok(c) => format!("accepted, {c} cycles"),
            Err(e) => format!("rejected: {}", e.split("cause: ").nth(1).unwrap_or(&e).trim_end_matches(" })")),
        };
        println!("[week7]   {label:<22} {text}, {:.1} s", started.elapsed().as_secs_f64());
    }
}

/// The fighter from week7-heroes.mjs, built here with the code moleculec generated.
fn rust_fighter() -> Vec<u8> {
    let b = |v: u8| Byte::new(v);
    let level = |v: Option<u8>| v.map(|v| SkillLevel::new_builder().set([b(v)]).build());
    let attrs = [60, 40, 70, 35, 20, 25, 30, 30].map(|v| AttrValue::new_builder().set([b(v)]).build());
    let [strength, dexterity, endurance, speed, intelligence, wisdom, perception, concentration] = attrs;
    let skills = Skills::new_builder()
        .push(Skill::new_builder().set(ArmorHeavy::new_builder().set(level(Some(1))).build()).build())
        .push(Skill::new_builder().set(WeaponSwords::new_builder().set(level(Some(2))).build()).build())
        .push(Skill::new_builder().set(Dodge::new_builder().set(level(None)).build()).build())
        .build();
    let u16le = |v: u16| Uint16::new_builder().set(v.to_le_bytes().map(b)).build();
    Hero::new_builder()
        .class(Class::new_builder().set([b(0)]).build())
        .level(Uint8::new_builder().set([b(1)]).build())
        .experiences(Uint32::new_builder().set(0u32.to_le_bytes().map(b)).build())
        .hp(u16le(120))
        .mp(u16le(10))
        .base_damage(u16le(15))
        .attrs(
            Attributes::new_builder()
                .strength(strength)
                .dexterity(dexterity)
                .endurance(endurance)
                .speed(speed)
                .intelligence(intelligence)
                .wisdom(wisdom)
                .perception(perception)
                .concentration(concentration)
                .build(),
        )
        .skills(skills)
        .build()
        .as_slice()
        .to_vec()
}

struct Fixture {
    name: String,
    data: Vec<u8>,
    expect: String,
    expect_compatible: String,
}

fn fixtures() -> Vec<Fixture> {
    let path = env::var("HEROES").expect("set HEROES; week7-lab.sh does");
    let list: serde_json::Value = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    let text = |v: &serde_json::Value, k: &str| v[k].as_str().unwrap_or("").to_string();
    list.as_array()
        .unwrap()
        .iter()
        .map(|v| Fixture {
            name: text(v, "name"),
            data: hex(&text(v, "hex")),
            expect: text(v, "expect"),
            expect_compatible: text(v, "expectCompatible"),
        })
        .collect()
}

fn hex(s: &str) -> Vec<u8> {
    let s = s.trim_start_matches("0x");
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn to_hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn fixture(name: &str) -> Vec<u8> {
    fixtures().into_iter().find(|f| f.name == name).unwrap().data
}

fn report(label: &str, result: Result<u64, String>, expect: &str) {
    let got = outcome(result);
    let ok = if expect == "accepted" { got.starts_with("accepted") } else { got.ends_with(&format!("error code {expect}")) };
    println!("[week7]   {label:<34} {got}{}", if ok { "" } else { "   <-- NOT WHAT WAS EXPECTED" });
    assert!(ok, "{label}: expected {expect}, got {got}");
}

#[test]
fn same_bytes_in_rust_and_javascript() {
    let js = fixture("fighter");
    let rust = rust_fighter();
    println!("[week7] fighter encoded by CCC in JavaScript ({} bytes):", js.len());
    println!("[week7]   {}", to_hex(&js));
    println!("[week7] the same fighter built in Rust with the moleculec code: {}", if js == rust { "identical bytes" } else { "DIFFERENT" });
    assert_eq!(js, rust);
    let hero = HeroReader::from_slice(&js).unwrap();
    println!(
        "[week7]   decoded in Rust: class {}, level {}, hp {}, {} skills, item ids {:?}",
        hero.class().as_slice()[0],
        hero.level().as_slice()[0],
        u16::from_le_bytes(hero.hp().as_slice().try_into().unwrap()),
        hero.skills().len(),
        hero.skills().iter().map(|s| s.item_id()).collect::<Vec<_>>()
    );
    let header: Vec<u32> = js[..36].chunks(4).map(|c| u32::from_le_bytes(c.try_into().unwrap())).collect();
    println!("[week7]   table header: full size {}, field offsets {:?}", header[0], &header[1..]);
}

#[test]
fn mint_heroes() {
    println!("[week7] each fixture minted as one new Hero cell, strict mode");
    for f in fixtures() {
        report(&f.name, verify("hero", &[0], &[], &[f.data.clone()], MAX_CYCLES), &f.expect);
    }
}

#[test]
fn broken_bytes() {
    let good = fixture("fighter");
    let set_u32 = |d: &mut Vec<u8>, at: usize, v: u32| d[at..at + 4].copy_from_slice(&v.to_le_bytes());
    let mut cases: Vec<(&str, Vec<u8>)> = Vec::new();
    let mut d = good.clone();
    set_u32(&mut d, 0, good.len() as u32 + 1);
    cases.push(("full size says one byte more", d));
    cases.push(("last byte cut off", good[..good.len() - 1].to_vec()));
    let mut d = good.clone();
    d.push(0);
    cases.push(("one extra byte at the end", d));
    // skills is the 8th field; its offset is in header slot 8.
    let skills_at = u32::from_le_bytes(good[32..36].try_into().unwrap()) as usize;
    let first_skill = skills_at + u32::from_le_bytes(good[skills_at + 4..skills_at + 8].try_into().unwrap()) as usize;
    let mut d = good.clone();
    set_u32(&mut d, first_skill, 10);
    cases.push(("first skill has union item id 10", d));
    let mut d = good.clone();
    d.swap(8, 12);
    d.swap(9, 13);
    cases.push(("two field offsets swapped", d));
    println!("[week7] the fighter's bytes, damaged by hand");
    for (label, data) in cases {
        let molecule = match HeroReader::verify(&data, false) {
            Ok(()) => "ok".to_string(),
            Err(e) => format!("{e:?}").chars().take(60).collect(),
        };
        println!("[week7]   molecule verify(): {molecule}");
        report(label, verify("hero", &[0], &[], &[data], MAX_CYCLES), "10");
    }
}

/// The fighter with level, experiences and class replaced.
fn fighter_with(class: u8, level: u8, experiences: u32) -> Vec<u8> {
    let hero = Hero::from_slice(&fixture("fighter")).unwrap();
    hero.as_builder()
        .class(Class::new_builder().set([Byte::new(class)]).build())
        .level(Uint8::new_builder().set([Byte::new(level)]).build())
        .experiences(Uint32::new_builder().set(experiences.to_le_bytes().map(Byte::new)).build())
        .build()
        .as_slice()
        .to_vec()
}

#[test]
fn update_heroes() {
    let start = fighter_with(0, 3, 500);
    println!("[week7] spend a fighter at level 3 with 500 experiences, create the new state");
    let cases: Vec<(&str, Vec<Vec<u8>>, &str)> = vec![
        ("level up to 4, 900 experiences", vec![fighter_with(0, 4, 900)], "accepted"),
        ("same level, more experiences", vec![fighter_with(0, 3, 600)], "accepted"),
        ("burn the hero", vec![], "accepted"),
        ("level down to 2", vec![fighter_with(0, 2, 900)], "18"),
        ("experiences down to 100", vec![fighter_with(0, 4, 100)], "19"),
        // The new state is checked as a hero first: a ranger cannot know ArmorHeavy.
        ("fighter turns into a ranger", vec![fighter_with(1, 4, 900)], "14"),
        ("one hero becomes two", vec![fighter_with(0, 3, 500), fighter_with(0, 3, 500)], "16"),
    ];
    for (label, outputs, expect) in cases {
        report(label, verify("hero", &[0], &[start.clone()], &outputs, MAX_CYCLES), expect);
    }
    // Without ArmorHeavy the fighter's skills are fine for a ranger too.
    let plain = |class: u8| {
        let hero = Hero::from_slice(&fighter_with(class, 3, 500)).unwrap();
        let skills: Vec<Skill> = hero.skills().into_iter().filter(|s| s.item_id() != 1).collect();
        hero.as_builder().skills(Skills::new_builder().set(skills).build()).build().as_slice().to_vec()
    };
    report("same, after dropping ArmorHeavy", verify("hero", &[0], &[plain(0)], &[plain(1)], MAX_CYCLES), "17");
}

#[test]
fn newer_schema() {
    println!("[week7] the same data under args 0x00 (strict) and 0x01 (compatible)");
    for f in fixtures().into_iter().filter(|f| !f.expect_compatible.is_empty()) {
        report(&format!("{} strict", f.name), verify("hero", &[0], &[], &[f.data.clone()], MAX_CYCLES), &f.expect);
        report(&format!("{} compatible", f.name), verify("hero", &[1], &[], &[f.data.clone()], MAX_CYCLES), &f.expect_compatible);
    }
}

#[test]
fn hero_cycles() {
    println!("[week7] cycles to mint one hero, by number of skills");
    let hero = Hero::from_slice(&fixture("fighter")).unwrap();
    // A fighter may learn every skill but WeaponBows (item id 4), so at most 9.
    let ids = [0u32, 1, 2, 3, 5, 6, 7, 8, 9];
    for n in [0usize, 1, 3, 9] {
        let mut skills = Skills::new_builder();
        for id in &ids[..n] {
            // Item id, then the level byte: learned at level 1.
            let bytes = [&id.to_le_bytes()[..], &[1u8]].concat();
            skills = skills.push(Skill::from_slice(&bytes).unwrap());
        }
        let data = hero.clone().as_builder().skills(skills.build()).build().as_slice().to_vec();
        println!("[week7]   {n:>2} skills, {:>4} bytes: {}", data.len(), outcome(verify("hero", &[0], &[], &[data], MAX_CYCLES)));
    }
}

/// The endless loop as a transaction file, for ckb-debugger.
#[test]
fn dump_endless_loop() {
    let (context, tx) = build("cycle-probe", &probe(7, 0), &[], &[vec![]]);
    let dump = serde_json::to_string_pretty(&context.dump_tx(&tx).unwrap()).unwrap();
    let path = env::var("HEROES").expect("set HEROES; week7-lab.sh does").replace("heroes.json", "endless.json");
    fs::write(&path, dump).unwrap();
    println!("[week7] wrote endless.json");
}
