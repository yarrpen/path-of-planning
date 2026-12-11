// Converts GGG's official tree exports (grindinggear/skilltree-export and
// grindinggear/atlastree-export) into compact data files the planner loads.
// Usage: node scripts/build-data.js
const fs = require('fs');
const path = require('path');
const { layoutRing } = require('./asc-layout');

const ROOT = path.join(__dirname, '..');
// Bloodlines Path of Building also hides: no longer obtainable.
const LEGACY_ASC = new Set(['Warden', 'Warlock', 'Primalist']);
const ANGLES16 = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330];
const ANGLES40 = [0, 10, 20, 30, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 135, 140, 150, 160, 170,
  180, 190, 200, 210, 220, 225, 230, 240, 250, 260, 270, 280, 290, 300, 310, 315, 320, 330, 340, 350];

function angleOf(orbit, index, constants) {
  const count = constants.skillsPerOrbit[orbit];
  if (count === 16) return ANGLES16[index] * Math.PI / 180;
  if (count === 40) return ANGLES40[index] * Math.PI / 180;
  return 2 * Math.PI * index / count;
}

function convert(file, kind, version) {
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw', file), 'utf8'));
  const { nodes, groups, constants } = src;
  const keep = new Map();

  for (const [id, n] of Object.entries(nodes)) {
    if (id === 'root') continue;
    const g = groups[n.group];
    if (!g) continue;
    if (kind === 'passive') {
      if (n.ascendancyName && LEGACY_ASC.has(n.ascendancyName)) continue;
      if (n.isProxy || g.isProxy || n.isBlighted) continue;
      if (n.expansionJewel && n.expansionJewel.parent) continue;
    }
    if (kind === 'atlas' && n.isMastery) {
      // Atlas masteries are decorative group labels, not allocatable.
    }
    keep.set(id, n);
  }

  const out = [];
  const index = new Map();
  for (const [id, n] of keep) {
    const g = groups[n.group];
    const r = constants.orbitRadii[n.orbit] || 0;
    const a = angleOf(n.orbit, n.orbitIndex, constants);
    const type = n.classStartIndex !== undefined ? 'start'
      : n.isKeystone ? 'keystone'
      : n.isMastery ? (kind === 'atlas' ? 'label' : 'mastery')
      : n.isJewelSocket ? 'jewel'
      : n.isWormhole ? 'gateway'
      : n.isNotable ? 'notable' : 'normal';
    const o = {
      id: Number(id),
      name: n.name || '',
      type,
      x: Math.round((g.x + r * Math.sin(a)) * 10) / 10,
      y: Math.round((g.y - r * Math.cos(a)) * 10) / 10,
      g: n.group,
      o: n.orbit,
      s: n.stats || [],
    };
    if (n.classStartIndex !== undefined) o.cls = n.classStartIndex;
    if (n.ascendancyName) {
      o.asc = n.ascendancyName;
      if (n.isAscendancyStart) { o.type = 'ascStart'; o.name = n.name; }
      if (n.isMultipleChoice) o.mc = 1;
      if (n.isMultipleChoiceOption) o.mco = 1;
    }
    if (n.masteryEffects) o.choices = n.masteryEffects.map(e => ({ id: e.effect, s: e.stats }));
    if (n.variantEffects) o.choices = n.variantEffects.map(e => ({ id: e.effect, s: e.stats }));
    if (n.reminderText) o.rem = n.reminderText;
    // outer cluster jewel sockets: PoB's "large index" and where the jewel's
    // nodes appear (the proxy group), for drawing imported clusters
    if (n.expansionJewel && !n.expansionJewel.parent) o.xj = n.expansionJewel.index;
    if (n.icon) o.ic = n.icon;
    if (n.activeIcon) o.ica = n.activeIcon;
    if (n.inactiveIcon) o.ic = n.inactiveIcon;
    index.set(id, out.length);
    out.push(o);
  }

  const edgeSet = new Set();
  const edges = [];
  const ascEdges = [];
  for (const [id, n] of keep) {
    for (const t of [...(n.out || []), ...(n.in || [])]) {
      if (!keep.has(t) || t === id) continue;
      const a = index.get(id), b = index.get(t);
      const k = a < b ? a + ',' + b : b + ',' + a;
      if (edgeSet.has(k)) continue;
      edgeSet.add(k);
      const ascA = out[a].asc, ascB = out[b].asc;
      if (ascA || ascB) {
        // ascendancy trees are separate: no link to the class start
        if (ascA && ascA === ascB) ascEdges.push([Math.min(a, b), Math.max(a, b)]);
        continue;
      }
      edges.push([Math.min(a, b), Math.max(a, b)]);
    }
  }
  // Atlas gateways: two nodes with the same name are linked to each other.
  if (kind === 'atlas') {
    const byName = {};
    out.forEach((o, i) => { if (o.type === 'gateway') (byName[o.name] = byName[o.name] || []).push(i); });
    for (const list of Object.values(byName)) {
      if (list.length === 2) edges.push([list[0], list[1], 1]); // third value marks a gateway link
    }
  }

  const grp = {};
  for (const o of out) {
    if (!grp[o.g]) grp[o.g] = { x: groups[o.g].x, y: groups[o.g].y };
  }
  // Ascendancy trees: the game shows them in their own window. Here every
  // ascendancy and Bloodline is shown at once, like Path of Building, in
  // equal bubbles on a ring round the tree (scripts/asc-layout.js), each class's
  // ascendancies on its side and the Bloodlines together; only the chosen ones
  // can be allocated. Bubbles are centred on the ascendancy's start node, like
  // the game's ascendancy art.
  let ascendancies;
  let bounds = [src.min_x, src.min_y, src.max_x, src.max_y];
  if (kind === 'passive') {
    ascendancies = [];
    const classOf = {};
    src.classes.forEach((c, ci) => c.ascendancies.forEach((a, ai) => { classOf[a.id] = { cls: ci, index: ai + 1, name: a.name }; }));
    const bloodlineOf = {};
    (src.alternate_ascendancies || []).forEach((a, i) => { bloodlineOf[a.id] = { index: i + 1, name: a.name }; });
    const names = [...new Set(out.filter(o => o.asc).map(o => o.asc))];
    const main = out.filter(o => !o.asc);
    const list = names.map(name => {
      const nodes = out.filter(o => o.asc === name);
      const start = nodes.find(o => o.type === 'ascStart');
      const bl = bloodlineOf[name], c = classOf[name] || {};
      return { id: name, cx: start.x, cy: start.y, nodes, start, bl, c, group: bl ? 'bloodline' : c.cls, order: bl ? bl.index : c.index,
        reach: Math.max(...nodes.map(o => Math.hypot(o.x - start.x, o.y - start.y))) };
    });
    const R = Math.round(Math.max(...list.map(a => a.reach)) + 120);
    const moves = layoutRing(list, Math.max(...main.map(o => Math.hypot(o.x, o.y))), R);
    for (const a of list) {
      const [dx, dy] = moves.get(a.id);
      const movedGroups = new Set();
      for (const o of a.nodes) {
        o.x = Math.round((o.x + dx) * 10) / 10; o.y = Math.round((o.y + dy) * 10) / 10;
        if (!movedGroups.has(o.g)) { movedGroups.add(o.g); grp[o.g] = { x: groups[o.g].x + dx, y: groups[o.g].y + dy }; }
      }
      const info = a.bl ? { id: a.id, name: a.bl.name, bloodline: true, index: a.bl.index }
        : { id: a.id, name: a.c.name || a.id, cls: a.c.cls, index: a.c.index };
      info.start = index.get(String(a.start.id));
      info.x = a.start.x; info.y = a.start.y; info.r = R;
      ascendancies.push(info);
    }
    ascendancies.sort((a, b) => (a.bloodline ? 1 : 0) - (b.bloodline ? 1 : 0) || (a.cls ?? 99) - (b.cls ?? 99) || a.index - b.index);
    bounds = [Math.min(...out.map(o => o.x), ...ascendancies.map(a => a.x - a.r)) - 400, Math.min(...out.map(o => o.y), ...ascendancies.map(a => a.y - a.r)) - 400,
      Math.max(...out.map(o => o.x), ...ascendancies.map(a => a.x + a.r)) + 400, Math.max(...out.map(o => o.y), ...ascendancies.map(a => a.y + a.r)) + 400];
  }

  let startIndex = null;
  if (kind === 'atlas') {
    const rootOut = nodes.root.out[0];
    startIndex = index.get(rootOut);
    out[startIndex].type = 'start';
    out[startIndex].name = 'Atlas Start';
  }
  const mechanics = kind === 'atlas' ? assignMechanics(out, keep) : undefined;

  // Cluster jewel types (enchants) and the notables they can roll, from
  // raw/cluster-types.json (scripts/extract-cluster-types.js). Notable stats
  // and icons come from the tree's own group-less nodes.
  let clusterTypes;
  const clusterIcons = [];
  if (kind === 'passive') {
    const ct = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw', 'cluster-types.json'), 'utf8'));
    const free = new Map(Object.values(nodes).filter(n => n.group === undefined && n.name).map(n => [n.name, n]));
    clusterTypes = { types: {}, notables: {}, keystones: {} };
    // unique small clusters that add a keystone (Kitava's Teachings...)
    for (const [name, tn] of free) if (tn.isKeystone) {
      const o = { sd: tn.stats || [], ic: tn.icon };
      clusterIcons.push(o);
      clusterTypes.keystones[name] = o;
    }
    for (const [size, list] of Object.entries(ct.sizes)) {
      clusterTypes.types[size] = list.map(t => {
        const o = { tag: t.tag, name: t.name, sd: t.stats, enchant: t.enchant, ic: t.icon };
        clusterIcons.push(o);
        return o;
      });
    }
    for (const [name, n] of Object.entries(ct.notables)) {
      const tn = free.get(name);
      if (!tn) continue;
      const o = { sort: n.sort, tags: n.tags, sd: tn.stats || [], ic: tn.icon };
      if (tn.reminderText) o.rem = tn.reminderText;
      clusterIcons.push(o);
      clusterTypes.notables[name] = o;
    }
  }

  // Sprite sheets (GGG's official art), at the largest zoom level. One sheet
  // pixel covers 1/zoom tree units. Only icons used by kept nodes are listed.
  const SHEETS = kind === 'passive'
    ? ['normalActive', 'normalInactive', 'notableActive', 'notableInactive', 'keystoneActive', 'keystoneInactive',
      'masteryInactive', 'masteryActiveSelected', 'frame', 'ascendancy',
      ...Object.keys(src.sprites).filter(k => /Bloodline$/.test(k))]
    : ['normalActive', 'normalInactive', 'notableActive', 'notableInactive', 'keystoneActive', 'keystoneInactive',
      'wormholeActive', 'wormholeInactive', 'mastery', 'frame'];
  const used = new Set();
  for (const o of out) { if (o.ic) used.add(o.ic); if (o.ica) used.add(o.ica); }
  for (const o of clusterIcons) used.add(o.ic);
  const zoomKey = String(src.imageZoomLevels[src.imageZoomLevels.length - 1]);
  const sprites = { zoom: Number(zoomKey), sheets: {} };
  for (const key of SHEETS) {
    const sheet = src.sprites[key] && src.sprites[key][zoomKey];
    if (!sheet) continue;
    const file = sheet.filename.split('/').pop().split('?')[0].replace(/\.(png|jpg)$/, '.webp');
    const coords = {};
    for (const [name, c] of Object.entries(sheet.coords)) {
      if (key === 'frame' || key.startsWith('wormhole') || used.has(name) || (/^(ascendancy|\w+Bloodline)$/.test(key) && /^(Classes|AscendancyFrame|AscendancyMiddle)/.test(name))) coords[name] = [c.x, c.y, c.w, c.h];
    }
    sprites.sheets[key] = { file, w: sheet.w, h: sheet.h, coords };
  }

  // store icon paths once, nodes refer to them by index
  const icons = [...used].sort();
  const iconIndex = new Map(icons.map((p, i) => [p, i]));
  for (const o of out) {
    if (o.ic !== undefined) o.ic = iconIndex.get(o.ic);
    if (o.ica !== undefined) o.ica = iconIndex.get(o.ica);
  }
  for (const o of clusterIcons) o.ic = iconIndex.get(o.ic);

  // Cluster jewel layout. Every socket that takes cluster jewels (outer and
  // nested) has a proxy group: the jewel's nodes sit on that group's orbits.
  // orbitOffsets and the per-size slot tables come from Path of Building's
  // Data/ClusterJewels.lua (generated from GGG's data).
  let cluster;
  if (kind === 'passive') {
    const offsets = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw', 'cluster-orbit-offsets.json'), 'utf8'));
    cluster = {
      sizes: [
        { name: 'Small', min: 2, max: 3, small: [0, 4, 2], notable: [4], socket: [4], total: 6 },
        { name: 'Medium', min: 4, max: 6, small: [0, 6, 8, 4, 10, 2], notable: [6, 10, 2, 0], socket: [6], total: 12 },
        { name: 'Large', min: 8, max: 12, small: [0, 4, 6, 8, 10, 2, 7, 5, 9, 3, 11, 1], notable: [6, 4, 8, 10, 2], socket: [4, 8, 6], total: 12 },
      ],
      skillsPerOrbit: constants.skillsPerOrbit,
      sockets: {}, proxies: {},
      types: clusterTypes.types, notables: clusterTypes.notables, keystones: clusterTypes.keystones,
    };
    for (const [id, n] of Object.entries(nodes)) {
      const xj = n.expansionJewel;
      if (!xj) continue;
      const px = nodes[xj.proxy];
      const pg = px && groups[px.group];
      if (!pg) continue;
      cluster.sockets[id] = { size: xj.size, index: xj.index, proxy: Number(xj.proxy), parent: xj.parent ? Number(xj.parent) : undefined };
      if (!cluster.proxies[xj.proxy]) {
        const inGroup = {};
        for (const sid of pg.nodes) {
          const sn = nodes[sid];
          if (sn && sn.expansionJewel && sid !== id && sn.expansionJewel.parent === id) inGroup[sn.expansionJewel.index] = Number(sid);
        }
        cluster.proxies[xj.proxy] = { x: pg.x, y: pg.y, off: offsets[xj.proxy] || {}, sockets: inGroup };
      }
    }
  }
  return {
    kind,
    cluster,
    sprites,
    icons,
    version,
    points: src.points.totalPoints,
    classes: kind === 'passive' ? src.classes.map(c => c.name) : [],
    radii: constants.orbitRadii,
    bounds,
    ascendancies,
    ascEdges,
    groups: grp,
    nodes: out,
    edges,
    startIndex,
    mechanics,
  };
}

