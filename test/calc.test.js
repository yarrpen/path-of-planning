// Items and calculations: mod parsing, local item numbers, skill damage, and
// the order of calculation (flat, increased, more; conversion before scaling).
const assert = require('assert');
require('../src/games/poe1/data/game.js');
const Calc = require('../src/games/poe1/calc.js');

// mod lines with any roll
const life = Calc.parseLine('+92 to maximum Life');
assert.deepStrictEqual(life.map(m => [m.n, m.t, m.v]), [['Life', 'BASE', 92]]);
const added = Calc.parseLine('Adds 5 to 9 Physical Damage to Attacks');
assert.deepStrictEqual(added.map(m => [m.n, m.v]), [['PhysicalMin', 5], ['PhysicalMax', 9]]);
assert.strictEqual(Calc.parseLine('-17% to Chaos Resistance')[0].v, -17);
assert.strictEqual(Calc.parseLine('1% increased Critical Strike Chance per 12 Strength')[0].g[0].div, 12);
assert.strictEqual(Calc.parseLine('this is not a mod'), null);

// local weapon numbers, as PoB works them out: (base + flat) x (1 + increased) x (1 + quality)
const sword = Calc.parseItem(['Rarity: RARE', 'Test Edge', 'Corsair Sword', 'Quality: 20', 'Implicits: 1', '40% increased Global Accuracy Rating',
  'Adds 10 to 20 Physical Damage', '100% increased Physical Damage', '10% increased Attack Speed', '+30 to maximum Life'].join('\n'));
assert.deepStrictEqual([sword.weapon.PhysicalMin, sword.weapon.PhysicalMax], [Math.round(30 * 2 * 1.2), Math.round(100 * 2 * 1.2)]);
assert.strictEqual(sword.weapon.AttackRate, Math.round(1.55 * 1.1 * 100) / 100);
assert.ok(sword.global.some(m => m.n === 'Life' && m.v === 30), 'life stays global');
assert.ok(!sword.global.some(m => m.n === 'PhysicalDamage'), 'local increased physical is used up');

// local armour: base x (1 + increased + quality)
const body = Calc.parseItem(['Rarity: RARE', 'Test Coat', 'Vaal Regalia', 'Quality: 20', 'Implicits: 0', '+50 to maximum Energy Shield', '100% increased Energy Shield'].join('\n'));
assert.strictEqual(body.armour.EnergyShield, Math.round((197 + 50) * (1 + 1) * 1.2));

// the game's Ctrl+C format
const game = Calc.parseItem(['Item Class: Body Armours', 'Rarity: Rare', 'Doom Shell', 'Vaal Regalia', '--------', 'Quality: +20% (augmented)', 'Energy Shield: 600 (augmented)',
  '--------', 'Requirements:', 'Level: 68', 'Int: 194', '--------', 'Item Level: 86', '--------', '+90 to maximum Life', '+40% to Fire Resistance (crafted)', '--------', 'Corrupted'].join('\n'));
assert.strictEqual(game.armour.EnergyShield, 600);
assert.strictEqual(game.explicits.length, 2);
assert.ok(game.corrupted);

// a plain character: level 90 Witch with Fireball 20
const witch = Calc.calculate({ level: 90, classIndex: 3, classAttr: [14, 14, 32], treeLines: [], items: {}, skill: { gems: [{ skillId: 'Fireball', level: 20, quality: 0 }] } });
const o = witch.output;
assert.strictEqual(o.Life, 38 + 12 * 90 + 7);       // + Str / 2
assert.strictEqual(o.Mana, 34 + 6 * 90 + 16);       // + Int / 2
assert.strictEqual(o.FireResist, -60);
const fb = Calc.skillStats('Fireball', 20, 0);
assert.deepStrictEqual(o.skill.types.Fire, [fb.data.FireMin, fb.data.FireMax]);
assert.ok(Math.abs(o.skill.speed - 1 / 0.75) < 1e-9);

