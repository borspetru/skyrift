// Measures the flight model: the numbers course designers need, plus how quickly it responds.
// Run: node tests/flight-measure.mjs
import { Vector3 } from 'three';
import { FlightModel } from '../src/flight/FlightModel.js';
import { FIXED_DT } from '../src/core/constants.js';
import { pathToFileURL } from 'node:url';

export const DEG = Math.PI / 180;
export const inp = (o = {}) => ({ steerX: 0, steerY: 0, boost: false, tuck: 0, lookX: 0, lookY: 0, ...o });

export function make(speed = 30, pitch = 0, boost = 0.5) {
  const f = new FlightModel();
  f.reset({ pos: new Vector3(), yaw: 0, pitch, speed, boost });
  return f;
}
/** Runs for `seconds`; `control(t, state)` returns partial input. */
export function run(f, seconds, control = () => ({}), each) {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) {
    f.step(FIXED_DT, inp(control(i * FIXED_DT, f.state)));
    if (each && each((i + 1) * FIXED_DT, f.state) === false) break;
  }
  return f.state;
}

/** Full-stick level turn, holding speed by resetting it: gives the true radius at that speed. */
export function turnRadius(speed, tuck = 0) {
  const f = make(speed);
  const hold = () => { f.state.vel.setLength(speed); };
  run(f, 1.5, (_, s) => ({ steerX: 1, tuck, steerY: Math.max(-1, Math.min(1, -s.pitch * 4)) }), hold);
  const h0 = Math.atan2(f.state.vel.x, f.state.vel.z);
  const sec = 0.5;
  const horizontal = Math.hypot(f.state.vel.x, f.state.vel.z);
  run(f, sec, (_, s) => ({ steerX: 1, tuck, steerY: Math.max(-1, Math.min(1, -s.pitch * 4)) }), hold);
  let dh = Math.atan2(f.state.vel.x, f.state.vel.z) - h0;
  while (dh > Math.PI) dh -= 2 * Math.PI;
  while (dh < -Math.PI) dh += 2 * Math.PI;
  return horizontal / (Math.abs(dh) / sec);
}

/** Forward distance needed to be `side` metres off the original line, from wings level. */
export function sidestep(speed, side) {
  const f = make(speed);
  let ahead = Infinity;
  run(f, 5, () => ({ steerX: 1 }), (_, s) => { if (Math.abs(s.pos.x) >= side) { ahead = -s.pos.z; return false; } });
  return ahead;
}

/** Best height above the start from a level entry, over a range of climb angles, with the distance used. */
export function maxClimb(speed, withBoost = false) {
  let best = { height: 0 };
  for (let angle = 10; angle <= 78; angle += 2) {
    const f = make(speed, 0, withBoost ? 1 : 0);
    let top = 0, dist = 0, time = 0;
    run(f, 20, (_, s) => ({ steerY: Math.max(-1, Math.min(1, (angle * DEG - s.pitch) * 5)), boost: withBoost }), (t, s) => {
      if (s.pos.y > top) { top = s.pos.y; dist = -s.pos.z; time = t; }
      return !(s.stalled || (t > 3 && s.vel.y < 0));
    });
    if (top > best.height) best = { height: top, dist, time, angle };
  }
  return best;
}

/** Height lost levelling out from the steepest dive at a speed. */
export function pullOut(speed) {
  const f = make(speed, -80 * DEG);
  let low = 0;
  run(f, 6, () => ({ steerY: 1 }), (_, s) => { low = Math.min(low, s.pos.y); return s.vel.y < 0; });
  return -low;
}

