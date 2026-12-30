import { Mesh, PlaneGeometry } from 'three';
import { buildRoute } from '../route.js';
import { archGeometry, rockTubeGeometry } from '../terrain.js';
import { canyonGeometry, profile } from '../canyon.js';
import { addUpdraft } from '../updraft.js';
import { addTree } from '../kits/trees.js';
import { mix, smoothstep } from '../noise.js';

/**
 * Red Canyon: sunset over sandstone. Drop off the rim, thread the narrows under two bridges, ride a dust column over the
 * Fallen Pillar, then either follow the great bend or let a second column lift you across the plateau between the hoodoos.
 * The gorge ends at a lip: river, waterfall and glider all plunge into the wide basin, and the Sun Door waits at the far side.
 */

const FROM = 90, LIP = -2310, TO = -2960;
//        z      centre  half width
const LINE = profile([
  [60, 0, 74], [-160, 0, 66], [-330, -34, 34], [-470, 34, 16], [-620, -34, 14], [-790, 40, 14], [-930, 16, 34],
  [-1060, 16, 96], [-1190, 26, 96], [-1330, 40, 52], [-1470, 60, 44], [-1800, 275, 25], [-2150, 62, 28], [-2290, 8, 58], [-2420, 0, 120], [-2960, 0, 150],
]);
const center = (z) => LINE(z, 1), half = (z) => LINE(z, 2);
const BASIN = -44;
const slope = (z) => mix(260, 50, Math.min(1, Math.max(0, z / LIP)));
const floor = (z) => mix(slope(z), BASIN, smoothstep(LIP, LIP - 26, z));
const rim = (z) => mix(slope(z) + 104, BASIN + 15, smoothstep(LIP - 14, LIP - 80, z));
/** A point on the route: metres along -Z, height above the river, sideways offset from the middle. */
const at = (z, rel, dx = 0) => [center(z) + dx, floor(z) + rel, z];
const over = (x, z, rel) => [x, slope(z) + rel, z]; // on the plateau line

const PILLAR = -1290; // the Fallen Pillar lies across the gorge here
const ACROSS = [[-1585, 116, 130], [-1800, 72, 127], [-1985, 60, 121]]; // z, x, height above the river: rings of the high road

const alt = ([z, x, rel], yaw) => ({ pos: over(x, z, rel), yaw, pitch: -0.12, radius: 8.5 });
const low = (z, rel, dx, radius) => ({ pos: at(z, rel, dx), yaw: 0, pitch: 0, radius }); // the same rings for whoever stays down by the river
const { path, rings } = buildRoute([
  at(0, 146),
  { at: at(-110, 122), ring: { radius: 11 } },
  { at: at(-230, 104), ring: { radius: 10 } },
  { at: at(-350, 88), ring: { radius: 10, checkpoint: true } },
  { at: at(-475, 74), ring: { radius: 9.5 } }, // the narrows
  { at: at(-620, 62), ring: { radius: 9.5 } },
  { at: at(-785, 50), ring: { radius: 9.5, type: 'boost' } },
  { at: at(-920, 44), ring: { radius: 10, checkpoint: true } }, // the walls step back
  at(-1040, 44),
  { at: at(-1165, 84), ring: { radius: 15, alt: low(-1165, 24, -66, 9) } }, // in the dust column
  { at: at(PILLAR, 91), ring: { radius: 10, alt: low(PILLAR, 14.5, 0, 8.5) } }, // over the Fallen Pillar
  { at: at(-1410, 74), ring: { radius: 10, checkpoint: true, alt: low(-1410, 18, 0, 11) } },
  at(-1500, 67, -12),
  { at: at(-1590, 60), ring: { radius: 10, alt: alt(ACROSS[0], 0.06) } }, // the great bend, or the high road
  { at: at(-1800, 48), ring: { radius: 10, type: 'boost', alt: { ...alt(ACROSS[1], 0.1), type: 'boost' } } },
  { at: at(-2000, 42), ring: { radius: 10, alt: alt(ACROSS[2], 0.06) } },
  { at: at(-2165, 40), ring: { radius: 10, checkpoint: true } },
  { at: at(-2300, 40), ring: { radius: 10 } }, // the lip
  { at: [2, 60, -2440], ring: { radius: 10, type: 'boost' } },
  { at: [6, 24, -2620], ring: { radius: 10 } },
  { at: [0, 4, -2790], ring: { radius: 11, type: 'finish' } }, // under the Sun Door
  [0, 10, -2900], [0, 12, -3080],
]);

