// Pulls the game data the item and calculation features need out of Path of
// Building Community's data files (MIT licence; game data (c) Grinding Gear
// Games) and writes src/games/poe1/data/game.js.
//   node scripts/extract-game-data.js <path to PathOfBuilding/src>
// Needs a checkout of https://github.com/PathOfBuildingCommunity/PathOfBuilding
// (src/Data and src/Modules are enough). Rerun when PoB updates its data.
const fs = require('fs');
const path = require('path');
const { parseFile } = require('./luadata');


const POB = process.argv[2] || process.env.POB_SRC || '/tmp/pobsrc/pob/src';
const D = f => path.join(POB, 'Data', f);
const ROOT = path.join(__dirname, '..');

// ---------- PoB's constants and mod constructors ----------
// The data files are read as data (scripts/luadata.js), not run: these
// stand in for the few constructor functions they call.
function mod(name, type, value, ...rest) {
  let i = 0, flags = 0, kw = 0;
  if (typeof rest[i] === 'string') i++;
  if (typeof rest[i] === 'number') flags = rest[i++];
  if (typeof rest[i] === 'number') kw = rest[i++];
  const m = { name, type, value, flags, keywordFlags: kw };
  let t = 1;
  for (; i < rest.length; i++) if (rest[i] != null) m[t++] = rest[i];
  return m;
}
const flag = (name, ...rest) => mod(name, 'FLAG', true, ...rest);
const skill = (name, value, ...rest) => mod('SkillData', 'LIST', { key: name, value }, ...rest);
const bor = (...a) => a.reduce((x, y) => x | y, 0);
const env = { globals: {}, calls: { mod, flag, skill, copyTable: o => Object.assign({}, o), 'bit.bor': bor, bor, 'bit.band': (a, b) => a & b, 'bit.bnot': a => ~a, 'bit.lshift': (a, b) => a << b, 'bit.rshift': (a, b) => a >>> b, 'bit.bxor': (a, b) => a ^ b, 'math.floor': Math.floor } };
parseFile(path.join(POB, 'Data', 'Global.lua'), env);
const ModFlag = env.globals.ModFlag;
const KeywordFlag = env.globals.KeywordFlag;
const SkillTypeMap = env.globals.SkillType;
const skillTypeName = {};
for (const [k, v] of Object.entries(SkillTypeMap)) skillTypeName[v] = k;
const load = (file, args) => parseFile(file, Object.assign({}, env, { args }));

// ---------- misc constants ----------
const miscEnv = Object.assign({}, env, { globals: Object.assign({}, env.globals) });
const misc = require('./luadata').parse(fs.readFileSync(D('Misc.lua'), 'utf8') + '\nreturn data', miscEnv) || {};
const constants = {
  character: misc.characterConstants,
  game: { SkillDamageBaseEffectiveness: misc.gameConstants.SkillDamageBaseEffectiveness, SkillDamageIncrementalEffectiveness: misc.gameConstants.SkillDamageIncrementalEffectiveness },
  monsterEvasion: misc.monsterEvasionTable, monsterAccuracy: misc.monsterAccuracyTable, monsterDamage: misc.monsterDamageTable,
  monsterArmour: misc.monsterArmourTable,
  monster: {
    maxResist: misc.monsterConstants['base_maximum_all_resistances_%'],
    maxPhysReduction: misc.monsterConstants['maximum_physical_damage_reduction_%'],
  },
};
// boss armour/evasion: PoB averages every boss's multiplier (Modules/Data.lua)
{
  const bosses = require('./luadata').parse(fs.readFileSync(D('Bosses.lua'), 'utf8'), Object.assign({}, env, { globals: Object.assign({}, env.globals) })) || {};
  let n = 0, nu = 0, ar = 0, ev = 0, uar = 0, uev = 0;
  for (const b of Object.values(bosses)) {
    n++; ar += b.armourMult || 0; ev += b.evasionMult || 0;
    if (b.isUber) { nu++; uar += b.armourMult || 0; uev += b.evasionMult || 0; }
  }
  constants.boss = { pinnacleArmour: 100 + ar / n, pinnacleEvasion: 100 + ev / n, uberArmour: 100 + uar / nu, uberEvasion: 100 + uev / nu };
}

