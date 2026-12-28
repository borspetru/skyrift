// Rendering showcase. URL: ?env=gardens|canyon|neon|frost|storm &preset=high &cam=hero|low|ring|water|cloud|cliff
//   &fly=1 (moving camera) &speed=60 &t=4 (seconds to simulate first) &hud=1 &profile=1
//   &stage=1 (env canyon|neon|frost|storm: a small set for the effects that course needs)
//   and any setting by name: &ao=0 &shadows=3 &bloom=0 &motionBlurStrength=1 ...
import * as THREE from 'three';
import { AssetManager } from '../src/assets/AssetManager.js';
import { Renderer } from '../src/render/Renderer.js';
import { Pilot } from '../src/flight/Pilot.js';
import { EventBus } from '../src/core/events.js';
import { PRESETS } from '../src/save/settingsSchema.js';

const Q = new URLSearchParams(location.search);
const env = Q.get('env') ?? 'gardens', preset = Q.get('preset') ?? 'high';
const settings = { preset, motionBlurStrength: 0.5, autoResolution: false, ...PRESETS[preset] };
for (const [k, v] of Q) if (k in settings && k !== 'preset') settings[k] = v === '1' && typeof settings[k] === 'boolean' ? true : v === '0' && typeof settings[k] === 'boolean' ? false : Number(v);

const ENVS = {
  gardens: { hdri: 'sky-cloud-gardens', exposure: 1, ambient: 1,
    fog: { color: '#bcd9ec', density: 0.00055, heightFalloff: 0.004, base: 40 }, godRays: 0.5, cloudShadows: 0.35,
    grade: { temperature: 0.08, contrast: 1.05, saturation: 1.12, gain: [1.02, 1.01, 0.98] }, bloom: 0.35 },
  canyon: { hdri: 'sky-red-canyon', exposure: 1.05, sun: { azimuth: 1.2, elevation: 0.42, color: '#ffd2a0', intensity: 4.4 }, ambient: 0.8,
    fog: { color: '#e8b98c', density: 0.0009, heightFalloff: 0.006, base: 0 }, godRays: 1, cloudShadows: 0.2, wind: { dir: [1, 0.2], strength: 1.4 },
    grade: { temperature: 0.22, contrast: 1.1, saturation: 1.1, lift: [0.01, 0, 0.012], gain: [1.04, 1, 0.94] }, bloom: 0.45 },
  neon: { hdri: 'sky-neon-city', night: true, exposure: 1.25, skyBrightness: 0.22, debris: { color: '#7d8084', sparks: 1 }, sun: { azimuth: 0.6, elevation: 0.6, color: '#8fa8ff', intensity: 0.35, matchSky: false }, ambient: 1.3,
    fog: { color: '#2a2350', density: 0.0016, heightFalloff: 0.006, base: 0, skyMix: 0.2 }, godRays: 0.25, precipitation: 'rain',
    grade: { temperature: -0.1, tint: 0.15, contrast: 1.12, saturation: 1.2, lift: [0.006, 0, 0.02], gain: [1, 0.98, 1.06] }, bloom: 1.1 },
  frost: { hdri: 'sky-frost-caverns', exposure: 1.1, sun: { azimuth: 1.9, elevation: 0.35, color: '#ffe9d2', intensity: 3.6 }, ambient: 0.9,
    fog: { color: '#a9cfe6', density: 0.0012, heightFalloff: 0.008, base: 0 }, godRays: 1.2, precipitation: 'snow',
    grade: { temperature: -0.16, contrast: 1.06, saturation: 1.02, lift: [0, 0.004, 0.014], gain: [0.98, 1, 1.05] }, bloom: 0.5 },
  storm: { hdri: 'sky-storm-spire', exposure: 1.1, skyBrightness: 0.45, sun: { azimuth: 0.9, elevation: 0.5, color: '#c9d6e6', intensity: 1.3 }, ambient: 0.9, sky: { cover: 0.85 },
    fog: { color: '#5f6c7a', density: 0.0015, heightFalloff: 0.003, base: 0 }, godRays: 0.6, precipitation: 'rain', wind: { dir: [1, 0.4], strength: 2 }, cloudShadows: 0.3,
    grade: { temperature: -0.12, contrast: 1.14, saturation: 0.85, lift: [0, 0.003, 0.01] }, bloom: 0.55 },
};
const E = ENVS[env];
if (Q.has('rays')) E.godRays = Number(Q.get('rays'));

