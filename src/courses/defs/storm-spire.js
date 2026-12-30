import { Vector3 } from 'three';
import { buildRoute } from '../route.js';
import { addLightning, Works } from '../kits/spireKit.js';
import { cliffs, clockwork, cranes, eastFace, engineHouse, gusts, hollow, horizon, pier, pinnacles, portals, tower } from '../kits/spirePlaces.js';

/**
 * Storm Spire: a leap towards a tower the size of a mountain, round its shoulder, through its clockwork, out into the
 * gusts, down its hollow heart, and off the cliffs into the sea fog.
 */

const { path, rings } = buildRoute([
  [0, 985, 600],
  { at: [0, 964, 470], ring: { radius: 11 } },
  { at: [36, 940, 330], ring: { radius: 10 } },
  { at: [140, 913, 200], ring: { radius: 10, checkpoint: true } },
  { at: [200, 884, 30], ring: { radius: 10 } }, // the east face
  { at: [188, 856, -150], ring: { radius: 10, type: 'boost' } },
  { at: [80, 830, -290], ring: { radius: 10, checkpoint: true } },
  [-10, 812, -270],
  { at: [-42, 796, -190], ring: { radius: 10 } },
  { at: [-6, 770, 10], ring: { radius: 10 } }, // the clockwork
  { at: [2, 748, 160], ring: { radius: 10, checkpoint: true } },
  [-32, 736, 246],
  { at: [-120, 721, 290], ring: { radius: 10 } }, // gusts
  [-208, 707, 246],
  { at: [-240, 692, 150], ring: { radius: 10, type: 'boost' } },
  [-300, 678, 70],
  { at: [-352, 662, -30], ring: { radius: 10, alt: { pos: [-240, 664, -20], yaw: 0, pitch: -0.16, radius: 7, type: 'boost' } } },
  [-318, 646, -130],
  { at: [-215, 630, -215], ring: { radius: 11, checkpoint: true } },
  [-120, 617, -250],
  { at: [-10, 600, -228], ring: { radius: 10 } },
  { at: [54, 581, -112], ring: { radius: 10 } }, // into the hollow
  { at: [60, 564, 6], ring: { radius: 9 } },
  [40, 552, 46],
  { at: [-6, 540, 61], ring: { radius: 9, checkpoint: true } },
  [-46, 528, 38],
  { at: [-60, 517, -6], ring: { radius: 9 } },
  [-40, 506, -46],
  [6, 495, -62],
  { at: [112, 476, -66], ring: { radius: 10, type: 'boost' } }, // and out
  [196, 458, -106],
  { at: [222, 440, -200], ring: { radius: 10, checkpoint: true } },
  { at: [130, 416, -300], ring: { radius: 10 } },
  { at: [-10, 390, -330], ring: { radius: 11, checkpoint: true } }, // the edge
  [-110, 350, -336],
  { at: [-215, 268, -338], ring: { radius: 11, type: 'boost' } }, // the dive
  [-325, 175, -334],
  [-430, 106, -326],
  { at: [-560, 74, -312], ring: { radius: 12, type: 'finish' } },
  [-660, 66, -304], [-800, 58, -296], [-960, 54, -290],
]);

const SHORTCUT = [[-240, 692, 154], [-242, 683, 95], [-241, 674, 40], [-240, 664, -20], [-240, 653, -85], [-236, 641, -150], [-206, 629, -221], [-130, 618, -250]];

/** Optional tight lines: a hoop on a boom each, with a slipstream behind it. */
const DARES = [
  { name: 'The Eyelet', slip: 34, path: [[139.3, 913.3, 201.8], [150.4, 905.8, 161.1], [155.9, 892.7, 114.2], [178.1, 887.9, 71.6], [199.8, 883.1, 31.1]] },
  { name: 'The Needle', slip: 34, path: [[130, 416, -300], [98, 411, -326], [63, 399.7, -341.9], [26, 396, -338], [-10, 390, -330]] },
];

export default {
  id: 'storm-spire',
  name: 'Storm Spire',
  order: 4,
  blurb: 'Circle the last tower while the storm tries to take you.',
  mechanic: 'Gusts, gears and a very long way down',
  assets: ['sky-storm-spire', 'stone-wall', 'storm-rock', 'riveted-plate', 'rust', 'rusty-paint', 'yellow-hazard', 'fort-tower', 'flood-light', 'crane-mast', 'crane-jib'],
  altitudeBase: 0,
  env: {
    hdri: 'sky-storm-spire', hdriRotation: 0, exposure: 1.15, skyBrightness: 0.5,
    sun: { azimuth: -1.379, elevation: 0.61, color: '#c3d3e8', intensity: 1.7 },
    ambient: 1.7,
    fog: { color: '#39434e', density: 0.0011, heightFalloff: 0.0012, base: 300, skyMix: 0.35, sunGlow: 0.05 },
    godRays: 0.1, wetness: 0.7, debris: { color: '#7d7f82', dust: '#6b6e72', sparks: 1 },
    grade: { temperature: -0.08, tint: -0.01, contrast: 1.12, saturation: 1.02, lift: [0, 0.002, 0.008], gamma: [1, 1, 1], gain: [0.98, 1, 1.04] },
    bloom: 0.5, precipitation: 'rain', precipitationAmount: 1,
  },
  start: { pos: [0, 985, 600], yaw: 0, pitch: -0.12, speed: 32 },
  rings, path,
  shortcuts: [{ name: 'Through the Engine House', path: SHORTCUT }],
  dares: DARES,
  medals: { time: { gold: 96, silver: 118, bronze: 235 }, score: { gold: 33000, silver: 24000, bronze: 4500 } },
  build,
};

function* build(ctx) { // `yield` = the loading screen may move here
  const works = new Works(ctx), { fx } = ctx;
  yield* tower(works, [path, SHORTCUT]);
  for (const place of [pier, eastFace, portals, clockwork, hollow, engineHouse, pinnacles, cranes, gusts, horizon]) { yield; place(works); }
  yield* cliffs(works, path);
  yield* works.finish();

  // The crown, a pinnacle and the sea stacks take turns.
  addLightning(works, [
    { from: [380, 1500, -40], to: [296, 948, 60], width: 3 }, { from: [-60, 1700, -120], to: [0, 1230, 0], width: 3 }, { from: [700, 1500, -900], to: [560, 60, -760] }, { from: [40, 1750, 60], to: [0, 1230, 0], width: 3 },
    { from: [-1000, 1400, 300], to: [-840, 40, 240] }, { from: [-900, 1300, -900], to: [-740, 40, -780] },
  ]);
  const cloud = (x, y, z, sx, sy, sz, density, color) => fx.createCloudBank({ center: [x, y, z], size: [sx, sy, sz], density, color, soft: 0.75, puff: 70 });
  // Kept off the bolts' way down to the crown and the stacks.
  cloud(520, 900, -60, 340, 90, 300, 0.4, '#4a5058'); cloud(-480, 880, 330, 340, 90, 300, 0.4, '#4a5058');
  cloud(120, 340, 380, 420, 70, 240, 0.35, '#4f5760'); cloud(-460, 210, -640, 380, 70, 160, 0.35, '#4f5760');

  for (const { path: line, slip } of DARES) {
    const a = line[2], b = line[3], d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
    d.normalize();
    ctx.addWind({ shape: { type: 'box', yaw: Math.atan2(d.x, d.z), pos: a.map((v, i) => v + d.getComponent(i) * (len * 0.5 + 6)), half: [7, 12, len * 0.5 + 6] }, accel: d.multiplyScalar(slip).toArray(), edge: 4 });
  }
}
