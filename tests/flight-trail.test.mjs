// The wingtip trails must be one unbroken, smooth line in every flight and at every frame rate. Run: node --test tests/flight-trail.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { FlightModel, createFlightState, copyFlightState, interpolateFlightState } from '../src/flight/FlightModel.js';
import { Trails } from '../src/flight/trails.js';
import { FIXED_DT } from '../src/core/constants.js';
import { LAYER } from '../src/render/globals.js';

// The fabric paints its pattern on a canvas, which Node does not have.
const paint = new Proxy({}, { get: () => () => paint, set: () => true });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => paint }), createElementNS: () => ({ style: {} }) };
const { Pilot } = await import('../src/flight/Pilot.js');

const STRIDE = 11;
const FRAMES = {
  '60 fps': () => 1 / 60, '30 fps': () => 1 / 30, '144 fps': () => 1 / 144, '240 fps': () => 1 / 240, '20 fps': () => 1 / 20,
  '66 fps': () => 1 / 66, '40 fps': () => 1 / 40,
  uneven: (i) => [0.005, 0.03, 0.011, 0.017, 0.024, 0.007][i % 6],
  'slow frames': (i) => (i % 9 === 8 ? 0.1 : 1 / 60),
  'slow motion': () => 0.4 / 60,
};
const FLIGHTS = {
  straight: { speed: 45 },
  cruise: { speed: 32 },
  'hard turn': { speed: 60, steer: () => [1, 0] },
  reversals: { speed: 55, steer: (t) => [Math.sin(t * 9) > 0 ? 1 : -1, 0] },
  'flicking the stick': { speed: 50, steer: (t) => [Math.sin(t * 25) > 0 ? 1 : 0, Math.sin(t * 17)] },
  'pull up': { speed: 70, pitch: -0.6, steer: () => [0, 1] },
  'steep dive': { speed: 40, steer: () => [0, -1] },
  twist: { speed: 40, spin: [new Vector3(0, 0, 1), 0.8] },
  backflip: { speed: 40, spin: [new Vector3(1, 0, 0), 1.15] },
  boosts: { speed: 30, boost: true },
};

/** Flies like the game does: fixed steps, drawn in between. `each` is called after every frame. */
function fly({ speed, pitch = 0, steer = () => [0, 0], spin, boost }, frame, seconds, each) {
  const flight = new FlightModel(), a = createFlightState(), b = createFlightState(), view = createFlightState(), trails = new Trails();
  flight.reset({ pos: [1500, 900, -2500], yaw: 0.4, pitch, speed }); copyFlightState(flight.state, a); copyFlightState(flight.state, b);
  const q = new Quaternion(), tips = [new Vector3(), new Vector3()];
  let left = 0, t = 0, turn = 0;
  for (let i = 0; t < seconds; i++) {
    const dt = frame(i), [steerX, steerY] = steer(t);
    left += dt; t += dt;
    if (boost && i % 40 === 0) flight.addBoost(0.3);
    while (left >= FIXED_DT) { copyFlightState(b, a); flight.step(FIXED_DT, { steerX, steerY, tuck: 0 }); copyFlightState(flight.state, b); left -= FIXED_DT; }
    interpolateFlightState(a, b, left / FIXED_DT, view);
    turn += (view.steerX - turn) * (1 - Math.exp(-6 * dt));
    tips.forEach((tip, k) => {
      const buzz = 0.02 * Math.sin(t * 53 + k);
      tip.set(k ? 0.95 : -0.95, 0.1 + buzz, 0.3 - buzz);
      if (spin) tip.applyAxisAngle(spin[0], ((t % (spin[1] * 1.5)) / spin[1] < 1 ? (t % (spin[1] * 1.5)) / spin[1] : 0) * Math.PI * 2);
      tip.applyQuaternion(q.copy(view.quat)).add(view.pos);
    });
    trails.update(dt, view, tips[0], tips[1], turn);
    each?.({ trails, view, tips, t, dt });
  }
  return trails;
}

/** Points of one trail as drawn, wingtip first. */
const points = (trail) => Array.from({ length: trail.data.count }, (_, i) => {
  const d = trail.data.array.subarray(i * STRIDE, (i + 1) * STRIDE);
  return { pos: new Vector3(d[0], d[1], d[2]), strength: d[3], normal: new Vector3(d[4], d[5], d[6]), age: d[7], axis: new Vector3(d[8], d[9], d[10]) };
});

test('one unbroken line: no gap, no flip and no dark spot, in any flight at any frame rate', () => {
  let checked = 0;
  for (const [flight, o] of Object.entries(FLIGHTS)) for (const [rate, frame] of Object.entries(FRAMES)) {
    fly(o, frame, 3, ({ trails, tips, t, view }) => {
      if (t < 1.4) return; // it builds up over the first second
      for (const [k, trail] of [trails.left, trails.right].entries()) {
        const p = points(trail), name = `${flight}, ${rate}, t = ${t.toFixed(2)}`;
        assert.ok(p[0].pos.distanceTo(tips[k]) < 1e-3, `${name}: starts at the wingtip`);
        assert.equal(p[0].age, 0);
        assert.equal(p.at(-1).age, 1, `${name}: the end has faded out before it is dropped`);
        for (let i = 0; i < p.length; i++) {
          const a = p[i];
          assert.ok(Math.abs(a.normal.length() - 1) < 1e-4 && Math.abs(a.axis.length() - 1) < 1e-4 && Math.abs(a.normal.dot(a.axis)) < 1e-4, `${name}: point ${i} has a sound direction`);
          if (!i) continue;
          const b = p[i - 1];
          assert.ok(a.age >= b.age, `${name}: age grows along the trail`);
          if (b.age >= 1) break;
          assert.ok(a.pos.distanceTo(b.pos) < 100 * 0.026, `${name}: ${a.pos.distanceTo(b.pos).toFixed(2)} m between points`);
          assert.ok(a.normal.dot(b.normal) > 0.8 && a.axis.dot(b.axis) > 0.8, `${name}: twisted at point ${i}`);
          assert.ok(Math.abs(a.strength - b.strength) < 0.1, `${name}: brightness jumps at point ${i}`);
          assert.ok(view.speed < 26 || a.strength > 0.2, `${name}: nearly invisible at point ${i} (${a.strength.toFixed(2)})`);
          checked++;
        }
      }
    });
  }
  assert.ok(checked > 1e5);
});