const canvas = document.getElementById('view');
const R = new Renderer({ canvas, getSettings: () => settings, bus: new EventBus() });
const { scene, camera, materials, fx, webgl } = R;
window.R = R; window.THREE = THREE; window.settings = settings;
if (Q.has('profile')) R.timer.profile = true;

// ---- assets through the game's own loader, tolerant of anything not built yet
const assets = window.assets = new AssetManager({ renderer: webgl });
const manifest = await assets.manifest().catch(() => ({ models: {}, textures: {}, hdris: {} }));
const has = (id) => !!(manifest.models[id] ?? manifest.textures[id] ?? manifest.hdris[id]);
const load = async (...ids) => { const ok = ids.filter(has); if (ok.length) await assets.load(ok); return ok; };
const pick = async (...ids) => { const id = ids.find(has); if (!id) return null; await assets.load([id]); return assets.textureSet(id); };
const LOOK = {
  gardens: { rock: ['cliff-layered'], top: ['grass'] },
  canyon: { rock: ['red-strata', 'cliff-layered'], top: ['red-sand', 'soil'] },
  neon: { rock: ['concrete', 'cliff-layered'], top: ['asphalt', 'soil'] },
  frost: { rock: ['ice-blue', 'cliff-layered'], top: ['snow'] },
  storm: { rock: ['storm-rock', 'cliff-mossy'], top: ['grass-rocky'] },
}[env];
const [rockSet, topSet] = await Promise.all([pick(...LOOK.rock), pick(...LOOK.top)]);
if (!Q.has('nohdri')) await load(E.hdri);

// ---- a little landscape
const g = new THREE.Group();
const nz = (x, y, z) => Math.sin(x * 0.13 + Math.sin(z * 0.07) * 2) * Math.cos(z * 0.11 + y * 0.05) + 0.5 * Math.sin(x * 0.31 + z * 0.27 + y * 0.2) + 0.25 * Math.sin(x * 0.71 - z * 0.63 + y * 0.5);
function island(x, y, z, r, h = 1) {
  const geo = new THREE.IcosahedronGeometry(1, 40), p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const flat = v.y > 0 ? Math.pow(v.y, 0.6) * 0.16 : -Math.pow(-v.y, 0.8) * (0.9 * h) * (1 - 0.3 * Math.hypot(v.x, v.z));
    const k = nz(v.x * 22 + x, v.y * 26, v.z * 22 + z);
    const s = 1 + k * 0.10 * (1 - Math.max(v.y, 0));
    p.setXYZ(i, v.x * s * r, flat * r + (v.y > 0.1 ? k * r * 0.018 : k * r * 0.05), v.z * s * r);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, rock); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; g.add(m); return m;
}
const rockOpts = {
  gardens: { top: topSet && { set: topSet, slope: [0.6, 0.82] }, moss: 0.35 },
  canyon: { strata: { colors: ['#8c3d22', '#c9764a', '#a24f2d', '#e2a878'], bands: 0.16, strength: 0.85 }, top: topSet && { set: topSet, slope: [0.72, 0.9], tint: '#e0a070' } },
  neon: { wet: 0.7 },
  frost: { ice: true, snow: { amount: 1, slope: 0.6 }, sss: { color: '#7fd0ff', strength: 0.9, thickness: 0.35 } },
  storm: { wet: 0.7, moss: 0.5, top: topSet && { set: topSet, slope: [0.65, 0.85] } },
}[env];
const rock = rockSet && !Q.has('notex') ? materials.fromTextureSet(rockSet, { triplanar: true, noise: 0.6, metalness: 0, ...rockOpts })
  : materials.prepare(new THREE.MeshStandardMaterial({ color: '#a89c8a', roughness: 0.95 }), { noise: 0.8, ...rockOpts, top: undefined });
