// Converts the Path of Exile 2 atlas passive tree into the data file the
// planner loads: src/games/poe2/data/poe2atlas.js, plus its sprite sheet
// src/games/poe2/assets/poe2-atlas.webp.
//
// GGG publishes no PoE2 atlas export, so the tree comes from RePoE's PoE2
// game-data export (https://github.com/repoe-fork/poe2, MIT), which reads it
// out of the game files: data/passive_skill_trees/Atlas.json.
//
// Usage: npm run data:poe2atlas -- <repoe-fork/poe2 checkout> [version]
//   e.g. git clone --depth 1 --filter=blob:none --sparse https://github.com/repoe-fork/poe2 /tmp/repoe2
//        git -C /tmp/repoe2 sparse-checkout set data/passive_skill_trees
//        npm run data:poe2atlas -- /tmp/repoe2
//
// The tree has a core (75 points to fill) and one subtree per league
// mechanic (Abyss, Breach...), each with its own start and its own points
// from that mechanic's pinnacle bosses. Here they are one tree: the core
// start is the root and every subtree start counts as a second root
// (extraRoots), so the solver can path into any of them for free.
//
// The export names node icons but has no art for them. Icons GGG shares
// with the PoE1 atlas come from the official PoE1 atlas sheets
// (raw/atlas-3.30.0c.json + src/games/poe1/assets); the rest use the
// nearest PoE1 icon of the same mechanic.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = process.argv[2];
if (!SRC) { console.error('usage: node scripts/build-data-poe2-atlas.js <repoe-fork/poe2 checkout> [version]'); process.exit(1); }
const raw = JSON.parse(fs.readFileSync(path.join(SRC, 'data', 'passive_skill_trees', 'Atlas.json'), 'utf8'));
let version = process.argv[3];
if (!version) {
  // RePoE's commits are named after the game version they were read from
  try {
    const s = require('child_process').execFileSync('git', ['-C', SRC, 'log', '-1', '--format=%s'], { encoding: 'utf8' });
    version = (s.match(/Version ([\d.]+)/) || [])[1] || s.trim();
  } catch (e) { version = 'unknown'; }
}

const r1 = v => Math.round(v * 10) / 10;
const passives = raw.passives;   // hash -> passive
const R = raw.orbit_radii, PER = raw.skills_per_orbit;

// ---- positions: a group centre, an orbit and a clockwise slot from the top ----
const pos = new Map();
raw.groups.forEach((g, gi) => {
  for (const e of g.passives) {
    const a = 2 * Math.PI * e.position_clockwise / PER[e.radius];
    pos.set(e.hash, { g: gi, o: e.radius, x: g.x + R[e.radius] * Math.sin(a), y: g.y - R[e.radius] * Math.cos(a), e });
  }
});

// ---- mechanics: the core and one subtree per league mechanic ----
const subOf = p => (p.atlas_subtree && p.atlas_subtree.id) || '';
const subs = [...new Set(Object.values(passives).map(subOf).filter(Boolean))].sort();
const mechanics = ['Core atlas', ...subs];
const mechOf = p => (subOf(p) ? mechanics.indexOf(subOf(p)) : 0);

const out = [];
const index = new Map();
for (const p of Object.values(passives)) {
  const at = pos.get(p.hash);
  if (!at) continue;
  const type = p.is_atlas_root ? 'start' : p.is_keystone ? 'keystone' : p.is_notable ? 'notable' : 'normal';
  const o = { id: p.hash, name: p.name || '', type, x: r1(at.x), y: r1(at.y), g: at.g, o: at.o, s: p.stat_text || [], m: mechOf(p) };
  if (type === 'start') o.name = mechanics[o.m] === 'Core atlas' ? 'Atlas start' : mechanics[o.m] + ' start';
  // unique map rewards: hang off a core keystone and cost no point
  if (p.is_free) o.free = 1;
  if (p.flavour_text) o.fl = p.flavour_text;
  if (p.icon) o.ic = p.icon.replace(/\.dds$/, '');
  index.set(p.hash, out.length);
  out.push(o);
}

