/* Path of Exile (PoE1) tree rules for the planner's core (src/core/app.js):
   which of GGG's sprites make up a node on the passive and atlas trees
   (Bloodline frames, atlas wormholes, mastery icons). */
Games.define('poe1', core => {
  'use strict';
  // [sheet, key] for the icon, then the frame
  function nodeParts(data, n, alloc) {
    const icon = n.ic !== undefined ? data.icons[n.ic] : null;
    const A = alloc ? 'Active' : 'Inactive';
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
  return { nodeParts };
});
