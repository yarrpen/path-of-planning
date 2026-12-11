// Lays every ascendancy (and Bloodline) out tidily: equal-sized bubbles on
// one ring round the main tree, each class's ascendancies side by side (a
// wider gap between classes), the classes in the order they sit round the
// tree in GGG's export, so each stays on its class's side, like Path of
// Building shows them. Used by build-data.js (PoE1) and build-data-poe2.js.
//
// list: [{ id, cx, cy, group, order }] where cx/cy is the point of the tree
//   that goes in the middle of its bubble (PoE1: the start node, under the
//   art's centre; PoE2: the middle of the tree), group the class (or
//   'bloodline') and order its place in the group
// treeR: how far the main tree's nodes reach from (0, 0)
// R: the bubble radius (the same for all)
// Returns Map id -> [dx, dy] to move each ascendancy's nodes and groups by.
function layoutRing(list, treeR, R, gap = 250) {
  const ang = a => Math.atan2(a.cy, a.cx);
  // groups in the order of their mean direction from the centre
  const groups = new Map();
  for (const a of list) { if (!groups.has(a.group)) groups.set(a.group, []); groups.get(a.group).push(a); }
  const dir = l => { let x = 0, y = 0; for (const a of l) { x += Math.cos(ang(a)); y += Math.sin(ang(a)); } return Math.atan2(y, x); };
  const ordered = [...groups.values()].map(l => ({ l: l.sort((a, b) => a.order - b.order), d: dir(l) })).sort((a, b) => a.d - b.d);
  // slots in units of one bubble; half a bubble more between groups
  const slots = [];
  let u = 0;
  for (const g of ordered) {
    const first = u;
    for (const a of g.l) { slots.push({ a, u, g }); u += 1; }
    g.mid = (first + u - 1) / 2;
    u += 0.5;
  }
  const units = u;
  const ring = Math.max(treeR + R + 600, units * (2 * R + gap) / (2 * Math.PI));
  const step = 2 * Math.PI / units;
  // turn the ring so each group sits as close as it can to its own side
  let sx = 0, sy = 0;
  for (const g of ordered) { const d = g.d - g.mid * step; sx += Math.cos(d) * g.l.length; sy += Math.sin(d) * g.l.length; }
  const t0 = Math.atan2(sy, sx);
  const moves = new Map();
  for (const { a, u: k } of slots) {
    const t = t0 + k * step;
    moves.set(a.id, [Math.round(ring * Math.cos(t)) - a.cx, Math.round(ring * Math.sin(t)) - a.cy]);
  }
  return moves;
}

module.exports = { layoutRing };
