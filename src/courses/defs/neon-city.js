import { PlaneGeometry, Vector3 } from 'three';
import { buildRoute } from '../route.js';
import { City } from '../kits/cityBuild.js';
import { beams, bridges, cityGlow, dareProps, halo, harbour, HARBOUR, HAZE, lantern, machines, RAIL, rimLight, startTower, viaduct } from '../kits/cityPlaces.js';

/**
 * Neon City: step off the highest roof in town, ride the boost rings down two long avenues, swing round the Lantern (or
 * shoot straight through its atrium), race the night trains to the harbour and drop through the Halo over black water.
 */

const { path, rings } = buildRoute([
  [0, 560, 0],
  { at: [0, 536, -140], ring: { radius: 11 } },
  { at: [0, 508, -290], ring: { radius: 10, type: 'boost' } },
  { at: [0, 483, -440], ring: { radius: 10 } },
  { at: [4, 459, -590], ring: { radius: 10, checkpoint: true } },
  [26, 443, -690],
  { at: [85, 430, -780], ring: { radius: 10 } },
  [165, 417, -830],
  { at: [280, 398, -840], ring: { radius: 10, type: 'boost' } }, // the long avenue
  { at: [430, 373, -840], ring: { radius: 10, checkpoint: true } },
  { at: [580, 348, -842], ring: { radius: 10, type: 'boost' } },
  [690, 330, -855],
  { at: [785, 313, -915], ring: { radius: 10 } },
  { at: [838, 293, -1045], ring: { radius: 10, checkpoint: true } }, // the Lantern comes into view
  [890, 277, -1135],
  { at: [985, 256, -1270], ring: { radius: 10, alt: { pos: [840, 262, -1290], yaw: 0, pitch: -0.12, radius: 7, type: 'boost' } } },
  [960, 240, -1395],
  { at: [846, 222, -1505], ring: { radius: 11 } },
  { at: [735, 206, -1605], ring: { radius: 10, checkpoint: true } },
  { at: [600, 188, -1670], ring: { radius: 10 } }, // beside the railway
  { at: [450, 169, -1682], ring: { radius: 10, type: 'boost' } },
  { at: [300, 149, -1680], ring: { radius: 10, checkpoint: true } },
  { at: [160, 128, -1690], ring: { radius: 10 } },
  { at: [50, 105, -1755], ring: { radius: 10 } }, // just after passing under it
  { at: [4, 79, -1880], ring: { radius: 10, type: 'boost', checkpoint: true } },
  { at: [0, 48, -2030], ring: { radius: 12, type: 'finish' } }, // the Halo
  [0, 40, -2130], [2, 34, -2280], [20, 32, -2430],
]);

const SHORTCUT = [[838, 294, -1040], [840, 284, -1110], [840, 274, -1190], [840, 262, -1290], [841, 250, -1390], [845, 236, -1455], [842, 222, -1508], [810, 213, -1560], [740, 207, -1602]];

/** Optional tight lines. Each scrapes past one thing and catches a slipstream. */
const DARES = [
  { name: 'Behind the sign', slip: 34, path: [[0, 483, -440], [8, 476, -478], [18.6, 468.5, -520], [18.8, 463.5, -548], [12.5, 460.5, -572], [4, 459, -590]] },
  { name: 'The Hoop', slip: 34, path: [[428.4, 373.8, -838.8], [466.5, 364.6, -848.4], [506.3, 355.2, -861.1], [544, 352.2, -853.3], [579, 348.4, -840]] },
  { name: 'Under the rails', slip: 34, path: [[299.4, 149.9, -1680.7], [268.3, 137.1, -1696.1], [227.8, 134.3, -1712.6], [194.2, 129.1, -1705.6], [161.9, 127.2, -1688.8]] },
];

export default {
  id: 'neon-city',
  name: 'Neon City',
  order: 2,
  blurb: 'Rain-slick towers after dark. Turn hard and mind the traffic.',
  mechanic: 'Boost chains, drones and moving signs',
  assets: ['sky-neon-city', 'asphalt', 'concrete', 'metal-panels', 'facade-brown-lit', 'facade-dark-lit', 'facade-glass', 'facade-night', 'facade-office', 'facade-stone-lit',
    'ac-unit', 'duct-straight', 'water-tower', 'vent-fan', 'lattice-mast'],
  altitudeBase: 0,
  env: {
    hdri: 'sky-neon-city', hdriRotation: 0, exposure: 1.05, skyBrightness: 0.25,
    sun: { color: '#9fb6ff', intensity: 0.55 },
    ambient: 1.5,
    fog: { color: HAZE, density: 0.0014, heightFalloff: 0.0029, base: 0, skyMix: 0.12, sunGlow: 0.05 },
    godRays: 0.08, wetness: 0.8, debris: { color: '#8b8d93', dust: '#77797f', sparks: 1 },
    grade: { temperature: -0.05, tint: 0.03, contrast: 1.1, saturation: 1.18, lift: [0.004, 0, 0.012], gamma: [1, 1, 1], gain: [1, 0.99, 1.04] },
    bloom: 0.6, precipitation: 'rain', precipitationAmount: 0.45,
  },
  start: { pos: [0, 560, 0], yaw: 0, pitch: -0.12, speed: 32 },
  rings, path,
  shortcuts: [{ name: 'Through the Lantern', path: SHORTCUT }],
  dares: DARES,
  medals: { time: { gold: 75, silver: 92, bronze: 168 }, score: { gold: 30000, silver: 20500, bronze: 5500 } },
  build,
};

