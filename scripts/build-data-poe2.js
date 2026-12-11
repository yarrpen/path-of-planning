// Converts GGG's official Path of Exile 2 passive tree export
// (https://github.com/grindinggear/poe2-skilltree-export) into the compact
// data file the planner loads for PoE2: src/games/poe2/data/poe2.js, plus
// its sprite sheets in src/games/poe2/assets/poe2-*.webp.
//
// Usage: npm run data:poe2 -- <poe2-skilltree-export checkout> [version]
//   e.g. git clone --depth 1 https://github.com/grindinggear/poe2-skilltree-export /tmp/poe2x
//        npm run data:poe2 -- /tmp/poe2x 0.5.5
//
// The output has the same shape as the PoE1 passive data (scripts/build-data.js)
// so the shared renderer, solver and panels work on it, plus the PoE2-only
// parts: attribute nodes (pick Str/Dex/Int), class overrides, unlock
// constraints, free nodes and nodes that grant passive points.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = process.argv[2];
if (!SRC) { console.error('usage: node scripts/build-data-poe2.js <poe2-skilltree-export dir> [version]'); process.exit(1); }
const raw = JSON.parse(fs.readFileSync(path.join(SRC, 'data.json'), 'utf8'));
let version = process.argv[3];
if (!version) {
  try { version = require('child_process').execFileSync('git', ['-C', SRC, 'log', '-1', '--format=%s'], { encoding: 'utf8' }).trim(); } catch (e) { version = 'unknown'; }
}

const { nodes, groups, classes } = raw;
const r1 = v => Math.round(v * 10) / 10;

// ---- which nodes the planner keeps ----
// Mastery nodes are art in the middle of a group (linked to its notables but
// never allocated); blighted nodes are anoint-only and sit off the tree.
const keep = new Map();
for (const [id, n] of Object.entries(nodes)) {
  if (id === 'root' || n.x === undefined) continue;
  if (n.isMastery || n.isBlighted) continue;
  keep.set(id, n);
}

// Ascendancy id ("Witch1") -> display name, class index, position in class
const ascOf = {};
classes.forEach((c, ci) => (c.ascendancies || []).forEach((a, ai) => {
  if (a && a.name) ascOf[a.id] = { name: a.name, cls: ci, index: ai + 1 };
}));
// Every ascendancy's nodes are drawn only when that ascendancy is chosen.
for (const [id, n] of keep) if (n.ascendancyId && !ascOf[n.ascendancyId]) keep.delete(id);

const out = [];
const index = new Map();
for (const [id, n] of keep) {
  const type = n.classStartIndex !== undefined ? 'start'
    : n.isAscendancyStart ? 'ascStart'
    : n.isKeystone ? 'keystone'
    : n.isJewelSocket ? 'jewel'
    : n.isNotable ? 'notable' : 'normal';
  const o = { id: Number(id), name: n.name || '', type, x: r1(n.x), y: r1(n.y), g: n.group, o: n.orbit, s: n.stats || [] };
  if (type === 'start') {
    // several classes share one start (Witch and Sorceress...)
    const list = Array.isArray(n.classStartIndex) ? n.classStartIndex : [n.classStartIndex];
    o.cls = list.filter(ci => classes[ci]);
    o.name = o.cls.map(ci => classes[ci].name).join(' / ');
  }
  if (n.ascendancyId) {
    o.asc = n.ascendancyId;
    if (type === 'ascStart') o.name = ascOf[n.ascendancyId].name;
    if (n.isMultipleChoice) o.mc = 1;
    if (n.isMultipleChoiceOption) o.mco = 1;
  }
  if (n.isGenericAttribute) o.attr = 1;
  if (n.isFree) o.free = 1;
  if (n.grantedPassivePoints) o.gp = n.grantedPassivePoints;
  if (n.weaponPassivePointsGranted) o.gwp = n.weaponPassivePointsGranted;
  if (n.unlockConstraint) o.uc = { n: n.unlockConstraint.nodes || [], a: n.unlockConstraint.ascendancy };
  if (n.grantedSkill) o.gs = n.grantedSkill;
  // 1.0 "choose one" notables (list choices): one node, several effects
  if (n.variantEffects) o.choices = n.variantEffects.map(e => ({ id: e.effect, s: [...(e.stats || []), ...(e.grantedSkill ? ['Grants Skill: ' + (e.grantedSkill.typeLine || e.grantedSkill.baseType)] : [])] }));
  if (n.reminderText) o.rem = n.reminderText;
  if (n.flavourText) o.fl = n.flavourText;
  if (n.icon) o.ic = n.icon;
  index.set(id, out.length);
  out.push(o);
}

