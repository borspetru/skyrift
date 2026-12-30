// Takes the tuck of the backflip from the "Roll" clip of Quaternius' Universal Animation Library (CC0) and writes it as a
// few joint angles, so it fits any body: src/flight/motions/rollClip.js. Needs the library once:
//   node tools/assets-quaternius.mjs universal-animation-library Standard
// Only 0.25 s to 0.60 s is used: from stretched out in the air, over the pike, to a closed tuck. Hips, knees and spine;
// arms and head of the clip belong to a roll over the ground and are left out.
import fs from 'node:fs';
import path from 'node:path';
import { AnimationMixer, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RAW, ROOT } from './assets-fetch.mjs';

const FILE = path.join(RAW, 'quaternius/universal-animation-library/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb');
const CLIP = 'Roll', FROM = 0.25, TO = 0.6, STEP = 0.025;

globalThis.self ??= globalThis;
globalThis.ProgressEvent ??= class {};
const raw = fs.readFileSync(FILE), length = raw.readUInt32LE(12), json = JSON.parse(raw.subarray(20, 20 + length));
// The mannequin's looks are not needed, and Node cannot decode images.
for (const k of ['images', 'textures', 'samplers', 'materials']) delete json[k];
for (const m of json.meshes ?? []) for (const p of m.primitives) delete p.material;
json.buffers[0].uri = `data:application/octet-stream;base64,${raw.subarray(28 + length).subarray(0, json.buffers[0].byteLength).toString('base64')}`;
const gltf = await new Promise((ok, no) => new GLTFLoader().parse(JSON.stringify(json), '', ok, no));

const bones = {};
gltf.scene.traverse((o) => { if (o.isBone) bones[o.name] = o; });
const at = (n) => new Vector3().setFromMatrixPosition(bones[n].matrixWorld);
const turn = (n) => { const q = new Quaternion(); bones[n].matrixWorld.decompose(new Vector3(), q, new Vector3()); return q; };
gltf.scene.updateMatrixWorld(true);
const SPINE = ['pelvis', 'spine_01', 'spine_02', 'spine_03'];
const upright = new Vector3(0, 1, 0), rest = SPINE.map((n) => upright.clone().applyQuaternion(turn(n).invert())); // "up the body" as each bone sees it

const mixer = new AnimationMixer(gltf.scene);
mixer.clipAction(gltf.animations.find((a) => a.name === CLIP)).play();
const deg = (x) => Math.round(x * 1800 / Math.PI) / 10, wrap = (a) => (a < -90 ? a + 360 : a);
const keys = [];
for (let t = FROM; t < TO + 1e-6; t += STEP) {
  mixer.setTime(t);
  gltf.scene.updateMatrixWorld(true);
  // Everything is measured against the trunk: up = hips to neck, front = where the belly faces.
  const up = at('neck_01').sub(at('pelvis')).normalize(), right = at('thigh_r').sub(at('thigh_l'));
  right.addScaledVector(up, -right.dot(up)).normalize();
  const front = new Vector3().crossVectors(up, right);
  const bend = (d) => deg(Math.atan2(d.dot(front), -d.dot(up)));
  const row = [];
  for (const [s, out] of [['l', -1], ['r', 1]]) {
    const thigh = at(`calf_${s}`).sub(at(`thigh_${s}`)).normalize(), shin = at(`foot_${s}`).sub(at(`calf_${s}`)).normalize();
    const hip = wrap(bend(thigh)), knee = hip - wrap(bend(shin));
    row.push(hip, deg(Math.asin(thigh.dot(right) * out)), Math.round(knee * 10) / 10);
  }
  for (const [i, n] of SPINE.entries()) { const d = rest[i].clone().applyQuaternion(turn(n)); row.push(deg(Math.atan2(d.dot(front), d.dot(up)))); }
  keys.push(row);
}
fs.writeFileSync(path.join(ROOT, 'src/flight/motions/rollClip.js'), `/**
 * From stretched out in the air, over a pike, into a closed tuck: joint angles of a person, in degrees.
 * Made by tools/assets-motion.mjs from "${CLIP}" (${FROM} s to ${TO} s) of the Universal Animation Library by Quaternius, CC0.
 *
 * Per key: left hip bent forward, left leg out to the side, left knee bent; the same for the right;
 * then how far pelvis and the three parts of the spine lean forward against the line from hips to neck.
 */
export const ROLL_KEYS = [
${keys.map((k) => `  [${k.join(', ')}],`).join('\n')}
];
`);
console.log(keys.length, 'keys');
