/* Path of Planning: items and basic character calculations.
 *
 * Reads item text (Path of Building's item format and the game's Ctrl+C
 * format), turns mod lines into modifiers with Path of Building's parsed mod
 * data (src/data/game.js), and works out a basic character sheet: attributes,
 * life, mana, energy shield, armour, evasion, resistances, block, and the
 * hit damage per second of the main skill.
 *
 * Order of calculation, as in the game:
 *   flat (BASE) values are added up, then all "increased/reduced" (INC) are
 *   summed into one multiplier, then every "more/less" (MORE) multiplies on
 *   its own. Damage conversion and "gained as extra" happen before scaling,
 *   so converted damage is scaled by modifiers to both its old and new type.
 *   Mitigation (armour, resistances, block) comes last.
 *
 * Damage over time: the skill's own DoT (base per second from the gem,
 * Righteous Fire from life/ES) and ignite, bleed and poison from hits, with
 * PoB's constants. Left out: triggers, totems/traps/mines counts, minion
 * damage, most conditional modifiers (they are listed as "not counted").
 */
(function (global) {
  'use strict';
  const G = global.GAME_DATA;
  const MF = G.modFlag, KF = G.keywordFlag;
  const SKILL_TYPE_NAME = {};
  for (const [k, v] of Object.entries(G.skillTypes || {})) SKILL_TYPE_NAME[v] = k;
  const C = G.constants.character;

  // ---------- mod lines ----------
  const NUM = /\d+(?:\.\d+)?/g;
  const lineCache = new Map();
  // Returns a list of mods ({n, t, v, f, k, g}) or null if the line isn't known.
  function parseLine(line) {
    line = String(line).trim();
    if (lineCache.has(line)) return lineCache.get(line);
    let mods = null;
    let tpl = G.templates[line.replace(NUM, '#')];
    // older item text says "nearby Enemies" where the game now says
    // "Enemies within # metres"
    if (!tpl && /^(you and )?nearby (enemies|allies) /i.test(line)) {
      const alt = parseLine(line.replace(/^(you and )?nearby (enemies|allies) /i, (_, you, who) => (you ? 'You and ' + who.toLowerCase() : who[0].toUpperCase() + who.slice(1).toLowerCase()) + ' within 0 metres '));
      lineCache.set(line, alt);
      return alt;
    }
    // "Socketed Gems are Supported by Level 25 Burning Damage" for supports
    // the mod cache doesn't list
    const sm = !tpl && /^Socketed Gems are Supported by Level (\d+) (.+?)(?: Support)?$/i.exec(line);
    if (sm) {
      const id = Object.keys(G.skills).find(k => G.skills[k].sup && G.skills[k].name.toLowerCase() === sm[2].toLowerCase());
      mods = id ? [{ n: 'ExtraSupport', t: 'LIST', v: { skillId: id, level: Number(sm[1]) }, g: [{ type: 'SocketedIn', slotName: '{SlotName}' }] }] : null;
      lineCache.set(line, mods);
      return mods;
    }
    if (tpl) {
      const nums = (line.match(NUM) || []).map(Number);
      mods = JSON.parse(JSON.stringify(tpl.m));
      for (const [mi, path, j, f] of tpl.r || []) {
        let o = mods[mi];
        for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
        if (o && nums[j] !== undefined) o[path[path.length - 1]] = nums[j] * f;
      }
    }
    lineCache.set(line, mods);
    return mods;
  }

  // ---------- items ----------
  // PoB item text: header lines, "Implicits: N", N implicit lines, explicits.
  // Lines can carry {crafted}, {fractured}, {range:0.5}, {variant:1,2}...
  // Game text (Ctrl+C in game): blocks split by "--------".
  const SLOT_NAMES = ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Ring 3', 'Belt',
    'Graft 1', 'Graft 2', 'Head', 'Body', 'Arm', 'Leg',
    'Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'];
  const HEADER = /^(Unique ID|Item Level|LevelReq|Level|Quality|Sockets|Radius|Limited to|League|Source|Note|Talisman Tier|Selected Variant|Selected Alt Variant|Has Alt Variant|Has Variants|Variant|Catalyst|CatalystQuality|Prefix|Suffix|Crafted|Cluster Jewel Skill|Cluster Jewel Node Count|ArmourBasePercentile|EvasionBasePercentile|EnergyShieldBasePercentile|WardBasePercentile|Requires|Armour|Evasion|Energy Shield|Ward|Item Class|Rarity|Implicits|Foulborn|Has Alt Variant Two|Selected Alt Variant Two):/i;
  const FLAGS_LINE = /^(Corrupted|Mirrored|Split|Unidentified|Shaper Item|Elder Item|Crusader Item|Hunter Item|Redeemer Item|Warlord Item|Searing Exarch Item|Eater of Worlds Item|Synthesised Item|Fractured Item|Veiled Item|Foulborn Item|Sanctified|Unmodifiable)$/i;
  function applyRange(line, range) {
    // "(10-20)" -> a value inside the range ({range:} defaults to the middle in PoB's default is 0.5)
    return line.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, a, b) => {
      a = Number(a); b = Number(b);
      const dec = Math.max((String(a).split('.')[1] || '').length, (String(b).split('.')[1] || '').length);
      const v = a + (b - a) * range;
      return dec ? v.toFixed(dec) : String(Math.round(v));
    }).replace(/\+-/g, '-');
  }
  function parseItem(text, opts = {}) {
    const raw = String(text).replace(/\r/g, '');
    if (/^-{4,}$/m.test(raw)) return parseGameItem(raw);
    const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
    const item = { text: raw, rarity: 'NORMAL', name: '', base: '', quality: 0, implicits: [], explicits: [], corrupted: false, percentile: {} };
    let i = 0;
    const r = lines[0] && lines[0].match(/^Rarity:\s*(\w+)/i);
    if (r) { item.rarity = r[1].toUpperCase(); i = 1; }
    // name / base: the lines before the first header
    const head = [];
    while (i < lines.length && !HEADER.test(lines[i]) && !/^\{/.test(lines[i]) && head.length < 2) head.push(lines[i++]);
    if (head.length === 2 || (item.rarity === 'RARE' || item.rarity === 'UNIQUE' || item.rarity === 'RELIC') && head.length === 2) { item.name = head[0]; item.base = head[1]; }
    else { item.base = head[0] || ''; item.name = head[0] || ''; }
    let implicitCount = null, variant = null, altVariant = null;
    const body = [];
    for (; i < lines.length; i++) {
      const l = lines[i];
      let m;
      if ((m = l.match(/^Implicits:\s*(\d+)/i))) { implicitCount = Number(m[1]); continue; }
      if ((m = l.match(/^Quality:\s*\+?(\d+)/i))) { item.quality = Number(m[1]); continue; }
      if ((m = l.match(/^Selected Variant:\s*(\d+)/i))) { variant = Number(m[1]); continue; }
      if ((m = l.match(/^Selected Alt Variant:\s*(\d+)/i))) { altVariant = Number(m[1]); continue; }
      if ((m = l.match(/^(Armour|Evasion|EnergyShield|Ward)BasePercentile:\s*([\d.]+)/i))) { item.percentile[m[1]] = Number(m[2]); continue; }
      if ((m = l.match(/^Sockets:\s*(.+)/i))) { item.sockets = m[1]; continue; }
      if ((m = l.match(/^(?:LevelReq|Item Level):/i))) continue;
      if (implicitCount === null && HEADER.test(l)) continue;
      if (FLAGS_LINE.test(l)) { if (/^Corrupted$/i.test(l)) item.corrupted = true; continue; }
      body.push(l);
    }
    if (implicitCount === null) implicitCount = 0;
    const take = (l, k) => {
      // {variant:1,2} lines only count for the selected variant
      const vm = l.match(/\{variant:([\d,]+)\}/);
      if (vm && variant !== null) {
        const list = vm[1].split(',').map(Number);
        if (!list.includes(variant) && !(altVariant !== null && list.includes(altVariant))) return;
      }
      const rm = l.match(/\{range:([\d.]+)\}/);
      const crafted = /\{crafted\}/.test(l), fractured = /\{fractured\}/.test(l), enchant = /\{enchant\}/.test(l);
      let t = l.replace(/\{[^}]*\}/g, '').trim();
      if (!t) return;
      t = applyRange(t, rm ? Number(rm[1]) : 0.5);
      (k < implicitCount ? item.implicits : item.explicits).push({ line: t, crafted, fractured, enchant });
    };
    body.forEach(take);
    // "118% increased Implicit Modifier magnitudes" (Nebulis) and catalysts:
    // item text already holds the final values (PoB only rescales items it
    // crafted itself or advanced copies with ranges), so nothing to do here.
    finishItem(item);
    if (item.unknown) item.unknown = item.unknown.filter(l => !/^\d+% (increased|reduced) (Implicit|Explicit) Modifier magnitudes$|^Allocates .+$|^Foil Unique/i.test(l));
    return item;
  }
  // The game's own copy format.
  function parseGameItem(raw) {
    const blocks = raw.split(/\n-{4,}\n?/).map(b => b.split('\n').map(l => l.trim()).filter(Boolean)).filter(b => b.length);
    const item = { text: raw, rarity: 'NORMAL', name: '', base: '', quality: 0, implicits: [], explicits: [], corrupted: false, percentile: {}, fromGame: true, shown: {} };
    const first = blocks[0] || [];
    const names = first.filter(l => !/^(Item Class|Rarity):/i.test(l));
    const r = first.find(l => /^Rarity:/i.test(l));
    if (r) item.rarity = r.replace(/^Rarity:\s*/i, '').toUpperCase();
    if (names.length >= 2) { item.name = names[0]; item.base = names[1]; } else { item.name = item.base = names[0] || ''; }
    for (const b of blocks.slice(1)) {
      for (const l of b) {
        let m;
        if ((m = l.match(/^Quality(?: \([^)]*\))?:\s*\+?(\d+)%/i))) item.quality = Number(m[1]);
        else if ((m = l.match(/^Armour:\s*(\d+)/i))) item.shown.Armour = Number(m[1]);
        else if ((m = l.match(/^Evasion Rating:\s*(\d+)/i))) item.shown.Evasion = Number(m[1]);
        else if ((m = l.match(/^Energy Shield:\s*(\d+)/i))) item.shown.EnergyShield = Number(m[1]);
        else if ((m = l.match(/^Ward:\s*(\d+)/i))) item.shown.Ward = Number(m[1]);
        else if ((m = l.match(/^Chance to Block:\s*(\d+)%/i))) item.shown.BlockChance = Number(m[1]);
        else if (/^Corrupted$/i.test(l)) item.corrupted = true;
      }
    }
    // mod blocks: lines tagged (implicit)/(enchant)/(crafted)/(fractured), or untagged blocks after Item Level
    const ilvlAt = blocks.findIndex(b => b.some(l => /^Item Level:/i.test(l)));
    blocks.forEach((b, bi) => {
      if (bi <= Math.max(0, ilvlAt)) return;
      if (b.every(l => FLAGS_LINE.test(l) || /^Note:/.test(l))) { if (b.some(l => /^Corrupted$/i.test(l))) item.corrupted = true; return; }
      if (b.some(l => /:\s/.test(l) && /^(Requirements|Sockets|Item Level|Level|Str|Dex|Int|Quality|Stack Size)/.test(l))) return;
      if (b.length === 1 && /^".*"$|^[A-Z][^.]*\.$/.test(b[0]) && !/\d/.test(b[0]) && bi === blocks.length - 1) return;  // flavour text
      for (const l of b) {
        const tag = (l.match(/\((implicit|enchant|crafted|fractured)\)\s*$/i) || [])[1];
        const t = l.replace(/\s*\((implicit|enchant|crafted|fractured)\)\s*$/i, '').trim();
        if (!t || FLAGS_LINE.test(t)) { if (/^Corrupted$/i.test(t)) item.corrupted = true; continue; }
        const e = { line: t, crafted: tag === 'crafted', fractured: tag === 'fractured', enchant: tag === 'enchant' };
        if (tag === 'implicit' || tag === 'enchant') item.implicits.push(e); else item.explicits.push(e);
      }
    });
    finishItem(item);
    return item;
  }
  function finishItem(item) {
    let base = G.bases[item.base];
    if (!base && item.rarity === 'MAGIC') {
      // magic names carry the affixes: find the base inside the name
      const found = Object.keys(G.bases).filter(b => item.base.includes(b)).sort((a, b) => b.length - a.length)[0];
      if (found) { item.base = found; base = G.bases[found]; }
    }
    item.baseData = base || null;
    item.mods = [];
    item.unknown = [];
    for (const e of [...item.implicits, ...item.explicits]) {
      const mods = parseLine(e.line);
      if (mods) item.mods.push(...mods.map(m => Object.assign(m, { src: e.line })));
      else item.unknown.push(e.line);
    }
    computeLocal(item);
    return item;
  }

  // Local modifiers (only on weapons and armour, like PoB): exact flag match,
  // no tags. They change the item's own numbers and are taken out of the list.
  function computeLocal(item) {
    const base = item.baseData;
    item.global = item.mods.slice();
    if (!base || (!base.w && !base.a)) return;
    const take = (name, type, flags = 0) => {
      let r = type === 'MORE' ? 1 : 0;
      item.global = item.global.filter(m => {
        if (m.n === name && m.t === type && (m.f || 0) === flags && !m.k && !(m.g && m.g.length)) {
          r = type === 'MORE' ? r * (1 + m.v / 100) : r + m.v;
          return false;
        }
        return true;
      });
      return r;
    };
    const q = item.quality || 0;
    if (base.w) {
      const w = { type: base.t };
      const inc = take('Speed', 'INC', MF.Attack);
      w.AttackRate = round2(base.w.aps * (1 + inc / 100));
      const physInc = take('PhysicalDamage', 'INC');
      for (const t of DMG) {
        let min = (t === 'Physical' ? base.w.pmin : 0) + take(t + 'Min', 'BASE');
        let max = (t === 'Physical' ? base.w.pmax : 0) + take(t + 'Max', 'BASE');
        if (t === 'Physical') { min = Math.round(min * (1 + physInc / 100) * (1 + q / 100)); max = Math.round(max * (1 + physInc / 100) * (1 + q / 100)); }
        if (min > 0 && max > 0) { w[t + 'Min'] = min; w[t + 'Max'] = max; }
      }
      const critBase = base.w.crit + take('CritChance', 'BASE');
      w.CritChance = round2(critBase * (1 + take('CritChance', 'INC') / 100));
      w.Accuracy = 0;
      // accuracy on a weapon only counts for attacks with that weapon
      item.global = item.global.filter(m => { if (m.n === 'Accuracy' && !m.f && !m.k && !(m.g && m.g.length) && m.t === 'BASE') { w.Accuracy += m.v; return false; } return true; });
      w.dps = DMG.reduce((s, t) => s + (w[t + 'Min'] ? (w[t + 'Min'] + w[t + 'Max']) / 2 : 0), 0) * w.AttackRate;
      item.weapon = w;
    } else if (base.a) {
      const a = base.a, s = item.shown || {};
      const pct = item.percentile || {};
      const roll = (range, key) => range ? range[0] + (range[1] - range[0]) * (pct[key] !== undefined ? pct[key] : 1) : 0;
      const arB = take('Armour', 'BASE'), evB = take('Evasion', 'BASE'), esB = take('EnergyShield', 'BASE'), wdB = take('Ward', 'BASE');
      const aeB = take('ArmourAndEvasion', 'BASE'), eeB = take('EvasionAndEnergyShield', 'BASE'), aesB = take('ArmourAndEnergyShield', 'BASE');
      const arI = take('Armour', 'INC'), evI = take('Evasion', 'INC'), esI = take('EnergyShield', 'INC'), wdI = take('Ward', 'INC');
      const aeI = take('ArmourAndEvasion', 'INC'), eeI = take('EvasionAndEnergyShield', 'INC'), aesI = take('ArmourAndEnergyShield', 'INC'), defI = take('Defences', 'INC');
      const qm = 1 + q / 100;
      const out = {
        Armour: Math.round((arB + aeB + aesB + roll(a.ar, 'Armour')) * (1 + (arI + aeI + aesI + defI) / 100) * qm),
        Evasion: Math.round((evB + aeB + eeB + roll(a.ev, 'Evasion')) * (1 + (evI + aeI + eeI + defI) / 100) * qm),
        EnergyShield: Math.round((esB + eeB + aesB + roll(a.es, 'EnergyShield')) * (1 + (esI + aesI + eeI + defI) / 100) * qm),
        Ward: Math.round((wdB + roll(a.wd, 'Ward')) * (1 + (wdI + defI) / 100) * qm),
      };
      if (a.bl) out.BlockChance = Math.floor((a.bl + take('BlockChance', 'BASE')) * (1 + take('BlockChance', 'INC') / 100));
      // copied from the game: the numbers it showed are the real ones
      for (const k of ['Armour', 'Evasion', 'EnergyShield', 'Ward', 'BlockChance']) if (s[k] !== undefined) out[k] = s[k];
      item.armour = out;
    }
  }
  const round2 = v => Math.round(v * 100) / 100;
  const DMG = ['Physical', 'Lightning', 'Cold', 'Fire', 'Chaos'];
  const DMG_FLAG = { Physical: 1, Lightning: 2, Cold: 4, Fire: 8, Chaos: 16 };
  const isElemental = t => t === 'Lightning' || t === 'Cold' || t === 'Fire';
  const damageNames = typeFlags => {
    const out = ['Damage'];
    for (const t of ['Physical', 'Lightning', 'Cold', 'Fire']) if (typeFlags & DMG_FLAG[t]) out.push(t + 'Damage');
    if (typeFlags & 14) out.push('ElementalDamage');
    if (typeFlags & 16) out.push('ChaosDamage');
    return out;
  };

  // ---------- modifier database ----------
  function ModDB() { this.mods = []; }
  ModDB.prototype.add = function (mod, src) { if (mod) this.mods.push(Object.assign({}, mod, { src: src || mod.src })); };
  ModDB.prototype.addAll = function (mods, src) { for (const m of mods || []) this.add(m, src); };
  // ctx: { flags, keywordFlags, skillTypes:Set, output, config }
  // PoB's ScaleAddMod: high-precision stats (life regen %, crit chance...)
  // keep that many decimals (floored); others drop the fraction after
  // rounding to 2 decimals; fractional values keep 2 decimals
  function scaleValue(m, scale) {
    const hp = (G.highPrecision || {})[m.n];
    const prec = (hp && hp[m.t]) || (Math.floor(m.v) !== m.v ? 2 : null);
    if (prec) { const p = Math.pow(10, prec); return Math.floor(m.v * scale * p + 1e-9) / p; }
    return Math.trunc(Math.round(m.v * scale * 100) / 100);
  }
  function tagsMultiplier(mod, ctx) {
    let mult = 1;
    for (const tag of mod.g || []) {
      if (!tag || typeof tag !== 'object') continue;
      switch (tag.type) {
        case 'Global': case 'GlobalEffect': case 'InSlot': case 'SlotNumber': case 'SocketedIn': break;
        case 'PerStat': {
          const stats = tag.statList || [tag.stat];
          let v = 0;
          for (const s of stats) { const x = ctx.output && ctx.output[s]; if (x === undefined) return { skip: 'per ' + s }; v += x; }
          let m = Math.floor(v / (tag.div || 1) + 0.0001);
          if (tag.limit !== undefined) m = Math.min(m, tag.limit);
          mult *= m;
          break;
        }
        case 'Multiplier': {
          const vars = tag.varList || [tag.var];
          let v = 0;
          for (const k of vars) v += (ctx.config.multipliers && ctx.config.multipliers[k]) || 0;
          let m = Math.floor(v / (tag.div || 1) + 0.0001);
          if (tag.limit !== undefined) m = Math.min(m, tag.limit);
          if (tag.base !== undefined) return { add: tag.base, mult: m };
          mult *= m;
          break;
        }
        case 'MultiplierThreshold': {
          const vars = tag.varList || [tag.var];
          let v = 0;
          for (const k of vars) v += (ctx.config.multipliers && ctx.config.multipliers[k]) || 0;
          let ok = tag.upper ? v <= tag.threshold : v >= tag.threshold;
          if (tag.neg) ok = !ok;
          if (!ok) return { skip: 'condition' };
          break;
        }
        case 'ItemCondition': {
          // "if there are no Life Modifiers on Equipped Body Armour" and the like
          const items = ctx.config.items;
          if (!items) return { skip: 'item' };
          const want = String(tag.itemSlot || '').trim().toLowerCase();
          const list = tag.allSlots ? Object.values(items) : Object.entries(items).filter(([k]) => k.toLowerCase() === want).map(([, it]) => it);
          let ok = list.some(it => {
            if (!it) return false;
            if (tag.rarityCond && it.rarity !== String(tag.rarityCond).toUpperCase()) return false;
            if (tag.searchCond) {
              const q = String(tag.searchCond).toLowerCase();
              return [...(it.implicits || []), ...(it.explicits || [])].some(e => e.line.toLowerCase().includes(q));
            }
            return true;
          });
          if (tag.neg) ok = !ok;
          if (!ok) return { skip: 'condition' };
          break;
        }
        case 'Condition': {
          const vars = tag.varList || [tag.var];
          let ok = vars.some(k => ctx.config.conditions && ctx.config.conditions[k]);
          if (tag.neg) ok = !ok;
          if (!ok) return { skip: 'condition' };
          break;
        }
        case 'ActorCondition': {
          const vars = tag.varList || [tag.var];
          const conds = tag.actor === 'enemy' ? ctx.config.enemyConditions : tag.actor === 'player' ? (ctx.config.playerConditions || ctx.config.conditions) : null;
          let ok = vars.some(k => conds && conds[k]);
          if (tag.neg) ok = !ok;
          if (!ok) return { skip: 'condition' };
          break;
        }
        case 'SkillType': {
          const types = ctx.skillTypes;
          if (!types) return { skip: 'skill' };
          let ok = types.has(SKILL_TYPE_NAME[tag.skillType]);
          if (tag.neg) ok = !ok;
          if (!ok) return { skip: 'skill' };
          break;
        }
        case 'SkillName': {
          if (!ctx.skillName) return { skip: 'skill' };
          const names = tag.skillNameList || [tag.skillName];
          let ok = names.includes(ctx.skillName);
          if (tag.neg) ok = !ok;
          if (!ok) return { skip: 'skill' };
          break;
        }
        case 'SkillId': {
          if (!ctx.skillId) return { skip: 'skill' };
          let ok = tag.skillId === ctx.skillId;
          if (tag.neg) ok = !ok;
          if (!ok) return { skip: 'skill' };
          break;
        }
        case 'StatThreshold': {
          const v = ctx.output && ctx.output[tag.stat];
          if (v === undefined) return { skip: 'threshold' };
          let ok = tag.upper ? v <= tag.threshold : v >= tag.threshold;
          if (tag.neg) ok = !ok;
          if (!ok) return { skip: 'threshold' };
          break;
        }
        default: return { skip: tag.type || 'tag' };
      }
    }
    return { mult };
  }
  function matches(mod, ctx) {
    const f = mod.f || 0, k = mod.k || 0;
    if ((f & (ctx.flags || 0)) !== f) return false;
    if (k) {
      const kw = ctx.keywordFlags || 0;
      if (k & KF.MatchAll) { const need = k & ~KF.MatchAll; if ((kw & need) !== need) return false; }
      else if ((k & kw) === 0) return false;
    }
    return true;
  }
  function valueOf(mod, ctx) {
    if (!matches(mod, ctx)) return null;
    const t = tagsMultiplier(mod, ctx);
    if (t.skip) { if (ctx.skipped) ctx.skipped.add(mod.src); return null; }
    if (typeof mod.v !== 'number') return mod.v;
    if (t.add !== undefined) return mod.v * t.mult + t.add;
    return mod.v * t.mult;
  }
  ModDB.prototype.sum = function (type, ctx, ...names) {
    let s = 0;
    for (const m of this.mods) if (m.t === type && names.includes(m.n)) { const v = valueOf(m, ctx); if (typeof v === 'number') s += v; }
    return s;
  };
  ModDB.prototype.more = function (ctx, ...names) {
    // as PoB: the product for each stat name is rounded to 2 decimals
    // (floored to its precision for high-precision stats), then multiplied
    let r = 1;
    for (const name of names) {
      let p = 1, any = false;
      for (const m of this.mods) if (m.t === 'MORE' && m.n === name) { const v = valueOf(m, ctx); if (typeof v === 'number') { p *= 1 + v / 100; any = true; } }
      if (any) r *= Math.round(p * 100 + 1e-9) / 100;
    }
    return r;
  };
  ModDB.prototype.flag = function (ctx, ...names) {
    for (const m of this.mods) if (m.t === 'FLAG' && names.includes(m.n)) { const v = valueOf(m, ctx); if (v) return true; }
    return false;
  };
  ModDB.prototype.override = function (ctx, name) {
    for (const m of this.mods) if (m.t === 'OVERRIDE' && m.n === name) { const v = valueOf(m, ctx); if (v !== null && v !== undefined) return v; }
    return undefined;
  };
  ModDB.prototype.list = function (ctx, name) {
    const out = [];
    for (const m of this.mods) if (m.t === 'LIST' && m.n === name) { const v = valueOf(m, ctx); if (v) out.push(v); }
    return out;
  };
  // value = BASE * (1 + INC) * MORE
  ModDB.prototype.calc = function (ctx, ...names) {
    return this.sum('BASE', ctx, ...names) * (1 + this.sum('INC', ctx, ...names) / 100) * this.more(ctx, ...names);
  };

  // ---------- skills ----------
  // Stats of a gem at a level and quality -> mods + skill data.
  function skillStats(skillId, level, quality) {
    const s = G.skills[skillId];
    if (!s) return null;
    const lv = s.lv || [];
    level = Math.max(1, Math.min(level || 1, lv.length || 1));
    const row = lv[level - 1] || lv.find(Boolean) || [];
    const nv = s.nv || 0;
    const extra = {};
    (s.lk || []).forEach((k, i) => { if (row[nv + i] !== null && row[nv + i] !== undefined) extra[k] = row[nv + i]; });
    const interp = s.lsi ? row[nv + (s.lk || []).length] : s.si;
    const stats = {};
    const actorLevel = extra.levelRequirement || levelReqGuess(level);
    for (let i = 0; i < (s.st || []).length && i < nv; i++) {
      let v = row[i];
      if (v === null || v === undefined) continue;
      if (interp && interp[i] === 3) {
        const eff = (G.constants.game.SkillDamageBaseEffectiveness + G.constants.game.SkillDamageIncrementalEffectiveness * (actorLevel - 1)) *
          (s.be || 1) * Math.pow(1 + (s.ie || 0), actorLevel - 1);
        v = Math.round(eff * v);
      }
      stats[s.st[i]] = (stats[s.st[i]] || 0) + v;
    }
    for (const [k, v] of s.cs || []) stats[k] = (stats[k] || 0) + v;
    if (quality) for (const [k, v] of s.qs || []) stats[k] = (stats[k] || 0) + Math.trunc(v * quality);
    const mods = [], data = {}, flags = {};
    for (const m of s.bm || []) {
      // skill("dotIsArea", true) and the like are skill data, not mods
      if (m.n === 'SkillData' && m.v && m.v.key && !(m.g || []).length) { data[m.v.key] = m.v.value !== undefined && m.v.value !== null ? m.v.value : true; continue; }
      mods.push(Object.assign({}, m, { src: s.name }));
    }
    for (const [stat, value] of Object.entries(stats)) {
      const map = (s.sm && s.sm[stat]) || G.statMap[stat];
      if (!map) continue;
      if (map.sf) flags[map.sf] = true;
      for (const m of map.m) {
        const mm = JSON.parse(JSON.stringify(m));
        let v = map.value !== undefined ? map.value : value;
        if (map.div) v = v / map.div;
        if (map.mult) v = v * map.mult;
        if (mm.n === 'SkillData') { const key = mm.v && mm.v.key; if (key) data[key] = (mm.v.value !== undefined && mm.v.value !== null) ? mm.v.value : v; continue; }
        if (mm.v === undefined || mm.v === null) mm.v = v;
        else if (mm.t === 'LIST' && mm.v && mm.v.mod && (mm.v.mod.value === undefined || mm.v.mod.value === null)) mm.v.mod.value = v;
        mm.src = s.name;
        mods.push(mm);
      }
    }
    return { skill: s, level, stats, mods, data, flags, extra };
  }
  // Gems without a stored level requirement: rough player level for the gem level.
  const LEVEL_REQ = [1, 2, 4, 7, 11, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 67, 70, 72, 74, 76, 78, 80, 82, 84, 86, 88, 90];
  const levelReqGuess = l => LEVEL_REQ[Math.min(l, LEVEL_REQ.length) - 1] || 1;

  const KEYWORD_OF_TYPE = { Attack: 'Attack', Spell: 'Spell', Totem: 'Totem', Trapped: 'Trap', RemoteMined: 'Mine', Brand: 'Brand', Aura: 'Aura',
    AppliesCurse: 'Curse', Warcry: 'Warcry', Movement: 'Movement', Vaal: 'Vaal', Fire: 'Fire', Cold: 'Cold', Lightning: 'Lightning', Chaos: 'Chaos', Physical: 'Physical' };
  const WEAPON_INFO = {
    'None': ['Unarmed', true, true], 'Bow': ['Bow', false, false], 'Claw': ['Claw', true, true], 'Dagger': ['Dagger', true, true],
    'Staff': ['Staff', false, true], 'Wand': ['Wand', true, false], 'One Handed Axe': ['Axe', true, true], 'One Handed Mace': ['Mace', true, true],
    'One Handed Sword': ['Sword', true, true], 'Sceptre': ['Mace', true, true], 'Thrusting One Handed Sword': ['Sword', true, true],
    'Fishing Rod': ['Fishing', false, true], 'Two Handed Axe': ['Axe', false, true], 'Two Handed Mace': ['Mace', false, true], 'Two Handed Sword': ['Sword', false, true],
  };
  const UNARMED = [[2, 6], [2, 8], [2, 5], [2, 5], [2, 6], [2, 6], [2, 5]];

  // ---------- the character sheet ----------
  // input: { level, classIndex, classAttr: [str, dex, int], treeLines: [{line, src}],
  //          items: {slot: item}, jewels: [item], skill: {gems: [{skillId, level, quality, enabled, name}]},
  //          config: {charges: {power, frenzy, endurance}, conditions, enemyConditions, resistPenalty, enemyLevel} }
  function calculate(input) {
    const cfg = Object.assign({ resistPenalty: -60, enemyLevel: 83, conditions: {}, enemyConditions: {}, multipliers: {} }, input.config || {});
    const charges = cfg.charges || {};
    const db = new ModDB();
    const notCounted = new Map();   // line -> source
    const unknown = new Map();      // line -> source
    const level = Math.max(1, Math.min(100, input.level || 90));
    const [bStr, bDex, bInt] = input.classAttr || [20, 20, 20];

    // base character
    const base = (n, t, v, extra) => db.add(Object.assign({ n, t, v }, extra || {}), 'Base');
    base('Str', 'BASE', bStr); base('Dex', 'BASE', bDex); base('Int', 'BASE', bInt);
    base('Life', 'BASE', 38 + C.life_per_level * level);
    base('Mana', 'BASE', 34 + C.mana_per_level * level);
    base('Evasion', 'BASE', C.base_evasion_rating);
    base('Accuracy', 'BASE', C.accuracy_rating_per_level * (level - 1));
    base('CritMultiplier', 'BASE', C.base_critical_strike_multiplier - 100);
    for (const r of ['Fire', 'Cold', 'Lightning', 'Chaos']) { base(r + 'Resist', 'BASE', cfg.resistPenalty); base(r + 'ResistMax', 'BASE', C['base_maximum_all_resistances_%']); }
    base('BlockChanceMax', 'BASE', C['maximum_block_%']); base('SpellBlockChanceMax', 'BASE', C['base_maximum_spell_block_%']);
    base('ManaRegen', 'BASE', 1.75, { g: [{ type: 'PerStat', stat: 'Mana', div: 100 }] });
    cfg.multipliers = Object.assign({}, cfg.multipliers, {
      PowerCharge: charges.power || 0, FrenzyCharge: charges.frenzy || 0, EnduranceCharge: charges.endurance || 0, Level: level,
    });
    base('CritChance', 'INC', C['critical_strike_chance_+%_per_power_charge'], { g: [{ type: 'Multiplier', var: 'PowerCharge' }] });
    base('Speed', 'INC', C['base_attack_speed_+%_per_frenzy_charge'], { f: MF.Attack, g: [{ type: 'Multiplier', var: 'FrenzyCharge' }] });
    base('Speed', 'INC', C['base_cast_speed_+%_per_frenzy_charge'], { f: MF.Cast, g: [{ type: 'Multiplier', var: 'FrenzyCharge' }] });
    base('Damage', 'MORE', C['object_inherent_damage_+%_final_per_frenzy_charge'], { g: [{ type: 'Multiplier', var: 'FrenzyCharge' }] });
    base('PhysicalDamageReduction', 'BASE', C['physical_damage_reduction_%_per_endurance_charge'], { g: [{ type: 'Multiplier', var: 'EnduranceCharge' }] });

    // pantheon gods chosen in PoB's config: all their souls' lines, as PoB
    for (const god of cfg.pantheon || []) {
      const P = (G.pantheons || {})[god];
      if (!P) continue;
      for (const line of P.lines) { const mods = parseLine(line); if (mods) db.addAll(mods, 'Pantheon: ' + P.name); }
    }
    // passive tree
    // allocated mastery counts ("if you have at least 6 Life Masteries allocated")
    const mastery = {};
    for (const { src } of input.treeLines || []) { const m = /^(.+) Mastery$/.exec(src || ''); if (m) mastery[m[1]] = (mastery[m[1]] || 0) + 1; }
    for (const [k, v] of Object.entries(mastery)) cfg.multipliers['Allocated' + k.replace(/[^A-Za-z]/g, '') + 'Mastery'] = v;
    cfg.multipliers.AllocatedMastery = Object.values(mastery).reduce((a, b) => a + b, 0);
    cfg.multipliers.AllocatedMasteryType = Object.keys(mastery).length;
    cfg.items = input.items || {};
    for (const { line, src } of input.treeLines || []) {
      // a stat can span lines: try it whole first, then line by line
      const whole = parseLine(line.replace(/\n/g, ' '));
      if (whole) { db.addAll(whole.map(m => Object.assign(m, { src: line })), src); continue; }
      for (const part of line.split('\n').map(x => x.trim()).filter(Boolean)) {
        const mods = parseLine(part);
        if (mods) db.addAll(mods.map(m => Object.assign(m, { src: part })), src);
        else unknown.set(part, src);
      }
    }
    // items
    const items = Object.assign({}, input.items || {});
    // Kalandra's Touch: "Reflects opposite Ring" - a copy of the other ring's mods
    for (const [a, b] of [['Ring 1', 'Ring 2'], ['Ring 2', 'Ring 1']]) {
      const it = items[a], other = items[b];
      if (it && other && [...(it.explicits || []), ...(it.implicits || [])].some(e => /^Reflects opposite Ring$/i.test(e.line)) && !/Kalandra/i.test(other.name || '')) {
        items[a] = Object.assign({}, it, { global: (other.global || []).slice(), unknown: (other.unknown || []).slice(), armour: null });
      }
    }
    const slotItems = Object.entries(items).filter(([slot, it]) => it && !/^Flask/.test(slot));
    for (const [slot, it] of slotItems) {
      for (const m of it.global || []) {
        // "in main hand"/"off hand" slot tags: keep the ones for this slot
        const ins = (m.g || []).find(t => t && (t.type === 'SlotNumber' || t.type === 'InSlot'));
        if (ins && ins.num !== (slot === 'Weapon 2' ? 2 : 1)) continue;
        db.add(m, it.name || it.base);
      }
      for (const l of it.unknown || []) unknown.set(l, it.name || it.base);
      if (it.armour) {
        for (const k of ['Armour', 'Evasion', 'EnergyShield', 'Ward']) if (it.armour[k]) db.add({ n: k, t: 'BASE', v: it.armour[k], src: (it.name || it.base) + ' (' + slot + ')' });
        if (it.armour.BlockChance && slot === 'Weapon 2') db.add({ n: 'BlockChance', t: 'BASE', v: it.armour.BlockChance, src: it.name || it.base });
      }
    }
    // The Adorned: "#% increased Effect of Jewel Socket Passive Skills
    // containing Corrupted Magic Jewels" scales those jewels' mods (PoB:
    // value x (1 + #/100), fractions dropped)
    let adorned = 0;
    for (const j of input.jewels || []) for (const e of [...(j.implicits || []), ...(j.explicits || [])]) {
      const am = /^(\d+)% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels/i.exec(e.line);
      if (am) adorned = Math.max(adorned, Number(am[1]));
    }
    for (const j of input.jewels || []) {
      const sc = adorned && j.corrupted && j.rarity === 'MAGIC' ? 1 + adorned / 100 : 1;
      for (const m of j.global || j.mods || []) db.add(sc !== 1 && typeof m.v === 'number' && m.t !== 'FLAG' ? Object.assign({}, m, { v: scaleValue(m, sc) }) : m, (j.name || j.base) + (sc !== 1 ? ' (The Adorned)' : ''));
      for (const l of j.unknown || []) {
        // radius effects the tree side already applied
        if (/^Requires Class \w+$|^Allocates .+ if you have the matching modifier on Forbidden (Flesh|Flame)$|^\d+% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels$/i.test(l)) continue;
        if (/^(Allocated Small Passive Skills in Radius grant nothing|Grants all bonuses of Unallocated Small Passive Skills in Radius|Historic|You have Consecrated Ground around you while|stationary if Strength is your highest Attribute)$/i.test(l)) continue;
        if (/^Passives in radius are Conquered by|^Bathed in the blood|^Commanded leadership|^Denoted service|^Carved to glorify|^Commissioned \d+ coins|^Remembrancing/i.test(l)) {
          // Glorious Vanity is applied on the tree side (keystone + Vaal stats);
          // the other timeless jewels only get their keystone swap
          if (!/Glorious Vanity/i.test(j.name || '')) notCounted.set((j.name || 'Timeless jewel') + ': changed small and notable passives in radius (keystone swap is counted)', '');
          continue;
        }
        unknown.set(l, j.name || j.base);
      }
    }
    // flasks and tinctures, counted as if they were active: their "during
    // Effect" mods (tinctures: all their mods) apply, scaled by the flask's
    // own increased effect plus global flask/tincture effect
    if (cfg.flasks !== false) for (const [slot, it] of Object.entries(items)) {
      if (!it || !/^Flask/.test(slot)) continue;
      const tincture = /Tincture/.test(it.base || '');
      const isDuring = m => (m.g || []).some(t => t && t.type === 'Condition' && t.var === 'UsingFlask');
      const local = (it.global || []).filter(m => m.n === 'LocalEffect' && m.t === 'INC').reduce((a, m) => a + m.v, 0);
      const global = db.sum('INC', { flags: 0, keywordFlags: 0, config: cfg, skipped: new Set() }, tincture ? 'TinctureEffect' : 'FlaskEffect');
      const scale = 1 + (local + global) / 100;
      let any = false;
      for (const m of it.global || []) {
        if (!(isDuring(m) || (tincture && !/^(Local|Tincture|Flask|Duration)/.test(m.n)))) continue;
        const g = (m.g || []).filter(t => !(t && t.type === 'Condition' && t.var === 'UsingFlask'));
        const v = typeof m.v === 'number' && m.t !== 'FLAG' ? scaleValue(m, scale) : m.v;
        db.add(Object.assign({}, m, { g: g.length ? g : undefined, v }), (it.name || it.base) + ' (' + slot + ')');
        any = true;
      }
      // the base type's own buff (Quicksilver: movement speed, Ruby: fire
      // resistance, Granite: armour...), on every flask of that base
      const bb = G.bases[it.base] || {};
      for (const line of bb.fb || []) {
        for (const m of parseLine(line) || []) {
          const v = typeof m.v === 'number' && m.t !== 'FLAG' ? scaleValue(m, scale) : m.v;
          db.add(Object.assign({}, m, { v }), (it.name || it.base) + ' (' + slot + ')');
          any = true;
        }
      }
      if (any) cfg.conditions[tincture ? 'UsingTincture' : 'UsingFlask'] = true;
      if (!tincture) cfg.conditions.UsingFlask = true;
      for (const l of it.unknown || []) if (/during Effect|while active/i.test(l)) unknown.set(l, it.name || it.base);
    }
    // auras and heralds that are always on (reserved skills in enabled
    // socket groups): their buff mods apply to you
    const buffs = [];
    if (cfg.auras !== false) for (const grp of input.groups || []) {
      if (grp.enabled === false) continue;
      const sups = supportGems(grp).map(g => G.skills[g.skillId].name);
      if (sups.some(n => /Generosity/.test(n))) continue;
      for (const g of activeGems(grp)) {
        const sk = G.skills[g.skillId];
        const isMinion = (sk.ty || []).includes('Minion');
        // reserved auras/heralds, and minion skills' buffs to you (golems)
        if (isMinion ? cfg.minionBuffs === false : !(sk.ty || []).includes('HasReservation')) continue;
        const st = skillStats(g.skillId, g.level, g.quality);
        let any = false;
        for (const m of st.mods) {
          const ge = (m.g || []).find(t => t && t.type === 'GlobalEffect');
          if (!ge || (ge.effectType !== 'Aura' && ge.effectType !== 'Buff')) continue;
          const tags = m.g.filter(t => t !== ge);
          const mm = Object.assign({}, m, { g: tags.length ? tags : undefined, src: sk.name, buff: ge.effectType });
          db.add(mm, sk.name);
          any = true;
        }
        if (any) {
          buffs.push(sk.name);
          cfg.conditions['AffectedBy' + sk.name.replace(/[^A-Za-z]/g, '')] = true;
          if (/^Herald of/.test(sk.name)) cfg.conditions.AffectedByHerald = true;
        }
      }
    }
    // minions: how many you have (for "per minion" mods), their life and
    // resistances, and Animate Guardian with its own gear
    const minions = summonMinions(db, cfg, input.groups || [], input.guardian || {}, input.level || 1);
    // auras from items: "You and Allies within X metres" (and every ally
    // aura on your Animated Guardian's gear) apply to you, scaled by your
    // increased effect of buffs/auras on you
    {
      const c0 = { flags: 0, keywordFlags: 0, config: cfg, skipped: new Set() };
      const self = (1 + db.sum('INC', c0, 'BuffEffectOnSelf', 'AuraEffectOnSelf') / 100) * db.more(c0, 'BuffEffectOnSelf', 'AuraEffectOnSelf');
      const auras = db.mods.filter(m => m.n === 'ExtraAura' && m.t === 'LIST' && m.v && m.v.mod && !m.v.onlyAllies && !m.fromAlly)
        .concat(minions.guardianAuras || []);
      for (const m of auras) {
        const pm = m.v.mod;
        const mm = fromPobMod(pm);
        mm.g = (mm.g || []).filter(t => !(t && t.type === 'GlobalEffect'));
        if (!mm.g.length) delete mm.g;
        if (typeof mm.v === 'number' && mm.t !== 'FLAG') mm.v *= self;
        db.add(mm, m.src);
      }
    }
    // "Condition:X" flags set by buffs (golems) count as conditions
    for (const m of db.mods) if (m.t === 'FLAG' && /^Condition:/.test(m.n) && !m.g) cfg.conditions[m.n.slice(10)] = true;
    // weapons and dual wielding
    const w1 = items['Weapon 1'] && items['Weapon 1'].weapon;
    const w2item = items['Weapon 2'];
    const w2 = w2item && w2item.weapon;
    const shield = w2item && w2item.baseData && w2item.baseData.t === 'Shield';
    if (w1 && w2) cfg.conditions.DualWielding = true;
    if (shield) cfg.conditions.UsingShield = true;
    if (w1 && WEAPON_INFO[w1.type] && !WEAPON_INFO[w1.type][1]) cfg.conditions.UsingTwoHandedWeapon = true;
    if (w1 && w2) { base('Speed', 'MORE', C['dual_wield_inherent_attack_speed_+%_final'] || 10, { f: MF.Attack }); base('BlockChance', 'BASE', C['inherent_block_while_dual_wielding_%'] || 15); }
    if (!w1) cfg.conditions.Unarmed = true;

    // ---- attributes ----
    const out = {};
    const ctx0 = { flags: 0, keywordFlags: 0, output: out, config: cfg, skipped: new Set() };
    // attributes can depend on each other (per X Str...): two passes
    for (let pass = 0; pass < 2; pass++) {
      for (const a of ['Str', 'Dex', 'Int']) out[a] = Math.max(0, Math.round(db.calc(ctx0, a)));
    }
    out.TotalAttr = out.Str + out.Dex + out.Int;
    db.add({ n: 'Life', t: 'BASE', v: Math.floor(out.Str / 2) }, 'Strength');
    db.add({ n: 'PhysicalDamage', t: 'INC', v: Math.floor(out.Str / 5), f: MF.Melee }, 'Strength');
    db.add({ n: 'Accuracy', t: 'BASE', v: out.Dex * 2 }, 'Dexterity');
    db.add({ n: 'Evasion', t: 'INC', v: Math.floor(out.Dex / 5) }, 'Dexterity');
    db.add({ n: 'Mana', t: 'BASE', v: Math.floor(out.Int / 2) }, 'Intelligence');
    db.add({ n: 'EnergyShield', t: 'INC', v: Math.floor(out.Int / 10) }, 'Intelligence');

    // ---- pools ----
    const ci = db.flag(ctx0, 'ChaosInoculation');
    out.Life = ci ? 1 : Math.round(db.calc(ctx0, 'Life'));
    out.Mana = Math.round(db.calc(ctx0, 'Mana'));
    const esBase = db.sum('BASE', ctx0, 'EnergyShield');
    out.EnergyShield = Math.round(esBase * (1 + db.sum('INC', ctx0, 'EnergyShield', 'Defences') / 100) * db.more(ctx0, 'EnergyShield', 'Defences'));
    // life/mana gained as extra ES (Corrupted Soul...): base pool x the
    // modifiers to both pools, as PoB does
    for (const pool of ['Life', 'Mana']) {
      const conv = db.sum('BASE', ctx0, pool + 'GainAsEnergyShield', pool + 'ConvertToEnergyShield');
      if (conv > 0) out.EnergyShield += ci && pool === 'Life' ? 0 : Math.round(db.sum('BASE', ctx0, pool) * conv / 100 * (1 + db.sum('INC', ctx0, pool, 'EnergyShield', 'Defences') / 100) * db.more(ctx0, pool, 'EnergyShield', 'Defences'));
    }
    out.Ward = Math.round(db.calc(ctx0, 'Ward'));
    // ---- defences ----
    const defInc = (...names) => 1 + db.sum('INC', ctx0, ...names, 'Defences') / 100;
    out.Armour = Math.round(db.sum('BASE', ctx0, 'Armour', 'ArmourAndEvasion') * defInc('Armour', 'ArmourAndEvasion', 'ArmourAndEnergyShield') * db.more(ctx0, 'Armour', 'Defences'));
    out.Evasion = Math.round(db.sum('BASE', ctx0, 'Evasion', 'ArmourAndEvasion') * defInc('Evasion', 'ArmourAndEvasion', 'EvasionAndEnergyShield') * db.more(ctx0, 'Evasion', 'Defences'));
    if (db.flag(ctx0, 'IronReflexes')) { out.Armour += out.Evasion; out.Evasion = 0; }
    out.Accuracy = Math.round(db.calc(ctx0, 'Accuracy'));
    // "Modifiers to Fire Resistance also apply to Cold and Lightning
    // Resistances at 50% of their Value" (Tasalio) and the like, as PoB does:
    // the source's non-base modifiers are added to the target at that rate
    {
      const RT = ['Fire', 'Cold', 'Lightning', 'Chaos'];
      const own = n => db.mods.filter(m => m.n === n && m.t === 'BASE' && m.src !== 'Base').length ? db.sum('BASE', ctx0, n) - db.mods.filter(m => m.n === n && m.t === 'BASE' && m.src === 'Base').reduce((a, m) => a + m.v, 0) : 0;
      const adds = [];
      for (const from of RT) for (const to of RT) {
        const rm = db.sum('BASE', ctx0, from + 'MaxResConvertTo' + to) / 100;
        if (rm) adds.push({ n: to + 'ResistMax', t: 'BASE', v: own(from + 'ResistMax') * rm, src: from + ' to ' + to + ' max resistance' });
        const r = db.sum('BASE', ctx0, from + 'ResConvertTo' + to) / 100;
        if (r) adds.push({ n: to + 'Resist', t: 'BASE', v: own(from + 'Resist') * r, src: from + ' to ' + to + ' resistance' });
      }
      for (const a of adds) if (a.v) db.add({ n: a.n, t: a.t, v: a.v }, a.src);
    }
    for (const r of ['Fire', 'Cold', 'Lightning']) {
      out[r + 'ResistMax'] = Math.min(90, db.sum('BASE', ctx0, r + 'ResistMax', 'ElementalResistMax'));
      out[r + 'ResistTotal'] = db.sum('BASE', ctx0, r + 'Resist', 'ElementalResist');
      out[r + 'Resist'] = Math.max(-200, Math.min(out[r + 'ResistTotal'], out[r + 'ResistMax']));
      out[r + 'ResistOverCap'] = Math.max(0, out[r + 'ResistTotal'] - out[r + 'ResistMax']);
      out[r + 'ResistOver75'] = Math.max(0, out[r + 'Resist'] - 75);
    }
    out.ChaosResistMax = Math.min(90, db.sum('BASE', ctx0, 'ChaosResistMax'));
    out.ChaosResistTotal = db.sum('BASE', ctx0, 'ChaosResist');
    out.ChaosResist = ci ? 100 : Math.max(-200, Math.min(out.ChaosResistTotal, out.ChaosResistMax));
    out.BlockChanceMax = Math.min(90, db.sum('BASE', ctx0, 'BlockChanceMax'));
    out.BlockChance = Math.min(out.BlockChanceMax, Math.floor(db.sum('BASE', ctx0, 'BlockChance') * (1 + db.sum('INC', ctx0, 'BlockChance') / 100)));
    out.SpellBlockChanceMax = Math.min(90, db.sum('BASE', ctx0, 'SpellBlockChanceMax'));
    out.SpellBlockChance = Math.min(out.SpellBlockChanceMax, Math.floor(db.sum('BASE', ctx0, 'SpellBlockChance') * (1 + db.sum('INC', ctx0, 'SpellBlockChance') / 100) +
      out.BlockChance * db.sum('BASE', ctx0, 'BlockChanceConv') / 100));
    out.SpellSuppressionChance = Math.min(100, db.sum('BASE', ctx0, 'SpellSuppressionChance'));
    out.MovementSpeed = Math.round(db.sum('INC', ctx0, 'MovementSpeed'));
    // Consecrated Ground: PoB's "Are you on Consecrated Ground?", or Rational
    // Doctrine's "...around you while stationary if Strength is your highest
    // Attribute" - 5% life regeneration, scaled by its effect
    const rdStr = (input.jewels || []).some(j => /Consecrated Ground around you while\s+stationary if Strength is your highest Attribute/i.test(j.text || ''));
    if (cfg.conditions.OnConsecratedGround || (rdStr && cfg.conditions.Stationary && out.Str >= out.Dex && out.Str >= out.Int)) {
      cfg.conditions.OnConsecratedGround = true;
      db.add({ n: 'LifeRegenPercent', t: 'BASE', v: 5 * (1 + db.sum('INC', ctx0, 'ConsecratedGroundEffect') / 100) }, 'Consecrated Ground');
    }
    // regeneration as PoB: (flat + % of pool) x increased x more x recovery rate
    const regen = pool => {
      if (db.flag(ctx0, 'No' + pool + 'Regen', 'CannotGain' + pool)) return 0;
      const base = db.sum('BASE', ctx0, pool + 'Regen') + (out[pool] || 0) * db.sum('BASE', ctx0, pool + 'RegenPercent') / 100;
      const rate = (1 + db.sum('INC', ctx0, pool + 'RecoveryRate') / 100) * db.more(ctx0, pool + 'RecoveryRate');
      return Math.round(base * (1 + db.sum('INC', ctx0, pool + 'Regen') / 100) * db.more(ctx0, pool + 'Regen') * rate * 10) / 10;
    };
    out.LifeRegen = regen('Life');
    out.PhysicalDamageReduction = Math.min(90, db.sum('BASE', ctx0, 'PhysicalDamageReduction'));
    // a typical big physical hit and a level 83 monster's accuracy
    const hit = 1000;
    out.ArmourReductionVs1000 = Math.min(90, Math.round(out.Armour / (out.Armour + 5 * hit) * 100 + out.PhysicalDamageReduction));
    const monAcc = G.constants.monsterAccuracy[Math.min(cfg.enemyLevel, G.constants.monsterAccuracy.length) - 1];
    out.EvadeChance = db.flag(ctx0, 'CannotEvade') ? 0 : Math.round(100 - hitChance(out.Evasion, monAcc));
    out.TotalEHP = out.Life + out.EnergyShield;
    for (const l of ctx0.skipped) notCounted.set(l, '');

    // ---- offence: the main skill ----
    out.skill = null;
    const gems = ((input.skill && input.skill.gems) || []).filter(g => g.enabled !== false && G.skills[g.skillId]);
    const active = gems.find(g => !G.skills[g.skillId].sup && (input.skill.activeId ? g.skillId === input.skill.activeId : true));
    out.minions = { list: minions.list, total: minions.manual ? cfg.minionCount : minions.total, counted: minions.total, manual: minions.manual, guardian: minions.guardian };
    const enemy = buildEnemy(db, cfg, out, input.groups || [], notCounted);
    out.enemy = enemy.summary;
    // supports and skill mods from the item the main skill is socketed in
    // ("Socketed Gems are Supported by...", "Socketed Gems deal 30% more...")
    const slot = input.skill && input.skill.slot;
    const socketed = { supports: [], mods: [] };
    const host = slot && (input.items || {})[slot];
    if (host) for (const m of host.global || []) {
      if (!(m.g || []).some(t => t && t.type === 'SocketedIn')) continue;
      if (m.n === 'ExtraSupport' && m.v && G.skills[m.v.skillId] && !gems.some(g => g.skillId === m.v.skillId)) socketed.supports.push({ skillId: m.v.skillId, level: m.v.level, quality: 0, fromItem: host.name || host.base });
      if (m.n === 'ExtraSkillMod' && m.v && m.v.mod) socketed.mods.push(fromPobMod(m.v.mod));
    }
    if (active) out.skill = offence(active, gems.filter(g => G.skills[g.skillId].sup).concat(socketed.supports), { db, out, cfg, w1, w2, shield, classIndex: input.classIndex, notCounted, enemy, socketedMods: socketed.mods, host: host && (host.name || host.base) });

    return {
      output: out,
      buffs,
      notCounted: [...notCounted.keys()].filter(Boolean),
      unknown: [...unknown.entries()].map(([line, src]) => ({ line, src })),
      // for breakdowns: every mod that went in
      mods: () => db.mods,
      cfg,
    };
  }
  function hitChance(evasion, accuracy) {
    if (evasion <= 0) return 100;
    const raw = accuracy / (accuracy + Math.pow(evasion / 5, 0.9)) * 125;
    return Math.max(5, Math.min(100, Math.round(raw)));
  }

  // Animate Guardian wears these (no rings, amulet, belt or flasks)
  const GUARDIAN_SLOTS = ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots'];
  // ---------- minions ----------
  // Counts each minion skill's limit like PoB (the limit stat with your and
  // the skill's mods), works out minion life from the monster life tables,
  // and builds Animate Guardian from the gear you give it.
  function summonMinions(db, cfg, groups, guardianItems, charLevel) {
    const K = G.constants;
    const counts = {};
    const list = [];
    let guardian = null;
    const guardianAuras = [];
    const lifeTable = md => md.ls === 'AltLife1' ? K.monsterLife[1] : md.ls === 'AltLife2' ? K.monsterLife[2] : md.sp ? K.monsterLife[0] : K.allyLife;
    for (const grp of groups) {
      if (grp.enabled === false) continue;
      const sups = supportGems(grp).map(g => skillStats(g.skillId, g.level, g.quality)).filter(Boolean);
      for (const g of activeGems(grp)) {
        const sk = G.skills[g.skillId];
        const bf = sk.bf || [];
        const spectre = bf.includes('spectre');
        const types = spectre ? (g.minion ? [g.minion] : []) : (sk.ml || []);
        const type = types.includes(g.minion) ? g.minion : types[0];
        const md = type && G.minions[type];
        if (!md || md.h) continue;
        const st = skillStats(g.skillId, g.level, g.quality);
        const sdb = new ModDB();
        sdb.mods = db.mods.slice();
        sdb.addAll(st.mods, sk.name);
        for (const x of sups) sdb.addAll(x.mods, x.skill.name);
        const sctx = { flags: 0, keywordFlags: 0, skillTypes: new Set(sk.ty || []), skillName: sk.name, skillId: g.skillId, config: cfg, skipped: new Set() };
        const limit = md.lim || (spectre ? 'ActiveSpectreLimit' : (st.mods.find(m => /^Active\w+Limit$/.test(m.n)) || {}).n);
        const count = limit ? Math.max(0, Math.floor(sdb.calc(sctx, limit) * sdb.more(sctx, 'ActiveMinionLimit'))) : 1;
        const key = limit || g.skillId + ':' + type;
        const c = counts[key] = counts[key] || { total: 0, nonVaal: 0, permanent: 0 };
        c.total = Math.max(c.total, count);
        if (!(sk.ty || []).includes('Vaal')) c.nonVaal = Math.max(c.nonVaal, count);
        if (bf.includes('permanentMinion')) c.permanent = Math.max(c.permanent, count);
        // the minion itself
        const level = Math.max(1, Math.min(100, st.data.minionLevel || st.extra.levelRequirement || levelReqGuess(st.level)));
        const mdb = new ModDB();
        const table = lifeTable(md) || [];
        mdb.add({ n: 'Life', t: 'BASE', v: Math.floor((table[level - 1] || 0) * md.life) }, 'Base');
        if (md.es) mdb.add({ n: 'EnergyShield', t: 'BASE', v: Math.floor(Math.floor((table[level - 1] || 0) * md.life) * md.es * 0.4) }, 'Base');
        mdb.add({ n: 'Armour', t: 'BASE', v: Math.round(((K.monsterArmour || [])[level - 1] || 0) * (md.ar || 1)) }, 'Base');
        ['Fire', 'Cold', 'Lightning', 'Chaos'].forEach((r, i) => mdb.add({ n: r + 'Resist', t: 'BASE', v: md.res[i] }, 'Base'));
        for (const m of sdb.mods) if (m.n === 'MinionModifier' && m.t === 'LIST' && m.v && m.v.mod) {
          const t = tagsMultiplier(m, sctx);
          if (!t.skip) mdb.add(fromPobMod(m.v.mod), m.src);
        }
        const isGuardian = type === 'AnimatedArmour' && sk.mis;
        const gear = [];
        if (isGuardian) for (const [slot, it] of Object.entries(guardianItems)) {
          if (!it) continue;
          gear.push(it.name || it.base);
          for (const m of it.global || []) {
            if (m.n === 'ExtraAura' && m.t === 'LIST' && m.v && m.v.mod) { guardianAuras.push(Object.assign({}, m, { src: (it.name || it.base) + ' (Animated Guardian)' })); continue; }
            mdb.add(m, it.name || it.base);
          }
          if (it.armour) for (const k of ['Armour', 'Evasion', 'EnergyShield']) if (it.armour[k]) mdb.add({ n: k, t: 'BASE', v: it.armour[k] }, it.name || it.base);
        }
        const mctx = { flags: 0, keywordFlags: 0, config: { conditions: {}, enemyConditions: {}, multipliers: {} }, skipped: new Set() };
        const res = ['Fire', 'Cold', 'Lightning', 'Chaos'].map(r => Math.min(75 + mdb.sum('BASE', mctx, r + 'ResistMax'),
          Math.round(mdb.sum('BASE', mctx, r + 'Resist', ...(r === 'Chaos' ? [] : ['ElementalResist'])))));
        const entry = { name: md.name, skill: sk.name, count, level, life: Math.round(mdb.calc(mctx, 'Life')), energyShield: Math.round(mdb.calc(mctx, 'EnergyShield')),
          armour: Math.round(mdb.calc(mctx, 'Armour', 'Defences')), res, gear: isGuardian ? gear : undefined };
        if (isGuardian) guardian = entry;
        list.push(entry);
      }
    }
    let total = 0, nonVaal = 0, permanent = 0;
    for (const c of Object.values(counts)) { total += c.total; nonVaal += c.nonVaal; permanent += c.permanent; }
    const m = cfg.multipliers = cfg.multipliers || {};
    const manual = typeof cfg.minionCount === 'number' && cfg.minionCount > 0;
    m.SummonedMinion = manual ? cfg.minionCount : total;
    m.NonVaalSummonedMinion = manual ? cfg.minionCount : nonVaal;
    m.PermanentMinion = manual ? cfg.minionCount : permanent;
    if (total) cfg.conditions.HaveMinion = true;
    return { list, total, guardian, guardianAuras, manual };
  }

  // ---------- the enemy ----------
  // Follows PoB: a boss preset gives base resistances, level, armour and
  // evasion; your items' "Enemies ... have" mods, your curses and exposure
  // change them; "equal to yours" copies your resistance. Resistances are
  // capped at the monster maximum (75%) and floored at -200%.
  const BOSS_TYPES = ['None', 'Boss', 'Pinnacle', 'Uber'];
  const ELEMENTS = ['Fire', 'Cold', 'Lightning'];
  const fromPobMod = pm => {
    const g = Object.keys(pm).filter(k => /^\d+$/.test(k)).map(k => pm[k]);
    return { n: pm.name, t: pm.type, v: pm.value, f: pm.flags || 0, k: pm.keywordFlags || 0, g: g.length ? g : undefined };
  };
  function buildEnemy(db, cfg, out, groups, notCounted) {
    const K = G.constants, boss = K.boss || {};
    const type = BOSS_TYPES.includes(cfg.enemyType) ? cfg.enemyType : 'Pinnacle';
    const P = {
      None: { level: 83, ele: 0, chaos: 0, armour: 100, evasion: 100 },
      Boss: { level: 83, ele: 40, chaos: 25, armour: 100, evasion: 100 },
      Pinnacle: { level: 84, ele: 50, chaos: 30, armour: boss.pinnacleArmour || 150, evasion: boss.pinnacleEvasion || 125 },
      Uber: { level: 85, ele: 50, chaos: 30, armour: boss.uberArmour || 125, evasion: boss.uberEvasion || 117 },
    }[type];
    const label = { None: 'Regular enemy', Boss: 'Standard boss', Pinnacle: 'Pinnacle boss', Uber: 'Uber pinnacle boss' }[type];
    cfg.enemyLevel = P.level;
    const econd = Object.assign({}, cfg.enemyConditions || {});
    if (type !== 'None') econd.RareOrUnique = true;
    if (type === 'Pinnacle' || type === 'Uber') econd.PinnacleBoss = true;
    const ecfg = { conditions: econd, enemyConditions: {}, playerConditions: cfg.conditions || {}, multipliers: {}, charges: {} };
    const ectx = { flags: 0, keywordFlags: 0, config: ecfg, skipped: new Set() };
    const pctx = { flags: 0, keywordFlags: 0, config: cfg, skipped: new Set() };
    const edb = new ModDB();
    for (const e of ELEMENTS) edb.add({ n: e + 'Resist', t: 'BASE', v: P.ele }, label);
    edb.add({ n: 'ChaosResist', t: 'BASE', v: P.chaos }, label);
    if (type === 'Uber') edb.add({ n: 'DamageTaken', t: 'MORE', v: -70 }, label);
    const armourTable = K.monsterArmour || [], evTable = K.monsterEvasion || [];
    edb.add({ n: 'Armour', t: 'BASE', v: Math.round((armourTable[P.level - 1] || 0) * P.armour / 100) }, label);
    const evasion = Math.round((evTable[P.level - 1] || 0) * P.evasion / 100);
    // "Enemies ... have" mods on your gear and tree
    for (const m of db.mods) {
      if (m.n !== 'EnemyModifier' || m.t !== 'LIST' || !m.v || !m.v.mod) continue;
      const t = tagsMultiplier(m, pctx);
      if (t.skip) { notCounted.set(m.src, ''); continue; }
      edb.add(fromPobMod(m.v.mod), m.src);
    }
    // curses from enabled socket groups: hexes up to your curse limit, one mark
    const curses = [];
    if (cfg.curses !== false) {
      let hexes = 1 + db.sum('BASE', pctx, 'EnemyCurseLimit'), marks = 1;
      for (const grp of groups) {
        if (grp.enabled === false) continue;
        const sups = supportGems(grp).map(g => skillStats(g.skillId, g.level, g.quality)).filter(Boolean);
        for (const g of activeGems(grp)) {
          const sk = G.skills[g.skillId];
          const ty = sk.ty || [];
          if (!ty.includes('AppliesCurse')) continue;
          const isMark = ty.includes('Mark');
          if (isMark ? marks <= 0 : hexes <= 0) continue;
          const st = skillStats(g.skillId, g.level, g.quality);
          if (!st) continue;
          const cdb = new ModDB();
          cdb.mods = db.mods.slice();
          cdb.addAll(st.mods, sk.name);
          for (const x of sups) cdb.addAll(x.mods, x.skill.name);
          const cctx = { flags: 0, keywordFlags: KF.Curse || 0, skillTypes: new Set(ty), skillName: sk.name, skillId: g.skillId, config: cfg, skipped: new Set() };
          const effect = Math.max(0, (1 + (cdb.sum('INC', cctx, 'CurseEffect') + edb.sum('INC', ectx, 'CurseEffectOnSelf')) / 100) * cdb.more(cctx, 'CurseEffect') * edb.more(ectx, 'CurseEffectOnSelf'));
          let any = false;
          for (const m of st.mods) {
            const ge = (m.g || []).find(t => t && t.type === 'GlobalEffect' && t.effectType === 'Curse');
            if (!ge) continue;
            const tags = m.g.filter(t => t !== ge);
            const v = typeof m.v === 'number' && m.t !== 'FLAG' && !ge.unscalable ? m.v * effect : m.v;
            edb.add(Object.assign({}, m, { g: tags.length ? tags : undefined, v }), sk.name);
            any = true;
          }
          if (any) { curses.push(sk.name + (Math.abs(effect - 1) > 0.005 ? ` (${Math.round(effect * 100)}% effect)` : '')); if (isMark) marks--; else hexes--; }
        }
      }
    }
    // exposure: -10% while you can inflict it (PoB's "Is the enemy exposed")
    const exposure = {};
    for (const e of ELEMENTS) {
      if (cfg.exposure !== false && db.sum('BASE', pctx, e + 'ExposureChance') > 0) edb.add({ n: e + 'Exposure', t: 'BASE', v: -10 }, 'Exposure you inflict');
      let min = Infinity;
      for (const m of edb.mods) if (m.n === e + 'Exposure' && m.t === 'BASE') { const v = valueOf(m, ectx); if (typeof v === 'number' && v < min) min = v; }
      if (min === Infinity) continue;
      min += db.sum('BASE', pctx, 'ExtraExposure', 'Extra' + e + 'Exposure');
      min *= 1 + db.sum('INC', pctx, 'ExposureEffect', e + 'ExposureEffect') / 100;
      edb.add({ n: e + 'Resist', t: 'BASE', v: min }, e + ' Exposure');
      exposure[e] = min;
    }
    for (const l of ectx.skipped) notCounted.set(l, '');
    // resistances
    const maxRes = (K.monster && K.monster.maxResist) || 75;
    const resist = {}, equal = {};
    for (const t of [...ELEMENTS, 'Chaos']) {
      const ov = edb.override(ectx, t + 'Resist');
      let r;
      if (typeof ov === 'number') r = ov;
      else if (db.flag(pctx, 'Enemy' + t + 'ResistEqualToYours')) { r = out[t + 'Resist'] || 0; equal[t] = true; }
      else {
        const names = t === 'Chaos' ? [t + 'Resist'] : [t + 'Resist', 'ElementalResist'];
        r = edb.sum('BASE', ectx, ...names) * Math.max(0, (1 + edb.sum('INC', ectx, ...names) / 100) * edb.more(ectx, ...names));
      }
      resist[t] = Math.max(-200, Math.min(maxRes, r));
    }
    const armour = Math.max(0, edb.calc(ectx, 'Armour'));
    return { db: edb, ctx: ectx, resist, equal, armour, evasion, level: P.level, maxPhysReduction: (K.monster && K.monster.maxPhysReduction) || 75,
      summary: { type, label, level: P.level, resist, equal, armour, evasion, curses, exposure } };
  }

  function offence(gem, supports, env) {
    const { db, out, cfg, w1, w2, shield, notCounted } = env;
    const act = skillStats(gem.skillId, gem.level, gem.quality);
    const s = act.skill;
    const types = new Set(s.ty || []);
    const sup = supports.map(g => skillStats(g.skillId, g.level, g.quality)).filter(Boolean);
    const isAttack = types.has('Attack');
    const isSpell = types.has('Spell');
    const res = { name: s.name, id: gem.skillId, level: act.level, supports: sup.map(x => x.skill.name), type: isAttack ? 'attack' : isSpell ? 'spell' : 'other' };
    if (!isAttack && !isSpell) { res.note = 'Only attacks and spells that hit are worked out so far.'; return res; }
    // skill mods: the gem's own and its supports'
    const skillDB = new ModDB();
    skillDB.mods = db.mods.slice();
    skillDB.addAll(act.mods, s.name);
    for (const x of sup) skillDB.addAll(x.mods, x.skill.name);
    if (env.socketedMods) skillDB.addAll(env.socketedMods.filter(Boolean), env.host || 'Socketed item');
    const data = Object.assign({}, act.data);
    for (const x of sup) Object.assign(data, x.data);
    // flags
    let flags = MF.Hit, kw = KF.Hit;
    const bf = new Set(s.bf || []);
    if (isAttack) { flags |= MF.Attack; kw |= KF.Attack; }
    if (isSpell) { flags |= MF.Spell | MF.Cast; kw |= KF.Spell; }
    if (bf.has('melee') || types.has('Melee')) flags |= MF.Melee;
    if (bf.has('area') || types.has('Area')) flags |= MF.Area;
    if (bf.has('projectile') || types.has('Projectile')) flags |= MF.Projectile;
    for (const [t, k] of Object.entries(KEYWORD_OF_TYPE)) if (types.has(t) && KF[k]) kw |= KF[k];
    // per hand (attacks) or once (spells)
    const hands = [];
    if (isAttack) {
      const unarmed = UNARMED[env.classIndex] || [2, 6];
      const main = w1 || { type: 'None', AttackRate: 1.2, CritChance: 0, PhysicalMin: unarmed[0], PhysicalMax: unarmed[1], Accuracy: 0 };
      hands.push(main);
      if (w2 && !shield) hands.push(w2);
    } else hands.push(null);
    const results = [];
    for (const weapon of hands) {
      let f = flags, k = kw;
      if (weapon) {
        const info = WEAPON_INFO[weapon.type] || ['Unarmed', true, true];
        f |= MF.Weapon | (MF[info[0]] || 0) | (info[1] ? MF.Weapon1H : MF.Weapon2H) | (info[2] ? MF.WeaponMelee : MF.WeaponRanged);
        if (info[0] === 'Bow') k |= KF.Bow;
      }
      const skipped = new Set();
      const ctx = { flags: f, keywordFlags: k, skillTypes: types, skillName: s.name, skillId: gem.skillId, output: out, config: cfg, skipped };
      const r = {};
      // base damage
      const baseMult = act.extra.baseMultiplier || data.baseMultiplier || 1;
      const eff = act.extra.damageEffectiveness || data.damageEffectiveness || 1;
      const baseVal = {};
      for (const t of DMG) {
        const src = weapon ? [weapon[t + 'Min'] || 0, weapon[t + 'Max'] || 0] : [data[t + 'Min'] || 0, data[t + 'Max'] || 0];
        const addMin = skillDB.sum('BASE', ctx, t + 'Min'), addMax = skillDB.sum('BASE', ctx, t + 'Max');
        baseVal[t] = [src[0] * baseMult + addMin * eff, src[1] * baseMult + addMax * eff];
      }
      // conversion table (PoB's buildConversionTable)
      const conv = {};
      DMG.forEach((t, ti) => {
        if (t === 'Chaos') { conv[t] = { mult: 1 }; return; }
        const g = {}, sk = {}, add = {};
        let gTot = 0, sTot = 0;
        for (const o of DMG.slice(ti + 1)) {
          const gn = [t + 'DamageConvertTo' + o]; if (isElemental(t)) gn.push('ElementalDamageConvertTo' + o); if (t !== 'Chaos') gn.push('NonChaosDamageConvertTo' + o);
          g[o] = Math.max(0, skillDB.sum('BASE', ctx, ...gn)); gTot += g[o];
          sk[o] = Math.max(0, skillDB.sum('BASE', ctx, 'Skill' + t + 'DamageConvertTo' + o)); sTot += sk[o];
          const an = [t + 'DamageGainAs' + o]; if (isElemental(t)) an.push('ElementalDamageGainAs' + o); an.push('NonChaosDamageGainAs' + o);
          add[o] = Math.max(0, skillDB.sum('BASE', ctx, ...an));
        }
        if (sTot > 100) { for (const o in sk) sk[o] *= 100 / sTot; for (const o in g) g[o] = 0; }
        else if (gTot + sTot > 100) { const fct = (100 - sTot) / gTot; for (const o in g) g[o] *= fct; }
        const tbl = { mult: 1 };
        let total = 0;
        for (const o in g) { const c = Math.round(g[o] + sk[o]); tbl[o] = (c + add[o]) / 100; total += c; }
        tbl.mult = 1 - Math.min(total / 100, 1);
        conv[t] = tbl;
      });
      let dctx = ctx;
      const calcDamage = (t, typeFlags, dst) => {
        typeFlags |= DMG_FLAG[t];
        let addMin = 0, addMax = 0;
        for (const o of DMG) {
          if (o === t) break;
          const cm = conv[o][t] || 0;
          if (cm > 0) { const [mn, mx] = calcDamage(o, typeFlags, t); addMin += mn * cm; addMax += mx * cm; }
        }
        const [bMin, bMax] = baseVal[t];
        if (!bMin && !bMax) return dst ? [addMin, addMax] : [Math.round(addMin), Math.round(addMax)];
        const names = damageNames(typeFlags);
        const inc = 1 + skillDB.sum('INC', dctx, ...names) / 100;
        const more = skillDB.more(dctx, ...names);
        const mn = bMin * inc * more + addMin, mx = bMax * inc * more + addMax;
        return dst ? [mn, mx] : [Math.round(mn), Math.round(mx)];
      };
      let totMin = 0, totMax = 0;
      r.types = {};
      r.blocked = [];
      for (const t of DMG) {
        const [mn, mx] = calcDamage(t, 0);
        if (skillDB.flag(ctx, 'DealNo' + t, 'DealNoDamage')) {
          if (mn || mx) { r.blocked.push(t); for (const m of skillDB.mods || []) if ((m.n === 'DealNo' + t || m.n === 'DealNoDamage') && m.src) (r.blockedBy = r.blockedBy || new Set()).add(m.src); }
          continue;
        }
        const m = conv[t].mult;
        const a = Math.round(mn * m), b = Math.round(mx * m);
        if (a || b) r.types[t] = [a, b];
        totMin += a; totMax += b;
      }
      if (r.blockedBy) r.blockedBy = [...r.blockedBy];
      // speed
      if (isAttack) {
        const inc = skillDB.sum('INC', ctx, 'Speed'), more = skillDB.more(ctx, 'Speed');
        const sm = 1 + (act.extra.attackSpeedMultiplier || 0) / 100;
        r.speed = weapon.AttackRate * sm * (1 + inc / 100) * more;
      } else {
        const ct = data.castTimeOverride || s.ct || 1;
        r.speed = (1 / ct) * (1 + skillDB.sum('INC', ctx, 'Speed') / 100) * skillDB.more(ctx, 'Speed');
      }
      // crit
      const baseCrit = weapon ? weapon.CritChance : (act.extra.critChance || 0);
      const E = env.enemy;
      let crit = (baseCrit + skillDB.sum('BASE', ctx, 'CritChance') + E.db.sum('BASE', E.ctx, 'SelfCritChance')) * (1 + (skillDB.sum('INC', ctx, 'CritChance') + E.db.sum('INC', E.ctx, 'SelfCritChance')) / 100) * skillDB.more(ctx, 'CritChance') * E.db.more(E.ctx, 'SelfCritChance');
      if (skillDB.flag(ctx, 'NeverCrit')) crit = 0;
      crit = Math.max(0, Math.min(100, crit));
      const critOverride = skillDB.override(ctx, 'CritChance');
      if (typeof critOverride === 'number') crit = critOverride;
      r.critChance = crit;
      r.critMulti = skillDB.flag(ctx, 'NoCritMultiplier') ? 1
        : 1 + Math.round((skillDB.sum('BASE', ctx, 'CritMultiplier') + E.db.sum('BASE', E.ctx, 'SelfCritMultiplier')) / 100 * (1 + E.db.sum('INC', E.ctx, 'SelfCritMultiplier') / 100) * 100) / 100;
      const critEffect = 1 - crit / 100 + crit / 100 * r.critMulti;
      // hit chance (attacks): accuracy vs a level 83 monster's evasion
      if (isAttack) {
        const acc = Math.round((skillDB.sum('BASE', ctx, 'Accuracy') + (weapon.Accuracy || 0)) * (1 + skillDB.sum('INC', ctx, 'Accuracy') / 100) * skillDB.more(ctx, 'Accuracy'));
        const ev = E.evasion;
        r.accuracy = acc;
        r.hitChance = skillDB.flag(ctx, 'CannotBeEvaded') || skillDB.flag(ctx0Of(ctx), 'CannotBeEvaded') ? 100 : hitChance(ev, acc);
      } else r.hitChance = 100;
      // double damage
      const dd = Math.min(100, skillDB.sum('BASE', ctx, 'DoubleDamageChance'));
      r.min = totMin; r.max = totMax;
      r.rawAverageHit = (totMin + totMax) / 2 * critEffect * (1 + dd / 100);
      // the enemy: resistances minus penetration, damage taken, and armour
      // against physical hits (worked out for crits and non-crits apart,
      // since armour depends on the size of the hit)
      const critCtx = Object.assign({}, ctx, { config: Object.assign({}, cfg, { conditions: Object.assign({}, cfg.conditions, { CriticalStrike: true }) }) });
      const vsEnemy = (t, hit, c) => {
        const ele = ELEMENTS.includes(t);
        const names = ['DamageTaken', t + 'DamageTaken'].concat(ele ? ['ElementalDamageTaken'] : []);
        let mult = (1 + E.db.sum('INC', E.ctx, ...names) / 100) * E.db.more(E.ctx, ...names);
        if (t === 'Physical') {
          if (skillDB.flag(c, 'IgnoreEnemyPhysicalDamageReduction')) return { mult, res: 0 };
          const ar = E.armour ? E.armour / (E.armour + 5 * hit) * 100 : 0;
          const dr = Math.max(0, Math.min(E.maxPhysReduction, E.db.sum('BASE', E.ctx, 'PhysicalDamageReduction') + skillDB.sum('BASE', c, 'EnemyPhysicalDamageReduction') + ar));
          return { mult: mult * (1 - dr / 100), res: dr };
        }
        const ignore = skillDB.flag(c, 'Ignore' + t + 'Resistance', ...(ele ? ['IgnoreElementalResistances'] : [])) ? 1
          : Math.min(1, Math.max(0, skillDB.sum('BASE', c, 'ChanceToIgnore' + t + 'Resistance', ...(ele ? ['ChanceToIgnoreElementalResistances'] : [])) / 100));
        const pen = ele ? skillDB.sum('BASE', c, t + 'Penetration', 'ElementalPenetration') : t === 'Chaos' ? skillDB.sum('BASE', c, 'ChaosPenetration') : 0;
        const res = E.resist[t] || 0;
        const effRes = (res - pen) * (1 - ignore);
        return { mult: mult * (1 - effRes / 100), res, pen, effRes };
      };
      let avgHit = 0;
      r.enemy = {};
      for (const [t, [a, b]] of Object.entries(r.types)) {
        const avg = (a + b) / 2;
        const n = vsEnemy(t, avg, ctx), cr = vsEnemy(t, avg * r.critMulti, critCtx);
        avgHit += avg * (1 - crit / 100) * n.mult + avg * r.critMulti * crit / 100 * cr.mult;
        r.enemy[t] = { res: n.res, pen: n.pen, effRes: n.effRes, mult: crit >= 100 ? cr.mult : n.mult };
      }
      r.averageHit = avgHit * (1 + dd / 100);
      r.dps = r.averageHit * r.speed * r.hitChance / 100;
      // ailments from hits: ignite, bleed, poison. Their base is the hit's
      // damage worked out again with the ailment's own modifiers (PoB's
      // ailment cfg: damage over time + ailment, no hit-only modifiers);
      // crit multiplier doesn't apply. One ignite / bleed at a time; poisons
      // stack (hits per second x chance x duration).
      if (totMin || totMax) {
        const hits = r.speed * r.hitChance / 100;
        const wflags = weapon ? (f & MF.WeaponMask) : 0;
        const ail = (kwExtra) => Object.assign({}, ctx, { flags: MF.Dot | MF.Ailment | wflags | ((f & MF.Melee) ? MF.MeleeHit : 0),
          keywordFlags: (k & ~KF.Hit) | KF.Ailment | kwExtra });
        const srcDamage = (c, types) => {
          dctx = c;
          let sum = 0;
          for (const t of types) {
            if (skillDB.flag(c, 'DealNo' + t, 'DealNoDamage')) continue;
            const [mn, mx] = calcDamage(t, 0, true);
            sum += (mn + mx) / 2 * conv[t].mult;
          }
          dctx = ctx;
          return sum;
        };
        const dotMult = (c, t) => 1 + (skillDB.sum('BASE', c, 'DotMultiplier', t + 'DotMultiplier')) / 100;
        const taken = (c, t) => {
          const ele = ELEMENTS.includes(t);
          const names = ['DamageTaken', 'DamageTakenOverTime', t + 'DamageTaken', t + 'DamageTakenOverTime'].concat(ele ? ['ElementalDamageTaken'] : []);
          const res = t === 'Physical' ? Math.max(0, Math.min(E.maxPhysReduction, E.db.sum('BASE', E.ctx, 'PhysicalDamageReduction'))) : dotResist(E, t);
          return (1 - res / 100) * (1 + E.db.sum('INC', E.ctx, ...names) / 100) * E.db.more(E.ctx, ...names);
        };
        const critCfg = c => Object.assign({}, c, { config: critCtx.config });
        const chance = (name, onCrit) => {
          const hit = Math.min(100, skillDB.sum('BASE', ctx, name) + E.db.sum('BASE', E.ctx, 'Self' + name));
          const cr = onCrit === 100 ? 100 : Math.min(100, skillDB.sum('BASE', critCtx, name) + E.db.sum('BASE', E.ctx, 'Self' + name));
          return (hit * (1 - crit / 100) + cr * crit / 100) / 100;
        };
        r.ailments = {};
        // ignite: fire damage, crits always ignite
        if (r.types.Fire && !skillDB.flag(ctx, 'CannotIgnite')) {
          const c = ail(KF.Ignite | KF.FireDot);
          const p = Math.min(1, chance('EnemyIgniteChance', 100));
          if (p > 0) {
            const base = srcDamage(c, ['Fire']) * 0.9;
            const dps = base * dotMult(c, 'Fire') * taken(c, 'Fire') * (1 + skillDB.sum('INC', c, 'IgniteBurnFaster') / 100);
            r.ailments.Ignite = { chance: p * 100, dps: dps * Math.min(1, p * hits > 0 ? 1 : 0) * p };
          }
        }
        // bleed: attacks only, physical damage
        if (isAttack && r.types.Physical && !skillDB.flag(ctx, 'CannotBleed')) {
          const c = ail(KF.Bleed | KF.PhysicalDot);
          const p = Math.min(1, chance('BleedChance'));
          if (p > 0) {
            const base = srcDamage(c, ['Physical']) * 0.7;
            const dps = base * dotMult(c, 'Physical') * taken(c, 'Physical') * (1 + skillDB.sum('INC', c, 'BleedFaster') / 100);
            r.ailments.Bleed = { chance: p * 100, dps: dps * p };
          }
        }
        // poison: physical and chaos damage, stacks
        if ((r.types.Physical || r.types.Chaos) && !skillDB.flag(ctx, 'CannotPoison')) {
          const c = ail(KF.Poison | KF.ChaosDot);
          const p = Math.min(1, chance('PoisonChance'));
          if (p > 0) {
            const per = srcDamage(c, ['Physical', 'Chaos']) * 0.3 * dotMult(c, 'Chaos') * taken(c, 'Chaos') * (1 + skillDB.sum('INC', c, 'PoisonFaster') / 100);
            const duration = 2 * (1 + skillDB.sum('INC', c, 'EnemyPoisonDuration') / 100) * skillDB.more(c, 'EnemyPoisonDuration');
            const stacks = hits * p * duration;
            r.ailments.Poison = { chance: p * 100, dps: per * stacks, stacks, perPoison: per };
          }
        }
        for (const [n, a] of Object.entries(r.ailments)) if (!a.dps) delete r.ailments[n];
      }
      for (const l of skipped) notCounted.set(l, '');
      results.push(r);
    }
    // dual wield: hands take turns
    const avg = (k) => results.reduce((s, r) => s + r[k], 0) / results.length;
    Object.assign(res, results[0]);
    if (results.length > 1) {
      res.dualWield = true;
      res.speed = avg('speed'); res.averageHit = avg('averageHit'); res.critChance = avg('critChance'); res.hitChance = avg('hitChance');
      res.dps = results.reduce((s, r) => s + r.averageHit * r.hitChance / 100, 0) / results.length * res.speed;
    }
    const count = data.dpsMultiplier || 1;
    res.dps *= count;
    if (results.length > 1) {
      // dual wield ailments: average of the hands
      const names = new Set(results.flatMap(r => Object.keys(r.ailments || {})));
      res.ailments = {};
      for (const n of names) res.ailments[n] = { dps: results.reduce((s, r) => s + ((r.ailments || {})[n] || { dps: 0 }).dps, 0) / results.length, chance: avg2(results, n) };
    }
    // the skill's own damage over time (Righteous Fire, Caustic Arrow
    // ground, Essence Drain...): base per second from the gem, scaled by
    // damage-over-time modifiers, DoT multiplier and the enemy's resistance
    {
      const base = Object.assign({}, data);
      if (data.RFLifeMultiplier) base.FireDot = (out.Life || 0) * data.RFLifeMultiplier + (out.EnergyShield || 0) * (data.RFESMultiplier || 0);
      let f = MF.Dot | (flags & ~(MF.Hit | MF.Attack));
      if (!data.dotIsArea) f &= ~MF.Area;
      if (!data.dotIsProjectile) f &= ~MF.Projectile;
      if (!data.dotIsSpell) f &= ~(MF.Spell | MF.Cast);
      const dots = {};
      let total = 0;
      for (const t of DMG) {
        const b = base[t + 'Dot'];
        if (!b || b <= 0) continue;
        const c = { flags: f, keywordFlags: (kw & ~KF.Hit) | (KF[t + 'Dot'] || 0), skillTypes: types, skillName: s.name, skillId: gem.skillId, output: out, config: cfg, skipped: new Set() };
        if (skillDB.flag(c, 'DealNo' + t, 'DealNoDamage')) continue;
        const names = damageNames(DMG_FLAG[t]);
        const inc = 1 + skillDB.sum('INC', c, ...names) / 100;
        const more = skillDB.more(c, ...names);
        const mult = 1 + skillDB.sum('BASE', c, 'DotMultiplier', t + 'DotMultiplier') / 100;
        const ele = ELEMENTS.includes(t);
        const tn = ['DamageTaken', 'DamageTakenOverTime', t + 'DamageTaken', t + 'DamageTakenOverTime'].concat(ele ? ['ElementalDamageTaken'] : []);
        const E = env.enemy;
        const res = t === 'Physical' ? Math.max(0, Math.min(E.maxPhysReduction, E.db.sum('BASE', E.ctx, 'PhysicalDamageReduction'))) : dotResist(E, t);
        const eff = (1 - res / 100) * (1 + E.db.sum('INC', E.ctx, ...tn) / 100) * E.db.more(E.ctx, ...tn);
        dots[t] = { base: b, dps: b * inc * more * mult * eff, res, inc, more, mult };
        if (cfg.debugDot) dots[t].why = skillDB.mods.filter(m => [...names, 'DotMultiplier', t + 'DotMultiplier'].includes(m.n) && m.t !== 'FLAG' && m.t !== 'LIST' && matches(m, c)).map(m => [m.n, m.t, valueOf(m, c), m.src]).filter(x => x[2]);
        total += dots[t].dps;
        for (const l of c.skipped) notCounted.set(l, '');
      }
      if (total) { res.dot = dots; res.dotDps = total; }
    }
    res.ailmentDps = Object.values(res.ailments || {}).reduce((a, x) => a + x.dps, 0);
    res.totalDps = (res.dps || 0) + (res.dotDps || 0) + res.ailmentDps;
    return res;
  }
  // enemy resistance against damage over time: "Enemies have Fire Resistance
  // against Damage over Time is -20%" (Ramako) overrides it
  const dotResist = (E, t) => {
    const ov = E.db.override(Object.assign({}, E.ctx, { flags: MF.Dot }), t + 'Resist');
    return typeof ov === 'number' ? Math.max(-200, Math.min(75, ov)) : (E.resist[t] || 0);
  };
  const avg2 = (results, n) => results.reduce((s, r) => s + ((r.ailments || {})[n] || { chance: 0 }).chance, 0) / results.length;
  const ctx0Of = ctx => Object.assign({}, ctx, { flags: 0, keywordFlags: 0 });

  // ---------- reading a PoB build's items and skills ----------
  const unXml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#10;/g, '\n').replace(/&amp;/g, '&');
  const attrsOf = str => { const o = {}; String(str || '').replace(/([\w:-]+)\s*=\s*"([^"]*)"/g, (_, k, v) => { o[k] = unXml(v); }); return o; };
  function readPobBuild(xml) {
    const build = attrsOf((xml.match(/<Build\b([^>]*)>/) || [])[1]);
    const itemsTag = xml.match(/<Items\b([^>]*)>([\s\S]*?)<\/Items>/);
    const items = {}, slots = {};
    if (itemsTag) {
      const ia = attrsOf(itemsTag[1]);
      const itemRe = /<Item\b([^>]*)>([\s\S]*?)<\/Item>/g;
      let m;
      while ((m = itemRe.exec(itemsTag[2]))) {
        const a = attrsOf(m[1]);
        // newer PoB keeps mod ranges etc. in child tags; the text is what matters
        const text = unXml(m[2].replace(/<ModRange[^>]*\/>/g, '')).split('\n').map(l => l.trim()).filter(Boolean).join('\n');
        items[a.id] = text;
      }
      // active item set (or the slots listed directly)
      const sets = [...itemsTag[2].matchAll(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/g)].map(x => ({ a: attrsOf(x[1]), body: x[2] }));
      const set = sets.find(x => x.a.id === ia.activeItemSet) || sets[0];
      const body = set ? set.body : itemsTag[2];
      for (const sm of body.matchAll(/<Slot\b([^>]*)\/>/g)) {
        const a = attrsOf(sm[1]);
        if (a.itemId && a.itemId !== '0' && SLOT_NAMES.includes(a.name)) slots[a.name] = a.itemId;
      }
    }
    // skills: socket groups
    const groups = [];
    let guardianSet = null;
    const skillsTag = xml.match(/<Skills\b([^>]*)>([\s\S]*?)<\/Skills>/);
    if (skillsTag) {
      const sa = attrsOf(skillsTag[1]);
      let body = skillsTag[2];
      const sets = [...body.matchAll(/<SkillSet\b([^>]*)>([\s\S]*?)<\/SkillSet>/g)].map(x => ({ a: attrsOf(x[1]), body: x[2] }));
      if (sets.length) body = (sets.find(x => x.a.id === sa.activeSkillSet) || sets[0]).body;
      for (const gm of body.matchAll(/<Skill\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Skill>)/g)) {
        const a = attrsOf(gm[1]);
        const gems = [...(gm[2] || '').matchAll(/<Gem\b([^>]*)\/?>/g)].map(x => {
          const g = attrsOf(x[1]);
          let skillId = g.skillId;
          if (!skillId || !G.skills[skillId]) { const byName = G.gems[g.nameSpec] || G.gems[(g.nameSpec || '') + ' Support']; if (byName) skillId = byName.id; }
          if (g.skillMinionItemSet) guardianSet = guardianSet || g.skillMinionItemSet;
          const gem = { name: g.nameSpec || '', skillId, level: Number(g.level) || 20, quality: Number(g.quality) || 0, enabled: g.enabled !== 'false' };
          if (g.skillMinion) gem.minion = g.skillMinion;
          return gem;
        });
        groups.push({ label: a.label || '', slot: a.slot || '', enabled: a.enabled !== 'false', mainActive: Number(a.mainActiveSkill) || 1, source: a.source || '', gems });
      }
    }
    // Animate Guardian's gear: the item set its gem points at
    const guardian = {};
    if (guardianSet && itemsTag) {
      const set = [...itemsTag[2].matchAll(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/g)].find(x => attrsOf(x[1]).id === guardianSet);
      if (set) for (const sm of set[2].matchAll(/<Slot\b([^>]*)\/>/g)) {
        const a = attrsOf(sm[1]);
        if (a.itemId && a.itemId !== '0' && GUARDIAN_SLOTS.includes(a.name) && items[a.itemId]) guardian[a.name] = items[a.itemId];
      }
    }
    // regular jewels in tree sockets of the active tree (cluster jewels are
    // handled by the tree itself)
    const sockets = {};
    const treeTag = xml.match(/<Tree\b([^>]*)>/);
    const activeSpec = treeTag ? (Number(attrsOf(treeTag[1]).activeSpec) || 1) : 1;
    const specs = [...xml.matchAll(/<Spec\b[^>]*?(?:\/>|>([\s\S]*?)<\/Spec>)/g)];
    const spec = specs[Math.min(activeSpec, specs.length) - 1];
    for (const sm of ((spec && spec[1]) || '').matchAll(/<Socket\b([^>]*)\/>/g)) {
      const a = attrsOf(sm[1]);
      const text = a.itemId && a.itemId !== '0' && items[a.itemId];
      if (text && !/Cluster Jewel/.test(text)) sockets[a.nodeId] = text;
    }
    // tattoos (and other node overrides): node id -> { name, lines }
    const tattoos = {};
    for (const om of ((spec && spec[1]) || '').matchAll(/<Override\b([^>]*)>([\s\S]*?)<\/Override>/g)) {
      const a = attrsOf(om[1]);
      const lines = unXml(om[2]).split('\n').map(l => l.trim()).filter(Boolean);
      if (a.nodeId) tattoos[a.nodeId] = { name: a.dn || 'Tattoo', lines, raw: a };
    }
    // PoB's Configuration tab: "Are you stationary?", "Do you have Lifetap?",
    // "Is the enemy ignited?", "# of nearby enemies"... as conditions and
    // multipliers
    const pobConfig = { conditions: {}, enemyConditions: {}, multipliers: {}, raw: [] };
    const cfgTag = xml.match(/<Config\b([^>]*)>([\s\S]*?)<\/Config>/);
    if (cfgTag) {
      const cs = [...cfgTag[2].matchAll(/<ConfigSet\b([^>]*)>([\s\S]*?)<\/ConfigSet>/g)];
      const act = attrsOf(cfgTag[1]).activeConfigSet;
      const body = cs.length ? (cs.find(x => attrsOf(x[1]).id === act) || cs[0])[2] : cfgTag[2];
      for (const im of body.matchAll(/<Input\b([^>]*)\/>/g)) {
        const a = attrsOf(im[1]);
        if (a.name) pobConfig.raw.push(a);
        const on = a.boolean === 'true' || (a.number !== undefined && Number(a.number) > 0);
        const num = Number(a.number);
        let m;
        if ((m = /^conditionEnemy(\w+)$/.exec(a.name || '')) && on) pobConfig.enemyConditions[m[1]] = true;
        else if ((m = /^condition(\w+)$/.exec(a.name || '')) && on) pobConfig.conditions[m[1]] = true;
        else if ((m = /^buff(\w+)$/.exec(a.name || '')) && on) pobConfig.conditions[m[1]] = true;
        else if ((m = /^multiplier(\w+)$/.exec(a.name || '')) && num > 0) pobConfig.multipliers[m[1]] = num;
        else if (/^pantheon(Major|Minor)God$/.test(a.name || '') && a.string && a.string !== 'None') (pobConfig.pantheon = pobConfig.pantheon || []).push(a.string);
      }
    }
    return { level: Number(build.level) || 90, className: build.className || '', ascendClassName: build.ascendClassName || '',
      mainSocketGroup: Number(build.mainSocketGroup) || 1, items, slots, groups, sockets, guardian, pobConfig, tattoos };
  }

  // The active skills of a socket group (supports left out).
  const activeGems = group => (group.gems || []).filter(g => g.enabled !== false && G.skills[g.skillId] && !G.skills[g.skillId].sup);
  const supportGems = group => (group.gems || []).filter(g => g.enabled !== false && G.skills[g.skillId] && G.skills[g.skillId].sup);

  // PoB unique text (with "Variant:" lines and {variant:n} tags, from
  // data/uniques.js) -> item text for one variant, every range at its top
  // roll. Returns { text, variants: [names], variant }.
  function uniqueText(name, raw, variant, rarity = 'UNIQUE') {
    const lines = raw.split('\n');
    const variants = lines.filter(l => /^Variant:/i.test(l)).map(l => l.replace(/^Variant:\s*/i, ''));
    const sel = lines.find(l => /^Selected Variant:\s*\d+/i.test(l));
    const v = variant || (sel ? Number(sel.match(/\d+/)[0]) : variants.length);
    const strip = l => l.replace(/^(\{[^}]*\})+/, '');
    const inV = l => { const vt = l.match(/^(?:\{[^}]*\})*?\{variant:([\d,]+)\}/); return !vt || !v || vt[1].split(',').map(Number).includes(v); };
    const top = t => t.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, a, b) => b);
    let base = null, implicitCount = null;
    const head = [], imp = [], exp = [];
    for (const l of lines) {
      if (/^(Variant|Selected Variant):/i.test(l)) continue;
      const im = l.match(/^Implicits:\s*(\d+)/i);
      if (im) { implicitCount = Number(im[1]); continue; }
      if (implicitCount === null) {
        if (G.bases[strip(l)]) { if (!base && inV(l)) base = strip(l); continue; }
        if (/^[A-Z][A-Za-z ]*:/.test(l) || /^(Shaper|Elder|Crusader|Hunter|Redeemer|Warlord|Synthesised|Fractured) Item$/i.test(l)) {
          if (/^(Radius|Limited to|Sockets):/i.test(l)) head.push(l);
          continue;
        }
      }
      if (implicitCount !== null && implicitCount > 0) { implicitCount--; if (inV(l)) { const t = top(strip(l)).trim(); if (t) imp.push(t); } continue; }
      if (!inV(l)) continue;
      const t = top(strip(l)).trim();
      if (t) exp.push(t);
    }
    const text = ['Rarity: ' + rarity, name, base || '', ...head, `Implicits: ${imp.length}`, ...imp, ...exp].join('\n');
    return { text, variants, variant: v };
  }

  const api = { uniqueText, parseLine, parseItem, calculate, readPobBuild, skillStats, activeGems, supportGems, SLOT_NAMES, GUARDIAN_SLOTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Calc = api;
})(typeof window !== 'undefined' ? window : globalThis);
