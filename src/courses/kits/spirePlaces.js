import { Mesh, PlaneGeometry, Vector3 } from 'three';
import { GuidePath } from '../route.js';
import { smoothstep } from '../noise.js';
import { archGeometry, heightfieldGeometry, rockTubeGeometry } from '../terrain.js';
import { circle, addBanners, addGust, addSpinner, FURNACE, gear, LAMP, quiet, RED } from './spireKit.js';
import { rgb } from './cityBuild.js';
import { Quads } from './cityKit.js';

/** The places of Storm Spire, from the top down. Heights are metres above the sea. */

const TAU = Math.PI * 2;
export const HALL = { y0: 735, y1: 825, r: 74 }, HOLLOW = { y0: 466, y1: 656, r: 95 };

/** Radius of the tower at a height: a flared foot, a belly round the hollow, shoulders, and a narrow crown. */
const PROFILE = [[250, 176], [330, 146], [430, 118], [470, 112], [655, 112], [690, 96], [735, 88], [825, 88], [860, 74], [960, 58], [1000, 52], [1010, 60], [1030, 60], [1034, 40], [1110, 26]];
export function towerRadius(y) {
  let i = 1;
  while (i < PROFILE.length - 1 && PROFILE[i][0] < y) i++;
  const [y0, r0] = PROFILE[i - 1], [y1, r1] = PROFILE[i], u = Math.max(0, Math.min(1, (y - y0) / (y1 - y0)));
  return r0 + (r1 - r0) * u * u * (3 - 2 * u);
}

