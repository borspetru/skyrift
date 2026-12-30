/**
 * How fast a body really turns in the air. A flier cannot push off anything, so apart from the air pushing at the start
 * and the end, angular momentum stays the same: pulling the limbs in makes the spin fast, stretching out makes it slow,
 * and swinging a limb one way turns the rest of the body the other way. The turn is worked out here from the pose at
 * every moment and from how heavy the parts of a person are, not drawn by hand.
 */
import { Vector3 } from 'three';

/** Share of body weight and centre of mass along the limb, after Winter, Biomechanics and Motor Control of Human Movement. */
const LIMBS = [
  ['upperArm', 'foreArm', 0.028, 0.436], ['foreArm', 'hand', 0.022, 0.55],          // forearm with hand
  ['thigh', 'shin', 0.1, 0.433], ['shin', 'foot', 0.061, 0.55],                     // shin with foot and boot
];
const TRUNK = 0.52, HEAD = 0.1;                                                     // trunk with parachute, head with helmet
const ROD = 1 / (2 * Math.sqrt(3));                                                 // two halves this far from the middle turn like a rod
const STEPS = 96;

/** Each part is stood in for by two weights with the same centre and the same resistance to turning. */
function weigh(rig, out) {
  let n = 0;
  const put = (mass, a, b, t) => { const p = out[n++] ??= { m: 0, p: new Vector3() }; p.m = mass; p.p.lerpVectors(a, b, t); };
  for (const side of ['L', 'R']) {
    for (const [from, to, mass, centre] of LIMBS) {
      const a = rig.joint(from + side), b = rig.joint(to + side);
      put(mass / 2, a, b, centre - ROD); put(mass / 2, a, b, centre + ROD);
    }
    // Four corners of the trunk, about as far out as its flesh turns.
    const shoulder = rig.joint(`upperArm${side}`), hip = rig.joint(`thigh${side}`);
    put(TRUNK / 4, shoulder, rig.joint('neck'), 0.35); put(TRUNK / 4, hip, rig.joint('hips'), 0);
  }
  put(HEAD, rig.joint('neck'), rig.joint('head'), 1.6);
  return out;
}

export class SpinCurve {
  /**
   * @param rig      PilotRig, left in an arbitrary pose
   * @param pose     (u) => poses and solves the rig for the moment u, 0..1
   * @param axis     unit vector the body turns about, through its centre of mass
   * @param push     (u) => 0..1, how much of the full momentum the air has given at that moment
   * @param duration seconds
   */
  constructor({ rig, pose, axis, push, duration }) {
    this.axis = axis; this.duration = duration;
    const n = this.steps = STEPS, h = duration / n;
    const array = () => new Float64Array(n + 1);
    this.angle = array(); this.rate = array();
    this.inertia = array(); this.momentum = array(); this.inner = array();      // per kg of body
    this.centre = Array.from({ length: n + 1 }, () => new Vector3());
    let total = 0;
    const frames = this.centre.map((centre, i) => {
      pose(i / n); rig.solve();
      const parts = weigh(rig, []);
      total = parts.reduce((m, w) => m + w.m, 0);
      for (const w of parts) centre.addScaledVector(w.p, w.m / total);
      for (const w of parts) w.p.sub(centre);
      return parts;
    });
    const arm = new Vector3(), speed = new Vector3();
    for (let i = 0; i <= n; i++) {
      const a = frames[Math.max(0, i - 1)], b = frames[Math.min(n, i + 1)], dt = (Math.min(n, i + 1) - Math.max(0, i - 1)) * h;
      let inertia = 0, inner = 0;
      frames[i].forEach((w, j) => {
        inertia += w.m * arm.crossVectors(axis, w.p).lengthSq();
        inner += w.m * arm.crossVectors(w.p, speed.subVectors(b[j].p, a[j].p).divideScalar(dt)).dot(axis);
      });
      this.inertia[i] = inertia / total; this.inner[i] = inner / total;
    }
    // The one unknown is how hard the flier pushes: just enough for exactly one turn.
    let free = 0, held = 0;
    for (let i = 0; i <= n; i++) {
      const share = (i % n ? 1 : 0.5) * h / this.inertia[i];
      free += push(i / n) * share; held += this.inner[i] * share;
    }
    const full = this.full = (2 * Math.PI + held) / free;
    for (let i = 0; i <= n; i++) {
      this.momentum[i] = full * push(i / n);
      this.rate[i] = (this.momentum[i] - this.inner[i]) / this.inertia[i];
      if (i) this.angle[i] = this.angle[i - 1] + (this.rate[i] + this.rate[i - 1]) * h / 2;
    }
    this.angle[n] = 2 * Math.PI;
  }

  /** Fills `out` with { angle, rate, centre } at `time` seconds. */
  sample(time, out) {
    const n = this.steps, h = this.duration / n, x = Math.min(n, Math.max(0, time / h)), i = Math.min(n - 1, Math.floor(x)), t = x - i;
    const a = this.angle[i], b = this.angle[i + 1], va = this.rate[i] * h, vb = this.rate[i + 1] * h;
    // Smooth through angles and speeds, so slow motion shows no steps.
    out.angle = a + t * (va + t * (3 * (b - a) - 2 * va - vb + t * (2 * (a - b) + va + vb)));
    out.rate = this.rate[i] + (this.rate[i + 1] - this.rate[i]) * t;
    out.centre.lerpVectors(this.centre[i], this.centre[i + 1], t);
    return out;
  }
}
