// Browser test of InputManager with a simulated Xbox controller, real key events and pointer lock.
// Run: node tests/flight-input.mjs
import assert from 'node:assert/strict';
import { launch, openPage } from '../tools/browser.mjs';

const browser = await launch({ width: 960, height: 540 });
let failed = 0, passed = 0;
const IDLE = { steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0, backflip: false, twist: false, focus: false };
try {
  const page = await openPage(browser);
  await page.evaluateOnNewDocument(() => {
    window.rumbles = [];
    window.fake = null;
    navigator.getGamepads = () => [null, window.fake, null, null];
    window.plug = () => {
      window.fake = {
        id: 'Xbox One Controller (simulated)', index: 1, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
        vibrationActuator: { playEffect: (type, p) => { window.rumbles.push({ type, ...p }); return Promise.resolve('complete'); }, reset: () => Promise.resolve() },
      };
    };
    window.press = (i, value = 1) => { window.fake.buttons[i] = { pressed: value > 0, touched: value > 0, value }; };
    window.axes = (...a) => { window.fake.axes = [...a, 0, 0, 0, 0].slice(0, 4); };
  });
  await page.goto('http://localhost:5173/tests/flight.html?manual', { waitUntil: 'load' });
  await page.waitForFunction('window.simReady', { timeout: 20000 });
  await page.evaluate(() => { for (const name of ['ui:apply', 'input:captured']) sim.bus.on(name, (data) => sim.events.push({ name, data })); });
  /** Runs code in the page; `step(seconds)` advances input only; returns [result, event names since the last call]. */
  const go = (code) => page.evaluate(`(() => {
    const { input, events, settings } = sim; events.length = 0;
    const step = (s = 1 / 60, fps = 60) => { for (let i = 0; i < Math.max(1, Math.round(s * fps)); i++) input.update(1 / fps); };
    const names = () => events.map((e) => e.name + (e.data?.dir ? ':' + e.data.dir : '') + (e.data?.device ? ':' + e.data.device + ':' + e.data.connected : ''));
    ${code}
  })()`);
  const test = async (name, fn) => {
    try {
      // Every test starts unplugged, in the game, with nothing held.
      await go('sim.bus.quiet = true; window.fake = null; settings.invertY = false; settings.sensitivity = 1; settings.rumble = 1; settings.mouseSteer = false; settings.ltMode = "speed"; delete settings.bindings; input.setContext("menu"); step(0.2); input.setContext("game"); step(0.2); rumbles.length = 0;');
      await fn(); passed++; console.log(`ok   ${name}`);
    } catch (err) { failed++; console.log(`FAIL ${name}\n     ${err.message.split('\n').slice(0, 8).join('\n     ')}`); }
  };
  const near = (a, b, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol, `${a} is not near ${b}`);

  await test('steering: dead zone, curve, full deflection, directions, invert', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0);
      const at = (x, y) => { axes(x, y); step(); return [input.state.steerX, input.state.steerY]; };
      const out = { drift: at(0.11, 0.1), edge: at(0.18, 0), half: at(0.56, 0), full: at(1, 0), left: at(-1, 0), diag: at(0.71, 0.71), back: at(0, 1), forward: at(0, -1) };
      settings.invertY = true; out.inverted = at(0, 1); settings.invertY = false;
      settings.sensitivity = 2; out.sensitive = at(0.56, 0); settings.sensitivity = 0.5; out.calm = at(0.56, 0); out.calmFull = at(1, 0);
      return out;`);
    assert.deepEqual(r.drift, [0, 0]);
    assert.ok(r.edge[0] > 0 && r.edge[0] < 0.03, `starts smoothly at the edge: ${r.edge[0]}`);
    assert.ok(r.half[0] > 0.25 && r.half[0] < 0.45, `half stick ${r.half[0]}`);
    assert.equal(r.full[0], 1); assert.equal(r.left[0], -1);
    near(r.diag[0], r.diag[1]); near(Math.hypot(...r.diag), 1, 0.03);
    assert.equal(r.back[1], 1); assert.equal(r.forward[1], -1); assert.equal(r.inverted[1], -1);
    assert.ok(r.sensitive[0] > r.half[0] + 0.1 && r.calm[0] < r.half[0] - 0.1); assert.equal(r.calmFull[0], 1);
  });

  await test('triggers, look stick and action buttons', async () => {
    const r = await go(`plug(); press(9, 0); press(3); step(); press(3, 0); step(); const wake = names(); events.length = 0;
      press(7); step(0.5); const rt = { ...input.state }; press(7, 0); step();
      press(6, 0.04); step(); const t0 = input.state.tuck; press(6, 0.5); step(); const t1 = input.state.tuck; press(6, 1); step(); const t2 = input.state.tuck; press(6, 0);
      axes(0, 0, 1, -1); step(); const look = [input.state.lookX, input.state.lookY]; axes(0, 0, 0, 0);
      for (const b of [3, 2, 8, 0, 1]) { press(b); step(0.5); press(b, 0); step(); }
      settings.ltMode = 'turn'; step(); const u0 = input.state.tuck; press(6, 0.5); step(); const u1 = input.state.tuck; press(6, 1); step(); const u2 = input.state.tuck; press(6, 0); settings.ltMode = 'speed';
      return { wake, rt, swapped: [u0, u1, u2], t0, t1, t2, look, actions: names() };`);
    assert.deepEqual(r.wake.filter((n) => !n.startsWith('input:device')), [], 'the waking press does nothing in a run');
    assert.deepEqual(r.rt, IDLE, 'RT does nothing');
    assert.equal(r.swapped[0], 1, 'swapped: folded until LT is held'); near(r.swapped[1], 0.51, 0.03); assert.equal(r.swapped[2], 0);
    assert.equal(r.t0, 0); near(r.t1, 0.49, 0.03); assert.equal(r.t2, 1);
    assert.ok(r.look[0] > 0.6 && r.look[1] > 0.6, 'stick up looks up');
    assert.deepEqual(r.actions, ['input:camera', 'input:respawn', 'input:restart'], 'one event per press');
  });

  await test('tricks and slow time: held buttons on the controller and the keyboard', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0); step();
      const get = () => { const { backflip, twist, focus } = input.state; return [backflip, twist, focus].map(Number).join(''); };
      const out = []; for (const b of [0, 1, 5]) { press(b); step(0.2); out.push(get()); press(b, 0); step(); out.push(get()); } return out;`);
    assert.deepEqual(r, ['100', '000', '010', '000', '001', '000']);
    const keys = [];
    for (const k of ['Space', 'KeyC', 'KeyF']) {
      await page.keyboard.down(k); keys.push(await go('step(); const s = input.state; return [s.backflip, s.twist, s.focus].map(Number).join("");')); await page.keyboard.up(k);
    }
    assert.deepEqual(keys, ['100', '010', '001']);
    // Pressed and let go between two frames: still seen, once.
    await page.keyboard.press('Space');
    assert.deepEqual(await go('step(); const a = input.state.backflip; step(); return [a, input.state.backflip];'), [true, false]);
  });

  await test('buttons can be moved: tuck on a button, tricks on triggers, events follow', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0); step();
      settings.bindings = { pad: { backflip: 7, twist: 11, focus: 12, tuck: 0, camera: 1, respawn: 6, restart: 2 } };
      const get = () => { const s = input.state; return [s.backflip, s.twist, s.focus, s.tuck].map(Number).join(''); };
      const hold = (b, v = 1) => { press(b, v); step(0.1); const g = get(); press(b, 0); step(); return g; };
      const out = { rt: hold(7), r3: hold(11), up: hold(12), a: hold(0), half: hold(6, 0.5) }; events.length = 0;
      for (const b of [1, 6, 2, 3, 8]) hold(b); out.events = names();
      settings.ltMode = 'turn'; step(); out.free = input.state.tuck; out.held = hold(0); 
      settings.ltMode = 'speed'; settings.bindings = { pad: { tuck: 7, focus: 6 } }; step(); press(7, 0.5); step(); out.analogue = input.state.tuck; press(7, 0);
      return out;`);
    assert.deepEqual([r.rt, r.r3, r.up, r.a, r.half], ['1000', '0100', '0010', '0001', '0000']);
    assert.deepEqual(r.events, ['input:camera', 'input:respawn', 'input:restart'], 'the old buttons do nothing any more');
    assert.equal(r.free, 1); assert.equal(r.held, '0000', 'swapped tuck works on a button too');
    near(r.analogue, 0.49, 0.03);
  });

  await test('keys can be moved: arrows steer until they get another job, both Shifts until tuck moves', async () => {
    const held = async (code, key, read) => { await go(code); await page.keyboard.down(key); const v = await go(`step(0.8); return input.state.${read};`); await page.keyboard.up(key); await go('step(1);'); return v; };
    near(await held('', 'ArrowRight', 'steerX'), 1); near(await held('', 'ShiftRight', 'tuck'), 1); near(await held('', 'ShiftLeft', 'tuck'), 1);
    const moved = 'settings.bindings = { keys: { left: "KeyJ", right: "KeyL", backflip: "ArrowRight", tuck: "KeyT", camera: "ShiftRight" } };';
    near(await held(moved, 'KeyL', 'steerX'), 1); near(await held(moved, 'ArrowLeft', 'steerX'), -1); near(await held(moved, 'KeyD', 'steerX'), 0);
    near(await held(moved, 'ArrowRight', 'steerX'), 0); assert.equal(await held(moved, 'ArrowRight', 'backflip'), true);
    near(await held(moved, 'KeyT', 'tuck'), 1); near(await held(moved, 'ShiftLeft', 'tuck'), 0);
    await go(moved); await page.keyboard.press('ShiftRight'); await page.keyboard.press('KeyV');
    assert.deepEqual(await page.evaluate(() => sim.events.map((x) => x.name)), ['input:camera']);
  });

  await test('listening for a button: the press is reported and does nothing else, Menu and Esc cancel', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0); step(); input.setContext('menu'); step(); events.length = 0;
      const listen = () => { events.length = 0; sim.bus.emit('input:capture', { on: true }); };
      const seen = () => events.map((e) => e.name === 'input:captured' ? JSON.stringify(e.data) : e.name + (e.data?.dir ?? ''));
      const out = {}, tap = (b) => { press(b); step(0.8); press(b, 0); step(); };
      press(0); step(); listen(); step(0.8); out.held = seen(); press(0, 0); step(); 
      for (const b of [0, 1, 5, 7, 13, 2, 9]) { listen(); tap(b); out[b] = seen(); }
      events.length = 0; axes(0, 0.9); listen(); step(1); out.stick = seen(); axes(0, 0); step(); sim.bus.emit('input:capture', { on: false }); events.length = 0;
      tap(13); tap(2); out.after = seen();
      listen(); window.fake = null; step(); out.unplugged = seen(); return out;`);
    assert.deepEqual(r.held, [], 'the press that started it does not count');
    for (const b of [0, 1, 5, 7, 13, 2]) assert.deepEqual(r[b], [`{"device":"pad","input":${b}}`], `button ${b}`);
    assert.deepEqual(r[9], ['{"device":null}']); assert.deepEqual(r.stick, []);
    assert.equal(r.after[0], 'ui:navdown'); assert.equal(r.after.at(-1), 'ui:apply');
    assert.ok(r.unplugged.includes('{"device":null}'), r.unplugged.join());
    for (const k of ['Enter', 'ArrowDown', 'KeyF', 'ControlLeft', 'Escape']) {
      await page.evaluate(() => { sim.bus.emit('input:capture', { on: true }); sim.events.length = 0; });
      await page.keyboard.down(k); await page.evaluate(() => { for (let i = 0; i < 40; i++) sim.input.update(1 / 60); });
      const e = await page.evaluate(() => sim.events.filter((x) => x.name !== 'input:device').map((x) => x.name + JSON.stringify(x.data))); await page.keyboard.up(k);
      assert.deepEqual(e, [k === 'Escape' ? 'input:captured{"device":null}' : `input:captured{"device":"keys","input":"${k}"${k === 'ControlLeft' ? ',"refused":true' : ''}}`]);
    }
  });

  await test('menu navigation: d-pad, stick, hold to repeat, same speed at any frame rate', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0); input.setContext('menu'); step(); events.length = 0;
      press(13); step(1, 60); press(13, 0); step(); const at60 = names(); events.length = 0;
      press(13); step(1, 240); press(13, 0); step(); const at240 = names(); events.length = 0;
      axes(0.9, 0.2); step(0.1); axes(0.2, 0.1); step(0.1); axes(0, -0.8); step(0.1); axes(0, 0); step(); const stick = names(); events.length = 0;
      press(0); step(0.8); press(0, 0); step(); press(1); step(0.8); press(1, 0); step();
      for (const b of [4, 5]) { press(b); step(0.8); press(b, 0); step(); }
      return { at60, at240, stick, buttons: names(), idle: { ...input.state } };`);
    assert.ok(r.at60.every((n) => n === 'ui:nav:down'));
    assert.ok(r.at60.length >= 6 && r.at60.length <= 8, `${r.at60.length} moves in 1 s`);
    assert.ok(Math.abs(r.at60.length - r.at240.length) <= 1);
    assert.deepEqual(r.stick, ['ui:nav:right', 'ui:nav:up']);
    assert.deepEqual(r.buttons, ['ui:confirm', 'ui:back', 'ui:tab:-1', 'ui:tab:1'], 'one event per press, LB and RB too');
    assert.deepEqual(r.idle, IDLE);
  });

  await test('held buttons do not leak between menu and game', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0); step(); input.setContext('menu'); step(); events.length = 0;
      press(7); press(6); press(2); press(1, 0); step(); input.setContext('game'); events.length = 0; step(0.5);
      const leaked = { ...input.state, events: names() };
      press(7, 0); press(6, 0); press(2, 0); step(); press(7); press(6); step(); const again = { ...input.state };
      press(13); press(0); axes(0, 1); step(); input.setContext('menu'); events.length = 0; step(1); const menuLeak = names();
      press(13, 0); axes(0, 0); step(); press(13); step(); 
      return { leaked, again, menuLeak, fresh: names() };`);
    assert.equal(r.leaked.tuck, 0); assert.deepEqual(r.leaked.events, []);
    assert.equal(r.again.tuck, 1);
    assert.deepEqual(r.menuLeak, []); assert.deepEqual(r.fresh, ['ui:nav:down']);
  });

  await test('menu button pauses, and closes the pause menu again', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0); step(); events.length = 0;
      press(9); step(1); const a = names(); const ctx = input.context; press(9, 0); step(); events.length = 0; press(9); step(); return { a, ctx, b: names() };`);
    assert.deepEqual(r.a, ['input:pause']); assert.equal(r.ctx, 'menu'); assert.deepEqual(r.b, ['ui:back']);
  });

  await test('unplugging mid-run pauses; plugging back in works', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0); axes(1, 0); press(7); step(); events.length = 0;
      window.fake = null; step(0.2); const out = names(), s = { ...input.state }, connected = input.connected; events.length = 0;
      plug(); press(0); step(); press(0, 0); step(); return { out, s, connected, back: names(), device: input.device, now: input.connected };`);
    assert.deepEqual(r.out, ['input:device:keyboard:false', 'input:pause']);
    assert.equal(r.s.steerX, 0); assert.equal(r.connected, false);
    assert.ok(r.back.includes('input:device:xbox:true') && !r.back.includes('ui:confirm')); assert.equal(r.device, 'xbox'); assert.equal(r.now, true);
  });

  await test('unplugging while the keyboard is in use does not pause', async () => {
    await go('plug(); step();');
    await page.keyboard.press('KeyW');
    const r = await go('window.fake = null; step(); return names();');
    assert.deepEqual(r, ['input:device:keyboard:false']);
  });

  await test('stick drift never takes over from the keyboard; real input does', async () => {
    await go('plug(); step();');
    await page.keyboard.down('KeyD');
    const r = await go(`const d = input.device; events.length = 0;
      for (let i = 0; i < 300; i++) { axes(0.3 + 0.05 * Math.sin(i), 0.25, 0.2, -0.2); step(); }
      const drift = names(), steer = input.state.steerX; axes(0.9, 0); step(); return { d, drift, steer, real: names(), x: input.state.steerX };`);
    await page.keyboard.up('KeyD');
    assert.equal(r.d, 'keyboard'); assert.deepEqual(r.drift, []); assert.equal(r.steer, 1);
    assert.deepEqual(r.real, ['input:device:xbox:true']); assert.ok(r.x > 0.7);
  });

  await test('the pointer hides for the controller and returns for the mouse, in menus and in flight', async () => {
    const look = () => page.evaluate(() => ({ device: sim.input.device, cursor: document.documentElement.classList.contains('pad-in-use') ? 'none' : 'shown', canvas: sim.input.device === 'xbox' ? 'none' : getComputedStyle(document.querySelector('canvas')).cursor }));
    const settle = () => new Promise((r) => setTimeout(r, 350)), pad = 'press(0); step(); press(0, 0); step();';
    await page.mouse.move(300, 300);
    await go('input.setContext("menu"); plug(); step();');
    assert.deepEqual(await look(), { device: 'xbox', cursor: 'none', canvas: 'none' }, 'connecting');
    await settle(); await page.mouse.move(303, 300); await settle(); assert.equal((await look()).device, 'xbox', 'a nudge');
    await page.mouse.move(330, 310);
    let s = await look(); assert.equal(s.device, 'keyboard'); assert.notEqual(s.cursor, 'none');
    await go(pad); assert.equal((await look()).cursor, 'none', 'a button');
    await page.keyboard.press('KeyM'); assert.equal((await look()).device, 'keyboard', 'any key');
    await go('axes(0.9, 0); step(); axes(0, 0); step();'); assert.equal((await look()).cursor, 'none', 'the stick');
    await page.mouse.down(); await page.mouse.up(); assert.equal((await look()).device, 'keyboard', 'a click');
    await go(pad); await page.mouse.wheel({ deltaY: 50 }); await settle(); assert.equal((await look()).device, 'keyboard', 'the wheel');
    await go('step(0.2); input.setContext("game"); step(0.2);' + pad + 'axes(0.6, 0); step();'); await settle();
    await page.mouse.move(420, 340); assert.equal((await look()).device, 'xbox', 'steering with the stick wins');
    await go('axes(0, 0); step();'); await settle(); await page.mouse.move(500, 380);
    s = await look(); assert.equal(s.device, 'keyboard', 'mouse in flight'); assert.equal(s.canvas, 'none', 'never a pointer in flight');
  });

  await test('keyboard: steering ramps, W is nose down, tuck, actions', async () => {
    for (const k of ['KeyS', 'ArrowLeft', 'Space', 'ShiftLeft']) await page.keyboard.down(k);
    const r = await go('step(1 / 60); const a = { ...input.state }; step(0.6); return { a, b: { ...input.state } };');
    for (const k of ['KeyS', 'ArrowLeft', 'Space', 'ShiftLeft']) await page.keyboard.up(k);
    assert.ok(r.a.steerX < 0 && r.a.steerX > -0.4, `eases in: ${r.a.steerX}`);
    near(r.b.steerX, -1); near(r.b.steerY, 1); assert.equal('boost' in r.b, false); near(r.b.tuck, 1);
    await page.keyboard.down('ShiftLeft'); const sw = await go('settings.ltMode = "turn"; step(0.6); const held = input.state.tuck; return held;'); await page.keyboard.up('ShiftLeft');
    const free = await go('step(0.6); const t = input.state.tuck; settings.ltMode = "speed"; return t;'); near(sw, 0); near(free, 1);
    await page.keyboard.down('KeyW');
    const w = await go('step(0.6); return input.state.steerY;'); await page.keyboard.up('KeyW');
    near(w, -1);
    await go('');
    for (const k of ['KeyV', 'KeyX', 'KeyR', 'Escape']) await page.keyboard.press(k);
    const e = await page.evaluate(() => sim.events.map((x) => x.name));
    assert.deepEqual(e, ['input:camera', 'input:respawn', 'input:restart', 'input:pause']);
  });

  await test('keyboard menus, and Enter held into a run does nothing', async () => {
    await go('input.setContext("menu"); step(0.1);');
    await page.keyboard.down('ArrowDown'); const nav = await page.evaluate(() => { for (let i = 0; i < 60; i++) sim.input.update(1 / 60); return sim.events.splice(0).map((e) => e.name + ':' + e.data.dir); }); await page.keyboard.up('ArrowDown');
    await go('step();'); for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown'); assert.equal(await page.evaluate(() => sim.events.length), 3, 'three taps within one frame');
    assert.ok(nav.length >= 6 && nav.length <= 8 && nav.every((n) => n === 'ui:nav:down'), nav.join());
    await go(''); await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
    assert.deepEqual(await page.evaluate(() => sim.events.map((x) => x.name)), ['ui:confirm', 'ui:back']);
    await go('step();'); await page.keyboard.down('ShiftLeft');
    const leak = await go('input.setContext("game"); step(0.3); return input.state.tuck;'); await page.keyboard.up('ShiftLeft');
    assert.equal(leak, 0);
    await go('input.setContext("menu"); step(0.1);'); await page.keyboard.press('KeyQ'); await page.keyboard.press('KeyE');
    assert.deepEqual(await page.evaluate(() => sim.events.map((x) => x.name + x.data.dir)), ['ui:tab-1', 'ui:tab1']);
  });

  await test('losing window focus releases everything and pauses', async () => {
    await page.keyboard.down('KeyD'); await page.keyboard.down('ShiftLeft');
    const r = await go('step(0.5); const before = { ...input.state }; window.dispatchEvent(new Event("blur")); step(); const n = names(); input.setContext("game"); step(0.3); return { before, n, after: { ...input.state } };');
    await page.keyboard.up('KeyD'); await page.keyboard.up('ShiftLeft');
    near(r.before.tuck, 1); assert.deepEqual(r.n, ['input:pause']);
    assert.deepEqual([r.after.steerX, r.after.tuck], [0, 0]);
  });

  await test('mouse steering through pointer lock, and leaving the lock pauses once', async () => {
    await go('settings.mouseSteer = true; step(1);');
    await page.bringToFront();
    await page.mouse.move(400, 250); await page.mouse.down(); await page.mouse.up();
    await page.waitForFunction('sim.input.pointerLocked', { timeout: 4000 });
    const r = await page.evaluate(() => {
      const move = (movementX, movementY) => window.dispatchEvent(new MouseEvent('mousemove', { movementX, movementY }));
      move(100, 0); move(100, 60); sim.input.update(1 / 60);
      const s = { ...sim.input.state };
      for (let i = 0; i < 40; i++) move(100, 0);
      sim.input.update(1 / 60); const max = sim.input.state.steerX;
      for (let i = 0; i < 240; i++) sim.input.update(1 / 60);
      const rest = sim.input.state.steerX;
      sim.events.length = 0;
      return { s, max, rest };
    });
    assert.ok(r.s.steerX > 0.5 && r.s.steerY > 0.1, JSON.stringify(r.s)); assert.ok(r.max > 0.95 && r.max <= 1); assert.ok(r.rest < 0.05);
    await page.evaluate(() => document.exitPointerLock());
    await page.waitForFunction('!sim.input.pointerLocked', { timeout: 4000 });
    await page.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' })); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape' })); });
    assert.deepEqual(await page.evaluate(() => sim.events.map((e) => e.name)), ['input:pause'], 'the Esc that left the lock must not close the pause menu');
  });

  await test('opening a menu lets go of the mouse without a second pause', async () => {
    await go('settings.mouseSteer = true; step(1);');
    await new Promise((r) => setTimeout(r, 1400)); // Chrome's cool-down after a lock is released
    await page.mouse.down(); await page.mouse.up();
    await page.waitForFunction('sim.input.pointerLocked', { timeout: 4000 });
    await go('input.setContext("menu");');
    await page.waitForFunction('!sim.input.pointerLocked', { timeout: 4000 });
    assert.deepEqual(await page.evaluate(() => sim.events.map((e) => e.name)), []);
  });

  await test('rumble: scaled, off at zero, strong effects win, silent on keyboard', async () => {
    const r = await go(`plug(); press(0); step(); press(0, 0); step(); settings.rumble = 0.5;
      input.rumble(1, 0.6, 320); input.rumble(0.15, 0.6, 110); const a = rumbles.splice(0); 
      settings.rumble = 0; input.rumble(1, 1, 100); const b = rumbles.splice(0); settings.rumble = 1;
      fake.vibrationActuator = undefined; input.rumble(1, 1, 100);
      fake.vibrationActuator = { playEffect: () => Promise.reject(new Error('no')) }; input.rumble(1, 1, 100); return { a, b };`);
    assert.equal(r.a.length, 1); assert.equal(r.a[0].type, 'dual-rumble'); near(r.a[0].strongMagnitude, 0.5); near(r.a[0].weakMagnitude, 0.3); assert.equal(r.a[0].duration, 320);
    assert.deepEqual(r.b, []);
  });

  const problems = page.problems.filter((p) => !/404|favicon/.test(p));
  if (problems.length) { failed++; console.log('Console problems:\n' + problems.join('\n')); }
} finally { await browser.close(); }
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