/** The Spire: masonry patched with iron plate, buttressed, banded, and torn open wherever the course passes. */
export function* tower(w, lines) {
  const { ctx } = w, { noise } = ctx, near = [];
  for (const l of lines) for (const p of new GuidePath(l, 5).points) if (Math.hypot(p.x, p.z) < 150) near.push(p);
  const open = (x, y, z) => {
    const ragged = 1 + 0.35 * noise.noise3(x / 13, y / 11, z / 13);
    return near.some((p) => ((p.x - x) ** 2 + (p.z - z) ** 2) / 529 + ((p.y - y) / 20) ** 2 < ragged);
  };
  const outer = (y, a) => {
    const rib = smoothstep(0.55, 0.8, Math.cos(a * 12)), band = Math.abs(((y - 20) % 50) - 25) > 22.4 ? 2.2 : 0;
    return towerRadius(y) + rib * 5 + band + 1.6 * noise.noise3(Math.cos(a) * 6, y / 14, Math.sin(a) * 6);
  };
  const pick = (x, y, z) => {
    // Iron cladding comes in whole panels, four blocks wide and two high, so it reads as repairs, not as noise.
    const A = Math.floor(((Math.atan2(z, x) / TAU + 1) % 1) * 27), a = ((A + 0.5) / 27) * TAU, yy = Math.floor(y / 10) * 10, n = noise.noise3(Math.cos(a) * 2.6, yy / 60, Math.sin(a) * 2.6);
    if (Math.abs(((y - 20) % 50) - 25) > 21.5) return 'rust';
    return n > 0.24 ? 'plate' : n < -0.5 ? 'rust' : 'stone';
  };
  const tint = (x, y, z) => 0.78 + 0.4 * noise.noise3(x / 9, y / 7, z / 9) + 0.12 * noise.noise3(x / 60, y / 60, z / 60);
  const parts = [[250, HOLLOW.y0, null], [HOLLOW.y0, HOLLOW.y1, HOLLOW.r], [HOLLOW.y1, HALL.y0, null], [HALL.y0, HALL.y1, HALL.r], [HALL.y1, 1035, null], [1035, 1110, null]];
  for (const [i, [y0, y1, r]] of parts.entries()) { yield; w.use(`tower${i >> 1}`).shell({ y0, y1, step: 5, n: 108, outer, inner: r ? (y, a) => r + 1.2 * noise.noise3(Math.cos(a) * 5 + 9, y / 12, Math.sin(a) * 5) : null, open, pick, tint }); }
  w.use('tower2').disc('plate', 1110, 26);
  w.done();
  for (const { y0, y1, r } of [HALL, HOLLOW]) { w.use(y0 > 700 ? 'hall' : 'hollow').disc('plate', y0, r + 2, { col: [0.8, 0.8, 0.8] }); w.disc('plate', y1, r + 2, { up: -1, col: [0.7, 0.7, 0.7] }); }
  yield;
  w.done();

  // Crown: broken fingers of iron around a mast that draws the lightning.
  w.use('tower2');
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.3, c = Math.cos(a), s = Math.sin(a), h = 34 + 26 * Math.abs(noise.noise3(i * 3.1, 2, 5));
    w.beam('rust', [c * 50, 1028, s * 50], [c * 58, 1034 + h, s * 58], 2.4).beam('rust', [c * 58, 1034 + h, s * 58], [c * 44, 1052 + h * 1.5, s * 44], 1.7);
  }
  w.beam('plate', [0, 1108, 0], [0, 1180, 0], 2.2).beam('rust', [0, 1178, 0], [0, 1230, 0], 0.8);
  for (const y of [1128, 1148, 1168]) for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU, b = ((i + 1) / 6) * TAU, R = 14 - (y - 1128) * 0.15; w.beam('rust', [Math.cos(a) * R, y, Math.sin(a) * R], [Math.cos(b) * R, y, Math.sin(b) * R], 0.6).beam('rust', [0, y, 0], [Math.cos(a) * R, y, Math.sin(a) * R], 0.4); }
  for (const y of [1180, 1230]) w.lamp([0, y, 0], { size: 1.2, range: 60 });
  w.done();

  yield;
  // Outside: pipes, gantries and lit windows, all kept clear of the line.
  const r = ctx.rng.fork('skin'), free = (x, y, z, d) => ctx.clearance([x, y, z]) > d;
  for (let i = 0; i < 26; i++) {
    const a = r() * TAU, y0 = r.range(330, 900), y1 = Math.min(980, y0 + r.range(50, 150)), k = r.range(0.7, 1.9), R = Math.max(towerRadius(y0), towerRadius((y0 + y1) / 2), towerRadius(y1)) + 8.5, x = Math.cos(a) * R, z = Math.sin(a) * R;
    if (![0, 0.25, 0.5, 0.75, 1].every((u) => free(x, y0 + (y1 - y0) * u, z, 32))) continue;
    w.use(`tower${y1 < 660 ? 0 : 1}`).prism(i % 3 ? 'rust' : 'plate', circle(8, k, x, z), y0, y1, { floor: true });
    for (let y = y0 + 6; y < y1; y += 16) { w.prism('rust', circle(8, k * 1.35, x, z), y, y + 0.9, { floor: true }).beam('rust', [x, y, z], [x * 0.84, y, z * 0.84], 0.35); }
    w.done();
  }
  for (let i = 0; i < 230; i++) {
    const a = r() * TAU, y = r.range(300, 1000), R = outer(y, a), x = Math.cos(a) * R, z = Math.sin(a) * R;
    if (!free(x, y, z, 26) || Math.cos(a * 12) > 0.5) continue;
    const h = r.range(1.4, 3.4), warm = r() < 0.75, v = r.range(0.05, 0.17), twin = r() < 0.5 ? [-1.7, 1.7] : [0];
    for (const k of twin) w.use(`tower${y < 560 ? 0 : 1}`).q('lamp').box([x - Math.sin(a) * k, y, z + Math.cos(a) * k], [0.7, h, 0.7], { yaw: Math.PI / 2 - a, col: rgb(warm ? '#ff9a55' : LAMP).map((c) => c * v) });
  }
  w.done();
}

/** The pier the leap starts from: the last arch of a bridge that once reached the Spire. */
export function pier(w) {
  const { ctx } = w;
  w.use('pier');
  w.box('stone', [0, 969, 690], [13, 5, 92]).box('stone', [0, 962, 690], [10, 3, 86]);
  for (const s of [-1, 1]) {
    for (let z = 612; z < 780; z += 11) w.box('stone', [s * 12.2, 975.4, z], [0.9, 1.5, 3.4]);
    ctx.addModel('fort-tower', { pos: [s * 21, 970, 650], rot: s, scale: 1.15 });
    w.box('stone', [s * 21, 962, 650], [9, 8, 9]);
    ctx.addModel('flood-light', { pos: [s * 8, 974, 616], rot: Math.PI, scale: 1.3 });
    w.glow.add([s * 6, 979, 604], LAMP, 34, 1.4);
    w.lamp([s * 12.4, 977.6, 599.5]);
  }
  for (const z of [640, 740]) w.prism('stone', circle(10, 13, 0, z), 0, 962, { top: circle(10, 9, 0, z) });
  w.done();
  // The far stub of the same bridge, still attached to the tower.
  w.box('stone', [0, 921, 122], [11, 4, 66]);
  for (let z = 80; z < 186; z += 11) for (const s of [-1, 1]) w.box('stone', [s * 10.2, 926.2, z], [0.8, 1.3, 3.4]);
  w.beam('stone', [0, 918, 150], [0, 868, 74], 5).done();
}

