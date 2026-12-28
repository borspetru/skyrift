// Bone name matching across common rig conventions. Run: node --test tests/flight-rig.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Bone, Group } from 'three';
import { findBones } from '../src/flight/pilotRig.js';

const RIGS = {
  unreal: ['pelvis', ['spine_01', 'spine_02', 'spine_03'], 'neck_01', 'Head', (p, s) => ({ upperArm: 'upperarm', foreArm: 'lowerarm', hand: 'hand', thigh: 'thigh', shin: 'calf', foot: 'foot' }[p] + (s === 'L' ? '_l' : '_r'))],
  mixamo: ['mixamorigHips', ['mixamorigSpine', 'mixamorigSpine1'], 'mixamorigNeck', 'mixamorigHead', (p, s) => `mixamorig${s === 'L' ? 'Left' : 'Right'}${{ upperArm: 'Arm', foreArm: 'ForeArm', hand: 'Hand', thigh: 'UpLeg', shin: 'Leg', foot: 'Foot' }[p]}`],
  blender: ['Hips', ['Abdomen', 'Torso'], 'Neck', 'Head', (p, s) => ({ upperArm: 'UpperArm', foreArm: 'LowerArm', hand: 'Wrist', thigh: 'UpperLeg', shin: 'LowerLeg', foot: 'Foot' }[p] + s)],
};
for (const [name, [hips, spine, neck, head, limb]] of Object.entries(RIGS)) {
  test(`finds the bones of a ${name} style rig`, () => {
    const root = new Group();
    const add = (parent, n) => { const b = new Bone(); b.name = n; parent.add(b); return b; };
    const h = add(root, hips);
    let s = h; for (const n of spine) s = add(s, n);
    add(add(s, neck), head);
    for (const side of ['L', 'R']) {
      add(add(add(add(add(s, `${side === 'L' ? 'Left' : 'Right'}Shoulder`), limb('upperArm', side)), limb('foreArm', side)), limb('hand', side)), `${limb('hand', side)}Thumb1`);
      add(add(add(h, limb('thigh', side)), limb('shin', side)), limb('foot', side));
    }
    const b = findBones(root);
    for (const part of ['upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'foot']) for (const side of ['L', 'R']) assert.equal(b[part + side].name, limb(part, side));
    assert.equal(b.hips.name, hips); assert.equal(b.head.name, head); assert.deepEqual(b.spine.map((x) => x.name), spine);
  });
}
test('explains what is missing', () => assert.throws(() => findBones(new Group()), /lacks: hips, head/));
