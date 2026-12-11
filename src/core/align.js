// Finds where the tree sits on a screenshot of the game: the scale (screen
// pixels per tree unit) and the offset, so the path overlay can snap onto it.
//
// It compares the structure of the tree (its connecting lines and node
// rings) with the edges in the screenshot:
// 1. the screenshot becomes an edge map (how sharply brightness changes);
// 2. for each candidate zoom, the known tree is drawn as a line sketch and
//    slid over the edge map with an FFT cross-correlation, which scores every
//    offset at once and gives the best few;
// 3. the best candidates are refined pixel by pixel, and the winner must
//    stand far above chance (else the result is "not found").
// It only looks at the one image it is given.
(function (global) {
  'use strict';

  // ---------- FFT (radix 2, in place) ----------
  function fft1(re, im, n, inverse) {
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (inverse ? 2 : -2) * Math.PI / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half;
          const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }
  function fft2(re, im, n, inverse) {
    const rr = new Float64Array(n), ri = new Float64Array(n);
    for (let y = 0; y < n; y++) {
      const o = y * n;
      for (let x = 0; x < n; x++) { rr[x] = re[o + x]; ri[x] = im[o + x]; }
      fft1(rr, ri, n, inverse);
      for (let x = 0; x < n; x++) { re[o + x] = rr[x]; im[o + x] = ri[x]; }
    }
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) { rr[y] = re[y * n + x]; ri[y] = im[y * n + x]; }
      fft1(rr, ri, n, inverse);
      for (let y = 0; y < n; y++) { re[y * n + x] = rr[y]; im[y * n + x] = ri[y]; }
    }
  }

  // ---------- image helpers ----------
  // RGBA (or BGRA) bytes -> grey, shrunk by an integer factor.
  function toGray(rgba, w, h, shrink) {
    const W = Math.floor(w / shrink), H = Math.floor(h / shrink);
    const out = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let s = 0;
      for (let dy = 0; dy < shrink; dy++) for (let dx = 0; dx < shrink; dx++) {
        const p = ((y * shrink + dy) * w + x * shrink + dx) * 4;
        s += rgba[p] + rgba[p + 1] + rgba[p + 2];
      }
      out[y * W + x] = s / (3 * shrink * shrink);
    }
    return { data: out, w: W, h: H };
  }
  // Sobel gradient magnitude, clipped at a high percentile and scaled to 0..1.
  function edges(img) {
    const { data, w, h } = img;
    const out = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = data[i - w + 1] + 2 * data[i + 1] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - 1] - data[i + w - 1];
      const gy = data[i + w - 1] + 2 * data[i + w] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - w] - data[i - w + 1];
      out[i] = Math.sqrt(gx * gx + gy * gy);
    }
    const sample = [];
    for (let i = 0; i < out.length; i += 97) sample.push(out[i]);
    sample.sort((a, b) => a - b);
    const hi = sample[Math.floor(sample.length * 0.985)] || 1;
    for (let i = 0; i < out.length; i++) out[i] = Math.min(1, out[i] / hi);
    return { data: out, w, h };
  }
  function boxBlur(img, r) {
    if (r < 1) return img;
    const { data, w, h } = img;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    const n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = -r; x <= r; x++) s += data[y * w + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = s / n;
        s += data[y * w + Math.min(w - 1, x + r + 1)] - data[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = s / n;
        s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return { data: out, w, h };
  }
  function shrinkImg(img, k) {
    if (k === 1) return img;
    const W = Math.floor(img.w / k), H = Math.floor(img.h / k);
    const out = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let s = 0;
      for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) s += img.data[(y * k + dy) * img.w + x * k + dx];
      out[y * W + x] = s / (k * k);
    }
    return { data: out, w: W, h: H };
  }

  // ---------- the tree as a sketch ----------
  function treeModel(data) {
    const segs = [];   // [x1, y1, x2, y2] in tree units (arcs as short chords)
    let arcs = null;
    if (data.edgeArcs) {
      arcs = new Map();
      data.edges.forEach(([a, b], k) => { const c = data.edgeArcs[k]; if (c) arcs.set(Math.min(a, b) * 100000 + Math.max(a, b), c); });
    }
    for (const [a, b, gate] of data.edges) {
      if (gate) continue;
      const A = data.nodes[a], B = data.nodes[b];
      if (A.type === 'mastery' || B.type === 'mastery' || A.type === 'label' || B.type === 'label') continue;
      if (A.asc !== undefined || B.asc !== undefined) continue;
      // PoE2 data lists each curved edge's arc centre; PoE1 arcs follow the orbit
      const c = arcs && arcs.get(Math.min(a, b) * 100000 + Math.max(a, b));
      if (c || (A.g === B.g && A.o === B.o && A.o > 0)) {
        const g = c ? { x: c[0], y: c[1] } : data.groups[A.g];
        const r = c ? Math.hypot(A.x - c[0], A.y - c[1]) : data.radii[A.o];
        const a1 = Math.atan2(A.y - g.y, A.x - g.x);
        let d = Math.atan2(B.y - g.y, B.x - g.x) - a1;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        const steps = Math.max(2, Math.ceil(Math.abs(d) * r / 60));
        let px = A.x, py = A.y;
        for (let k = 1; k <= steps; k++) {
          const t = a1 + d * k / steps;
          const nx = g.x + r * Math.cos(t), ny = g.y + r * Math.sin(t);
          segs.push([px, py, nx, ny]); px = nx; py = ny;
        }
      } else segs.push([A.x, A.y, B.x, B.y]);
    }
    const RING = { normal: 26, notable: 38, keystone: 54, jewel: 38, gateway: 50, start: 60, mastery: 0, label: 0 };
    // ascendancy nodes are left out: the planner draws them on a ring round
    // the tree, while the game shows them in a separate panel
    const rings = data.nodes.filter(n => RING[n.type] && n.asc === undefined).map(n => [n.x, n.y, RING[n.type]]);
    // points along the sketch for the fine search
    const samples = [];
    for (const [x1, y1, x2, y2] of segs) {
      const len = Math.hypot(x2 - x1, y2 - y1);
      const k = Math.max(1, Math.round(len / 40));
      for (let i = 0; i < k; i++) samples.push(x1 + (x2 - x1) * (i + 0.5) / k, y1 + (y2 - y1) * (i + 0.5) / k);
    }
    for (const [x, y, r] of rings) for (let i = 0; i < 8; i++) {
      const t = i * Math.PI / 4;
      samples.push(x + r * Math.cos(t), y + r * Math.sin(t));
    }
    const [x0, y0, x1, y1] = data.bounds;
    return { segs, rings, samples: Float32Array.from(samples), x0: x0 - 300, y0: y0 - 300, x1: x1 + 300, y1: y1 + 300 };
  }

  // Draws the sketch at `scale` px per tree unit into an n*n grid placed at
  // (ox, oy); returns Float32Array values 0..1.
  function renderSketch(model, scale, n, ox, oy, makeCanvas) {
    const c = makeCanvas(n, n);
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, n, n);
    g.strokeStyle = '#fff';
    g.lineWidth = Math.max(1, 14 * scale);
    g.beginPath();
    for (const [x1, y1, x2, y2] of model.segs) {
      g.moveTo((x1 - model.x0) * scale + ox, (y1 - model.y0) * scale + oy);
      g.lineTo((x2 - model.x0) * scale + ox, (y2 - model.y0) * scale + oy);
    }
    g.stroke();
    g.lineWidth = Math.max(1, 8 * scale);
    for (const [x, y, r] of model.rings) {
      const rr = r * scale;
      if (rr < 0.8) continue;
      g.beginPath();
      g.arc((x - model.x0) * scale + ox, (y - model.y0) * scale + oy, rr, 0, Math.PI * 2);
      g.stroke();
    }
    const px = g.getImageData(0, 0, n, n).data;
    const out = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) out[i] = px[i * 4] / 255;
    return out;
  }

  // ---------- search ----------
  const FFT_N = 512;

  function zeroMean(arr) {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    const m = s / arr.length;
    for (let i = 0; i < arr.length; i++) arr[i] -= m;
    return arr;
  }

  // Coarse search at one scale: returns the best offsets (tx, ty) in working
  // pixels with a peak-to-noise score.
  function coarse(model, edge, s, cache, makeCanvas) {
    const treeW = (model.x1 - model.x0) * s, treeH = (model.y1 - model.y0) * s;
    const n = FFT_N;
    const k = Math.max(1, Math.ceil(Math.max(treeW + edge.w, treeH + edge.h) / (n - 4)));
    // screenshot edges at this shrink, zero-mean, transformed once per k
    const key = n + ':' + k;
    if (!cache[key]) {
      const small = boxBlur(shrinkImg(edge, k), 1);
      const re = new Float64Array(n * n), im = new Float64Array(n * n);
      const vals = zeroMean(Float32Array.from(small.data));
      for (let y = 0; y < small.h; y++) for (let x = 0; x < small.w; x++) re[y * n + x] = vals[y * small.w + x];
      fft2(re, im, n, false);
      cache[key] = { re, im, w: small.w, h: small.h };
    }
    const E = cache[key];
    const sketch = renderSketch(model, s / k, n, 0, 0, makeCanvas);
    // blur the sketch a little to tolerate small errors
    const blurred = boxBlur({ data: sketch, w: n, h: n }, 1).data;
    const tre = new Float64Array(n * n), tim = new Float64Array(n * n);
    const tw = Math.min(n, Math.ceil(treeW / k) + 2), th = Math.min(n, Math.ceil(treeH / k) + 2);
    let mean = 0;
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) mean += blurred[y * n + x];
    mean /= tw * th;
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) tre[y * n + x] = blurred[y * n + x] - mean;
    fft2(tre, tim, n, false);
    // correlation: conj(E) * T
    for (let i = 0; i < n * n; i++) {
      const ar = E.re[i], ai = -E.im[i];
      const r = ar * tre[i] - ai * tim[i], im = ar * tim[i] + ai * tre[i];
      tre[i] = r; tim[i] = im;
    }
    fft2(tre, tim, n, true);
    // tre[d] = sum_p E(p) T(p + d); valid d: the screen lies over the tree
    let sum = 0, sum2 = 0, cnt = 0;
    const peaks = [];
    for (let dy = -E.h + 1; dy < th; dy++) for (let dx = -E.w + 1; dx < tw; dx++) {
      // the screen and the tree must overlap by at least half of the smaller one
      const ox = Math.min(tw, dx + E.w) - Math.max(0, dx), oy = Math.min(th, dy + E.h) - Math.max(0, dy);
      if (ox < Math.min(E.w, tw) * 0.5 || oy < Math.min(E.h, th) * 0.5) continue;
      const v = tre[((dy + n) % n) * n + ((dx + n) % n)];
      sum += v; sum2 += v * v; cnt++;
      peaks.push(v, dx, dy);
    }
    if (!cnt) return [];
    const m = sum / cnt, sd = Math.sqrt(Math.max(1e-12, sum2 / cnt - m * m));
    // best 3 peaks, kept apart
    const best = [];
    for (let i = 0; i < peaks.length; i += 3) {
      const z = (peaks[i] - m) / sd;
      if (best.length < 3 || z > best[best.length - 1].z) {
        const dx = peaks[i + 1], dy = peaks[i + 2];
        const near = best.findIndex(b => Math.abs(b.dx - dx) < 4 && Math.abs(b.dy - dy) < 4);
        if (near >= 0) { if (z > best[near].z) best[near] = { z, dx, dy }; else continue; }
        else best.push({ z, dx, dy });
        best.sort((a, b) => b.z - a.z);
        if (best.length > 3) best.pop();
      }
    }
    // screen pixel p (working px) = (tree px)*k - d*k  ->  tx = -dx*k - x0*s
    return best.map(b => ({ z: b.z, s, tx: -b.dx * k - model.x0 * s, ty: -b.dy * k - model.y0 * s }));
  }

  // Fine score: mean edge strength under the sketch's sample points, compared
  // with the image's average.
  function fineScore(model, fine, s, tx, ty) {
    const pts = model.samples;
    const { data, w, h } = fine;
    let sum = 0, cnt = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const x = Math.round(pts[i] * s + tx), y = Math.round(pts[i + 1] * s + ty);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      sum += data[y * w + x]; cnt++;
    }
    return cnt < 150 ? -1 : sum / cnt - fine.mean;
  }

  // Hill-climbs the offset at a fixed zoom.
  function climb(model, fine, s, tx, ty, step) {
    let best = fineScore(model, fine, s, tx, ty);
    while (step >= 1) {
      let moved = false;
      for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const v = fineScore(model, fine, s, tx + dx, ty + dy);
        if (v > best) { best = v; tx += dx; ty += dy; moved = true; }
      }
      if (!moved) step = Math.floor(step / 2);
    }
    return { s, tx, ty, score: best };
  }
  // Tries zooms around the candidate (about the screen centre), climbing the
  // offset for each, then narrows in on the best zoom.
  function refine(model, fine, cand) {
    const cx = fine.w / 2, cy = fine.h / 2;
    const at = (base, f) => {
      const ns = base.s * f;
      return climb(model, fine, ns, cx - (cx - base.tx) * f, cy - (cy - base.ty) * f, 6);
    };
    let best = climb(model, fine, cand.s, cand.tx, cand.ty, 8);
    for (const span of [0.03, 0.008, 0.002]) {
      const centre = best;
      for (let i = -3; i <= 3; i++) {
        if (!i) continue;
        const r = at(centre, 1 + i * span);
        if (r.score > best.score) best = r;
      }
    }
    return best;
  }

  // How far the winner stands above chance: scores at random offsets.
  function confidence(model, fine, r) {
    const vals = [];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 120; i++) {
      const tx = r.tx + (rnd() - 0.5) * fine.w * 1.5, ty = r.ty + (rnd() - 0.5) * fine.h * 1.5;
      const v = fineScore(model, fine, r.s * (0.85 + rnd() * 0.3), tx, ty);
      if (v > -1) vals.push(v);
    }
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length) || 1e-6;
    return (r.score - m) / sd;
  }

  // Main entry. image: { data: RGBA bytes, width, height }. prior: last known
  // {scale, tx, ty} in image pixels, or null. Returns { ok, scale, tx, ty,
  // confidence, ms } in image pixels.
  function locate(data, image, opts = {}) {
    const t0 = Date.now();
    const makeCanvas = opts.makeCanvas || ((w, h) => new OffscreenCanvas(w, h));
    const model = opts.model || treeModel(data);
    const shrink = opts.shrink || (image.width > 2600 ? 2 : 1);   // working resolution
    const edge = edges(toGray(image.data, image.width, image.height, shrink));
    const fine = boxBlur(edge, 1);
    let m = 0;
    for (let i = 0; i < fine.data.length; i++) m += fine.data[i];
    fine.mean = m / fine.data.length;

    // candidate zooms, in working pixels per tree unit
    const scales = [];
    if (opts.prior && opts.prior.scale) {
      const base = opts.prior.scale / shrink;
      for (let f = 0.7; f <= 1.45; f *= 1.035) scales.push(base * f);
    } else {
      const lo = (opts.minScale || 0.03) / shrink, hi = (opts.maxScale || 0.9) / shrink;
      for (let s = lo; s <= hi; s *= 1.05) scales.push(s);
    }
    const cache = {};
    let cands = [];
    for (const s of scales) {
      for (const c of coarse(model, edge, s, cache, makeCanvas)) cands.push(c);
      if (opts.onProgress) opts.onProgress(cands.length);
    }
    cands.sort((a, b) => b.z - a.z);
    // the ten best, plus the best two of each zoom octave: on a big tree far
    // zoomed out, closer zooms can crowd the true placement out of the top ten
    const keep = new Set(cands.slice(0, 10)), perBand = {};
    for (const c of cands) {
      const band = Math.floor(Math.log2(c.s));
      if ((perBand[band] = (perBand[band] || 0) + 1) <= 2) keep.add(c);
    }
    cands = cands.filter(c => keep.has(c));
    const refined = cands.map(c => refine(model, fine, c)).sort((a, b) => b.score - a.score);
    const best = refined[0];
    if (!best || best.score <= 0) return { ok: false, reason: 'no candidates', ms: Date.now() - t0 };
    // a different placement scoring almost as well means the match is ambiguous
    const cx = fine.w / 2, cy = fine.h / 2;
    const centreOf = r => [(cx - r.tx) / r.s, (cy - r.ty) / r.s];
    const [bx, by] = centreOf(best);
    const rival = refined.find(r => {
      const [x, y] = centreOf(r);
      return Math.hypot(x - bx, y - by) * best.s > 40 || Math.abs(r.s / best.s - 1) > 0.05;
    });
    const unique = !rival || rival.score < best.score * 0.85;
    const conf = confidence(model, fine, best);
    const ok = unique && conf >= (opts.minConfidence || 7);
    return {
      ok, confidence: conf, unique, ms: Date.now() - t0,
      scale: best.s * shrink, tx: best.tx * shrink, ty: best.ty * shrink,
    };
  }

  // Quick check near a known placement (the drawing already follows the mouse,
  // so the game is usually within a few percent of zoom and some pixels).
  // Much faster than locate(): no global search. Returns the same shape.
  function track(data, image, opts = {}) {
    const t0 = Date.now();
    let model = opts.model || treeModel(data);
    const p = opts.prior;
    if (!p || !p.scale) return { ok: false, reason: 'no prior', ms: 0 };
    const shrink = opts.shrink || (image.width > 2600 ? 2 : 1);
    const edge = edges(toGray(image.data, image.width, image.height, shrink));
    // thick lines show up as two edges when zoomed in: blur in proportion
    const fine = boxBlur(edge, Math.max(1, Math.round(3.5 * p.scale / shrink)));
    let m = 0;
    for (let i = 0; i < fine.data.length; i++) m += fine.data[i];
    fine.mean = m / fine.data.length;
    // coarse pass on a blurrier copy widens the catch area
    const wide = boxBlur(edge, 4);
    let wm = 0;
    for (let i = 0; i < wide.data.length; i++) wm += wide.data[i];
    wide.mean = wm / wide.data.length;
    const cx = fine.w / 2, cy = fine.h / 2;
    const base = { s: p.scale / shrink, tx: p.tx / shrink, ty: p.ty / shrink };
    // only the part of the tree that can be on screen (with a margin)
    const mx = fine.w * 0.3, my = fine.h * 0.3;
    const wx0 = (-mx - base.tx) / base.s, wx1 = (fine.w + mx - base.tx) / base.s;
    const wy0 = (-my - base.ty) / base.s, wy1 = (fine.h + my - base.ty) / base.s;
    // denser samples when zoomed in, so there are enough on screen
    const keep = [];
    const inside = (x, y) => x >= wx0 && x <= wx1 && y >= wy0 && y <= wy1;
    const step = Math.min(40, Math.max(6, 10 / base.s));
    for (const [x1, y1, x2, y2] of model.segs) {
      if (!inside(x1, y1) && !inside(x2, y2) && !inside((x1 + x2) / 2, (y1 + y2) / 2)) continue;
      const k = Math.max(1, Math.round(Math.hypot(x2 - x1, y2 - y1) / step));
      for (let i = 0; i < k; i++) {
        const x = x1 + (x2 - x1) * (i + 0.5) / k, y = y1 + (y2 - y1) * (i + 0.5) / k;
        if (inside(x, y)) keep.push(x, y);
      }
    }
    const ringPts = base.s > 0.3 ? 16 : 8;
    for (const [x, y, r] of model.rings) {
      if (!inside(x, y)) continue;
      for (let i = 0; i < ringPts; i++) { const a = i * 2 * Math.PI / ringPts; keep.push(x + r * Math.cos(a), y + r * Math.sin(a)); }
    }
    model = Object.assign({}, model, { samples: Float32Array.from(keep) });
    // the wide pass uses every third sample: it only has to get close
    const thin = [];
    for (let i = 0; i < keep.length; i += 6) thin.push(keep[i], keep[i + 1]);
    const coarseModel = Object.assign({}, model, { samples: Float32Array.from(thin) });
    const search = zooms => {
      let b = null;
      for (const f of zooms) {
        const s = base.s * f, tx = cx - (cx - base.tx) * f, ty = cy - (cy - base.ty) * f;
        for (const [ox, oy] of [[0, 0], [-40, 0], [40, 0], [0, -40], [0, 40]]) {
          const r = climb(coarseModel, wide, s, tx + ox, ty + oy, 16);
          if (!b || r.score > b.score) b = r;
        }
      }
      return b;
    };
    let best = search(opts.wide ? [1, 0.94, 1.06, 0.88, 1.13] : [1, 0.95, 1.05]);
    best = refine(model, fine, best);
    if (best.score <= 0) return { ok: false, reason: 'no match', ms: Date.now() - t0 };
    const conf = confidence(model, fine, best);
    return {
      ok: conf >= (opts.minConfidence || 8), confidence: conf, ms: Date.now() - t0,
      scale: best.s * shrink, tx: best.tx * shrink, ty: best.ty * shrink,
    };
  }

  const api = { locate, track, treeModel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.TreeAlign = api;
})(typeof window !== 'undefined' ? window : globalThis);
