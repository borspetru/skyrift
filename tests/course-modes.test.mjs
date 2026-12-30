// node --test tests/course-modes.test.mjs     Rings, scoring, ghost, session rules, determinism.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Mesh, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { EventBus } from '../src/core/events.js';
import { FIXED_DT } from '../src/core/constants.js';
import { FlightModel } from '../src/flight/FlightModel.js';
import { createCourse } from '../src/courses/CourseRuntime.js';
import { buildRoute, GuidePath } from '../src/courses/route.js';
import { passesRing, prepareRings, ringCrossing, RING_MARGIN } from '../src/courses/rings.js';
import { addTree, treeHit } from '../src/courses/kits/trees.js';
import { headlessAssets } from './autopilot-assets.mjs';
import { Session } from '../src/modes/Session.js';
import { GhostPlayer, GhostRecorder } from '../src/modes/Ghost.js';
import { Scoring, SCORING, medalFor, splitAgainst } from '../src/modes/Scoring.js';
import { encodeGhost, decodeGhost } from '../src/save/ghostCodec.js';

const V = (x, y, z) => new Vector3(x, y, z);
const NEUTRAL = { steerX: 0, steerY: 0, tuck: 0, lookX: 0, lookY: 0 };

/** A straight glide with three rings; `extra` can add obstacles. */
const testDef = (build = () => {}) => {
  const y = (z) => 300 + z * 0.1; // the hands-off glide drops 3 m for every 30 m
  const { path, rings } = buildRoute([[0, 300, 0], { at: [0, y(-120), -120], ring: { checkpoint: true } },
    { at: [0, y(-240), -240], ring: { type: 'boost' } }, { at: [0, y(-420), -420], ring: { type: 'finish' } }, [0, y(-600), -600]]);
  return { id: 'test', name: 'Test', order: 0, assets: [], env: {}, start: { pos: [0, 300, 0], yaw: 0, speed: 30 }, rings, path, build,
    medals: { time: { gold: 10, silver: 12, bronze: 20 }, score: { gold: 5000, silver: 1000, bronze: 100 } } };
};

async function makeSession(mode = 'time', build, save = null, options = {}) {
  const bus = new EventBus(), events = [];
  for (const n of ['run:ring', 'run:nearmiss', 'run:crash', 'run:respawn', 'run:finish', 'run:combo', 'flight:boost', 'flight:stall']) bus.on(n, (d) => events.push([n, d]));
  const course = await createCourse(testDef(build));
  const flight = new FlightModel();
  return { session: new Session({ bus, course, flight, mode, save, ...options }), flight, events, course, count: (n) => events.filter((e) => e[0] === n).length };
}
const fly = (s, seconds, input = NEUTRAL, stop = 'finished') => {
  for (let i = 0; i < seconds / FIXED_DT && s.state !== stop; i++) s.step(FIXED_DT, typeof input === 'function' ? input(s) : input);
};
const wall = (z, y = 290) => (ctx) => { const m = new Mesh(new BoxGeometry(60, 60, 2)); m.position.set(0, y, z); ctx.addMesh(m); };

test('ring pass: both directions, misses outside, edge margin, no double count', () => {
  const [ring] = prepareRings([{ pos: [0, 0, 0], yaw: 0.6, pitch: -0.3, radius: 8 }]);
  const n = ring.normal, side = new Vector3(0, 1, 0).cross(n).normalize();
  for (const d of [1, -1]) for (const r of [0, 7.9, 8 + RING_MARGIN - 0.01, 8 + RING_MARGIN + 0.01]) {
    const a = side.clone().multiplyScalar(r).addScaledVector(n, -0.4 * d), b = side.clone().multiplyScalar(r).addScaledVector(n, 0.4 * d);
    assert.equal(passesRing(ring, a, b), r < 8 + RING_MARGIN, `r=${r} d=${d}`);
  }
  assert.ok(Math.abs(ringCrossing(ring, n.clone().multiplyScalar(-1), n.clone().multiplyScalar(3)) - 0.25) < 1e-9);
  let hits = 0; // stopping exactly on the disc
  const pts = [-1, -0.5, 0, 0.5, 1].map((k) => n.clone().multiplyScalar(k));
  for (let i = 1; i < pts.length; i++) hits += passesRing(ring, pts[i - 1], pts[i]) ? 1 : 0;
  assert.equal(hits, 1);
});

