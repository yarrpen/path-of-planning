// Electron entry point: the planner window, plus the in-game overlay.
//
// The overlay has two see-through, always-on-top windows that the mouse clicks
// through: a full-screen layer that draws the planned path over the game's
// tree (lined up by hand), and a small step list. They only show the plan and
// listen to global hotkeys; they never read the game's memory or send input
// to the game.
//
// Snapping: on request (hotkey, or after you pan or zoom the tree) the app
// takes one screenshot with the overlay hidden and matches the tree's shape
// in it. Following: while the path is shown, a read-only mouse hook moves the
// drawing with your left-drags and re-snaps after drags and scrolls. The hook
// only observes; it never blocks, changes or sends input. Path of Exile has to run
// in Windowed Fullscreen (or Windowed) for any window to show on top of it.
const { app, BrowserWindow, Menu, shell, globalShortcut, ipcMain, screen, desktopCapturer, protocol, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
// the games and trees the planner knows (shared with the pages)
const Games = require('./src/core/games.js');
const KINDS = Object.keys(Games.TREES);
const perKind = v => Object.fromEntries(KINDS.map(k => [k, typeof v === 'function' ? v() : v]));

// The app was called "PoE Tree Planner" before: keep using its data folder
// (saved plan, overlay lineups, hotkeys) when it exists.
// Then briefly "Path of Pathing". Use whichever of the old folders exists.
try {
  for (const name of ['Path of Pathing', 'PoE Tree Planner']) {
    const oldData = path.join(app.getPath('appData'), name);
    if (fs.existsSync(path.join(app.getPath('appData'), 'Path of Planning'))) break;
    if (fs.existsSync(oldData)) { app.setPath('userData', oldData); break; }
  }
} catch (e) { /* first run */ }

// The path layer runs its screenshot matcher in a Web Worker, which pages
// loaded from file:// may not start; it is served from app:// instead.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
function serveApp() {
  const root = path.join(__dirname, 'src');
  protocol.handle('app', req => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root)) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

// Global hotkeys. The user can rebind them in the planner's Hotkey settings;
// the choice is saved with the overlay state.
const HOTKEY_INFO = [
  ['toggle', 'Show / hide the overlay'],
  ['snap', 'Snap the path onto the game (screenshot)'],
  ['align', 'Line the path up by hand'],
  ['next', 'Mark the next step done'],
  ['back', 'Undo the last step'],
  ['tree', 'Switch passive / atlas (in the planner\'s game)'],
  ['move', 'Move the step list (and click steps)'],
];
const DEFAULT_HOTKEYS = {
  toggle: 'CommandOrControl+Shift+O',
  next: 'CommandOrControl+Shift+N',
  back: 'CommandOrControl+Shift+B',
  tree: 'CommandOrControl+Shift+T',
  move: 'CommandOrControl+Shift+M',
  align: 'CommandOrControl+Shift+A',
  snap: 'CommandOrControl+Shift+S',
};
let HOTKEYS = { ...DEFAULT_HOTKEYS };
let hotkeyFailed = [];

let plannerWin = null;
let overlayWin = null;   // step list
let treeWin = null;      // path drawn over the game's tree
let moveMode = false;
let alignMode = false;
let shown = false;

// ---------- overlay state, kept between runs ----------
const statePath = () => path.join(app.getPath('userData'), 'overlay.json');
let ov = {
  kind: 'passive', bounds: null, taken: perKind(() => []), nodes: perKind(() => []), plans: perKind(null),
  modes: { list: true, tree: true, follow: true, correct: true, exclude: true, autotick: true }, align: perKind(null),
};
function loadState() {
  try {
    const saved = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    ov = Object.assign(ov, saved, {
      modes: Object.assign({}, ov.modes, saved.modes), align: Object.assign({}, ov.align, saved.align),
      nodes: Object.assign(perKind(() => []), saved.nodes), taken: Object.assign(perKind(() => []), saved.taken),
      plans: Object.assign(perKind(null), saved.plans),
    });
    if (!KINDS.includes(ov.kind)) ov.kind = 'passive';
    ov.zoomInfo = {};   // zoom calibration was removed; old values must not switch snapping off
    if (saved.hotkeys) for (const k of Object.keys(DEFAULT_HOTKEYS)) if (typeof saved.hotkeys[k] === 'string') HOTKEYS[k] = saved.hotkeys[k];
  } catch (e) { /* first run */ }
}
function saveState() {
  ov.hotkeys = HOTKEYS;
  try { fs.writeFileSync(statePath(), JSON.stringify(ov)); } catch (e) { /* ignore */ }
}

// The overlay follows the game mode picked in the planner (PoE 1 or PoE 2):
// it shows that game's trees only. Trees a game has that the planner can't
// plan yet (the PoE 2 atlas) are named so the overlay can say so.
const gameOf = kind => Games.gameOf(kind);
const treesOf = game => Games.GAMES[game].trees.filter(k => KINDS.includes(k));
function treeLabel(kind) {
  const t = Games.TREES[kind], g = Games.GAMES[t.game];
  return `${g.short} ${t.label.replace(/ tree$/, '').toLowerCase()} tree`;
}
let notice = '', noticeTimer = null;
function flashNotice(text) {
  notice = text; clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice = ''; pushUpdate(); }, 5000);
  pushUpdate();
}
function overlayPayload() {
  const game = gameOf(ov.kind);
  return {
    kind: ov.kind, game, label: treeLabel(ov.kind), gameName: Games.GAMES[game].short, notice,
    trees: treesOf(game).map(k => ({ kind: k, label: Games.TREES[k].label })), pending: Games.GAMES[game].pending || {}, plan: ov.plans[ov.kind], taken: ov.taken[ov.kind] || [], nodes: ov.nodes[ov.kind] || [], moveMode, alignMode,
    align: ov.align[ov.kind], hotkeys: HOTKEYS, hotkeyInfo: HOTKEY_INFO, follow: !!ov.modes.follow, hookOk: hook.ok,
  };
}
const status = () => ({ visible: shown, kind: ov.kind, taken: ov.taken, modes: ov.modes, hotkeys: HOTKEYS, hotkeyInfo: HOTKEY_INFO, defaultHotkeys: DEFAULT_HOTKEYS, hotkeyFailed, zoomInfo: ov.zoomInfo || {}, excludeSupported, hookOk: hook.ok });
function pushUpdate() {
  const payload = overlayPayload();
  for (const w of [overlayWin, treeWin]) if (w && !w.isDestroyed()) w.webContents.send('overlay:update', payload);
  if (plannerWin && !plannerWin.isDestroyed()) plannerWin.webContents.send('overlay:status', status());
}

