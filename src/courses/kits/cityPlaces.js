import { BackSide, Color, DirectionalLight, Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry, TorusGeometry, Vector3 } from 'three';
import { FX_BLEND } from '../../render/particles.js';
import { LAYER } from '../../render/globals.js';
import { addDrone, Loose, movingMats, noGlowShadows, rgb, trackLine } from './cityBuild.js';
import { emblem, footprint, PALETTE, shift } from './cityKit.js';

/** The hand-made places and machines of Neon City. The towers between them come from City.layout. */

const TAU = Math.PI * 2, RED = '#ff3d2e', UP = new Vector3(0, 1, 0);
export const RAIL = { z: -1716, y: 150, from: -45.5, to: 882 };
export const HARBOUR = -2072;

/** The roof you leap from, with a lit landing circle and masts behind. */
export function startTower(city) {
  const { ctx } = city, y = 548.2;
  city.use(0, 0);
  city.tower({ rect: [-62, 62, -10, 66], h: 546, facade: 'facade-glass', kind: 'chamfer', tiers: 1, detail: 2, neon: '#1fd8ff' });
  const n = city.q('neon');
  for (let i = 0; i < 40; i++) { const a = (i / 40) * TAU, b = ((i + 0.55) / 40) * TAU; n.beam([Math.cos(a) * 14, y + 0.1, 24 + Math.sin(a) * 14], [Math.cos(b) * 14, y + 0.1, 24 + Math.sin(b) * 14], 0.14, { col: rgb('#1fd8ff') }); }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) n.box([s * 9, y + 0.12, 4 - i * 3], [0.18, 0.1, 0.7], { col: rgb('#ff2a78'), alpha: 0.25 });
    city.box('metal', [s * 38, y + 4, 40], [12, 4, 9], { col: [0.7, 0.72, 0.78] }).box('concrete', [s * 40, y + 2, 12], [8, 2, 6]);
    ctx.addModel('lattice-mast', { pos: [s * 34, y + 8, 40], scale: 1.1 });
    ctx.addModel('water-tower', { pos: [s * 46, y, 56], scale: 1.2 });
    ctx.addModel('vent-fan', { pos: [s * 40, y + 5, 12], rot: [-Math.PI / 2, 0, 0], scale: 2 });
    city.glow.add([s * 12, y + 5, 4], s > 0 ? '#ff2a78' : '#1fd8ff', 38, 1.2);
  }
  city.solid.flush();
}

/** A glazed walkway between two walls, along x or z. */
function skybridge(city, { at, half, axis, col, deep = 3 }) {
  city.use(at[0], at[2]);
  const along = axis === 'x', half3 = (h, y, w) => (along ? [h, y, w] : [w, y, h]), P = (l, y, s) => (along ? [at[0] + l, at[1] + y, at[2] + s] : [at[0] + s, at[1] + y, at[2] + l]);
  const [a, b] = along ? [half, 3.1] : [3.1, half];
  city.q('facade-office').walls([[at[0] - a, at[2] - b], [at[0] + a, at[2] - b], [at[0] + a, at[2] + b], [at[0] - a, at[2] + b]], at[1] - deep + 0.8, at[1] + deep - 0.8, { cell: [3.6, 4.4, 6, 6], alpha: 0.93 });
  for (const y of [-deep + 0.4, deep - 0.4]) city.q('metal').box(P(0, y, 0), half3(half, 0.4, 3.4), { col: [0.6, 0.62, 0.68] });
  for (const s of [-1, 1]) for (const y of [-deep, deep]) city.q('neon').beam(P(-half, y, s * 3.4), P(half, y, s * 3.4), 0.13, { col: rgb(col) });
  city.solid.hit.box(at, half3(half, deep, 3.4));
  city.solid.flush();
}

/** Cable with lamps, slung between two points. */
function cable(city, a, b, sag, col, lamps = 9) {
  city.use((a[0] + b[0]) / 2, (a[2] + b[2]) / 2);
  const P = (u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - sag * 4 * u * (1 - u), a[2] + (b[2] - a[2]) * u];
  for (let i = 0; i < 16; i++) city.beam('metal', P(i / 16), P((i + 1) / 16), 0.09, { col: [0.2, 0.2, 0.22] });
  for (let i = 1; i < lamps; i++) { const p = P(i / lamps); city.q('neon').box([p[0], p[1] - 0.7, p[2]], [0.32, 0.45, 0.32], { col: rgb(col).map((v) => v * 0.8) }); }
  city.solid.flush();
}