test('route: rings sit on the path and face along it', () => {
  const { path, rings } = buildRoute([[0, 0, 0], { at: [0, 0, -100], ring: {} }, [100, 0, -200]]);
  const g = new GuidePath(path);
  assert.ok(g.distanceTo(V(...rings[0].pos)) < 0.5);
  const [r] = prepareRings(rings);
  assert.ok(r.normal.z < -0.7);
  assert.ok(Math.abs(g.project(V(0, 0, -50)) - 50) < 4);
});

test('countdown holds the glider, then time starts at 0', async () => {
  const { session: s } = await makeSession();
  assert.equal(s.hud.countdown, 3);
  fly(s, 2.9); assert.equal(s.state, 'countdown'); assert.equal(s.hud.countdown, 1); assert.equal(s.flight.state.pos.z, 0);
  fly(s, 0.2); assert.equal(s.state, 'running'); assert.ok(s.hud.time > 0 && s.hud.time < 0.15);
  s.restart(); assert.equal(s.state, 'countdown'); assert.ok(Math.abs(s.t + 1.5) < 1e-9);
});

test('a hands-off glide collects every ring in order and finishes', async () => {
  const { session: s, events } = await makeSession();
  fly(s, 30);
  assert.equal(s.state, 'finished');
  assert.deepEqual(events.filter((e) => e[0] === 'run:ring').map((e) => e[1].index), [0, 1, 2]);
  const r = events.at(-1)[1].result;
  assert.equal(r.crashes, 0); assert.equal(r.splits.length, 3); assert.equal(r.time, r.splits[2]);
  assert.equal(r.medal, medalFor(testDef().medals, 'time', r.time, 0));
});

test('rings boost by themselves: harder through a boost ring, not at the finish, and never without a ring', async () => {
  const { session: s, events } = await makeSession();
  let before = 0, on = 0; const gains = [];
  fly(s, 3.001); assert.equal(s.flight.state.boosting, false, 'no boost at the start');
  while (s.state === 'running') {
    const ring = s.ringIndex; before = s.flight.state.speed;
    s.step(FIXED_DT, NEUTRAL);
    if (s.ringIndex !== ring && ring < 2) { let top = 0; for (let i = 0; i < 1.2 / FIXED_DT; i++) { s.step(FIXED_DT, NEUTRAL); top = Math.max(top, s.flight.state.speed); if (s.flight.state.boosting) on++; } gains.push(top - before); }
  }
  assert.ok(gains[0] > 6 && gains[1] > gains[0] + 4, `${gains}`);
  assert.ok(Math.abs(on * FIXED_DT - (SCORING.ringBoost + SCORING.boostRingBoost)) < 0.03, `${on * FIXED_DT}`);
  assert.deepEqual(events.filter((e) => e[0] === 'flight:boost').map((e) => e[1].on), [true, false, true, false]);
  assert.equal(s.flight.state.boosting, false);
});

test('time mode: a missed ring stays the target; score mode: it is skipped', async () => {
  const dodge = (s) => ({ ...NEUTRAL, steerX: s.t < 1.2 ? 1 : 0 });
  const a = await makeSession('time'); fly(a.session, 14, dodge);
  assert.equal(a.session.ringIndex, 0); assert.equal(a.count('run:ring'), 0);
  const b = await makeSession('score');
  fly(b.session, 3.001);
  b.flight.reset({ pos: V(0, 282, -200), yaw: 0 });
  fly(b.session, 25);
  assert.equal(b.session.state, 'finished');
  assert.equal(b.session.result.ringsMissed, 1);
});

test('crash: respawn within 1 s at the checkpoint while time keeps running', async () => {
  const { session: s, events, count } = await makeSession('time', wall(-180));
  fly(s, 30, NEUTRAL, 'crashed');
  assert.equal(s.state, 'crashed'); assert.equal(s.hud.combo, 1);
  const t = s.t;
  fly(s, 5, NEUTRAL, 'running');
  assert.ok(s.t - t <= 1, `took ${s.t - t}`); assert.ok(s.hud.time > t);
  assert.equal(s.flight.state.pos.z, -120); assert.ok(s.flight.state.speed >= 30);
  assert.equal(s.ringIndex, 1); assert.equal(s.crashes, 1);
  assert.equal(count('run:crash'), 1); assert.equal(count('run:respawn'), 1);
  assert.ok(events.find((e) => e[0] === 'run:crash')[1].speed > 25);
});

test('a crash spins the body over the side that hit, faster at speed, and slows with every bounce', async () => {
  const { session: s } = await makeSession('time', wall(-180));
  fly(s, 30, NEUTRAL, 'crashed');
  const spin = s.spin.length(), before = s.flight.state.quat.clone();
  assert.ok(spin >= 3 && spin <= 13, `${spin} rad/s`);
  fly(s, 0.3);
  assert.ok(before.angleTo(s.flight.state.quat) > 0.4 && Math.abs(s.flight.state.quat.length() - 1) < 1e-6);
  assert.ok(s.spin.length() <= spin + 1e-9);
});