/** Great wheels on the east face, and a hoop on a boom for those who fly close. */
export function eastFace(w) {
  const g = w.use('tower1');
  for (const [y, z, R, teeth, speed, x] of [[872, 26, 34, 30, 0.16, 83], [838, -29, 27, 24, -0.2, 88]]) {
    addSpinner(w, gear(w.loose(), R, { teeth, thick: 5, spokes: 7, lamps: 7 }), { at: [x, y, z], axis: [1, 0, 0], speed, radius: R + 4 });
    g.beam('rust', [x + 1, y, z], [40, y, z], 4); w.done();
  }
  boomHoop(w, [158.5, 895.5, 115.3], [0.34, -0.16, -0.93], [[52, 868, 54], [60, 902, 40]]);
}

/** A hoop to thread, held out on struts from the given feet. */
function boomHoop(w, at, dir, feet) {
  w.hoop('rust', at, dir, 7, 1, { lamps: 12, col: '#39ffb4' });
  const side = new Vector3(-dir[2], 0, dir[0]).normalize();
  for (const f of feet) {
    const s = Math.sign((f[0] - at[0]) * side.x + (f[2] - at[2]) * side.z) || 1, a = [at[0] + side.x * 7.6 * s, at[1], at[2] + side.z * 7.6 * s];
    w.beam('rust', f, a, 0.9);
  }
  w.done();
}

/** Frames round the four breaches in the wall. */
export function portals(w) {
  w.use('hall').hoop('plate', [-27.1, 782.3, -88], [0.24, -0.12, 0.96], 24, 1.7);
  w.hoop('plate', [2.8, 758.7, 88], [0.08, -0.15, 0.99], 24, 1.7);
  w.use('hollow').hoop('plate', [56, 578.5, -101], [0.22, -0.14, 0.96], 24, 1.7);
  w.hoop('plate', [90, 480, -63.5], [0.98, -0.17, -0.03], 24, 1.7);
  w.done();
}

/** The clockwork: pairs of upright wheels the line runs between, one vast wheel overhead and one below. */
export function clockwork(w) {
  const spots = [[[-15.3, 776.4, -39.8], [0.97, 0, -0.23], 25, 0.32], [[-2.3, 765.7, 40.1], [0.99, 0, -0.12], 27, -0.28]];
  w.use('hall');
  for (const [p, side, R, speed] of spots) for (const s of [-1, 1]) {
    const at = [p[0] + side[0] * 20.5 * s, p[1] + 3 * s, p[2] + side[2] * 20.5 * s];
    addSpinner(w, gear(w.loose(), R, { teeth: 26, thick: 4, spokes: 6, lamps: 8 }), { at, axis: side, speed: speed * s, radius: R + 4 });
    w.beam('rust', at, [at[0] + side[0] * 40 * s, at[1], at[2] + side[2] * 40 * s], 2.6).done();
  }
  addSpinner(w, gear(w.loose(), 46, { teeth: 40, thick: 5, spokes: 8, name: 'machine', lamps: 10 }), { at: [-6, 806, 4], axis: [0, 1, 0], speed: 0.14, radius: 50 });
  addSpinner(w, gear(w.loose(), 42, { teeth: 36, thick: 4, spokes: 8, name: 'machine' }), { at: [-6, 740, 0], axis: [0, 1, 0], speed: -0.18, radius: 46 });
  w.prism('rust', circle(10, 5, -6, 4), 808, HALL.y1).done();
  for (let i = 0; i < 12; i++) { // columns and pipes round the wall
    const a = (i / 12) * TAU + 0.26, x = Math.cos(a) * 67, z = Math.sin(a) * 67;
    if (w.ctx.clearance([x, 770, z]) < 30) continue;
    w.prism('stone', circle(8, 4.4, x, z), HALL.y0, HALL.y1); for (const y of [752, 775, 798]) w.prism('rust', circle(8, 5, x, z), y, y + 1.6, { floor: true });
    w.q('lamp').box([x * 0.92, 778, z * 0.92], [0.7, 2.2, 0.7], { yaw: -a, col: rgb(FURNACE).map((v) => v * 0.7) });
    if (i % 2) w.glow.add([x * 0.84, 778, z * 0.84], '#ff7a3a', 46, 1.7);
    w.done();
  }
  w.glow.add([-6, 748, 0], FURNACE, 60, 1.8); w.glow.add([-10, 792, -10], '#ff8a4a', 60, 1.4);
}