island(0, 0, 0, 60); island(-95, 14, -70, 34); island(85, -12, -110, 44, 1.3); island(10, 36, -170, 30); island(-60, -30, -230, 70, 1.2); island(130, 40, -300, 60);
for (let i = 0; i < 14; i++) island(Math.sin(i * 2.4) * (200 + i * 40), Math.cos(i * 1.7) * 60, -200 - i * 70, 18 + (i % 5) * 9);
// arch
{
  const geo = new THREE.TorusGeometry(17, 4.2, 32, 90, Math.PI), p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = nz(v.x * 1.7, v.y * 1.7, v.z * 1.7); p.setXYZ(i, v.x * (1 + k * 0.03), v.y * (1 + k * 0.03), v.z * (1 + k * 0.16)); }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, rock); m.position.set(0, 6, -22); m.castShadow = m.receiveShadow = true; g.add(m);
}
// real plants and rocks, instanced
{
  const TREES = await load('tree-gnarled-a', 'tree-gnarled-b', 'tree-slender'), SMALL = await load('grass-patch', 'fern-a', 'flowers-yellow', 'shrub-leafy', 'flowers-orange'), ROCKS = await load('boulder-round', 'rock-mossy-a', 'boulder-blocky');
  const green = env === 'gardens' || env === 'storm';
  const ray = new THREE.Raycaster(), o = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
  g.updateMatrixWorld(true);
  const grounds = g.children.slice(0, 3), R0 = [60, 34, 44];
  const plant = (id, n, seed, scale, lod, options, spread = 0.8) => {
    const model = assets.model(id), ms = [];
    for (let i = 0; i < n; i++) {
      const k = seed + i, isl = grounds[i % 3], a = k * 2.399, r = (0.12 + spread * Math.sqrt(((k * 37) % 101) / 101)) * R0[i % 3];
      ray.set(o.set(isl.position.x + Math.cos(a) * r, 200, isl.position.z + Math.sin(a) * r), down);
      const h = ray.intersectObject(isl)[0]; if (!h) continue;
      ms.push(new THREE.Matrix4().compose(h.point, q.setFromEuler(e.set(0, k, 0)), s.setScalar(scale * (0.75 + ((k * 13) % 7) / 10))));
    }
    for (const part of model.lods[Math.min(lod, model.lods.length - 1)].parts) {
      const im = new THREE.InstancedMesh(part.geometry, materials.prepare(part.material, options), ms.length);
      ms.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = im.receiveShadow = true; g.add(im);
    }
  };
  if (green) { TREES.forEach((id, i) => plant(id, 22, i * 100, 1, 1)); SMALL.forEach((id, i) => { plant(id, id === 'grass-patch' ? 500 : 90, 1000 + i * 700, 1.5, 1); plant(id, 40, 1500 + i * 700, 1.5, 0); }); }
  if (env !== 'neon') ROCKS.forEach((id, i) => plant(id, 14, 5000 + i * 90, 2.2, 1, env === 'frost' ? { snow: { amount: 1, slope: 0.4 } } : {}));
}
if (env === 'neon') {
  const colors = ['#ff2f92', '#21d4ff', '#ffb02e', '#8a5bff', '#35ff9a'];
  const bm = materials.prepare(new THREE.MeshStandardMaterial({ color: '#30343c', roughness: 0.6, metalness: 0.2 }), { noise: 0.6, wet: 0.5 });
  for (let i = 0; i < 26; i++) {
    const w = 14 + (i % 4) * 5, h = 50 + ((i * 29) % 70), x = (i % 2 ? 1 : -1) * (46 + (i % 3) * 12), z = 20 - Math.floor(i / 2) * 32;
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), bm); b.position.set(x, h / 2 - 22, z); b.castShadow = b.receiveShadow = true; g.add(b);
    const c = colors[i % 5], sm = materials.prepare(new THREE.MeshStandardMaterial({ color: 0x111111, emissive: c, emissiveIntensity: 6 }), { noise: 0 });
    for (let k = 0; k < 3; k++) { const s = new THREE.Mesh(new THREE.BoxGeometry(k % 2 ? 0.4 : w * 0.7, k % 2 ? h * 0.4 : 0.5, 0.4), sm); s.position.set(x + (k - 1) * w * 0.2, h * (0.2 + k * 0.17) - 10, z + w / 2 + 0.3); g.add(s); }
    if (i % 3 === 0) g.add(fx.createLightCone({ pos: [x * 0.8, h - 26, z], dir: [-Math.sign(x) * 0.5, -1, 0.2], length: 60, angle: 0.18, color: c, intensity: 1.6 }).object3D);
  }
}
// the game's own pilot
await load('pilot');
const pilotModel = new Pilot({ assets, materials }), pilot = new THREE.Object3D();
if (!Q.has('nopilot')) scene.add(pilotModel.object3D);
// effects
const rings = [];
[[0, 14, -22, 8, 'normal', 'next'], [4, 18, -75, 8, 'normal', 'upcoming'], [8, 26, -130, 8, 'boost', 'upcoming'], [-6, 40, -240, 9, 'normal', 'upcoming'], [10, 40, -420, 9, 'finish', 'upcoming']].forEach(([x, y, z, radius, type, st]) => {
  const r = fx.createRing({ radius, type }); r.object3D.position.set(x, y, z); r.setState(st); g.add(r.object3D); rings.push(r);
});
window.rings = rings;
if (env === 'frost') { const f = fx.createIceFloor({ size: 900, pos: [0, -24, -200], snow: { amount: 0.6, slope: 0.92 } }); g.add(f.object3D); }
else if (env === 'neon') { const f = fx.createWetGround({ size: 900, pos: [0, -24, -200], textures: topSet }); g.add(f.object3D); }
else if (!Q.has('nowater')) { const w = fx.createWater({ size: 1400, pos: [0, -34, -200], color: env === 'storm' ? '#123338' : '#0b5563', waves: env === 'storm' ? 0.3 : 0.14 }); g.add(w.object3D); }
if (env === 'gardens' || env === 'storm') { const w = fx.createWaterfall({ width: 11, height: 44, pos: [28, 7.5, 40] }); g.add(w.object3D); const w2 = fx.createWaterfall({ width: 8, height: 40, pos: [-95, 16, -38] }); g.add(w2.object3D); }
if (env !== 'neon') [[-30, 30, -90, 70, 22, 50], [60, 6, -60, 60, 18, 40], [20, 60, -230, 120, 34, 80], [-130, 10, -160, 90, 26, 70], [0, 20, -330, 140, 40, 90]].forEach(([x, y, z, a, b, c]) => g.add(fx.createCloudBank({ center: [x, y, z], size: [a, b, c], density: 0.7 }).object3D));
if (Q.has('sea')) g.add(fx.createCloudSea({ height: -70 }).object3D);
if (Q.has('petals')) g.add(fx.createParticles({ type: 'petals' }).object3D);

