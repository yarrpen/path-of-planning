// Download PoB's timeless jewel lookup tables (MIT) into timeless/, at the
// PoB commit src/games/poe1/data/game.js was extracted from, so the Windows build ships
// them and never has to download them. Used by the release workflow.
//   node scripts/fetch-timeless.js
const fs = require('fs'), path = require('path');
require('../src/games/poe1/data/game.js');
const T = require('../src/games/poe1/timeless.js');
const out = path.join(__dirname, '..', 'timeless');
(async () => {
  fs.mkdirSync(out, { recursive: true });
  for (const f of T.ALL_FILES) {
    const file = path.join(out, f);
    if (fs.existsSync(file)) continue;
    for (let tries = 1; ; tries++) {
      try {
        const r = await fetch(T.DIR() + f);
        if (!r.ok) throw new Error(`${f}: ${r.status}`);
        fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        console.log(f, fs.statSync(file).size);
        break;
      } catch (e) { if (tries >= 4) throw e; await new Promise(r => setTimeout(r, 2000 * tries)); }
    }
  }
})().catch(e => { console.error(e.message); process.exit(1); });
