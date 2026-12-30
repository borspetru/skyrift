// node --test tests/tricks.test.mjs     Backflips, twists and slow time: when, how long, what they pay, and that they change nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Mesh, Vector3 } from 'three';
import { EventBus } from '../src/core/events.js';
import { FIXED_DT } from '../src/core/constants.js';
import { FlightModel } from '../src/flight/FlightModel.js';
import { createCourse } from '../src/courses/CourseRuntime.js';
import { buildRoute } from '../src/courses/route.js';
import { Focus, FOCUS } from '../src/modes/Focus.js';
import { Scoring, SCORING } from '../src/modes/Scoring.js';
import { Session } from '../src/modes/Session.js';
import { Tricks, TRICKS, TRICK_RULES } from '../src/modes/Tricks.js';

const EVENTS = ['trick:start', 'trick:land', 'trick:cancel', 'trick:denied', 'focus:on', 'focus:off', 'focus:empty', 'run:crash', 'run:respawn', 'run:finish'];
function recorder() {
  const bus = new EventBus(), events = [];
  for (const n of EVENTS) bus.on(n, (d) => events.push([n, d]));
  return { bus, events, count: (n) => events.filter((e) => e[0] === n).length, last: (n) => events.filter((e) => e[0] === n).at(-1)?.[1] };
}

// ---- the rules by themselves, with a made-up flight ----

const LEVEL = { pitch: 0, roll: 0, speed: 35, steerX: 0, stalled: false, vel: { y: -3 } };
const CLIMB = { ...LEVEL, pitch: 0.55, vel: { y: 16 } };
const RIGHT = { ...LEVEL, roll: -0.95, steerX: 0.9 }, LEFT = { ...LEVEL, roll: 0.95, steerX: -0.9 };
const steps = (seconds) => Math.round(seconds / FIXED_DT);

function rules() {
  const r = recorder(), tricks = new Tricks({ bus: r.bus });
  const run = (seconds, flight, input = {}) => { for (let i = 0; i < steps(seconds); i++) tricks.step(FIXED_DT, { steerX: 0, steerY: 0, tuck: 0, ...input }, flight); };
  run(0.05, LEVEL);
  return { ...r, tricks, run };
}

test('a backflip needs a steep climb, a twist a hard turn', () => {
  const { tricks, run } = rules();
  for (const flat of [LEVEL, { ...CLIMB, pitch: 0.3 }, { ...CLIMB, vel: { y: 5 } }, { ...CLIMB, speed: 18 }, { ...CLIMB, stalled: true },
    { ...RIGHT, roll: -0.5 }, { ...RIGHT, steerX: 0.4 }, { ...RIGHT, speed: 17 }, { ...RIGHT, steerX: -0.9 }]) {
    run(0.5, flat); assert.equal(tricks.ready, null, JSON.stringify(flat));
  }
  run(0.05, CLIMB); assert.equal(tricks.ready, 'backflip');
  run(0.5, LEVEL); assert.equal(tricks.ready, null);
  run(0.05, RIGHT); assert.equal(tricks.ready, null, 'a short correction is not a hard turn');
  run(0.1, RIGHT); assert.equal(tricks.ready, 'twist');
});

test('circling hard never gets too slow for a twist', () => {
  for (const speed of [18, 30]) {
    const { tricks } = rules(), flight = new FlightModel(), input = { steerX: 1, steerY: 0, tuck: 0 };
    flight.reset({ pos: new Vector3(0, 900, 0), yaw: 0, speed });
    for (let i = 0; i < steps(20); i++) {
      flight.step(FIXED_DT, input); tricks.step(FIXED_DT, input, flight.state);
      if (i > steps(6)) assert.equal(tricks.ready, 'twist', `after ${(i * FIXED_DT).toFixed(1)} s at ${flight.state.speed.toFixed(1)} m/s`);
    }
  }
});