// ---- small sets for the effects each course needs
let onStage = null;
const CRASH = { neon: [18, 14, 6], canyon: [34, 16, 0] };
if (Q.has('stage')) {
  for (const e of [...fx.live]) if (!e.keep) e.dispose();
  g.clear();
  const add = (o) => { g.add(o.object3D ?? o); return o; };
  const wall = (side, mat, x = 46, h = 110, y = -8, amp = 5) => {
    const geo = new THREE.PlaneGeometry(420, h, 210, 55), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, nz(p.getX(i) * 0.5 + side * 40, p.getY(i) * 0.35, side * 9) * amp + (p.getY(i) / h) * -14);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat); m.position.set(side * x, y + h / 2, -120); m.rotation.y = -side * Math.PI / 2; m.castShadow = m.receiveShadow = true; return add(m);
  };
  const model = (id, pos, s = 1, ry = 0, opts = {}) => { const o = new THREE.Group(); for (const part of assets.model(id).lods[0].parts) { const m = new THREE.Mesh(part.geometry, materials.prepare(part.material, opts)); m.castShadow = m.receiveShadow = true; o.add(m); } o.position.set(...pos); o.scale.setScalar(s); o.rotation.y = ry; return add(o); };
  const ring = (pos, st, type = 'normal') => { const r = add(fx.createRing({ radius: 8, type })); r.object3D.position.set(...pos); r.setState(st); };
  ring([0, 16, -30], 'next'); ring([5, 20, -110], 'upcoming');
  if (env === 'neon') {
    await load('facade-night', 'facade-dark-lit', 'facade-glass', 'asphalt', 'street-lamp');
    add(fx.createWetGround({ size: 900, pos: [0, 0, -200], textures: assets.textureSet('asphalt') }));
    const sets = ['facade-night', 'facade-dark-lit', 'facade-glass'].map((id) => materials.fromTextureSet(assets.textureSet(id), { triplanar: true, noise: 0.3, wet: 0.5, emissiveIntensity: 1 }));
    const colors = ['#ff2f92', '#21d4ff', '#ffb02e', '#8a5bff', '#35ff9a'];
    for (let i = 0; i < 20; i++) {
      const side = i % 2 ? 1 : -1, z = 20 - (i >> 1) * 34, w = 28, h = 60 + ((i * 29) % 70), x = side * (34 + (i % 3) * 3);
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, 30), sets[i % 3]); b.position.set(x, h / 2, z); b.castShadow = b.receiveShadow = true; add(b);
      const sm = materials.prepare(new THREE.MeshStandardMaterial({ color: 0x111111, emissive: colors[i % 5], emissiveIntensity: 6 }), { noise: 0 });
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.4, 14, 3), sm); s.position.set(x - side * (w / 2 + 0.6), 16 + (i % 4) * 5, z + 6); add(s);
      if (i % 4 === 0) add(fx.createLightCone({ pos: [x, h, z], dir: [-side * 0.35, 1, 0.1], length: 130, angle: 0.07, color: colors[(i + 1) % 5], intensity: 2 }));
      if (i % 3 === 0) add(fx.createLightCone({ pos: [side * 14, 15, z], dir: [0, -1, 0], length: 15, angle: 0.45, color: '#ffd9a0', intensity: 1.2 }));
    }
  } else if (env === 'frost') {
    await load('ice-cracked', 'ice-blue', 'ice-spire', 'icicles', 'ice-shards');
    add(fx.createIceFloor({ size: 900, pos: [0, 0, -200], textures: assets.textureSet('ice-cracked'), snow: Q.has('nosnow') ? undefined : { amount: 0.35, slope: 0.95 } }));
    wall(-1, rock); wall(1, rock);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(22, 4.5, 32, 90, Math.PI), rock); arch.position.set(0, 0, -60); arch.castShadow = arch.receiveShadow = true; add(arch);
    const ice = { ice: true, sss: { color: '#7fd0ff', strength: 1, thickness: 0.3 } };
    model('ice-spire', [-20, 0, -8], 2.2, 0, ice); model('ice-spire', [22, 0, -24], 2.8, 2, ice); model('ice-shards', [13, 0, 12], 2.5, 1, ice); model('icicles', [-6, 24, -58], 3, 0, ice);
    for (const [x, z] of [[-14, -30], [16, -70], [-8, -120], [10, -180]]) add(fx.createMist({ center: [x, 3, z], size: [60, 9, 40], color: '#e6f3ff' }));
  } else if (env === 'canyon') {
    wall(-1, rock); wall(1, rock);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(420, 500, 120, 140).rotateX(-Math.PI / 2), materials.fromTextureSet(topSet, { triplanar: true, noise: 0.6 })); floor.position.set(0, 0, -150); floor.receiveShadow = true; add(floor);
    add(fx.createUpdraft({ pos: [-14, 0, -30], radius: 9, height: 70 })); add(fx.createUpdraft({ pos: [16, 0, -80], radius: 13, height: 100, speed: 20 }));
    add(fx.createParticles({ type: 'dust' }));
  } else if (env === 'storm') {
    add(fx.createWater({ size: 1600, pos: [0, -34, -300], color: '#123338', waves: 0.3 }));
    island(-60, -2, -60, 34, 1.6); island(70, 6, -110, 40, 1.8); island(0, -20, -190, 50, 2); g.children.slice(-3).forEach((m) => { m.castShadow = true; });
    for (const [x, y, z, s] of [[-90, 70, -230, 200], [80, 84, -300, 240], [0, 58, -420, 260], [-40, 24, -150, 110]]) add(fx.createCloudBank({ center: [x, y, z], size: [s, s * 0.24, s * 0.6], density: 0.85, color: '#4a5058' }));
    onStage = () => { fx.lightning({ from: [-50, 90, -260], to: [-20, -34, -240], duration: 0.7 }); };
  }
}

