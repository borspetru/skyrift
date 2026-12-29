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
