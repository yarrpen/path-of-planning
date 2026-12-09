/* Path of Exile jewel sockets on the passive tree: the jewel box (click a
   socket to pick a unique jewel right on the tree), jewel radius rings like
   PoB's, jewel art in the sockets and the socket tooltip that says what a
   jewel does to the passives in its radius. Installed by the core
   (src/core/app.js) on the PoE1 passive tree only. */
Games.define('poe1', (core, shared) => {
  'use strict';
  const { $, T, S, idxOf, toast, escHtml, radiusOf, toScreen, canvas, ctx, view } = core;
  shared.radiusPreview = null;   // { id: socket id, text, list (hovered in the box's list) }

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
  // A jewel socket by id: a tree socket, or one on a cluster jewel.
  //   -> { n (has x, y, name), i (tree index or undefined), hit ({e, n} for
  //   cluster sockets), on (allocated) } or null
  function socketRef(id) {
    if (id === null || id === undefined) return null;
    const i = idxOf(Number(id));
    if (i !== undefined) return { n: T().data.nodes[i], i, on: core.allocated.has(i) };
    for (const e of shared.clusters.all) for (const n of e.nodes) if (n.type === 'jewel' && n.socketId !== undefined && String(n.socketId) === String(id)) return { n, hit: { e, n }, on: !!(e.live && e.alloc.has(n.index)) };
    return null;
  }
  function drawJewelRadii(px) {
        const data = T().data, items = ((S().build || {}).socketItems) || {};
    const list = [];
    for (const [id, text] of Object.entries(items)) {
      const sr = socketRef(id);
      if (!sr || !sr.on || sr.hit) continue;   // radius effects never apply in cluster jewel sockets (game rule; PoB too)
      if (shared.radiusPreview && String(shared.radiusPreview.id) === String(id)) continue;
      const r = jewelRadius(text); if (r) list.push([sr.n, r, false]);
    }
    if (shared.radiusPreview) { const r = jewelRadius(shared.radiusPreview.text), sr = socketRef(shared.radiusPreview.id); if (r && sr && !sr.hit) list.push([sr.n, r, true]); }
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
      e.img.onload = () => { e.ok = true; core.redraw(); };
      e.img.src = url;
      artImgs.set(url, e);
    }
    return e.ok ? e.img : null;
  }
  // onClusters: draw the ones in cluster jewel sockets (after the clusters)
  function drawJewelArt(px, onClusters) {
    if (!window.BuildPanel) return;
    const data = T().data, items = ((S().build || {}).socketItems) || {};
    for (const id of Object.keys(items)) {
      const sr = socketRef(id);
      if (!sr || !!sr.hit !== !!onClusters) continue;
      const n = sr.n;
      const r = sr.hit ? Math.max(shared.clusterNodeRadius(n), 2.5 * px) : radiusOf(data, n);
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

  // ---------- jewel box: pick a unique jewel right on the tree ----------
  // Clicking a jewel socket selects it: a small box opens beside it (screen
  // sized, follows pan and zoom) with the socket's jewel and a unique search.
  // Clicking a socket that's already in the plan opens the box instead of
  // removing it; the box has "Remove socket" for that.
  let jewelBox = null;   // socket id
  function closeJewelBox() { if (jewelBox === null) return; jewelBox = null; if (shared.radiusPreview && shared.radiusPreview.list) shared.radiusPreview = null; core.redraw(); $('jewelBox').hidden = true; }
  function placeJewelBox() {
    if (jewelBox === null) return;
    const box = $('jewelBox'), sr = socketRef(jewelBox), n = sr && sr.n;
    if (!n) { closeJewelBox(); return; }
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
    core.closeChoiceBox();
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
      cur.innerHTML = `<div class="jbClu">Holds a ${escHtml(shared.jewelSummary(cj))}</div><button id="jbCluEdit" class="link">Change</button>`;
      $('jbCluEdit').onclick = () => { closeJewelBox(); shared.openJewelDialog(n.id, false); };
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
      el.onmouseenter = () => { shared.radiusPreview = { id: jewelBox, text: shown[Number(el.dataset.k)].text(), list: true }; core.redraw(); };
      el.onmouseleave = () => { if (shared.radiusPreview && shared.radiusPreview.list) shared.radiusPreview = null; core.redraw(); };
      el.onclick = () => {
        shared.radiusPreview = null;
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
  $('jbSearch').onblur = () => setTimeout(() => { $('jbList').hidden = true; if (shared.radiusPreview && shared.radiusPreview.list) { shared.radiusPreview = null; core.redraw(); } }, 150);
  $('jbSearch').onkeydown = e => {
    if (e.key === 'Escape') { e.stopPropagation(); closeJewelBox(); }
    if (e.key === 'Enter') { const f = $('jbList').querySelector('.uItem'); if (f) f.click(); }
    e.stopPropagation();   // typing here mustn't trigger tree hotkeys
  };
  $('jbClose').onclick = closeJewelBox;
  $('jbItems').onclick = () => { const id = jewelBox; closeJewelBox(); BuildPanel.openItemsAt('socket:' + id); };
  $('jbRemove').onclick = () => { const sr = socketRef(jewelBox); closeJewelBox(); if (!sr) return; if (sr.hit) shared.toggleClusterNode(Object.assign({ remove: true }, sr.hit)); else core.toggleTarget(sr.i); };
  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeJewelBox(); });
  canvas.addEventListener('mousedown', () => { if (document.activeElement === $('jbSearch')) $('jbSearch').blur(); });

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
    if (core.state.kind !== 'passive' || !window.BuildPanel) return '';
    const data = T().data, n = data.nodes[i];
    const it = BuildPanel.socketItem(n.id);
    if (!it) return '';
    const e = escHtml;
    let h = `<div class="tJewel"><div class="tjName r-${(it.rarity || 'normal').toLowerCase()}">${e(it.name)}</div>`;
    const rad = jewelRadius(it.text);
    if (!core.allocated.has(i)) return h + '<div class="trem">Not on the path, so the jewel does nothing yet.</div></div>';
    if (rad) {
      const [inner, outer] = rad;
      const inR = [];
      data.nodes.forEach((m, k) => { if (!m.asc && m.x !== undefined && k !== i && m.type !== 'mastery' && m.type !== 'jewel' && m.type !== 'start') { const d = Math.hypot(m.x - n.x, m.y - n.y); if (d <= outer && d >= inner) inR.push(k); } });
      const alloc = inR.filter(k => core.allocated.has(k));
      const attrs = (ks) => { const a = { S: 0, D: 0, I: 0 }; for (const k of ks) for (const l of data.nodes[k].s || []) for (const [re, f] of ATTR_RE) { const m = l.match(re); if (m) f(m, a); } return a; };
      const aA = attrs(alloc), aU = attrs(inR.filter(k => !core.allocated.has(k)));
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
      const fx = shared.radiusEffects(data, { [n.id]: it.text });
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

  Object.assign(shared, { socketRef, jewelRadius, openJewelBox, closeJewelBox });
  Object.defineProperty(shared, 'jewelBox', { get: () => jewelBox });

  return {
    drawBackdrop: drawJewelRadii,
    drawAfterNodes: px => drawJewelArt(px),
    drawOver: px => drawJewelArt(px, true),
    frame: on => (on ? placeJewelBox() : closeJewelBox()),
    closeBoxes: closeJewelBox,
    // a jewel socket: select it and open its box
    click(i, n) {
      const st = S();
      if (n.type === 'jewel' && window.BuildPanel) {
        const held = st.targets.includes(n.id) || (st.fixed || []).includes(n.id);
        if (held) { openJewelBox(n.id); return true; }
        core.toggleTarget(i);
        if (!shared.jewelDialogOpen()) openJewelBox(n.id);
        return true;
      }
      closeJewelBox();
      return undefined;
    },
    tooltipSocket: (n, i) => jewelTooltip(i),
    stateText: (n, isT, text) => (n.type === 'jewel' && text ? (isT ? 'Target (click to pick its jewel)' : text) : undefined),
  };
}, { kinds: ['passive'] });