g.traverse((o) => { if (o.isMesh && o.material.isMeshStandardMaterial && o.castShadow === undefined) o.castShadow = true; });
R.setCourse({ def: { id: env, env: has(E.hdri) && !Q.has('nohdri') ? E : { ...E, hdri: null } }, group: g, assets });
R.stats.sky = R.sky.info;

// ---- cameras
const CAMS = {
  hero: [[-6, 21, 48], [2, 10, -30]], low: [[14, 11, 22], [-8, 9, -40]], ring: [[1, 16.5, 2], [0, 14, -22]], water: [[-40, -24, 90], [30, -26, -60]],
  cloud: [[-44, 34, -50], [-20, 28, -120]], cliff: [[-52, -6, -12], [-86, 2, -60]], top: [[0, 90, 60], [0, 0, -60]], fall: [[38, -2, 78], [27, -8, 40]],
  stage: [[0, 14, 34], [0, 11, -60]], crash: [[12, 14, 16], [18, 13, 4]], crashrock: [[24, 16, 10], [36, 15, -2]], look: [[3, 6, 20], [-10, 9, -30]], sun: null, under: [[-8, 3, -52], [6, 12, 10]], tree: [[-34, 14, 24], [-18, 9, -4]],
};
const camName = Q.get('cam') ?? 'hero', fly = Q.get('fly') === '1', speed = Number(Q.get('speed') ?? (fly ? 55 : 30));
const view = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion(), speed, boosting: Q.get('boost') === '1', tuck: 0, steerX: 0.25, steerY: 0, stalled: false, boost: 1, yaw: 0, pitch: 0, roll: 0 };
if (Q.has('fov')) camera.fov = Number(Q.get('fov'));
function place(t) {
  if (fly) {
    const z = 70 - ((t * speed) % 330), y = 18 + Math.sin(t * 0.7) * 4, x = Math.sin(t * 0.5) * 6;
    camera.position.set(x, y, z); camera.lookAt(x * 0.6, y - 1.5, z - 30);
  } else if (camName === 'sun') { camera.position.set(-2, 13, 20); camera.lookAt(camera.position.clone().add(R.sky.sunDir.clone().multiplyScalar(10)).add(new THREE.Vector3(0, -4, 0))); }
  else { const [p, l] = CAMS[camName] ?? CAMS.hero; camera.position.set(...p); camera.lookAt(...l); }
  camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  pilot.position.set(0, -0.9, -6.2).applyMatrix4(camera.matrixWorld);
  pilot.quaternion.copy(camera.quaternion); pilot.rotateX(0.08); pilot.rotateZ(Math.sin(t) * 0.25);
  view.vel.copy(pilot.position).sub(view.pos).multiplyScalar(60);
  view.pos.copy(pilot.position); view.quat.copy(pilot.quaternion);
}
let t = 0;
place(0);
await R.warmUp();
R.auto.cool = 30;
const step = (dt) => { t += dt; place(t); pilotModel.update(dt, view); R.render(dt, view); };
// Deterministic lead-in so that screenshots of the same URL match
const lead = Number(Q.get('t') ?? 2);
for (let i = 0; i < 40; i++) step(lead / 40);
if (Q.has('crash')) { fx.burst('debris', new THREE.Vector3(...(CRASH[env] ?? [0, 8, 4])), new THREE.Vector3(-0.8, 0.3, 0.5).normalize()); for (let i = 0; i < 6; i++) step(1 / 60); }
onStage?.();
for (let i = 0; i < 6; i++) step(1 / 60);
window.step = step; window.view = view;
window.THREE3 = THREE; window.ready = true;
const info = document.getElementById('i');
if (Q.get('hold') !== '1') {
  let last = performance.now(); const times = window.frameTimes = [];
  const loop = (now) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000); last = now; times.push(dt * 1000); if (times.length > 4000) times.shift();
    step(dt || 1 / 240);
    if (Q.get('hud') === '1') info.textContent = `${R.stats.fps.toFixed(0)} fps  gpu ${R.stats.gpuMs.toFixed(1)}  cpu ${R.stats.cpuMs.toFixed(1)}  scale ${R.stats.renderScale}  calls ${R.stats.calls}  tris ${(R.stats.triangles / 1000) | 0}k`;
  };
  requestAnimationFrame(loop);
}
