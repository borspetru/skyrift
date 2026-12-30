import { CircleGeometry, Group, Matrix4, Mesh, Vector3 } from 'three';
import { buildRoute } from '../route.js';
import { archGeometry, boulderGeometry, ISLAND_FORMS, islandGeometry, rockTubeGeometry, tunnelGeometry } from '../terrain.js';
import { smoothstep } from '../noise.js';
import { addTree } from '../kits/trees.js';

/**
 * Cloud Gardens: the friendly opener. Leap off a garden terrace, thread the first arch, skim a meadow, dive off its edge
 * to the big reveal (Hollow Rock and its waterfalls), sweep round it or shoot straight through, slip between the falls,
 * then glide in low across a crater lake and out through the gap in its cliffs.
 */

const TREES = ['tree-gnarled-a', 'tree-gnarled-b', 'tree-slender'];
const ROCKS = ['rock-mossy-a', 'rock-mossy-b', 'boulder-round', 'boulder-blocky'];
const PLANTS = ['shrub-leafy', 'fern-a', 'flowers-orange', 'flowers-pink', 'flowers-yellow', 'grass-patch'];

/** Rock towers either side of the gap beyond the finish: x, z, height, radius. */
const HEADWALL = [[-172, -1962, 58, 30], [-116, -2010, 96, 38], [122, -2016, 116, 40], [178, -1964, 62, 32]];

const LAKE = { x: 6, y: 100, z: -1845, r: 215, water: 138 };
/** Straight through Hollow Rock. The ring inside counts as ring 10. */
const TUNNEL = [[703, 311, -968], [706, 301, -1030], [711, 290, -1090], [719, 277, -1160]];

const { path, rings } = buildRoute([
  [0, 600, 0],
  { at: [0, 578, -140], ring: { radius: 11 } },
  { at: [30, 553, -290], ring: { radius: 10 } },
  { at: [95, 529, -430], ring: { radius: 10 } }, // under the first arch
  { at: [198, 505, -538], ring: { radius: 10, type: 'boost', checkpoint: true } },
  { at: [335, 477, -592], ring: { radius: 10 } },
  { at: [480, 447, -592], ring: { radius: 10 } }, // over the meadow
  { at: [622, 419, -628], ring: { radius: 10, checkpoint: true } }, // the edge
  { at: [698, 364, -748], ring: { radius: 10 } }, // the dive
  { at: [702, 318, -905], ring: { radius: 10 } },
  [775, 303, -985],
  { at: [850, 288, -1070], ring: { radius: 11, alt: { pos: [708.5, 295.5, -1060], yaw: -0.08, pitch: -0.18, radius: 6.5, type: 'boost' } } },
  [812, 275, -1180],
  { at: [728, 262, -1255], ring: { radius: 10, checkpoint: true } },
  { at: [600, 239, -1350], ring: { radius: 10 } },
  { at: [450, 214, -1400], ring: { radius: 10 } }, // between the falls
  { at: [290, 189, -1412], ring: { radius: 10, type: 'boost' } },
  { at: [148, 164, -1490], ring: { radius: 10, checkpoint: true } },
  { at: [42, 131, -1640], ring: { radius: 10 } }, // Crown Arch
  [10, 113, -1760],
  { at: [2, 114, -1880], ring: { radius: 11, type: 'finish' } },
  // The way out: over the far shore and away between the cliffs. The glider flies this by itself while the results are up.
  [2, 115, -1960], [4, 114, -2070], [20, 108, -2230],
]);

/** Optional tight lines beside the safe one. Each scrapes past one thing, for a near miss: points and bragging rights. */
const DARES = [
  { name: 'Meadow Gate', slip: 34, path: [[480, 447, -592], [508, 440, -581], [536, 432.5, -571], [568, 431, -585], [622, 419, -628]] },
  { name: 'The Keyhole', slip: 34, path: [[696.8, 364.4, -746.6], [685.3, 354.2, -781.2], [672.2, 341.2, -831.4], [681.2, 328.7, -864], [695, 322.2, -888.2]] },
  { name: 'The Needle', slip: 38, path: [[290, 188.5, -1412.9], [251.7, 181.3, -1406.8], [197.6, 175.1, -1415.2], [173.5, 170.4, -1444.6], [148.7, 162.8, -1490.6]] },
];

