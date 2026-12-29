/**
 * SKYRIFT flight model: an engineless, momentum-based glider. Pure maths, deterministic, runs in Node.
 *
 * How it works, in one paragraph: the stick commands a nose direction (rate-controlled pitch, banked turns).
 * The velocity vector chases the nose with a little lag, so turns carve. Rotating the velocity never changes
 * its length; only gravity along the path, drag, boost and wind do. Height and speed are therefore strictly
 * exchanged, minus drag, and no sequence of dives and climbs can gain energy.
 *
 * Conventions: heading 0 looks down -Z, +yaw = left, +pitch = nose up, +roll = left bank (three.js order YXZ).
 * `yaw` is never wrapped, so it can be interpolated directly.
 *
 * ---------------------------------------------------------------------------------------------------------
 * NUMBERS FOR COURSE DESIGNERS (measured by `node tests/flight-measure.mjs`; tests/flight.test.mjs guards them)
 *
 *   speed            30 m/s     50 m/s     80 m/s
 *   turn radius      24 m       45 m       87 m      full stick, holding speed
 *   ... fully tucked 42 m       82 m       158 m
 *   5 m sidestep     21 m       31 m       44 m      distance ahead you must start a full-stick dodge
 *   15 m sidestep    29 m       44 m       63 m
 *   maximum climb    14 m       39 m       78 m      height gained from level flight, no boost, before stalling
 *   ... over         33 m       70 m       114 m     horizontal distance used
 *   dive pull-out    30 m       48 m       76 m      height lost levelling out of an 80 degree dive
 *
 * Those are limits. Ask for at most 60 % of them on a main route: radius >= 40 / 75 / 145 m, climb <= 8 / 23 / 45 m.
 * Steady speed by nose angle: level 30 m/s, -10 deg 45, -20 deg 55, -30 deg 62, -45 deg 70, -80 deg 80
 * (tucked: 55, 65, 72, 81, 91 for the dives). Hands-off glide ratio is 10:1.
 * From cruise, a full dive reaches 60 m/s in 2.8 s and 75 m/s in 5.2 s.
 * Boost is automatic: every ring calls `addBoost(seconds)`, a push of `boostAccel` along the nose that fades out between
 * `boostFadeFrom` and `boostFadeTo`, so a chain of rings cannot carry the player beyond control.
 * Wind: `accel` settles into a drift of accel / 1.2 within about 2 s (an updraft of 20 m/s^2 lifts at 16 m/s).
 *
 * ---------------------------------------------------------------------------------------------------------
 */
import { Quaternion, Vector3 } from 'three';
import { FLIGHT } from '../core/constants.js';

const DEG = Math.PI / 180;