// ---- edges: each passive lists its links and how each is drawn ----
// spline 0: straight (or along the orbit, as the planner draws same-orbit
// links); +-k: an arc of orbit k's radius, its centre on the right (+) or
// left (-) of the line from the passive to its neighbour, looking along it
// with y up (checked against GGG's passive tree export, which gives centres).
const edges = [], edgeArcs = [];
const seen = new Set();
for (const [hash, at] of pos) {
  at.e.connections.forEach((to, k) => {
    const a = index.get(hash), b = index.get(to);
    if (a === undefined || b === undefined || a === b) return;
    const key = Math.min(a, b) + ',' + Math.max(a, b);
    if (seen.has(key)) return;
    seen.add(key);
    edges.push([Math.min(a, b), Math.max(a, b)]);
    const s = at.e.splines[k] || 0;
    if (!s) { edgeArcs.push(0); return; }
    const A = out[a], B = out[b];
    const from = index.get(hash) === a ? A : B, toN = from === A ? B : A;
    const r = R[Math.abs(s)];
    const dx = toN.x - from.x, dy = toN.y - from.y, d = Math.hypot(dx, dy);
    if (!r || r < d / 2) { edgeArcs.push(0); return; }
    const h = Math.sqrt(r * r - d * d / 4);
    const side = s > 0 ? -1 : 1;
    edgeArcs.push([r1((from.x + toN.x) / 2 - side * dy / d * h), r1((from.y + toN.y) / 2 + side * dx / d * h)]);
  });
}

// ---- roots: the core start, then each subtree's start ----
const starts = out.map((o, i) => [o, i]).filter(([o]) => o.type === 'start');
const startIndex = starts.find(([o]) => o.m === 0)[1];
const extraRoots = starts.filter(([o]) => o.m !== 0).map(([, i]) => i);

const grp = {};
for (const o of out) if (!grp[o.g]) grp[o.g] = { x: r1(raw.groups[o.g].x), y: r1(raw.groups[o.g].y) };