export default {
  id: 'cloud-gardens',
  name: 'Cloud Gardens',
  order: 0,
  blurb: 'Green islands adrift in the morning sun. Wide gaps and gentle winds.',
  mechanic: 'Dive, glide and thread the rings',
  assets: ['grass', 'cliff-layered', 'sky-cloud-gardens', ...TREES, ...ROCKS, ...PLANTS],
  altitudeBase: 0,
  env: {
    hdri: 'sky-cloud-gardens', hdriRotation: 0, exposure: 1.18,
    sun: { azimuth: -2.1687, elevation: 0.8357, color: '#fff1d6', intensity: 3.6 },
    ambient: 1,
    fog: { color: '#bcd9ec', density: 0.0004, heightFalloff: 0.004, base: 40 },
    godRays: 0.5,
    grade: { temperature: 0.08, tint: 0, contrast: 1.08, saturation: 1.16, lift: [0, 0, 0.01], gamma: [1, 1, 1], gain: [1.02, 1.01, 0.98] },
    bloom: 0.35, precipitation: null,
  },
  start: { pos: [0, 600, 0], yaw: 0, pitch: -0.1, speed: 30 },
  rings, path,
  shortcuts: [{ name: 'Through Hollow Rock', path: [[701.5, 321, -893], [702, 314, -935], ...TUNNEL, [726, 266, -1225]] }],
  dares: DARES,
  medals: { time: { gold: 63, silver: 78, bronze: 150 }, score: { gold: 27000, silver: 16500, bronze: 3000 } },
  build,
};

