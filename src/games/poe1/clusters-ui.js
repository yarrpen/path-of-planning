/* Path of Exile cluster jewels on the passive tree.
   S().jewels says what sits in each cluster-capable socket; the expansion
   (nodes on the ring, laid out by src/games/poe1/clusters.js) is rebuilt
   from it whenever it changes. This module draws the expansions, handles
   clicks on their nodes, the "What goes in this socket?" dialog, the side
   panel list, and their part of solving, sharing and PoB imports. Installed
   by the core (src/core/app.js) on the PoE1 passive tree only. */
Games.define('poe1', (core, shared) => {
  'use strict';
  const { $, T, S, DATA, idxOf, pushHistory, save, recompute, toast, escHtml, ring, radiusOf, drawSprites, TYPE_COLOR, toWorld, canvas, centerOn, ctx, view } = core;

  const NO_CLUSTERS = { list: [], all: [], byId: new Map() };
  let clusters = NO_CLUSTERS;
  function refreshClusters() {
    clusters = T().data.cluster
      ? ClusterLib.allocate(ClusterLib.expandAll(T().data, S().jewels || {})) : NO_CLUSTERS;
    // an expansion is live when its socket is allocated
    const mark = (e, live) => {
      e.live = live;
      for (const c of e.children) mark(c, live && e.alloc.has(c.parentNode.index));
    };
    for (const e of clusters.list) mark(e, core.allocated.has(idxOf(e.socketId)));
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
        if (n.id === core.hoverExtra) ring(n.x, n.y, r + Math.max(10, 2 * px), '#ffffff', Math.max(8, 1.5 * px));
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
    if (at >= 0 && n.type === 'jewel' && n.socketId !== undefined && !hit.remove && window.BuildPanel) { shared.openJewelBox(n.socketId); return; }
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
    if (kind === 'regular') shared.openJewelBox(socketId);
  };

  $('clearClusters').onclick = () => { if (!Object.keys(S().jewels || {}).length) return; pushHistory(); S().jewels = {}; save(); recompute(); };

  // a cluster node as the core's hover / click target
  const hitOf = hit => hit && {
    key: hit.n.id,
    tooltip: (sx, sy) => clusterTooltip(hit, sx, sy),
    click: () => toggleClusterNode(hit),
  };
  const isInside = (x, e) => { for (let p = x.parentNode && clusters.all.find(y => y.nodes.includes(x.parentNode)); p; p = p.parentNode && clusters.all.find(y => y.nodes.includes(p.parentNode))) if (p === e) return true; return false; };
  // A jewel as PoB item lines: its enchant and notables; notables it has but
  // that weren't named are filled from what that enchant can roll.
  function pobJewel(data, j) {
    const type = j.skill ? ClusterLib.typeOf(data, j.kind, j.skill) : null;
    const names = (j.notableNames || []).slice(0, j.notables);
    if (type) for (const n of ClusterLib.notablesFor(data, j.kind, j.skill)) { if (names.length >= j.notables) break; if (!names.includes(n)) names.push(n); }
    return { kind: j.kind, passives: j.passives, notables: j.notables, sockets: j.sockets, label: j.label,
      enchant: type ? type.enchant : null, names, keystone: j.keystone };
  }

  Object.defineProperty(shared, 'clusters', { get: () => clusters });
  Object.assign(shared, {
    jewelSummary, clusterNodeRadius, openJewelDialog, toggleClusterNode,
    jewelDialogOpen: () => !$('jwDialog').hidden,
  });

  return {
    beforeSolve: refreshClusters,
    afterAlloc: refreshClusters,
    // a socket whose cluster jewel has targets must be on the path
    extraTargets(list) { for (const e of clusters.list) if (e.need) list.push(e.socketId); },
    extraCost: clusterCost,
    // the cheaper-alternative check after an import: the jewels it keeps
    altExtra(jewels) {
      const data = T().data;
      if (!data.cluster) return undefined;
      const exp = ClusterLib.allocate(ClusterLib.expandAll(data, jewels));
      return { targets: exp.list.filter(e => e.need).map(e => e.socketId), cost: exp.list.reduce((a, e) => a + e.cost, 0) };
    },
    drawOver: drawClusters,
    hitAt: (sx, sy) => hitOf(clusterAt(sx, sy)) || undefined,
    // Stat totals: cluster nodes giving the clicked stat
    statHits(ks, match) {
      const out = [];
      for (const e of clusters.all) for (const n of e.nodes) {
        if (ks ? n.type === 'keystone' && n.name === ks : match(n.sd)) out.push({ n, r: clusterNodeRadius(n), taken: !!(e.live && e.alloc.has(n.index)) });
      }
      return out;
    },
    // cluster jewel nodes with known stats (typed jewels, named notables)
    statLines(addAll, keystones) {
      for (const e of clusters.all) {
        if (!e.live) continue;
        for (const n of e.nodes) if (e.alloc.has(n.index) && n.sd) { if (n.type === 'keystone') keystones.push({ name: n.name, s: n.sd }); else addAll(n.sd); }
      }
    },
    // in-game overlay: cluster jewel nodes' steps follow the step that reaches the socket
    overlayPlan(steps, extra, clusterEdges) {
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
    },
    panel(on) {
      if (!on) { $('clusterSection').hidden = true; return; }
      // cluster jewel sockets with something chosen
      const jw = S().jewels || {};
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
    },
    targetRemoved(id, st) { if (st.jewels && st.jewels[id]) dropJewel(id); },
    // a cluster socket just added: ask what goes in it
    afterToggle(id, at, st) {
      const cs = T().data.cluster && T().data.cluster.sockets[id];
      if (at < 0 && cs && !(st.jewels && st.jewels[id])) openJewelDialog(id, true);
    },
    // sharing: allocated cluster nodes (PoB ids for the generated ones) and their jewels
    shareTree(t, st, data) {
      for (const e of clusters.all) {
        if (!e.live) continue;
        if (st.jewels && st.jewels[e.socketId]) t.jewels[e.socketId] = pobJewel(data, e.jewel);
        for (const n of e.nodes) if (e.alloc.has(n.index)) (n.id >= 65536 ? t.clusterIds : t.nodes).push(n.id);
      }
    },
    // PoB cluster jewels: rebuilt as expansions with the build's nodes as targets
    linkJewels(link, data, tree, targets) {
      if (!data.cluster || !link.clusterIds || !link.clusterIds.length) return undefined;
      const jewels = ClusterLib.fromPob(data, link.ids, link.clusterIds, link.clusterJewels);
      const nestedSockets = link.ids.filter(id => data.cluster.sockets[id] && data.cluster.sockets[id].parent !== undefined).length;
      for (const sid of Object.keys(jewels).map(Number)) if (tree.byId.has(sid) && !targets.includes(sid)) targets.push(sid);
      return { jewels, nestedSockets };
    },
    expose: { clusters: () => clusters, toggleClusterNode, openJewelDialog },
  };
}, { kinds: ['passive'] });