// ---------- windows ----------
function createPlanner() {
  plannerWin = new BrowserWindow({
    width: 1500, height: 950, minWidth: 900, minHeight: 600,
    backgroundColor: '#0c0e13', title: 'Path of Planning',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
  });
  plannerWin.loadFile(path.join(__dirname, 'src', 'index.html'));
  plannerWin.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  plannerWin.on('closed', () => { plannerWin = null; app.quit(); });
}

function createOverlay() {
  const area = screen.getPrimaryDisplay().workArea;
  const b = ov.bounds || { width: 360, height: 420, x: area.x + area.width - 380, y: area.y + 120 };
  overlayWin = new BrowserWindow({
    ...b,
    frame: false, transparent: true, resizable: true, movable: true, hasShadow: false,
    skipTaskbar: true, focusable: false, show: false, alwaysOnTop: true, fullscreenable: false,
    minWidth: 240, minHeight: 160,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
  });
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setIgnoreMouseEvents(true);
  excludeFromCapture(overlayWin);
  overlayWin.loadFile(path.join(__dirname, 'src', 'overlay.html'));
  overlayWin.webContents.on('did-finish-load', pushUpdate);
  const remember = () => { if (overlayWin && !overlayWin.isDestroyed()) { ov.bounds = overlayWin.getBounds(); saveState(); } };
  overlayWin.on('moved', remember);
  overlayWin.on('resized', remember);
}