const DARES = [
  { name: 'Bridge Skim', path: [[-31.7, 266.2, -622.7], [-23.1, 248.1, -657.1], [1.4, 229.7, -701.8], [27.6, 235.2, -746.8], [40.4, 238.2, -784.3]] },
  { name: 'Under the Pillar', path: [at(-920, 44), at(-1040, 32, -50), at(-1165, 24, -66), at(-1235, 17, -26), at(PILLAR, 19.4), at(-1350, 14), at(-1410, 17), at(-1490, 34, 14), at(-1590, 60)] },
];

export default {
  id: 'red-canyon',
  name: 'Red Canyon',
  order: 1,
  blurb: 'Sunset in the gorge. Ride the columns of warm air over what you cannot go round.',
  mechanic: 'Rising air: fly through the dust columns to climb',
  assets: ['red-strata', 'red-rock', 'red-sand', 'sky-red-canyon', 'boulder-blocky', 'boulder-jagged', 'boulder-round', 'tree-quiver', 'aloe-stout', 'bush-dry', 'bush-dry-small', 'trunk-dead', 'log-dead', 'tree-dead'],
  altitudeBase: BASIN,
  env: {
    hdri: 'sky-red-canyon', hdriRotation: -0.42, exposure: 1.62,
    // The sun in the picture stands 6 degrees up, which would leave the whole gorge in shadow. It is behind the player, so the light may come from higher.
    sun: { azimuth: -2.8648, elevation: 0.46, color: '#ffc08a', intensity: 5.2 },
    ambient: 1.35,
    debris: { color: '#a8583a', dust: '#d9a07a', sparks: '#ffb070' },
    fog: { color: '#e6b79a', density: 0.00042, heightFalloff: 0.0022, base: 0 },
    godRays: 0.22,
    grade: { temperature: 0.05, tint: 0, contrast: 1.04, saturation: 0.84, lift: [0.004, 0.009, 0.03], gamma: [1, 1.02, 1.04], gain: [1.03, 1, 0.97] },
    bloom: 0.4, precipitation: null,
  },
  start: { pos: path[0], yaw: 0, pitch: -0.16, speed: 32 },
  rings, path,
  shortcuts: [{ name: 'The High Road', path: [at(-1410, 74), [70, 219, -1470], [94, 236, -1520], ...ACROSS.map(([z, x, r]) => over(x, z, r)), over(62, -2055, 106), over(68, -2110, 74), at(-2165, 40)] }],
  dares: DARES,
  medals: { time: { gold: 68, silver: 86, bronze: 190 }, score: { gold: 27500, silver: 18000, bronze: 3500 } },
  build,
};