/** The hollow: a spiral round the axle, above a furnace fanned by a slow wheel. */
export function hollow(w) {
  const { ctx } = w, { y0, y1, r } = HOLLOW;
  w.use('hollow').prism('rust', circle(12, 8), y0, y1).done();
  for (const y of [490, 520, 583, 615, 640]) w.prism('plate', circle(12, 10), y, y + 3, { floor: true });
  w.done();
  for (const [y, speed] of [[553, 0.42], [519, -0.5]]) { // sweeping arms: they stop well inside the line, and their tips are marked
    const l = w.loose();
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU, c = Math.cos(a), s = Math.sin(a);
      l.beam('machine', [c * 6, s * 6, 0], [c * 34, s * 34, 0], 1.3).beam('machine', [c * 8, s * 8, 6], [c * 30, s * 30, 0.6], 0.6).beam('hazard', [c * 34, s * 34, 0], [c * 40, s * 40, 0], 2);
      l.q('hot').box([c * 40.4, s * 40.4, 0], [0.8, 0.8, 0.8], { col: rgb(RED) });
    }
    addSpinner(w, l, { at: [0, y, 0], axis: [0, 1, 0], speed, radius: 46 });
  }
  const fan = w.loose();
  // Fan blades: thin wedges, built flat in the local XY plane.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU, P = (rr, t, z) => [Math.cos(a + t) * rr, Math.sin(a + t) * rr, z];
    for (const q of [fan.q('machine'), fan.hit]) {
      const A = P(9, -0.2, 1), B = P(62, -0.13, 1), C = P(62, 0.13, -1), D = P(9, 0.2, -1), low = (v) => [v[0], v[1], v[2] - 0.9];
      q.quad(A, B, C, D); q.quad(low(B), low(A), low(D), low(C)); q.quad(low(A), low(B), B, A); q.quad(low(C), low(D), D, C); q.quad(low(B), low(C), C, B);
    }
  }
  addSpinner(w, fan, { at: [0, y0 + 9, 0], axis: [0, 1, 0], speed: 0.55, radius: 66 });
  w.q('lamp').cap(circle(40, 84), y0 + 1.2, { col: rgb(FURNACE).map((v) => v * 0.09) }); // the furnace, seen through the fan
  for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; w.beam('rust', [Math.cos(a) * 9, y0 + 2.4, Math.sin(a) * 9], [Math.cos(a) * 88, y0 + 2.4, Math.sin(a) * 88], 1.1); }
  for (const R of [30, 56, 82]) for (let i = 0; i < 32; i++) { const a = (i / 32) * TAU, b = ((i + 1) / 32) * TAU; w.beam('rust', [Math.cos(a) * R, y0 + 2.6, Math.sin(a) * R], [Math.cos(b) * R, y0 + 2.6, Math.sin(b) * R], 0.7); }
  w.done();
  for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.8; w.glow.add([Math.cos(a) * 52, y0 + 14, Math.sin(a) * 52], FURNACE, 100, 4.5); }

  for (const y of [500, 536, 572, 608, 640]) for (let i = 0; i < 48; i++) { // galleries, broken where the line passes
    const a = (i / 48) * TAU, b = ((i + 1) / 48) * TAU, m = (a + b) / 2, R = r - 4;
    if (ctx.clearance([Math.cos(m) * R, y, Math.sin(m) * R]) < 27) continue;
    w.box('plate', [Math.cos(m) * R, y, Math.sin(m) * R], [3.6, 0.35, (R + 3) * Math.sin(TAU / 96) + 0.1], { yaw: -m, col: [0.8, 0.8, 0.8] });
    w.beam('rust', [Math.cos(a) * (R - 3.4), y + 1.8, Math.sin(a) * (R - 3.4)], [Math.cos(b) * (R - 3.4), y + 1.8, Math.sin(b) * (R - 3.4)], 0.12);
    if (i % 6 === 0) { w.q('lamp').box([Math.cos(m) * (r - 1), y + 5, Math.sin(m) * (r - 1)], [0.5, 1.1, 0.5], { yaw: -m, col: rgb('#ffa060').map((v) => v * 0.8) }); if (i % 12 === 0) w.glow.add([Math.cos(m) * (r - 6), y + 5, Math.sin(m) * (r - 6)], '#ff9a58', 60, 3); }
  }
  w.done();
  for (let i = 0; i < 9; i++) { // chains
    const a = i * 2.4 + 0.5, x = Math.cos(a) * 80, z = Math.sin(a) * 80, y = 540 + ((i * 37) % 60);
    if (ctx.clearance([x, 600, z]) > 24 && ctx.clearance([x, y, z]) > 19) { w.beam('rust', [x, y, z], [x, y1, z], 0.3).box('rust', [x, y - 1.5, z], [1.3, 1.7, 1.3], { yaw: a }).done(); }
  }
}