test('the prompt does not flicker at the edge and stays a moment longer', () => {
  const { tricks, run } = rules();
  run(0.05, CLIMB);
  for (let i = 0; i < 60; i++) { run(FIXED_DT, { ...CLIMB, pitch: i % 2 ? 0.37 : 0.39 }); assert.equal(tricks.ready, 'backflip'); }
  run(0.2, LEVEL); assert.equal(tricks.ready, 'backflip');
  run(0.1, LEVEL); assert.equal(tricks.ready, null);
});

test('starts on the press, turns the way the player turns, lasts its time and lands once', () => {
  for (const [id, flight, dir] of [['backflip', CLIMB, 1], ['twist', RIGHT, 1], ['twist', LEFT, -1]]) {
    const { tricks, run, count, last } = rules();
    run(0.2, flight);
    run(FIXED_DT, flight, { [id]: true });
    assert.deepEqual(last('trick:start'), { id, dir, duration: TRICKS[id].duration });
    assert.equal(tricks.ready, null);
    let landed = 0, n = 0;
    while (tricks.state.id && n < 1000) { run(FIXED_DT, LEVEL, { [id]: true }); n++; if (tricks.landed) landed++; }
    assert.equal(landed, 1); assert.ok(Math.abs(n * FIXED_DT - TRICKS[id].duration) < 0.02, `${n * FIXED_DT} s`);
    run(3, flight, { [id]: true });
    assert.equal(count('trick:start'), 1, 'holding the button does not repeat it');
  }
});

test('a press may come a little early; too early says no', () => {
  const a = rules();
  a.run(FIXED_DT, LEVEL, { backflip: true }); a.run(0.15, LEVEL); a.run(0.02, CLIMB);
  assert.equal(a.count('trick:start'), 1); assert.equal(a.count('trick:denied'), 0);
  const b = rules();
  b.run(FIXED_DT, LEVEL, { backflip: true }); b.run(0.3, LEVEL); b.run(0.1, CLIMB);
  assert.equal(b.count('trick:start'), 0); assert.equal(b.count('trick:denied'), 1); assert.equal(b.last('trick:denied').id, 'backflip');
  const c = rules();
  c.run(0.3, CLIMB); c.run(0.3, CLIMB, { twist: true });
  assert.equal(c.last('trick:denied').id, 'twist', 'the other trick is not possible here');
});

test('rest between tricks: silent, and a press at its end still counts', () => {
  const { tricks, run, count } = rules();
  const flip = () => { run(FIXED_DT, CLIMB, { backflip: true }); run(FIXED_DT, CLIMB); };
  run(0.1, CLIMB); flip(); run(TRICKS.backflip.duration, CLIMB);
  assert.equal(tricks.state.id, null); assert.equal(tricks.ready, null);
  flip(); run(0.3, CLIMB); assert.equal(count('trick:start'), 1); assert.equal(count('trick:denied'), 0);
  run(TRICK_RULES.cooldown - 0.45, CLIMB); flip(); run(0.2, CLIMB);
  assert.equal(count('trick:start'), 2);
});

test('buttons held since before do nothing until pressed again', () => {
  const { tricks, run, count } = rules();
  tricks.release();
  run(1, CLIMB, { backflip: true }); assert.equal(count('trick:start') + count('trick:denied'), 0);
  run(FIXED_DT, CLIMB); run(FIXED_DT, CLIMB, { backflip: true }); assert.equal(count('trick:start'), 1);
});

test('the stick is softer during a trick and untouched otherwise', () => {
  const { tricks, run } = rules(), input = { steerX: 1, steerY: -1, tuck: 0.5, lookX: 0.2, lookY: 0.1 };
  assert.equal(tricks.step(FIXED_DT, input, LEVEL), input, 'the very same object');
  run(0.1, CLIMB); run(FIXED_DT, CLIMB, { backflip: true });
  const soft = tricks.step(FIXED_DT, input, CLIMB);
  assert.deepEqual(soft, { ...input, steerX: TRICK_RULES.steering, steerY: -TRICK_RULES.steering });
});