// Atlas nodes belong to a league mechanic ("Breach", "Strongboxes", ...). A
// node in a cluster with a region label takes that label; otherwise the
// node's icon names it. Generic ones (keystones, map drop or
// quantity nodes) take the mechanic most common in their own cluster, and the
// generic nodes on the spokes between clusters belong to none.
const ICON_MECHANIC = [
  [/Thread/, 'Threads'], [/Essence/, 'Essence'], [/Strongbox/, 'Strongboxes'], [/MercGold/, 'Gold'], [/Merc/, 'Mercenaries'],
  [/Anarchy/, 'Rogue Exiles'], [/Shrine/, 'Shrines'], [/Harvest/, 'Sacred Flora'], [/Ultimatum/, 'Ultimatum'],
  [/Breach/, 'Breach'], [/Blight/, 'Blight'], [/Torment/, 'Torment'], [/Kalguur/, 'Settlers of Kalguur'],
  [/Abyss/, 'Abyss'], [/Ritual/, 'Ritual'], [/RareMonsters/i, 'Rare Monsters'], [/Alva/, 'Incursion'],
  [/Expedition/, 'Expedition'], [/Legion/, 'Legion'], [/Jun/, 'Betrayal'], [/Bestiary/, 'Bestiary'],
  [/CleansingFire/, 'The Searing Exarch'], [/Tangle/, 'The Eater of Worlds'], [/AtlasMemories/, 'Atlas Memories'],
  [/AtlasAnomalies/, 'Atlas Anomalies'], [/DivinationCards/, 'Divination Cards'], [/Beyond/, 'Beyond'],
  [/Magicmonsters/i, 'Magic Monsters'], [/Mirage/, 'Mirage'], [/Delirium/, 'Delirium'],
  [/AzmeriForest/, 'Viridian Wildwood'], [/AtlasGold/, 'Gold'], [/Uniquemonsters/i, 'Unique Monsters'],
  [/Sentinel/, 'Sentinels'], [/Conqueror/, 'Conquerors'], [/Synthesis/, 'Synthesis'],
  [/ElderShaper/, 'The Shaper and Elder'], [/AscendancyNode/, 'Labyrinth'], [/Mapnode|Mapnotable/i, 'Maps'],
];
function assignMechanics(out, keep) {
  const labels = out.filter(o => o.type === 'label');
  const names = [...new Set(labels.map(l => l.name))].sort();
  const icons = new Map([...keep.values()].map(n => [Number(n.skill), n.icon || '']));
  const byGroup = new Map();
  const generic = [];
  // a region label names the cluster it sits in; that wins over the icon
  const labelOfGroup = new Map(labels.map(l => [l.g, l.name]));
  for (const o of out) {
    if (o.type === 'start') continue;
    let name = o.type === 'label' ? o.name : labelOfGroup.get(o.g) || null;
    const icon = (icons.get(o.id) || '').split('/').pop();
    if (!name) for (const [re, mech] of ICON_MECHANIC) if (re.test(icon)) { name = mech; break; }
    if (name && names.includes(name)) {
      o.m = names.indexOf(name);
      const counts = byGroup.get(o.g) || new Map();
      counts.set(o.m, (counts.get(o.m) || 0) + 1);
      byGroup.set(o.g, counts);
    } else generic.push(o);
  }
  for (const o of generic) {
    const counts = byGroup.get(o.g);
    if (counts) o.m = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  return names;
}

const passive = convert('passive-3.30.0.json', 'passive', '3.30.0');
const atlas = convert('atlas-3.30.0c.json', 'atlas', '3.30.0c');
for (const [name, data] of [['passive', passive], ['atlas', atlas]]) {
  const js = `window.TREE_DATA = window.TREE_DATA || {};\nwindow.TREE_DATA.${name} = ${JSON.stringify(data)};\n` +
    `if (typeof module !== 'undefined') module.exports = window.TREE_DATA.${name};\n`;
  fs.writeFileSync(path.join(ROOT, 'src', 'games', 'poe1', 'data', name + '.js'), js);
  console.log(name, data.nodes.length, 'nodes', data.edges.length, 'edges', (js.length / 1024).toFixed(0) + ' KB');
}
