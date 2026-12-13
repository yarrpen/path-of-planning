// Builds the traversal graph for the solver from converted tree data.
(function (global) {
  'use strict';
  function buildGraph(data, opts = {}) {
    const n = data.nodes.length;
    const lists = Array.from({ length: n }, () => []);
    for (const [a, b] of data.edges) { lists[a].push(b); lists[b].push(a); }
    // Atlas gateways: allocating one gateway lets you allocate passives next to
    // its paired gateway without spending a point on the pair itself, so each
    // gateway also counts as adjacent to its partner's neighbours.
    const base = lists.map(l => l.slice());
    for (const [a, b, gate] of data.edges) {
      if (!gate) continue;
      for (const [x, y] of [[a, b], [b, a]]) {
        for (const v of base[y]) if (v !== x && !lists[x].includes(v)) { lists[x].push(v); lists[v].push(x); }
      }
    }
    // PoE2 atlas: each league subtree has its own start, always allocated.
    // They count as part of the root: its neighbours are the root's too.
    if (opts.root === data.startIndex) {
      for (const r of data.extraRoots || []) {
        for (const v of base[r]) if (!lists[opts.root].includes(v)) { lists[opts.root].push(v); lists[v].push(opts.root); }
      }
    }
    const adj = lists.map(l => Int32Array.from(l));
    const noPass = new Uint8Array(n);
    const blocked = new Uint8Array(n);
    data.nodes.forEach((node, i) => {
      if (node.type === 'mastery') noPass[i] = 1;
      if (node.type === 'label') blocked[i] = 1;
      if (node.type === 'start' && i !== opts.root) blocked[i] = 1;
    });
    for (const i of opts.avoid || []) if (i !== opts.root) blocked[i] = 1;
    return { n, adj, noPass, blocked };
  }
  function startIndexFor(data, classIndex) {
    if (data.startIndex != null) return data.startIndex;   // atlas trees
    // (PoE2 starts are shared by two classes: cls is a list there)
    return data.nodes.findIndex(nd => nd.type === 'start' && (Array.isArray(nd.cls) ? nd.cls.includes(classIndex) : nd.cls === classIndex));
  }
  const api = { buildGraph, startIndexFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.TreeGraph = api;
})(typeof window !== 'undefined' ? window : globalThis);
