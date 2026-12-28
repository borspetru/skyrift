// Serves the built game on this PC only and opens it in Chrome or Edge.
// The port never changes, because browsers tie saved progress to the address.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOLDERS = [path.join(ROOT, 'dist'), path.join(ROOT, 'public')];
/** The game has its own browser profile: Chrome only obeys the graphics option below when it is not already open with that profile. */
const SAVES = path.join(ROOT, 'save-data');
const HANDED_OVER = 8000; // ms: a browser that ends sooner has passed the page to a game window that was already open
const PORT = 47800;
const URL_ = `http://localhost:${PORT}/`;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.md': 'text/plain; charset=utf-8',
};

function findFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  for (const folder of FOLDERS) {
    const file = path.join(folder, rel);
    if (!file.startsWith(folder + path.sep)) continue;
    if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
  }
  return null;
}

function openGame(stopWithIt = false) {
  if (process.argv.includes('--no-open')) return;
  const env = process.env;
  const browser = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean)
    .flatMap((p) => [path.join(p, 'Google/Chrome/Application/chrome.exe'), path.join(p, 'Microsoft/Edge/Application/msedge.exe')])
    .find((p) => fs.existsSync(p));
  if (browser) {
    const started = Date.now();
    // Laptops with two graphics chips would otherwise draw the game on the slow one. Without the autoplay option, there is
    // no sound until the mouse or keyboard is touched, even when playing with a controller.
    const args = [`--app=${URL_}`, '--start-maximized', `--user-data-dir=${SAVES}`, '--force_high_performance_gpu', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', '--disable-component-update'];
    const child = spawn(browser, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => console.error(`Could not open the browser. Open ${URL_} yourself.`));
    if (stopWithIt) child.on('exit', () => { if (Date.now() - started > HANDED_OVER) process.exit(0); });
    child.unref();
  } else spawn('cmd', ['/c', 'start', '', URL_], { detached: true, stdio: 'ignore' }).unref();
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, URL_);
  if (pathname === '/__skyrift') { res.end('skyrift'); return; }
  const file = findFile(pathname);
  if (!file) { res.writeHead(404).end('Not found'); return; }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': fs.statSync(file).size,
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
});

server.on('error', async (err) => {
  if (err.code === 'EADDRINUSE') {
    const same = await fetch(`${URL_}__skyrift`).then((r) => r.text()).then((t) => t === 'skyrift', () => false);
    if (same) { console.log('SKYRIFT is already running. Opening it.'); openGame(); return; }
    console.error(`Another program is using port ${PORT}. Close it, or restart the PC, then try again.`);
  } else console.error(`Could not start: ${err.message}`);
  process.exitCode = 1;
});

server.listen(PORT, 'localhost', () => {
  console.log(`\n  SKYRIFT is running at ${URL_}\n  Keep this window open while you play. It closes by itself when you close the game.\n`);
  openGame(true);
});