test('points: with the combo, less for the same trick, fresh again after a while', () => {
  const s = new Scoring();
  assert.equal(s.trick('backflip', 300, 0), 300); assert.equal(s.combo, 2);
  assert.equal(s.trick('twist', 150, 2), 300, 'another trick pays in full'); assert.equal(s.combo, 3);
  assert.equal(s.trick('backflip', 300, 4), Math.round(300 * SCORING.trickRepeat[1] * 3));
  const paid = [6, 8, 10, 12].map((t) => { s.combo = 1; s.trick('backflip', 300, t); return s.trickShare; });
  assert.deepEqual(paid, [SCORING.trickRepeat[2], SCORING.trickRepeat[3], SCORING.trickRepeat[3], SCORING.trickRepeat[3]]);
  assert.equal(s.combo, 1, 'worn out tricks do not feed the combo');
  s.trick('backflip', 300, 12 + SCORING.trickFresh * 4); assert.equal(s.trickShare, 1);
  s.combo = 10; assert.equal(s.trick('twist', 150, 200), 150 * SCORING.trickComboMax);
  s.reset(); assert.equal(s.trick('backflip', 300, 0), 300);
});

// ---- slow time by itself ----

test('slow time: enough in the meter, drains in real time, ends by itself or on a second press', () => {
  const r = recorder(), f = new Focus({ bus: r.bus }), frame = 1 / 60;
  const wait = (seconds, input = {}, allowed) => { for (let i = 0; i < Math.round(seconds / frame); i++) f.update(frame, input, allowed); };
  assert.equal(f.update(frame, {}), 1); assert.equal(f.meter, FOCUS.start);
  f.add(5); assert.equal(f.meter, 1);
  f.update(frame, { focus: true }); assert.ok(f.on); assert.equal(r.count('focus:on'), 1);
  wait(FOCUS.ease + 0.05, { focus: true }); assert.ok(Math.abs(f.scale - FOCUS.slow) < 1e-9);
  wait(FOCUS.lasts - 0.5); assert.ok(f.on, 'not over yet');
  wait(0.4); assert.ok(!f.on); assert.equal(f.meter, 0); assert.equal(r.count('focus:off'), 1);
  wait(0.3); assert.equal(f.update(frame, {}), 1);
  f.update(frame, { focus: true }); assert.ok(!f.on); assert.equal(r.count('focus:empty'), 1);
  f.update(frame, {}); f.add(FOCUS.need);
  f.update(frame, { focus: true }); f.update(frame, {}); assert.ok(f.on);
  f.update(frame, { focus: true }); assert.ok(!f.on); assert.ok(f.meter > 0.2);
  f.add(1); f.update(frame, {}); f.update(frame, { focus: true }, false); assert.ok(!f.on, 'only while flying');
});

test('slow time drains the same at any frame rate', () => {
  const left = [30, 60, 144, 240].map((fps) => {
    const f = new Focus({ bus: new EventBus() }); f.add(1); f.update(1 / fps, {});
    f.update(1 / fps, { focus: true });
    for (let i = 1; i < fps * 2; i++) f.update(1 / fps, {});
    return f.meter;
  });
  for (const m of left) assert.ok(Math.abs(m - (1 - 2 / FOCUS.lasts)) < 1e-9, String(m));
});

// ---- in a run ----

