/* Path of Exile 2 atlas tree: the core (75 points to fill) and one subtree
   per league mechanic, each with its own start and its own points from that
   league's pinnacle bosses. The data (src/games/poe2/data/poe2atlas.js)
   makes each subtree start a second root, so the core's solver paths into
   them for free; this module draws the nodes, splits the points between the
   core and the subtrees, and adds the group highlights
   (src/core/atlas-groups.js). */
Games.define('poe2', core => {
  'use strict';
  const { T } = core;
  const groups = AtlasGroups(core, 'poe2atlas');

  function nodeParts(data, n, alloc) {
    const icon = n.ic !== undefined ? data.icons[n.ic] : null;
    const A = alloc ? 'Active' : 'Inactive';
    switch (n.type) {
      case 'normal': return [['normal' + A, icon], ['frame', alloc ? 'PSSkillFrameActive' : 'PSSkillFrame']];
      case 'notable': return [['notable' + A, icon], ['frame', alloc ? 'NotableFrameAllocated' : 'NotableFrameUnallocated']];
      case 'keystone': return [['keystone' + A, icon], ['frame', alloc ? 'KeystoneFrameAllocated' : 'KeystoneFrameUnallocated']];
      default: return [];
    }
  }

  // points per group: [core, Abyss, Breach...]; unique map rewards are free
  function spent() {
    const data = T().data;
    const per = data.mechanics.map(() => 0);
    for (const i of core.allocated) {
      const n = data.nodes[i];
      if (n.type !== 'start' && !n.free) per[n.m]++;
    }
    return per;
  }

  return Object.assign({}, groups, {
    nodeParts,
    // the points bar is the core's 75; the subtrees' points are listed under it
    budget: b => {
      const per = spent();
      b.used = per[0];
      b.leagues = per.slice(1);
    },
    panel: (on, b) => {
      groups.panel(on, b);
      const el = document.getElementById('leaguePoints');
      if (el) el.hidden = !on;
      if (!on || !el) return;
      const data = T().data;
      const parts = data.mechanics.slice(1).map((m, k) => [m, b.leagues[k]]).filter(([, v]) => v);
      el.textContent = parts.length ? 'League trees: ' + parts.map(([m, v]) => `${m} ${v}`).join(' · ') + ' points' : 'League trees: no points yet';
    },
    typeNote: (n, esc) => (n.free ? ' · free (unique map reward)' : '') + groups.typeNote(n, esc),
    tooltipNote: n => (n.type === 'start' && n.m > 0 ? `<div class="trem">The ${T().data.mechanics[n.m]} tree starts here. Its points come from ${T().data.mechanics[n.m]} pinnacle bosses, apart from the core's.</div>` : ''),
  });
}, { kinds: ['poe2atlas'] });
