// Turns a planned tree into an allocation order for the in-game overlay.
// Walks the tree from the start, finishing short branches before long ones,
// and cuts the walk into steps that each end at a target node.
(function (global) {
  'use strict';

  function buildSteps(data, result, root, targetIds, choices) {
    const adj = new Map();
    for (const v of result.nodes) adj.set(v, []);
    for (const [a, b] of result.edges) { adj.get(a).push(b); adj.get(b).push(a); }
    if (!adj.has(root)) return [];
    const targets = new Set(targetIds);
    // subtree sizes, rooted at the start
    const parent = new Map([[root, -1]]);
    const order = [root];
    for (let k = 0; k < order.length; k++) {
      for (const w of adj.get(order[k])) if (!parent.has(w)) { parent.set(w, order[k]); order.push(w); }
    }
    const size = new Map();
    for (let k = order.length - 1; k >= 0; k--) {
      const v = order[k];
      let s = 1;
      for (const w of adj.get(v)) if (parent.get(w) === v) s += size.get(w);
      size.set(v, s);
    }
    const steps = [];
    let pending = [];
    const visit = v => {
      if (v !== root) {
        pending.push(v);
        const n = data.nodes[v];
        if (targets.has(n.id)) {
          const via = pending.slice(0, -1).map(i => data.nodes[i]);
          let detail = n.s && n.s.length ? n.s.join(' ') : '';
          if (n.choices && choices && choices[n.id] !== undefined) {
            const c = n.choices.find(c => c.id === choices[n.id]);
            if (c) detail = (detail ? detail + ' ' : '') + c.s.join(' ');
          }
          steps.push({
            id: n.id, name: n.name || '(unnamed)', type: n.type, points: pending.length,
            nodes: pending.map(i => data.nodes[i].id),
            via: via.map(x => x.name || '(unnamed)'), detail: detail.replace(/\s+/g, ' ').trim(),
          });
          pending = [];
        }
      }
      const kids = adj.get(v).filter(w => parent.get(w) === v).sort((a, b) => size.get(a) - size.get(b));
      for (const w of kids) visit(w);
    };
    visit(root);
    return steps;
  }

  const api = { buildSteps };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PlanSteps = api;
})(typeof window !== 'undefined' ? window : globalThis);
