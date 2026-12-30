/**
 * Poses any humanoid skeleton by describing where each limb should point in the pilot's frame, so it does not
 * matter how the source model's bones are named, oriented, scaled or nested.
 *
 * Pilot frame: head towards -Z, belly towards -Y, right hand towards +X.
 */
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

const SKIP = /thumb|index|middle|ring|pinky|finger|twist|roll|ik|pole|target|end$|metacarp|nub|leaf|weapon|prop|eye|jaw/;
// First match wins, so the more specific patterns come first.
const PARTS = [
  ['clavicle', /clavicle|collar|shoulder/],
  ['foreArm', /fore ?arm|lower ?arm|arm ?lower|elbow/],
  ['upperArm', /upper ?arm|arm ?upper|^arm$/],
  ['hand', /hand|wrist|fist|palm/],
  ['thigh', /thigh|up(per)? ?leg|leg ?upper/],
  ['toe', /toe|ball/],
  ['foot', /foot|ankle/],
  ['shin', /shin|calf|lower ?leg|leg ?lower|knee|^leg$/],
];
const REQUIRED = ['hips', 'head', ...['upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'foot'].flatMap((p) => [`${p}L`, `${p}R`])];

/** Splits a bone name into a plain lower-case name and a side. */
export function parseBoneName(raw) {
  let name = raw.replace(/^mixamorig\d*:?/i, '').replace(/^(def|org|bip\d*|character\d*|cc_base)[-_. ]/i, '');
  let side = '';
  const take = (re, s) => { if (!side && re.test(name)) { side = s; name = name.replace(re, ' '); } };
  take(/left/i, 'L'); take(/right/i, 'R');
  take(/(^|[._\s-])l(?=$|[._\s-])/i, 'L'); take(/(^|[._\s-])r(?=$|[._\s-])/i, 'R');
  take(/^L(?=[A-Z])/, 'L'); take(/^R(?=[A-Z])/, 'R');
  take(/(?<=[a-z0-9])L(?=_?\d*$)/, 'L'); take(/(?<=[a-z0-9])R(?=_?\d*$)/, 'R'); // "UpperArm.L" after three.js strips the dot
  name = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  return { name, side };
}

/** Finds the bones that matter. Throws a readable error when the skeleton is not a usable humanoid. */
export function findBones(root) {
  const bones = {}, all = [];
  root.traverse((o) => { if (o.isBone) all.push(o); });
  for (const bone of all) {
    const { name, side } = parseBoneName(bone.name);
    if (SKIP.test(name)) continue;
    if (!side) {
      if (!bones.hips && /hips?|pelvis/.test(name)) bones.hips = bone;
      else if (!bones.neck && /neck/.test(name)) bones.neck = bone;
      else if (!bones.head && /^head\b/.test(name)) bones.head = bone;
      continue;
    }
    for (const [part, re] of PARTS) {
      if (!re.test(name)) continue;
      bones[part + side] ??= bone;
      break;
    }
  }
  bones.neck ??= bones.head?.parent;
  const missing = REQUIRED.filter((k) => !bones[k]);
  if (missing.length) throw new Error(`Pilot skeleton lacks: ${missing.join(', ')} (bones: ${all.map((b) => b.name).join(', ')})`);
  // The spine is whatever connects the hips to the neck.
  bones.spine = [];
  for (let b = bones.neck.parent; b && b !== bones.hips && b.isBone; b = b.parent) bones.spine.unshift(b);
  return bones;
}

const m3 = new Matrix3(), m4 = new Matrix4();
const ax = new Vector3(), ay = new Vector3(), az = new Vector3();

/** Rotation whose X axis is `primary` and whose XY plane contains `secondary`. */
function frame(primary, secondary, out) {
  ax.copy(primary).normalize();
  az.crossVectors(ax, secondary);
  if (az.lengthSq() < 1e-8) az.crossVectors(ax, m3Fallback(ax));
  az.normalize();
  ay.crossVectors(az, ax);
  return out.setFromRotationMatrix(m4.makeBasis(ax, ay, az));
}
const fallback = new Vector3();
function m3Fallback(v) { return Math.abs(v.y) < 0.9 ? fallback.set(0, 1, 0) : fallback.set(1, 0, 0); }

const STATURE = 1.51; // head joint to ankle of a 1.8 m person

export class PilotRig {
  /** @param root loaded model in a standing T or A pose. It must not have a parent transform. */
  constructor(root) {
    this.root = root;
    this.bones = findBones(root);
    const b = this.bones;
    root.updateMatrixWorld(true);
    const at = (bone) => new Vector3().setFromMatrixPosition(bone.matrixWorld);

    // Work out which way the model faces from its joints, not from a naming or axis convention.
    const up = at(b.head).sub(at(b.hips)).normalize();
    const right = at(b.upperArmR).sub(at(b.upperArmL)).normalize();
    const front = new Vector3().crossVectors(up, right).normalize();
    this.scale = STATURE / Math.max(0.01, at(b.head).sub(at(b.footL).add(at(b.footR)).multiplyScalar(0.5)).dot(up));

    // Nodes in parent-first order. Transforms are tracked here, relative to the root, without touching the scene.
    this.nodes = [];
    const index = new Map();
    root.traverse((o) => {
      if (!o.isBone && !this.#leadsToBone(o)) return;
      index.set(o, this.nodes.length);
      this.nodes.push({
        object: o, parent: o === root ? -1 : index.get(o.parent), rest: o.quaternion.clone(),
        quat: new Quaternion(), pos: new Vector3(), scale: 1, drive: null,
      });
    });
    this.index = index;

    const restQuat = (bone) => {
      const q = new Quaternion();
      bone.matrixWorld.decompose(new Vector3(), q, new Vector3());
      return q;
    };
    /** Drives a bone: at rest `primary` pointed along the limb and `secondary` to a known side of it. */
    const drive = (bone, primary, secondary) => {
      const node = this.nodes[index.get(bone)];
      node.drive = { offset: frame(primary, secondary, new Quaternion()).invert().multiply(restQuat(bone)), want: new Quaternion() };
      return node.drive;
    };
    this.drives = {
      hips: drive(b.hips, up, front),
      spine: b.spine.map((s) => drive(s, up, front)),
      neck: b.neck !== b.head && b.neck !== b.hips ? drive(b.neck, up, front) : null,
      head: drive(b.head, up, front),
    };
    for (const s of ['L', 'R']) {
      const shoulder = at(b[`upperArm${s}`]), elbow = at(b[`foreArm${s}`]), wrist = at(b[`hand${s}`]);
      const hip = at(b[`thigh${s}`]), knee = at(b[`shin${s}`]), ankle = at(b[`foot${s}`]);
      const fore = wrist.clone().sub(elbow), shin = ankle.clone().sub(knee);
      this.drives[`upperArm${s}`] = drive(b[`upperArm${s}`], elbow.clone().sub(shoulder), front);
      this.drives[`foreArm${s}`] = drive(b[`foreArm${s}`], fore, front);
      this.drives[`hand${s}`] = drive(b[`hand${s}`], this.#fingerDirection(b[`hand${s}`], wrist) ?? fore, front);
      this.drives[`thigh${s}`] = drive(b[`thigh${s}`], knee.clone().sub(hip), front);
      this.drives[`shin${s}`] = drive(b[`shin${s}`], shin, front);
      const toe = b[`toe${s}`] ? at(b[`toe${s}`]).sub(ankle) : front.clone();
      toe.addScaledVector(up, -toe.dot(up));
      this.drives[`foot${s}`] = drive(b[`foot${s}`], toe.lengthSq() > 1e-6 ? toe : front, up);
      // Some rigs (IK-style exports) parent the foot to the root. Remember where it sits on the shin.
      this.#adopt(b[`foot${s}`], b[`shin${s}`]);
      this.#adopt(b[`hand${s}`], b[`foreArm${s}`]);
    }
    this.hipsNode = this.nodes[index.get(b.hips)];
    this.hipsTarget = new Vector3();
    this.up = up; this.front = front; this.right = right;
  }

  #leadsToBone(o) {
    let found = false;
    o.traverse((c) => { found ||= c.isBone === true; });
    return found;
  }

  #fingerDirection(hand, wrist) {
    let tip = null, far = 0;
    hand.traverse((o) => {
      if (o === hand || !o.isBone || /thumb/i.test(o.name)) return;
      const p = new Vector3().setFromMatrixPosition(o.matrixWorld).sub(wrist);
      if (p.length() > far) { far = p.length(); tip = p; }
    });
    return tip;
  }

  #adopt(bone, limb) {
    for (let p = bone.parent; p; p = p.parent) if (p === limb) return;
    const toLimb = limb.matrixWorld.clone().invert();
    this.nodes[this.index.get(bone)].adopted = {
      limb: this.index.get(limb), offset: new Vector3().setFromMatrixPosition(bone.matrixWorld).applyMatrix4(toLimb),
    };
  }

  /** Sets where a limb points (`primary`) and which way its front faces (`secondary`), in the pilot frame. */
  aim(drive, primary, secondary) {
    if (drive) frame(primary, secondary, drive.want).multiply(drive.offset);
  }

  /** Turns a limb from where it is aimed now towards a new aim, by a share `k` of the way. */
  blend(drive, primary, secondary, k) {
    if (!drive || !(k > 0)) return;
    frame(primary, secondary, this.#aimed).multiply(drive.offset);
    if (k >= 1) drive.want.copy(this.#aimed); else drive.want.slerp(this.#aimed, k);
  }
  /**
   * Points a limb exactly along `primary` by the shortest swing from where it is, then rolls it about itself towards
   * `secondary` by a share `k`. Unlike `blend` this never picks another way round while the aim moves.
   */
  steer(drive, primary, secondary, k) {
    const now = this.#q.copy(drive.offset).invert().premultiply(drive.want);
    ax.set(1, 0, 0).applyQuaternion(now);
    const swing = this.#aimed.setFromUnitVectors(ax, az.copy(primary).normalize());
    now.premultiply(swing);
    drive.want.copy(now.slerp(frame(primary, secondary, this.#aimed), k)).multiply(drive.offset);
  }
  /** Which way a limb is aimed now. */
  aimOf(drive, out) { return out.set(1, 0, 0).applyQuaternion(this.#q.copy(drive.offset).invert().premultiply(drive.want)); }
  #aimed = new Quaternion();

  /** Solves the skeleton and writes local transforms to the bones. */
  solve() {
    const q = this.#q, v = this.#v;
    for (const n of this.nodes) {
      const o = n.object, p = n.parent < 0 ? null : this.nodes[n.parent];
      if (!p) {
        n.quat.copy(o.quaternion); n.pos.copy(o.position); n.scale = o.scale.x;
        continue;
      }
      if (n === this.hipsNode) {
        o.position.copy(this.hipsTarget).sub(p.pos).divideScalar(p.scale).applyQuaternion(q.copy(p.quat).invert());
      } else if (n.adopted) {
        const limb = this.nodes[n.adopted.limb];
        v.copy(n.adopted.offset).multiplyScalar(limb.scale).applyQuaternion(limb.quat).add(limb.pos);
        o.position.copy(v).sub(p.pos).divideScalar(p.scale).applyQuaternion(q.copy(p.quat).invert());
      }
      if (n.drive) {
        n.quat.copy(n.drive.want);
        o.quaternion.copy(q.copy(p.quat).invert()).multiply(n.quat);
      } else n.quat.copy(p.quat).multiply(o.quaternion);
      n.scale = p.scale * o.scale.x;
      n.pos.copy(o.position).multiplyScalar(p.scale).applyQuaternion(p.quat).add(p.pos);
    }
  }
  #q = new Quaternion();
  #v = new Vector3();

  /** Joint position in the pilot frame after `solve()`. */
  joint(name) { return this.nodes[this.index.get(this.bones[name])].pos; }
}
