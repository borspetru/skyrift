/**
 * A tucked back somersault, in the phases a gymnast knows:
 *   set    arms swing up over the head, chest and hips open, chin up
 *   tuck   knees snap to the chest, hands catch the shins, the spin gets fast
 *   spot   the head goes back to look for the horizon while the body is still closed
 *   open   legs kick out, arms are thrown wide
 *   brake  spread wings and legs catch the air and stop the turn
 *
 * Hips, knees and spine of the tuck are a real movement (see rollClip.js); played forwards to close and backwards to open.
 * Arms, head, set and brake are made from descriptions of the real thing.
 */
import { Vector3 } from 'three';
import { ROLL_KEYS } from './rollClip.js';
import { DEG, SIDES, arm, headUp, leg, lerp, ramp, reach, soft, trunk } from './limbs.js';

const key = new Float64Array(ROLL_KEYS[0].length);
function sampleRoll(t) {
  const x = Math.min(ROLL_KEYS.length - 1, Math.max(0, t * (ROLL_KEYS.length - 1))), i = Math.min(ROLL_KEYS.length - 2, Math.floor(x));
  const p = ROLL_KEYS[Math.max(0, i - 1)], a = ROLL_KEYS[i], b = ROLL_KEYS[i + 1], q = ROLL_KEYS[Math.min(ROLL_KEYS.length - 1, i + 2)], f = x - i;
  for (let k = 0; k < key.length; k++) {
    key[k] = a[k] + 0.5 * f * (b[k] - p[k] + f * (2 * p[k] - 5 * a[k] + 4 * b[k] - q[k] + f * (3 * (a[k] - b[k]) + q[k] - p[k])));
  }
  return key;
}

const target = new Vector3(), pole = new Vector3(), fingers = new Vector3(), palm = new Vector3(), along = new Vector3();

/** How closed the body is, 0..1. Softly in and out: heavy legs do not snap. */
const closed = (u) => soft(0.05, 0.4, u) * (1 - soft(0.57, 0.92, u));

export const backflip = {
  axis: new Vector3(1, 0, 0),
  /** Wings and tail push the chest up at the start; spread out again they stop the turn. In between nothing does. */
  push: (u) => ramp(0, 0.2, u) * (1 - ramp(0.8, 1, u)),
  weight: (u) => ramp(0, 0.16, u) * (1 - ramp(0.8, 1, u)),
  gather: (u) => ramp(0.18, 0.36, u) * (1 - ramp(0.6, 0.78, u)),

  pose(rig, u, dir, k) {
    const { drives } = rig;
    const tuck = closed(u);
    const set = ramp(0, 0.14, u) * (1 - ramp(0.16, 0.3, u)), brake = ramp(0.68, 0.84, u);
    const roll = sampleRoll(lerp(0.27, 0.93, tuck));
    const arch = 0.34 * set + 0.2 * brake * (1 - tuck);

    // The clip starts slightly bent; the set wants an open chest, so its bend comes in with the tuck.
    const bend = ramp(0, 0.45, tuck);
    const parts = [drives.hips, ...drives.spine];
    parts.forEach((d, i) => {
      const up = i / (parts.length - 1), at = 6 + up * 3, n = Math.min(8, Math.floor(at));
      trunk(rig, d, lerp(-0.7, 1, up) * arch - lerp(roll[n], roll[n + 1], at - n) * bend * DEG, 0, k);
    });
    // Chin up in the set, tucked in while closing, then back early: a real jumper looks for the ground first.
    headUp(rig, lerp(1.05 + 0.15 * set, -0.3, ramp(0.2, 0.36, u) * (1 - ramp(0.46, 0.66, u))), 0, k);

    for (const [side, s] of SIDES) {
      const n = side === 'L' ? 0 : 3;
      const hip = lerp(-12 * set - 6 * brake, roll[n] * 0.9, bend), out = lerp(9 + 9 * brake, roll[n + 1] + 1, bend);
      leg(rig, side, s, hip * DEG, out * DEG, lerp(6 + 10 * set, roll[n + 2] * 1.26, bend) * DEG, k);
      // Up over the head for the set; after the tuck out to the sides, a little behind the body.
      const wide = ramp(0.5, 0.62, u);
      arm(rig, side, s, lerp(158, 84, wide) * DEG, lerp(0.12, 0.2, wide), lerp(-0.14, 0.2, wide), k);
    }

    const grab = ramp(0.2, 0.4, u) * (1 - ramp(0.57, 0.76, u));
    if (grab <= 0) return;
    rig.solve();
    for (const [side, s] of SIDES) {
      const knee = rig.joint(`shin${side}`), ankle = rig.joint(`foot${side}`);
      along.subVectors(ankle, knee).normalize();
      // The front of the shin, square to the bone.
      palm.set(0, -along.z, along.y).normalize();
      target.lerpVectors(knee, ankle, 0.3).addScaledVector(palm, 0.055); target.x += s * 0.075;
      fingers.set(-s * 0.8, 0, 0).addScaledVector(along, 0.45).normalize();
      reach(rig, side, s, target, pole.set(s, 0.35, 0.1), fingers, palm.negate(), k * grab);
    }
  },
};
