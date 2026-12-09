// Reads tree links and codes from other sites:
// - the official pathofexile.com passive / atlas tree links (versions 1-6),
// - poe.ninja atlas tree links (.../atlas-trees/<league>/tree/<code>[/full]),
//   which carry the same code as the official site,
// - poeplanner.com links (little-endian node list),
// - Path of Building codes and share links (pobb.in, pastebin, poe.ninja/pob...).
// Returns { kindHint, classIndex, ids, choices, format } or null.
(function (global) {
  'use strict';

  function b64urlToBytes(code) {
    let s = code.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    while (s.length % 4) s += '=';
    let bin;
    try { bin = (typeof atob === 'function') ? atob(s) : Buffer.from(s, 'base64').toString('binary'); }
    catch (e) { return null; }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Path parts that could be a tree code, longest first.
  function candidateCodes(text) {
    const path = text.replace(/\s/g, '').replace(/[?#].*$/, '');
    return path.split('/').filter(part => part.length >= 8 && /^[A-Za-z0-9_-]+=*$/.test(part))
      .sort((a, b) => b.length - a.length);
  }

  function decodeTreeLink(text) {
    if (!text) return null;
    for (const code of candidateCodes(text)) {
      const r = decodeCode(code, text.toLowerCase());
      if (r && r.ids.length) return r;
    }
    return null;
  }

  function decodeCode(code, lower) {
    const b = b64urlToBytes(code);
    if (!b || b.length < 6) return null;
    const kindHint = /atlas/.test(lower) ? 'atlas' : /passive|skill-tree|\/builds?\//.test(lower) ? 'passive' : null;
    const ver = ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];
    const ids = [];
    const choices = {};
    const clusterIds = [];
    const ppCount = b.length >= 7 ? b[5] + b[6] * 256 : -1;
    if ((/poeplanner\.com/.test(lower) || ver > 6) && ppCount >= 0 && 7 + ppCount * 2 <= b.length) {
      for (let i = 7; i < 7 + ppCount * 2; i += 2) ids.push(b[i] + b[i + 1] * 256);
      return { kindHint, classIndex: null, ids, choices, format: 'poeplanner' };
    }
    if (ver < 1 || ver > 6) return null;
    const classIndex = b[4];
    let p = ver >= 4 ? 7 : 6;
    const end = ver >= 5 ? 7 + b[6] * 2 : b.length;
    if (end > b.length) return null;
    for (; p + 1 < end; p += 2) ids.push((b[p] << 8) + b[p + 1]);
    if (ver >= 5 && end < b.length) {
      p = end;
      const clusters = b[p++] || 0;
      for (let k = 0; k < clusters && p + 1 < b.length; k++, p += 2) clusterIds.push(65536 + (b[p] << 8) + b[p + 1]);
      if (ver >= 6 && p < b.length) {
        const masteries = b[p++] || 0;
        for (let k = 0; k < masteries && p + 3 < b.length + 0; k++, p += 4) {
          const effect = (b[p] << 8) + b[p + 1];
          const node = (b[p + 2] << 8) + b[p + 3];
          choices[node] = effect;
        }
      }
    }
    const ascByte = ver >= 4 ? b[5] : 0;
    return { kindHint, classIndex, ids, choices, clusterIds, format: 'official', ascendClassId: ascByte & 3, secondaryAscendClassId: (ascByte >> 2) & 63 };
  }

  // Official pathofexile.com tree link (version 6), which PoB and the game's site read.
  function encodeTreeLink(o) {
    const nodes = o.nodes || [], clusters = o.clusterIds || [], choices = Object.entries(o.choices || {});
    const b = [0, 0, 0, 6, o.classIndex || 0, ((o.ascendancy || 0) & 3) | (((o.bloodline || 0) & 63) << 2), nodes.length & 255];
    const u16 = v => b.push((v >> 8) & 255, v & 255);
    nodes.forEach(u16);
    b.push(clusters.length & 255);
    clusters.forEach(id => u16(id - 65536));
    b.push(choices.length & 255);
    for (const [node, effect] of choices) { u16(Number(effect)); u16(Number(node)); }
    let bin = '';
    for (const x of b) bin += String.fromCharCode(x);
    const code = (typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64'))
      .replace(/\+/g, '-').replace(/\//g, '_');
    return `https://www.pathofexile.com/${o.kind === 'atlas' ? 'atlas' : 'passive'}-skill-tree/${code}`;
  }

  // ---------- Path of Building ----------
  // A PoB code is base64url(zlib(XML)). Share sites hand out a link whose
  // "raw" page is that code (same list PoB itself uses).
  const POB_SITES = [
    { re: /pobb\.in\/(?:pob\/)?([^?#\s]+?)\/?(?:[?#]|$)/i, raw: id => `https://pobb.in/pob/${id}` },
    { re: /poe\.ninja\/(?:poe1\/)?pob\/(?:raw\/)?(\w+)/i, raw: id => `https://poe.ninja/poe1/pob/raw/${id}` },
    { re: /pastebinp?\.com\/(?:raw\/)?(\w+)/i, raw: id => `https://pastebin.com/raw/${id}` },
    { re: /pob\.codes\/b\/([^\/?#\s]+)/i, raw: id => `https://api.pob.codes/${id}/raw` },
    { re: /rentry\.co\/(\w+)/i, raw: id => `https://rentry.co/paste/${id}/raw` },
    { re: /poedb\.tw\/pob\/([^\/?#\s]+)/i, raw: id => `https://poedb.tw/pob/${id}/raw` },
    { re: /maxroll\.gg\/poe\/pob\/([^\/?#\s]+)/i, raw: id => `https://maxroll.gg/poe/api/pob/${id}` },
  ];
  function pobRawUrl(text) {
    const t = String(text || '').trim();
    if (!/^(https?:\/\/)?[\w.-]+\.\w+\//i.test(t)) return null;
    for (const site of POB_SITES) { const m = t.match(site.re); if (m) return site.raw(m[1]); }
    return null;
  }
  // The zlib stream inside a PoB code, or null when the text isn't one.
  function pobBytes(text) {
    const t = String(text || '').replace(/\s/g, '');
    if (t.length < 40 || !/^[A-Za-z0-9_+\/-]+=*$/.test(t)) return null;
    const b = b64urlToBytes(t.replace(/\+/g, '-').replace(/\//g, '_'));
    if (!b || b.length < 8) return null;
    const ok = (b[0] & 0x0f) === 8 && ((b[0] << 8) | b[1]) % 31 === 0;
    return ok ? b : null;
  }
  // Finds a PoB code inside a downloaded page (plain code, JSON, or HTML).
  function findPobCode(text) {
    const t = String(text || '');
    if (pobBytes(t)) return t.trim();
    const runs = t.match(/[A-Za-z0-9_+\/-]{40,}=*/g) || [];
    runs.sort((a, b) => b.length - a.length);
    return runs.find(r => pobBytes(r)) || null;
  }
  async function inflate(bytes) {
    if (typeof DecompressionStream === 'function') {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
      return await new Response(stream).text();
    }
    return require('zlib').inflateSync(Buffer.from(bytes)).toString('utf8');
  }
  const attrs = str => {
    const out = {};
    str.replace(/([\w:-]+)\s*=\s*"([^"]*)"/g, (_, k, v) => { out[k] = v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'); });
    return out;
  };
  // Reads the active passive tree out of a PoB build XML. PoB keeps no atlas tree.
  function parsePobXml(xml) {
    if (!/<PathOfBuilding/i.test(xml)) return null;
    const treeTag = xml.match(/<Tree\b([^>]*)>/);
    const active = treeTag ? (parseInt(attrs(treeTag[1]).activeSpec, 10) || 1) : 1;
    const specs = [];
    const re = /<Spec\b([^>]*?)(\/>|>([\s\S]*?)<\/Spec>)/g;
    let m;
    while ((m = re.exec(xml))) specs.push({ a: attrs(m[1]), body: m[3] || '' });
    if (!specs.length) return null;
    const spec = specs[Math.min(active, specs.length) - 1];
    const build = attrs((xml.match(/<Build\b([^>]*)>/) || [])[1] || '');
    const extra = { format: 'pob', title: spec.a.title || '', specCount: specs.length, treeVersion: spec.a.treeVersion || '',
      className: build.className || '', ascendClassName: build.ascendClassName || '', level: build.level || '',
      ascendClassId: Number(spec.a.ascendClassId) || 0, secondaryAscendClassId: Number(spec.a.secondaryAscendClassId) || 0, xml };
    if (spec.a.nodes !== undefined) {
      const all = (spec.a.nodes.match(/\d+/g) || []).map(Number);
      const ids = all.filter(id => id < 0x10000);
      Object.assign(extra, pobClusters(all.filter(id => id >= 0x10000), xml, spec.body));
      const choices = {};
      (spec.a.masteryEffects || '').replace(/\{(\d+),(\d+)\}/g, (_, n, e) => { choices[n] = Number(e); });
      const classIndex = spec.a.classId !== undefined ? Number(spec.a.classId) : null;
      return Object.assign({ kindHint: 'passive', classIndex, ids, choices }, extra);
    }
    const url = (spec.body.match(/<URL>\s*([\s\S]*?)\s*<\/URL>/) || [])[1];
    const link = url && decodeTreeLink(url);
    return link ? Object.assign(link, { kindHint: 'passive' }, extra) : null;
  }
  // Cluster jewel nodes. PoB numbers them 0x10000 + node index (bits 0-3)
  // + jewel size (4-5: 0 small, 1 medium, 2 large) + outer socket's "large
  // index" (6-8) + medium socket index (9-10). Grouped per outer socket, with
  // the jewels' names and notables when the build has the items.
  function pobClusters(ids, xml, specBody) {
    if (!ids.length) return { clusters: [], clusterJewels: [], clusterIds: [] };
    const items = {};
    const itemRe = /<Item\b([^>]*)>([\s\S]*?)<\/Item>/g;
    let m;
    while ((m = itemRe.exec(xml))) items[attrs(m[1]).id] = m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const SIZES = ['Small', 'Medium', 'Large'];
    const jewelOf = text => {
      const lines = text.split('\n').map(l => l.replace(/\{[^}]*\}/g, '').trim()).filter(Boolean);
      const baseAt = lines.findIndex(l => /^(Small|Medium|Large) Cluster Jewel$/.test(l));
      if (baseAt < 0) return null;
      const rarity = (lines.find(l => /^Rarity:/.test(l)) || '').replace('Rarity:', '').trim();
      const name = baseAt >= 2 && rarity !== 'NORMAL' && rarity !== 'MAGIC' ? lines[baseAt - 1] : '';
      const adds = lines.map(l => l.match(/^Adds (\d+) Passive Skills/)).find(Boolean);
      // Voices: "Adds 3 Jewel Socket Passive Skills" + "Adds 3 Small Passive Skills which grant nothing"
      const voiceSockets = lines.map(l => l.match(/^Adds (\d+) Jewel Socket Passive Skills?$/)).find(Boolean);
      const nothing = lines.map(l => l.match(/^Adds (\d+) Small Passive Skills? which grant nothing$/)).find(Boolean);
      return {
        size: SIZES.indexOf(lines[baseAt].split(' ')[0]), base: lines[baseAt], name: name === 'New Item' ? '' : name,
        passives: adds ? Number(adds[1]) : voiceSockets ? Number(voiceSockets[1]) + (nothing ? Number(nothing[1]) : 0) : null,
        nothing: nothing ? Number(nothing[1]) : undefined,
        notables: lines.map(l => l.match(/^1 Added Passive Skill is (?!a Jewel Socket)(.+)$/)).filter(Boolean).map(x => x[1]),
        sockets: voiceSockets ? Number(voiceSockets[1]) : (() => { const m = lines.map(l => l.match(/^(\d+) Added Passive Skills? (?:are|is a) Jewel Sockets?$/)).find(Boolean); return m ? Number(m[1]) : (/^Large/.test(lines[baseAt]) ? 2 : /^Medium/.test(lines[baseAt]) ? 1 : 0); })(),
        keystone: (lines.map(l => l.match(/^Adds (?!\d+ (?:Passive|Jewel Socket|Small Passive))(.+)$/)).find(Boolean) || [])[1] || null,
        grants: lines.map(l => l.match(/^Added Small Passive Skills grant: (.+)$/)).filter(Boolean).map(x => x[1]),
      };
    };
    const sockets = {};
    (specBody.match(/<Socket\b[^>]*>/g) || []).forEach(t => { const a = attrs(t); if (a.itemId && a.itemId !== '0') sockets[a.nodeId] = a.itemId; });
    const by = new Map(), jewels = [];
    for (const id of ids) {
      const large = (id >> 6) & 7;
      if (!by.has(large)) by.set(large, { large, nodes: [], sizes: [0, 0, 0] });
      const c = by.get(large);
      c.nodes.push(id);
      c.sizes[(id >> 4) & 3]++;
    }
    // socketed cluster jewels, by socket node id (outer sockets and the
    // sockets inside clusters both have normal tree ids; the app maps them)
    for (const [nodeId, itemId] of Object.entries(sockets)) {
      const j = items[itemId] && jewelOf(items[itemId]);
      if (j) { j.socket = Number(nodeId); jewels.push(j); }
    }
    return { clusters: [...by.values()], clusterJewels: jewels, clusterIds: ids };
  }

  // Text -> tree link object for a PoB code or raw XML; null if it's neither.
  async function decodePob(text) {
    if (/<PathOfBuilding/i.test(text)) return parsePobXml(text);
    const code = findPobCode(text);
    if (!code) return null;
    return parsePobXml(await inflate(pobBytes(code)));
  }

  // ---------- writing Path of Building codes ----------
  const xmlEsc = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  // Stand-in jewels for clusters the planner only knows by shape: a real
  // enchant with notables it can roll, so PoB lays out the same nodes.
  const POB_FILL = {
    small: { grants: '4% increased maximum Life', notables: ["Gladiator's Fortitude", 'Towering Threat', 'Flow of Life'] },
    medium: { grants: '15% increased Critical Strike Chance', notables: ['Precise Retaliation', 'Skullbreaker', 'Pressure Points', 'Overwhelming Malice'] },
    large: { grants: '12% increased Physical Damage', notables: ['Iron Breaker', 'Master the Fundamentals', 'Force Multiplier', 'Furious Assault', 'Grim Oath', 'Battle-Hardened'] },
  };
  // j: { kind, passives, notables, sockets, label, enchant: [full enchant lines],
  //      names: [notables] }; without enchant or names, stand-ins keep the shape.
  const KEYSTONE_UNIQUES = { 'Lone Messenger': 'Calamitous Visions', "Veteran's Awareness": 'The Front Line', 'Secrets of Suffering': 'The Interrogation',
    'Disciple of Kitava': "Kitava's Teachings", "Nature's Patience": 'Natural Affinity', 'Hollow Palm Technique': 'One With Nothing', 'Kineticism': 'The Siege' };
  function pobJewelText(j) {
    if (j.keystone) return ['Rarity: UNIQUE', KEYSTONE_UNIQUES[j.keystone] || 'Planner Keystone Cluster', 'Small Cluster Jewel', 'Implicits: 0', 'Adds ' + j.keystone].join('\n');
    const fill = POB_FILL[j.kind];
    const names = [...new Set([...(j.names || []), ...(j.enchant ? [] : fill.notables)])].slice(0, j.notables);
    const base = j.kind[0].toUpperCase() + j.kind.slice(1) + ' Cluster Jewel';
    const imp = [`{crafted}Adds ${j.passives} Passive Skills`];
    if (j.sockets) imp.push(`{crafted}${j.sockets} Added Passive Skill${j.sockets > 1 ? 's are Jewel Sockets' : ' is a Jewel Socket'}`);
    for (const line of (j.enchant && j.enchant.length ? j.enchant : ['Added Small Passive Skills grant: ' + fill.grants])) imp.push('{crafted}' + line);
    return ['Rarity: RARE', j.label || 'Planner Cluster', base, 'Item Level: 84', 'LevelReq: 54', `Implicits: ${imp.length}`, ...imp,
      ...names.map(n => `1 Added Passive Skill is ${n}`)].join('\n');
  }
  // o: { className, classId, nodes (tree ids, nested sockets included), clusterIds,
  //      choices {node: effect}, jewels {socketId: jewel} for the allocated sockets }
  function pobXml(o) {
    const items = [], sockets = [], slots = [];
    for (const [sid, j] of Object.entries(o.jewels || {})) {
      if (!j || !POB_FILL[j.kind]) continue;
      items.push(`<Item id="${items.length + 1}">\n${xmlEsc(pobJewelText(j))}\n</Item>`);
      sockets.push(`<Socket nodeId="${sid}" itemId="${items.length}"/>`);
    }
    for (const [sid, text] of Object.entries(o.socketItems || {})) {
      items.push(`<Item id="${items.length + 1}">\n${xmlEsc(text)}\n</Item>`);
      sockets.push(`<Socket nodeId="${sid}" itemId="${items.length}"/>`);
    }
    for (const [slot, text] of Object.entries(o.items || {})) {
      if (!text) continue;
      items.push(`<Item id="${items.length + 1}">\n${xmlEsc(text)}\n</Item>`);
      slots.push(`<Slot name="${xmlEsc(slot)}" itemId="${items.length}"/>`);
    }
    // Animate Guardian's gear: a second item set its gem points at (as PoB does)
    const guardianSlots = [];
    for (const [slot, text] of Object.entries(o.guardian || {})) {
      if (!text) continue;
      items.push(`<Item id="${items.length + 1}">\n${xmlEsc(text)}\n</Item>`);
      guardianSlots.push(`<Slot name="${xmlEsc(slot)}" itemId="${items.length}"/>`);
    }
    const guardianSet = guardianSlots.length ? `\n<ItemSet id="2" title="Animate Guardian" useSecondWeaponSet="nil">${guardianSlots.join('')}</ItemSet>` : '';
    const mastery = Object.entries(o.choices || {}).map(([n, e]) => `{${n},${e}}`).join(',');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding>\n' +
      `<Build level="${o.level || 100}" targetVersion="3_0" className="${xmlEsc(o.className)}" ascendClassName="${xmlEsc(o.ascendClassName || 'None')}" mainSocketGroup="${o.mainSocketGroup || 1}" viewMode="TREE" bandit="None" pantheonMajorGod="None" pantheonMinorGod="None"/>\n` +
      '<Import/>\n<Calcs/>\n<Skills activeSkillSet="1" defaultGemLevel="normalMaximum" defaultGemQuality="0"><SkillSet id="1">' + skillsXml(o.groups, guardianSlots.length ? 2 : 0) + '</SkillSet></Skills>\n' +
      `<Tree activeSpec="1">\n<Spec title="${xmlEsc(o.title || 'Path of Planning')}" treeVersion="${o.treeVersion || '3_30'}" classId="${o.classId}" ascendClassId="${o.ascendClassId || 0}" secondaryAscendClassId="${o.secondaryAscendClassId || 0}" masteryEffects="${mastery}" nodes="${[...o.nodes, ...(o.clusterIds || [])].join(',')}">\n` +
      `<URL>\n${o.url || ''}\n</URL>\n<Sockets>${sockets.join('')}</Sockets>\n${overridesXml(o.tattoos)}</Spec>\n</Tree>\n` +
      `<Notes/>\n<TreeView searchStr="" zoomY="0" showHeatMap="nil" zoomLevel="3" showStatDifferences="true" zoomX="0"/>\n` +
      `<Items activeItemSet="1" useSecondWeaponSet="nil">\n${items.join('\n')}\n<ItemSet id="1" useSecondWeaponSet="nil">${slots.join('')}</ItemSet>${guardianSet}\n</Items>\n` +
      configXml(o.pobConfig) + '\n</PathOfBuilding>\n';
  }
  // tattoos kept from an imported build
  function overridesXml(t) {
    const list = Object.entries(t || {});
    if (!list.length) return '';
    return '<Overrides>' + list.map(([id, x]) => '<Override ' + Object.entries(Object.assign({}, x.raw || {}, { nodeId: id, dn: x.name })).map(([k, v]) => `${xmlEsc(k)}="${xmlEsc(v)}"`).join(' ') + '>\n' + x.lines.map(xmlEsc).join('\n') + '\n</Override>').join('') + '</Overrides>\n';
  }
  // PoB's Configuration tab inputs kept from an imported build
  function configXml(pc) {
    if (!pc) return '<Config/>';
    if (pc.raw) return `<Config activeConfigSet="1"><ConfigSet id="1">${pc.raw.map(a => '<Input ' + Object.entries(a).map(([k, v]) => `${xmlEsc(k)}="${xmlEsc(v)}"`).join(' ') + '/>').join('')}</ConfigSet></Config>`;
    const inputs = [
      ...Object.keys(pc.conditions || {}).map(k => `<Input name="${xmlEsc(/^(Lifetap|Onslaught|Fortification|Phasing|Unholy|Elusive|Tailwind|Adrenaline|Divinity)/.test(k) ? 'buff' + k : 'condition' + k)}" boolean="true"/>`),
      ...Object.keys(pc.enemyConditions || {}).map(k => `<Input name="conditionEnemy${xmlEsc(k)}" boolean="true"/>`),
      ...Object.entries(pc.multipliers || {}).map(([k, v]) => `<Input name="multiplier${xmlEsc(k)}" number="${Number(v)}"/>`)];
    return `<Config activeConfigSet="1"><ConfigSet id="1">${inputs.join('')}</ConfigSet></Config>`;
  }
  function skillsXml(groups, guardianSet) {
    return (groups || []).map(g => `<Skill enabled="${g.enabled === false ? 'false' : 'true'}" slot="${xmlEsc(g.slot || '')}" label="${xmlEsc(g.label || '')}" mainActiveSkill="${g.mainActive || 1}">` +
      (g.gems || []).map(x => `<Gem nameSpec="${xmlEsc(x.name || '')}" skillId="${xmlEsc(x.skillId || '')}" level="${x.level || 20}" quality="${x.quality || 0}" enabled="${x.enabled === false ? 'false' : 'true'}"` +
        (x.minion ? ` skillMinion="${xmlEsc(x.minion)}"` : '') + (guardianSet && /^AnimateGuardian/.test(x.skillId || '') ? ` skillMinionItemSet="${guardianSet}"` : '') + '/>').join('') +
      '</Skill>').join('');
  }
  async function deflate(str) {
    if (typeof CompressionStream === 'function') {
      const stream = new Blob([new TextEncoder().encode(str)]).stream().pipeThrough(new CompressionStream('deflate'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return new Uint8Array(require('zlib').deflateSync(Buffer.from(str, 'utf8'), { level: 9 }));
  }
  async function encodePob(o) {
    const b = await deflate(pobXml(o));
    let bin = '';
    for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
    return (typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64')).replace(/\+/g, '-').replace(/\//g, '_');
  }

  const api = { decodeTreeLink, encodeTreeLink, pobRawUrl, pobBytes, decodePob, parsePobXml, pobXml, encodePob };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.TreeLink = api;
})(typeof window !== 'undefined' ? window : globalThis);
