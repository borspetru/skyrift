// node --test tests/flight-body.test.mjs     The body gives way to forces, settles again and never explodes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXED_DT } from '../src/core/constants.js';
import { FlightModel } from '../src/flight/FlightModel.js';

// The fabric paints its pattern on a canvas, which Node does not have; the shapes tested here do not depend on it.
const paint = new Proxy({}, { get: () => () => paint, set: () => true });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => paint }), createElementNS: () => ({ style: {} }) };
const { Pilot } = await import('../src/flight/Pilot.js');

const V = (o) => o.toArray();
/** Flies and returns the left/right hand and foot heights in the body's own frame, frame by frame. */
function film(seconds, control, { fps = 60, speed = 45, pitch = 0, crash } = {}) {
  const flight = new FlightModel(), pilot = new Pilot(), out = [];
  flight.reset({ pos: [0, 900, 0], yaw: 0, speed, pitch });
  const n = Math.round(1 / fps / FIXED_DT);
  for (let i = 0; i < seconds * fps; i++) {
    for (let k = 0; k < n; k++) flight.step(FIXED_DT, { steerX: 0, steerY: 0, tuck: 0, ...control(i / fps) });
    if (crash !== undefined) pilot.setCrashed(i / fps > crash);
    pilot.update(1 / fps, flight.state);
    out.push([...V(pilot.wingsuit.tipL), ...V(pilot.wingsuit.tipR)]);
  }
  return out;
}

test('arms flex up under G in a pull-out and come back afterwards', () => {
  const rest = film(2.5, () => ({}), { speed: 40 }), pull = film(3.5, (t) => ({ steerY: t > 0.5 && t < 1 ? 1 : 0 }), { speed: 70, pitch: -1 });
  const mean = (f, a, b) => { const x = f.slice(a, b).map((r) => (r[1] + r[4]) / 2); return x.reduce((p, c) => p + c, 0) / x.length; };
  const still = mean(rest, 90, 150);
  assert.ok(Math.max(...pull.slice(40, 75).map((r) => (r[1] + r[4]) / 2)) > still + 0.02, 'flexed');
  assert.ok(Math.abs(mean(pull, 180, 210) - still) < 0.08, 'settled');
});

test('no pose ever jumps or breaks: hard reversals, a crash, uneven and very long frames', () => {
  for (const o of [{}, { fps: 30 }, { crash: 1.5 }]) {
    const f = film(4, (t) => ({ steerX: Math.sign(Math.sin(t * 6)), steerY: Math.sign(Math.cos(t * 5)), tuck: t % 1 > 0.6 ? 1 : 0 }), o);
    for (const r of f) assert.ok(r.every((x) => Number.isFinite(x) && Math.abs(x) < 2.5), `${r}`);
  }
  const pilot = new Pilot(), flight = new FlightModel();
  for (const dt of [0, 0.016, 0.5, 3, 0, 0.016]) { flight.state.vel.x += 40; pilot.update(dt, flight.state); assert.ok(V(pilot.wingsuit.tipL).every(Number.isFinite)); }
});

// --- Tricks ---------------------------------------------------------------------------------------------------------

const { MOTIONS } = await import('../src/flight/motions/TrickMotion.js');
const { SpinCurve } = await import('../src/flight/motions/spin.js');
const { Quaternion, Vector3 } = await import('three');
const TRICKS = [['backflip', 1.15, 1], ['twist', 0.8, 1], ['twist', 0.8, -1]];
const JOINTS = ['head', 'handL', 'handR', 'shinL', 'shinR', 'footL', 'footR'];

/**
 * Flies straight and plays a trick from t = 0.5 s. Returns, frame by frame, the joints relative to the flier in flight axes,
 * and the turn of the body. `stop`: the trick is taken away after so many seconds; `slow`: speed of the world.
 */