// increased adds up, more multiplies: 50% + 50% increased and 20% more = x2 x1.2
const scaled = Calc.calculate({ level: 90, classIndex: 3, classAttr: [14, 14, 32], items: {},
  treeLines: [{ line: '50% increased Fire Damage' }, { line: '50% increased Spell Damage' }, { line: '20% more Damage' }],
  skill: { gems: [{ skillId: 'Fireball', level: 20, quality: 0 }] } });
assert.deepStrictEqual(scaled.output.skill.types.Fire, [Math.round(fb.data.FireMin * 2 * 1.2), Math.round(fb.data.FireMax * 2 * 1.2)]);

// conversion before scaling: 50% physical converted to fire is scaled by both
const conv = Calc.calculate({ level: 90, classIndex: 4, classAttr: [14, 14, 14], items: { 'Weapon 1': Calc.parseItem('Rarity: NORMAL\nCorsair Sword\nImplicits: 0') },
  treeLines: [{ line: '50% of Physical Damage Converted to Fire Damage' }, { line: '100% increased Fire Damage' }, { line: '100% increased Physical Damage' }],
  skill: { gems: [{ skillId: 'Cleave', level: 1, quality: 0 }] } });
const cl = Calc.skillStats('Cleave', 1, 0);
const bm = cl.extra.baseMultiplier;
const melee = Math.floor(14 / 5);   // Str bonus to melee physical
const phys = [20 * bm, 80 * bm];
assert.deepStrictEqual(conv.output.skill.types.Fire, phys.map(v => Math.round(Math.round(v * (1 + (100 + 100 + melee) / 100)) * 0.5)));
assert.deepStrictEqual(conv.output.skill.types.Physical, phys.map(v => Math.round(Math.round(v * (1 + (100 + melee) / 100)) * 0.5)));

// resistances cap at the maximum
const capped = Calc.calculate({ level: 90, classIndex: 3, classAttr: [14, 14, 32], items: {}, treeLines: [{ line: '+200% to Fire Resistance' }, { line: '+2% to maximum Fire Resistance' }] });
assert.strictEqual(capped.output.FireResist, 77);
assert.strictEqual(capped.output.FireResistTotal, 140);

// a PoB build's items and skills
const xml = '<PathOfBuilding><Build level="95" className="Witch" ascendClassName="Elementalist" mainSocketGroup="1"/>' +
  '<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" slot="Body Armour" mainActiveSkill="1"><Gem nameSpec="Fireball" skillId="Fireball" level="21" quality="20" enabled="true"/>' +
  '<Gem nameSpec="Controlled Destruction" skillId="SupportControlledDestruction" level="20" quality="0" enabled="true"/></Skill></SkillSet></Skills>' +
  '<Items activeItemSet="1"><Item id="1">\nRarity: RARE\nDoom Shell\nVaal Regalia\nImplicits: 0\n+90 to maximum Life\n</Item><ItemSet id="1"><Slot name="Body Armour" itemId="1"/></ItemSet></Items></PathOfBuilding>';
const pb = Calc.readPobBuild(xml);
assert.strictEqual(pb.level, 95);
assert.strictEqual(pb.slots['Body Armour'], '1');
assert.strictEqual(pb.groups[0].gems.length, 2);
const r = Calc.calculate({ level: pb.level, classIndex: 3, classAttr: [14, 14, 32], items: { 'Body Armour': Calc.parseItem(pb.items['1']) }, treeLines: [],
  skill: { gems: pb.groups[0].gems } });
assert.strictEqual(r.output.Life, 38 + 12 * 95 + 7 + 90);
assert.deepStrictEqual(r.output.skill.supports, ['Controlled Destruction']);
console.log('calc OK: mods, items, Fireball', o.skill.types.Fire.join('-'), 'conversion, caps, PoB items and skills');

