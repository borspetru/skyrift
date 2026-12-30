// The chase camera against real course geometry. Run: node tests/flight-camera-course.mjs [courseId] [--verbose]
// Flies the real session headless (safe lines, sloppy lines, and lines pushed to within a metre or two of rock and trees,
// with and without the right stick) and checks every 60 fps frame: camera and near plane never behind a surface, no pops.
import { DoubleSide, PerspectiveCamera, Ray, Vector3 } from 'three';
import { FIXED_DT } from '../src/core/constants.js';
import { EventBus } from '../src/core/events.js';
import { CameraRig } from '../src/flight/CameraRig.js';
import { FlightModel, createFlightState, interpolateFlightState } from '../src/flight/FlightModel.js';
import { loadCourse } from '../src/courses/CourseRuntime.js';
import { GuidePath } from '../src/courses/route.js';
import { createRng } from '../src/courses/noise.js';
import { Session } from '../src/modes/Session.js';
import { headlessAssets } from './autopilot-assets.mjs';
import { PROFILES, SimulatedPlayer } from './autopilot-pilot.mjs';

const NEAR = 0.25, ASPECT = 16 / 9, FPS = 60; // as in src/render/Renderer.js
const verbose = process.argv.includes('--verbose');
const id = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'cloud-gardens';
const warn = console.warn;
console.warn = (...a) => { if (!/texture set/.test(a[0])) warn(...a); };
const course = await loadCourse(id, { assets: await headlessAssets() });
const world = course.collision;

const p = new Vector3(), d = new Vector3(), corner = new Vector3();
const blocked = (from, to) => { const len = d.subVectors(to, from).length(); return len > 1e-4 && world.raycast(from, d.divideScalar(len), len) !== null; };

/**
 * Inside a solid? Independent of the camera's own test: along a ray from inside, more surfaces are left than entered.
 * Holds for overlapping solids too; several directions vote, because a few open edges exist.
 */
const LOOKS = [[1, 0.1, 0.2], [-1, 0.2, 0.1], [0.1, 1, 0.2], [0.2, -1, 0.1], [0.1, 0.2, 1], [0.2, 0.1, -1], [1, 1, 1], [-1, 1, -1]].map((a) => new Vector3(...a).normalize());
const ray = new Ray(), local = new Vector3();
function inside(pos) {
  let votes = 0;
  for (const dir of LOOKS) {
    let left = 0;
    for (const s of world.statics) {
      ray.origin.copy(pos); ray.direction.copy(dir);
      if (!s.box.containsPoint(pos) && !ray.intersectBox(s.box, local)) continue;
      ray.applyMatrix4(s.inv);
      for (const h of s.bvh.raycast(ray, DoubleSide)) left += h.face.normal.dot(ray.direction) > 0 ? 1 : -1;
    }
    if (left > 0) votes++;
  }
  return votes > LOOKS.length / 2;
}

// The check itself must work: just under the skin of Hollow Rock is inside, the start is not.
if (id === 'cloud-gardens') {
  const probe = new Vector3(711, 290, -1090), up = new Vector3(0, 1, 0);
  const roof = probe.clone().addScaledVector(up, world.raycast(probe, up, 60) + 1.5);
  if (!inside(roof) || inside(probe)) { console.log('FAIL the inside-rock check does not work here', inside(roof), inside(probe)); process.exitCode = 1; }
}

const JUMP = 0.75; // m the arm may change in one frame before it counts as a jump

