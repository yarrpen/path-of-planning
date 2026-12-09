// Minimum-point pathing for passive trees.
//
// Every allocated node costs one point and the start node is free, so the
// cheapest way to reach a set of chosen nodes is a minimum Steiner tree with
// unit edge weights. Small requests (up to EXACT_LIMIT = 10 targets) are solved
// exactly with the Dreyfus-Wagner algorithm. Larger ones use the shortest-path
// heuristic run from every target, then improved with key-path exchange local
// search, which in practice lands on or very near the optimum.
//
// Masteries cannot be walked through: they are only allocatable next to an
// allocated node of their group. They are modelled as "no pass" nodes that can
// be a leaf of the tree but never an inner node.
(function (global) {
  'use strict';

  const EXACT_LIMIT = 10;
  const INF = 1 << 29;

  // graph: { n, adj: Int32Array[] , noPass: Uint8Array, blocked: Uint8Array }
  function bfsFrom(graph, sources, extraBlocked) {
    const { n, adj, noPass, blocked } = graph;
    const dist = new Int32Array(n).fill(-1);
    const prev = new Int32Array(n).fill(-1);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;
    for (const s of sources) {
      if (dist[s] !== -1) continue;
      dist[s] = 0;
      queue[tail++] = s;
    }
    while (head < tail) {
      const u = queue[head++];
      if (noPass[u]) continue;
      for (const v of adj[u]) {
        if (dist[v] !== -1 || blocked[v] || (extraBlocked && extraBlocked[v])) continue;
        dist[v] = dist[u] + 1;
        prev[v] = u;
        queue[tail++] = v;
      }
    }
    return { dist, prev };
  }

  // ---------- tree helpers ----------
  class Tree {
    constructor() { this.adj = new Map(); }
    addNode(v) { if (!this.adj.has(v)) this.adj.set(v, new Set()); }
    addEdge(a, b) { this.addNode(a); this.addNode(b); this.adj.get(a).add(b); this.adj.get(b).add(a); }
    removeNode(v) {
      for (const w of this.adj.get(v) || []) this.adj.get(w).delete(v);
      this.adj.delete(v);
    }
    has(v) { return this.adj.has(v); }
    get size() { return this.adj.size; }
    edges() {
      const out = [];
      for (const [a, s] of this.adj) for (const b of s) if (a < b) out.push([a, b]);
      return out;
    }
    clone() {
      const t = new Tree();
      for (const [a, s] of this.adj) t.adj.set(a, new Set(s));
      return t;
    }
  }

  function prune(tree, keep) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [v, s] of tree.adj) {
        if (s.size <= 1 && !keep.has(v) && tree.size > 1) {
          tree.removeNode(v);
          changed = true;
        }
      }
    }
  }

  // Cost of attaching terminal t given a BFS distance array from the tree.
  function attachCost(graph, t, dist) {
    if (!graph.noPass[t]) return dist[t] === -1 ? INF : dist[t];
    let best = INF;
    for (const a of graph.adj[t]) {
      if (graph.blocked[a] || graph.noPass[a] || dist[a] === -1) continue;
      if (dist[a] + 1 < best) best = dist[a] + 1;
    }
    return best;
  }

  function addPathTo(graph, tree, t, dist, prev) {
    let v = t;
    if (graph.noPass[t]) {
      let bestA = -1, best = INF;
      for (const a of graph.adj[t]) {
        if (graph.blocked[a] || graph.noPass[a] || dist[a] === -1) continue;
        if (dist[a] < best) { best = dist[a]; bestA = a; }
      }
      tree.addEdge(t, bestA);
      v = bestA;
    }
    while (dist[v] > 0) {
      const p = prev[v];
      tree.addEdge(v, p);
      v = p;
    }
  }

  function treeSources(graph, tree) {
    const s = [];
    for (const v of tree.adj.keys()) if (!graph.noPass[v]) s.push(v);
    return s;
  }

  // Shortest path heuristic: grow the tree by always adding the closest
  // unconnected target.
  function shortestPathHeuristic(graph, root, terminals, firstTerminal) {
    const tree = new Tree();
    tree.addNode(root);
    const remaining = new Set(terminals);
    if (firstTerminal !== undefined) {
      const { dist, prev } = bfsFrom(graph, [root]);
      addPathTo(graph, tree, firstTerminal, dist, prev);
      remaining.delete(firstTerminal);
    }
    while (remaining.size) {
      const { dist, prev } = bfsFrom(graph, treeSources(graph, tree));
      let best = -1, bestCost = INF;
      for (const t of remaining) {
        if (tree.has(t)) { remaining.delete(t); continue; }
        const c = attachCost(graph, t, dist);
        if (c < bestCost) { bestCost = c; best = t; }
      }
      if (best === -1) break;
      if (bestCost >= INF) return null;
      addPathTo(graph, tree, best, dist, prev);
      remaining.delete(best);
    }
    return tree;
  }

  // Key-path exchange: remove a path between two key nodes (targets, the
  // start, or branch points) and reconnect the two halves with the shortest
  // path between them. Repeat while that saves points.
  function improve(graph, tree, keep) {
    let improved = true;
    let rounds = 0;
    while (improved && rounds++ < 200) {
      improved = false;
      const isKey = v => keep.has(v) || tree.adj.get(v).size >= 3;
      const seen = new Set();
      const paths = [];
      for (const v of tree.adj.keys()) {
        if (!isKey(v)) continue;
        for (const w of tree.adj.get(v)) {
          let prev = v, cur = w;
          const inner = [];
          while (!isKey(cur)) {
            inner.push(cur);
            let next = -1;
            for (const x of tree.adj.get(cur)) if (x !== prev) next = x;
            prev = cur; cur = next;
          }
          const id = v < cur ? v + ':' + cur + ':' + (inner[0] ?? 'e') : cur + ':' + v + ':' + (inner[inner.length - 1] ?? 'e');
          if (seen.has(id)) continue;
          seen.add(id);
          paths.push({ a: v, b: cur, inner });
        }
      }
      paths.sort((p, q) => q.inner.length - p.inner.length);
      for (const p of paths) {
        if (p.inner.length === 0) continue; // a direct edge cannot get any cheaper
        const t2 = tree.clone();
        for (const v of p.inner) t2.removeNode(v);
        // split into the half holding the first key node and the rest
        const compA = new Set([p.a]);
        const stack = [p.a];
        while (stack.length) {
          const u = stack.pop();
          for (const w of t2.adj.get(u)) if (!compA.has(w)) { compA.add(w); stack.push(w); }
        }
        const compB = new Set();
        for (const v of t2.adj.keys()) if (!compA.has(v)) compB.add(v);
        if (!compB.size) continue;
        const sources = [...compA].filter(v => !graph.noPass[v]);
        const avoid = new Uint8Array(graph.n);
        for (const v of compB) avoid[v] = 1;
        // BFS from A, stopping at the first node of B that can be entered.
        const { n, adj, noPass, blocked } = graph;
        const dist = new Int32Array(n).fill(-1);
        const prev = new Int32Array(n).fill(-1);
        const queue = new Int32Array(n);
        let head = 0, tail = 0, hit = -1;
        for (const s of sources) { dist[s] = 0; queue[tail++] = s; }
        const singleB = compB.size === 1;
        search: while (head < tail) {
          const u = queue[head++];
          if (noPass[u]) continue;
          if (dist[u] >= p.inner.length) break; // cannot beat the current path
          for (const v of adj[u]) {
            if (dist[v] !== -1 || blocked[v]) continue;
            if (avoid[v]) {
              if (!noPass[v] || singleB) { prev[v] = u; dist[v] = dist[u] + 1; hit = v; break search; }
              continue;
            }
            if (compA.has(v)) continue;
            dist[v] = dist[u] + 1;
            prev[v] = u;
            queue[tail++] = v;
          }
        }
        if (hit === -1) continue;
        const newInner = dist[hit] - 1;
        if (newInner < p.inner.length) {
          let v = hit;
          while (dist[v] > 0) { t2.addEdge(v, prev[v]); v = prev[v]; }
          tree.adj = t2.adj;
          prune(tree, keep);
          improved = true;
          break;
        }
      }
    }
    return tree;
  }

  // Turns a set of nodes plus candidate edges into a valid tree rooted at
  // `root` (masteries stay leaves). Returns null if that is impossible.
  function spanningTree(graph, root, edgeList) {
    const adj = new Map();
    const link = (a, b) => { (adj.get(a) || adj.set(a, []).get(a)).push(b); };
    for (const [a, b] of edgeList) { link(a, b); link(b, a); }
    const tree = new Tree();
    tree.addNode(root);
    const queue = [root];
    while (queue.length) {
      const u = queue.shift();
      if (graph.noPass[u]) continue;
      for (const v of adj.get(u) || []) if (!tree.has(v)) { tree.addEdge(u, v); queue.push(v); }
    }
    for (const v of adj.keys()) if (!tree.has(v)) return null;
    return tree;
  }

  // Local exact re-optimisation: cut out one or two branch points together
  // with the paths hanging off them, then reconnect the pieces left behind
  // with an exact Steiner tree. Fixes most of what the greedy pass misses.
  function improveLocalExact(graph, tree, keep, root) {
    const MAX_PIECES = 7;
    let improved = true, rounds = 0;
    while (improved && rounds++ < 50) {
      improved = false;
      const isKey = v => keep.has(v) || tree.adj.get(v).size >= 3;
      // key paths from each key node
      const pathsFrom = new Map();
      for (const v of tree.adj.keys()) {
        if (!isKey(v)) continue;
        const list = [];
        for (const w of tree.adj.get(v)) {
          let prev = v, cur = w;
          const inner = [];
          while (!isKey(cur)) {
            inner.push(cur);
            let next = -1;
            for (const x of tree.adj.get(cur)) if (x !== prev) next = x;
            prev = cur; cur = next;
          }
          list.push({ to: cur, inner });
        }
        pathsFrom.set(v, list);
      }
      const steiner = [...pathsFrom.keys()].filter(v => !keep.has(v));
      const regions = steiner.map(s => [s]);
      for (const s of steiner) for (const p of pathsFrom.get(s)) if (!keep.has(p.to) && s < p.to) regions.push([s, p.to]);
      for (const region of regions) {
        const removed = new Set(region);
        for (const s of region) for (const p of pathsFrom.get(s)) for (const v of p.inner) removed.add(v);
        // pieces left behind
        const seen = new Set();
        const pieces = [];
        for (const v of tree.adj.keys()) {
          if (removed.has(v) || seen.has(v)) continue;
          const comp = [v]; seen.add(v);
          for (let k = 0; k < comp.length; k++) for (const w of tree.adj.get(comp[k])) if (!removed.has(w) && !seen.has(w)) { seen.add(w); comp.push(w); }
          pieces.push(comp);
        }
        if (pieces.length < 2 || pieces.length > MAX_PIECES) continue;
        const keptCount = tree.size - removed.size;
        const terms = [];
        let rootPiece = null, ok = true;
        for (const comp of pieces) {
          const seeds = comp.filter(v => !graph.noPass[v]);
          let term;
          if (seeds.length) term = { seeds };
          else if (comp.length === 1) term = comp[0]; // a lone mastery
          else { ok = false; break; }
          if (comp.includes(root)) rootPiece = term; else terms.push(term);
        }
        if (!ok || !rootPiece || typeof rootPiece !== 'object') continue;
        const sub = dreyfusWagner(graph, rootPiece.seeds, terms);
        if (!sub) continue;
        const nodes = new Set();
        for (const comp of pieces) for (const v of comp) nodes.add(v);
        const added = [...sub.adj.keys()].filter(v => !nodes.has(v));
        if (keptCount + added.length >= tree.size) continue;
        const edgeList = [];
        for (const [a, s] of tree.adj) if (!removed.has(a)) for (const b of s) if (!removed.has(b) && a < b) edgeList.push([a, b]);
        for (const e of sub.edges()) edgeList.push(e);
        const next = spanningTree(graph, root, edgeList);
        if (!next) continue;
        prune(next, keep);
        if (next.size < tree.size) { tree = next; improved = true; break; }
      }
    }
    return tree;
  }

  // Exact Dreyfus-Wagner Steiner tree with unit weights.
  // terminals: node indices, or { seeds: [...] } for an already-built piece of
  // tree. The answer is read at the best node of `candidates`.
  function dreyfusWagner(graph, candidates, terminals) {
    const { n, adj, noPass, blocked } = graph;
    const m = terminals.length;
    const full = (1 << m) - 1;
    const dp = new Int32Array((full + 1) * n).fill(INF);
    const bt = new Int32Array((full + 1) * n).fill(-2);
    const BASE = -1;
    const buckets = [];

    function relax(S) {
      const off = S * n;
      // Dial's algorithm over the current values
      buckets.length = 0;
      let maxB = 0;
      for (let v = 0; v < n; v++) {
        const d = dp[off + v];
        if (d < INF && !noPass[v]) { (buckets[d] = buckets[d] || []).push(v); if (d > maxB) maxB = d; }
      }
      for (let d = 0; d <= maxB; d++) {
        const list = buckets[d];
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const u = list[i];
          if (dp[off + u] !== d) continue;
          for (const v of adj[u]) {
            if (blocked[v] || noPass[v]) continue;
            if (d + 1 < dp[off + v]) {
              dp[off + v] = d + 1;
              bt[off + v] = u;
              (buckets[d + 1] = buckets[d + 1] || []).push(v);
              if (d + 1 > maxB) maxB = d + 1;
            }
          }
        }
      }
    }

    for (let i = 0; i < m; i++) {
      const S = 1 << i, off = S * n, t = terminals[i];
      if (typeof t === 'object') {
        for (const v of t.seeds) { dp[off + v] = 0; bt[off + v] = BASE; }
      } else if (noPass[t]) {
        for (const a of adj[t]) if (!blocked[a] && !noPass[a]) { dp[off + a] = 1; bt[off + a] = BASE; }
      } else { dp[off + t] = 0; bt[off + t] = BASE; }
      relax(S);
    }
    for (let S = 1; S <= full; S++) {
      if ((S & (S - 1)) === 0) continue;
      const off = S * n;
      const low = S & -S;
      // proper subsets D of S that contain the lowest bit (avoids duplicates)
      for (let D = (S - 1) & S; D > 0; D = (D - 1) & S) {
        if (!(D & low)) continue;
        const E = S ^ D;
        const oD = D * n, oE = E * n;
        for (let v = 0; v < n; v++) {
          const c = dp[oD + v] + dp[oE + v];
          if (c < dp[off + v]) { dp[off + v] = c; bt[off + v] = n + D; }
        }
      }
      relax(S);
    }
    let root = -1;
    for (const v of candidates) if (root === -1 || dp[full * n + v] < dp[full * n + root]) root = v;
    if (root === -1 || dp[full * n + root] >= INF) return null;
    const tree = new Tree();
    tree.addNode(root);
    const stack = [[full, root]];
    while (stack.length) {
      const [S, v] = stack.pop();
      const code = bt[S * n + v];
      if (code === BASE) {
        const i = 31 - Math.clz32(S);
        const t = terminals[i];
        if (typeof t === 'object' || t === v) tree.addNode(v); else tree.addEdge(t, v);
      } else if (code >= n) {
        const D = code - n;
        stack.push([D, v], [S ^ D, v]);
      } else if (code >= 0) {
        tree.addEdge(code, v);
        stack.push([S, code]);
      }
    }
    return tree;
  }

  function solve(graph, root, targets, opts = {}) {
    const reach = bfsFrom(graph, [root]).dist;
    const terminals = [];
    const unreachable = [];
    for (const t of new Set(targets)) {
      if (t === root || graph.blocked[t]) { if (graph.blocked[t]) unreachable.push(t); continue; }
      if (attachCost(graph, t, reach) >= INF) unreachable.push(t);
      else terminals.push(t);
    }
    const keep = new Set([root, ...terminals]);
    if (!terminals.length) {
      const t = new Tree(); t.addNode(root);
      return finish(t, true);
    }
    const exactLimit = opts.exactLimit ?? EXACT_LIMIT;
    if (terminals.length <= exactLimit) {
      const tree = dreyfusWagner(graph, [root], terminals);
      if (tree) return finish(tree, true);
    }
    let best = null;
    // Seeding the greedy pass from every target is the costly part; with many
    // targets a sample of seeds gives the same result in a fraction of the time.
    const seeds = terminals.length <= 30 ? terminals
      : terminals.filter((_, k) => k % Math.ceil(terminals.length / 30) === 0);
    const starts = [undefined, ...seeds];
    for (const first of starts) {
      let tree = shortestPathHeuristic(graph, root, terminals, first);
      if (!tree) continue;
      prune(tree, keep);
      tree = improve(graph, tree, keep);
      if (!best || tree.size < best.size) best = tree;
    }
    best = improveLocalExact(graph, best, keep, root);
    return finish(best, false);

    function finish(tree, exact) {
      const nodes = [...tree.adj.keys()];
      return { nodes, edges: tree.edges(), cost: nodes.length - 1, exact, unreachable };
    }
  }

  const api = { solve, EXACT_LIMIT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SteinerSolver = api;
})(typeof window !== 'undefined' ? window : globalThis);
