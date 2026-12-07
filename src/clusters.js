// Cluster jewels on the passive tree.
// A socket that takes cluster jewels gets an "expansion": the jewel's nodes on
// a ring around the socket's proxy group, laid out the way the game does it
// (slot tables and orbit offsets from Path of Building's ClusterJewels data).
// Jewels are described by the user (size, passives, notables, sockets); the
// nodes are generic: "Notable", "Small passive", "Jewel socket".
//
// jewels: { [socketId]: { kind: 'regular'|'small'|'medium'|'large',
//                         passives, notables, sockets, targets: [slot index],
//                         skill (enchant tag, e.g. affliction_fire_damage),
//                         notableNames (the notables it has) } }
// With a skill, small passives carry that enchant's stats and icon; named
// notables take their real stats and sit in the slots the game gives them
// (sorted by the game's notable order, filling the notable slots in order).
(function (global) {
  'use strict';

  const KINDS = ['small', 'medium', 'large'];
  const ANGLES16 = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330];
  const DEFAULTS = { small: { passives: 3, notables: 1, sockets: 0 }, medium: { passives: 4, notables: 2, sockets: 1 }, large: { passives: 8, notables: 3, sockets: 2 } };

  // Which jewel sizes fit a socket: outer sockets take any, a socket inside a
  // large cluster takes medium or small, one inside a medium takes small.
  function allowedKinds(data, socketId) {
    const s = data.cluster && data.cluster.sockets[socketId];
    if (!s) return ['regular'];
    return ['regular', ...KINDS.slice(0, s.size + 1)];
  }
  function limits(data, kind) {
    const T = data.cluster.sizes[KINDS.indexOf(kind)];
    return { min: T.min, max: T.max, maxSockets: kind === 'large' ? 3 : kind === 'medium' ? 1 : 0, maxNotables: T.notable.length };
  }
  // The enchant types a jewel size can have, and the notables each can roll.
  function typesOf(data, kind) { return (data.cluster && data.cluster.types && data.cluster.types[kind]) || []; }
  function typeOf(data, kind, tag) { return typesOf(data, kind).find(t => t.tag === tag) || null; }
  function notablesFor(data, kind, tag) {
    const N = (data.cluster && data.cluster.notables) || {};
    return Object.keys(N).filter(n => N[n].tags.includes(tag)).sort((a, b) => a.localeCompare(b));
  }
  // Enchant line(s) of an item ("Added Small Passive Skills grant: ...") -> type tag.
  function typeFromGrants(data, kind, grants) {
    const g = [].concat(grants || []).map(x => String(x).replace(/^Added Small Passive Skills grant:\s*/, '').trim().toLowerCase());
    if (!g.length || !g[0]) return null;
    const t = typesOf(data, kind).find(t => t.sd.some(x => g.includes(x.toLowerCase())));
    return t ? t.tag : null;
  }
  // Unique small clusters: one keystone node and nothing else.
  const keystoneOf = (data, j) => j && j.kind === 'small' && j.keystone && data.cluster && (data.cluster.keystones || {})[j.keystone] ? j.keystone : null;
  function normalise(data, j) {
    if (!j || j.kind === 'regular' || !KINDS.includes(j.kind)) return j;
    if (keystoneOf(data, j)) {
      return { kind: 'small', keystone: j.keystone, passives: 1, notables: 0, sockets: 0, label: j.label,
        targets: Array.isArray(j.targets) ? j.targets.filter(i => i === 0) : [] };
    }
    const L = limits(data, j.kind), D = DEFAULTS[j.kind];
    const out = Object.assign({}, j);
    // Voices: sockets + "small passives which grant nothing", below the usual minimum
    out.passives = Math.max(j.nothing !== undefined ? 1 : L.min, Math.min(L.max, Math.round(Number(j.passives) || D.passives)));
    out.sockets = Math.max(0, Math.min(L.maxSockets, Math.round(Number.isFinite(+j.sockets) ? +j.sockets : D.sockets)));
    out.notables = Math.max(0, Math.min(L.maxNotables, out.passives - out.sockets, Math.round(Number.isFinite(+j.notables) ? +j.notables : D.notables)));
    out.targets = Array.isArray(j.targets) ? j.targets.slice() : [];
    if (out.skill && data.cluster.types && !typeOf(data, j.kind, out.skill)) delete out.skill;
    if (Array.isArray(j.notableNames)) {
      const N = data.cluster.notables || {};
      out.notableNames = [...new Set(j.notableNames)].filter(n => !data.cluster.notables || N[n]);
    }
    return out;
  }

  function translate(src, from, to) {
    if (from === to) return src;
    if (from === 12 && to === 16) return [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15][src];
    if (from === 6 && to === 16) return [0, 3, 5, 8, 11, 13][src];
    return Math.round(src * to / from) % to;
  }
  function orbitAngle(slots, o) {
    return slots === 16 ? ANGLES16[o] * Math.PI / 180 : 2 * Math.PI * o / slots;
  }

  // PoB's notable slot choice (itemLib.getClusterJewelNotableIndices)
  function notableSlots(T, size, socketCount, notableCount, nodeCount, sockets) {
    const out = [];
    for (let idx of T.notable) {
      if (out.length === notableCount) break;
      if (size === 1) {
        if (socketCount === 0 && notableCount === 2) { if (idx === 6) idx = 4; else if (idx === 10) idx = 8; }
        else if (nodeCount === 4) { if (idx === 10) idx = 9; else if (idx === 2) idx = 3; }
      }
      if (!sockets.has(idx)) out.push(idx);
    }
    return out.sort((a, b) => a - b);
  }

  // One jewel's nodes. idBase follows PoB's node numbering so imported builds
  // line up: 0x10000 + large index << 6 + medium index << 9 + size << 4 + slot.
  function expandOne(data, socketId, j, idBase) {
    const C = data.cluster;
    const sock = C.sockets[socketId];
    if (!sock || !j || !KINDS.includes(j.kind)) return null;
    const prox = C.proxies[sock.proxy];
    if (!prox) return null;
    const size = KINDS.indexOf(j.kind);
    if (size > sock.size) return null;
    const T = C.sizes[size];
    let id = idBase;
    if (sock.size === 2) id += sock.index << 6;
    else if (sock.size === 1) id += sock.index << 9;
    const nodeBase = id + (size << 4);
    const ks = keystoneOf(data, j);
    if (ks) {
      const K = C.keystones[ks];
      // PoB puts the keystone on orbit 0: the middle of the proxy group
      const node = { index: 0, type: 'keystone', id: nodeBase, name: ks, sd: K.sd, ic: K.ic, a: 0, x: prox.x, y: prox.y };
      return { socketId, kind: j.kind, size, id, nodes: [node], cx: prox.x, cy: prox.y, r: data.radii[1], loop: false, children: [] };
    }
    const nodeCount = j.passives, socketCount = j.sockets, notableCount = j.notables;
    const smallCount = Math.max(0, nodeCount - socketCount - notableCount);
    const slots = new Map();
    const makeSocket = (idx, jewelIndex) => {
      const real = prox.sockets[jewelIndex];
      slots.set(idx, { index: idx, type: 'jewel', id: real !== undefined ? real : nodeBase + idx, socketId: real });
    };
    if (size === 2 && socketCount === 1) makeSocket(6, 1);
    else {
      const getJewels = [0, 2, 1];
      for (let i = 0; i < socketCount && i < T.socket.length; i++) makeSocket(T.socket[i], getJewels[i]);
    }
    const socketSet = new Set(slots.keys());
    for (const idx of notableSlots(T, size, socketCount, notableCount, nodeCount, socketSet)) {
      slots.set(idx, { index: idx, type: 'notable', id: nodeBase + idx });
    }
    let smalls = 0;
    for (let idx of T.small) {
      if (smalls === smallCount) break;
      if (size === 1) {
        if (nodeCount === 5 && idx === 4) idx = 3;
        else if (nodeCount === 4) { if (idx === 8) idx = 9; else if (idx === 4) idx = 3; }
      }
      if (!slots.has(idx)) { slots.set(idx, { index: idx, type: 'normal', id: nodeBase + idx }); smalls++; }
    }
    // positions on the proxy group's orbit
    const orbit = size + 1;
    const per = C.skillsPerOrbit[orbit];
    const r = data.radii[orbit];
    const start = prox.off[size] || 0;
    const nodes = [...slots.values()].sort((a, b) => a.index - b.index);
    for (const n of nodes) {
      const o = translate((n.index + start) % T.total, T.total, per);
      n.a = orbitAngle(per, o);
      n.x = prox.x + r * Math.sin(n.a);
      n.y = prox.y - r * Math.cos(n.a);
      n.name = n.type === 'jewel' ? `${['Small', 'Medium', 'Large'][C.sockets[n.socketId] ? C.sockets[n.socketId].size : 0]} jewel socket (cluster)`
        : n.type === 'notable' ? 'Cluster notable' : 'Cluster small passive';
    }
    // real stats: the enchant on the small passives, named notables in the
    // game's order on the notable slots
    const type = j.skill ? typeOf(data, j.kind, j.skill) : null;
    if (type) for (const n of nodes) if (n.type === 'normal') { n.name = type.name; n.sd = type.sd; n.ic = type.ic; }
    const N = C.notables || {};
    const named = (j.notableNames || []).filter(x => N[x]).sort((a, b) => N[a].sort - N[b].sort);
    const nslots = nodes.filter(n => n.type === 'notable');
    named.slice(0, nslots.length).forEach((name, k) => {
      const n = nslots[k];
      n.name = name; n.sd = N[name].sd; n.ic = N[name].ic; if (N[name].rem) n.rem = N[name].rem;
    });
    return { socketId, kind: j.kind, size, id, nodes, cx: prox.x, cy: prox.y, r, loop: size > 0 && nodes.length > 2, children: [] };
  }

  // Every configured socket under the outer sockets, nested ones included.
  // Returns { list (outer expansions), all (flat), byId (node id -> {exp, node}) }.
  function expandAll(data, jewels) {
    const out = { list: [], all: [], byId: new Map() };
    if (!data.cluster || !jewels) return out;
    const visit = (socketId, idBase) => {
      const j = normalise(data, jewels[socketId]);
      const e = expandOne(data, socketId, j, idBase);
      if (!e) return null;
      e.jewel = j;
      out.all.push(e);
      for (const n of e.nodes) out.byId.set(n.id, { exp: e, node: n });
      for (const n of e.nodes) {
        if (n.type === 'jewel' && n.socketId !== undefined && jewels[n.socketId]) {
          const child = visit(n.socketId, e.id);
          if (child) { child.parentNode = n; e.children.push(child); }
        }
      }
      return e;
    };
    for (const sid of Object.keys(jewels)) {
      const s = data.cluster.sockets[sid];
      if (s && s.parent === undefined) { const e = visit(Number(sid), 0x10000); if (e) out.list.push(e); }
    }
    return out;
  }

  // Cheapest allocation inside each expansion: the ring from the entrance (slot
  // 0) out to every target, dropping the longest stretch nobody needs.
  // Sets e.alloc (Set of slot indices), e.need, e.cost (incl. children).
  function allocate(exp) {
    const solve = e => {
      for (const c of e.children) solve(c);
      const present = e.nodes.map(n => n.index);
      const req = new Set((e.jewel.targets || []).filter(i => present.includes(i)));
      for (const c of e.children) if (c.need) req.add(c.parentNode.index);
      e.alloc = new Set();
      e.need = req.size > 0;
      e.cost = 0;
      if (!e.need) { for (const c of e.children) c.cost = 0; return; }
      const n = present.length;
      const pos = new Map(present.map((idx, k) => [idx, k]));
      if (!e.loop) {
        let last = 0;
        for (const idx of req) last = Math.max(last, pos.get(idx));
        for (let k = 0; k <= last; k++) e.alloc.add(present[k]);
      } else {
        const rp = [...new Set([0, ...[...req].map(i => pos.get(i))])].sort((a, b) => a - b);
        let best = -1, bestLen = -1;
        for (let k = 0; k < rp.length; k++) {
          const a = rp[k], b = rp[(k + 1) % rp.length];
          const len = rp.length === 1 ? n - 1 : (b - a - 1 + n) % n;
          if (len > bestLen) { bestLen = len; best = k; }
        }
        const a = rp[best];
        const skip = new Set();
        for (let s = 1; s <= bestLen; s++) skip.add((a + s) % n);
        for (let k = 0; k < n; k++) if (!skip.has(k)) e.alloc.add(present[k]);
        e.gapAfter = a;
      }
      e.cost = e.alloc.size + e.children.reduce((s, c) => s + (e.alloc.has(c.parentNode.index) ? c.cost : 0), 0);
    };
    for (const e of exp.list) solve(e);
    return exp;
  }

  // Edges inside an expansion (ring neighbours, and the loop on medium/large).
  function edgesOf(e) {
    const out = [];
    for (let k = 1; k < e.nodes.length; k++) out.push([e.nodes[k - 1], e.nodes[k]]);
    if (e.loop) out.push([e.nodes[e.nodes.length - 1], e.nodes[0]]);
    return out;
  }
  // Arc geometry for canvas: centre, radius, start and end angle (short way).
  function arcOf(e, a, b) {
    const a1 = a.a - Math.PI / 2;
    let d = (b.a - Math.PI / 2) - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return { cx: e.cx, cy: e.cy, r: e.r, a1, a2: a1 + d };
  }

  // Overlay steps for an expansion, in walking order: one way round from the
  // entrance, then the other way. A step ends at each target.
  function stepsOf(e, socketNodeId) {
    if (!e.need) return [];
    const order = e.nodes.map(n => n.index);
    const n = order.length;
    const byIdx = new Map(e.nodes.map(x => [x.index, x]));
    const req = new Set((e.jewel.targets || []).filter(i => byIdx.has(i)));
    for (const c of e.children) if (c.need) req.add(c.parentNode.index);
    const arcs = [];
    if (!e.loop) arcs.push(order.filter(i => e.alloc.has(i)));
    else {
      const one = [], two = [];
      for (let k = 0; k < n && e.alloc.has(order[k]); k++) one.push(order[k]);
      if (one.length < e.alloc.size) for (let k = n - 1; k > 0 && e.alloc.has(order[k]); k--) two.push(order[k]);
      arcs.push(one); if (two.length) arcs.push(two);
    }
    const steps = [];
    for (const arc of arcs) {
      let pending = [];
      for (const idx of arc) {
        pending.push(idx);
        const end = idx === arc[arc.length - 1];
        if (req.has(idx) || end) {
          const last = byIdx.get(idx);
          steps.push({
            id: last.id, name: last.name, type: last.type, points: pending.length,
            nodes: pending.map(i => byIdx.get(i).id), via: pending.slice(0, -1).map(i => byIdx.get(i).name),
            detail: `${e.kind[0].toUpperCase() + e.kind.slice(1)} cluster jewel off ${socketNodeId === undefined ? 'its socket' : 'socket ' + socketNodeId}`,
          });
          const child = e.children.find(c => c.parentNode.index === idx);
          if (child) steps.push(...stepsOf(child, last.id));
          pending = [];
        }
      }
    }
    return steps;
  }

  // Path of Building import: cluster node ids -> jewel configs with targets.
  // pob: { clusterIds: [...], ids: [...], clusterJewels: [{socket, size, passives, notables, sockets}] }
  function fromPob(data, ids, clusterIds, pobJewels) {
    const C = data.cluster;
    const jewels = {};
    if (!C || !clusterIds.length) return jewels;
    const outer = {};
    for (const n of data.nodes) if (n.xj !== undefined) outer[n.xj] = n.id;
    const subs = new Map();
    for (const id of clusterIds) {
      const key = id & ~0xF;
      if (!subs.has(key)) subs.set(key, { key, size: (key >> 4) & 3, large: (key >> 6) & 7, med: (key >> 9) & 3, slots: [] });
      subs.get(key).slots.push(id & 0xF);
    }
    const keyOf = (large, med, size) => 0x10000 | (large << 6) | (med << 9) | (size << 4);
    const childSocket = (socketId, jewelIndex) => {
      const s = C.sockets[socketId];
      return s && C.proxies[s.proxy] ? C.proxies[s.proxy].sockets[jewelIndex] : undefined;
    };
    const socketOf = sub => {
      const L = outer[sub.large];
      if (L === undefined) return undefined;
      const hasLarge = subs.has(keyOf(sub.large, 0, 2));
      if (sub.size === 2) return L;
      if (sub.size === 1) return hasLarge ? childSocket(L, sub.med) : L;
      if (subs.has(keyOf(sub.large, sub.med, 1))) {
        const m = hasLarge ? childSocket(L, sub.med) : L;
        return m === undefined ? undefined : childSocket(m, 0);
      }
      return hasLarge ? childSocket(L, sub.med) : L;
    };
    const kinds = ['small', 'medium', 'large'];
    for (const sub of [...subs.values()].sort((a, b) => b.size - a.size)) {
      const socket = socketOf(sub);
      if (socket === undefined) continue;
      const item = (pobJewels || []).find(j => j.socket === socket && j.size === sub.size);
      const kind = kinds[sub.size];
      const D = DEFAULTS[kind];
      jewels[socket] = normalise(data, {
        kind,
        passives: item && item.passives ? item.passives : sub.slots.length,
        notables: item ? item.notables.length : D.notables,
        sockets: item && item.sockets !== undefined ? item.sockets : D.sockets,
        nothing: item && item.nothing !== undefined ? item.nothing : undefined,
        targets: sub.slots.slice(),
      });
      if (item && item.name) jewels[socket].label = item.name;
      if (item && item.notables.length) jewels[socket].notableNames = item.notables;
      if (item && item.keystone && kind === 'small') { jewels[socket].keystone = item.keystone; jewels[socket] = normalise(data, jewels[socket]); jewels[socket].label = item.name || undefined; continue; }
      const skill = item && typeFromGrants(data, kind, item.grants);
      if (skill) jewels[socket].skill = skill;
    }
    // allocated sockets inside clusters are plain tree ids: add their slots
    const idSet = new Set(ids);
    const exp = expandAll(data, jewels);
    for (const e of exp.all) {
      for (const n of e.nodes) if (n.type === 'jewel' && n.socketId !== undefined && idSet.has(n.socketId)) {
        const t = jewels[e.socketId].targets;
        if (!t.includes(n.index)) t.push(n.index);
      }
      // drop slots the generic layout doesn't have (jewel guessed without its item)
      const have = new Set(e.nodes.map(n => n.index));
      jewels[e.socketId].targets = jewels[e.socketId].targets.filter(i => have.has(i));
    }
    return jewels;
  }

  // The jewels' essential targets only: notables, sockets and the small
  // passives at the ends of what was allocated (dead ends taken on purpose).
  // Used to offer a cheaper way round the rings after an import.
  function essentialTargets(data, jewels) {
    const out = JSON.parse(JSON.stringify(jewels || {}));
    const exp = expandAll(data, out);
    for (const e of exp.all) {
      const j = out[e.socketId];
      const had = new Set(j.targets || []);
      const order = e.nodes.map(n => n.index);
      const keep = [];
      e.nodes.forEach((n, k) => {
        if (!had.has(n.index)) return;
        if (n.type !== 'normal') { keep.push(n.index); return; }
        const next = order[k + 1] !== undefined ? order[k + 1] : (e.loop ? order[0] : undefined);
        const prev = k > 0 ? order[k - 1] : (e.loop ? order[order.length - 1] : undefined);
        const ends = (next === undefined || !had.has(next)) || (k > 0 && (prev === undefined || !had.has(prev)));
        if (ends) keep.push(n.index);
      });
      j.targets = keep;
    }
    return out;
  }

  const api = { typesOf, typeOf, notablesFor, typeFromGrants, essentialTargets, KINDS, DEFAULTS, allowedKinds, limits, normalise, expandAll, allocate, edgesOf, arcOf, stepsOf, fromPob };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.ClusterLib = api;
})(typeof window !== 'undefined' ? window : globalThis);