export function bridges(city) {
  skybridge(city, { at: [0, 526, -378], half: 29, axis: 'x', col: '#8b52ff' });
  skybridge(city, { at: [0, 446, -462], half: 29, axis: 'x', col: '#2dffb0' });
  skybridge(city, { at: [378, 346, -840], half: 29, axis: 'z', col: '#ff2a78' });
  skybridge(city, { at: [630, 378, -843], half: 32, axis: 'z', col: '#1fd8ff' });
  cable(city, [-28, 540, -440], [28, 534, -484], 7, '#ff2a78'); cable(city, [-28, 512, -530], [28, 520, -560], 8, '#1fd8ff');
  cable(city, [360, 424, -868], [392, 428, -812], 7, '#e9f2ff'); cable(city, [530, 400, -812], [560, 396, -868], 7, '#ff3d2e');
}

/** The Lantern: a tower with a glowing atrium straight through it. The ring inside counts as ring 11. */
export function lantern(city) {
  const X = [782, 826, 854, 896], Z = [-1330, -1190], Y = [240, 288], TOP = 372, mint = '#2dffb0';
  city.use(840, -1250);
  const rect = (x0, x1, z0 = Z[0], z1 = Z[1]) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const wall = { cell: [3.0, 3.3, 12, 12], col: [0.95, 1, 1.05], alpha: 0.72 }, w = city.q('facade-brown-lit'), conc = city.q('concrete'), n = city.q('neon'), { hit } = city.solid;
  for (const [a, b] of [[X[0], X[1]], [X[2], X[3]]]) { w.walls(rect(a, b), 0, TOP, wall); hit.walls(rect(a, b), 0, TOP); }
  w.walls(rect(X[1], X[2]), 0, Y[0], wall); hit.prism(rect(X[1], X[2]), 0, Y[0]);
  w.walls(rect(X[1], X[2]), Y[1], TOP, wall); hit.walls(rect(X[1], X[2]), Y[1], TOP); hit.cap(rect(X[1], X[2]), Y[1], { up: -1 });
  city.q('metal').cap(rect(X[1], X[2]), Y[0], { col: [0.8, 0.85, 0.95] }); city.q('metal').cap(rect(X[1], X[2]), Y[1], { up: -1, col: [0.7, 0.75, 0.85] });
  const lid = rect(X[0] - 1, X[3] + 1, Z[0] - 1, Z[1] + 1), upper = rect(X[0] + 14, X[3] - 14, Z[0] + 20, Z[1] - 20);
  for (const q of [conc, hit]) q.prism(lid, TOP - 0.5, TOP + 3, { floor: true });
  city.q('facade-glass').walls(upper, TOP + 3, TOP + 74, { cell: [7, 3.6, 4, 8], alpha: 0.4 }); conc.cap(upper, TOP + 74); hit.prism(upper, TOP + 3, TOP + 74);
  for (const [z, s] of [[Z[1], 1], [Z[0], -1]]) for (const [k, v] of [[0.6, 1], [3.4, 0.5], [6.2, 0.25]]) { // nested frames that draw the eye to the portal
    const p = [[X[1] - k, Y[0] - k], [X[2] + k, Y[0] - k], [X[2] + k, Y[1] + k], [X[1] - k, Y[1] + k]];
    for (let i = 0; i < 4; i++) n.beam([...p[i], z + s * 0.3], [...p[(i + 1) % 4], z + s * 0.3], 0.32, { col: rgb(mint).map((c) => c * v) });
  }
  city.screen([804, 264, Z[1]], [0, 1], 26, 56, { col: '#ff2a78', show: 0.1 }); city.screen([876, 264, Z[1]], [0, 1], 26, 56, { col: '#1fd8ff', show: 0.62 });
  city.wallSign([840, 304, Z[1]], [0, 1], { size: 30, kind: 0, col: mint });
  city.solid.flush();

  // Inside: balconies, three bridges to fly between, and columns of paper lanterns.
  for (const [x, s] of [[X[1], 1], [X[2], -1]]) for (const y of [249, 258, 267, 276]) {
    city.box('metal', [x + s * 0.9, y, -1260], [0.9, 0.25, 69], { col: [0.75, 0.78, 0.85] });
    n.beam([x + s * 1.8, y + 0.3, -1191], [x + s * 1.8, y + 0.3, -1329], 0.1, { col: rgb(y === 258 ? '#ff2a78' : mint).map((v) => v * 0.6) });
  }
  city.solid.flush();
  for (const [y, z] of [[246, -1238], [281, -1262], [244, -1312]]) {
    city.box('metal', [840, y, z], [14, 0.6, 2.2], { col: [0.8, 0.82, 0.9] });
    for (const s of [-1, 1]) n.beam([826, y + 0.7, z + s * 2.2], [854, y + 0.7, z + s * 2.2], 0.1, { col: rgb('#ff2a78') });
    city.solid.flush();
  }
  for (const z of [-1216, -1252, -1290, -1320]) for (const x of [831.4, 848.6]) {
    city.beam('metal', [x, 288, z], [x, 262, z], 0.07, { col: [0.2, 0.2, 0.2] });
    for (let y = 284; y > 262; y -= 4.4) { // paper lanterns: eight sides, fatter in the middle, dark rims
      const p = (r) => shift(footprint('chamfer', r * 2, r * 2, 0.29), x, z), c = rgb('#ff6a4a').map((v) => v * 0.2);
      for (const q of [n, city.solid.hit]) { q.walls(p(0.62), y - 1.45, y, { top: p(1.1), col: c }); q.walls(p(1.1), y, y + 1.45, { top: p(0.62), col: c.map((v) => v * 1.5) }); }
      for (const s of [-1, 1]) for (const q of [city.q('metal'), city.solid.hit]) q.prism(p(0.7), y + s * 1.5 - 0.14, y + s * 1.5 + 0.14, { floor: true, col: [0.15, 0.12, 0.12] });
    }
    city.solid.flush();
  }
  for (const z of [-1210, -1262, -1312]) city.glow.add([840, 270, z], z === -1262 ? '#ff7a5a' : mint, 42, 1.8);
}

