// Bridge between the pages and the main process for the in-game overlay.
const { contextBridge, ipcRenderer } = require('electron');

// Screenshots: the page hides its own content for a moment (instead of the
// window changing opacity, which can upset click-through on Windows).
ipcRenderer.on('overlay:capture-hide', (_e, { on, token }) => {
  document.documentElement.style.visibility = on ? 'hidden' : '';
  requestAnimationFrame(() => requestAnimationFrame(() => ipcRenderer.send('overlay:capture-ready', token)));
});

contextBridge.exposeInMainWorld('overlayApi', {
  sendPlan: plan => ipcRenderer.send('overlay:plan', plan),
  toggle: () => ipcRenderer.send('overlay:toggle'),
  reset: kind => ipcRenderer.send('overlay:reset', kind),
  toggleStep: id => ipcRenderer.send('overlay:step', id),
  allocateNode: id => ipcRenderer.send('overlay:node', id),
  fetchPob: url => ipcRenderer.invoke('pob:fetch', url),
  gvLookup: (seed, ids) => ipcRenderer.invoke('gv:lookup', seed, ids),
  gvScan: ids => ipcRenderer.invoke('gv:scan', ids),
  tjFile: name => ipcRenderer.invoke('tj:file', name),
  setMoveMode: on => ipcRenderer.send('overlay:move', on),
  status: () => ipcRenderer.invoke('overlay:status'),
  align: () => ipcRenderer.send('overlay:align-mode'),
  setModes: modes => ipcRenderer.send('overlay:modes', modes),
  saveAlign: (kind, t) => ipcRenderer.send('overlay:save-align', kind, t),
  endAlign: () => ipcRenderer.send('overlay:align-mode', false),
  snap: () => ipcRenderer.send('overlay:snap'),
  onSnapImage: fn => ipcRenderer.on('overlay:snap-image', (_e, d) => fn(d)),
  onSnapStatus: fn => ipcRenderer.on('overlay:snap-status', (_e, d) => fn(d)),
  onPan: fn => ipcRenderer.on('overlay:pan', (_e, d) => fn(d)),
  onZoom: fn => ipcRenderer.on('overlay:zoom', (_e, d) => fn(d)),
  onClick: fn => ipcRenderer.on('overlay:click', (_e, d) => fn(d)),
  onPanEnd: fn => ipcRenderer.on('overlay:pan-end', () => fn()),
  saveCapture: () => ipcRenderer.invoke('overlay:save-capture'),
  setHotkeys: keys => ipcRenderer.invoke('overlay:set-hotkeys', keys),
  calibrate: () => ipcRenderer.send('overlay:calibrate'),
  forgetCalibration: () => ipcRenderer.send('overlay:forget-calibration'),
  onForgetCalibration: fn => ipcRenderer.on('overlay:forget-calibration', () => fn()),
  setAlignMode: on => ipcRenderer.send('overlay:set-align-mode', !!on),
  onCalibrate: fn => ipcRenderer.on('overlay:calibrate', () => fn()),
  setCalibrating: on => ipcRenderer.send('overlay:calibrating', !!on),
  reportZoom: info => ipcRenderer.send('overlay:zoom-info', info),
  pauseHotkeys: on => ipcRenderer.send('overlay:hotkeys-pause', !!on),
  onUpdate: fn => ipcRenderer.on('overlay:update', (_e, data) => fn(data)),
  onStatus: fn => ipcRenderer.on('overlay:status', (_e, data) => fn(data)),
});
