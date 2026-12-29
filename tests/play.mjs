// node tests/play.mjs [courseId] [--mode time|score] [--profile fast|clean|sloppy] [--unlock] [--quick] [--noshots] [--seconds N] [--fps] [--menus] [--lt turn] [--url U --pilot bundle.js]
// --fps waits until no other test browser is open; combine with --noshots, because taking screenshots causes hitches.
// Plays the real game from the title screen to the results, using only a simulated Xbox controller.
import fs from 'node:fs';
import path from 'node:path';
import { launch, openPage, ROOT } from '../tools/browser.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const courseId = args[0] && !args[0].startsWith('--') ? args[0] : 'cloud-gardens';
const mode = opt('mode', 'time'), profile = opt('profile', 'clean');
const base = opt('url', 'http://localhost:5173/');
const shots = path.join(ROOT, 'shots');
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await launch({ width: 1920, height: 1080, exclusive: args.includes('--fps') });
let failed = false;
try {
  const page = await openPage(browser);
  await page.evaluateOnNewDocument(() => {
    const pad = { id: 'Xbox One Controller (STANDARD GAMEPAD Vendor: 045e Product: 02ea)', index: 0, connected: true, mapping: 'standard',
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), timestamp: 0, rumbles: [],
      vibrationActuator: { type: 'dual-rumble', effects: ['dual-rumble'], playEffect(type, p) { pad.rumbles.push(p); return Promise.resolve('complete'); }, reset() { return Promise.resolve('complete'); } } };
    window.__pad = pad;
    window.__press = (i, v) => { const b = pad.buttons[i]; b.value = v; b.pressed = v > 0.5; b.touched = v > 0; };
    navigator.getGamepads = () => { window.__fly?.(); pad.timestamp = performance.now(); return [pad, null, null, null]; };
  });
  await page.goto(base, { waitUntil: 'load' });
  const tap = async (i) => { await page.evaluate((b) => window.__press(b, 1), i); await sleep(90); await page.evaluate((b) => window.__press(b, 0), i); await sleep(200); };
  const shot = (name) => page.screenshot({ path: path.join(shots, `play-${name}.jpg`), type: 'jpeg', quality: 85 });
  const state = () => page.evaluate(() => ({ state: window.__skyrift?.state, screen: window.__skyrift?.ui.current, focus: document.querySelector('.is-focus')?.innerText?.replace(/\s+/g, ' ').slice(0, 80) }));

  const t0 = Date.now();
  await page.waitForFunction(() => ['title', 'error'].includes(window.__skyrift?.state), { timeout: 90000 });
  console.log(`title after ${((Date.now() - t0) / 1000).toFixed(1)} s`, await state());
  await sleep(1500); await shot('title');
  if (args.includes('--unlock')) await page.evaluate(() => { window.__skyrift.save.isUnlocked = () => true; });
  await tap(0); console.log('after A:', await state());
  await shot('menu');

  if (!args.includes('--menus')) {
    await page.evaluate((c, m, lt) => { window.__skyrift.save.tutorialDone = true; if (lt) window.__skyrift.save.setSetting('ltMode', lt); window.__skyrift.bus.emit('cmd:play', { courseId: c, mode: m }); }, courseId, mode, opt('lt', null));
    const t1 = Date.now();
    await page.waitForFunction(() => ['playing', 'error'].includes(window.__skyrift.state), { timeout: 90000 });
    console.log(`course loaded in ${((Date.now() - t1) / 1000).toFixed(1)} s`);
    // The built game does not serve the test pilot, so --pilot <bundle.js> passes it in.
    const bundle = opt('pilot', null) && fs.readFileSync(opt('pilot'), 'utf8');
    await page.evaluate(async (prof, code) => {
      const from = (url) => import(code ? URL.createObjectURL(new Blob([code], { type: 'text/javascript' })) : url);
      const { SimulatedPlayer, PROFILES } = await from('/tests/autopilot-pilot.mjs');
      const { shapeStick } = await from('/src/flight/InputManager.js');
      const g = window.__skyrift, pilot = new SimulatedPlayer(g.course.path, g.course, PROFILES[prof]);
      // Undo the game's stick curve, so the wanted deflection comes out of the real input code.
      const out = { x: 0, y: 0 }, table = [];
      for (let i = 0; i <= 200; i++) { shapeStick(i / 200, 0, out); table.push(out.x); }
      const inverse = (m) => { let i = table.findIndex((v) => v >= m); if (i < 0) i = 200; return i / 200; };
      let tick = null;
      const stat = window.__stat = { frames: [], crashes: [], near: 0, rings: 0, prev: performance.now() };
      g.bus.on('run:crash', (e) => stat.crashes.push({ t: g.session.t, pos: e.pos.toArray().map(Math.round) }));
      g.bus.on('run:nearmiss', () => stat.near++);
      g.bus.on('run:ring', () => stat.rings++);
      const loop = (now) => { if (g.state === 'playing' && g.session.t > 0) stat.frames.push(now - stat.prev); stat.prev = now; requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      window.__fly = () => {
        if (g.state !== 'playing' || !g.session) { window.__pad.axes.fill(0); window.__press(7, 0); window.__press(6, 0); return; }
        const now = Math.round(g.session.t * 120), n = tick === null ? 1 : Math.max(0, Math.min(30, now - tick)); tick = now;
        let input; for (let i = 0; i < n; i++) input = pilot.update(g.flight);
        if (!input) return;
        const m = Math.min(1, Math.hypot(input.steerX, input.steerY)), k = m > 1e-3 ? inverse(m) / Math.hypot(input.steerX, input.steerY) : 0;
        window.__pad.axes[0] = input.steerX * k; window.__pad.axes[1] = input.steerY * k;
        window.__press(6, g.save.settings.ltMode === 'turn' ? 1 - input.tuck : input.tuck);
      };
    }, profile, bundle);
    const times = args.includes('--noshots') ? [] : args.includes('--quick') ? [2] : [2, 10, 20, 32, 44, 56, 68];
    for (const t of times) {
      await page.waitForFunction((x) => window.__skyrift.state !== 'playing' || window.__skyrift.session.t >= x, { timeout: 60000 }, t);
      if ((await state()).state !== 'playing') break;
      await shot(`${courseId}-${String(t).padStart(2, '0')}`);
    }
    // --seconds N samples the first N seconds of flight instead of the whole run (enough for frame rates).
    const limit = Number(opt('seconds', 0));
    await page.waitForFunction((x) => window.__skyrift.state !== 'playing' || (x && window.__skyrift.session.t >= x), { timeout: 200000 }, limit);
    if (!limit) { await sleep(3500); await shot(`${courseId}-results`); }
    const r = await page.evaluate(() => {
      const s = window.__stat, f = s.frames.slice(5).sort((a, b) => a - b), g = window.__skyrift, at = (q) => +f[Math.floor(f.length * q)]?.toFixed(1);
      return { state: g.state, result: { ...g.session?.result, splits: undefined }, rings: s.rings, near: s.near, crashes: s.crashes, rumbles: window.__pad.rumbles.length,
        fps: +(1000 / (f.reduce((a, b) => a + b, 0) / f.length)).toFixed(1), p50: at(0.5), p95: at(0.95), p99: at(0.99), worst: at(0.9999), stats: { ...g.renderer.stats } };
    });
    console.log(JSON.stringify(r, null, 1));
    failed = r.state !== (limit ? 'playing' : 'results');
  }
  console.log('problems:', page.problems.length ? [...new Set(page.problems)].slice(0, 15).join('\n') : 'none');
} catch (err) { failed = true; console.error(err); } finally { await browser.close(); }
process.exitCode = failed ? 1 : 0;