/** Elevated railway: girders on pillars, two trains shuttling between stations inside the end towers. */
export function viaduct(city) {
  const { ctx } = city, { z, y, from, to } = RAIL;
  for (let x = -12; x < 852; x += 72) { // in pieces, so that each belongs to its district
    const e = Math.min(852, x + 72), m = (x + e) / 2, h = (e - x) / 2;
    city.use(m, z);
    city.box('concrete', [m, y - 2.6, z], [h, 1.4, 3.2]).box('concrete', [m, y - 0.6, z], [h, 0.6, 4.6]);
    for (const s of [-1, 1]) { city.box('metal', [m, y + 0.6, z + s * 4.4], [h, 0.6, 0.14], { col: [0.6, 0.62, 0.66] }); city.q('neon').beam([x, y + 1.3, z + s * 4.4], [e, y + 1.3, z + s * 4.4], 0.1, { col: rgb('#3f74ff') }); }
    for (const s of [-3, -1.4, 1.4, 3]) city.q('metal').box([m, y + 0.1, z + s], [h, 0.1, 0.09], { bottom: false });
  }
  city.solid.flush();
  for (let x = 63; x < 850; x += 84) {
    city.use(x, z);
    city.box('concrete', [x, (y - 4) / 2, z], [1.6, (y - 4) / 2, 1.6]).box('concrete', [x, y - 5, z], [2.2, 1.2, 4.2]);
    for (const h of [y - 14, y - 26, y - 38]) for (const s of [-1, 1]) city.q('neon').box([x, h, z + s * 1.66], [1.5, 0.12, 0.05], { col: rgb(RED) });
    city.solid.flush();
  }
  for (const [x, s] of [[-16, 1], [852, -1]]) { // station mouths
    city.use(x, z);
    city.box('metal', [x + s * 0.4, y + 3, z], [0.5, 4.6, 6], { col: [0.02, 0.02, 0.03] });
    for (const [a, b] of [[[-1, 6], [8, 6]], [[8, 6], [8, -6]], [[8, -6], [-1, -6]]]) city.q('neon').beam([x + s, y + a[0], z + a[1]], [x + s, y + b[0], z + b[1]], 0.25, { col: rgb('#e9f2ff') });
    city.solid.flush();
  }
  const train = new Loose(movingMats(city), city.ctx.own);
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 20;
    train.box('metal', [x, 0, 0], [9.6, 1.7, 1.45], { col: [0.75, 0.78, 0.85] });
    for (const s of [-1, 1]) {
      for (let k = 0; k < 6; k++) train.q('neon').box([x - 7.5 + k * 3, 0.35, s * 1.47], [1.15, 0.55, 0.03], { col: [0.5, 0.42, 0.28] });
      train.q('neon').box([x, -0.9, s * 1.47], [9.4, 0.08, 0.03], { col: rgb('#1fd8ff') });
    }
  }
  train.box('metal', [0, -0.4, 0], [29, 0.8, 1], { col: [0.3, 0.3, 0.34] });
  for (const s of [-1, 1]) for (const k of [-1, 1]) train.q('neon').box([s * 29.65, -0.5, k * 0.9], [0.05, 0.22, 0.3], { col: [1, 0.95, 0.85] });
  const span = to - from, V = 38;
  for (const [side, phase] of [[-2.2, 0.18], [2.2, 0.66]]) {
    const object = train.build(), light = city.glow.add([0, 0, 0], '#ffe0b0', 34, 1.2);
    const pose = (t, p, q) => { const u = ((((t * V) / (2 * span) + phase) % 1) + 1) % 1; p.set(from + span * (u < 0.5 ? u * 2 : 2 - u * 2), y + 2.1, z + side); q.identity(); };
    ctx.addMover({ object, shape: { type: 'box', half: [29.6, 1.7, 1.45] }, bounds: { center: [(from + to) / 2, y + 2, z], radius: span / 2 + 32 }, pose });
    noGlowShadows(city, object);
    ctx.onUpdate(() => { light.x = object.position.x; light.y = y + 4; light.z = z + 8; });
  }
}