test('falling out of the course counts as a crash', async () => {
  const { session: s } = await makeSession();
  fly(s, 30, () => ({ ...NEUTRAL, steerY: -1, tuck: 1 }), 'crashed');
  assert.equal(s.state, 'crashed');
});

test('hitting something kills in every mode, practice included', async () => {
  for (const mode of ['time', 'score', 'practice']) {
    const { session: s, count, course } = await makeSession(mode, wall(-60));
    fly(s, 20, NEUTRAL, 'crashed');
    assert.equal(s.state, 'crashed', mode); assert.equal(count('run:crash'), 1, mode);
    assert.ok(course.collision.distance(s.flight.state.pos, 5, s.t) < 1.3, mode);
    fly(s, 1); assert.equal(count('run:respawn'), 1, mode); assert.equal(s.ringIndex, 0);
    assert.equal(s.hud.time === 0, mode === 'practice', 'practice has no clock');
  }
});

test('ground, ceiling and walls kill at any speed and angle, however thin they are', async () => {
  const pose = (yaw, pitch, speed) => ({ pos: [0, 300, 0], yaw, pitch, speed });
  for (const speed of [18, 45, 95, 160]) for (const tilt of [0.03, 0.12, 0.5, 1.2, Math.PI / 2]) for (const tuck of [0, 1]) {
    // A single sheet of triangles under a straight flight, at `tilt` to it: from nearly parallel to head-on.
    const { session: s, flight, course } = await makeSession('practice', (ctx) => { const m = new Mesh(new PlaneGeometry(4000, 4000)); m.rotation.x = -Math.PI / 2 + tilt; m.position.set(0, 298, 0); ctx.addMesh(m); });
    fly(s, 3.01, NEUTRAL, 'running');
    flight.reset(pose(0, 0, speed));
    s.graceUntil = -Infinity;
    const n = V(0, 0, 1).applyAxisAngle(V(1, 0, 0), -Math.PI / 2 + tilt), side = () => flight.state.pos.clone().sub(V(0, 298, 0)).dot(n);
    for (let i = 0; i < 120 * 20 && s.state === 'running'; i++) { s.step(FIXED_DT, { ...NEUTRAL, tuck, steerY: -0.4 }); assert.ok(side() > 0, `through at ${speed} m/s, tilt ${tilt}`); }
    assert.equal(s.state, 'crashed', `${speed} m/s, tilt ${tilt}, tuck ${tuck}`);
    course.dispose();
  }
});

test('trees kill in the crown too, not only at the trunk', async () => {
  const assets = await headlessAssets();
  for (const [id, height] of [['tree-gnarled-a', 6.5], ['tree-gnarled-b', 5.5], ['tree-slender', 6.5], ['fir-snow-a', 4.5], ['fir-snow-b', 3], ['tree-dead', 5.2], ['tree-quiver', 5.7]]) {
    const course = await createCourse(testDef((ctx) => addTree(ctx, id, { pos: [0, 100, -30], rot: 0.7, scale: 1.4 })), { assets });
    const extra = treeHit(id).attributes.position, { collision } = course;
    let hits = 0; const from = V(0, 0, 0), to = V(0, 0, 0);
    for (let i = 0; i < 9; i++) { const y = 100 + height * 1.4 + (i - 4) * 0.3; if (collision.sweep(from.set(-20, y, -30), to.set(20, y, -30), 0.55)) hits++; }
    assert.ok(hits >= 7, `${id}: ${hits} of 9`); assert.ok(extra.count > 100);
    assert.equal(new Set(collision.statics.map((x) => x.id)).size, 1, 'one obstacle');
    course.dispose();
  }
});

test('the second after a respawn glances off instead, and never longer', async () => {
  const { session: s, count } = await makeSession('time', wall(-60));
  fly(s, 20, NEUTRAL, 'crashed'); fly(s, 1);
  s.respawn();
  s.flight.state.pos.set(0, 296, -56);
  fly(s, 0.4); assert.equal(count('run:crash'), 1); assert.equal(s.state, 'running');
  s.respawn(); fly(s, 1.02); s.flight.state.pos.set(0, 296, -56);
  s.flight.state.yaw = 0; fly(s, 0.6, NEUTRAL, 'crashed'); assert.equal(count('run:crash'), 2);
});