// ---------- item bases ----------
const bases = {};
const runBases = file => { const b = {}; load(file, [b]); return b; };
for (const f of fs.readdirSync(D('Bases'))) {
  const got = runBases(path.join(D('Bases'), f));
  for (const [name, b] of Object.entries(got || {})) {
    if (b.hidden && !/Flask|Jewel/.test(b.type)) { /* still keep: imports may use them */ }
    const o = { t: b.type };
    if (b.subType) o.st = b.subType;
    if (b.implicit) o.imp = b.implicit;
    if (b.weapon) o.w = { pmin: b.weapon.PhysicalMin || 0, pmax: b.weapon.PhysicalMax || 0, crit: b.weapon.CritChanceBase, aps: b.weapon.AttackRateBase, range: b.weapon.Range };
    if (b.armour) {
      const a = b.armour;
      o.a = {};
      if (a.ArmourBaseMax) o.a.ar = [a.ArmourBaseMin, a.ArmourBaseMax];
      if (a.EvasionBaseMax) o.a.ev = [a.EvasionBaseMin, a.EvasionBaseMax];
      if (a.EnergyShieldBaseMax) o.a.es = [a.EnergyShieldBaseMin, a.EnergyShieldBaseMax];
      if (a.WardBaseMax) o.a.wd = [a.WardBaseMin, a.WardBaseMax];
      if (a.BlockChance) o.a.bl = a.BlockChance;
    }
    if (b.flask) { o.fl = 1; if (b.flask.buff) o.fb = b.flask.buff; }
    if (b.tags) {
      const tg = Object.keys(b.tags).filter(t => /^(two_hand_weapon|one_hand_weapon|bow|claw|dagger|sword|axe|mace|sceptre|staff|wand|shield|quiver|ring|amulet|belt|jewel|abyss_jewel|attack_dagger|rune_dagger|warstaff)$/.test(t));
      if (tg.length) o.tg = tg;
    }
    bases[name] = o;
  }
}

// ---------- skills and gems ----------
const statMapRaw = load(D('SkillStatMap.lua'), [mod, flag, skill]);
const cleanMod = m => {
  if (!m || typeof m !== 'object' || !m.name) return null;
  const o = { n: m.name, t: m.type };
  if (m.value !== null && m.value !== undefined) o.v = m.value;
  if (m.flags) o.f = m.flags;
  if (m.keywordFlags) o.k = m.keywordFlags;
  const tags = [];
  for (let i = 1; m[i] !== undefined; i++) if (m[i]) tags.push(m[i]);
  if (Array.isArray(m)) { /* shouldn't happen */ }
  if (tags.length) o.g = tags;
  return o;
};
// A stat's entry: list of mods plus optional div / mult / value / skillFlag
const cleanStat = e => {
  if (!e || typeof e !== 'object') return null;
  const mods = [];
  const list = Array.isArray(e) ? e : Object.keys(e).filter(k => /^\d+$/.test(k)).sort((a, b) => a - b).map(k => e[k]);
  for (const m of list) { const c = cleanMod(m); if (c) mods.push(c); }
  const o = { m: mods };
  if (!Array.isArray(e)) {
    if (e.div) o.div = e.div;
    if (e.mult) o.mult = e.mult;
    if (e.value !== undefined && e.value !== null) o.value = e.value;
    if (e.skillFlag) o.sf = e.skillFlag;
  }
  return o.m.length || o.sf ? o : null;
};
// toJS turns a mod table with array tags into an object with numeric keys
// unless it's array-like; mods are never array-like (they have names).
const statMap = {};
for (const [k, v] of Object.entries(statMapRaw)) { const c = cleanStat(v); if (c) statMap[k] = c; }