// flasks: "during Effect" mods count (scaled by flask effect); Doryani's blocks non-lightning
{
  const C = require('../src/games/poe1/calc.js');
  const w = C.parseItem('Rarity: Normal\nVaal Greatsword');
  const dory = C.parseItem("Rarity: UNIQUE\nDoryani's Prototype\nSaint's Hauberk\nDeal no Non-Lightning Damage");
  const vink = C.parseItem('Rarity: UNIQUE\nVessel of Vinktar\nTopaz Flask\n70% increased effect\n50% of Physical Damage Converted to Lightning during Effect');
  const gems = [{ skillId: 'Cleave', level: 20, quality: 0, enabled: true }];
  const run = (items, flasks) => C.calculate({ level: 90, classIndex: 1, classAttr: [32, 14, 14], treeLines: [], items, jewels: [], skill: { gems, activeId: 'Cleave' }, groups: [], config: { flasks } }).output.skill;
  const noFlask = run({ 'Weapon 1': w, 'Body Armour': dory }, true);
  assert.strictEqual(noFlask.averageHit, 0, 'Doryani blocks physical');
  assert.deepStrictEqual(noFlask.blocked, ['Physical']);
  const withFlask = run({ 'Weapon 1': w, 'Body Armour': dory, 'Flask 1': vink }, true);
  assert.ok(withFlask.types.Lightning && withFlask.averageHit > 0, 'Vinktar converts to lightning');
  assert.strictEqual(run({ 'Weapon 1': w, 'Body Armour': dory, 'Flask 1': vink }, false).averageHit, 0, 'flasks off');
  console.log('flask tests ok');
}

// the enemy: base resistances, penetration, curses, exposure, equal to yours
{
  const fire = (config, extra = {}) => Calc.calculate(Object.assign({ level: 90, classIndex: 3, classAttr: [14, 14, 32], treeLines: [], items: {},
    skill: { gems: [{ skillId: 'Fireball', level: 20, quality: 0 }] }, config }, extra)).output;
  const none = fire({ enemyType: 'None' }).skill;
  assert.ok(Math.abs(none.averageHit - none.rawAverageHit) < 0.01, 'no resist against a regular enemy');
  const pin = fire({ enemyType: 'Pinnacle' });
  assert.strictEqual(pin.enemy.resist.Fire, 50);
  assert.ok(Math.abs(pin.skill.averageHit - pin.skill.rawAverageHit * 0.5) < 0.01, 'pinnacle boss: 50% fire resist');
  const pen = fire({ enemyType: 'Pinnacle' }, { treeLines: [{ line: 'Damage Penetrates 10% Fire Resistance', src: 'test' }] }).skill;
  assert.ok(Math.abs(pen.averageHit - pen.rawAverageHit * 0.6) < 0.01, 'penetration');
  const cursed = fire({ enemyType: 'Pinnacle' }, { groups: [{ enabled: true, gems: [{ skillId: 'Flammability', level: 20, quality: 0, enabled: true }] }] });
  assert.ok(cursed.enemy.resist.Fire < 50 && cursed.enemy.curses.length === 1, 'Flammability lowers fire resist');
  const exp = fire({ enemyType: 'Pinnacle' }, { treeLines: [{ line: '10% chance to inflict Fire Exposure on Hit', src: 'test' }] });
  assert.strictEqual(exp.enemy.resist.Fire, 40, 'exposure -10%');
  const eq = fire({ enemyType: 'Pinnacle' }, { treeLines: [{ line: 'nearby Enemies have Lightning Resistance equal to yours', src: 'test' }] });
  assert.strictEqual(eq.enemy.resist.Lightning, eq.LightningResist, 'equal to yours'); assert.ok(eq.enemy.equal.Lightning);
  assert.strictEqual(fire({ enemyType: 'Pinnacle' }, { treeLines: [{ line: 'Enemies within 5 metres have -300% to Fire Resistance', src: 'test' }] }).enemy.resist.Fire, -200, 'floor');
  console.log('enemy tests ok');
}

