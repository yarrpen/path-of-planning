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
  // pinned to the PoB commit game.js was extracted from, so the tables and
  // the index data always match
  const REF = () => (((global.GAME_DATA || {}).timeless || {}).ref) || 'master';
  const DIR = () => `https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding/${REF()}/src/Data/TimelessJewelData/`;
  const GV_FILES = Array.from({ length: PARTS }, (_, i) => 'GloriousVanity.zip.part' + i);
  const urls = () => GV_FILES.map(f => DIR() + f);
  const FILES = { 2: 'LethalPride', 3: 'BrutalRestraint', 4: 'MilitantFaith', 5: 'ElegantHubris', 6: 'HeroicTragedy' };
  const ALL_FILES = GV_FILES.concat(Object.values(FILES).map(f => f + '.zip'));

  // One table file (compressed bytes). The desktop app has them bundled (or
  // downloads once into its data folder); the web page keeps a copy in the
  // browser (IndexedDB) after the first download.
  function idb() {
    return new Promise((res, rej) => {
      try {
        const r = indexedDB.open('path-of-planning-timeless', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    });
  }
  async function idbGet(key) {
    try { const db = await idb(); return await new Promise(res => { const q = db.transaction('files').objectStore('files').get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) { return null; }
  }
  async function idbPut(key, val) {
    try { const db = await idb(); await new Promise(res => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').put(val, key); tx.oncomplete = res; tx.onerror = res; }); } catch (e) { /* no storage here: just don't keep it */ }
  }
  const fileCache = {};
  function getFile(name) {
    if (!fileCache[name]) fileCache[name] = (async () => {
      if (global.overlayApi && global.overlayApi.tjFile) {
        const r = await global.overlayApi.tjFile(name);
        if (!r || !r.ok) throw new Error((r && r.error) || 'could not load ' + name);
        return new Uint8Array(r.data);
      }
      const key = REF() + '/' + name;
      const have = await idbGet(key);
      if (have) return new Uint8Array(have);
      const r = await fetch(DIR() + name);
      if (!r.ok) throw new Error('download failed: ' + r.status);
      const buf = await r.arrayBuffer();
      await idbPut(key, buf);
      return new Uint8Array(buf);
    })().catch(e => { delete fileCache[name]; throw e; });
    return fileCache[name];
  }
  const inflate = async parts => new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  // are all tables already here (bundled or kept from an earlier download)?
  async function tablesLocal() {
    if (global.overlayApi && global.overlayApi.tjFile) return true;
    for (const f of ALL_FILES) if (!(await idbGet(REF() + '/' + f))) return false;
    return true;
  }

  // raw table -> reader(seed, nodeId) -> byte list (PoB's readLUT for type 1)
  function reader(raw, gv) {
    const seedSize = gv.seedMax - gv.seedMin + 1;
    const sizes = raw.subarray(0, gv.size * seedSize + 1);
    const order = Object.entries(gv.idx).sort((a, b) => a[1][0] - b[1][0]);
    const offs = [];
    let off = gv.size * seedSize;
    for (const [, [index, size]] of order) { offs[index] = off; off += size; }
    const conv = v => gv.l2g[v] !== undefined ? gv.l2g[v] : v;
    const read = (seed, nodeId) => {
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
    // every seed's bytes for one node at once (for the finder): the seed
    // lengths and the node's whole data block
    read.scan = nodeId => {
      const v = gv.idx[nodeId];
      if (!v) return null;
      const [index] = v;
      const lens = sizes.slice(index * seedSize, index * seedSize + seedSize);
      let total = 0; for (const l of lens) total += l;
      return { lens, data: raw.slice(offs[index], offs[index] + total) };
    };
    return read;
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
      for (const f of GV_FILES) parts.push(await getFile(f));
      return reader(await inflate(parts), gv);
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


  // ---------------- timeless jewel finder ----------------
  // The other timeless jewels: one byte per notable per seed (PoB's
  // LethalPride.zip etc., MIT), downloaded from PoB's repository on demand.
  const KIND = { 1: 'vaal', 2: 'karui', 3: 'maraketh', 4: 'templar', 5: 'eternal', 6: 'kalguur' };
  const ATTRS = ['Dexterity', 'Intelligence', 'Strength'];
  const smallCache = {};
  function loadSmall(type) {
    if (!smallCache[type]) smallCache[type] = (async () => {
      return inflate([await getFile(FILES[type] + '.zip')]);
    })().catch(e => { delete smallCache[type]; throw e; });
    return smallCache[type];
  }
  // GV: every seed for the given nodes ({ id: { lens, data } })
  async function gvScan(gv, ids) {
    if (global.overlayApi && global.overlayApi.gvScan) {
      const r = await global.overlayApi.gvScan(ids);
      if (!r || !r.ok) throw new Error((r && r.error) || 'lookup failed');
      return r.result;
    }
    const read = await loadInPage(gv);
    const out = {};
    for (const id of ids) out[id] = read.scan(id);
    return out;
  }
  const RANGE = /\((-?[\d.]+)-(-?[\d.]+)\)/g;
  const keyOf = l => l.replace(RANGE, '$2').replace(/-?\d+(?:\.\d+)?/g, '#');
  const valOf = l => { l = l.replace(RANGE, '$2'); const m = l.match(/-?\d+(?:\.\d+)?/); return m ? Math.abs(Number(m[0])) : 1; };

  // What one jewel does to one node: { name, sd } or null (unchanged).
  //   T: GAME_DATA.timeless; node: { id, type, name, sd }; src: the table
  //   (Uint8Array for small types, gv scan entry for GV)
  function effect(T, type, seedOffset, node, src, gvPrefix) {
    const gv = T.gv, A = gv.additionsCount, kind = KIND[type];
    if (node.type === 'keystone') return null;   // handled per conqueror
    if (type === 1) {
      const e = src; if (!e) return null;
      const start = gvPrefix[seedOffset], len = e.lens[seedOffset];
      const b = Array.from(e.data.subarray(start, start + len));
      const conv = v => gv.l2g[v] !== undefined ? gv.l2g[v] : v;
      if (len === 2 || len === 3) b[0] = conv(b[0]); else if (len === 6 || len === 8) for (let i = 0; i < len / 2; i++) b[i] = conv(b[i]);
      return nodeLines(gv, b, node.type === 'notable');
    }
    if (node.type === 'notable') {
      const v = gv.idx[node.id];
      if (!v || v[0] >= gv.sizeNotable) return null;
      const T2 = T.types[type], ss = T2.seedMax - T2.seedMin + 1;
      let x = src[v[0] * ss + seedOffset];
      const l2g = T.l2g[type] || {};
      if (l2g[x] !== undefined) x = l2g[x];
      if (x >= A) { const ln = gv.nodes[x - A]; return ln ? { name: ln.dn, sd: ln.sd } : null; }
      const ad = gv.adds[x];
      return ad ? { name: node.name, sd: node.sd.concat(ad.sd) } : null;
    }
    // small passives: fixed per jewel type
    const attr = ATTRS.includes(node.name);
    if (kind === 'karui') return { name: node.name, sd: node.sd.concat(`+${attr ? 2 : 4} to Strength`) };
    if (kind === 'maraketh') return { name: node.name, sd: node.sd.concat(`+${attr ? 2 : 4} to Dexterity`) };
    if (kind === 'kalguur') return { name: node.name, sd: node.sd.concat(`${attr ? 1 : 2}% increased Ward`) };
    if (kind === 'templar') { if (attr) { const d = gv.nodes.find(n => n && n.id === 'templar_devotion_node'); return d ? { name: d.dn, sd: d.sd } : null; } return { name: node.name, sd: node.sd.concat('+5 to Devotion') }; }
    if (kind === 'eternal') return { name: node.name, sd: [] };
    return null;
  }
  // Every line the given jewels can put on passives, for the wish list.
  // has: which kinds of passive are in reach ({ notable, small, attr,
  // keystone }; all when left out). conquerors: { type: [{ keystone }] }.
  // Built from T.outcomes (what PoB's tables can actually give), so a stat
  // no ticked jewel can give here is never offered.
  function possibleLines(T, types, has, conquerors) {
    has = has || { notable: true, small: true, attr: true, keystone: true };
    const gv = T.gv, A = gv.additionsCount;
    const keys = new Map();   // key -> { key, sample, types:Set }
    const add = (l, type, key) => { l = l.replace(RANGE, '$2'); const k = key || keyOf(l); if (!keys.has(k)) keys.set(k, { key: k, sample: l, types: new Set() }); keys.get(k).types.add(type); };
    const code = (x, type) => { const sd = x >= A ? (gv.nodes[x - A] || {}).sd : (gv.adds[x] || {}).sd; for (const l of sd || []) add(l, type); };
    for (const type of types) {
      const kind = KIND[type], oc = (T.outcomes || {})[type];
      if (oc) {
        if (has.notable) for (const x of oc.n) code(x, type);
        if (has.small || has.attr) for (const x of oc.s) code(x, type);
      } else if (has.notable) {
        for (const n of gv.nodes) if (n && n.id && n.id.startsWith(kind + '_') && !/_keystone_/.test(n.id)) for (const l of n.sd) add(l, type);
      }
      if (has.small || has.attr) {
        if (kind === 'karui') add('+4 to Strength', type);
        if (kind === 'maraketh') add('+4 to Dexterity', type);
        if (kind === 'kalguur') add('2% increased Ward', type);
      }
      if (kind === 'templar') {
        if (has.small) add('+5 to Devotion', type);
        if (has.attr) { const d = gv.nodes.find(n => n && n.id === 'templar_devotion_node'); if (d) for (const l of d.sd) add(l, type); }
      }
      if (has.keystone) for (const c of (conquerors && conquerors[type]) || []) if (c.keystone) {
        for (const l of c.keystone.sd) add(l, type);
        add('Keystone: ' + c.keystone.name, type, 'name:' + c.keystone.name);
      }
    }
    return [...keys.values()];
  }

  // The search. opts: { types, nodes:[{ id, type, name, sd, cost }], conquerors:{type:[{ name, keystone:{name,sd} }]},
  //   wishes:[{ key, weight, must }], onProgress(f), keep }
  async function find(T, opts) {
    const results = [];
    const scale = opts.wishes.map(w => { const m = w.key.match(/#/); return m ? 10 : 1; });
    const wishIx = new Map(opts.wishes.map((w, i) => [w.key, i]));
    const lineCache = new Map();   // line -> [wishIndex, value] | null
    const hit = l => { let r = lineCache.get(l); if (r === undefined) { const i = wishIx.get(keyOf(l)); r = i === undefined ? null : [i, valOf(l)]; lineCache.set(l, r); } return r; };
    const nodes = opts.nodes.filter(n => n.type !== 'keystone'), keystones = opts.nodes.filter(n => n.type === 'keystone');
    const total = opts.types.reduce((a, t) => a + (T.types[t].seedMax - T.types[t].seedMin + 1), 0);
    let done = 0;
    for (const type of opts.types) {
      const T2 = T.types[type], ss = T2.seedMax - T2.seedMin + 1;
      let src = null, gvData = null, gvPre = {};
      if (type === 1) {
        gvData = opts.gvScan ? opts.gvScan(nodes.map(n => n.id)) : await gvScan(T.gv, nodes.map(n => n.id));
        for (const n of nodes) { const e = gvData[n.id]; if (!e) continue; const p = new Uint32Array(ss); let o = 0; for (let s = 0; s < ss; s++) { p[s] = o; o += e.lens[s]; } gvPre[n.id] = p; }
      } else src = (opts.tables && opts.tables[type]) || await loadSmall(type);
      // small passives don't depend on the seed (except GV): work them out once
      const fixed = new Float64Array(opts.wishes.length);
      if (type !== 1) for (const n of nodes) if (n.type !== 'notable') { const e = effect(T, type, 0, n, src); if (e) for (const l of e.sd) { const h = hit(l); if (h) fixed[h[0]] += h[1]; } }
      const effCache = new Map();
      const conqs = (opts.conquerors[type] || []);
      for (let so = 0; so < ss; so++) {
        const tot = Float64Array.from(fixed);
        for (const n of nodes) {
          if (type !== 1 && n.type !== 'notable') continue;
          let e;
          if (type === 1) e = effect(T, type, so, n, gvData[n.id], gvPre[n.id]);
          else { const v = T.gv.idx[n.id]; const code = v ? src[v[0] * ss + so] : -1; const ck = n.id + ':' + code; e = effCache.get(ck); if (e === undefined) { e = effect(T, type, so, n, src); effCache.set(ck, e); } }
          if (e) for (const l of e.sd) { const h = hit(l); if (h) tot[h[0]] += h[1]; }
        }
        // the conqueror only changes keystones: pick the best one
        let best = null; const seen = new Set();
        for (const c of (conqs.length ? conqs : [null])) {
          const t2 = Float64Array.from(tot);
          if (c && c.keystone) for (const k of keystones) for (const l of c.keystone.sd) { const h = hit(l); if (h) t2[h[0]] += h[1]; }
          if (c && c.keystone && keystones.length) { const h = wishIx.get('name:' + c.keystone.name); if (h !== undefined) t2[h] += keystones.length; }
          // rough score while scanning: each wish scaled by its typical size
          let score = 0, ok = true;
          opts.wishes.forEach((w, i) => { score += t2[i] * w.weight / (scale[i] || 1); if (w.must && !(t2[i] > 0)) ok = false; });
          seen.add(score + ':' + ok);
          if (!best || (ok && !best.ok) || (ok === best.ok && score > best.score)) best = { ok, score, totals: Array.from(t2), conqueror: c && c.name };
        }
        if (best && seen.size === 1) best.conqueror = null;   // the conqueror doesn't matter here
        if (best && best.score > 0) results.push({ type, seed: T2.seedMin + so, ...best });
        done++;
        if (done % 400 === 0) { if (opts.onProgress) opts.onProgress(done / total); await new Promise(r => setTimeout(r, 0)); if (opts.cancelled && opts.cancelled()) return null; }
      }
    }
    // final score: every wish counts as (its total / the best total any jewel
    // reaches for it) x its weight, so stats of different sizes compare fairly
    const max = opts.wishes.map((w, i) => results.reduce((m, r) => Math.max(m, r.totals[i]), 0) || 1);
    for (const r of results) r.score = opts.wishes.reduce((a, w, i) => a + w.weight * r.totals[i] / max[i], 0);
    results.sort((a, b) => (b.ok - a.ok) || (b.score - a.score));
    return results.slice(0, opts.keep || 100);
  }
  // Per-node changes for one result (hover preview / details).
  async function changes(T, type, seed, nodes, conqueror) {
    const T2 = T.types[type], so = seed - T2.seedMin, ss = T2.seedMax - T2.seedMin + 1;
    const out = [];
    let src = null, gvData = null;
    if (type === 1) gvData = await gvScan(T.gv, nodes.filter(n => n.type !== 'keystone').map(n => n.id)); else src = await loadSmall(type);
    for (const n of nodes) {
      let e = null;
      if (n.type === 'keystone') { if (conqueror && conqueror.keystone) e = { name: conqueror.keystone.name, sd: conqueror.keystone.sd }; }
      else if (type === 1) { const d = gvData[n.id]; if (d) { const p = new Uint32Array(ss); let o = 0; for (let s = 0; s < ss; s++) { p[s] = o; o += d.lens[s]; } e = effect(T, 1, so, n, d, p); } }
      else e = effect(T, type, so, n, src);
      if (e) out.push({ id: n.id, from: n.name, to: e.name, sd: e.sd });
    }
    return out;
  }

  const api = { urls, reader, nodeLines, lookup, find, changes, possibleLines, keyOf, KIND, loadSmall, tablesLocal, ALL_FILES, DIR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Timeless = api;
})(typeof window !== 'undefined' ? window : globalThis);
