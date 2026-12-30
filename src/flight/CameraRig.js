/**
 * Chase and first-person camera.
 *
 * Jitter-free by construction: the camera is never a lagged *position* (which stutters at 80 m/s whenever frame
 * times vary). It sits at an exact offset from the interpolated pilot; only the offset's direction, distance and
 * roll are smoothed, with exponential filters that give the same motion at any frame rate.
 *
 * Walls: rays from the pilot to the camera and to the corners of its near plane set a hard limit on the arm, so rock is
 * never cut open. The same test on where pilot and camera will be over the next moments shortens the arm beforehand, at a
 * bounded speed, so it glides in instead of popping. Beside a wall the near plane moves closer, which nobody can see.
 * Moving obstacles never force a jump: one that only sweeps through the view is ignored, one that stays is eased around.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';

const DEG = Math.PI / 180;
const FOV_MIN = 62, FOV_MAX = 95;
const DISTANCE = 4.7, HEIGHT = 0.95;
const LOOK_YAW = 150 * DEG, LOOK_PITCH = 55 * DEG;
const FIRST_LOOK_YAW = 100 * DEG;
/** Eye position in the pilot's frame, inside the (hidden) helmet. */
const EYE = new Vector3(0, 0.17, -0.5);
const WALL_MARGIN = 0.35;
const MIN_DISTANCE = 0.3;
const PULL_SPEED = 13;                                     // m/s, how fast the arm shortens for a wall it saw coming
const URGENCY = 40;                                        // 1/s, for a wall seen late: a few even steps instead of one big one
const FORESIGHT = 0.4, SAMPLES = 10;                       // seconds ahead
const NEAR_TIGHT = 0.08;
const LENS_ROOM = 0.6;                                     // m around the lens that must be empty for the normal near plane
const BRIEF = 0.22;                                        // seconds a moving obstacle may cover the pilot
const ROOM_IN = 12, ROOM_OUT = 3;                          // how quickly looking around gives way to a wall, and recovers
const TRICK_ROOM = { backflip: 0.6, twist: 0.4 };          // m further back, so the whole body is seen turning
const NOD = 7 * DEG, TILT = 11 * DEG;                      // all that first person feels of a backflip and a twist
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class CameraRig {
  #getSettings; #collision = null;
  #yaw = 0; #pitch = 0; #roll = 0;
  #lead = 0; #leadUp = 0;
  #lookYaw = 0; #lookPitch = 0;
  #distance = DISTANCE; #stretch = 0; #clear = 1;
  #boost = 0;
  #trauma = 0; #time = 0;
  #dir = new Vector3(); #offset = new Vector3(); #aim = new Vector3(); #up = new Vector3(); #right = new Vector3();
  #near; #tight = false; #nearTight = NEAR_TIGHT; #turnRate = 0; #lastYaw = null; #room = 1; #roomGoal = 1;
  #corners = CORNERS.map(() => new Vector3()); #pivot = new Vector3(); #arm = new Vector3(); #tip = new Vector3();
  #covered = 0; #movers = new Float32Array(SAMPLES + 1);
  #ray = new Vector3(); #matrix = new Matrix4(); #quat = new Quaternion(); #spin = new Quaternion();

  constructor(camera, { getSettings }) {
    this.camera = camera;
    this.#near = camera.near;
    this.#getSettings = getSettings;
    /** @type {'chase'|'first'} */
    this.mode = 'chase';
    this.fov = FOV_MIN;
    this.stillness = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? { matches: false };
  }

  setCollision(collisionWorld) { this.#collision = collisionWorld; }

  toggle() {
    this.mode = this.mode === 'chase' ? 'first' : 'chase';
    this.#lookYaw = this.#lookPitch = 0;
  }

  /** Adds camera shake, 0..1. Repeated hits build up to a limit. */
  shake(amount) { this.#trauma = Math.min(1, this.#trauma + amount); }

  /** What the pilot is doing: null or { id, time, duration, dir }. The view stays steady; only the body turns. */
  setTrick(trick) {
    const at = trick ? clamp(trick.time / trick.duration, 0, 1) : 0;
    this.#trickRoom = trick ? (TRICK_ROOM[trick.id] ?? 0) * (1 - smoothstep(0.7, 1, at)) : 0;
    const hint = trick && !this.stillness.matches ? smoothstep(0, 0.3, at) * (1 - smoothstep(0.35, 1, at)) : 0;
    this.#nodGoal = trick?.id === 'backflip' ? NOD * hint : 0;
    this.#tiltGoal = trick?.id === 'twist' ? -TILT * hint * trick.dir : 0;
  }
  #trickRoom = 0; #back = 0; #nodGoal = 0; #nod = 0; #tiltGoal = 0; #tilt = 0;

  /** Jumps straight to the resting view, for starts and respawns. */
  snap(view) {
    this.#lastPos.copy(view.pos); this.#moving.set(0, 0, 0);
    this.#aimAngles(view);
    this.#yaw = this.#targetYaw; this.#pitch = this.#targetPitch;
    this.#roll = this.mode === 'first' ? view.roll * 0.72 : view.roll * 0.35;
    this.#lead = this.#leadUp = this.#lookYaw = this.#lookPitch = 0;
    this.#stretch = 0; this.#boost = 0; this.#clear = 1; this.#trauma = 0;
    this.#back = this.#nod = this.#tilt = 0;
    this.#turnRate = 0; this.#lastYaw = null; this.#room = 1; this.#covered = 0;
    this.fov = this.#targetFov(view);
    this.#place(view, Infinity);
  }

  update(dt, view, input) {
    // A crashed body reports no flying speed but still tumbles on, so its real movement is measured.
    if (dt > 0) this.#moving.subVectors(view.pos, this.#lastPos).divideScalar(dt);
    this.#lastPos.copy(view.pos);
    this.#aimAngles(view);
    const first = this.mode === 'first';

    // Follow direction: quick enough to keep the path centred, slow enough to see the pilot swing into a turn.
    this.#yaw += wrap(this.#targetYaw - this.#yaw) * ease(6.5, dt);
    this.#pitch += (this.#targetPitch - this.#pitch) * ease(6, dt);
    const bank = this.#adrift ? 0 : view.roll;
    this.#roll += (bank * (first ? 0.72 : 0.35) - this.#roll) * ease(first ? 14 : 5, dt);

    // Look ahead into the turn, driven by the bank so it matches what the glider is really doing.
    this.#lead += (bank * 0.16 - this.#lead) * ease(3.5, dt);
    this.#leadUp += ((this.#adrift ? 0 : view.pitch - this.#pitch) * 0.35 - this.#leadUp) * ease(4, dt);

    // Right stick: returns to centre by itself, a little slower than it moves out.
    const lx = input?.lookX ?? 0, ly = input?.lookY ?? 0;
    this.#lookRate = Math.hypot(lx, ly) > 0.01 ? 9 : 6;
    this.#lookYawGoal = -lx * (first ? FIRST_LOOK_YAW : LOOK_YAW); this.#lookPitchGoal = ly * LOOK_PITCH;
    this.#lookYaw += (this.#lookYawGoal - this.#lookYaw) * ease(this.#lookRate, dt);
    this.#lookPitch += (this.#lookPitchGoal - this.#lookPitch) * ease(this.#lookRate, dt);

    if (dt > 0) {
      const turn = this.#lastYaw === null ? 0 : wrap(this.#targetYaw - this.#lastYaw) / dt;
      this.#turnRate += (clamp(turn, -4, 4) - this.#turnRate) * ease(10, dt);
      this.#lastYaw = this.#targetYaw;
    }

    this.#boost += ((view.boosting ? 1 : 0) - this.#boost) * ease(view.boosting ? 7 : 2.5, dt);
    // Boost pulls away from the camera for a moment.
    this.#stretch += (this.#boost * 1.5 + smoothstep(30, 90, view.speed) * 0.5 - this.#stretch) * ease(4, dt);
    // Not while looking around: a longer arm sweeping past rock has further to jump in.
    const watching = 1 - Math.min(1, Math.hypot(this.#lookYaw, this.#lookPitch) * 1.5);
    this.#back += (this.#trickRoom * watching - this.#back) * ease(4, dt);
    this.#nod += (this.#nodGoal - this.#nod) * ease(12, dt);
    this.#tilt += (this.#tiltGoal - this.#tilt) * ease(12, dt);
    this.fov += (this.#targetFov(view) - this.fov) * ease(4, dt);

    this.#trauma = Math.max(0, this.#trauma - 1.5 * dt);
    this.#time += dt;
    this.#place(view, dt);
  }

  #lastPos = new Vector3(); #moving = new Vector3();       // m, m/s
  #adrift = false;
  #targetYaw = 0;
  #targetPitch = 0;
  #lookRate = 6;
  #lookYawGoal = 0;
  #lookPitchGoal = 0;

  /** Half way between where the nose points and where the glider is going. */
  #aimAngles(view) {
    const { vel } = view;
    // After a crash the body stops dead and tumbles. The camera keeps its bearing and watches, instead of tumbling too.
    this.#adrift = view.speed < 0.5;
    if (this.#adrift) {
      this.#targetYaw = this.#yaw; this.#targetPitch = clamp(this.#pitch, -0.9, 0.3);
      return;
    }
    const horizontal = Math.hypot(vel.x, vel.z);
    let yaw = view.yaw, pitch = view.pitch;
    if (this.mode !== 'first' && horizontal + Math.abs(vel.y) > 4) {
      // Heading means little in a near-vertical fall, so trust the nose there.
      const trust = 0.5 * smoothstep(2, 10, horizontal);
      yaw += wrap(Math.atan2(-vel.x, -vel.z) - yaw) * trust;
      pitch = lerp(pitch, Math.atan2(vel.y, horizontal), 0.5);
    }
    this.#targetYaw = yaw; this.#targetPitch = pitch;
  }

  #targetFov(view) {
    const speed = smoothstep(26, 98, view.speed);
    return Math.min(FOV_MAX, lerp(FOV_MIN, 90, speed) + this.#boost * 7);
  }

  #place(view, dt) {
    const { camera } = this;
    const first = this.mode === 'first';
    const lookYaw = this.#lookYaw, lookPitch = this.#lookPitch;

    if (first) {
      camera.position.copy(EYE).applyQuaternion(view.quat).add(view.pos);
      this.#direction(view.yaw + this.#lead * 0.4 + lookYaw, clamp(view.pitch + lookPitch + this.#nod, -1.5, 1.5), this.#aim);
      this.#orient(this.#aim, this.#roll + this.#tilt);
    } else {
      // The view widens with speed, so move in to keep the pilot a similar size on screen.
      const zoom = Math.tan(FOV_MIN * DEG / 2) / Math.tan(this.fov * DEG / 2);
      const distance = (DISTANCE + this.#stretch + this.#back) * lerp(1, zoom, 0.85);
      // Rolled, the view turns "into the turn" partly into "down the screen"; sit lower to keep the pilot central.
      const lean = Math.min(1, Math.abs(this.#roll) / 0.38);
      const height = HEIGHT * lerp(1, zoom, 0.6) * (1 - 0.5 * lean);
      // Where looking around would press the camera against a wall, it stays nearer the path just flown, which is open.
      if (this.#collision) {
        this.#armAt(this.#yaw + lookYaw, this.#pitch, lookPitch, distance, height, this.#arm);
        const looking = Math.hypot(lookYaw, lookPitch) > 0.02;
        const room = this.#roomGoal = looking ? smoothstep(1, 3, this.#reach(view.pos, this.#arm) * this.#arm.length()) : 1;
        this.#room += (room - this.#room) * ease(room < this.#room ? ROOM_IN : ROOM_OUT, dt);
      }
      const yaw = this.#yaw + lookYaw * this.#room, tilt = lookPitch * this.#room;
      const pitch = this.#armAt(yaw, this.#pitch, tilt, distance, height, this.#offset);
      // Aim past the pilot, into the turn. Looking around pivots about the pilot instead.
      const free = 1 - Math.min(1, Math.hypot(lookYaw, lookPitch) * this.#room * 1.5);
      this.#direction(yaw + this.#lead * free, pitch + (this.#leadUp - 0.015) * free, this.#aim);
      this.#orient(this.#aim, this.#roll * (0.4 + 0.6 * free));
      if (this.#collision) this.#avoidWalls(view, dt, distance, height); else this.#tight = false;
      camera.position.copy(view.pos).add(this.#offset);
    }

    this.#applyShake(view);
    const near = !first && this.#tight ? Math.min(this.#nearTight, this.#near) : this.#near;
    if (Math.abs(camera.fov - this.fov) > 0.01 || camera.near !== near) {
      camera.fov = this.fov;
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  /** Pilot-to-camera vector for a view direction. Returns the pitch it settled on. */
  #armAt(yaw, pitch, lookPitch, distance, height, out) {
    // A steep dive keeps some view of the horizon; looking straight along the fall is disorienting.
    const tilt = clamp(pitch * 0.88 + lookPitch, -1.35, 1.35);
    this.#direction(yaw, tilt, this.#dir);
    this.#right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    this.#up.crossVectors(this.#right, this.#dir).normalize();
    out.copy(this.#dir).multiplyScalar(-distance).addScaledVector(this.#up, height);
    return tilt;
  }

  #direction(yaw, pitch, out) {
    const c = Math.cos(pitch);
    return out.set(-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c);
  }

  #orient(dir, roll) {
    const { camera } = this;
    this.#up.set(0, 1, 0);
    this.#ray.set(0, 0, 0);
    this.#matrix.lookAt(this.#ray, dir, this.#up);
    camera.quaternion.setFromRotationMatrix(this.#matrix);
    this.#quat.setFromAxisAngle(this.#spinAxis, roll);
    camera.quaternion.multiply(this.#quat);
  }

  #spinAxis = new Vector3(0, 0, 1);

  /** Distance to a surface between two points as a fraction of the way, or 1 when open. Movers count only if `time` is given. */
  #open(from, x, y, z, time) {
    this.#ray.set(x - from.x, y - from.y, z - from.z);
    const length = this.#ray.length();
    if (length < 1e-4) return 1;
    const hit = this.#collision.raycast(from, this.#ray.divideScalar(length), length, time);
    return hit === null || hit === undefined ? 1 : hit / length;
  }

  /** How much of an arm is free, by a single ray, keeping a margin to the wall. */
  #reach(pivot, arm, time) {
    const full = arm.length(), k = 1 + WALL_MARGIN / full;
    const open = this.#open(pivot, pivot.x + arm.x * k, pivot.y + arm.y * k, pivot.z + arm.z * k, time);
    return open === 1 ? 1 : clamp((open * full * k - WALL_MARGIN) / full, MIN_DISTANCE / full, 1);
  }

  /** True if the lens fits at `k` of the arm: nothing between its near plane and the pilot. */
  #lensFits(pivot, arm, k) {
    const tip = this.#tip.copy(pivot).addScaledVector(arm, k);
    for (const c of this.#corners) {
      const x = tip.x + c.x, y = tip.y + c.y, z = tip.z + c.z;
      if (this.#open(tip, x, y, z) < 1 || this.#open(pivot, x, y, z) < 1) return false;
    }
    return true;
  }

  /** Near-plane corners relative to the camera, a little oversized to leave room for shake. */
  #setCorners(near) {
    const { camera } = this, h = near * Math.tan(this.fov * DEG / 2) * 1.25;
    for (let i = 0; i < 4; i++) this.#corners[i].set(CORNERS[i][0] * h * camera.aspect, CORNERS[i][1] * h, -near * 1.1).applyQuaternion(camera.quaternion);
  }

  /** The free part of the arm at a moment ahead, or -1 if the pilot will have hit something by then. */
  #ahead(view, t, distance, height) {
    const vel = this.#adrift ? this.#moving : view.vel, w = this.#turnRate, bend = 0.5 * w * t * t;
    // The pilot carries on round the present turn; the view follows with the same filters as in update().
    this.#pivot.set(view.pos.x + vel.x * t + vel.z * bend, view.pos.y + vel.y * t, view.pos.z + vel.z * t - vel.x * bend);
    if (this.#open(view.pos, this.#pivot.x, this.#pivot.y, this.#pivot.z) < 1) return -1;
    const settle = Math.exp(-this.#lookRate * t);
    const room = lerp(this.#roomGoal, this.#room, Math.exp(-(this.#roomGoal < this.#room ? ROOM_IN : ROOM_OUT) * t));
    const yaw = this.#yaw + w * t + lerp(this.#lookYawGoal, this.#lookYaw, settle) * room;
    this.#armAt(yaw, this.#pitch, lerp(this.#lookPitchGoal, this.#lookPitch, settle) * room, distance, height, this.#arm);
    return this.#reach(this.#pivot, this.#arm);
  }

  /** Notes how much of the arm moving obstacles leave free at sample `i`, or 1 if rock is in the way before them. */
  #seeMovers(i, pivot, arm, still) {
    const { movers, time } = this.#collision;
    const free = movers?.length && time !== undefined ? this.#reach(pivot, arm, time + FORESIGHT * i / SAMPLES) : 1;
    this.#movers[i] = free < still - 1e-4 ? free : 1;
  }

  /** Limits the arm for moving obstacles that will cover the pilot for longer than a flicker. */
  #easeRoundMovers(soon, count, dt, full) {
    const free = this.#movers, step = FORESIGHT / SAMPLES;
    this.#covered = free[0] < 1 ? this.#covered + dt : 0;
    for (let i = 0; i < count; i++) {
      if (free[i] === 1) continue;
      const first = i;
      while (i < count && free[i] < 1) i++;
      if ((i - first) * step + (first ? 0 : this.#covered) < BRIEF) continue;
      for (let k = first; k < i; k++) soon = Math.min(soon, free[k] + PULL_SPEED * k * step / full);
    }
    return soon;
  }

  #avoidWalls(view, dt, distance, height) {
    const full = this.#offset.length(), least = MIN_DISTANCE / full;
    const limit = this.#reach(view.pos, this.#offset);
    let soon = 1;
    if (Number.isFinite(dt)) {
      this.#seeMovers(0, view.pos, this.#offset, limit);
      let count = 1;
      for (let i = 1, before = limit; i <= SAMPLES; i++) {
        let t = FORESIGHT * i / SAMPLES, free = this.#ahead(view, t, distance, height);
        if (free < 0) break; // about to hit something: no future to plan for
        this.#seeMovers(i, this.#pivot, this.#arm, free); count++;
        if (free < 1 && before === 1) {
          // Find when the wall first gets in the way, so the answer changes smoothly from frame to frame.
          const at = free;
          for (let lo = t - FORESIGHT / SAMPLES, hi = t, n = 0; n < 4; n++) {
            const mid = (lo + hi) / 2, there = this.#ahead(view, mid, distance, height);
            if (there >= 0 && there < 1) { hi = mid; soon = Math.min(soon, there + (PULL_SPEED * mid) / full); } else lo = mid;
          }
          free = at;
        }
        if (free < 1) soon = Math.min(soon, free + (PULL_SPEED * t) / full);
        before = free;
      }
      soon = this.#easeRoundMovers(soon, count, dt, full);
    }
    let clear = this.#clear;
    if (soon < clear) clear = Math.max(soon, clear - clamp((clear - soon) * ease(URGENCY, dt), 1.3 * PULL_SPEED * dt / full, 1.75 * PULL_SPEED * dt / full));
    else clear += (soon - clear) * ease(3, dt);
    clear = Math.min(clear, limit);

    // The lens itself needs room too. A nearer near plane usually gives it; if not, move in.
    this.#setCorners(this.#near);
    // An icicle tip can slip between the corner rays, so anything this close to the lens counts too.
    const lens = this.#tip.copy(view.pos).addScaledVector(this.#offset, clear);
    this.#tight = this.#collision.distance?.(lens, LENS_ROOM) < LENS_ROOM || !this.#lensFits(view.pos, this.#offset, clear);
    if (this.#tight) {
      this.#setCorners(NEAR_TIGHT);
      for (let i = 0; i < 60 && clear > least && !this.#lensFits(view.pos, this.#offset, clear); i++) clear = Math.max(least, clear * 0.97);
    }
    this.#clear = clear;
    this.#offset.multiplyScalar(clear);
    // A thin tip can still pass between the corner rays. Draw from closer up for those frames rather than cut it open.
    if (this.#tight) this.#nearTight = clamp((this.#collision.distance?.(lens.copy(view.pos).add(this.#offset), 0.3) ?? 0.3) / 2.6, 0.02, NEAR_TIGHT);
  }

  #applyShake(view) {
    const setting = Number(this.#getSettings().cameraShake ?? 1);
    if (!(setting > 0)) return;
    // A steady buffet at speed and under boost, plus the decaying kick from shake().
    const buffet = smoothstep(52, 95, view.speed) * 0.3 + this.#boost * 0.12 + (view.stalled ? 0.14 : 0);
    const kick = this.#trauma * this.#trauma;
    const amount = Math.min(1, kick + buffet * buffet) * setting;
    if (amount < 1e-4) return;
    const t = this.#time;
    const wave = (a, b, c) => Math.sin(t * a + c) * 0.6 + Math.sin(t * b + c * 2.3) * 0.4;
    this.#spin.set(wave(47, 71, 0.4) * 0.018 * amount, wave(41, 67, 2.1) * 0.018 * amount, wave(37, 59, 4.2) * 0.03 * amount, 1).normalize();
    this.camera.quaternion.multiply(this.#spin);
    // Only a real impact moves the camera; at speed that would look like stutter.
    if (kick > 0.001) {
      this.#ray.set(wave(43, 61, 1.3), wave(39, 73, 3.7), 0).multiplyScalar(0.09 * kick * setting * this.#clear).applyQuaternion(this.camera.quaternion);
      this.camera.position.add(this.#ray);
    }
  }
}