// minions: counts from skill limits, golem buffs, Animate Guardian gear auras
{
  const zombie = { enabled: true, gems: [{ skillId: 'RaiseZombie', level: 20, quality: 0, enabled: true }] };
  const golem = { enabled: true, gems: [{ skillId: 'SummonStoneGolem', level: 20, quality: 0, enabled: true }] };
  const ag = { enabled: true, gems: [{ skillId: 'AnimateGuardian', level: 20, quality: 0, enabled: true }] };
  const base = { level: 90, classIndex: 3, classAttr: [14, 14, 32], treeLines: [], items: {}, skill: { gems: [{ skillId: 'Fireball', level: 20, quality: 0 }] }, config: { enemyType: 'None' } };
  const r = Calc.calculate(Object.assign({}, base, { groups: [zombie, golem] })).output;
  const z = r.minions.list.find(m => m.name === 'Raised Zombie');
  assert.ok(z && z.count >= 6 && z.life > 0, 'zombies counted');
  assert.strictEqual(r.minions.total, z.count + 1, 'zombies + golem');
  const plain = Calc.calculate(Object.assign({}, base, { groups: [] })).output;
  assert.ok(r.LifeRegen > (plain.LifeRegen || 0), 'stone golem regen buff');
  const leer = Calc.parseItem('Rarity: UNIQUE\nLeer Cast\nFestival Mask\nYou and Allies within 7.5 metres gain 50% increased Damage');
  const withAg = Calc.calculate(Object.assign({}, base, { groups: [ag], guardian: { Helmet: leer } })).output;
  const noAg = Calc.calculate(Object.assign({}, base, { groups: [ag] })).output;
  assert.ok(withAg.minions.guardian && withAg.minions.guardian.gear[0] === 'Leer Cast', 'guardian wears Leer Cast');
  assert.ok(Math.abs(withAg.skill.averageHit / noAg.skill.averageHit - 1.5 / 1) < 0.2, 'Leer Cast on the guardian boosts your damage');
  console.log('minion tests ok');
}

// damage over time: skill DoT (Righteous Fire) and ailments
{
  const base = { level: 90, classIndex: 3, classAttr: [14, 14, 32], treeLines: [], items: {}, config: { enemyType: 'None' } };
  const rf = Calc.calculate(Object.assign({}, base, { skill: { gems: [{ skillId: 'RighteousFire', level: 20, quality: 0 }] } })).output;
  assert.ok(rf.skill.dotDps > 0 && rf.skill.dot.Fire, 'Righteous Fire burns');
  assert.ok(Math.abs(rf.skill.dot.Fire.base - (rf.Life * Calc.skillStats('RighteousFire', 20, 0).data.RFLifeMultiplier + (rf.EnergyShield || 0) * (Calc.skillStats('RighteousFire', 20, 0).data.RFESMultiplier || 0))) < 1, 'RF base from life and ES');
  const multi = Calc.calculate(Object.assign({}, base, { treeLines: [{ line: '+50% to Damage over Time Multiplier', src: 'test' }], skill: { gems: [{ skillId: 'RighteousFire', level: 20, quality: 0 }] } })).output;
  assert.ok(Math.abs(multi.skill.dotDps / rf.skill.dotDps - 1.5) < 0.01, 'DoT multiplier');
  const ign = Calc.calculate(Object.assign({}, base, { treeLines: [{ line: '100% chance to Ignite', src: 'test' }], skill: { gems: [{ skillId: 'Fireball', level: 20, quality: 0 }] } })).output;
  assert.ok(ign.skill.ailments && ign.skill.ailments.Ignite && ign.skill.ailments.Ignite.dps > 0, 'Fireball ignites');
  assert.ok(Math.abs(ign.skill.totalDps - ign.skill.dps - ign.skill.ailmentDps) < 0.01, 'total = hit + ailments');
  const psn = Calc.calculate(Object.assign({}, base, { treeLines: [{ line: '100% chance to Poison on Hit', src: 'test' }], skill: { gems: [{ skillId: 'Fireball', level: 20, quality: 0 }] } })).output;
  assert.ok(!(psn.skill.ailments.Poison || {}).dps, 'fire-only hit gives no poison');
  console.log('damage over time tests ok');
}
