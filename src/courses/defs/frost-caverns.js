import { Mesh, PlaneGeometry, Vector3 } from 'three';
import { buildRoute } from '../route.js';
import { archGeometry, heightfieldGeometry, rockTubeGeometry, tunnelGeometry } from '../terrain.js';
import { canyonGeometry, profile } from '../canyon.js';
import { caveGeometry, caveShape } from '../cave.js';
import { addFallingIcicle } from '../icicle.js';
import { addTree } from '../kits/trees.js';
import { clamp, mix, smoothstep } from '../noise.js';

/**
 * Frost Caverns: down a snowy gully and into the mountain. The Blue Nave with its ice columns, a passage full of mist (or the
 * narrow crevasse that cuts it short), the reveal of the Great Vault, a gallery of loose icicles, the Mirror Hall lit from
 * its far end, and out into the evening sun over a frozen lake.
 */

const MOUTH = -470, EXIT = -2420, LAKE = 126;

// The axis of the cave: where it runs, half width, ceiling height above the axis, height of the floor.
const k = (x, y, z, wide, high, floor) => ({ at: [x, y, z], wide, high, floor });
const KNOTS = [
  k(-11, 541, MOUTH - 32, 19, 18, 524), k(-14, 530, -570, 18, 17, 514), k(26, 510, -690, 18, 17, 494), k(78, 492, -800, 20, 19, 474),
  k(90, 482, -880, 46, 46, 434), k(92, 470, -1000, 48, 48, 434), // the Blue Nave
  k(92, 456, -1085, 19, 18, 438), k(160, 441, -1180, 18, 17, 424), k(204, 424, -1290, 18, 17, 407), k(142, 405, -1405, 18, 17, 388),
  k(24, 388, -1480, 22, 22, 368), k(-60, 372, -1560, 74, 74, 290), k(-104, 346, -1690, 78, 86, 290), // the Great Vault
  k(-122, 322, -1800, 21, 21, 302), k(-92, 303, -1905, 18, 19, 285), k(-24, 282, -2020, 19, 20, 263),
  k(14, 268, -2100, 36, 32, 236), k(20, 256, -2215, 38, 34, 236), // the Mirror Hall
  k(10, 242, -2310, 20, 20, 222), k(1, 231, EXIT + 28, 23, 22, 208),
];
const CREVASSE = [k(70, 458, -1048, 10, 9.5, 447), k(50, 445, -1120, 8.5, 9.5, 434), k(14, 425, -1230, 8.5, 9.5, 414), k(-12, 405, -1345, 8.5, 10, 394), k(-32, 388, -1452, 9, 10, 377), k(-46, 375, -1530, 10, 10, 364)];

const inCrack = (x, y, z, yaw, radius = 6.8) => ({ pos: [x, y, z], yaw, pitch: -0.16, radius });
const { path, rings } = buildRoute([
  [0, 640, 90],
  { at: [0, 611, -80], ring: { radius: 11 } },
  { at: [16, 586, -225], ring: { radius: 10 } },
  { at: [2, 563, -370], ring: { radius: 10, checkpoint: true } },
  { at: [-11, 543, -492], ring: { radius: 10 } }, // into the mountain
  { at: [-10, 526, -588], ring: { radius: 9 } },
  { at: [26, 508, -690], ring: { radius: 9 } },
  { at: [80, 489, -806], ring: { radius: 9.5, checkpoint: true } }, // the Blue Nave opens
  { at: [81, 463, -985], ring: { radius: 10, type: 'boost', checkpoint: true } }, // on into the mist, or left into the Crevasse
  { at: [96, 452.5, -1090], ring: { radius: 9, alt: inCrack(59.5, 450.5, -1088, 0.28) } },
  { at: [157, 439, -1175], ring: { radius: 9, alt: inCrack(32, 435, -1175, 0.28) } },
  { at: [204, 422, -1290], ring: { radius: 9, alt: inCrack(0.5, 415, -1290, 0.23) } },
  { at: [142, 403.5, -1405], ring: { radius: 9, alt: inCrack(-22, 396, -1400, 0.18) } },
  { at: [24, 386, -1480], ring: { radius: 10, checkpoint: true, alt: inCrack(-39, 380.5, -1492, 0.18, 7.5) } }, // the Great Vault opens
  { at: [-72, 355, -1610], ring: { radius: 10, type: 'boost' } },
  { at: [-122, 322, -1796], ring: { radius: 10, checkpoint: true } },
  { at: [-92, 302, -1905], ring: { radius: 9 } }, // the gallery
  { at: [-24, 281, -2020], ring: { radius: 9, checkpoint: true } },
  { at: [18, 256, -2160], ring: { radius: 9, type: 'boost' } }, // the Mirror Hall
  { at: [10, 239, -2312], ring: { radius: 9.5 } },
  { at: [0, 222, EXIT - 14], ring: { radius: 11, checkpoint: true } }, // daylight
  { at: [0, 185, -2625], ring: { radius: 10 } },
  { at: [0, 152, -2815], ring: { radius: 11, type: 'finish' } },
  [0, 160, -2920], [0, 164, -3100],
]);