// ---- edges: the export lists them with the arc centre for curved ones ----
// (0.x: a top-level edges list; 1.0: each node's in/out ids, with the curved
// ones also under the node's connections)
if (!raw.edges) {
  raw.edges = [];
  const arcs = new Map();
  for (const [id, n] of Object.entries(nodes)) for (const c of n.connections || []) {
    arcs.set(id + ',' + c.to, c); arcs.set(c.to + ',' + id, c);
  }
  for (const [id, n] of Object.entries(nodes)) for (const to of n.out || []) {
    const c = arcs.get(id + ',' + to);
    raw.edges.push(c ? { from: id, to, orbit: c.orbit, orbitX: c.orbitX, orbitY: c.orbitY } : { from: id, to });
  }
}
const edgeSet = new Set();
const edges = [], edgeArcs = [], ascEdges = [], ascArcs = [], ascHidden = [];
const hidden = new Set([...keep].filter(([, n]) => n.hideConnection).map(([id]) => id));
for (const e of raw.edges) {
  const fa = String(e.from), fb = String(e.to);
  if (!keep.has(fa) || !keep.has(fb) || fa === fb) continue;
  const a = index.get(fa), b = index.get(fb);
  const k = Math.min(a, b) + ',' + Math.max(a, b);
  if (edgeSet.has(k)) continue;
  edgeSet.add(k);
  const pair = [Math.min(a, b), Math.max(a, b)];
  const arc = e.orbit ? [r1(e.orbitX), r1(e.orbitY)] : 0;
  const A = out[a], B = out[b];
  if (A.asc || B.asc) {
    // ascendancy trees are separate: no link to the class start
    // (hideConnection: linked, but the game draws no line)
    if (A.asc && A.asc === B.asc) { ascEdges.push(pair); ascArcs.push(arc); ascHidden.push(hidden.has(fa) || hidden.has(fb) ? 1 : 0); }
    continue;
  }
  edges.push(pair); edgeArcs.push(arc);
}

// ---- ascendancy bubbles: every ascendancy stays where the export puts it
// (a ring around the tree), so all of them can be shown at once like Path
// of Building does; only the chosen one can be allocated ----
const main = out.filter(o => !o.asc);
const minX = Math.min(...main.map(o => o.x)), maxX = Math.max(...main.map(o => o.x));
const minY = Math.min(...main.map(o => o.y)), maxY = Math.max(...main.map(o => o.y));
const ascendancies = [];
const grp = {};
for (const o of out) if (!grp[o.g]) grp[o.g] = { x: groups[o.g].x, y: groups[o.g].y };
// each bubble is centred on its tree's bounding box
const middle = list => [(Math.min(...list.map(o => o.x)) + Math.max(...list.map(o => o.x))) / 2, (Math.min(...list.map(o => o.y)) + Math.max(...list.map(o => o.y))) / 2];
for (const [id, a] of Object.entries(ascOf)) {
  const list = out.filter(o => o.asc === id);
  const start = list.find(o => o.type === 'ascStart');
  if (!start) continue;
  const [mx, my] = middle(list);
  const radius = Math.max(...list.map(o => Math.hypot(o.x - mx, o.y - my))) + 80;
  ascendancies.push({ id, name: a.name, cls: a.cls, index: a.index, start: index.get(String(start.id)), x: r1(mx), y: r1(my), r: Math.round(radius) });
}
ascendancies.sort((a, b) => a.cls - b.cls || a.index - b.index);

