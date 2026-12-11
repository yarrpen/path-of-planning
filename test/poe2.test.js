// PoE2 tree data and the shared solver on it. Usage: node test/poe2.test.js
global.window = {};
const path = require('path');
const assert = require('assert');
const src = p => path.join(__dirname, '..', 'src', p);
require(src('games/poe2/data/poe2.js'));
const data = window.TREE_DATA.poe2;
const Games = require(src('core/games.js'));
const { solve } = require(src('core/solver.js'));
const { buildGraph, startIndexFor } = require(src('core/graph.js'));

// games: every tree belongs to a game, PoE2 has no atlas yet
for (const [kind, t] of Object.entries(Games.TREES)) assert(Games.GAMES[t.game].trees.includes(kind), kind);
assert(Games.has('poe2', 'classes') && !Games.has('poe2', 'bloodlines') && Games.has('passive', 'bloodlines') && !Games.has('poe2', 'pobCode'));
assert(Games.GAMES.poe2.pending.atlas);

// data shape
assert.strictEqual(data.kind, 'poe2');
assert(data.nodes.length > 4000, 'nodes');
assert(data.edges.length === data.edgeArcs.length && data.ascEdges.length === data.ascArcs.length, 'arc lists line up');
assert(['str', 'dex', 'int'].every(k => data.overrides[data.attributes[k]]), 'attribute overrides');
assert(data.nodes.some(n => n.attr) && data.nodes.some(n => n.uc), 'attribute and unlock nodes');
for (const a of data.ascendancies) assert(data.nodes[a.start].type === 'ascStart' && data.nodes[a.start].asc === a.id, a.name);
// 1.0: Duelist and Shadow ascendancies; all ascendancies sit round the tree
// (shown at once), none on top of the main tree
const names = data.ascendancies.map(a => a.name);
for (const n of ['Master at Arms', 'Knight', 'Assassin', 'Infiltrator']) assert(names.includes(n), n);
for (const a of data.ascendancies) assert(!data.nodes.some(n => !n.asc && Math.hypot(n.x - a.x, n.y - a.y) < a.r), a.name + ' clear of the tree');
for (const a of data.ascendancies) for (const n of data.nodes.filter(n => n.asc === a.id)) assert(Math.hypot(n.x - a.x, n.y - a.y) < a.r, a.name + ' bubble holds its nodes');
// equal bubbles that don't overlap, and art for every ascendancy
assert(new Set(data.ascendancies.map(a => a.r)).size === 1, 'equal bubbles');
for (const a of data.ascendancies) for (const b of data.ascendancies) if (a !== b) assert(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r, a.name + ' / ' + b.name + ' overlap');
for (const a of data.ascendancies) assert(data.sprites.sheets.ascendancy.coords['Classes' + a.id], a.name + ' art');
// "choose one" ascendancy notables come as choices
assert(data.nodes.some(n => n.asc && n.choices && n.choices.length > 1), 'list-choice notables');

// every playable class has a start, and the solver reaches notables from it
const playable = data.classes.map((c, i) => i).filter(i => data.ascendancies.some(a => a.cls === i));
assert(playable.length >= 8, 'playable classes');
for (const ci of playable) {
  const root = startIndexFor(data, ci);
  assert(root >= 0, 'start for ' + data.classes[ci]);
  const avoid = data.nodes.map((n, i) => (n.uc ? i : -1)).filter(i => i >= 0);
  const graph = buildGraph(data, { root, avoid });
  const R = data.nodes[root];
  const near = data.nodes.map((n, i) => i).filter(i => data.nodes[i].type === 'notable' && !data.nodes[i].asc && !data.nodes[i].uc)
    .sort((a, b) => Math.hypot(data.nodes[a].x - R.x, data.nodes[a].y - R.y) - Math.hypot(data.nodes[b].x - R.x, data.nodes[b].y - R.y)).slice(0, 4);
  const res = solve(graph, root, near);
  assert.strictEqual(res.unreachable.length, 0, data.classes[ci] + ' reaches its notables');
  assert(res.cost > 0 && res.cost < 40, data.classes[ci] + ' cost ' + res.cost);
}
// granted skills say what they do, once; warband passives and their placeholders
for (const n of data.nodes) for (const c of n.choices || []) {
  assert(c.s.filter(l => /^Grants (Skill|Item):/.test(l)).length <= 1, n.name + ' grant line once');
  if (c.s.some(l => /^Grants Skill:/.test(l))) assert(c.sk && c.sk.n && (c.sk.d || c.sk.tabs.length), n.name + ' skill details');
}
const lw = data.nodes.find(n => n.name === 'Lessons in War');
assert(data.nodes.filter(n => n.ph === lw.id).length === 4, 'warband placeholders');
for (const c of lw.choices) assert(data.nodes.filter(n => n.uc && n.uc.e && n.uc.e.includes(c.id)).length === 4, 'warband passives ' + c.id);
const arena = data.nodes.find(n => n.name === 'Master of the Arena');
assert(arena.uc && arena.uc.n.length === 2 && !arena.uc.a, 'main-tree prerequisites');
console.log('poe2 tests ok');