const skills = {};
const SKILL_FILES = ['act_str.lua', 'act_dex.lua', 'act_int.lua', 'other.lua', 'glove.lua', 'sup_str.lua', 'sup_dex.lua', 'sup_int.lua'];
for (const f of SKILL_FILES) {
  const got = {};
  load(path.join(D('Skills'), f), [got, mod, flag, skill]);
  for (const [id, s] of Object.entries(got || {})) {
    const o = { name: s.name };
    if (s.support) o.sup = 1;
    if (s.color) o.c = s.color;
    const types = s.skillTypes ? Object.keys(s.skillTypes).map(k => skillTypeName[k]).filter(Boolean) : [];
    if (types.length) o.ty = types;
    if (s.baseFlags) o.bf = Object.keys(s.baseFlags).filter(k => s.baseFlags[k]);
    if (s.castTime) o.ct = s.castTime;
    if (s.baseEffectiveness) o.be = s.baseEffectiveness;
    if (s.incrementalEffectiveness) o.ie = s.incrementalEffectiveness;
    if (s.weaponTypes) o.wt = Object.keys(s.weaponTypes);
    if (s.stats) o.st = s.stats;
    if (s.constantStats) o.cs = s.constantStats;
    if (s.qualityStats) o.qs = Array.isArray(s.qualityStats) ? s.qualityStats : (s.qualityStats.Default || null);
    if (s.statMap) {
      o.sm = {};
      for (const [k, v] of Object.entries(s.statMap)) { const c = cleanStat(v); if (c) o.sm[k] = c; }
    }
    if (s.baseMods) {
      const bm = (Array.isArray(s.baseMods) ? s.baseMods : Object.values(s.baseMods)).map(cleanMod).filter(Boolean);
      if (bm.length) o.bm = bm;
    }
    if (s.levels) {
      // levels 1-30 as rows: the stat values, then the extra keys in lk order;
      // statInterpolation kept once when every level has the same one
      const list = Array.isArray(s.levels) ? s.levels.map((l, i) => [i + 1, l]) : Object.entries(s.levels).map(([k, l]) => [Number(k), l]);
      const EXTRA = ['critChance', 'damageEffectiveness', 'baseMultiplier', 'attackSpeedMultiplier', 'attackTime', 'cooldown', 'levelRequirement'];
      const lk = EXTRA.filter(k => list.some(([, l]) => l && l[k] != null));
      const round = v => typeof v === 'number' ? +v.toPrecision(7) : v;
      const interp = new Set(list.map(([, l]) => JSON.stringify(l && l.statInterpolation || null)));
      if (interp.size === 1) { const si = JSON.parse([...interp][0]); if (si && si.some(x => x !== 1)) o.si = si; }
      o.lk = lk;
      o.lv = [];
      for (const [lvl, l] of list) {
        if (!l || lvl > 30) continue;
        const arr = Array.isArray(l) ? l : Object.keys(l).filter(k => /^\d+$/.test(k)).sort((a, b) => a - b).map(k => l[k]);
        const row = arr.map(round).concat(lk.map(k => l[k] == null ? null : round(l[k])));
        if (interp.size > 1) row.push(l.statInterpolation || null);
        o.lv[lvl - 1] = row;
      }
      const firstRow = list.find(([, l]) => l);
      o.nv = firstRow ? (Array.isArray(firstRow[1]) ? firstRow[1] : Object.keys(firstRow[1]).filter(k => /^\d+$/.test(k))).length : 0;
      if (interp.size > 1) o.lsi = 1;
    }
    if (s.minionList) o.ml = Array.isArray(s.minionList) ? s.minionList : Object.values(s.minionList);
    if (s.minionHasItemSet) o.mis = 1;
    skills[id] = o;
  }
}
const gemsRaw = load(D('Gems.lua'));
const gems = {};
for (const g of Object.values(gemsRaw)) {
  if (!g.name || !g.grantedEffectId) continue;
  gems[g.name] = { id: g.grantedEffectId, tags: Object.keys(g.tags || {}), max: g.naturalMaxLevel };
  if (g.secondaryGrantedEffectId) gems[g.name].id2 = g.secondaryGrantedEffectId;
}