/** Torus drawn and solid, with circles of light at the given radii: [radius, depth offset, colour, alpha]. */
function hoop(city, c, R, tube, lines, turned = false) {
  const g = new TorusGeometry(R, tube, 8, 56);
  if (turned) g.rotateY(Math.PI / 2);
  g.translate(...c);
  city.q('metal').add(g, null, { col: [0.6, 0.62, 0.7] }); city.solid.hit.add(g);
  const P = (a, r, d) => (turned ? [c[0] + d, c[1] + Math.sin(a) * r, c[2] + Math.cos(a) * r] : [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r, c[2] + d]);
  for (const [r, d, col, alpha] of lines) for (let i = 0; i < 56; i++) city.q('neon').beam(P((i / 56) * TAU, r, d), P(((i + 1) / 56) * TAU, r, d), tube * 0.13, { col: rgb(col), alpha });
}

/** The finish: a giant ring of light hung between two towers at the water's edge. */
export function halo(city) {
  const c = [0, 48, -2030], R = 24;
  city.use(0, -2030);
  hoop(city, c, R, 1.5, [[R - 1.55, 0, '#1fd8ff', 0.25], [R + 0.6, 1.5, '#ff2a78', 1], [R + 0.6, -1.5, '#ff2a78', 1]]);
  for (const s of [-1, 1]) {
    for (const a of [-0.45, 0, 0.45]) city.beam('metal', [s * Math.cos(a) * (R + 1), c[1] + Math.sin(a) * (R + 1), c[2]], [s * 31, c[1] + Math.sin(a) * (R + 12), c[2]], 0.6, { col: [0.5, 0.52, 0.6] });
    city.screen([s * 52, 110, -2004], [0, 1], 34, 60, { col: s > 0 ? '#ff2a78' : '#1fd8ff', show: 0.05 }); // the two towers mirror each other
    for (let i = 0; i < 9; i++) city.q('neon').box([s * 29.8, 30 + i * 9, -2006], [0.12, 0.3, 1.6], { col: rgb('#e9f2ff'), alpha: 0.25 });
    city.glow.add([s * 14, 48, -2016], s > 0 ? '#ff2a78' : '#1fd8ff', 60, 2.4);
  }
  city.solid.flush();
}