// Screenshots for snapping must not contain our own drawing. On Windows 10
// 2004+ the overlay windows are left out of screen captures
// (WDA_EXCLUDEFROMCAPTURE): nothing to hide, no flicker. That is how the build
// where snapping worked best did it. Elsewhere (or if turned off in the
// planner) the pages blank themselves for a moment instead.
const os = require('os');
const winBuild = process.platform === 'win32' ? Number((os.release().split('.')[2]) || 0) : 0;
const excludeSupported = winBuild >= 19041;
const canExcludeNow = () => excludeSupported && ov.modes.exclude !== false;
function excludeFromCapture(win) {
  if (!excludeSupported || !win || win.isDestroyed()) return;
  try { win.setContentProtection(ov.modes.exclude !== false); } catch (e) { /* ignore */ }
}

// Full-screen layer over the primary display for the path drawing.
function createTreeLayer() {
  const b = screen.getPrimaryDisplay().bounds;
  treeWin = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    frame: false, transparent: true, resizable: false, movable: false, hasShadow: false,
    skipTaskbar: true, focusable: false, show: false, alwaysOnTop: true, fullscreenable: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
  });
  treeWin.setAlwaysOnTop(true, 'screen-saver');
  treeWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  treeWin.setIgnoreMouseEvents(true);
  excludeFromCapture(treeWin);
  treeWin.loadURL('app://planner/overlay-tree.html');
  treeWin.webContents.on('console-message', (e, level, message) => {
    const lv = typeof level === 'number' ? level : (e && e.level);
    const msg = message || (e && e.message) || '';
    if (lv === 2 || lv === 3 || lv === 'warning' || lv === 'error' || /^\[overlay\]/.test(msg)) logLine(msg);
  });
  treeWin.webContents.on('render-process-gone', (_e, d) => logLine('path layer crashed: ' + (d && d.reason)));
  treeWin.webContents.on('did-finish-load', pushUpdate);
}

function applyVisibility() {
  if (!overlayWin || overlayWin.isDestroyed()) createOverlay();
  if (!treeWin || treeWin.isDestroyed()) createTreeLayer();
  const listOn = shown && ov.modes.list;
  const treeOn = shown && (ov.modes.tree || alignMode);
  if (listOn) { overlayWin.showInactive(); overlayWin.setAlwaysOnTop(true, 'screen-saver'); } else overlayWin.hide();
  if (treeOn) { treeWin.showInactive(); treeWin.setAlwaysOnTop(true, 'screen-saver'); } else treeWin.hide();
  // clicks always go to the game unless you're lining up or moving the list
  treeWin.setIgnoreMouseEvents(!alignMode);
  overlayWin.setIgnoreMouseEvents(!moveMode);
  if (!listOn && moveMode) setMoveMode(false);
}
function toggleOverlay(show) {
  shown = show !== undefined ? show : !shown;
  if (!shown) setAlignMode(false);
  applyVisibility();
  pushUpdate();
}

// Align mode: the path layer takes the mouse and keyboard so it can be
// dragged and scaled until it sits on the game's tree. Otherwise every click
// goes to the game.
function setAlignMode(on) {
  alignMode = on;
  if (on) shown = true;
  applyVisibility();
  if (treeWin && !treeWin.isDestroyed()) {
    treeWin.setIgnoreMouseEvents(!on);
    treeWin.setFocusable(on);
    if (on) { treeWin.show(); treeWin.focus(); }
    else if (treeWin.isVisible()) {
      // hand keyboard focus back to the game: hiding the focused window lets
      // Windows activate the one underneath, then the layer comes back inactive
      treeWin.blur(); treeWin.hide(); if (shown && (ov.modes.tree || alignMode)) treeWin.showInactive();
      treeWin.setAlwaysOnTop(true, 'screen-saver');
    }
  }
  pushUpdate();
}

// Move mode: the overlay takes the mouse so it can be dragged, resized and
// clicked to tick steps. Otherwise clicks pass straight through to the game.
function setMoveMode(on) {
  moveMode = on;
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.setIgnoreMouseEvents(!on);
    overlayWin.setFocusable(on);
    if (on) overlayWin.showInactive();
  }
  pushUpdate();
}