// ---------- mod line templates ----------
// ModCache.lua maps every mod line PoB has seen (tree, uniques, mods) to its
// parsed modifiers. Lines that differ only in their numbers share a
// template; each number in the parsed mods points at the line's number it
// came from (with a constant factor), so any roll of the line can be parsed.
const cache = load(D('ModCache.lua'));
const NUM = /\d+(?:\.\d+)?/g;
const groups = new Map();
for (const [line, v] of Object.entries(cache)) {
  if (!Array.isArray(v) || !Array.isArray(v[0]) || !v[0].length) continue;
  if (v[1] && String(v[1]).trim()) continue;          // only partly understood
  const key = line.replace(NUM, '#');
  const nums = (line.match(NUM) || []).map(Number);

  const mods = v[0].map(cleanMod);
  if (mods.some(m => !m)) continue;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({ nums, mods });
}
// numeric leaves of a mod: [pathArray, value]
function leaves(obj, pre = [], out = []) {
  if (typeof obj === 'number') out.push([pre, obj]);
  else if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) leaves(v, pre.concat(k), out);
  return out;
}
const getAt = (o, p) => p.reduce((a, k) => (a == null ? a : a[k]), o);
const templates = {};
let tplCount = 0, refCount = 0;
for (const [key, entries] of groups) {
  // all entries must share the same mod shape
  const first = entries[0];
  const shape = JSON.stringify(first.mods.map(m => leaves(m).map(l => l[0].join('.'))));
  const same = entries.filter(e => JSON.stringify(e.mods.map(m => leaves(m).map(l => l[0].join('.')))) === shape &&
    JSON.stringify(e.mods.map(m => m.n)) === JSON.stringify(first.mods.map(m => m.n)));
  const refs = [];   // [modIndex, path, numIndex, factor]
  first.mods.forEach((m, mi) => {
    for (const [p, v] of leaves(m)) {
      if (p[0] === 'f' || p[0] === 'k') continue;      // flags
      let best = null;
      for (let j = 0; j < first.nums.length && !best; j++) {
        const n = first.nums[j];
        if (!n) continue;
        const f = v / n;
        if (!isFinite(f) || f === 0) continue;
        // a factor has to hold for every other roll of the line too
        const ok = same.every(e => Math.abs(getAt(e.mods[mi], p) - e.nums[j] * f) < 1e-6 * Math.max(1, Math.abs(e.nums[j] * f)));
        const varies = same.some(e => e.nums[j] !== first.nums[j]);
        if (ok && (varies || f === 1 || f === -1)) best = [mi, p, j, +f.toPrecision(10)];
      }
      if (best) refs.push(best);
    }
  });
  templates[key] = refs.length ? { m: first.mods, r: refs } : { m: first.mods };
  tplCount++; refCount += refs.length;
}

// ---------- minions and spectres ----------
const minions = {};
for (const [file, spectre] of [['Minions.lua', 0], ['Spectres.lua', 1]]) {
  const got = load(D(file), [mod, flag]) || {};
  for (const [id, m] of Object.entries(got)) {
    if (!m || !m.name) continue;
    const o = { name: m.name, life: m.life || 1 };
    if (spectre) o.sp = 1;
    if (m.energyShield) o.es = m.energyShield;
    if (m.armour) o.ar = m.armour;
    if (m.evasion) o.ev = m.evasion;
    o.res = [m.fireResist || 0, m.coldResist || 0, m.lightningResist || 0, m.chaosResist || 0];
    if (m.limit) o.lim = m.limit;
    if (m.lifeScaling) o.ls = m.lifeScaling;
    if (m.hostile) o.h = 1;
    minions[id] = o;
  }
}
constants.allyLife = misc.monsterAllyLifeTable;
constants.monsterLife = [misc.monsterLifeTable, misc.monsterLifeTable2, misc.monsterLifeTable3];

