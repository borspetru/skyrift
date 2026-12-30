import { Euler, Quaternion, Vector3 } from 'three';
import { styleOf } from '../save/SaveStore.js';
import { TRICKS } from '../modes/Tricks.js';

const DELAY = 0.12;        // seconds friends are drawn in the past, so that there is nearly always a next pose to move towards
const MAX_GUESS = 0.25;    // seconds of flying straight on when poses are late
const GONE = 3;            // seconds without poses before a friend is no longer drawn
const KEEP = 40;           // poses
const LINE_UP = 2.8;       // metres between pilots at the start, where all of them are really in the same place
const SPREAD_OUT = 4;      // seconds after GO until everybody is drawn exactly where they are
const TOO_CLOSE = 2.4;     // metres from the camera: a body there would fill the screen
const SHADOWS = 60;        // metres: further away friends throw no shadow
const JUMP = 130;          // m/s: faster than anybody flies, so it was a respawn
const right = new Vector3(), euler = new Euler(0, 0, 0, 'YXZ');

const slot = () => ({ t: 0, pos: new Vector3(), vel: new Vector3(), quat: new Quaternion(), steerX: 0, steerY: 0, tuck: 0, crashed: false, boosting: false, stalled: false, trick: null, trickTime: 0, trickDir: 1 });

/** The flight of one friend, rebuilt from the poses that arrived. */
export class Track {
  constructor() { this.slots = Array.from({ length: KEEP }, slot); this.reset(); }

  reset() {
    this.count = 0; this.head = -1; this.offset = this.best = Infinity; this.heard = -Infinity; this.heardFirst = null;
    this.finished = false; this.ring = 0; this.gap = 0; this.score = 0;
  }

  at(back) { return this.slots[(this.head - back + KEEP) % KEEP]; }

  push(p, now) {
    if (this.count && p.t <= this.at(0).t) return; // poses may overtake each other; an old one is worth nothing
    this.head = (this.head + 1) % KEEP; this.count = Math.min(KEEP, this.count + 1);
    const s = this.slots[this.head];
    s.t = p.t; s.pos.fromArray(p.pos); s.vel.fromArray(p.vel); s.quat.fromArray(p.quat);
    for (const k of ['steerX', 'steerY', 'tuck', 'crashed', 'boosting', 'stalled', 'trick', 'trickTime', 'trickDir']) s[k] = p[k];
    this.ring = p.ring; this.gap = p.gap; this.score = p.score; this.finished = p.finished; this.heard = now;
    // The two clocks differ by a fixed amount plus the way here. The quickest pose shows it best; drifting up slowly forgets old luck.
    const offset = now - p.t;
    this.heardFirst ??= now;
    this.best = Math.min(offset, this.best + 0.0004);
    // Early on the best is still being found out: take it as it comes. Later only creep towards it, or friends would jerk.
    this.offset = this.offset === Infinity || this.heardFirst > now - 0.5 ? this.best : this.offset + Math.max(-0.002, Math.min(0.002, this.best - this.offset));
  }

  /** Writes the flight at `now` into a FlightState-like `out`. False when there is nothing (any more) to show. */
  sample(now, out) {
    if (!this.count || now - this.heard > GONE) return false;
    const t = now - this.offset - DELAY;
    let i = 0;
    while (i < this.count - 1 && this.at(i).t > t) i++;
    const a = this.at(i), b = i > 0 ? this.at(i - 1) : null;
    let from = a, k = 0;
    if (b && t >= a.t) {
      const span = b.t - a.t;
      k = Math.min(1, (t - a.t) / span);
      if (a.pos.distanceTo(b.pos) > JUMP * span + 2) { from = k < 0.5 ? a : b; k = 0; out.pos.copy(from.pos); } else {
        out.pos.lerpVectors(a.pos, b.pos, k);
      }
    } else out.pos.copy(a.pos).addScaledVector(a.vel, a.crashed ? 0 : Math.min(MAX_GUESS, Math.max(0, t - a.t)));
    if (k > 0) { out.vel.lerpVectors(a.vel, b.vel, k); out.quat.slerpQuaternions(a.quat, b.quat, k); } else { out.vel.copy(from.vel); out.quat.copy(from.quat); }
    const to = k > 0 ? b : from, mix = (n) => from[n] + (to[n] - from[n]) * k, near = k > 0.5 ? to : from;
    out.steerX = mix('steerX'); out.steerY = mix('steerY'); out.tuck = mix('tuck');
    out.crashed = near.crashed; out.boosting = near.boosting; out.stalled = near.stalled;
    out.speed = out.vel.length();
    euler.setFromQuaternion(out.quat);
    out.yaw = euler.y; out.pitch = euler.x; out.roll = euler.z;
    // Tricks run on their own clock, which is exact between two poses as well.
    const trick = from.trick ? from : to.trick ? to : null;
    out.trick = trick?.trick ?? null; out.trickDir = trick?.trickDir ?? 1;
    out.trickTime = trick ? Math.max(0, trick.trickTime + (t - trick.t)) : 0;
    if (out.trick && out.trickTime > TRICKS[out.trick].duration) out.trick = null;
    return true;
  }
}

