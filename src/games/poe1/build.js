/* Path of Exile character calcs, the bridge to the Items and calculations
   panel (src/games/poe1/buildpanel.js): the stat lines the allocated passive
   tree gives (with jewel radius effects, timeless jewels and Glorious
   Vanity's Vaal stats) and the allocated jewel sockets. Installed by the
   core (src/core/app.js) on the PoE1 passive tree. */
Games.define('poe1', (core, shared) => {
  'use strict';
  const { T, S, DATA, rootIndex } = core;

  // Every stat line the allocated passive tree gives (passives, chosen mastery
  // effects, ascendancy nodes, cluster jewel nodes), plus notables that items
  // anoint. Each {line, src}.
  // Jewels that change passives in their radius, by socket node id ->
  // item text: timeless jewels swap allocated keystones for their
  // conqueror's keystone (PoB's LegionPassives); Unnatural Instinct-style
  // jewels drop allocated small passives and grant unallocated ones.
  const JEWEL_RADIUS = { small: 960, medium: 1440, large: 1800, 'very large': 2400, massive: 2880 };
  // Glorious Vanity's Vaal stats, fetched on demand: "seed:nodeId" -> bytes
  const gvCache = new Map();
  let gvState = { busy: false, error: null };
  function gvFetch(seed, ids) {
    if (gvState.busy || !window.Timeless || !(window.GAME_DATA || {}).timeless) return;
    gvState = { busy: true, error: null };
    Timeless.lookup(GAME_DATA.timeless.gv, seed, ids).then(res => {
      for (const id of ids) gvCache.set(seed + ':' + id, res[id] || []);
      gvState = { busy: false, error: null };
    }, e => { gvState = { busy: false, error: e.message || String(e) }; })
      .then(() => { if (window.BuildPanel) BuildPanel.update(); });
  }
  function radiusEffects(data, radiusJewels) {
    const fx = { drop: new Set(), add: [], swap: new Map(), notes: [] };
    const TL = (window.GAME_DATA || {}).timeless || { conquerors: {}, keystones: {} };
    for (const [sid, text] of Object.entries(radiusJewels || {})) {
      if (!text) continue;
      const si = data.nodes.findIndex(n => String(n.id) === String(sid));
      const sock = data.nodes[si];
      if (!sock || !core.allocated.has(si)) continue;
      const rm = text.match(/^Radius:\s*([A-Za-z ]+?)\s*$/mi);
      const conq = text.match(/in the name of (\w+)/i);
      const ui = /Grants all bonuses of Unallocated Small Passive Skills in Radius/i.test(text);
      const dropAlloc = /Allocated Small Passive Skills in Radius grant nothing/i.test(text);
      const r = JEWEL_RADIUS[(rm ? rm[1] : conq ? 'large' : ui || dropAlloc ? 'small' : '').toLowerCase()];
      if (!r || !(conq || ui || dropAlloc)) continue;
      const ks = conq && TL.keystones[TL.conquerors[conq[1].toLowerCase()]];
      const gvSeed = conq && /Glorious Vanity|Conquered by the Vaal/i.test(text) && TL.gv ? Number((/blood of (\d+)/i.exec(text) || [])[1]) : 0;
      const gvMissing = [];
      data.nodes.forEach((n, i) => {
        if (gvSeed && core.allocated.has(i) && !n.asc && (n.type === 'normal' || n.type === 'notable') && n.x !== undefined && Math.hypot(n.x - sock.x, n.y - sock.y) <= r) {
          const b = gvCache.get(gvSeed + ':' + n.id);
          if (b === undefined) gvMissing.push(n.id);
          else { const v = Timeless.nodeLines(TL.gv, b, n.type === 'notable'); if (v) fx.swap.set(i, { name: v.name, s: v.sd, why: n.name, kind: 'Glorious Vanity' }); }
        }
      });
      if (gvMissing.length) {
        if (gvState.error) fx.notes.push({ line: 'Vaal stats on passives in radius (could not download PoB\'s table: ' + gvState.error + ')', src: 'Glorious Vanity' });
        else { fx.notes.push({ line: 'Vaal stats on passives in radius: downloading PoB\'s lookup table (22 MB, once)...', src: 'Glorious Vanity' }); gvFetch(gvSeed, gvMissing); }
      }
      data.nodes.forEach((n, i) => {
        if (n.asc || n.x === undefined || Math.hypot(n.x - sock.x, n.y - sock.y) > r) return;
        const on = core.allocated.has(i);
        if (ks && on && n.type === 'keystone') fx.swap.set(i, { name: ks.name, s: ks.sd, why: n.name });
        if (n.type !== 'normal' || !n.s || !n.s.length) return;
        if (dropAlloc && on) fx.drop.add(i);
        if (ui && !on) fx.add.push(n);
      });
    }
    return fx;
  }
  function treeLines(anoints, radiusJewels) {
    if (core.state.kind !== 'passive') return [];
    const data = T().data, st = S(), root = rootIndex();
    const out = [];
    const taken = new Set();
    const fx = radiusEffects(data, radiusJewels);
    for (const n of fx.add) for (const l of n.s) out.push({ line: l, src: n.name + ' (from jewel radius)' });
    for (const x of fx.notes) out.push(x);
    for (const i of core.allocated) {
      if (i === root) continue;
      const n = data.nodes[i];
      if (n.type === 'start' || n.type === 'ascStart') continue;
      taken.add(n.name);
      if (fx.drop.has(i)) continue;
      // tattoos replace the node's stats
      const tat = ((st.build || {}).tattoos || {})[n.id];
      if (tat) { for (const l of tat.lines) out.push({ line: l, src: tat.name + ' (replaces ' + n.name + ')' }); continue; }
      const sw = fx.swap.get(i);
      if (sw) { for (const l of sw.s) out.push({ line: l, src: sw.name + ' (' + (sw.kind || 'timeless jewel') + ', replaces ' + sw.why + ')' }); continue; }
      for (const l of n.s) out.push({ line: l, src: n.name });
      if (n.choices) {
        const c = st.choices[n.id] !== undefined && n.choices.find(c => c.id === st.choices[n.id]);
        if (c) for (const l of c.s) out.push({ line: l, src: n.name });
      }
    }
    for (const e of shared.clusters.all) {
      if (!e.live) continue;
      for (const n of e.nodes) if (e.alloc.has(n.index) && n.sd) for (const l of n.sd) out.push({ line: l, src: n.name || 'Cluster jewel' });
    }
    // Forbidden Flesh + Forbidden Flame naming the same ascendancy notable
    // (and your class) allocate it
    {
      const on = new Set(jewelSockets().map(x => String(x.id)));
      const pick = re => Object.entries(radiusJewels || {}).filter(([id, t]) => on.has(String(id)) && t && re.test(t))
        .map(([, t]) => ({ name: (/Allocates (.+?) if you have the matching modifier on Forbidden/i.exec(t) || [])[1], cls: (/Requires Class (\w+)/i.exec(t) || [])[1] }));
      const flesh = pick(/Forbidden Flesh/), flame = pick(/Forbidden Flame/);
      const cls = data.classes[S().classIndex];
      for (const a of flesh) if (a.name && (!a.cls || a.cls === cls) && flame.some(b => b.name === a.name && (!b.cls || b.cls === cls)) && !taken.has(a.name)) {
        const n = data.nodes.find(x => x.asc && x.name === a.name);
        if (n) { taken.add(n.name); for (const l of n.s) out.push({ line: l, src: n.name + ' (Forbidden Flesh and Flame)' }); }
      }
    }
    for (const name of anoints || []) {
      if (taken.has(name)) continue;
      const n = data.nodes.find(x => x.name === name && x.type === 'notable' && !x.asc);
      if (n) for (const l of n.s) out.push({ line: l, src: name + ' (anointed)' });
    }
    return out;
  }
  // Allocated plain jewel sockets: [{id, name}]
  function jewelSockets() {
    if (core.state.kind !== 'passive') return [];
    const data = T().data;
    const out = [...core.allocated].map(i => data.nodes[i]).filter(n => n.type === 'jewel').map(n => ({ id: n.id, name: n.name, cluster: !!(data.cluster && data.cluster.sockets[n.id] && (S().jewels || {})[n.id]) }));
    // sockets on cluster jewels (Voices, large/medium clusters) that are allocated
    const seen = new Set(out.map(x => String(x.id)));
    for (const e of shared.clusters.all) {
      if (!e.live) continue;
      for (const n of e.nodes) if (n.type === 'jewel' && n.socketId !== undefined && e.alloc.has(n.index) && !seen.has(String(n.socketId))) {
        seen.add(String(n.socketId));
        out.push({ id: n.socketId, name: n.name, cluster: !!(S().jewels || {})[n.socketId] });
      }
    }
    return out;
  }

  shared.radiusEffects = radiusEffects;
  // Items and calculations panel (src/games/poe1/buildpanel.js)
  if (window.BuildPanel) BuildPanel.init({
    redraw: core.redraw,
    state: () => (core.state.kind === 'passive' ? S() : null),
    passive: () => core.state.passive,
    kind: () => core.state.kind,
    save: core.save, pushHistory: core.pushHistory, toast: core.toast,
    treeLines, jewelSockets, classInfo: () => ({ index: core.state.passive.classIndex, name: DATA.passive.classes[core.state.passive.classIndex] }),
  });
  // Items, skills and level from a Path of Building build.
  function buildFromLink(link, prev) {
    const keep = Object.assign({ level: 90, items: {}, socketItems: {}, groups: [], main: 0, config: { auras: true } }, prev || {});
    if (link.format !== 'pob' || !link.xml || !window.Calc) return keep;
    let b;
    try { b = Calc.readPobBuild(link.xml); } catch (e) { return keep; }
    const items = {};
    for (const [slot, id] of Object.entries(b.slots)) if (b.items[id]) items[slot] = b.items[id];
    return { level: b.level, items, socketItems: b.sockets || {}, guardian: b.guardian || {}, tattoos: b.tattoos || {}, groups: b.groups, main: Math.max(0, (b.mainSocketGroup || 1) - 1),
      config: Object.assign({}, keep.config || { auras: true }, { pob: b.pobConfig }) };
  }
  // A Path of Building code for the shared tree (core sharedTree()), with
  // the build's level, items, skills and config.
  function shareCode(t) {
    const data = core.T().data;
    const b = S().build || {};
    const have = new Set(t.nodes);
    const socketItems = Object.fromEntries(Object.entries(b.socketItems || {}).filter(([id]) => have.has(Number(id))));
    return TreeLink.encodePob({ className: data.classes[t.classIndex], classId: t.classIndex, nodes: t.nodes,
      ascendClassId: t.ascendancy, secondaryAscendClassId: t.bloodline, ascendClassName: t.ascendClassName,
      level: b.level, items: b.items, socketItems, guardian: b.guardian, groups: b.groups, mainSocketGroup: (b.main || 0) + 1,
      clusterIds: t.clusterIds, choices: t.choices, jewels: t.jewels, url: core.treeLink(), pobConfig: b.config && b.config.pob, tattoos: b.tattoos });
  }
  return { linkBuild: buildFromLink, shareCode };
}, { kinds: ['passive'] });
