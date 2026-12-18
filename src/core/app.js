/* Path of Planning core: UI, rendering, pathing and state for every game.
   Game rules live in src/games/<game>/ modules (see the hooks below). */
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

  // GGG stat text uses [Key|Shown text], [Shown] and <style>{text} markup.
  const clean = s => s.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]|]+)\]/g, '$1').replace(/<[^<>{}]*>\{([^{}]*)\}/g, '$1');
  // a granted skill (PoE2): name, tags, description, numbers, what each part does
  const cleanSkill = sk => {
    if (sk.t) sk.t = clean(sk.t); if (sk.d) sk.d = clean(sk.d);
    sk.p = (sk.p || []).map(clean);
    for (const t of sk.tabs || []) t.l = t.l.map(clean);
  };
  const skillHtml = sk => {
    const e = x => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let h = `<div class="skill"><div class="skName">${e(sk.n)}</div>`;
    if (sk.t) h += `<div class="skTags">${e(sk.t)}</div>`;
    if (sk.p && sk.p.length) h += `<div class="skProps">${sk.p.map(e).join('<br>')}</div>`;
    if (sk.d) h += `<div class="skDesc">${e(sk.d)}</div>`;
    for (const t of sk.tabs || []) if (t.l.length) h += `<div class="skTab"><span class="skTabName">${e(t.n)}</span><br>${t.l.map(l => e(l).replace(/\n/g, ' ')).join('<br>')}</div>`;
    return h + '</div>';
  };
  for (const kind of KINDS) {
    for (const n of DATA[kind].nodes) {
      n.s = n.s.map(clean);
      if (n.choices) for (const c of n.choices) { c.s = c.s.map(clean); if (c.sk) cleanSkill(c.sk); for (const r of c.rv || []) r.s = r.s.map(clean); }
      for (const v of n.phv || []) v.s = v.s.map(clean);
      if (n.sk) cleanSkill(n.sk);
      if (n.rem) n.rem = n.rem.map(clean);
    }
    for (const o of DATA[kind].overrides || []) o.s = o.s.map(clean);
    // sprite sheets live in their game's folder (games/<game>/assets/)
    for (const sh of Object.values(DATA[kind].sprites.sheets)) sh.file = Games.GAMES[Games.gameOf(kind)].assets + sh.file;
  }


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
      img.onload = () => { img.ready = true; dirty = true; for (const m of modules) if (m.spritesLoaded) m.spritesLoaded(); };
      img.src = spriteUrl(file);
      images[file] = img;
    }
    return images[file];
  }
  // Which sprites make up a node: [sheet, key] for the icon, then the frame.
  // Each game's module knows its sprite sheets (src/games/*/).
  function nodeParts(data, n, alloc) {
    return firstOf(data.kind, 'nodeParts', data, n, alloc) || [];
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
    const tree = [];
    const ks = statKey.startsWith('ks:') ? statKey.slice(3) : null;
    for (let i = 0; i < data.nodes.length; i++) {
      const n = data.nodes[i];
      if (n.type === 'start' || n.type === 'label' || n.type === 'ascStart' || !nodeShown(n) || ascLocked(n)) continue;
      if (ks) { if (n.type === 'keystone' && n.name === ks) tree.push([i, false]); continue; }
      if (linesOf(nodeStats(n)).some(l => statKeyOf(l) === statKey)) { tree.push([i, false]); continue; }
      // masteries: any effect that gives it (counts as taken only if chosen)
      if (n.choices) {
        const c = n.choices.find(c => linesOf(c.s).some(l => statKeyOf(l) === statKey));
        if (c) tree.push([i, String(st.choices[n.id]) !== String(c.id)]);
      }
    }
    // nodes a game module adds (PoE1 cluster jewel nodes): [{n, r, taken}]
    const extra = gather('statHits', ks, lines => linesOf(lines).some(l => statKeyOf(l) === statKey));
    return { tree, extra };
  }
  let searchCursor = -1;
  let hover = -1;

  const T = () => trees[state.kind];
  const S = () => state[state.kind];
  // does the open tree have this feature? (src/games.js)
  const F = feature => Games.has(state.kind, feature);
  // ---------- game modules (src/games/*/): hooks the core calls on the open tree ----------
  // Each module is installed once with the core's interface (below) and says
  // which trees it serves. hook() calls every active module, first() returns
  // the first answer, collect() joins HTML, gather() joins lists. Hooks:
  //   sprites      nodeParts(data, n, alloc), spritesLoaded()
  //   nodes        hidden(n), nodeStats(n), dim(n, i)
  //   solving      beforeSolve(), extraTargets(list), avoid(list), ascWant(ids, st),
  //                afterSolve(), afterAlloc(), extraCost(), altExtra(jewels)
  //   drawing      drawBackdrop(px), drawPaths(edgeGeo, data), pathColor(i),
  //                drawBeforeNodes(px, visible), drawAfterNodes(px), drawOver(px), frame(on)
  //   input        click(i, n), hitAt(sx, sy) -> {key, tooltip, click}, key(e, typing),
  //                toggleTarget(n, at, st), targetRemoved(id, st), afterToggle(id, at, st), closeBoxes()
  //   tooltips     typeNote(n, esc), tooltip(n, i, esc), tooltipNote(n, i), tooltipSocket(n, i), stateText(n, isT, text)
  //   panel        panel(on, budget), budget(b), statHits(ks, match), statLines(addAll, keystones)
  //   state        clear(st, level), saveBuild(obj, st), loadBuild(obj, st)
  //   sharing      shareTree(t, st, data), shareCode(t), linkJewels(...), linkBuild(link, prev),
  //                overlayPlan(steps, extra, edges)
  //   expose       functions added to window.__planner (tests)
  let modules = [];
  const activeOn = kind => modules.filter(m => m.kinds.includes(kind));
  const hook = (name, ...a) => { for (const m of activeOn(state.kind)) if (m[name]) m[name](...a); };
  const first = (name, ...a) => firstOf(state.kind, name, ...a);
  function firstOf(kind, name, ...a) {
    for (const m of activeOn(kind)) if (m[name]) { const v = m[name](...a); if (v !== undefined) return v; }
    return undefined;
  }
  const collect = (name, ...a) => activeOn(state.kind).map(m => (m[name] ? m[name](...a) || '' : '')).join('');
  const gather = (name, ...a) => activeOn(state.kind).flatMap(m => (m[name] ? m[name](...a) || [] : []));
  // points the open tree spends outside the tree's own nodes (PoE1 cluster jewels)
  const extraCost = () => activeOn(state.kind).reduce((t, m) => t + (m.extraCost ? m.extraCost() : 0), 0);
  let hoverExtra = null;   // key of the hovered thing a game module drew (a cluster node)
  // PoE2 class starts are shared by two classes (Witch and Sorceress...)
  const classesOf = n => (Array.isArray(n.cls) ? n.cls : [n.cls]);
  // PoE2's export lists classes that aren't in the game yet: they have no ascendancies
  const playable = ci => T().data.kind !== 'poe2' || (T().data.ascendancies || []).some(a => a.cls === ci);
  const startName = n => { const d = T().data, l = classesOf(n).filter(playable); return (l.length ? l : classesOf(n)).map(ci => d.classes[ci]).join(' / '); };
  // nodes a game module hides (PoE2: the Oracle's hidden passives without the Oracle)
  const nodeShown = n => ascShown(n) && !first('hidden', n);
  // a node's stat lines (a game module can change them: PoE2 attribute picks)
  const nodeStats = n => first('nodeStats', n) || n.s;
  const save = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable */ } };
  const idxOf = id => T().byId.get(id);
  // Every ascendancy is shown (like Path of Building), but only the chosen
  // ascendancy and Bloodline can be allocated: the rest are drawn dimmed.
  const ascShown = n => n.asc === undefined || (F('classes') && T().ascInfo.has(n.asc));
  const ascActive = n => n.asc === undefined || (F('classes') && (n.asc === S().ascendancy || n.asc === S().bloodline));
  const ascLocked = n => n.asc !== undefined && !ascActive(n);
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
    hook('ascWant', planned, st);
    const want = [...new Set(planned)].map(idxOf).filter(i => i !== undefined && isAsc(data.nodes[i]) && ascActive(data.nodes[i]) && nodeShown(data.nodes[i]));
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
    hook('drawBackdrop', px);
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
    hook('drawPaths', edgeGeo, data);
    if (F('classes')) {
      for (const [on, locked] of [[false, true], [false, false], [true, false]]) {
        ctx.beginPath();
        for (const e of T().ascGeo) {
          if (e.hidden || !ascShown(data.nodes[e.a]) || ascLocked(data.nodes[e.a]) !== locked) continue;
          const k = Math.min(e.a, e.b) * 100000 + Math.max(e.a, e.b);
          if (ascEdgesOn.has(k) !== on) continue;
          const A = data.nodes[e.a], B = data.nodes[e.b];
          ctx.moveTo(A.x, A.y);
          if (e.arc) ctx.arc(e.cx, e.cy, e.r, e.a1, e.a2, e.a2 < e.a1); else ctx.lineTo(B.x, B.y);
        }
        ctx.strokeStyle = on ? '#e0b45c' : locked ? 'rgba(61,68,82,.45)' : '#3d4452';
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
    // game modules draw under the nodes (atlas: highlighted groups' glow)
    hook('drawBeforeNodes', px, visible);
    for (let i = 0; i < data.nodes.length; i++) {
      const n = data.nodes[i];
      if (!visible(n) || !nodeShown(n)) continue;
      const dim = first('dim', n, i);   // atlas: outside the highlighted groups
      ctx.globalAlpha = dim ? 0.25 : ascLocked(n) ? 0.35 : 1;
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
    hook('drawAfterNodes', px);
    function decorate(i, n, r) {
      const pc = first('pathColor', i);
      if (targets.has(i)) ring(n.x, n.y, r + Math.max(18, 3 * px), pc || '#ff8a3d', Math.max(14, 2.5 * px));
      else if (pc) ring(n.x, n.y, r + Math.max(10, 2 * px), pc, Math.max(8, 1.5 * px));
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
    // game modules draw over the tree (PoE1: cluster jewel expansions)
    hook('drawOver', px);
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
      for (const x of sh.extra) mark(x.n.x, x.n.y, Math.max(x.r, 2.5 * px), x.taken);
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
      // ascendancy names: the chosen ones always, the rest once their bubbles are big enough not to collide
      else if (n.type === 'ascStart') { show = !ascLocked(n) || ((T().ascInfo.get(n.asc) || {}).r || 0) * view.scale >= 45; font = 'bold 13px Segoe UI, sans-serif'; color = '#e0b45c'; }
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
        : n.type === 'ascStart' ? ((T().ascInfo.get(n.asc) || {}).name || n.name) + (S().bloodline === n.asc || ascLocked(n) ? '' : ` (${ascPoints}/${ASC_POINTS})`) : n.name;
      const w = ctx.measureText(label).width;
      ctx.fillRect(sx - w / 2 - 3, sy + r + 3, w + 6, 15);
      ctx.fillStyle = ascLocked(n) ? '#8a7a55' : color;
      ctx.fillText(label, sx, sy + r + 4);
    }
  }
  // Every ascendancy and Bloodline sits in an equal round bubble on a ring
  // round the tree, with the game's ascendancy art behind it when it's
  // loaded. The ones that aren't chosen are dimmed.
  function ascSheet(id) {
    const sheets = T().data.sprites.sheets;
    for (const [key, sh] of Object.entries(sheets)) if ((key === 'ascendancy' || /Bloodline$/.test(key)) && sh.coords['Classes' + id]) return sh;
    return null;
  }
  function drawAscendancyBackdrops(px) {
    const t = T(), st = S();
    for (const a of t.data.ascendancies || []) {
      const id = a.id;
      if (!a.bloodline && !playable(a.cls)) continue;
      ctx.globalAlpha = id === st.ascendancy || id === st.bloodline ? 1 : 0.4;
      const sh = ascSheet(id);
      const c = sh && sh.coords['Classes' + id];
      const img = c && sheetImage(sh.file);
      // every bubble is the same size: the art is scaled so its circle fills it
      // (PoE1's art has a frame round the circle: 0.92 of its size; PoE2's fills it)
      const r = a.r;
      const k = c ? 2 * r / ((t.data.ascArtFill || 0.92) * Math.min(c[2], c[3])) : 0;
      const w = c ? c[2] * k : 0, h = c ? c[3] * k : 0;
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
    ctx.globalAlpha = 1;
  }
  const escHtml = x => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function ring(x, y, r, color, w) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
  }
  function frame() {
    if (dirty) { dirty = false; draw(); for (const m of modules) if (m.frame) m.frame(m.kinds.includes(state.kind)); placeChoiceBox(); }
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
    hook('beforeSolve');
    const st = S();
    const root = rootIndex();
    // st.fixed: an imported tree kept as it was (every node required)
    // extraTargets: nodes a game module needs on the path (PoE1: sockets of cluster jewels with targets)
    const extra = [];
    hook('extraTargets', extra);
    const targets = [...new Set([...st.targets, ...(st.fixed || []), ...extra])]
      .map(idxOf).filter(i => i !== undefined && !isAsc(T().data.nodes[i]));
    solveAscendancies();
    const avoid = st.avoid.map(idxOf).filter(i => i !== undefined);
    hook('avoid', avoid);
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
    hook('afterSolve');
    allocated = new Set(res.nodes);
    for (const i of ascAllocated) allocated.add(i);
    // PoE2 atlas: league subtree starts are always allocated
    const extraRoots = T().data.extraRoots || [];
    for (const i of extraRoots) allocated.add(i);
    hook('afterAlloc');
    const key = (a, b) => Math.min(a, b) * 100000 + Math.max(a, b);
    allocatedEdges = new Set();
    for (const [a, b] of res.edges) {
      const k = key(a, b);
      if (T().edgeKeys.has(k)) { allocatedEdges.add(k); continue; }
      // a step out of a league subtree's start (the solver walks it from the root)
      const root = rootIndex(), v = a === root ? b : b === root ? a : -1;
      const sub = v < 0 ? undefined : extraRoots.find(r => T().edgeKeys.has(key(r, v)));
      if (sub !== undefined) { allocatedEdges.add(key(sub, v)); continue; }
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
      const orig = res.cost + extraCost();
      toast(`Imported ${from} as it is: ${orig} points` +
        (p.clusters ? ` (${extraCost()} in ${p.clusters} cluster jewel${p.clusters > 1 ? 's' : ''})` : '') +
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
    // what a game module keeps (PoE1: every allocated cluster jewel node)
    const ex = first('altExtra', jewels) || { targets: [], cost: 0 };
    const ids = [...new Set([...st.targets, ...ex.targets])];
    const targets = ids.map(idxOf).filter(i => i !== undefined && !isAsc(data.nodes[i]));
    const avoid = st.avoid.map(idxOf).filter(i => i !== undefined);
    const done = res => {
      altSolve = null;
      if (state.kind !== kind || !S().fixed) return;   // the user moved on
      const altCost = res.cost + ex.cost;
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
    // nodes a game module adds (PoE1 cluster jewel nodes and their steps)
    const extra = [], clusterEdges = [];
    hook('overlayPlan', steps, extra, clusterEdges);
    overlay.sendPlan({
      kind: state.kind, total: result.cost + extraCost(), steps, extra, clusterEdges,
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

  function renderPanel() {
    const { data } = T();
    const st = S();
    const game = Games.gameOf(state.kind), pending = Games.GAMES[game].pending || {};
    $('gamePoe1').classList.toggle('active', game === 'poe1');
    $('gamePoe2').classList.toggle('active', game === 'poe2');
    $('gamePoe2').hidden = !DATA.poe2;
    $('tabPassive').classList.toggle('active', !F('atlas'));
    $('tabAtlas').classList.toggle('active', F('atlas'));
    $('tabAtlas').classList.toggle('pending', !!pending.atlas);
    $('tabAtlas').title = pending.atlas || '';
    $('version').textContent = Games.TREES[state.kind].versionText(data.version);
    $('classRow').hidden = !F('classes');
    $('wipeAll').hidden = !F('classes');

    // points: game modules adjust them (PoE2: weapon set points, granted points)
    const budget = { used: result.cost + extraCost(), total: data.points, ascNote: '' };
    hook('budget', budget);
    const { used, total } = budget;
    // each module shows or hides its own panel rows
    for (const m of modules) if (m.panel) m.panel(m.kinds.includes(state.kind), budget);
    $('pointsUsed').textContent = used;
    $('pointsTotal').textContent = total;
    const over = used > total;
    $('pointsUsed').parentElement.classList.toggle('over', over);
    $('pointsBar').classList.toggle('over', over);
    $('pointsBar').style.width = Math.min(100, used / total * 100) + '%';
    const hasAsc = F('classes') && (st.ascendancy || st.bloodline);
    $('ascPoints').hidden = !hasAsc;
    if (hasAsc) {
      $('ascPoints').textContent = `Ascendancy: ${ascPoints} / ${ASC_POINTS} points` + (st.bloodline ? ' (Bloodline nodes share them)' : '') + budget.ascNote;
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
          save(); recompute(); renderStats();
        };
        li.appendChild(sel);
      }
      list.appendChild(li);
    }
    const un = result.unreachable || [];
    $('unreachable').hidden = !un.length;
    $('unreachable').textContent = un.length ? `Can't reach: ${un.map(i => data.nodes[i].name).join(', ')} (blocked by avoided nodes).` : '';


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
    renderStats();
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
    // stats from game modules (PoE1: cluster jewel nodes with known stats)
    hook('statLines', addAll, keystones);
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
        const all = h.tree.length + h.extra.length;
        const taken = h.tree.filter(([i, nc]) => allocated.has(i) && !nc).length + h.extra.filter(x => x.taken).length;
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

  // ---------- actions ----------

  // A click on a node: a game module can take it (PoE1: a jewel socket opens
  // its jewel box), a node with a choice opens its box, the rest toggle.
  function clickNode(i) {
    const n = T().data.nodes[i], st = S();
    // an ascendancy that isn't chosen: its start picks it (and its class); the rest are locked
    if (ascLocked(n)) {
      if (n.type === 'ascStart') pickAscendancy(n.asc);
      return;
    }
    if (first('click', i, n)) return;
    // nodes with a choice (masteries): open the effect list beside it
    if (n.choices && n.choices.length) {
      const held = st.targets.includes(n.id) || (st.fixed || []).includes(n.id) || (allocated.has(i) && st.choices[n.id] !== undefined);
      if (held) {
        // its box already open: a second click takes it off (and its pick)
        if (choiceBox === i) {
          closeChoiceBox();
          if (st.targets.includes(n.id) || (st.fixed || []).includes(n.id)) toggleTarget(i);
          else { pushHistory(); delete st.choices[n.id]; save(); recompute(); }
          return;
        }
        openChoiceBox(i); return;
      }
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
    hook('closeBoxes');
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
      b.innerHTML = c.s.filter(l => !(c.sk && /^Grants Skill:/.test(l))).map(l => escHtml(l)).join('<br>') + (c.sk ? skillHtml(c.sk) : '') + (c.rv ? `<div class="skill"><span class="skTabName">Reveals</span>${c.rv.map(r => `<br><b>${escHtml(r.n)}</b>: ${r.s.map(escHtml).join(' ')}`).join('')}</div>` : '') + (by && !on ? `<span class="by">Taken by another ${escHtml(by.name || 'node')} (click to move it here)</span>` : '');
      b.onclick = () => {
        pushHistory();
        if (on) delete st.choices[n.id];
        else {
          // already on another mastery of this kind: move it here
          if (by) delete st.choices[by.id];
          st.choices[n.id] = c.id;
        }
        // a pick can reveal or hide passives (PoE2 warbands): solve again
        save(); recompute(); renderPanel(); renderChoiceBox(); dirty = true;
      };
      box.appendChild(b);
    }
    $('cbNote').textContent = cur === undefined ? 'Click an effect to pick it' : 'Click the picked one to clear it, or the node again to remove it';
  }
  $('cbClose').onclick = closeChoiceBox;
  $('cbRemove').onclick = () => { const i = choiceBox; closeChoiceBox(); if (i !== null) toggleTarget(i); };
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeChoiceBox(); });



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
    // a game module can take the click (PoE2: move a target to another weapon set)
    if (first('toggleTarget', n, at, st)) return;
    if (at >= 0 || (st.fixed && st.fixed.includes(id))) {
      if (at >= 0) st.targets.splice(at, 1);
      delete st.choices[id];
      if (st.fixed) st.fixed = st.fixed.filter(x => x !== id);
      hook('targetRemoved', id, st);
    }
    else {
      st.targets.push(id);
      st.avoid = st.avoid.filter(x => x !== id);
    }
    save(); recompute();
    // PoE1: a cluster socket asks what goes in it
    hook('afterToggle', id, at, st);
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
  // Picks an ascendancy from the tree (a click on its start), switching class if needed.
  function pickAscendancy(id) {
    const a = T().ascInfo.get(id);
    if (!a) return;
    if (a.bloodline) { setAscendancy('bloodline', id); return; }
    if (a.cls !== S().classIndex) setClass(a.cls);
    setAscendancy('class', id);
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
    const obj = {
      app: 'poe-tree-planner', tree: state.kind, version: data.version,
      class: F('classes') ? data.classes[st.classIndex] : undefined,
      classIndex: st.classIndex, targets: st.targets, avoid: st.avoid, choices: st.choices,
      allocated: result.nodes.map(i => data.nodes[i].id), points: result.cost + extraCost(),
      jewels: st.jewels && Object.keys(st.jewels).length ? st.jewels : undefined,
      ascendancy: st.ascendancy || undefined, bloodline: st.bloodline || undefined, build: st.build || undefined,
    };
    hook('saveBuild', obj, st);
    return obj;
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
    };
    hook('loadBuild', obj, state[obj.tree]);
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
    // PoE1: PoB cluster jewels, rebuilt as expansions with the build's nodes as targets
    const lj = firstOf(kind, 'linkJewels', link, data, tree, targets) || { jewels: {}, nestedSockets: 0 };
    const { jewels, nestedSockets } = lj;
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
      build: firstOf(kind, 'linkBuild', link, prev.build),   // PoE1: items, skills and level from a PoB build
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
    // something a game module drew (a cluster jewel node) comes first
    const hc = first('hitAt', sx, sy);
    const hcId = hc ? hc.key : null;
    if (hcId !== hoverExtra) { hoverExtra = hcId; dirty = true; }
    const i = hc ? -1 : nodeAt(sx, sy);
    if (i !== hover) { hover = i; dirty = true; }
    canvas.classList.toggle('pointer', i >= 0 || !!hc);
    if (hc) hc.tooltip(sx, sy); else showTooltip(i, sx, sy);
  });
  window.addEventListener('mouseup', e => {
    if (!drag) return;
    const wasDrag = drag.moved;
    drag = null;
    canvas.classList.remove('dragging');
    if (wasDrag || e.target !== canvas) return;
    const rect = canvas.getBoundingClientRect();
    const hc = first('hitAt', e.clientX - rect.left, e.clientY - rect.top);
    if (hc) {
      if (e.button === 0) hc.click();
      const again = first('hitAt', e.clientX - rect.left, e.clientY - rect.top);
      if (again) again.tooltip(e.clientX - rect.left, e.clientY - rect.top);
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
    const hc = first('hitAt', t.x, t.y);
    if (hc) { if (!longPress) hc.click(); const again = first('hitAt', t.x, t.y); if (again) again.tooltip(t.x, t.y); return; }
    const i = nodeAt(t.x, t.y);
    if (i < 0) return;
    if (longPress) toggleAvoid(i); else clickNode(i);
    hover = i; dirty = true;
    showTooltip(i, t.x, t.y);
  }, { passive: false });
  canvas.addEventListener('touchcancel', () => { touch = null; });
  canvas.addEventListener('mouseleave', () => { $('tooltip').hidden = true; if (hover !== -1 || hoverExtra !== null) { hover = -1; hoverExtra = null; dirty = true; } });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });


  function showTooltip(i, sx, sy) {
    const tip = $('tooltip');
    if (i < 0) { tip.hidden = true; return; }
    const n = T().data.nodes[i];
    const st = S();
    const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    let html = `<div class="tname">${esc(n.type === 'start' && n.cls !== undefined ? startName(n) + ' start' : n.name || '(unnamed)')}</div>`;
    html += `<div class="ttype">${TYPE_NAME[n.type]}${collect('typeNote', n, esc)}</div>`;
    for (const s of nodeStats(n)) html += `<div class="tstat">${esc(s)}</div>`;
    if (n.sk) html += skillHtml(n.sk);
    html += collect('tooltip', n, i, esc);
    if (n.choices) {
      const chosen = st.choices[n.id];
      html += `<div class="trem">${n.type === 'mastery' ? 'Mastery effects' : 'Options'}:</div>`;
      for (const c of n.choices) html += `<div class="tstat"${c.id === chosen ? ' style="color:#e0b45c"' : ''}>&bull; ${esc(c.s.join(' '))}</div>`;
      const pick = n.choices.find(c => c.id === chosen);
      if (pick && pick.sk) html += skillHtml(pick.sk);
    }
    if (n.rem) for (const s of n.rem) html += `<div class="trem">${esc(s)}</div>`;
    const isT = st.targets.includes(n.id), isA = st.avoid.includes(n.id);
    let stateText = isT ? 'Target (click to remove)' : isA ? 'Avoided (right click to allow)'
      : allocated.has(i) ? 'On path' : '';
    if (n.type === 'start' && F('classes') && !classesOf(n).includes(st.classIndex)) stateText = 'Click to switch to this class';
    if (ascLocked(n)) {
      const a = T().ascInfo.get(n.asc) || {};
      const other = !a.bloodline && a.cls !== st.classIndex ? ` (${T().data.classes[a.cls]})` : '';
      stateText = n.type === 'ascStart' ? `Click to pick ${esc(a.name || n.asc)}${other}` : `Locked: pick ${esc(a.name || n.asc)}${other} to allocate (click its start)`;
    }
    // game modules: a timeless jewel preview, what a socket's jewel does
    html += collect('tooltipNote', n, i);
    if (n.type === 'jewel') html += collect('tooltipSocket', n, i);
    const st2 = first('stateText', n, isT, stateText);
    if (st2 !== undefined) stateText = st2;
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
    switchTree(Games.GAMES[gameKind()].trees.find(k => Games.has(k, 'atlas')));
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
    st.targets = []; st.fixed = []; st.choices = {}; st.jewels = {};
    hook('clear', st, 'tree');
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
    hook('clear', st, 'character');
    st.classIndex = d.classIndex; st.ascendancy = null; st.bloodline = null; delete st.build;
    $('classSelect').value = st.classIndex;
    save(); renderAscSelects(); recompute();
    toast('Wiped the tree and character (Ctrl+Z to undo)');
  };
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
    hook('shareTree', { nodes, clusterIds, jewels }, st, data);   // PoE1: cluster jewel nodes
    const have = new Set(nodes);
    const choices = Object.fromEntries(Object.entries(st.choices || {}).filter(([id]) => have.has(Number(id))));
    if (F('classes')) nodes.push(...ascNodeIds());
    const asc = st.ascendancy && T().ascInfo.get(st.ascendancy), bl = st.bloodline && T().ascInfo.get(st.bloodline);
    return { kind: state.kind, classIndex: F('classes') ? st.classIndex : 0,
      ascendancy: asc ? asc.index : 0, bloodline: bl ? bl.index : 0, ascendClassName: asc ? asc.name : 'None',
      nodes: [...new Set(nodes)], clusterIds: [...new Set(clusterIds)], choices, jewels };
  }
  const treeLink = () => TreeLink.encodeTreeLink(sharedTree());
  // Passive trees are shared as Path of Building codes. PoB has no atlas
  // tree, so the atlas still copies the official atlas link.
  async function shareCode() {
    if (state.kind === 'atlas') return treeLink();
    // PoE1: a Path of Building code (src/games/poe1/build.js)
    const own = first('shareCode', sharedTree());
    if (own !== undefined) return own;
    // PoE2: no Path of Building 2 code yet (waits for its 1.0 data); this app's own build code
    return encode(buildObject());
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
  $('pasteCancel').onclick = () => { $('pasteBox').hidden = true; };
  window.addEventListener('keydown', e => {
    const typing = document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && !typing && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); redo(); }
    else if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').focus(); $('search').select(); }
    hook('key', e, typing);
  });
  window.addEventListener('resize', resize);

  // game modules (src/games/*/): they get this view of the core, plus an
  // object shared by the modules of the same game
  const core = {
    $, DATA, T, S, F, idxOf, treeLink, rootIndex, isAsc, nodeShown, toScreen, toWorld, centerOn, showTooltip, pushHistory, save, toast, escHtml,
    renderPanel, renderStats, recompute, toggleTarget, closeChoiceBox, clickNode, openChoiceBox,
    ring, radiusOf, drawSprites, sheetImage, TYPE_COLOR, canvas, ctx, view,
    redraw: () => { dirty = true; },
    get state() { return state; }, get result() { return result; }, get allocated() { return allocated; },
    get allocatedEdges() { return allocatedEdges; }, get hover() { return hover; }, get hoverExtra() { return hoverExtra; },
  };
  const shared = {};
  modules = Games.factories.map(([game, make, opts]) => {
    const m = make(core, shared[game] || (shared[game] = {})) || {};
    return Object.assign({ kinds: (opts && opts.kinds) || Games.GAMES[game].trees }, m);
  });

  // test hook
  window.__planner = { treeLink: () => treeLink(), shareCode, centerOn, screenOf: i => { const n = T().data.nodes[i]; const [x, y] = toScreen(n.x, n.y); return { x, y, scale: view.scale }; }, worldToScreen: (x, y) => toScreen(x, y), state: () => state, result: () => result, toggleTarget, toggleAvoid, switchTree, idxOf, trees, importText, importAny, runSearch };
  for (const m of modules) Object.assign(window.__planner, m.expose || {});

  renderAscSelects();
  resize();
  fit();
  recompute();
  requestAnimationFrame(frame);
})();