test('the bounce option of the tests scrapes along and never ends up inside a wall', async () => {
  const { session: s, count, course } = await makeSession('practice', wall(-60), null, { bounce: true });
  let closest = Infinity;
  fly(s, 8, (x) => { if (x.state === 'running') closest = Math.min(closest, course.collision.distance(x.flight.state.pos, 5, x.t)); return NEUTRAL; });
  assert.equal(count('run:crash'), 0); assert.ok(closest > 0.7 && closest < 1.2, `closest ${closest}`);
  s.respawn(); assert.equal(s.flight.state.pos.z, 0);
});

test('near miss: one per pass, not while crashing, pays points', () => {
  const s = new Scoring();
  let n = 0;
  const pass = (t0, id) => { for (let i = -60; i <= 60; i++) if (s.step(FIXED_DT, t0 + i * FIXED_DT, Math.abs(i) * 0.08 + 0.5, id, 40)) n++; };
  pass(1, 5); assert.equal(n, 1); assert.ok(s.last.points >= 150 && s.last.distance < 0.7);
  pass(1.9, 5); assert.equal(n, 1, 'cooldown');
  pass(6, 5); assert.equal(n, 2);
  pass(9, 6); assert.equal(n, 3);
  for (let i = 60; i > 0; i--) s.step(FIXED_DT, 20, i * 0.02, 9, 40);
  s.crash(); assert.equal(s.step(FIXED_DT, 20, Infinity, 0, 40), null); assert.equal(s.combo, 1);
  const slow = new Scoring(); let m = 0;
  for (let i = -60; i <= 60; i++) if (slow.step(FIXED_DT, i, Math.abs(i) * 0.08, 5, 10)) m++;
  assert.equal(m, 0, 'too slow');
});

test('near miss end to end: flying past a pillar', async () => {
  const { session: s, count } = await makeSession('score', (ctx) => { const m = new Mesh(new BoxGeometry(2, 80, 2)); m.position.set(3, 290, -60); ctx.addMesh(m); });
  fly(s, 10);
  assert.equal(count('run:nearmiss'), 1); assert.equal(count('run:crash'), 0);
});

test('combo multiplies, decays step by step and resets on a crash', () => {
  const s = new Scoring();
  s.ring('normal'); s.ring('normal'); s.ring('normal');
  assert.equal(s.score, SCORING.ring * (1 + 2 + 3)); assert.equal(s.combo, 4);
  for (let i = 0; i < 120 * (SCORING.comboTime + 0.1); i++) s.step(FIXED_DT, 0, Infinity, 0, 40);
  assert.equal(s.combo, 3);
  for (let i = 0; i < 120 * 10; i++) s.step(FIXED_DT, 0, Infinity, 0, 40);
  assert.equal(s.combo, 1); assert.equal(s.comboTimer, 0);
  s.ring('normal'); s.crash(); assert.equal(s.combo, 1);
  for (let i = 0; i < 40; i++) s.ring('normal');
  assert.equal(s.combo, SCORING.comboMax);
});

test('low flying scores over time', () => {
  const s = new Scoring();
  for (let i = 0; i < 240; i++) s.step(FIXED_DT, i * FIXED_DT, 4, 1, 40);
  assert.ok(s.score > 50 && s.score < 200, `${s.score}`);
});

test('medals and splits', () => {
  const m = testDef().medals;
  assert.equal(medalFor(m, 'time', 10, 0), 'gold'); assert.equal(medalFor(m, 'time', 10.01, 0), 'silver'); assert.equal(medalFor(m, 'time', 21, 0), null);
  assert.equal(medalFor(m, 'score', 0, 999), 'bronze'); assert.equal(medalFor(m, 'practice', 1, 9e9), null);
  assert.equal(splitAgainst({ splits: [5] }, 0, 4), -1); assert.equal(splitAgainst(null, 0, 4), null);
});

test('ghost: records at 20 Hz, plays back closely, survives the save codec and jumps on respawn', () => {
  const rec = new GhostRecorder(), st = { pos: V(0, 0, 0), quat: new Quaternion(), tuck: 0 };
  const at = (t, o) => { o.pos.set(Math.sin(t) * 40, 100 - t * 3, -40 * t - (t > 5 ? 300 : 0)); o.quat.setFromAxisAngle(V(0, 1, 0), Math.sin(t)); o.tuck = t % 1; };
  for (let i = 0; i < 1200; i++) { at(i * FIXED_DT, st); rec.record(i * FIXED_DT, st); }
  assert.equal(rec.count, 200);
  for (const d of [rec.data(), decodeGhost(encodeGhost(rec.data()))]) {
    const g = GhostPlayer.from(d), want = { pos: V(0, 0, 0), quat: new Quaternion(), tuck: 0 };
    for (let t = 0; t < 9.9; t += 0.013) {
      if (t > 4.9 && t < 5.1) continue;
      at(t, want); const p = g.sample(t);
      assert.ok(p.pos.distanceTo(want.pos) < 0.15 && p.quat.angleTo(want.quat) < 0.03, `t=${t}`);
    }
    assert.ok(Math.abs(g.sample(5.02).pos.z + 200) < 2 || Math.abs(g.sample(5.02).pos.z + 500) < 4, 'no in-between position during a jump');
    assert.equal(g.sample(50), null); assert.ok(g.sample(-1));
  }
  assert.equal(GhostPlayer.from(null), null);
});