// ---- art: icons from the official PoE1 atlas sheets ----
const p1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw', 'atlas-3.30.0c.json'), 'utf8'));
const Z = '0.5';
const sheetFile = key => path.join(ROOT, 'src', 'games', 'poe1', 'assets', p1.sprites[key][Z].filename.split('/').pop().split('?')[0].replace(/\.(png|jpg)$/, '.webp'));
const base = name => name.split('/').pop().replace(/\.(png|dds)$/, '');
const TYPES = ['normal', 'keystone', 'notable'];
const byBase = {};   // PoE1 icon base name -> { type: [path, coords] }
for (const t of TYPES) for (const [name, c] of Object.entries(p1.sprites[t + 'Active'][Z].coords)) (byBase[base(name)] = byBase[base(name)] || {})[t] = c;
const SIZE = { normal: [34, 34], notable: [49, 49], keystone: [68, 69] };
// stand-ins for icons the PoE1 sheets don't have, by mechanic
const FALLBACK = [
  [/Breach/, 'NewBreachNotable'], [/Delirium/, 'DeliriumNotable'], [/Ritual/, 'RitualNotable'], [/Abyss/, 'AbyssNotable'],
  [/Expedition/, 'ExpeditionNotable'], [/Alva|Incursion/, 'AlvaNotable'], [/Essence/, 'EssenceNotable'], [/Azmeri/, 'AzmeriForestNotable'],
  [/Boss/, 'BossMapDrops'], [/Biome|City|Kirac/, 'Mapnotable'], [/StoneCircle/, 'UltimatumNotable'],
];
function pickIcon(name, type) {
  const b = base(name);
  if (byBase[b]) return { b, from: byBase[b][type] ? type : Object.keys(byBase[b])[0], exact: true };
  const rule = FALLBACK.find(([re]) => re.test(b));
  const want = rule ? rule[1] : type === 'normal' ? 'Mapnode' : 'Mapnotable';
  const cands = Object.keys(byBase).filter(k => k.startsWith(want)).sort();
  // spread the stand-ins over the mechanic's icons (the same name keeps its pick)
  const fit = cands.filter(k => byBase[k][type]);
  const list = fit.length ? fit : cands;
  const h = [...b].reduce((t, ch) => (t * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const pick = list.length ? list[h % list.length] : 'Mapnotable1';
  return { b: pick, from: byBase[pick][type] ? type : Object.keys(byBase[pick])[0], exact: false };
}
const frames = [];
const sheets = {};
const want = new Map();   // sheet key + icon -> frame
let borrowed = 0, standIn = 0;
const counted = new Set();
for (const o of out) {
  if (o.ic === undefined || o.type === 'start') continue;
  const t = o.type;
  const k = t + ':' + o.ic;
  if (want.has(k)) continue;
  const pk = pickIcon(o.ic, t);
  if (!counted.has(o.ic)) { counted.add(o.ic); if (pk.exact) borrowed++; else standIn++; }
  const [ow, oh] = SIZE[t];
  for (const A of ['Active', 'Inactive']) {
    const c = byBase[pk.b][pk.from];
    frames.push({ key: `${t}${A}|${o.ic}`, file: sheetFile(pk.from + A), x: c.x, y: c.y, w: c.w, h: c.h, ow, oh });
  }
  want.set(k, 1);
}
for (const [name, c] of Object.entries(p1.sprites.frame[Z].coords)) {
  if (/^(PSSkillFrame|PSSkillFrameActive|NotableFrame(Unallocated|Allocated)|KeystoneFrame(Unallocated|Allocated))$/.test(name)) {
    frames.push({ key: 'frame|' + name, file: sheetFile('frame'), x: c.x, y: c.y, w: c.w, h: c.h, ow: c.w, oh: c.h });
  }
}
const outFile = path.join(ROOT, 'src', 'games', 'poe2', 'assets', 'poe2-atlas.webp');
const packed = JSON.parse(require('child_process').execFileSync('python3', ['-I', path.join(__dirname, 'pack-sprites.py'), outFile], { input: JSON.stringify(frames), encoding: 'utf8' }));
for (const [key, c] of Object.entries(packed.coords)) {
  const [sheet, name] = key.split('|');
  (sheets[sheet] = sheets[sheet] || { file: 'poe2-atlas.webp', w: packed.w, h: packed.h, coords: {} }).coords[name] = c;
}
const icons = [...new Set(out.map(o => o.ic).filter(x => x !== undefined))].sort();
const iconIndex = new Map(icons.map((p, i) => [p, i]));
for (const o of out) if (o.ic !== undefined) o.ic = iconIndex.get(o.ic);

// each mechanic's icon in the side panel: one of its notables
const mechIcons = mechanics.map((_, m) => {
  const n = out.find(o => o.m === m && o.type === 'notable' && o.ic !== undefined);
  return n ? ['notableActive', icons[n.ic]] : null;
});

const xs = out.map(o => o.x), ys = out.map(o => o.y);
const data = {
  kind: 'poe2atlas',
  game: 'poe2',
  version,
  // the core takes 75 points to fill (1.0 patch notes); each league subtree
  // has its own points, from that league's pinnacle bosses
  points: 75,
  classes: [],
  radii: R,
  bounds: [Math.min(...xs) - 800, Math.min(...ys) - 800, Math.max(...xs) + 800, Math.max(...ys) + 800],
  sprites: { zoom: 0.5, sheets },
  icons,
  groups: grp,
  nodes: out,
  edges,
  edgeArcs,
  startIndex,
  extraRoots,
  mechanics,
  mechIcons,
};
const js = 'window.TREE_DATA = window.TREE_DATA || {};\nwindow.TREE_DATA.poe2atlas = ' + JSON.stringify(data) + ';\n' +
  "if (typeof module !== 'undefined') module.exports = window.TREE_DATA.poe2atlas;\n";
fs.writeFileSync(path.join(ROOT, 'src', 'games', 'poe2', 'data', 'poe2atlas.js'), js);
console.log(`poe2atlas ${version}: ${out.length} nodes, ${edges.length} edges, ${mechanics.length} groups (${mechanics.join(', ')}), ` +
  `icons: ${borrowed} from the PoE1 atlas art, ${standIn} stand-ins, ${(js.length / 1024).toFixed(0)} KB`);