/** What the tight lines slip past (the third uses the railway). */
export function dareProps(city) {
  city.use(20, -534); // a video wall standing 9 m off a buttress: fly behind it
  city.box('metal', [16, 468, -534], [0.4, 21, 13], { col: [0.3, 0.31, 0.36] }).box('concrete', [26.7, 440, -534], [1.5, 72, 14]);
  city.q('screen').quad([15.56, 447.5, -546.5], [15.56, 447.5, -521.5], [15.56, 488.5, -521.5], [15.56, 488.5, -546.5], [0, 0, 25, 41], rgb('#8b52ff'), 0.33);
  for (const y of [449, 487]) for (const z of [-524, -544]) city.beam('metal', [16, y, z], [26, y, z], 0.35, { col: [0.4, 0.4, 0.46] });
  for (const z of [-521, -547]) city.q('neon').beam([16, 447, z], [16, 489, z], 0.2, { col: rgb('#2dffb0') });
  for (let i = 0; i < 5; i++) city.q('neon').box([25.16, 466 - i * 0.6, -521.5 - i * 6], [0.08, 0.35, 2], { col: rgb('#2dffb0'), alpha: 0.25 });
  city.glow.add([8, 468, -534], '#8b52ff', 55, 2); city.glow.add([21, 468, -534], '#2dffb0', 26, 1.2);
  city.solid.flush();

  city.use(504, -861); // a hoop on a pole in the mouth of a side street
  hoop(city, [504, 359, -861], 6.9, 1.1, [[5.75, 0, '#2dffb0', 0.25], [8.05, 0, '#ff2a78', 1]], true);
  city.beam('metal', [504, 0, -861], [504, 351.2, -861], 1.1, { col: [0.5, 0.52, 0.56] });
  for (let y = 40; y < 350; y += 12) city.q('neon').box([504, y, -861], [1.16, 0.15, 1.16], { col: rgb('#ff2a78').map((v) => v * 0.6) });
  city.glow.add([498, 359, -861], '#2dffb0', 34, 1.4);
  city.solid.flush();
}

