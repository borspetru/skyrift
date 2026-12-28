// Node tests for the camera rig. Run: node --test tests/flight-camera.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Euler, PerspectiveCamera, Vector3 } from 'three';
import { CollisionWorld } from '../src/courses/CollisionWorld.js';
import { CameraRig } from '../src/flight/CameraRig.js';
import { FlightModel, createFlightState, interpolateFlightState } from '../src/flight/FlightModel.js';
import { FIXED_DT } from '../src/core/constants.js';
import { DEG, inp } from './flight-measure.mjs';

const setup = (o = {}) => {
  const settings = { cameraShake: 0, ...o.settings };
  const camera = new PerspectiveCamera(62, 16 / 9, 0.1, 1000);
  const rig = new CameraRig(camera, { getSettings: () => settings });
  const flight = new FlightModel();
  flight.reset({ pos: [0, 500, 0], yaw: 0, speed: 40, boost: 1, ...o.start });
  const a = createFlightState(), b = createFlightState(), view = createFlightState();
  flight.copyState(a); flight.copyState(b); flight.copyState(view);
  rig.snap(view);
  let acc = 0, time = 0, steps = 0;
  /** Plays `seconds` with a frame time function, as the game loop does. */
  const play = (seconds, control, frame, each) => {
    const end = time + seconds;
    for (let i = 0; time < end - 1e-6; i++) {
      const dt = Math.min(frame(i), end - time);
      time += dt; acc += dt;
      const input = inp(control(time));
      // Input is sampled per simulation step here, so that only the camera depends on the frame rate.
      while (acc >= FIXED_DT - 1e-9) { flight.copyState(a); flight.step(FIXED_DT, inp(control(++steps * FIXED_DT))); flight.copyState(b); acc -= FIXED_DT; }
      interpolateFlightState(a, b, Math.max(0, acc / FIXED_DT), view);
      rig.update(dt, view, input);
      each?.(dt, view);
    }
  };
  return { camera, rig, view, play, settings };
};
const fps = (n) => () => 1 / n;
const uneven = (i) => 1 / 60 + (i % 5 === 0 ? 0.012 : 0) - (i % 3 === 0 ? 0.004 : 0);
const pilotOnScreen = (s) => s.view.pos.clone().project(s.camera);

test('the view is the same at 30, 60 and 240 fps', () => {
  const script = (t) => ({ steerX: t % 2 < 1 ? 1 : -0.5, steerY: t % 3 < 1 ? -1 : 0.3 });
  const at = (n) => { const s = setup(); s.play(6, script, fps(n)); return s; };
  const ref = at(60);
  for (const n of [30, 240]) {
    const s = at(n);
    assert.ok(s.camera.position.distanceTo(ref.camera.position) < 0.35, `${n} fps: ${s.camera.position.distanceTo(ref.camera.position)} m`);
    assert.ok(s.camera.quaternion.angleTo(ref.camera.quaternion) < 0.05, `${n} fps: ${s.camera.quaternion.angleTo(ref.camera.quaternion)} rad`);
  }
});

test('the pilot does not jitter on screen at high speed with uneven frames', () => {
  const s = setup({ start: { speed: 80, pitch: -78 * DEG } });
  s.play(3, () => ({ steerY: -1 }), uneven);
  let worst = 0, last = pilotOnScreen(s);
  s.play(2, () => ({ steerY: -1 }), uneven, () => { const p = pilotOnScreen(s); worst = Math.max(worst, Math.hypot(p.x - last.x, p.y - last.y)); last = p; });
  assert.ok(worst * 540 < 0.5, `moved ${worst * 540} px between frames`);
});

test('the pilot stays in frame through hard manoeuvres', () => {
  for (const mode of [{ steerX: 1 }, { steerX: -1, steerY: -1 }, { steerY: 1 }, { steerY: -1 }, { steerX: 1, boost: true }]) {
    const s = setup();
    s.play(4, () => mode, fps(60), () => {
      const p = pilotOnScreen(s);
      assert.ok(p.z < 1 && Math.abs(p.x) < 0.6 && Math.abs(p.y) < 0.75, `${JSON.stringify(mode)}: ${p.x.toFixed(2)}, ${p.y.toFixed(2)}`);
    });
  }
});

