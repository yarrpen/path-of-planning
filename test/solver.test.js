// Compares the heuristic with the exact solver on random target sets and
// checks every result is a valid tree. Usage: node test/solver.test.js
global.window = {};
const path = require('path');
const src = p => path.join(__dirname, '..', 'src', p);
const passive = require(src('games/poe1/data/passive.js'));
const atlas = require(src('games/poe1/data/atlas.js'));
const { solve } = require(src('core/solver.js'));
const { buildGraph, startIndexFor } = require(src('core/graph.js'));

let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

function validate(graph, data, res, root, targets) {
  const set = new Set(res.nodes);
  if (!set.has(root)) throw new Error('root missing');
  for (const t of targets) if (!res.unreachable.includes(t) && !set.has(t)) throw new Error('target missing ' + t);
  for (const v of set) if (graph.blocked[v]) throw new Error('blocked node used');
  // connectivity without passing through masteries
  const seen = new Set([root]); const st = [root];
  const adjT = new Map(); for (const [a, b] of res.edges) { (adjT.get(a) || adjT.set(a, []).get(a)).push(b); (adjT.get(b) || adjT.set(b, []).get(b)).push(a); }
  for (const [a, b] of res.edges) if (!graph.adj[a].includes(b)) throw new Error('non-edge');
  while (st.length) { const u = st.pop(); if (graph.noPass[u] && u !== root) continue; for (const w of adjT.get(u) || []) if (!seen.has(w)) { seen.add(w); st.push(w); } }
  if (seen.size !== set.size) throw new Error('not connected (or passes through mastery)');
}

function run(data, label, classIndex) {
  const root = startIndexFor(data, classIndex);
  const graph = buildGraph(data, { root });
  const pool = data.nodes.map((n, i) => i).filter(i => ['notable', 'keystone', 'mastery', 'jewel', 'gateway'].includes(data.nodes[i].type) && !graph.blocked[i]);
  let worse = 0, total = 0, gap = 0, tExact = 0, tHeur = 0;
  for (let trial = 0; trial < 25; trial++) {
    const k = 3 + Math.floor(rnd() * 7);
    const targets = Array.from({ length: k }, () => pool[Math.floor(rnd() * pool.length)]);
    let t0 = Date.now();
    const ex = solve(graph, root, targets);
    tExact += Date.now() - t0;
    t0 = Date.now();
    const he = solve(graph, root, targets, { exactLimit: 0 });
    tHeur += Date.now() - t0;
    validate(graph, data, ex, root, targets);
    validate(graph, data, he, root, targets);
    if (he.cost < ex.cost) throw new Error('heuristic beat exact?! ' + he.cost + ' < ' + ex.cost);
    total++;
    if (he.cost > ex.cost) { worse++; gap += he.cost - ex.cost; }
  }
  console.log(`${label}: heuristic matched exact in ${total - worse}/${total} cases (extra points when not: ${gap}); avg exact ${(tExact / total).toFixed(0)} ms, heuristic ${(tHeur / total).toFixed(0)} ms`);
  // big request timing
  const targets = Array.from({ length: 40 }, () => pool[Math.floor(rnd() * pool.length)]);
  const t0 = Date.now();
  const big = solve(graph, root, targets);
  validate(graph, data, big, root, targets);
  console.log(`${label}: 40 targets -> ${big.cost} points in ${Date.now() - t0} ms`);
}

run(passive, 'Passive (Witch)', 3);
run(passive, 'Passive (Scion)', 0);
run(atlas, 'Atlas');
console.log('OK');
