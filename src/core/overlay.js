/* In-game overlay: shows the planned steps and ticks them off. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const keyName = k => (k ? k.replace('CommandOrControl', 'Ctrl') : 'unbound');

  // "Intelligence, Intelligence, Curse Effect" -> "Intelligence ×2, Curse Effect"
  function compact(names) {
    const out = [];
    for (const nm of names) {
      const last = out[out.length - 1];
      if (last && last.nm === nm) last.n++; else out.push({ nm, n: 1 });
    }
    return out.map(x => x.n > 1 ? `${x.nm} ×${x.n}` : x.nm).join(', ');
  }

  function render(d) {
    document.body.classList.toggle('move', !!d.moveMode);
    const plan = d.plan;
    // the game mode picked in the planner decides which trees show here
    const label = (d.label || (d.kind === 'atlas' ? 'Atlas tree' : 'Passive tree')) + (plan && plan.className ? ` · ${plan.className}` : '');
    $('tree').textContent = label;
    const trees = d.trees || [];
    const treeHint = trees.length > 1 ? trees.map(t => t.label.replace(/ tree$/, '').toLowerCase()).join(' / ') : 'other tree';
    const hk = d.hotkeys || {};
    $('foot').innerHTML = d.moveMode
      ? `Move mode: drag the title, resize from the edges, click a step to tick it. <b>${esc(keyName(hk.move || ''))}</b> to lock.`
      : '<div class="keys">' + [['next', 'step done'], ['back', 'undo step'], ['snap', 'snap to game'], ['align', 'line up by hand'],
          ['tree', treeHint], ['move', 'move this list'], ['toggle', 'hide overlay']]
        .map(([k, label]) => `<span><b>${esc(keyName(hk[k]))}</b> ${label}</span>`).join('') + '</div>';
    const ol = $('steps');
    const note = $('notice');
    if (note) { note.textContent = d.notice || ''; note.hidden = !d.notice; }
    if (!plan || !plan.steps || !plan.steps.length) {
      $('progress').textContent = '';
      $('pts').textContent = '';
      $('bar').style.width = '0';
      ol.innerHTML = `<li class="empty">No plan for this tree yet. Pick targets in the planner and it appears here.</li>`;
      return;
    }
    const taken = new Set(d.taken || []);
    const steps = plan.steps;
    const doneCount = steps.filter(s => taken.has(s.id)).length;
    const nextIdx = steps.findIndex(s => !taken.has(s.id));
    // ticked steps count in full; in the others, each node clicked in game counts
    const have = new Set(d.nodes || []);
    const ptsDone = steps.reduce((a, s) => a + (taken.has(s.id) ? s.points
      : Math.min(s.points, (s.nodes || [s.id]).filter(id => have.has(id) && id !== plan.root).length)), 0);
    $('progress').textContent = `${doneCount}/${steps.length} steps`;
    $('pts').textContent = `${ptsDone}/${plan.total} points`;
    $('bar').style.width = (ptsDone / Math.max(1, plan.total) * 100) + '%';
    // show the last finished step, then what's next
    const from = Math.max(0, (nextIdx < 0 ? steps.length : nextIdx) - 1);
    ol.innerHTML = '';
    for (let k = from; k < steps.length; k++) {
      const s = steps[k];
      const li = document.createElement('li');
      li.className = s.type + (taken.has(s.id) ? ' done' : '') + (k === nextIdx ? ' next' : '');
      const via = s.via.length ? `via ${compact(s.via)}` : '';
      const sub = k === nextIdx ? [s.detail, via].filter(Boolean).join(' · ') : (s.detail || via);
      li.innerHTML = `<span class="tick"></span><span class="name">${esc(s.name)}<span class="kind">${esc(s.type === 'normal' ? '' : s.type)}</span></span>` +
        `<span class="points">+${s.points}</span><span class="sub">${esc(sub)}</span>`;
      li.onclick = () => window.overlayApi.toggleStep(s.id);
      ol.appendChild(li);
    }
    if (nextIdx < 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Plan complete.';
      ol.appendChild(li);
    }
  }

  window.overlayApi.onUpdate(render);
})();
