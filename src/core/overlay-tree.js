/* Path overlay: draws the planned path over the game's own tree. It is lined
   up from a screenshot (Ctrl+Shift+S) or by hand, then follows the mouse:
   drags move it 1:1 and wheel notches zoom it by a learned factor. Movement is
   a GPU transform of the last drawing, so it keeps up with the mouse; a full
   redraw happens once the mouse settles. */
(function () {
  'use strict';
  const DATA = window.TREE_DATA;
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const api = window.overlayApi;

  const index = {};
  for (const kind of Object.keys(DATA)) {
    const m = new Map();
    DATA[kind].nodes.forEach((n, i) => m.set(n.id, i));
    const edgeKeys = new Set(DATA[kind].edges.map(([a, b]) => a * 100000 + b));
    index[kind] = { byId: m, edgeKeys };
    if (DATA[kind].edgeArcs) {
      DATA[kind]._arcs = new Map();
      DATA[kind].edges.forEach(([a, b], k) => { const c = DATA[kind].edgeArcs[k]; if (c) DATA[kind]._arcs.set(Math.min(a, b) * 100000 + Math.max(a, b), c); });
    }
  }

  let d = null;           // latest update from the main process
  let t = null;           // current alignment {scale, tx, ty}
  let drawnT = null;      // alignment the canvas was last drawn at
  let unsure = false;     // zoomed with an unlearned zoom step: drawn faded
  let saveTimer = null;

  function defaultAlign(kind) {
    const [x0, y0, x1, y1] = DATA[kind].bounds;
    const W = window.innerWidth, H = window.innerHeight;
    const scale = Math.min(W / (x1 - x0), H / (y1 - y0)) * 0.9;
    return { scale, tx: W / 2 - (x0 + x1) / 2 * scale, ty: H / 2 - (y0 + y1) / 2 * scale };
  }
  function setAlign(next, confirmed) {
    t = next;
    if (confirmed !== false) { since = fresh(t); unsure = false; }
    clearTimeout(saveTimer);
    const kind = d.kind;
    saveTimer = setTimeout(() => api.saveAlign(kind, t), 250);
    draw();
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    draw();
  }

  function edgePath(data, a, b) {
    const A = data.nodes[a], B = data.nodes[b];
    ctx.moveTo(A.x, A.y);
    // PoE2 data lists each curved edge's arc centre
    const c = data._arcs && data._arcs.get(Math.min(a, b) * 100000 + Math.max(a, b));
    if (c) {
      const r = Math.hypot(A.x - c[0], A.y - c[1]), a1 = Math.atan2(A.y - c[1], A.x - c[0]);
      let dlt = Math.atan2(B.y - c[1], B.x - c[0]) - a1;
      while (dlt > Math.PI) dlt -= 2 * Math.PI;
      while (dlt < -Math.PI) dlt += 2 * Math.PI;
      ctx.arc(c[0], c[1], r, a1, a1 + dlt, dlt < 0);
    } else if (A.g === B.g && A.o === B.o && A.o > 0) {
      const g = data.groups[A.g];
      const r = data.radii[A.o];
      const a1 = Math.atan2(A.y - g.y, A.x - g.x);
      let dlt = Math.atan2(B.y - g.y, B.x - g.x) - a1;
      while (dlt > Math.PI) dlt -= 2 * Math.PI;
      while (dlt < -Math.PI) dlt += 2 * Math.PI;
      ctx.arc(g.x, g.y, r, a1, a1 + dlt, dlt < 0);
    } else ctx.lineTo(B.x, B.y);
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    clearTimeout(redrawTimer); redrawTimer = null;
    canvas.style.transform = '';
    canvas.style.opacity = unsure ? '0.55' : '1';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!d || !t) return;
    drawnT = { ...t };
    const data = DATA[d.kind];
    const { byId, edgeKeys } = index[d.kind];
    const px = 1 / t.scale; // one screen pixel in tree units
    ctx.setTransform(t.scale * dpr, 0, 0, t.scale * dpr, t.tx * dpr, t.ty * dpr);
    ctx.lineCap = 'round';

    // align mode: the whole tree, faintly, to match against the game
    if (d.alignMode) {
      ctx.strokeStyle = 'rgba(120, 200, 255, 0.55)';
      ctx.lineWidth = 1.5 * px;
      ctx.beginPath();
      for (const [a, b, gate] of data.edges) {
        if (gate || data.nodes[a].type === 'mastery' || data.nodes[b].type === 'mastery') continue;
        edgePath(data, a, b);
      }
      ctx.stroke();
      ctx.fillStyle = 'rgba(120, 200, 255, 0.8)';
      for (const n of data.nodes) {
        if (n.type === 'label' || n.asc !== undefined) continue;   // ascendancies sit in their own panel in game
        const r = (n.type === 'keystone' ? 6 : n.type === 'notable' || n.type === 'start' ? 4.5 : 2.5) * px;
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
      }
    }

    const plan = d.plan;
    if (!plan || !plan.steps || !plan.edges) return;
    const taken = new Set(d.taken || []);
    const stepOf = new Map();
    plan.steps.forEach((s, k) => { for (const id of s.nodes || [s.id]) stepOf.set(id, k); });
    const nextIdx = plan.steps.findIndex(s => !taken.has(s.id));
    const stateOf = k => (k < 0 ? 'done' : taken.has(plan.steps[k].id) ? 'done' : k === nextIdx ? 'next' : 'later');
    // single nodes clicked in game, plus everything in ticked steps
    const alloc = new Set(d.nodes || []);
    if (plan.root !== undefined) alloc.add(plan.root);
    plan.steps.forEach(s => { if (taken.has(s.id)) for (const id of s.nodes || [s.id]) alloc.add(id); });
    const isAlloc = id => !stepOf.has(id) || alloc.has(id);
    // cluster jewel nodes come with the plan (they aren't in the tree data)
    const extra = new Map((plan.extra || []).map(n => [n.id, n]));
    const nodeOf = id => { const i = byId.get(id); return i !== undefined ? data.nodes[i] : extra.get(id); };
    const style = {
      done: { color: 'rgba(110, 212, 110, 0.55)', width: 4 },
      later: { color: 'rgba(255, 138, 61, 0.85)', width: 4 },
      next: { color: 'rgba(255, 214, 90, 1)', width: 7 },
    };

    for (const st of ['done', 'later', 'next']) {
      ctx.beginPath();
      const dashed = [];
      for (const [ida, idb] of plan.edges) {
        const a = byId.get(ida), b = byId.get(idb);
        if (a === undefined || b === undefined) continue;
        const k = Math.max(stepOf.has(ida) ? stepOf.get(ida) : -1, stepOf.has(idb) ? stepOf.get(idb) : -1);
        const es = isAlloc(ida) && isAlloc(idb) ? 'done' : stateOf(k) === 'done' ? 'next' : stateOf(k);
        if (es !== st) continue;
        const key = Math.min(a, b) * 100000 + Math.max(a, b);
        if (edgeKeys.has(key)) edgePath(data, a, b); else dashed.push([a, b]); // gateway hop
      }
      for (const ce of plan.clusterEdges || []) {
        const A = nodeOf(ce.a), B = nodeOf(ce.b);
        if (!A || !B) continue;
        const k = Math.max(stepOf.has(ce.a) ? stepOf.get(ce.a) : -1, stepOf.has(ce.b) ? stepOf.get(ce.b) : -1);
        const es = isAlloc(ce.a) && isAlloc(ce.b) ? 'done' : stateOf(k) === 'done' ? 'next' : stateOf(k);
        if (es !== st) continue;
        ctx.moveTo(A.x, A.y);
        if (ce.arc) ctx.arc(ce.arc.cx, ce.arc.cy, ce.arc.r, ce.arc.a1, ce.arc.a2, ce.arc.a2 < ce.arc.a1);
        else ctx.lineTo(B.x, B.y);
      }
      // dark outline first so the line reads on bright game art
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = (style[st].width + 4) * px;
      ctx.stroke();
      if (st === 'next') { ctx.shadowColor = 'rgba(255, 200, 60, 0.9)'; ctx.shadowBlur = 12; }
      ctx.strokeStyle = style[st].color;
      ctx.lineWidth = style[st].width * px;
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (dashed.length) {
        ctx.setLineDash([10 * px, 8 * px]);
        ctx.beginPath();
        for (const [a, b] of dashed) { ctx.moveTo(data.nodes[a].x, data.nodes[a].y); ctx.lineTo(data.nodes[b].x, data.nodes[b].y); }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // nodes on the path
    for (const [id, k] of stepOf) {
      const n = nodeOf(id);
      if (!n) continue;
      ctx.beginPath();
      ctx.arc(n.x, n.y, 3.5 * px, 0, Math.PI * 2);
      ctx.fillStyle = style[isAlloc(id) ? 'done' : stateOf(k)].color;
      ctx.fill();
    }

    // targets: rings with their step number
    plan.steps.forEach((s, k) => {
      const n = nodeOf(s.id);
      if (!n) return;
      const st = stateOf(k);
      const r = Math.max(14 * px, (n.type === 'keystone' ? 80 : n.type === 'notable' ? 56 : 40));
      ctx.beginPath();
      ctx.arc(n.x, n.y, st === 'next' ? r * 1.15 : r, 0, Math.PI * 2);
      ctx.strokeStyle = style[st].color;
      ctx.lineWidth = (st === 'next' ? 4 : 2.5) * px;
      ctx.stroke();
      // step number badge
      const bx = n.x + r * 0.8, by = n.y - r * 0.8;
      ctx.beginPath();
      ctx.arc(bx, by, 10 * px, 0, Math.PI * 2);
      ctx.fillStyle = st === 'done' ? 'rgba(40, 90, 40, 0.9)' : st === 'next' ? '#ffd65a' : 'rgba(20, 20, 24, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = style[st].color;
      ctx.stroke();
      ctx.fillStyle = st === 'next' ? '#1a1306' : '#f2eee4';
      ctx.font = `bold ${12 * px}px Segoe UI, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(k + 1), bx, by + 0.5 * px);
    });
  }

  // Fast path while the mouse moves: transform the existing drawing on the GPU
  // (one cheap update per frame), and redraw properly once it settles.
  let frame = null, redrawTimer = null;
  function moved() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = null;
      if (!drawnT || !t) { draw(); return; }
      const k = t.scale / drawnT.scale;
      canvas.style.transform = `matrix(${k},0,0,${k},${t.tx - drawnT.tx * k},${t.ty - drawnT.ty * k})`;
      canvas.style.opacity = unsure ? '0.55' : '1';
    });
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(draw, 140);
  }

  api.onUpdate(update => {
    const kindChanged = !d || d.kind !== update.kind;
    if (d && d.alignMode && !update.alignMode && !kindChanged && t) {   // a hand lineup just ended
      if (calib) {
        if (calibEsc) { calibEsc = false; setTimeout(calibCancel, 0); }
        else setTimeout(calibAligned, 0);
      } else rememberFar(t);
    }
    d = update;
    if (kindChanged || !t) {
      const a = update.align;
      const sane = a && isFinite(a.scale) && a.scale > 0.005 && a.scale < 5 && Math.abs(a.tx) < 1e6 && Math.abs(a.ty) < 1e6;
      t = sane ? a : defaultAlign(update.kind);
      since = fresh(sane ? t : null);
      console.warn(`[overlay] tree ${update.kind}, plan ${update.plan ? (update.plan.steps || []).length + ' steps' : 'none'}, lineup ${sane ? JSON.stringify(a) : 'default'}`);
      model = loadModel(update.kind);
      if (calib) { calib = null; api.setCalibrating(false); say('Zoom calibration cancelled (tree changed).', 4000); }
      setTimeout(reportZoom, 0);
    }
    document.body.classList.toggle('align', !!d.alignMode);
    document.getElementById('help').hidden = !d.alignMode || !!calib;
    document.getElementById('helpTree').textContent = d.label || (d.kind === 'atlas' ? 'atlas tree' : 'passive tree');
    for (const k of ['snap', 'align']) for (const el of document.querySelectorAll('.hk-' + k)) {
      const v = (d.hotkeys || {})[k];
      el.textContent = v ? v.replace('CommandOrControl', 'Ctrl') : '(unbound)';
    }
    draw();
  });

  // ---------- snapping to a screenshot ----------
  const banner = document.createElement('div');
  const bannerCss = 'position:absolute;top:14px;left:50%;transform:translateX(-50%);padding:6px 14px;' +
    'border-radius:8px;background:rgba(10,11,15,.9);border:1px solid #e0b45c;font-size:13px;pointer-events:none;display:none';
  banner.style.cssText = bannerCss;
  document.body.appendChild(banner);
  let bannerTimer = null;
  function say(text, ms) {
    banner.textContent = text;
    banner.style.display = 'block';
    clearTimeout(bannerTimer);
    if (ms) bannerTimer = setTimeout(() => { banner.style.display = 'none'; }, ms);
  }

  // ---------- following the mouse ----------
  // Zoom model, learned per tree from background checks: each wheel notch
  // multiplies the zoom by exp(-rotation * logf), about the cursor or the
  // screen centre, within the game's zoom limits.
  let model = null;
  function loadModel(kind) {
    try { const m = JSON.parse(localStorage.getItem('zoom3-' + kind)); if (m && isFinite(m.logf)) return m; } catch (e) { /* ignore */ }
    return { logf: 0.1, n: 0, votes: { cursor: 0, centre: 0 }, min: null, max: null, gain: 1, gn: 0, far: null };
  }
  function saveModel() { if (d) try { localStorage.setItem('zoom3-' + d.kind, JSON.stringify(model)); } catch (e) { /* ignore */ } clearTimeout(saveModel.t); saveModel.t = setTimeout(() => reportZoom(), 300); }
  const anchorOf = m => m.anchor || (m.votes.centre > m.votes.cursor ? 'centre' : 'cursor');
  // what happened since the last confirmed lineup (for learning)
  let since = fresh(null);
  function fresh(base) { return { base: base && { ...base }, rots: 0, events: [], dragged: false, mx: 0, my: 0 }; }

  // The most zoomed-out lineup seen. Fully zoomed out the game always uses the
  // same zoom, and it's the view the matcher finds hardest, so it's kept and
  // reused: scrolling all the way out jumps straight to it.
  function rememberFar(a) {
    if (!model || !a) return;
    if (!model.far || a.scale <= model.far.scale * 1.02) { model.far = { scale: a.scale, tx: a.tx, ty: a.ty }; saveModel(); }
  }
  function zoomStep(a, e, m, anchor) {
    let s = a.scale * Math.exp(-e.rot * m.logf);
    // reaching the known zoom-out limit: use the remembered view
    if (m.max && s > m.max) s = Math.max(a.scale, m.max);
    if (m.min && s < m.min) s = Math.min(a.scale, m.min);
    const k = s / a.scale;
    // the game zooms around the cursor, the screen centre, or a fixed point
    const fixed = anchor && typeof anchor === 'object';
    const ax = fixed ? anchor.x : anchor === 'centre' ? window.innerWidth / 2 : e.x;
    const ay = fixed ? anchor.y : anchor === 'centre' ? window.innerHeight / 2 : e.y;
    return { scale: s, tx: ax - (ax - a.tx) * k, ty: ay - (ay - a.ty) * k };
  }

  api.onPan(({ dx, dy }) => {
    if (!t || !d || d.alignMode) return;
    if (calib) {
      if (calib.phase !== 'pan') return;          // no dragging during the zoom steps
      calib.mx += dx; calib.my += dy;
      t = { scale: t.scale, tx: t.tx + dx, ty: t.ty + dy };
      moved();
      calibSay(`ZOOM CALIBRATION — drag measured: ${Math.round(Math.hypot(calib.mx, calib.my))} px. Let go and the last lineup starts in 2 seconds.`);
      clearTimeout(advanceTimer);
      return;
    }
    const g = model ? model.gain : 1;
    t = { scale: t.scale, tx: t.tx + dx * g, ty: t.ty + dy * g };
    since.dragged = true; since.mx += dx; since.my += dy;
    since.events.push({ pan: true, dx, dy });
    moved();
  });
  // A plain click on a step's target node in game ticks that step off. The
  // click is matched against the drawing, so the lineup has to be right.
  api.onClick(({ x, y }) => {
    if (!t || !d || d.alignMode || !d.plan || !d.plan.steps) return;
    const data = DATA[d.kind], { byId } = index[d.kind];
    const taken = new Set(d.taken || []);
    const have = new Set(d.nodes || []);
    const wx = (x - t.tx) / t.scale, wy = (y - t.ty) / t.scale;
    const extra = new Map((d.plan.extra || []).map(n => [n.id, n]));
    // every node on the path counts, travel nodes too. Hit radius: the
    // node's size, but at least 14 screen px; nearest node wins.
    let hit = null, hitStep = null, bestD = Infinity;
    for (const s of d.plan.steps) {
      if (taken.has(s.id)) continue;
      for (const id of s.nodes || [s.id]) {
        if (have.has(id) || id === d.plan.root) continue;
        const i = byId.get(id);
        const n = i !== undefined ? data.nodes[i] : extra.get(id);
        if (!n) continue;
        const r = Math.max(14 / t.scale, n.type === 'keystone' ? 80 : n.type === 'notable' ? 60 : 45);
        const dist = Math.hypot(n.x - wx, n.y - wy);
        if (dist < r && dist < bestD) { bestD = dist; hit = { id, name: n.name || 'node' }; hitStep = s; }
      }
    }
    console.warn(`[overlay] click at ${Math.round(x)},${Math.round(y)}: ${hit ? 'allocated ' + hit.name : 'no path node there'}`);
    if (!hit) return;
    if (hit.id === hitStep.id) { api.toggleStep(hitStep.id); say(`Ticked off: ${hitStep.name}`, 1500); }
    else { api.allocateNode(hit.id); say(`Allocated: ${hit.name}`, 1200); }
  });
  api.onPanEnd(() => {
    if (calib && calib.phase === 'pan' && Math.hypot(calib.mx, calib.my) > 50) { clearTimeout(advanceTimer); advanceTimer = setTimeout(advanceCalib, ADVANCE_MS); }
  });
  let zoomLogged = 0;
  api.onZoom(e => {
    if (zoomLogged < 40) { zoomLogged++; console.warn(`[overlay] wheel rot ${e.rot} at ${Math.round(e.x)},${Math.round(e.y)}${d && d.alignMode ? ' (ignored: lining up)' : ''}`); }
    if (!t || !d || d.alignMode || !e.rot) return;
    if (calib && calib.phase === 'scroll') {
      calib.ticks += e.rot;
      calib.events.push({ rot: e.rot, x: e.x, y: e.y });
      t = zoomStep(t, e, { ...model, min: null, max: null }, anchorOf(model));
      moved();
      scrollPrompt();
      clearTimeout(advanceTimer);
      advanceTimer = setTimeout(advanceCalib, ADVANCE_MS);
      return;
    }
    if (calib) return;
    t = zoomStep(t, e, model, anchorOf(model));
    since.rots += e.rot;
    since.events.push(e);
    if (model.n === 0) unsure = true;
    moved();
  });

  // Learn the zoom step, anchor, limits and drag gain by comparing what the
  // mouse said with where a check found the tree.
  function learn(s, res) {
    if (!s.base || !model) return;
    const r = Math.log(res.scale / s.base.scale);
    const onlyZoom = !s.dragged && s.rots !== 0;
    const sameSign = s.events.every(e => e.pan || Math.sign(e.rot) === Math.sign(s.rots));
    if (onlyZoom && sameSign) {
      if (Math.abs(r) < 0.004) {
        // the wheel turned but the zoom didn't change: a zoom limit
        if (s.rots < 0 === model.logf > 0) model.max = res.scale;
        else { model.min = res.scale; model.far = { scale: res.scale, tx: res.tx, ty: res.ty }; }
      } else {
        const est = r / -s.rots;
        const atLimit = (model.max && res.scale >= model.max * 0.995) || (model.min && res.scale <= model.min * 1.005);
        if (Math.abs(est) > 0.01 && Math.abs(est) < 0.7 && !atLimit && !model.manual) {
          model.logf = model.n === 0 ? est : model.n < 4 ? (model.logf * model.n + est) / (model.n + 1) : model.logf * 0.75 + est * 0.25;
          model.n++;
        }
        // which zoom centre explains the result better?
        if (Math.abs(s.rots) >= 1) {
          const err = anchor => {
            let a = { ...s.base };
            for (const e of s.events) a = zoomStep(a, e, { ...model, min: null, max: null }, anchor);
            const k = res.scale / a.scale, cx = window.innerWidth / 2, cy = window.innerHeight / 2;
            return Math.hypot(cx - (cx - a.tx) * k - res.tx, cy - (cy - a.ty) * k - res.ty);
          };
          const ec = err('cursor'), en = err('centre');
          if (Math.abs(ec - en) > 8) model.votes[ec < en ? 'cursor' : 'centre']++;
        }
      }
      saveModel();
    } else if (s.dragged && s.rots === 0 && Math.abs(r) < 0.004) {
      const m2 = s.mx * s.mx + s.my * s.my;
      if (m2 > 200 * 200) {
        const g = ((res.tx - s.base.tx) * s.mx + (res.ty - s.base.ty) * s.my) / m2;
        if (g > 0.7 && g < 1.4) { model.gain = model.gn === 0 ? g : model.gain * 0.7 + g * 0.3; model.gn++; saveModel(); }
      }
    }
  }

  const hkName = k => { const v = d && d.hotkeys && d.hotkeys[k]; return v ? v.replace('CommandOrControl', 'Ctrl') : 'its hotkey'; };
  window.__ovT = () => t && { ...t };
  window.__ovD = () => d;
  window.__setAlignForTest = a => setAlign(a);   // for tests

  // ---------- snapping to a screenshot ----------
  let worker = null, jobId = 0, watchdog = null;
  let pending = null;
  const captures = new Map();   // seq -> { t, since } at the moment of capture
  function startWorker() {
    try { worker = new Worker('core/align-worker.js'); } catch (e) { worker = null; console.warn('[overlay] matcher failed to start: ' + e.message); return; }
    worker.onerror = e => {
      console.warn('[overlay] matcher error: ' + (e.message || 'worker error'));
      const wasQuiet = pending && pending.quiet;
      pending = null; clearTimeout(watchdog);
      if (!wasQuiet) say(`Matching failed: ${e.message || 'worker error'}. Line it up by hand with ${hkName('align')}.`, 6000);
    };
    worker.onmessage = onResult;
  }
  startWorker();
  // never leave "Finding the tree" up: give up after a while and restart the matcher
  function armWatchdog(quiet) {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      if (!pending) return;
      console.warn('[overlay] matcher timed out');
      pending = null;
      try { worker.terminate(); } catch (e) { /* ignore */ }
      startWorker();
      if (!quiet) say(`Couldn't find the ${d && d.label || 'tree'} in time. Open it in game and try ${hkName('snap')} again, or line it up by hand (${hkName('align')}).`, 7000);
    }, quiet ? 6000 : 30000);
  }
  // ---------- zoom calibration (all by hand) ----------
  // 1. zoom the game fully out and line the drawing up by hand (Enter);
  // 2. scroll any number of steps while the app counts them;
  // 3. line it up by hand again (Enter). One step = (zoom2 / zoom1)^(1/steps).
  // The first lineup is also kept as the zoomed-out view and zoom limit.
  let calib = null, calibEsc = false;
  const ratioText = () => `×${Math.exp(Math.abs(model.logf)).toFixed(3)}`;
  function reportZoom() {
    if (!model || !d) return;
    api.reportZoom({ kind: d.kind, ratio: +Math.exp(Math.abs(model.logf)).toFixed(4), n: model.n, min: model.min, max: model.max, far: !!(model.far && model.min), manual: !!model.manual });
  }
  function calibSay(text) {
    banner.style.cssText = 'position:absolute;top:10px;left:50%;transform:translateX(-50%);max-width:900px;padding:10px 18px;border-radius:10px;' +
      'background:rgba(10,11,15,.95);border:2px solid #e0b45c;font-size:16px;line-height:1.4;text-align:center;pointer-events:none;z-index:5';
    say(text);
  }
  function endCalib(text) {
    calib = null;
    banner.style.cssText = bannerCss;
    api.setCalibrating(false);
    reportZoom();
    say(text, 10000);
  }
  function calibCancel() {
    if (!calib) return;
    clearTimeout(advanceTimer);
    if (d && d.alignMode) api.setAlignMode(false);
    endCalib('Zoom calibration cancelled. Nothing was changed.');
  }
  // Three hand lineups: fully zoomed out, after some scroll steps in, after
  // some more. While scrolling the game gets the mouse; when the scrolling
  // stops, the next lineup starts by itself (Enter would open the game's chat).
  const ADVANCE_MS = 2000;
  const STAGES = 3;   // zoom lineups; a 4th lineup after one drag measures panning
  api.onCalibrate(() => {
    if (!d || !model) return;
    if (calib && calib.phase === 'scroll' && calib.ticks) { advanceCalib(); return; }   // skip the wait
    if (calib) { calibCancel(); return; }
    calib = { phase: 'align', stage: 1, ticks: 0, points: [], events: [], mx: 0, my: 0 };
    api.setCalibrating(true);
    calibSay(`ZOOM CALIBRATION — lineup 1 of ${STAGES + 1} (game fully zoomed out). Line the drawing up by hand: drag to move, scroll to resize; hold Shift (or Alt) for fine control. Press Enter when it matches. Esc cancels.`);
    api.setAlignMode(true);
  });
  let advanceTimer = null;
  api.onForgetCalibration(() => {
    if (!model) return;
    model.manual = false; model.n = 0; model.min = null; model.max = null; model.far = null;
    saveModel();
    say('Hand calibration forgotten. Snapping (Ctrl+Shift+S) and the checks after moving are back on.', 5000);
  });
  function advanceCalib() {
    clearTimeout(advanceTimer);
    if (!calib || (calib.phase !== 'scroll' && calib.phase !== 'pan')) return;
    const wasPan = calib.phase === 'pan';
    calib.phase = 'align';
    calib.stage++;
    calibSay(wasPan
      ? `ZOOM CALIBRATION — last lineup (${STAGES + 1} of ${STAGES + 1}), after your drag. Line the drawing up by hand again; Shift or Alt for fine control. Press Enter when it matches. Esc cancels.`
      : `ZOOM CALIBRATION — lineup ${calib.stage} of ${STAGES + 1} (${Math.abs(calib.ticks)} scroll steps counted so far). Line the drawing up by hand again at this zoom; Shift or Alt for fine control. Press Enter when it matches. Esc cancels.`);
    api.setAlignMode(true);
  }
  function scrollPrompt() {
    calibSay(`ZOOM CALIBRATION — scroll IN over the game's tree (2 to 4 steps). Steps counted: ${Math.abs(calib.ticks - calib.startTicks)}. ` +
      (calib.ticks !== calib.startTicks ? `Stop scrolling and the next lineup starts in 2 seconds.` : `The next lineup starts 2 seconds after you stop scrolling.`));
  }
  // a hand lineup inside calibration just ended (Enter)
  function calibAligned() {
    if (calib.phase === 'align' && calib.panStart) {   // lineup after the drag
      const m2 = calib.mx * calib.mx + calib.my * calib.my;
      let gainText = 'no drag measured, panning left as it was';
      if (m2 > 50 * 50) {
        const g = ((t.tx - calib.panStart.tx) * calib.mx + (t.ty - calib.panStart.ty) * calib.my) / m2;
        if (g > 0.3 && g < 3) { model.gain = g; model.gn = 99; gainText = `dragging moves the tree ×${g.toFixed(3)} of the mouse`; }
        else gainText = `drag didn't add up (×${g.toFixed(2)}), panning left 1:1`;
      }
      saveModel();
      since = fresh(t);
      endCalib(`Calibrated: one scroll step = ${ratioText()}, zoom centre: ${calib.anchorText}; ${gainText}. ${calib.agree}. The path now follows your mouse by maths only; ${hkName('calibrate')} redoes it.`);
      return;
    }
    calib.points.push({ k: calib.ticks, s: t.scale, t: { ...t }, ev: calib.events.length });
    if (calib.points.length < STAGES) {
      calib.phase = 'scroll';
      calib.startTicks = calib.ticks;
      if (calib.points.length >= 2) {
        const [p0, p1] = calib.points;
        if (p1.k !== p0.k) model.logf = Math.log(p1.s / p0.s) / -(p1.k - p0.k);
      }
      scrollPrompt();
      return;
    }
    // least-squares line through (steps, log zoom): ln s = a - logf * k
    const P = calib.points, n = P.length;
    const mk = P.reduce((a, p) => a + p.k, 0) / n, ml = P.reduce((a, p) => a + Math.log(p.s), 0) / n;
    let sxx = 0, sxy = 0;
    for (const p of P) { sxx += (p.k - mk) ** 2; sxy += (p.k - mk) * (Math.log(p.s) - ml); }
    const slope = sxx ? sxy / sxx : NaN;
    const est = -slope;
    if (!isFinite(est) || Math.abs(est) < 0.005 || Math.abs(est) > 1) {
      endCalib(`Calibration didn't work out (did the game zoom when you scrolled?). Press ${hkName('calibrate')} to try again.`);
      return;
    }
    let worst = 0;
    for (const p of P) worst = Math.max(worst, Math.abs(Math.log(p.s) - (ml + slope * (p.k - mk))));
    model.logf = est; model.n = Math.max(model.n, 5); model.manual = true; model.max = null;
    model.min = P[0].s; model.far = { ...P[0].t };
    // Where does the game zoom around? Try the cursor, the screen centre, and
    // a fixed screen point worked out from the first pair; keep whichever
    // reproduces the lineups best.
    const replay = (from, evs, anchor, toScale) => {
      let a = { ...from };
      for (const e of evs) a = zoomStep(a, e, { ...model, min: null, max: null }, anchor);
      const k = toScale / a.scale, cx = window.innerWidth / 2, cy = window.innerHeight / 2;   // compare at equal zoom
      return { scale: toScale, tx: cx - (cx - a.tx) * k, ty: cy - (cy - a.ty) * k };
    };
    const pairs = [[P[0], P[1], calib.events.slice(P[0].ev, P[1].ev)], [P[1], P[2], calib.events.slice(P[1].ev, P[2].ev)]];
    const err = anchor => pairs.reduce((sum, [a, b, evs]) => { const r = replay(a.t, evs, anchor, b.s); return sum + Math.hypot(r.tx - b.t.tx, r.ty - b.t.ty); }, 0);
    const k01 = P[1].s / P[0].s;
    const cands = [['cursor', 'the mouse cursor'], ['centre', 'the screen centre']];
    if (Math.abs(1 - k01) > 0.05) {
      const A = { x: (P[1].t.tx - k01 * P[0].t.tx) / (1 - k01), y: (P[1].t.ty - k01 * P[0].t.ty) / (1 - k01) };
      cands.push([A, `a fixed point (${Math.round(A.x)}, ${Math.round(A.y)})`]);
    }
    let best = null;
    for (const [a, label] of cands) { const e = err(a); console.warn(`[overlay] zoom centre ${label}: ${e.toFixed(1)} px off`); if (!best || e < best.e) best = { a, label, e }; }
    model.anchor = best.a;
    calib.anchorText = `${best.label} (${best.e.toFixed(0)} px over both lineups)`;
    calib.agree = worst < 0.01 ? 'The zoom lineups agree closely' : `The zoom lineups agree within ${(worst * 100).toFixed(1)} %` + (worst > 0.03 ? ' (you may want to redo it)' : '');
    saveModel();
    // last part: one drag to measure panning
    calib.phase = 'pan'; calib.mx = 0; calib.my = 0; calib.panStart = { ...t };
    calibSay(`ZOOM CALIBRATION — zoom measured: one step = ${ratioText()}. Last part: DRAG the game's tree once (a good distance, any direction) and let go. The final lineup starts 2 seconds later.`);
  }

  function onResult(e) {
    const { id, res } = e.data;
    if (!pending || id !== pending.id) return;
    clearTimeout(watchdog);
    console.warn(`[overlay] ${pending.quiet ? 'check' : 'snap'} ${res.ok ? 'ok' : 'failed'} in ${res.ms} ms` + (res.ok ? ` scale ${res.scale.toFixed(4)}` : ` (${res.reason || 'confidence ' + (res.confidence || 0).toFixed(1)})`));
    const { sf, kind, quiet, cap } = pending;
    pending = null;
    if (!d || d.kind !== kind) return;
    if (res.ok && !cap) console.warn('[overlay] result without capture info');
    // once the zoom step is known, the mouse maths is trusted over a quick
    // check that disagrees on the zoom: zoomed far out the check can latch
    // onto the wrong place, and that used to drag the drawing back
    // ...unless the check is clearly sure of itself: then the learned zoom
    // step (or zoom limit) is what's wrong. Two sure checks in a row that
    // disagree make it start learning the zoom again, so a bad step learned
    // earlier can't lock the drawing out of every correction.
    if (res.ok && cap && quiet && model && model.n >= 2 && cap.t) {
      const off = Math.abs(Math.log(res.scale / sf / cap.t.scale));
      if (off > 0.04) {
        if ((res.confidence || 0) >= 14 && !model.manual) {
          model.doubt = (model.doubt || 0) + 1;
          console.warn(`[overlay] sure check disagrees on zoom: ${(res.scale / sf).toFixed(4)} vs expected ${cap.t.scale.toFixed(4)} (confidence ${res.confidence.toFixed(1)}, ${model.doubt} in a row)`);
          if (model.doubt >= 2) {
            console.warn('[overlay] relearning the zoom step and limits');
            model.n = 0; model.min = null; model.max = null; model.far = null; model.doubt = 0; saveModel();
          }
        } else { console.warn(`[overlay] check ignored: zoom ${(res.scale / sf).toFixed(4)} vs expected ${cap.t.scale.toFixed(4)}`); res.ok = false; }
      } else if (model.doubt) { model.doubt = 0; }
    }
    // a sure match past a remembered zoom limit means the limit was wrong
    if (res.ok && model && (res.confidence || 0) >= 14 && !model.manual) {
      const sc = res.scale / sf;
      if (model.min && sc < model.min * 0.98) { model.min = sc; saveModel(); }
      if (model.max && sc > model.max * 1.02) { model.max = sc; saveModel(); }
    }
    if (res.ok && cap) {
      const found = { scale: res.scale / sf, tx: res.tx / sf, ty: res.ty / sf };
      const nBefore = model ? model.n : 0;
      if ((res.confidence || 0) >= 10) { learn(cap.since, found); rememberFar(found); }
      // carry over any movement made while the match ran
      const k = t.scale / cap.t.scale;
      const next = { scale: found.scale * k, tx: found.tx * k + (t.tx - cap.t.tx * k), ty: found.ty * k + (t.ty - cap.t.ty * k) };
      const tail = since;                       // events after the capture
      t = next;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => api.saveAlign(kind, t), 250);
      since = fresh(found);
      since.rots = tail.rots; since.events = tail.events; since.dragged = tail.dragged; since.mx = tail.mx; since.my = tail.my;
      unsure = tail.rots !== 0 && model.n === 0;
      draw();
      if (!quiet) say(`Lined up with the game (${(res.ms / 1000).toFixed(1)} s)`, 1800);
    } else {
      if (cap) {   // put the events back so a later check can still learn from them
        const tail = since;
        since = cap.since;
        since.rots += tail.rots; since.events.push(...tail.events); since.dragged = since.dragged || tail.dragged;
        since.mx += tail.mx; since.my += tail.my;
      }
      if (!quiet) {
        draw();
        const sc = res.bestConfidence || res.confidence || 0;
        say(`Couldn't find the tree on screen (best match score ${sc.toFixed(1)}, needs 7+). Open the tree in game and try again (${hkName('snap')}), or line it up by hand (${hkName('align')}).`, 7000);
      }
    }
  }
  api.onSnapStatus(st => {
    if (st.state === 'capturing') {
      for (const k of [...captures.keys()]) if (k < st.seq - 4) captures.delete(k);
      captures.set(st.seq, { t: t ? { ...t } : null, since });
      since = fresh(null);
      if (!st.quiet) say('Finding the tree on screen...');
    }
    if (st.state === 'disabled') {
      say(`Snapping is off because the zoom is calibrated by hand: the path follows your mouse. Fix the position with ${hkName('align')}, redo the calibration with ${hkName('calibrate')}, or use "Forget calibration" in the planner to snap again.`, 8000);
      return;
    }
    if (st.state === 'failed') {
      const cap = captures.get(st.seq);
      if (cap) { const tail = since; since = cap.since; since.events.push(...tail.events); since.rots += tail.rots; }
      if (!st.quiet) say(`Screenshot failed: ${st.reason}`, 4000);
    }
  });
  api.onSnapImage(img => {
    if (!worker || !d) { if (img.mode !== 'track') say('Matching is not available.', 3000); return; }
    const quiet = img.mode === 'track';
    const cap = captures.get(img.seq) || null;
    // background checks look near where the drawing was at capture time;
    // Ctrl+Shift+S also uses that as a first guess if there is a real lineup
    const at = cap && cap.t;
    const prior = quiet ? at : (d.align && at) || null;
    if (quiet && !prior) return;
    const sf = img.sf || 1;
    jobId++;
    pending = { id: jobId, sf, kind: d.kind, quiet, cap };
    armWatchdog(quiet);
    if (!quiet && !prior) say(`Finding the ${d.label || 'tree'} on screen (first snap searches every zoom, up to ~15 s)...`);
    const bytes = img.bitmap instanceof Uint8Array ? img.bitmap : new Uint8Array(img.bitmap);
    // a press on a node or on the game's UI doesn't pan the tree, but looks
    // the same to the mouse hook: also check "the drag didn't move anything"
    const alts = [];
    if (quiet && cap && cap.t && cap.since && cap.since.dragged) {
      const g = model ? model.gain : 1;
      alts.push({ scale: cap.t.scale * sf, tx: (cap.t.tx - cap.since.mx * g) * sf, ty: (cap.t.ty - cap.since.my * g) * sf });
    }
    worker.postMessage({
      id: jobId, kind: d.kind, mode: quiet ? 'track' : 'locate', alts,
      image: { data: bytes, width: img.width, height: img.height },
      prior: prior && prior.scale ? { scale: prior.scale * sf, tx: prior.tx * sf, ty: prior.ty * sf } : null,
      extra: !quiet && model && model.far ? [{ scale: model.far.scale * sf, tx: model.far.tx * sf, ty: model.far.ty * sf }] : [],
    });
  });

  // ---------- align mode input ----------
  let drag = null;
  window.addEventListener('mousedown', e => {
    if (!d || !d.alignMode) return;
    drag = { x: e.clientX, y: e.clientY, tx: t.tx, ty: t.ty };   // Shift while dragging = quarter speed
    document.body.classList.add('dragging');
  });
  window.addEventListener('mousemove', e => {
    if (!drag) return;
    const k = e.altKey ? 0.1 : e.shiftKey ? 0.25 : 1;
    setAlign({ scale: t.scale, tx: drag.tx + (e.clientX - drag.x) * k, ty: drag.ty + (e.clientY - drag.y) * k });
    if (e.shiftKey || e.altKey) drag = { x: e.clientX, y: e.clientY, tx: t.tx, ty: t.ty };   // keep slow moves relative
  });
  window.addEventListener('mouseup', () => { drag = null; document.body.classList.remove('dragging'); });
  window.addEventListener('wheel', e => {
    if (!d || !d.alignMode) return;
    // Windows turns Shift+wheel into a sideways scroll: read either axis.
    // One notch: plain 12 %, Shift 0.2 %, Alt 0.05 %.
    const dlt = e.deltaY || e.deltaX;
    const f = Math.exp(-Math.sign(dlt) * (e.altKey ? 0.0005 : e.shiftKey ? 0.002 : Math.min(0.12, Math.abs(dlt) * 0.0012)));
    const wx = (e.clientX - t.tx) / t.scale, wy = (e.clientY - t.ty) / t.scale;
    const scale = Math.min(5, Math.max(0.005, t.scale * f));
    setAlign({ scale, tx: e.clientX - wx * scale, ty: e.clientY - wy * scale });
  }, { passive: true });
  window.addEventListener('keydown', e => {
    if (!d || !d.alignMode) return;
    const step = e.ctrlKey ? 10 : e.altKey ? 0.1 : e.shiftKey ? 0.25 : 1;
    if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {   // keyboard zoom, very fine with Shift/Alt
      const pct = e.altKey ? 0.0005 : e.shiftKey ? 0.001 : 0.005;
      const f = Math.exp((e.key === '+' || e.key === '=') ? pct : -pct);
      const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
      setAlign({ scale: t.scale * f, tx: cx - (cx - t.tx) * f, ty: cy - (cy - t.ty) * f });
      return;
    }
    if (e.key === 'ArrowLeft') setAlign({ ...t, tx: t.tx - step });
    else if (e.key === 'ArrowRight') setAlign({ ...t, tx: t.tx + step });
    else if (e.key === 'ArrowUp') setAlign({ ...t, ty: t.ty - step });
    else if (e.key === 'ArrowDown') setAlign({ ...t, ty: t.ty + step });
    else if (e.key === 'r' || e.key === 'R') setAlign(defaultAlign(d.kind));
    else if (e.key === 'Enter') api.endAlign();
    else if (e.key === 'Escape') { if (calib) calibEsc = true; api.endAlign(); }
  });
  window.addEventListener('resize', resize);
  resize();
})();
