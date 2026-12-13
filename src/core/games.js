/* Path of Planning: the games and trees the planner knows.
   The core (src/core: renderer, solver, search, stat totals, overlay, build
   files) is shared. Simple per-tree facts are declared here, and the core
   asks for them (Games.has(kind, 'classes')) instead of testing which tree
   it is on. Everything a game does with code lives in its modules
   (src/games/<game>/*.js, registered with Games.define), which the core
   calls through named hooks while one of their trees is open. */
(function (global) {
  'use strict';
  const GAMES = {
    poe1: { name: 'Path of Exile', short: 'PoE 1', trees: ['passive', 'atlas'], assets: 'games/poe1/assets/' },
    poe2: { name: 'Path of Exile 2', short: 'PoE 2', trees: ['poe2', 'poe2atlas'], assets: 'games/poe2/assets/' },
    // a game can list trees it has but the planner can't offer yet, and why:
    // pending: { atlas: 'Atlas tree: ...' }
  };
  // Features per tree:
  //   classes     class start, class and ascendancy pickers, ascendancy bubbles
  //   bloodlines  PoE1 Bloodline ascendancies (shared ascendancy points)
  //   pobCode     the build copies as a Path of Building code (else this app's build code)
  //   atlas       an atlas tree (the Atlas tab; league mechanic groups)
  const TREES = {
    passive: {
      game: 'poe1', label: 'Passive tree', defaultClass: 3,
      classes: true, bloodlines: true, pobCode: true,
      versionText: v => `Official passive tree data ${v} (Covens)`,
    },
    atlas: {
      game: 'poe1', label: 'Atlas tree', defaultClass: 0, atlas: true,
      versionText: v => `Official atlas tree data ${v} (Covens)`,
    },
    poe2: {
      game: 'poe2', label: 'Passive tree', defaultClass: 1,
      classes: true,
      versionText: v => `Official Path of Exile 2 passive tree data ${v}`,
    },
    poe2atlas: {
      game: 'poe2', label: 'Atlas tree', defaultClass: 0, atlas: true,
      versionText: v => `Path of Exile 2 atlas tree from the game files ${v} (RePoE)`,
    },
  };
  const api = {
    GAMES, TREES,
    gameOf: kind => (TREES[kind] || TREES.passive).game,
    has: (kind, feature) => !!(TREES[kind] && TREES[kind][feature]),
    // game modules: Games.define('poe2', (core, shared) => hooks, { kinds: [...] }).
    // The core installs them at start, in script order; a module serves its
    // game's trees unless kinds narrows that. shared is one object per game.
    factories: [],
    define(game, factory, opts) { this.factories.push([game, factory, opts]); },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Games = api;
})(typeof window !== 'undefined' ? window : globalThis);