test('best run gives splits and a ghost; result reports previous best', async () => {
  const store = { best: null, ghost: null, getBest() { return this.best; }, getGhost() { return this.ghost; }, submit(r, g) { const best = !this.best || r.time < this.best.time; if (best) { this.best = { ...r }; this.ghost = g; } return { best, unlocked: [] }; } };
  const a = await makeSession('time', undefined, store); fly(a.session, 30);
  assert.equal(a.session.result.best, true); assert.equal(a.session.result.previousBest, null);
  const t0 = store.best.time;
  a.session.restart(); fly(a.session, 30, (s) => ({ ...NEUTRAL, tuck: s.t > 0.2 ? 0.6 : 0 }));
  const splits = a.events.filter((e) => e[0] === 'run:ring').slice(3).map((e) => e[1].split);
  assert.ok(splits.every((x) => x < 0), `${splits}`); assert.equal(a.session.result.previousBest, t0);
  assert.ok(a.session.ghost.sample(1));
});

test('triggers: a falling hazard starts when the player arrives, and is re-armed by respawn', async () => {
  let mover;
  const { session: s, course } = await makeSession('time', (ctx) => {
    mover = ctx.addMover({ shape: { type: 'sphere', radius: 2 }, trigger: { type: 'sphere', pos: [0, 294, -60], radius: 20 }, pose: (t, p, q) => { p.set(40, 300 - (t > 0 ? 10 * t * t : 0), -60); q.identity(); } });
  });
  fly(s, 3.5); assert.equal(mover.triggeredAt, null); assert.ok(course.collision.distance(V(40, 303, -60), 9, s.t) < 1.01);
  fly(s, 2.5); assert.ok(mover.triggeredAt > 0.8 && mover.triggeredAt < 2);
  assert.ok(course.collision.distance(V(40, 303, -60), 9, s.t) > 8);
  s.respawn(); assert.equal(mover.triggeredAt, null);
});

test('wind zones push only inside, and fade in at the edge', async () => {
  const { course } = await makeSession('time', (ctx) => ctx.addWind({ shape: { type: 'box', pos: [0, 300, -100], half: [20, 20, 20], yaw: 0.7 }, accel: [0, 10, 0], edge: 5 }));
  const o = V(0, 0, 0);
  assert.equal(course.wind(V(0, 300, -100), 0, o).y, 10); assert.equal(course.wind(V(0, 330, -100), 0, o).y, 0);
  const e = course.wind(V(0, 318, -100), 0, o).y; assert.ok(e > 0 && e < 10);
});

test('deterministic: the same inputs give bit-identical runs, also after a restart', async () => {
  const input = (s) => ({ ...NEUTRAL, steerX: Math.sin(s.t * 2) * 0.1, steerY: Math.sin(s.t * 3) * 0.1, tuck: s.t % 3 < 0.5 ? 1 : 0 });
  const sig = (s) => JSON.stringify([s.t, s.flight.state.pos.toArray(), s.flight.state.vel.toArray(), s.scoring.points, s.ringIndex, s.crashes]);
  const build = (ctx) => { wall(-330)(ctx); ctx.addMover({ shape: { type: 'sphere', radius: 3 }, pose: (t, p, q) => { p.set(Math.sin(t) * 6, 290, -90); q.identity(); } }); };
  const a = await makeSession('time', build), b = await makeSession('time', build);
  const trail = (s) => { const out = []; for (let i = 0; i < 2400; i++) { s.step(FIXED_DT, input(s)); if (s.t >= 0 && out.length < 1500) out.push(sig(s)); } return out; };
  const one = trail(a.session), two = trail(b.session);
  assert.deepEqual(one, two);
  a.session.restart();
  assert.deepEqual(trail(a.session), one);
  assert.ok(a.session.crashes > 0, 'the run includes crashes');
});
