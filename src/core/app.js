/* Path of Planning: UI, rendering and state. */
(function () {
  'use strict';

  const DATA = window.TREE_DATA;
  // every tree this build has data for (src/games.js says what each one offers)
  const KINDS = Object.keys(Games.TREES).filter(k => DATA[k]);
  const STORAGE_KEY = 'poe-tree-planner-v1';
  const $ = id => document.getElementById(id);

  const TYPE_RADIUS = { normal: 32, notable: 52, keystone: 78, mastery: 50, jewel: 48, start: 95, gateway: 55, label: 40, ascStart: 60 };
  const TYPE_COLOR = {
    normal: '#7d8492', notable: '#6fa8dc', keystone: '#b58cff', mastery: '#7fc77f',
    jewel: '#d77a7a', start: '#e0b45c', gateway: '#4fd1e8', label: '#555b66', ascStart: '#e0b45c',
  };
  const TYPE_NAME = { normal: 'passive', notable: 'notable', keystone: 'keystone', mastery: 'mastery',
    jewel: 'jewel socket', start: 'start', gateway: 'gateway', label: 'region', ascStart: 'ascendancy start' };

  // GGG stat text uses [Key|Shown text] and [Shown] markup.
  const clean = s => s.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]|]+)\]/g, '$1');
  for (const kind of KINDS) {
    for (const n of DATA[kind].nodes) {
      n.s = n.s.map(clean);
      if (n.choices) for (const c of n.choices) c.s = c.s.map(clean);
      if (n.rem) n.rem = n.rem.map(clean);
    }
    for (const o of DATA[kind].overrides || []) o.s = o.s.map(clean);
    // sprite sheets live in their game's folder (games/<game>/assets/)
    for (const sh of Object.values(DATA[kind].sprites.sheets)) sh.file = Games.GAMES[Games.gameOf(kind)].assets + sh.file;
  }

  // Atlas league mechanics: each has a colour for highlighting; its icon is
  // the in-game region icon.
  const mechanics = DATA.atlas.mechanics || [];
  const mechColor = i => `hsl(${Math.round(i * 360 / Math.max(1, mechanics.length) * 7) % 360}, 75%, 60%)`;

  // ---------- in-game sprites (GGG's official tree art) ----------
  const images = {};
  // The single-file HTML build embeds the sheets as base64; turn each into a
  // blob URL once so it isn't copied into every style attribute.
  const spriteUrls = {};
  function spriteUrl(file) {
    if (spriteUrls[file]) return spriteUrls[file];
    const embedded = window.SPRITE_DATA && window.SPRITE_DATA[file];
    if (!embedded) return (spriteUrls[file] = file);
    const bin = atob(embedded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return (spriteUrls[file] = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' })));
  }
  function sheetImage(file) {
    if (!images[file]) {
      const img = new Image();
      img.onload = () => { img.ready = true; dirty = true; renderMechanics(); };
      img.src = spriteUrl(file);
      images[file] = img;
    }
    return images[file];
  }
  // Which sprites make up a node: [sheet, key] for the icon, then the frame.
  function nodeParts(data, n, alloc) {
    const ic = n.attr && data.kind === 'poe2' ? attrNode(n).ic : n.ic;
    const icon = ic !== undefined ? data.icons[ic] : null;
    const A = alloc ? 'Active' : 'Inactive';
    if (data.kind === 'poe2') {
      if (n.type === 'ascStart') return [['frame', 'AscendancyStartNode']];
      if (n.type === 'start') return [];
      if (n.asc !== undefined) {
        const big = n.type === 'notable' || n.mc;
        return [[(big ? 'notable' : 'normal') + A, icon], ['frame', `AscendancyFrame${big ? 'Notable' : 'Normal'}${alloc ? 'Allocated' : 'Unallocated'}`]];
      }
    }
    if (n.asc !== undefined) {
      const sh = Object.entries(data.sprites.sheets).find(([k, v]) => (k === 'ascendancy' || /Bloodline$/.test(k)) && v.coords['Classes' + n.asc]);
      const key = sh ? sh[0] : 'ascendancy';
      if (n.type === 'ascStart') return [[key, 'AscendancyMiddle']];
      const big = n.type === 'notable' || n.mc;
      return [[(big ? 'notable' : 'normal') + A, icon], [key, `AscendancyFrame${big ? 'Large' : 'Small'}${alloc ? 'Allocated' : 'Normal'}`]];
    }
    switch (n.type) {
      case 'normal': return [['normal' + A, icon], ['frame', alloc ? 'PSSkillFrameActive' : 'PSSkillFrame']];
      case 'notable': return [['notable' + A, icon], ['frame', alloc ? 'NotableFrameAllocated' : 'NotableFrameUnallocated']];
      case 'keystone': return [['keystone' + A, icon], ['frame', alloc ? 'KeystoneFrameAllocated' : 'KeystoneFrameUnallocated']];
      case 'jewel': return [['frame', alloc ? 'JewelFrameAllocated' : 'JewelFrameUnallocated']];
      case 'gateway': return [['wormhole' + A, 'Wormhole'], ['frame', alloc ? 'WormholeFrameAllocated' : 'WormholeFrameUnallocated']];
      case 'mastery': return alloc && n.ica !== undefined ? [['masteryActiveSelected', data.icons[n.ica]]] : [['masteryInactive', icon]];
      case 'label': return [['mastery', icon]];
      default: return [];
    }
  }
  // Draws a node's sprites in world space. Returns false if the art isn't ready.
  function drawSprites(data, n, alloc) {
    const S = data.sprites;
    const parts = nodeParts(data, n, alloc);
    if (!parts.length) return false;
    for (const [sheetKey, key] of parts) {
      const sheet = S.sheets[sheetKey];
      const c = sheet && key && sheet.coords[key];
      if (!c) continue;
      const img = sheetImage(sheet.file);
      if (!img.ready) return false;
      const w = c[2] / S.zoom, h = c[3] / S.zoom;
      ctx.drawImage(img, c[0], c[1], c[2], c[3], n.x - w / 2, n.y - h / 2, w, h);
    }
    return true;
  }
  // Node radius in tree units, from its in-game frame (or icon) size.
  function radiusOf(data, n) {
    if (n._r) return n._r;
    let r = TYPE_RADIUS[n.type];
    const parts = nodeParts(data, n, false);
    const last = parts[parts.length - 1];
    const sheet = last && data.sprites.sheets[last[0]];
    const c = sheet && last[1] && sheet.coords[last[1]];
    if (c) r = c[2] / data.sprites.zoom / 2 * (n.type === 'mastery' || n.type === 'label' ? 0.6 : 0.85);
    n._r = r;
    return r;
  }
  // CSS for a small copy of a region icon in the side panel.
  function mechIconStyle(m, size) {
    const data = DATA.atlas;
    const label = data.nodes.find(n => n.type === 'label' && n.m === m && n.ic !== undefined);
    const sheet = data.sprites.sheets.mastery;
    const c = label && sheet.coords[data.icons[label.ic]];
    if (!c) return '';
    const k = size / c[2];
    const img = sheetImage(sheet.file);
    return `background-image:url("${img.src}");background-size:${sheet.w * k}px ${sheet.h * k}px;background-position:${-c[0] * k}px ${-c[1] * k}px;`;
  }

  // ---------- per-tree static info ----------
  const trees = {};
  const arcGeo = (A, B, cx, cy, r) => {
    let a1 = Math.atan2(A.y - cy, A.x - cx);
    let a2 = Math.atan2(B.y - cy, B.x - cx);
    let d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return { arc: true, cx, cy, r: r ?? Math.hypot(A.x - cx, A.y - cy), a1, a2: a1 + d };
  };
  for (const kind of KINDS) {
    const data = DATA[kind];
    const byId = new Map();
    data.nodes.forEach((n, i) => byId.set(n.id, i));
    const edgeGeo = data.edges.map(([a, b, gate], k) => {
      const A = data.nodes[a], B = data.nodes[b];
      const c = data.edgeArcs && data.edgeArcs[k];
      if (c) return { a, b, ...arcGeo(A, B, c[0], c[1]) };
      if (!gate && A.g === B.g && A.o === B.o && A.o > 0) {
        const g = data.groups[A.g];
        const r = data.radii[A.o];
        let a1 = Math.atan2(A.y - g.y, A.x - g.x);
        let a2 = Math.atan2(B.y - g.y, B.x - g.x);
        let d = a2 - a1;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        return { a, b, arc: true, cx: g.x, cy: g.y, r, a1, a2: a1 + d };
      }
      return { a, b, arc: false, gate: !!gate };
    });
    const edgeKeys = new Set(data.edges.map(([a, b]) => Math.min(a, b) * 100000 + Math.max(a, b)));
    // ascendancy trees (passive only): drawn in their bubbles, solved apart
    const ascGeo = (data.ascEdges || []).map(([a, b], k) => {
      const A = data.nodes[a], B = data.nodes[b];
      const c = data.ascArcs && data.ascArcs[k];
      const hidden = !!(data.ascHidden && data.ascHidden[k]);
      if (c) return { a, b, asc: A.asc, hidden, ...arcGeo(A, B, c[0], c[1]) };
      if (A.g === B.g && A.o === B.o && A.o > 0) {
        const g = data.groups[A.g];
        let a1 = Math.atan2(A.y - g.y, A.x - g.x), a2 = Math.atan2(B.y - g.y, B.x - g.x), d = a2 - a1;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        return { a, b, asc: A.asc, arc: true, cx: g.x, cy: g.y, r: data.radii[A.o], a1, a2: a1 + d };
      }
      return { a, b, asc: A.asc, arc: false };
    });
    const ascAdj = new Map();
    for (const [a, b] of data.ascEdges || []) {
      if (!ascAdj.has(a)) ascAdj.set(a, []);
      if (!ascAdj.has(b)) ascAdj.set(b, []);
      ascAdj.get(a).push(b); ascAdj.get(b).push(a);
    }
    const ascInfo = new Map((data.ascendancies || []).map(a => [a.id, a]));
    const gatePartner = new Map();
    for (const [a, b, gate] of data.edges) if (gate) { gatePartner.set(a, b); gatePartner.set(b, a); }
    trees[kind] = { data, byId, edgeGeo, edgeKeys, gatePartner, ascGeo, ascAdj, ascInfo, searchText: data.nodes.map(n => (n.name + '\n' + n.s.join('\n') +
      (n.choices ? '\n' + n.choices.map(c => c.s.join(' ')).join('\n') : '')).toLowerCase()) };
  }

  // ---------- state ----------
  const defaultTreeState = kind => ({ classIndex: (Games.TREES[kind] || Games.TREES.passive).defaultClass, targets: [], avoid: [], choices: {}, highlight: [] });
  let state = { kind: 'passive', passive: defaultTreeState('passive'), atlas: defaultTreeState('atlas') };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && saved.passive && saved.atlas) state = Object.assign(state, saved);
  } catch (e) { /* ignore */ }
  for (const k of KINDS) if (!state[k]) state[k] = defaultTreeState(k);
  if (!KINDS.includes(state.kind)) state.kind = 'passive';
  // the tree last open in each game, for the game switch
  if (!state.lastKind) state.lastKind = {};
  const history = [];
  const future = [];   // redo stack

  let result = { nodes: [], edges: [], cost: 0, exact: true, unreachable: [] };
  let allocated = new Set();
  let allocatedEdges = new Set();
  let searchMatches = [];
  // Stat totals: the summed stat clicked in the side panel ("#% increased
  // maximum Life", or "ks:<keystone>"); every node giving it is ringed.
  let statKey = null;
  const statKeyOf = line => String(line).replace(/\d+(\.\d+)?/g, '#').trim();
  const linesOf = arr => (arr || []).flatMap(x => String(x).split('\n')).map(x => x.trim()).filter(Boolean);
  function statHits() {
    if (!statKey) return null;
    const data = T().data, st = S();
    const tree = [], cl = [];
    const ks = statKey.startsWith('ks:') ? statKey.slice(3) : null;
    for (let i = 0; i < data.nodes.length; i++) {
      const n = data.nodes[i];
      if (n.type === 'start' || n.type === 'label' || n.type === 'ascStart' || !nodeShown(n)) continue;
      if (ks) { if (n.type === 'keystone' && n.name === ks) tree.push([i, false]); continue; }
      if (linesOf(nodeStats(n)).some(l => statKeyOf(l) === statKey)) { tree.push([i, false]); continue; }
      // masteries: any effect that gives it (counts as taken only if chosen)
      if (n.choices) {
        const c = n.choices.find(c => linesOf(c.s).some(l => statKeyOf(l) === statKey));
        if (c) tree.push([i, String(st.choices[n.id]) !== String(c.id)]);
      }
    }
    for (const e of clusters.all) for (const n of e.nodes) {
      if (ks ? n.type === 'keystone' && n.name === ks : linesOf(n.sd).some(l => statKeyOf(l) === statKey)) cl.push([e, n]);
    }
    return { tree, cl };
  }
  let searchCursor = -1;
  let hover = -1;

  const T = () => trees[state.kind];
  const S = () => state[state.kind];
  // does the open tree have this feature? (src/games.js)
  const F = feature => Games.has(state.kind, feature);
  // PoE2 class starts are shared by two classes (Witch and Sorceress...)
  const classesOf = n => (Array.isArray(n.cls) ? n.cls : [n.cls]);
  // PoE2's export lists classes that aren't in the game yet: they have no ascendancies
  const playable = ci => T().data.kind !== 'poe2' || (T().data.ascendancies || []).some(a => a.cls === ci);
  const startName = n => { const d = T().data, l = classesOf(n).filter(playable); return (l.length ? l : classesOf(n)).map(ci => d.classes[ci]).join(' / '); };
  // PoE2: nodes that only exist with an ascendancy (the Oracle's hidden passives)
  const nodeShown = n => ascShown(n) && (!n.uc || S().ascendancy === n.uc.a);
  // PoE2 attribute passives: Strength, Dexterity or Intelligence, per node or the default
  const ATTRS = { str: 'Strength', dex: 'Dexterity', int: 'Intelligence' };
  function attrDefault() {
    const st = S();
    if (st.attrDefault) return st.attrDefault;
    const a = (T().data.classAttr || [])[st.classIndex] || [1, 0, 0];
    return ['str', 'dex', 'int'][a.indexOf(Math.max(...a))];
  }
  const attrOf = n => (S().attrs || {})[n.id] || attrDefault();
  // what an attribute node gives with its current pick: {name, s, ic}
  const attrNode = n => { const d = T().data; return d.overrides[d.attributes[attrOf(n)]] || n; };
  const nodeStats = n => (n.attr && F('attributes') ? attrNode(n).s : n.s);
  // PoE2 class overrides: a few passives near each start change with the class
  let overridesFor = null;
  function applyOverrides() {
    if (!F('overrides')) return;
    const t = T(), d = t.data, ci = S().classIndex;
    if (overridesFor === ci) return;
    overridesFor = ci;
    const ov = (d.classOverrides || [])[ci] || {};
    d.nodes.forEach((n, i) => {
      if (n._base) { Object.assign(n, n._base); delete n._base; }
      const k = ov[n.id];
      if (k === undefined) return;
      const o = d.overrides[k];
      n._base = { name: n.name, s: n.s, ic: n.ic };
      n.name = o.name; n.s = o.s; if (o.ic !== undefined) n.ic = o.ic;
      n._r = 0;
    });
    d.nodes.forEach((n, i) => { t.searchText[i] = (n.name + '\n' + n.s.join('\n')).toLowerCase(); });
    t.searchToks = null;
  }
  // PoE2 weapon sets: targets tagged set I or II; path nodes that only lead to
  // one set's targets are paid from that set's points. index -> 1 | 2
  let wsetOf = new Map();
  let wsetMode = 0;   // what a click adds: 0 shared, 1 set I, 2 set II
  function weaponSets() {
    wsetOf = new Map();
    if (!F('weaponSets')) return;
    const st = S(), tags = st.wsets || {};
    if (!Object.keys(tags).length) return;
    const root = rootIndex(), adj = new Map();
    for (const [a, b] of result.edges) { if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []); adj.get(a).push(b); adj.get(b).push(a); }
    // tags below each node: bit 1 shared target, bit 2 set I, bit 4 set II
    const below = new Map(), order = [], parent = new Map([[root, -1]]);
    for (let q = [root], k = 0; k < q.length; k++) { order.push(q[k]); for (const w of adj.get(q[k]) || []) if (!parent.has(w)) { parent.set(w, q[k]); q.push(w); } }
    const targetIdx = new Set([...st.targets, ...(st.fixed || [])].map(idxOf));
    for (let k = order.length - 1; k >= 0; k--) {
      const v = order[k], n = T().data.nodes[v];
      let m = below.get(v) || 0;
      if (targetIdx.has(v)) m |= tags[n.id] === 1 ? 2 : tags[n.id] === 2 ? 4 : 1;
      below.set(v, m);
      const p = parent.get(v);
      if (p !== undefined && p !== -1) below.set(p, (below.get(p) || 0) | m);
    }
    for (const [v, m] of below) if (v !== root && (m === 2 || m === 4)) wsetOf.set(v, m === 2 ? 1 : 2);
  }
  const WSET_COLOR = { 1: '#e0735c', 2: '#5cc98a' };
  const WSET_NAME = { 1: 'Weapon set I', 2: 'Weapon set II' };
  const save = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable */ } };
  const idxOf = id => T().byId.get(id);
  // Ascendancy nodes only count (and show) for the chosen ascendancy and Bloodline.
  const ascShown = n => n.asc === undefined || (F('classes') && (n.asc === S().ascendancy || n.asc === S().bloodline));
  const isAsc = n => n.asc !== undefined;
  let ascAllocated = new Set(), ascEdgesOn = new Set(), ascPoints = 0;
  const ASC_POINTS = 8;
  // Ascendancy trees are trees: the cheapest way to a set of their nodes is
  // the union of the paths from the ascendancy's start. Only one option of a
  // "choose one" node (Ascendant, Reliquarian...) can be taken.
  function solveAscendancies() {
    ascAllocated = new Set(); ascEdgesOn = new Set(); ascPoints = 0;
    if (!F('classes')) return;
    const t = T(), data = t.data, st = S();
    const planned = [...new Set([...st.targets, ...(st.fixed || [])])];
    // a hidden passive the ascendancy unlocks needs the ascendancy node that unlocks it
    for (const id of planned.slice()) { const i = idxOf(id), n = i !== undefined && data.nodes[i]; if (n && n.uc && st.ascendancy === n.uc.a) planned.push(...n.uc.n); }
    const want = [...new Set(planned)].map(idxOf).filter(i => i !== undefined && isAsc(data.nodes[i]) && ascShown(data.nodes[i]));
    for (const id of [st.ascendancy, st.bloodline]) {
      const info = id && t.ascInfo.get(id);
      if (!info) continue;
      const mine = want.filter(i => data.nodes[i].asc === id);
      ascAllocated.add(info.start);
      if (!mine.length) continue;
      const prev = new Map([[info.start, -1]]);
      const queue = [info.start];
      for (let k = 0; k < queue.length; k++) for (const w of t.ascAdj.get(queue[k]) || []) if (!prev.has(w)) { prev.set(w, queue[k]); queue.push(w); }
      for (const i of mine) {
        for (let v = i; v !== -1 && v !== undefined && !ascAllocated.has(v); v = prev.get(v)) {
          ascAllocated.add(v);
          const p = prev.get(v);
          if (p !== undefined && p !== -1) ascEdgesOn.add(Math.min(v, p) * 100000 + Math.max(v, p));
        }
        const p = prev.get(i);
        if (p !== undefined && p !== -1) ascEdgesOn.add(Math.min(i, p) * 100000 + Math.max(i, p));
      }
      // edges between allocated nodes (parents already on the path)
      for (const v of ascAllocated) { const p = prev.get(v); if (p !== undefined && p !== -1 && ascAllocated.has(p)) ascEdgesOn.add(Math.min(v, p) * 100000 + Math.max(v, p)); }
    }
    for (const i of ascAllocated) { const n = data.nodes[i]; if (n.type !== 'ascStart' && !n.mco && !n.free) ascPoints++; }
  }
  // Every ascendancy node id the build uses, for sharing.
  const ascNodeIds = () => [...ascAllocated].map(i => T().data.nodes[i]).filter(n => n.type !== 'ascStart').map(n => n.id);

  function pushHistory() {
    if (typeof altOffer !== 'undefined' && altOffer) { altOffer = null; showAltBanner('hide'); }
    history.push(JSON.stringify(state));
    if (history.length > 100) history.shift();
    future.length = 0;
  }

  // ---------- view ----------
  const canvas = $('tree');
  const ctx = canvas.getContext('2d');
  const view = { scale: 0.05, x: 0, y: 0 };
  const savedViews = {};
  let dirty = true;

  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    dirty = true;
  }
  function fit() {
    const [x0, y0, x1, y1] = T().data.bounds;
    const r = canvas.getBoundingClientRect();
    view.scale = Math.min(r.width / (x1 - x0), r.height / (y1 - y0)) * 0.95;
    view.x = r.width / 2 - (x0 + x1) / 2 * view.scale;
    view.y = r.height / 2 - (y0 + y1) / 2 * view.scale;
    dirty = true;
  }
  const toScreen = (x, y) => [x * view.scale + view.x, y * view.scale + view.y];
  const toWorld = (sx, sy) => [(sx - view.x) / view.scale, (sy - view.y) / view.scale];
  function centerOn(i, minScale) {
    const n = T().data.nodes[i];
    const r = canvas.getBoundingClientRect();
    if (minScale && view.scale < minScale) view.scale = minScale;
    view.x = r.width / 2 - n.x * view.scale;
    view.y = r.height / 2 - n.y * view.scale;
    dirty = true;
  }
  function zoomAt(sx, sy, factor) {
    const [wx, wy] = toWorld(sx, sy);
    view.scale = Math.min(1.2, Math.max(0.015, view.scale * factor));
    view.x = sx - wx * view.scale;
    view.y = sy - wy * view.scale;
    dirty = true;
  }

  // ---------- drawing ----------

  // Jewel radius rings, like PoB: every socketed jewel with a radius, plus a
  // preview for the jewel hovered in the jewel box's list.
  const RADIUS_STYLE = { small: [0, 960, '187,102,0'], medium: [0, 1440, '102,255,204'], large: [0, 1800, '80,80,230'], 'very large': [0, 2400, '193,0,255'], massive: [0, 2880, '11,147,0'] };
  const RING_STYLE = { small: [960, 1320, '211,84,0'], medium: [1320, 1680, '102,255,204'], large: [1680, 2040, '80,80,230'], 'very large': [2040, 2400, '193,0,255'], massive: [2400, 2880, '11,147,0'] };
  function jewelRadius(text) {
    if (!text) return null;
    const ring = text.match(/Only affects Passives in (Small|Medium|Large|Very Large|Massive) Ring/i);
    if (ring) return RING_STYLE[ring[1].toLowerCase()];
    const rm = text.match(/^Radius:\s*(Small|Medium|Large|Very Large|Massive)\s*$/mi);
    return rm ? RADIUS_STYLE[rm[1].toLowerCase()] : null;
  }
  let radiusPreview = null;   // { id: socket id, text }
  // A jewel socket by id: a tree socket, or one on a cluster jewel.
  //   -> { n (has x, y, name), i (tree index or undefined), hit ({e, n} for
  //   cluster sockets), on (allocated) } or null
  function socketRef(id) {
    if (id === null || id === undefined) return null;
    const i = idxOf(Number(id));
    if (i !== undefined) return { n: T().data.nodes[i], i, on: allocated.has(i) };
    for (const e of clusters.all) for (const n of e.nodes) if (n.type === 'jewel' && n.socketId !== undefined && String(n.socketId) === String(id)) return { n, hit: { e, n }, on: !!(e.live && e.alloc.has(n.index)) };
    return null;
  }
  function drawJewelRadii(px) {
    if (!F('jewelBox')) return;
    const data = T().data, items = ((S().build || {}).socketItems) || {};
    const list = [];
    for (const [id, text] of Object.entries(items)) {
      const sr = socketRef(id);
      if (!sr || !sr.on || sr.hit) continue;   // radius effects never apply in cluster jewel sockets (game rule; PoB too)
      if (radiusPreview && String(radiusPreview.id) === String(id)) continue;
      const r = jewelRadius(text); if (r) list.push([sr.n, r, false]);
    }
    if (radiusPreview) { const r = jewelRadius(radiusPreview.text), sr = socketRef(radiusPreview.id); if (r && sr && !sr.hit) list.push([sr.n, r, true]); }
    for (const [n, [inner, outer, rgb], preview] of list) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, outer, 0, Math.PI * 2);
      if (inner) ctx.arc(n.x, n.y, inner, 0, Math.PI * 2, true);
      ctx.fillStyle = `rgba(${rgb},${preview ? 0.16 : 0.09})`;
      ctx.fill('evenodd');
      ctx.lineWidth = Math.max(6, 2 * px);
      ctx.strokeStyle = `rgba(${rgb},${preview ? 0.95 : 0.7})`;
      if (preview) ctx.setLineDash([24 * px, 12 * px]);
      ctx.beginPath(); ctx.arc(n.x, n.y, outer, 0, Math.PI * 2); ctx.stroke();
      if (inner) { ctx.beginPath(); ctx.arc(n.x, n.y, inner, 0, Math.PI * 2); ctx.stroke(); }
      ctx.setLineDash([]);
    }
  }

  // Jewel pictures in their sockets (GGG's item art, like the Items slots).
  const artImgs = new Map();
  function artImage(url) {
    let e = artImgs.get(url);
    if (!e) {
      e = { img: new Image(), ok: false };
      e.img.referrerPolicy = 'no-referrer';
      e.img.onload = () => { e.ok = true; dirty = true; };
      e.img.src = url;
      artImgs.set(url, e);
    }
    return e.ok ? e.img : null;
  }
  // onClusters: draw the ones in cluster jewel sockets (after the clusters)
  function drawJewelArt(px, onClusters) {
    if (!F('jewelBox') || !window.BuildPanel) return;
    const data = T().data, items = ((S().build || {}).socketItems) || {};
    for (const id of Object.keys(items)) {
      const sr = socketRef(id);
      if (!sr || !!sr.hit !== !!onClusters) continue;
      const n = sr.n;
      const r = sr.hit ? Math.max(clusterNodeRadius(n), 2.5 * px) : radiusOf(data, n);
      if (r * view.scale < 5) continue;   // too small to see
      const it = BuildPanel.socketItem(id);
      const img = it && it.art && artImage(it.art);
      if (!img) continue;
      const s = r * 1.25, w = img.naturalWidth || 1, h = img.naturalHeight || 1, k = s / Math.max(w, h);
      ctx.globalAlpha = sr.on ? 1 : 0.55;
      ctx.drawImage(img, n.x - w * k / 2, n.y - h * k / 2, w * k, h * k);
      ctx.globalAlpha = 1;
    }
  }
  function draw() {
    const { data, edgeGeo } = T();
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.width / dpr, H = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0c0e13';
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(view.scale * dpr, 0, 0, view.scale * dpr, view.x * dpr, view.y * dpr);

    const [wx0, wy0] = toWorld(-200, -200);
    const [wx1, wy1] = toWorld(W + 200, H + 200);
    const visible = n => n.x > wx0 && n.x < wx1 && n.y > wy0 && n.y < wy1;
    const px = 1 / view.scale; // one screen pixel in world units

    // ascendancy bubbles: the chosen ascendancy's art, its edges
    if (F('classes')) drawAscendancyBackdrops(px);
    drawJewelRadii(px);
    drawTimelessPreview(px);
    // edges
    const drawEdges = (alloc) => {
      ctx.beginPath();
      for (const e of edgeGeo) {
        const isAlloc = allocatedEdges.has(e.a * 100000 + e.b);
        if (isAlloc !== alloc || e.gate) continue;
        const A = data.nodes[e.a], B = data.nodes[e.b];
        if (A.type === 'mastery' || B.type === 'mastery') continue; // masteries have no drawn connections in game
        if ((A.uc || B.uc) && !(nodeShown(A) && nodeShown(B))) continue;
        if (!visible(A) && !visible(B)) continue;
        if (e.arc) {
          ctx.moveTo(A.x, A.y);
          ctx.arc(e.cx, e.cy, e.r, e.a1, e.a2, e.a2 < e.a1);
        } else {
          ctx.moveTo(A.x, A.y);
          ctx.lineTo(B.x, B.y);
        }
      }
      ctx.stroke();
    };
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#323844';
    ctx.lineWidth = Math.max(10, 1.5 * px);
    drawEdges(false);
    ctx.strokeStyle = '#e0b45c';
    ctx.lineWidth = Math.max(18, 3 * px);
    drawEdges(true);
    // weapon set paths in their set's colour
    for (const ws of wsetOf.size ? [1, 2] : []) {
      ctx.beginPath();
      for (const e of edgeGeo) {
        if (!allocatedEdges.has(e.a * 100000 + e.b) || (wsetOf.get(e.a) || wsetOf.get(e.b)) !== ws) continue;
        const A = data.nodes[e.a], B = data.nodes[e.b];
        ctx.moveTo(A.x, A.y);
        if (e.arc) ctx.arc(e.cx, e.cy, e.r, e.a1, e.a2, e.a2 < e.a1); else ctx.lineTo(B.x, B.y);
      }
      ctx.strokeStyle = WSET_COLOR[ws];
      ctx.stroke();
    }
    if (F('classes')) {
      for (const on of [false, true]) {
        ctx.beginPath();
        for (const e of T().ascGeo) {
          if (e.hidden || !ascShown(data.nodes[e.a])) continue;
          const k = Math.min(e.a, e.b) * 100000 + Math.max(e.a, e.b);
          if (ascEdgesOn.has(k) !== on) continue;
          const A = data.nodes[e.a], B = data.nodes[e.b];
          ctx.moveTo(A.x, A.y);
          if (e.arc) ctx.arc(e.cx, e.cy, e.r, e.a1, e.a2, e.a2 < e.a1); else ctx.lineTo(B.x, B.y);
        }
        ctx.strokeStyle = on ? '#e0b45c' : '#3d4452';
        ctx.lineWidth = on ? Math.max(18, 3 * px) : Math.max(10, 1.5 * px);
        ctx.stroke();
      }
    }
    // gateway links
    ctx.setLineDash([60, 60]);
    for (const e of edgeGeo) {
      if (!e.gate) continue;
      const A = data.nodes[e.a], B = data.nodes[e.b];
      const isAlloc = allocatedEdges.has(e.a * 100000 + e.b);
      ctx.strokeStyle = isAlloc ? '#e0b45c' : 'rgba(79,209,232,.35)';
      ctx.lineWidth = Math.max(10, 1.5 * px);
      ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
    }
    ctx.setLineDash([]);

    // nodes
    const st = S();
    const targets = new Set(st.targets.map(idxOf));
    const avoid = new Set(st.avoid.map(idxOf));
    const matches = new Set(searchMatches);
    const root = rootIndex();
    const hl = new Set(F('mechanics') ? (st.highlight || []) : []);
    // glow behind nodes of highlighted mechanics
    if (hl.size) {
      for (let i = 0; i < data.nodes.length; i++) {
        const n = data.nodes[i];
        if (n.m === undefined || !hl.has(n.m) || !visible(n)) continue;
        const r = Math.max(radiusOf(data, n), 2.5 * px) + Math.max(45, 7 * px);
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = mechColor(n.m).replace('hsl', 'hsla').replace(')', ', 0.35)');
        ctx.fill();
      }
    }
    for (let i = 0; i < data.nodes.length; i++) {
      const n = data.nodes[i];
      if (!visible(n) || !nodeShown(n)) continue;
      const dim = hl.size && n.type !== 'start' && !hl.has(n.m) && !allocated.has(i);
      ctx.globalAlpha = dim ? 0.25 : 1;
      const r = Math.max(radiusOf(data, n), (n.type === 'normal' ? 1.5 : 2.5) * px);
      const isAlloc = allocated.has(i) || i === root;
      // in-game art once a node is big enough on screen to read it
      if (r * view.scale >= 3.5 && drawSprites(data, n, isAlloc)) {
        decorate(i, n, r);
        continue;
      }
      ctx.beginPath();
      if (n.type === 'mastery' || n.type === 'label') {
        ctx.moveTo(n.x, n.y - r); ctx.lineTo(n.x + r, n.y); ctx.lineTo(n.x, n.y + r); ctx.lineTo(n.x - r, n.y); ctx.closePath();
      } else if (n.type === 'jewel') {
        ctx.rect(n.x - r * 0.8, n.y - r * 0.8, r * 1.6, r * 1.6);
      } else {
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      }
      ctx.fillStyle = isAlloc ? '#e0b45c' : (n.type === 'start' && n.cls !== undefined ? '#3a3324' : '#1d2129');
      ctx.fill();
      ctx.lineWidth = Math.max(n.type === 'normal' ? 6 : 10, 1 * px);
      ctx.strokeStyle = isAlloc ? '#fff3cf' : TYPE_COLOR[n.type];
      if (n.type === 'label') ctx.strokeStyle = '#3a3f4a';
      ctx.stroke();
      decorate(i, n, r);
    }
    drawJewelArt(px);
    function decorate(i, n, r) {
      if (targets.has(i)) ring(n.x, n.y, r + Math.max(18, 3 * px), wsetOf.has(i) ? WSET_COLOR[wsetOf.get(i)] : '#ff8a3d', Math.max(14, 2.5 * px));
      else if (wsetOf.has(i)) ring(n.x, n.y, r + Math.max(10, 2 * px), WSET_COLOR[wsetOf.get(i)], Math.max(8, 1.5 * px));
      if (matches.has(i)) { ctx.globalAlpha = 1; ring(n.x, n.y, r + Math.max(45, 7 * px), searchClose.has(i) ? '#ffb02d' : '#ff2d2d', Math.max(16, 3 * px)); }
      if (i === hover) ring(n.x, n.y, r + Math.max(10, 2 * px), '#ffffff', Math.max(8, 1.5 * px));
      if (avoid.has(i)) {
        ctx.strokeStyle = '#e5534b'; ctx.lineWidth = Math.max(14, 2.5 * px);
        const d = r * 0.9;
        ctx.beginPath(); ctx.moveTo(n.x - d, n.y - d); ctx.lineTo(n.x + d, n.y + d);
        ctx.moveTo(n.x + d, n.y - d); ctx.lineTo(n.x - d, n.y + d); ctx.stroke();
      }
    }

    ctx.globalAlpha = 1;

    // previewing a cheaper alternative: red = dropped from the import, green = new
    if (altOffer && altOffer.preview && altOffer.kind === state.kind) {
      for (const i of altOffer.origNodes) if (!allocated.has(i)) { const n = data.nodes[i]; ring(n.x, n.y, Math.max(radiusOf(data, n), 2.5 * px) + Math.max(14, 2.5 * px), '#e5534b', Math.max(14, 2.5 * px)); }
      for (const i of allocated) if (!altOffer.origNodes.has(i) && i !== root) { const n = data.nodes[i]; ring(n.x, n.y, Math.max(radiusOf(data, n), 2.5 * px) + Math.max(14, 2.5 * px), '#6fd46f', Math.max(14, 2.5 * px)); }
    }
    // cluster jewel expansions
    drawClusters(px);
    drawJewelArt(px, true);
    ctx.globalAlpha = 1;
    // nodes giving the stat clicked in Stat totals: taken ones get a glow and a
    // solid ring, the rest of the tree a dashed ring in the same colour
    const sh = statHits();
    if (sh) {
      const mark = (x, y, r0, taken) => {
        const r = r0 + Math.max(16, 3 * px);
        if (taken) {
          ctx.beginPath(); ctx.arc(x, y, r + Math.max(10, 2 * px), 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(79, 209, 232, 0.35)'; ctx.fill();
          ring(x, y, r, '#4fd1e8', Math.max(16, 3 * px));
        } else {
          ctx.setLineDash([Math.max(18, 3.5 * px), Math.max(12, 2.5 * px)]);
          ring(x, y, r, 'rgba(79, 209, 232, 0.8)', Math.max(9, 1.6 * px));
          ctx.setLineDash([]);
        }
      };
      for (const [i, notChosen] of sh.tree) { const n = data.nodes[i]; mark(n.x, n.y, Math.max(radiusOf(data, n), 2.5 * px), allocated.has(i) && !notChosen); }
      for (const [e, n] of sh.cl) mark(n.x, n.y, Math.max(clusterNodeRadius(n), 2.5 * px), e.live && e.alloc.has(n.index));
    }

    // labels (screen space)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i < data.nodes.length; i++) {
      const n = data.nodes[i];
      if (!visible(n) || !n.name || !nodeShown(n)) continue;
      let show = false, font = '11px Segoe UI, sans-serif', color = '#c9ccd3';
      if (n.type === 'start') { show = true; font = 'bold 13px Segoe UI, sans-serif'; color = '#e0b45c'; }
      else if (n.type === 'ascStart') { show = true; font = 'bold 13px Segoe UI, sans-serif'; color = '#e0b45c'; }
      else if (n.type === 'label') { show = view.scale > 0.11; color = '#6b717d'; font = 'bold 12px Segoe UI, sans-serif'; }
      else if (n.type === 'keystone') { show = view.scale > 0.09; font = 'bold 11px Segoe UI, sans-serif'; color = '#cdb6ff'; }
      else if (n.type === 'notable' || n.type === 'gateway') show = view.scale > 0.16;
      else if (n.type === 'mastery' || n.type === 'jewel') show = view.scale > 0.3;
      if (!show) continue;
      const [sx, sy] = toScreen(n.x, n.y);
      const r = Math.max(radiusOf(data, n) * view.scale * (n.type === 'label' ? 1.4 : 1.15), 3);
      ctx.font = font;
      ctx.fillStyle = 'rgba(12,14,19,.75)';
      const label = n.type === 'start' && n.cls !== undefined ? startName(n)
        : n.type === 'ascStart' ? ((T().ascInfo.get(n.asc) || {}).name || n.name) + (S().bloodline === n.asc ? '' : ` (${ascPoints}/${ASC_POINTS})`) : n.name;
      const w = ctx.measureText(label).width;
      ctx.fillRect(sx - w / 2 - 3, sy + r + 3, w + 6, 15);
      ctx.fillStyle = color;
      ctx.fillText(label, sx, sy + r + 4);
    }
  }
  // The chosen ascendancy and Bloodline sit in round bubbles left of the tree,
  // with the game's ascendancy art behind them when it's loaded.
  function ascSheet(id) {
    const sheets = T().data.sprites.sheets;
    for (const [key, sh] of Object.entries(sheets)) if ((key === 'ascendancy' || /Bloodline$/.test(key)) && sh.coords['Classes' + id]) return sh;
    return null;
  }
  function drawAscendancyBackdrops(px) {
    const t = T();
    for (const id of [S().ascendancy, S().bloodline]) {
      const a = id && t.ascInfo.get(id);
      if (!a) continue;
      const sh = ascSheet(id);
      const c = sh && sh.coords['Classes' + id];
      const img = c && sheetImage(sh.file);
      const w = c ? c[2] / t.data.sprites.zoom : 0, h = c ? c[3] / t.data.sprites.zoom : 0;
      const r = Math.max(a.r, Math.min(w, h) / 2 * 0.92);
      ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#161a22'; ctx.fill();
      if (img && img.ready) {
        // the game's art brings its own round frame
        ctx.drawImage(img, c[0], c[1], c[2], c[3], a.x - w / 2, a.y - h / 2, w, h);
        continue;
      }
      ctx.lineWidth = Math.max(12, 2 * px);
      ctx.strokeStyle = a.bloodline ? '#9b6fd6' : '#a8874a';
      ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, Math.PI * 2); ctx.stroke();
    }
  }
  // ---------- cluster jewels ----------
  // S().jewels says what sits in each cluster-capable socket; the expansion
  // (nodes on the ring) is rebuilt from it whenever it changes.
  const NO_CLUSTERS = { list: [], all: [], byId: new Map() };
  let clusters = NO_CLUSTERS;
  let hoverC = null;   // hovered cluster node id
  function refreshClusters() {
    clusters = F('clusters') && T().data.cluster
      ? ClusterLib.allocate(ClusterLib.expandAll(T().data, S().jewels || {})) : NO_CLUSTERS;
    // an expansion is live when its socket is allocated
    const mark = (e, live) => {
      e.live = live;
      for (const c of e.children) mark(c, live && e.alloc.has(c.parentNode.index));
    };
    for (const e of clusters.list) mark(e, allocated.has(idxOf(e.socketId)));
  }
  const clusterCost = () => clusters.list.reduce((a, e) => a + (e.live ? e.cost : 0), 0);
  const typeName = j => { if (j.keystone) return ' ' + j.keystone; const t = j.skill && DATA.passive.cluster ? ClusterLib.typeOf(DATA.passive, j.kind, j.skill) : null; return t ? ' ' + t.name : ''; };
  const jewelSummary = j => !j ? 'Nothing chosen yet' : j.kind === 'regular' ? 'Regular jewel'
    : `${j.label ? j.label + ': ' : ''}${j.kind[0].toUpperCase() + j.kind.slice(1)}${typeName(j)} cluster, ${j.passives} passives` +
      ` (${j.notables} notable${j.notables === 1 ? '' : 's'}, ${j.sockets} socket${j.sockets === 1 ? '' : 's'}, ${Math.max(0, j.passives - j.notables - j.sockets)} small)`;
  function clusterNodeRadius(n) { return n.type === 'keystone' ? 62 : n.type === 'notable' ? 44 : n.type === 'jewel' ? 36 : 26; }

  function drawClusters(px) {
    if (!clusters.all.length) return;
    const { data } = T();
    const lineFor = (on, live) => {
      ctx.strokeStyle = on ? '#e0b45c' : live ? '#323844' : 'rgba(50,56,68,.5)';
      ctx.lineWidth = on ? Math.max(18, 3 * px) : Math.max(10, 1.5 * px);
    };
    for (const e of clusters.all) {
      const on = e.live;
      // link from the socket to the entrance
      const sock = e.parentNode || data.nodes[idxOf(e.socketId)];
      const first = e.nodes[0];
      if (sock && first) {
        lineFor(on && e.alloc.has(first.index), on);
        ctx.beginPath(); ctx.moveTo(sock.x, sock.y); ctx.lineTo(first.x, first.y); ctx.stroke();
      }
      for (const [a, b] of ClusterLib.edgesOf(e)) {
        const g = ClusterLib.arcOf(e, a, b);
        lineFor(on && e.alloc.has(a.index) && e.alloc.has(b.index), on);
        ctx.beginPath(); ctx.arc(g.cx, g.cy, g.r, g.a1, g.a2, g.a2 < g.a1); ctx.stroke();
      }
    }
    for (const e of clusters.all) {
      const targets = new Set(e.jewel.targets || []);
      for (const n of e.nodes) {
        const r = Math.max(clusterNodeRadius(n), 2.5 * px);
        const isAlloc = e.live && e.alloc.has(n.index);
        ctx.globalAlpha = e.live ? 1 : 0.55;
        // real art for typed jewels (enchant icon, named notables), plain shapes otherwise
        const art = n.ic !== undefined && radiusOf(data, n) * view.scale >= 3.5 && drawSprites(data, n, isAlloc);
        if (!art) {
          ctx.beginPath();
          if (n.type === 'jewel') ctx.rect(n.x - r * 0.8, n.y - r * 0.8, r * 1.6, r * 1.6);
          else ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
          ctx.fillStyle = isAlloc ? '#e0b45c' : '#1d2129';
          ctx.fill();
          ctx.lineWidth = Math.max(n.type === 'normal' ? 6 : 10, 1 * px);
          ctx.strokeStyle = isAlloc ? '#fff3cf' : TYPE_COLOR[n.type] || '#8b919d';
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        if (targets.has(n.index)) ring(n.x, n.y, r + Math.max(18, 3 * px), '#ff8a3d', Math.max(14, 2.5 * px));
        if (n.id === hoverC) ring(n.x, n.y, r + Math.max(10, 2 * px), '#ffffff', Math.max(8, 1.5 * px));
      }
    }
  }
  function clusterAt(sx, sy) {
    if (!clusters.all.length) return null;
    const [wx, wy] = toWorld(sx, sy);
    let best = null, bestD = Infinity;
    for (const e of clusters.all) for (const n of e.nodes) {
      const r = Math.max(clusterNodeRadius(n), 6 / view.scale) * 1.15;
      const d = (n.x - wx) ** 2 + (n.y - wy) ** 2;
      if (d < r * r && d < bestD) { bestD = d; best = { e, n }; }
    }
    return best;
  }
  // Removes a socket's jewel and every jewel nested inside it.
  function dropJewel(socketId) {
    const jw = S().jewels;
    if (!jw || !jw[socketId]) return;
    const e = clusters.all.find(x => x.socketId === socketId);
    const kids = e ? e.nodes.filter(n => n.socketId !== undefined).map(n => n.socketId) : [];
    delete jw[socketId];
    for (const k of kids) dropJewel(k);
  }
  function toggleClusterNode(hit) {
    const { e, n } = hit;
    const j = S().jewels[e.socketId];
    const t = j.targets || (j.targets = []);
    const at = t.indexOf(n.index);
    // a socket that's already taken: open its box (it has Remove socket)
    if (at >= 0 && n.type === 'jewel' && n.socketId !== undefined && !hit.remove && window.BuildPanel) { openJewelBox(n.socketId); return; }
    pushHistory();
    if (at >= 0) {
      t.splice(at, 1);
      if (n.socketId !== undefined) dropJewel(n.socketId);
      save(); recompute();
    } else {
      t.push(n.index);
      save(); recompute();
      if (n.type === 'jewel' && n.socketId !== undefined) openJewelDialog(n.socketId, true);
    }
  }
  function clusterTooltip(hit, sx, sy) {
    const tip = $('tooltip');
    const { e, n } = hit;
    const esc = x => String(x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    let html = `<div class="tname">${esc(n.name)}</div><div class="ttype">${esc(jewelSummary(e.jewel))}</div>`;
    for (const line of n.sd || []) html += `<div class="tstat">${esc(line)}</div>`;
    for (const line of n.rem || []) html += `<div class="trem">${esc(line)}</div>`;
    if (n.type === 'notable' && !n.sd) {
      const names = e.jewel.notableNames && e.jewel.notableNames.length ? e.jewel.notableNames : null;
      html += `<div class="trem">${names ? 'One of: ' + esc(names.join(', ')) : 'Pick its notables in the jewel dialog (click the socket)'}</div>`;
    }
    if (n.type === 'jewel') {
      const cj = (S().jewels || {})[n.socketId], it = (!cj || cj.kind === 'regular') && window.BuildPanel && BuildPanel.socketItem(n.socketId);
      html += `<div class="trem">${esc(it ? it.name : jewelSummary(cj))}</div>`;
    }
    const isT = (e.jewel.targets || []).includes(n.index);
    html += `<div class="tstate">${isT ? (n.type === 'jewel' && window.BuildPanel ? 'Target (click for its jewel)' : 'Target (click to remove)') : e.live && e.alloc.has(n.index) ? 'On path (click to target)' : 'Click to target'}</div>`;
    tip.innerHTML = html;
    tip.hidden = false;
    const rr = canvas.getBoundingClientRect();
    tip.style.left = Math.min(sx + 18, rr.width - tip.offsetWidth - 8) + 'px';
    tip.style.top = (sy + 18 + tip.offsetHeight > rr.height ? sy - tip.offsetHeight - 12 : sy + 18) + 'px';
  }

  // "What goes in this socket?" dialog
  let jewelDialogSocket = null;
  let jewelDialogPicked = () => [];
  const escHtml = x => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function openJewelDialog(socketId, fresh) {
    const data = T().data;
    const kinds = ClusterLib.allowedKinds(data, socketId);
    const cur = (S().jewels || {})[socketId];
    jewelDialogSocket = socketId;
    const sock = data.cluster.sockets[socketId];
    $('jwTitle').textContent = `What goes in this ${['small', 'medium', 'large'][sock.size]} jewel socket?`;
    const box = $('jwKinds');
    box.innerHTML = '';
    for (const k of kinds) {
      const lab = document.createElement('label');
      lab.innerHTML = `<input type="radio" name="jwKind" value="${k}"> ${k === 'regular' ? 'A regular jewel (no expansion)' : k[0].toUpperCase() + k.slice(1) + ' cluster jewel'}`;
      box.appendChild(lab);
    }
    const pick = cur && kinds.includes(cur.kind) ? cur.kind : kinds[kinds.length - 1];
    box.querySelector(`input[value="${pick}"]`).checked = true;
    let chosen = new Set();
    const N = data.cluster.notables || {};
    const fill = (k, from) => {
      if (k === 'regular') { $('jwNums').hidden = true; return; }
      $('jwNums').hidden = false;
      const L = ClusterLib.limits(data, k), D = ClusterLib.DEFAULTS[k];
      const src = from && from.kind === k ? from : D;
      Object.assign($('jwPassives'), { min: L.min, max: L.max, value: src.passives });
      Object.assign($('jwSockets'), { min: 0, max: L.maxSockets, value: src.sockets });
      Object.assign($('jwNotables'), { min: 0, max: L.maxNotables, value: src.notables });
      $('jwPassRange').textContent = `(${L.min}-${L.max})`;
      const sel = $('jwType');
      const KS = data.cluster.keystones || {};
      sel.innerHTML = '<option value="">Not set</option>' + ClusterLib.typesOf(data, k)
        .map(t => `<option value="${t.tag}">${escHtml(t.name)}</option>`).join('') +
        (k === 'small' ? '<optgroup label="Unique: adds a keystone">' + Object.keys(KS).sort()
          .map(n => `<option value="ks:${escHtml(n)}">${escHtml(n)}</option>`).join('') + '</optgroup>' : '');
      sel.value = src.keystone && KS[src.keystone] ? 'ks:' + src.keystone : src.skill && ClusterLib.typeOf(data, k, src.skill) ? src.skill : '';
      chosen = new Set((src.notableNames || []).filter(n => N[n]));
      $('jwNotableFilter').value = '';
      showType(); listNotables(); updateSmall();
    };
    const showType = () => {
      const v = $('jwType').value;
      const ks = v.startsWith('ks:') ? (data.cluster.keystones || {})[v.slice(3)] : null;
      for (const el of $('jwNums').querySelectorAll('label:not(:first-child), #jwSmall, .jwPick')) el.hidden = !!ks;
      const t = ClusterLib.typeOf(data, kindNow(), v);
      $('jwTypeStats').textContent = ks ? 'One keystone and nothing else: ' + ks.sd.join(' / ')
        : t ? 'Small passives: ' + t.sd.join(', ') : 'Small passives show as generic until you pick a type.';
      $('jwSave').disabled = ks ? false : $('jwSave').disabled;
    };
    const kindNow = () => box.querySelector('input:checked').value;
    // the type's notables first (others greyed, for legacy or odd items), chosen ones on top
    const listNotables = () => {
      const k = kindNow(), tag = $('jwType').value;
      if (tag.startsWith('ks:')) return;
      const pool = new Set(tag ? ClusterLib.notablesFor(data, k, tag) : []);
      const f = $('jwNotableFilter').value.trim().toLowerCase();
      const all = Object.keys(N).filter(n => !f || n.toLowerCase().includes(f) || N[n].sd.some(x => x.toLowerCase().includes(f)));
      const rank = n => chosen.has(n) ? 0 : pool.has(n) ? 1 : 2;
      const list = all.filter(n => chosen.has(n) || pool.has(n) || f || !tag).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      $('jwNotableList').innerHTML = list.map(n => `<label class="${tag && !pool.has(n) && !chosen.has(n) ? 'jwOff' : ''}"><input type="checkbox" value="${escHtml(n)}"${chosen.has(n) ? ' checked' : ''}>` +
        `<span>${escHtml(n)}<div class="jwStat">${escHtml(N[n].sd.join(' / '))}</div></span></label>`).join('') ||
        '<div class="muted small">No notables match.</div>';
      $('jwPickCount').textContent = `(${chosen.size} picked${tag ? '' : ', pick a type to narrow the list'})`;
    };
    $('jwNotableList').onchange = ev => {
      const name = ev.target.value;
      const max = +$('jwNotables').max;
      if (ev.target.checked) {
        if (chosen.size >= max) { ev.target.checked = false; toast(`A ${kindNow()} cluster has at most ${max} notables`); return; }
        chosen.add(name);
      } else chosen.delete(name);
      if (+$('jwNotables').value < chosen.size) $('jwNotables').value = chosen.size;
      listNotables(); updateSmall();
    };
    $('jwNotableFilter').oninput = listNotables;
    $('jwType').onchange = () => {
      // notables the new type can't roll are unticked
      const tag = $('jwType').value;
      if (tag && !tag.startsWith('ks:')) { const pool = new Set(ClusterLib.notablesFor(data, kindNow(), tag)); for (const n of [...chosen]) if (!pool.has(n)) chosen.delete(n); }
      showType(); listNotables(); updateSmall();
    };
    jewelDialogPicked = () => [...chosen];
    const updateSmall = () => {
      const p = +$('jwPassives').value, n = +$('jwNotables').value, k = +$('jwSockets').value;
      const small = p - n - k;
      $('jwSmall').textContent = n < chosen.size ? `You picked ${chosen.size} notables: raise Notables or untick some`
        : small >= 0 ? `${small} small passive${small === 1 ? '' : 's'}` : 'Too many notables and sockets for that many passives';
      $('jwSave').disabled = !$('jwType').value.startsWith('ks:') && (small < 0 || n < chosen.size);
    };
    box.onchange = () => fill(box.querySelector('input:checked').value, null);
    for (const id of ['jwPassives', 'jwNotables', 'jwSockets']) $(id).oninput = updateSmall;
    fill(pick, cur);
    $('jwRemove').hidden = !cur;
    $('jwDialog').dataset.fresh = fresh ? '1' : '';
    $('jwDialog').hidden = false;
  }
  function closeJewelDialog() { $('jwDialog').hidden = true; jewelDialogSocket = null; }
  $('jwCancel').onclick = closeJewelDialog;
  $('jwRemove').onclick = () => {
    if (jewelDialogSocket === null) return;
    pushHistory(); dropJewel(jewelDialogSocket); save(); closeJewelDialog(); recompute();
  };
  $('jwSave').onclick = () => {
    const socketId = jewelDialogSocket;
    if (socketId === null) return;
    const data = T().data;
    const kind = $('jwKinds').querySelector('input:checked').value;
    const st = S();
    st.jewels = st.jewels || {};
    const prev = st.jewels[socketId];
    pushHistory();
    if (kind === 'regular') { dropJewel(socketId); st.jewels[socketId] = { kind: 'regular' }; }
    else {
      const next = ClusterLib.normalise(data, { kind, passives: +$('jwPassives').value, notables: +$('jwNotables').value, sockets: +$('jwSockets').value,
        skill: $('jwType').value && !$('jwType').value.startsWith('ks:') ? $('jwType').value : undefined,
        keystone: $('jwType').value.startsWith('ks:') ? $('jwType').value.slice(3) : undefined, notableNames: jewelDialogPicked() });
      if (!next.skill) delete next.skill;
      if (!next.notableNames || !next.notableNames.length) delete next.notableNames;
      const same = prev && prev.kind === next.kind && prev.passives === next.passives && prev.notables === next.notables && prev.sockets === next.sockets && !prev.keystone === !next.keystone;
      if (same) next.targets = prev.targets || [];
      else {
        // new layout: nested jewels no longer fit, start with the notables as targets
        dropJewel(socketId);
        const lay = ClusterLib.expandAll(data, Object.assign({}, st.jewels, { [socketId]: next }));
        const mine = lay.all.find(x => x.socketId === socketId);
        next.targets = mine ? mine.nodes.filter(n => n.type === 'notable').map(n => n.index) : [];
        if (!next.targets.length && mine && mine.nodes.length) next.targets = [mine.nodes[mine.nodes.length - 1].index];
      }
      if (prev && prev.label && same) next.label = prev.label;
      st.jewels[socketId] = next;
    }
    // the socket itself has to be on the path
    const sock = data.cluster.sockets[socketId];
    if (sock.parent === undefined && !st.targets.includes(socketId)) st.targets.push(socketId);
    save(); closeJewelDialog(); recompute();
    if (kind === 'regular') openJewelBox(socketId);
  };
  function ring(x, y, r, color, w) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
  }
  function frame() {
    if (dirty) { dirty = false; draw(); placeJewelBox(); placeChoiceBox(); }
    requestAnimationFrame(frame);
  }

  // ---------- solving ----------
  function rootIndex() {
    return TreeGraph.startIndexFor(T().data, S().classIndex);
  }

  let worker = null;
  let solveId = 0;
  try {
    // The single-file HTML build embeds the worker source instead of loading worker.js.
    worker = window.WORKER_SOURCE
      ? new Worker(URL.createObjectURL(new Blob([window.WORKER_SOURCE], { type: 'text/javascript' })))
      : new Worker('core/worker.js');
    for (const kind of KINDS) worker.postMessage({ type: 'data', kind, data: DATA[kind] });
    worker.onmessage = e => {
      if (e.data.id === solveId) applyResult(e.data.res);
      else if (altSolve && e.data.id === altSolve.id) altSolve.done(e.data.res);
    };
    worker.onerror = () => { worker = null; recompute(); };
  } catch (e) { worker = null; }

  function recompute() {
    updateCopyLabel();
    applyOverrides();
    const st = S();
    const root = rootIndex();
    refreshClusters();
    // a socket whose cluster jewel has targets must be on the path
    // st.fixed: an imported tree kept as it was (every node required)
    const targets = [...new Set([...st.targets, ...(st.fixed || []), ...clusters.list.filter(e => e.need).map(e => e.socketId)])]
      .map(idxOf).filter(i => i !== undefined && !isAsc(T().data.nodes[i]));
    solveAscendancies();
    const avoid = st.avoid.map(idxOf).filter(i => i !== undefined);
    // passives an ascendancy hasn't unlocked can't be walked through
    T().data.nodes.forEach((n, i) => { if (n.uc && st.ascendancy !== n.uc.a) avoid.push(i); });
    solveId++;
    $('solverStatus').textContent = 'Finding the cheapest path...';
    if (worker) {
      worker.postMessage({ type: 'solve', id: solveId, kind: state.kind, root, targets, avoid });
    } else {
      const t0 = performance.now();
      const graph = TreeGraph.buildGraph(T().data, { root, avoid });
      const res = SteinerSolver.solve(graph, root, targets);
      res.ms = Math.round(performance.now() - t0);
      applyResult(res);
    }
  }

  function applyResult(res) {
    result = res;
    weaponSets();
    allocated = new Set(res.nodes);
    for (const i of ascAllocated) allocated.add(i);
    refreshClusters();
    const key = (a, b) => Math.min(a, b) * 100000 + Math.max(a, b);
    allocatedEdges = new Set();
    for (const [a, b] of res.edges) {
      const k = key(a, b);
      if (T().edgeKeys.has(k)) { allocatedEdges.add(k); continue; }
      // a gateway hop: light up the gateway link and the partner's edge
      for (const [g, v] of [[a, b], [b, a]]) {
        const partner = T().gatePartner.get(g);
        if (partner !== undefined && T().edgeKeys.has(key(partner, v))) {
          allocatedEdges.add(key(g, partner));
          allocatedEdges.add(key(partner, v));
        }
      }
    }
    renderPanel();
    dirty = true;
    sendOverlayPlan();
    if (window.BuildPanel) BuildPanel.update();
    if (pendingImport) {
      const p = pendingImport;
      pendingImport = null;
      const from = p.pob ? `the Path of Building build${p.pob.title ? ' "' + p.pob.title + '"' : ''}` : 'the link';
      const skippedWhat = 'unknown nodes';
      const orig = res.cost + clusterCost();
      toast(`Imported ${from} as it is: ${orig} points` +
        (p.clusters ? ` (${clusterCost()} in ${p.clusters} cluster jewel${p.clusters > 1 ? 's' : ''})` : '') +
        (p.skipped > 0 ? `. ${p.skipped} ${skippedWhat} skipped.` : '.') +
        (p.pob && p.pob.specCount > 1 ? ` Used its active tree (${p.pob.specCount} in the build).` : '') +
        ' Checking for a cheaper way to link it…', 6000);
      findAlternative(orig, p.altJewels);
    }
  }

  // ---------- after an import: is there a cheaper way to link it? ----------
  // Solves the same build with only its notables, keystones, jewel sockets,
  // masteries, dead ends and all its cluster jewel nodes as targets (the import itself stays as it is), and
  // offers the result if it needs fewer points.
  let altSolve = null;
  let altOffer = null;   // { saved, original: {...state of the tree}, alternative: {...} }
  function findAlternative(origCost, altJewels) {
    const st = S();
    const kind = state.kind;
    const root = rootIndex();
    const data = T().data;
    const jewels = altJewels || st.jewels || {};
    const exp = kind === 'passive' && data.cluster ? ClusterLib.allocate(ClusterLib.expandAll(data, jewels)) : NO_CLUSTERS;
    const ids = [...new Set([...st.targets, ...exp.list.filter(e => e.need).map(e => e.socketId)])];
    const targets = ids.map(idxOf).filter(i => i !== undefined && !isAsc(data.nodes[i]));
    const avoid = st.avoid.map(idxOf).filter(i => i !== undefined);
    const done = res => {
      altSolve = null;
      if (state.kind !== kind || !S().fixed) return;   // the user moved on
      const altCost = res.cost + exp.list.reduce((a, e) => a + e.cost, 0);
      const saved = origCost - altCost;
      if (saved <= 0) { toast(`The imported tree is already as cheap as it gets (${origCost} points).`, 5000); return; }
      altOffer = { saved, origCost, altCost, kind, original: JSON.stringify(S()), origNodes: new Set(result.nodes),
        alternative: JSON.stringify(Object.assign({}, S(), { fixed: undefined, jewels })) };
      showAltBanner('offer');
    };
    const id = 'alt-' + (++solveId);
    solveId++;   // keep the main solve ids distinct
    altSolve = { id, done };
    if (worker) worker.postMessage({ type: 'solve', id, kind, root, targets, avoid });
    else {
      const graph = TreeGraph.buildGraph(data, { root, avoid });
      setTimeout(() => done(SteinerSolver.solve(graph, root, targets)), 0);
    }
  }
  function showAltBanner(mode) {
    const b = $('altBanner');
    if (!altOffer || mode === 'hide') { b.hidden = true; return; }
    const o = altOffer;
    if (mode === 'offer') {
      $('altText').textContent = `The notables, keystones and jewel sockets in this tree can be linked with ${o.saved} fewer passive point${o.saved === 1 ? '' : 's'} (${o.altCost} instead of ${o.origCost}). Would you like to see the alternative?`;
      $('altShow').hidden = false; $('altKeep').hidden = false; $('altAccept').hidden = true; $('altBack').hidden = true;
    } else {
      $('altText').textContent = `Showing the alternative: ${o.altCost} points, ${o.saved} fewer than the import. Red rings are nodes it drops, green rings are nodes it adds. Keep it, or go back to the tree as imported?`;
      $('altShow').hidden = true; $('altKeep').hidden = true; $('altAccept').hidden = false; $('altBack').hidden = false;
    }
    b.hidden = false;
  }
  function useTree(o, json) {
    state[o.kind] = JSON.parse(json);
    if (state.kind !== o.kind) { state.kind = o.kind; fit(); }
    save(); recompute();
  }
  $('altShow').onclick = () => { if (altOffer) { altOffer.preview = true; useTree(altOffer, altOffer.alternative); showAltBanner('preview'); } };
  $('altBack').onclick = () => { if (altOffer) { altOffer.preview = false; useTree(altOffer, altOffer.original); showAltBanner('offer'); } };
  $('altAccept').onclick = () => {
    const o = altOffer; if (!o) return;
    altOffer = null; showAltBanner('hide');
    history.push(o.original ? JSON.stringify(Object.assign({}, state, { [o.kind]: JSON.parse(o.original) })) : JSON.stringify(state));
    useTree(o, o.alternative); toast(`Using the cheaper tree: ${o.saved} points saved`);
  };
  $('altKeep').onclick = () => { const o = altOffer; if (!o) return; altOffer = null; showAltBanner('hide'); useTree(o, o.original); toast('Keeping the tree as imported'); };

  // ---------- in-game overlay (desktop app only) ----------
  const overlay = window.overlayApi || null;
  let overlayStatus = { visible: false, taken: { passive: [], atlas: [] } };
  function sendOverlayPlan() {
    if (!overlay) return;
    const data = T().data;
    const st = S();
    const steps = PlanSteps.buildSteps(data, result, rootIndex(), st.targets.filter(id => { const i = idxOf(id); return i !== undefined && !isAsc(data.nodes[i]); }), st.choices);
    // cluster jewel nodes: their steps follow the step that reaches the socket
    const extra = [], clusterEdges = [];
    for (const e of clusters.list) {
      if (!e.live || !e.need) continue;
      const at = steps.findIndex(s => s.nodes.includes(e.socketId));
      steps.splice(at < 0 ? steps.length : at + 1, 0, ...ClusterLib.stepsOf(e, e.socketId));
    }
    for (const e of clusters.all) {
      if (!e.live || !e.need) continue;
      for (const n of e.nodes) if (e.alloc.has(n.index)) extra.push({ id: n.id, x: n.x, y: n.y, type: n.type, name: n.name });
      const sock = e.parentNode ? e.parentNode.id : e.socketId;
      if (e.alloc.has(e.nodes[0].index)) clusterEdges.push({ a: sock, b: e.nodes[0].id });
      for (const [a, b] of ClusterLib.edgesOf(e)) {
        if (e.alloc.has(a.index) && e.alloc.has(b.index)) clusterEdges.push({ a: a.id, b: b.id, arc: ClusterLib.arcOf(e, a, b) });
      }
    }
    overlay.sendPlan({
      kind: state.kind, total: result.cost + clusterCost(), steps, extra, clusterEdges,
      root: data.nodes[rootIndex()].id,
      edges: result.edges.map(([a, b]) => [data.nodes[a].id, data.nodes[b].id]),
      className: F('classes') ? data.classes[st.classIndex] : '',
    });
    plannedStepIds = steps.map(x => x.id);
    renderOverlayStatus();
  }
  let plannedStepIds = [];
  const keyLabel = k => (k ? k.replace('CommandOrControl', 'Ctrl') : 'unbound');
  const escH = x => String(x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function renderOverlayStatus() {
    if (!overlay) return;
    const taken = new Set((overlayStatus.taken || {})[state.kind] || []);
    const done = plannedStepIds.filter(id => taken.has(id)).length;
    $('overlayProgress').textContent = plannedStepIds.length ? `${done}/${plannedStepIds.length} steps done` : '';
  }
  // Online version: the Windows app is stored with the page as ~30 MB
  // assets (listed in win/manifest.json); they're joined into one zip here.
  if (!overlay && window.DOWNLOAD_URL) {
    // hosted site: a plain link to the latest release
    $('winSection').hidden = false;
    $('winDownload').onclick = () => { location.href = window.DOWNLOAD_URL; };
    $('winStatus').textContent = 'Latest Windows build (zip, about 140 MB).';
  } else if (!overlay) {
    fetch('win/manifest.json').then(r => r.ok ? r.json() : null).then(m => {
      if (!m || !m.parts) return;
      $('winSection').hidden = false;
      $('winStatus').textContent = `${m.name} · ${Math.round(m.size / 1048576)} MB`;
      $('winDownload').onclick = async () => {
        const btn = $('winDownload');
        btn.disabled = true;
        try {
          const blobs = [];
          let got = 0;
          for (let k = 0; k < m.parts.length; k++) {
            $('winStatus').textContent = `Downloading part ${k + 1} of ${m.parts.length} (${Math.round(got / m.size * 100)}%)…`;
            const r = await fetch(m.parts[k]);
            if (!r.ok) throw new Error('part ' + (k + 1) + ' answered ' + r.status);
            // each part is stored inside a one-file zip (no compression):
            // skip its 30-byte header, file name and extra field
            const buf = await r.arrayBuffer();
            const dv = new DataView(buf);
            if (dv.getUint32(0, true) !== 0x04034b50) throw new Error('part ' + (k + 1) + ' is not a zip');
            const size = dv.getUint32(18, true), start = 30 + dv.getUint16(26, true) + dv.getUint16(28, true);
            const b = new Blob([buf.slice(start, start + size)]);
            got += b.size; blobs.push(b);
          }
          const zip = new Blob(blobs, { type: 'application/zip' });
          if (zip.size !== m.size) throw new Error('size mismatch');
          const a = document.createElement('a');
          a.href = URL.createObjectURL(zip); a.download = m.name;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 60000);
          $('winStatus').textContent = `Saved ${m.name}. Unzip it and run "Path of Planning.exe".`;
        } catch (e) {
          $('winStatus').textContent = `Download failed (${e.message}). Try again in a moment.`;
        }
        btn.disabled = false;
      };
    }).catch(() => {});
  }
  if (overlay) {
    $('overlaySection').hidden = false;
    const sendModes = () => overlay.setModes({ list: $('ovList').checked, tree: $('ovTree').checked, follow: $('ovFollow').checked, correct: $('ovCorrect').checked, exclude: $('ovExclude').checked, autotick: $('ovAutotick').checked });
    $('ovList').onchange = sendModes;
    $('ovTree').onchange = sendModes;
    $('ovFollow').onchange = sendModes;
    $('ovCorrect').onchange = sendModes;
    $('ovExclude').onchange = sendModes;
    $('ovAutotick').onchange = sendModes;
    $('overlaySaveShot').onclick = async () => {
      const r = await overlay.saveCapture();
      $('saveShotMsg').textContent = r.ok ? `Saved ${r.file}` : r.reason;
    };
    $('overlayReset').onclick = () => overlay.reset(state.kind);
    const takeStatus = st => {
      overlayStatus = st;
      if (st.modes) { $('ovList').checked = !!st.modes.list; $('ovTree').checked = !!st.modes.tree; $('ovFollow').checked = st.modes.follow !== false; $('ovCorrect').checked = st.modes.correct !== false; $('ovExclude').checked = st.modes.exclude !== false; $('ovAutotick').checked = st.modes.autotick !== false; }
      $('ovExcludeRow').hidden = !st.excludeSupported;
      $('hookWarn').hidden = st.hookOk !== false;
      $('hookWarn').textContent = st.hookOk === false ? `Mouse following is unavailable on this PC; use ${keyLabel((st.hotkeys || {}).snap)} after panning.` : '';
      renderHotkeyLegend();
      renderOverlayStatus();
      const zi = (st.zoomInfo || {})[state.kind];
      $('zoomInfo').textContent = zi && zi.n
        ? `Zoom step (${state.kind}): ×${zi.ratio.toFixed(3)} per scroll step, ` + (zi.manual ? 'calibrated by hand (snapping off: mouse maths only)' : `measured ${zi.n} time${zi.n > 1 ? 's' : ''}`) + (zi.far ? '; zoomed-out view saved.' : '.')
        : `Zoom step (${state.kind}) not calibrated: snapping is used. Calibrate zoom (${keyLabel((st.hotkeys || {}).calibrate)}) switches to mouse maths only.`;
    };
    $('overlayCalibrate').onclick = () => overlay.calibrate();
    $('overlayForget').onclick = () => overlay.forgetCalibration();
    // ---------- hotkeys: legend and settings ----------
    function renderHotkeyLegend() {
      const st = overlayStatus, info = st.hotkeyInfo || [], failed = new Set(st.hotkeyFailed || []);
      $('hotkeyLegend').innerHTML = info.map(([k, label]) =>
        `<li class="${failed.has(k) ? 'bad' : ''}" title="${failed.has(k) ? 'Another program already uses these keys' : ''}"><span>${escH(label)}</span><b>${escH(keyLabel((st.hotkeys || {})[k]))}${failed.has(k) ? ' (taken)' : ''}</b></li>`).join('');
    }
    let draft = null, recording = null;
    function codeToKey(code, key) {
      if (/^Key[A-Z]$/.test(code)) return code.slice(3);
      if (/^Digit[0-9]$/.test(code)) return code.slice(5);
      if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
      if (/^Numpad[0-9]$/.test(code)) return 'num' + code.slice(6);
      const map = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Space: 'Space', Tab: 'Tab',
        Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete',
        Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
        Quote: "'", Comma: ',', Period: '.', Slash: '/', NumpadAdd: 'numadd', NumpadSubtract: 'numsub',
        NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec', Pause: 'Pause', ScrollLock: 'Scrolllock' };
      return map[code] || null;
    }
    function renderHotkeyTable() {
      const info = overlayStatus.hotkeyInfo || [];
      const counts = {};
      for (const [k] of info) if (draft[k]) counts[draft[k]] = (counts[draft[k]] || 0) + 1;
      const failed = new Set(overlayStatus.hotkeyFailed || []);
      $('hkTable').innerHTML = info.map(([k, label]) => {
        const clash = draft[k] && counts[draft[k]] > 1;
        const taken = !clash && failed.has(k) && draft[k] === (overlayStatus.hotkeys || {})[k];
        return `<tr class="${clash ? 'conflict' : ''}"><td>${escH(label)}${clash ? '<span class="note">Same keys as another action</span>' : ''}` +
          `${taken ? '<span class="note">Another program already uses these keys</span>' : ''}</td>` +
          `<td><button class="key${recording === k ? ' recording' : ''}" data-k="${k}">${recording === k ? 'Press keys…' : escH(keyLabel(draft[k]))}</button></td></tr>`;
      }).join('');
      for (const b of $('hkTable').querySelectorAll('button.key')) b.onclick = () => { recording = b.dataset.k; overlay.pauseHotkeys(true); $('hkMsg').textContent = ''; renderHotkeyTable(); };
      const clashes = Object.values(counts).some(n => n > 1);
      $('hkSave').disabled = clashes;
      if (clashes) { $('hkMsg').className = 'small err'; $('hkMsg').textContent = 'Two actions use the same keys. Change one of them to save.'; }
    }
    function stopRecording() { if (recording) { recording = null; overlay.pauseHotkeys(false); } }
    function closeHotkeys() { stopRecording(); $('hkDialog').hidden = true; draft = null; }
    window.addEventListener('keydown', e => {
      if (!draft || !recording) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { stopRecording(); renderHotkeyTable(); return; }
      if (e.key === 'Backspace') { draft[recording] = ''; stopRecording(); renderHotkeyTable(); return; }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;   // wait for the main key
      const key = codeToKey(e.code, e.key);
      if (!key) { $('hkMsg').className = 'small err'; $('hkMsg').textContent = `That key can't be used as a hotkey.`; return; }
      const mods = [e.ctrlKey && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
      if (!mods.length && !/^F\d+$/.test(key)) { $('hkMsg').className = 'small err'; $('hkMsg').textContent = 'Add Ctrl, Alt or Shift (or use an F key), so the game still gets that key.'; return; }
      draft[recording] = [...mods, key].join('+');
      $('hkMsg').textContent = '';
      stopRecording();
      renderHotkeyTable();
    }, true);
    $('hotkeySettings').onclick = () => { draft = { ...(overlayStatus.hotkeys || {}) }; $('hkMsg').textContent = ''; $('hkDialog').hidden = false; renderHotkeyTable(); };
    $('hkCancel').onclick = closeHotkeys;
    $('hkReset').onclick = () => { stopRecording(); draft = { ...(overlayStatus.defaultHotkeys || {}) }; $('hkMsg').textContent = ''; renderHotkeyTable(); };
    $('hkSave').onclick = async () => {
      stopRecording();
      const r = await overlay.setHotkeys(draft);
      if (!r.ok) { $('hkMsg').className = 'small err'; $('hkMsg').textContent = r.reason; return; }
      overlayStatus = await overlay.status();
      if (r.failed && r.failed.length) {
        const names = (overlayStatus.hotkeyInfo || []).filter(([k]) => r.failed.includes(k)).map(([, l]) => l);
        $('hkMsg').className = 'small err';
        $('hkMsg').textContent = `Saved, but another program already uses the keys for: ${names.join(', ')}. Pick different keys for those.`;
        draft = { ...overlayStatus.hotkeys };
        renderHotkeyTable(); renderHotkeyLegend();
        return;
      }
      renderHotkeyLegend();
      closeHotkeys();
      toast('Hotkeys saved', 2000);
    };
    overlay.onStatus(takeStatus);
    overlay.status().then(takeStatus).catch(e => console.error('status', e));
  }

  // ---------- panel ----------
  function nodeColor(n) { return TYPE_COLOR[n.type]; }

  const isInside = (x, e) => { for (let p = x.parentNode && clusters.all.find(y => y.nodes.includes(x.parentNode)); p; p = p.parentNode && clusters.all.find(y => y.nodes.includes(p.parentNode))) if (p === e) return true; return false; };
  function renderPanel() {
    const { data } = T();
    const st = S();
    const game = Games.gameOf(state.kind), pending = Games.GAMES[game].pending || {};
    $('gamePoe1').classList.toggle('active', game === 'poe1');
    $('gamePoe2').classList.toggle('active', game === 'poe2');
    $('gamePoe2').hidden = !DATA.poe2;
    $('tabPassive').classList.toggle('active', state.kind !== 'atlas');
    $('tabAtlas').classList.toggle('active', state.kind === 'atlas');
    $('tabAtlas').classList.toggle('pending', !!pending.atlas);
    $('tabAtlas').title = pending.atlas || '';
    $('version').textContent = Games.TREES[state.kind].versionText(data.version);
    $('classRow').hidden = !F('classes');
    $('wipeAll').hidden = !F('classes');
    $('attrRow').hidden = !F('attributes');
    $('wsetRow').hidden = !F('weaponSets');

    // PoE2: weapon set nodes come from their own points; some ascendancy nodes grant points
    let inSet = [0, 0, 0];
    for (const v of wsetOf.values()) inSet[v]++;
    const granted = [...allocated].reduce((t, i) => t + (data.nodes[i].gp || 0), 0);
    const used = result.cost + clusterCost() - inSet[1] - inSet[2];
    const total = data.points + granted;
    if (F('weaponSets')) {
      const sp = data.weaponSetPoints;
      $('wsetPoints').innerHTML = [1, 2].map(k => `<span class="${inSet[k] > sp ? 'over' : ''}" style="color:${WSET_COLOR[k]}">${WSET_NAME[k]}: ${inSet[k]} / ${sp}</span>`).join(' &middot; ');
      for (const k of [0, 1, 2]) $('wsetMode' + k).classList.toggle('active', wsetMode === k);
    }
    if (F('attributes')) {
      $('attrDefault').value = attrDefault();
      const counts = { str: 0, dex: 0, int: 0 };
      for (const i of allocated) { const n = data.nodes[i]; if (n.attr) counts[attrOf(n)]++; }
      $('attrCount').textContent = Object.values(counts).some(Boolean) ? Object.entries(counts).filter(([, v]) => v).map(([k, v]) => `${v} ${ATTRS[k]}`).join(', ') : '';
    }
    $('pointsUsed').textContent = used;
    $('pointsTotal').textContent = total;
    const over = used > total;
    $('pointsUsed').parentElement.classList.toggle('over', over);
    $('pointsBar').classList.toggle('over', over);
    $('pointsBar').style.width = Math.min(100, used / total * 100) + '%';
    const hasAsc = F('classes') && (st.ascendancy || st.bloodline);
    $('ascPoints').hidden = !hasAsc;
    if (hasAsc) {
      $('ascPoints').textContent = `Ascendancy: ${ascPoints} / ${ASC_POINTS} points` + (st.bloodline ? ' (Bloodline nodes share them)' : '') + (granted ? ` · +${granted} passive point${granted > 1 ? 's' : ''} from it` : '');
      $('ascPoints').classList.toggle('over', ascPoints > ASC_POINTS);
    }
    const tc = st.targets.length;
    $('solverStatus').textContent = st.fixed && st.fixed.length ? `Imported tree kept as it is (${st.fixed.length} nodes). Click one of its nodes to drop it.`
      : tc === 0 ? 'Click nodes on the tree to add targets.'
      : (result.exact ? `Proven minimum for these targets` : `Best path found (heuristic search, ${tc} targets)`) +
        ` · ${result.ms ?? 0} ms` + (over ? ` · ${used - total} over budget` : '');

    // targets
    const list = $('targetList');
    list.innerHTML = '';
    $('targetCount').textContent = tc ? `(${tc} target${tc === 1 ? '' : 's'})` : '';
    // the nodes are on the tree already: only the ones with a choice to make
    // (masteries) are listed here, above the summed-up stats
    const withChoice = [...new Set([...st.targets, ...[...allocated].map(i => data.nodes[i].id)])];
    for (const id of withChoice) {
      const i = idxOf(id);
      if (i === undefined) continue;
      const n = data.nodes[i];
      if (!n.choices) continue;
      const li = document.createElement('li');
      li.innerHTML = `<span class="dot"></span><span class="name"></span><button class="x" title="Remove">&times;</button>`;
      li.querySelector('.dot').style.background = nodeColor(n);
      li.querySelector('.name').textContent = n.name || '(unnamed)';
      li.querySelector('.name').title = n.s.join('\n');
      if (st.targets.includes(id)) li.querySelector('.x').onclick = ev => { ev.stopPropagation(); toggleTarget(i); };
      else li.querySelector('.x').remove();
      li.onclick = () => centerOn(i, 0.2);
      li.onmouseenter = () => { hover = i; dirty = true; };
      li.onmouseleave = () => { hover = -1; dirty = true; };
      if (n.choices) {
        const sel = document.createElement('select');
        sel.innerHTML = `<option value="">Choose ${n.type === 'mastery' ? 'mastery effect' : 'option'}...</option>`;
        for (const c of n.choices) {
          const o = document.createElement('option');
          o.value = c.id; o.textContent = c.s.join(' ').replace(/\n/g, ' ');
          if (String(st.choices[id]) === String(c.id)) o.selected = true;
          sel.appendChild(o);
        }
        sel.onclick = ev => ev.stopPropagation();
        sel.onchange = () => {
          pushHistory();
          if (sel.value) st.choices[id] = Number(sel.value); else delete st.choices[id];
          save(); renderStats();
        };
        li.appendChild(sel);
      }
      list.appendChild(li);
    }
    const un = result.unreachable || [];
    $('unreachable').hidden = !un.length;
    $('unreachable').textContent = un.length ? `Can't reach: ${un.map(i => data.nodes[i].name).join(', ')} (blocked by avoided nodes).` : '';

    // cluster jewel sockets with something chosen
    const jw = F('clusters') ? (S().jewels || {}) : {};
    const outerIds = Object.keys(jw).map(Number).filter(id => idxOf(id) !== undefined);
    $('clusterSection').hidden = !outerIds.length;
    $('clusterCount').textContent = outerIds.length ? `(${clusterCost()} points)` : '';
    const ul = $('clusterList');
    ul.innerHTML = '';
    for (const id of outerIds) {
      const i = idxOf(id);
      const e = clusters.list.find(x => x.socketId === id);
      const li = document.createElement('li');
      li.innerHTML = `<span class="dot" style="background:#9fd17a"></span><span class="name"></span><span class="muted"></span><button class="x" title="Edit">&#9998;</button><button class="x" title="Remove">&times;</button>`;
      li.querySelector('.name').textContent = jewelSummary(jw[id]);
      const nested = e ? clusters.all.filter(x => x !== e && x.live !== undefined && isInside(x, e)).map(x => jewelSummary(x.jewel)) : [];
      li.querySelector('.name').title = [jewelSummary(jw[id]), ...nested.map(t => 'Inside: ' + t)].join('\n');
      li.querySelector('.muted').textContent = e ? (e.live ? ` ${e.cost} pts` : ' socket not on path') : '';
      const [edit, del] = li.querySelectorAll('.x');
      edit.onclick = ev => { ev.stopPropagation(); openJewelDialog(id, false); };
      del.onclick = ev => { ev.stopPropagation(); pushHistory(); dropJewel(id); save(); recompute(); };
      li.onclick = () => centerOn(i, 0.12);
      ul.appendChild(li);
    }

    // avoid
    const al = $('avoidList');
    al.innerHTML = '';
    $('avoidCount').textContent = st.avoid.length ? `(${st.avoid.length})` : '';
    for (const id of st.avoid) {
      const i = idxOf(id);
      if (i === undefined) continue;
      const n = data.nodes[i];
      const li = document.createElement('li');
      li.innerHTML = `<span class="dot" style="background:#e5534b"></span><span class="name"></span><button class="x" title="Remove">&times;</button>`;
      li.querySelector('.name').textContent = n.name || '(unnamed)';
      li.querySelector('.x').onclick = ev => { ev.stopPropagation(); toggleAvoid(i); };
      li.onclick = () => centerOn(i, 0.2);
      al.appendChild(li);
    }
    renderMechanics();
    renderStats();
  }

  function renderMechanics() {
    $('mechSection').hidden = state.kind !== 'atlas';
    if (state.kind !== 'atlas') return;
    const { data } = T();
    const st = S();
    st.highlight = st.highlight || [];
    const total = new Array(mechanics.length).fill(0);
    const taken = new Array(mechanics.length).fill(0);
    data.nodes.forEach((n, i) => {
      if (n.m === undefined || n.type === 'label') return;
      total[n.m]++;
      if (allocated.has(i)) taken[n.m]++;
    });
    const ul = $('mechList');
    ul.innerHTML = '';
    mechanics.forEach((name, m) => {
      const li = document.createElement('li');
      const on = st.highlight.includes(m);
      li.className = on ? 'on' : '';
      li.innerHTML = `<span class="check"></span><span class="icon"></span><span class="name"></span><span class="count muted"></span>`;
      li.querySelector('.check').style.borderColor = mechColor(m);
      if (on) li.querySelector('.check').style.background = mechColor(m);
      li.querySelector('.icon').setAttribute('style', mechIconStyle(m, 20));
      li.querySelector('.name').textContent = name;
      li.querySelector('.count').textContent = `${taken[m]}/${total[m]}`;
      li.title = 'Highlight ' + name + ' on the tree';
      li.onclick = () => setGroups(st.highlight.includes(m) ? st.highlight.filter(x => x !== m) : [...st.highlight, m]);
      ul.appendChild(li);
    });
    $('mechCount').textContent = st.highlight.length ? `(${st.highlight.length} on)` : '';
    $('mechAuto').checked = !!st.autoSelect;
  }

  // The nodes "Add to selection" picks for a group: every allocatable node in it.
  function groupPicks(m) {
    return DATA.atlas.nodes.filter(n => n.m === m && n.type !== 'label' && n.type !== 'start').map(n => n.id);
  }
  // Changes which groups are highlighted. With "Add to selection" on, groups
  // turned on add their picks to the targets and groups turned off remove them.
  function setGroups(next) {
    const st = S();
    const before = new Set(st.highlight || []);
    const after = new Set(next);
    if (st.autoSelect) {
      pushHistory();
      for (const m of after) if (!before.has(m)) {
        for (const id of groupPicks(m)) if (!st.targets.includes(id) && !st.avoid.includes(id)) st.targets.push(id);
      }
      for (const m of before) if (!after.has(m)) {
        const drop = new Set(groupPicks(m));
        st.targets = st.targets.filter(id => !drop.has(id));
      }
    }
    st.highlight = [...after];
    save();
    renderMechanics();
    dirty = true;
    if (st.autoSelect) recompute();
  }

  // Sums stat lines that only differ by their numbers, e.g. "10% increased Life" x3 -> "30% increased Life".
  function renderStats() {
    const { data } = T();
    const st = S();
    const groups = new Map();
    const add = line => {
      const nums = [];
      const key = line.replace(/\d+(\.\d+)?/g, m => { nums.push(Number(m)); return '#'; });
      const g = groups.get(key);
      if (g && g.nums.length === nums.length) { g.nums = g.nums.map((v, k) => v + nums[k]); g.count++; }
      else groups.set(key, { nums, count: 1 });
    };
    const root = rootIndex();
    const keystones = [];
    const addAll = lines => { for (const s of lines || []) for (const l of String(s).split('\n')) if (l.trim()) add(l.trim()); };
    let open = 0;   // masteries allocated without a chosen effect
    for (const i of allocated) {
      if (i === root) continue;
      const n = data.nodes[i];
      if (n.type === 'keystone') { keystones.push(n); continue; }
      addAll(nodeStats(n));
      if (n.choices) {
        const c = st.choices[n.id] !== undefined && n.choices.find(c => c.id === st.choices[n.id]);
        if (c) addAll(c.s); else if (n.type === 'mastery') open++;
      }
    }
    // cluster jewel nodes with known stats (typed jewels, named notables)
    for (const e of clusters.all) {
      if (!e.live) continue;
      for (const n of e.nodes) if (e.alloc.has(n.index) && n.sd) { if (n.type === 'keystone') keystones.push({ name: n.name, s: n.sd }); else addAll(n.sd); }
    }
    const fmt = v => Number.isInteger(v) ? v : +v.toFixed(2);
    const items = [...groups.entries()].map(([key, g]) => {
      let k = 0;
      const text = key.replace(/#/g, () => fmt(g.nums[k++]));
      return { key, text: g.nums.length ? text : (g.count > 1 ? `${text} (x${g.count})` : text), count: g.count };
    }).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
    const ul = $('statList');
    ul.innerHTML = '';
    if (!items.length && !keystones.length) { ul.innerHTML = '<li class="muted">Click nodes on the tree to add targets. Their stats add up here.</li>'; return; }
    const pick = (li, key) => {
      li.classList.add('pickable');
      if (key === statKey) li.classList.add('sel');
      li.onclick = () => { statKey = statKey === key ? null : key; dirty = true; renderStats(); };
      if (key === statKey) {
        const h = statHits();
        const all = h.tree.length + h.cl.length;
        const taken = h.tree.filter(([i, nc]) => allocated.has(i) && !nc).length + h.cl.filter(([e, n]) => e.live && e.alloc.has(n.index)).length;
        const info = document.createElement('div');
        info.className = 'statInfo';
        info.textContent = `${taken} on your path (solid rings), ${all - taken} more on the tree (dashed). Click again to hide.`;
        li.appendChild(info);
      }
    };
    for (const n of keystones) {
      const li = document.createElement('li');
      li.className = 'keystone';
      li.textContent = n.name;
      li.title = (n.s || []).join('\n');
      pick(li, 'ks:' + n.name);
      ul.appendChild(li);
    }
    for (const it of items) {
      const li = document.createElement('li');
      li.textContent = it.text;
      li.title = 'Click to ring every passive that gives this';
      pick(li, it.key);
      ul.appendChild(li);
    }
    if (open) { const li = document.createElement('li'); li.className = 'muted'; li.textContent = `${open} mastery effect${open === 1 ? '' : 's'} not chosen yet (pick above)`; ul.appendChild(li); }
  }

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
      if (!sock || !allocated.has(si)) continue;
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
        if (gvSeed && allocated.has(i) && !n.asc && (n.type === 'normal' || n.type === 'notable') && n.x !== undefined && Math.hypot(n.x - sock.x, n.y - sock.y) <= r) {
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
        const on = allocated.has(i);
        if (ks && on && n.type === 'keystone') fx.swap.set(i, { name: ks.name, s: ks.sd, why: n.name });
        if (n.type !== 'normal' || !n.s || !n.s.length) return;
        if (dropAlloc && on) fx.drop.add(i);
        if (ui && !on) fx.add.push(n);
      });
    }
    return fx;
  }
  function treeLines(anoints, radiusJewels) {
    if (state.kind !== 'passive') return [];
    const data = T().data, st = S(), root = rootIndex();
    const out = [];
    const taken = new Set();
    const fx = radiusEffects(data, radiusJewels);
    for (const n of fx.add) for (const l of n.s) out.push({ line: l, src: n.name + ' (from jewel radius)' });
    for (const x of fx.notes) out.push(x);
    for (const i of allocated) {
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
    for (const e of clusters.all) {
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
    if (state.kind !== 'passive') return [];
    const data = T().data;
    const out = [...allocated].map(i => data.nodes[i]).filter(n => n.type === 'jewel').map(n => ({ id: n.id, name: n.name, cluster: !!(data.cluster && data.cluster.sockets[n.id] && (S().jewels || {})[n.id]) }));
    // sockets on cluster jewels (Voices, large/medium clusters) that are allocated
    const seen = new Set(out.map(x => String(x.id)));
    for (const e of clusters.all) {
      if (!e.live) continue;
      for (const n of e.nodes) if (n.type === 'jewel' && n.socketId !== undefined && e.alloc.has(n.index) && !seen.has(String(n.socketId))) {
        seen.add(String(n.socketId));
        out.push({ id: n.socketId, name: n.name, cluster: !!(S().jewels || {})[n.socketId] });
      }
    }
    return out;
  }
  // ---------- actions ----------

  // ---------- jewel box: pick a unique jewel right on the tree ----------
  // Clicking a jewel socket selects it: a small box opens beside it (screen
  // sized, follows pan and zoom) with the socket's jewel and a unique search.
  // Clicking a socket that's already in the plan opens the box instead of
  // removing it; the box has "Remove socket" for that.
  let jewelBox = null;   // socket id
  function clickNode(i) {
    const n = T().data.nodes[i], st = S();
    if (F('jewelBox') && n.type === 'jewel' && window.BuildPanel) {
      const held = st.targets.includes(n.id) || (st.fixed || []).includes(n.id);
      if (held) { openJewelBox(n.id); return; }
      toggleTarget(i);
      if ($('jwDialog').hidden) openJewelBox(n.id);
      return;
    }
    closeJewelBox();
    // nodes with a choice (masteries): open the effect list beside it
    if (n.choices && n.choices.length) {
      const held = st.targets.includes(n.id) || (st.fixed || []).includes(n.id) || (allocated.has(i) && st.choices[n.id] !== undefined);
      if (held) { openChoiceBox(i); return; }
      closeChoiceBox();
      toggleTarget(i);
      if (st.targets.includes(n.id)) openChoiceBox(i);
      return;
    }
    closeChoiceBox();
    toggleTarget(i);
  }

  // ---------- mastery box: every effect as a button, right beside the node ----------
  let choiceBox = null;   // node index
  function closeChoiceBox() { if (choiceBox === null) return; choiceBox = null; $('choiceBox').hidden = true; }
  function placeBoxAt(box, n, rad) {
    const [x, y] = toScreen(n.x, n.y);
    const r = canvas.getBoundingClientRect();
    const w = box.offsetWidth, gap = 12;
    let left = x + rad + gap;
    if (left + w > r.width - 8) left = x - rad - gap - w;    // no room on the right: go left
    left = Math.max(8, Math.min(left, r.width - w - 8));
    const top = Math.max(8, Math.min(y - 20, r.height - box.offsetHeight - 8));
    box.style.left = left + 'px'; box.style.top = top + 'px';
    box.classList.toggle('onLeft', left < x);
  }
  function placeChoiceBox() {
    if (choiceBox === null) return;
    const n = T().data.nodes[choiceBox];
    if (!n || !n.choices) { closeChoiceBox(); return; }
    placeBoxAt($('choiceBox'), n, Math.max(10, radiusOf(T().data, n) * view.scale));
  }
  function openChoiceBox(i) {
    closeJewelBox();
    choiceBox = i;
    renderChoiceBox();
    $('choiceBox').hidden = false;
    placeChoiceBox();
  }
  function renderChoiceBox() {
    if (choiceBox === null) return;
    const data = T().data, n = data.nodes[choiceBox], st = S();
    $('cbTitle').textContent = n.name || 'Choose';
    // each effect can be picked once per tree: who has it already?
    const takenBy = new Map();
    for (const [id, cid] of Object.entries(st.choices || {})) {
      if (Number(id) === n.id) continue;
      const j = idxOf(Number(id));
      if (j === undefined || !(allocated.has(j) || st.targets.includes(Number(id)))) continue;
      takenBy.set(String(cid), data.nodes[j]);
    }
    const cur = st.choices[n.id];
    const box = $('cbList');
    box.innerHTML = '';
    for (const c of n.choices) {
      const b = document.createElement('button');
      const by = takenBy.get(String(c.id));
      const on = String(cur) === String(c.id);
      b.className = 'cbOpt' + (on ? ' on' : '') + (by && !on ? ' taken' : '');
      b.innerHTML = c.s.map(l => escHtml(l)).join('<br>') + (by && !on ? `<span class="by">Taken by another ${escHtml(by.name || 'node')} (click to move it here)</span>` : '');
      b.onclick = () => {
        pushHistory();
        if (on) delete st.choices[n.id];
        else {
          // already on another mastery of this kind: move it here
          if (by) delete st.choices[by.id];
          st.choices[n.id] = c.id;
        }
        save(); renderStats(); renderChoiceBox(); dirty = true;
      };
      box.appendChild(b);
    }
    $('cbNote').textContent = cur === undefined ? 'Click an effect to pick it' : 'Click the picked one to clear it';
  }
  $('cbClose').onclick = closeChoiceBox;
  $('cbRemove').onclick = () => { const i = choiceBox; closeChoiceBox(); if (i !== null) toggleTarget(i); };
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeChoiceBox(); });
  function closeJewelBox() { if (jewelBox === null) return; jewelBox = null; if (radiusPreview && radiusPreview.list) radiusPreview = null; dirty = true; $('jewelBox').hidden = true; }
  function placeJewelBox() {
    if (jewelBox === null) return;
    const box = $('jewelBox'), sr = socketRef(jewelBox), n = sr && sr.n;
    if (!n || !F('jewelBox')) { closeJewelBox(); return; }
    const [x, y] = toScreen(n.x, n.y);
    const r = canvas.getBoundingClientRect();
    const rad = Math.max(10, 52 * view.scale);   // socket radius on screen
    const w = box.offsetWidth, gap = 12;
    let left = x + rad + gap;
    if (left + w > r.width - 8) left = x - rad - gap - w;    // no room on the right: go left
    left = Math.max(8, Math.min(left, r.width - w - 8));
    const top = Math.max(8, Math.min(y - 20, r.height - box.offsetHeight - 8));
    box.style.left = left + 'px'; box.style.top = top + 'px';
    box.classList.toggle('onLeft', left < x);
  }
  function openJewelBox(id) {
    const sr = socketRef(id);
    if (!sr) return;
    closeChoiceBox();
    jewelBox = id;
    const n = sr.n;
    const box = $('jewelBox');
    $('jbTitle').textContent = n.name || 'Jewel socket';
    renderJewelBox();
    box.hidden = false;
    $('jbSearch').value = '';
    $('jbList').hidden = true;
    placeJewelBox();
    setTimeout(() => { if (jewelBox === id) $('jbSearch').focus(); }, 0);
  }
  function renderJewelBox() {
    if (jewelBox === null) return;
    const sr = socketRef(jewelBox);
    if (!sr) { closeJewelBox(); return; }
    const n = { id: jewelBox, name: sr.n.name };
    const cj = (S().jewels || {})[n.id];
    // the timeless finder works on tree sockets only
    $('jbTimeless').hidden = !!sr.hit;
    const cluster = cj && cj.kind !== 'regular';
    const cur = $('jbCur');
    $('jbSearchRow').hidden = !!cluster;
    if (cluster) {
      cur.innerHTML = `<div class="jbClu">Holds a ${escHtml(jewelSummary(cj))}</div><button id="jbCluEdit" class="link">Change</button>`;
      $('jbCluEdit').onclick = () => { closeJewelBox(); openJewelDialog(n.id, false); };
    } else {
      const it = BuildPanel.socketItem(n.id);
      cur.innerHTML = it
        ? `${it.art ? `<img src="${it.art}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span class="jbName r-${(it.rarity || 'normal').toLowerCase()}">${escHtml(it.name)}</span><button id="jbClear" class="link" title="Take the jewel out">Empty</button>`
        : '<span class="muted small">Empty socket. Search below, or paste any jewel under Items.</span>';
      if (sr.hit) cur.insertAdjacentHTML('beforeend', '<div class="muted small" style="flex-basis:100%">Cluster jewel socket: a jewel\'s radius effects (timeless jewels, Thread of Hope etc.) don\'t apply here.</div>');
      if (it) $('jbClear').onclick = () => { BuildPanel.setSocketItem(n.id, ''); renderJewelBox(); };
      if (it) cur.title = 'Hover for the jewel\'s mods';
      cur.onmouseenter = it ? () => { const t = $('jbTip'); t.innerHTML = `<div class="itPreview">${it.html}</div>`; t.hidden = false; } : null;
      cur.onmouseleave = () => { $('jbTip').hidden = true; };
    }
    $('jbTip').hidden = true;
  }
  function searchJewelBox() {
    if (jewelBox === null) return;
    const q = $('jbSearch').value;
    const list = BuildPanel.jewelSearch(q);
    const box = $('jbList');
    box.hidden = false;
    const shown = list.slice(0, 60);
    box.innerHTML = shown.length ? shown.map((u, k) => `<div class="uItem" data-k="${k}">${u.art ? `<img src="${u.art}" alt="" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">` : '<span class="uNoArt"></span>'}<span><b>${escHtml(u.name)}</b><span class="muted small"> ${escHtml(u.base)}</span></span></div>`).join('')
      + (list.length > shown.length ? `<div class="muted small uEmpty">${list.length - shown.length} more: type more to narrow it down</div>` : '')
      : '<div class="muted small uEmpty">No unique jewels match</div>';
    box.querySelectorAll('.uItem').forEach(el => {
      el.onmousedown = e => e.preventDefault();
      el.onmouseenter = () => { radiusPreview = { id: jewelBox, text: shown[Number(el.dataset.k)].text(), list: true }; dirty = true; };
      el.onmouseleave = () => { if (radiusPreview && radiusPreview.list) radiusPreview = null; dirty = true; };
      el.onclick = () => {
        radiusPreview = null;
        const u = shown[Number(el.dataset.k)];
        BuildPanel.setSocketItem(jewelBox, u.text());
        $('jbSearch').value = ''; box.hidden = true;
        renderJewelBox();
        toast(`${u.name} socketed (Ctrl+Z to undo)`);
      };
    });
  }
  $('jbSearch').oninput = searchJewelBox;
  $('jbSearch').onclick = searchJewelBox;   // not on focus: the list would cover the box's buttons when it opens
  $('jbSearch').onblur = () => setTimeout(() => { $('jbList').hidden = true; if (radiusPreview && radiusPreview.list) { radiusPreview = null; dirty = true; } }, 150);
  $('jbSearch').onkeydown = e => {
    if (e.key === 'Escape') { e.stopPropagation(); closeJewelBox(); }
    if (e.key === 'Enter') { const f = $('jbList').querySelector('.uItem'); if (f) f.click(); }
    e.stopPropagation();   // typing here mustn't trigger tree hotkeys
  };
  $('jbClose').onclick = closeJewelBox;
  $('jbItems').onclick = () => { const id = jewelBox; closeJewelBox(); BuildPanel.openItemsAt('socket:' + id); };
  $('jbRemove').onclick = () => { const sr = socketRef(jewelBox); closeJewelBox(); if (!sr) return; if (sr.hit) toggleClusterNode(Object.assign({ remove: true }, sr.hit)); else toggleTarget(sr.i); };
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeJewelBox(); });
  canvas.addEventListener('mousedown', () => { if (document.activeElement === $('jbSearch')) $('jbSearch').blur(); });


  // ---------- timeless jewel finder ----------
  // Pick a socket, list the stats you want (must-haves and weights), and it
  // tries every seed and conqueror of every timeless jewel on the passives in
  // that socket's radius. Hovering a result shows the changes on the tree.
  const TJ_NAMES = { 1: 'Glorious Vanity', 2: 'Lethal Pride', 3: 'Brutal Restraint', 4: 'Militant Faith', 5: 'Elegant Hubris', 6: 'Heroic Tragedy' };
  const tj = { sock: null, wishes: [], results: [], preview: null, run: 0, types: new Set([1, 2, 3, 4, 5, 6]) };
  const TLD = () => (window.GAME_DATA || {}).timeless;
  function tjConquerors(type) {
    const u = (window.UNIQUES || []).find(x => x[0] === TJ_NAMES[type]);
    if (!u) return [];
    const T = TLD();
    return u[2].split('\n').filter(l => /^Variant:/.test(l) && !/Pre \d/.test(l)).map((l, k) => {
      const name = l.replace(/^Variant:\s*/, '').split(' ')[0];
      const ks = T.keystones[T.conquerors[name.toLowerCase()]];
      return { name, variant: u[2].split('\n').filter(x => /^Variant:/.test(x)).indexOf(l) + 1, keystone: ks ? { name: ks.name, sd: ks.sd } : null };
    }).filter(c => c.keystone);
  }
  const tjSeedShown = (type, seed) => type === 5 ? seed * 20 : seed;
  function tjItemText(type, seed, conq) {
    const u = (window.UNIQUES || []).find(x => x[0] === TJ_NAMES[type]);
    const c = tjConquerors(type).find(x => x.name === conq) || tjConquerors(type)[0];
    let t = Calc.uniqueText(u[0], u[2], c ? c.variant : undefined).text;
    t = t.split('\n').map(l => c && l.includes(c.name) && /\d/.test(l) ? l.replace(/\d+/, tjSeedShown(type, seed)) : l).join('\n');
    return t;
  }
  function tjAdj() {
    const t = T();
    if (!t.adjList) { t.adjList = t.data.nodes.map(() => []); for (const [a, b] of t.data.edges) { t.adjList[a].push(b); t.adjList[b].push(a); } }
    return t.adjList;
  }
  function tjScope() {
    const data = T().data, n = data.nodes[tj.sock];
    const extra = Math.max(1, Math.min(10, Number($('tjExtra').value) || 1));
    const inR = new Set();
    data.nodes.forEach((m, k) => { if (!m.asc && m.x !== undefined && (m.type === 'normal' || m.type === 'notable' || m.type === 'keystone') && Math.hypot(m.x - n.x, m.y - n.y) <= 1800) inR.add(k); });
    const cost = new Map();
    for (const k of allocated) cost.set(k, 0);
    let frontier = [...allocated];
    for (let d = 1; d <= extra; d++) {
      const next = [];
      for (const k of frontier) for (const v of tjAdj()[k] || []) if (!cost.has(v) && !data.nodes[v].asc && data.nodes[v].type !== 'mastery') { cost.set(v, d); next.push(v); }
      frontier = next;
    }
    return [...inR].filter(k => cost.has(k)).map(k => { const m = data.nodes[k]; return { id: m.id, idx: k, type: m.type, name: m.name, sd: m.s || [], cost: cost.get(k) }; });
  }
  function openTimelessFinder(i) {
    tj.sock = i;
    $('tjPanel').hidden = false;
    $('tjSock').textContent = '· ' + (T().data.nodes[i].name || 'socket');
    $('tjTypes').innerHTML = Object.entries(TJ_NAMES).map(([t, nm]) => `<label><input type="checkbox" value="${t}"${tj.types.has(+t) ? ' checked' : ''}> ${escHtml(nm)}</label>`).join('');
    $('tjTypes').querySelectorAll('input').forEach(b => b.onchange = () => { if (b.checked) tj.types.add(+b.value); else tj.types.delete(+b.value); tjRenderWishes(); });
    tjRenderScope(); tjRenderWishes();
    $('tjResults').innerHTML = ''; $('tjStatus').textContent = '';
    radiusPreview = { id: T().data.nodes[i].id, text: 'Radius: Large' }; dirty = true;
  }
  function tjRenderScope() {
    if (tj.sock === null) return;
    const sc = tjScope();
    $('tjScope').textContent = `${sc.length} passives count (${sc.filter(x => x.type === 'notable').length} notables, ${sc.filter(x => x.type === 'keystone').length} keystones)` + (sc.some(x => x.cost) ? `, ${sc.filter(x => x.cost).length} of them not on your path yet` : '');
  }
  function tjRenderWishes() {
    const box = $('tjWishes');
    box.innerHTML = tj.wishes.length ? '' : '<div class="muted small">Add the stats you want. Mark a must-have to rule out jewels without it; weights rank the rest.</div>';
    const can = new Set(tjPossible().map(c => c.key));
    tj.wishes.forEach((w, k) => {
      const d = document.createElement('div'); d.className = 'tjWishRow';
      const no = !can.has(w.key);
      d.innerHTML = `<span class="t${no ? ' no' : ''}"${no ? ' title="No ticked jewel can give this on the passives in reach"' : ''}>${escHtml(w.sample)}${no ? ' <span class="muted small">(not possible here)</span>' : ''}</span><label class="small" title="Must-have: drop every result that doesn't give this stat"><input type="checkbox"${w.must ? ' checked' : ''}> must</label><label class="small tjWeight" title="Weight: higher = matters more in the ranking (3 counts 3x as much as 1)">weight <select>${[1, 2, 3, 5, 10].map(v => `<option${v === w.weight ? ' selected' : ''}>${v}</option>`).join('')}</select></label><button class="link" title="Remove">&times;</button>`;
      d.querySelector('input').onchange = e => { w.must = e.target.checked; };
      d.querySelector('select').onchange = e => { w.weight = Number(e.target.value); };
      d.querySelector('button').onclick = () => { tj.wishes.splice(k, 1); tjRenderWishes(); };
      box.appendChild(d);
    });
    if (tj.wishes.length) box.insertAdjacentHTML('beforeend', '<div class="muted small">Weight: higher = matters more (3 counts 3&times; as much as 1). Must: results without that stat are dropped.</div>');
  }
  // What the ticked jewels can give on the passives in reach right now
  // (notables / small / attribute passives / keystones in the scope).
  let tjCands = null, tjCandsKey = '';
  const TJ_ATTRS = ['Strength', 'Dexterity', 'Intelligence'];
  function tjPossible() {
    const T0 = TLD(); if (!T0 || tj.sock === null) return [];
    const sc = tjScope(), types = [...tj.types].sort();
    const has = { notable: sc.some(x => x.type === 'notable'), keystone: sc.some(x => x.type === 'keystone'),
      attr: sc.some(x => x.type === 'normal' && TJ_ATTRS.includes(x.name)), small: sc.some(x => x.type === 'normal' && !TJ_ATTRS.includes(x.name)) };
    const key = types.join() + JSON.stringify(has);
    if (!tjCands || key !== tjCandsKey) {
      const conquerors = {}; for (const t of types) conquerors[t] = tjConquerors(t);
      tjCands = Timeless.possibleLines(T0, types, has, conquerors); tjCandsKey = key;
    }
    return tjCands;
  }
  function tjSuggest() {
    const T0 = TLD(); if (!T0) return;
    const cands = tjPossible();
    const q = $('tjWish').value.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const box = $('tjWishList');
    const list = cands.filter(c => words.every(w => c.sample.toLowerCase().includes(w)) && !tj.wishes.some(x => x.key === c.key)).slice(0, 50);
    box.hidden = false;
    box.innerHTML = list.length ? list.map((c, k) => `<div class="uItem" data-k="${k}"><span>${escHtml(c.sample.replace(/\d+(\.\d+)?/g, '#'))}</span></div>`).join('') : `<div class="muted small uEmpty">${cands.length ? 'No ticked jewel can give that here' : 'Nothing in reach: allocate or plan passives near this socket, or raise the points away'}</div>`;
    box.querySelectorAll('.uItem').forEach(el => {
      el.onmousedown = e => e.preventDefault();
      el.onclick = () => { const c = list[+el.dataset.k]; tj.wishes.push({ key: c.key, sample: c.sample.replace(/\d+(\.\d+)?/g, '#'), weight: 1, must: false }); $('tjWish').value = ''; box.hidden = true; tjRenderWishes(); };
    });
  }
  async function tjRun() {
    if (tj.sock === null) return;
    if (!tj.wishes.length) { $('tjStatus').textContent = 'Add at least one stat first.'; return; }
    const run = ++tj.run;
    const nodes = tjScope();
    const types = [...tj.types].sort();
    if (!types.length) { $('tjStatus').textContent = 'Pick at least one jewel.'; return; }
    const conquerors = {}; for (const t of types) conquerors[t] = tjConquerors(t);
    $('tjStatus').textContent = (await Timeless.tablesLocal()) ? 'Loading tables...' : 'Downloading PoB\'s lookup tables (once; kept for next time)...'; $('tjResults').innerHTML = '';
    try {
      const res = await Timeless.find(TLD(), { types, nodes, conquerors, wishes: tj.wishes, keep: 60,
        onProgress: f => { if (run === tj.run) $('tjStatus').textContent = `Searching... ${Math.round(f * 100)}%`; }, cancelled: () => run !== tj.run });
      if (!res || run !== tj.run) return;
      tj.results = res.map(r => Object.assign(r, { nodes, conquerorObj: conquerors[r.type].find(c => c.name === r.conqueror) || conquerors[r.type][0] }));
      $('tjStatus').textContent = res.length ? `Best ${res.length} of every seed tried` : 'No jewel gives any of these stats here.';
      tjRenderResults();
    } catch (e) { if (run === tj.run) $('tjStatus').textContent = 'Could not load PoB\'s tables: ' + e.message; }
  }
  function tjRenderResults() {
    const box = $('tjResults');
    box.innerHTML = '';
    const top = tj.results.length ? tj.results[0].score || 1 : 1;
    tj.results.forEach(r => {
      const d = document.createElement('div'); d.className = 'tjRes' + (r.ok ? '' : ' miss');
      const tot = tj.wishes.map((w, i) => r.totals[i] ? `${w.sample.replace('#', Math.round(r.totals[i] * 10) / 10)}` : null).filter(Boolean).join(' · ');
      d.innerHTML = `<div class="top"><span class="nm">${TJ_NAMES[r.type]} ${tjSeedShown(r.type, r.seed)} · ${r.conqueror ? escHtml(r.conqueror) : '<span class="muted">any conqueror</span>'}</span><span class="sc">${r.ok ? '' : 'missing a must-have · '}${Math.round(r.score / top * 100)}%</span></div><div class="tot">${escHtml(tot)}</div>`;
      d.onmouseenter = () => tjPreview(r);
      d.onmouseleave = () => { if (!d.classList.contains('open')) tjClearPreview(); };
      d.onclick = async e => {
        if (e.target.closest('button')) return;
        const open = !d.classList.contains('open');
        box.querySelectorAll('.tjRes.open').forEach(x => { x.classList.remove('open'); const q = x.querySelector('.det'); if (q) q.remove(); });
        if (!open) return;
        d.classList.add('open');
        const ch = await Timeless.changes(TLD(), r.type, r.seed, r.nodes, r.conquerorObj);
        const keys = new Set(tj.wishes.map(w => w.key));
        const hitL = l => keys.has(Timeless.keyOf(l));
        const rel = ch.filter(c => c.sd.some(hitL) || (c.to && keys.has('name:' + c.to)));
        const det = document.createElement('div'); det.className = 'det';
        det.innerHTML = (rel.length ? rel.map(c => `<div class="n">${escHtml(c.from)}${c.to !== c.from ? ' → ' + escHtml(c.to) : ''}${(r.nodes.find(x => x.id === c.id) || {}).cost ? ' <span class="muted">(not on your path)</span>' : ''}</div>` + c.sd.map(l => `<div class="l${hitL(l) ? ' hit' : ''}">${escHtml(l)}</div>`).join('')).join('') : '<div class="muted">No passives with your stats.</div>')
          + `<div class="buttons" style="margin-top:6px"><button class="primary tjSocket">Socket this jewel</button></div>`;
        det.querySelector('.tjSocket').onclick = () => {
          BuildPanel.setSocketItem(T().data.nodes[tj.sock].id, tjItemText(r.type, r.seed, r.conqueror));
          toast(`${TJ_NAMES[r.type]} ${tjSeedShown(r.type, r.seed)} socketed (Ctrl+Z to undo)`);
        };
        d.appendChild(det);
        tjPreview(r);
      };
      box.appendChild(d);
    });
  }
  async function tjPreview(r) {
    const run = tj.run;
    const ch = await Timeless.changes(TLD(), r.type, r.seed, r.nodes, r.conquerorObj);
    if (run !== tj.run) return;
    const keys = new Set(tj.wishes.map(w => w.key));
    const m = new Map();
    for (const c of ch) { const i = idxOf(c.id); if (i !== undefined) m.set(i, { to: c.to, sd: c.sd, hit: c.sd.some(l => keys.has(Timeless.keyOf(l))) || keys.has('name:' + c.to) }); }
    tj.preview = m; dirty = true;
  }
  function tjClearPreview() { tj.preview = null; dirty = true; }
  function closeTimelessFinder() { tj.run++; $('tjPanel').hidden = true; tj.sock = null; tj.preview = null; radiusPreview = null; dirty = true; }
  $('tjClose').onclick = closeTimelessFinder;
  $('tjGo').onclick = tjRun;
  $('tjExtra').oninput = () => { tjRenderScope(); tjRenderWishes(); };
  $('tjWish').oninput = tjSuggest;
  $('tjWish').onfocus = tjSuggest;
  $('tjWish').onblur = () => setTimeout(() => { $('tjWishList').hidden = true; }, 150);
  $('tjWish').onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { const f = $('tjWishList').querySelector('.uItem'); if (f) f.click(); } if (e.key === 'Escape') $('tjWishList').hidden = true; };
  $('jbTimeless').onclick = () => { const sr = socketRef(jewelBox); closeJewelBox(); if (sr && sr.i !== undefined) openTimelessFinder(sr.i); };
  function drawTimelessPreview(px) {
    if (!tj.preview) return;
    const data = T().data;
    for (const [i, c] of tj.preview) {
      const n = data.nodes[i];
      const r = Math.max(radiusOf(data, n), 2.5 * px) + Math.max(24, 4 * px);
      ring(n.x, n.y, r, c.hit ? '#3fdc5a' : 'rgba(170,120,255,.55)', c.hit ? Math.max(14, 3 * px) : Math.max(6, 1.5 * px));
    }
  }

  function toggleTarget(i) {
    const n = T().data.nodes[i];
    if (n.type === 'label') return;
    if (n.type === 'start') {
      if (F('classes') && n.cls !== undefined && !classesOf(n).includes(S().classIndex)) setClass(classesOf(n).find(playable) ?? classesOf(n)[0]);
      return;
    }
    if (n.type === 'ascStart') return;
    pushHistory();
    const st = S();
    const id = n.id;
    // "choose one" ascendancy options: picking one drops the others
    if (n.mco && !st.targets.includes(id)) {
      const t = T();
      const parent = (t.ascAdj.get(i) || []).find(v => t.data.nodes[v].mc);
      const siblings = parent === undefined ? [] : (t.ascAdj.get(parent) || []).filter(v => t.data.nodes[v].mco).map(v => t.data.nodes[v].id);
      st.targets = st.targets.filter(x => !siblings.includes(x));
      if (st.fixed) st.fixed = st.fixed.filter(x => !siblings.includes(x));
    }
    const at = st.targets.indexOf(id);
    // weapon sets: a click in another set's mode moves the target to that set
    if (F('weaponSets') && at >= 0 && ((st.wsets || {})[id] || 0) !== wsetMode) {
      st.wsets = st.wsets || {};
      if (wsetMode) st.wsets[id] = wsetMode; else delete st.wsets[id];
      save(); recompute();
      return;
    }
    if (F('weaponSets') && at < 0) {
      st.wsets = st.wsets || {};
      if (wsetMode && !isAsc(n)) st.wsets[id] = wsetMode; else delete st.wsets[id];
    }
    if (at >= 0 || (st.fixed && st.fixed.includes(id))) {
      if (at >= 0) st.targets.splice(at, 1);
      if (st.wsets) delete st.wsets[id];
      delete st.choices[id];
      if (st.fixed) st.fixed = st.fixed.filter(x => x !== id);
      if (st.jewels && st.jewels[id]) dropJewel(id);
    }
    else {
      st.targets.push(id);
      st.avoid = st.avoid.filter(x => x !== id);
    }
    save(); recompute();
    // a cluster socket: ask what goes in it
    const cs = F('clusters') && T().data.cluster && T().data.cluster.sockets[id];
    if (at < 0 && cs && !(st.jewels && st.jewels[id])) openJewelDialog(id, true);
  }
  function toggleAvoid(i) {
    const n = T().data.nodes[i];
    if (n.type === 'start' || n.type === 'label') return;
    pushHistory();
    const st = S();
    const at = st.avoid.indexOf(n.id);
    if (at >= 0) st.avoid.splice(at, 1);
    else {
      st.avoid.push(n.id); st.targets = st.targets.filter(x => x !== n.id);
      if (st.fixed) st.fixed = st.fixed.filter(x => x !== n.id);
    }
    save(); recompute();
  }
  function setClass(ci) {
    pushHistory();
    const st = S();
    st.classIndex = ci;
    const a = st.ascendancy && T().ascInfo.get(st.ascendancy);
    if (a && a.cls !== ci) dropAscendancy(st, st.ascendancy);
    $('classSelect').value = ci;
    save(); renderAscSelects(); recompute();
  }
  // Removes an ascendancy's nodes from the plan.
  function dropAscendancy(st, id) {
    const data = T().data;
    const keep = x => { const i = idxOf(x); return i === undefined || data.nodes[i].asc !== id; };
    st.targets = st.targets.filter(keep);
    if (st.fixed) st.fixed = st.fixed.filter(keep);
    if (st.ascendancy === id) st.ascendancy = null;
    if (st.bloodline === id) st.bloodline = null;
  }
  function setAscendancy(kind, id) {
    pushHistory();
    const st = S();
    const cur = kind === 'bloodline' ? st.bloodline : st.ascendancy;
    if (cur && cur !== id) dropAscendancy(st, cur);
    if (kind === 'bloodline') st.bloodline = id || null; else st.ascendancy = id || null;
    save(); renderAscSelects(); recompute();
    const a = id && T().ascInfo.get(id);
    if (a) { const r = canvas.getBoundingClientRect(); if (view.scale < 0.08) view.scale = 0.08; view.x = r.width / 2 - a.x * view.scale; view.y = r.height / 2 - a.y * view.scale; dirty = true; }
  }
  function renderAscSelects() {
    if (!F('classes')) return;
    const st = S(), list = T().data.ascendancies || [];
    $('classSelect').innerHTML = T().data.classes.map((c, i) => playable(i) || i === st.classIndex ? `<option value="${i}">${c}</option>` : '').join('');
    $('classSelect').value = st.classIndex;
    $('bloodSelect').parentElement.style.display = F('bloodlines') ? '' : 'none';
    const opt = (a, sel) => `<option value="${a.id}"${sel === a.id ? ' selected' : ''}>${a.name}</option>`;
    $('ascSelect').innerHTML = '<option value="">No ascendancy</option>' + list.filter(a => !a.bloodline && a.cls === st.classIndex).map(a => opt(a, st.ascendancy)).join('');
    $('bloodSelect').innerHTML = '<option value="">No Bloodline</option>' + list.filter(a => a.bloodline).map(a => opt(a, st.bloodline)).join('');
  }
  function switchTree(kind) {
    if (kind === state.kind) return;
    savedViews[state.kind] = { ...view };
    state.kind = kind;
    statKey = null;
    save();
    if (savedViews[kind]) Object.assign(view, savedViews[kind]); else fit();
    $('search').value = ''; runSearch();
    hover = -1;
    recompute();
  }
  function undo() {
    if (!history.length) return toast('Nothing to undo');
    future.push(JSON.stringify(state));
    restore(JSON.parse(history.pop()));
  }
  function redo() {
    if (!future.length) return toast('Nothing to redo');
    history.push(JSON.stringify(state));
    restore(JSON.parse(future.pop()));
  }
  function restore(prev) {
    const kindChanged = prev.kind !== state.kind;
    state = prev;
    save();
    $('classSelect').value = S().classIndex;
    renderAscSelects();
    if (kindChanged) fit();
    recompute();
  }

  function toast(msg, ms = 2200) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- search ----------
  // Search: exact text first; then "close" matches where the query's words
  // appear in order within one line, with other words allowed in between and
  // word starts / plurals accepted ("all resistances" finds "+10% to all
  // Elemental Resistances", "res" finds "Resistance").
  const tokens = t => t.match(/[a-z0-9]+%?/g) || [];
  const wordMatch = (tok, q) => tok.startsWith(q) || (q.length >= 4 && tok.length >= 4 && q.startsWith(tok)) || (/^\d/.test(q) && tok.replace('%', '') === q.replace('%', ''));
  function fuzzyLine(lineToks, qToks) {
    let at = 0;
    for (const q of qToks) {
      while (at < lineToks.length && !wordMatch(lineToks[at], q)) at++;
      if (at >= lineToks.length) return false;
      at++;
    }
    return true;
  }
  let searchClose = new Set();
  function runSearch() {
    const q = $('search').value.trim().toLowerCase();
    searchMatches = [];
    searchClose = new Set();
    searchCursor = -1;
    let exact = 0;
    if (q.length >= 2) {
      const t = T();
      const txt = t.searchText;
      const nodes = t.data.nodes;
      const qToks = tokens(q);
      if (!t.searchToks) t.searchToks = txt.map(x => x.split('\n').map(tokens));
      const close = [], loose = [];
      for (let i = 0; i < txt.length; i++) {
        if (!nodeShown(nodes[i])) continue;
        if (txt[i].includes(q)) searchMatches.push(i);
        else if (qToks.length && t.searchToks[i].some(l => fuzzyLine(l, qToks))) close.push(i);
        // looser still: every word starts a word somewhere in the node
        else if (qToks.length && qToks.every(w => t.searchToks[i].some(l => l.some(tok => wordMatch(tok, w))))) loose.push(i);
      }
      exact = searchMatches.length;
      for (const i of [...close, ...loose]) { searchMatches.push(i); searchClose.add(i); }
    }
    const nClose = searchClose.size;
    $('searchInfo').textContent = q.length >= 2 ? `${exact} match${exact === 1 ? '' : 'es'}${nClose ? ` + ${nClose} close (amber)` : ''}` : '';
    dirty = true;
  }

  // ---------- build import/export ----------
  function buildObject() {
    const st = S();
    const data = T().data;
    return {
      app: 'poe-tree-planner', tree: state.kind, version: data.version,
      class: F('classes') ? data.classes[st.classIndex] : undefined,
      classIndex: st.classIndex, targets: st.targets, avoid: st.avoid, choices: st.choices,
      allocated: result.nodes.map(i => data.nodes[i].id), points: result.cost + clusterCost(),
      jewels: st.jewels && Object.keys(st.jewels).length ? st.jewels : undefined,
      ascendancy: st.ascendancy || undefined, bloodline: st.bloodline || undefined, build: st.build || undefined,
      wsets: st.wsets && Object.keys(st.wsets).length ? st.wsets : undefined,
      attrs: st.attrs && Object.keys(st.attrs).length ? st.attrs : undefined, attrDefault: st.attrDefault || undefined,
    };
  }
  function loadBuild(obj) {
    if (!obj || obj.app !== 'poe-tree-planner' || !trees[obj.tree]) throw new Error('Not a planner build');
    pushHistory();
    state.kind = obj.tree;
    state[obj.tree] = {
      classIndex: obj.classIndex ?? 3,
      targets: (obj.targets || []).filter(id => trees[obj.tree].byId.has(id)),
      avoid: (obj.avoid || []).filter(id => trees[obj.tree].byId.has(id)),
      choices: obj.choices || {},
      jewels: obj.jewels && typeof obj.jewels === 'object' ? obj.jewels : {},
      highlight: state[obj.tree].highlight || [], autoSelect: state[obj.tree].autoSelect,
      ascendancy: obj.ascendancy || null, bloodline: obj.bloodline || null, build: obj.build || state[obj.tree].build,
      wsets: obj.wsets || {}, attrs: obj.attrs || {}, attrDefault: obj.attrDefault || null,
    };
    save();
    $('classSelect').value = S().classIndex;
    renderAscSelects();
    fit();
    recompute();
    toast('Build loaded');
  }
  // Imports a pathofexile.com, poe.ninja or poeplanner tree link. The link
  // lists every allocated node; the notables, keystones, gateways, masteries
  // and dead ends become targets, and the planner finds the route between them.
  function importTreeLink(text) {
    const link = TreeLink.decodeTreeLink(text);
    return link ? applyLink(link) : false;
  }
  function applyLink(link) {
    const fits = kind => link.ids.filter(id => trees[kind].byId.has(id)).length;
    let kind = link.kindHint;
    if (!kind) kind = fits('atlas') > fits('passive') ? 'atlas' : 'passive';
    const tree = trees[kind];
    const data = tree.data;
    const alloc = new Set(link.ids.map(id => tree.byId.get(id)).filter(i => i !== undefined && data.nodes[i].type !== 'start'));
    if (!alloc.size) return false;
    const graph = TreeGraph.buildGraph(data, {});
    const targets = [];
    for (const i of alloc) {
      const n = data.nodes[i];
      let deg = 0;
      for (const v of graph.adj[i]) if (alloc.has(v) || data.nodes[v].type === 'start') deg++;
      if (['notable', 'keystone', 'gateway', 'mastery', 'jewel'].includes(n.type) || n.choices || deg <= 1) targets.push(n.id);
    }
    // PoB cluster jewels: rebuilt as expansions with the build's nodes as targets
    let jewels = {};
    let nestedSockets = 0;
    if (kind === 'passive' && data.cluster && link.clusterIds && link.clusterIds.length) {
      jewels = ClusterLib.fromPob(data, link.ids, link.clusterIds, link.clusterJewels);
      nestedSockets = link.ids.filter(id => data.cluster.sockets[id] && data.cluster.sockets[id].parent !== undefined).length;
      for (const sid of Object.keys(jewels).map(Number)) if (tree.byId.has(sid) && !targets.includes(sid)) targets.push(sid);
    }
    // ascendancy and Bloodline
    let ascendancy = null, bloodline = null;
    if (kind === 'passive') {
      const list = data.ascendancies || [];
      const cls = data.classes[link.classIndex] ? link.classIndex : null;
      const byName = link.ascendClassName && list.find(a => !a.bloodline && (a.name === link.ascendClassName || a.id === link.ascendClassName));
      const byIndex = cls !== null && link.ascendClassId ? list.find(a => !a.bloodline && a.cls === cls && a.index === link.ascendClassId) : null;
      ascendancy = (byName || byIndex || {}).id || null;
      bloodline = (link.secondaryAscendClassId && (list.find(a => a.bloodline && a.index === link.secondaryAscendClassId) || {}).id) || null;
      // or from the nodes themselves
      for (const i of alloc) {
        const n = data.nodes[i];
        if (!n.asc) continue;
        const a = list.find(x => x.id === n.asc);
        if (a && a.bloodline && !bloodline) bloodline = a.id;
        if (a && !a.bloodline && !ascendancy) ascendancy = a.id;
      }
    }
    pushHistory();
    altOffer = null; showAltBanner('hide');
    state.kind = kind;
    const prev = state[kind];
    state[kind] = {
      ascendancy, bloodline,
      build: kind === 'passive' ? buildFromLink(link, prev.build) : undefined,
      classIndex: kind === 'passive' && data.classes[link.classIndex] ? link.classIndex : prev.classIndex,
      targets, avoid: [], highlight: prev.highlight || [], autoSelect: prev.autoSelect,
      choices: Object.fromEntries(Object.entries(link.choices).filter(([id]) => tree.byId.has(Number(id)))),
      jewels,
      // shown exactly as imported first; findAlternative offers a cheaper one
      fixed: [...alloc].map(i => data.nodes[i].id),
    };
    save();
    $('classSelect').value = S().classIndex;
    renderAscSelects();
    fit();
    pendingImport = { linkPoints: alloc.size + nestedSockets + (link.clusterIds || []).length, skipped: link.ids.length - alloc.size - nestedSockets,
      pob: link.format === 'pob' ? link : null, clusters: Object.values(jewels).filter(j => j.kind !== 'regular').length,
      // every allocated cluster node is intentional: the alternative keeps them all
      altJewels: JSON.parse(JSON.stringify(jewels)) };
    recompute();
    return true;
  }
  let pendingImport = null;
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

  const encode = obj => btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
  const decode = str => JSON.parse(decodeURIComponent(escape(atob(str.trim()))));

  // ---------- events ----------
  function nodeAt(sx, sy) {
    const [wx, wy] = toWorld(sx, sy);
    const { data } = T();
    let best = -1, bestD = Infinity;
    for (let i = 0; i < data.nodes.length; i++) {
      const n = data.nodes[i];
      if (!nodeShown(n)) continue;
      const r = Math.max(radiusOf(data, n), 6 / view.scale) * 1.15;
      const d = (n.x - wx) ** 2 + (n.y - wy) ** 2;
      if (d < r * r && d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  let drag = null;
  canvas.addEventListener('mousedown', e => {
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false, button: e.button };
  });
  window.addEventListener('mousemove', e => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (drag && drag.button === 0) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (drag.moved) {
        view.x = drag.vx + dx; view.y = drag.vy + dy;
        canvas.classList.add('dragging');
        $('tooltip').hidden = true;
        dirty = true;
        return;
      }
    }
    if (e.target !== canvas) return;
    const hc = clusterAt(sx, sy);
    const hcId = hc ? hc.n.id : null;
    if (hcId !== hoverC) { hoverC = hcId; dirty = true; }
    const i = hc ? -1 : nodeAt(sx, sy);
    if (i !== hover) { hover = i; dirty = true; }
    canvas.classList.toggle('pointer', i >= 0 || !!hc);
    if (hc) clusterTooltip(hc, sx, sy); else showTooltip(i, sx, sy);
  });
  window.addEventListener('mouseup', e => {
    if (!drag) return;
    const wasDrag = drag.moved;
    drag = null;
    canvas.classList.remove('dragging');
    if (wasDrag || e.target !== canvas) return;
    const rect = canvas.getBoundingClientRect();
    const hc = clusterAt(e.clientX - rect.left, e.clientY - rect.top);
    if (hc) {
      if (e.button === 0) toggleClusterNode(hc);
      const again = clusterAt(e.clientX - rect.left, e.clientY - rect.top);
      if (again) clusterTooltip(again, e.clientX - rect.left, e.clientY - rect.top);
      return;
    }
    const i = nodeAt(e.clientX - rect.left, e.clientY - rect.top);
    if (i < 0) return;
    if (e.button === 0) clickNode(i);
    else if (e.button === 2) toggleAvoid(i);
    showTooltip(i, e.clientX - rect.left, e.clientY - rect.top);
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  // Touch: one finger drags, two fingers pinch-zoom, a tap targets a node
  // (or a cluster node), a long press avoids it.
  let touch = null;
  const touchPoint = (t, rect) => [t.clientX - rect.left, t.clientY - rect.top];
  canvas.addEventListener('touchstart', e => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    if (e.touches.length === 1) {
      const [x, y] = touchPoint(e.touches[0], rect);
      touch = { mode: 'pan', x, y, vx: view.x, vy: view.y, moved: false, t0: performance.now(), pinched: touch && touch.mode === 'pinch' };
    } else if (e.touches.length >= 2) {
      const [ax, ay] = touchPoint(e.touches[0], rect), [bx, by] = touchPoint(e.touches[1], rect);
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      touch = { mode: 'pinch', d0: Math.hypot(ax - bx, ay - by) || 1, s0: view.scale, world: toWorld(mx, my) };
    }
    $('tooltip').hidden = true;
  }, { passive: false });
  canvas.addEventListener('touchmove', e => {
    e.preventDefault();
    if (!touch) return;
    const rect = canvas.getBoundingClientRect();
    if (touch.mode === 'pan' && e.touches.length === 1) {
      const [x, y] = touchPoint(e.touches[0], rect);
      if (Math.abs(x - touch.x) + Math.abs(y - touch.y) > 8) touch.moved = true;
      if (touch.moved) { view.x = touch.vx + x - touch.x; view.y = touch.vy + y - touch.y; dirty = true; }
    } else if (touch.mode === 'pinch' && e.touches.length >= 2) {
      const [ax, ay] = touchPoint(e.touches[0], rect), [bx, by] = touchPoint(e.touches[1], rect);
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      view.scale = Math.min(1.2, Math.max(0.015, touch.s0 * Math.hypot(ax - bx, ay - by) / touch.d0));
      // keep the point between the fingers under the fingers
      view.x = mx - touch.world[0] * view.scale;
      view.y = my - touch.world[1] * view.scale;
      dirty = true;
    }
  }, { passive: false });
  canvas.addEventListener('touchend', e => {
    e.preventDefault();
    if (!touch) return;
    const rect = canvas.getBoundingClientRect();
    if (e.touches.length === 1) {
      // one finger left after a pinch: carry on panning with it, no tap
      const [x, y] = touchPoint(e.touches[0], rect);
      touch = { mode: 'pan', x, y, vx: view.x, vy: view.y, moved: true };
      return;
    }
    if (e.touches.length > 1) return;
    const t = touch;
    touch = null;
    if (t.mode !== 'pan' || t.moved || t.pinched) return;
    const longPress = performance.now() - t.t0 > 550;
    const hc = clusterAt(t.x, t.y);
    if (hc) { if (!longPress) toggleClusterNode(hc); const again = clusterAt(t.x, t.y); if (again) clusterTooltip(again, t.x, t.y); return; }
    const i = nodeAt(t.x, t.y);
    if (i < 0) return;
    if (longPress) toggleAvoid(i); else clickNode(i);
    hover = i; dirty = true;
    showTooltip(i, t.x, t.y);
  }, { passive: false });
  canvas.addEventListener('touchcancel', () => { touch = null; });
  canvas.addEventListener('mouseleave', () => { $('tooltip').hidden = true; if (hover !== -1 || hoverC !== null) { hover = -1; hoverC = null; dirty = true; } });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });


  // Tooltip extra for a socket holding a jewel: what the jewel does to the
  // passives in its radius, worked out from the current plan.
  function sumLines(lines) {
    const m = new Map();
    for (const l of lines) {
      const nums = (l.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
      const key = l.replace(/-?\d+(?:\.\d+)?/g, '#');
      const cur = m.get(key);
      if (cur) cur.forEach((v, k) => { cur[k] = v + (nums[k] || 0); }); else m.set(key, nums);
    }
    return [...m].map(([key, nums]) => { let k = 0; return key.replace(/#/g, () => { const v = nums[k++]; return String(Math.round(v * 100) / 100); }); });
  }
  const ATTR_RE = [[/^\+(\d+) to (Strength|Dexterity|Intelligence)$/i, (m, a) => { a[m[2][0].toUpperCase()] += +m[1]; }],
    [/^\+(\d+) to all Attributes$/i, (m, a) => { a.S += +m[1]; a.D += +m[1]; a.I += +m[1]; }],
    [/^\+(\d+) to (Strength|Dexterity|Intelligence) and (Strength|Dexterity|Intelligence)$/i, (m, a) => { a[m[2][0].toUpperCase()] += +m[1]; a[m[3][0].toUpperCase()] += +m[1]; }]];
  function jewelTooltip(i) {
    if (state.kind !== 'passive' || !window.BuildPanel) return '';
    const data = T().data, n = data.nodes[i];
    const it = BuildPanel.socketItem(n.id);
    if (!it) return '';
    const e = escHtml;
    let h = `<div class="tJewel"><div class="tjName r-${(it.rarity || 'normal').toLowerCase()}">${e(it.name)}</div>`;
    const rad = jewelRadius(it.text);
    if (!allocated.has(i)) return h + '<div class="trem">Not on the path, so the jewel does nothing yet.</div></div>';
    if (rad) {
      const [inner, outer] = rad;
      const inR = [];
      data.nodes.forEach((m, k) => { if (!m.asc && m.x !== undefined && k !== i && m.type !== 'mastery' && m.type !== 'jewel' && m.type !== 'start') { const d = Math.hypot(m.x - n.x, m.y - n.y); if (d <= outer && d >= inner) inR.push(k); } });
      const alloc = inR.filter(k => allocated.has(k));
      const attrs = (ks) => { const a = { S: 0, D: 0, I: 0 }; for (const k of ks) for (const l of data.nodes[k].s || []) for (const [re, f] of ATTR_RE) { const m = l.match(re); if (m) f(m, a); } return a; };
      const aA = attrs(alloc), aU = attrs(inR.filter(k => !allocated.has(k)));
      h += `<div class="tjHead">In radius</div><div class="tstat">${alloc.length} of ${inR.length} passives allocated (${alloc.filter(k => data.nodes[k].type === 'notable').length} notables, ${alloc.filter(k => data.nodes[k].type === 'keystone').length} keystones)</div>`;
      h += `<div class="tstat">Allocated: ${aA.S} Str / ${aA.D} Dex / ${aA.I} Int</div><div class="tstat muted">Unallocated: ${aU.S} Str / ${aU.D} Dex / ${aU.I} Int</div>`;
      // threshold lines: "With at least 40 Dexterity in Radius, ..."
      const before = h.length;
      for (const l of it.text.split('\n')) {
        const nm = l.match(/With (\d+) Notables Allocated in Radius/i);
        if (nm) { const v = alloc.filter(k => data.nodes[k].type === 'notable').length; h += `<div class="tstat ${v >= +nm[1] ? 'tjOk' : 'tjNo'}">${v >= +nm[1] ? 'Met' : 'Not met'}: ${v} / ${nm[1]} notables</div>`; continue; }
        const m = l.match(/With (?:at least )?(\d+) (?:total )?(Strength|Dexterity|Intelligence)(?: and (Strength|Dexterity|Intelligence))? in Radius/i);
        if (!m) continue;
        const v = m[3] ? aA[m[2][0].toUpperCase()] + aA[m[3][0].toUpperCase()] : aA[m[2][0].toUpperCase()];
        h += `<div class="tstat ${v >= +m[1] ? 'tjOk' : 'tjNo'}">${v >= +m[1] ? 'Met' : 'Not met'}: ${v} / ${m[1]} ${e(m[3] ? m[2] + ' + ' + m[3] : m[2])}</div>`;
      }
      { const th = h.slice(before).split(/(?=<div)/).filter(Boolean); h = h.slice(0, before) + [...new Set(th)].join(''); }
      const fx = radiusEffects(data, { [n.id]: it.text });
      const added = fx.add.flatMap(x => x.s || []);
      if (added.length) h += `<div class="tjHead">Gained from ${fx.add.length} unallocated small passives</div>` + sumLines(added).map(l => `<div class="tstat tjOk">${e(l)}</div>`).join('');
      if (fx.drop.size) h += `<div class="tjHead">Lost from ${fx.drop.size} allocated small passives</div>` + sumLines([...fx.drop].flatMap(k => data.nodes[k].s || [])).map(l => `<div class="tstat tjNo">${e(l)}</div>`).join('');
      if (fx.swap.size) {
        const sw = [...fx.swap.values()];
        const ks = sw.filter(x => !x.kind), gv = sw.filter(x => x.kind);
        for (const x of ks) h += `<div class="tstat">${e(x.why)} becomes ${e(x.name)}</div>`;
        if (gv.length) h += `<div class="tjHead">Vaal stats on ${gv.length} allocated passives</div>` + sumLines(gv.flatMap(x => x.s || [])).map(l => `<div class="tstat tjOk">${e(l)}</div>`).join('');
      }
      for (const nt of fx.notes) h += `<div class="trem">${e(nt.line)}</div>`;
    }
    // which of the jewel's own lines the calculator counts
    const last = BuildPanel.last && BuildPanel.last();
    if (last) {
      const unk = new Set((last.unknown || []).map(u => u.line));
      const nc = [...(last.notCounted || [])].map(x => Array.isArray(x) ? x[0] : x);
      const lines = it.text.split('\n').filter(l => unk.has(l) || nc.some(c => c === l || c.startsWith(it.name + ':')));
      const notes = [...new Set([...lines, ...nc.filter(c => c.startsWith(it.name + ':'))])];
      if (notes.length) h += '<div class="tjHead">Not counted in the totals</div>' + notes.map(l => `<div class="tstat muted">${e(l)}</div>`).join('');
    }
    return h + '</div>';
  }
  function showTooltip(i, sx, sy) {
    const tip = $('tooltip');
    if (i < 0) { tip.hidden = true; return; }
    const n = T().data.nodes[i];
    const st = S();
    const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    let html = `<div class="tname">${esc(n.type === 'start' && n.cls !== undefined ? startName(n) + ' start' : n.name || '(unnamed)')}</div>`;
    html += `<div class="ttype">${TYPE_NAME[n.type]}${state.kind === 'atlas' && n.m !== undefined ? ' · ' + esc(mechanics[n.m]) : ''}</div>`;
    for (const s of nodeStats(n)) html += `<div class="tstat">${esc(s)}</div>`;
    if (n.attr && F('attributes')) html += `<div class="trem">Attribute passive: ${ATTRS[attrOf(n)]}. Hover and press S, D or I to change it.</div>`;
    if (n.uc) html += `<div class="trem">Only with the ${esc((T().ascInfo.get(n.uc.a) || {}).name || n.uc.a)} ascendancy</div>`;
    if (n.gp) html += `<div class="trem">Grants ${n.gp} passive skill point${n.gp > 1 ? 's' : ''}</div>`;
    if (wsetOf.has(i)) html += `<div class="trem" style="color:${WSET_COLOR[wsetOf.get(i)]}">${WSET_NAME[wsetOf.get(i)]}</div>`;
    if (n.choices) {
      const chosen = st.choices[n.id];
      html += `<div class="trem">${n.type === 'mastery' ? 'Mastery effects' : 'Options'}:</div>`;
      for (const c of n.choices) html += `<div class="tstat"${c.id === chosen ? ' style="color:#e0b45c"' : ''}>&bull; ${esc(c.s.join(' '))}</div>`;
    }
    if (n.rem) for (const s of n.rem) html += `<div class="trem">${esc(s)}</div>`;
    const isT = st.targets.includes(n.id), isA = st.avoid.includes(n.id);
    let stateText = isT ? 'Target (click to remove)' : isA ? 'Avoided (right click to allow)'
      : allocated.has(i) ? 'On path' : '';
    if (n.type === 'start' && F('classes') && !classesOf(n).includes(st.classIndex)) stateText = 'Click to switch to this class';
    if (tj.preview && tj.preview.has(i)) { const c = tj.preview.get(i); html += `<div class="tJewel"><div class="tjHead">With this timeless jewel${c.to !== n.name ? ': ' + escHtml(c.to) : ''}</div>` + c.sd.map(l => `<div class="tstat">${escHtml(l)}</div>`).join('') + '</div>'; }
    if (n.type === 'jewel') html += jewelTooltip(i);
    if (n.type === 'jewel' && F('jewelBox') && stateText) stateText = isT ? 'Target (click to pick its jewel)' : stateText;
    if (stateText) html += `<div class="tstate">${stateText}</div>`;
    tip.innerHTML = html;
    tip.hidden = false;
    const r = canvas.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let tl = Math.min(sx + 18, r.width - tw - 8);
    let tt = sy + 18 + th > r.height ? sy - th - 12 : sy + 18;
    if (tt < 8) { tt = Math.max(8, Math.min(sy - th / 2, r.height - th - 8)); tl = sx + 24 + tw < r.width - 8 ? sx + 24 : Math.max(8, sx - tw - 24); }
    tip.style.left = tl + 'px';
    tip.style.top = tt + 'px';
  }

  const gameKind = () => Games.gameOf(state.kind);
  $('tabPassive').onclick = () => switchTree(gameKind() === 'poe2' ? 'poe2' : 'passive');
  $('tabAtlas').onclick = () => {
    const pending = Games.GAMES[gameKind()].pending || {};
    if (pending.atlas) return toast(pending.atlas, 4000);
    switchTree('atlas');
  };
  // PoE 1 / PoE 2: each game reopens the tree it had open last
  function switchGame(game) {
    if (game === gameKind() || !Games.GAMES[game]) return;
    state.lastKind[gameKind()] = state.kind;
    const kind = state.lastKind[game] && KINDS.includes(state.lastKind[game]) ? state.lastKind[game] : Games.GAMES[game].trees.find(k => KINDS.includes(k));
    if (!kind) return toast('No data for that game in this build');
    switchTree(kind);
    renderAscSelects();
  }
  $('gamePoe1').onclick = () => switchGame('poe1');
  $('gamePoe2').onclick = () => switchGame('poe2');
  for (const k of [0, 1, 2]) $('wsetMode' + k).onclick = () => { wsetMode = k; renderPanel(); };
  $('attrDefault').onchange = e => { pushHistory(); S().attrDefault = e.target.value; save(); renderPanel(); dirty = true; };
  $('classSelect').onchange = e => setClass(Number(e.target.value));
  $('ascSelect').onchange = e => setAscendancy('class', e.target.value);
  $('bloodSelect').onchange = e => setAscendancy('bloodline', e.target.value);
  // Clear: every target, and the imported tree too (an import keeps its nodes
  // in "fixed", which used to survive this). Wipe tree also drops the
  // avoided nodes and group highlights. Both can be undone with Ctrl+Z.
  function clearPlan(all) {
    const st = S();
    const empty = !st.targets.length && !(st.fixed && st.fixed.length) && !Object.keys(st.jewels || {}).length && (!all || !st.avoid.length);
    if (empty) { if (all) toast('Nothing to clear'); return; }
    pushHistory();
    if (typeof altOffer !== 'undefined' && altOffer) { altOffer = null; showAltBanner('hide'); }
    st.targets = []; st.fixed = []; st.choices = {}; st.jewels = {}; st.wsets = {};
    if (all) { st.avoid = []; st.highlight = []; statKey = null; }
    save(); recompute();
    toast(all ? `Started over on the ${state.kind} tree (Ctrl+Z to undo)` : 'Cleared (Ctrl+Z to undo)');
  }
  $('clearTargets').onclick = () => clearPlan(false);
  $('wipeTree').onclick = () => clearPlan(true);
  // Wipes the tree and the character (class, ascendancy, Bloodline, items,
  // skills, level, options). Ctrl+Z undoes it.
  $('wipeAll').onclick = () => {
    if (!F('classes')) return clearPlan(true);
    const st = S(), d = defaultTreeState(state.kind);
    pushHistory();
    if (typeof altOffer !== 'undefined' && altOffer) { altOffer = null; showAltBanner('hide'); }
    st.targets = []; st.fixed = []; st.choices = {}; st.jewels = {}; st.avoid = []; st.highlight = []; statKey = null;
    st.wsets = {}; st.attrs = {}; st.attrDefault = null;
    st.classIndex = d.classIndex; st.ascendancy = null; st.bloodline = null; delete st.build;
    $('classSelect').value = st.classIndex;
    save(); renderAscSelects(); recompute();
    toast('Wiped the tree and character (Ctrl+Z to undo)');
  };
  $('clearClusters').onclick = () => { if (!Object.keys(S().jewels || {}).length) return; pushHistory(); S().jewels = {}; save(); recompute(); };
  $('clearAvoid').onclick = () => { if (!S().avoid.length) return; pushHistory(); S().avoid = []; save(); recompute(); };
  $('zoomIn').onclick = () => { const r = canvas.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.4); };
  $('zoomOut').onclick = () => { const r = canvas.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.4); };
  $('zoomFit').onclick = fit;
  $('search').oninput = runSearch;
  $('search').onkeydown = e => {
    if (e.key === 'Enter' && searchMatches.length) {
      searchCursor = (searchCursor + 1) % searchMatches.length;
      centerOn(searchMatches[searchCursor], 0.2);
      $('searchInfo').textContent = `${searchCursor + 1} of ${searchMatches.length} matches`;
    }
    if (e.key === 'Escape') { $('search').value = ''; runSearch(); }
  };
  // When hosted as a claude.ai artifact, file saves go through its downloads capability.
  let hostDownloads = null;
  if (window.claude && typeof window.claude.use === 'function') {
    window.claude.use('downloads').then(d => { hostDownloads = d; }).catch(() => {});
  }
  $('exportBtn').onclick = () => {
    const json = JSON.stringify(buildObject(), null, 2);
    const filename = `${state.kind === 'poe2' ? 'poe2-passive' : state.kind}-tree-${F('classes') ? T().data.classes[S().classIndex].toLowerCase() + '-' : ''}build.json`;
    if (hostDownloads) {
      hostDownloads.save({ filename, data: json }).catch(() => toast('Export cancelled'));
      return;
    }
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    try { loadBuild(JSON.parse(await f.text())); } catch (err) { toast('Could not read that file'); }
    e.target.value = '';
  };
  // What the allocated tree is, in tree ids: plain nodes (nested cluster sockets
  // included), PoB cluster node ids, mastery choices and the jewels in use.
  function sharedTree() {
    const st = S(), data = T().data;
    const nodes = result.nodes.map(i => data.nodes[i]).filter(n => n.type !== 'start').map(n => n.id);
    const clusterIds = [], jewels = {};
    for (const e of clusters.all) {
      if (!e.live) continue;
      if (st.jewels && st.jewels[e.socketId]) jewels[e.socketId] = pobJewel(data, e.jewel);
      for (const n of e.nodes) if (e.alloc.has(n.index)) (n.id >= 65536 ? clusterIds : nodes).push(n.id);
    }
    const have = new Set(nodes);
    const choices = Object.fromEntries(Object.entries(st.choices || {}).filter(([id]) => have.has(Number(id))));
    if (F('classes')) nodes.push(...ascNodeIds());
    const asc = st.ascendancy && T().ascInfo.get(st.ascendancy), bl = st.bloodline && T().ascInfo.get(st.bloodline);
    return { kind: state.kind, classIndex: F('classes') ? st.classIndex : 0,
      ascendancy: asc ? asc.index : 0, bloodline: bl ? bl.index : 0, ascendClassName: asc ? asc.name : 'None',
      nodes: [...new Set(nodes)], clusterIds: [...new Set(clusterIds)], choices, jewels };
  }
  // A jewel as PoB item lines: its enchant and notables; notables it has but
  // that weren't named are filled from what that enchant can roll.
  function pobJewel(data, j) {
    const type = j.skill ? ClusterLib.typeOf(data, j.kind, j.skill) : null;
    const names = (j.notableNames || []).slice(0, j.notables);
    if (type) for (const n of ClusterLib.notablesFor(data, j.kind, j.skill)) { if (names.length >= j.notables) break; if (!names.includes(n)) names.push(n); }
    return { kind: j.kind, passives: j.passives, notables: j.notables, sockets: j.sockets, label: j.label,
      enchant: type ? type.enchant : null, names, keystone: j.keystone };
  }
  const treeLink = () => TreeLink.encodeTreeLink(sharedTree());
  // Passive trees are shared as Path of Building codes. PoB has no atlas
  // tree, so the atlas still copies the official atlas link.
  async function shareCode() {
    if (state.kind === 'atlas') return treeLink();
    // PoE2: no Path of Building 2 code yet (waits for its 1.0 data); this app's own build code
    if (!F('pobCode')) return encode(buildObject());
    const t = sharedTree(), data = T().data;
    const b = S().build || {};
    const have = new Set(t.nodes);
    const socketItems = Object.fromEntries(Object.entries(b.socketItems || {}).filter(([id]) => have.has(Number(id))));
    return TreeLink.encodePob({ className: data.classes[t.classIndex], classId: t.classIndex, nodes: t.nodes,
      ascendClassId: t.ascendancy, secondaryAscendClassId: t.bloodline, ascendClassName: t.ascendClassName,
      level: b.level, items: b.items, socketItems, guardian: b.guardian, groups: b.groups, mainSocketGroup: (b.main || 0) + 1,
      clusterIds: t.clusterIds, choices: t.choices, jewels: t.jewels, url: treeLink(), pobConfig: b.config && b.config.pob, tattoos: b.tattoos });
  }
  function updateCopyLabel() {
    $('copyCode').textContent = state.kind === 'atlas' ? 'Copy atlas link' : F('pobCode') ? 'Copy PoB code' : 'Copy build code';
    $('copyCode').title = state.kind === 'atlas' ? 'Copies the official atlas tree link (Path of Building has no atlas tree)'
      : F('pobCode') ? 'Copies a Path of Building code: paste it into PoB with Import/Export > Import from code'
      : "Copies this planner's build code: paste it back here with Paste link / code. Path of Building 2 codes come after PoE2 1.0.";
  }
  $('copyCode').onclick = async () => {
    try {
      await navigator.clipboard.writeText(await shareCode());
      toast(state.kind === 'atlas' ? 'Atlas link copied' : F('pobCode') ? 'PoB code copied: in PoB use Import/Export Build > Import' : 'Build code copied: paste it here with Paste link / code');
    }
    catch (e) { toast('Clipboard not available'); }
  };
  $('pasteCode').onclick = async () => {
    let text = null;
    try { text = await navigator.clipboard.readText(); } catch (e) { /* clipboard read blocked */ }
    if (text && await importAny(text)) return;
    $('pasteBox').hidden = false;
    $('pasteText').focus();
  };
  // Accepts this app's build codes and tree links from other sites.
  function importText(text) {
    if (TreeLink.pobBytes(text)) return false;   // a PoB code: needs importAny
    try { loadBuild(decode(text)); return true; } catch (e) { /* not a planner code */ }
    try { return importTreeLink(text); } catch (e) { return false; }
  }
  // Also takes Path of Building codes and PoB share links (pobb.in, pastebin...).
  // Returns true when something loaded; shows its own message when a PoB import fails.
  async function importAny(text) {
    text = String(text || '').trim();
    const raw = TreeLink.pobRawUrl(text);
    if (raw) {
      toast('Downloading the Path of Building build…', 15000);
      let got;
      if (overlay && overlay.fetchPob) got = await overlay.fetchPob(raw);
      else {
        try { const res = await fetch(raw); got = res.ok ? { ok: true, text: await res.text() } : { ok: false, error: `the site answered ${res.status}` }; }
        catch (e) { got = { ok: false, error: 'the browser blocked the download' }; }
      }
      if (!got.ok) { toast(`Couldn't download that build (${got.error}). Open the link, copy the PoB code and paste that instead.`, 8000); return 'failed'; }
      text = got.text;
    }
    if (raw || TreeLink.pobBytes(text) || /<PathOfBuilding/i.test(text)) {
      let link = null;
      try { link = await TreeLink.decodePob(text); } catch (e) { link = null; }
      if (!link || !link.ids.length) { toast("That Path of Building build has no passive tree I can read.", 6000); return 'failed'; }
      if (!applyLink(link)) { toast('None of the nodes in that build are on the current passive tree.', 6000); return 'failed'; }
      return true;
    }
    return importText(text);
  }
  $('pasteLoad').onclick = async () => {
    const ok = await importAny($('pasteText').value);
    if (ok === true) { $('pasteBox').hidden = true; $('pasteText').value = ''; }
    else if (!ok) toast('Not a recognised build code or tree link');
  };
  $('mechAll').onclick = () => setGroups(mechanics.map((_, i) => i));
  $('mechNone').onclick = () => setGroups([]);
  $('mechAuto').onchange = e => {
    const st = S();
    st.autoSelect = e.target.checked;
    save();
    // switching it on adds the groups that are already highlighted
    if (st.autoSelect && st.highlight.length) {
      const on = st.highlight;
      st.highlight = [];
      setGroups(on);
    }
  };
  $('pasteCancel').onclick = () => { $('pasteBox').hidden = true; };
  window.addEventListener('keydown', e => {
    const typing = document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && !typing && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); redo(); }
    else if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').focus(); $('search').select(); }
    // PoE2: S / D / I on a hovered attribute passive picks its attribute
    const pick = { s: 'str', d: 'dex', i: 'int' }[e.key.toLowerCase()];
    if (pick && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && hover >= 0 && F('attributes') && T().data.nodes[hover].attr) {
      pushHistory();
      const st = S(), id = T().data.nodes[hover].id;
      st.attrs = st.attrs || {};
      if (pick === attrDefault() && !st.attrDefault) delete st.attrs[id]; else st.attrs[id] = pick;
      save(); renderPanel(); dirty = true;
      const r = canvas.getBoundingClientRect(), n = T().data.nodes[hover], [sx, sy] = toScreen(n.x, n.y);
      showTooltip(hover, sx, sy);
    }
  });
  window.addEventListener('resize', resize);

  // test hook
  window.__planner = { treeLink: () => treeLink(), shareCode, centerOn, screenOf: i => { const n = T().data.nodes[i]; const [x, y] = toScreen(n.x, n.y); return { x, y, scale: view.scale }; }, clusters: () => clusters, worldToScreen: (x, y) => toScreen(x, y), toggleClusterNode, openJewelDialog, setGroups, state: () => state, result: () => result, toggleTarget, toggleAvoid, switchTree, idxOf, trees, importText, importAny, runSearch };

  // Items and calculations panel (src/buildpanel.js)
  if (window.BuildPanel) BuildPanel.init({
    redraw: () => { dirty = true; },
    state: () => (state.kind === 'passive' ? S() : null),
    passive: () => state.passive,
    kind: () => state.kind,
    save, pushHistory, toast,
    treeLines, jewelSockets, classInfo: () => ({ index: state.passive.classIndex, name: DATA.passive.classes[state.passive.classIndex] }),
  });
  renderAscSelects();
  resize();
  fit();
  recompute();
  requestAnimationFrame(frame);
})();
