// Camera and crash checks in the running game (Cloud Gardens). Run: node tests/flight-game.mjs
// Flies the Hollow Rock shortcut with a simulated controller while looking around, checks the drawn camera every frame,
// then flies into Hollow Rock on purpose and watches the crash and the respawn.
import { launch, openPage, ROOT } from '../tools/browser.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch({ width: 1280, height: 720 });
let failed = false;
const check = (name, ok, info = '') => { if (!ok) failed = true; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? `: ${info}` : ''}`); };
try {
  const page = await openPage(browser);
  await page.evaluateOnNewDocument(() => {
    const pad = { id: 'Xbox One Controller (STANDARD GAMEPAD Vendor: 045e Product: 02ea)', index: 0, connected: true, mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: null };
    window.__pad = pad;
    navigator.getGamepads = () => { window.__fly?.(); pad.timestamp = performance.now(); return [pad, null, null, null]; };
  });
  await page.goto('http://localhost:5173/', { waitUntil: 'load' });
  await page.waitForFunction(() => ['title', 'error'].includes(window.__skyrift?.state), { timeout: 90000 });
  const play = async (mode) => {
    await page.evaluate((m) => { window.__skyrift.save.tutorialDone = true; window.__skyrift.bus.emit('cmd:play', { courseId: 'cloud-gardens', mode: m }); }, mode);
    await page.waitForFunction((m) => window.__skyrift.state === 'error' || (window.__skyrift.state === 'playing' && window.__skyrift.session?.mode === m && window.__skyrift.session.t > 0.1), { timeout: 90000 }, mode);
  };
  /** Holds the game on the current frame for a screenshot. */
  const shot = async (name) => {
    await page.evaluate(() => { window.__skyrift.state = 'paused'; }); await sleep(120);
    await page.screenshot({ path: `${ROOT}/shots/flight-game-${name}.jpg`, type: 'jpeg', quality: 88 });
    await page.evaluate(() => { window.__skyrift.state = 'playing'; });
  };

  await play('practice');
  await page.evaluate(async () => {
    const { SimulatedPlayer, PROFILES } = await import('/tests/autopilot-pilot.mjs');
    const { GuidePath } = await import('/src/courses/route.js');
    const Vector3 = window.__skyrift.flight.state.pos.constructor;
    const g = window.__skyrift, def = g.course.def, line = GuidePath.withShortcut(def.path, def.shortcuts[0].path);
    let pilot = new SimulatedPlayer(line, g.course, PROFILES.clean);
    // Later: the same route, scraping along whatever is nearest (rock, arches, trees).
    window.__hug = () => {
      const pts = [], v = new Vector3(); for (let s = 0; s < line.length; s += 9) pts.push(line.pointAt(s, new Vector3()));
      const push = pts.map((q) => { const n = g.course.collision.nearest(q, 32, 0); return Number.isFinite(n.distance) && n.distance > 1.6 ? n.point.clone().sub(q).setLength(n.distance - 1.6) : new Vector3(); });
      pilot = new SimulatedPlayer(new GuidePath(pts.map((q, i) => v.copy(q).addScaledVector(push[Math.max(0, i - 1)], 1 / 3).addScaledVector(push[i], 1 / 3).addScaledVector(push[Math.min(pts.length - 1, i + 1)], 1 / 3).toArray())), g.course, PROFILES.fast);
      window.__at = (pos) => { g.flight.reset({ pos, yaw: 0, pitch: -0.15, speed: 45, boost: 0.5 }); pilot.reset(); pilot.s = pilot.path.project(g.flight.state.pos); tick = null; last = null; };
      Object.assign(c, { frames: 0, blocked: 0, clipped: 0, step: 0, stepAt: null, shortest: 9, tight: 0, short: 0 }); last = null; tick = null;
    };
    let tick = null, last = null, lastFrame = -1;
    const c = window.__cam = { frames: 0, blocked: 0, clipped: 0, step: 0, stepAt: null, shortest: 9, tight: 0, look: true, ring: [] };
    window.__fly = () => {
      const pad = window.__pad;
      if (g.state !== 'playing' || !g.session || !window.__auto) { pad.axes.fill(0); return; }
      const now = Math.round(g.session.t * 120), n = tick === null ? 1 : Math.max(0, Math.min(30, now - tick)); tick = now;
      let input; for (let i = 0; i < n; i++) input = pilot.update(g.flight);
      if (!input) return;
      pad.axes[0] = input.steerX; pad.axes[1] = input.steerY;
      pad.axes[2] = c.look ? Math.sin(g.session.t * 1.7) : 0; pad.axes[3] = c.look ? Math.sin(g.session.t * 1.1) * 0.5 : 0;
    };
    window.__auto = true;
    const d = new Vector3(), corner = new Vector3(), world = g.course.collision, cam = g.renderer.camera;
    const open = (a, b) => { const l = d.subVectors(b, a).length(); return l < 1e-4 || world.raycast(a, d.divideScalar(l), l) === null; };
    // Runs right after the game has drawn, on what was drawn.
    const render = g.renderer.render.bind(g.renderer);
    g.renderer.render = (dt, view) => {
      render(dt, view);
      if (g.state !== 'playing' || !window.__auto || !(dt > 0)) return;
      const arm = cam.position.distanceTo(view.pos);
      c.arm = arm; if (arm < 3) c.short = (c.short ?? 0) + 1;
      c.frames++; c.shortest = Math.min(c.shortest, arm); if (cam.near < 0.2) c.tight++;
      // Scaled to a 60 fps frame, so a slow test machine does not count as a jump.
      if (last !== null && lastFrame === c.frames - 1) { const s = Math.abs(arm - last) * Math.min(1, (1 / 60) / dt); if (s > c.step) { c.step = s; c.stepAt = view.pos.toArray().map(Math.round); } }
      last = arm; lastFrame = c.frames;
      if (!open(view.pos, cam.position)) c.blocked++;
      const h = cam.near * Math.tan(cam.fov * Math.PI / 360);
      if (![[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([x, y]) => open(cam.position, corner.set(x * h * cam.aspect, y * h, -cam.near).applyMatrix4(cam.matrixWorld)))) c.clipped++;
    };
  });
  const past = (z) => page.waitForFunction((z) => window.__skyrift.flight.state.pos.z < z || window.__skyrift.state === 'error', { timeout: 90000, polling: 'raf' }, z);
  await past(-440); await shot('arch');
  await past(-985); await shot('hollow-in');
  await past(-1060); await shot('hollow-mid');
  await past(-1130); await shot('hollow-out');
  await past(-1636); await shot('crown-arch');
  await past(-1800);
  let c = await page.evaluate(() => window.__cam);
  check('shortcut flown while looking around, camera checked on every drawn frame', c.frames > 300, `${c.frames} frames, shortest arm ${c.shortest.toFixed(2)} m, near plane moved in on ${c.tight}`);
  check('never behind rock', c.blocked === 0, `${c.blocked} frames`);
  check('near plane never cuts rock', c.clipped === 0, `${c.clipped} frames`);
  check('no jump', c.step < 0.75, `largest step ${c.step.toFixed(2)} m per 60 fps frame at ${c.stepAt}`);

  await page.evaluate(() => { window.__auto = false; });
  await play('time'); await play('practice');
  await page.evaluate(() => { window.__hug(); window.__auto = true; });
  // Twenty seconds each from the start (first arch, trees) and from the mouth of Hollow Rock.
  for (const [name, from] of [['arch', null], ['hollow', [702, 316, -915]]]) {
    if (from) await page.evaluate((p) => window.__at(p), from);
    const until = await page.evaluate(() => window.__skyrift.session.t + 20);
    const close = await page.waitForFunction((t) => window.__cam.arm < 3 || window.__skyrift.session.t > t, { timeout: 90000, polling: 'raf' }, until).then(() => page.evaluate(() => window.__cam.arm < 3.4));
    if (close) await shot(`close-${name}`);
    await page.waitForFunction((t) => window.__skyrift.session.t > t, { timeout: 90000 }, until);
  }
  c = await page.evaluate(() => window.__cam);
  check('same route scraping along rock and trees', c.short > 0, `${c.frames} frames, arm under 3 m on ${c.short}, shortest ${c.shortest.toFixed(2)} m, near plane moved in on ${c.tight}`);
  check('never behind rock', c.blocked === 0, `${c.blocked} frames`);
  check('near plane never cuts rock', c.clipped === 0, `${c.clipped} frames`);
  console.log(`     largest step ${c.step.toFixed(2)} m per 60 fps frame at ${c.stepAt} (bounces included)`);

  // The crash: aim at the rock beside the tunnel mouth.
  await page.evaluate(() => { window.__auto = false; });
  await play('time');
  await page.evaluate(() => {
    const g = window.__skyrift, w = window.__crash = { on: 0, off: 0, z: [] };
    g.bus.on('run:crash', () => { w.on++; }); g.bus.on('run:respawn', () => { w.off++; });
    g.flight.reset({ pos: [728, 312, -900], yaw: 0, pitch: -0.05, speed: 50, boost: 0.5 });
  });
  await page.waitForFunction(() => window.__crash.on > 0, { timeout: 20000, polling: 'raf' });
  await sleep(150); await shot('crash-1'); await sleep(170); await shot('crash-2'); await sleep(170); await shot('crash-3');
  await page.waitForFunction(() => window.__crash.off > 0, { timeout: 20000, polling: 'raf' });
  await shot('respawn-0'); await sleep(700); await shot('respawn-1');
  const k = await page.evaluate(() => ({ ...window.__crash, state: window.__skyrift.state }));
  check('crash and respawn', k.on === 1 && k.off === 1 && k.state === 'playing', JSON.stringify(k));
  const problems = [...new Set(page.problems)].filter((p) => !/favicon/.test(p));
  check('no console problems', !problems.length, problems.slice(0, 5).join('\n'));
} catch (err) { failed = true; console.error(err); } finally { await browser.close(); }
process.exitCode = failed ? 1 : 0;
