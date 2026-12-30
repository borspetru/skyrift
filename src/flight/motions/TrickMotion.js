/**
 * Plays tricks on the pilot: turns the body about its centre of mass and lays the trick's pose over the flying pose.
 * At its first and last moment a trick is exactly the flying pose. Cut short (a crash), the turn and the pose run out
 * smoothly from wherever they are, at the same speed at any frame rate.
 */
import { Quaternion, Vector3 } from 'three';
import { SpinCurve } from './spin.js';
import { backflip } from './backflip.js';
import { twist } from './twist.js';

export const MOTIONS = { backflip, twist };
const NOMINAL = { backflip: 1.15, twist: 0.8 }; // seconds; another duration stretches the same movement
const TAU = Math.PI * 2;
const LET_GO = 9; // 1/s, how quickly a trick that was cut short runs out
const NO_RETURN = 1.2; // rad; turned further than this, a cut trick goes on round instead of back

export class TrickMotion {
  /** @param rest poses the rig in the plain flying pose, without solving it */
  constructor(rig, rest) {
    this.rig = rig;
    this.curves = {};
    for (const [id, motion] of Object.entries(MOTIONS)) {
      this.curves[id] = new SpinCurve({
        rig, axis: motion.axis, push: motion.push, duration: NOMINAL[id],
        pose: (u) => { rest(); motion.pose(rig, u, 1, motion.weight(u)); },
      });
    }
    this.now = { angle: 0, rate: 0, centre: new Vector3() };
    this.lastRate = 0;
    /** For the limbs and the fabric: how fast and how suddenly the body turns (rad/s, rad/s2). */
    this.rate = 0; this.accel = 0;
    /** 0..1, wings folded away; -1..1, air on the back .. on the belly, compared with plain flight. */
    this.gather = 0; this.air = 0;
    this.offset = new Vector3(); this.turn = new Quaternion();
    this.reset();
  }

  /** Back to plain flying at once: a new start somewhere else. */
  reset() {
    this.id = null; this.u = 0; this.dir = 1; this.stretch = 1;
    this.live = false; this.wanted = null;
    this.angle = 0; this.rest = 0; this.restRate = 0; this.fade = 0; this.fadeRate = 0;
    this.rate = this.accel = this.lastRate = 0; this.gather = this.air = 0;
    this.offset.set(0, 0, 0); this.turn.identity();
  }

  /** True while the body is anywhere but in its flying pose. */
  get active() { return this.id !== null; }

  /** @param trick null or { id, time, duration, dir }; the object may be reused by the caller */
  set(trick) {
    if (!trick || !MOTIONS[trick.id]) { this.wanted = null; return; }
    const w = this.next ??= {};
    w.id = trick.id; w.time = trick.time; w.duration = trick.duration; w.dir = trick.id === 'twist' && trick.dir < 0 ? -1 : 1;
    this.wanted = w;
  }

  update(dt) {
    const w = this.wanted;
    if (w) {
      this.id = w.id; this.dir = w.dir; this.live = true;
      this.u = Math.min(1, Math.max(0, w.time / w.duration));
      this.stretch = NOMINAL[w.id] / w.duration;
      this.curves[w.id].sample(this.u * NOMINAL[w.id], this.now);
      this.angle = this.now.angle; this.rate = this.now.rate * this.stretch;
      this.fade = 1; this.fadeRate = 0;
    } else if (this.id) {
      if (this.live) { // just ended, or cut short
        this.live = false;
        this.rest = this.angle > NO_RETURN ? this.angle - TAU : this.angle;
        this.restRate = this.rate;
      }
      // Critically damped, solved exactly, so the frame rate does not matter.
      const e = Math.exp(-LET_GO * dt), a = this.restRate + LET_GO * this.rest, b = this.fadeRate + LET_GO * this.fade;
      this.rest = (this.rest + a * dt) * e; this.restRate = this.rate = a * e - LET_GO * this.rest;
      this.fade = (this.fade + b * dt) * e; this.fadeRate = b * e - LET_GO * this.fade;
      this.angle = this.rest;
      // The limbs carry on with what they were doing while it fades, ever slower, instead of freezing.
      this.u = Math.min(1, this.u + this.fade * dt * this.stretch / NOMINAL[this.id]);
      this.curves[this.id].sample(this.u * NOMINAL[this.id], this.now);
      if (this.fade < 0.002 && Math.abs(this.rest) < 0.002 || this.u >= 1 && Math.abs(this.rest) < 1e-3) { this.reset(); return; }
    } else return;

    if (dt > 0) { this.accel = (this.rate - this.lastRate) / dt; this.lastRate = this.rate; }
    const motion = MOTIONS[this.id];
    this.gather = motion.gather(this.u) * this.fade;
    this.air = this.id === 'backflip' ? Math.sin(this.angle) * motion.weight(this.u) * this.fade : 0;
    this.turn.setFromAxisAngle(motion.axis, this.angle * this.dir);
    // About the centre of mass, wherever the limbs have moved it; that point keeps to the flight path.
    _home.copy(this.curves[this.id].centre[0]); _home.x *= this.dir;
    _c.copy(this.now.centre); _c.x *= this.dir;
    _c.lerpVectors(_home, _c, this.fade);
    this.offset.copy(_home).sub(_c.applyQuaternion(this.turn));
  }

  /** Lays the trick over the flying pose the rig was just given. */
  pose() {
    if (!this.id) return;
    const motion = MOTIONS[this.id];
    motion.pose(this.rig, this.u, this.dir, motion.weight(this.u) * this.fade);
  }
}
const _c = new Vector3(), _home = new Vector3();