/** Everything that moves: patrol drones on lines of light, turning and sliding billboards. */
export function machines(city) {
  const { ctx } = city;
  const orbit = (n, f) => Array.from({ length: n + 1 }, (_, i) => f((i / n) * TAU));

  // Avenue one: a sentry crossing above the line, another circling beside it.
  city.use(0, -222); trackLine(city, [[-22, 535, -222], [22, 535, -222]], RED);
  addDrone(city, { pos: (t, p) => p.set(21 * Math.sin(t * 0.9), 535, -222), bounds: { center: [0, 535, -222], radius: 25 } });
  city.use(0, -505); trackLine(city, orbit(40, (a) => [-18.5 + 6 * Math.cos(a), 470 + 9 * Math.sin(a), -505]), RED);
  addDrone(city, { pos: (t, p) => p.set(-18.5 + 6 * Math.cos(t * 1.1), 470 + 9 * Math.sin(t * 1.1), -505), bounds: { center: [-18.5, 470, -505], radius: 13 } });

  // Avenue two: fly through the middle of the carousel.
  const hub = [652, 336.5, -850.5], R = 16.5;
  city.use(652, -850); trackLine(city, orbit(80, (a) => [hub[0], hub[1] + R * Math.sin(a), hub[2] + R * Math.cos(a)]), RED);
  for (let k = 0; k < 4; k++) { const f = (k * TAU) / 4; addDrone(city, { pos: (t, p) => p.set(hub[0], hub[1] + R * Math.sin(t * 0.7 + f), hub[2] + R * Math.cos(t * 0.7 + f)), bounds: { center: hub, radius: 20 } }); }

  // The bend round the Lantern, the railway avenue, and an escort for the last dive.
  for (const [x, y, z, k] of [[941, 238, -1392, 0], [975, 238, -1382, 2.2]]) { city.use(x, z); trackLine(city, [[x, y - 17, z], [x, y + 17, z]], RED); addDrone(city, { pos: (t, p) => p.set(x, y + 16 * Math.sin(t * 0.8 + k), z), bounds: { center: [x, y, z], radius: 20 } }); }
  city.use(525, -1680); trackLine(city, [[525, 193.5, -1654], [525, 193.5, -1704]], RED);
  addDrone(city, { pos: (t, p) => p.set(525, 193.5, -1679 + 24 * Math.sin(t * 0.8)), bounds: { center: [525, 193.5, -1679], radius: 28 } });
  for (const s of [-1, 1]) {
    const c = [s * 19 + 2, 65, -1948];
    city.use(c[0], c[2]); trackLine(city, orbit(36, (a) => [c[0] + 5 * Math.cos(a), c[1] + 8 * Math.sin(a), c[2]]), RED);
    addDrone(city, { pos: (t, p) => p.set(c[0] + 5 * Math.cos(s * t), c[1] + 8 * Math.sin(s * t), c[2]), bounds: { center: c, radius: 12 } });
  }

  // Billboards. Both faces show a picture; red lights run along the edges, so the moving edge is always clear.
  const board = (w, h, axis, col, show) => {
    const l = new Loose(movingMats(city), city.ctx.own), X = w / 2, Y = h / 2, c = rgb(col), red = rgb(RED), at = (u, v, s) => (axis === 'x' ? [u, v, s * 0.42] : [s * 0.42, v, -u]);
    l.box('metal', [0, 0, 0], axis === 'x' ? [X + 0.5, Y + 0.5, 0.4] : [0.4, Y + 0.5, X + 0.5], { col: [0.3, 0.31, 0.35] });
    l.q('screen').quad(at(-X, -Y, 1), at(X, -Y, 1), at(X, Y, 1), at(-X, Y, 1), [0, 0, w, h], c, show);
    l.q('screen').quad(at(X, -Y, -1), at(-X, -Y, -1), at(-X, Y, -1), at(X, Y, -1), [0, 0, w, h], c, show);
    for (const s of [-1, 1]) {
      l.q('neon').beam(at(s * (X + 0.5), -Y - 0.5, 0), at(s * (X + 0.5), Y + 0.5, 0), 0.24, { col: red });
      l.q('neon').beam(at(-X - 0.5, s * (Y + 0.5), 0), at(X + 0.5, s * (Y + 0.5), 0), 0.16, { col: red.map((v) => v * 0.6) });
    }
    return l;
  };
  const turning = ({ at, r, h, speed, arm, col, show }) => {
    const object = board(r * 2 - 1, h, 'x', col, show).build();
    ctx.addMover({ object, shape: { type: 'box', half: [r, h / 2 + 0.5, 0.42] }, bounds: { center: at, radius: Math.hypot(r, h / 2) + 1 }, pose: (t, p, q) => { p.set(...at); q.setFromAxisAngle(UP, t * speed); } });
    noGlowShadows(city, object);
    city.use(at[0], at[2]);
    for (const s of [-1, 1]) { const y = at[1] + s * (h / 2 + 1.6); city.beam('metal', [at[0], y, at[2]], [at[0] + arm[0], y, at[2] + arm[1]], 0.6, { col: [0.5, 0.5, 0.55] }).beam('metal', [at[0], y, at[2]], [at[0], y - s, at[2]], 0.4, { col: [0.4, 0.4, 0.44] }); }
    city.solid.flush(); city.glow.add(at, col, 44, 2);
  };
  turning({ at: [546, 354, -821.5], r: 8, h: 15, speed: 0.75, arm: [0, 10], col: '#ff2a78', show: 0.35 });
  turning({ at: [43.5, 96, -1815], r: 7.5, h: 15, speed: 0.8, arm: [9, 0], col: '#1fd8ff', show: 0.9 });
  turning({ at: [3, 96, -1815], r: 7.5, h: 15, speed: -0.8, arm: [-9, 0], col: '#ff2a78', show: 0.9 });

  // The sliding wall: comes out of a side street on rails that show how far it goes.
  const slide = board(24, 17, 'z', '#8b52ff', 0.6).build(), mid = [336, 389, -806], reach = 11;
  ctx.addMover({ object: slide, shape: { type: 'box', half: [0.42, 9, 12.5] }, bounds: { center: mid, radius: 28 }, pose: (t, p, q) => { p.set(mid[0], mid[1], mid[2] - reach * Math.sin(t * 0.7)); q.identity(); } });
  noGlowShadows(city, slide);
  city.use(336, -806);
  for (const y of [379.2, 398.8]) {
    city.beam('metal', [336, y, -830.5], [336, y, -780], 0.45, { col: [0.5, 0.5, 0.55] });
    for (const x of [308, 365]) city.beam('metal', [336, y, -790], [x, y, -790], 0.4, { col: [0.45, 0.45, 0.5] });
  }
  city.solid.flush(); city.glow.add([330, 389, -818], '#8b52ff', 46, 2);
}