test('field of view: about 62 at cruise, 95 at most', () => {
  const s = setup({ start: { speed: 30 } });
  s.play(1, () => ({}), fps(60));
  assert.ok(s.camera.fov >= 61.9 && s.camera.fov < 64, `${s.camera.fov}`);
  let top = 0;
  const f = setup({ start: { speed: 80, pitch: -78 * DEG } });
  f.play(2.4, () => ({ steerY: -1, tuck: 1, boost: true }), fps(60), () => { top = Math.max(top, f.camera.fov); });
  assert.ok(top > 91 && top <= 95, `${top}`);
});

test('right stick looks to the side and comes back by itself', () => {
  const s = setup();
  const forward = () => s.camera.getWorldDirection(new Vector3());
  s.play(1, () => ({ lookX: 1 }), fps(60));
  assert.ok(forward().x > 0.4, `looking right: ${forward().x}`);
  s.play(1.2, () => ({}), fps(60));
  assert.ok(Math.abs(forward().x) < 0.05);
  s.play(1, () => ({ lookY: 1 }), fps(60));
  assert.ok(forward().y > 0.5, `looking up: ${forward().y}`);
});

test('stays on the near side of walls, and eases back out', () => {
  const s = setup();
  let wall = 2.5; // metres behind the pilot
  s.rig.setCollision({ raycast: (o, d, max) => { if (wall === null || d.z <= 0) return null; const t = wall / d.z; return t <= max ? t : null; } });
  s.play(0.1, () => ({}), fps(60), (dt, v) => assert.ok(s.camera.position.z - v.pos.z < 2.4));
  wall = null;
  let last = s.camera.position.distanceTo(s.view.pos), biggest = 0;
  s.play(2, () => ({}), fps(60), (dt, v) => { const d = s.camera.position.distanceTo(v.pos); biggest = Math.max(biggest, d - last); last = d; });
  assert.ok(last > 4 && biggest < 0.2, `back at ${last}, largest step ${biggest}`);
});

test('sees a wall coming and glides in; the near plane goes back to normal afterwards', () => {
  const s = setup({ start: { speed: 40 } });
  // A slab beside the path: x > 1.2 for z in [-60, -20]. Looking left swings the camera to the right, towards it.
  const slab = { raycast(o, d, max) {
    if (d.x <= 0) return null;
    const t = (1.2 - o.x) / d.x, z = o.z + d.z * t;
    return t >= 0 && t <= max && z < -20 && z > -60 ? t : null;
  } };
  s.rig.setCollision(slab);
  let last = null, step = 0, shortest = 9;
  s.play(3, (t) => (t < 2 ? { lookX: -0.5 } : {}), fps(60), (dt, v) => {
    const arm = s.camera.position.distanceTo(v.pos);
    if (v.pos.z < -20 && v.pos.z > -60) assert.ok(s.camera.position.x < 1.2 || s.camera.position.z > -20 || s.camera.position.z < -60, 'behind the slab');
    if (last !== null) step = Math.max(step, last - arm);
    last = arm; shortest = Math.min(shortest, arm);
  });
  assert.ok(shortest < 3, `never pulled in: ${shortest}`);
  assert.ok(step < 0.4, `popped by ${step} m`);
  assert.equal(s.camera.near, 0.1);
});

/** Flies level with one mover, posed relative to the pilot, and records the arm. `covered` counts frames with the pilot hidden. */
const withMover = (shape, place, fps_ = 60) => {
  const s = setup(), world = new CollisionWorld();
  const mover = world.addMover({ shape, pose: (t, pos, quat) => { quat.identity(); place(t, pos, quat); pos.add(s.view.pos).addScaledVector(s.view.vel, t - world.time); } });
  world.build(); s.rig.setCollision(world);
  const arms = [], o = { covered: 0, step: 0, turns: 0 }, d = new Vector3();
  let time = 0; world.time = 0;
  s.play(4, () => ({}), (i) => { const dt = fps(fps_)(i); world.time = time += dt; world.invalidate(); return dt; }, (dt, v) => {
    const arm = s.camera.position.distanceTo(v.pos);
    if (world.raycast(v.pos, d.subVectors(s.camera.position, v.pos).normalize(), arm, world.time) !== null) o.covered++;
    if (arms.length) o.step = Math.max(o.step, Math.abs(arm - arms.at(-1)));
    arms.push(arm);
  });
  let way = 0;
  for (let i = 1; i < arms.length; i++) { const m = arms[i] - arms[i - 1]; if (Math.abs(m) > 0.02 && Math.sign(m) !== way) { if (way) o.turns++; way = Math.sign(m); } }
  assert.ok(mover); assert.ok(arms.every(Number.isFinite));
  return { ...o, shortest: Math.min(...arms.slice(5)), last: arms.at(-1) };
};