const DARES = [
  // A wide gate with a low lintel: pilots differ in how far left they swing, but not in height, so the near miss is overhead
  { name: 'Between the Columns', path: [[81.3, 488.7, -805.9], [71.5, 480.5, -859.8], [64.3, 472.9, -904.9], [59.3, 468.7, -925.9], [63, 465.8, -949.2], [79.9, 462.4, -985.5]] },
  { name: 'The Broken Spire', path: [[-72, 355, -1610], [-90, 347, -1648], [-112, 340, -1690], [-119, 333, -1740], [-122, 322, -1796]] },
];

export default {
  id: 'frost-caverns',
  name: 'Frost Caverns',
  order: 3,
  blurb: 'Under the mountain, where the ice still moves. Listen for the crack.',
  mechanic: 'Loose icicles: a crack and falling snow, then they drop',
  assets: ['ice-blue', 'ice-cracked', 'snow', 'frost-rock', 'snow-rock', 'sky-frost-caverns', 'icicles', 'ice-spire', 'ice-shards', 'fir-snow-a', 'fir-snow-b', 'boulder-blocky', 'boulder-round'],
  altitudeBase: LAKE,
  env: {
    hdri: 'sky-frost-caverns', hdriRotation: 1.96, exposure: 1.15,
    sun: { azimuth: -0.2419, elevation: 0.3128, color: '#ffd3a4', intensity: 3.4 }, // low ahead: it meets the player at the way out
    ambient: 1,
    fog: { color: '#7fb0d6', density: 0.0009, heightFalloff: 0.0015, base: 100, skyMix: 0.2 },
    godRays: 0.35,
    grade: { temperature: -0.1, tint: 0, contrast: 1.08, saturation: 1.08, lift: [0, 0.004, 0.014], gamma: [1, 1, 1.02], gain: [1, 1.01, 1.04] },
    debris: { color: '#cfefff', dust: '#eef8ff', sparks: '#bfeaff' },
    bloom: 0.5, precipitation: 'snow',
  },
  start: { pos: path[0], yaw: 0, pitch: -0.17, speed: 32 },
  rings, path,
  shortcuts: [{ name: 'The Crevasse', path: [[81, 463, -985], ...CREVASSE.map((n) => [n.at[0], n.at[1] - 0.5, n.at[2]]), [-72, 355, -1610]] }],
  dares: DARES,
  medals: { time: { gold: 67, silver: 85, bronze: 180 }, score: { gold: 35000, silver: 23000, bronze: 5000 } },
  build,
};

