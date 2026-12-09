/* Path of Exile timeless jewel finder (PoE1 passive tree).
   Pick a socket, list the stats you want (must-haves and weights), and it
   tries every seed and conqueror of every timeless jewel on the passives in
   that socket's radius (src/games/poe1/timeless.js). Hovering a result
   shows the changes on the tree. Installed by the core (src/core/app.js)
   on the PoE1 passive tree only. */
Games.define('poe1', (core, shared) => {
  'use strict';
  const { $, T, idxOf, toast, escHtml, ring, radiusOf } = core;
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
    for (const k of core.allocated) cost.set(k, 0);
    let frontier = [...core.allocated];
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
    shared.radiusPreview = { id: T().data.nodes[i].id, text: 'Radius: Large' }; core.redraw();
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
    tj.preview = m; core.redraw();
  }
  function tjClearPreview() { tj.preview = null; core.redraw(); }
  function closeTimelessFinder() { tj.run++; $('tjPanel').hidden = true; tj.sock = null; tj.preview = null; shared.radiusPreview = null; core.redraw(); }
  $('tjClose').onclick = closeTimelessFinder;
  $('tjGo').onclick = tjRun;
  $('tjExtra').oninput = () => { tjRenderScope(); tjRenderWishes(); };
  $('tjWish').oninput = tjSuggest;
  $('tjWish').onfocus = tjSuggest;
  $('tjWish').onblur = () => setTimeout(() => { $('tjWishList').hidden = true; }, 150);
  $('tjWish').onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { const f = $('tjWishList').querySelector('.uItem'); if (f) f.click(); } if (e.key === 'Escape') $('tjWishList').hidden = true; };
  $('jbTimeless').onclick = () => { const sr = shared.socketRef(shared.jewelBox); shared.closeJewelBox(); if (sr && sr.i !== undefined) openTimelessFinder(sr.i); };
  function drawTimelessPreview(px) {
    if (!tj.preview) return;
    const data = T().data;
    for (const [i, c] of tj.preview) {
      const n = data.nodes[i];
      const r = Math.max(radiusOf(data, n), 2.5 * px) + Math.max(24, 4 * px);
      ring(n.x, n.y, r, c.hit ? '#3fdc5a' : 'rgba(170,120,255,.55)', c.hit ? Math.max(14, 3 * px) : Math.max(6, 1.5 * px));
    }
  }

  return {
    drawBackdrop: drawTimelessPreview,
    tooltipNote(n, i) {
      if (!(tj.preview && tj.preview.has(i))) return '';
      const c = tj.preview.get(i);
      return `<div class="tJewel"><div class="tjHead">With this timeless jewel${c.to !== n.name ? ': ' + escHtml(c.to) : ''}</div>` + c.sd.map(l => `<div class="tstat">${escHtml(l)}</div>`).join('') + '</div>';
    },
  };
}, { kinds: ['passive'] });
