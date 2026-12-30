/**
 * Small vocabulary for posing the pilot. Pilot frame: head -Z, belly -Y, right hand +X; `s` is the side, -1 left, 1 right.
 * Every helper that takes a rig moves a limb towards its new direction by a share `k`, from wherever it was aimed before.
 */
import { Quaternion, Vector3 } from 'three';

export const DEG = Math.PI / 180;
export const SIDES = [['L', -1], ['R', 1]];
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
/** 0 before `a`, 1 after `b`, smooth in speed and acceleration, so nothing in the body jerks. */
export const ramp = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
/** The same with a gentler middle, for heavy parts. */
export const soft = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const _dir = new Vector3(), _side = new Vector3(), _upper = new Vector3(), _fore = new Vector3(), _thumb = new Vector3(), _pole = new Vector3();
const _carry = new Quaternion();

/** Direction of a limb on side `s`: `angle` from straight back, `lift` towards the pilot's back. */
export function limb(s, angle, lift, out) {
  return out.set(s * Math.sin(angle) * Math.cos(lift), Math.sin(lift), Math.cos(angle) * Math.cos(lift));
}

/** Thumbs lead when the arms are out, and turn to the ground when the arms lie along the body. */
export function thumb(back, amount, out) {
  return out.set(0, -lerp(1, Math.max(0.05, Math.cos(back)), amount), -Math.sin(back) * amount);
}

/** Turns a direction about the body's long axis; + is a roll to the right. */
export function roll(v, angle) {
  const c = Math.cos(angle), s = Math.sin(angle), { x, y } = v;
  return v.set(x * c + y * s, y * c - x * s, v.z);
}

/** One piece of the spine or the pelvis: `lean` towards the back, `turn` about the long axis. */
export function trunk(rig, drive, lean, turn, k) {
  _dir.set(0, Math.sin(lean), -Math.cos(lean));
  rig.blend(drive, _dir, roll(_side.set(0, -Math.cos(lean), -Math.sin(lean)), turn), k);
}

/** Neck and head: `tilt` lifts the chin, `turn` looks round the long axis. */
export function headUp(rig, tilt, turn, k) {
  for (const [drive, part] of [[rig.drives.neck, 0.5], [rig.drives.head, 1]]) {
    const up = tilt * part;
    roll(_dir.set(0, Math.sin(up), -Math.cos(up)), turn * part);
    rig.blend(drive, _dir, roll(_side.set(0, -Math.cos(up), -Math.sin(up)), turn * part), k);
  }
}

/** A leg by its joints: hip bent forward, leg out to the side, knee bent, toes pointed. Angles in radians. */
export function leg(rig, side, s, hip, out, knee, k) {
  const { drives } = rig, c = Math.cos(out);
  const along = (a) => _dir.set(s * Math.sin(out), -Math.sin(a) * c, Math.cos(a) * c), front = (a) => _side.set(0, -Math.cos(a), -Math.sin(a));
  rig.blend(drives[`thigh${side}`], along(hip), front(hip), k);
  rig.blend(drives[`shin${side}`], along(hip - knee), front(hip - knee), k);
  rig.blend(drives[`foot${side}`], along(hip - knee + 0.2), front(hip - knee + 0.2), k);
}

/** A stretched arm: `angle` from straight back, `lift` towards the back, `bent` at the elbow. */
export function arm(rig, side, s, angle, lift, bent, k) {
  const { drives } = rig;
  rig.blend(drives[`upperArm${side}`], limb(s, angle + bent * 0.5, lift, _dir), thumb(angle, 0.45, _side), k);
  rig.blend(drives[`foreArm${side}`], limb(s, angle - bent, lift - bent * 0.2, _dir), thumb(angle, 0.8, _side), k);
  rig.blend(drives[`hand${side}`], limb(s, angle - bent * 1.4, lift - bent * 0.4, _dir), thumb(angle, 1, _side), k);
}

/**
 * Leads a hand from where it is to a place on the body. The wrist moves along an arc in front of the body and the arm
 * follows it, so shoulder and elbow never have to jump to another solution on the way. Needs a solved rig.
 * @param target  the wrist's place, `pole` where the elbow points
 * @param fingers direction of the fingers; `palm` what the palm faces
 * @param k       0 = where the hand was, 1 = there
 */
export function reach(rig, side, s, target, pole, fingers, palm, k) {
  const { drives } = rig, shoulder = rig.joint(`upperArm${side}`), elbow = rig.joint(`foreArm${side}`), wrist = rig.joint(`hand${side}`);
  const a = shoulder.distanceTo(elbow), b = elbow.distanceTo(wrist);
  _pole.subVectors(elbow, shoulder); _dir.subVectors(wrist, shoulder).normalize();
  _pole.addScaledVector(_dir, -_pole.dot(_dir)).normalize().lerp(pole, k);
  _dir.lerpVectors(wrist, target, k).sub(shoulder);
  _dir.y -= 0.7 * k * (1 - k);
  const d = clamp(_dir.length(), Math.abs(a - b) + 0.03, a + b - 1e-4);
  _dir.normalize();
  const x = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - x * x));
  _pole.addScaledVector(_dir, -_pole.dot(_dir)).normalize();
  _upper.copy(_dir).multiplyScalar(x).addScaledVector(_pole, h);
  _fore.copy(_dir).multiplyScalar(d).sub(_upper);
  // The thumb side follows from fingers and palm, mirrored between the hands.
  _thumb.crossVectors(fingers, palm).multiplyScalar(s);
  // Rolling about their length comes late, when it is clear which way is shorter.
  // Most of the turn of the hand comes from the forearm, less from the shoulder, as in a real arm.
  const upper = drives[`upperArm${side}`], fore = drives[`foreArm${side}`], hand = drives[`hand${side}`];
  rig.steer(upper, _upper, _side.copy(_thumb).lerp(_pole, 0.5), 0.5 * ramp(0.4, 1, k));
  _carry.copy(fore.want).invert();
  rig.steer(fore, _fore, _thumb, 0.8 * ramp(0.4, 1, k));
  hand.want.premultiply(_carry.premultiply(fore.want));        // the hand goes along with the forearm...
  rig.steer(hand, rig.aimOf(hand, _dir).lerp(fingers, k), _thumb, ramp(0.7, 1, k)); // ...and lies down on its place
}
