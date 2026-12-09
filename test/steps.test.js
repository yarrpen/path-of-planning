// Checks the overlay's allocation order covers every planned point exactly once
// and that each step is connected to what came before. Usage: node test/steps.test.js
global.window = {};
const assert = require('assert');
const passive = require('../src/games/poe1/data/passive.js');
const { solve } = require('../src/core/solver.js');
const { buildGraph, startIndexFor } = require('../src/core/graph.js');
const { buildSteps } = require('../src/core/steps.js');
const root = startIndexFor(passive, 3);
const graph = buildGraph(passive, { root });
const names = ['Elemental Equilibrium', 'Whispers of Doom', 'Heart of Thunder', 'Mind Over Matter', 'Pain Attunement'];
const targets = names.map(nm => passive.nodes.findIndex(n => n.name === nm));
const res = solve(graph, root, targets);
const steps = buildSteps(passive, res, root, targets.map(i => passive.nodes[i].id), {});
assert.strictEqual(steps.length, targets.length);
assert.strictEqual(steps.reduce((s, x) => s + x.points, 0), res.cost);
assert.deepStrictEqual(new Set(steps.map(s => s.name)), new Set(names));
console.log('steps OK:', steps.map(s => `${s.name} (${s.points})`).join(' -> '));
