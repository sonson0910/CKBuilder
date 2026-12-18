// Week 7: the Hero schema (week7-schemas/*.mol) as CCC Molecule codecs, written after
// the docs' example examples/dApp/ccc-molecule/src/full-example.ts.
//
// heroCodec checks the limits the way that example does: an attribute above 100 or a
// skill level above 10 throws while encoding. rawHeroCodec has the same layout
// without those checks, so anyone can still write such bytes into a cell.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(HERE, "docs-examples/examples/dApp/xudt/package.json"));
export const { ccc } = require("@ckb-ccc/core");
const { mol } = ccc;

const limited = (name, max) =>
  mol.Codec.from({
    byteLength: 1,
    encode: (v) => {
      if (Number(v) > max) throw new Error(`Invalid ${name} ${v}`);
      return ccc.bytesFrom([Number(v)]);
    },
    decode: (b) => ccc.bytesFrom(b)[0],
  });

export const SKILLS = [
  "ArmorLight", "ArmorHeavy", "ArmorShields", "WeaponSwords", "WeaponBows",
  "WeaponBlunt", "Dodge", "PickLocks", "Mercantile", "Survival",
];
const ATTRS = ["strength", "dexterity", "endurance", "speed", "intelligence", "wisdom", "perception", "concentration"];

function heroFields(attr, level) {
  const skill = mol.union(Object.fromEntries(SKILLS.map((s) => [s, mol.option(level)])));
  return {
    class: mol.Uint8,
    level: mol.Uint8,
    experiences: mol.Uint32LE,
    hp: mol.Uint16LE,
    mp: mol.Uint16LE,
    base_damage: mol.Uint16LE,
    attrs: mol.struct(Object.fromEntries(ATTRS.map((a) => [a, attr]))),
    skills: mol.vector(skill),
  };
}

export const heroCodec = mol.table(heroFields(limited("attr value", 100), limited("skill level", 10)));
export const rawHeroCodec = mol.table(heroFields(mol.Uint8, mol.Uint8));
// A later version of the schema that appends one field to the table.
export const heroV2Codec = mol.table({ ...heroFields(mol.Uint8, mol.Uint8), title: mol.Bytes });

export const attrs = (...values) => Object.fromEntries(ATTRS.map((a, i) => [a, values[i]]));
// skill("Dodge") is listed but not learned yet; skill("Dodge", 3) is learned at level 3.
export const skill = (type, value = null) => ({ type, value });

export const fighter = {
  class: 0,
  level: 1,
  experiences: 0,
  hp: 120,
  mp: 10,
  base_damage: 15,
  attrs: attrs(60, 40, 70, 35, 20, 25, 30, 30),
  skills: [skill("ArmorHeavy", 1), skill("WeaponSwords", 2), skill("Dodge")],
};

export function describe(hero) {
  const learned = hero.skills.map((s) => (s.value == null ? s.type : `${s.type} ${s.value}`)).join(", ");
  return `class ${["Fighter", "Ranger", "Mage"][hero.class] ?? hero.class}, level ${hero.level}, ` +
    `${hero.experiences} exp, hp ${hero.hp}, skills [${learned}]`;
}