function* build(ctx) { // `yield` = the loading screen may move here
  const { noise, rng, fx } = ctx;
  const ice = ctx.material('ice-blue', { triplanar: true, noise: 0.35, sss: { color: '#8fd8ff', strength: 0.8, thickness: 0.5 } });
  const clear = ctx.material('ice-cracked', { triplanar: true, noise: 0.3, ice: { deep: '#1470a0' }, sss: { color: '#b4ecff', strength: 1.2, thickness: 0.3 } });
  const cliff = ctx.material('frost-rock', { triplanar: true, noise: 0.5, snow: { amount: 1, slope: 0.42 } });
  const peak = ctx.material('snow-rock', { triplanar: true, noise: 0.4, snow: { amount: 0.85, slope: 0.4 } });
  const white = ['#ffffff', '#dfeaf5'];
  const zones = []; // unique meshes that only one part of the course can see: [object, zMax, zMin]
  const add = (mesh, z1, z0, o = {}) => { ctx.addMesh(mesh, o); zones.push([mesh, z1, z0]); return mesh; };

  yield;
  // ---- Outside, before: a gully running up to the mountain ----
  const gx = profile([[90, 0], [-60, 2], [-225, 16], [-380, 0], [MOUTH, -10]]), gh = profile([[90, 66], [-100, 58], [-260, 40], [MOUTH, 46]]);
  const gfloor = (z) => mix(566, 520, clamp((90 - z) / 560, 0, 1));
  yield;
  const gully = canyonGeometry({ noise, from: 90, to: MOUTH - 30, before: 700, after: 1, center: gx, half: gh, floor: gfloor, rim: (z) => gfloor(z) + 74 + 60 * smoothstep(-150, MOUTH, z), layers: 5, batter: 46, channel: 1, depth: 0, key: 5, bands: ['#ffffff', '#e6eef6'] });
  yield;
  ctx.addCollider(gully.solid);
  for (const g of gully.chunks) { const m = new Mesh(g, cliff); m.userData.castShadow = g.userData.near; add(m, 2000, -760, { collide: false }); }
  yield;
  // ---- Outside, after: a frozen lake between cliffs ----
  const bfloor = (z) => LAKE - 1.6 + 26 * smoothstep(-2960, -3250, z);
  yield;
  const basin = canyonGeometry({ noise, from: EXIT + 26, to: -3130, before: 1, after: 1500, center: () => 0, half: profile([[EXIT, 150], [-2650, 176], [-2900, 120], [-3100, 150]]), floor: bfloor, rim: (z) => LAKE + 142 - 80 * smoothstep(-2880, -3130, z), layers: 6, batter: 40, channel: 1, depth: 0, key: 8, step: 8, bands: ['#ffffff', '#e6eef6'] });
  yield;
  ctx.addCollider(basin.solid);
  for (const g of basin.chunks) { const m = new Mesh(g, cliff); m.userData.castShadow = g.userData.near; add(m, -2150, -9000, { collide: false }); }
  // The faces of the mountain with the two mouths, and its bulk above the cave
  const face = (z, x, y, r, size, key, dz) => tunnelGeometry({ noise, key, relief: 5, detail: 0.62, moss: 0, rockTint: white, path: [[x, y, z + dz], [x, y - 1, z], [x, y - 3, z - dz]], inner: r,
    outer: (u, a) => { // wide at the sides, broken off low and jagged above, where the slope behind takes over
      const up = Math.max(0, Math.sin(a));
      return size * (0.95 + 0.2 * noise.fbm(Math.cos(a) * 1.3 + key, Math.sin(a) * 1.3, 4, 3) - 0.38 * Math.pow(up, 1.5) + 0.42 * up * noise.fbm(Math.cos(a) * 4 + key, Math.sin(a) * 4, 9, 2));
    } });
  yield;
  add(new Mesh(face(MOUTH - 8, -10, 546, 17.5, 128, 3, 30), cliff), 2000, -760);
  yield;
  add(new Mesh(face(EXIT, 0, 229, 21.5, 210, 4, 34), cliff), -2150, -9000);
  // Frozen falls beside the mouths
  yield;
  for (const [x, y0, y1, z, r, key, z1, z0] of [[-46, 512, 640, MOUTH + 24, 9, 51, 2000, -760], [-60, 512, 632, MOUTH + 26, 6, 52, 2000, -760], [30, 512, 636, MOUTH + 24, 8, 53, 2000, -760], [-44, 124, 330, EXIT - 38, 12, 54, -2150, -9000], [-64, 124, 300, EXIT - 40, 9, 55, -2150, -9000], [48, 124, 340, EXIT - 38, 11, 56, -2150, -9000]])
    add(new Mesh(rockTubeGeometry({ noise, key, relief: r * 0.5, detail: 0.8, moss: 0, rockTint: ['#ffffff', '#9fd8f2'], path: [[x, y0, z], [x + 1, (y0 + y1) / 2, z - 2], [x + 2, y1, z - 8]], radius: (u) => r * (1.35 - 0.6 * u) }), clear), z1, z0);
  // Buttresses that break up the face at the way out
  yield;
  for (const [x, z, h, r, key] of [[-128, EXIT + 4, 250, 48, 61], [-196, EXIT - 14, 205, 56, 62], [122, EXIT + 6, 290, 46, 63], [190, EXIT - 10, 225, 60, 64], [66, EXIT + 34, 330, 40, 65], [-74, EXIT + 36, 345, 38, 66]])
    add(new Mesh(rockTubeGeometry({ noise, key, relief: r * 0.3, detail: 0.5, moss: 0, rockTint: white, path: [[x, x * x > 9000 ? 110 : 285, z], [x * 1.04, 110 + h * 0.6, z + 8], [x * 0.98, 110 + h, z + 22]], radius: (u) => r * (1.2 - 1.08 * Math.pow(u, 1.3)) }), cliff), -2150, -9000);
  const B0 = MOUTH - 24, B1 = EXIT + 34; // the roof starts and ends inside the two faces, always well above the cave
  yield;
  const bulk = heightfieldGeometry({ width: 2300, depth: B0 - B1, cell: 42, height: (x, z) => {
    const w = z + (B0 + B1) / 2, front = B0 - w, end = w - B1, side = smoothstep(1150, 500, Math.abs(x)), rough = 0.25 + noise.ridged(x / 420, 3, w / 420, 4);
    return Math.min(640 + 420 * smoothstep(0, 420, front) * rough * side, 264 + 640 * smoothstep(0, 330, end) * (0.7 + 0.5 * rough));
  } });
  const mountain = new Mesh(bulk, peak);
  mountain.position.set(0, 0, (B0 + B1) / 2);
  add(mountain, 2000, -9000, { collide: false });
  yield;
  for (const [x, z, h, r] of [[-620, -500, 420, 300], [560, -700, 500, 340], [-700, -2500, 380, 320], [640, -2700, 420, 330], [-420, -3700, 330, 380], [380, -4000, 380, 420], [-1300, -3300, 520, 520], [1250, -3500, 560, 540], [0, -5200, 420, 700], [-900, 300, 380, 420], [900, 200, 420, 420]]) {
    const m = new Mesh(rockTubeGeometry({ noise, key: x + z, detail: 0.12, relief: r * 0.16, moss: 0, rockTint: white, path: [[0, -200, 0], [r * 0.06, h * 0.5, 0], [0, h, 0]], radius: (u) => r * (1.3 - 1.22 * Math.pow(u, 0.85)) }), peak);
    m.position.set(x, z > -1000 ? 420 : 120, z); m.userData.castShadow = false;
    add(m, z > -1000 ? 2000 : -2150, z > -1000 ? -760 : -9000, { collide: false });
  }

  yield;
  // ---- The cave ----
  // Light baked into the walls: dark passages, pools of daylight where the roof is thin, evening at the far end
  const GLOW = [[96, 522, -958, 62, 2.6], [60, 515, -895, 40, 1.2], [-72, 436, -1610, 92, 3], [-128, 420, -1690, 60, 1.8], [-122, 300, -1772, 40, 0.8], [22, 288, -2150, 44, 1.6]];
  const light = (p, s, rgb, up) => {
    let l = 0.17 + 0.9 * smoothstep(-640, -500, p.z);
    for (const [x, y, z, r, a] of GLOW) { const q = Math.hypot(p.x - x, p.y - y, p.z - z) / r; l += a / (1 + 3 * q * q * q); }
    l += 0.9 * smoothstep(0.26, 0.5, noise.noise3(p.x / 24, p.y / 24, p.z / 24)) * (0.3 + 0.7 * Math.max(0, up)); // thin places
    const warm = smoothstep(-2150, -2390, p.z), w = 1.3 * warm * warm, cold = 1 - warm;
    // Never one even blue: turquoise and deep blue seams, tens of metres across, and frosted sheets
    const hue = noise.noise3(p.x / 58 + 7, p.y / 40, p.z / 58), teal = cold * smoothstep(0.02, 0.4, hue), deep = cold * smoothstep(-0.02, -0.4, hue), frost = smoothstep(0.2, 0.42, noise.noise3(p.x / 34, p.y / 20 + 9, p.z / 34));
    rgb[0] *= 1 - 0.25 * teal - 0.45 * deep + 1.1 * frost; rgb[1] *= 1 + 0.3 * teal - 0.3 * deep + 0.55 * frost; rgb[2] *= 1 - 0.12 * teal + 0.12 * deep + 0.2 * frost;
    rgb[0] *= l + w * 4.6; rgb[1] *= l * 1.02 + w * 1.05; rgb[2] *= l * 1.05 + w * 0.42;
  };
  const wide = caveShape(KNOTS), narrow = caveShape(CREVASSE);
  const cave = caveGeometry({ noise, knots: KNOTS, light, key: 2, cut: (q) => q.z < -1000 && q.z > -1560 && narrow.inside(q, 1.02) });
  yield;
  const crack = caveGeometry({ noise, knots: CREVASSE, segs: 28, step: 4, rough: 0.16, light, key: 6, cut: (q) => wide.inside(q, 0.98) });
  for (const c of [cave, crack]) { ctx.addCollider(c.solid); for (const g of c.chunks) add(new Mesh(g, ice), MOUTH + 260, EXIT - 260, { collide: false }); }
  // Floors: level ice that mirrors the hall. Only the one you are in is drawn, because each costs a reflection.
  const sheet = (x, y, z, w, d, planar, z1, z0) => {
    const f = fx.createIceFloor({ geometry: new PlaneGeometry(w, d).rotateX(-Math.PI / 2), planar, reflectivity: 1, snow: 0, roughness: 0.16, distortion: 0.012, color: '#7fb4d0', deep: '#052c48' });
    if (f.material) f.material.metalness = 0.55; // dark, and more of a mirror from above
    f.object3D.position.set(x, y, z);
    zones.push([f.object3D, z1, z0]);
    ctx.addCollider(new PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, y, z), null, { kind: 'ice' });
  };
  sheet(91, 434.7, -945, 130, 220, true, -760, -1070);
  sheet(-85, 290.7, -1640, 210, 330, true, -1440, -1815);
  sheet(18, 236.7, -2130, 100, 184, true, -2010, -2290);
  sheet(0, LAKE, -2722, 330, 690, true, -2330, -9000);

  yield;
  // ---- Columns of ice ----
  const column = (x, z, floor, top, r, key, lean = 0) => add(new Mesh(rockTubeGeometry({ noise, key, relief: r * 0.28, moss: 0, rockTint: ['#ffffff', '#a9dcf4'], path: [[x, floor - 3, z], [x + lean, (floor + top) / 2, z], [x, top, z]],
    radius: (u) => r * (0.72 + 1.1 * Math.pow(Math.abs(u * 2 - 1), 3)) }), clear), -700, -2330);
  yield;
  column(67.4, -925, 434, 545, 4.5, 31, 0); column(51, -925, 434, 535, 4.5, 32, 0);
  yield;
  add(new Mesh(rockTubeGeometry({ noise, key: 30, relief: 0.7, moss: 0, rockTint: ['#ffffff', '#a9dcf4'], radius: (u) => 1.7 + 1.5 * Math.pow(Math.abs(u * 2 - 1), 2.5), path: [[49, 475.5, -925], [59.5, 474.2, -925], [67.4, 475.8, -925]] }), clear), -700, -2330);
  yield;
  column(113, -985, 436, 540, 6, 33); column(122, -900, 436, 540, 5, 34, 2); column(128, -1022, 436, 535, 4, 35);
  yield;
  column(-123, -1690, 290, 455, 11, 36, 0); column(-20, -1640, 290, 450, 8, 37, -5); column(-154, -1640, 290, 445, 7, 38, 3); column(-30, -1720, 290, 440, 6, 39);
  yield;
  column(44, -2150, 238, 305, 4, 40); column(-6, -2185, 238, 305, 4.5, 41);

  yield;
  // ---- Loose icicles ----
  const loose = ctx.material('ice-cracked', { triplanar: true, noise: 0.2, color: '#ffffff', sss: { color: '#e6faff', strength: 1.6, thickness: 0.2 } });
  let n = 60;
  const drop = (x, z, floor, top, length, radius, tz, tx = x, delay = 0) => addFallingIcicle(ctx, { root: [x, top, z], floor, length, radius, material: loose, key: n++, delay, trigger: { type: 'box', pos: [tx, floor + 40, tz], half: [90, 90, 14] } });
  yield;
  drop(105, -1026, 434.7, 506, 27, 3.4, -865); drop(66, -1010, 434.7, 508, 24, 3, -865, 78, 0.3);
  drop(-58, -1690, 290.7, 425, 34, 3.6, -1525); drop(-126, -1745, 290.7, 400, 28, 3, -1545, -90, 0.3); drop(-90, -1742, 290.7, 402, 24, 2.8, -1545, -90, 0.6);
  drop(-100, -1875, 292, 327, 11, 1.5, -1735); drop(-59, -1946, 281, 318, 11, 1.5, -1800, -110); drop(-53, -1995, 272, 304, 10, 1.4, -1850, -110);
  drop(4, -2120, 236.7, 295, 16, 2.1, -1980, -40); drop(32, -2196, 236.7, 288, 15, 2, -2060, 0);

  yield;
  // ---- What hangs, stands and lies about ----
  const p = new Vector3(), nrm = new Vector3(), r = rng.fork('ice');
  const hang = (c, count, s0, s1, lo, hi, room) => {
    for (let i = 0, done = 0; i < count * 5 && done < count; i++) {
      const s = r.range(s0, s1), a = r.range(0.24, 0.76) * Math.PI;
      c.surface(s, a, p, nrm);
      const scale = r.range(lo, hi);
      p.y -= 3; if (ctx.clearance(p) < room + scale * 2.6) continue;
      ctx.addModel('icicles', { pos: [p.x, p.y + 3.5, p.z], rot: r() * 6.28, scale, maxDistance: 420, material: { ice: { deep: '#1470a0' }, sss: { color: '#b4ecff', strength: 1.2, thickness: 0.3 } } }); done++;
    }
  };
  const grow = (c, count, s0, s1, lo, hi, room) => {
    for (let i = 0, done = 0; i < count * 6 && done < count; i++) {
      const s = r.range(s0, s1), a = (r() < 0.5 ? r.range(1.03, 1.22) : r.range(1.78, 1.97)) * Math.PI;
      c.surface(s, a, p, nrm);
      const scale = r.range(lo, hi);
      if (ctx.clearance(p) < room + scale * 5) continue;
      ctx.addModel(r() < 0.5 ? 'ice-spire' : 'ice-shards', { pos: [p.x, p.y - 0.4, p.z], rot: r() * 6.28, scale, maxDistance: 420, material: { color: '#d8f4ff', ice: { deep: '#1d86bd' }, sss: { color: '#b4ecff', strength: 1.4, thickness: 0.3 } } }); done++;
    }
  };
  const S = (z) => { let best = 0, d = 1e9; for (let s = 0; s < cave.axis.length; s += 10) { const q = Math.abs(cave.axis.pointAt(s, p).z - z); if (q < d) { d = q; best = s; } } return best; };
  yield;
  hang(cave, 26, 30, S(-800), 0.9, 1.6, 5); hang(cave, 46, S(-850), S(-1060), 2, 4.5, 8); hang(cave, 26, S(-1090), S(-1450), 0.9, 1.6, 5);
  yield;
  hang(cave, 70, S(-1520), S(-1770), 3, 7, 9); hang(cave, 26, S(-1810), S(-2060), 0.9, 1.7, 5); hang(cave, 34, S(-2090), S(-2260), 1.5, 3.4, 7); hang(crack, 10, 20, crack.axis.length - 20, 0.5, 0.9, 4);
  yield;
  grow(cave, 26, S(-850), S(-1050), 1, 2.4, 7); grow(cave, 40, S(-1530), S(-1770), 1.4, 3.8, 8); grow(cave, 18, S(-2090), S(-2260), 0.8, 1.8, 6);

  yield;
  // ---- Light: seeping in from above, and the evening at the far end ----
  const shaft = (x, y, z, length, radius, color, intensity, dir = [0.1, -1, 0.12]) => fx.createLightCone({ pos: [x, y, z], dir, length, radius, angle: 0.14, color, intensity });
  shaft(96, 530, -960, 100, 7, '#c4ecff', 1.5); shaft(60, 526, -900, 95, 4, '#c4ecff', 1.1);
  shaft(-70, 440, -1600, 155, 11, '#d0f0ff', 2); shaft(-130, 432, -1680, 145, 7, '#c4ecff', 1.4); shaft(-40, 436, -1700, 150, 6, '#c4ecff', 1.2);
  shaft(2, 236, EXIT - 30, 210, 15, '#ffbe80', 1.1, [0.03, 0.12, 1]);

  yield;
  // ---- Mist in the long bend ----
  for (const z of [-1150, -1215, -1280, -1345, -1405]) { cave.axis.pointAt(S(z), p); fx.createMist({ center: [p.x, p.y - 4, p.z], size: [36, 26, 80], density: 0.16, count: 10 }); }

  yield;
  // ---- Snowy firs and boulders outside ----
  const plant = (g, key, list, count, lim) => list.forEach(([x, z, rad], i) => {
    const area = { pos: [x, 0, z], radius: rad }, h = (a, b) => (lim(a, b) ? g.heightAt(a, b) : null);
    ctx.scatter({ key: `${key}fir${i}`, count, area, heightAt: h, spacing: 7, clear: 34, maxSlope: 0.7, place: (q) => addTree(ctx, q.rng() < 0.6 ? 'fir-snow-a' : 'fir-snow-b', { pos: [q.x, q.y - 0.3, q.z], rot: q.rng() * 6.28, scale: q.rng.range(1.4, 2.8), maxDistance: 900 }) });
    ctx.scatter({ key: `${key}rock${i}`, count: Math.round(count / 5), area, heightAt: h, spacing: 9, clear: 15, maxSlope: 0.8, place: (q) => ctx.addModel(q.rng.pick(['boulder-blocky', 'boulder-round']), { pos: [q.x, q.y - 0.4, q.z], rot: q.rng() * 6.28, scale: q.rng.range(1.5, 4), maxDistance: 500, material: { snow: 0.7 } }) });
  });
  yield;
  plant(gully, 'a', [[-120, 40, 60], [120, 10, 60], [-120, -110, 60], [130, -140, 60], [-110, -260, 50], [120, -290, 50], [66, -90, 24], [-46, -120, 24], [64, -215, 20], [-34, -245, 18], [46, -345, 16], [-42, -360, 16]], 44, (x, z) => z > MOUTH + 60);
  yield;
  plant(basin, 'b', [[-215, -2600, 70], [235, -2680, 70], [-190, -2860, 70], [200, -2900, 70], [90, -3080, 60], [-90, -3080, 60]], 46, (x, z) => z < EXIT - 90 && (Math.abs(x) > 172 || z < -2985));

  yield;
  // ---- The finish: an arch of ice over the frozen lake ----
  yield;
  const gate = new Mesh(archGeometry({ noise, span: 62, height: 56, thickness: 8, key: 91, lean: 3, sink: 6, moss: 0, rockTint: ['#ffffff', '#a9dcf4'] }), clear);
  gate.position.set(0, LAKE, -2815);
  add(gate, -2150, -9000);
  yield;
  for (const [x, z, s] of [[-70, -2800, 4.4], [72, -2822, 5], [-96, -2700, 3], [100, -2640, 3.4], [-60, -2590, 2.4], [88, -2900, 4], [-84, -2920, 4.6]]) ctx.addModel('ice-spire', { pos: [x, LAKE - 0.5, z], rot: x, scale: s, maxDistance: 1200 });

  ctx.onUpdate((dt, t, camera) => { const z = camera.position.z; for (const [o, hi, lo] of zones) o.visible = z < hi && z > lo; });
}