function stepIds() { return ((ov.plans[ov.kind] || {}).steps || []).map(s => s.id); }
function markNext() {
  const taken = new Set(ov.taken[ov.kind] || []);
  const next = stepIds().find(id => !taken.has(id));
  if (next === undefined) return;
  ov.taken[ov.kind] = [...(ov.taken[ov.kind] || []), next];
  saveState(); pushUpdate();
}
function unmarkLast() {
  const list = ov.taken[ov.kind] || [];
  // undo the latest tick that is still part of the plan
  const ids = new Set(stepIds());
  for (let k = list.length - 1; k >= 0; k--) if (ids.has(list[k])) { forgetStepNodes(list[k]); list.splice(k, 1); break; }
  ov.taken[ov.kind] = list;
  saveState(); pushUpdate();
}
function toggleStep(id) {
  const list = ov.taken[ov.kind] || [];
  const at = list.indexOf(id);
  if (at >= 0) { list.splice(at, 1); forgetStepNodes(id); } else list.push(id);
  ov.taken[ov.kind] = list;
  saveState(); pushUpdate();
}
// Un-ticking a step also un-allocates the single nodes clicked inside it.
function forgetStepNodes(id) {
  const step = ((ov.plans[ov.kind] || {}).steps || []).find(s => s.id === id);
  if (!step) return;
  const drop = new Set(step.nodes || [step.id]);
  ov.nodes[ov.kind] = (ov.nodes[ov.kind] || []).filter(n => !drop.has(n));
}
function allocateNode(id) {
  const list = ov.nodes[ov.kind] || (ov.nodes[ov.kind] = []);
  if (!list.includes(id)) list.push(id);
  // a step whose nodes are now all allocated counts as ticked
  const have = new Set(list);
  const taken = ov.taken[ov.kind] || (ov.taken[ov.kind] = []);
  for (const s of ((ov.plans[ov.kind] || {}).steps || [])) {
    if (!taken.includes(s.id) && (s.nodes || [s.id]).every(n => have.has(n))) taken.push(s.id);
  }
  saveState(); pushUpdate();
}