/** The Engine House: a block of machinery hung on a pillar beside the Spire. The straight way through is the shortcut. */
export function engineHouse(w) {
  const { ctx } = w, X = [-284, -253, -227, -196], Z = [-78, 38], Y = [606, 643, 687, 746], cz = (Z[0] + Z[1]) / 2, hz = (Z[1] - Z[0]) / 2;
  w.use('house');
  for (const [a, b] of [[X[0], X[1]], [X[2], X[3]]]) w.box('plate', [(a + b) / 2, (Y[0] + Y[3]) / 2, cz], [(b - a) / 2, (Y[3] - Y[0]) / 2, hz]);
  w.box('stone', [-240, (Y[0] + Y[1]) / 2, cz], [13, (Y[1] - Y[0]) / 2, hz]).box('plate', [-240, (Y[2] + Y[3]) / 2, cz], [13, (Y[3] - Y[2]) / 2, hz]).done();
  for (const y of [612, 690, 742]) w.box('rust', [-240, y, cz], [46, 2, hz + 2]);
  for (const x of [X[0] - 0.5, -268, -212, X[3] + 0.5]) for (const z of [Z[0] - 0.6, Z[1] + 0.6]) w.box('stone', [x, 676, z], [3, 70, 2.4]);
  w.done();
  for (const [z, s] of [[Z[1], 1], [Z[0], -1]]) for (const x of [-276, -261, -219, -204]) { // boiler pipes and rows of small windows
    w.beam('rust', [x, 616, z + s * 2.4], [x, 738, z + s * 2.4], 1.1);
    for (let i = 0; i < 9; i++) if ((i * 5 + Math.round(-x)) % 4) w.q('lamp').box([x + 4.4, 622 + i * 13, z + s * 0.2], [1.3, 0.8, 0.3], { col: rgb('#ff9a55').map((v) => v * 0.13) });
    w.done();
  }
  for (const [z, s] of [[Z[1], 1], [Z[0], -1]]) { // the mouth
    for (const x of [X[1] - 1.4, X[2] + 1.4]) w.box('rust', [x, 665, z + s * 1.2], [1.4, 24, 1.6]);
    w.box('rust', [-240, Y[2] + 1.4, z + s * 1.2], [16, 1.4, 1.6]);
    for (let i = 0; i < 6; i++) for (const x of [X[1] - 1.4, X[2] + 1.4]) w.q('lamp').box([x, Y[1] + 3 + i * 8, z + s * 2.9], [0.5, 0.5, 0.2], { col: rgb('#39ffb4') });
    w.glow.add([-240, 668, z + s * 8], '#39ffb4', 44, 1.6);
  }
  w.done();
  for (const [y, z, R, speed] of [[664, 16, 13, 0.7], [652, -12, 13, -0.7], [668, -34, 11, 0.8]]) for (const s of [-1, 1]) // wheels half sunk in the side walls
    addSpinner(w, gear(w.loose(), R, { teeth: 18, thick: 3, spokes: 5, lamps: 5 }), { at: [-240 + s * 13, y, z], axis: [1, 0, 0], speed: speed * s, radius: R + 3 });
  for (const [z, floor, phase] of [[2, 678, 0], [-24, 673.5, 2], [-60, 667.5, 4]]) { // hammers: at their lowest there is still room underneath
    const l = w.loose();
    l.box('machine', [0, 6, 0], [6, 6, 3.4]).box('hazard', [0, -1, 0], [6.4, 1, 3.8]);
    for (const s of [-1, 1]) l.q('hot').box([0, -1, s * 3.9], [5.6, 0.25, 0.1], { col: rgb(RED) });
    const object = l.build(), up = 10;
    ctx.addMover({ object, shape: { type: 'mesh', geometry: l.geometry }, bounds: { center: [-240, floor + 11, z], radius: 24 }, pose: (t, p, q) => { const s = ((((t + phase) / 5) % 1) + 1) % 1; p.set(-240, floor + 2 + up * (s < 0.12 ? 1 - smoothstep(0, 0.12, s) : smoothstep(0.35, 0.85, s)), z); q.identity(); } });
    quiet(w, object);
  }
  for (const z of [20, -14, -50]) w.glow.add([-240, 680, z], '#ff7a3a', 40, 1.8);
  w.prism('stone', circle(12, 40, -240, cz), 120, 606, { top: circle(12, 27, -240, cz) }).done(); // its pillar
  for (const y of [240, 360, 480, 570]) w.prism('rust', circle(12, 40 - ((y - 120) / 486) * 13 + 1.6, -240, cz), y, y + 4, { floor: true });
  w.box('stone', [-146, 704, -20], [51, 4, 7]).beam('stone', [-196, 660, -20], [-168, 702, -20], 4).beam('stone', [-96, 660, -20], [-124, 702, -20], 4); // the bridge to the Spire
  for (const s of [-1, 1]) w.box('rust', [-146, 710, -20 + s * 6.6], [51, 1.8, 0.5]);
  w.done();
  for (const [x, z] of [[-268, 20], [-214, -60]]) { w.prism('rust', circle(10, 6, x, z), 746, 790, { top: circle(10, 4.4, x, z) }); w.lamp([x, 791, z], { size: 0.9 }); }
  w.done();
}