function* build(ctx) { // `yield` = the loading screen may move here
  const { noise, rng, fx } = ctx;
  const strata = ctx.material('red-strata', { triplanar: true, noise: 0.5, top: { textures: 'red-sand', slope: [0.72, 0.9], tint: '#ffbf8c' } });
  const rock = ctx.material('red-rock', { triplanar: true, noise: 0.5, top: { textures: 'red-sand', slope: [0.75, 0.92] } });
  const tint = ['#ffe6d0', '#cf9478'];

  yield;
  // ---- The gorge ----
  // Low dunes on the plateau, none near the edge or on the High Road; far away they grow into ridges that break up the horizon
  const dunes = (x, z) => {
    const d = Math.abs(x - center(z)) - half(z), near = smoothstep(z < -1330 ? 170 : 34, z < -1330 ? 260 : 80, d) * (1 - smoothstep(LIP + 120, LIP + 20, z));
    const ripple = 1 - Math.abs(noise.noise3(x / 85 + z / 210, 4, z / 95));
    return near * (7 * ripple * ripple + 42 * smoothstep(260, 900, d) * noise.ridged(x / 700, 8, z / 520, 3));
  };
  const canyon = canyonGeometry({ noise, from: FROM, to: TO, center, half, floor, rim, key: 3, after: 1900, dunes, out: [14, 32, 52, 74, 98, 126, 160, 205, 270, 380, 600, 950, 1500] });
  yield;
  ctx.addCollider(canyon.solid);
  for (const g of canyon.chunks) {
    const m = new Mesh(g, strata);
    m.userData.castShadow = g.userData.near;
    ctx.addMesh(m, { collide: false });
  }
  const stone = (geometry, material = rock) => ctx.addMesh(new Mesh(geometry, material));

  yield;
  // ---- The river: a ribbon down the gorge, a fall over the lip, and still water in the basin ----
  const ribbon = new PlaneGeometry(1, 1, 2, 190), p = ribbon.attributes.position;
  for (let i = 0; i < p.count; i++) { const z = mix(FROM, LIP, 0.5 - p.getY(i)); p.setXYZ(i, center(z) + p.getX(i) * 25, floor(z) - 1, z); }
  ribbon.computeVertexNormals(); ribbon.computeBoundingSphere();
  if (ribbon.attributes.normal.getY(0) < 0) { const ix = ribbon.index.array; for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]]; ribbon.computeVertexNormals(); }
  fx.createWater({ geometry: ribbon, size: 2400, color: '#3f7f7a', planar: false, waves: 0.22, speed: 2.4, foam: 0 });
  ctx.addCollider(ribbon.clone(), null, { kind: 'water' });
  // It runs dry past the Sun Door: bends, narrows and is lost in the sand.
  const lake = new PlaneGeometry(27, 940, 2, 94).rotateX(-Math.PI / 2).translate(0, 0, -120), lp = lake.attributes.position;
  for (let i = 0; i < lp.count; i++) {
    const z = lp.getZ(i) + LIP - 380, dry = smoothstep(-2860, -3270, z);
    const side = Math.sign(lp.getX(i)), wide = 13.5 * Math.pow(1 - dry, 0.7) * (1 + 0.75 * smoothstep(0, 0.3, dry) * noise.noise3(z / 34, 6 + side * 3, 1)), bend = smoothstep(-2860, -2990, z);
    lp.setX(i, side * wide + bend * (22 * Math.sin((z + 2860) / 62) + 7 * Math.sin(z / 23)));
  }
  const basin = fx.createWater({ geometry: lake, size: 700, color: '#3a7480', planar: true, foam: 0 });
  basin.object3D.position.set(0, BASIN - 1, LIP - 380);
  ctx.addCollider(lake.clone().translate(0, BASIN - 1, LIP - 380), null, { kind: 'water' });
  fx.createWaterfall({ width: 20, height: slope(LIP) - BASIN, pos: [center(LIP), slope(LIP), LIP - 5], yaw: Math.PI });
  fx.createParticles({ type: 'spray', pos: [0, BASIN, LIP - 32], count: 120, up: 9, spread: 14, out: 5, size: 5, life: 2.6 });

  yield;
  // ---- Bridges over the narrows ----
  const bridge = (z, rel, r, dz = 14, key = 1) => stone(rockTubeGeometry({ noise, key, relief: 2.6, chunky: 0.1, rockTint: tint, radius: (u) => r * (0.8 + 1.1 * Math.pow(Math.abs(u * 2 - 1), 2)),
    path: [[center(z) - half(z) - 26, floor(z) + rel - 9, z - dz], [center(z), floor(z) + rel, z], [center(z) + half(z) + 26, floor(z) + rel - 6, z + dz]] }), strata);
  yield;
  bridge(-545, 96, 6.5, 12, 5); bridge(-700, 27, 6, -14, 6); bridge(-850, 84, 7, 16, 7);

  yield;
  // ---- The amphitheatre: a dust column, and the Fallen Pillar across the way out ----
  const column = (pos, radius, height, lift) => addUpdraft(ctx, { pos, radius, height, lift, debris: { material: rock } });
  column([center(-1120), floor(-1120), -1120], 62, 118, 20);
  stone(rockTubeGeometry({ noise, key: 12, relief: 5, chunky: 0.12, rockTint: tint, radius: (u) => 21 + 5 * Math.sin(u * 7), path: [[center(PILLAR) - 105, floor(PILLAR) + 52, PILLAR + 34], [center(PILLAR), floor(PILLAR) + 43, PILLAR], [center(PILLAR) + 110, floor(PILLAR) + 38, PILLAR - 26]] }), strata);

  // The gorge squeezes the wind through the gap under the pillar: whoever dares gets a push.
  ctx.addWind({ shape: { type: 'box', pos: at(PILLAR - 45, 12), half: [24, 11, 85], yaw: 0 }, accel: [0, 0, -30], edge: 5 });

  yield;
  // ---- The high road: a column up to the plateau, then hoodoos ----
  column([center(-1500) + 31, floor(-1500), -1500], 28, 150, 40);
  const hoodoo = (x, z, h, r, key) => {
    x = Math.min(x, center(z) - half(z) - 44 - r); // never on the crumbling edge
    const y = canyon.plateau(x, z);
    stone(rockTubeGeometry({ noise, key, relief: r * 0.3, chunky: 0.16, rockTint: tint, path: [[x, y - 5, z], [x + 1.5, y + h * 0.55, z - 1], [x, y + h, z]],
      radius: (u) => r * (1.35 - 0.7 * smoothstep(0, 0.35, u) + 0.1 * Math.sin(u * 23) - 0.12 * smoothstep(0.55, 0.7, u) + 0.24 * smoothstep(0.7, 0.8, u) - 0.35 * smoothstep(0.95, 1, u)) }));
  };
  [[-1640, 78, 34, 7], [-1672, 44, 40, 8], [-1735, 108, 36, 7], [-1745, 52, 44, 9], [-1850, 100, 38, 8], [-1870, 38, 34, 7], [-1935, 88, 42, 8], [-1950, 30, 36, 7], [-1700, 20, 48, 10], [-1790, 145, 40, 9], [-2040, 84, 30, 6]]
    .forEach(([z, x, h, r], i) => hoodoo(x, z, h, r, 50 + i));

  yield;
  // ---- The basin: buttes in the last light, and the Sun Door ----
  const butte = (key, h, r) => rockTubeGeometry({ noise, key, relief: r * 0.16, chunky: 0.14, detail: 0.55, rockTint: tint, path: [[0, -20, 0], [0, h * 0.5, 0], [0, h, 0]],
    radius: (u) => r * (2.1 - 1.1 * smoothstep(0, 0.42, u) - 0.1 * smoothstep(0.42, 0.95, u) - 0.35 * smoothstep(0.93, 1, u)) });
  yield;
  const kinds = [butte(71, 150, 48), butte(72, 190, 30), butte(73, 110, 74)];
  const stand = (x, z, kind, scale, near = false) => ctx.addInstanced(kinds[kind], strata, { pos: [x, z > LIP ? rim(z) - 8 : BASIN + 6, z], rot: x * 0.7 + z, scale, collide: near, castShadow: near, maxDistance: 6000 });
  stand(-235, -2560, 0, 0.95, true); stand(245, -2700, 2, 0.9, true); stand(-215, -2850, 1, 0.8, true); stand(205, -2480, 1, 0.72, true);
  [[-520, -2900, 2, 1.5], [560, -3150, 0, 1.6], [-380, -3400, 1, 1.5], [330, -3620, 2, 1.3], [-900, -3300, 0, 2.1], [980, -2700, 1, 2.2], [-1100, -2500, 2, 1.8], [90, -4300, 0, 2], [-560, -4200, 1, 2.2], [800, -4100, 2, 2.4],
    [-520, -1500, 0, 0.9], [700, -1250, 2, 1], [-650, -700, 1, 0.8], [560, -500, 0, 0.8], [-430, -2050, 1, 0.7], [760, -2100, 1, 1]].forEach((b) => stand(...b));
  // Rows of far mesas, each paler than the one before
  const mesa = (x, z, w, h) => ctx.addInstanced(kinds[2], strata, { pos: [x, z > LIP ? rim(z) - 12 : BASIN, z], rot: x + z * 0.3, scale: [w, h, w], collide: false, castShadow: false, maxDistance: 9000 });
  [[-880, -1500, 2.2, 1.1], [1020, -1350, 2.6, 1], [-1240, -900, 3, 1.3], [1280, -700, 2.8, 1.2], [-1300, -2050, 3.4, 1.6], [1330, -2000, 3, 1.7], [-420, -5000, 4.2, 2.6], [520, -5300, 5, 2.9], [-1500, -4700, 5, 2.8], [1700, -4900, 5.4, 2.5], [-900, -6000, 6.5, 3.6], [1000, -6300, 7, 3.8], [0, -6700, 6, 3.3], [-2300, -5600, 7, 3.7], [2500, -5800, 7, 3.6]].forEach((b) => mesa(...b));
  yield;
  const door = new Mesh(archGeometry({ noise, span: 74, height: 78, thickness: 13, key: 81, rockTint: tint, lean: 5, sink: 12 }), strata);
  door.position.set(0, BASIN - 2, -2790);
  ctx.addMesh(door);

  yield;
  // ---- Life and litter ----
  const place = (id, p2, scale, o = {}) => ctx.addModel(id, { maxDistance: 480, ...(id.startsWith('boulder') ? { material: { tint: '#e0916a' } } : {}), pos: [p2.x, p2.y - 0.25, p2.z], rot: p2.rng() * 6.28, scale, ...o });
  const tree = (id, p2, scale) => addTree(ctx, id, { maxDistance: 480, pos: [p2.x, p2.y - 0.25, p2.z], rot: p2.rng() * 6.28, scale });
  for (let z = -60, i = 0; z > LIP + 40; z -= 90, i++) {
    yield;
    const area = { pos: [center(z), floor(z), z], radius: half(z) + 12 };
    const bed = (x, zz) => { const d = Math.abs(x - center(zz)); return d < half(zz) - 4 && d > 13 ? canyon.bed(x, zz) : null; };
    ctx.scatter({ key: `rocks${i}`, count: 9, area, heightAt: bed, spacing: 6, clear: 12, maxSlope: 0.8, place: (q) => place(q.rng.pick(['boulder-blocky', 'boulder-round', 'boulder-jagged']), q, q.rng.range(1.2, 4)) });
    ctx.scatter({ key: `green${i}`, count: 16, area, heightAt: bed, spacing: 4, clear: 0, maxSlope: 0.8, place: (q) => place(q.rng() < 0.45 ? 'bush-dry' : 'bush-dry-small', q, q.rng.range(0.9, 1.7), { collide: false, maxDistance: 320 }) });
    ctx.scatter({ key: `trees${i}`, count: 3, area, heightAt: bed, spacing: 12, clear: 14, maxSlope: 0.6, place: (q) => tree(q.rng.pick(['tree-quiver', 'tree-dead', 'aloe-stout']), q, q.rng.range(1, 1.7)) });
  }
  const top = (x, z) => canyon.heightAt(x, z);
  const plains = [[-95, -60, 60], [105, -120, 60], [-110, -330, 60], [95, -640, 55], [-110, -800, 55], [80, -1720, 95], [80, -1930, 90], [-60, -1700, 80]];
  for (let z = 10; z > -1360; z -= 105) for (const s of [-1, 1]) plains.push([center(z) + s * (half(z) + 84), z, 58]);
  for (const [i, [x, z, r]] of plains.entries()) {
    yield;
    const area = { pos: [x, 0, z], radius: r }, up = (a, b) => (Math.abs(a - center(b)) > half(b) + 36 ? top(a, b) : null);
    ctx.scatter({ key: `ptrees${i}`, count: 9, area, heightAt: up, spacing: 12, clear: 13, place: (q) => tree(q.rng.pick(['tree-quiver', 'aloe-stout', 'tree-quiver', 'trunk-dead']), q, q.rng.range(1, 1.7)) });
    ctx.scatter({ key: `pbush${i}`, count: 26, area, heightAt: up, spacing: 5, clear: 0, place: (q) => place(q.rng() < 0.5 ? 'bush-dry' : 'bush-dry-small', q, q.rng.range(0.9, 1.6), { collide: false, maxDistance: 320 }) });
    ctx.scatter({ key: `prock${i}`, count: 5, area, heightAt: up, spacing: 9, clear: 12, place: (q) => place(q.rng.pick(['boulder-blocky', 'boulder-round']), q, q.rng.range(1.2, 3.4)) });
  }
  yield;
  const flat = { pos: [0, 0, -2650], radius: 260 };
  const ground = (x, z) => { const d = Math.abs(x - center(z)); return z < LIP - 70 && d > 32 && d < half(z) - 6 ? canyon.bed(x, z) : null; };
  yield;
  ctx.scatter({ key: 'btrees', count: 34, area: flat, heightAt: ground, spacing: 12, clear: 16, place: (q) => tree(q.rng.pick(['tree-quiver', 'tree-dead', 'aloe-stout']), q, q.rng.range(1.1, 1.9)) });
  yield;
  ctx.scatter({ key: 'bbush', count: 120, area: flat, heightAt: ground, spacing: 5, clear: 0, place: (q) => place(q.rng() < 0.5 ? 'bush-dry' : 'bush-dry-small', q, q.rng.range(1, 1.9), { collide: false, maxDistance: 340 }) });
  yield;
  ctx.scatter({ key: 'brock', count: 26, area: flat, heightAt: ground, spacing: 9, clear: 14, place: (q) => place(q.rng.pick(['boulder-blocky', 'boulder-round', 'boulder-jagged']), q, q.rng.range(1.5, 5)) });

  fx.createParticles({ type: 'dust', color: '#ffd0a0' });
}
