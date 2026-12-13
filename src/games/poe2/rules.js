/* Path of Exile 2 rules for the planner's core (src/core/app.js).
   Everything the PoE2 passive tree does differently from the shared core:
   its sprite frames, weapon set passives, attribute passives, per-class
   passive overrides, the Oracle's hidden passives and ascendancy nodes
   that grant passive points. The core calls these hooks only while a
   PoE2 tree is open (see Games.define in src/core/games.js). */
Games.define('poe2', core => {
  'use strict';
  const { $, T, S } = core;

  // ---------- sprites ----------
  function nodeParts(data, n, alloc) {
    const ic = n.attr ? attrNode(n).ic : n.ic;
    const icon = ic !== undefined ? data.icons[ic] : null;
    const A = alloc ? 'Active' : 'Inactive';
    if (n.type === 'ascStart') return [['frame', 'AscendancyStartNode']];
    if (n.type === 'start') return [];
    if (n.asc !== undefined) {
      const big = n.type === 'notable' || n.mc;
      return [[(big ? 'notable' : 'normal') + A, icon], ['frame', `AscendancyFrame${big ? 'Notable' : 'Normal'}${alloc ? 'Allocated' : 'Unallocated'}`]];
    }
    switch (n.type) {
      case 'normal': return [['normal' + A, icon], ['frame', alloc ? 'PSSkillFrameActive' : 'PSSkillFrame']];
      case 'notable': return [['notable' + A, icon], ['frame', alloc ? 'NotableFrameAllocated' : 'NotableFrameUnallocated']];
      case 'keystone': return [['keystone' + A, icon], ['frame', alloc ? 'KeystoneFrameAllocated' : 'KeystoneFrameUnallocated']];
      case 'jewel': return [['frame', alloc ? 'JewelFrameAllocated' : 'JewelFrameUnallocated']];
      default: return [];
    }
  }

  // ---------- attribute passives: Strength, Dexterity or Intelligence, per node or the default ----------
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

  // ---------- class overrides: a few passives near each start change with the class ----------
  let overridesFor = null;
  function applyOverrides() {
    const t = T(), d = t.data, ci = S().classIndex;
    if (overridesFor === ci) return;
    overridesFor = ci;
    const ov = (d.classOverrides || [])[ci] || {};
    d.nodes.forEach(n => {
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

  // ---------- weapon sets ----------
  // Targets tagged set I or II; path nodes that only lead to one set's
  // targets are paid from that set's points. index -> 1 | 2
  let wsetOf = new Map();
  let wsetMode = 0;   // what a click adds: 0 shared, 1 set I, 2 set II
  const WSET_COLOR = { 1: '#e0735c', 2: '#5cc98a' };
  const WSET_NAME = { 1: 'Weapon set I', 2: 'Weapon set II' };
  function weaponSets() {
    wsetOf = new Map();
    const st = S(), tags = st.wsets || {};
    if (!Object.keys(tags).length) return;
    const root = core.rootIndex(), adj = new Map();
    for (const [a, b] of core.result.edges) { if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []); adj.get(a).push(b); adj.get(b).push(a); }
    // tags below each node: bit 1 shared target, bit 2 set I, bit 4 set II
    const below = new Map(), order = [], parent = new Map([[root, -1]]);
    for (let q = [root], k = 0; k < q.length; k++) { order.push(q[k]); for (const w of adj.get(q[k]) || []) if (!parent.has(w)) { parent.set(w, q[k]); q.push(w); } }
    const targetIdx = new Set([...st.targets, ...(st.fixed || [])].map(core.idxOf));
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

  // ---------- unlocks (1.0) ----------
  // uc.a: only with that ascendancy (the Oracle's hidden passives)
  // uc.e: revealed by a pick on a "choose one" node (Lessons in War's warbands)
  // uc.n: needs all of these passives allocated (added to the path for you)
  // ph: a placeholder shown until something is picked on node ph
  let effectOwner = null;   // pick id -> node id
  const ownerOf = e => {
    if (!effectOwner) { effectOwner = new Map(); for (const n of T().data.nodes) for (const c of n.choices || []) effectOwner.set(c.id, n.id); }
    return effectOwner.get(e);
  };
  const picked = e => String(S().choices[ownerOf(e)]) === String(e);
  const isHidden = n => {
    if (n.ph !== undefined) return S().choices[n.ph] !== undefined;
    if (!n.uc) return false;
    if (n.uc.a && S().ascendancy !== n.uc.a) return true;
    return !!(n.uc.e && !n.uc.e.some(picked));
  };
  // everything planned plus the passives planned ones need, over and over
  function withPrereqs(ids) {
    const data = T().data, all = new Set(ids);
    for (let list = [...all]; list.length;) {
      const next = [];
      for (const id of list) {
        const i = core.idxOf(id), n = i !== undefined && data.nodes[i];
        if (!n || !n.uc || isHidden(n)) continue;
        for (const x of n.uc.n) if (!all.has(x)) { all.add(x); next.push(x); }
      }
      list = next;
    }
    return all;
  }
  const planned = () => { const st = S(); return [...st.targets, ...(st.fixed || [])]; };

  // ---------- panel controls ----------
  for (const k of [0, 1, 2]) $('wsetMode' + k).onclick = () => { wsetMode = k; core.renderPanel(); };
  $('attrDefault').onchange = e => { core.pushHistory(); S().attrDefault = e.target.value; core.save(); core.renderPanel(); core.redraw(); };

  return {
    nodeParts,
    // attribute passives give what was picked
    nodeStats: n => (n.attr ? attrNode(n).s : undefined),
    // the Oracle's hidden passives exist only with the Oracle
    hidden: isHidden,
    beforeSolve: applyOverrides,
    // locked passives can't be walked through: hidden ones, and ones whose
    // needed passives aren't all in the plan
    avoid: list => {
      const all = withPrereqs(planned());
      T().data.nodes.forEach((n, i) => { if (n.uc && (isHidden(n) || !n.uc.n.every(x => all.has(x)))) list.push(i); });
    },
    // a planned passive brings the passives it needs (the Oracle's node, both
    // Champion notables for Master of the Arena...)
    ascWant: list => { for (const x of withPrereqs(list)) if (!list.includes(x)) list.push(x); },
    extraTargets: list => { for (const x of withPrereqs(planned())) list.push(x); },
    // a placeholder ("Warband: Training") stands for the node it hangs from
    click: (i, n) => {
      if (n.ph === undefined) return false;
      const j = core.idxOf(n.ph);
      if (j !== undefined) core.clickNode(j);
      return true;
    },
    afterSolve: weaponSets,
    // weapon set nodes come from their own points; some ascendancy nodes grant points
    budget: b => {
      const data = T().data;
      const inSet = [0, 0, 0];
      for (const v of wsetOf.values()) inSet[v]++;
      const granted = [...core.allocated].reduce((t, i) => t + (data.nodes[i].gp || 0), 0);
      b.used -= inSet[1] + inSet[2];
      b.total += granted;
      if (granted) b.ascNote += ` · +${granted} passive point${granted > 1 ? 's' : ''} from it`;
      b.inSet = inSet;
    },
    panel: (on, b) => {
      $('attrRow').hidden = !on;
      $('wsetRow').hidden = !on;
      if (!on) return;
      const data = T().data, sp = data.weaponSetPoints, inSet = b.inSet;
      $('wsetPoints').innerHTML = [1, 2].map(k => `<span class="${inSet[k] > sp ? 'over' : ''}" style="color:${WSET_COLOR[k]}">${WSET_NAME[k]}: ${inSet[k]} / ${sp}</span>`).join(' &middot; ');
      for (const k of [0, 1, 2]) $('wsetMode' + k).classList.toggle('active', wsetMode === k);
      $('attrDefault').value = attrDefault();
      const counts = { str: 0, dex: 0, int: 0 };
      for (const i of core.allocated) { const n = data.nodes[i]; if (n.attr) counts[attrOf(n)]++; }
      $('attrCount').textContent = Object.values(counts).some(Boolean) ? Object.entries(counts).filter(([, v]) => v).map(([k, v]) => `${v} ${ATTRS[k]}`).join(', ') : '';
    },
    // weapon set paths in their set's colour
    drawPaths: (edgeGeo, data) => {
      const ctx = core.ctx;
      for (const ws of wsetOf.size ? [1, 2] : []) {
        ctx.beginPath();
        for (const e of edgeGeo) {
          if (!core.allocatedEdges.has(e.a * 100000 + e.b) || (wsetOf.get(e.a) || wsetOf.get(e.b)) !== ws) continue;
          const A = data.nodes[e.a], B = data.nodes[e.b];
          ctx.moveTo(A.x, A.y);
          if (e.arc) ctx.arc(e.cx, e.cy, e.r, e.a1, e.a2, e.a2 < e.a1); else ctx.lineTo(B.x, B.y);
        }
        ctx.strokeStyle = WSET_COLOR[ws];
        ctx.stroke();
      }
    },
    targetColor: i => (wsetOf.has(i) ? WSET_COLOR[wsetOf.get(i)] : undefined),
    pathColor: i => (wsetOf.has(i) ? WSET_COLOR[wsetOf.get(i)] : undefined),
    tooltip: (n, i, esc) => {
      let html = '';
      if (n.attr) html += `<div class="trem">Attribute passive: ${ATTRS[attrOf(n)]}. Hover and press S, D or I to change it.</div>`;
      if (n.uc && n.uc.a) html += `<div class="trem">Only with the ${esc((T().ascInfo.get(n.uc.a) || {}).name || n.uc.a)} ascendancy</div>`;
      const nameOf = id => { const j = core.idxOf(id); return j === undefined ? String(id) : T().data.nodes[j].name; };
      if (n.uc && n.uc.n.length && !n.uc.a) html += `<div class="trem">Needs ${n.uc.n.map(x => esc(nameOf(x))).join(', ')} (added to your path)</div>`;
      if (n.uc && n.uc.e) html += `<div class="trem">Revealed by a pick on ${esc(nameOf(ownerOf(n.uc.e[0])))}</div>`;
      if (n.ph !== undefined) {
        html += `<div class="trem">Pick an option on ${esc(nameOf(n.ph))} to reveal its passives (click to choose). Here each one gives:</div>`;
        for (const v of n.phv || []) html += `<div class="tstat"><span style="color:#e0b45c">${esc(v.w)}</span>: <b>${esc(v.n)}</b>, ${esc(v.s.join(' '))}</div>`;
      }
      if (n.gp) html += `<div class="trem">Grants ${n.gp} passive skill point${n.gp > 1 ? 's' : ''}</div>`;
      if (wsetOf.has(i)) html += `<div class="trem" style="color:${WSET_COLOR[wsetOf.get(i)]}">${WSET_NAME[wsetOf.get(i)]}</div>`;
      return html;
    },
    // S / D / I on a hovered attribute passive picks its attribute
    key: (e, typing) => {
      const pick = { s: 'str', d: 'dex', i: 'int' }[e.key.toLowerCase()];
      const hover = core.hover;
      if (!pick || typing || e.ctrlKey || e.metaKey || e.altKey || hover < 0 || !T().data.nodes[hover].attr) return;
      core.pushHistory();
      const st = S(), id = T().data.nodes[hover].id;
      st.attrs = st.attrs || {};
      if (pick === attrDefault() && !st.attrDefault) delete st.attrs[id]; else st.attrs[id] = pick;
      core.save(); core.renderPanel(); core.redraw();
      const n = T().data.nodes[hover], [sx, sy] = core.toScreen(n.x, n.y);
      core.showTooltip(hover, sx, sy);
    },
    // a click in another set's mode moves the target to that set; returns true when handled
    toggleTarget: (n, at, st) => {
      const id = n.id;
      if (at >= 0 && ((st.wsets || {})[id] || 0) !== wsetMode) {
        st.wsets = st.wsets || {};
        if (wsetMode) st.wsets[id] = wsetMode; else delete st.wsets[id];
        core.save(); core.recompute();
        return true;
      }
      st.wsets = st.wsets || {};
      const removing = at >= 0 || (st.fixed || []).includes(id);
      if (!removing && wsetMode && !core.isAsc(n)) st.wsets[id] = wsetMode; else delete st.wsets[id];
      return false;
    },
    clear: (st, all) => { st.wsets = {}; if (all === 'character') { st.attrs = {}; st.attrDefault = null; } },
    saveBuild: (obj, st) => {
      obj.wsets = st.wsets && Object.keys(st.wsets).length ? st.wsets : undefined;
      obj.attrs = st.attrs && Object.keys(st.attrs).length ? st.attrs : undefined;
      obj.attrDefault = st.attrDefault || undefined;
    },
    loadBuild: (obj, st) => { st.wsets = obj.wsets || {}; st.attrs = obj.attrs || {}; st.attrDefault = obj.attrDefault || null; },
  };
}, { kinds: ['poe2'] });