/** Broken pinnacles round the shoulders of the Spire: things to fly past, and to judge speed by, on the open east side. */
export function pinnacles(w) {
  const { noise } = w.ctx;
  for (const [x, z, y1, R] of [[92, -186, 770, 17], [296, 60, 930, 15], [262, -262, 884, 14], [108, 262, 842, 13], [-196, 330, 742, 14], [330, -100, 520, 18]]) {
    w.use(`pin${x}`).shell({ x, z, y0: 0, y1, step: 14, n: 18, pick: (a, y) => (Math.floor(y / 14) % 6 === 5 ? 'rust' : 'stone'), tint: () => 0.95,
      outer: (y, a) => R * (1 + 1.3 * (1 - y / y1) ** 1.6) + (Math.floor(y / 14) % 6 === 5 ? 1.6 : 0) + 1.6 * noise.noise3(Math.cos(a) * 2 + x, y / 25, Math.sin(a) * 2) });
    w.disc('stone', y1, R + 2.5, { x, z, n: 18 });
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + x; w.beam('stone', [x + Math.cos(a) * R * 0.8, y1 - 4, z + Math.sin(a) * R * 0.8], [x + Math.cos(a) * R * 0.7, y1 + 6 + ((i * 7) % 5) * 4, z + Math.sin(a) * R * 0.7], 2.4); }
    w.lamp([x, y1 + 1, z], { size: 0.8, range: 40, power: 1.6 }); w.done();
  }
}

/** Tower cranes on pillars beside the line. Their arms sweep over it with more than ten metres to spare. */
export function cranes(w) {
  const { ctx } = w;
  for (const [x, z, y, speed, phase, foot] of [[-404, -46, 645, 0.3, 0.4, 14], [286, -226, 424, -0.34, 2, 14], [92, -186, 770, 0.26, 1, 0]]) {
    if (foot) w.use(`crane${x}`).prism('stone', circle(10, foot + 10, x, z), 0, y, { top: circle(10, 7, x, z) });
    w.use(`crane${x}`).box('rust', [x, y, z], [8, 1.4, 8]).done();
    ctx.addModel('crane-mast', { pos: [x, y + 1.4, z] });
    const geometry = ctx.modelInfo('crane-jib').collider, object = ctx.makeObject('crane-jib', { material: { sharp: true, fogScale: 0.6 } }), pivot = y + 1.4 + 42.9;
    const tip = rgb(RED), l = w.loose();
    l.q('hot').box([39.6, 1.5, 0.7], [0.5, 0.5, 0.5], { col: tip }); l.q('hot').box([20, 1.5, 0.7], [0.4, 0.4, 0.4], { col: tip }); l.q('hot').box([-12.6, 1, 0.7], [0.5, 0.5, 0.5], { col: tip });
    for (const c of l.build().children) object.add(c);
    ctx.addMover({ object, shape: { type: 'mesh', geometry }, bounds: { center: [x, pivot, z], radius: 44 }, pose: (t, p, q) => { p.set(x, pivot, z); q.setFromAxisAngle(UP, t * speed + phase); } });
    const light = w.glow.add([x, pivot, z], RED, 30, 1.2);
    ctx.onUpdate((dt, t) => { const a = t * speed + phase; light.x = x + Math.cos(a) * 38; light.z = z - Math.sin(a) * 38; light.y = pivot - 2; });
  }
}
const UP = new Vector3(0, 1, 0);