test('a rotating blade and a passing drone do not make the camera twitch', () => {
  // Blade: 6 m long, 0.3 m thick, one turn per second, sweeping between pilot and camera. Drone: 0.6 m, crossing at 14 m/s.
  const blade = (fps_) => withMover({ type: 'box', half: [3, 0.15, 0.15] }, (t, pos, quat) => { pos.set(2.2, 0.6, 2.5); quat.setFromAxisAngle(new Vector3(0, 0, 1), t * Math.PI * 2); }, fps_);
  const drone = withMover({ type: 'sphere', radius: 0.6 }, (t, pos) => pos.set((t - 2) * 14, 0.5, 2.5));
  for (const r of [blade(60), blade(30), drone]) {
    assert.ok(r.covered > 0, 'the mover never crossed the view, so this proves nothing');
    assert.ok(r.step < 0.05 && r.turns === 0 && r.shortest > 4.2, JSON.stringify(r));
  }
});

test('eases round a moving wall that stays between camera and pilot', () => {
  // Slides in from the side at 5 m/s, stays for a second and a half, slides on.
  const r = withMover({ type: 'box', half: [3, 3, 0.3] }, (t, pos) => pos.set(t < 1.2 ? (t - 1.2) * 5 : t > 2.7 ? (t - 2.7) * 5 : 0, 0, 2.6));
  assert.ok(r.covered <= 12, `pilot hidden for ${r.covered} frames`);
  assert.ok(r.shortest < 2.4 && r.step < 0.32 && r.last > 4 && r.turns <= 1, JSON.stringify(r));
});

test('after a crash the camera holds its bearing while the body tumbles', () => {
  const s = setup();
  s.play(1, () => ({ steerX: 1 }), fps(60));
  const v = s.view, e = new Euler(), before = new Vector3(), now = new Vector3();
  s.camera.getWorldDirection(before);
  v.vel.set(0, 0, 0); v.speed = 0;
  for (let i = 0; i < 48; i++) { v.roll += 7 / 60; v.pitch -= 2 / 60; s.rig.update(1 / 60, v, inp()); }
  e.setFromQuaternion(s.camera.quaternion, 'YXZ');
  assert.ok(Math.abs(e.z) < 0.05, `rolled ${e.z}`);
  assert.ok(s.camera.getWorldDirection(now).angleTo(before) < 0.35, `turned ${now.angleTo(before)}`);
  const p = pilotOnScreen(s); assert.ok(Math.abs(p.x) < 0.3 && Math.abs(p.y) < 0.5);
});

test('shake respects the setting and dies away; a zero-length frame changes nothing', () => {
  const swing = (cameraShake) => {
    const s = setup({ settings: { cameraShake } });
    s.play(0.5, () => ({}), fps(60));
    const calm = s.camera.quaternion.clone();
    s.rig.shake(1);
    let most = 0;
    s.play(0.4, () => ({}), fps(60), () => { most = Math.max(most, calm.angleTo(s.camera.quaternion)); });
    s.play(1.5, () => ({}), fps(60));
    return [most, s];
  };
  assert.ok(swing(1)[0] > 0.02); assert.ok(swing(0)[0] < 0.005);
  const s = swing(1)[1], before = s.camera.matrixWorld.toArray();
  s.rig.update(0, s.view, inp());
  assert.deepEqual(s.camera.matrixWorld.toArray().map((x) => x.toFixed(6)), before.map((x) => x.toFixed(6)));
});

test('first person sits at the pilot and toggles back', () => {
  const s = setup();
  s.rig.toggle(); assert.equal(s.rig.mode, 'first');
  s.play(0.5, () => ({ steerX: 1 }), fps(60));
  assert.ok(s.camera.position.distanceTo(s.view.pos) < 0.7);
  s.rig.toggle(); assert.equal(s.rig.mode, 'chase');
});