// ---- overrides: some passives change per class; attribute nodes pick one of three ----
const ovKeys = new Map();
const overrides = [];
const ovIndex = key => {
  if (!ovKeys.has(key)) {
    const so = raw.skillOverrides[key];
    ovKeys.set(key, overrides.length);
    overrides.push({ name: so.name, s: so.stats || [], ic: so.icon });
  }
  return ovKeys.get(key);
};
const classOverrides = classes.map(c => {
  const m = {};
  for (const [nid, key] of Object.entries(c.overridePairs || {})) if (keep.has(nid) && raw.skillOverrides[key]) m[nid] = ovIndex(String(key));
  return m;
});
// (ids like generic_attribute_strength; intelligence has a trailing _ in 0.5)
const ATTR_IDS = { str: /^generic_attribute_str/, dex: /^generic_attribute_dex/, int: /^generic_attribute_int/ };
const attributes = {};
for (const [k, re] of Object.entries(ATTR_IDS)) {
  const key = Object.keys(raw.skillOverrides).find(x => re.test(raw.skillOverrides[x].id || ''));
  if (key) attributes[k] = ovIndex(key);
}

// ---- sprites: GGG's sheets, already webp in the export ----
const used = new Set();
for (const o of [...out, ...overrides]) if (o.ic) used.add(o.ic);
const SHEET_FILES = { skills: 'skills', 'skills-disabled': 'skills-disabled', frame: 'frame', jewel: 'jewel' };
const sheets = {};
for (const [json, file] of Object.entries(SHEET_FILES)) {
  const meta = JSON.parse(fs.readFileSync(path.join(SRC, 'assets', json + '.json'), 'utf8'));
  for (const [full, f] of Object.entries(meta.frames)) {
    const [key, name] = [full.slice(0, full.indexOf(':')), full.slice(full.indexOf(':') + 1)];
    if (/Active$|Inactive$/.test(key) && !used.has(name)) continue;
    const sheet = sheets[key] || (sheets[key] = { file: 'poe2-' + file + '.webp', w: meta.meta.size.w, h: meta.meta.size.h, coords: {} });
    sheet.coords[name] = [f.frame.x, f.frame.y, f.frame.w, f.frame.h];
  }
  fs.copyFileSync(path.join(SRC, 'assets', file + '.webp'), path.join(ROOT, 'src', 'games', 'poe2', 'assets', 'poe2-' + file + '.webp'));
}
const icons = [...used].sort();
const iconIndex = new Map(icons.map((p, i) => [p, i]));
for (const o of [...out, ...overrides]) if (o.ic !== undefined) o.ic = iconIndex.get(o.ic);

// orbit radii, read off the node positions (the export has no constants)
const radii = [];
for (const o of out) {
  if (o.asc) continue;
  const g = groups[o.g];
  if (radii[o.o] === undefined) radii[o.o] = Math.round(Math.hypot(o.x - g.x, o.y - g.y));
}

const data = {
  kind: 'poe2',
  game: 'poe2',
  version,
  // 0.5: 123 passive points (99 from levels, 24 from quests), 24 weapon set
  // points, 8 ascendancy points. The 1.0 patch notes don't change them.
  points: 123,
  weaponSetPoints: 24,
  ascendancyPoints: 8,
  classes: classes.map(c => c.name),
  classAttr: classes.map(c => [c.base_str, c.base_dex, c.base_int]),
  radii: [...radii].map(r => r || 0),
  bounds: [Math.min(minX, ...ascendancies.map(a => a.x - a.r)) - 400, Math.min(minY, ...ascendancies.map(a => a.y - a.r)) - 400, Math.max(maxX, ...ascendancies.map(a => a.x + a.r)) + 400, Math.max(maxY, ...ascendancies.map(a => a.y + a.r)) + 400],
  sprites: { zoom: 0.5, sheets },
  icons,
  ascendancies,
  ascEdges,
  ascArcs,
  ascHidden,
  groups: grp,
  nodes: out,
  edges,
  edgeArcs,
  overrides,
  classOverrides,
  attributes,
  jewelSlots: (raw.jewelSlots || []).filter(id => keep.has(String(id))),
};
const js = 'window.TREE_DATA = window.TREE_DATA || {};\nwindow.TREE_DATA.poe2 = ' + JSON.stringify(data) + ';\n';
fs.writeFileSync(path.join(ROOT, 'src', 'games', 'poe2', 'data', 'poe2.js'), js);
console.log(`poe2 ${version}: ${out.length} nodes, ${edges.length} edges, ${ascendancies.length} ascendancies, ${(js.length / 1024).toFixed(0)} KB`);