/** Four places where the storm leans on the player, each with flags to read. */
export function gusts(w) {
  const west = addGust(w, { pos: [-120, 724, 268], half: [95, 34, 62], push: [-1, 0, 7.5], period: 7, phase: 1, count: 460 });
  addBanners(w, west, [[-92, 712, 318], [-160, 706, 322], [-60, 726, 206], [-214, 722, 276]]);
  const outer = addGust(w, { pos: [-300, 646, -140], half: [80, 34, 75], push: [-7.5, 0, -1.5], period: 7.5, phase: 4, count: 460 });
  addBanners(w, outer, [[-338, 640, -122], [-296, 636, -176], [-268, 650, -122]]);
  addGust(w, { pos: [-60, 606, -240], half: [80, 40, 46], push: [2, 9, 0], period: 6.5, phase: 2, count: 380 });
  const east = addGust(w, { pos: [215, 440, -170], half: [60, 34, 95], push: [7.5, 0, -2], period: 7, phase: 3, count: 460 });
  addBanners(w, east, [[254, 446, -156], [196, 448, -186], [240, 430, -240]]);
}

/** Black crags in a boiling sea, split by the gorge of the last dive. */
export function* cliffs(w, path) {
  const { ctx } = w, { noise } = ctx, line = new GuidePath(path, 12).points.filter((p) => p.y < 640), dive = line.filter((p) => p.y < 400 && p.x < 20);
  const nearest = (list, x, z) => { let d = Infinity, y = 0; for (const p of list) { const k = (p.x - x) ** 2 + (p.z - z) ** 2; if (k < d) { d = k; y = p.y; } } return [Math.sqrt(d), y]; };
  const cx = -150, cz = -120;
  const height = (lx, lz) => {
    const x = lx + cx, z = lz + cz, d = Math.hypot(x, z * 1.1);
    const n = noise.fbm(x / 210, 3, z / 210, 5), ridge = 1 - Math.abs(noise.noise3(x / 120 + 7, 1, z / 120)) * 1.9;
    let y = 345 - 0.46 * d + n * 150 + ridge * 62 * smoothstep(60, 260, d);
    const [h, py] = nearest(dive, x, z);
    const out = smoothstep(-760, -520, x); // cliffs beside the dive, sinking into the sea past the finish
    y = Math.max(y, (py + 74 + n * 150) * Math.exp(-(((h - 104) / 66) ** 2)) * out);
    y = Math.min(y, py - 27 - 14 * smoothstep(0, 30, 30 - h) + Math.max(0, h - 30) * (2.5 + 1.5 * noise.noise3(x / 48, 8, z / 48)) + noise.noise3(x / 22, 6, z / 22) * 8 * smoothstep(20, 50, h));
    const [h2, py2] = nearest(line, x, z);
    y = Math.min(y, py2 - 45 + Math.max(0, h2 - 34) * 1.8);
    y += 11 * Math.abs(noise.noise3(x / 33, 4, z / 33)) * smoothstep(48, 90, Math.min(h, h2)) * smoothstep(-20, 30, y);
    return Math.max(-30, y);
  };
  const ground = new Mesh(heightfieldGeometry({ width: 1500, depth: 1300, cell: 10, height }), w.mats.rock);
  ground.position.set(cx, 0, cz);
  ctx.addMesh(ground);
  yield;
  const sea = new PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2);
  const water = ctx.fx.createWater({ geometry: sea, size: 9000, color: '#16242c', planar: false });
  water.object3D.position.set(0, 0, 0);
  const near = new PlaneGeometry(3200, 2600).rotateX(-Math.PI / 2).translate(-300, 0, 0);
  ctx.addCollider(near, null, { kind: 'water' });

  // The fallen wheel: once part of the Spire, now a gate half way down the dive.
  w.use('dive');
  const l = gear(w.loose(), 62, { teeth: 34, thick: 9, rim: 9, depth: 5, spokes: 0, name: 'rust' }), dir = new Vector3(-0.8, -0.6, 0.05).normalize();
  const m = new Mesh(l.hit.geometry(), w.mats.rust);
  m.position.set(-325, 175, -334); m.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), dir);
  ctx.addMesh(m);
  const v = new Vector3();
  for (let i = 0; i < 18; i++) { v.set(Math.cos((i / 18) * TAU) * 47.6, Math.sin((i / 18) * TAU) * 47.6, -4).applyQuaternion(m.quaternion).add(m.position); w.q('lamp').box(v.toArray(), [0.9, 0.9, 0.9], { col: rgb(RED) }); }
  w.glow.add([-318, 205, -334], RED, 90, 2.6);
  for (const [x, y, z] of [[-70, 345, -292], [-80, 345, -384], [-180, 262, -300], [-190, 262, -376], [-262, 196, -296], [-270, 196, -374], [-420, 88, -290], [-430, 88, -366]]) w.glow.add([x, y, z], LAMP, 110, 5); // cold floodlight along the gorge
  // Girders that came down with the wheel, jammed across the gorge well above the line, each with a lamp string.
  for (const [x, y, dz, tilt] of [[-96, 408, 6, 9], [-178, 350, -8, -12], [-262, 292, 10, 14], [-428, 172, -4, -10]]) {
    const L = 96, a = [x, y - tilt, -334 + dz - L], b = [x + 14, y + tilt, -334 + dz + L], at = (u, h) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u + h, a[2] + (b[2] - a[2]) * u];
    w.beam('rust', a, b, 1.5).beam('rust', at(0, 11), at(1, 11), 1.2);
    for (let i = 0; i < 12; i++) w.beam('rust', at(i / 12, i % 2 ? 11 : 0), at((i + 1) / 12, i % 2 ? 0 : 11), 0.55);
    for (let i = 1; i < 12; i++) w.q('lamp').box(at(i / 12, -2.2), [0.5, 0.5, 0.5], { col: rgb(LAMP) });
    w.done();
  }
  boomHoop(w, [63, 402.5, -340], [-0.98, -0.15, -0.15], [[74, 330, -372], [50, 330, -376]]);

  yield;
  // Sea stacks and the last arch, with the finish beneath it.
  const rockMesh = (g, pos = [0, 0, 0], yaw = 0) => { const k = new Mesh(g, w.mats.rock); k.position.set(...pos); k.rotation.y = yaw; ctx.addMesh(k); };
  rockMesh(archGeometry({ noise, span: 104, height: 140, thickness: 17, key: 3, sink: 12 }), [-562, -6, -312], Math.PI / 2 + 0.1);
  for (const [x, z, h, r] of [[-690, -420, 120, 26], [-720, -190, 170, 34], [-860, -440, 90, 30], [-900, -150, 130, 40], [-600, -470, 190, 38], [-1060, -480, 150, 44]])
    rockMesh(rockTubeGeometry({ noise, path: [[x, -20, z], [x + 5, h * 0.5, z - 4], [x - 3, h, z]], radius: (u) => r * (1.2 - 0.75 * u * u), relief: 6, key: Math.round(x) }));
  for (const s of [-1, 1]) w.glow.add([-556, 80, -312 + s * 30], LAMP, 70, 1.8);
  for (let i = 0; i < 8; i++) for (const s of [-1, 1]) w.lamp([-470 - i * 11, 8 + i * 0.5, -320 + s * (28 + i * 2)], { col: LAMP, size: 0.6, range: 1, power: 0 }); // a runway of beacons
  w.done();
}

