// Converts GGG's official Path of Exile 2 passive tree export
// (https://github.com/grindinggear/poe2-skilltree-export) into the compact
// data file the planner loads for PoE2: src/games/poe2/data/poe2.js, plus
// its sprite sheets in src/games/poe2/assets/poe2-*.webp.
//
// Usage: npm run data:poe2 -- <poe2-skilltree-export checkout> [version] [repoe-fork/poe2 checkout]
//   e.g. git clone --depth 1 https://github.com/grindinggear/poe2-skilltree-export /tmp/poe2x
//        npm run data:poe2 -- /tmp/poe2x 0.5.5
//
// GGG's export can lag behind the game's patches. With a RePoE PoE2 checkout
// (data/passive_skill_trees/Default.json, read from the current game files)
// as the third argument, links the game has since removed are dropped too.
//
// The output has the same shape as the PoE1 passive data (scripts/build-data.js)
// so the shared renderer, solver and panels work on it, plus the PoE2-only
// parts: attribute nodes (pick Str/Dex/Int), class overrides, unlock
// constraints, free nodes and nodes that grant passive points.
const fs = require('fs');
const path = require('path');
const { layoutRing } = require('./asc-layout');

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

// A granted skill, compact: name, tags, description, its numbers and what
// each part of it does (the export's gem tooltip)
const propLine = p => p.values && p.values.length ? `${p.name}: ${p.values.map(v => v[0]).join(', ')}` : p.name;
function skillOf(g) {
  if (!g) return undefined;
  const props = (g.properties || []).filter(p => p.values && p.values.length && p.name !== 'Level').map(propLine);
  for (const r of g.weaponRequirements || []) props.push('Requires: ' + r.values.map(v => v[0]).join(', '));
  const tags = ((g.properties || []).find(p => !p.values || !p.values.length) || {}).name;
  const tabs = (g.gemTabs || []).map(t => ({ n: t.name, l: t.pages.flatMap(pg => [...(pg.properties || []).map(propLine), ...(pg.stats || [])]) }));
  return { n: g.typeLine || g.baseType, t: tags, d: g.secDescrText, p: props, tabs };
}
// variant effect id -> the node it belongs to (passives some effects reveal)
const effectNode = {};
for (const [id, n] of Object.entries(nodes)) for (const e of n.variantEffects || []) effectNode[e.effect] = id;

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
  // unlocks: n = nodes that must all be allocated, e = a pick on a "choose
  // one" node (Lessons in War's warbands), a = the ascendancy
  if (n.unlockConstraint) {
    const ids = n.unlockConstraint.nodes || [];
    o.uc = { n: ids.filter(x => !effectNode[x]), a: n.unlockConstraint.ascendancy };
    const e = ids.filter(x => effectNode[x]);
    if (e.length) o.uc.e = e;
  }
  if (n.grantedSkill) o.sk = skillOf(n.grantedSkill);
  // 1.0 "choose one" notables (list choices): one node, several effects
  if (n.variantEffects) o.choices = n.variantEffects.map(e => {
    const c = { id: e.effect, s: e.stats || [] };
    if (e.grantedSkill) {
      c.sk = skillOf(e.grantedSkill);
      if (!c.s.some(l => l.includes(c.sk.n))) c.s = [...c.s, 'Grants Skill: ' + c.sk.n];
    }
    return c;
  });
  if (n.reminderText) o.rem = n.reminderText;
  if (n.flavourText) o.fl = n.flavourText;
  if (n.icon) o.ic = n.icon;
  index.set(id, out.length);
  out.push(o);
}