export function response(kind) {
  const f = make(40);
  const log = [];
  let prev = 0;
  run(f, 1.5, () => (kind === 'roll' ? { steerX: 1 } : { steerY: -1 }), (t, s) => {
    if (kind === 'roll') log.push([t, -s.roll]);
    else { log.push([t, -(s.pitch - prev) / FIXED_DT]); prev = s.pitch; }
    return kind === 'roll' || t < 0.6;
  });
  const end = kind === 'roll' ? log.at(-1)[1] : Math.max(...log.map((l) => l[1]));
  const peak = Math.max(...log.map((l) => l[1]));
  const t90 = log.find((l) => l[1] >= 0.9 * end)[0];
  let settle = 0;
  for (const [t, v] of log) if (Math.abs(v - end) > 0.02 * end) settle = t;
  return { t90, overshoot: peak / end - 1, settle, value: end };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const f1 = (v) => v.toFixed(1);
  console.log('speed | radius | tucked | sidestep 5 m / 15 m (ahead) | climb (dist, angle) | climb+boost | dive pull-out');
  for (const v of [30, 50, 80]) {
    const c = maxClimb(v), b = maxClimb(v, true);
    console.log(`${v} | ${f1(turnRadius(v))} | ${f1(turnRadius(v, 1))} | ${f1(sidestep(v, 5))} / ${f1(sidestep(v, 15))} | ${f1(c.height)} (${f1(c.dist)} m, ${c.angle} deg, ${f1(c.time)} s) | ${f1(b.height)} (${f1(b.dist)} m) | ${f1(pullOut(v))}`);
  }
  const g = run(make(30), 20); console.log('hands-off 20 s: speed', f1(g.speed), 'sink', f1(-g.vel.y), 'glide ratio', f1(Math.hypot(g.pos.x, g.pos.z) / -g.pos.y));
  for (const p of [-10, -20, -30, -45, -60, -80]) {
    for (const tuck of [0, 1]) {
      const s = run(make(30, p * DEG), 40, (_, st) => ({ steerY: Math.max(-1, Math.min(1, (p * DEG - st.pitch) * 6)), tuck }));
      process.stdout.write(`dive ${p}${tuck ? ' tucked' : ''}: ${f1(s.speed)}   `);
    }
    console.log();
  }
  let t60 = 0, t75 = 0;
  run(make(30), 12, () => ({ steerY: -1 }), (t, s) => { if (!t60 && s.speed > 60) t60 = t; if (!t75 && s.speed > 75) t75 = t; });
  console.log('full dive from cruise: 60 m/s after', f1(t60), 's, 75 m/s after', f1(t75), 's');
  const lv = make(30); let tStall = null;
  run(lv, 40, (_, s) => ({ steerY: Math.max(-1, Math.min(1, (Math.asin(Math.min(0.9, 3 / s.speed)) - s.pitch) * 6 - s.vel.y * 0.1)) }), (t, s) => { if (s.stalled) { tStall = t; return false; } });
  console.log('holding height from cruise, stall after', tStall && f1(tStall), 's');
  const b = make(30, 0, 1); let bt = 0, peak = 0;
  run(b, 4, () => ({ boost: true }), (t, s) => { if (s.boosting) bt = t; peak = Math.max(peak, s.speed); });
  console.log('boost from cruise lasts', bt.toFixed(2), 's, peak', f1(peak));
  const bd = make(80, -80 * DEG, 1); peak = 0; run(bd, 3, () => ({ boost: true, tuck: 1, steerY: -1 }), (_, s) => { peak = Math.max(peak, s.speed); });
  console.log('boost + tuck in a dive, peak', f1(peak));
  const st = make(20, 60 * DEG); let on = 0, off = 0, low = 99, y0 = 0, minP = 9;
  run(st, 8, (t) => ({ steerY: on ? 0 : 1 }), (t, s) => { low = Math.min(low, s.speed); if (!on && s.stalled) { on = t; y0 = s.pos.y; } if (on && !off && !s.stalled) { off = t; console.log('stall lasted', (off - on).toFixed(2), 's, lowest speed', f1(low), 'height lost', f1(y0 - s.pos.y)); } minP = Math.min(minP, s.pitch); });
  console.log('stall lowest nose', f1(minP / DEG), 'deg');
  for (const k of ['roll', 'pitch']) { const r = response(k); console.log(k, 't90', r.t90.toFixed(3), 'overshoot', (r.overshoot * 100).toFixed(1) + '%', 'settle(2%)', r.settle.toFixed(3), 'value', (r.value / DEG).toFixed(0)); }
}
