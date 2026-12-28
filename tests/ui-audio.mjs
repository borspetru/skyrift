// Renders the game audio offline and measures it: node tests/ui-audio.mjs
// It checks levels, clipping, NaN, silence, clicks and brightness. It cannot say whether the audio is pleasant.
import { launch, openPage } from '../tools/browser.mjs';

const browser = await launch();
let failed = 0;
try {
  const page = await openPage(browser, 'http://localhost:5173/tests/ui.html?screen=title');
  await page.waitForFunction('window.testReady');
  await page.evaluate(async () => {
    const { AudioEngine } = await import('/src/audio/AudioEngine.js');
    const { EventBus } = await import('/src/core/events.js');
    const RATE = 44100;
    const view = (o) => ({ speed: 30, pitch: 0, roll: 0, tuck: 0, steerX: 0, steerY: 0, boosting: false, stalled: false, pos: { x: 0, y: 0, z: 0 }, quat: { x: 0, y: 0, z: 0, w: 1 }, ...o });

    window.renderAudio = async ({ seconds, settings, course = 'menu', views = [[0, {}]], events = [], from = 0, to = seconds, run = true, noWind = false, dry = false, muteCues = false, hitch = null }) => {
      const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
      const bus = new EventBus();
      const engine = new AudioEngine({ bus, getSettings: () => ({ master: 1, music: 1, sfx: 1, ...settings }), context: ctx });
      if (noWind) engine.wind.update = () => {};
      await engine.setCourse(course);
      if (dry) engine.weather.set(null);
      if (muteCues) { engine.cues.world = ctx.createGain(); engine.cues.reverb = ctx.createGain(); } // everything else still makes room
      if (run) bus.emit('run:start', {});
      const queue = [...events];
      const STEP = 1 / 30;
      for (let k = 0; k * STEP < seconds; k++) {
        const t = k * STEP;
        const tick = () => {
          if (hitch && t > hitch[0] && t < hitch[1]) return;
          let v = views[0][1];
          for (const [at, x] of views) if (t >= at) v = x;
          while (queue.length && queue[0][0] <= t) { const [, name, data] = queue.shift(); if (name === 'pause') engine.setPaused(data); else bus.emit(name, data); }
          engine.update(STEP, view(v));
        };
        if (k === 0) tick(); else ctx.suspend(t).then(() => { tick(); ctx.resume(); });
      }
      const buf = await ctx.startRendering();
      const L = buf.getChannelData(0).subarray(0, Math.ceil(to * RATE)), R = buf.getChannelData(1).subarray(0, Math.ceil(to * RATE)), s0 = Math.floor(from * RATE);
      let peak = 0, sum = 0, bad = 0, dc = 0, jump = 0, quiet = 0, longest = 0;
      for (let i = s0; i < L.length; i++) {
        for (const c of [L, R]) {
          const x = c[i];
          if (!Number.isFinite(x)) { bad++; continue; }
          peak = Math.max(peak, Math.abs(x)); sum += x * x; dc += x;
          if (i > s0) jump = Math.max(jump, Math.abs(x - c[i - 1]));
        }
        if (Math.abs(L[i]) < 1e-4 && Math.abs(R[i]) < 1e-4) { quiet++; longest = Math.max(longest, quiet); } else quiet = 0;
      }
      const n = (L.length - s0) * 2;
      // Share of energy per band, averaged over several windows.
      const N = 4096, bands = [0, 120, 400, 1500, 4000, 8000, 22050], energy = bands.slice(1).map(() => 0);
      let centre = 0, total = 0;
      for (let w = 0; w < 24; w++) {
        const at = s0 + Math.floor(((L.length - s0 - N) * w) / 24), re = new Float64Array(N), im = new Float64Array(N);
        for (let i = 0; i < N; i++) re[i] = (L[at + i] + R[at + i]) * 0.5 * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
        for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) [re[i], re[j]] = [re[j], re[i]]; }
        for (let len = 2; len <= N; len <<= 1) for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) {
          const a = (-2 * Math.PI * k) / len, c = Math.cos(a), s = Math.sin(a), p = i + k, q = p + len / 2;
          const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
          re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
        }
        for (let i = 1; i < N / 2; i++) {
          const f = (i * RATE) / N, e = re[i] * re[i] + im[i] * im[i];
          energy[bands.findIndex((b) => f < b) - 1] += e; centre += f * e; total += e;
        }
      }
      // Loudest 25 ms of the high part only (differences between samples), where a crack has to stand out from the wind.
      const W = Math.round(0.025 * RATE);
      let snap = 0, eL = 0, eR = 0;
      for (let i = s0 + 1; i + W < L.length; i += W) { let e = 0; for (let j = i; j < i + W; j++) e += (L[j] - L[j - 1]) ** 2 + (R[j] - R[j - 1]) ** 2; snap = Math.max(snap, Math.sqrt(e / W / 2)); }
      for (let i = s0; i < L.length; i++) { eL += L[i] * L[i]; eR += R[i] * R[i]; }
      const db = (x) => (x > 0 ? 20 * Math.log10(x) : -999);
      return { snap: db(snap), side: 10 * Math.log10((eR + 1e-12) / (eL + 1e-12)), peak: db(peak), rms: db(Math.sqrt(sum / n)), bad, dc: Math.abs(dc / n), jump, silence: longest / RATE, centre: centre / (total || 1), bands: energy.map((e) => Math.round((100 * e) / (total || 1))) };
    };
  });

  const run = async (name, options, checks = {}) => {
    const r = await page.evaluate((o) => window.renderAudio(o), options);
    const problems = [];
    if (r.bad) problems.push(`${r.bad} NaN`);
    if (r.peak > -0.1) problems.push('clips');
    if (r.dc > 0.01) problems.push(`DC ${r.dc.toFixed(3)}`);
    if (checks.rms && (r.rms < checks.rms[0] || r.rms > checks.rms[1])) problems.push(`level should be ${checks.rms.join('..')}`);
    if (checks.silence !== undefined && r.silence > checks.silence) problems.push('gap');
    if (checks.jump && r.jump > checks.jump) problems.push('click?');
    if (checks.silent && r.peak > -60) problems.push('should be silent');
    if (problems.length) failed++;
    console.log(name.padEnd(30), `peak ${r.peak.toFixed(1).padStart(6)}  rms ${r.rms.toFixed(1).padStart(6)}  centre ${String(Math.round(r.centre)).padStart(5)} Hz  jump ${r.jump.toFixed(3)}  gap ${r.silence.toFixed(2)}s  bands ${r.bands.join('/')}`, problems.length ? `<< ${problems.join(', ')}` : '');
    return r;
  };

  const windOnly = { music: 0 }, musicOnly = { sfx: 0 };
  if (!process.argv.includes('--cues')) { // --cues: only the sounds of places and weather
  const wind = {};
  for (const [name, v] of Object.entries({
    'speed 14 stalled': { speed: 11, stalled: true }, 'speed 20': { speed: 20 }, 'speed 30': { speed: 30 }, 'speed 45': { speed: 45 }, 'speed 60': { speed: 60 },
    'speed 80': { speed: 80 }, '80 dive and tuck': { speed: 80, pitch: -1, tuck: 1 }, '45 hard turn': { speed: 45, steerX: 1, roll: 1 },
  })) wind[name] = await run(`wind ${name}`, { seconds: 6, from: 1, settings: windOnly, views: [[0, v]] }, { silence: 0.05 });
  const order = ['speed 20', 'speed 30', 'speed 45', 'speed 60', 'speed 80'];
  for (let i = 1; i < order.length; i++) {
    const a = wind[order[i - 1]], b = wind[order[i]];
    if (!(b.rms > a.rms + 0.8 && b.centre > a.centre)) { failed++; console.log(`<< wind does not grow from ${order[i - 1]} to ${order[i]}`); }
  }

  for (const id of ['menu', 'cloud-gardens', 'red-canyon', 'neon-city', 'frost-caverns', 'storm-spire']) {
    const calm = id !== 'menu' && await run(`music ${id} calm`, { seconds: 24, from: 2, course: id, settings: musicOnly, views: [[0, { speed: 24 }]] }, { silence: 1.5, rms: [-40, -14] });
    const full = await run(`music ${id} ${id === 'menu' ? '' : 'intense'}`, { seconds: 24, from: 6, course: id, run: id !== 'menu', settings: musicOnly, views: [[0, { speed: 78, boosting: true }]], events: [[0, 'run:combo', { combo: 8 }]] }, { silence: 1.5, rms: [-32, -12] });
    if (calm && full.rms < calm.rms + 1) { failed++; console.log(`<< ${id} does not build with speed`); }
  }

  const hits = {
    'ring first': ['run:ring', { index: 0, total: 24, type: 'normal' }], 'ring last but one': ['run:ring', { index: 22, total: 24, type: 'boost' }], 'ring finish': ['run:ring', { index: 23, total: 24, type: 'finish' }],
    'near miss': ['run:nearmiss', { distance: 1 }], crash: ['run:crash', { speed: 70 }], respawn: ['run:respawn', {}], stall: ['flight:stall', { on: true }], boost: ['flight:boost', { on: true }], combo: ['run:combo', { combo: 5 }],
    ...Object.fromEntries(['move', 'confirm', 'back', 'denied', 'adjust', 'tick', 'go', 'step', 'medal', 'unlock'].map((s) => [`ui ${s}`, ['ui:sound', { name: s, value: 1 }]])),
  };
  for (const [name, [event, data]] of Object.entries(hits)) await run(`sfx ${name}`, { seconds: 1.6, from: 0.4, settings: windOnly, noWind: true, events: [[0.5, event, data]] }, { rms: [-50, -10] });

  }

  // Places in the course. The player looks along -z, so +x is to the right.
  const expect = (ok, text) => { if (!ok) failed++; console.log(ok ? '   ok  ' : '   FAIL', text); };
  const fast = [[0, { speed: 80, pitch: -0.4 }]], cue = (data, at = 3) => [[at, 'course:cue', data]];
  const alone = { settings: windOnly, noWind: true, dry: true };
  const crack = { type: 'crack', pos: [0, 70, -160], delay: 0 };
  await run('cue crack alone', { seconds: 5, from: 2.95, ...alone, events: cue(crack) }, { rms: [-36, -12] });
  const right = await run('cue crack on the right', { seconds: 5, from: 2.95, ...alone, events: cue({ ...crack, pos: [150, 20, -60] }) });
  const left = await run('cue crack on the left', { seconds: 5, from: 2.95, ...alone, events: cue({ ...crack, pos: [-150, 20, -60] }) });
  expect(right.side > 4 && left.side < -4, `panned: right ${right.side.toFixed(1)} dB, left ${left.side.toFixed(1)} dB`);
  const turned = await run('same, facing the other way', { seconds: 5, from: 2.95, ...alone, views: [[0, { quat: { x: 0, y: 1, z: 0, w: 0 } }]], events: cue({ ...crack, pos: [150, 20, 60] }) });
  expect(turned.side < -4, `panning follows the heading: ${turned.side.toFixed(1)} dB`);
  const near = await run('cue crack at 30 m', { seconds: 5, from: 2.95, ...alone, events: cue({ ...crack, pos: [0, 0, -30] }) }), away = await run('cue crack at 400 m', { seconds: 5, from: 2.95, ...alone, events: cue({ ...crack, pos: [0, 0, -400] }) });
  expect(near.rms > away.rms + 3, 'nearer is louder');
  await run('delayed crack, too early', { seconds: 4, from: 2.5, to: 3.9, ...alone, events: cue({ ...crack, delay: 1 }) }, { silent: true });
  const frost = { seconds: 5, course: 'frost-caverns', views: fast };
  const without = await run('frost, 80 m/s, no crack', { ...frost, from: 2.95, to: 3.4 }), withIt = await run('frost, 80 m/s, crack', { ...frost, from: 2.95, to: 3.4, events: cue(crack) });
  expect(withIt.snap > without.snap + 8, `the crack stands out from wind and music by ${(withIt.snap - without.snap).toFixed(1)} dB`);
  const three = [0, 0.3, 0.6].map((delay) => [3, 'course:cue', { ...crack, delay, land: delay + 3 }]);
  await run('three icicles falling', { ...frost, seconds: 9, from: 2.95, events: three });
  const land = { ...crack, land: 2, landPos: [0, -20, -60] };
  await run('cue shatter alone', { seconds: 8, from: 5.6, ...alone, events: cue(land, 3.65) }, { rms: [-40, -12] });
  await run('restart drops the shatter', { seconds: 8, from: 5.6, ...alone, events: [...cue(land, 3.65), [4.5, 'run:start', {}]] }, { silent: true });
  const thunder = (d) => ({ type: 'thunder', pos: [d * 0.6, 200, -d * 0.8] });
  const close = await run('cue thunder close', { seconds: 9, from: 1.5, ...alone, events: cue(thunder(200), 1) }, { rms: [-34, -10] }), distant = await run('cue thunder 1000 m', { seconds: 11, from: 4, ...alone, events: cue(thunder(1000), 1) }, { rms: [-42, -14] });
  await run('thunder still on its way', { seconds: 4, from: 1.5, to: 3.8, ...alone, events: cue(thunder(1000), 1) }, { silent: true });
  expect(close.rms > distant.rms + 1 && close.centre > distant.centre, 'close thunder is louder and brighter');
  const storm = { seconds: 8, from: 3.9, to: 6.5, course: 'storm-spire', views: [[0, { speed: 45 }]], events: cue(thunder(300), 2.9) };
  const calmSky = await run('storm, thunder muted', { ...storm, muteCues: true }), struck = await run('storm, thunder', storm);
  expect(struck.rms > calmSky.rms + 3, `thunder is louder than the rain, wind and music around it: +${(struck.rms - calmSky.rms).toFixed(1)} dB`);
  await run('cue types nobody knows', { seconds: 4, from: 1.5, ...alone, events: [{ type: 'moo', pos: [0, 0, 0] }, { type: 'constructor' }, { type: '__proto__', pos: null }, {}, null].map((c) => [2, 'course:cue', c]) }, { silent: true });
  await run('crack without a position', { seconds: 5, from: 2.95, ...alone, events: cue({ type: 'crack' }) }, { rms: [-36, -10] });

  const wet = {};
  for (const id of ['neon-city', 'storm-spire', 'frost-caverns', 'cloud-gardens']) {
    wet[id] = await run(`weather ${id}`, { seconds: 7, from: 3, course: id, settings: windOnly, noWind: true }, id === 'cloud-gardens' ? { silent: true } : { rms: [-46, -20], silence: 0.05 });
  }
  expect(wet['storm-spire'].rms > wet['neon-city'].rms + 2, 'the storm rains harder than the city');
  for (const [name, speed] of [['30', 30], ['60', 60]]) {
    const o = { seconds: 6, from: 2, course: 'storm-spire', settings: windOnly, views: [[0, { speed }]] };
    const dry = await run(`storm wind ${name}, no rain`, { ...o, dry: true }), rain = await run(`storm wind ${name}, rain`, o);
    expect(rain.rms - dry.rms < 5, `rain does not bury the wind at ${name} m/s: +${(rain.rms - dry.rms).toFixed(1)} dB`);
  }

  const busy = [];
  for (let i = 0; i < 24; i++) busy.push([1 + i * 0.4, 'run:ring', { index: i, total: 24, type: i % 3 ? 'normal' : 'boost' }], [1.1 + i * 0.4, 'run:nearmiss', { distance: 0.5 }]);
  busy.push([2, 'course:cue', { ...thunder(150) }], [3, 'course:cue', { ...crack, land: 2 }], [3, 'course:cue', { ...crack, pos: [20, 5, 0], land: 2.2 }]);
  busy.push([0.6, 'flight:boost', { on: true }], [0.7, 'run:combo', { combo: 8 }], [6, 'run:crash', { speed: 80 }]);
  busy.sort((a, b) => a[0] - b[0]);
  await run('everything at once', { seconds: 11, course: 'storm-spire', views: [[0, { speed: 90, pitch: -1, tuck: 1, boosting: true }]], events: busy });
  await run('normal play, default volumes', { seconds: 16, from: 2, course: 'cloud-gardens', settings: { master: 0.8, music: 0.6, sfx: 0.85 }, views: [[0, { speed: 34 }], [6, { speed: 60, pitch: -0.5 }], [10, { speed: 40 }]], events: busy.filter((e) => e[1] === 'run:ring').filter((_, i) => i % 5 === 0) }, { rms: [-34, -12] });
  await run('paused, effects only', { seconds: 4, from: 2, settings: windOnly, views: [[0, { speed: 80 }]], events: [[1, 'pause', true]] }, { silent: true });
  await run('paused, music', { seconds: 8, from: 3, course: 'neon-city', settings: musicOnly, views: [[0, { speed: 80 }]], events: [[1, 'pause', true]] }, { rms: [-50, -20] });
  await run('music after a 3 s hitch', { seconds: 10, from: 6.2, course: 'cloud-gardens', settings: musicOnly, views: [[0, { speed: 70 }]], hitch: [2.1, 5.3] }, { rms: [-32, -12], silence: 0.5 });
  await run('muted', { seconds: 3, from: 0.5, settings: { master: 0 }, views: [[0, { speed: 80 }]] }, { silent: true });
  console.log('page problems', page.problems.filter((p) => !p.includes('404')));
} finally { await browser.close(); }
console.log(failed ? `${failed} checks failed` : 'all audio checks passed');
process.exit(failed ? 1 : 0);