/** Beams of light in the wet air: slow searchlights on roofs, and spill below the bridges. */
export function beams(city) {
  const { ctx } = city, d = new Vector3();
  const sweep = [[-64, 550, 58, '#7fb4ff', 1], [64, 550, 58, '#ff7ab8', -1], [806, 376, -1240, '#5dffc4', 1], [872, 376, -1280, '#5dffc4', -1], [-52, 246, -2036, '#6fd6ff', 1], [52, 246, -2036, '#ff6aa8', -1]];
  sweep.forEach(([x, y, z, color, s], i) => {
    const cone = ctx.fx.createLightCone({ pos: [x, y, z], dir: [0, 1, 0], length: 260, angle: 0.05, color, intensity: 1.6, radius: 1.2 });
    ctx.onUpdate((dt, t) => cone.setDirection?.(d.set(s * (0.35 + 0.25 * Math.sin(t * 0.16 + i)), 1, 0.35 * Math.sin(t * 0.11 + i * 2)).normalize()));
  });
  for (const [x, y, z, color] of [[-14, 443, -462, '#6affc8'], [14, 443, -462, '#6affc8'], [378, 343, -826, '#ff6aa8'], [378, 343, -856, '#ff6aa8'], [840, 287, -1200, '#5dffc4'], [840, 287, -1320, '#5dffc4']]) ctx.fx.createLightCone({ pos: [x, y, z], dir: [0, -1, 0], length: 44, angle: 0.3, color, intensity: 1.1, radius: 0.5 });
}

/** Black water beyond the quay, with boats at anchor and the far shore's lights. */
export function harbour(city) {
  const { ctx } = city, g = new PlaneGeometry(760, 900).rotateX(-Math.PI / 2).translate(0, -3, HARBOUR - 450);
  ctx.fx.createWater({ geometry: g, size: 900, color: '#0c2233', planar: true });
  ctx.addCollider(g.clone(), null, { kind: 'water' });
  city.use(0, -2080);
  city.box('concrete', [0, -2, HARBOUR], [380, 2.6, 1.6]);
  for (const s of [-1, 1]) city.box('concrete', [s * 381, -2, HARBOUR - 450], [1.6, 2.6, 450]);
  city.solid.flush();
  for (let x = -360; x <= 360; x += 24) city.q('neon').box([x, 1.1, HARBOUR + 1], [0.3, 0.4, 0.3], { col: rgb(x % 48 ? '#ff2a78' : '#e9f2ff') });
  const m = city.far.shore ??= {}, keep = city.chunk, near = city.solid.hit; // emblems tall as houses, mirrored in the bay
  city.chunk = m;
  [[-250, 150, 1, '#1fd8ff'], [-70, 210, 0, '#ff2a78'], [120, 170, 2, '#8b52ff'], [280, 140, 3, '#ff3d2e']].forEach(([x, y, kind, col]) => {
    city.q('concrete').box([x, y / 2, -2955], [26, y / 2, 8], { col: [0.3, 0.32, 0.4] });
    city.strokes(emblem(kind), [x - 21, y - 50, -2946], [1, 0], 42, 0.9, rgb(col));
  });
  city.chunk = keep; city.solid.hit = near;
  const r = city.rng.fork('boats');
  for (let i = 0; i < 12; i++) {
    const x = (i % 2 ? 1 : -1) * r.range(110, 330), z = HARBOUR - r.range(60, 800), k = r.range(8, 20), yaw = r() * 6.28, y = -2.4;
    city.box('metal', [x, y + 1.4, z], [k * 0.24, 1.8, k], { yaw, col: [0.25, 0.27, 0.34] }).box('metal', [x, y + 5, z], [k * 0.16, 2, k * 0.35], { yaw, col: [0.75, 0.77, 0.82] });
    const dx = Math.sin(yaw) * k, dz = Math.cos(yaw) * k, c = rgb(r.pick(PALETTE)); // a string of lights from bow to mast to stern
    for (const s of [-1, 1]) city.beam('metal', [x + dx * s, y + 3, z + dz * s], [x, y + 9 + k * 0.4, z], 0.06).q('neon').beam([x + dx * s, y + 3.2, z + dz * s], [x, y + 9 + k * 0.4, z], 0.1, { col: c });
    city.q('neon').box([x, y + 5.4, z], [k * 0.165, 0.5, k * 0.3], { yaw, col: [0.6, 0.5, 0.3] });
    city.glow.add([x, 5, z], '#ffd9a0', 40, 1); city.solid.flush();
  }
}