const makeView = () => ({ pos: new Vector3(), vel: new Vector3(), quat: new Quaternion(), yaw: 0, pitch: 0, roll: 0, speed: 0, boost: 0, boosting: false, tuck: 0, stalled: false, steerX: 0, steerY: 0, crashed: false, trick: null, trickTime: 0, trickDir: 1 });

/** Draws the friends in the room. Bodies are kept and used again, so a new round costs nothing. */
export class Remotes {
  /** @param {{scene, create:() => import('../flight/Pilot.js').Pilot, now?:() => number}} o */
  constructor({ scene, create, now = () => performance.now() / 1000 }) {
    Object.assign(this, { scene, create, now });
    this.bodies = [];   // { pilot, used }
    this.list = [];     // one entry per friend; Hud.updateRivals reads it
    this.trick = { id: null, time: 0, duration: 0, dir: 1 };
  }

  /** Makes the list fit the room. Call when somebody comes or goes, and before a course loads, so that their shaders are prepared. */
  setPlayers(players, me) {
    this.me = me;
    for (const f of [...this.list]) if (!players.some((p) => p.id === f.id)) this.#free(f);
    for (const p of players) {
      let f = this.list.find((o) => o.id === p.id);
      if (!f) {
        const body = this.bodies.find((b) => !b.used) ?? this.#body();
        body.used = true;
        f = { id: p.id, body, track: new Track(), view: makeView(), seen: false, shown: false, look: '' };
        this.list.push(f);
      }
      f.name = p.name; f.phase = p.phase; f.result = p.result;
      const style = styleOf(p.suit, p.trail);
      f.color = style.suit;
      if (f.look !== p.suit + p.trail) { f.look = p.suit + p.trail; f.body.pilot.setStyle(style); }
    }
  }

  #body() {
    const body = { pilot: this.create(), used: false };
    body.pilot.object3D.visible = false;
    this.scene.add(body.pilot.object3D);
    this.bodies.push(body);
    return body;
  }

  #free(f) {
    this.list.splice(this.list.indexOf(f), 1);
    f.body.used = false; f.body.pilot.object3D.visible = false;
    f.body.pilot.setCrashed(false); f.body.pilot.setTrick(null);
  }

  /** A new round. */
  reset() { for (const f of this.list) { f.track.reset(); f.seen = f.shown = false; f.body.pilot.object3D.visible = false; } }

  receive(pose) { this.list.find((f) => f.id === pose.id)?.track.push(pose, this.now()); }

  hide() { for (const f of this.list) { f.shown = false; f.body.pilot.object3D.visible = false; } }

  /** @param {number} dt seconds  @param {number} t run time (negative in the countdown)  @param {import('three').Camera} camera */
  update(dt, t, camera, now = this.now()) {
    const apart = LINE_UP * Math.max(0, 1 - Math.max(0, t) / SPREAD_OUT) ** 2;
    for (const f of this.list) {
      const { view: v, track, body: { pilot } } = f;
      const here = track.sample(now, v);
      if (here && apart > 0.01) v.pos.addScaledVector(right.set(1, 0, 0).applyAxisAngle(UP, v.yaw), apart * side(f.id, this.me));
      f.shown = here;
      const far = v.pos.distanceTo(camera.position);
      pilot.object3D.visible = here && far > TOO_CLOSE;
      pilot.setShadow(far < SHADOWS);
      if (!here) { f.seen = false; continue; }
      if (!f.seen) { f.seen = true; pilot.resetTrails(); }
      pilot.setCrashed(v.crashed);
      const { trick } = this;
      trick.id = v.trick; trick.time = v.trickTime; trick.dir = v.trickDir; trick.duration = v.trick ? TRICKS[v.trick].duration : 0;
      pilot.setTrick(v.trick ? trick : null);
      pilot.update(dt, v);
    }
  }
}

const UP = new Vector3(0, 1, 0);
/** Which place beside this player: lower numbers to the left, higher ones to the right, the same on every PC. */
const side = (id, me) => id - (me ?? 0);
