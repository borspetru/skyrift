// Checks the finished assets: every course loaded and unloaded in a real browser, error handling, and colliders in Node.
//   node tools/assets-check.mjs            uses the dev server on port 5173
//   node tools/assets-check.mjs --built    bundles the check page and tests the production paths instead
//   add --exclusive to wait until no other test is using the graphics card
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launch, openPage } from './browser.mjs';
import { loadCollider, modelInfo, modelSize } from '../src/assets/node-colliders.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'); const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/manifest.json'), 'utf8'));
let bad = 0, cols = 0, most = 0; const fail = (s) => { bad++; console.log('FAIL', s); };
for (const f of Object.keys(m.sizes)) if (fs.statSync(path.join(ROOT, 'public/assets', f), { throwIfNoEntry: false })?.size !== m.sizes[f]) fail(`size of ${f}`);
for (const id of Object.keys(m.models)) {
  const g = loadCollider(id); if (!g) continue; cols++;
  const n = g.index.count / 3; most = Math.max(most, n); if (n > 2000) fail(`${id}: collider ${n} tris`);
  const i = modelInfo(id); const a = g.boundingBox.getSize(modelSize(id).clone()), s = modelSize(id); if (a.x > s.x + 0.5 || a.y > s.y + 0.5 || a.z > s.z + 0.5) fail(`${id}: collider larger than model`);
  if (g.index.array.some((v) => v >= g.attributes.position.count)) fail(`${id}: index range`); if (!i.lodDistances.length) fail(`${id}: no lods`);
}
console.log(`node: ${cols} colliders, largest ${most} tris, ${bad} problems`);

let server = null, url = 'http://localhost:5173/tools/assets-check.html';
if (process.argv.includes('--built')) {
  const { build } = await import('vite'); const outDir = path.join(ROOT, '.cache/tmp/assets-check');
  await build({ root: ROOT, configFile: false, logLevel: 'error', base: './', publicDir: false, build: { outDir, emptyOutDir: true, rollupOptions: { input: path.join(ROOT, 'tools/assets-check.html') } } });
  fs.copyFileSync(path.join(outDir, 'tools/assets-check.html'), path.join(outDir, 'index.html'));
  const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8').replaceAll('../assets/', './js/'); fs.writeFileSync(path.join(outDir, 'index.html'), html); fs.renameSync(path.join(outDir, 'assets'), path.join(outDir, 'js'));
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
  server = http.createServer((q, r) => { const u = q.url === '/' ? '/index.html' : q.url.split('?')[0]; for (const d of [outDir, path.join(ROOT, 'public')]) { const f = path.join(d, u); if (f.startsWith(d) && fs.existsSync(f)) { r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }); return fs.createReadStream(f).pipe(r); } } r.writeHead(404).end(); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); url = `http://127.0.0.1:${server.address().port}/`;
}
const b = await launch({ width: 700, height: 420, exclusive: process.argv.includes('--exclusive') });
try {
  const p = await openPage(b, url); await p.waitForFunction('window.ready', { timeout: 30000 });
  for (const c of ['cloud-gardens', 'red-canyon', 'neon-city', 'frost-caverns', 'storm-spire']) { const r = await p.evaluate(`checkCourse('${c}', '4k')`); console.log(JSON.stringify(r)); }
  console.log(p.problems.length, 'console problems', p.problems.slice(0, 6)); // before the forced errors
  console.log('context loss', JSON.stringify(await p.evaluate('checkContextLoss()')));
  console.log((await p.evaluate('checkErrors()')).join('\n'));
} finally { await b.close(); server?.close(); }
process.exitCode = bad ? 1 : 0;
