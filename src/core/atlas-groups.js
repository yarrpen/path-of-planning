/* Atlas trees: league mechanic groups (PoE1 atlas regions, PoE2 core and
   league subtrees). Each group can be highlighted on the tree (a coloured
   glow, other nodes dimmed), and with "Add to selection" a highlighted
   group's nodes become targets. Each game's atlas module installs it:
   AtlasGroups(core, kind) returns the hooks for that tree (src/core/app.js). */
window.AtlasGroups = (core, kind) => {
  'use strict';
  const { $, S, DATA } = core;

  // each mechanic has a colour; its icon is the in-game region icon
  const mechanics = DATA[kind] ? DATA[kind].mechanics || [] : [];
  const mechColor = i => `hsl(${Math.round(i * 360 / Math.max(1, mechanics.length) * 7) % 360}, 75%, 60%)`;

  // CSS for a small copy of a region icon in the side panel.
  function mechIconStyle(m, size) {
    const data = DATA[kind];
    let sheet, c;
    if (data.mechIcons) {
      // PoE2: one of the group's notables
      const mi = data.mechIcons[m];
      sheet = mi && data.sprites.sheets[mi[0]];
      c = sheet && sheet.coords[mi[1]];
    } else {
      const label = data.nodes.find(n => n.type === 'label' && n.m === m && n.ic !== undefined);
      sheet = data.sprites.sheets.mastery;
      c = label && sheet.coords[data.icons[label.ic]];
    }
    if (!c) return '';
    const k = size / c[2];
    const img = core.sheetImage(sheet.file);
    return `background-image:url("${img.src}");background-size:${sheet.w * k}px ${sheet.h * k}px;background-position:${-c[0] * k}px ${-c[1] * k}px;`;
  }

  function renderMechanics() {
    if (core.state.kind !== kind) return;
    $('mechSection').hidden = false;
    const { data } = core.T();
    const st = S();
    st.highlight = st.highlight || [];
    const total = new Array(mechanics.length).fill(0);
    const taken = new Array(mechanics.length).fill(0);
    data.nodes.forEach((n, i) => {
      if (n.m === undefined || n.type === 'label' || n.type === 'start') return;
      total[n.m]++;
      if (core.allocated.has(i)) taken[n.m]++;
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
    return DATA[kind].nodes.filter(n => n.m === m && n.type !== 'label' && n.type !== 'start').map(n => n.id);
  }
  // Changes which groups are highlighted. With "Add to selection" on, groups
  // turned on add their picks to the targets and groups turned off remove them.
  function setGroups(next) {
    const st = S();
    const before = new Set(st.highlight || []);
    const after = new Set(next);
    if (st.autoSelect) {
      core.pushHistory();
      for (const m of after) if (!before.has(m)) {
        for (const id of groupPicks(m)) if (!st.targets.includes(id) && !st.avoid.includes(id)) st.targets.push(id);
      }
      for (const m of before) if (!after.has(m)) {
        const drop = new Set(groupPicks(m));
        st.targets = st.targets.filter(id => !drop.has(id));
      }
    }
    st.highlight = [...after];
    core.save();
    renderMechanics();
    core.redraw();
    if (st.autoSelect) core.recompute();
  }

  $('mechAll').onclick = () => setGroups(mechanics.map((_, i) => i));
  $('mechNone').onclick = () => setGroups([]);
  $('mechAuto').onchange = e => {
    const st = S();
    st.autoSelect = e.target.checked;
    core.save();
    // switching it on adds the groups that are already highlighted
    if (st.autoSelect && st.highlight.length) {
      const on = st.highlight;
      st.highlight = [];
      setGroups(on);
    }
  };

  const highlighted = () => new Set(S().highlight || []);
  return {
    // the side panel list (also redrawn when the region icons have loaded)
    panel: on => { if (on) renderMechanics(); else if (!Games.has(core.state.kind, 'atlas')) $('mechSection').hidden = true; },
    spritesLoaded: () => renderMechanics(),
    // glow behind nodes of highlighted mechanics
    drawBeforeNodes(px, visible) {
      const hl = highlighted();
      if (!hl.size) return;
      const { ctx } = core, data = core.T().data;
      for (let i = 0; i < data.nodes.length; i++) {
        const n = data.nodes[i];
        if (n.m === undefined || !hl.has(n.m) || !visible(n)) continue;
        const r = Math.max(core.radiusOf(data, n), 2.5 * px) + Math.max(45, 7 * px);
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = mechColor(n.m).replace('hsl', 'hsla').replace(')', ', 0.35)');
        ctx.fill();
      }
    },
    // other nodes are dimmed while groups are highlighted
    dim(n, i) {
      const hl = highlighted();
      return !!(hl.size && n.type !== 'start' && !hl.has(n.m) && !core.allocated.has(i));
    },
    typeNote: (n, esc) => (n.m !== undefined ? ' · ' + esc(mechanics[n.m]) : ''),
    expose: { setGroups },
  };
};
