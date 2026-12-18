// Week 7: a type script for the Hero table from the Molecule docs' role-playing game
// example. week7-lab.sh copies this file to contracts/hero/src/main.rs. The Hero types
// come from the hero-schema crate, which week7-lab.sh generates with moleculec.
//
// Every Hero cell in the transaction's outputs must hold a valid Hero:
//   - the bytes are a well-formed Molecule Hero (error 10)
//   - class is 0 Fighter, 1 Ranger or 2 Mage (11)
//   - every attribute is at most 100 (12)
//   - a learned skill has a level from 1 to 10 (13)
//   - only a Fighter learns ArmorHeavy and ArmorShields, only a Ranger learns
//     WeaponBows, and a Mage cannot learn WeaponSwords (14)
//   - no skill is listed twice (15)
// When Hero cells are spent and recreated, input i becomes output i:
//   - the counts match, unless every hero is burned (16)
//   - class stays the same (17), level and experiences never go down (18, 19)
//
// args[0] = 1 accepts a Hero written by a newer schema that appends fields to the
// table (Molecule's "compatible" mode). Any other args reject such data.
#![cfg_attr(not(any(feature = "library", test)), no_std)]
#![cfg_attr(not(test), no_main)]

#[cfg(any(feature = "library", test))]
extern crate alloc;

use ckb_std::{
    ckb_constants::Source,
    error::SysError,
    high_level::{QueryIter, load_cell_data, load_script},
};
use molecule::prelude::*;
use hero_schema::roles::HeroReader;

#[cfg(not(any(feature = "library", test)))]
ckb_std::entry!(program_entry);
#[cfg(not(any(feature = "library", test)))]
ckb_std::default_alloc!(16384, 1258306, 64);

#[repr(i8)]
enum Error {
    IndexOutOfBound = 1,
    ItemMissing,
    LengthNotEnough,
    Encoding,
    InvalidHero = 10,
    BadClass,
    AttrTooHigh,
    BadSkillLevel,
    SkillNotAllowed,
    DuplicateSkill,
    CountMismatch,
    ClassChanged,
    LevelDown,
    ExperiencesDown,
}

impl From<SysError> for Error {
    fn from(err: SysError) -> Self {
        match err {
            SysError::IndexOutOfBound => Self::IndexOutOfBound,
            SysError::ItemMissing => Self::ItemMissing,
            SysError::LengthNotEnough(_) => Self::LengthNotEnough,
            _ => Self::Encoding,
        }
    }
}

const FIGHTER: u8 = 0;
const RANGER: u8 = 1;
const MAGE: u8 = 2;
// Positions of the skills in `union Skill`, which are their item ids.
const ARMOR_HEAVY: u32 = 1;
const ARMOR_SHIELDS: u32 = 2;
const WEAPON_SWORDS: u32 = 3;
const WEAPON_BOWS: u32 = 4;

struct Summary {
    class: u8,
    level: u8,
    experiences: u32,
}

fn check_hero(data: &[u8], compatible: bool) -> Result<Summary, Error> {
    HeroReader::verify(data, compatible).map_err(|_| Error::InvalidHero)?;
    // verify() has checked every header and offset, so reading fields is safe now.
    let hero = HeroReader::new_unchecked(data);
    let class = hero.class().as_slice()[0];
    if class > MAGE {
        return Err(Error::BadClass);
    }
    if hero.attrs().as_slice().iter().any(|&v| v > 100) {
        return Err(Error::AttrTooHigh);
    }
    let mut seen = 0u32;
    for skill in hero.skills().iter() {
        let id = skill.item_id();
        // Every Skill variant is option(SkillLevel): after the 4-byte item id there is
        // nothing (not learned yet) or one byte (the level).
        if let Some(&level) = skill.as_slice().get(4) {
            if !(1..=10).contains(&level) {
                return Err(Error::BadSkillLevel);
            }
        }
        let allowed = match id {
            ARMOR_HEAVY | ARMOR_SHIELDS => class == FIGHTER,
            WEAPON_BOWS => class == RANGER,
            WEAPON_SWORDS => class != MAGE,
            _ => true,
        };
        if !allowed {
            return Err(Error::SkillNotAllowed);
        }
        if seen & (1 << id) != 0 {
            return Err(Error::DuplicateSkill);
        }
        seen |= 1 << id;
    }
    Ok(Summary {
        class,
        level: hero.level().as_slice()[0],
        experiences: u32::from_le_bytes(hero.experiences().as_slice().try_into().unwrap()),
    })
}

fn main() -> Result<(), Error> {
    let compatible = load_script()?.args().raw_data().first() == Some(&1);
    let inputs = QueryIter::new(load_cell_data, Source::GroupInput).count();
    let outputs = QueryIter::new(load_cell_data, Source::GroupOutput).count();
    if inputs > 0 && outputs > 0 && inputs != outputs {
        return Err(Error::CountMismatch);
    }
    for i in 0..outputs {
        let new = check_hero(&load_cell_data(i, Source::GroupOutput)?, compatible)?;
        if inputs == 0 {
            continue;
        }
        let old = check_hero(&load_cell_data(i, Source::GroupInput)?, compatible)?;
        if new.class != old.class {
            return Err(Error::ClassChanged);
        }
        if new.level < old.level {
            return Err(Error::LevelDown);
        }
        if new.experiences < old.experiences {
            return Err(Error::ExperiencesDown);
        }
    }
    Ok(())
}

pub fn program_entry() -> i8 {
    match main() {
        Ok(()) => 0,
        Err(err) => err as i8,
    }
}
