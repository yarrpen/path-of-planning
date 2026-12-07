// Reads Path of Building's generated Lua data files as data, without running
// them: a small parser for table literals and the assignments that fill
// them. Function bodies (PoB's per-skill callbacks) are skipped. Calls are
// limited to a few known constructors (mod, flag, skill, bit.bor...),
// supplied by the caller.
const fs = require('fs');

function tokenize(src) {
  const toks = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue; }
    if (c === '-' && src[i + 1] === '-') {
      const lm = src.slice(i + 2).match(/^\[(=*)\[/);
      if (lm) { const end = src.indexOf(']' + lm[1] + ']', i); i = end < 0 ? n : end + lm[1].length + 2; }
      else { const end = src.indexOf('\n', i); i = end < 0 ? n : end + 1; }
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < n && src[j] !== c) {
        if (src[j] === '\\') {
          const e = src[j + 1];
          const map = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'", '\n': '\n', a: '\x07', b: '\b', f: '\f', v: '\v' };
          if (map[e] !== undefined) { s += map[e]; j += 2; }
          else if (/\d/.test(e)) { const m = src.slice(j + 1).match(/^\d{1,3}/)[0]; s += String.fromCharCode(Number(m)); j += 1 + m.length; }
          else if (e === 'x') { s += String.fromCharCode(parseInt(src.substr(j + 2, 2), 16)); j += 4; }
          else { s += e; j += 2; }
        } else s += src[j++];
      }
      toks.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    if (c === '[') {
      const lm = src.slice(i).match(/^\[(=*)\[/);
      if (lm) {
        const close = ']' + lm[1] + ']';
        const end = src.indexOf(close, i + lm[0].length);
        let s = src.slice(i + lm[0].length, end);
        if (s[0] === '\n') s = s.slice(1);
        toks.push({ t: 'str', v: s });
        i = end + close.length;
        continue;
      }
    }
    const num = src.slice(i, i + 40).match(/^(0[xX][0-9a-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/);
    if (num) { toks.push({ t: 'num', v: Number(num[1]) }); i += num[1].length; continue; }
    const id = src.slice(i, i + 80).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (id) { toks.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
    const op = src.slice(i, i + 3).match(/^(\.\.\.|\.\.|==|~=|<=|>=|[{}()\[\]=,;.+\-*\/%^#<>:])/);
    if (op) { toks.push({ t: 'op', v: op[1] }); i += op[1].length; continue; }
    throw new Error('Unexpected character ' + JSON.stringify(c) + ' at ' + i);
  }
  toks.push({ t: 'eof' });
  return toks;
}

const KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while']);

// env: { globals: {name: value}, calls: {name: fn} }. Returns the value of
// the top-level return (if any); assignments update env.globals.
function parse(src, env) {
  const toks = tokenize(src);
  let p = 0;
  const peek = (o = 0) => toks[p + o];
  const is = (t, v) => toks[p].t === t && (v === undefined || toks[p].v === v);
  const take = (t, v) => { if (!is(t, v)) throw new Error(`Expected ${v || t} near token ${p}: ${JSON.stringify(toks[p])}`); return toks[p++]; };
  const scope = [Object.create(null)];
  const lookup = name => {
    for (let s = scope.length - 1; s >= 0; s--) if (name in scope[s]) return scope[s][name];
    return env.globals[name];
  };

  // skips a function body: from after "function" through its matching "end"
  function skipFunction() {
    let depth = 1;
    while (depth > 0) {
      const t = toks[p++];
      if (t.t === 'eof') throw new Error('Unterminated function');
      if (t.t !== 'id') continue;
      if (t.v === 'function' || t.v === 'if' || t.v === 'do' || t.v === 'repeat') depth++;
      // "while/for ... do" open with their "do"
      else if (t.v === 'end' || t.v === 'until') depth--;
    }
    return null;
  }

  function primary() {
    const t = toks[p];
    if (t.t === 'num') { p++; return t.v; }
    if (t.t === 'str') { p++; return t.v; }
    if (t.t === 'op' && t.v === '{') return table();
    if (t.t === 'op' && t.v === '(') { p++; const v = expr(); take('op', ')'); return suffix(v, null); }
    if (t.t === 'id') {
      if (t.v === 'nil') { p++; return null; }
      if (t.v === 'true') { p++; return true; }
      if (t.v === 'false') { p++; return false; }
      if (t.v === 'function') { p++; take('op', '('); while (!is('op', ')')) p++; p++; skipFunction(); return { __fn: true }; }
      p++;
      return suffix(lookup(t.v), t.v);
    }
    throw new Error('Unexpected token ' + JSON.stringify(t) + ' at ' + p);
  }
  // name chains: a.b, a["b"], calls f(...)
  function suffix(v, name) {
    for (;;) {
      if (is('op', '.')) { p++; const k = take('id').v; name = name ? name + '.' + k : null; v = v == null ? undefined : v[k]; continue; }
      if (is('op', '[')) { p++; const k = expr(); take('op', ']'); name = null; v = v == null ? undefined : v[k]; continue; }
      if (is('op', '(') || is('str') || is('op', '{')) {
        let args = [];
        if (is('op', '(')) {
          p++;
          while (!is('op', ')')) { args.push(expr()); if (is('op', ',')) p++; }
          p++;
        } else args = [primary()];
        const fn = name && env.calls[name];
        if (!fn) throw new Error('Call to unknown function ' + name);
        v = fn(...args);
        name = null;
        continue;
      }
      return v;
    }
  }
  function unary() {
    if (is('op', '-')) { p++; return -unary(); }
    if (is('id', 'not')) { p++; return !unary(); }
    if (is('op', '#')) { p++; const v = unary(); return Array.isArray(v) ? v.length : 0; }
    return primary();
  }
  const PREC = { or: 1, and: 2, '<': 3, '>': 3, '<=': 3, '>=': 3, '~=': 3, '==': 3, '..': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8 };
  function expr(minPrec = 1) {
    let left = unary();
    for (;;) {
      const t = toks[p];
      const op = (t.t === 'op' || (t.t === 'id' && (t.v === 'and' || t.v === 'or'))) ? t.v : null;
      const pr = op && PREC[op];
      if (!pr || pr < minPrec) return left;
      p++;
      const right = expr(op === '^' || op === '..' ? pr : pr + 1);
      switch (op) {
        case 'or': left = left || right; break;
        case 'and': left = left && right; break;
        case '+': left = left + right; break;
        case '-': left = left - right; break;
        case '*': left = left * right; break;
        case '/': left = left / right; break;
        case '%': left = left % right; break;
        case '^': left = Math.pow(left, right); break;
        case '..': left = String(left) + String(right); break;
        case '==': left = left === right; break;
        case '~=': left = left !== right; break;
        case '<': left = left < right; break;
        case '>': left = left > right; break;
        case '<=': left = left <= right; break;
        case '>=': left = left >= right; break;
      }
    }
  }
  // Tables: arrays when only positional fields, else objects (positional
  // fields stored under 1, 2, ...).
  function table() {
    take('op', '{');
    const arr = [];
    const obj = {};
    let keyed = false;
    while (!is('op', '}')) {
      if (is('op', '[')) {
        p++; const k = expr(); take('op', ']'); take('op', '='); const v = expr();
        obj[k] = v; keyed = true;
      } else if (is('id') && !KEYWORDS.has(toks[p].v) && peek(1).t === 'op' && peek(1).v === '=') {
        const k = toks[p].v; p += 2; obj[k] = expr(); keyed = true;
      } else arr.push(expr());
      if (is('op', ',') || is('op', ';')) p++;
    }
    p++;
    if (!keyed) return arr.length ? arr : {};   // {} may be filled in later (ModFlag = { } ...)
    arr.forEach((v, i) => { obj[i + 1] = v; });
    // {[1]=a, [2]=b} is a list too
    const keys = Object.keys(obj);
    if (keys.every((k, i) => k === String(i + 1))) return keys.map(k => obj[k]);
    return obj;
  }
  // assignment target: returns [container, key]
  function assign(name, value) {
    for (let s = scope.length - 1; s >= 0; s--) if (name in scope[s]) { scope[s][name] = value; return; }
    env.globals[name] = value;
  }
  function statements(stopAtEnd) {
    for (;;) {
      if (is('eof')) return undefined;
      if (stopAtEnd && is('id', 'end')) { p++; return undefined; }
      if (is('op', ';')) { p++; continue; }
      if (is('id', 'return')) {
        p++;
        if (is('id', 'function')) {
          // return function(a, b) ... end: run the body with the params bound
          // to the values the caller passes in env.args
          p++; take('op', '(');
          const params = [];
          while (!is('op', ')')) { if (is('id')) params.push(toks[p].v); p++; }
          p++;
          const s = Object.create(null);
          params.forEach((name, i) => { s[name] = (env.args || [])[i]; });
          scope.push(s);
          const r = statements(true);
          scope.pop();
          return r;
        }
        const v = expr();
        return v;
      }
      if (is('id', 'local')) {
        p++;
        if (is('id', 'function')) { p++; take('id'); take('op', '('); while (!is('op', ')')) p++; p++; skipFunction(); continue; }
        const names = [take('id').v];
        while (is('op', ',')) { p++; names.push(take('id').v); }
        let vals = [];
        if (is('op', '=')) { p++; vals.push(expr()); while (is('op', ',')) { p++; vals.push(expr()); } }
        names.forEach((nm, i) => { scope[scope.length - 1][nm] = vals[i] === undefined ? null : vals[i]; });
        continue;
      }
      if (is('id', 'function')) {
        p++; take('id'); while (is('op', '.') || is('op', ':')) { p++; take('id'); }
        take('op', '('); while (!is('op', ')')) p++; p++; skipFunction(); continue;
      }
      // (function() ... end)()  -- ModCache wraps its body like this
      if (is('op', '(') && peek(1).t === 'id' && peek(1).v === 'function') {
        p += 2; take('op', '('); while (!is('op', ')')) p++; p++;
        const r = statements(true);
        take('op', ')'); take('op', '('); take('op', ')');
        if (r !== undefined) return r;
        continue;
      }
      if (is('id', 'for') || is('id', 'while') || is('id', 'if')) {
        // loops / conditionals at top level: skip the block
        p++; skipFunction(); continue;
      }
      // assignment or call statement
      const name = take('id').v;
      let target = null, key = name, container = null;
      const path = [];
      while (is('op', '.') || is('op', '[')) {
        if (is('op', '.')) { p++; path.push(take('id').v); }
        else { p++; path.push(expr()); take('op', ']'); }
      }
      if (is('op', '=')) {
        p++;
        const v = expr();
        if (!path.length) assign(name, v);
        else {
          container = lookup(name);
          for (let i = 0; i < path.length - 1; i++) container = container[path[i]];
          key = path[path.length - 1];
          if (container) container[key] = v;
        }
        continue;
      }
      if (is('op', '(') || is('str') || is('op', '{')) {
        let fnName = [name, ...path].join('.');
        p--; // let suffix handle the call
        toks[p] = { t: 'id', v: '__call' };
        env.calls.__call = env.calls[fnName];
        if (!env.calls.__call) {
          // unknown call statement: skip its argument list
          p++;
          if (is('op', '(')) { let d = 0; do { if (is('op', '(')) d++; else if (is('op', ')')) d--; p++; } while (d > 0); }
          else p++;
          continue;
        }
        primary();
        continue;
      }
      throw new Error('Unexpected statement near ' + name + ' at token ' + p);
    }
  }
  return statements(false);
}

function parseFile(file, env) { return parse(fs.readFileSync(file, 'utf8'), env); }
module.exports = { tokenize, parse, parseFile };