function fly({ line, profile = 'fast', mode = 'practice', seed = 1, look = null, seconds = 100 }) {
  const flight = new FlightModel(), session = new Session({ bus: new EventBus(), course, flight, mode, bounce: mode === 'practice' });
  const player = new SimulatedPlayer(line, course, PROFILES[profile], seed);
  const camera = new PerspectiveCamera(62, ASPECT, NEAR, 6000), rig = new CameraRig(camera, { getSettings: () => ({ cameraShake: 1 }) });
  rig.setCollision(world);
  const a = createFlightState(), b = createFlightState(), view = createFlightState();
  const sync = () => { for (const s of [a, b, view]) flight.copyState(s); rig.snap(view); };
  session.bus.on('run:respawn', () => { player.reset(); player.s = line.project(flight.state.pos); sync(); fresh = true; });
  session.bus.on('run:crash', () => { rig.shake(1); r.crashes++; });
  let fresh = true, last = 0, bounced = -9;
  const heading = new Vector3();
  sync();
  const r = { frames: 0, inside: 0, hidden: 0, clipped: 0, crashes: 0, pulled: 0, fastestIn: 0, jolt: 0, bounce: 0, jumps: 0, bounceJumps: 0, minArm: Infinity, bad: [] };
  let acc = 0;
  while (session.state !== 'finished' && session.t < seconds) {
    acc += 1 / FPS;
    let input = player.input;
    while (acc >= FIXED_DT - 1e-9) { flight.copyState(a); input = player.update(flight); session.step(FIXED_DT, input); flight.copyState(b); acc -= FIXED_DT; }
    interpolateFlightState(a, b, Math.max(0, acc / FIXED_DT), view);
    const frameInput = look ? { ...input, ...look(session.t) } : input;
    rig.update(1 / FPS, view, frameInput);
    if (session.state === 'countdown') continue;
    r.frames++;
    // These practice flights bounce off rock: nobody can foresee that, so jumps within half a second of one are listed separately.
    if (heading.lengthSq() && heading.angleTo(view.vel) > 0.12) bounced = session.t;
    heading.copy(view.vel);
    const arm = camera.position.distanceTo(view.pos), rate = (arm - last) * FPS;
    r.minArm = Math.min(r.minArm, arm);
    if (arm < 3.4) r.pulled++;
    if (!fresh) { r.fastestIn = Math.max(r.fastestIn, -rate); const key = session.t - bounced < 0.5 ? 'bounce' : 'jolt'; if (Math.abs(arm - last) > JUMP) r[key === 'jolt' ? 'jumps' : 'bounceJumps']++; r[key] = Math.max(r[key], Math.abs(arm - last)); if (Math.abs(arm - last) > 0.35 && r.bad.length < 40) r.bad.push(`pop ${(arm - last).toFixed(2)} at ${view.pos.toArray().map(Math.round)} t=${session.t.toFixed(2)} ${key}`); }
    fresh = false; last = arm;
    const buried = (arm < 4.6 || r.frames % 4 === 0) && inside(camera.position), hidden = blocked(view.pos, camera.position);
    if (buried) r.inside++;
    if (hidden) r.hidden++;
    if (buried || hidden) {
      r.bad.push(`${buried ? 'INSIDE' : 'hidden'} at ${view.pos.toArray().map(Math.round)} t=${session.t.toFixed(2)} ${session.state} arm ${arm.toFixed(2)}`); }
    // Near-plane corners: rock between the lens and these would be cut open on screen.
    const h = camera.near * Math.tan(camera.fov * Math.PI / 360);
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      corner.set(x * h * ASPECT, y * h, -camera.near).applyMatrix4(camera.matrixWorld);
      if (blocked(camera.position, corner)) { r.clipped++; r.bad.push(`clip at ${view.pos.toArray().map(Math.round)} t=${session.t.toFixed(2)} ${session.state} arm ${arm.toFixed(2)}`); break; }
    }
  }
  return r;
}

/** The base line, pushed towards whatever is nearest until `gap` metres remain. */
function hug(base, gap, seed) {
  const rng = createRng(seed), pts = [];
  for (let s = 0; s < base.length; s += 9) pts.push(base.pointAt(s, new Vector3()));
  const goal = pts.map((q) => {
    const near = world.nearest(q, 32, 0);
    return Number.isFinite(near.distance) && near.distance > gap && rng() < 0.8 ? near.point.clone().sub(q).setLength(near.distance - gap) : new Vector3();
  });
  return new GuidePath(pts.map((q, i) => q.clone().add(goal[Math.max(0, i - 1)].clone().add(goal[i]).add(goal[Math.min(pts.length - 1, i + 1)]).divideScalar(3)).toArray()));
}