/** Colour of the city's own light in the wet air: dusty plum, a little warm. The fog uses it too, so the skyline sinks into it. */
export const HAZE = '#403741';

/**
 * Light of the whole city hanging in the rain: strongest at the horizon, gone about thirty degrees up. It lies over the sky
 * only (a shell beyond the last tower) and hides the edge where the haze of the sky photograph stops.
 */
export function cityGlow(city) {
  const { ctx } = city;
  const m = ctx.own(new ShaderMaterial({
    name: 'city-glow', transparent: true, depthWrite: false, fog: false, side: BackSide, ...FX_BLEND,
    uniforms: { uLow: { value: new Color(HAZE).multiplyScalar(1.15) }, uWarm: { value: new Color('#74553a') }, uHigh: { value: new Color('#252b46') } },
    vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform vec3 uLow, uWarm, uHigh; varying vec3 vD;
      void main() {
        vec3 d = normalize(vD); float h = max(d.y, 0.0), az = atan(d.x, d.z);
        float glow = 0.5 + 0.28 * sin(az * 2.0 + 0.7) + 0.22 * sin(az * 5.0 + 2.1); // some districts burn brighter
        float a = 0.95 * exp(-h * h * 9.0 - h * 3.4) * (1.0 - smoothstep(0.35, 0.6, h));
        vec3 c = mix(uLow, uHigh, smoothstep(0.0, 0.34, h)) + uWarm * glow * 0.42 * exp(-h * 11.0);
        c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.0025; // no steps in the gradient
        gl_FragColor = vec4(max(c, 0.0) * a, a);
      }`,
  }));
  const shell = new Mesh(new SphereGeometry(3600, 48, 24), m);
  shell.name = 'city-glow'; shell.frustumCulled = false; shell.renderOrder = -20;
  ctx.addMesh(shell, { collide: false });
  shell.castShadow = false; shell.layers.set(LAYER.FX);
}

/**
 * Rim light for the pilot. It always comes from steeply above and a little ahead, so it catches the back and the
 * leading edges of the suit. Walls stay as dark as they were, and its mirror image in the wet streets stays below the view.
 */
export function rimLight(city, { color = '#ffc2dc', intensity = 0.9 } = {}) {
  const { ctx } = city, light = new DirectionalLight(color, intensity), f = new Vector3();
  light.castShadow = false;
  ctx.group.add(light, light.target);
  ctx.onUpdate((dt, t, camera) => {
    camera.getWorldDirection(f); f.y = 0;
    if (f.lengthSq() < 1e-4) return;
    light.position.copy(f.normalize()).multiplyScalar(0.36).setY(0.93).multiplyScalar(100);
  });
}