// ---------- messages from the windows ----------
ipcMain.on('overlay:plan', (_e, plan) => {
  if (!plan || !KINDS.includes(plan.kind)) return;
  ov.plans[plan.kind] = plan;
  if (plan.kind !== ov.kind) notice = '';
  ov.kind = plan.kind; // follow the tree (and so the game) open in the planner
  saveState(); pushUpdate();
});
ipcMain.on('overlay:toggle', () => toggleOverlay());
ipcMain.on('overlay:align-mode', (_e, on) => { setAlignMode(on === undefined ? !alignMode : !!on); logLine('lining up ' + (alignMode ? 'started' : 'ended')); });
ipcMain.on('overlay:save-align', (_e, kind, t) => {
  if (!KINDS.includes(kind) || !t || !isFinite(t.scale) || !isFinite(t.tx) || !isFinite(t.ty)) return;
  ov.align[kind] = { scale: t.scale, tx: t.tx, ty: t.ty };
  saveState();
});
ipcMain.on('overlay:modes', (_e, modes) => {
  ov.modes = { list: !!(modes && modes.list), tree: !!(modes && modes.tree), follow: !!(modes && modes.follow), correct: !!(modes && modes.correct), exclude: !(modes && modes.exclude === false), autotick: !(modes && modes.autotick === false) };
  excludeFromCapture(treeWin); excludeFromCapture(overlayWin);
  saveState(); applyVisibility(); pushUpdate();
});
ipcMain.on('overlay:reset', (_e, kind) => { kind = KINDS.includes(kind) ? kind : ov.kind; ov.taken[kind] = []; ov.nodes[kind] = []; saveState(); pushUpdate(); });
ipcMain.on('overlay:step', (_e, id) => toggleStep(id));
ipcMain.on('overlay:node', (_e, id) => allocateNode(id));
ipcMain.on('overlay:move', (_e, on) => setMoveMode(!!on));
ipcMain.handle('overlay:status', () => status());
// Downloads a Path of Building code from a share site for the planner
// (the page can't, because of CORS). Only the known PoB share sites.
const POB_HOSTS = ['pobb.in', 'poe.ninja', 'pastebin.com', 'api.pob.codes', 'rentry.co', 'poedb.tw', 'maxroll.gg'];
ipcMain.handle('pob:fetch', async (_e, url) => {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'https:' || !POB_HOSTS.includes(u.hostname)) return { ok: false, error: 'not a Path of Building share site' };
    const res = await net.fetch(u.href, { headers: { 'User-Agent': 'Path-of-Planning' } });
    if (!res.ok) return { ok: false, error: `the site answered ${res.status}` };
    const text = await res.text();
    return { ok: true, text: text.slice(0, 5000000) };
  } catch (e) { return { ok: false, error: e.message }; }
});
// Timeless jewel lookup tables (PoB's, MIT): bundled with the app in
// timeless/ (the release build downloads them), otherwise downloaded once
// into the data folder. The page gets small tables whole; Glorious Vanity
// (~50 MB raw) stays here and the page asks for the bytes it needs.
async function tjFile(name) {
  require('./src/games/poe1/data/game.js');
  const T = require('./src/games/poe1/timeless.js');
  if (!T.ALL_FILES.includes(name)) throw new Error('unknown table ' + name);
  const bundled = path.join(__dirname, 'timeless', name);
  if (fs.existsSync(bundled)) return fs.readFileSync(bundled);
  const dir = path.join(app.getPath('userData'), 'timeless'), file = path.join(dir, name);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const r = await net.fetch(T.DIR() + name);
  if (!r.ok) throw new Error('download failed: ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, buf);
  return buf;
}
ipcMain.handle('tj:file', async (_e, name) => {
  try { return { ok: true, data: new Uint8Array(await tjFile(String(name))) }; } catch (e) { return { ok: false, error: e.message }; }
});
let gvReader = null;
async function gvLoad() {
    if (!gvReader) {
      require('./src/games/poe1/data/game.js');
      const T = require('./src/games/poe1/timeless.js');
      const gv = globalThis.GAME_DATA.timeless.gv;
      const parts = [];
      for (const f of T.ALL_FILES.filter(f => f.startsWith('GloriousVanity'))) parts.push(await tjFile(f));
      const raw = require('zlib').inflateSync(Buffer.concat(parts));
      gvReader = T.reader(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength), gv);
      // older versions kept the unpacked table (~50 MB) in the data folder
      try { fs.unlinkSync(path.join(app.getPath('userData'), 'GloriousVanity.bin')); } catch (e) { /* not there */ }
    }
    return gvReader;
}
ipcMain.handle('gv:lookup', async (_e, seed, ids) => {
  try {
    await gvLoad();
    const result = {};
    for (const id of ids || []) result[id] = gvReader(Number(seed), Number(id));
    return { ok: true, result };
  } catch (e) { return { ok: false, error: e.message }; }
});
// the timeless jewel finder: every seed's bytes for the given nodes
ipcMain.handle('gv:scan', async (_e, ids) => {
  try {
    const read = await gvLoad();
    const result = {};
    for (const id of ids || []) result[id] = read.scan(Number(id));
    return { ok: true, result };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.on('overlay:snap', () => { if (!shown) toggleOverlay(true); setTimeout(() => snap('locate'), 150); });

// ---------- snapping: one screenshot, matched in the path layer ----------
let snapping = false;
const wait = ms => new Promise(r => setTimeout(r, ms));
// mode 'locate': Ctrl+Shift+S, full search with a banner. mode 'track': a quiet
// background check right after you pan or zoom; it never blocks the drawing.
let snapSeq = 0, snapAgain = null;
async function snap(mode = 'locate') {
  if (process.env.PLANNER_DEBUG) console.log('snap requested', { mode, snapping, shown });
  if (!shown || !treeWin || treeWin.isDestroyed()) return;
  // with a hand calibration the path runs on mouse maths only (the user's choice)
  const zi = (ov.zoomInfo || {})[ov.kind];
  if (zi && zi.manual) {
    if (mode !== 'track') treeWin.webContents.send('overlay:snap-status', { state: 'disabled' });
    return;
  }
  if (snapping) { snapAgain = snapAgain === 'locate' ? 'locate' : mode; return; }
  const quiet = mode === 'track';
  snapping = true;
  const display = screen.getPrimaryDisplay();
  const sf = display.scaleFactor || 1;
  let size = { width: Math.round(display.bounds.width * sf), height: Math.round(display.bounds.height * sf) };
  // background checks work on at most 1920 px wide: quicker and accurate enough
  if (quiet && size.width > 1920) size = { width: 1920, height: Math.round(size.height * 1920 / size.width) };
  const hide = !canExcludeNow();
  const listWasVisible = overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible();
  const seq = ++snapSeq;
  // the path layer notes where the drawing is at this moment, so movement made
  // while the match runs can be carried over onto the result
  treeWin.webContents.send('overlay:snap-status', { state: 'capturing', quiet, seq });
  try {
    if (hide) {
      await hideForCapture(true, listWasVisible);
      await wait(quiet ? 60 : 120);   // let Windows show the hidden frame
    }
    const sources = await Promise.race([
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size }),
      wait(8000).then(() => { throw new Error('the screenshot timed out'); }),
    ]);
    const src = sources.find(x => String(x.display_id) === String(display.id)) || sources[0];
    if (!src) throw new Error('no screen to capture');
    const img = src.thumbnail;
    if (hide) hideForCapture(false, listWasVisible);
    lastCapture = img;
    if (process.env.PLANNER_DEBUG_CAPTURE) fs.writeFileSync(process.env.PLANNER_DEBUG_CAPTURE.replace('%d', seq), img.toPNG());
    const { width, height } = img.getSize();
    const bitmap = img.toBitmap(); // BGRA; the matcher only uses brightness
    treeWin.webContents.send('overlay:snap-image', { bitmap, width, height, sf: width / display.bounds.width, mode, seq });
  } catch (e) {
    logLine('screenshot failed: ' + (e.message || e));
    treeWin.webContents.send('overlay:snap-status', { state: 'failed', reason: String(e.message || e), quiet, seq });
  } finally {
    if (hide) hideForCapture(false, listWasVisible);
    snapping = false;
    if (snapAgain) { const m = snapAgain; snapAgain = null; setTimeout(() => snap(m), 0); }
  }
}
// Asks the overlay pages to hide (or show) their content and waits until they
// have painted it. The windows themselves stay as they are, click-through.
let captureToken = 0;
const captureWaiters = new Map();
ipcMain.on('overlay:capture-ready', (_e, token) => { const f = captureWaiters.get(token); if (f) { captureWaiters.delete(token); f(); } });
function hideForCapture(on, withList) {
  const wins = [treeWin, withList ? overlayWin : null].filter(w => w && !w.isDestroyed());
  return Promise.all(wins.map(w => new Promise(resolve => {
    const token = ++captureToken;
    captureWaiters.set(token, resolve);
    w.webContents.send('overlay:capture-hide', { on, token });
    setTimeout(() => { if (captureWaiters.delete(token)) resolve(); }, 250);
  })));
}

// The last screenshot, so it can be saved and shared to tune the matching,
// plus a short log of what the path layer reported.
let lastCapture = null;
const logLines = [];
function logLine(text) {
  logLines.push(new Date().toISOString() + ' ' + String(text).slice(0, 500));
  if (logLines.length > 200) logLines.shift();
}
ipcMain.handle('overlay:save-capture', async () => {
  const stamp = Date.now();
  let dir = app.getPath('desktop');
  if (!fs.existsSync(dir)) dir = app.getPath('downloads');
  const base = path.join(dir, `path-of-planning-snap-${stamp}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const info = { kind: ov.kind, modes: ov.modes, align: ov.align, zoom: ov.zoomInfo, shown, display: screen.getPrimaryDisplay(), version: app.getVersion() };
    fs.writeFileSync(base + '.txt', JSON.stringify(info, null, 1) + '\n\n' + logLines.join('\n'));
    if (!lastCapture) { shell.showItemInFolder(base + '.txt'); return { ok: true, file: base + '.txt (no screenshot yet: press Ctrl+Shift+S on the tree first)' }; }
    fs.writeFileSync(base + '.png', lastCapture.toPNG()); shell.showItemInFolder(base + '.png');
    return { ok: true, file: base + '.png and .txt' };
  }
  catch (e) { return { ok: false, reason: String(e.message || e) }; }
});

// ---------- following: a read-only mouse hook ----------
const hook = { ok: false, error: null, down: null, moved: false, timer: null, dx: 0, dy: 0, flush: null };
function scheduleCheck(ms) {
  clearTimeout(hook.timer);
  if (!ov.modes.correct || calibrating) return;
  hook.timer = setTimeout(() => {
    if (hook.down) return;            // still dragging: the mouseup reschedules
    snap('track');
  }, ms);
}
function following() {
  return shown && ov.modes.tree && ov.modes.follow && !alignMode && treeWin && !treeWin.isDestroyed();
}
function startHook() {
  let uIOhook;
  try { ({ uIOhook } = require('uiohook-napi')); } catch (e) { hook.error = String(e.message || e); return; }
  const toDip = (x, y) => (screen.screenToDipPoint ? screen.screenToDipPoint({ x, y }) : { x, y });
  // mouse moves arrive hundreds of times a second: add them up and send at
  // most one message per ~8 ms, so the drawing never falls behind
  const flushPan = () => {
    hook.flush = null;
    if (!hook.dx && !hook.dy) return;
    if (treeWin && !treeWin.isDestroyed()) treeWin.webContents.send('overlay:pan', { dx: hook.dx, dy: hook.dy });
    hook.dx = 0; hook.dy = 0;
  };
  const tracking = () => following() || (calibrating && shown && !alignMode && treeWin && !treeWin.isDestroyed());
  // plain left clicks on the tree can tick steps off (read-only: the click
  // still goes to the game as normal)
  const clicking = () => shown && ov.modes.tree && ov.modes.autotick !== false && !alignMode && treeWin && !treeWin.isDestroyed();
  uIOhook.on('mousedown', e => {
    if (e.button !== 1 || !(tracking() || clicking())) return;
    hook.down = toDip(e.x, e.y); hook.last = hook.down; hook.moved = false;
  });
  uIOhook.on('mousemove', e => {
    if (!hook.down) return;
    const p = toDip(e.x, e.y);
    if (!hook.moved && Math.hypot(p.x - hook.down.x, p.y - hook.down.y) < 4) return;
    if (!tracking()) { hook.moved = true; return; }   // a drag, not a click
    if (!hook.moved) { hook.moved = true; hook.last = hook.down; } // include the first few px
    hook.dx += p.x - hook.last.x; hook.dy += p.y - hook.last.y;
    hook.last = p;
    if (!hook.flush) hook.flush = setTimeout(flushPan, 8);
  });
  uIOhook.on('mouseup', e => {
    if (e.button !== 1 || !hook.down) return;
    const dragged = hook.moved;
    hook.down = null;
    if (hook.flush) { clearTimeout(hook.flush); flushPan(); }
    if (dragged && tracking()) {
      treeWin.webContents.send('overlay:pan-end');
      scheduleCheck(250);
    }
    if (!dragged && clicking()) {
      const p = toDip(e.x, e.y);
      treeWin.webContents.send('overlay:click', { x: p.x, y: p.y });
    }
  });
  let wheelLog = 0;
  uIOhook.on('wheel', e => {
    const counting = calibrating && shown && !alignMode && treeWin && !treeWin.isDestroyed();
    if ((!following() && !counting) || e.direction !== 3) {
      if (wheelLog < 20) { wheelLog++; logLine(`wheel ignored: shown ${shown}, path ${ov.modes.tree}, follow ${ov.modes.follow}, lining up ${alignMode}, direction ${e.direction}, rotation ${e.rotation}`); }
      return;
    }
    const p = toDip(e.x, e.y);
    treeWin.webContents.send('overlay:zoom', { rot: e.rotation, x: p.x, y: p.y });
    scheduleCheck(450);
  });
  try { uIOhook.start(); hook.ok = true; } catch (e) { hook.error = String(e.message || e); }
}

const HOTKEY_ACTIONS = {
  toggle: () => toggleOverlay(),
  next: () => markNext(),
  back: () => unmarkLast(),
  tree: () => switchOverlayTree(),
  move: () => setMoveMode(!moveMode),
  align: () => setAlignMode(!alignMode),
  snap: () => { if (!shown) toggleOverlay(true); setTimeout(() => snap('locate'), 150); },
};
// Ctrl+Shift+T: the next tree of the game the planner is in (passive <->
// atlas in PoE 1). It never jumps to the other game.
function switchOverlayTree() {
  const game = gameOf(ov.kind), trees = treesOf(game);
  if (trees.length < 2) {
    const why = Object.values(Games.GAMES[game].pending || {})[0];
    return flashNotice(why ? `${why}, so ${Games.GAMES[game].short} has only the passive tree here.` : 'This game has only one tree.');
  }
  ov.kind = trees[(trees.indexOf(ov.kind) + 1) % trees.length];
  notice = '';
  saveState(); pushUpdate();
}
function startCalibration() {
  if (!shown) toggleOverlay(true);
  if (!ov.modes.tree) { ov.modes.tree = true; saveState(); applyVisibility(); pushUpdate(); }
  setTimeout(() => { if (treeWin && !treeWin.isDestroyed()) treeWin.webContents.send('overlay:calibrate'); }, 150);
}
ipcMain.on('overlay:calibrate', () => startCalibration());
ipcMain.on('overlay:forget-calibration', () => { if (treeWin && !treeWin.isDestroyed()) treeWin.webContents.send('overlay:forget-calibration'); });
ipcMain.on('overlay:set-align-mode', (_e, on) => { setAlignMode(!!on); logLine('lining up ' + (on ? 'started' : 'ended') + ' (calibration)'); });
// the path layer reports what it has learned about the game's zoom
let calibrating = false;
ipcMain.on('overlay:calibrating', (_e, on) => { calibrating = !!on; });
ipcMain.on('overlay:zoom-info', (_e, info) => {
  if (!info || !KINDS.includes(info.kind)) return;
  ov.zoomInfo = Object.assign({}, ov.zoomInfo, { [info.kind]: info });
  saveState(); pushUpdate();
});
function registerHotkeys() {
  globalShortcut.unregisterAll();
  hotkeyFailed = [];
  for (const [name, fn] of Object.entries(HOTKEY_ACTIONS)) {
    const accel = HOTKEYS[name];
    if (!accel) continue;   // unbound
    try { if (!globalShortcut.register(accel, fn)) hotkeyFailed.push(name); } catch (e) { hotkeyFailed.push(name); }
  }
  if (hotkeyFailed.length) console.warn('Hotkeys already in use by another program:', hotkeyFailed.join(', '));
}
// Hotkey settings from the planner
ipcMain.handle('overlay:set-hotkeys', (_e, next) => {
  const clean = {};
  for (const k of Object.keys(DEFAULT_HOTKEYS)) clean[k] = next && typeof next[k] === 'string' ? next[k].slice(0, 60) : HOTKEYS[k];
  const used = Object.values(clean).filter(Boolean);
  if (new Set(used).size !== used.length) return { ok: false, reason: 'Two actions share the same keys.' };
  HOTKEYS = clean;
  registerHotkeys();
  saveState(); pushUpdate();
  return { ok: true, failed: hotkeyFailed };
});
// while a key is being recorded, our hotkeys are paused so pressing a bound
// combination reaches the settings page instead of firing
ipcMain.on('overlay:hotkeys-pause', (_e, paused) => { if (paused) globalShortcut.unregisterAll(); else registerHotkeys(); });

Menu.setApplicationMenu(null);
app.whenReady().then(() => {
  serveApp();
  loadState();
  createPlanner();
  createOverlay();
  createTreeLayer();
  registerHotkeys();
  startHook();
  pushUpdate();
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  try { if (hook.ok) require('uiohook-napi').uIOhook.stop(); } catch (e) { /* ignore */ }
});
app.on('window-all-closed', () => app.quit());