const main = course.path, routes = [['main', main], ...course.def.shortcuts?.map((s) => [s.name, GuidePath.withShortcut(course.def.path, s.path)]) ?? []];
const swing = (t) => ({ lookX: Math.sin(t * 2.1), lookY: Math.sin(t * 1.3) * 0.8 });
let failed = false;
/** Ordinary flying may shorten the arm by 0.4 m in one frame at most. Scraping along rock: 0.75 m. */
const report = (name, runs, step = JUMP, rate = null) => {
  const s = { frames: 0, inside: 0, hidden: 0, clipped: 0, crashes: 0, pulled: 0, fastestIn: 0, jolt: 0, bounce: 0, jumps: 0, bounceJumps: 0, minArm: Infinity, bad: [] };
  for (const r of runs) { for (const k of ['frames', 'inside', 'hidden', 'clipped', 'crashes', 'pulled', 'jumps', 'bounceJumps']) s[k] += r[k]; s.fastestIn = Math.max(s.fastestIn, r.fastestIn); s.jolt = Math.max(s.jolt, r.jolt); s.bounce = Math.max(s.bounce, r.bounce); s.minArm = Math.min(s.minArm, r.minArm); s.bad.push(...r.bad); }
  const bad = s.inside || s.hidden || s.clipped || s.jolt > step || (rate !== null && (s.jumps / s.frames) * 10000 > rate);
  failed ||= bad;
  console.log(`${bad ? 'FAIL' : 'ok  '} ${name.padEnd(38)} ${String(s.frames).padStart(6)} frames  inside rock ${s.inside}  pilot hidden ${s.hidden}  clipped ${s.clipped}  crashes ${s.crashes}  pulled in ${s.pulled}  shortest arm ${s.minArm.toFixed(2)} m  largest step ${s.jolt.toFixed(2)} m, after a bounce ${s.bounce.toFixed(2)} m`);
  if (rate !== null) console.log(`       jumps over ${JUMP} m: ${s.jumps} = ${(s.jumps / s.frames * 10000).toFixed(2)} per 10,000 frames (limit ${rate}), worst step ${s.jolt.toFixed(2)} m (limit ${step}); within half a second of a bounce, not judged: ${s.bounceJumps}, worst ${s.bounce.toFixed(2)} m`);
  if (verbose) for (const b of s.bad.slice(0, 25)) console.log('       ', b);
};
for (const [name, line] of routes) {
  report(`${name}, clean and fast`, ['clean', 'fast'].map((profile) => fly({ line, profile, mode: 'time' })), 0.4);
  report(`${name}, sloppy`, [1, 2, 3].map((seed) => fly({ line, profile: 'sloppy', seed })));
  report(`${name}, looking around`, [fly({ line, look: swing }), fly({ line, profile: 'sloppy', seed: 5, look: swing })]);
  for (const gap of [3, 1.6, 0.8]) report(`${name}, hugging at ${gap} m`, [1, 2, 3].map((seed) => fly({ line: hug(line, gap, seed), seed })));
  report(`${name}, hugging until it crashes`, [1, 2, 3].map((seed) => fly({ line: hug(line, 0.3, seed), seed, mode: 'score' })));
}
// Scraping along rock while the right stick swings the camera is judged by how often it jumps, not by its single worst frame.
// A rock edge can come in right behind the pilot within a tenth of a second; then the camera has to jump, or it would be
// behind rock. That is rare and known, but one flight hits it or misses it by luck, and moving a single rock flipped the
// result. So: many seeded flights, a low rate, a cap on the worst step, and both numbers always printed. Bounces off rock
// cannot be foreseen and are only listed. "Never inside, behind or cutting rock" stays absolute here as well.
const FLIGHTS = 12;
report(`${FLIGHTS} flights hugging, looking around`, Array.from({ length: FLIGHTS }, (_, i) => {
  const seed = i + 1, line = routes[i % routes.length][1], gap = [1.6, 1, 2.4][Math.floor(i / routes.length) % 3];
  return fly({ line: hug(line, gap, seed), seed, seconds: 70, look: (t) => ({ lookX: Math.sin(t * (1.5 + 0.12 * i) + i), lookY: Math.sin(t * (1 + 0.07 * i) + i * 2) * 0.8 }) });
}), 2.5, 1);
course.dispose();
if (failed) process.exitCode = 1;
