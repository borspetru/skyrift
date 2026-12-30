/**
 * A full twist about the long axis, as divers and trampolinists do it: the head turns first and the shoulders follow it,
 * the inside arm drops and crosses the chest while the other is pulled down along the body, legs pressed together.
 * Thin like that, a body spins about five times as fast as spread out. The head arrives first and waits for the
 * body, then the arms open and stop the turn. No clip of this was available: the movement is built from descriptions.
 */
import { Vector3 } from 'three';
import { DEG, SIDES, arm, headUp, leg, lerp, ramp, reach, roll, trunk } from './limbs.js';

const target = new Vector3(), pole = new Vector3(), fingers = new Vector3(), palm = new Vector3();

/** How thin the body is, 0..1. */
const thin = (u) => ramp(0.06, 0.32, u) * (1 - ramp(0.6, 0.86, u));

export const twist = {
  axis: new Vector3(0, 0, -1),
  push: (u) => ramp(0, 0.3, u) * (1 - ramp(0.72, 1, u)),
  weight: (u) => ramp(0, 0.18, u) * (1 - ramp(0.76, 1, u)),
  gather: thin,

  pose(rig, u, dir, k) {
    const { drives } = rig;
    // Wound up like a spring: shoulders ahead of the hips at first, stopped by the air before them at the end.
    const lead = dir * (0.5 * ramp(0, 0.16, u) * (1 - ramp(0.2, 0.6, u)) - 0.24 * ramp(0.6, 0.8, u) * (1 - ramp(0.84, 1, u)));
    const look = dir * 0.95 * ramp(0, 0.14, u) * (1 - ramp(0.62, 0.86, u));
    const parts = [drives.hips, ...drives.spine];
    parts.forEach((d, i) => { const along = i / (parts.length - 1); trunk(rig, d, 0.05 * along, lead * (along - 0.35), k); });
    headUp(rig, lerp(0.6, 0.3, thin(u)), look, k);

    const slim = ramp(0.04, 0.26, u) * (1 - ramp(0.66, 0.9, u)), chest = lead * 0.65;
    for (const [side, s] of SIDES) {
      // The leg on the inside is a touch ahead, so the legs look alive and the knees do not collide.
      const ahead = s === dir ? 1 : 0;
      leg(rig, side, s, (2 + 5 * ahead) * DEG, lerp(15, -3.6, slim) * DEG, (4 + 5 * ahead) * DEG, k);
      if (s === dir) arm(rig, side, s, 58 * DEG, -0.45, 0.35, k);                   // drops on its way in
      else arm(rig, side, s, lerp(60, 7, thin(u)) * DEG, lerp(0.12, 0.03, thin(u)), lerp(0.2, 0.05, thin(u)), k);
    }

    const cross = ramp(0.1, 0.32, u) * (1 - ramp(0.58, 0.8, u));
    if (cross <= 0) return;
    rig.solve();
    const side = dir > 0 ? 'R' : 'L';
    roll(target.set(-dir * 0.06, -0.255, -0.14), chest);
    roll(pole.set(dir * 0.6, -1, 0.3), chest);
    roll(fingers.set(-dir, 0.42, -0.4).normalize(), chest);
    roll(palm.set(0, 1, 0), chest).addScaledVector(fingers, -palm.dot(fingers)).normalize();
    reach(rig, side, dir, target, pole, fingers, palm, k * cross);
  },
};