function perform([id, duration, dir], { fps = 60, stop = Infinity, slow = 1, seconds = 2.4, crash = false, idle = false } = {}) {
  const flight = new FlightModel(), pilot = new Pilot(), out = [], dt = slow / fps, sample = {};
  flight.reset({ pos: [0, 900, 0], yaw: 0, speed: 45, pitch: 0 });
  const s = flight.state, toFlight = new Quaternion();
  for (let i = 1; i * dt <= seconds; i++) {
    s.pos.addScaledVector(s.vel, dt);
    const time = i * dt - 0.5, on = !idle && time > 0 && time < Math.min(duration, stop);
    if (crash && time >= stop) pilot.setCrashed(true);
    pilot.setTrick(on ? Object.assign(sample, { id, duration, dir, time }) : null);
    pilot.update(dt, s);
    toFlight.copy(s.quat).invert();
    const turn = toFlight.clone().multiply(pilot.body.quaternion);
    const bones = Object.values(pilot.rig.drives).flat().filter(Boolean).map((d) => pilot.body.quaternion.clone().multiply(d.want));
    out.push({ time, turn, bones, points: JOINTS.map((j) => pilot.rig.joint(j).clone().applyQuaternion(pilot.body.quaternion).add(pilot.body.position).sub(s.pos).applyQuaternion(toFlight)) });
  }
  return out;
}
/** Largest speed of any joint against the flier, m/s, its largest change from one frame to the next, and the fastest turn of any bone, rad/s. */
function pace(film, dt) {
  let speed = 0, jerk = 0, whirl = 0, before = null;
  for (let i = 1; i < film.length; i++) {
    const v = film[i].points.map((p, j) => p.clone().sub(film[i - 1].points[j]).divideScalar(dt));
    v.forEach((x, j) => { speed = Math.max(speed, x.length()); if (before) jerk = Math.max(jerk, x.distanceTo(before[j])); });
    before = v;
    film[i].bones.forEach((q, j) => { whirl = Math.max(whirl, q.angleTo(film[i - 1].bones[j]) / dt); });
  }
  return { speed, jerk, whirl };
}
/** Total turn about an axis, adding up small steps. */
const turned = (film, axis) => film.slice(1).reduce((sum, f, i) => {
  const q = film[i].turn.clone().invert().multiply(f.turn);
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
  return sum + 2 * (q.x * axis.x + q.y * axis.y + q.z * axis.z);
}, 0);

for (const trick of TRICKS) {
  const name = `${trick[0]}${trick[2] < 0 ? ' left' : ''}`, axis = MOTIONS[trick[0]].axis.clone().multiplyScalar(trick[2]);

  test(`${name}: exactly one turn, the right way round, and back in the flying pose`, () => {
    const film = perform(trick), plain = perform(trick, { idle: true });
    assert.ok(Math.abs(turned(film, axis) - 2 * Math.PI) < 0.1, `turned ${turned(film, axis)}`);
    const at = (t) => film.findIndex((f) => f.time >= t);
    const gap = (i) => Math.max(...film[i].points.map((p, j) => p.distanceTo(plain[i].points[j])));
    assert.ok(gap(at(0)) < 0.005, `first frame ${gap(at(0))} m off`);
    assert.ok(gap(at(trick[1])) < 0.14, `last frame ${gap(at(trick[1]))} m off`);      // limbs still swing a little
    assert.ok(gap(film.length - 1) < 0.01, `afterwards ${gap(film.length - 1)} m off`);
  });

  test(`${name}: no jumps at any frame rate, in slow motion, or when it is cut short at any moment`, () => {
    const limp = pace(perform(trick, { idle: true, crash: true, stop: 0.3, fps: 144 }), 1 / 144);
    const all = [[{}, 60], [{ fps: 30 }, 30], [{ fps: 144 }, 144], [{ slow: 0.4 }, 150]];
    for (const stop of [0.05, 0.2, 0.35, 0.5, 0.65, 0.78]) all.push([{ stop, fps: 144 }, 144], [{ stop, crash: true, fps: 144 }, 144]);
    for (const [o, rate] of all) {
      const { speed, jerk, whirl } = pace(perform(trick, o), 1 / rate), what = JSON.stringify(o);
      // Arms swing at up to 11 m/s; a crash may add its own flailing, as it does without a trick.
      assert.ok(speed < (o.crash ? 12 + limp.speed : 12), `${what}: ${speed} m/s`);
      assert.ok(jerk < (o.crash ? limp.jerk : 0) + 420 / rate, `${what}: speed jumps by ${jerk} m/s`);
      assert.ok(whirl < (o.crash ? 75 + limp.whirl : 75), `${what}: a bone turns at ${whirl} rad/s`);
    }
  });

  test(`${name}: joints keep their limits and nothing becomes NaN`, () => {
    for (const f of perform(trick, { fps: 120 })) for (const p of f.points) assert.ok(p.toArray().every(Number.isFinite) && p.length() < 1.7, `${p.toArray()}`);
    const pilot = new Pilot(), s = new FlightModel().state;
    for (const time of [0, -1, 5, 0.4, 0]) for (const dt of [0, 0.016, 0.5]) {
      pilot.setTrick({ id: trick[0], dir: trick[2], duration: trick[1], time }); pilot.update(dt, s);
      assert.ok(pilot.body.quaternion.toArray().every(Number.isFinite) && V(pilot.body.position).every(Number.isFinite));
    }
  });
}