const NEUTRAL = { steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0 };
const wall = (z) => (ctx) => { const m = new Mesh(new BoxGeometry(600, 900, 2)); m.position.set(0, 300, z); ctx.addMesh(m); };
async function makeSession(mode = 'score', build = () => {}, end = -900) {
  const r = recorder(), y = (z) => 300 + z * 0.1;
  const { path, rings } = buildRoute([[0, 300, 0], { at: [0, y(end), end], ring: { type: 'finish' } }, [0, y(end - 200), end - 200]]);
  const def = { id: 'test', name: 'Test', order: 0, assets: [], env: {}, start: { pos: [0, 300, 0], yaw: 0, speed: 30 }, rings, path, build, bounds: { min: [-900, -400, -1500], max: [900, 900, 300] } };
  const flight = new FlightModel(), course = await createCourse(def, {});
  return { ...r, course, flight, session: new Session({ bus: r.bus, course, flight, mode }) };
}
/** Dive, pull up hard, flip as soon as the game says so. */
const flipper = (s) => {
  const input = { ...NEUTRAL };
  return () => {
    input.steerY = s.t < 0 ? 0 : s.t < 1 ? -0.8 : s.t < 3 ? 1 : 0;
    input.backflip = s.tricks.ready === 'backflip';
    return input;
  };
};
const fly = (s, seconds, control, until) => { for (let i = 0; i < steps(seconds) && !until?.(); i++) s.step(FIXED_DT, control()); };

test('pulling up hard after a dive earns a backflip: points, a push and slow time', async () => {
  const { session: s, flight, count, last } = await makeSession();
  fly(s, 12, flipper(s), () => s.tricks.state.id);
  assert.equal(s.tricks.state.id, 'backflip'); assert.equal(s.hud.trick, 'backflip'); assert.equal(s.hud.trickReady, null);
  const meter = s.focus.meter, up = flight.state.pos.y;
  fly(s, 2, flipper(s), () => count('trick:land'));
  assert.deepEqual(last('trick:land'), { id: 'backflip', points: 300 });
  assert.equal(s.scoring.score, 300); assert.ok(flight.state.boost > 0.4); assert.ok(Math.abs(s.focus.meter - meter - TRICKS.backflip.charge) < 1e-9);
  assert.ok(flight.state.pos.y > up && !flight.state.stalled, 'the flight goes on upwards');
});

test('a crash during a trick still kills, pays nothing and ends the trick', async () => {
  const free = await makeSession();
  fly(free.session, 12, flipper(free.session), () => free.session.tricks.state.id);
  const z = free.flight.state.pos.z - 12;
  const { session: s, count, last } = await makeSession('time', wall(z));
  s.focus.add(1); s.slowTime(1 / 60, {});
  fly(s, 12, flipper(s), () => s.tricks.state.id);
  s.slowTime(1 / 60, { focus: true }); assert.ok(s.hud.focusOn);
  fly(s, 2, flipper(s), () => s.state === 'crashed');
  assert.equal(s.state, 'crashed'); assert.equal(count('run:crash'), 1);
  assert.equal(last('trick:cancel').id, 'backflip'); assert.equal(count('trick:land'), 0);
  assert.equal(s.tricks.state.id, null); assert.equal(s.hud.trick, null); assert.ok(!s.focus.on); assert.equal(count('focus:off'), 1);
  fly(s, 2, () => NEUTRAL, () => s.state === 'running'); assert.equal(count('run:respawn'), 1);
});

test('behind the loading screen and in the countdown nothing starts, and held buttons stay ignored', async () => {
  const { session: s, events } = await makeSession(), all = { ...NEUTRAL, backflip: true, twist: true, focus: true };
  s.focus.add(1);
  for (let i = 0; i < 60; i++) assert.equal(s.slowTime(1 / 60, null), 1); // loading: frames are drawn, but no steps and no input
  s.restart(); assert.equal(s.focus.meter, FOCUS.start);
  while (s.state === 'countdown') { assert.equal(s.slowTime(1 / 60, all), 1); s.step(FIXED_DT, all); }
  for (let i = 0; i < 60; i++) { assert.equal(s.slowTime(1 / 60, all), 1); s.step(FIXED_DT, all); }
  assert.deepEqual(events, []);
});

