// Builds raw/cluster-types.json from Path of Building's game data:
//   node scripts/extract-cluster-types.js <PoB>/src/Data/ClusterJewels.lua <PoB>/src/Data/ModJewelCluster.lua
// Per jewel size: every enchant ("type": Fire Damage, Minion Damage...) with
// its small-passive stats, and which notables can roll with it.
const fs = require('fs');
const path = require('path');
const [cjPath, mjPath] = process.argv.slice(2);
const cj = fs.readFileSync(cjPath, 'utf8');
const mj = fs.readFileSync(mjPath, 'utf8');
const strs = body => [...(body || '').matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1].replace(/\\"/g, '"').replace(/\\n/g, '\n'));

const sizes = {};
const parts = cj.split('notableSortOrder')[0].split(/\["(Small|Medium|Large) Cluster Jewel"\] = \{/);
for (let i = 1; i < parts.length; i += 2) {
  const kind = parts[i].toLowerCase();
  const body = parts[i + 1];
  const types = [];
  const re = /\["([^"]+)"\] = \{\s*name = "([^"]+)",\s*icon = "([^"]+)",(?:\s*masteryIcon = "[^"]+",)?\s*tag = "[^"]+",\s*stats = \{([^}]*)\},\s*enchant = \{([^}]*)\}/g;
  let m;
  while ((m = re.exec(body))) {
    if (/^old_do_not_use/.test(m[1])) continue;
    types.push({ tag: m[1], name: m[2], icon: m[3], stats: strs(m[4]), enchant: strs(m[5]) });
  }
  sizes[kind] = types;
}
const sortOrder = {};
for (const m of cj.split('notableSortOrder')[1].split(/\n\t\},/)[0].matchAll(/\["([^"]+)"\] = (\d+)/g)) sortOrder[m[1]] = Number(m[2]);

const notables = {};
for (const m of mj.matchAll(/"1 Added Passive Skill is ([^"]+)".*?weightKey = \{([^}]*)\}, weightVal = \{([^}]*)\}/g)) {
  const keys = strs(m[2]), vals = m[3].split(',').map(Number);
  const tags = keys.filter((k, j) => k !== 'default' && vals[j] > 0);
  if (!tags.length || sortOrder[m[1]] === undefined) continue;
  const n = notables[m[1]] || (notables[m[1]] = { sort: sortOrder[m[1]], tags: [] });
  for (const t of tags) if (!n.tags.includes(t)) n.tags.push(t);
}
// newer enchant tags whose notables are still listed under an older tag
const ALIAS = { affliction_aura_effect: 'old_do_not_use_affliction_aura_effect', affliction_curse_effect: 'affliction_curse_effect_small',
  affliction_chance_to_block_attack_damage: 'affliction_chance_to_block', affliction_chance_to_block_spell_damage: 'affliction_chance_to_block' };
for (const n of Object.values(notables)) for (const [tag, old] of Object.entries(ALIAS)) if (n.tags.includes(old) && !n.tags.includes(tag)) n.tags.push(tag);
const out = { source: 'Path of Building Data/ClusterJewels.lua + ModJewelCluster.lua', sizes, notables };
fs.writeFileSync(path.join(__dirname, '..', 'raw', 'cluster-types.json'), JSON.stringify(out, null, 1));
console.log(Object.entries(sizes).map(([k, v]) => `${k}: ${v.length} types`).join(', '), '|', Object.keys(notables).length, 'notables');