test('the spin follows from the body: momentum is kept, tucked is faster than stretched', () => {
  const pilot = new Pilot(), s = new FlightModel().state;
  for (const [id, duration] of TRICKS.slice(0, 2)) {
    const m = MOTIONS[id];
    const c = new SpinCurve({ rig: pilot.rig, axis: m.axis, push: m.push, duration, pose: (u) => { pilot.update(0, s); m.pose(pilot.rig, u, 1, m.weight(u)); } });
    const at = (u) => Math.round(u * c.steps);
    // Turning of the whole plus movement of the limbs within it adds up to the same all through the free part.
    for (let i = at(0.32); i <= at(0.7); i++) assert.ok(Math.abs(c.rate[i] * c.inertia[i] + c.inner[i] - c.full) < 1e-9);
    const closed = Math.min(...c.inertia), open = c.inertia[0];
    assert.ok(closed < open * (id === 'twist' ? 0.45 : 0.6), `${id}: ${open} -> ${closed}`);
    const fastest = Math.max(...c.rate), when = c.rate.indexOf(fastest) / c.steps;
    assert.ok(when > 0.3 && when < 0.85 && fastest > 1.3 * (2 * Math.PI / duration), `${id}: fastest ${fastest} at ${when}`);
    assert.ok(c.angle[c.steps] === 2 * Math.PI && Math.abs(c.rate[0]) < 0.1 && Math.abs(c.rate[c.steps]) < 0.1);
  }
});

test('hands reach the shins in the tuck, and one hand the chest in the twist', () => {
  const at = ([id, duration, dir], time) => {
    const pilot = new Pilot(), s = new FlightModel().state;
    pilot.setTrick({ id, duration, dir, time }); pilot.update(1e-4, s);
    return (j) => pilot.rig.joint(j);
  };
  const tuck = at(TRICKS[0], 0.55);
  for (const side of ['L', 'R']) assert.ok(tuck(`hand${side}`).distanceTo(new Vector3().lerpVectors(tuck(`shin${side}`), tuck(`foot${side}`), 0.3)) < 0.14);
  assert.ok(tuck('shinL').distanceTo(tuck('neck')) < 0.45, 'knees at the chest');
  for (const [trick, across, down] of [[TRICKS[1], 'handR', 'handL'], [TRICKS[2], 'handL', 'handR']]) {
    const j = at(trick, 0.36);
    assert.ok(j(across).x * trick[2] < 0.05 && j(across).y < -0.15, 'across the chest');
    assert.ok(j(down).z > 0.15 && Math.abs(j(down).x) < 0.35, 'down along the body');
  }
});

test('first person: nothing of the pilot is drawn, tricks included, but it keeps its shadow', () => {
  const pilot = new Pilot(), s = new FlightModel().state;
  const drawn = () => { let n = 0; pilot.body.traverse((o) => { if (o.isMesh) for (const m of [o.material].flat()) if (m.colorWrite && m.visible && o.visible) n++; }); return n; };
  const before = drawn();
  assert.ok(before > 3);
  pilot.setFirstPerson(true);
  for (const trick of [null, { id: 'backflip', time: 0.5, duration: 1.15, dir: 1 }]) {
    pilot.setTrick(trick); pilot.update(0.016, s);
    assert.equal(drawn(), 0);
    pilot.body.traverse((o) => { if (o.isMesh) assert.ok(o.castShadow && o.visible); });
  }
  pilot.setFirstPerson(false);
  assert.equal(drawn(), before);
});
