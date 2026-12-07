// Glorious Vanity: the Vaal stats it puts on passives in its radius, read
// from Path of Building's lookup table (GloriousVanity.zip.part0-4 in PoB's
// repository, MIT licensed). The table is ~22 MB compressed / ~50 MB raw, so
// it is only downloaded when a build has the jewel, then cached.
//
// Works in the page (fetch + DecompressionStream) and in Electron's main
// process (main.js passes its own fetch/inflate and keeps the table there).
(function (global) {
  'use strict';
  const PARTS = 5;
  const BASE = 'https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding/master/src/Data/TimelessJewelData/GloriousVanity.zip.part';
  const urls = () => Array.from({ length: PARTS }, (_, i) => BASE + i);

  // raw table -> reader(seed, nodeId) -> byte list (PoB's readLUT for type 1)
  function reader(raw, gv) {
    const seedSize = gv.seedMax - gv.seedMin + 1;
    const sizes = raw.subarray(0, gv.size * seedSize + 1);
    const order = Object.entries(gv.idx).sort((a, b) => a[1][0] - b[1][0]);
    const offs = [];
    let off = gv.size * seedSize;
    for (const [, [index, size]] of order) { offs[index] = off; off += size; }
    const conv = v => gv.l2g[v] !== undefined ? gv.l2g[v] : v;
    return (seed, nodeId) => {
      const v = gv.idx[nodeId];
      if (!v || seed < gv.seedMin || seed > gv.seedMax) return null;
      const [index] = v, so = seed - gv.seedMin;
      let start = offs[index];
      for (let s = 0; s < so; s++) start += sizes[index * seedSize + s];
      const len = sizes[index * seedSize + so];
      const r = Array.from(raw.subarray(start, start + len));
      if (len === 2 || len === 3) r[0] = conv(r[0]);
      else if (len === 6 || len === 8) for (let i = 0; i < len / 2; i++) r[i] = conv(r[i]);
      return r;
    };
  }

  // PoB's replaceHelperFunc: put the rolled value into the stat text
  function fix(line, key, st, value) {
    const [min, max, fmt] = st;
    if (fmt === 'g') {
      if (/per_minute/.test(key)) value = Math.round(value / 60 * 10) / 10;
      else if (/permyriad/.test(key)) value = value / 100;
      else if (/_ms/.test(key)) value = value / 1000;
    }
    if (min !== max) return line.replace(`(${min}-${max})`, value);
    if (min !== value) return line.replace(String(min), value);
    return line;
  }
  // bytes for one node -> { name, sd } (what PassiveSpec does for vaal nodes)
  function nodeLines(gv, bytes, notable) {
    if (!bytes || !bytes.length) return null;
    const A = gv.additionsCount;
    const replaced = (id, rollAt) => {
      const ln = gv.nodes[id - A];
      if (!ln) return null;
      return { name: ln.dn, sd: ln.sd.map((l, i) => { const k = ln.ss[i], st = ln.st[k]; return st ? fix(l, k, st, rollAt(st[3])) : l; }) };
    };
    if (!notable) return replaced(bytes[0], () => bytes[1]);
    const h = bytes.length;
    if (h === 2 || h === 3) return replaced(bytes[0], i => bytes[i]);   // PoB: tbl[index + 1], 1-based
    if (h === 6 || h === 8) {
      let bias = 0;
      for (let i = 0; i < h / 2; i++) bias += bytes[i] <= 21 ? 1 : -1;
      const base = gv.nodes[bias >= 0 ? 76 : 77];   // Might / Legacy of the Vaal
      const adds = {};
      for (let i = 0; i < h / 2; i++) adds[bytes[i]] = (adds[bytes[i]] || 0) + bytes[i + h / 2];
      const sd = base ? base.sd.slice() : [];
      for (const [a, v] of Object.entries(adds)) {
        const ad = gv.adds[+a];
        if (!ad) continue;
        for (const l of ad.sd) { let x = l; for (const [k, st] of Object.entries(ad.st)) x = fix(x, k, st, v); sd.push(x); }
      }
      return { name: base ? base.dn : 'Vaal passive', sd };
    }
    return null;
  }

  // ---- loading in the page ----
  let pagePromise = null;
  async function loadInPage(gv) {
    if (!pagePromise) pagePromise = (async () => {
      const parts = [];
      for (const u of urls()) { const r = await fetch(u); if (!r.ok) throw new Error('download failed: ' + r.status); parts.push(new Uint8Array(await r.arrayBuffer())); }
      const blob = new Blob(parts);
      const raw = new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
      return reader(raw, gv);
    })();
    try { return await pagePromise; } catch (e) { pagePromise = null; throw e; }
  }
  // seed + node ids -> { nodeId: bytes }; desktop asks the main process
  async function lookup(gv, seed, ids) {
    if (global.overlayApi && global.overlayApi.gvLookup) {
      const r = await global.overlayApi.gvLookup(seed, ids);
      if (!r || !r.ok) throw new Error((r && r.error) || 'lookup failed');
      return r.result;
    }
    const read = await loadInPage(gv);
    const out = {};
    for (const id of ids) out[id] = read(seed, id);
    return out;
  }

  const api = { urls, reader, nodeLines, lookup };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Timeless = api;
})(typeof window !== 'undefined' ? window : globalThis);