export const TUNING = {
  gravity: FLIGHT.GRAVITY,
  stallSpeed: FLIGHT.STALL_SPEED,
  /** Speed at which a stall ends (hysteresis, so it cannot flicker). */
  stallRecoverSpeed: 17,
  stallPitch: -48 * DEG,
  stallControl: 0.45,

  sink: FLIGHT.SINK,
  tuckSink: 6,

  // Drag deceleration = dragV2*v^2 + dragV3*v^3 + dragLift/v^2 (the last is the cost of carrying weight at low
  // speed). Solved so that a hands-off glide settles at 30 m/s and the steepest dive settles at 80 m/s.
  dragV2: 0.0011791,
  dragV3: 2.366e-5,
  dragLift: 270,
  tuckDrag: 0.7,
  /** Extra drag from pulling G: coefficient on (lateral acceleration)^2, capped. */
  turnDrag: 0.0014,
  turnDragMax: 7,
  /** Above this speed extra drag builds quickly; `speedCap` is never exceeded. */
  softCap: 92,
  softCapDrag: 0.3,
  speedCap: 100,

  // Turning: rate = turnRate / (1 + v / turnRateSpeed)
  turnRate: 1.65,
  pitchRate: 1.95,
  turnRateSpeed: 100,
  tuckTurn: 0.55,
  tuckPitch: 0.72,
  bank: 62 * DEG,
  bankTuck: 42 * DEG,
  // Rolling stays crisp, as any delay there makes the game hard to steer; the weight is in the nose, the drift and the bank.
  rollFrequency: 15,
  pitchResponse: 12,
  /** Extra sink in a bank, because part of the lift goes into the turn: share of (1 / cos(roll) - 1). */
  bankSink: 0.4,
  maxPitch: 80 * DEG,
  /** Hands-off, the nose drifts back to level at this rate (1/s). */
  autoLevel: 0.55,

  /** How quickly the velocity swings round to the nose (1/s). Lower = more slip. */
  follow: 7,
  followTuck: 5.3,

  boostAccel: 20,
  boostFadeFrom: 38,
  boostFadeTo: 56,

  /** Wind accelerates an air-mass drift that decays at this rate, so steady drift = accel / windDamping. */
  windDamping: 1.2,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const finite = (v) => (Number.isFinite(v) ? v : 0);

/** @returns a zeroed FlightState (see ARCHITECTURE.md) */
export function createFlightState() {
  return {
    pos: new Vector3(), vel: new Vector3(), quat: new Quaternion(),
    yaw: 0, pitch: 0, roll: 0, speed: 0, boost: 0, boosting: false,
    tuck: 0, stalled: false, steerX: 0, steerY: 0,
  };
}

export function copyFlightState(from, out) {
  out.pos.copy(from.pos); out.vel.copy(from.vel); out.quat.copy(from.quat);
  out.yaw = from.yaw; out.pitch = from.pitch; out.roll = from.roll;
  out.speed = from.speed; out.boost = from.boost; out.boosting = from.boosting;
  out.tuck = from.tuck; out.stalled = from.stalled;
  out.steerX = from.steerX; out.steerY = from.steerY;
  return out;
}

/** Blends two simulation states for rendering between fixed steps. `alpha` 0 = a, 1 = b. */
export function interpolateFlightState(a, b, alpha, out) {
  out.pos.lerpVectors(a.pos, b.pos, alpha);
  out.vel.lerpVectors(a.vel, b.vel, alpha);
  out.quat.slerpQuaternions(a.quat, b.quat, alpha);
  out.yaw = lerp(a.yaw, b.yaw, alpha);
  out.pitch = lerp(a.pitch, b.pitch, alpha);
  out.roll = lerp(a.roll, b.roll, alpha);
  out.speed = lerp(a.speed, b.speed, alpha);
  out.boost = lerp(a.boost, b.boost, alpha);
  out.tuck = lerp(a.tuck, b.tuck, alpha);
  out.steerX = lerp(a.steerX, b.steerX, alpha);
  out.steerY = lerp(a.steerY, b.steerY, alpha);
  out.boosting = b.boosting;
  out.stalled = b.stalled;
  return out;
}

/** Sets a quaternion from yaw/pitch/roll in YXZ order, without allocating an Euler. */
export function setOrientation(quat, yaw, pitch, roll) {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  return quat.set(
    cy * sp * cr + sy * cp * sr,
    sy * cp * cr - cy * sp * sr,
    cy * cp * sr - sy * sp * cr,
    cy * cp * cr + sy * sp * sr,
  );
}

const NO_WIND = new Vector3();

export class FlightModel {
  #wind = new Vector3();
  #air = new Vector3();
  #dir = new Vector3();
  #target = new Vector3();
  #nose = new Vector3();
  #oldVel = new Vector3();
  #rollRate = 0;
  #pitchRate = 0;
  #stall = 0;

  constructor({ tuning } = {}) {
    this.tuning = { ...TUNING, ...tuning };
    this.state = createFlightState();
    this.reset({ pos: new Vector3(), yaw: 0 });
  }

  /** @param {{pos: Vector3|number[], yaw:number, pitch?:number, speed?:number, boost?:number}} start (boost in seconds) */
  reset({ pos, yaw, pitch = 0, speed = FLIGHT.CRUISE, boost = 0 }) {
    const s = this.state;
    if (Array.isArray(pos)) s.pos.fromArray(pos); else s.pos.copy(pos);
    s.yaw = yaw; s.pitch = clamp(pitch, -this.tuning.maxPitch, this.tuning.maxPitch); s.roll = 0;
    s.speed = speed; s.boost = Math.max(0, boost); s.boosting = false;
    s.tuck = 0; s.stalled = false; s.steerX = 0; s.steerY = 0;
    setOrientation(s.quat, s.yaw, s.pitch, 0);
    this.#setNose();
    // Start already in the settled glide direction, so there is no dip on the first frame.
    s.vel.copy(this.#nose).multiplyScalar(Math.max(speed, 0.01));
    s.vel.y -= this.tuning.sink;
    s.vel.setLength(speed);
    this.#wind.set(0, 0, 0);
    this.#rollRate = 0; this.#pitchRate = 0; this.#stall = 0;
  }

  /** Pushes the glider forward for `seconds`. A new boost replaces a shorter one; they do not add up. */
  addBoost(seconds) {
    this.state.boost = Math.max(this.state.boost, seconds);
  }

  copyState(out) { return copyFlightState(this.state, out); }

  /** Highest turn rate (rad/s) available at an airspeed; useful to autopilots. */
  maxTurnRate(speed, tuck = 0) {
    const T = this.tuning;
    return T.turnRate / (1 + speed / T.turnRateSpeed) * lerp(1, T.tuckTurn, tuck);
  }

  maxPitchRate(speed, tuck = 0) {
    const T = this.tuning;
    return T.pitchRate / (1 + speed / T.turnRateSpeed) * lerp(1, T.tuckPitch, tuck);
  }

  #setNose() {
    const s = this.state, c = Math.cos(s.pitch);
    this.#nose.set(-Math.sin(s.yaw) * c, Math.sin(s.pitch), -Math.cos(s.yaw) * c);
  }

  /**
   * Advances the simulation. Always call with FIXED_DT.
   * Anything that writes `state.vel` between steps (a bounce, a launcher) is respected.
   */
  step(dt, input, windAccel = NO_WIND) {
    const T = this.tuning, s = this.state;
    const steerX = clamp(finite(input.steerX), -1, 1);
    const steerY = clamp(finite(input.steerY), -1, 1);
    s.tuck += (clamp(finite(input.tuck), 0, 1) - s.tuck) * (1 - Math.exp(-10 * dt));
    s.steerX = steerX; s.steerY = steerY;
    const tuck = s.tuck;

    const air = this.#air.copy(s.vel).sub(this.#wind);
    let v = air.length();

    // --- Stall state -------------------------------------------------------------------------------------
    if (!s.stalled && v < T.stallSpeed) s.stalled = true;
    else if (s.stalled && v > T.stallRecoverSpeed) s.stalled = false;
    this.#stall += ((s.stalled ? 1 : 0) - this.#stall) * (1 - Math.exp(-(s.stalled ? 7 : 4) * dt));
    const stall = this.#stall;
    const control = lerp(1, T.stallControl, stall);

    // --- Attitude ----------------------------------------------------------------------------------------
    const w = T.rollFrequency;
    const bank = lerp(T.bank, T.bankTuck, tuck);
    this.#rollRate += (w * w * (-steerX * bank * control - s.roll) - 2 * w * this.#rollRate) * dt;
    s.roll += this.#rollRate * dt;
    // The turn comes from the bank itself, so the pilot always visibly leans before the path bends.
    const turn = this.maxTurnRate(v, tuck) * control * Math.sin(s.roll) / Math.sin(bank);
    s.yaw += turn / Math.max(Math.cos(s.pitch), 0.4) * dt;

    let pitchCmd = steerY * this.maxPitchRate(v, tuck) * control;
    // Getting slow lowers the trim a little: a hands-off pilot never drifts into a stall.
    const trim = -0.2 * (1 - smoothstep(T.stallSpeed, 24, v));
    pitchCmd += (trim - s.pitch) * T.autoLevel * (1 - Math.min(1, Math.abs(steerY) * 3));
    if (stall > 0.001) {
      const drop = clamp((T.stallPitch - s.pitch) * 3.5, -2.6, 0.8);
      pitchCmd = lerp(pitchCmd, drop, stall * 0.85);
    }
    // Ease into the pitch limits instead of hitting them.
    const room = pitchCmd > 0 ? T.maxPitch - s.pitch : T.maxPitch + s.pitch;
    pitchCmd *= clamp(room / 0.3, 0, 1);
    this.#pitchRate += (pitchCmd - this.#pitchRate) * (1 - Math.exp(-T.pitchResponse * dt));
    s.pitch = clamp(s.pitch + this.#pitchRate * dt, -T.maxPitch, T.maxPitch);
    this.#setNose();

    // --- Path: swing the velocity towards the nose without changing its length ------------------------------
    const lift = smoothstep(2, 13, v);
    const dir = this.#dir;
    if (v > 1e-3) dir.copy(air).multiplyScalar(1 / v); else dir.copy(this.#nose);
    const target = this.#target.copy(this.#nose).multiplyScalar(Math.max(v, 1));
    target.y -= lerp(T.sink, T.tuckSink, tuck) * (1 + T.bankSink * (1 / Math.max(0.4, Math.cos(s.roll)) - 1));
    target.normalize();
    const oldX = dir.x, oldY = dir.y, oldZ = dir.z;
    dir.lerp(target, 1 - Math.exp(-lerp(T.follow, T.followTuck, tuck) * lift * dt));
    if (dir.lengthSq() > 1e-6) dir.normalize(); else dir.copy(target);
    const swing = Math.hypot(dir.x - oldX, dir.y - oldY, dir.z - oldZ) / dt;
    const lateral = v * swing;

    // --- Forces along the path -----------------------------------------------------------------------------
    let drag = (T.dragV2 + T.dragV3 * v) * v * v * lerp(1, T.tuckDrag, tuck);
    drag += T.dragLift / Math.max(v * v, 100) * lift;
    drag += Math.min(T.turnDragMax, T.turnDrag * lateral * lateral);
    if (v > T.softCap) drag += T.softCapDrag * (v - T.softCap) ** 2;
    const along = -T.gravity * dir.y;
    air.copy(dir).multiplyScalar(Math.max(0, v + (along - drag) * dt));
    // Without enough airspeed the wings stop carrying: the rest of gravity acts and the path falls away.
    const unsupported = T.gravity * (1 - lift);
    if (unsupported > 0) {
      air.x += dir.x * dir.y * unsupported * dt;
      air.y += (dir.y * dir.y - 1) * unsupported * dt;
      air.z += dir.z * dir.y * unsupported * dt;
    }

    // --- Boost ---------------------------------------------------------------------------------------------
    s.boosting = s.boost > 0;
    if (s.boosting) {
      s.boost = Math.max(0, s.boost - dt);
      air.addScaledVector(this.#nose, T.boostAccel * (1 - smoothstep(T.boostFadeFrom, T.boostFadeTo, v)) * dt);
    }
    v = air.length();
    if (v > T.speedCap) { air.multiplyScalar(T.speedCap / v); }

    // --- Wind and integration --------------------------------------------------------------------------------
    this.#wind.addScaledVector(windAccel, dt).multiplyScalar(Math.exp(-T.windDamping * dt));
    this.#oldVel.copy(s.vel);
    s.vel.copy(air).add(this.#wind);
    s.pos.addScaledVector(this.#oldVel, dt / 2).addScaledVector(s.vel, dt / 2);
    s.speed = s.vel.length();
    setOrientation(s.quat, s.yaw, s.pitch, s.roll);
  }
}
