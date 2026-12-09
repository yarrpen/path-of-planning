// Bundles the planner into one self-contained HTML file that runs in any
// browser, with the tree data, styles and scripts inlined.
// Usage: node scripts/build-html.js  ->  dist/path-of-planning.html
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const src = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const safe = js => js.replace(/<\/script/gi, '<\\/script');

let html = src('index.html');
html = html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">');
html = html.replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${src('style.css')}</style>`);
const workerSource = src('core/graph.js') + '\n' + src('core/solver.js') + '\n' + src('core/worker.js').replace(/importScripts\([^)]*\);/, '');
// every script index.html loads, in its order; core/app.js goes last, after the embedded assets
const tags = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const scripts = tags.filter(f => f !== 'core/app.js');
let inline = scripts.map(f => `<script>\n${safe(src(f))}</script>`).join('\n  ');
// in-game sprite sheets, embedded as base64 under the path the app asks for
const spriteData = {};
for (const game of fs.readdirSync(path.join(SRC, 'games'))) {
  const dir = path.join(SRC, 'games', game, 'assets');
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) spriteData[`games/${game}/assets/${f}`] = fs.readFileSync(path.join(dir, f)).toString('base64');
}
inline += `\n  <script>window.SPRITE_DATA = ${JSON.stringify(spriteData)};</script>`;
// DOWNLOAD_URL (set by the GitHub Pages build): where the Windows zip lives
if (process.env.DOWNLOAD_URL) inline += `\n  <script>window.DOWNLOAD_URL = ${JSON.stringify(process.env.DOWNLOAD_URL)};</script>`;
inline += `\n  <script>window.WORKER_SOURCE = ${safe(JSON.stringify(workerSource))};</script>`;
inline += `\n  <script>\n${safe(src('core/app.js'))}</script>`;
html = html.replace(/<script src="[^"]+"><\/script>(\s*<script src="[^"]+"><\/script>)*/, () => inline);
if (/<script src=|href="style\.css"/.test(html)) throw new Error('unbundled reference left');
fs.mkdirSync(path.join(__dirname, '..', 'dist'), { recursive: true });
const out = path.join(__dirname, '..', 'dist', 'path-of-planning.html');
fs.writeFileSync(out, html);
console.log('wrote', out, (html.length / 1024).toFixed(0) + ' KB');
