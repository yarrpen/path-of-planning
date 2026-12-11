self.window = self;
importScripts('../games/poe1/data/passive.js', '../games/poe1/data/atlas.js', '../games/poe2/data/poe2.js', 'align.js');
const models = {};
// mode 'track': quick check near the drawing's current place (background
// correction). mode 'locate': full search (Ctrl+Shift+S), using the prior as a
// zoom hint first and searching every zoom if that fails.
self.onmessage = e => {
  const { id, kind, image, prior, mode, extra, alts } = e.data;
  try {
    const data = self.TREE_DATA[kind];
    const model = models[kind] = models[kind] || TreeAlign.treeModel(data);
    let res;
    if (mode === 'track') {
      // check where the drawing is now, and any other likely place (such as
      // "that drag didn't move the game's tree"); keep the best match
      res = { ok: false, ms: 0 };
      let ms = 0;
      for (const p of [prior, ...(alts || [])]) {
        if (!p) continue;
        const r = TreeAlign.track(data, image, { prior: p, model, minConfidence: 8 });
        ms += r.ms || 0;
        if (r.ok && (!res.ok || r.confidence > res.confidence)) res = r;
        else if (!res.ok && (r.confidence || 0) > (res.confidence || 0)) res = r;
      }
      res.ms = ms;
    }
    else {
      // quick tries first: where the drawing is, then any remembered lineup
      // (such as the fully zoomed-out view, which is always the same zoom)
      res = { ok: false, ms: 0 };
      let ms = 0;
      const tries = [[prior, 8], ...(extra || []).map(p => [p, 8])];
      for (const [p, minConfidence] of tries) {
        if (!p || res.ok) continue;
        // a remembered view is a strong hint, so a weaker match is accepted near it
        res = TreeAlign.track(data, image, { prior: p, model, wide: true, minConfidence });
        ms += res.ms || 0;
      }
      if (!res.ok && prior) { res = TreeAlign.locate(data, image, { prior, model }); ms += res.ms || 0; }
      let bestConf = res.confidence || 0;
      if (!res.ok) { res = TreeAlign.locate(data, image, { prior: null, model }); ms += res.ms || 0; }
      res.ms = ms;
      res.bestConfidence = Math.max(bestConf, res.confidence || 0);
    }
    self.postMessage({ id, res });
  } catch (err) {
    self.postMessage({ id, res: { ok: false, reason: String(err && err.message || err) } });
  }
};