test('after a slow frame the trail follows the curve that was flown, not a straight cut', () => {
  // The same flight drawn at 240 fps tells where the wingtip really was.
  const o = { speed: 60, steer: () => [1, 0] }, real = [];
  fly(o, () => 1 / 240, 2, ({ tips }) => real.push(tips[0].clone()));
  const trail = points(fly(o, FRAMES['slow frames'], 1.95).left).filter((p) => p.age < 1);
  for (const [i, p] of trail.entries()) {
    let near = Infinity;
    for (const r of real) near = Math.min(near, r.distanceTo(p.pos));
    assert.ok(near < 0.2, `point ${i} is ${near.toFixed(2)} m off the path`); // the samples themselves are up to 0.13 m away
  }
});

test('smooth curves while the arms snap in and out: the real tricks, one after the other', () => {
  const pilot = new Pilot(), flight = new FlightModel(), view = createFlightState(), one = new Vector3(), two = new Vector3();
  const bends = {};
  for (const [id, duration, steerX, steerY] of [['backflip', 1.15, 0, 0.6], ['twist', 0.8, 1, 0], ['twist', 0.8, -1, 0]]) for (const fps of [30, 60, 144]) {
    flight.reset({ pos: [0, 900, 0], yaw: 0, pitch: id === 'backflip' ? 0.2 : 0, speed: 58 });
    pilot.resetTrails();
    let left = 0, worst = 0;
    for (let i = 0; i < fps * 2.6; i++) {
      const t = i / fps - 0.8, trick = t >= 0 && t < duration ? { id, time: t, duration, dir: steerX < 0 ? -1 : 1 } : null;
      left += 1 / fps;
      while (left >= FIXED_DT - 1e-9) { flight.step(FIXED_DT, { steerX, steerY: t < 0.3 ? steerY : 0, tuck: 0 }); left -= FIXED_DT; }
      copyFlightState(flight.state, view);
      pilot.setTrick(trick); pilot.update(1 / fps, view);
      for (const trail of [pilot.trails.left, pilot.trails.right]) {
        const p = points(trail).filter((q) => q.age < 1);
        // How sharply the line turns from one piece to the next, over pieces long enough to be seen
        for (let a = 0, b = 1, c = 2; c < p.length; c++) {
          if (one.subVectors(p[b].pos, p[a].pos).length() < 0.12) { b = c; continue; }
          if (two.subVectors(p[c].pos, p[b].pos).length() < 0.12) continue;
          worst = Math.max(worst, one.angleTo(two) * 57.3); a = b; b = c;
        }
      }
    }
    bends[`${id} ${steerX < 0 ? 'left' : 'right'} ${fps} fps`] = Math.round(worst);
  }
  console.log('# sharpest bend in degrees', JSON.stringify(bends));
  for (const [name, bend] of Object.entries(bends)) assert.ok(bend < 12, `${name}: a corner of ${bend} degrees`);
});

test('a crash leaves the trail in the air, a respawn starts a new one', () => {
  const trails = fly({ speed: 70 }, () => 1 / 20, 2), n = (t) => points(t).filter((p) => p.age < 1 && p.strength > 0.1).length;
  const before = n(trails.left), p = points(trails.left)[0].pos;
  // The frame of the crash: the pilot still covers 3 m, but its speed is already 0.
  const view = createFlightState(); view.pos.copy(p);
  const tip = p.clone().add(new Vector3(0, 0, -3.2));
  trails.update(1 / 20, view, tip, tip, 0);
  assert.ok(n(trails.left) >= before - 6, 'still there');
  view.speed = 36;
  const far = p.clone().add(new Vector3(40, 10, 0));
  trails.update(1 / 60, view, far, far, 0);
  for (const q of points(trails.left)) assert.ok(q.pos.distanceTo(far) < 0.01, 'no line from the crash to the checkpoint');
});

test('drawn with the effects, after the cloud sea', () => {
  const t = new Trails();
  for (const { mesh } of [t.left, t.right]) { assert.equal(mesh.layers.mask, 1 << LAYER.FX); assert.equal(mesh.material.depthWrite, false); }
});

test('costs next to nothing', () => {
  const trails = fly({ speed: 40 }, () => 1 / 60, 1), view = createFlightState(), l = new Vector3(), r = new Vector3();
  view.speed = 40;
  const t0 = performance.now(), n = 3000;
  for (let i = 0; i < n; i++) { l.z -= 0.6; r.z -= 0.6; trails.update(1 / 60, view, l, r, 0.3); }
  const ms = (performance.now() - t0) / n;
  assert.ok(ms < 0.15, `${ms.toFixed(3)} ms per frame`);
  console.log(`# ${ms.toFixed(4)} ms per frame for both trails`);
});
