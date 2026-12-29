// Node tests for the flight model. Run: node --test tests/flight.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { FlightModel, createFlightState, interpolateFlightState } from '../src/flight/FlightModel.js';
import { FIXED_DT, MAX_FRAME_DT } from '../src/core/constants.js';
import { DEG, inp, make, run, turnRadius, maxClimb, pullOut, response } from './flight-measure.mjs';

const near = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual.toFixed(2)}, expected ${expected} +- ${tolerance}`);
const energy = (s) => 0.5 * s.vel.lengthSq() + 20 * s.pos.y;

/** A varied, scripted run: inputs are a function of simulation step only. */
const script = (t) => ({
  steerX: Math.sin(t * 1.3) * Math.cos(t * 0.37),
  steerY: Math.sin(t * 0.9 + 1) * 0.9,
  tuck: t % 7 > 5 ? 1 : 0,
});

/** Same loop as Game: accumulate frame time, take fixed steps, interpolate for display. */
function playAtFps(fps, seconds, jitter = 0) {
  const f = make(35);
  const a = createFlightState(), b = createFlightState(), view = createFlightState();
  f.copyState(a); f.copyState(b);
  let acc = 0, steps = 0, frame = 0;
  const total = Math.round(seconds / FIXED_DT);
  const wind = new Vector3();
  while (steps < total) {
    acc += Math.min(MAX_FRAME_DT, (1 / fps) * (1 + jitter * Math.sin(frame++ * 12.9898)));
    while (acc >= FIXED_DT && steps < total) {
      const t = steps * FIXED_DT;
      f.copyState(a);
      if (steps % 600 === 480) f.addBoost(1);
      f.step(FIXED_DT, inp(script(t)), wind.set(Math.sin(t) * 6, t % 6 > 5 ? 15 : 0, 0));
      f.copyState(b);
      acc -= FIXED_DT; steps++;
    }
    interpolateFlightState(a, b, Math.min(1, acc / FIXED_DT), view);
    assert.ok(Number.isFinite(view.pos.x + view.quat.w));
  }
  return f.state;
}

test('the trajectory is identical at 30, 60, 144 and 240 fps, and with uneven frames', () => {
  const ref = playAtFps(60, 30);
  for (const [fps, jitter] of [[30, 0], [144, 0], [240, 0], [60, 0.4], [97, 0.8]]) {
    const s = playAtFps(fps, 30, jitter);
    assert.deepEqual(s.pos.toArray(), ref.pos.toArray(), `position at ${fps} fps`);
    assert.deepEqual(s.quat.toArray(), ref.quat.toArray(), `attitude at ${fps} fps`);
    assert.equal(s.boost, ref.boost);
  }
});

test('hands off, it cruises at about 30 m/s with a gentle 3 m/s sink', () => {
  for (const start of [20, 30, 45]) {
    const s = run(make(start), 30);
    near(s.speed, 30, 1.5, `speed from ${start}`);
    near(-s.vel.y, 3, 0.4, 'sink');
  }
});

test('holding height bleeds speed slowly', () => {
  const f = make(30);
  const hold = (_, s) => ({ steerY: Math.max(-1, Math.min(1, (Math.asin(3 / s.speed) - s.pitch) * 6 - s.vel.y * 0.1)) });
  run(f, 4, hold);
  assert.ok(f.state.speed > 21 && f.state.speed < 27, `speed after 4 s: ${f.state.speed}`);
  assert.ok(Math.abs(f.state.pos.y) < 2);
});

test('diving accelerates towards 80 m/s and never passes it unaided', () => {
  let top = 0, t60 = 0;
  run(make(30), 25, () => ({ steerY: -1 }), (t, s) => { top = Math.max(top, s.speed); if (!t60 && s.speed > 60) t60 = t; });
  near(top, 80, 1.5, 'top dive speed');
  assert.ok(t60 > 1.8 && t60 < 3.6, `60 m/s after ${t60}`);
});

test('climbing trades speed for height', () => {
  const f = make(60);
  run(f, 1.5, (_, s) => ({ steerY: s.pitch < 0.7 ? 1 : 0.2 }));
  assert.ok(f.state.pos.y > 20 && f.state.speed < 50, `${f.state.pos.y} m, ${f.state.speed} m/s`);
});

test('a stall drops the nose smoothly and recovers by itself, quickly', () => {
  const f = make(20, 60 * DEG);
  let on = 0, off = 0, atStall = 0, prevPitch = f.state.pitch, prevRate = 0, maxAccel = 0, maxRate = 0;
  run(f, 10, () => ({ steerY: on ? 0 : 1 }), (t, s) => {
    const rate = (s.pitch - prevPitch) / FIXED_DT;
    maxRate = Math.max(maxRate, Math.abs(rate));
    maxAccel = Math.max(maxAccel, Math.abs(rate - prevRate) / FIXED_DT);
    prevPitch = s.pitch; prevRate = rate;
    if (!on && s.stalled) { on = t; atStall = s.pos.y; }
    if (on && !off && !s.stalled) { off = t; assert.ok(atStall - s.pos.y < 15, 'height lost'); }
  });
  assert.ok(on > 0 && off > 0, 'stalled and recovered');
  assert.ok(off - on < 2.2, `stall lasted ${off - on}`);
  assert.ok(maxRate < 3 && maxAccel < 45, `pitch rate ${maxRate}, acceleration ${maxAccel}`);
  assert.ok(f.state.speed > 22 && !f.state.stalled, 'flying again');
});

test('holding full back stick forever stays finite and keeps descending overall', () => {
  const f = make(30);
  run(f, 60, () => ({ steerY: 1 }));
  assert.ok(Number.isFinite(f.state.pos.y) && f.state.pos.y < 0, `height ${f.state.pos.y}`);
});

test('no control sequence gains energy without boost', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let trial = 0; trial < 60; trial++) {
    const f = make(20 + trial, 0, 0);
    const period = 0.3 + (trial % 12) * 0.5, noisy = trial % 3 === 0;
    let x = 0, y = 0, tuck = 0, prev = energy(f.state);
    const e0 = prev;
    run(f, 40, (t) => {
      if (noisy) { if (Math.floor(t / 0.4) !== Math.floor((t - FIXED_DT) / 0.4)) { x = rand(); y = rand(); tuck = rand() > 0 ? 1 : 0; } }
      else { y = Math.sign(Math.sin((t / period) * Math.PI * 2)); tuck = trial % 2 && y < 0 ? 1 : 0; }
      return { steerX: x, steerY: y, tuck };
    }, (_, s) => { const e = energy(s); assert.ok(e <= prev + 0.05, `energy rose by ${e - prev} in one step`); prev = e; });
    assert.ok(energy(f.state) < e0 - 1000, `trial ${trial} lost too little`);
  }
});

test('a boost runs by itself for its time, pushes hard when slow and hardly at all when fast', () => {
  const f = make(30, 0, 1);
  let last = 0;
  run(f, 3, undefined, (t, s) => { if (s.boosting) last = t; });
  near(last, 1, 0.02, 'duration');
  assert.equal(f.state.boost, 0); assert.equal(f.state.boosting, false);
  const gain = (v) => run(make(v, 0, 0.5), 0.5).speed - run(make(v, 0, 0), 0.5).speed;
  near(gain(30), 9.8, 1.2, 'gain at 30 m/s'); assert.ok(gain(60) < 0.1, `gain at 60 m/s: ${gain(60)}`);
  const g = make(30, 0, 0); g.addBoost(0.5); g.addBoost(1); g.addBoost(0.5); near(g.state.boost, 1, 1e-9, 'boosts do not add up');
  let peak = 0;
  run(make(80, -80 * DEG, 3), 3, () => ({ tuck: 1, steerY: -1 }), (_, s) => { peak = Math.max(peak, s.speed); });
  assert.ok(peak > 88 && peak <= 100.01, `peak ${peak}`);
});

test('tucking is faster but turns less', () => {
  const pitch = -30 * DEG;
  const top = (tuck) => run(make(30, pitch), 30, (_, s) => ({ steerY: Math.max(-1, Math.min(1, (pitch - s.pitch) * 6)), tuck })).speed;
  assert.ok(top(1) > top(0) + 7);
  assert.ok(turnRadius(50, 1) > turnRadius(50, 0) * 1.6);
});

test('turn radius, climb and pull-out match the table course designers use', () => {
  for (const [v, radius, climb, pull] of DESIGN_TABLE) {
    near(turnRadius(v), radius, radius * 0.05, `turn radius at ${v}`);
    near(maxClimb(v).height, climb, climb * 0.06, `climb at ${v}`);
    near(pullOut(v), pull, pull * 0.06, `pull-out at ${v}`);
  }
});

test('roll and pitch respond fast, without overshoot', () => {
  const roll = response('roll'), pitch = response('pitch');
  assert.ok(roll.t90 < 0.3 && pitch.t90 < 0.21, `roll ${roll.t90}, pitch ${pitch.t90}`);
  assert.ok(roll.overshoot < 0.02 && pitch.overshoot < 0.02);
  const f = make(40);
  run(f, 1, () => ({ steerX: 1 })); run(f, 0.8);
  assert.ok(Math.abs(f.state.roll) < 0.02, 'wings level again after release');
});

test('weight: a hard bank costs height, and the path drifts on before it follows the nose', () => {
  const level = run(make(45), 3, () => ({ steerY: 0 })), turning = run(make(45), 3, () => ({ steerX: 1 }));
  assert.ok(turning.vel.y < level.vel.y - 0.5, `sink ${-turning.vel.y} in a bank, ${-level.vel.y} level`);
  const s = run(make(45), 0.6, () => ({ steerX: 1 })), heading = Math.atan2(-s.vel.x, -s.vel.z);
  assert.ok(s.yaw < heading - 0.05 && s.yaw > heading - 0.3, `nose ${s.yaw}, path ${heading}`);
});

test('left and right are mirror images', () => {
  const r = run(make(45), 3, () => ({ steerX: 0.7, steerY: 0.2 })), l = run(make(45), 3, () => ({ steerX: -0.7, steerY: 0.2 }));
  near(r.pos.x, -l.pos.x, 1e-6, 'x'); near(r.pos.y, l.pos.y, 1e-6, 'y');
  assert.ok(r.pos.x > 0 && r.roll < 0 && r.yaw < 0, 'steerX + goes right');
});

test('near vertical, attitude stays continuous and within limits', () => {
  const f = make(60, -70 * DEG);
  const prev = f.state.quat.clone();
  run(f, 10, (t) => ({ steerX: Math.sin(t * 2), steerY: t % 4 < 2 ? -1 : 1 }), (_, s) => {
    assert.ok(Math.abs(s.pitch) <= 80 * DEG + 1e-9);
    assert.ok(prev.angleTo(s.quat) < 0.06, `jump of ${prev.angleTo(s.quat)} rad`);
    prev.copy(s.quat);
  });
});

test('an updraft lifts, and its drift fades after leaving it', () => {
  const f = make(30);
  const up = new Vector3(0, 20, 0), none = new Vector3();
  for (let i = 0; i < 240; i++) f.step(FIXED_DT, inp(), up);
  assert.ok(f.state.vel.y > 9 && f.state.pos.y > 10, `${f.state.vel.y} m/s, ${f.state.pos.y} m`);
  for (let i = 0; i < 480; i++) f.step(FIXED_DT, inp(), none);
  near(f.state.vel.y, -3, 0.6, 'sink again');
});

test('bad input values are ignored', () => {
  const f = make();
  f.step(FIXED_DT, { steerX: NaN, steerY: undefined, boost: false, tuck: 'x' });
  assert.ok(Number.isFinite(f.state.pos.x + f.state.pos.y + f.state.speed));
});

// speed, turn radius, max climb, pull-out height: copied from the comment in FlightModel.js
const DESIGN_TABLE = [[30, 23.5, 14.4, 29.9], [50, 45.4, 39.4, 48.1], [80, 87.2, 78.2, 76.3]];