test('respawn, restart and the finish end a trick', async () => {
  for (const how of ['respawn', 'restart']) {
    const { session: s, count } = await makeSession();
    fly(s, 12, flipper(s), () => s.tricks.state.id);
    s[how](); assert.equal(count('trick:cancel'), 1, how); assert.equal(s.tricks.state.id, null);
    assert.equal(s.hud.trick, null);
  }
  const { session: s, count } = await makeSession('time', undefined, -35);
  const twister = () => ({ ...NEUTRAL, steerX: s.flight.state.pos.z < -15 ? 0.9 : 0, twist: s.tricks.ready === 'twist' });
  fly(s, 6, twister, () => s.state === 'finished');
  assert.equal(s.state, 'finished'); assert.equal(count('trick:start'), 1, 'a twist across the line');
  assert.equal(count('trick:cancel'), 1); assert.ok(s.tricks.state.id, 'the body finishes its turn');
  fly(s, 1, () => NEUTRAL); assert.equal(s.tricks.state.id, null); assert.equal(count('trick:land'), 0); assert.equal(count('trick:cancel'), 1);
});

/** The game's own loop: real time in, fixed steps out. */
function play(s, fps, seconds, control, slowAt = Infinity) {
  let acc = 0, real = 0, n = 0; const track = [];
  s.focus.add(1);
  while (s.t < seconds) {
    real += 1 / fps;
    acc += s.slowTime(1 / fps, { focus: s.t >= slowAt && s.t < slowAt + 0.05 }) / fps;
    while (acc >= FIXED_DT && s.t < seconds) { s.step(FIXED_DT, control()); acc -= FIXED_DT; track.push(...s.flight.state.pos.toArray(), s.tricks.state.time); n++; }
  }
  return { real, n, track, score: s.scoring.points };
}

test('the same at any frame rate, with and without slow time: the same steps, only more real time', async () => {
  const runs = [];
  for (const [fps, slowAt] of [[60, Infinity], [30, Infinity], [144, Infinity], [60, 1.5], [144, 1.5]]) {
    const { session: s } = await makeSession();
    runs.push(play(s, fps, 6, flipper(s), slowAt));
  }
  const [first, ...rest] = runs;
  assert.ok(first.track.some((v, i) => i % 4 === 3 && v > 1), 'the run contains a trick');
  for (const r of rest) { assert.deepEqual(r.track, first.track); assert.equal(r.score, first.score); assert.equal(r.n, first.n); }
  assert.ok(Math.abs(rest[0].real - first.real) < 0.1);
  for (const r of rest.slice(2)) assert.ok(r.real > first.real + 1.8, `${r.real} s against ${first.real} s`);
});

test('without tricks nothing changes, and missing fields are fine', async () => {
  const wave = (s) => () => ({ ...NEUTRAL, steerX: Math.sin(s.t * 2), steerY: Math.cos(s.t * 1.7) * 0.8 });
  const a = await makeSession(), b = new FlightModel();
  b.reset(a.course.start);
  const control = wave(a.session);
  while (a.session.state !== 'running') a.session.step(FIXED_DT, control());
  for (let i = 0; i < steps(8); i++) {
    const input = control();
    a.session.step(FIXED_DT, input); b.step(FIXED_DT, input); assert.ok(b.state.pos.equals(a.flight.state.pos), `step ${i}`);
  }
  assert.equal(a.events.length, 0);
});

test('the drawn trick follows between two steps', async () => {
  const { session: s } = await makeSession();
  const out = { id: null, time: 0, duration: 0, dir: 1 };
  assert.equal(s.tricks.sample(0, out), null);
  fly(s, 12, flipper(s), () => s.tricks.state.id);
  assert.equal(s.tricks.sample(FIXED_DT, out).time, 0);
  s.step(FIXED_DT, NEUTRAL);
  assert.ok(Math.abs(s.tricks.sample(FIXED_DT / 2, out).time - FIXED_DT / 2) < 1e-12); assert.equal(out.duration, TRICKS.backflip.duration);
});
