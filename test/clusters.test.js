// Cluster jewel layout and costs. Usage: node test/clusters.test.js
const assert = require('assert');
global.window = {};
require('../src/games/poe1/data/passive.js');
const data = window.TREE_DATA.passive;
const CL = require('../src/games/poe1/clusters.js');

// a large socket takes any size, a socket inside a large takes medium or small
const outer = data.nodes.find(n => n.xj !== undefined).id;
assert.deepStrictEqual(CL.allowedKinds(data, outer), ['regular', 'small', 'medium', 'large']);
const inner = Number(Object.keys(data.cluster.sockets).find(id => data.cluster.sockets[id].size === 1));
assert.deepStrictEqual(CL.allowedKinds(data, inner), ['regular', 'small', 'medium']);

// default large: 8 passives = 3 notables + 2 sockets + 3 small
const j = { [outer]: CL.normalise(data, { kind: 'large', passives: 8, notables: 3, sockets: 2, targets: [] }) };
let exp = CL.allocate(CL.expandAll(data, j));
const e = exp.list[0];
assert.strictEqual(e.nodes.length, 8);
assert.strictEqual(e.nodes.filter(n => n.type === 'notable').length, 3);
assert.strictEqual(e.nodes.filter(n => n.type === 'jewel').length, 2);
assert.strictEqual(e.cost, 0);
// target every node: costs all 8
j[outer].targets = e.nodes.map(n => n.index);
exp = CL.allocate(CL.expandAll(data, j));
assert.strictEqual(exp.list[0].cost, 8);
// target only the entrance: 1 point
j[outer].targets = [0];
exp = CL.allocate(CL.expandAll(data, j));
assert.strictEqual(exp.list[0].cost, 1);
// steps cover exactly the allocated nodes
j[outer].targets = e.nodes.filter(n => n.type === 'notable').map(n => n.index);
exp = CL.allocate(CL.expandAll(data, j));
const steps = CL.stepsOf(exp.list[0]);
assert.strictEqual(steps.reduce((a, s) => a + s.points, 0), exp.list[0].cost);
// a medium jewel in one of its sockets counts too
const sock = exp.list[0].nodes.find(n => n.type === 'jewel');
j[sock.socketId] = CL.normalise(data, { kind: 'medium', passives: 4, notables: 2, sockets: 1, targets: [0] });
exp = CL.allocate(CL.expandAll(data, j));
assert.strictEqual(exp.all.length, 2);
assert.ok(exp.list[0].alloc.has(sock.index));
console.log('clusters OK: large with notables', CL.allocate(CL.expandAll(data, { [outer]: Object.assign({}, j[outer]) })).list[0].cost, 'points');

// types and named notables: Soul Cut from PoB's Generals test build
assert.strictEqual(CL.typeFromGrants(data, 'large', ['12% increased Physical Damage']), 'affliction_physical_damage');
assert.ok(CL.notablesFor(data, 'large', 'affliction_fire_damage').includes('Burning Bright'));
const typed = CL.expandAll(data, { [outer]: { kind: 'large', passives: 8, notables: 3, sockets: 2, skill: 'affliction_physical_damage',
  notableNames: ['Master the Fundamentals', 'Furious Assault', 'Iron Breaker'], targets: [] } }).list[0];
assert.deepStrictEqual(typed.nodes.filter(n => n.type === 'notable').map(n => n.index + ':' + n.name), ['2:Iron Breaker', '6:Master the Fundamentals', '10:Furious Assault']);
assert.ok(typed.nodes.filter(n => n.type === 'normal').every(n => n.name === 'Physical Damage' && n.sd[0] === '12% increased Physical Damage'));
// a keystone unique: one node in the middle of the proxy group
const ks = CL.expandAll(data, { [outer]: { kind: 'small', keystone: 'Disciple of Kitava', targets: [0] } }).list[0];
assert.deepStrictEqual(ks.nodes.map(n => n.type + ':' + n.name), ['keystone:Disciple of Kitava']);
console.log('clusters OK: types, named notables, keystone uniques');