/** Broken towers far out in the murk. Out of reach, so nothing here collides or casts shadows. */
export function horizon(w) {
  const { ctx } = w, r = ctx.rng.fork('horizon'), q = new Quads(), lamps = w.use('far').q('lamp');
  for (let i = 0; i < 15; i++) {
    const a = (i / 15) * TAU + r() * 0.25, d = r.range(850, 1700), x = Math.cos(a) * d, z = Math.sin(a) * d, H = r.range(260, 820), R = r.range(26, 62);
    let y = -10, k = 1.5;
    for (const u of [0.18, 0.45, 0.72, 0.9, 1]) { const y1 = H * u, k1 = k * r.range(0.62, 0.9); q.walls(circle(12, R * k, x, z), y, y1, { top: circle(12, R * k1, x, z) }); q.prism(circle(12, R * k1 * 1.15, x, z), y1 - 5, y1, { floor: true }); y = y1; k = k1; }
    for (let j = 0; j < 5; j++) { const b = r() * TAU, yy = r.range(0.2, 0.85) * H, RR = R * 1.45; lamps.box([x + Math.cos(b) * RR * 0.7, yy, z + Math.sin(b) * RR * 0.7], [1.2, 2.4, 1.2], { col: rgb('#ff9a55').map((c) => c * 0.4) }); }
    lamps.box([x, H + 3, z], [1.6, 1.6, 1.6], { col: rgb(RED) });
  }
  const m = new Mesh(q.geometry(), w.mats.stone);
  m.userData.castShadow = false;
  ctx.addMesh(m, { collide: false });
}