function* build(ctx) { // `yield` = the loading screen may move here
  const { fx } = ctx;
  const city = new City(ctx, { path, lines: [SHORTCUT] });
  const inHarbour = (x, z) => z < HARBOUR + 10 && z > -2960 && Math.abs(x) < 380;
  const taken = new Set(['-42,42', '42,42', '798,-1218', '882,-1218', '798,-1302', '882,-1302']);
  const strips = [];
  for (let x = -12; x <= 850; x += 12) strips.push({ x, z: RAIL.z, clear: 9 });

  // Lots set by hand: pairs of towers that carry bridges and signs across the avenues, the stations, the finish gate.
  const block = (lot, rect, h, facade, o = {}) => ({ lot, rect, h, facade, tiers: 1, kind: 'rect', ...o });
  const pair = (z, h, facade, o) => [block([42, z], [28, 74, z - 31, z + 31], h, facade, o), block([-42, z], [-74, -28, z - 31, z + 31], h, facade, o)];
  const across = (x, h, facade, o) => [block([x, -882], [x - 31, x + 31, -914, -868], h, facade, o), block([x, -798], [x - 31, x + 31, -812, -766], h, facade, o)];
  const plain = { plain: true }, spire = { plain: true, crown: 'spire' };
  yield;
  yield* city.layout({
    min: [-780, -3300], max: [1720, 640], strips, skip: (x, z) => taken.has(`${x},${z}`) || inHarbour(x, z),
    fixed: [
      ...pair(-378, 604, 'facade-glass'), ...pair(-462, 548, 'facade-stone-lit'), ...pair(-546, 600, 'facade-dark-lit', spire),
      ...across(378, 470, 'facade-brown-lit'), ...across(546, 440, 'facade-dark-lit', plain), block([630, -882], [599, 645, -914, -874], 452, 'facade-glass'), block([630, -798], [599, 661, -812, -766], 452, 'facade-glass'),
      block([-42, -1722], [-76, -16, -1748, -1690], 215, 'facade-dark-lit', plain), block([882, -1722], [852, 914, -1750, -1690], 250, 'facade-stone-lit', plain),
      block([42, -2058], [30, 74, -2062, -2004], 238, 'facade-glass', spire), block([-42, -2058], [-74, -30, -2062, -2004], 238, 'facade-glass', spire),
    ],
  });
  for (const place of [startTower, bridges, lantern, viaduct, halo, dareProps, machines, harbour, beams, cityGlow, rimLight]) { yield; place(city); }

  // Streets: black wet asphalt that mirrors the signs, and a stream of traffic.
  let asphalt = null;
  try { asphalt = ctx.assets?.textureSet('asphalt') ?? null; } catch { asphalt = null; }
  for (const [x0, x1, z0, z1] of [[-900, 1840, HARBOUR, 760], [-900, -380, -3400, HARBOUR], [380, 1840, -3400, HARBOUR]]) {
    const g = new PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    fx.createWetGround({ geometry: g, textures: asphalt, scale: 0.2, wet: 0.9, color: '#8b8f9a', planar: z1 > 0 });
    ctx.addCollider(g.clone());
  }
  const covered = (x, z) => (x > 776 && x < 902 && z < -1186 && z > -1336) || (Math.abs(x) < 60 && z > -8 && z < 64);
  yield;
  city.streets({ min: [-840, -3300], max: [1760, 640], skip: (x, z) => inHarbour(x, z) || covered(x, z) });
  yield* city.finish();

  for (const { path: line, slip } of DARES) { // the tight line is also the quick one
    const a = line[2], b = line[3], d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
    d.normalize();
    ctx.addWind({ shape: { type: 'box', yaw: Math.atan2(d.x, d.z), pos: a.map((v, i) => v + d.getComponent(i) * (len * 0.5 + 6)), half: [7, 12, len * 0.5 + 6] }, accel: d.multiplyScalar(slip).toArray(), edge: 4 });
  }
}