// Placeholder passives ("Warband: Training"...) sit where a pick's passives
// appear: shown until something is picked on the node they hang from.
{
  const revealed = out.filter(o => o.uc && o.uc.e);
  for (const o of out) {
    if (o.uc) continue;
    const r = revealed.find(x => x.asc === o.asc && Math.hypot(x.x - o.x, x.y - o.y) < 10);
    if (r) o.ph = Number(effectNode[r.uc.e[0]]);
  }
  // what each pick reveals: on the pick (Lessons in War's box) and on each
  // placeholder (which passive each warband puts there)
  const names = new Map();
  for (const n of Object.values(nodes)) for (const e of n.variantEffects || []) names.set(e.effect, e.grantedSkill ? (e.grantedSkill.typeLine || e.grantedSkill.baseType) : (e.stats || []).join(' '));
  for (const o of out) for (const c of o.choices || []) {
    const rv = revealed.filter(x => x.uc.e.includes(c.id)).sort((a, b) => a.x - b.x || a.y - b.y);
    if (rv.length) c.rv = rv.map(x => ({ n: x.name, s: x.s }));
  }
  for (const o of out) if (o.ph !== undefined) {
    const order = [...names.keys()];
    o.phv = revealed.filter(x => Math.hypot(x.x - o.x, x.y - o.y) < 10).sort((a, b) => order.indexOf(a.uc.e[0]) - order.indexOf(b.uc.e[0])).map(x => ({ e: x.uc.e[0], w: names.get(x.uc.e[0]), n: x.name, s: x.s }));
  }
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
// links the current game files no longer have (patched since GGG's export)
const GAME = process.argv[4];
if (GAME) {
  const game = JSON.parse(fs.readFileSync(path.join(GAME, 'data', 'passive_skill_trees', 'Default.json'), 'utf8'));
  const has = new Set();
  for (const g of game.groups) for (const p of g.passives) for (const t of p.connections) { has.add(p.hash + ',' + t); has.add(t + ',' + p.hash); }
  const known = id => game.passives[String(id)] !== undefined;
  const dropped = raw.edges.filter(e => known(e.from) && known(e.to) && !has.has(e.from + ',' + e.to));
  raw.edges = raw.edges.filter(e => !dropped.includes(e));
  for (const e of dropped) console.log(`dropped link ${nodes[e.from].name} (${e.from}) - ${nodes[e.to].name} (${e.to}): not in the game files`);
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

// ---- ascendancy bubbles: all of them shown at once, like Path of Building:
// equal bubbles evenly spaced on a ring round the tree (scripts/asc-layout.js),
// each on its class's side; only the chosen one can be allocated ----
const main = out.filter(o => !o.asc);
let minX = Math.min(...main.map(o => o.x)), maxX = Math.max(...main.map(o => o.x));
let minY = Math.min(...main.map(o => o.y)), maxY = Math.max(...main.map(o => o.y));
const ascendancies = [];
const grp = {};
for (const o of out) if (!grp[o.g]) grp[o.g] = { x: groups[o.g].x, y: groups[o.g].y };
// each tree goes in the middle of its bubble (by its bounding box)
const middle = list => [(Math.min(...list.map(o => o.x)) + Math.max(...list.map(o => o.x))) / 2, (Math.min(...list.map(o => o.y)) + Math.max(...list.map(o => o.y))) / 2];
const ascList = [];
for (const [id, a] of Object.entries(ascOf)) {
  const list = out.filter(o => o.asc === id);
  if (!list.find(o => o.type === 'ascStart')) continue;
  const [cx, cy] = middle(list);
  ascList.push({ id, cx, cy, group: a.cls, order: a.index, list, reach: Math.max(...list.map(o => Math.hypot(o.x - cx, o.y - cy))) });
}
const bubbleR = Math.round(Math.max(...ascList.map(a => a.reach)) + 150);
const treeR = Math.max(...main.map(o => Math.hypot(o.x, o.y)));
const moves = layoutRing(ascList, treeR, bubbleR);
const arcShift = new Map();
for (const a of ascList) {
  const [dx, dy] = moves.get(a.id);
  const moved = new Set();
  for (const o of a.list) {
    o.x = r1(o.x + dx); o.y = r1(o.y + dy);
    if (!moved.has(o.g)) { moved.add(o.g); grp[o.g] = { x: r1(groups[o.g].x + dx), y: r1(groups[o.g].y + dy) }; }
  }
  arcShift.set(a.id, [dx, dy]);
  const info = ascOf[a.id];
  const start = a.list.find(o => o.type === 'ascStart');
  ascendancies.push({ id: a.id, name: info.name, cls: info.cls, index: info.index, start: index.get(String(start.id)), x: r1(a.cx + dx), y: r1(a.cy + dy), r: bubbleR });
}
ascEdges.forEach(([a], k) => { const sh = arcShift.get(out[a].asc); if (ascArcs[k] && sh) ascArcs[k] = [r1(ascArcs[k][0] + sh[0]), r1(ascArcs[k][1] + sh[1])]; });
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
// ascendancy art: each class's background-<class> sheet holds Class0 (the
// class) and Class1..N (its ascendancies, by index). The used frames are packed
// at half size into one sheet (scripts/pack-asc-art.py).
{
  const frames = [];
  for (const a of ascendancies) {
    const cls = classes[a.cls].name.toLowerCase();
    const meta = path.join(SRC, 'assets', `background-${cls}.json`);
    if (!fs.existsSync(meta)) continue;
    const f = JSON.parse(fs.readFileSync(meta, 'utf8')).frames[`class${classes[a.cls].name}:Class${a.index}`];
    if (f) frames.push({ key: 'Classes' + a.id, file: path.join(SRC, 'assets', `background-${cls}.webp`), x: f.frame.x, y: f.frame.y, w: f.frame.w, h: f.frame.h });
  }
  if (frames.length) {
    const outFile = path.join(ROOT, 'src', 'games', 'poe2', 'assets', 'poe2-ascendancy.webp');
    const res = require('child_process').execFileSync('python3', ['-I', path.join(__dirname, 'pack-asc-art.py'), outFile], { input: JSON.stringify(frames), encoding: 'utf8' });
    sheets.ascendancy = { file: 'poe2-ascendancy.webp', ...JSON.parse(res) };
  }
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
  // the ascendancy art's circle fills its frame
  ascArtFill: 1,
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
