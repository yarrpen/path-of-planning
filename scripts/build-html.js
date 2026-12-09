// Bundles the planner into one self-contained HTML file that runs in any
// browser, with the tree data, styles and scripts inlined.
// Usage: node scripts/build-html.js  ->  dist/path-of-planning.html
const fs = require('fs');
const path = require('path');
const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
const safe = js => js.replace(/<\/script/gi, '<\\/script');

let html = src('index.html');
html = html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">');
html = html.replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${src('style.css')}</style>`);
const workerSource = src('graph.js') + '\n' + src('solver.js') + '\n' + src('worker.js').replace(/importScripts\([^)]*\);/, '');
const scripts = ['data/passive.js', 'data/atlas.js', 'data/poe2.js', 'games.js', 'graph.js', 'solver.js', 'treelink.js', 'clusters.js', 'steps.js', 'data/game.js', 'data/item-art.js', 'data/uniques.js', 'calc.js', 'timeless.js', 'buildpanel.js'];
let inline = scripts.map(f => `<script>\n${safe(src(f))}</script>`).join('\n  ');
// in-game sprite sheets, embedded as base64
const assetDir = path.join(__dirname, '..', 'src', 'assets');
const spriteData = {};
for (const f of fs.readdirSync(assetDir)) spriteData[f] = fs.readFileSync(path.join(assetDir, f)).toString('base64');
inline += `\n  <script>window.SPRITE_DATA = ${JSON.stringify(spriteData)};</script>`;
// DOWNLOAD_URL (set by the GitHub Pages build): where the Windows zip lives
if (process.env.DOWNLOAD_URL) inline += `\n  <script>window.DOWNLOAD_URL = ${JSON.stringify(process.env.DOWNLOAD_URL)};</script>`;
inline += `\n  <script>window.WORKER_SOURCE = ${safe(JSON.stringify(workerSource))};</script>`;
inline += `\n  <script>\n${safe(src('app.js'))}</script>`;
html = html.replace(/<script src="data\/passive\.js"><\/script>[\s\S]*<script src="app\.js"><\/script>/, () => inline);
if (/<script src=|href="style\.css"/.test(html)) throw new Error('unbundled reference left');
fs.mkdirSync(path.join(__dirname, '..', 'dist'), { recursive: true });
const out = path.join(__dirname, '..', 'dist', 'path-of-planning.html');
fs.writeFileSync(out, html);
console.log('wrote', out, (html.length / 1024).toFixed(0) + ' KB');