// timeless jewels: the keystone each conqueror puts in place of keystones
// in radius (PoB's LegionPassives.lua + its conqueror list in ModParser.lua)
const timeless = { conquerors: {}, keystones: {} };
{
  const lp = load(D('TimelessJewelData/LegionPassives.lua'), []);
  for (const n of Object.values(lp.nodes || {})) if (n && /_keystone_/.test(n.id || '')) timeless.keystones[n.id] = { name: n.dn, sd: Object.values(n.sd || {}) };
  // Glorious Vanity: what its lookup table's ids mean (PoB's LegionPassives
  // nodes and additions, in order) and where each tree node sits in the
  // table (NodeIndexMapping.lua). The table itself (~50 MB) is fetched from
  // PoB's repository only when a build has the jewel.
  const arr = o => Object.keys(o || {}).map(Number).sort((a, b) => a - b).map(k => o[k]);
  const stat = n => { const st = {}; for (const [k, v] of Object.entries(n.stats || {})) st[k] = [v.min, v.max, v.fmt, v.index]; return { dn: n.dn, sd: arr(n.sd), ss: arr(n.sortedStats), st }; };
  const map = fs.readFileSync(path.join(POB, 'Data', 'TimelessJewelData', 'NodeIndexMapping.lua'), 'utf8');
  const idx = {}, l2g = {};
  for (const m of map.matchAll(/^nodeIDList\[(\d+)\] = \{ index = (\d+), size = (\d+) \}/gm)) idx[m[1]] = [+m[2], +m[3]];
  for (const m of map.matchAll(/^nodeIDList\["localIdToGlobalId"\]\[1\]\[(\d+)\] = (\d+)/gm)) l2g[m[1]] = +m[2];
  timeless.gv = {
    size: +/nodeIDList\["size"\] = (\d+)/.exec(map)[1], seedMin: 100, seedMax: 8000, additionsCount: 337, idx, l2g,
    sizeNotable: +/nodeIDList\["sizeNotable"\] = (\d+)/.exec(map)[1],
    nodes: arr(lp.nodes).map(n => n ? Object.assign(stat(n), { id: n.id }) : 0),
    adds: arr(lp.additions).map(stat),
  };
  // the other timeless jewels (PoB's LethalPride.zip etc.: one byte per
  // notable per seed), for the timeless jewel finder; their tables are
  // downloaded from PoB's repository when the finder runs
  const l2gAll = {};
  for (const m of map.matchAll(/^nodeIDList\["localIdToGlobalId"\]\[(\d+)\]\[(\d+)\] = (\d+)/gm)) (l2gAll[m[1]] = l2gAll[m[1]] || {})[m[2]] = +m[3];
  timeless.l2g = l2gAll;
  const dataLua = fs.readFileSync(path.join(POB, 'Modules', 'Data.lua'), 'utf8');
  const tbl = name => { const b = new RegExp('data\\.' + name + ' = \\{([\\s\\S]*?)\\n\\}').exec(dataLua)[1]; const o = {}; for (const m of b.matchAll(/\[(\d+)\] = ([^,\n]+)/g)) o[m[1]] = m[2].trim().replace(/"/g, ''); return o; };
  const names = tbl('timelessJewelTypes'), mins = tbl('timelessJewelSeedMin'), maxs = tbl('timelessJewelSeedMax');
  timeless.types = {};
  for (const k of Object.keys(names)) if (+k <= 6) timeless.types[k] = { name: names[k], seedMin: eval(mins[k]), seedMax: eval(maxs[k]) };
  // Which outcomes each jewel can give at all (the finder only offers stats
  // these can produce): ids >= additionsCount are replacement nodes, lower
  // ones additions. Every notable can get every outcome of its jewel (and
  // for GV every small passive every small outcome), so one list per kind.
  {
    const zlib = require('zlib');
    const TD = path.join(POB, 'Data', 'TimelessJewelData');
    const A = timeless.gv.additionsCount, gv = timeless.gv;
    const FILES = { 2: 'LethalPride', 3: 'BrutalRestraint', 4: 'MilitantFaith', 5: 'ElegantHubris', 6: 'HeroicTragedy' };
    timeless.outcomes = {};
    for (const [t, f] of Object.entries(FILES)) {
      const raw = zlib.inflateSync(fs.readFileSync(path.join(TD, f + '.zip')));
      const ty = timeless.types[t], ss = ty.seedMax - ty.seedMin + 1, l2g = l2gAll[t] || {}, s = new Set();
      for (let i = 0; i < raw.length && i < gv.sizeNotable * ss; i++) { let x = raw[i]; if (l2g[x] !== undefined) x = l2g[x]; s.add(x); }
      timeless.outcomes[t] = { n: [...s].sort((a, b) => a - b), s: [] };
    }
    const parts = []; for (let i = 0; fs.existsSync(path.join(TD, 'GloriousVanity.zip.part' + i)); i++) parts.push(fs.readFileSync(path.join(TD, 'GloriousVanity.zip.part' + i)));
    const raw = zlib.inflateSync(Buffer.concat(parts));
    const ss = gv.seedMax - gv.seedMin + 1, conv = v => gv.l2g[v] !== undefined ? gv.l2g[v] : v;
    const n = new Set(), sm = new Set();
    let off = gv.size * ss;
    for (const [, [index, size]] of Object.entries(gv.idx).sort((a, b) => a[1][0] - b[1][0])) {
      let p = off;
      for (let so = 0; so < ss; so++) {
        const len = raw[index * ss + so], b = raw.subarray(p, p + len); p += len;
        if (!len) continue;
        if (index >= gv.sizeNotable) sm.add(conv(b[0]));
        else if (len === 2 || len === 3) n.add(conv(b[0]));
        else if (len === 6 || len === 8) { let bias = 0; for (let i = 0; i < len / 2; i++) { n.add(conv(b[i])); bias += conv(b[i]) <= 21 ? 1 : -1; } n.add(A + (bias >= 0 ? 76 : 77)); }
      }
      off += size;
    }
    timeless.outcomes[1] = { n: [...n].sort((a, b) => a - b), s: [...sm].sort((a, b) => a - b) };
    try { timeless.ref = require('child_process').execSync('git rev-parse HEAD', { cwd: POB }).toString().trim(); } catch (e) { timeless.ref = 'master'; }
  }
  const mp = fs.readFileSync(path.join(POB, 'Modules', 'ModParser.lua'), 'utf8');
  for (const m of mp.matchAll(/\["(\w+)"\]\s*=\s*\{\s*id = "?(\w+)"?, type = "(\w+)" \}/g)) timeless.conquerors[m[1]] = m[3] + '_keystone_' + m[2];
}

// pantheon gods: every soul's lines (PoB applies all of them)
const pantheons = {};
{
  const pt = load(D('Pantheons.lua'), []);
  const arr = o => Object.keys(o || {}).map(Number).sort((a, b) => a - b).map(k => o[k]);
  for (const [k, g] of Object.entries(pt || {})) pantheons[k] = { major: !!g.isMajorGod, name: (arr(g.souls)[0] || {}).name, lines: arr(g.souls).flatMap(sl => arr(sl.mods).map(m => m.line)) };
}
// stats PoB keeps decimals for when scaling (data.highPrecisionMods)
const highPrecision = {};
{
  const dl = fs.readFileSync(path.join(POB, 'Modules', 'Data.lua'), 'utf8');
  const blk = /data\.highPrecisionMods = \{([\s\S]*?)\n\}/.exec(dl);
  if (blk) for (const m of blk[1].matchAll(/\["(\w+)"\] = \{\s*\["(\w+)"\] = (\d+)/g)) (highPrecision[m[1]] = highPrecision[m[1]] || {})[m[2]] = +m[3];
}

const out = {
  source: 'Path of Building Community data (MIT), game data (c) Grinding Gear Games',
  modFlag: ModFlag, keywordFlag: KeywordFlag, skillTypes: SkillTypeMap,
  constants, bases, gems, skills, statMap, templates, minions, timeless, pantheons, highPrecision,
};
const js = `window.GAME_DATA = ${JSON.stringify(out)};\nif (typeof module !== 'undefined') module.exports = window.GAME_DATA;\n`;
fs.writeFileSync(path.join(ROOT, 'src', 'games', 'poe1', 'data', 'game.js'), js.replace(/^window\./, '(typeof window !== "undefined" ? window : globalThis).').replace('module.exports = window.GAME_DATA', 'module.exports = (typeof window !== "undefined" ? window : globalThis).GAME_DATA'));
console.log('bases', Object.keys(bases).length, 'skills', Object.keys(skills).length, 'gems', Object.keys(gems).length,
  'stat map', Object.keys(statMap).length, 'minions', Object.keys(minions).length, 'templates', tplCount, 'refs', refCount, (js.length / 1024).toFixed(0) + ' KB');
