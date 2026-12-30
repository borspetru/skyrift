// Two real games on this PC meet through the real meeting server: room, code, two rounds, results, leaving.
// node tests/net-play.mjs [--url U --pilot bundle.js] [--course id] [--tag name]      about a minute; needs the internet
import fs from 'node:fs';
import path from 'node:path';
import { launch, openPage, ROOT } from '../tools/browser.mjs';

const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args[i + 1]; };
const url = opt('url', 'http://localhost:5173/'), code = opt('pilot', null) && fs.readFileSync(opt('pilot'), 'utf8'), course = opt('course', 'cloud-gardens'), tag = opt('tag', 'net');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (ok, what, more = '') => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', what, more); };
const browser = await launch({ width: 1280, height: 720, exclusive: true });
try {
  const contexts = [await browser.createBrowserContext(), await browser.createBrowserContext()], pages = [];
  for (const [i, c] of contexts.entries()) {
    const p = await openPage({ newPage: () => c.newPage() });
    await p.goto(url, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__skyrift?.state === 'title', { timeout: 90000 });
    await p.evaluate(async (i, code, course) => {
      const { SimulatedPlayer, PROFILES } = await import(code ? URL.createObjectURL(new Blob([code], { type: 'text/javascript' })) : '/tests/autopilot-pilot.mjs');
      const g = __skyrift; g.save.tutorialDone = true; g.save.playerName = ['Ana', 'Bogdan'][i]; g.save.setPreset?.('medium');
      if (i === 0) { g.save.isUnlocked = () => true; g.save.setLast(course, 'time'); }
      window.__ev = []; for (const e of ['net:launch', 'net:go', 'net:joined', 'net:left', 'net:closed', 'run:start']) g.bus.on(e, (d) => __ev.push([e, performance.timeOrigin + performance.now(), d]));
      let pilot = null, tick = null, want = null; const real = g.input.update.bind(g.input);
      g.input.update = (...a) => { const r = real(...a); if (g.state !== 'playing' || !g.session) { pilot = null; return r; }
        if (!pilot) { pilot = new SimulatedPlayer(g.course.path, g.course, PROFILES[i ? 'fast' : 'clean']); tick = null; }
        const now = Math.round(g.session.t * 120), n = tick === null ? 1 : Math.max(0, Math.min(30, now - tick)); tick = now;
        for (let k = 0; k < n; k++) want = pilot.update(g.flight);
        if (want && !window.__hands) Object.assign(g.input.state, { steerX: want.steerX, steerY: want.steerY, tuck: want.tuck }); return r; };
      window.__fr = []; let prev = 0; const loop = (t) => { if (g.state === 'playing' && g.session?.t > 0) __fr.push(t - prev); prev = t; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
      // Where the friend is drawn, frame by frame, to find jerks
      window.__track = []; const up = g.online.update.bind(g.online); g.online.update = (dt) => { up(dt); const f = g.online.remotes?.list[0]; if (f?.shown) __track.push([g.lastNow, ...f.view.pos.toArray(), f.view.speed, g.session.t]); };
    }, i, code, course);
    pages.push(p);
  }
  const [a, b] = pages, shot = (p, n) => p.screenshot({ path: path.join(ROOT, 'shots', `${tag}-${n}.jpg`), type: 'jpeg', quality: 86 });
  const screen = (p, name) => p.waitForFunction((n) => __skyrift.ui.current === n, { timeout: 40000 }, name);
  const choose = async (p, key) => { await p.evaluate((k) => { const { nav } = __skyrift.ui; nav.focus(nav.byKey(k)); nav.confirm(); }, key); };
  const pressed = (p, key) => p.keyboard.press(key, { delay: 40 });

  for (const p of [a, b]) { await choose(p, 'online'); await screen(p, 'online'); }
  await sleep(400); await shot(a, 'hub');
  await choose(a, 'host'); await screen(a, 'lobby');
  const room = await a.evaluate(() => __skyrift.ui.room.code);
  check(/^[A-Z2-9]{5}$/.test(room), 'a room opens with a code');
  // A code nobody has
  await choose(b, 'join'); await screen(b, 'keypad');
  await b.keyboard.type('zzzz'); await pressed(b, 'Backspace'); await b.keyboard.type('z2'); await sleep(200);
  check(await b.evaluate(() => document.querySelector('.typed').textContent) === 'ZZZZ2', 'typing a code, with Backspace');
  await pressed(b, 'Enter'); await b.waitForFunction(() => /No room/.test(document.querySelector('.head')?.textContent), { timeout: 25000 });
  check(true, 'a wrong code says so'); await sleep(300); await shot(b, 'wrong');
  await pressed(b, 'Enter'); await screen(b, 'keypad'); await b.keyboard.type(room); await sleep(400); await shot(b, 'code');
  await pressed(b, 'Enter'); const t0 = Date.now(); await screen(b, 'lobby'); console.log(`     joined after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await sleep(600); await shot(a, 'lobby-host'); await shot(b, 'lobby-guest');
  check(await a.evaluate(() => __skyrift.ui.room.players.map((p) => p.name).join()) === 'Ana,Bogdan', 'both are in the room');

  await choose(a, 'start');
  const flying = (p, t) => p.waitForFunction((x) => __skyrift.state === 'playing' && __skyrift.session.t >= x, { timeout: 90000, polling: 50 }, t);
  await Promise.all([flying(a, -2.4), flying(b, -2.4)]); await Promise.all([shot(a, 'start-a'), shot(b, 'start-b')]);
  const starts = await Promise.all(pages.map((p) => p.evaluate(() => __ev.filter((e) => e[0] === 'run:start').at(-1)[1])));
  check(Math.abs(starts[0] - starts[1]) < 120, 'both start together', `${Math.round(Math.abs(starts[0] - starts[1]))} ms apart`);
  await flying(a, 5); await shot(a, 'fly-a'); await shot(b, 'fly-b');
  await flying(b, 9); await shot(b, 'fly-b2'); await shot(a, 'fly-a2');
  // How well the friend is drawn: speed from frame to frame against the speed they really have
  for (const [p, n] of [[a, 'host'], [b, 'guest']]) {
    const r = await p.evaluate(() => { const t = __track.filter((x) => x[5] > 5), off = []; for (let i = 1; i < t.length; i++) { const dt = (t[i][0] - t[i - 1][0]) / 1000; if (dt < 0.012 || dt > 0.03) continue; off.push(Math.abs(Math.hypot(t[i][1] - t[i - 1][1], t[i][2] - t[i - 1][2], t[i][3] - t[i - 1][3]) / dt / t[i][4] - 1)); } off.sort((x, y) => x - y); const f = __fr.slice(5).sort((x, y) => x - y); return { n: t.length, p50: off[off.length >> 1], p95: off[Math.floor(off.length * 0.95)], frames: `p50 ${f[f.length >> 1]?.toFixed(1)} p95 ${f[Math.floor(f.length * 0.95)]?.toFixed(1)} worst ${f.at(-1)?.toFixed(0)}` }; });
    check(r.n > 60, `${n} sees the friend`, JSON.stringify(r));
  }
  // The pause menu does not stop a race
  await pressed(b, 'Escape'); await screen(b, 'pause'); const t1 = await b.evaluate(() => __skyrift.session.t); await sleep(700); await shot(b, 'pause');
  check(await b.evaluate((t) => __skyrift.session.t > t + 0.4, t1), 'the race goes on behind the menu'); await choose(b, 'resume');
  await pressed(b, 'KeyR'); await sleep(200); check(await b.evaluate((t) => __skyrift.session.t > t, t1), 'no restart in a race');
  // To the last ring
  const home = (p) => p.evaluate(() => { const g = __skyrift, s = g.session, n = g.course.rings.length - 1, r = g.course.respawns[n]; s.ringIndex = n; s.checkpoint = n - 1; const d = { x: -Math.sin(r.yaw), z: -Math.cos(r.yaw) }; g.flight.reset({ ...r, pos: r.pos.clone().add({ x: -d.x * 30, y: 1, z: -d.z * 30 }), pitch: 0 }); window.__hands = true; });
  await home(b); await screen(b, 'roundup'); await sleep(900); await shot(b, 'first'); await sleep(1200);
  await home(a); await screen(a, 'roundup'); await sleep(900); await Promise.all([shot(a, 'end-a'), shot(b, 'end-b')]);
  const table = (p) => p.evaluate(() => [document.querySelector('.scr-results .head').textContent, ...[...document.querySelectorAll('.places li')].map((l) => l.innerText.replace(/\s+/g, ' '))].join(' | '));
  const [ta, tb] = [await table(a), await table(b)]; console.log('     host: ', ta, '\n     guest:', tb);
  check(/You came second/.test(ta) && /You won/.test(tb), 'both see the same result');
  // Second round in Score Attack, straight from the results; then the host closes the room in mid-air
  await a.evaluate(() => { window.__hands = false; }); await b.evaluate(() => { window.__hands = false; });
  await choose(a, 'room'); await Promise.all([screen(a, 'lobby'), screen(b, 'lobby')]); await pressed(a, 'KeyE'); await sleep(300); await choose(a, 'start');
  await Promise.all([flying(a, 2), flying(b, 2)]); await shot(b, 'score');
  check(await b.evaluate(() => __skyrift.session.mode === 'score' && __skyrift.online.room.round === 2), 'a second round, in the mode the host chose');
  await pressed(a, 'Escape'); await screen(a, 'pause'); await choose(a, 'quit'); await screen(a, 'leaveroom'); await choose(a, 'leave'); await screen(a, 'online');
  await b.waitForFunction(() => !__skyrift.ui.room, { timeout: 20000 }); await sleep(400); await shot(b, 'alone');
  check(await b.evaluate(() => __skyrift.state === 'playing' && !__skyrift.session.online), 'the guest flies on alone when the host leaves');
  for (const [p, n] of [[a, 'host'], [b, 'guest']]) console.log(`     ${n} problems:`, p.problems.length ? [...new Set(p.problems)].slice(0, 6) : 'none');
} catch (err) { bad++; console.error(err); } finally { await browser.close(); }
console.log(bad ? `${bad} FAILED` : 'all online checks passed');
process.exitCode = bad ? 1 : 0;
