/* Path of Planning: the Character panel. Items, skills, level and the basic
 * numbers worked out by calc.js. The build lives in the passive tree's state
 * (state.passive.build) next to the tree itself. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const G = window.GAME_DATA;
  const C = window.Calc;
  let api = null;
  let timer = null;
  let last = null;            // last calculation
  const parsed = new Map();   // item text -> parsed item
  const parse = text => { if (!parsed.has(text)) { try { parsed.set(text, C.parseItem(text)); } catch (e) { parsed.set(text, null); } } return parsed.get(text); };
  const EQUIP = ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt', 'Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5',
    'Graft 1', 'Graft 2', 'Head', 'Body', 'Arm', 'Leg'];
  const RARITY_COLOR = { NORMAL: '#c8c8c8', MAGIC: '#8888ff', RARE: '#ffff77', UNIQUE: '#af6025', RELIC: '#60c060' };

  function build() {
    const st = api.state();
    if (!st) return null;
    if (!st.build) st.build = { level: 90, items: {}, socketItems: {}, groups: [], main: 0, config: { auras: true } };
    const b = st.build;
    b.items = b.items || {}; b.socketItems = b.socketItems || {}; b.guardian = b.guardian || {}; b.groups = b.groups || []; b.config = b.config || { auras: true };
    return b;
  }
  const change = fn => { api.pushHistory(); fn(); api.save(); update(); if (api.redraw) api.redraw(); };

  // ---------- calculation ----------
  let lastInput = null;
  function calculate() {
    const b = build();
    if (!b) return null;
    const items = {};
    const anoints = [];
    for (const [slot, text] of Object.entries(b.items)) {
      const it = text && parse(text);
      if (!it) continue;
      items[slot] = it;
      for (const e of [...it.implicits, ...it.explicits]) { const m = e.line.match(/^Allocates (.+)$/); if (m) anoints.push(m[1]); }
    }
    const guardian = {};
    for (const [slot, text] of Object.entries(b.guardian || {})) { const it = text && parse(text); if (it) guardian[slot] = it; }
    const sockets = api.jewelSockets();
    const jewels = sockets.filter(s => !s.cluster && b.socketItems[s.id]).map(s => parse(b.socketItems[s.id])).filter(Boolean);
    const cls = api.classInfo();
    const attr = (G.classAttr || [])[cls.index] || CLASS_ATTR[cls.index] || [20, 20, 20];
    const group = b.groups[b.main] || null;
    const actives = group ? C.activeGems(group) : [];
    const active = actives[Math.max(0, Math.min(actives.length - 1, (group && group.mainActive || 1) - 1))];
    const cfg = b.config || {};
    const usePob = cfg.pob && cfg.pobConditions !== false;
    return C.calculate(lastInput = {
      level: b.level, classIndex: cls.index, classAttr: attr,
      treeLines: api.treeLines(anoints, b.socketItems), items, jewels, guardian,
      skill: group ? { gems: group.gems, activeId: active && active.skillId, slot: group.slot } : null,
      groups: b.groups,
      config: { auras: cfg.auras !== false, flasks: cfg.flasks !== false, curses: cfg.curses !== false, exposure: cfg.exposure !== false, enemyType: cfg.enemy || 'Pinnacle', minionBuffs: cfg.minionBuffs !== false, minionCount: cfg.minions || 0, charges: { power: cfg.power ? 3 : 0, frenzy: cfg.frenzy ? 3 : 0, endurance: cfg.endurance ? 3 : 0 },
        multipliers: Object.assign({}, usePob && cfg.pob.multipliers), conditions: Object.assign({}, usePob && cfg.pob.conditions), enemyConditions: Object.assign({}, usePob && cfg.pob.enemyConditions), pantheon: (usePob && cfg.pob.pantheon) || [] },
    });
  }
  // base attributes per class (the tree export's base_str etc.)
  const CLASS_ATTR = [[20, 20, 20], [32, 14, 14], [14, 32, 14], [14, 14, 32], [23, 23, 14], [23, 14, 23], [14, 23, 23]];

  function update() {
    clearTimeout(timer);
    timer = setTimeout(render, 30);
  }
  const fmt = (v, d = 0) => (v === undefined || v === null || isNaN(v)) ? '-' : Number(v).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
  function render() {
    const sec = $('charSection');
    if (!sec) return;
    const st = api.state();
    sec.hidden = !st;
    if (!st) return;
    const b = build();
    $('charLevel').value = b.level;
    const nItems = Object.values(b.items).filter(Boolean).length + Object.keys(b.socketItems).length + Object.keys(b.guardian).length;
    $('itemsBtn').textContent = nItems ? `Items (${nItems})` : 'Items';
    // main skill choices: every active gem of every group
    const sel = $('mainSkill');
    const opts = [];
    b.groups.forEach((g, gi) => C.activeGems(g).forEach((gem, ai) => opts.push({ gi, ai, label: `${G.skills[gem.skillId].name}${g.slot ? ' (' + g.slot + ')' : g.label ? ' (' + g.label + ')' : ''}` })));
    sel.innerHTML = opts.length ? opts.map(o => `<option value="${o.gi}:${o.ai}"${b.main === o.gi && ((b.groups[o.gi].mainActive || 1) - 1) === o.ai ? ' selected' : ''}>${esc(o.label)}</option>`).join('')
      : '<option value="">No skills yet: add them under Skills</option>';
    sel.disabled = !opts.length;
    $('cfgAuras').checked = b.config.auras !== false; $('cfgFlasks').checked = b.config.flasks !== false; $('cfgCurses').checked = b.config.curses !== false; $('cfgMinionBuffs').checked = b.config.minionBuffs !== false; $('cfgExposure').checked = b.config.exposure !== false; $('cfgEnemy').value = b.config.enemy || 'Pinnacle'; $('cfgMinions').value = b.config.minions || '';
    { const pc = b.config.pob, names = pc ? [...(pc.pantheon || []).map(g => 'pantheon ' + g), ...Object.keys(pc.conditions), ...Object.keys(pc.enemyConditions).map(k => 'enemy ' + k), ...Object.entries(pc.multipliers).map(([k, v]) => k + ' ' + v)] : [];
      $('cfgPobRow').hidden = !names.length; $('cfgPobConditions').checked = b.config.pobConditions !== false;
      $('cfgPobList').textContent = names.length ? '(' + names.length + ')' : ''; $('cfgPobRow').title = 'Ticked in Path of Building\'s Configuration tab: ' + names.join(', '); }
    $('cfgPower').checked = !!b.config.power; $('cfgFrenzy').checked = !!b.config.frenzy; $('cfgEndurance').checked = !!b.config.endurance;

    try { last = calculate(); } catch (e) { last = null; console.error(e); }
    const out = $('calcOut');
    if (!last) { out.innerHTML = '<div class="muted small">Could not work out this build.</div>'; return; }
    const o = last.output;
    const row = (k, v, title) => `<div class="cRow"${title ? ` title="${esc(title)}"` : ''}><span>${k}</span><b>${v}</b></div>`;
    let html = '';
    const sk = o.skill;
    html += '<div class="cHead">Offence</div>';
    if (!sk) html += '<div class="muted small">Pick a main skill to see its damage.</div>';
    else if (sk.note) html += `<div class="muted small">${esc(sk.name)}: ${esc(sk.note)}</div>`;
    else {
      const hits = sk.rawAverageHit > 0 || !sk.dotDps;
      const ail = Object.entries(sk.ailments || {}).filter(([, a]) => a.dps > 0);
      if (sk.dotDps || ail.length) html += row(esc(sk.name) + ' total DPS', fmt(sk.totalDps), 'Hits + the skill\'s own damage over time + ignite, bleed and poison, against the enemy below.');
      if (hits) {
        html += row((sk.dotDps || ail.length ? 'Hit DPS' : esc(sk.name) + ' hit DPS'), fmt(sk.dps), 'Average hit x hits per second x chance to hit, against the enemy below.');
        html += row('Average hit', fmt(sk.averageHit), `Including critical strikes and the enemy's resistances and armour. Before the enemy: ${fmt(sk.rawAverageHit)}`);
      }
      for (const [t, d] of Object.entries(sk.dot || {})) html += row(`${t} damage over time`, fmt(d.dps), `${fmt(d.base)} base per second, scaled by damage-over-time modifiers and DoT multiplier, against ${fmt(d.res)}% ${t.toLowerCase()} resistance`);
      if (sk.dot && !hits) html += `<div class="cNote muted small">${esc(Object.entries(sk.dot).map(([t, d]) => `${t}: ${fmt(d.res)}% resist`).join(' · '))}${sk.supports.length ? ' · with ' + esc(sk.supports.join(', ')) : ''}</div>`;
      for (const [n, a] of ail) html += row(n + ' DPS', fmt(a.dps), `${fmt(a.chance)}% chance${a.stacks ? `, ${fmt(a.stacks, 1)} poisons on the enemy` : ''}. ${n === 'Poison' ? 'All stacks add up.' : 'Only the strongest one counts.'}`);
      if (sk.blocked && sk.blocked.length) html += `<div class="cNote muted small">${esc((sk.blockedBy || []).join(', ') || 'An item')} stops your ${esc(sk.blocked.join(' and ').toLowerCase())} damage${sk.averageHit ? '' : '. Only damage converted to an allowed type counts, for example from a flask'}.</div>`;
      if (hits) {
      html += row(sk.type === 'attack' ? 'Attacks per second' : 'Casts per second', fmt(sk.speed, 2));
      html += row('Crit chance / multiplier', `${fmt(sk.critChance, 2)}% / ${fmt(sk.critMulti * 100)}%`);
      }
      if (sk.type === 'attack') html += row('Chance to hit', `${fmt(sk.hitChance)}%`, `Accuracy ${fmt(sk.accuracy)} against the enemy's ${fmt(o.enemy && o.enemy.evasion)} evasion`);
      const types = Object.entries(sk.types || {}).map(([t, [a, c]]) => `${t} ${fmt(a)}-${fmt(c)}`).join(', ');
      if (types) html += `<div class="cNote muted small">${esc(types)}${sk.supports.length ? ' · with ' + esc(sk.supports.join(', ')) : ''}${sk.dualWield ? ' · dual wielding' : ''}</div>`;
      const vs = Object.entries(sk.enemy || {}).map(([t, e]) => t === 'Physical'
        ? `${t}: ${fmt(e.res)}% reduction`
        : `${t}: ${fmt(e.res)}% resist${e.pen ? `, ${fmt(e.pen)}% pen` : ''}`);
      if (vs.length) html += `<div class="cNote muted small" title="Damage multiplier per type: ${esc(Object.entries(sk.enemy).map(([t, e]) => t + ' x' + fmt(e.mult, 2)).join(', '))}">Against the enemy: ${esc(vs.join(' · '))}</div>`;
    }
    const en = o.enemy;
    if (en) {
      html += '<div class="cHead">Enemy</div>';
      const er = t => `${fmt(en.resist[t])}%${en.equal[t] ? '*' : ''}`;
      html += row(esc(en.label), `level ${en.level}`);
      html += row('Resistances', `<span class="rFire">${er('Fire')}</span> / <span class="rCold">${er('Cold')}</span> / <span class="rLight">${er('Lightning')}</span> / <span class="rChaos">${er('Chaos')}</span>`,
        'Fire / Cold / Lightning / Chaos, after your curses, exposure and "Enemies have" mods. Capped at 75%, floored at -200%.' + (Object.keys(en.equal).length ? ' * equal to yours.' : ''));
      html += row('Armour / evasion', `${fmt(en.armour)} / ${fmt(en.evasion)}`);
      const notes = [];
      if (en.curses.length) notes.push('Cursed with ' + en.curses.join(', '));
      const ex = Object.entries(en.exposure || {}).map(([t, v]) => `${t} ${fmt(v)}%`);
      if (ex.length) notes.push('Exposure: ' + ex.join(', '));
      if (Object.keys(en.equal).length) notes.push('* ' + Object.keys(en.equal).join(', ') + ' resistance equal to yours');
      if (notes.length) html += `<div class="cNote muted small">${esc(notes.join(' · '))}</div>`;
    }
    const mn = o.minions;
    if (mn && (mn.list.length || mn.manual)) {
      html += '<div class="cHead">Minions</div>';
      html += row('Minions summoned', fmt(mn.total) + (mn.manual ? ' <span class="muted">(set by hand)</span>' : ''), 'Feeds "per minion" mods. Counted from your minion skills and their limits' + (mn.manual ? `; counted: ${mn.counted}` : ''));
      for (const m of mn.list) {
        const r = m.res.map((v, i) => `<span class="${['rFire', 'rCold', 'rLight', 'rChaos'][i]}">${v}%</span>`).join(' / ');
        const title = `${m.skill}, level ${m.level}. Armour ${fmt(m.armour)}. Resistances ${m.res.join(' / ')}${m.gear && m.gear.length ? '. Wearing ' + m.gear.join(', ') : ''}`;
        html += row(`${m.count > 1 ? m.count + ' x ' : ''}${esc(m.name)}`, `${fmt(m.life)} life${m.energyShield ? ' + ' + fmt(m.energyShield) + ' ES' : ''} · ${r}`, title);
      }
      if (mn.guardian) html += `<div class="cNote muted small">${mn.guardian.gear.length ? 'Animated Guardian wears ' + esc(mn.guardian.gear.join(', ')) + '. Its gear\'s auras for allies count for you.' : 'Give your Animated Guardian gear under Items (Guardian slots).'}</div>`;
    }
    html += '<div class="cHead">Defence</div>';
    html += row('Life', fmt(o.Life)) + row('Energy shield', fmt(o.EnergyShield)) + row('Mana', fmt(o.Mana));
    if (o.LifeRegen) html += row('Life regeneration', fmt(o.LifeRegen, 1) + '/s');
    if (o.Ward) html += row('Ward', fmt(o.Ward));
    html += row('Armour', `${fmt(o.Armour)} <span class="muted">(${fmt(o.ArmourReductionVs1000)}% vs 1,000 hit)</span>`, 'Physical damage reduction against a single 1,000 damage hit');
    html += row('Evasion', `${fmt(o.Evasion)} <span class="muted">(${fmt(o.EvadeChance)}% evade)</span>`, 'Chance to evade a level 83 monster\'s attacks');
    const res = (t, cls) => `<span class="${cls}" title="${t}: ${o[t + 'ResistTotal']}% total, ${o[t + 'ResistMax']}% max">${o[t + 'Resist']}%</span>`;
    html += row('Resistances', `${res('Fire', 'rFire')} / ${res('Cold', 'rCold')} / ${res('Lightning', 'rLight')} / ${res('Chaos', 'rChaos')}`, 'Fire / Cold / Lightning / Chaos, after the -60% campaign penalty');
    html += row('Block / spell block', `${fmt(o.BlockChance)}% / ${fmt(o.SpellBlockChance)}%`);
    if (o.SpellSuppressionChance) html += row('Spell suppression', `${fmt(o.SpellSuppressionChance)}%`);
    html += row('Str / Dex / Int', `${o.Str} / ${o.Dex} / ${o.Int}`);
    if (o.MovementSpeed) html += row('Movement speed', `${o.MovementSpeed > 0 ? '+' : ''}${o.MovementSpeed}%`);
    if (last.buffs && last.buffs.length) html += `<div class="cNote muted small">Counting buffs from: ${esc(last.buffs.join(', '))}</div>`;
    out.innerHTML = html;
    // what isn't counted
    const missing = [...last.unknown.map(u => ({ line: u.line, why: 'not understood', src: u.src })), ...last.notCounted.map(l => ({ line: l, why: 'conditional' }))];
    $('calcMissingCount').textContent = missing.length ? `(${missing.length})` : '';
    $('calcMissing').hidden = !missing.length;
    $('calcMissingList').innerHTML = missing.slice(0, 300).map(m => `<li title="${esc(m.src || '')}"><span class="muted">${m.why === 'conditional' ? 'Needs a condition' : 'Not modelled'}:</span> ${esc(m.line)}</li>`).join('');
  }

  // ---------- items dialog ----------
  let itemSlot = null;
  function itemSlots() {
    const b = build();
    const list = EQUIP.map(slot => ({ key: slot, label: slot, text: b.items[slot] || '' }));
    for (const s of api.jewelSockets()) if (!s.cluster) list.push({ key: 'socket:' + s.id, label: 'Jewel: ' + (s.name || 'socket ' + s.id), text: b.socketItems[s.id] || '' });
    // jewels kept for sockets that aren't on the tree right now
    const on = new Set(api.jewelSockets().map(s => String(s.id)));
    for (const id of Object.keys(b.socketItems)) if (!on.has(id)) list.push({ key: 'socket:' + id, label: 'Jewel (socket not allocated)', text: b.socketItems[id], off: true });
    // Animate Guardian's gear
    for (const slot of C.GUARDIAN_SLOTS) list.push({ key: 'guardian:' + slot, label: 'Guardian: ' + slot, text: b.guardian[slot] || '' });
    return list;
  }
  function openItems(slot) {
    $('itDialog').hidden = false;
    itemSlot = slot || itemSlot || 'Weapon 1';
    renderItems();
  }
  // Paperdoll: gear laid out like the in-game character screen. Each entry is
  // [slot, grid column, grid row, width, height] on an 8 x 6 grid.
  const DOLL = [['Weapon 1', 1, 1, 2, 4], ['Helmet', 4, 1, 2, 2], ['Amulet', 6, 2, 1, 1], ['Weapon 2', 7, 1, 2, 4],
    ['Ring 1', 3, 3, 1, 1], ['Body Armour', 4, 3, 2, 3], ['Ring 2', 6, 3, 1, 1],
    ['Gloves', 1, 5, 2, 2], ['Belt', 4, 6, 2, 1], ['Boots', 7, 5, 2, 2]];
  const SHORT = { 'Weapon 1': 'Main hand', 'Weapon 2': 'Off hand', 'Body Armour': 'Body armour', 'Graft 1': 'Graft', 'Graft 2': 'Graft',
    Head: 'Wickerman head', Body: 'Wickerman body', Arm: 'Wickerman arm', Leg: 'Wickerman leg' };
  const tipEl = () => { let t = $('itTip'); if (!t) { t = document.createElement('div'); t.id = 'itTip'; t.className = 'itTip'; t.hidden = true; document.body.appendChild(t); } return t; };
  // Item pictures: RePoE (MIT) maps names to GGG art paths; the images come from GGG's CDN.
  const ART = window.ITEM_ART || { b: {}, u: {} };
  function artUrl(it) {
    const p = ((it.rarity === 'UNIQUE' || it.rarity === 'RELIC') && ART.u[it.name]) || ART.b[it.base] || ART.u[it.name];
    return p ? `https://web.poecdn.com/image/Art/2DItems/${p}.png?scale=1` : null;
  }
  function tile(s, cls, style) {
    const it = s.text ? parse(s.text) : null;
    const d = document.createElement('div');
    const rar = it ? (it.rarity || 'NORMAL').toLowerCase() : '';
    d.className = `dTile ${cls || ''} ${it ? 'full r-' + rar : 'empty'}${s.key === itemSlot ? ' sel' : ''}${s.off ? ' off' : ''}`;
    if (style) d.style.cssText = style;
    const label = SHORT[s.key] || s.label;
    d.innerHTML = it
      ? `<span class="dName">${esc(it.name || it.base)}</span>${it.name && it.name !== it.base ? `<span class="dBase">${esc(it.base)}</span>` : ''}`
      : `<span class="dSlot">${esc(label)}</span>`;
    const art = it && artUrl(it);
    if (art) {
      // GGG's own item picture; the name stays as a fallback if it can't load
      const img = new Image();
      img.className = 'dArt'; img.alt = ''; img.referrerPolicy = 'no-referrer';
      img.onload = () => d.classList.add('hasArt');
      img.onerror = () => img.remove();
      img.src = art;
      d.appendChild(img);
    }
    d.onclick = () => { itemSlot = s.key; renderItems(); };
    d.onmouseenter = e => {
      if (!it) return;
      const t = tipEl();
      t.innerHTML = `<div class="itPreview">${itemHtml(it)}</div>`;
      t.hidden = false;
      const r = d.getBoundingClientRect();
      const left = r.right + 8 + t.offsetWidth > innerWidth ? r.left - 8 - t.offsetWidth : r.right + 8;
      t.style.left = Math.max(4, left) + 'px';
      t.style.top = Math.max(4, Math.min(r.top, innerHeight - t.offsetHeight - 4)) + 'px';
    };
    d.onmouseleave = () => { tipEl().hidden = true; };
    return d;
  }
  function renderItems() {
    tipEl().hidden = true;
    const slots = itemSlots();
    const by = new Map(slots.map(s => [s.key, s]));
    const root = $('itDoll');
    root.innerHTML = '';
    const sec = (title, body, note) => { const w = document.createElement('div'); w.className = 'dSec'; w.innerHTML = `<div class="dHead">${title}${note ? ` <span class="muted">${note}</span>` : ''}</div>`; w.appendChild(body); root.appendChild(w); return w; };
    const grid = document.createElement('div'); grid.className = 'dGrid';
    for (const [k, c, r, w, h] of DOLL) grid.appendChild(tile(by.get(k), w * h === 1 ? 'tiny' : '', `grid-column:${c} / span ${w};grid-row:${r} / span ${h}`));
    const cls = (api.state() || {}).ascendancy || (api.classInfo ? api.classInfo().name : "");
    const lvl = build().level;
    sec(`${esc(cls || 'Character')} <span class="muted">level ${lvl}</span>`, grid);
    const flasks = document.createElement('div'); flasks.className = 'dFlasks';
    for (let i = 1; i <= 5; i++) flasks.appendChild(tile(by.get('Flask ' + i), 'flask'));
    sec('Flasks', flasks);
    const row = (keys, title, cls2, note) => { if (!keys.length) return; const d = document.createElement('div'); d.className = 'dRow'; for (const k of keys) d.appendChild(tile(by.get(k), cls2)); sec(title, d, note); };
    row(['Graft 1', 'Graft 2', 'Head', 'Body', 'Arm', 'Leg'], 'Grafts and Wickerman', 'small');
    const jewels = slots.filter(s => s.key.startsWith('socket:'));
    if (jewels.length) row(jewels.map(s => s.key), 'Jewels', 'jewel', `${jewels.filter(s => s.text).length} / ${jewels.filter(s => !s.off).length} sockets filled`);
    else sec('Jewels', Object.assign(document.createElement('div'), { className: 'muted small', textContent: 'Allocate jewel sockets on the tree to give them jewels here.' }));
    const g = slots.filter(s => s.key.startsWith('guardian:'));
    const anyG = g.some(s => s.text) || build().groups.some(gr => gr.gems.some(x => /Animate Guardian/i.test(x.name || '')));
    if (anyG) row(g.map(s => s.key), 'Animated Guardian', 'small');
    const cur = by.get(itemSlot) || by.get('Weapon 1');
    itemSlot = cur.key;
    $('itSlotName').textContent = SHORT[cur.key] && !cur.key.startsWith('socket:') ? `${SHORT[cur.key]} (${cur.label})` : cur.label;
    $('itText').value = cur.text;
    renderItemPreview();
    renderUniquePicker(lastPickerSlot !== itemSlot);
    lastPickerSlot = itemSlot;
  }
  let lastPickerSlot = null;
  function itemHtml(it) {
    const rc = RARITY_COLOR[it.rarity] || '#ccc';
    let h = `<div class="iTitle r-${(it.rarity || 'normal').toLowerCase()}" style="color:${rc}">${esc(it.name || it.base)}${it.name && it.name !== it.base ? `<div class="iBase">${esc(it.base)}</div>` : ''}</div>`;
    if (!it.baseData) h += `<div class="warn small">Unknown base type "${esc(it.base)}": its armour or weapon damage can't be counted.</div>`;
    const w = it.weapon, a = it.armour;
    const prop = (k, v) => `<div class="iProp">${k}: <span>${v}</span></div>`;
    if (it.quality) h += prop('Quality', `+${it.quality}%`);
    if (w) {
      for (const t of ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos']) if (w[t + 'Min']) h += prop(t === 'Physical' ? 'Physical Damage' : t + ' Damage', `${w[t + 'Min']}-${w[t + 'Max']}`);
      h += prop('Critical Strike Chance', `${w.CritChance}%`) + prop('Attacks per Second', w.AttackRate) + prop('DPS', fmt(w.dps, 1));
    }
    if (a) {
      if (a.BlockChance) h += prop('Chance to Block', a.BlockChance + '%');
      for (const k of ['Armour', 'Evasion', 'EnergyShield', 'Ward']) if (a[k]) h += prop(k === 'EnergyShield' ? 'Energy Shield' : k === 'Evasion' ? 'Evasion Rating' : k, a[k]);
    }
    const lines = (list, cls) => list.map(e => {
      const ok = !!C.parseLine(e.line);
      return `<div class="iMod ${cls}${ok ? '' : ' unk'}" title="${ok ? 'Counted' : 'Not understood by the calculator'}">${esc(e.line)}</div>`;
    }).join('');
    if (it.implicits.length) h += `<div class="iSep"></div>${lines(it.implicits, 'imp')}`;
    if (it.explicits.length) h += `<div class="iSep"></div>${lines(it.explicits, 'exp')}`;
    if (it.corrupted) h += '<div class="iSep"></div><div class="iMod corrupt">Corrupted</div>';
    if (it.unknown.length) h += `<div class="muted small" style="margin-top:6px">Struck-through lines aren't counted.</div>`;
    return h;
  }
  function renderItemPreview() {
    const text = $('itText').value.trim();
    const box = $('itPreview');
    if (!text) { box.innerHTML = '<div class="muted small">Paste an item here: in game hover it and press Ctrl+C, or copy it from Path of Building or the trade site.</div>'; return; }
    box.innerHTML = itemHtml(C.parseItem(text));
  }
  function saveItem() {
    const text = $('itText').value.trim();
    change(() => {
      const b = build();
      if (itemSlot.startsWith('socket:')) { const id = itemSlot.slice(7); if (text) b.socketItems[id] = text; else delete b.socketItems[id]; }
      else if (itemSlot.startsWith('guardian:')) { const sl = itemSlot.slice(9); if (text) b.guardian[sl] = text; else delete b.guardian[sl]; }
      else if (text) b.items[itemSlot] = text; else delete b.items[itemSlot];
    });
    renderItems();
    api.toast(text ? 'Item saved' : 'Slot emptied');
  }


  // ---------- unique picker ----------
  // Uniques from PoB's list (data/uniques.js) that fit the selected slot.
  const UNIQ = (window.UNIQUES || []).map(([name, type, raw, meta]) => ({ name, type, raw, meta, rarity: meta ? 'NORMAL' : 'UNIQUE', hay: (name + '\n' + raw + (meta ? '\n' + meta.src + ' ' + (meta.tier || 'plain') : '')).toLowerCase() }));
  const uText = (u, v) => C.uniqueText(u.name, u.raw, v, u.rarity);
  const typeTags = {};
  for (const b of Object.values(G.bases)) for (const t of b.tg || []) (typeTags[b.t] = typeTags[b.t] || new Set()).add(t);
  const isTag = (type, tag) => !!(typeTags[type] && typeTags[type].has(tag));
  function baseOf(u) { if (u.base === undefined) u.base = uText(u).text.split('\n')[2] || ''; return u.base; }
  function slotFits(slotKey, type, u) {
    let s = slotKey.startsWith('guardian:') ? slotKey.slice(9) : slotKey;
    if (s.startsWith('socket:')) return type === 'Jewel' && !/Cluster Jewel$/.test(baseOf(u));
    if (s === 'Weapon 1') return isTag(type, 'one_hand_weapon') || isTag(type, 'two_hand_weapon') || type === 'Fishing Rod';
    if (s === 'Weapon 2') return isTag(type, 'one_hand_weapon') || type === 'Shield' || type === 'Quiver';
    if (/^Ring/.test(s)) return type === 'Ring';
    if (/^Flask/.test(s)) return type === 'Flask' || type === 'Tincture';
    if (/^Graft/.test(s)) return type === 'Graft';
    if (/^(Head|Body|Arm|Leg)$/.test(s)) return type === 'Viscera:' + s.toLowerCase();
    return type === s;
  }
  let uPicked = null;   // { u, variant } last unique picked for this slot
  function renderUniquePicker(reset) {
    const fits = UNIQ.filter(u => slotFits(itemSlot, u.type, u));
    $('uPick').hidden = !fits.length;
    $('uSearch').placeholder = /^(Head|Body|Arm|Leg)$/.test(itemSlot) ? `Search ${fits.length} Wickerman ${itemSlot.toLowerCase()} parts by mod, name or monster` : 'Search uniques for this slot (name, base or any mod)';
    if (reset) { $('uSearch').value = ''; $('uList').hidden = true; uPicked = null; }
    const cur = $('itText').value.trim();
    if (!uPicked || !cur.startsWith('Rarity: ' + uPicked.u.rarity + '\n' + uPicked.u.name + '\n')) {
      // show variants for a unique that's already in the slot
      uPicked = null;
      const nm = cur.split('\n')[1];
      const u = /^Rarity: (UNIQUE|NORMAL)/i.test(cur) && fits.find(x => x.name === nm && cur.startsWith('Rarity: ' + x.rarity));
      if (u) uPicked = { u, variant: null };
    }
    const vr = uPicked && uText(uPicked.u).variants;
    $('uVarRow').hidden = !(vr && vr.length > 1);
    if (vr && vr.length > 1) {
      const v = uPicked.variant || uText(uPicked.u).variant;
      $('uVar').innerHTML = vr.map((n, i) => `<option value="${i + 1}"${i + 1 === v ? ' selected' : ''}>${esc(n)}</option>`).join('');
    }
  }
  function searchUniques() {
    const q = $('uSearch').value.trim().toLowerCase();
    const box = $('uList');
    const words = q.split(/\s+/).filter(Boolean);
    const fits = UNIQ.filter(u => slotFits(itemSlot, u.type, u) && words.every(w => u.hay.includes(w)));
    if (!q && document.activeElement !== $('uSearch')) { box.hidden = true; return; }
    box.hidden = false;
    if (!fits.length) { box.innerHTML = '<div class="muted small uEmpty">No uniques match</div>'; return; }
    const shown = fits.slice(0, 80);
    box.innerHTML = shown.map((u, i) => {
      const t = uText(u);
      const tl = t.text.split('\n');
      const base = tl[2];
      const art = artUrl({ rarity: u.rarity, name: u.name, base });
      const img = art ? `<img src="${art}" alt="" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">` : '<span class="uNoArt"></span>';
      if (!u.meta) return `<div class="uItem" data-i="${i}">${img}<span><b>${esc(u.name)}</b><span class="muted small"> ${esc(base)}</span></span></div>`;
      // Wickerman part: its fixed mods, tier, minimum item level and source monster
      const mods = tl.slice(4).filter(l => !/^(Radius|Limited to|Sockets):/i.test(l));
      const act = ((ART.b[base] || '').match(/\/Act(\d+)\//) || [])[1];
      const info = [u.meta.tier || 'Plain', u.meta.lvl > 1 ? `item level ${u.meta.lvl}+` : 'any item level',
        `monster: ${u.meta.src}`, act ? `Act ${act} art set` : ''].filter(Boolean).join(' · ');
      return `<div class="uItem uWick" data-i="${i}">${img}<span><b class="w">${esc(u.name)}</b><div class="uMods">${mods.map(esc).join('<br>')}</div><div class="muted small">${esc(info)}</div></span></div>`;
    }).join('') + (fits.length > shown.length ? `<div class="muted small uEmpty">${fits.length - shown.length} more: type more to narrow it down</div>` : '');
    box.querySelectorAll('.uItem').forEach(el => {
      el.onmousedown = e => e.preventDefault();
      el.onclick = () => pickUnique(shown[Number(el.dataset.i)]);
    });
  }
  function pickUnique(u, variant) {
    const t = uText(u, variant);
    uPicked = { u, variant: t.variant };
    $('itText').value = t.text;
    $('uList').hidden = true;
    $('uSearch').value = '';
    $('uSearch').blur();
    saveItem();
  }

  // ---------- skills dialog ----------
  const gemNames = () => Object.keys(G.gems).sort();
  function openSkills() {
    $('skDialog').hidden = false;
    renderSkills();
  }
  let spectreMap = null;
  const spectreIds = () => {
    if (!spectreMap) { spectreMap = {}; for (const [id, m] of Object.entries(G.minions || {})) if (m.sp && !m.h && !spectreMap[m.name]) spectreMap[m.name] = id; }
    return spectreMap;
  };
  function renderSkills() {
    const b = build();
    const box = $('skGroups');
    box.innerHTML = '';
    if (!$('gemList').children.length) $('gemList').innerHTML = gemNames().map(n => `<option value="${esc(n)}">`).join('');
    if (!$('spectreList').children.length) $('spectreList').innerHTML = Object.keys(spectreIds()).sort().map(n => `<option value="${esc(n)}">`).join('');
    b.groups.forEach((g, gi) => {
      const div = document.createElement('div');
      div.className = 'skGroup' + (g.enabled === false ? ' off' : '');
      div.innerHTML = `<div class="skHead"><label><input type="checkbox" class="gOn"${g.enabled === false ? '' : ' checked'}> Group ${gi + 1}</label>
        <input class="gLabel" placeholder="Label or slot" value="${esc(g.label || g.slot || '')}">
        <button class="link gDel" title="Remove this group">Remove</button></div>
        <table class="skGems"><tr class="muted small"><th></th><th>Gem</th><th>Level</th><th>Quality</th><th></th></tr></table>
        <button class="link gAdd">+ Add gem</button>`;
      const tbl = div.querySelector('.skGems');
      (g.gems || []).forEach((gem, k) => {
        const tr = document.createElement('tr');
        const known = G.skills[gem.skillId];
        tr.innerHTML = `<td><input type="checkbox" class="on"${gem.enabled === false ? '' : ' checked'}></td>
          <td><input class="name${known ? '' : ' bad'}" list="gemList" value="${esc(gem.name || (known ? known.name : ''))}" title="${known ? (known.sup ? 'Support gem' : 'Active skill') : 'Unknown gem'}"></td>
          <td><input class="lvl" type="number" min="1" max="30" value="${gem.level || 20}"></td>
          <td><input class="q" type="number" min="0" max="30" value="${gem.quality || 0}"></td>
          <td><button class="link del" title="Remove">&times;</button></td>`;
        const set = fn => change(() => fn(b.groups[gi].gems[k]));
        tr.querySelector('.on').onchange = e => set(x => { x.enabled = e.target.checked; });
        tr.querySelector('.lvl').onchange = e => set(x => { x.level = Math.max(1, Math.min(30, Number(e.target.value) || 1)); });
        tr.querySelector('.q').onchange = e => set(x => { x.quality = Math.max(0, Math.min(30, Number(e.target.value) || 0)); });
        tr.querySelector('.name').onchange = e => {
          const name = e.target.value.trim();
          const gd = G.gems[name] || G.gems[name + ' Support'];
          set(x => { x.name = name; x.skillId = gd ? gd.id : ''; });
          renderSkills();
        };
        tr.querySelector('.del').onclick = () => { change(() => b.groups[gi].gems.splice(k, 1)); renderSkills(); };
        tbl.appendChild(tr);
        // Raise Spectre: which monster
        if (known && (known.bf || []).includes('spectre')) {
          const sr = document.createElement('tr');
          const cur = G.minions[gem.minion];
          sr.innerHTML = `<td></td><td colspan="4"><input class="spectre${gem.minion && !cur ? ' bad' : ''}" list="spectreList" placeholder="Spectre (monster name)" value="${esc(cur ? cur.name : '')}" title="${esc(gem.minion || '')}"></td>`;
          sr.querySelector('.spectre').onchange = e => {
            const name = e.target.value.trim();
            const id = spectreIds()[name];
            set(x => { if (id) x.minion = id; else delete x.minion; });
            renderSkills();
          };
          tbl.appendChild(sr);
        }
      });
      div.querySelector('.gOn').onchange = e => change(() => { g.enabled = e.target.checked; });
      div.querySelector('.gLabel').onchange = e => change(() => { g.label = e.target.value; g.slot = ''; });
      div.querySelector('.gDel').onclick = () => { change(() => { b.groups.splice(gi, 1); if (b.main >= b.groups.length) b.main = Math.max(0, b.groups.length - 1); }); renderSkills(); };
      div.querySelector('.gAdd').onclick = () => { change(() => { g.gems = g.gems || []; g.gems.push({ name: '', skillId: '', level: 20, quality: 0, enabled: true }); }); renderSkills(); };
      box.appendChild(div);
    });
    if (!b.groups.length) box.innerHTML = '<div class="muted small">No skills yet. Import a Path of Building code, or add a group and type gem names.</div>';
  }

  function init(a) {
    api = a;
    $('charLevel').onchange = e => change(() => { build().level = Math.max(1, Math.min(100, Number(e.target.value) || 1)); });
    $('mainSkill').onchange = e => {
      const [gi, ai] = e.target.value.split(':').map(Number);
      change(() => { const b = build(); b.main = gi; if (b.groups[gi]) b.groups[gi].mainActive = ai + 1; });
    };
    for (const [id, key] of [['cfgAuras', 'auras'], ['cfgFlasks', 'flasks'], ['cfgCurses', 'curses'], ['cfgMinionBuffs', 'minionBuffs'], ['cfgExposure', 'exposure'], ['cfgPobConditions', 'pobConditions'], ['cfgPower', 'power'], ['cfgFrenzy', 'frenzy'], ['cfgEndurance', 'endurance']]) {
      $(id).onchange = e => change(() => { build().config[key] = e.target.checked; });
    }
    $('cfgEnemy').onchange = e => change(() => { build().config.enemy = e.target.value; });
    $('cfgMinions').onchange = e => change(() => { build().config.minions = Math.max(0, Math.min(200, Math.floor(Number(e.target.value) || 0))); });
    $('itemsBtn').onclick = () => openItems();
    $('skillsBtn').onclick = openSkills;
    $('itText').oninput = renderItemPreview;
    $('uSearch').oninput = searchUniques;
    $('uSearch').onfocus = searchUniques;
    $('uSearch').onblur = () => setTimeout(() => { $('uList').hidden = true; }, 150);
    $('uSearch').onkeydown = e => {
      if (e.key === 'Escape') { e.stopPropagation(); $('uList').hidden = true; $('uSearch').blur(); }
      if (e.key === 'Enter') { const first = $('uList').querySelector('.uItem'); if (first) first.click(); }
    };
    $('uVar').onchange = e => { if (uPicked) pickUnique(uPicked.u, Number(e.target.value)); };
    $('itSave').onclick = saveItem;
    $('itClear').onclick = () => { $('itText').value = ''; saveItem(); };
    $('itClose').onclick = () => { $('itDialog').hidden = true; tipEl().hidden = true; };
    $('skAdd').onclick = () => { change(() => build().groups.push({ label: '', slot: '', enabled: true, mainActive: 1, gems: [{ name: '', skillId: '', level: 20, quality: 0, enabled: true }] })); renderSkills(); };
    $('skClose').onclick = () => { $('skDialog').hidden = true; };
    for (const id of ['itDialog', 'skDialog']) $(id).addEventListener('mousedown', e => { if (e.target.id === id) $(id).hidden = true; });
    window.addEventListener('keydown', e => { if (e.key === 'Escape') { $('itDialog').hidden = true; $('skDialog').hidden = true; } });
    update();
  }

  // For the tree's jewel box: unique jewels that fit a regular socket.
  function jewelSearch(q) {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return UNIQ.filter(u => slotFits('socket:x', u.type, u) && words.every(w => u.hay.includes(w)))
      .map(u => ({ name: u.name, base: baseOf(u), art: artUrl({ rarity: 'UNIQUE', name: u.name, base: baseOf(u) }), text: () => uText(u).text }));
  }
  function socketItem(id) { const b = build(); const t = b && b.socketItems[id]; const it = t && parse(t); return it ? { text: t, name: it.name || it.base, base: it.base, rarity: it.rarity, art: artUrl(it), html: itemHtml(it) } : null; }
  function setSocketItem(id, text) { change(() => { const b = build(); if (text) b.socketItems[id] = text; else delete b.socketItems[id]; }); }
  function openItemsAt(key) { openItems(key); }
  window.BuildPanel = { jewelSearch, socketItem, setSocketItem, openItemsAt, init, update, last: () => last, calculate: () => calculate(), input: () => lastInput };
})();