function* build(ctx) { // `yield` = the loading screen may move here
  const { noise, rng, fx } = ctx;
  const grass = ctx.material('grass', { color: '#6fa544', triplanar: true, noise: 0.6 });
  const rock = ctx.material('cliff-layered', { color: '#a89c8a', triplanar: true, scale: 0.12, noise: 0.6, top: { textures: 'grass', slope: [0.62, 0.86] } });
  const tint = ['#fff6e6', '#cdbfae'];
  const island = (pos, radius, o = {}) => ctx.addIsland({ pos, radius, grass, rock, rockTint: tint, key: Math.round(pos[0] + pos[2]), ...o });
  const rockMesh = (geometry, pos = [0, 0, 0], yaw = 0) => {
    const m = new Mesh(geometry, rock);
    m.position.set(...pos); m.rotation.y = yaw;
    return ctx.addMesh(m);
  };

  const plant = (isl, { trees = 0, rocks = 0, bushes = 0, clear = 15, r = 0.86, big = 1 }) => {
    const area = { pos: isl.pos, radius: isl.radius * r };
    const heightAt = isl.heightAt;
    ctx.scatter({ key: 'trees', count: trees, area, heightAt, spacing: 7, clear: clear + 4, maxSlope: 0.5,
      place: (p) => addTree(ctx, p.rng.pick(TREES), { pos: [p.x, p.y - 0.25, p.z], rot: p.rng() * 6.28, scale: p.rng.range(1, 1.9) * big }) });
    ctx.scatter({ key: 'rocks', count: rocks, area, heightAt, spacing: 7, clear: clear - 3, maxSlope: 0.9,
      place: (p) => ctx.addModel(p.rng.pick(ROCKS), { pos: [p.x, p.y - 0.3, p.z], rot: [p.rng() * 0.4, p.rng() * 6.28, 0], scale: p.rng.range(1, 3.2) }) });
    // Undergrowth has no colliders, so it may stand right under the flying line. Patches of one kind read better than an even mix.
    ctx.scatter({ key: 'plants', count: bushes, area, heightAt, spacing: 1.2, clear: 0, maxSlope: 0.8, place: (p) => {
      const n = noise.noise3(p.x / 17, 40, p.z / 17);
      const kind = n > 0.22 ? 'flowers-pink' : n > 0.08 ? 'shrub-leafy' : n > -0.08 ? 'grass-patch' : n > -0.2 ? 'flowers-yellow' : n > -0.3 ? 'flowers-orange' : 'fern-a';
      ctx.addModel(p.rng() < 0.45 ? 'grass-patch' : kind, { pos: [p.x, p.y - 0.06, p.z], rot: p.rng() * 6.28, scale: p.rng.range(1.1, 2.1), collide: false, maxDistance: 260, castShadow: false });
    } });
  };

  /** Water spilling over a rim. `yaw` 0 = the sheet faces +Z. */
  const waterfall = (pos, width, height, yaw = 0) => {
    const w = fx.createWaterfall({ width, height });
    w.object3D.position.set(...pos); w.object3D.rotation.y = yaw;
  };
  /** A waterfall at the rim of an island, facing outwards at the given angle (0 = +X, PI/2 = +Z). */
  const rimFall = (isl, angle, width, height) => {
    const r = isl.rim(angle) * 0.985;
    waterfall([isl.pos.x + Math.cos(angle) * r, isl.pos.y - 1.2, isl.pos.z + Math.sin(angle) * r], width, height, Math.PI / 2 - angle);
  };

  // ---- 1. The terrace: a garden behind and beside the player, the whole course ahead ----
  yield;
  const terrace = island([0, 589, 66], 56, { hills: 5, depth: 60, form: 'keel' });
  yield;
  plant(terrace, { trees: 39, rocks: 6, bushes: 1056, clear: 16 });
  yield;
  const west = island([-92, 560, -175], 40, { hills: 6, form: 'twin' });
  yield;
  plant(west, { trees: 21, rocks: 5, bushes: 528 }); rimFall(west, 0.15, 9, 70);
  yield;
  const east = island([118, 572, -205], 32, { hills: 4, form: 'slab' });
  yield;
  plant(east, { trees: 15, rocks: 3, bushes: 352 });

  // ---- 2. First arch, standing on its own island ----
  yield;
  const archIsle = island([95, 499, -432], 52, { hills: 2, depth: 52, irregular: 0.16, form: 'roots' });
  yield;
  rockMesh(archGeometry({ noise, span: 46, height: 46, thickness: 6.5, key: 1, rockTint: tint }), [95, 499, -432], -0.62);
  yield;
  plant(archIsle, { trees: 15, rocks: 6, bushes: 528, clear: 17 });

  // ---- 3. Left turn into the valley of falls ----
  yield;
  const backdrop = island([70, 512, -640], 62, { hills: 9, depth: 84, form: 'roots', stretch: [1.15, 0.85] });
  yield;
  plant(backdrop, { trees: 45, rocks: 7, bushes: 528 }); rimFall(backdrop, -0.35, 13, 95); rimFall(backdrop, 0.5, 7, 80);
  yield;
  const vNorth = island([330, 508, -700], 48, { hills: 8, depth: 92, form: 'spike' });
  yield;
  plant(vNorth, { trees: 30, rocks: 5, bushes: 440 }); rimFall(vNorth, 1.6, 12, 110);
  yield;
  const vSouth = island([300, 494, -478], 40, { hills: 6, depth: 66, form: 'keel' });
  yield;
  plant(vSouth, { trees: 22, rocks: 5, bushes: 440 }); rimFall(vSouth, -1.3, 8, 80);

  // ---- 4. The meadow: wide, flat, and low enough to brush the grass ----
  yield;
  const meadow = island([484, 426, -600], 78, { hills: 4, depth: 66, stretch: [1.16, 0.95], irregular: 0.12, form: 'slab', wall: 16 });
  yield;
  plant(meadow, { trees: 69, rocks: 12, bushes: 2288, clear: 17, r: 0.92 });
  yield;
  rockMesh(archGeometry({ noise, span: 15, height: 15, thickness: 3.6, key: 31, rockTint: tint }), [536, 427, -571.4], -1.4); // dare: Meadow Gate

  // ---- 5. Over the edge: the dive, with Hollow Rock opening up ahead ----
  yield;
  rockMesh(rockTubeGeometry({ noise, path: [[634, 285, -794], [624, 350, -806], [630, 425, -800]], radius: (u) => 4 + 15 * smoothstep(0, 0.4, u) - 7 * u, relief: 3, key: 4, rockTint: tint }));
  yield;
  const spireCap = island([630, 424, -800], 17, { hills: 2, depth: 16 });
  yield;
  plant(spireCap, { trees: 8, rocks: 1, bushes: 123, clear: 20 });
  yield;
  const diveIsle = island([800, 388, -800], 36, { hills: 5, depth: 58, form: 'twin' });
  yield;
  plant(diveIsle, { trees: 20, rocks: 4, bushes: 352 }); rimFall(diveIsle, 3.0, 9, 100);

  yield;
  rockMesh(tunnelGeometry({ noise, path: [[670.5, 344.5, -823], [670.5, 339.5, -838]], inner: 5.6, outer: (u, a) => 10.2 + 1.8 * Math.cos(a * 2 + 1) + 1.2 * Math.sin(a * 3), relief: 1.4, key: 33, rockTint: tint })); // dare: The Keyhole

  // ---- 6. Hollow Rock: go round, or go through ----
  yield;
  rockMesh(tunnelGeometry({
    noise, path: TUNNEL, inner: (u) => 8.2 + 3.4 * Math.pow(Math.abs(u * 2 - 1), 3), relief: 2.4, key: 2, rockTint: tint,
    // A hanging mountain: flat-topped (an island sits there), wide at the sides, long and ragged below.
    outer: (u, a) => {
      const up = Math.sin(a), belly = Math.sin(Math.PI * (0.12 + 0.76 * u));
      const base = up > 0 ? 46 - 12 * up : 46 + 26 * up * up;
      return (base * 0.55 + base * 0.45 * belly) * (1 + 0.5 * noise.fbm(Math.cos(a) * 1.6 + 9, up * 1.6, u * 2.4, 3));
    },
  }));
  yield;
  const crown = island([707, 336, -1066], 56, { hills: 10, depth: 26, form: 'slab', irregular: 0.2, stretch: [0.95, 1.2] });
  yield;
  plant(crown, { trees: 51, rocks: 8, bushes: 528, clear: 18 }); rimFall(crown, 0.35, 16, 150); rimFall(crown, 1.75, 6, 55); rimFall(crown, 2.7, 10, 140);
  yield;
  const bendIsle = island([962, 318, -1040], 50, { hills: 7, depth: 74, form: 'roots' });
  yield;
  plant(bendIsle, { trees: 30, rocks: 5, bushes: 440 }); rimFall(bendIsle, 3.0, 13, 120);
  yield;
  const bendLow = island([905, 236, -1215], 42, { hills: 5, depth: 50, form: 'slab', stretch: [1.2, 0.85] });
  yield;
  plant(bendLow, { trees: 21, rocks: 4, bushes: 352 });

  // ---- 7. Between the falls: an arch hung from two islands ----
  yield;
  const fallA = island([450, 196, -1338], 34, { hills: 4, depth: 60, form: 'spike' });
  yield;
  const fallB = island([446, 196, -1462], 36, { hills: 4, depth: 60, form: 'keel' });
  yield;
  rockMesh(archGeometry({ noise, span: 70, height: 52, thickness: 7, key: 7, rockTint: tint, sink: 6 }), [449, 194, -1400], Math.PI / 2 - 0.12);
  yield;
  plant(fallA, { trees: 14, rocks: 3, bushes: 264 }); plant(fallB, { trees: 15, rocks: 3, bushes: 264 });
  waterfall([452, 243, -1379], 11, 127, Math.PI / 2 - 0.12); waterfall([447, 243, -1421], 11, 127, Math.PI / 2 - 0.12);
  yield;
  const ledge = island([610, 262, -1455], 38, { hills: 6, depth: 70, form: 'twin' });
  yield;
  plant(ledge, { trees: 21, rocks: 4, bushes: 352 }); rimFall(ledge, 1.4, 9, 90);

  // ---- 8. The stacks: mossy pillars either side of the line ----
  const stacks = [[262, -1368, 232, 9], [214, -1484, 226, 11], [193, -1403.5, 214, 8], [203, -1424.5, 205, 4.5], [106, -1462, 200, 9], [172, -1556, 196, 12]];
  for (const [i, [x, z, top, r]] of stacks.entries()) {
    yield;
    rockMesh(rockTubeGeometry({ noise, path: [[x + 4, top - 130, z], [x - 3, top - 60, z + 3], [x, top, z]], radius: (u) => r * (0.2 + 0.85 * smoothstep(0, 0.45, u)), relief: 2.6, key: 20 + i, rockTint: tint }));
    const cap = island([x, top + 1, z], r * 1.5, { hills: 1.5, depth: r * 1.2 });
    plant(cap, { trees: 4, rocks: 1, bushes: 88, clear: 14 });
  }

  // ---- 9. Finale: a crater lake ringed by cliffs ----
  const lakeShape = (x, z, h) => {
    const d = Math.hypot(x, z), a = Math.atan2(z, x);
    const shore = LAKE.water + 9 * noise.fbm(Math.cos(a) * 2, Math.sin(a) * 2, 4, 2);
    const bed = -9 * smoothstep(shore + 8, shore - 26, d);
    // High ground at the far (north) end, open towards the player.
    const north = smoothstep(-0.15, 0.75, -z / (d + 1));
    const gap = 1 - smoothstep(26, 62, Math.abs(x)); // low ground where the course flies out
    const bank = smoothstep(shore + 4, shore + 48, d) * (3 + 26 * north * (1 - gap)) * (0.8 + 0.5 * noise.fbm(x / 40, 2, z / 40, 3));
    return 1.6 + bed + bank + (h - 1) * 0.12;
  };
  yield;
  const lake = island([LAKE.x, LAKE.y, LAKE.z], LAKE.r, { hills: 5, depth: 150, shape: lakeShape, irregular: 0.08, detail: 0.8, form: 'roots', wall: 24 });
  const surface = new CircleGeometry(LAKE.water + 14, 72).rotateX(-Math.PI / 2);
  const water = fx.createWater({ geometry: surface, size: (LAKE.water + 14) * 2, color: '#2f9fb8', planar: true });
  water.object3D.position.set(LAKE.x, LAKE.y, LAKE.z);
  const wc = surface.clone().translate(LAKE.x, LAKE.y, LAKE.z);
  ctx.addCollider(wc, null, { kind: 'water' });
  yield;
  plant({ ...lake, heightAt: (x, z) => { const h = lake.heightAt(x, z); return h !== null && h > LAKE.y + 1 ? h : null; } },
    { trees: 195, rocks: 34, bushes: 2816, clear: 20, r: 0.93 });
  yield;
  rockMesh(archGeometry({ noise, span: 72, height: 58, thickness: 9, key: 11, rockTint: tint, lean: 4 }), [44, 101, -1638], -0.38);

  // The cliffs framing the way out, with falls dropping towards the lake.
  const wall = new Group();
  for (const [i, [x, z, h, r]] of HEADWALL.entries()) {
    yield;
    wall.add(new Mesh(rockTubeGeometry({ noise, path: [[x, LAKE.y - 34, z], [x + 3, LAKE.y + h * 0.5, z + 2], [x, LAKE.y + h, z]], radius: (u) => r * (1.25 - 0.45 * u), relief: 7, chunky: 0.1, key: 40 + i, rockTint: tint }), rock));
    // Its root, tapering down into the clouds: from outside, the foot of the cliff must not end in mid-air.
    wall.add(new Mesh(rockTubeGeometry({ noise, path: [[x, LAKE.y - 12, z], [x + 2, LAKE.y - 70, z + 6], [x * 0.94, LAKE.y - 190, z + 16]], radius: (u) => r * (1.3 - 0.75 * u), relief: 9, chunky: 0.1, key: 50 + i, rockTint: tint }), rock));
  }
  ctx.addMesh(wall);
  for (const [x, z, h, r] of HEADWALL) {
    yield;
    const cap = island([x, LAKE.y + h + 1, z], r * 1.02, { hills: 5, depth: 16, form: 'slab', irregular: 0.12 });
    plant(cap, { trees: 14, rocks: 2, bushes: 123 });
  }
  waterfall([-104, 190, -1968], 18, 84, 0.35); waterfall([106, 208, -1974], 20, 102, -0.35);

  // Behind each dare a slipstream throws the player forward, so the tight line is also the quick one.
  for (const { path: line, slip } of DARES) {
    const [a, b] = [line[2], line[3]], d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
    d.normalize();
    ctx.addWind({ shape: { type: 'box', yaw: Math.atan2(d.x, d.z), pos: a.map((v, i) => v + d.getComponent(i) * (len * 0.5 + 6)), half: [8, 13, len * 0.5 + 6] }, accel: d.multiplyScalar(slip).toArray(), edge: 4 });
  }

  // ---- 10. Distance: more gardens and a sea of cloud, so the world does not stop at the course ----
  // Too far to reach, so nothing here collides or casts shadows; the trees are the few-triangle versions.
  yield;
  const far = ISLAND_FORMS.map((form, i) => {
    const isl = islandGeometry({ noise, radius: 70, key: 90 + i * 3, detail: 0.38, rockTint: tint, form, depth: [90, 80, 70, 95, 80][i], hills: [16, 9, 22, 12, 18][i], irregular: 0.4, stretch: [[1, 1], [1.35, 0.8], [1.5, 0.9], [0.9, 1.1], [1.2, 0.75]][i] });
    const r = rng.fork(`far:${form}`), trees = [], crags = [];
    const put = (list, n, reach, sink, lo, hi) => { for (let k = 0; k < n * 4 && list.length < n; k++) {
      // Groves rather than an even sprinkle.
      const x = r.range(-reach, reach) * 70, z = r.range(-reach, reach) * 70, y = isl.heightAt(x, z);
      if (y !== null && noise.noise3(x / 30, i * 7, z / 30) > -0.12) list.push([x, y - sink, z, r.range(lo, hi), r() * 6.28, r.int?.(0, 2) ?? 0]);
    } };
    put(trees, 34, 1.2, 0.4, 1.3, 2.4); put(crags, 4, 0.9, 3, 0.7, 1.7);
    return { ...isl, trees, crags };
  });
  yield;
  const crag = boulderGeometry({ noise, radius: 11, key: 95, detail: 0.5, rockTint: tint });
  const farRng = rng.fork('far'), world = new Matrix4(), at = new Vector3();
  const quiet = { collide: false, castShadow: false, maxDistance: 5000 };
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + farRng() * 0.2, d = farRng.range(820, 1700), g = far[i % far.length], scale = farRng.range(0.55, 1.7);
    at.set(350 + Math.cos(a) * d * 1.05, farRng.range(40, 430), -1050 + Math.sin(a) * d * 1.3);
    const yaw = farRng() * 6.28;
    if (path.some(([x, , z]) => Math.hypot(x - at.x, z - at.z) < 420 + 80 * scale)) continue;
    const o = { ...quiet, pos: at.toArray(), rot: yaw, scale, lod: [] };
    ctx.addInstanced(g.top, grass, o); ctx.addInstanced(g.rock, rock, o);
    world.makeRotationY(yaw).scale(new Vector3(scale, scale, scale)).setPosition(at);
    const place = ([x, y, z]) => new Vector3(x, y, z).applyMatrix4(world).toArray();
    for (const t of g.trees) ctx.addModel(TREES[t[5]], { ...quiet, pos: place(t), rot: t[4], scale: t[3] });
    for (const c of g.crags) ctx.addInstanced(crag, rock, { ...quiet, pos: place(c), rot: c[4], scale: c[3] * scale, lod: [] });
  }
  const cloud = (x, y, z, sx, sy, sz, density = 0.5) => fx.createCloudBank({ center: [x, y, z], size: [sx, sy, sz], density });
  fx.createCloudSea({ height: -10, amplitude: 60 });
  cloud(-210, 520, -420, 220, 60, 200); cloud(470, 380, -330, 260, 60, 160); cloud(420, 250, -1010, 150, 40, 130);
  cloud(1080, 220, -1250, 280, 70, 240); cloud(330, 110, -1600, 240, 50, 160); cloud(-240, 120, -1700, 200, 60, 240);
}
